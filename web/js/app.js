// MISSION Control: boot, the clock, the dock's timeline, the HUD (card, board, radial
// menu, tips), the modes, the scores, the title sequence and the tour.
// Every number on the page is read from web/data/*.json (tools/bake_web.py); the
// links and the attack-tree names come from web/content/*.json.

import * as L from './logic.js';
import { snapshot, COLORS } from './world.js';
import { h, icon } from './ui.js';
import { aboutContent } from './about.js';
import { createTour } from './tour.js';
import { createSound } from './audio.js';
import { createTelemetry } from './telemetry.js';
import explore from './modes/explore.js';
import contacts from './modes/contacts.js';
import energy from './modes/energy.js';
import routing from './modes/routing.js';
import reliability from './modes/reliability.js';
import security from './modes/security.js';
import scorecard from './modes/scorecard.js';

export const MODES = [
  { id: 'explore', label: 'Explore', mount: explore },
  { id: 'contacts', n: 1, label: 'Contacts', mount: contacts, model: 'Contact Plan Designer', entry: 'D4.5 #6' },
  { id: 'energy', n: 2, label: 'Energy', mount: energy, model: 'Resource-aware scheduler of D1.3', entry: 'D4.5 #3' },
  { id: 'routing', n: 3, label: 'Routing', mount: routing, model: 'Routing under uncertainty, Modest', entry: 'D4.5 #7' },
  { id: 'reliability', n: 4, label: 'Reliability', mount: reliability, model: 'Constellation fault tree, RWTH', entry: 'D4.5 #4 and #5' },
  { id: 'security', n: 5, label: 'Security', mount: security, model: 'CubeSat attack tree', entry: 'D4.5 #10 and #11' },
  { id: 'score', label: 'Score', mount: scorecard },
];
const SPEEDS = [60, 300, 1200];
const STORE = 'mission-control-scores-v1';
const SEEN = 'mission-control-intro-v1';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || params.get('motion') === '0';
const phone = () => window.innerWidth <= 760;
if (reduced) document.documentElement.classList.add('reduced');
const getJSON = async (path) => {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
};
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

// sound: off unless the visitor switches it on (js/audio.js); nothing is created before that
const sound = createSound({ store, params });

