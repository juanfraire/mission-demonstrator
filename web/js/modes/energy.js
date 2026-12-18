// Challenge 2, energy (the D1.3 scheduler, D4.5 #3): choose which passes, radar
// accesses and link sessions LEO0 takes, inside the battery limits. The plan sits on
// the board as task chips over a battery chart; in the scene a ring round LEO0 shows
// its charge at the clock's time and its beams show the task it is doing. The
// scheduler's plan on the same CPD windows is the answer.
//
// Chart grid (viewBox 920 x 266): label gutter 76 px, time axis from x 76 to 908;
// four task lanes 21 px high on a 27 px pitch from y 22; battery chart y 150..246.

import { h, s, stat, segmented, modelChip, learnMore, scoreHero } from '../ui.js';
import { simulatePlan, conflictsWith, planSeconds, hhmm, WH } from '../logic.js';

const W = 920, GUT = 76, LANE = { GSL_CETT: 0, GSL_Tolhuin: 1, SAR: 2, ISL: 3 };
const LANE_NAMES = ['CETT pass', 'Tolhuin pass', 'Radar', 'Sat link'];
const FILL = { GSL_CETT: '#5fe08a', GSL_Tolhuin: '#5fe08a', SAR: '#ffa94d', ISL: '#5ac8fa' };
const L0 = 22, PITCH = 27, LH = 21, B0 = 150, B1 = 246, VH = 266;

