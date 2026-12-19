// The guided tour: nine beats, about 80 s, on the live scene. The published paper,
// the swarm, the day, then one beat per model with its question, then the hand-over.
// Each beat sets the camera, the clock and the view; the card at the bottom carries
// one or two lines. Skippable, replayable from the top bar; arrow keys step.

import { h, icon } from './ui.js';
import { hhmm, WH } from './logic.js';
import { subPoint } from './world.js';

export function createTour(ctx, app) {
  const $ = (id) => document.getElementById(id);
  const { data, content, clock } = ctx;
  const sc = data.scenario, st2 = sc.stats.ST2, R = data.routing, low = data.schedule.cases.low;
  const paperLink = content.links.scenario && content.links.scenario.links && content.links.scenario.links[0];
  const pass = data.orbits.ST2 ? data.orbits.ST2.gsl.find((c) => c[1] === 101 && c[2] > 9 * 3600) : null;
  const passT = pass ? (pass[2] + pass[3]) / 2 : 9.4 * 3600;
  const model = (k, fallback) => (content.links[k] && content.links[k].model) || fallback;

  const chips = (on) => h('div', { class: 'tour-chips', 'aria-hidden': 'true' },
    ['contacts', 'energy', 'routing', 'reliability', 'security'].map((k, i) => h('div', { class: k === on || on === 'all' ? 'on' : '', style: `animation-delay:${i * 70}ms` }, icon(k))));

  const BEATS = [
    {
      kicker: 'A published case study', ms: 9500,
      title: 'SARE: radar satellites for Argentina\'s fishing grounds',
      text: 'SARE is a proposed swarm that would spot vessels fishing illegally near Argentina. A MISSION paper with engineers of INVAP and CONAE analysed it. This page replays one day of it.',
      enter() { ctx.flyTo(-30, -52, 4.6, 2200); clock.set(9.0 * 3600); clock.setSpeed(60); clock.play(true); },
      visual() {
        const img = h('img', { src: 'img/paper-comnet2024.jpg', alt: 'First page of the SARE paper in Computer Networks, 2024', width: 236, height: 305 });
        img.onerror = () => img.remove();
        return h('a', { class: 'paper-card', href: paperLink ? paperLink.url : 'https://doi.org/10.1016/j.comnet.2024.110874', target: '_blank', rel: 'noopener' },
          img, h('span', {}, paperLink ? `${paperLink.venue}, ${paperLink.year}` : 'Computer Networks 255 (2024)'));
      },
    },
    {
      kicker: 'The swarm', ms: 9000,
      title: 'Three radar satellites in formation',
      text: `LEO0, LEO1 and LEO2 fly ${sc.altitude_km} km up, about ${st2.isl_one_hop_mean_km} km apart, linked to each other all day.`,
      enter() {
        // aim at where the middle satellite will be halfway through the beat, from far enough out
        clock.set(passT); clock.play(true); clock.setSpeed(8);
        const [la, lo] = subPoint(sc, data.orbit, sc.sats[1].id, clock.t + 36);
        ctx.flyTo(la - 7, lo, 1.8, 2600, 0.1);
        app.view().focusSat = 1;
      },
    },
    {
      kicker: 'The day', ms: 10000,
      title: 'One day: 1 January 2024',
      text: 'Twice a day the orbit crosses Argentina. The radar images the fishing area and the data comes down at Córdoba (CETT) and Tolhuin.',
      enter() { ctx.flyTo(-40, -58, 3.6, 2400, 0.12); clock.set(6.2 * 3600); clock.setSpeed(1200); clock.play(true); },
    },
    {
      kicker: 'Model 1 · Contacts', ms: 8500, chip: 'contacts',
      title: 'When can a station hear a satellite?',
      text: `${model('contacts', 'Contact Plan Designer')} computes every window from the orbits: ${st2.gsl_passes} passes in the day.`,
      enter() { ctx.flyTo(-44, -64, 2.9, 1800); clock.set((pass ? pass[2] : passT) - 200); clock.setSpeed(60); clock.play(true); app.view().tracking = [true, true]; },
    },
    {
      kicker: 'Model 2 · Energy', ms: 8500, chip: 'energy',
      title: 'Which tasks fit in the battery?',
      text: 'Every downlink and radar image draws power. The D1.3 scheduler picks the plan that keeps the charge safe.',
      enter() {
        // close on LEO0 during the pass, so its battery ring is in view
        clock.set(passT - 150); clock.setSpeed(40); clock.play(true);
        const [la, lo] = subPoint(sc, data.orbit, sc.sats[0].id, clock.t + 170);
        ctx.flyTo(la - 6, lo, 1.9, 1800); app.view().focusSat = 0;
      },
      tick() {
        const tr = low.trace, t = clock.t;
        let a = tr[0][1];
        for (const p of tr) { if (p[0] > t) break; a = p[1]; }
        const soc = a / data.schedule.battery.max_a;
        app.view().energy = { sat: 0, task: { gsl: null, sar: true, isl: true }, soc, socColor: soc < 0.35 ? '#ffa94d' : '#5fe08a' };
        app.view().tags = [{ key: 'soc', text: `${(a / WH).toFixed(1)} Wh`, cls: 'good', at: { sat: 0 }, dx: -66, dy: 18 }];
      },
    },
    {
      kicker: 'Model 3 · Routing', ms: 8500, chip: 'routing',
      title: 'Links can fail. Which path gets the data home?',
      text: `A bundle on ${R.src} must reach ${R.dst}. Modest weighs every route and finds the best odds: ${R.formations.ST2.exact.toFixed(2)}.`,
      enter() {
        const t = R.window_s[0] + R.formations.ST2.optimum_route[0][2] + 60;
        clock.set(t); clock.play(false);
        const [la, lo] = subPoint(sc, data.orbit, sc.sats[2].id, clock.t);
        ctx.flyTo((la + sc.stations[0].lat) / 2 - 6, (lo + sc.stations[0].lon) / 2, 2.3, 1800);
        app.view().hop = [R.src_index, R.dst_index];
      },
      tick(k) { app.view().bundleAnim = { from: R.src_index, to: R.dst_index, k: (k * 2.2) % 1, lost: false }; },
    },
    {
      kicker: 'Model 4 · Reliability', ms: 8500, chip: 'reliability',
      title: 'Which failures end the mission?',
      text: `RWTH's fault tree lists them all: ${data.ft.cut_sets.length} minimal sets. The smallest is both ground stations down.`,
      enter() { clock.set(passT); clock.play(false); ctx.flyTo(-42, -62, 3.0, 1800); const v = app.view(); v.failed = new Set([12, 13]); v.flash = new Set([12, 13]); },
    },
    {
      kicker: 'Model 5 · Security', ms: 8500, chip: 'security',
      title: 'Where should we harden the satellites?',
      text: `The CubeSat attack tree has ${data.at.attacks.length} ways to disrupt a satellite. The analysis finds the steps that every attack needs.`,
      enter() { clock.set(passT); clock.setSpeed(60); clock.play(true); ctx.flyTo(-34, -56, 2.6, 1800); },
    },
    {
      kicker: 'Your turn', ms: 11000, chip: 'all', last: true,
      title: 'Five challenges, five models',
      text: 'Every answer on this page was computed beforehand with the MISSION model library. Try each question first, then see how the model solves it.',
      enter() { ctx.flyTo(-40, -58, 3.5, 2200, 0.1); clock.setSpeed(60); clock.play(true); },
    },
  ];

  let i = 0, t0 = 0, paused = false, running = false, k = 0;
  const prog = $('tour-progress');
  const show = (n) => {
    i = Math.max(0, Math.min(BEATS.length - 1, n));
    const b = BEATS[i];
    t0 = performance.now(); k = 0;
    ctx.sound.play('beat');
    app.setView({ coverage: true, telemetry: true });
    b.enter();
    $('tour-kicker').textContent = b.kicker;
    $('tour-title').textContent = b.title;
    $('tour-text').textContent = b.text;
    $('tour-visual').replaceChildren(...[b.visual ? b.visual() : null, b.chip ? chips(b.chip) : null].filter(Boolean));
    prog.replaceChildren(...BEATS.map((_, j) => h('i', { class: j < i ? 'done' : '' }, h('b'))));
    $('tour-prev').disabled = i === 0;
    $('tour-next').textContent = b.last ? 'Play the challenges' : 'Next';
    $('tour-skip').textContent = b.last ? 'Explore freely' : 'Skip tour';
    const c = document.querySelector('.tour-card');
    c.classList.remove('enter'); void c.offsetWidth; c.classList.add('enter');
  };
  const api = {
    get running() { return running; },
    async start() {
      running = true; paused = false;
      await app.go('explore', { fromTour: true });
      document.body.classList.add('tour-on');
      $('tour').hidden = false;
      $('tour-pause').textContent = 'Pause';
      app.renderer().idle = false;
      show(0);
      app.layout();
      $('tour-next').focus({ preventScroll: true });
    },
    stop(goExplore = true, next = 'explore') {
      if (!running) return;
      running = false;
      document.body.classList.remove('tour-on');
      $('tour').hidden = true;
      $('tour-visual').replaceChildren();
      ctx.store.set('mission-control-intro-v1', true);
      if (goExplore) app.go(next).then(() => { if (next === 'explore') ctx.flyTo(-40, -58, 3.4, 1500); });
      app.layout();
    },
    tick(dt, now) {
      const b = BEATS[i];
      if (paused) t0 += dt * 1000;
      k = Math.min(1, (now - t0) / b.ms);
      const bar = prog.children[i] && prog.children[i].firstChild;
      if (bar) bar.style.transform = `scaleX(${k})`;
      if (b.tick) b.tick(k, now);
      ctx.redraw();
      if (k >= 1 && !paused && !b.last) show(i + 1);
    },
    key(e) {
      if (e.key === 'ArrowRight') { $('tour-next').click(); return true; }
      if (e.key === 'ArrowLeft') { if (i > 0) show(i - 1); return true; }
      if (e.key === 'Escape') { api.stop(); return true; }
      return false;
    },
    show,
    get beat() { return i; },
    BEATS,
  };
  $('tour-next').onclick = () => { if (BEATS[i].last) api.stop(true, 'contacts'); else show(i + 1); };
  $('tour-prev').onclick = () => show(i - 1);
  $('tour-skip').onclick = () => api.stop();
  $('tour-pause').onclick = () => { paused = !paused; $('tour-pause').textContent = paused ? 'Resume' : 'Pause'; };
  return api;
}

export { hhmm };
