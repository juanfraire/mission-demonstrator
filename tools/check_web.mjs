// Consistency checks of the baked data in web/data/ and of the page's own logic
// (web/js/logic.js) against the models' results.
//
//   node tools/check_web.mjs        exit 1 on any failure
//
// Run it after tools/bake_web.py. It needs Node 18 or later and nothing else.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '..', 'web');
const L = await import(join(web, 'js', 'logic.js'));
const J = (name) => JSON.parse(readFileSync(join(web, 'data', name), 'utf8'));

let fails = 0, passes = 0;
const check = (ok, msg) => { console.log((ok ? '  ok    ' : '  FAIL  ') + msg); ok ? passes++ : fails++; };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const inside = (w, list, tol = 1.5) => list.some((x) => w[0] >= x[0] - tol && w[1] <= x[1] + tol);

const scenario = J('scenario.json');
const orbits = Object.fromEntries(scenario.formations.map((f) => [f, J(`orbit-${f.toLowerCase()}.json`)]));
const schedule = J('schedule.json'), routing = J('routing.json'), ft = J('faulttree.json'), at = J('attacktree.json');

// ------------------------------------------------------------------- size
console.log('Size');
const files = readdirSync(join(web, 'data')).filter((f) => f.endsWith('.json'));
const bytes = files.reduce((s, f) => s + statSync(join(web, 'data', f)).size, 0);
check(bytes < 5e6, `${files.length} data files, ${(bytes / 1024).toFixed(0)} KB in all (limit 5 MB)`);

