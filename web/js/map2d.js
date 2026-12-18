// The scene without WebGL: the same snapshot on a flat map (Canvas 2D), with the
// same labels, hotspots and floating tags as the globe, so that every challenge can
// be played. Used when the browser has no WebGL, and on request with ?r=2d.
//
// Map grid: equirectangular, longitude -150..30 E across, latitude -85..35 N down,
// one scale for both axes; the map is centred in the part of the screen that the
// HUD leaves free (setInsets).

import { COLORS, circlePoints, latLon, satPosition, visibilityAngle } from './world.js';
import { createLabels } from './labels.js';

const LON0 = -150, LON1 = 30, LAT0 = -85, LAT1 = 35;
const LABEL_OFFSETS = [[-50, 4], [12, 8], [12, -22]];

export function createMap(host, labelHost, data) {
  const { scenario } = data;
  const canvas = document.createElement('canvas');
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const img = new Image();
  img.src = 'tex/earth_day.jpg';
  img.onload = () => { api.dirty = true; };
  let W = 1, H = 1, s = 1, ox = 0, oy = 0;
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const X = (lon) => ox + (lon - LON0) * s, Y = (lat) => oy + (LAT1 - lat) * s;
  const path = (pts, close) => {
    ctx.beginPath();
    let prev = null;
    for (const [lat, lon] of pts) {
      if (prev === null || Math.abs(lon - prev) > 180) ctx.moveTo(X(lon), Y(lat)); else ctx.lineTo(X(lon), Y(lat));
      prev = lon;
    }
    if (close) ctx.closePath();
  };
  const dot = (lat, lon, r, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(X(lon), Y(lat), r, 0, 7); ctx.fill(); };
  const labels = createLabels(labelHost, scenario, (kind, i, el) => api.onPick && api.onPick(kind, i, el));
  let pos = [];
  const gs = scenario.stations.map((st) => [st.lat, st.lon]);
  const node = (n) => (n < 3 ? pos[n] : gs[n - 3]);
  const at = (p) => (p ? [X(p[1]), Y(p[0])] : null);
  const locate = (a) => {
    if (!a) return null;
    if (a.sat != null) return at(pos[a.sat]);
    if (a.station != null) return at(gs[a.station]);
    if (a.ll) return at(a.ll);
    if (a.node != null) return at(node(a.node));
    return null;
  };

  const api = {
    dirty: true, kind: '2d', camera: null, labels, idle: false, tier: '2d', onPick: null, flying: false,
    resize() {
      W = host.clientWidth || window.innerWidth; H = host.clientHeight || window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const fw = W - insets.left - insets.right, fh = H - insets.top - insets.bottom;
      s = Math.max(fw / (LON1 - LON0), fh / (LAT1 - LAT0)) * 1.15;
      ox = insets.left + (fw - (LON1 - LON0) * s) / 2 + 0.18 * (LON1 - LON0) * s * 0.4;
      oy = insets.top + (fh - (LAT1 - LAT0) * s) / 2 - 0.1 * fh;
      api.dirty = true;
    },
    setInsets(o) { Object.assign(insets, o); api.resize(); },
    setTier() {},
    lookAt() {}, flyTo() {},
    screenOf(kind, i) { return kind === 'sat' ? at(pos[i]) : kind === 'station' ? at(gs[i]) : null; },
    subSatellite(i) { return pos[i] || [0, 0]; },
    frameStats() { return { n: 0, mean: 0, p95: 0 }; },
    retarget() {},
    render(snap, view = {}, now = performance.now()) {
      ctx.fillStyle = '#03060e';
      ctx.fillRect(0, 0, W, H);
      if (img.complete && img.naturalWidth) {
        const iw = img.naturalWidth, ih = img.naturalHeight;
        ctx.globalAlpha = 0.8;
        ctx.drawImage(img, ((LON0 + 180) / 360) * iw, ((90 - LAT1) / 180) * ih, ((LON1 - LON0) / 360) * iw, ((LAT1 - LAT0) / 180) * ih, X(LON0), Y(LAT1), (LON1 - LON0) * s, (LAT1 - LAT0) * s);
        ctx.globalAlpha = 1;
      }
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = COLORS.aoi;
      ctx.fillStyle = 'rgba(255,169,77,0.10)';
      path(scenario.aoi.polygon, true); ctx.fill(); ctx.stroke();
      const hot = new Set(snap.sar.map((c) => c.target));
      scenario.aoi.targets.forEach((p, i) => dot(p[0], p[1], hot.has(i) ? 3 : 1.6, hot.has(i) ? '#ffd966' : '#8c5c29'));

      pos = snap.sats.map((x) => latLon(x.pos));
      const flash = view.flash, flashOn = flash && Math.sin(now / 110) > -0.2;
      scenario.stations.forEach((st, g) => {
        const tracking = view.tracking ? view.tracking[g] : false;
        const fl = flash && flash.has(12 + g);
        ctx.strokeStyle = fl || snap.stationDown[g] ? COLORS.bad : tracking ? COLORS.bundle : COLORS.gsl;
        ctx.globalAlpha = fl ? (flashOn ? 1 : 0.3) : tracking || (!view.hideContacts && snap.gsl.some((c) => c.station === g)) ? 0.95 : 0.45;
        ctx.lineWidth = tracking ? 2.5 : 1.5;
        path(circlePoints(st.lat, st.lon, visibilityAngle(scenario, st), 1).map(latLon), true); ctx.stroke();
        ctx.globalAlpha = 1;
      });
      ctx.lineWidth = 1;
      snap.sats.forEach((x) => {
        const pts = [];
        for (let j = -15; j <= 46; j++) pts.push(latLon(satPosition(scenario, data.orbit, x.id, Math.max(0, Math.min(scenario.duration_s, snap.t + j * 120)))));
        ctx.strokeStyle = 'rgba(160,190,255,0.35)';
        path(pts, false); ctx.stroke();
      });
      const link = (a, b, color, w, dash) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash ? [5, 4] : []); ctx.beginPath(); ctx.moveTo(X(a[1]), Y(a[0])); ctx.lineTo(X(b[1]), Y(b[0])); ctx.stroke(); ctx.setLineDash([]); };
      const en = view.energy;
      for (const c of snap.sar) if (!en || en.sat !== c.sat || en.task.sar) link(pos[c.sat], scenario.aoi.targets[c.target], COLORS.sar, 1);
      for (const c of snap.gsl) {
        if (view.hideContacts && !(view.tracking && view.tracking[c.station])) continue;
        const dim = en && c.sat === en.sat && en.task.gsl !== c.station;
        link(pos[c.sat], gs[c.station], dim ? 'rgba(95,224,138,0.3)' : COLORS.gsl, dim ? 1 : 2.5);
      }
      for (const c of snap.isl) {
        const dim = en && (c.a === en.sat || c.b === en.sat) && !en.task.isl;
        link(pos[c.a], pos[c.b], dim ? 'rgba(90,200,250,0.3)' : COLORS.isl, dim ? 1 : 2);
      }
      const anim = view.bundleAnim;
      if (view.hop) link(node(view.hop[0]), node(view.hop[1]), anim && anim.lost && anim.k > 0.5 ? COLORS.bad : COLORS.bundle, 4, anim && anim.lost && anim.k > 0.5);

      scenario.stations.forEach((st, g) => dot(st.lat, st.lon, 4.5, snap.stationDown[g] ? COLORS.bad : COLORS.station));
      snap.sats.forEach((x, i) => {
        const fl = flash && [0, 1, 2, 3].some((j) => flash.has(4 * i + j));
        dot(pos[i][0], pos[i][1], view.focusSat === i ? 6 : 4.5, fl && flashOn ? COLORS.bad : x.dead ? '#666b73' : x.sunlit ? COLORS.sat : COLORS.eclipse);
        const p = at(pos[i]);
        labels.place(labels.sats[i], p[0] + LABEL_OFFSETS[i][0], p[1] + LABEL_OFFSETS[i][1], true);
        labels.sats[i].classList.toggle('dead', x.dead);
      });
      scenario.stations.forEach((st, g) => {
        const p = at(gs[g]);
        labels.place(labels.stations[g], p[0] + 10, p[1] - 10, true);
        labels.stations[g].classList.toggle('dead', snap.stationDown[g]);
        labels.stations[g].classList.toggle('on', Boolean(view.tracking && view.tracking[g]));
      });
      const ap = at([-38.5, -46.7]);
      labels.place(labels.aoi, ap[0] + 8, ap[1] - 6, view.aoiLabel !== false);

      let bp = null;
      if (anim) {
        const a = node(anim.from), b = node(anim.to), k = anim.lost ? Math.min(anim.k, 0.5) : anim.k;
        if (!(anim.lost && anim.k > 0.5)) bp = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      } else if (view.bundleNode != null) bp = node(view.bundleNode);
      if (bp) {
        ctx.strokeStyle = COLORS.bundle; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(X(bp[1]), Y(bp[0]), 10, 0, 7); ctx.stroke();
        dot(bp[0], bp[1], 4, COLORS.bundle);
      }
      if (en && en.soc != null) {
        const p = at(pos[en.sat]);
        ctx.lineWidth = 4; ctx.strokeStyle = '#2a3650';
        ctx.beginPath(); ctx.arc(p[0], p[1], 15, 0, 7); ctx.stroke();
        ctx.strokeStyle = en.socColor || COLORS.gsl;
        ctx.beginPath(); ctx.arc(p[0], p[1], 15, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.max(0, Math.min(1, en.soc))); ctx.stroke();
      }
      labels.tags(view.tags, locate);
    },
  };
  api.resize();
  return api;
}
