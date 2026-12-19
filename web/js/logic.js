// Pure logic shared by the page and by tools/check_web.mjs (no DOM, no three.js).
// Each function works on the baked JSON of web/data/ and mirrors the rule of the
// model it stands for; the check script compares them with the models' own results.

// ------------------------------------------------------------------ windows

export function activeAt(windows, t) {
  for (const w of windows) if (t >= w[0] && t < w[1]) return true;
  return false;
}

export function union(intervals) {
  const out = [];
  for (const [s, e] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (out.length && s <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
    else out.push([s, e]);
  }
  return out;
}

// Pass blocks of one station: union of its passes (any satellite), in time order.
export function stationWindows(orbit, stationId) {
  return union(orbit.gsl.filter((c) => c[1] === stationId).map((c) => [c[2], c[3]]));
}

// ----------------------------------------------------- D1.3 scheduler rules

// Two tasks conflict when their intervals overlap, turns included: the satellite
// points at one thing at a time (runner/dp/table.py, __is_compatible).
export function tasksConflict(a, b) {
  return a.slew_start < b.slew_stop && b.slew_start < a.slew_stop;
}

export function conflictsWith(schedule, id, chosen) {
  const t = schedule.tasks[id];
  return [...chosen].filter((j) => j !== id && tasksConflict(t, schedule.tasks[j]));
}

// One step of the kinetic battery model (runner/battery/kibam.py): available charge
// a, bound charge b, constant load (mW, positive discharges) for dt seconds.
export function kibamStep(bat, a, b, dt, load) {
  const k = bat.p / (bat.c * (1 - bat.c));
  const e = Math.exp(-k * dt);
  const qa = (1 - bat.c) * e + bat.c, ra = -bat.c * e + bat.c;
  const sa = ((1 - bat.c) * (e - 1)) / k - dt * bat.c;
  const a1 = qa * a + ra * b + sa * load;
  const b1 = (1 - qa) * a + (1 - ra) * b + (-dt - sa) * load;
  // The scheduler stops the available charge at its maximum with an exact search;
  // the plans of this scenario never reach it, so a clamp is enough here.
  return [Math.trunc(Math.min(a1, bat.max_a)), Math.trunc(Math.min(b1, bat.max_b))];
}

function sunAt(sun, t) {
  for (const w of sun) if (t >= w[0] && t < w[1]) return true;
  return false;
}

// Battery trace of a set of chosen tasks, with the scheduler's power rules
// (runner/dp/table.py get_demand, get_attitude; runner/accesses/sun.py).
export function simulatePlan(schedule, caseKey, chosenIds) {
  const bat = schedule.battery, cs = schedule.cases[caseKey];
  const types = Object.fromEntries(schedule.types.map((x, i) => [x.name, { ...x, idx: i }]));
  const chosen = [...chosenIds].map((i) => schedule.tasks[i]).sort((x, y) => x.slew_start - y.slew_start);
  const cuts = new Set([schedule.start_s, schedule.end_s]);
  for (const w of schedule.sun) for (const t of w) if (t > schedule.start_s && t < schedule.end_s) cuts.add(t);
  for (const t of chosen) for (const x of [t.slew_start, t.start, t.stop, t.slew_stop]) cuts.add(x);
  const times = [...cuts].filter((t) => t >= schedule.start_s && t <= schedule.end_s).sort((x, y) => x - y);
  let a = cs.init_a, b = cs.init_b;
  const trace = [[times[0], a, b]];
  const violations = [];
  let minA = a;
  for (let i = 0; i + 1 < times.length; i++) {
    const t0 = times[i], t1 = times[i + 1];
    let demand = schedule.power.background_mw, attitude = 1, slewless = 0;
    for (const t of chosen) {
      if (t0 < t.slew_start || t0 >= t.slew_stop) continue;
      const ty = types[t.type];
      demand += t0 >= t.start && t0 < t.stop ? ty.power_mw : schedule.power.slewing_mw;
      if (schedule.slewless.includes(ty.idx)) slewless++;
      if (attitude === 1 && t.start <= t0) attitude = ty.attitude;
    }
    if (slewless > 1) demand -= (slewless - 1) * schedule.power.slewing_mw;
    const charge = sunAt(schedule.sun, t0) ? schedule.attitudes[attitude].solar_mw : 0;
    const load = demand - charge;
    if (load > bat.max_load_mw) violations.push({ t: t0, kind: 'load' });
    [a, b] = kibamStep(bat, a, b, t1 - t0, load);
    trace.push([t1, a, b]);
    if (a < minA) minA = a;
    if (a < bat.min_a || b < bat.min_b) violations.push({ t: t1, kind: 'safe' });
  }
  if (a < bat.end_a) violations.push({ t: schedule.end_s, kind: 'end' });
  let value = 0;
  const seconds = {};
  for (const t of chosen) {
    value += t.weight;
    seconds[t.type] = (seconds[t.type] || 0) + (t.stop - t.start);
  }
  return { trace, violations, ok: violations.length === 0, value, seconds, minA, endA: a, endB: b };
}

// Seconds of downlink, SAR and ISL in a set of tasks.
export function planSeconds(schedule, ids) {
  const out = { downlink: 0, sar: 0, isl: 0 };
  for (const i of ids) {
    const t = schedule.tasks[i], d = t.stop - t.start;
    if (t.type.startsWith('GSL')) out.downlink += d;
    else if (t.type === 'SAR') out.sar += d;
    else out.isl += d;
  }
  return out;
}

// --------------------------------------------------- routing under uncertainty

export function routingSlots(routing) {
  const s = new Set();
  for (const c of routing.contacts) { s.add(c[0]); s.add(c[1]); }
  return [...s].sort((a, b) => a - b);
}

// Maximum delivery probability of one unacknowledged copy from every node and slot
// (backward induction over the slots of cp2modest). value[k][n], action[k][n] is
// the contact to send over in slot k, or -1 to hold.
export function routingValues(routing) {
  const cuts = routingSlots(routing), N = routing.nodes.length, dst = routing.dst_index;
  const value = cuts.map(() => new Array(N).fill(0));
  const action = cuts.map(() => new Array(N).fill(-1));
  value[cuts.length - 1][dst] = 1;
  for (let k = cuts.length - 2; k >= 0; k--) {
    for (let n = 0; n < N; n++) {
      if (n === dst) { value[k][n] = 1; continue; }
      let best = value[k + 1][n], how = -1;
      routing.contacts.forEach((c, i) => {
        if (c[0] > cuts[k] || c[1] < cuts[k + 1]) return;
        const other = c[2] === n ? c[3] : c[3] === n ? c[2] : -1;
        if (other < 0) return;
        const v = routing.prob[c[4]] * value[k + 1][other];
        if (v > best + 1e-12) { best = v; how = i; }
      });
      value[k][n] = best; action[k][n] = how;
    }
  }
  return { cuts, value, action };
}

// Contacts the holder can still use when the bundle is free from time t on.
export function usableContacts(routing, holder, t) {
  const out = [];
  routing.contacts.forEach((c, i) => {
    if ((c[2] === holder || c[3] === holder) && c[0] >= t) out.push(i);
  });
  return out;
}

// A route is a list of contact indices. Returns its hops, end node and probability.
export function routeInfo(routing, route) {
  let holder = routing.src_index, t = 0, p = 1;
  const hops = [];
  for (const i of route) {
    const c = routing.contacts[i];
    if ((c[2] !== holder && c[3] !== holder) || c[0] < t) return { valid: false };
    const to = c[2] === holder ? c[3] : c[2];
    p *= routing.prob[c[4]];
    hops.push({ contact: i, from: holder, to, p: routing.prob[c[4]], start: c[0], end: c[1] });
    holder = to; t = c[1];
  }
  const delivered = holder === routing.dst_index;
  return { valid: true, hops, holder, t, delivered, probability: delivered ? p : 0, partial: p };
}

// ------------------------------------------------------------------ fault tree

// Top event of the COMPASS tree: an OR over AND gates of components.
export function ftFails(ft, failed) {
  return ft.and_gates.some((g) => g.every((c) => failed.has(c)));
}

export function ftIsMinimal(ft, failed) {
  if (!ftFails(ft, failed)) return false;
  for (const c of failed) {
    const less = new Set(failed); less.delete(c);
    if (ftFails(ft, less)) return false;
  }
  return true;
}

export function ftCutIndex(ft, failed) {
  const key = [...failed].sort((a, b) => a - b).join(',');
  return ft.cut_sets.findIndex((m) => m.join(',') === key);
}

// ----------------------------------------------------------------- attack tree

// Most likely attack when the steps in `hardened` drop to the hardened probability.
export function atBest(at, hardened) {
  let best = null;
  for (const attack of at.attacks) {
    let p = 1;
    for (const s of attack) p *= hardened.has(s) ? at.hardened_p : at.p;
    if (!best || p > best.p + 1e-18) best = { p, attack };
  }
  return best;
}

// Gates that hold once all steps of an attack succeed.
export function atReached(at, attack) {
  const done = new Set(attack);
  const memo = {};
  const holds = (n) => {
    if (n in memo) return memo[n];
    const g = at.gates[n];
    if (!g) return (memo[n] = done.has(n));
    return (memo[n] = g[0] === 'AND' ? g[1].every(holds) : g[1].some(holds));
  };
  for (const n of Object.keys(at.gates)) holds(n);
  return new Set(Object.keys(memo).filter((n) => memo[n]));
}

// ---------------------------------------------------------------------- misc

// Deterministic random numbers for the dice of the routing game (mulberry32).
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hhmm(t, withSeconds = false) {
  const s = ((Math.round(t) % 86400) + 86400) % 86400;
  const p = (n) => String(n).padStart(2, '0');
  const base = `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}`;
  return withSeconds ? `${base}:${p(s % 60)}` : base;
}

export const WH = 3.6e6; // mJ in a watt-hour

// ------------------------------------------------------------- pass geometry
// The X-band ground link of the SARE paper (Fraire et al., Computer Networks 255, 2024,
// Table 5 and Eqs. 2 to 4): carrier, transmitter power and gain, the 13 m dish's gain,
// bandwidth, noise figure and the cap of the NanoCom Link X radio.
export const GSL_LINK = { f_hz: 8.25e9, pt_dbm: 33, gt_dbi: 13, gr_dbi: 58.7, b_hz: 500e6, nf_db: 2, rmax_bps: 225e6 };
const C_KMS = 299792.458;

// Position (km) and velocity (km/s), Earth-fixed, of satellite `sat` (scenario id) at
// time t: a Catmull-Rom spline through CPD's one-minute samples, so the velocity is smooth.
export function satState(orbit, sat, t) {
  const p = orbit.pos[sat], u = orbit.pos_unit_km, h = orbit.step_s, n = orbit.n;
  const x = Math.max(0, Math.min(t, (n - 1) * h)) / h;
  const i = Math.min(Math.floor(x), n - 2), f = x - i;
  const at = (j, k) => p[3 * Math.max(0, Math.min(n - 1, j)) + k] * u;
  const pos = [], vel = [];
  for (let k = 0; k < 3; k++) {
    const p0 = at(i - 1, k), p1 = at(i, k), p2 = at(i + 1, k), p3 = at(i + 2, k);
    const a = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3, b = p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3, c = 0.5 * (p2 - p0);
    pos.push(((a * f + b) * f + c) * f + p1);
    vel.push(((3 * a * f + 2 * b) * f + c) / h);
  }
  return { pos, vel };
}

// Elevation and azimuth (deg) of a satellite seen from a station, slant range (km) and
// range rate (km/s, positive while the satellite moves away); spherical Earth, as in CPD.
export function lookAngles(scenario, station, state) {
  const D = Math.PI / 180, la = station.lat * D, lo = station.lon * D, r = scenario.earth_radius_km + station.alt_km;
  const up = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
  const east = [-Math.sin(lo), Math.cos(lo), 0];
  const north = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
  const d = state.pos.map((c, k) => c - up[k] * r);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const range = Math.hypot(d[0], d[1], d[2]);
  const e = dot(d, east), n = dot(d, north), u = dot(d, up);
  return {
    el: Math.atan2(u, Math.hypot(e, n)) / D,
    az: ((Math.atan2(e, n) / D) + 360) % 360,
    range,
    rate: state.vel ? dot(d, state.vel) / range : 0,
  };
}

// Doppler shift, free-space path loss, SNR and data rate of the ground link at a given
// slant range and range rate, with the link budget of the SARE paper.
export function linkBudget(rangeKm, rateKms, L = GSL_LINK) {
  const fspl = 20 * Math.log10((4 * Math.PI * rangeKm * L.f_hz) / C_KMS);
  const snr = L.pt_dbm + L.gt_dbi + L.gr_dbi - fspl - (-174 + 10 * Math.log10(L.b_hz) + L.nf_db);
  const shannon = L.b_hz * Math.log2(1 + 10 ** (snr / 10));
  return { doppler_hz: (-L.f_hz * rateKms) / C_KMS, fspl_db: fspl, snr_db: snr, rate_bps: Math.min(shannon, L.rmax_bps), capped: shannon >= L.rmax_bps };
}