// ------------------------------------------------------- CPD: geometry
console.log('Contacts and geometry (CPD)');
const R = scenario.earth_radius_km;
const ecef = (lat, lon, r) => {
  const a = (lat * Math.PI) / 180, o = (lon * Math.PI) / 180;
  return [r * Math.cos(a) * Math.cos(o), r * Math.cos(a) * Math.sin(o), r * Math.sin(a)];
};
const satPos = (orbit, sat, t) => {
  const p = orbit.pos[sat], x = t / orbit.step_s, i = Math.min(Math.floor(x), orbit.n - 2), f = x - i;
  const v = [0, 1, 2].map((k) => (p[3 * i + k] * (1 - f) + p[3 * i + 3 + k] * f) * orbit.pos_unit_km);
  const n = Math.hypot(...v), r = R + scenario.altitude_km;
  return v.map((c) => (c * r) / n);
};
const elevation = (station, p) => {
  const s = ecef(station.lat, station.lon, R + station.alt_km);
  const d = [0, 1, 2].map((k) => p[k] - s[k]);
  const up = s.map((c) => c / Math.hypot(...s));
  return (Math.asin((d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / Math.hypot(...d)) * 180) / Math.PI;
};
for (const [f, o] of Object.entries(orbits)) {
  const radii = Object.values(o.pos).flatMap((p) => [0, 300, 900, o.n - 1].map((i) => Math.hypot(p[3 * i], p[3 * i + 1], p[3 * i + 2]) * o.pos_unit_km));
  check(o.n === 1441 && radii.every((r) => near(r, R + scenario.altitude_km, 0.2)),
    `${f}: 1441 samples a satellite, all at ${R + scenario.altitude_km} km from the Earth's centre`);
  // the page interpolates positions between samples: a pass must sit above the mask
  let worst = 90, outside = -90;
  for (const c of o.gsl) {
    const st = scenario.stations.find((s) => s.id === c[1]);
    worst = Math.min(worst, elevation(st, satPos(o, c[0], (c[2] + c[3]) / 2)));
    outside = Math.max(outside, elevation(st, satPos(o, c[0], c[2] - 60)), elevation(st, satPos(o, c[0], c[3] + 60)));
  }
  check(worst > st5(scenario) && outside < st5(scenario),
    `${f}: ${o.gsl.length} passes; interpolated satellites sit above ${st5(scenario)} deg mid-pass (lowest ${worst.toFixed(1)}) and below it a minute outside (highest ${outside.toFixed(1)})`);
  const stats = scenario.stats[f];
  check(stats.gsl_directed === 2 * o.gsl.length && stats.isl_all_day && o.isl.length === 3,
    `${f}: ${stats.gsl_directed} directed ground contacts, ${stats.aoi_contacts} SAR accesses, 3 ISLs up all day`);
  const sunlit = Object.values(o.sun_windows).every((w) => w.every((x, i) => x[1] > x[0] && (i === 0 || x[0] > w[i - 1][1])));
  check(sunlit, `${f}: sunlight windows ordered and disjoint`);
  const sun = [0, 1, 2].map((k) => o.sun[k] / 10000);
  check(near(Math.hypot(...sun), 1, 1e-3) && near((Math.asin(sun[2]) * 180) / Math.PI, -23.05, 0.2),
    `${f}: Sun direction is a unit vector, at ${((Math.asin(sun[2]) * 180) / Math.PI).toFixed(1)} deg latitude on 1 January`);
}
function st5(s) { return s.stations[0].min_elevation_deg; }

// ------------------------------------------------------------ scheduler
console.log('Energy (D1.3 scheduler)');
const st2 = orbits.ST2, sat = String(scenario.sats.find((s) => s.name === schedule.satellite).id);
const passWindows = (gs) => st2.gsl.filter((c) => String(c[0]) === sat && c[1] === gs).map((c) => [c[2], c[3]]);
const lanes = { GSL_CETT: passWindows(101), GSL_Tolhuin: passWindows(102), SAR: st2.aoi_merged[sat], ISL: st2.isl.filter((c) => String(c[0]) === sat || String(c[1]) === sat).map((c) => [c[2], c[3]]) };
check(schedule.tasks.every((t) => inside([t.start, t.stop], lanes[t.type])),
  `all ${schedule.tasks.length} task windows lie inside CPD windows of ${schedule.satellite}`);
check(schedule.tasks.every((t) => t.slew_start >= schedule.start_s && t.slew_stop <= schedule.end_s),
  'all tasks and their turns fit the 12 h horizon');
const sunCpd = st2.sun_windows[sat];
check(schedule.sun.every((w) => inside(w, sunCpd, 1.5)), 'the scheduler\'s sunlight windows are CPD\'s');
for (const [key, cs] of Object.entries(schedule.cases)) {
  const chosen = new Set(cs.chosen);
  const clash = cs.chosen.some((i) => L.conflictsWith(schedule, i, chosen).length);
  const sim = L.simulatePlan(schedule, key, chosen);
  check(!clash && sim.value === cs.value, `${key}: the schedule has no overlapping tasks; value ${cs.value}`);
  // the page's battery model against the scheduler's trace, at the scheduler's own breakpoints
  let worst = 0;
  for (const [t, a] of cs.trace) {
    const i = sim.trace.findIndex((x) => x[0] >= t);
    if (i < 0) continue;
    const [t1, a1] = sim.trace[i], [t0, a0] = sim.trace[Math.max(i - 1, 0)];
    const est = t1 === t0 ? a1 : a0 + ((a1 - a0) * (t - t0)) / (t1 - t0);
    if (sim.trace[i][0] === t) worst = Math.max(worst, Math.abs(a1 - a)); else worst = Math.max(worst, Math.abs(est - a) - 2e5);
  }
  check(worst < 0.002 * L.WH && sim.ok,
    `${key}: the page's battery model reproduces the scheduler's trace (largest gap ${(worst / L.WH).toFixed(5)} Wh) and finds the plan feasible`);
  check(near(sim.minA / L.WH, cs.min_a_wh, 0.01) && near(sim.endA / L.WH, cs.end_a_wh, 0.01),
    `${key}: lowest charge ${cs.min_a_wh} Wh, final ${cs.end_a_wh} Wh, limits ${(schedule.battery.min_a / L.WH).toFixed(2)} and ${(schedule.battery.end_a / L.WH).toFixed(2)} Wh`);
  // nobody should beat the scheduler: every subset of the tasks that fit its passes
  const passes_ = cs.chosen.filter((i) => schedule.tasks[i].type.startsWith('GSL'));
  const free = schedule.tasks.filter((t) => !t.type.startsWith('GSL') && passes_.every((i) => !L.tasksConflict(t, schedule.tasks[i]))).map((t) => t.id);
  let better = 0, feasible = 0;
  for (let mask = 0; mask < 1 << free.length; mask++) {
    const ids = new Set(passes_);
    for (let b = 0; b < free.length; b++) if (mask >> b & 1) ids.add(free[b]);
    let w = 0; for (const i of ids) w += schedule.tasks[i].weight;
    if (w <= cs.value) continue;
    if ([...ids].some((i) => L.conflictsWith(schedule, i, ids).length)) continue;
    feasible++;
    if (L.simulatePlan(schedule, key, ids).ok) better++;
  }
  check(better === 0, `${key}: none of the ${feasible} more valuable task sets around the scheduler's passes is feasible in the page's battery model`);
}
const gslBest = (() => {            // the most downlink seconds without overlaps
  const g = schedule.tasks.filter((t) => t.type.startsWith('GSL'));
  let best = 0;
  for (let m = 0; m < 1 << g.length; m++) {
    const pick = g.filter((_, i) => m >> i & 1);
    if (pick.some((a, i) => pick.some((b, j) => j > i && L.tasksConflict(a, b)))) continue;
    best = Math.max(best, pick.reduce((s, t) => s + t.stop - t.start, 0));
  }
  return best;
})();
check(gslBest === L.planSeconds(schedule, schedule.cases.nominal.chosen).downlink,
  `the scheduler takes the most downlink that fits (${gslBest} s)`);

// -------------------------------------------------------------- routing
console.log('Routing (Modest)');
const rv = L.routingValues(routing);
const opt = rv.value[0][routing.src_index];
const exact = routing.formations.ST2.exact;
check(near(opt, exact, 1e-9), `the page's optimum ${opt.toFixed(4)} equals Modest mcsta (${exact})`);
check(near(exact, routing.prob.GSL, 1e-9) && routing.formations.ST2.direct_pass,
  `the optimum is the direct pass: p(GSL) = ${routing.prob.GSL}`);
check(near(routing.relay, routing.prob.ISL * routing.prob.GSL, 1e-9), `relay over one ISL is worth ${routing.prob.ISL} x ${routing.prob.GSL} = ${routing.relay}`);
check(near(routing.prob.ISL, Math.round(ft.contact_probabilities.ISL * 100) / 100, 1e-9) && near(routing.prob.GSL, Math.round(ft.contact_probabilities.GSL * 100) / 100, 1e-9),
  `contact probabilities are the fault tree's (${ft.contact_probabilities.ISL}, ${ft.contact_probabilities.GSL}) at two decimals`);
const directIdx = routing.contacts.findIndex((c) => c[2] === routing.src_index && c[3] === routing.dst_index);
check(near(L.routeInfo(routing, [directIdx]).probability, exact, 1e-9), 'the direct route scores the optimum in the game');
for (const [f, x] of Object.entries(routing.formations)) {
  check(near(x.exact, 0.9, 1e-9) && x.lss.p <= x.exact + 0.02 && x.ql.p <= x.exact + 0.02 && x.lss.ci && x.ql.ci,
    `${f}: ${x.contacts_directed} contacts, exact ${x.exact}, LSS ${x.lss.p} [${x.lss.ci}], QL ${x.ql.p} [${x.ql.ci}]`);
}
const slotOk = routing.contacts.every((c, i) => routing.contacts.every((d, j) => i === j || c[1] <= d[0] || d[1] <= c[0] || ![c[2], c[3]].some((n) => n === d[2] || n === d[3])));
check(slotOk, 'the plan is conflict-free: one contact per node at a time');
const gslPlan = routing.contacts.filter((c) => c[4] === 'GSL');
const w0 = routing.window_s[0];
check(gslPlan.every((c) => st2.gsl.some((g) => scenario.sats[c[2]] && g[0] === scenario.sats[c[2]].id && g[1] === (routing.nodes[c[3]] === 'CETT' ? 101 : 102) && c[0] + w0 >= g[2] - 1.5 && c[1] + w0 <= g[3] + 1.5)),
  `the ${gslPlan.length} ground contacts of the plan lie inside CPD passes`);

// ----------------------------------------------------------- fault tree
console.log('Reliability (COMPASS fault tree)');
check(ft.components.length === 14 && ft.cut_sets.length === 38, `14 components, ${ft.cut_sets.length} minimal cut sets`);
check(JSON.stringify(ft.cut_sets_by_size) === JSON.stringify({ 2: 1, 3: 17, 4: 18, 5: 2 }), 'cut sets by size: 1 of 2, 17 of 3, 18 of 4, 2 of 5');
check(ft.cut_sets.every((m) => L.ftIsMinimal(ft, new Set(m))), 'every baked cut set is minimal in the page\'s tree');
let failing = 0, mismatch = 0, top = 0;
const bits = BigInt('0x' + ft.structure_hex);
for (let mask = 0; mask < 1 << 14; mask++) {
  const failed = new Set(); let p = 1;
  for (let i = 0; i < 14; i++) { if (mask >> i & 1) { failed.add(i); p *= ft.unavailability[i]; } else p *= 1 - ft.unavailability[i]; }
  const f = L.ftFails(ft, failed), byCuts = ft.cut_sets.some((m) => m.every((c) => failed.has(c)));
  if (f) { failing++; top += p; }
  if (f !== byCuts || f !== Boolean((bits >> BigInt(mask)) & 1n)) mismatch++;
}
check(mismatch === 0 && failing === ft.failing_states, `the page's tree, the cut sets and the baked structure function agree on all 16384 states (${failing} failing)`);
check(near(top, ft.top_probability, 1e-7), `top-event probability ${ft.top_probability} recomputed (${top.toFixed(8)})`);
const order = ft.birnbaum.map((b, i) => [b, ft.components[i]]).sort((a, b) => b[0] - a[0]);
check(order[0][1].startsWith('GS') && order[2][1] === 'Sat2 Core', `Birnbaum: the stations first (${order[0][0].toFixed(4)}), then ${order[2][1]} (${order[2][0].toFixed(4)})`);
const u = ft.unavailability_class;
check(near(ft.contact_probabilities.ISL, ((1 - u.Core) * (1 - u.ISL)) ** 2, 1e-4) && near(ft.contact_probabilities.GSL, (1 - u.Core) * (1 - u.GSL) * (1 - u.GS), 1e-4),
  `contact probabilities follow from the unavailabilities: ISL ${ft.contact_probabilities.ISL}, GSL ${ft.contact_probabilities.GSL}`);

// ---------------------------------------------------------- attack tree
console.log('Security (CubeSat attack tree)');
const nGates = Object.keys(at.gates).length;
check(nGates === 15 && at.leaves.length === 18, `${nGates} gates, ${at.leaves.length} basic steps`);
check(near(L.atBest(at, new Set()).p, at.base_probability, 1e-15) && near(at.base_probability, at.p ** at.min_cost, 1e-15),
  `most likely attack: ${at.min_cost} steps, probability ${at.base_probability}`);
check(at.attacks.every((a) => L.atReached(at, a).has(at.root)), `all ${at.attacks.length} minimal attacks reach the top in the page's tree`);
check(at.leaves.every((s) => near(L.atBest(at, new Set([s])).p, at.single_hardening[s], 1e-15)), 'hardening one step: the page agrees with the library on all 18 steps');
const helps = at.leaves.filter((s) => at.single_hardening[s] < at.base_probability);
check(JSON.stringify(helps) === JSON.stringify(at.steps_in_every_attack), `only the steps under IGP help alone: ${helps.join(', ')}`);
let best2 = 1;
for (const a of at.leaves) for (const b of at.leaves) if (a < b) best2 = Math.min(best2, L.atBest(at, new Set([a, b])).p);
check(near(best2, at.budgets['2'].best, 1e-18), `best use of two hardenings: ${at.budgets['2'].best} (${at.budgets['2'].optimal_sets} of ${at.budgets['2'].of} pairs)`);

// --------------------------------------------- pass telemetry and the sky
console.log('Pass telemetry and the sky (page)');
{
  const S = await import(join(web, 'js', 'sky.js'));
  const mask = st5(scenario), day = scenario.duration_s;
  for (const [f, o] of Object.entries(orbits)) {
    let edge = 0, signs = true, n = 0, snrLo = 99, snrHi = -99, capped = true, vLo = 99, vHi = 0;
    for (const c of o.gsl) {
      if (c[2] <= 1 || c[3] >= day - 1) continue;          // passes cut by the day's ends
      const st = scenario.stations.find((x) => x.id === c[1]);
      const s0 = L.satState(o, c[0], c[2]), s1 = L.satState(o, c[0], c[3]);
      const a0 = L.lookAngles(scenario, st, s0), a1 = L.lookAngles(scenario, st, s1);
      const b0 = L.linkBudget(a0.range, a0.rate), b1 = L.linkBudget(a1.range, a1.rate);
      edge = Math.max(edge, Math.abs(a0.el - mask), Math.abs(a1.el - mask));
      signs = signs && a0.rate < 0 && a1.rate > 0 && b0.doppler_hz > 0 && b1.doppler_hz < 0;
      for (let t = c[2]; t <= c[3]; t += 30) {
        const sv = L.satState(o, c[0], t), a = L.lookAngles(scenario, st, sv), b = L.linkBudget(a.range, a.rate);
        snrLo = Math.min(snrLo, b.snr_db); snrHi = Math.max(snrHi, b.snr_db); capped = capped && b.capped;
        const v = Math.hypot(...sv.vel); vLo = Math.min(vLo, v); vHi = Math.max(vHi, v);
      }
      n++;
    }
    check(edge < 0.05, `${f}: the page's elevation at AOS and LOS is CPD's ${mask}° mask on all ${n} passes (worst ${edge.toFixed(3)}°)`);
    check(signs, `${f}: range rate and Doppler change sign over every pass (approaching at AOS, receding at LOS)`);
    check(vLo > 7.2 && vHi < 8.0, `${f}: Earth-fixed speed from the spline ${vLo.toFixed(2)} to ${vHi.toFixed(2)} km/s`);
    check(snrLo > 0 && capped, `${f}: SNR ${snrLo.toFixed(1)} to ${snrHi.toFixed(1)} dB, the data rate stays at the ${L.GSL_LINK.rmax_bps / 1e6} Mbit/s cap`);
  }
  check(near(L.linkBudget(1000, 0).fspl_db, 170.77, 0.02), `free-space loss at 1000 km and 8.25 GHz: ${L.linkBudget(1000, 0).fspl_db.toFixed(2)} dB`);
  // the Sun of sky.js against CPD's, which also checks the sidereal angle
  const o = orbits.ST2;
  let sunWorst = 0;
  for (let i = 0; i < o.sun.length / 3; i++) {
    const v = o.sun.slice(3 * i, 3 * i + 3), m = Math.hypot(...v), w = S.sunFixed(scenario.epoch_unix + i * o.sun_step_s);
    sunWorst = Math.max(sunWorst, Math.acos(Math.min(1, (v[0] * w[0] + v[1] * w[1] + v[2] * w[2]) / m)) * 180 / Math.PI);
  }
  check(sunWorst < 0.25, `the Sun of sky.js stays within ${sunWorst.toFixed(3)}° of CPD's over the day`);
  const m0 = S.moonFixed(scenario.epoch_unix), m1 = S.moonFixed(scenario.epoch_unix + day);
  const ph0 = S.moonPhase(m0.dir, S.sunFixed(scenario.epoch_unix)), ph1 = S.moonPhase(m1.dir, S.sunFixed(scenario.epoch_unix + day));
  check(m0.r > 55 && m0.r < 64.5 && ph0 > 0.7 && ph0 < 0.9 && ph1 < ph0,
    `the Moon: ${m0.r.toFixed(1)} Earth radii away, ${(ph0 * 100).toFixed(0)} % lit and waning (last quarter on 4 January 2024)`);
}

// ---------------------------------------------------------- content pack
console.log('Content pack (web/content, web/img)');
const C = (name) => { try { return JSON.parse(readFileSync(join(web, 'content', name), 'utf8')); } catch { return null; } };
const links = C('links.json'), glossary = C('glossary.json');
const entries = links ? ['contacts', 'energy', 'routing', 'reliability', 'security', 'scenario'].map((k) => links[k]).concat(Object.values(links.extras || {})) : [];
check(links && entries.every((e) => e && e.model && Array.isArray(e.links) && e.links.length && e.links.every((l) => l.title && /^https:\/\//.test(l.url))),
  `links.json: ${entries.length} entries, each with a model name and https links`);
const nodes = [...Object.keys(at.gates), ...at.leaves];
check(glossary && nodes.every((n) => glossary[n] && glossary[n].name), `glossary.json names all ${nodes.length} nodes of the attack tree`);
const exists = (p) => { try { return statSync(join(web, p)).size > 0; } catch { return false; } };
const imgs = ['img/mission-logo-white.svg', 'img/eu-emblem.svg', 'img/paper-comnet2024.jpg', 'fonts/jost.woff', 'js/stars.js', 'vendor/three/addons/postprocessing/UnrealBloomPass.js'];
check(imgs.every(exists), `page assets present: ${imgs.filter((p) => !exists(p)).join(', ') || 'all'}`);
const weigh = (dir) => readdirSync(join(web, dir), { recursive: true }).reduce((s, f) => { const st = statSync(join(web, dir, f)); return s + (st.isFile() ? st.size : 0); }, 0);
const pageBytes = ['index.html', 'css', 'js', 'data', 'content', 'img', 'tex', 'vendor', 'fonts', 'audio'].reduce((s, p) => s + (p.includes('.') ? statSync(join(web, p)).size : weigh(p)), 0);
check(pageBytes < 6e6, `page weight without screenshots: ${(pageBytes / 1e6).toFixed(2)} MB (limit 6 MB)`);


// ------------------------------------------------------------------ sound
console.log('Sound (web/audio, js/audio.js)');
const bed = (() => { try { return JSON.parse(readFileSync(join(web, 'audio', 'bed.json'), 'utf8')); } catch { return null; } })();
check(bed && near(bed.loopEnd - bed.loopStart, bed.loopSeconds, 1e-9) && near(bed.chords.length * bed.chordSeconds, bed.loopSeconds, 1e-9),
  `bed.json: loop ${bed && bed.loopSeconds} s from ${bed && bed.loopStart} s, ${bed && bed.chords.length} chords of ${bed && bed.chordSeconds} s`);
const audioBytes = weigh('audio');
check(exists(`audio/${bed ? bed.file : 'bed.m4a'}`) && audioBytes < 1.05e6, `web/audio: ${(audioBytes / 1e3).toFixed(0)} kB (limit about 1 MB)`);
const A = await import(join(web, 'js', 'audio.js'));
check(bed && JSON.stringify(A.DEFAULT_META.chords) === JSON.stringify(bed.chords) && A.DEFAULT_META.loopSeconds === bed.loopSeconds,
  'audio.js plays the cues in the chords of bed.json');
check(bed && bed.lufs < -14 && bed.lufs > -26, `bed file level ${bed && bed.lufs} LUFS; the page plays it at -30 LUFS`);
const tones = bed ? bed.chords.flatMap((c) => c.tones) : [];
check(tones.length && Math.max(...tones) + 12 <= 93, `cue notes stay below ${(440 * 2 ** ((Math.max(...tones) + 12 - 69) / 12)).toFixed(0)} Hz (top chord tone an octave up)`);

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
