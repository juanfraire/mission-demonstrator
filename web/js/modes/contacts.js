// Challenge 1, contacts (CPD, D4.5 #6): call the passes. The operator switches each
// station's antenna on, by clicking the station on the globe (or C and T), while a
// satellite is inside its visibility cone; CPD's windows are the answer. Three orbits
// of the morning block. The reveal draws CPD's windows on the timeline under the
// operator's own antenna time.

import { h, s, stat, modelChip, learnMore, scoreHero } from '../ui.js';
import { stationWindows, union, hhmm } from '../logic.js';

const SPEED = 90, LEAD = 300, TAIL = 150;

export default function mount(ctx) {
  const { data, panel, clock, content } = ctx;
  const st = data.scenario.stations;
  const wins = st.map((x) => stationWindows(data.orbit, x.id));
  // orbits of the morning block: both stations' passes, grouped when less than 20 min apart
  const rounds = [];
  for (const w of union(wins.flat().map((x) => [x[0] - 600, x[1] + 600]))) {
    if (w[0] > 6 * 3600 && rounds.length < 3) rounds.push([w[0] + 600 - LEAD, w[1] - 600 + TAIL]);
  }
  const state = { round: -1, running: false, on: [false, false], log: [[], []], all: [[], []], caught: 0, wasted: 0, total: 0, done: [], revealing: false };
  const link = content.links.contacts;
  ctx.card({ kicker: 'Challenge 1 of 5 · Contacts', title: 'Catch the passes' });
  ctx.view.hideContacts = true;
  ctx.view.tracking = state.on;
  ctx.view.window = [rounds[0][0], rounds[rounds.length - 1][1]];
  ctx.view.timeline = { log: state.all };
  ctx.flyTo(-44, -63, 3.0, 1600);
  clock.play(false); clock.set(rounds[0][0]); clock.lock(true);

  const intro = () => panel.replaceChildren(
    h('p', { class: 'prompt' }, 'A station hears a satellite only while it flies inside the station\'s cone. Switch the antenna on when one enters, and off when the sky is empty.'),
    h('p', { class: 'hint' }, ctx.phone ? 'Tap a station on the globe to switch its antenna.' : 'Click a station on the globe, or press C (CETT) and T (Tolhuin).'),
    h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', onclick: () => start(0) }, 'Start orbit 1 of 3')),
    modelChip('contacts', link, 'Contact Plan Designer'),
    h('details', { class: 'more' }, h('summary', {}, 'Scoring'),
      h('p', {}, `Seconds on target count for you and seconds pointed at an empty sky count against you. The clock runs ${SPEED} times faster. The links stay hidden until your antenna is on.`)));

  const meters = h('div', { class: 'grid c2' });
  const buttons = st.map((x, g) => h('button', { type: 'button', 'data-station': g, 'aria-pressed': 'false', onclick: () => toggle(g) }, x.name, h('small', {}, 'antenna off')));
  const drawButtons = () => buttons.forEach((b, g) => {
    b.classList.toggle('on', state.on[g]);
    b.setAttribute('aria-pressed', String(state.on[g]));
    b.lastChild.textContent = state.on[g] ? 'antenna ON' : 'antenna off';
  });
  const toggle = (g) => {
    if (!state.running) return;
    state.on[g] = !state.on[g];
    ctx.sound.play(state.on[g] ? 'antennaOn' : 'antennaOff', { pan: ctx.panOf('station', g) });
    const log = state.log[g];
    if (state.on[g]) { log.push([clock.t, clock.t]); state.all[g].push(log[log.length - 1]); } else log[log.length - 1][1] = clock.t;
    drawButtons(); ctx.redraw();
  };

  function start(i) {
    state.round = i; state.running = true; state.on[0] = state.on[1] = false;
    state.roundCaught = 0; state.roundWasted = 0; state.lastT = undefined;
    ctx.view.hideContacts = true;
    state.log = [[], []];
    clock.set(rounds[i][0]); clock.setSpeed(SPEED); clock.play(true);
    ctx.pickable('station', true);
    drawButtons();
    panel.replaceChildren(
      h('p', { class: 'prompt' }, `Orbit ${i + 1} of ${rounds.length}. The swarm comes up from the south.`),
      h('div', { class: 'antennas' }, buttons),
      meters);
    ctx.sheet('peek');
  }

  function finishRound() {
    state.running = false; clock.play(false);
    ctx.pickable('station', false);
    ctx.view.tags = [];
    const i = state.round, [r0, r1] = rounds[i];
    state.on.forEach((on, g) => { if (on) { state.log[g][state.log[g].length - 1][1] = r1; state.on[g] = false; } });
    drawButtons();
    const avail = wins.map((w) => w.filter((x) => x[1] > r0 && x[0] < r1));
    const total = avail.flat().reduce((a, x) => a + x[1] - x[0], 0);
    state.total += total; state.caught += state.roundCaught; state.wasted += state.roundWasted;
    ctx.sound.play('round');
    // the round on a strip: CPD's windows and the operator's antenna time, per station
    const Wd = 320, x = (t) => 62 + ((t - r0) / (r1 - r0)) * (Wd - 66);
    const strip = s('svg', { viewBox: `0 0 ${Wd} 86`, class: 'board-svg', role: 'img', 'aria-label': 'This orbit: the windows of CPD and your antenna time' },
      st.map((sx, g) => [
        s('text', { x: 0, y: 23 + g * 34 }, sx.name),
        s('rect', { x: 62, y: 8 + g * 34, width: Wd - 66, height: 24, rx: 4, fill: 'rgba(255,255,255,0.05)' }),
        avail[g].map((w) => s('rect', { class: 'pop', x: x(w[0]), y: 9 + g * 34, width: Math.max(2, x(w[1]) - x(w[0])), height: 10, rx: 2, fill: '#5fe08a' })),
        state.log[g].map((w) => s('rect', { x: x(w[0]), y: 21 + g * 34, width: Math.max(2, x(w[1]) - x(w[0])), height: 10, rx: 2, fill: '#ffd84d' })),
      ]),
      s('text', { x: 62, y: 84 }, hhmm(r0)), s('text', { x: Wd - 32, y: 84 }, hhmm(r1)));
    const last = i === rounds.length - 1;
    panel.replaceChildren(
      h('p', { class: 'prompt' }, `Orbit ${i + 1} done. `, h('span', { class: 'ok' }, 'Green: CPD\'s windows.'), ' ', h('span', { style: 'color:var(--bundle)' }, 'Gold: your antenna.')),
      strip,
      h('div', { class: 'grid c3' },
        stat(`${Math.round(state.roundCaught)} s`, 'on target', null, 'good'), stat(`${Math.round(state.roundWasted)} s`, 'empty sky', null, state.roundWasted > 0 ? 'bad' : ''), stat(`${Math.round(total)} s`, 'offered')),
      h('div', { class: 'row' }, last
        ? h('button', { class: 'primary', type: 'button', onclick: result }, 'See the result')
        : h('button', { class: 'primary', type: 'button', onclick: () => start(i + 1) }, `Next orbit (${hhmm(rounds[i + 1][0])} UTC)`)));
    ctx.redraw();
    state.done.push(i);
  }

  function result() {
    const points = (100 * Math.max(0, state.caught - state.wasted)) / state.total;
    ctx.score('contacts', points, { caught: state.caught, wasted: state.wasted, total: state.total });
    ctx.sound.play('score', { points: ctx.scores.contacts.last });
    ctx.sound.play('reveal', { delay: 0.8 });
    const x = data.scenario.stats.ST2, me = ctx.scores.contacts;
    clock.lock(false); ctx.view.tracking = null;
    // the reveal: CPD's windows sweep onto the timeline, under the operator's antenna time
    state.revealing = true; state.revealT = 0;
    ctx.view.timeline.reveal = rounds[0][0];
    ctx.flyTo(-40, -60, 3.3, 1400);
    panel.replaceChildren(
      scoreHero(me.last),
      h('p', {}, `You held ${Math.round(state.caught)} of the ${Math.round(state.total)} seconds of contact and pointed at an empty sky for ${Math.round(state.wasted)}.`),
      h('div', { class: 'reveal-head' }, 'How the model solves it'),
      h('p', {}, `CPD computes every window from the orbits, the station positions and a 5° elevation mask: ${x.gsl_passes} passes in the day, in ${x.cpd_seconds} s. Watch the timeline: its windows, in green, under your antenna time.`),
      h('p', { class: 'small muted' }, 'Every other model here starts from these windows: the scheduler plans inside them and the router sends data through them.'),
      modelChip('contacts', link, 'Contact Plan Designer'),
      learnMore(link),
      h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', onclick: () => ctx.go('energy') }, 'Next: energy'),
        h('button', { type: 'button', onclick: () => ctx.go('contacts') }, 'Try again')));
    ctx.sheet('peek');
  }

  intro();
  return {
    tick(dt) {
      if (state.revealing) {
        state.revealT += dt;
        const k = Math.min(1, state.revealT / 2.2);
        ctx.view.timeline.reveal = rounds[0][0] + k * (rounds[rounds.length - 1][1] - rounds[0][0]);
        if (k >= 1) { state.revealing = false; ctx.view.hideContacts = false; ctx.view.timeline.reveal = null; clock.setSpeed(60); clock.play(true); }
        ctx.redraw();
      }
      if (!state.running) return;
      if (clock.t >= rounds[state.round][1]) finishRound();
    },
    onFrame(snap) {
      if (!state.running) return;
      const dt = snap.t - (state.lastT ?? snap.t);
      state.lastT = snap.t;
      const tags = [];
      st.forEach((_, g) => {
        if (!state.on[g]) return;
        const hit = snap.gsl.some((c) => c.station === g);
        if (dt > 0 && dt < 60) { if (hit) state.roundCaught += dt; else state.roundWasted += dt; }
        const log = state.log[g]; log[log.length - 1][1] = snap.t;
        tags.push({ key: `st${g}`, text: hit ? 'on target' : 'empty sky', cls: hit ? 'good' : 'bad', at: { station: g }, dx: 12, dy: 12 });
      });
      ctx.view.tags = tags;
      meters.replaceChildren(stat(`${Math.round(state.roundCaught)} s`, 'on target', null, 'good'), stat(`${Math.round(state.roundWasted)} s`, 'empty sky', null, state.roundWasted > 0 ? 'bad' : ''));
    },
    pick(kind, g) { if (kind === 'station') toggle(g); },
    key(e) {
      const g = { c: 0, t: 1 }[e.key.toLowerCase()];
      if (g == null || !state.running) return false;
      toggle(g); return true;
    },
    unmount() { state.running = false; },
    state,
  };
}
