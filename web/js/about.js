// The ABOUT panel: what is computed, what is chosen, what is invented for the game.

import { h } from './ui.js';
import { GSL_LINK } from './logic.js';

const list = (items) => h('ul', {}, items.map((x) => h('li', { html: x })));

export function aboutContent(data, content = { links: {} }) {
  const { scenario, schedule, routing, ft, at } = data;
  const u = ft.unavailability_class, low = schedule.cases.low, st = scenario.stats.ST2;
  const img = (src, alt, cls) => { const i = h('img', { src, alt, class: cls }); i.onerror = () => i.remove(); return i; };
  const library = Object.entries(content.links || {}).filter(([k]) => k !== 'extras' && k !== 'scenario');
  const L = GSL_LINK;
  return h('div', {},
    h('div', { class: 'about-brand' }, img('img/mission-logo-white.svg', 'MISSION')),
    h('h1', {}, 'About this demonstrator'),
    h('p', {}, 'MISSION Control is the public face of Deliverable D4.6 (Artifact: Demonstrator) of the MISSION project. It runs the models of the MISSION model library (Deliverable D4.5) on one mission: the SARE maritime-surveillance swarm, three radar satellites that watch Argentina\'s fishing area and downlink at Córdoba (CETT) and Tolhuin. You play its operator. Each challenge puts one question to you and then to a model, and scores your answer against the model\'s.'),
    h('p', {}, 'The models ran beforehand: the page reads the results they produced. Your browser adds the bookkeeping, the battery curve of your own plan and the pass telemetry, worked out from the satellite positions. A container with the tools themselves ships with the deliverable for those who want to recompute.'),

    h('h2', { id: 'provenance' }, 'Precomputed with the MISSION model library'),
    h('p', {}, 'Every model result on this page was computed beforehand by the models below and stored as small data files. The lists that follow say what is computed, what is chosen for the demonstration, and what belongs to the game.'),
    library.length ? h('ul', {}, library.map(([, e]) => h('li', {}, h('b', {}, e.model), e.d45 ? ` (D4.5 ${e.d45})` : '', e.partners ? `, ${e.partners}` : ''))) : null,
    h('p', { class: 'small', html: 'The whole library: <a href="https://mission-project.eu/deliverables/d45-artifact-mots-library.pdf" target="_blank" rel="noopener">Deliverable D4.5, Artifact: MOTS Library</a>.' }),

    h('h2', {}, 'Computed'),
    list([
      `<b>Orbits, passes, SAR accesses, inter-satellite links and sunlight</b>: Contact Plan Designer (D4.5 #6), geometric contacts with a 5° elevation mask at the stations. For ST2 it finds ${st.gsl_passes} passes in the day, ${st.gsl_mean_min.toFixed(1)} minutes long on average. The page reads one position a minute and interpolates.`,
      `<b>The energy plan and its battery trace</b>: the dynamic-programming scheduler of Deliverable D1.3 (D4.5 #3), unchanged, on the windows of ${schedule.satellite} from 06:00 to 18:00 UTC. The battery curve of your own plan uses the same kinetic battery equations; a check script compares it with the scheduler\'s trace.`,
      `<b>The routing answer</b>: the contact plan is converted to a Modest model with the converter of Deliverable D3.3 (D4.5 #7). The exact maximum delivery probability (${routing.formations.ST2.exact.toFixed(2)}) comes from the Modest model checker. Lightweight scheduler sampling and Q-learning give statistical estimates, shown with their 95 % intervals.`,
      `<b>Cut sets, top-event probability and importance</b>: the fault tree that RWTH generated with COMPASS from the error model of the swarm (D4.5 #5). ${ft.components.length} components, ${ft.cut_sets.length} minimal cut sets.`,
      `<b>Contact success probabilities</b>: derived from the component unavailabilities (inter-satellite ${ft.contact_probabilities.ISL}, ground ${ft.contact_probabilities.GSL}) and rounded to two decimals for the routing model (${routing.prob.ISL.toFixed(2)} and ${routing.prob.GSL.toFixed(2)}).`,
      `<b>Attack probabilities</b>: the CubeSat attack tree (D4.5 #10) evaluated with the attack-tree library of D4.5 #11.`,
      '<b>LoRa throughput and the probabilistic counter</b> in Explore: the analytical model of D4.5 #8 on CPD coverage, and Storm on the model of D4.5 #1.',
      '<b>Coverage</b> in Explore: each tile of the fishing area counts the radar looks that CPD gives its sample point since midnight.',
      `<b>Pass telemetry</b> (the station cards): elevation, azimuth, range and range rate, worked out in your browser from CPD\'s positions on a spherical Earth; they meet the 5° mask at the start and end of every CPD pass. Doppler, path loss, signal-to-noise ratio and data rate follow the X-band ground-link budget of the SARE paper: ${L.f_hz / 1e9} GHz, ${L.pt_dbm} dBm into a ${L.gt_dbi} dBi antenna, a 13 m dish of ${L.gr_dbi} dBi, ${L.b_hz / 1e6} MHz, ${L.nf_db} dB noise figure, Shannon capacity capped at ${L.rmax_bps / 1e6} Mbit/s.`,
      '<b>The Sun and the Moon</b> stand where they were at the hour shown, from the low-precision formulas of the Astronomical Almanac: within 0.2° of CPD\'s Sun and 0.05° of a full lunar ephemeris. The Moon is drawn three times its size and the Sun about twice.',
    ]),

    h('h2', {}, 'Chosen'),
    list([
      'The day is 1 January 2024. The paper behind SARE gives no absolute orbit plane; the demonstrator uses a dawn-dusk plane (ascending node at 06:00 local time).',
      `The fishing area is sampled as ${scenario.aoi.targets.length} points ${scenario.aoi.grid_deg}° apart, and the radar\'s field of regard is approximated by a ${scenario.aoi.sar_min_elevation_deg}° minimum elevation at those points. Links between satellites are capped at ${scenario.isl_max_range_km} km.`,
      'SARE\'s power budget is not public. The power and battery numbers are those of the GomX-4A reference case of D1.3, which is also the power part of the transponder model (D4.5 #2). The task values (downlink far above radar and inter-satellite sessions) are the D1.3 cost model.',
      'The inter-satellite link is up all day, so it is cut into sessions of 10 minutes every 30 minutes to give the scheduler tasks to choose from.',
      `The low starting charge of challenge 2 (${low.start_a_wh} Wh, 58 % of the available-charge well) is chosen so that the battery limits the plan. The D1.3 starting charge (80 %) is the other case.`,
      `<b>The unavailabilities are illustrative</b>: platform ${u.Core}, radar payload ${u.Data}, ground-link transponder ${u.GSL}, inter-satellite transponder ${u.ISL}, ground station ${u.GS}. The RWTH models say which failures bring the mission down and carry no rates.`,
      `<b>The attack-step probabilities are illustrative</b>: every step succeeds with ${at.p}, a hardened step with ${at.hardened_p}. The model file carries no attributes and only short step names, shown as they are.`,
      'The routing question (one bundle from LEO2 to CETT between 06:00 and 12:00, a single copy, no acknowledgements) and its contact plan (ground passes first, the inter-satellite pair rotating every 10 minutes).',
      'The fault tree calls the satellites Sat1 to Sat3 and the stations GS1 and GS2. The page shows them as LEO0 to LEO2, CETT and Tolhuin.',
      'The view turns with the Earth, so the globe stands still and the Sun goes round. The clock runs 60 to 1200 times faster than real time.',
    ]),

    h('h2', {}, 'Invented for the game'),
    list([
      'The operator, the five challenges and their scores. A score compares your answer with the model\'s on a scale of 0 to 100; the formulas are in the README.',
      'The antenna switches of challenge 1. A real station follows the contact plan on its own.',
      'The dice of challenge 3. They draw each contact with its probability; your score depends on the route you chose and never on the draw.',
      'The budget of two hardening actions in challenge 5, and the three goals of challenge 4.',
      'The tour, the camera moves, the moving pulses on the links, the radar sweep over the fishing area, the glow of the coverage tiles, the lens flare and the slow drift of the clouds are decoration. So are the antennas between passes: they wait facing the next one and stow at the zenith. During a pass they point along the computed elevation and azimuth. Satellites, stations, antennas and links are drawn far larger than to scale, and the spacecraft and antenna models are generic.',
      'The sound is made for the experience and carries no data: the ambient pad, the chimes as a link opens or closes, the faint blips while data flows and the cues of the challenges. It stays off until you switch it on (the speaker in the top bar, or the M key).',
    ]),

    h('h2', {}, 'Pictures and code'),
    list([
      'Earth: NASA Blue Marble (December) and Black Marble, and Blue Marble clouds (public domain). Stars: the Yale Bright Star Catalogue, 5th edition, turned with the Earth at the hour shown. 3D: three.js r170 and its bloom pass (MIT). Display font: Jost (SIL Open Font License).',
      'Case study: J. A. Fraire et al., Quantitative analysis of segmented satellite network architectures: a maritime surveillance case study, Computer Networks 255 (2024) 110874, <a href="https://doi.org/10.1016/j.comnet.2024.110874" target="_blank" rel="noopener">doi:10.1016/j.comnet.2024.110874</a>.',
    ]),

    h('h2', {}, 'Credit'),
    h('div', { class: 'funding' }, img('img/eu-emblem.svg', 'European Union emblem'),
      h('p', { html: 'MISSION (Models in Space Systems: Integration, Operation, and Networking). This project has received funding from the European Union\'s Horizon 2020 research and innovation programme under the Marie Skłodowska-Curie grant agreement No 101008233 (MSCA-RISE). <a href="https://mission-project.eu" target="_blank" rel="noopener">mission-project.eu</a>' })),
    h('p', { class: 'muted small' }, `Data baked ${scenario.generated}.`),
  );
}
