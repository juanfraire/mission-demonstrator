// Challenge 5, security (the CubeSat attack tree, D4.5 #10, metrics by the library
// of D4.5 #11): harden two attack steps so that the attacker's most likely attack
// suffers most. The tree is drawn over the dimmed scene; every box names itself on
// hover, focus or tap (web/content/glossary.json). The reveal runs the five minimal
// attacks one after another up the tree and marks the steps every attack needs.
//
// Tree grid (viewBox 904 x 372): 18 leaf columns on a 48 px pitch from x 44; eight
// rows on a 44 px pitch from y 26; all gate boxes 46 x 28, all step boxes 42 x 28.

import { h, s, stat, oneIn, modelChip, learnMore, scoreHero } from '../ui.js';
import { atBest, atReached } from '../logic.js';

const COLS = ['LI', 'PhC', 'ChC', 'DIC', 'Sh', 'Nm', 'SC', 'CME', 'SLU', 'LDG', 'LM', 'EV', 'LDB', 'MDE', 'CMA', 'UMS', 'DUC', 'CEM'];
// column (in leaf units) and row of each gate, placed by hand for the D4.5 tree
const GATES = {
  DCOp: [9, 0], DoS: [2.5, 1], TDC: [10.5, 1], KR: [15.5, 1], RaW: [12.75, 2], ADA: [9, 3], GA: [7.5, 4], IGP: [6, 5],
  AUI: [0.5, 6], DS: [2.5, 6], CIn: [5, 6], SUC: [7.5, 6], EP: [10.5, 6], TD: [12.5, 6], Ex: [15.5, 6],
};
const BUDGET = 2;
const TIP_SEEN = 'mission-control-tip-v1';

function layout(at) {
  const known = at.leaves.every((l) => COLS.includes(l)) && Object.keys(at.gates).every((g) => GATES[g]);
  const pos = {};
  if (known) {
    COLS.forEach((l, i) => { pos[l] = [i, 7]; });
    Object.assign(pos, GATES);
    return pos;
  }
  // any other tree: steps in file order on the bottom row, gates above the mean of their steps
  const depth = {};
  const walk = (n, d) => { depth[n] = Math.max(depth[n] || 0, d); if (at.gates[n]) at.gates[n][1].forEach((c) => walk(c, d + 1)); };
  walk(at.root, 0);
  const rows = Math.max(...Object.keys(at.gates).map((g) => depth[g])) + 1;
  at.leaves.forEach((l, i) => { pos[l] = [i, rows]; });
  const under = (n) => (at.gates[n] ? [...new Set(at.gates[n][1].flatMap(under))] : [n]);
  for (const g of Object.keys(at.gates)) { const u = under(g); pos[g] = [u.reduce((a, l) => a + pos[l][0], 0) / u.length, depth[g]]; }
  return pos;
}

