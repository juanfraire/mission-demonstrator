// Explore: the free mode. The day runs, the visitor turns the globe, scrubs the day
// and switches formation. The card stays short; the rest opens on demand.

import { h, stat, segmented, learnMore } from '../ui.js';

export default function mount(ctx) {
  const { data, panel, content } = ctx;
  const { scenario, extras } = data;
  ctx.card({ kicker: 'MISSION demonstrator', title: 'Run the SARE swarm for a day' });
  ctx.flyTo(-40, -58, 3.4, 1800);
  // the fishing area's tiles count the day's radar looks; the stations show pass telemetry
  Object.assign(ctx.view, { coverage: true, telemetry: true });

  const stats = h('div', { class: 'grid c2' });
  const drawStats = (f) => {
    const x = scenario.stats[f];
    stats.replaceChildren(
      stat(`${x.gsl_passes}`, 'ground passes in the day'),
      stat(`${x.gsl_mean_min.toFixed(1)} min`, `mean pass, longest ${x.gsl_max_min.toFixed(1)}`),
      stat(`${x.aoi_contacts}`, 'radar looks at area points'),
      stat(`${x.isl_one_hop_mean_km} km`, 'between neighbours'));
  };
  drawStats(ctx.formation);

  const now = h('div', { class: 'small', style: 'display:grid;gap:3px;min-height:72px' });
  let shown = '';

  const ex = (content.links && content.links.extras) || {};
  const extraCard = (key, title, text, tagIll) => h('div', { class: 'stat', style: 'min-height:0' },
    h('b', { style: 'font-size:14px' }, title), h('p', { class: 'small muted', style: 'margin-top:3px' }, text),
    tagIll ? h('span', { class: 'tag ill', style: 'margin-top:6px' }, tagIll) : null, learnMore(ex[key]));
  const extrasList = [];
  if (extras.lora) {
    const t = extras.lora.throughput, last = t[t.length - 1];
    extrasList.push(extraCard('lora', 'IoT buoys over LoRa (D4.5 #8)', `If buoys in the fishing area sent LoRa frames to the swarm, it would cover part of the area ${(100 * extras.lora.covered_fraction).toFixed(1)} % of the day. With ${last.devices.toLocaleString('en-US')} devices, plain ALOHA delivers a normalised throughput of ${last.aloha} and the coverage-aware back-off ${last.coverage_aware}.`, 'traffic settings illustrative'));
  }
  if (extras.counter) {
    const f = extras.counter.flip;
    extrasList.push(extraCard('counter', 'A counter under attack (D4.5 #1)', `Storm computes the chance that an adversary flips a branch prediction within ${extras.counter.K} steps: ${f[0].p0} for a ${f[0].kbits}-bit counter, ${f[f.length - 1].p0} for ${f[f.length - 1].kbits} bits. This model does not depend on the orbit.`));
  }
  extrasList.push(extraCard('bpv7', 'Transponder and bundle grammar (D4.5 #2, #9)', 'The transponder model supplies the link limits that CPD applies and the power draw the scheduler charges. The Bundle Protocol grammar generates test bundles for a DTN node; it runs in the container, outside this page.'));

  panel.append(
    h('p', { class: 'prompt' }, 'Three radar satellites watch Argentina\'s fishing area. Five models of the MISSION library planned their day. Can you match them?'),
    h('div', { class: 'row' },
      h('button', { class: 'primary', type: 'button', onclick: () => ctx.go('contacts') }, 'Play the 5 challenges'),
      h('button', { type: 'button', onclick: () => document.getElementById('tour-btn').click() }, 'Take the tour')),
    h('p', { class: 'hint' }, ctx.phone ? 'Drag to turn the globe, pinch to zoom, drag the timeline.' : 'Drag to turn the globe, scroll to zoom, drag the timeline to move through the day.'),
    h('details', { class: 'more', open: !ctx.phone || null },
      h('summary', {}, 'Formations and the live view'),
      h('div', { class: 'row' },
        segmented(scenario.formations.map((f) => [f, f]), ctx.formation, async (f) => { await ctx.setFormation(f); drawStats(f); }),
        h('span', { class: 'muted small' }, 'stair (ST), cross-track (CT); 2° or 8° apart')),
      stats,
      h('p', { class: 'small muted' }, 'Computed by Contact Plan Designer (D4.5 #6).'),
      now),
    h('details', { class: 'more' }, h('summary', {}, 'More models of the library'), h('div', { class: 'grid' }, extrasList)));

  return {
    onFrame(snap) {
      const st = scenario.stations;
      const done = data.orbit.aoi.filter((c) => c[2] <= snap.t);
      const tiles = new Set(done.map((c) => c[1])).size;
      const lines = [
        [snap.gsl.length ? `Ground link: ${snap.gsl.map((c) => `${snap.sats[c.sat].name} to ${st[c.station].name}`).join(', ')}` : 'No satellite over a station', snap.gsl.length ? 'ok' : 'muted'],
        [snap.sar.length ? `Radar sees ${new Set(snap.sar.map((c) => c.target)).size} of ${scenario.aoi.targets.length} area points` : 'Radar outside the fishing area', snap.sar.length ? 'warn' : 'muted'],
        [`Coverage since midnight: ${tiles} of ${scenario.aoi.targets.length} tiles, ${done.length} looks`, tiles ? 'warn' : 'muted'],
        [`Satellite links: ${snap.isl.map((c) => `${Math.round(c.range)} km`).join(', ')}`, ''],
        [`In sunlight: ${snap.sats.filter((x) => x.sunlit).map((x) => x.name).join(', ') || 'none (eclipse)'}`, ''],
      ];
      const text = lines.map((l) => l[0]).join('|');
      if (text === shown) return;
      shown = text;
      now.replaceChildren(...lines.map(([l, c]) => h('div', { class: c }, l)));
    },
  };
}
