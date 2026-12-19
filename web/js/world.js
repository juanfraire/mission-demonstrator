// The state of the world at one instant, read from the baked CPD data. Both
// renderers (scene.js in WebGL, map2d.js on a 2D canvas) draw this snapshot.

import { satState, lookAngles } from './logic.js';

export const COLORS = {
  gsl: '#5fe08a', isl: '#5ac8fa', sar: '#ffa94d', bundle: '#ffd84d', bad: '#ff6b6b',
  sat: '#ffffff', eclipse: '#7f93b5', station: '#e8eef8', aoi: '#ffa94d',
};

const D2R = Math.PI / 180;

export function ecef(lat, lon, r) {
  const a = lat * D2R, o = lon * D2R;
  return [r * Math.cos(a) * Math.cos(o), r * Math.cos(a) * Math.sin(o), r * Math.sin(a)];
}

export function latLon(p) {
  const r = Math.hypot(p[0], p[1], p[2]);
  return [Math.asin(p[2] / r) / D2R, Math.atan2(p[1], p[0]) / D2R];
}

// Satellite position (Earth-fixed, km) at time t: the one-minute samples of CPD,
// interpolated and put back on the orbit radius (circular orbit).
export function satPosition(scenario, orbit, sat, t) {
  const p = orbit.pos[sat];
  const x = Math.max(0, Math.min(t, (orbit.n - 1) * orbit.step_s)) / orbit.step_s;
  const i = Math.min(Math.floor(x), orbit.n - 2), f = x - i;
  const v = [0, 1, 2].map((k) => p[3 * i + k] * (1 - f) + p[3 * i + 3 + k] * f);
  const n = Math.hypot(v[0], v[1], v[2]), r = scenario.earth_radius_km + scenario.altitude_km;
  return v.map((c) => (c * r) / n);
}

// Latitude and longitude under satellite `sat` (scenario id) at time t.
export function subPoint(scenario, orbit, sat, t) {
  return latLon(satPosition(scenario, orbit, sat, t));
}

export function sunDirection(orbit, t) {
  const n = orbit.sun.length / 3;
  const x = Math.max(0, t) / orbit.sun_step_s, i = Math.min(Math.floor(x), n - 2), f = x - i;
  const v = [0, 1, 2].map((k) => orbit.sun[3 * i + k] * (1 - f) + orbit.sun[3 * i + 3 + k] * f);
  const m = Math.hypot(v[0], v[1], v[2]);
  return v.map((c) => c / m);
}

// Half-angle (degrees, seen from the Earth's centre) of the cap in which a satellite
// at the orbit altitude is above a station's minimum elevation.
export function visibilityAngle(scenario, station) {
  const e = station.min_elevation_deg * D2R, R = scenario.earth_radius_km;
  return (Math.acos((R / (R + scenario.altitude_km)) * Math.cos(e)) - e) / D2R;
}

// Points of the small circle at angular distance `ang` around (lat, lon), on radius r.
export function circlePoints(lat, lon, ang, r, n = 96) {
  const c = ecef(lat, lon, 1);
  const east = [-Math.sin(lon * D2R), Math.cos(lon * D2R), 0];
  const north = [c[1] * east[2] - c[2] * east[1], c[2] * east[0] - c[0] * east[2], c[0] * east[1] - c[1] * east[0]];
  const ca = Math.cos(ang * D2R), sa = Math.sin(ang * D2R), out = [];
  for (let i = 0; i < n; i++) {
    const th = (2 * Math.PI * i) / n, ce = Math.cos(th) * sa, sn = Math.sin(th) * sa;
    out.push([0, 1, 2].map((k) => r * (c[k] * ca + east[k] * ce + north[k] * sn)));
  }
  return out;
}

const within = (c, t, s, e) => t >= c[s] && t < c[e];

// view (all optional): failed = Set of failed fault-tree component indices.
export function snapshot(data, t, view = {}) {
  const { scenario, orbit } = data;
  const failed = view.failed || null;
  const down = (i) => failed && failed.has(i);
  const sats = scenario.sats.map((s, k) => ({
    id: s.id, name: s.name, k,
    pos: satPosition(scenario, orbit, s.id, t),
    sunlit: orbit.sun_windows[s.id].some((w) => t >= w[0] && t < w[1]),
    dead: down(4 * k),
  }));
  const gsl = [], sar = [], isl = [];
  for (const c of orbit.gsl) {
    if (!within(c, t, 2, 3)) continue;
    const k = c[0] - 1, g = c[1] === scenario.stations[0].id ? 0 : 1;
    if (down(4 * k) || down(4 * k + 2) || down(12 + g)) continue;
    gsl.push({ sat: k, station: g });
  }
  for (const c of orbit.aoi) {
    if (!within(c, t, 2, 3)) continue;
    const k = c[0] - 1;
    if (down(4 * k) || down(4 * k + 1)) continue;
    sar.push({ sat: k, target: c[1] });
  }
  for (const c of orbit.isl) {
    if (!within(c, t, 2, 3)) continue;
    const a = c[0] - 1, b = c[1] - 1;
    if (down(4 * a) || down(4 * a + 3) || down(4 * b) || down(4 * b + 3)) continue;
    const pa = sats[a].pos, pb = sats[b].pos;
    isl.push({ a, b, range: Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]) });
  }
  // each station's antenna follows the highest satellite in view; between passes it
  // waits for the next pass, whose rise point is given here
  const track = scenario.stations.map((st, g) => {
    let best = null;
    for (const c of gsl) {
      if (c.station !== g) continue;
      const a = lookAngles(scenario, st, satState(orbit, scenario.sats[c.sat].id, t));
      if (!best || a.el > best.el) best = { sat: c.sat, ...a };
    }
    return best;
  });
  const aos = scenario.stations.map((st, g) => {
    if (down(12 + g)) return null;
    const c = orbit.gsl.find((x) => x[1] === st.id && x[2] > t && !down(4 * (x[0] - 1)) && !down(4 * (x[0] - 1) + 2));
    if (!c) return null;
    return { sat: c[0] - 1, t: c[2], ...lookAngles(scenario, st, satState(orbit, c[0], c[2])) };
  });
  return { t, sats, gsl, sar, isl, track, aos, sun: sunDirection(orbit, t), stationDown: [down(12), down(13)] };
}