export default function mount(ctx) {
  const { data, panel, clock, content } = ctx;
  const at = data.at, pos = layout(at), gl = content.glossary || {};
  const link = content.links.security;
  const rowsN = Math.max(...Object.values(pos).map((p) => p[1]));
  const VH = 26 + 44 * rowsN + 54;
  const X = (n) => 44 + 48 * pos[n][0], Y = (n) => 26 + 44 * pos[n][1];
  const hardened = new Set();
  const state = { hardened, submitted: false, note: '', cycle: null, pinned: null };
  ctx.card({ kicker: 'Challenge 5 of 5 · Security', title: 'Harden the CubeSat' });
  ctx.flyTo(-30, -60, 3.8, 1600);
  ctx.dim(true);
  clock.play(true);

  const chart = h('div', { class: 'board-scroll' });
  const status = h('div', { class: 'grid c3' });
  const message = h('p', { class: 'small muted', style: 'min-height:20px' });
  const actions = h('div', { class: 'row' });
  const after = h('div', { style: 'display:grid;gap:12px' });
  const caption = h('div', { class: 'board-hint', hidden: true });
  const seen = ctx.store.get(TIP_SEEN, false);
  const hint = h('div', { class: 'board-hint' }, ctx.phone ? 'Tap any box to read its full name.' : 'Hover any box to read its full name. Click a step in the bottom row to harden it.');
  ctx.board(h('div', {},
    h('div', { class: 'board-head' }, h('h2', {}, 'Attack tree of a CubeSat'),
      h('div', { class: 'board-key' }, h('span', {}, h('i', { style: 'background:#ffd84d' }), 'most likely attack'),
        h('span', {}, h('i', { style: 'background:#5ac8fa' }), 'hardened step'), h('span', {}, h('i', { style: 'border:1.5px solid #5ac8fa;background:transparent' }), 'shared subtree'),
        h('span', {}, 'rounded: or · square: and')),
      seen ? null : hint),
    chart, caption), { center: true });

  // ---- tooltips
  const tipFor = (n, withAction) => {
    const g = gl[n], gate = at.gates[n];
    const kind = gate ? `${gate[0]} gate` : 'attack step';
    const box = h('div', {}, h('div', { class: 'ab' }, `${n} · ${kind}`),
      h('b', {}, g && g.name ? g.name : n),
      g && g.description ? h('p', {}, g.description) : null,
      !gate ? h('p', {}, `Succeeds with ${hardened.has(n) ? at.hardened_p : at.p}${hardened.has(n) ? ' (hardened)' : ''}.`) : null,
      g && g.source && /not expanded|typo/i.test(g.source) ? h('p', { class: 'caveat' }, `Name inferred. ${g.source}`) : null,
      withAction ? h('div', { class: 'row' }, h('button', { type: 'button', class: hardened.has(n) ? '' : 'primary', onclick: () => { toggle(n); ctx.tip.hide(); state.pinned = null; } }, hardened.has(n) ? 'Take back' : 'Harden this step'),
        h('button', { type: 'button', class: 'ghost', onclick: () => { ctx.tip.hide(); state.pinned = null; } }, 'Close')) : null);
    return box;
  };
  const showTip = (n, el, interactive) => {
    ctx.tip.show(el, tipFor(n, interactive), { interactive });
    if (!ctx.store.get(TIP_SEEN, false)) { ctx.store.set(TIP_SEEN, true); hint.remove(); }
  };

  function draw() {
    const best = atBest(at, hardened), inAttack = new Set(best.attack), reached = atReached(at, best.attack);
    const cyc = state.cycle && state.cycle.i >= 0 ? at.attacks[state.cycle.order[state.cycle.i]] : null;
    const showA = cyc ? new Set(cyc) : inAttack, showR = cyc ? atReached(at, cyc) : reached;
    const everyStep = new Set(state.submitted ? at.steps_in_every_attack : []);
    const svg = s('svg', { viewBox: `0 0 904 ${VH}`, class: 'board-svg', style: ctx.phone ? 'min-width:720px' : '', role: 'group', 'aria-label': 'Attack tree of the CubeSat' });
    const lit = (n) => (at.gates[n] ? showR.has(n) : showA.has(n));
    for (const [g, [, kids]] of Object.entries(at.gates)) {
      for (const k of kids) {
        const on = lit(g) && lit(k);
        svg.append(s('line', { class: on && cyc ? 'flow' : '', x1: X(g), y1: Y(g) + 14, x2: X(k), y2: Y(k) - 14, stroke: on ? '#ffd84d' : 'rgba(160,190,255,0.22)', 'stroke-width': on ? 2.2 : 1.2 }));
      }
    }
    const node = (n, rect, text, sub, onClick) => {
      const g = s('g', { class: 'node', tabindex: 0, role: 'button', 'aria-label': `${gl[n] && gl[n].name ? gl[n].name : n} (${n})`, 'data-node': n }, rect, text, sub);
      g.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !state.pinned) showTip(n, g, false); });
      g.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !state.pinned) ctx.tip.hide(); });
      g.addEventListener('focus', () => { if (!state.pinned) showTip(n, g, false); });
      g.addEventListener('blur', () => { if (!state.pinned) ctx.tip.hide(); });
      g.addEventListener('click', (e) => onClick(e, g));
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick({ pointerType: 'keyboard' }, g); } });
      return g;
    };
    for (const [g, [kind]] of Object.entries(at.gates)) {
      const on = lit(g), shared = at.shared_subtrees.includes(g);
      svg.append(node(g,
        s('rect', { x: X(g) - 23, y: Y(g) - 14, width: 46, height: 28, rx: kind === 'OR' ? 14 : 4, fill: on ? 'rgba(255,216,77,0.12)' : 'rgba(12,19,36,0.95)', stroke: on ? '#ffd84d' : shared ? '#5ac8fa' : 'rgba(160,190,255,0.35)', 'stroke-width': on || shared ? 2 : 1.2 }),
        s('text', { x: X(g), y: Y(g) + 1, 'text-anchor': 'middle', style: `fill:${on ? '#ffd84d' : '#e8eef8'};font-weight:650;pointer-events:none` }, g),
        s('text', { x: X(g), y: Y(g) + 10.5, 'text-anchor': 'middle', style: 'font-size:8px;pointer-events:none' }, kind.toLowerCase()),
        (e, el) => { if (e.pointerType !== 'mouse') { state.pinned = g; showTip(g, el, false); } }));
    }
    for (const l of at.leaves) {
      const on = showA.has(l), hard = hardened.has(l), every = everyStep.has(l);
      svg.append(node(l,
        s('rect', { class: every ? 'pulse' : '', x: X(l) - 21, y: Y(l) - 14, width: 42, height: 28, rx: 5, fill: hard ? '#5ac8fa' : on ? 'rgba(255,216,77,0.12)' : 'rgba(8,13,26,0.95)', stroke: every ? '#5fe08a' : on ? '#ffd84d' : 'rgba(160,190,255,0.35)', 'stroke-width': on || every ? 2 : 1.2, style: hard ? 'filter:drop-shadow(0 0 6px #5ac8fa)' : '' }),
        s('text', { x: X(l), y: Y(l) + 4, 'text-anchor': 'middle', style: `fill:${hard ? '#04121c' : on ? '#ffd84d' : '#e8eef8'};font-weight:650;pointer-events:none` }, l),
        s('text', { x: X(l), y: Y(l) + 27, 'text-anchor': 'middle', style: `font-size:9.5px;pointer-events:none;${hard ? 'fill:#5ac8fa' : ''}` }, hard ? at.hardened_p : at.p),
        (e, el) => {
          if (e.pointerType === 'touch' || e.pointerType === 'pen') { state.pinned = l; showTip(l, el, true); return; }
          if (e.pointerType === 'keyboard') { toggle(l); el = chart.querySelector(`[data-node="${l}"]`); if (el) el.focus(); return; }
          toggle(l);
          const again = chart.querySelector(`[data-node="${l}"]`);
          if (again && e.pointerType === 'mouse') showTip(l, again, false);
        }));
    }
    if (state.submitted) svg.append(s('text', { x: 904 / 2, y: VH - 4, 'text-anchor': 'middle', style: 'fill:#5fe08a' }, 'green: the steps in every attack, where hardening pays'));
    chart.replaceChildren(svg);
    status.replaceChildren(
      stat(oneIn(best.p), 'attacker\'s best chance', state.submitted ? `best defence: ${oneIn(at.budgets[BUDGET].best)}` : null, 'gold'),
      stat(`${best.attack.length} steps`, 'in its most likely attack'),
      stat(`${BUDGET - hardened.size} of ${BUDGET}`, 'hardenings left'));
    message.textContent = state.note || (ctx.phone ? 'Tap a step in the bottom row to read it and harden it.' : 'Click a step in the bottom row to harden it, again to take it back.');
    actions.replaceChildren(
      h('button', { class: 'primary', type: 'button', disabled: hardened.size === 0, onclick: submit }, 'Submit defence'),
      h('button', { type: 'button', class: 'ghost', disabled: hardened.size === 0, onclick: () => { hardened.clear(); state.note = ''; draw(); } }, 'Clear'));
  }
  function toggle(l) {
    if (hardened.has(l)) { hardened.delete(l); state.note = ''; ctx.sound.play('toggle'); } else if (hardened.size >= BUDGET) { state.note = `Only ${BUDGET} hardenings. Take one back first.`; ctx.toast(state.note); ctx.sound.play('deny'); }
    else { hardened.add(l); state.note = ''; ctx.sound.play('defend'); }
    draw();
  }
  function submit() {
    const p = atBest(at, hardened).p, ref = at.budgets[BUDGET];
    const points = (100 * Math.log(at.base_probability / p)) / Math.log(at.base_probability / ref.best);
    ctx.score('security', points, { probability: p, best: ref.best });
    ctx.sound.play('score', { points: ctx.scores.security.last });
    ctx.sound.play('reveal', { delay: 0.8 });
    state.submitted = true;
    state.cycle = { i: -1, t: 99, order: [...at.attacks.keys()] };
    caption.hidden = false;
    const shared = at.steps_in_every_attack;
    after.replaceChildren(
      scoreHero(ctx.scores.security.last),
      h('p', {}, p >= at.base_probability ? 'The attacker\'s best chance did not move: another attack of the same size took over.'
        : `You cut the attacker's best chance from ${oneIn(at.base_probability)} to ${oneIn(p)}.`),
      h('div', { class: 'reveal-head' }, 'How the model solves it'),
      h('p', {}, `The library enumerates the ${at.attacks.length} minimal attacks, running now on the board one after another. Every one passes through ${shared.join(', ')} (under IGP, in green): hardening anywhere else leaves the attacker another way round.`),
      h('p', {}, `One hardening inside IGP cuts the best chance by ${(100 * at.budgets['1'].reduction).toFixed(0)} %. With two, the ${ref.optimal_sets} best pairs of ${ref.of} all sit inside IGP: ${oneIn(ref.best)}.`),
      h('p', { class: 'small muted' }, `The model file carries no numbers. Every step succeeds with ${at.p} here and a hardened step with ${at.hardened_p}. `, h('span', { class: 'tag ill' }, 'illustrative probabilities')),
      modelChip('security', link, 'CubeSat attack tree'),
      learnMore(link),
      h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', onclick: () => ctx.go('score') }, 'See your score card'),
        h('button', { type: 'button', onclick: () => ctx.go('security') }, 'Try again')));
    draw();
    panel.scrollTop = 0;
  }

  panel.append(
    h('p', { class: 'prompt' }, `An attacker wants to disrupt a CubeSat of the swarm and takes its most likely path, in gold. Harden ${BUDGET} steps to cut its odds the most.`),
    status, message, actions, after);
  draw();
  const away = (e) => { if (state.pinned && !e.target.closest('#tip') && !e.target.closest('.node')) { state.pinned = null; ctx.tip.hide(); } };
  document.addEventListener('pointerdown', away);
  return {
    state, toggle, submit,
    tick(dt) {
      const c = state.cycle;
      if (!c) return;
      c.t += dt;
      if (c.t < 1.6) return;
      c.t = 0; c.i = (c.i + 1) % at.attacks.length;
      c.shown = (c.shown || 0) + 1;
      if (c.shown <= at.attacks.length) ctx.sound.play('attack');   // the first round of the attacks only
      const a = at.attacks[c.order[c.i]];
      const p = a.reduce((x, st) => x * (hardened.has(st) ? at.hardened_p : at.p), 1);
      caption.textContent = `Attack ${c.i + 1} of ${at.attacks.length}: ${a.length} steps, chance ${oneIn(p)} with your hardening`;
      draw();
    },
    unmount() { document.removeEventListener('pointerdown', away); ctx.tip.hide(); state.cycle = null; },
  };
}
