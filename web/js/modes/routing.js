// Challenge 3, routing under uncertainty (Modest, D4.5 #7): one bundle on LEO2 must
// reach CETT. The operator picks on the board the contacts it travels over; each
// contact fails with its probability and a failure loses the bundle. On "Send" the
// bundle flies as a light along each hop in the scene and bursts where a contact
// fails. The exact optimum and the LSS and QL estimates of Modest are the answer.
//
// Diagram grid (viewBox 920 x 204): label gutter 64 px; five node lanes on a 38 px
// pitch from y 30; a contact is a bar between the lanes of its two nodes.
// Bars grid (viewBox 440 x 136): label column 150 px; scale 0.80..0.95 from x 150 to
// 430; four rows on a 28 px pitch from y 26.

import { h, s, stat, modelChip, learnMore, scoreHero } from '../ui.js';
import { routeInfo, usableContacts, hhmm } from '../logic.js';
import { subPoint } from '../world.js';

const W = 920, GUT = 64, VH = 204;
const COLOR = { ISL: '#5ac8fa', GSL: '#5fe08a' };
const HOP_S = 1.3, GAP_S = 0.35;

export default function mount(ctx) {
  const { data, panel, clock, content } = ctx;
  const R = data.routing, w0 = R.window_s[0], span = R.window_s[1] - w0;
  const link = content.links.routing;
  const x = (t) => GUT + (t / span) * (W - GUT - 12);
  const ly = (n) => 30 + 38 * n;
  const state = { route: [], sending: false, outcome: null, alive: true, anim: null, revealed: false };
  const f = R.formations.ST2;
  const optimal = R.contacts.findIndex((c) => c[0] === f.optimum_route[0][2] && R.nodes[c[2]] === f.optimum_route[0][0] && R.nodes[c[3]] === f.optimum_route[0][1]);
  ctx.card({ kicker: 'Challenge 3 of 5 · Routing', title: 'Get the bundle home' });
  ctx.view.window = R.window_s;
  ctx.view.bundleNode = R.src_index;
  clock.play(false); clock.set(w0); clock.lock(true);
  // the camera follows the bundle's holder
  const nodeLL = (n, t) => (n < 3 ? subPoint(data.scenario, data.orbit, data.scenario.sats[n].id, t) : [data.scenario.stations[n - 3].lat, data.scenario.stations[n - 3].lon]);
  const follow = (n, t, dist = 3.1, ms = 1300) => { const a = nodeLL(n, t); ctx.flyTo(Math.max(-70, Math.min(30, a[0] - 6)), a[1], dist, ms); };
  follow(R.src_index, w0, 3.2, 1600);

  const chart = h('div', { class: 'board-scroll' });
  const routeLine = h('div', { class: 'board-hint', style: 'margin-top:6px' });
  const actions = h('div', { class: 'row' });
  const after = h('div', { style: 'display:grid;gap:12px' });
  const name = (n) => R.nodes[n];

  ctx.board(h('div', {},
    h('div', { class: 'board-head' }, h('h2', {}, `Contact plan, ${hhmm(w0)} to ${hhmm(R.window_s[1])} UTC`),
      h('div', { class: 'board-key' }, h('span', {}, h('i', { style: `background:${COLOR.ISL}` }), `sat link, works ${Math.round(100 * R.prob.ISL)} %`),
        h('span', {}, h('i', { style: `background:${COLOR.GSL}` }), `ground pass, works ${Math.round(100 * R.prob.GSL)} %`),
        h('span', {}, h('i', { style: 'background:#ffd84d' }), 'your route'))),
    chart, routeLine));

  function draw() {
    const info = routeInfo(R, state.route);
    const usable = new Set(state.sending || info.delivered ? [] : usableContacts(R, info.holder, info.t));
    const svg = s('svg', { viewBox: `0 0 ${W} ${VH}`, class: 'board-svg', style: ctx.phone ? 'min-width:760px' : '', role: 'img', 'aria-label': 'Contact plan from 06:00 to 12:00 UTC' });
    for (let k = 0; k <= span / 3600; k++) {
      svg.append(s('line', { x1: x(k * 3600), x2: x(k * 3600), y1: 20, y2: VH - 6, stroke: 'rgba(255,255,255,0.06)' }),
        s('text', { x: x(k * 3600) - 13, y: 12 }, hhmm(w0 + k * 3600)));
    }
    R.nodes.forEach((n, i) => svg.append(
      s('text', { x: 0, y: ly(i) + 4, style: i === R.dst_index ? 'fill:#5fe08a;font-weight:700' : i === R.src_index ? 'fill:#ffd84d;font-weight:700' : '' }, n),
      s('line', { x1: GUT, x2: W - 12, y1: ly(i), y2: ly(i), stroke: 'rgba(160,190,255,0.18)', 'stroke-width': i < 3 ? 2 : 3 })));
    R.contacts.forEach((c, i) => {
      const planned = state.route.includes(i), can = usable.has(i);
      const wd = Math.max(5, x(c[1]) - x(c[0])), y0 = ly(c[2]), y1 = ly(c[3]);
      const g = s('g', { 'data-contact': i, opacity: planned || can ? 1 : 0.25 });
      g.append(s('rect', { x: x(c[0]), y: y0 - 5, width: wd, height: y1 - y0 + 10, rx: 3, fill: planned ? '#ffd84d' : COLOR[c[4]], opacity: planned ? 1 : 0.85, style: planned || can ? `filter:drop-shadow(0 0 4px ${planned ? '#ffd84d' : COLOR[c[4]]})` : '' }));
      if (can) g.append(s('rect', { class: 'hit', x: x(c[0]) + wd / 2 - Math.max(wd / 2, 12), y: y0 - 8, width: Math.max(wd, 24), height: y1 - y0 + 16, onclick: () => pick(i) },
        s('title', {}, `${name(c[2])} and ${name(c[3])}, ${hhmm(w0 + c[0])} to ${hhmm(w0 + c[1])}, works with probability ${R.prob[c[4]]}`)));
      svg.append(g);
    });
    // the optimum, once revealed: drawn in green with its value
    if (state.revealed && optimal >= 0) {
      const c = R.contacts[optimal], cx = x((c[0] + c[1]) / 2);
      svg.append(s('polyline', { class: 'draw', pathLength: 1, style: '--len:1', points: `${GUT},${ly(R.src_index)} ${cx},${ly(R.src_index)} ${cx},${ly(R.dst_index)}`, fill: 'none', stroke: '#5fe08a', 'stroke-width': 3.5, 'stroke-linejoin': 'round', opacity: 0.9 }),
        s('text', { x: cx + 10, y: (ly(R.src_index) + ly(R.dst_index)) / 2 + 4, style: 'fill:#5fe08a;font-weight:700;font-size:12px' }, `model optimum ${f.exact.toFixed(2)}`));
    }
    // the bundle's path: along the holder's lane, down or up at each hop
    let py = ly(R.src_index);
    const pts = [`${x(0)},${py}`];
    for (const hop of info.hops) {
      const hx = x((hop.start + hop.end) / 2);
      pts.push(`${hx},${py}`); py = ly(hop.to); pts.push(`${hx},${py}`);
    }
    if (!info.delivered) pts.push(`${Math.max(x(info.t), x(0))},${py}`);
    svg.append(s('polyline', { class: state.sending ? 'flow' : '', points: pts.join(' '), fill: 'none', stroke: '#ffd84d', 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-dasharray': state.outcome === 'lost' ? '4 4' : null }));
    const last = pts[pts.length - 1].split(',');
    svg.append(s('circle', { cx: last[0], cy: last[1], r: 6.5, fill: state.outcome === 'lost' ? '#ff6b6b' : '#ffd84d', stroke: '#04070f', 'stroke-width': 2 }));
    chart.replaceChildren(svg);

    routeLine.replaceChildren(h('span', {},
      h('b', {}, 'Route: '), name(R.src_index),
      info.hops.map((hp) => [' → ', name(hp.to), h('span', { class: 'muted' }, ` (${hp.p.toFixed(2)})`)]),
      info.hops.length ? [' = ', h('b', { class: 'num' }, info.partial.toFixed(4))] : h('span', { class: 'muted' }, ' holds the bundle. Tap a bright contact to send it on.'),
      info.hops.length && !info.delivered ? h('span', { class: 'muted' }, `, not yet at ${R.dst}`) : null));
    actions.replaceChildren(
      h('button', { class: 'primary', type: 'button', disabled: !info.delivered || state.sending, onclick: send }, 'Send the bundle'),
      h('button', { type: 'button', disabled: !state.route.length || state.sending, onclick: () => { state.route.pop(); reset(); } }, 'Undo'),
      h('button', { type: 'button', class: 'ghost', disabled: !state.route.length || state.sending, onclick: () => { state.route = []; reset(); } }, 'Clear'));
  }
  function reset() {
    state.outcome = null; state.revealed = false; after.replaceChildren();
    const info = routeInfo(R, state.route);
    ctx.view.bundleNode = info.holder; ctx.view.hop = null; ctx.view.bundleAnim = null; ctx.view.tags = [];
    clock.set(w0 + info.t); draw(); ctx.redraw();
    follow(info.holder, w0 + info.t);
  }
  function pick(i) {
    state.route.push(i);
    const c = R.contacts[i];
    ctx.view.hop = [c[2], c[3]];
    ctx.view.bundleNode = routeInfo(R, state.route).holder;
    clock.set(w0 + (c[0] + c[1]) / 2);
    follow(ctx.view.bundleNode, w0 + (c[0] + c[1]) / 2);
    state.outcome = null; state.revealed = false; after.replaceChildren();
    draw(); ctx.redraw();
  }

  // the flight: hop by hop, driven by tick()
  function send() {
    const info = routeInfo(R, state.route);
    state.sending = true; state.info = info; ctx.view.tags = [];
    state.anim = { i: 0, t: 0, lost: null, decided: false };
    ctx.sound.play('send');
    startHop(0);
    draw();
  }
  function startHop(i) {
    const hop = state.info.hops[i];
    ctx.view.hop = [hop.from, hop.to]; ctx.view.bundleNode = null;
    ctx.view.bundleAnim = { from: hop.from, to: hop.to, k: 0, lost: false };
    clock.set(w0 + (hop.start + hop.end) / 2);
    follow(hop.from, w0 + (hop.start + hop.end) / 2, 2.6, 900);
  }
  function tickSend(dt) {
    const an = state.anim, hops = state.info.hops;
    an.t += dt;
    const hop = hops[an.i];
    const k = Math.min(1, an.t / HOP_S);
    if (!an.decided && k >= 0.5) {
      an.decided = true;
      if (ctx.random() >= hop.p) { ctx.sound.play('lost'); an.lost = hop; ctx.view.bundleAnim.lost = true; ctx.view.tags = [{ key: 'lost', text: 'contact failed: bundle lost', cls: 'bad', at: { node: hop.to }, dx: 12, dy: -26 }]; }
    }
    ctx.view.bundleAnim.k = k;
    ctx.redraw();
    if (an.t < HOP_S + GAP_S) return;
    if (an.lost || an.i === hops.length - 1) { finish(); return; }
    an.i++; an.t = 0; an.decided = false;
    ctx.sound.play('hop');
    startHop(an.i);
  }
  function finish() {
    const info = state.info, lostAt = state.anim.lost;
    state.anim = null; state.sending = false;
    ctx.view.bundleAnim = null; ctx.view.hop = null;
    ctx.view.bundleNode = lostAt ? null : R.dst_index;
    if (!lostAt) ctx.view.tags = [{ key: 'home', text: `delivered to ${R.dst}`, cls: 'good', at: { node: R.dst_index }, dx: 12, dy: -26 }];
    state.outcome = lostAt ? 'lost' : 'delivered';
    clock.lock(false);
    ctx.score('routing', (100 * info.probability) / f.exact, { probability: info.probability, optimum: f.exact, outcome: state.outcome });
    if (!lostAt) ctx.sound.play('delivered');
    ctx.sound.play('score', { points: ctx.scores.routing.last, delay: 0.9 });
    ctx.sound.play('reveal', { delay: 1.6 });
    reveal(info, lostAt);
  }

  // estimates as bars with their 95 % intervals, one scale
  function bars(mine) {
    const lo = 0.8, hi = 0.95, X = (p) => 150 + ((Math.max(lo, Math.min(hi, p)) - lo) / (hi - lo)) * 280;
    const rows = [
      ['Your route', mine, null, '#ffd84d'],
      ['Exact optimum', f.exact, null, '#5fe08a'],
      ['Q-learning', f.ql.p, f.ql.ci, '#5ac8fa'],
      ['Scheduler sampling', f.lss.p, f.lss.ci, '#5ac8fa'],
    ];
    const svg = s('svg', { viewBox: '0 0 440 136', class: 'board-svg', role: 'img', 'aria-label': 'Delivery probability of your route, the exact optimum and two statistical estimates' });
    for (let v = lo; v <= hi + 1e-9; v += 0.05) svg.append(s('line', { x1: X(v), x2: X(v), y1: 14, y2: 124, stroke: 'rgba(255,255,255,0.08)' }), s('text', { x: X(v) - 11, y: 134 }, v.toFixed(2)));
    rows.forEach(([label, p, ci, color], i) => {
      const y = 26 + 28 * i;
      svg.append(s('text', { x: 0, y: y + 4, style: 'fill:#dfe6f2' }, label),
        s('rect', { class: 'pop', style: `animation-delay:${0.15 * i}s`, x: 150, y: y - 6, width: Math.max(2, X(p) - 150), height: 12, rx: 3, fill: color, opacity: 0.85 }),
        s('text', { x: Math.min(X(p) + 6, 404), y: y + 4, style: `fill:${color};font-weight:700` }, p.toFixed(3)));
      if (ci) svg.append(s('line', { x1: X(ci[0]), x2: X(ci[1]), y1: y, y2: y, stroke: '#ffffff', 'stroke-width': 1.5 }),
        s('line', { x1: X(ci[0]), x2: X(ci[0]), y1: y - 5, y2: y + 5, stroke: '#fff' }), s('line', { x1: X(ci[1]), x2: X(ci[1]), y1: y - 5, y2: y + 5, stroke: '#fff' }));
    });
    return svg;
  }

  function reveal(info, lostAt) {
    const me = ctx.scores.routing;
    const best = Math.abs(info.probability - f.exact) < 1e-9;
    const est = (e) => `${e.p.toFixed(3)} [${e.ci[0].toFixed(3)}, ${e.ci[1].toFixed(3)}]`;
    state.revealed = true;
    after.replaceChildren(
      h('div', { class: `banner ${lostAt ? 'lost' : 'good'}` }, lostAt ? `The ${name(lostAt.from)} to ${name(lostAt.to)} contact failed this time.` : `Every contact held: the bundle reached ${R.dst}.`),
      scoreHero(me.last),
      h('p', {}, `Your route delivers with probability ${info.probability.toFixed(4)}. `, best ? 'That is the optimum.' : `The optimum is ${f.exact.toFixed(2)}.`, h('span', { class: 'muted' }, ' The score is for the route you chose; the draw is luck.')),
      h('div', { class: 'reveal-head' }, 'How the model solves it'),
      h('p', {}, `One copy, no acknowledgements: a route is worth the product of its contacts. The best plan is patience: ${R.src} keeps the bundle and hands it to ${R.dst} itself at ${hhmm(w0 + f.optimum_route[0][2])}, drawn in green on the board. A relay costs one more contact: ${R.prob.ISL.toFixed(2)} x ${R.prob.GSL.toFixed(2)} = ${R.relay}.`),
      bars(info.probability),
      h('p', { class: 'small muted' }, `The Modest model checker explores every policy and returns the exact value. Q-learning (${R.ql_settings.episodes.toLocaleString('en-US')} episodes) and scheduler sampling (best of ${R.lss_settings.schedulers} random schedulers) simulate: estimates with 95 % intervals, which move a little from run to run.`),
      h('details', { class: 'more' }, h('summary', {}, 'All three formations'),
        h('table', { style: 'width:100%;font-size:12px;border-collapse:collapse' }, h('tr', {}, h('th', {}, 'Formation'), h('th', {}, 'Contacts'), h('th', {}, 'Exact'), h('th', {}, 'Q-learning'), h('th', {}, 'Sampling')),
          Object.entries(R.formations).map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, v.contacts_directed), h('td', {}, v.exact.toFixed(2)), h('td', {}, est(v.ql)), h('td', {}, est(v.lss))))),
        h('p', {}, `Contact probabilities come from the fault tree of challenge 4 (${R.prob_derived.ISL} and ${R.prob_derived.GSL}), rounded to two decimals. `, h('span', { class: 'tag ill' }, 'illustrative rates'))),
      modelChip('routing', link, 'Routing under uncertainty, Modest'),
      learnMore(link),
      h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', onclick: () => ctx.go('reliability') }, 'Next: reliability'),
        h('button', { type: 'button', onclick: () => { state.route = []; clock.lock(true); reset(); } }, 'Try another route')));
    draw(); ctx.redraw();
    panel.scrollTop = 0;
  }

  panel.append(
    h('p', { class: 'prompt' }, `At 06:00 ${R.src} holds a radar image for ${R.dst}. Contacts can fail, and a failed contact loses the only copy. Pick the contacts on the board, then send it.`),
    h('div', { class: 'grid c3' }, stat(R.prob.ISL.toFixed(2), 'sat link works'), stat(R.prob.GSL.toFixed(2), 'ground pass works'), stat(`${R.contacts.length}`, 'contacts in 6 h')),
    actions, after);
  draw();
  return {
    state, pick, send,
    tick(dt) { if (state.anim) tickSend(dt); },
    unmount() { state.alive = false; state.anim = null; },
  };
}
