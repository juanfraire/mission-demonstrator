// Pass telemetry: one card per station while a satellite is in view, as on the screens
// of a ground station. A polar sky plot of the pass (the horizon outside, the zenith in
// the middle, north up), the look angles, range and range rate from CPD's positions,
// and the Doppler shift, path loss, SNR and data rate with the link budget of the SARE
// paper (logic.js). Below, the Doppler curve of the whole pass with the moment marked.
// The card follows the satellite the antenna tracks (snap.track, world.js).

import { h } from './ui.js';
import { satState, lookAngles, linkBudget, GSL_LINK, hhmm } from './logic.js';
import { COLORS } from './world.js';

const SKY = 92, DOP_H = 30;   // sky plot and Doppler strip (px)

export function createTelemetry(host, data) {
  const { scenario } = data;
  const cache = new Map();          // the samples of each pass, by formation, satellite, station and start
  const cards = new Map();          // the cards on screen, by station
  let lastDraw = 0;

  // the pass a satellite is on over a station at time t, and its samples every 10 s
  const passOf = (sat, g, t) => {
    const st = scenario.stations[g], id = scenario.sats[sat].id;
    const c = data.orbit.gsl.find((x) => x[0] === id && x[1] === st.id && x[2] <= t && t < x[3]);
    if (!c) return null;
    const key = `${data.orbit.formation}:${id}:${st.id}:${c[2]}`;
    if (!cache.has(key)) {
      const pts = [];
      for (let u = c[2]; u <= c[3] + 0.01; u += Math.max(5, (c[3] - c[2]) / 90)) {
        const a = lookAngles(scenario, st, satState(data.orbit, id, Math.min(u, c[3])));
        pts.push({ t: Math.min(u, c[3]), az: a.az, el: a.el, dop: linkBudget(a.range, a.rate).doppler_hz });
      }
      const max = pts.reduce((m, p) => (p.el > m.el ? p : m), pts[0]);
      // the strip's scale: the pass's own largest shift, so low and high passes both fill it
      const dopMax = Math.max(40e3, ...pts.map((p) => Math.abs(p.dop))) * 1.12;
      cache.set(key, { start: c[2], end: c[3], pts, maxEl: max.el, dopMax });
    }
    return cache.get(key);
  };

  const canvas = (w, hgt, cls) => {
    const c = h('canvas', { class: cls, width: w, height: hgt });
    c.style.width = `${w}px`; c.style.height = `${hgt}px`;
    return c;
  };
  const fitDpr = (c, w, hgt) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr); }
    const x = c.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, w, hgt);
    return x;
  };

  const makeCard = (g) => {
    const v = (label, cls = '') => {
      const val = h('b', { class: `num ${cls}` }, '');
      return [h('div', { class: 'tm-k' }, h('span', {}, label), val), val];
    };
    const [elRow, el] = v('EL'), [azRow, az] = v('AZ'), [rgRow, rg] = v('Range'), [rrRow, rr] = v('Rate');
    const [dpRow, dp] = v('Doppler', 'dop'), [plRow, pl] = v('Path loss'), [snRow, sn] = v('SNR'), [brRow, br] = v('Data', 'ok');
    const sat = h('b', { class: 'tm-sat' }, ''), los = h('span', { class: 'tm-los num' }, ''), times = h('span', { class: 'tm-times num' }, '');
    const sky = canvas(SKY, SKY, 'tm-sky'), dop = canvas(240, DOP_H, 'tm-dop');
    const el0 = h('div', { class: 'tm-card glass', role: 'group', 'aria-label': `${scenario.stations[g].name} pass telemetry` },
      h('div', { class: 'tm-head' }, h('i', { class: 'tm-dot' }), h('b', {}, scenario.stations[g].name), h('span', { class: 'tm-arrow', 'aria-label': 'from' }, '←'), sat, los),
      h('div', { class: 'tm-body' }, sky, h('div', { class: 'tm-grid' }, elRow, azRow, rgRow, rrRow, dpRow, plRow, snRow, brRow)),
      h('div', { class: 'tm-strip' }, h('span', { class: 'tm-k2' }, 'Doppler'), times),
      dop,
      h('div', { class: 'tm-foot' }, `X band ${(GSL_LINK.f_hz / 1e9).toFixed(2)} GHz · link budget of the SARE paper`));
    host.append(el0);
    requestAnimationFrame(() => el0.classList.add('in'));
    return { g, el: el0, sat, los, times, sky, dop, vals: { el, az, rg, rr, dp, pl, sn, br } };
  };

  const drawSky = (card, pass, now) => {
    const x = fitDpr(card.sky, SKY, SKY), c = SKY / 2, R0 = SKY / 2 - 9;
    const at = (p) => { const r = (R0 * (90 - Math.max(0, p.el))) / 90, a = (p.az * Math.PI) / 180; return [c + r * Math.sin(a), c - r * Math.cos(a)]; };
    x.strokeStyle = 'rgba(160,190,255,0.22)'; x.lineWidth = 1;
    for (const e of [0, 30, 60]) { x.beginPath(); x.arc(c, c, (R0 * (90 - e)) / 90, 0, 7); x.stroke(); }
    x.beginPath(); x.moveTo(c - R0, c); x.lineTo(c + R0, c); x.moveTo(c, c - R0); x.lineTo(c, c + R0); x.stroke();
    // the station's 5° mask, dashed, just inside the horizon
    x.setLineDash([2, 3]); x.strokeStyle = 'rgba(95,224,138,0.35)';
    x.beginPath(); x.arc(c, c, (R0 * (90 - scenario.stations[card.g].min_elevation_deg)) / 90, 0, 7); x.stroke(); x.setLineDash([]);
    x.fillStyle = '#7d8ca6'; x.font = '600 8.5px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('N', c, 4.5); x.fillText('S', c, SKY - 4); x.fillText('E', SKY - 4, c); x.fillText('W', 4.5, c);
    const t = card.t;
    // the pass: the part flown bright, the rest dim and dashed
    const past = pass.pts.filter((p) => p.t <= t), rest = pass.pts.filter((p) => p.t >= t);
    x.lineCap = 'round';
    x.setLineDash([2, 3]); x.strokeStyle = 'rgba(95,224,138,0.45)'; x.lineWidth = 1.2;
    x.beginPath(); rest.forEach((p, i) => { const [u, v] = at(p); i ? x.lineTo(u, v) : x.moveTo(u, v); }); x.stroke(); x.setLineDash([]);
    x.strokeStyle = COLORS.gsl; x.lineWidth = 2; x.shadowColor = COLORS.gsl; x.shadowBlur = 6;
    x.beginPath(); past.forEach((p, i) => { const [u, v] = at(p); i ? x.lineTo(u, v) : x.moveTo(u, v); }); x.stroke();
    x.shadowBlur = 0;
    const [u, v] = at(card.now);
    const pulse = 0.5 + 0.5 * Math.sin(now / 180);
    x.strokeStyle = `rgba(255,255,255,${0.35 + 0.4 * pulse})`; x.lineWidth = 1;
    x.beginPath(); x.arc(u, v, 5 + 2 * pulse, 0, 7); x.stroke();
    x.fillStyle = '#fff'; x.shadowColor = '#fff'; x.shadowBlur = 8;
    x.beginPath(); x.arc(u, v, 2.6, 0, 7); x.fill(); x.shadowBlur = 0;
  };

  const drawDoppler = (card, pass) => {
    const w = card.dop.clientWidth || 240, x = fitDpr(card.dop, w, DOP_H), mid = DOP_H / 2;
    const px = (t) => 2 + ((t - pass.start) / Math.max(1, pass.end - pass.start)) * (w - 4);
    const py = (d) => mid - (d / pass.dopMax) * (mid - 3);
    x.strokeStyle = 'rgba(160,190,255,0.16)'; x.lineWidth = 1;
    x.beginPath(); x.moveTo(0, mid + 0.5); x.lineTo(w, mid + 0.5); x.stroke();
    x.fillStyle = 'rgba(90,200,250,0.10)';
    x.beginPath(); x.moveTo(px(pass.start), mid);
    pass.pts.forEach((p) => x.lineTo(px(p.t), py(p.dop)));
    x.lineTo(px(pass.end), mid); x.closePath(); x.fill();
    x.strokeStyle = 'rgba(90,200,250,0.45)'; x.lineWidth = 1.2;
    x.beginPath(); pass.pts.forEach((p, i) => (i ? x.lineTo(px(p.t), py(p.dop)) : x.moveTo(px(p.t), py(p.dop)))); x.stroke();
    x.strokeStyle = COLORS.isl; x.lineWidth = 2; x.shadowColor = COLORS.isl; x.shadowBlur = 5;
    x.beginPath(); pass.pts.filter((p) => p.t <= card.t).forEach((p, i) => (i ? x.lineTo(px(p.t), py(p.dop)) : x.moveTo(px(p.t), py(p.dop)))); x.stroke();
    x.shadowBlur = 0;
    const cx = px(card.t), cy = py(card.budget.doppler_hz);
    x.fillStyle = 'rgba(255,255,255,0.5)'; x.fillRect(cx - 0.5, 2, 1, DOP_H - 4);
    x.fillStyle = '#fff'; x.beginPath(); x.arc(cx, cy, 2.6, 0, 7); x.fill();
  };

  const fmt = (n, d = 1) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const signed = (n, d = 1) => `${n >= 0 ? '+' : '−'}${fmt(Math.abs(n), d)}`;
  const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  return {
    // which stations show a card: in Explore and the tour (view.telemetry), and in
    // challenge 1 only for a station whose antenna the player has switched on
    update(snap, view, now = performance.now(), phone = false) {
      const want = new Map();
      if (snap.track) snap.track.forEach((tr, g) => {
        if (!tr || snap.stationDown[g]) return;
        const allowed = view.hideContacts ? Boolean(view.tracking && view.tracking[g]) : Boolean(view.telemetry);
        if (allowed) want.set(g, tr);
      });
      for (const [g, card] of cards) if (!want.has(g)) { cards.delete(g); card.el.classList.remove('in'); setTimeout(() => card.el.remove(), 350); }
      host.classList.toggle('compact', phone);
      if (!want.size) return;
      if (now - lastDraw < 66 && [...want.keys()].every((g) => cards.has(g) && cards.get(g).sat.textContent === snap.sats[want.get(g).sat].name)) {
        for (const card of cards.values()) if (card.pass) drawSky(card, card.pass, now);   // keep the pulse smooth
        return;
      }
      lastDraw = now;
      for (const [g, tr] of want) {
        let card = cards.get(g);
        if (!card) { card = makeCard(g); cards.set(g, card); }
        const pass = passOf(tr.sat, g, snap.t);
        const st = scenario.stations[g], id = scenario.sats[tr.sat].id;
        const a = lookAngles(scenario, st, satState(data.orbit, id, snap.t));
        const b = linkBudget(a.range, a.rate);
        Object.assign(card, { t: snap.t, now: a, budget: b, pass });
        card.sat.textContent = snap.sats[tr.sat].name;
        const V = card.vals;
        V.el.textContent = `${fmt(a.el)}°`;
        V.az.textContent = `${fmt(a.az, 0)}°`;
        V.rg.textContent = `${fmt(a.range, 0)} km`;
        V.rr.textContent = `${signed(a.rate, 2)} km/s`;
        V.dp.textContent = `${signed(b.doppler_hz / 1e3)} kHz`;
        V.pl.textContent = `${fmt(b.fspl_db)} dB`;
        V.sn.textContent = `${fmt(b.snr_db)} dB`;
        V.br.textContent = `${fmt(b.rate_bps / 1e6, 0)} Mbit/s`;
        V.br.title = b.capped ? 'The radio\'s cap: Shannon allows more at this SNR' : 'Shannon capacity at this SNR';
        if (pass) {
          card.los.textContent = `LOS in ${mmss(Math.max(0, pass.end - snap.t))}`;
          card.times.textContent = `AOS ${hhmm(pass.start)} · max ${fmt(pass.maxEl, 0)}° · LOS ${hhmm(pass.end)}`;
          if (!phone) { drawSky(card, pass, now); drawDoppler(card, pass); }
        }
      }
    },
    clear() { for (const card of cards.values()) card.el.remove(); cards.clear(); },
  };
}