async function boot() {
  const panel = $('panel');
  let data;
  try {
    const [scenario, schedule, routingData, ft, at] = await Promise.all(
      ['scenario.json', 'schedule.json', 'routing.json', 'faulttree.json', 'attacktree.json'].map((f) => getJSON(`data/${f}`)));
    const extras = await getJSON('data/extras.json').catch(() => ({}));
    data = { scenario, schedule, routing: routingData, ft, at, extras, orbits: {}, orbit: null };
  } catch (err) {
    document.body.classList.remove('booting');
    $('card-kicker').textContent = 'Error';
    $('card-title').textContent = 'The mission data did not load';
    panel.replaceChildren(h('p', {}, 'Serve this folder over http (for example python3 -m http.server) and bake the data with tools/bake_web.py.'),
      h('p', { class: 'muted small' }, String(err)));
    return;
  }
  // the content pack: links to papers and the attack-tree names (optional)
  const content = { links: {}, glossary: {} };
  await Promise.all([
    getJSON('content/links.json').then((x) => { content.links = x; }).catch(() => {}),
    getJSON('content/glossary.json').then((x) => { content.glossary = x; }).catch(() => {}),
  ]);

  const loadOrbit = async (code) => {
    if (!data.orbits[code]) data.orbits[code] = await getJSON(`data/orbit-${code.toLowerCase()}.json`);
    return data.orbits[code];
  };
  let formation = (params.get('f') || 'ST2').toUpperCase();
  if (!data.scenario.formations.includes(formation)) formation = 'ST2';
  data.orbit = await loadOrbit(formation);

  // ------------------------------------------------------------ renderer
  let renderer;
  let baseNote = '';
  const note = (text) => { $('scene-note').hidden = !text; $('scene-note').textContent = text || ''; };
  const tierParam = params.get('q');
  const touchDevice = matchMedia('(pointer: coarse)').matches;
  try {
    if (params.get('r') === '2d') throw new Error('flat map on request');
    const { createScene } = await import('./scene.js');
    renderer = createScene($('gl'), $('labels'), data, {
      tier: tierParam || (touchDevice || phone() ? 'medium' : 'high'), autoTier: !tierParam, reducedMotion: reduced,
    });
  } catch (err) {
    const { createMap } = await import('./map2d.js');
    $('gl').replaceChildren(); $('labels').replaceChildren();
    renderer = createMap($('gl'), $('labels'), data);
    if (params.get('r') !== '2d') { baseNote = 'WebGL is not available here: flat map instead of the globe.'; console.warn(err); }
    note(baseNote);
  }
  const telemetry = createTelemetry($('telemetry'), data);
  let covOn = null;

  // --------------------------------------------------------------- clock
  const parseT = (v) => {
    if (!v) return null;
    if (v.includes(':')) { const [a, b] = v.split(':').map(Number); return a * 3600 + b * 60; }
    return Number(v);
  };
  let dirty = true;
  // the links on screen, for the sound of links opening and closing (reset on any jump)
  const linkWatch = { keys: null, t: 0, reset: true, failed: 0 };
  const clock = {
    t: parseT(params.get('t')) ?? 9.2 * 3600,
    playing: params.get('paused') !== '1',
    speed: Number(params.get('speed')) || 60,
    locked: false,
    set(t) { clock.t = Math.max(0, Math.min(data.scenario.duration_s - 1, t)); dirty = true; linkWatch.reset = true; },
    play(on) { clock.playing = on; $('play').classList.toggle('paused', !on); $('play').setAttribute('aria-label', on ? 'Pause' : 'Play'); },
    setSpeed(x) { clock.speed = x; $('speed').textContent = `x${x}`; },
    lock(on) { clock.locked = on; $('dock').classList.toggle('locked', on); for (const id of ['play', 'speed', 'next-pass']) $(id).disabled = on; },
  };
  clock.play(clock.playing); clock.setSpeed(clock.speed);
  $('play').onclick = () => clock.play(!clock.playing);
  $('speed').onclick = () => clock.setSpeed(SPEEDS[(SPEEDS.indexOf(clock.speed) + 1) % SPEEDS.length] || 60);
  $('next-pass').onclick = () => {
    const starts = data.orbit.gsl.map((c) => c[2]).sort((a, b) => a - b);
    clock.set((starts.find((s) => s > clock.t + 61) ?? starts[0]) - 60);
  };

  // ------------------------------------------------------------ time bar
  // Grid: label column 58 px; rows CETT, Tolhuin, Radar of equal height; hour ticks below.
  const tl = $('timeline'), tctx = tl.getContext('2d');
  const TL = { left: 58, w: 1, h: 1 };
  const tx = (t) => TL.left + (t / data.scenario.duration_s) * (TL.w - TL.left - 6);
  let lanes = [];
  const computeLanes = () => {
    lanes = [
      ['CETT', L.stationWindows(data.orbit, 101), COLORS.gsl],
      ['Tolhuin', L.stationWindows(data.orbit, 102), COLORS.gsl],
      ['Radar', L.union(Object.values(data.orbit.aoi_merged).flat().map((w) => [...w])), COLORS.sar],
    ];
  };
  computeLanes();
  const rrect = (x, y, w, hh, r) => { tctx.beginPath(); tctx.roundRect ? tctx.roundRect(x, y, w, hh, r) : tctx.rect(x, y, w, hh); tctx.fill(); };
  const drawTimebar = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = tl.clientWidth, hgt = tl.clientHeight;
    if (!w || !hgt) return;
    if (tl.width !== Math.round(w * dpr) || tl.height !== Math.round(hgt * dpr)) { tl.width = Math.round(w * dpr); tl.height = Math.round(hgt * dpr); }
    TL.w = w; TL.h = hgt;
    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tctx.clearRect(0, 0, w, hgt);
    const slim = hgt < 40;
    const axisH = slim ? 0 : 13, rowH = (hgt - axisH) / 3;
    tctx.font = '600 10.5px system-ui, sans-serif'; tctx.textBaseline = 'middle';
    const tv = view.timeline || {};
    if (view.window) {
      tctx.fillStyle = 'rgba(255,84,53,0.10)';
      tctx.fillRect(tx(view.window[0]), 0, tx(view.window[1]) - tx(view.window[0]), hgt - axisH);
    }
    lanes.forEach(([name, wins, color], i) => {
      const y = i * rowH;
      if (!slim) { tctx.fillStyle = '#9eadc6'; tctx.fillText(name, 2, y + rowH / 2); }
      tctx.fillStyle = 'rgba(255,255,255,0.05)';
      rrect(TL.left, y + 2, w - TL.left - 6, rowH - 4, 3);
      const hide = view.hideContacts && i < 2;
      const until = hide ? (tv.reveal != null ? tv.reveal : -1) : Infinity;
      tctx.fillStyle = color;
      tctx.shadowColor = color; tctx.shadowBlur = 6;
      for (const [s, e] of wins) {
        if (s > until) continue;
        rrect(tx(s), y + 3, Math.max(2.5, tx(Math.min(e, until)) - tx(s)), (tv.log && i < 2 ? (rowH - 6) / 2 : rowH - 6), 2);
      }
      tctx.shadowBlur = 0;
      if (tv.log && i < 2) {
        tctx.fillStyle = COLORS.bundle;
        for (const [s, e] of tv.log[i]) rrect(tx(s), y + 3 + (rowH - 6) / 2, Math.max(2, tx(e) - tx(s)), (rowH - 6) / 2, 2);
      }
    });
    if (!slim) {
      tctx.fillStyle = '#7d8ca6'; tctx.textBaseline = 'alphabetic'; tctx.font = '10px system-ui, sans-serif';
      const perHr = (tx(3600) - tx(0)) || 1;
      const step = [3, 6, 12, 24].find((n) => n * perHr >= 38) || 24;
      let lastEnd = -Infinity;
      for (let hr = 0; hr <= 24; hr += step) {
        const x = tx(hr * 3600);
        tctx.fillRect(x, hgt - axisH, 1, 3);
        const lx = Math.max(TL.left, Math.min(x - 13, w - 32));
        if (lx < lastEnd + 4) continue;
        tctx.fillText(`${String(hr).padStart(2, '0')}:00`, lx, hgt - 1);
        lastEnd = lx + 30;
      }
    }
    const cx = tx(clock.t);
    tctx.fillStyle = '#ffffff'; tctx.shadowColor = '#fff'; tctx.shadowBlur = 8;
    tctx.fillRect(cx - 1, 0, 2, hgt - axisH);
    tctx.beginPath(); tctx.arc(cx, 3, 3.5, 0, 7); tctx.fill();
    tctx.shadowBlur = 0;
  };
  const scrub = (e) => {
    if (clock.locked) return;
    const r = tl.getBoundingClientRect();
    clock.set(((e.clientX - r.left - TL.left) / (r.width - TL.left - 6)) * data.scenario.duration_s);
  };
  let scrubbing = false;
  tl.addEventListener('pointerdown', (e) => { scrubbing = true; tl.setPointerCapture(e.pointerId); scrub(e); });
  tl.addEventListener('pointermove', (e) => { if (scrubbing) scrub(e); });
  tl.addEventListener('pointerup', () => { scrubbing = false; });
  tl.addEventListener('pointercancel', () => { scrubbing = false; });

  // --------------------------------------------------------------- scores
  let scores = params.get('reset') === '1' ? {} : store.get(STORE, {});
  const saveScores = () => store.set(STORE, scores);
  if (params.get('reset') === '1') { saveScores(); params.delete('reset'); }
  let lastTotal = -1;
  const drawSteps = () => {
    $('steps').replaceChildren(...MODES.map((m) => h('button', {
      type: 'button', class: `${m.id === mode ? 'active' : ''} ${m.n && scores[m.id] ? 'done' : ''}`, 'data-mode': m.id,
      'aria-current': m.id === mode ? 'step' : null, title: m.n ? `Challenge ${m.n}: ${m.label}` : m.label, onclick: () => go(m.id),
    }, m.n ? h('span', { class: 'n' }, m.n) : icon(m.id), h('span', { class: 'lbl' }, m.label),
    m.n && scores[m.id] ? h('span', { class: 'pts' }, scores[m.id].points) : null)));
    const active = $('steps').querySelector('.active');
    if (active && active.scrollIntoView && phone()) active.scrollIntoView({ block: 'nearest', inline: 'center' });
    const total = MODES.filter((m) => m.n).reduce((a, m) => a + (scores[m.id] ? scores[m.id].points : 0), 0);
    $('total').firstChild.textContent = total;
    if (lastTotal >= 0 && total !== lastTotal) { $('total').classList.add('bump'); setTimeout(() => $('total').classList.remove('bump'), 350); }
    lastTotal = total;
  };

  // ------------------------------------------------------------ the HUD
  const card = $('card'), board = $('board');
  let sheet = 'peek';
  const layout = () => {
    const vh = window.innerHeight;
    if (phone()) {
      const headH = card.querySelector('.card-head').offsetHeight + 6;
      const natural = headH + panel.scrollHeight + 18;
      const peekMax = vh * (board.hidden ? 0.40 : 0.30);
      const peek = Math.min(natural, peekMax), full = Math.min(natural, vh * 0.84);
      const hgt = card.hidden ? 0 : sheet === 'full' ? Math.max(peek, full) : peek;
      document.documentElement.style.setProperty('--sheet-h', `${Math.round(hgt)}px`);
      card.classList.toggle('can-grow', full > peek + 4);
    } else document.documentElement.style.setProperty('--sheet-h', '0px');
    const bh = board.hidden ? 0 : board.offsetHeight + 12;
    document.documentElement.style.setProperty('--board-h', `${bh}px`);
    const m = phone() ? 8 : 12;
    const dockR = $('dock').getBoundingClientRect(), topR = $('top').getBoundingClientRect();
    const ins = { top: topR.bottom + m, left: 0, right: 0, bottom: window.innerHeight - dockR.top + m };
    if (!board.hidden) ins.bottom = window.innerHeight - board.getBoundingClientRect().top + m;
    if (!phone() && !card.hidden && !card.classList.contains('folded') && !document.body.classList.contains('tour-on')) ins.right = card.offsetWidth + 2 * m;
    if (document.body.classList.contains('intro-on')) Object.assign(ins, { top: 0, bottom: 0, right: 0 });
    if (document.body.classList.contains('tour-on')) ins.bottom = Math.min(ins.bottom, window.innerHeight * 0.28);
    renderer.setInsets(ins);
  };
  let layoutQueued = false;
  const queueLayout = () => { if (layoutQueued) return; layoutQueued = true; requestAnimationFrame(() => { layoutQueued = false; layout(); }); };
  new ResizeObserver(queueLayout).observe(panel);
  new ResizeObserver(queueLayout).observe(board);
  window.addEventListener('resize', () => { renderer.resize(); queueLayout(); dirty = true; });
  $('card-fold').onclick = () => {
    const f = card.classList.toggle('folded');
    $('card-fold').setAttribute('aria-expanded', String(!f));
    queueLayout();
  };
  card.querySelector('.card-head').addEventListener('click', (e) => { if (card.classList.contains('folded') && !e.target.closest('button')) $('card-fold').click(); });
  // the bottom sheet: tap the handle to grow or shrink it, or drag it
  {
    const hd = $('card-handle');
    let y0 = null, moved = false;
    hd.addEventListener('pointerdown', (e) => { y0 = e.clientY; moved = false; hd.setPointerCapture(e.pointerId); });
    hd.addEventListener('pointermove', (e) => { if (y0 != null && Math.abs(e.clientY - y0) > 14) moved = true; });
    hd.addEventListener('pointerup', (e) => {
      if (y0 == null) return;
      const dy = e.clientY - y0; y0 = null;
      sheet = moved ? (dy < 0 ? 'full' : 'peek') : sheet === 'full' ? 'peek' : 'full';
      layout();
    });
  }

  // radial menu round a satellite or station, following it on screen
  let radial = null;
  const closeRadial = () => { radial = null; $('radial').hidden = true; $('radial').replaceChildren(); };
  const openRadial = (anchor, items) => {
    radial = { anchor, items };
    const host = $('radial');
    host.hidden = false;
    const n = items.length, rad = n > 2 ? 78 : 64;
    host.replaceChildren(h('div', { class: 'hub' }), ...items.map((it, k) => {
      const a = -Math.PI / 2 + (2 * Math.PI * k) / n;
      const b = h('button', { type: 'button', class: it.cls || '', style: `left:${(Math.cos(a) * rad * 1.25).toFixed(0)}px;top:${(Math.sin(a) * rad).toFixed(0)}px;animation-delay:${k * 40}ms`, onclick: (e) => { e.stopPropagation(); it.onclick(); } },
        it.icon ? icon(it.icon) : null, it.label);
      return b;
    }), h('button', { type: 'button', class: 'close', 'aria-label': 'Close', style: 'left:0;top:0', onclick: closeRadial }, '×'));
    host.querySelector('button').focus({ preventScroll: true });
    // the menu's extent round its hub, so it can be kept inside the window
    const ext = [0, 0, 0, 0];
    for (const b of host.querySelectorAll('button')) {
      const l = parseFloat(b.style.left) || 0, t = parseFloat(b.style.top) || 0;
      ext[0] = Math.min(ext[0], l - b.offsetWidth / 2); ext[1] = Math.max(ext[1], l + b.offsetWidth / 2);
      ext[2] = Math.min(ext[2], t - b.offsetHeight / 2); ext[3] = Math.max(ext[3], t + b.offsetHeight / 2);
    }
    radial.ext = ext;
    placeRadial();
  };
  const placeRadial = () => {
    if (!radial) return;
    const p = renderer.screenOf(radial.anchor.kind, radial.anchor.i);
    if (!p) { $('radial').style.opacity = '0.3'; return; }
    $('radial').style.opacity = '1';
    const [l, r, t, b] = radial.ext || [-110, 110, -110, 110], m = 8;
    const x = Math.max(m - l, Math.min(window.innerWidth - m - r, p[0])), y = Math.max(m - t, Math.min(window.innerHeight - m - b, p[1]));
    $('radial').style.transform = `translate(${x}px, ${y}px)`;
  };
  $('gl').addEventListener('pointerdown', () => { if (radial) closeRadial(); });

  // tooltips
  const tip = {
    show(anchor, nodeOrHtml, o = {}) {
      const t = $('tip');
      t.replaceChildren();
      if (typeof nodeOrHtml === 'string') t.innerHTML = nodeOrHtml; else t.append(nodeOrHtml);
      t.hidden = false;
      t.classList.toggle('interactive', Boolean(o.interactive));
      const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
      const tw = t.offsetWidth, th = t.offsetHeight;
      let x = r.left + r.width / 2 - tw / 2, y = r.top - th - 10;
      if (y < 60) y = r.bottom + 10;
      x = Math.max(8, Math.min(window.innerWidth - tw - 8, x));
      y = Math.max(8, Math.min(window.innerHeight - th - 8, y));
      t.style.left = `${x}px`; t.style.top = `${y}px`;
    },
    hide() { $('tip').hidden = true; },
  };
  let toastTimer = 0;
  const toast = (text) => {
    const t = $('toast'); t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  };

  // ---------------------------------------------------------------- modes
  let mode = null, current = null, view = {};
  const seed = Number(params.get('seed')) || (Date.now() & 0xffffffff);
  const ctx = {
    data, content, panel, clock, params, MODES, reduced, store,
    get view() { return view; },
    get scores() { return scores; },
    get phone() { return phone(); },
    random: L.rng(seed),
    redraw() { dirty = true; },
    card(head) {
      $('card-kicker').replaceChildren(...[].concat(head.kicker || []));
      $('card-title').textContent = head.title || '';
      card.classList.remove('enter'); void card.offsetWidth; card.classList.add('enter');
      queueLayout();
    },
    fold(on) { card.classList.toggle('folded', on); $('card-fold').setAttribute('aria-expanded', String(!on)); queueLayout(); },
    sheet(state) { sheet = state; queueLayout(); },
    board(node, o = {}) {
      if (!node) { board.hidden = true; board.replaceChildren(); board.className = 'glass'; $('dock').classList.remove('slim'); document.body.classList.remove('board-on'); queueLayout(); return; }
      board.className = `glass ${o.center ? 'center' : ''}`;
      board.replaceChildren(node);
      board.hidden = false;
      document.body.classList.add('board-on');
      $('dock').classList.toggle('slim', Boolean(o.slim ?? true));
      queueLayout();
    },
    dim(on) { document.body.classList.toggle('dimmed', on); },
    note(text) { note(text || baseNote); },
    lookAt(lat, lon, dist) { renderer.lookAt(lat, lon, phone() && dist ? dist * 1.12 : dist); },
    flyTo(lat, lon, dist, ms = 1700, arc = 0) { renderer.flyTo(lat, lon, phone() && dist ? dist * 1.12 : dist, ms, arc); },
    idle(on) { renderer.idle = on; },
    pickable(kind, on) { renderer.labels.setPickable(kind, on); },
    radial: openRadial, closeRadial, tip, toast,
    renderer: () => renderer,
    async setFormation(code) {
      if (code !== formation) { data.orbit = await loadOrbit(code); formation = code; computeLanes(); renderer.retarget(); linkWatch.reset = true; }
      dirty = true;
    },
    get formation() { return formation; },
    sound,
    // stereo position (-1..1) of a satellite or station on screen, for the sound
    panOf(kind, i) { const p = renderer.screenOf(kind, i); return p ? Math.max(-1, Math.min(1, (p[0] / window.innerWidth) * 2 - 1)) * 0.7 : 0; },
    score(id, points, detail) {
      const p = Math.max(0, Math.min(100, Math.round(points)));
      const best = scores[id] ? Math.max(scores[id].points, p) : p;
      scores[id] = { points: best, last: p, detail };
      saveScores(); drawSteps();
    },
    clearScores() { scores = {}; saveScores(); drawSteps(); },
    go: (id) => go(id),
    next(id) { const i = MODES.findIndex((m) => m.id === id); return MODES[i + 1]; },
    layout: queueLayout,
  };
  renderer.onPick = (kind, i, el) => { if (current && current.pick) current.pick(kind, i, el); };

  async function go(id, o = {}) {
    const m = MODES.find((x) => x.id === id) || MODES[0];
    if (tour.running && !o.fromTour) tour.stop(false);
    if (mode && m.id !== mode) sound.play('mode');
    linkWatch.reset = true;
    if (current && current.unmount) current.unmount();
    current = null; mode = m.id; view = {};
    clock.lock(false); ctx.note(''); ctx.board(null); ctx.dim(false); closeRadial(); tip.hide();
    ctx.pickable('sat', false); ctx.pickable('station', false); ctx.fold(false); sheet = 'peek';
    renderer.idle = m.id === 'explore';
    panel.replaceChildren(); panel.scrollTop = 0;
    if (m.n) await ctx.setFormation('ST2'); else await ctx.setFormation(formation);
    drawSteps();
    current = m.mount(ctx) || {};
    if (!o.keepUrl) history.replaceState(null, '', `?${new URLSearchParams({ ...Object.fromEntries(params), m: mode })}`);
    dirty = true;
    queueLayout();
  }

  // ---------------------------------------------------------------- about
  const about = $('about');
  $('about-body').replaceChildren(aboutContent(data, content));
  $('about-btn').onclick = () => about.showModal();
  $('badge').onclick = () => { about.showModal(); const p = $('about-body').querySelector('#provenance'); if (p) p.scrollIntoView({ block: 'start' }); };
  about.addEventListener('click', (e) => { if (e.target === about) about.close(); });

  // ---------------------------------------------------------------- sound
  // links that open or close as the day runs (not on a jump of the clock, a mode or formation
  // change, or a broken part), panned to where they are on screen
  const linkSounds = () => {
    const v = view, keys = new Map();
    const failed = v.failed ? v.failed.size : 0;
    for (const c of snap.gsl) if (!v.hideContacts || (v.tracking && v.tracking[c.station])) keys.set(`g${c.sat}-${c.station}`, () => ctx.panOf('station', c.station));
    for (const c of snap.isl) keys.set(`i${c.a}-${c.b}`, () => (ctx.panOf('sat', c.a) + ctx.panOf('sat', c.b)) / 2);
    const jump = linkWatch.reset || !linkWatch.keys || failed !== linkWatch.failed || Math.abs(snap.t - linkWatch.t) > 900;
    if (!jump && sound.enabled) {
      const fast = clock.speed >= 1200;
      for (const [k, pan] of keys) if (!linkWatch.keys.has(k)) sound.play('linkUp', { pan: pan(), fast });
      for (const [k, pan] of linkWatch.keys) if (!keys.has(k)) sound.play('linkDown', { pan: pan(), fast });
    }
    Object.assign(linkWatch, { keys, t: snap.t, reset: false, failed });
  };
  // without WebGL: the same flows from the snapshot, at the beams' pulse rates
  const flowsOf = () => {
    if (renderer.flows) return renderer.flows;
    const x = (kind, i) => { const p = renderer.screenOf(kind, i); return p ? p[0] / window.innerWidth : 0.5; };
    return [...snap.gsl.filter((c) => !view.hideContacts || (view.tracking && view.tracking[c.station])).map((c) => ({ key: `g${c.sat}-${c.station}`, kind: 'gsl', speed: 1.6, len: 0, x: x('station', c.station) })),
      ...snap.isl.map((c) => ({ key: `i${c.a}-${c.b}`, kind: 'isl', speed: 1.1, len: 0, x: x('sat', c.b) }))];
  };
  const keySound = (e) => {
    if (e.key !== 'm' && e.key !== 'M') return false;
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    if (!e.repeat) sound.toggle();
    return true;
  };
  for (const id of ['sound-btn', 'intro-sound']) $(id).onclick = () => sound.toggle();
  sound.onChange((on) => {
    for (const id of ['sound-btn', 'intro-sound']) $(id).setAttribute('aria-pressed', String(on));
    $('intro-sound').lastChild.textContent = on ? 'Sound on' : 'Sound off';
  });
  if (!sound.supported) { $('sound-btn').hidden = true; $('intro-sound').hidden = true; }

  // ----------------------------------------------------------------- loop
  let last = performance.now(), snap = null;
  const frame = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (clock.playing) {
      clock.t += dt * clock.speed;
      if (clock.t >= data.scenario.duration_s) clock.t -= data.scenario.duration_s;
      dirty = true;
    }
    if (tour.running) tour.tick(dt, now);
    if (current && current.tick) current.tick(dt, now);
    if (dirty || !snap) {
      snap = snapshot(data, clock.t, view);
      $('clock-time').textContent = L.hhmm(clock.t, true);
      if (current && current.onFrame) current.onFrame(snap);
      dirty = false;
      linkSounds();
    }
    renderer.render(snap, view, now);
    telemetry.update(snap, view, now, phone());
    if (covOn !== Boolean(view.coverage)) { covOn = Boolean(view.coverage); document.body.classList.toggle('coverage-on', covOn); }
    if (sound.enabled) {
      sound.frame({
        sun: snap.sats.filter((x) => x.sunlit).length / snap.sats.length,
        challenge: Boolean(MODES.find((m) => m.id === mode).n) && !tour.running,
        tour: tour.running, speed: clock.playing ? clock.speed : 60, flows: flowsOf(), reduced,
      });
    }
    drawTimebar();
    placeRadial();
    requestAnimationFrame(frame);
  };
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
    if (e.key === 'Escape') { closeRadial(); tip.hide(); }
    if (keySound(e)) { e.preventDefault(); return; }
    if (tour.running) { if (tour.key(e)) { e.preventDefault(); return; } }
    if (current && current.key && current.key(e)) { e.preventDefault(); return; }
    if (e.key === ' ' && !clock.locked && e.target.tagName !== 'BUTTON') { e.preventDefault(); clock.play(!clock.playing); }
  });

  // ----------------------------------------------------- intro and tour
  const tour = createTour(ctx, { go, layout: queueLayout, MODES, view: () => view, setView: (v) => { view = v; dirty = true; }, renderer: () => renderer, mode: () => mode });
  $('tour-btn').onclick = () => { closeRadial(); tour.start(); };
  const intro = {
    on: false,
    show() {
      intro.on = true;
      document.body.classList.add('intro-on');
      $('intro').hidden = false;
      renderer.lookAt(8, -12, 30);
      renderer.flyTo(-36, -60, phone() ? 3.9 : 3.2, reduced ? 0 : 5200);
      clock.set(9.4 * 3600); clock.play(true);
      layout();
      $('intro-tour').focus({ preventScroll: true });
    },
    hide() {
      if (!intro.on) return;
      intro.on = false;
      store.set(SEEN, true);
      document.body.classList.remove('intro-on');
      $('intro').hidden = true;
      layout();
    },
  };
  $('intro-tour').onclick = () => { intro.hide(); tour.start(); };
  $('intro-skip').onclick = () => { intro.hide(); go('explore'); ctx.flyTo(-40, -58, 3.4, 1400); };

  const startMode = params.get('m') || 'explore';
  if (startMode === 'explore' && !params.get('t')) renderer.lookAt(-22, -30, 7.5);
  await go(startMode, { keepUrl: !params.get('m') });
  document.body.classList.remove('booting');
  layout();
  requestAnimationFrame(frame);
  const wantIntro = params.get('intro') === '1' || (params.get('intro') !== '0' && !params.get('m') && !store.get(SEEN, false));
  if (params.get('tour') === '1') tour.start();
  else if (wantIntro) intro.show();
  if (params.get('about') === '1') about.showModal();

  window.__demo = {
    ctx, data, content, renderer, tour, intro, layout, sound, telemetry,
    get mode() { return mode; }, get current() { return current; }, get snap() { return snap; },
    ready: true,
  };
}

boot();