export default function mount(ctx) {
  const { data, panel, clock, content } = ctx;
  const sch = data.schedule, bat = sch.battery;
  const link = content.links.energy;
  const x = (t) => GUT + ((t - sch.start_s) / (sch.end_s - sch.start_s)) * (W - GUT - 12);
  const state = { key: ctx.params.get('case') === 'nominal' ? 'nominal' : 'low', chosen: new Set(), revealed: false, submitted: false, message: '', animate: false, playing: false };
  ctx.card({ kicker: 'Challenge 2 of 5 · Energy', title: `Plan ${sch.satellite}'s day` });
  ctx.view.focusSat = 0;
  ctx.view.window = [sch.start_s, sch.end_s];
  ctx.flyTo(-38, -60, 3.3, 1600);
  clock.play(false); clock.set(sch.tasks[0].start - 120); clock.setSpeed(60);

  const chart = h('div', { class: 'board-scroll' });
  const status = h('div', { class: 'grid c3' });
  const message = h('p', { class: 'small', style: 'min-height:36px' });
  const actions = h('div', { class: 'row' });
  const after = h('div', { style: 'display:grid;gap:12px' });
  const secondary = (ids) => [...ids].reduce((a, i) => a + (sch.tasks[i].type.startsWith('GSL') ? 0 : sch.tasks[i].weight), 0);
  let cursor = null;

  const boardNode = h('div', {},
    h('div', { class: 'board-head' }, h('h2', {}, `${sch.satellite}, 06:00 to 18:00 UTC`),
      h('div', { class: 'board-key' }, h('span', {}, h('i', { style: 'background:#5fe08a' }), 'pass'), h('span', {}, h('i', { style: 'background:#ffa94d' }), 'radar'),
        h('span', {}, h('i', { style: 'background:#5ac8fa' }), 'sat link'), h('span', {}, h('i', { style: 'background:#0a1120;border:1px solid #33415c' }), 'eclipse'),
        h('span', {}, h('i', { style: 'background:#ffd84d' }), 'your battery'))),
    chart);
  ctx.board(boardNode);

  function draw() {
    const cs = sch.cases[state.key];
    const sim = simulatePlan(sch, state.key, state.chosen);
    const ref = state.revealed ? cs.trace : null;
    const hi = Math.ceil(Math.max(cs.max_a_wh, sim.trace.reduce((m, p) => Math.max(m, p[1] / WH), 0)) + 0.6);
    const lo = Math.floor(Math.min(bat.min_a / WH, sim.minA / WH) - 0.4);
    const y = (mj) => B1 - ((mj / WH - lo) / (hi - lo)) * (B1 - B0);
    const svg = s('svg', { viewBox: `0 0 ${W} ${VH}`, class: 'board-svg', style: ctx.phone ? 'min-width:760px' : '', role: 'img', 'aria-label': 'Task windows and battery charge' });
    // eclipse bands across lanes and chart
    let prev = sch.start_s;
    for (const w of [...sch.sun, [sch.end_s, sch.end_s]]) {
      const a = Math.max(prev, sch.start_s), b = Math.min(w[0], sch.end_s);
      if (b > a) svg.append(s('rect', { x: x(a), y: L0 - 4, width: x(b) - x(a), height: B1 - L0 + 4, fill: 'rgba(0,0,0,0.35)' }));
      prev = w[1];
    }
    for (let hr = sch.start_s / 3600; hr <= sch.end_s / 3600; hr++) {
      svg.append(s('line', { x1: x(hr * 3600), x2: x(hr * 3600), y1: L0 - 4, y2: B1, stroke: 'rgba(255,255,255,0.06)' }),
        s('text', { x: Math.min(x(hr * 3600), W - 20), y: 12, 'text-anchor': 'middle' }, `${String(hr).padStart(2, '0')}:00`));
    }
    LANE_NAMES.forEach((n, i) => svg.append(s('text', { x: 0, y: L0 + PITCH * i + 15 }, n)));
    let rank = 0;
    for (const t of sch.tasks) {
      const ly = L0 + PITCH * LANE[t.type], on = state.chosen.has(t.id);
      const blocked = !on && conflictsWith(sch, t.id, state.chosen).length > 0;
      const wd = Math.max(6, x(t.stop) - x(t.start));
      const g = s('g', { opacity: blocked ? 0.28 : 1, 'data-task': t.id });
      if (t.slew_stop - t.slew_start > t.stop - t.start) g.append(s('rect', { x: x(t.slew_start), y: ly + 8, width: x(t.slew_stop) - x(t.slew_start), height: 5, rx: 2.5, fill: FILL[t.type], opacity: on ? 0.4 : 0.12 }));
      g.append(s('rect', { x: x(t.start), y: ly, width: wd, height: LH, rx: 4, fill: on ? FILL[t.type] : 'rgba(10,17,32,0.9)', stroke: FILL[t.type], 'stroke-width': 1.5, style: on ? `filter:drop-shadow(0 0 4px ${FILL[t.type]})` : '' }));
      if (state.revealed && cs.chosen.includes(t.id)) {
        g.append(s('circle', { class: state.animate ? 'pop' : '', style: state.animate ? `animation-delay:${0.15 + 0.12 * rank}s` : '', cx: x(t.start) + wd / 2, cy: ly + LH / 2, r: 3.6, fill: on ? '#06121c' : '#ffffff' }));
        rank++;
      }
      const hw = Math.max(wd / 2, 14);
      g.append(s('rect', { class: 'hit', x: x(t.start) + wd / 2 - hw, y: ly - 3, width: 2 * hw, height: LH + 6, onclick: () => toggle(t.id) },
        s('title', {}, `${LANE_NAMES[LANE[t.type]]} ${hhmm(t.start)} to ${hhmm(t.stop)}, ${t.stop - t.start} s`)));
      svg.append(g);
    }
    // battery chart
    svg.append(s('text', { x: 0, y: B0 + 4 }, 'Battery'), s('text', { x: 0, y: B0 + 17 }, '(Wh)'));
    for (let v = lo; v <= hi; v += hi - lo > 8 ? 2 : 1) svg.append(s('line', { x1: GUT, x2: W - 12, y1: y(v * WH), y2: y(v * WH), stroke: 'rgba(255,255,255,0.06)' }), s('text', { x: GUT - 6, y: y(v * WH) + 4, 'text-anchor': 'end' }, v));
    svg.append(s('rect', { x: GUT, y: y(bat.min_a), width: W - 12 - GUT, height: Math.max(0, B1 - y(bat.min_a)), fill: 'rgba(255,90,90,0.08)' }),
      s('line', { x1: GUT, x2: W - 12, y1: y(bat.min_a), y2: y(bat.min_a), stroke: '#ff6b6b', 'stroke-dasharray': '5 4' }),
      s('text', { x: GUT + 6, y: y(bat.min_a) + 13, style: 'fill:#ff8f8f' }, `safe mode below ${(bat.min_a / WH).toFixed(1)} Wh`),
      s('line', { x1: W - 46, x2: W - 12, y1: y(bat.end_a), y2: y(bat.end_a), stroke: '#ff6b6b', 'stroke-width': 3 }),
      s('text', { x: W - 52, y: y(bat.end_a) + 14, 'text-anchor': 'end', style: 'fill:#ff8f8f' }, `needed at 18:00: ${(bat.end_a / WH).toFixed(1)} Wh`));
    const line = (trace, color, width, cls) => s('polyline', { class: cls || null, pathLength: cls ? 1 : null, style: cls ? '--len:1' : null, points: trace.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linejoin': 'round' });
    if (ref) svg.append(line(ref, '#5fe08a', 2, state.animate ? 'draw' : null));
    svg.append(line(sim.trace, sim.ok ? '#ffd84d' : '#ff6b6b', 2.4));
    if (ref) svg.append(s('text', { x: W - 14, y: B0 - 4, 'text-anchor': 'end', style: 'fill:#5fe08a' }, 'green: the scheduler\'s battery; white dots: its tasks'));
    cursor = s('line', { x1: 0, x2: 0, y1: L0 - 4, y2: B1, stroke: '#ffffff', 'stroke-width': 1.5, opacity: 0.7 });
    svg.append(cursor);
    // click the axis to move the clock
    svg.append(s('rect', { class: 'hit', x: GUT, y: 0, width: W - GUT - 12, height: 16, style: 'cursor:ew-resize', onclick: (e) => { const r = svg.getBoundingClientRect(); const fx = ((e.clientX - r.left) / r.width) * W; clock.set(sch.start_s + ((fx - GUT) / (W - GUT - 12)) * (sch.end_s - sch.start_s)); } }));
    chart.replaceChildren(svg);
    placeCursor();
    state.animate = false;

    const mine = planSeconds(sch, state.chosen), theirs = planSeconds(sch, cs.chosen);
    const sessions = [...state.chosen].filter((i) => sch.tasks[i].type === 'ISL').length;
    const show = state.revealed;
    status.replaceChildren(
      stat(`${mine.downlink} s`, 'downlink', show ? `model: ${theirs.downlink} s` : null),
      stat(`${sessions}${mine.sar ? ' + radar' : ''}`, 'link sessions', show ? `model: ${cs.chosen_by_type.ISL}` : null),
      stat(`${(sim.minA / WH).toFixed(1)} Wh`, 'lowest charge', show ? `model: ${cs.min_a_wh} Wh` : null, sim.ok ? '' : 'bad'));
    const v = sim.violations[0];
    message.className = `small ${v ? 'bad' : 'muted'}`;
    message.textContent = v
      ? (v.kind === 'end' ? `The battery ends at ${(sim.endA / WH).toFixed(1)} Wh, below the ${(bat.end_a / WH).toFixed(1)} Wh needed at 18:00. Drop a task.`
        : `The battery falls into safe mode at ${hhmm(v.t)}. Drop a task before then.`)
      : state.message || 'Downlink is worth the most. The thin bar round a task is the satellite turning, 10 minutes each way.';
    actions.replaceChildren(
      h('button', { class: 'primary', type: 'button', disabled: !sim.ok || state.chosen.size === 0, onclick: () => submit(sim) }, 'Submit plan'),
      h('button', { type: 'button', disabled: state.chosen.size === 0, onclick: playPlan }, state.playing ? 'Playing' : 'Play the plan'),
      h('button', { type: 'button', class: 'ghost', onclick: () => { state.chosen.clear(); state.message = ''; draw(); } }, 'Clear'),
      ...(state.submitted ? [h('button', { type: 'button', class: 'ghost', onclick: () => { state.chosen = new Set(cs.chosen); state.message = 'This is the scheduler\'s plan.'; draw(); } }, 'Load the scheduler\'s plan')] : []));
    state.sim = sim;
    ctx.redraw();
  }
  function placeCursor() {
    if (!cursor) return;
    const inside = clock.t >= sch.start_s && clock.t <= sch.end_s;
    cursor.setAttribute('x1', x(clock.t)); cursor.setAttribute('x2', x(clock.t));
    cursor.setAttribute('opacity', inside ? 0.75 : 0);
  }

  function toggle(id) {
    const t = sch.tasks[id];
    const wasOk = !state.sim || state.sim.ok;
    if (state.chosen.has(id)) { state.chosen.delete(id); state.message = ''; } else {
      const clash = conflictsWith(sch, id, state.chosen);
      if (clash.length) {
        const o = sch.tasks[clash[0]];
        state.message = `That overlaps the ${LANE_NAMES[LANE[o.type]].toLowerCase()} at ${hhmm(o.start)}, turns included. The satellite points at one thing at a time.`;
        ctx.toast('Overlap: the satellite points at one thing at a time');
        ctx.sound.play('deny');
      } else { state.chosen.add(id); state.message = ''; }
    }
    if (!state.playing) clock.set(t.start + (t.stop - t.start) / 2);
    draw();
    if (wasOk && !state.sim.ok) ctx.sound.play('battLow', { severe: true });
  }
  function playPlan() {
    state.playing = true;
    clock.set(sch.start_s); clock.setSpeed(1200); clock.play(true);
    draw();
  }

  function submit(sim) {
    const cs = sch.cases[state.key];
    const mine = planSeconds(sch, state.chosen), theirs = planSeconds(sch, cs.chosen);
    const dl = Math.min(1, mine.downlink / theirs.downlink);
    const sec = Math.min(1, secondary(state.chosen) / secondary(cs.chosen));
    ctx.score('energy', 70 * dl + 30 * sec, { case: state.key, value: sim.value, reference: cs.value });
    ctx.sound.play('score', { points: ctx.scores.energy.last });
    ctx.sound.play('reveal', { delay: 0.8 });
    state.revealed = true; state.submitted = true; state.animate = true;
    const me = ctx.scores.energy;
    const same = sim.value === cs.value, above = sim.value > cs.value;
    after.replaceChildren(
      scoreHero(me.last),
      h('p', {}, same ? 'Your plan is worth exactly the scheduler\'s.' : above ? 'Your plan is worth more than the scheduler\'s in this page\'s battery model. That should not happen: please tell us.' : `Your plan carries ${Math.round(100 * dl)} % of the scheduler's downlink and ${Math.round(100 * sec)} % of its other work.`),
      h('div', { class: 'reveal-head' }, 'How the model solves it'),
      h('p', {}, `On the board, white dots mark the scheduler's tasks and the green curve its battery. It keeps ${cs.chosen_by_type.GSL_CETT + cs.chosen_by_type.GSL_Tolhuin} of the ${sch.offered.GSL_CETT + sch.offered.GSL_Tolhuin} passes (${theirs.downlink} s of downlink), the longer one wherever two overlap, then fits ${cs.chosen_by_type.ISL} of the ${sch.offered.ISL} link sessions${state.key === 'low' ? ` without dropping into safe mode and ends above ${(bat.end_a / WH).toFixed(1)} Wh` : '; with this charge only the turns limit it'}. Dynamic programming, ${cs.dp_seconds} s.`),
      h('p', { class: 'small muted' }, 'Power and battery are those of the GomX-4A reference case of D1.3 (SARE\'s are not public). The windows and the sunlight are CPD\'s.'),
      modelChip('energy', link, 'Resource-aware scheduler of D1.3'),
      learnMore(link),
      h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', onclick: () => ctx.go('routing') }, 'Next: routing'),
        h('button', { type: 'button', onclick: () => ctx.go('energy') }, 'Try again')));
    draw();
    panel.scrollTop = 0;
  }

  panel.append(
    h('p', { class: 'prompt' }, 'Tap tasks on the board to build the plan. Keep the battery above the red line.'),
    h('div', { class: 'row' },
      segmented([['low', sch.cases.low.label], ['nominal', sch.cases.nominal.label]], state.key, (k) => { state.key = k; state.chosen.clear(); state.revealed = false; state.submitted = false; state.message = ''; after.replaceChildren(); draw(); }),
      h('span', { class: 'tag ill' }, 'low start chosen for the game')),
    status, message, actions, after,
    h('p', { class: 'hint' }, 'The ring round LEO0 on the globe is its battery at the clock\'s time.'));
  draw();

  return {
    state, toggle, draw,
    onFrame(snap) {
      placeCursor();
      const sim = state.sim;
      if (!sim) return;
      const t = Math.max(sch.start_s, Math.min(sch.end_s, snap.t));
      let a = sim.trace[0][1];
      for (let i = 0; i < sim.trace.length; i++) {
        const p = sim.trace[i];
        if (p[0] > t) { const q = sim.trace[i - 1]; if (q) a = q[1] + ((p[1] - q[1]) * (t - q[0])) / (p[0] - q[0]); break; }
        a = p[1];
      }
      const task = { gsl: null, sar: false, isl: false };
      for (const i of state.chosen) {
        const k = sch.tasks[i];
        if (t >= k.start && t < k.stop) { if (k.type === 'SAR') task.sar = true; else if (k.type === 'ISL') task.isl = true; else task.gsl = k.type === 'GSL_CETT' ? 0 : 1; }
      }
      const low = a < bat.min_a, near = a < bat.min_a * 1.12;
      // a soft warning as the charge falls near the safe-mode line, and again below it
      const level = low ? 2 : near ? 1 : 0;
      if (level > (state.battLevel ?? 0)) ctx.sound.play('battLow', { severe: low });
      state.battLevel = level;
      ctx.view.energy = { sat: 0, task, soc: a / bat.max_a, socColor: low ? '#ff6b6b' : near ? '#ffa94d' : '#5fe08a' };
      ctx.view.tags = [{ key: 'soc', text: `${(a / WH).toFixed(1)} Wh`, cls: low ? 'bad' : near ? 'gold' : 'good', at: { sat: 0 }, dx: -70, dy: 18 }];
      if (state.playing && (snap.t >= sch.end_s || !clock.playing)) { state.playing = false; clock.play(false); clock.setSpeed(60); draw(); }
    },
  };
}
