// Challenge 4, reliability (the COMPASS fault tree of RWTH, D4.5 #4 and #5): break
// components on the globe until the mission is lost, find the smallest cut sets, and
// say which component matters most. Click a satellite for a radial menu of its four
// parts; click a station to break it. Broken parts drop their links and a satellite
// without its platform greys out. The tree's minimal cut sets, flashed over the
// swarm one after another, and its Birnbaum importances are the answer.

import { h, stat, modelChip, learnMore, scoreHero } from '../ui.js';
import { ftFails, ftIsMinimal, ftCutIndex } from '../logic.js';

const PART = { Core: 'Platform', Data: 'Radar', GSL: 'Ground link', ISL: 'Sat link' };
const PART_ICON = ['platform', 'radar', 'ground', 'link'];

export default function mount(ctx) {
  const { data, panel, clock, content } = ctx;
  const ft = data.ft, sats = data.scenario.sats, st = data.scenario.stations;
  const link = content.links.reliability;
  const failed = new Set();
  const state = { found: new Set(), a: false, triples: new Set(), answer: null, failed, cycle: null };
  ctx.card({ kicker: 'Challenge 4 of 5 · Reliability', title: 'Break the mission' });
  ctx.view.failed = failed;
  ctx.flyTo(-40, -60, 2.9, 1600);
  // a moment with passes over both stations, so that broken links show
  const pass = data.orbit.gsl.find((c) => c[1] === 101 && c[2] > 9 * 3600);
  clock.play(false); clock.set(pass ? pass[2] + 60 : 10 * 3600);
  ctx.pickable('sat', true); ctx.pickable('station', true);

  const nice = (i) => (i < 12 ? `${sats[Math.floor(i / 4)].name} ${PART[ft.components[i].split(' ')[1]].toLowerCase()}` : st[i - 12].name);
  const banner = h('div', { class: 'banner good' });
  const grid = h('div', {});
  const goals = h('ol', { class: 'goals' });
  const reveal = h('div', { style: 'display:grid;gap:12px' });
  const select = h('select', { 'aria-label': 'The satellite component that hurts the mission most' },
    h('option', { value: '' }, 'Choose a satellite part'),
    [...Array(12).keys()].map((i) => h('option', { value: i }, nice(i))));

  const points = () => (state.a ? 40 : 0) + 10 * Math.min(3, state.triples.size)
    + (state.answer == null ? 0 : state.answer.rank === 0 ? 30 : state.answer.rank <= 2 ? 15 : 0);

  function toggle(i) {
    const wasLost = ftFails(ft, failed);
    if (failed.has(i)) failed.delete(i); else failed.add(i);
    const isLost = ftFails(ft, failed);
    const pan = i >= 12 ? ctx.panOf('station', i - 12) : ctx.panOf('sat', Math.floor(i / 4));
    ctx.sound.play(failed.has(i) ? 'break' : 'repair', { pan });
    if (isLost && !wasLost) ctx.sound.play('down', { delay: 0.15 });
    if (ftIsMinimal(ft, failed)) {
      const k = ftCutIndex(ft, failed);
      const fresh = !state.found.has(k);
      state.found.add(k);
      if (failed.size === 2) state.a = true;
      if (failed.size === 3 && !failed.has(12) && !failed.has(13)) state.triples.add(k);
      ctx.score('reliability', points(), { found: state.found.size });
      if (fresh) { ctx.toast(`Minimal cut set found: ${[...failed].map(nice).join(' + ')}`); ctx.sound.play('found', { delay: 0.6 }); }
    }
    draw(); ctx.redraw();
  }

  function radialFor(k) {
    ctx.radial({ kind: 'sat', i: k }, ['Core', 'Data', 'GSL', 'ISL'].map((p, j) => ({
      label: `${failed.has(4 * k + j) ? 'Repair' : 'Break'} ${PART[p].toLowerCase()}`, icon: PART_ICON[j], cls: failed.has(4 * k + j) ? 'failed' : '',
      onclick: () => { toggle(4 * k + j); radialFor(k); },
    })));
  }

  function draw() {
    const lost = ftFails(ft, failed), minimal = lost && ftIsMinimal(ft, failed);
    banner.className = `banner ${lost ? 'lost' : 'good'}`;
    banner.textContent = !lost ? (failed.size ? `${failed.size} broken, and radar data still reaches the ground.` : 'All 14 parts work. Radar data reaches the ground.')
      : minimal ? `Mission lost with ${failed.size} failures, each one needed: a minimal cut set.`
        : `Mission lost with ${failed.size} failures, some of them not needed.`;
    const btn = (i, label) => h('button', { type: 'button', class: failed.has(i) ? 'failed' : '', 'data-comp': i, 'aria-pressed': String(failed.has(i)), onclick: () => toggle(i) }, label);
    grid.replaceChildren(
      h('div', { class: 'parts-grid' }, sats.map((sx, k) => h('div', { class: 'col' }, h('h3', {}, sx.name),
        ['Core', 'Data', 'GSL', 'ISL'].map((p, j) => btn(4 * k + j, PART[p]))))),
      h('div', { class: 'gs-row' }, st.map((sx, g) => btn(12 + g, `${sx.name} station`))));
    const goal = (done, text, right) => h('li', { class: done ? 'done' : '' }, h('span', { class: 'mark' }, done ? '✓' : ''), h('span', {}, text), h('span', { class: 'muted small num' }, right));
    const answered = state.answer != null;
    goals.replaceChildren(
      goal(state.a, 'Lose the mission with only 2 failures.', '40'),
      goal(state.triples.size >= 3, 'With both stations working, lose it with 3 failures, 3 different ways.', `${Math.min(3, state.triples.size)}/3`),
      h('li', { class: answered ? 'done' : '' }, h('span', { class: 'mark' }, answered ? '✓' : ''),
        h('span', {}, 'Which satellite part hurts the mission most when it fails?', select),
        h('button', { type: 'button', disabled: answered, onclick: answer }, 'Answer')));
  }

  function answer() {
    if (select.value === '') { ctx.toast('Choose a part first'); return; }
    const i = Number(select.value);
    const order = [...Array(12).keys()].sort((a, b) => ft.birnbaum[b] - ft.birnbaum[a]);
    state.answer = { component: i, rank: order.indexOf(i) };
    ctx.score('reliability', points(), { found: state.found.size });
    ctx.sound.play('score', { points: ctx.scores.reliability.last });
    ctx.sound.play('reveal', { delay: 0.8 });
    ctx.closeRadial();
    const top = order[0], max = Math.max(...ft.birnbaum), u = ft.unavailability_class;
    const both = u.GS * u.GS;
    const rows = [...Array(14).keys()].sort((a, b) => ft.birnbaum[b] - ft.birnbaum[a]);
    const caption = h('div', { class: 'banner lost', style: 'font-weight:500;font-size:13px' });
    state.cycle = { i: -1, t: 99, caption, order: [...ft.cut_sets.keys()] };
    introChip.remove();
    reveal.replaceChildren(
      scoreHero(ctx.scores.reliability.last, 'of 100 so far'),
      h('p', {}, i === top ? `Right: the ${nice(top)}.` : `The model says the ${nice(top)}; your choice ranks ${state.answer.rank + 1} of 12.`),
      h('div', { class: 'reveal-head' }, 'How the model solves it'),
      h('p', {}, `RWTH generated this tree with COMPASS from an error model of the swarm. It lists every minimal cut set: ${ft.cut_sets.length} of them, flashing now over the swarm.`),
      caption,
      h('div', { class: 'grid c3' }, stat(ft.cut_sets.length, 'minimal cut sets', `you found ${state.found.size}`),
        stat(ft.top_probability.toFixed(5), 'chance the mission is down'), stat(both.toFixed(4), 'of it: both stations')),
      h('p', { class: 'small' }, 'Birnbaum importance: how much the chance of losing the mission rises when this part fails. ', h('span', { class: 'tag ill' }, 'illustrative rates')),
      h('div', { class: 'bars' }, rows.map((c, n) => [h('span', {}, nice(c)), h('span', {}, h('div', { class: `bar ${c === top ? 'top' : ''}`, style: `width:${(100 * ft.birnbaum[c]) / max}%;animation-delay:${n * 40}ms` })), h('span', {}, ft.birnbaum[c].toFixed(4))])),
      h('p', { class: 'small muted' }, `The middle satellite counts most: it relays for both neighbours. Unavailabilities: platform ${u.Core}, radar ${u.Data}, ground link ${u.GSL}, sat link ${u.ISL}, station ${u.GS}; illustrative, since the RWTH model is qualitative. The same values give the contact probabilities of challenge 3.`),
      modelChip('reliability', link, 'Constellation fault tree, RWTH'),
      learnMore(link),
      h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', onclick: () => ctx.go('security') }, 'Next: security'),
        h('button', { type: 'button', onclick: () => ctx.go('reliability') }, 'Start over')));
    draw();
    panel.scrollTop = panel.scrollHeight;
  }

  const introChip = modelChip('reliability', link, 'Constellation fault tree, RWTH');
  panel.append(
    h('p', { class: 'prompt' }, 'Each satellite has a platform, a radar, a ground link and a link to its neighbours. Break parts until no radar data reaches the ground.'),
    h('p', { class: 'hint' }, ctx.phone ? 'Tap a satellite or a station on the globe.' : 'Click a satellite or a station on the globe.'),
    banner,
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => { failed.clear(); ctx.closeRadial(); draw(); ctx.redraw(); } }, 'Repair all')),
    goals, reveal,
    h('details', { class: 'more' }, h('summary', {}, 'All 14 parts as a list'), grid),
    introChip);
  draw();
  return {
    state, toggle, answer, select,
    pick(kind, i) {
      if (kind === 'station') { toggle(12 + i); ctx.toast(`${st[i].name} station ${failed.has(12 + i) ? 'broken' : 'repaired'}`); return; }
      radialFor(i);
    },
    tick(dt) {
      const c = state.cycle;
      if (!c) return;
      c.t += dt;
      if (c.t < 1.15) return;
      c.t = 0; c.i = (c.i + 1) % ft.cut_sets.length;
      const set = ft.cut_sets[c.order[c.i]];
      ctx.view.flash = new Set(set);
      c.caption.textContent = `Cut set ${c.i + 1} of ${ft.cut_sets.length}: ${set.map(nice).join(' + ')}`;
      ctx.redraw();
    },
    unmount() { state.cycle = null; ctx.closeRadial(); },
  };
}
