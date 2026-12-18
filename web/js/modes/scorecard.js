// The score card: one row per challenge, same size, with the model's own answer.

import { h, icon } from '../ui.js';

export default function mount(ctx) {
  const { data, panel, scores, content } = ctx;
  const { schedule, routing, ft, at, scenario } = data;
  const low = schedule.cases.low, r = routing.formations.ST2, st = scenario.stats.ST2;
  const answers = {
    contacts: `${st.gsl_passes} passes in the day, ${st.gsl_mean_min.toFixed(1)} min on average, the longest ${st.gsl_max_min.toFixed(1)} min.`,
    energy: `On a low battery the scheduler keeps ${low.chosen_by_type.GSL_CETT + low.chosen_by_type.GSL_Tolhuin} of 5 passes and ${low.chosen_by_type.ISL} of ${schedule.offered.ISL} link sessions; the charge never drops below ${low.min_a_wh} Wh.`,
    routing: `Hold the bundle and downlink directly: ${r.exact.toFixed(2)}. Relaying first is worth ${routing.relay}.`,
    reliability: `${ft.cut_sets.length} minimal cut sets; the smallest is both ground stations. Top event: ${ft.top_probability.toFixed(5)} (illustrative rates).`,
    security: `All ${at.attacks.length} attacks pass through ${at.steps_in_every_attack.length} shared steps; hardening two of them cuts the best attack ${Math.round(at.base_probability / at.budgets['2'].best).toLocaleString('en-US')} times.`,
  };
  const played = ctx.MODES.filter((m) => m.n);
  const total = played.reduce((s, m) => s + (scores[m.id] ? scores[m.id].points : 0), 0);
  const done = played.filter((m) => scores[m.id]).length;
  ctx.card({ kicker: 'Score card', title: done === 5 ? 'Mission complete' : 'Your mission so far' });
  ctx.flyTo(-38, -58, 3.6, 1600);
  ctx.idle(true);
  const copy = h('button', { type: 'button' }, 'Copy result');
  copy.onclick = async () => {
    const text = `MISSION Control: ${total} of 500 as operator of the SARE swarm (${played.map((m) => `${m.label} ${scores[m.id] ? scores[m.id].points : '-'}`).join(', ')}). ${location.origin}${location.pathname}`;
    try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy failed'; }
  };
  const name = (id, m) => (content.links[id] && content.links[id].model) || m.model;
  panel.append(
    h('div', { class: 'row', style: 'align-items:baseline' }, h('span', { class: 'big-total' }, total), h('span', { class: 'muted' }, `of 500 · ${done} of 5 played`)),
    h('div', { class: 'scorecard' }, played.map((m) => h('div', { class: 'line' },
      h('div', { class: 'ico' }, icon(m.id)),
      h('div', {}, h('b', {}, `${m.n}. ${m.label}`), h('div', { class: 'ans' }, answers[m.id]),
        h('div', { class: 'ans faint' }, `${name(m.id, m)}, ${m.entry}`)),
      h('div', { class: 'pts' }, scores[m.id] ? scores[m.id].points : '-', h('small', {}, '/100'),
        h('div', {}, h('button', { type: 'button', class: 'ghost', onclick: () => ctx.go(m.id) }, scores[m.id] ? 'Replay' : 'Play')))))),
    h('div', { class: 'row' }, copy, h('button', { type: 'button', class: 'ghost', onclick: () => { ctx.clearScores(); ctx.go('score'); } }, 'Clear scores'),
      h('button', { type: 'button', class: 'ghost', onclick: () => ctx.go('explore') }, 'Explore the day')),
    h('p', { class: 'small muted' }, 'A score compares your answer with the model\'s. The best of your tries counts. Scores stay in this browser.'),
    h('p', { class: 'small muted', html: 'All models: <a href="https://mission-project.eu/deliverables/d45-artifact-mots-library.pdf" target="_blank" rel="noopener">MISSION Deliverable D4.5, the model library</a>. MISSION, EU Horizon 2020 MSCA-RISE, grant agreement 101008233. <a href="https://mission-project.eu" target="_blank" rel="noopener">mission-project.eu</a>' }),
  );
  return {};
}
