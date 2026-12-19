// Browser test and screenshots of the web demonstrator, in headless Chrome.
// Serves web/, opens the title sequence, the tour, Explore and every challenge at a
// desktop and a phone size, plays each challenge through to its model reveal, checks
// the scores and the console, measures the frame time, and writes web/shots/*.jpg.
// Then the sound (js/audio.js), in a fresh browser profile: off by default with no
// AudioContext and no audio request, on with ?sound=1 and a click, cues at x60 and x1200,
// the M key, and every cue once.
//
//   node tools/shots_web.mjs            exit 1 on a console error or a failed check
//   ONLY=desktop node tools/shots_web.mjs   one size only (ONLY=sound: the sound checks only)
//
// It needs puppeteer-core and Chrome. puppeteer-core is not a dependency of this
// repository: point PUPPETEER_CORE at an installed copy (the default is the one of
// the visuals project) and CHROME at the browser.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, '..', 'web', 'shots');
mkdirSync(shots, { recursive: true });
const core = process.env.PUPPETEER_CORE || join(homedir(), 'Documents/Code/visuals/talks/delta-show/globe/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
const puppeteer = (await import(pathToFileURL(core).href)).default;
const PORT = 8047, base = `http://127.0.0.1:${PORT}/`;

const server = spawn('python3', [join(here, 'serve_web.py'), String(PORT)], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(700);

let fails = 0, passes = 0;
const check = (ok, msg) => { console.log((ok ? '  ok    ' : '  FAIL  ') + msg); ok ? passes++ : fails++; };
const errors = [];
const perf = {};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});

const SIZES = {
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1 },
  phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

async function run(size) {
  const page = await browser.newPage();
  await page.setViewport(SIZES[size]);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${size}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${size}: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`${size}: request failed ${r.url()}`));
  let first = true;
  const open = async (query, settle = 1800) => {
    await page.goto(`${base}?${first ? 'reset=1&' : ''}seed=7&${query}`, { waitUntil: 'networkidle0' });
    await page.waitForFunction('window.__demo && window.__demo.ready', { timeout: 20000 });
    await sleep(settle);
    first = false;
  };
  const shot = async (name) => {
    await sleep(300);
    await page.screenshot({ path: join(shots, `${size}-${name}.jpg`), type: 'jpeg', quality: 84 });
  };
  const clickText = (text, scope = '#panel') => page.evaluate((t, sc) => {
    const b = [...document.querySelectorAll(`${sc} button`)].find((x) => x.textContent.trim().startsWith(t) && !x.disabled);
    if (!b) return false;
    b.click(); return true;
  }, text, scope);
  const score = (id) => page.evaluate((k) => (window.__demo.ctx.scores[k] || {}).last, id);
  const scrollCard = (to) => page.evaluate((y) => { const p = document.getElementById('panel'); p.scrollTop = y === 'end' ? p.scrollHeight : y; }, to);
  const sheetFull = () => page.evaluate(() => { window.__demo.ctx.sheet('full'); });
  const overlaps = () => page.evaluate(() => {
    // the HUD's glass panels must not overlap each other
    const r = (id) => { const e = document.getElementById(id); if (!e || e.hidden || getComputedStyle(e).opacity === '0') return null; return e.getBoundingClientRect(); };
    const boxes = ['top', 'card', 'board', 'dock', 'telemetry'].map((id) => [id, r(id)]).filter(([, b]) => b && b.width && b.height);
    const out = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [a, A] = boxes[i], [b, B] = boxes[j];
      const ox = Math.min(A.right, B.right) - Math.max(A.left, B.left), oy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
      if (ox > 2 && oy > 2) out.push(`${a}/${b}`);
    }
    return out;
  });

  console.log(`${size}`);
  // ---- title sequence and tour
  await open('intro=1', 5600);
  check(await page.evaluate(() => !document.getElementById('intro').hidden), 'intro: the title sequence shows on request');
  await shot('intro');
  await page.click('#intro-tour');
  await sleep(2600);
  await shot('tour-1-paper');
  for (const [i, name] of [[1, 'swarm'], [2, 'day'], [3, 'contacts'], [4, 'energy'], [5, 'routing'], [6, 'reliability'], [8, 'your-turn']]) {
    await page.evaluate((k) => window.__demo.tour.show(k), i);
    await sleep(2900);
    await shot(`tour-${i + 1}-${name}`);
  }
  await page.click('#tour-skip');
  await sleep(800);
  check(await page.evaluate(() => !window.__demo.tour.running && window.__demo.mode === 'explore'), 'tour: skip ends it in Explore');
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('mission-control-intro-v1')) === true), 'tour: remembered as seen');

  // ---- explore
  await open('m=explore&paused=1&t=09:24', 2600);
  const kind = await page.evaluate(() => window.__demo.renderer.kind);
  check(kind === 'webgl', 'explore: the globe renders with WebGL');
  const live = await page.evaluate(() => ({ gsl: window.__demo.snap.gsl.length, isl: window.__demo.snap.isl.length }));
  check(live.gsl >= 1 && live.isl === 3, `explore at 09:24: ${live.gsl} ground link(s) and ${live.isl} ISLs drawn`);
  check((await overlaps()).length === 0, `explore: no HUD panels overlap (${(await overlaps()).join(', ') || 'none'})`);
  const tm = await page.evaluate(() => ({ cards: document.querySelectorAll('#telemetry .tm-card').length, dishes: window.__demo.renderer.dishes, track: window.__demo.snap.track }));
  const tg = tm.track.findIndex(Boolean), dish = tm.dishes[tg];
  check(tm.cards >= 1 && tg >= 0 && dish && dish.state === 'track' && Math.abs(dish.el - tm.track[tg].el) < 0.5 && Math.abs(((dish.az - tm.track[tg].az + 540) % 360) - 180) < 0.5,
    `explore at 09:24: ${tm.cards} pass card(s); the antenna tracks at el ${dish ? dish.el.toFixed(1) : '?'}°, az ${dish ? dish.az.toFixed(1) : '?'}°`);
  await page.evaluate(() => { window.__demo.ctx.clock.play(true); });
  await sleep(4000);
  perf[size] = await page.evaluate(() => ({ ...window.__demo.renderer.frameStats(), tier: window.__demo.renderer.tier }));
  await page.evaluate(() => { window.__demo.ctx.clock.play(false); window.__demo.ctx.clock.set(9.4 * 3600); });
  await shot('explore');
  await open('m=explore&paused=1&f=ct8');
  const sar = await page.evaluate(async () => {
    const d = window.__demo, c = d.data.orbit.aoi.find((x) => x[2] > 9 * 3600);
    d.ctx.clock.set((c[2] + c[3]) / 2);
    const [la, lo] = [-42, -55];
    d.renderer.lookAt(la, lo, 2.4);
    await new Promise((r) => setTimeout(r, 400));
    return d.snap.sar.length;
  });
  check(sar > 0, `explore CT8 during a radar access: ${sar} radar looks`);
  await shot('explore-ct8-radar');

  // ---- 1 contacts: an operator that follows CPD's windows, clicking the stations on the globe
  await open('m=contacts');
  await shot('contacts-intro');
  await clickText('Start');
  for (let i = 0; i < 3; i++) {
    let shotDone = false;
    for (;;) {
      const st = await page.evaluate(() => {
        const d = window.__demo, cur = d.current.state, snap = d.snap;
        if (!cur.running) return { running: false };
        [0, 1].forEach((g) => {
          const want = snap.gsl.some((c) => c.station === g);
          if (want !== cur.on[g]) document.querySelector(`.tag3d.station[data-i="${g}"]`).click();
        });
        return { running: true, on: cur.on.some(Boolean) };
      });
      if (!st.running) break;
      if (st.on && !shotDone && i === 1) { await sleep(700); await shot('contacts-play'); shotDone = true; }
      await sleep(60);
    }
    if (i === 0) await shot('contacts-round');
    if (i < 2) await clickText('Next orbit');
  }
  await clickText('See the result');
  const c1 = await score('contacts');
  check(c1 >= 80, `contacts: an operator who follows CPD's windows scores ${c1}`);
  await sleep(1500);
  await shot('contacts-reveal');
  await sleep(1500);
  if (size === 'phone') { await sheetFull(); await sleep(600); }
  await scrollCard('end'); await shot('contacts-reveal-text'); await scrollCard(0);

  // ---- 2 energy
  await open('m=energy');
  await shot('energy-empty');
  const e0 = await page.evaluate(() => {
    const d = window.__demo, sch = d.data.schedule, cur = d.current;
    // a greedy operator: the three passes, then every link session that fits
    for (const i of sch.cases.low.chosen.filter((i) => sch.tasks[i].type.startsWith('GSL'))) cur.toggle(i);
    for (const t of sch.tasks.filter((t) => t.type === 'ISL')) cur.toggle(t.id);
    return { chosen: cur.state.chosen.size, ok: cur.state.sim.ok };
  });
  check(e0.ok === false, `energy, low battery: taking every session that fits (${e0.chosen} tasks) breaks a battery limit`);
  await page.evaluate(() => { const d = window.__demo; d.ctx.clock.set(15.2 * 3600); });
  await shot('energy-violation');
  await page.evaluate(() => {
    const d = window.__demo, sch = d.data.schedule, cur = d.current;
    cur.state.chosen.clear();
    const keep = sch.cases.low.chosen;
    for (const i of keep.slice(0, keep.length - 2)) cur.toggle(i);
  });
  await clickText('Submit plan');
  const e1 = await score('energy');
  check(e1 > 80 && e1 < 100, `energy: the scheduler's plan minus two sessions scores ${e1}`);
  await sleep(2200);
  await shot('energy-reveal');
  if (size === 'phone') { await sheetFull(); await sleep(600); }
  await scrollCard('end'); await shot('energy-reveal-text'); await scrollCard(0);
  if (size === 'phone') { await page.evaluate(() => window.__demo.ctx.sheet('peek')); await sleep(500); }
  await clickText('Load the scheduler');
  await clickText('Submit plan');
  check(await score('energy') === 100, 'energy: the scheduler\'s own plan scores 100');
  await clickText('Play the plan');
  await sleep(2500);
  await shot('energy-play');
  await page.evaluate(() => { [...document.querySelectorAll('.seg button')].find((b) => b.textContent.startsWith('D1.3')).click(); });
  await page.evaluate(() => { const d = window.__demo; for (const i of d.data.schedule.cases.nominal.chosen) d.current.toggle(i); });
  check(await page.evaluate(() => window.__demo.current.state.sim.ok), 'energy, D1.3 start: the scheduler\'s plan is feasible in the page');

  // ---- 3 routing: the relay route, then the direct one
  await open('m=routing');
  await shot('routing-empty');
  const picked = await page.evaluate(() => {
    const d = window.__demo, R = d.data.routing, cur = d.current;
    const first = R.contacts.findIndex((c) => c[2] === 0 && c[3] === 2 && c[0] >= 9000);
    cur.pick(first);
    const down = R.contacts.findIndex((c) => c[2] === 0 && c[3] === R.dst_index && c[0] >= R.contacts[first][1]);
    cur.pick(down);
    return [first, down];
  });
  check(picked.every((i) => i >= 0), 'routing: a relay route LEO2, LEO0, CETT can be picked');
  await sleep(1400);
  await shot('routing-plan');
  await clickText('Send the bundle');
  await sleep(2000);
  await shot('routing-flight');
  await page.waitForFunction('window.__demo.current.state.outcome', { timeout: 15000 });
  const r1 = await score('routing');
  check(r1 === 95, `routing: the relay route scores ${r1} (0.855 of 0.90)`);
  await sleep(1800);
  await shot('routing-reveal');
  if (size === 'phone') { await sheetFull(); await sleep(600); }
  await scrollCard(420); await shot('routing-reveal-text'); await scrollCard(0);
  await clickText('Try another route');
  await page.evaluate(() => { const d = window.__demo, R = d.data.routing; d.current.pick(R.contacts.findIndex((c) => c[2] === R.src_index && c[3] === R.dst_index)); });
  await clickText('Send the bundle');
  await page.waitForFunction('window.__demo.current.state.outcome', { timeout: 15000 });
  check(await score('routing') === 100, 'routing: holding for the direct pass scores 100');

  // ---- 4 reliability: break parts from the globe's radial menu and the station labels
  await open('m=reliability');
  await shot('reliability-start');
  await page.evaluate(() => document.querySelector('.tag3d.sat[data-i="1"]').click());
  await sleep(700);
  check(await page.evaluate(() => document.querySelectorAll('#radial button').length === 5), 'reliability: a satellite opens a radial menu of its four parts');
  await page.evaluate(() => [...document.querySelectorAll('#radial button')][0].click());
  await sleep(500);
  await shot('reliability-radial');
  await page.evaluate(() => document.querySelector('#radial .close').click());
  await page.evaluate(() => { document.querySelector('.tag3d.station[data-i="0"]').click(); document.querySelector('.tag3d.station[data-i="1"]').click(); });
  await sleep(600);
  await shot('reliability-lost');
  await clickText('Repair all');
  const tap = (i) => page.evaluate((k) => document.querySelector(`[data-comp="${k}"]`).click(), i);
  for (const set of [[0, 4, 8], [2, 6, 10], [1, 5, 9]]) { for (const i of set) await tap(i); for (const i of set) await tap(i); }
  await tap(12); await tap(13); await tap(12); await tap(13);
  await page.evaluate(() => { const c = window.__demo.current; c.select.value = '4'; c.answer(); });
  const r4 = await score('reliability');
  check(r4 === 100, `reliability: the pair, three triples and Sat2 Core score ${r4}`);
  await sleep(2600);
  await shot('reliability-reveal');
  if (size === 'phone') { await sheetFull(); await sleep(600); }
  await scrollCard('end'); await shot('reliability-reveal-text'); await scrollCard(0);

  // ---- 5 security: the glossary on focus, then two hardenings
  await open('m=security');
  await shot('security-start');
  await page.evaluate(() => document.querySelector('[data-node="IGP"]').focus());
  await sleep(400);
  const tipText = await page.evaluate(() => (document.getElementById('tip').hidden ? '' : document.getElementById('tip').textContent));
  check(/Info Gathering/.test(tipText), `security: a gate names itself on focus ("${tipText.slice(0, 40)}...")`);
  await shot('security-tooltip');
  await page.evaluate(() => document.querySelector('[data-node="DUC"]').focus());
  await sleep(300);
  check(await page.evaluate(() => /Name inferred/.test(document.getElementById('tip').textContent)), 'security: DUC carries the caveat of its inferred name');
  await page.evaluate(() => document.activeElement.blur());
  const step = (l) => page.evaluate((k) => document.querySelector(`[data-node="${k}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true })), l);
  await step('LI'); await step('Sh');
  await shot('security-plan');
  await clickText('Submit defence');
  const s5 = await score('security');
  check(s5 === 50, `security: one step inside IGP and one outside score ${s5}`);
  await sleep(3400);
  await shot('security-reveal');
  if (size === 'phone') { await sheetFull(); await sleep(600); }
  await scrollCard('end'); await shot('security-reveal-text'); await scrollCard(0);
  await step('LI'); await step('Nm');
  await clickText('Submit defence');
  check(await score('security') === 100, 'security: two steps inside IGP score 100');

  // ---- score card (scores of this page load only), provenance, flat map
  await page.evaluate(() => window.__demo.ctx.go('score'));
  await sleep(1800);
  await shot('score');
  await page.evaluate(() => document.getElementById('badge').click());
  await sleep(600);
  check(await page.evaluate(() => document.getElementById('about').open), 'the provenance badge opens the ABOUT panel');
  await shot('provenance');
  await open('m=explore&r=2d&paused=1&t=09:24');
  check(await page.evaluate(() => window.__demo.renderer.kind) === '2d', 'flat map: renders without WebGL (?r=2d)');
  await shot('flat-map');
  await open('m=reliability&r=2d');
  await page.evaluate(() => document.querySelector('.tag3d.sat[data-i="0"]').click());
  await sleep(500);
  check(await page.evaluate(() => document.querySelectorAll('#radial button').length === 5), 'flat map: the satellites stay clickable');
  await shot('flat-map-reliability');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(wide <= 1, `the page does not scroll sideways (${wide} px)`);
  await page.close();
}

// ---- sound: in its own browser context, so no stored choice carries over
async function runSound() {
  console.log('sound');
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport(SIZES.desktop);
  const audioReqs = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`sound: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`sound: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`sound: request failed ${r.url()}`));
  page.on('request', (r) => { if (/\/audio\//.test(r.url())) audioReqs.push(r.url()); });
  // count the AudioContexts the page creates
  await page.evaluateOnNewDocument(() => {
    window.__acCount = 0;
    const A = window.AudioContext;
    if (A) window.AudioContext = class extends A { constructor(...a) { super(...a); window.__acCount++; } };
  });
  const open = async (query, settle = 1500) => {
    await page.goto(`${base}?intro=0&${query}`, { waitUntil: 'networkidle0' });
    await page.waitForFunction('window.__demo && window.__demo.ready', { timeout: 20000 });
    await sleep(settle);
  };
  const stats = () => page.evaluate(() => window.__demo.sound.stats());
  const total = (c) => Object.values(c).reduce((a, b) => a + b, 0);

  // off by default: clicks, keys and challenges create no context and fetch no audio
  await open('m=explore&t=09:24');
  check(await page.evaluate(() => { const b = document.getElementById('sound-btn'); return Boolean(b) && !b.hidden && b.getAttribute('aria-pressed') === 'false'; }), 'sound: the top bar has a sound button, off by default');
  await page.mouse.click(500, 400);
  await page.click('#speed'); await page.click('#speed'); await page.click('#speed');
  await page.click('[data-mode="routing"]');
  await sleep(800);
  await page.keyboard.press('Space');
  await sleep(300);
  check(await page.evaluate(() => window.__acCount) === 0 && audioReqs.length === 0, `sound off: no AudioContext and no audio request (${await page.evaluate(() => window.__acCount)} contexts, ${audioReqs.length} requests)`);
  check(await page.evaluate(() => window.__demo.sound.stats().context === null), 'sound off: the sound module holds no context');

  // ?sound=1: nothing before a gesture, then a click starts the context and the bed
  await open('m=explore&t=09:25&paused=1&sound=1');
  check(await page.evaluate(() => window.__acCount) === 0, 'sound=1: no AudioContext before a user gesture');
  await page.mouse.click(520, 420);
  await page.waitForFunction('window.__demo.sound.stats().bed !== "loading" && window.__demo.sound.stats().bed !== "idle"', { timeout: 10000 }).catch(() => {});
  await sleep(1200);
  let st = await stats();
  check(st.context === 'running' && st.bed === 'playing', `sound=1 and a click: context ${st.context}, bed ${st.bed}`);
  check(st.master > 0.9, `sound on: master faded in to ${st.master.toFixed(2)}`);
  check(await page.evaluate(() => document.getElementById('sound-btn').getAttribute('aria-pressed')) === 'true', 'sound on: the button shows pressed');
  check(audioReqs.some((u) => u.endsWith('bed.m4a')) && audioReqs.some((u) => u.endsWith('bed.json')), `sound on: fetched ${audioReqs.map((u) => u.split('/').pop()).join(', ')}`);

  // a pass (clock paused at 09:25, the pulses still run): data blips at most a few a second
  const c0 = total(st.counts), bl0 = st.counts.blip || 0;
  await sleep(6000);
  st = await stats();
  const blips60 = (st.counts.blip || 0) - bl0;
  // the bucket: 2 at most at once, refilled at 1.4 a second
  check(blips60 > 0 && blips60 <= 2 + 6.5 * 1.4, `two ground links: ${blips60} data blips in 6 s, ${total(st.counts) - c0} cues in all`);
  await page.evaluate(() => { const c = window.__demo.ctx.clock; c.setSpeed(60); c.play(true); });
  await sleep(4000);
  const st60 = await stats();
  check(st60.voices <= 8, `x60 through the end of the pass: ${(st60.counts.linkDown || 0)} link closing(s), ${st60.voices} cues sounding`);

  // x1200: links open and close, blips give way to the shimmer, the voices stay few
  await page.evaluate(() => { const c = window.__demo.ctx.clock; c.set(10.5 * 3600); c.setSpeed(1200); c.play(true); });
  const b0 = st60.counts.blip || 0, l0 = (st60.counts.linkUp || 0) + (st60.counts.linkDown || 0);
  let maxVoices = 0;
  for (let i = 0; i < 40; i++) { await sleep(250); maxVoices = Math.max(maxVoices, (await stats()).voices); }
  st = await stats();
  const links = (st.counts.linkUp || 0) + (st.counts.linkDown || 0) - l0;
  check(links > 0 && links <= 10 / 0.25, `x1200: ${links} link chimes in 10 s (${st.counts.linkUp || 0} up, ${st.counts.linkDown || 0} down so far)`);
  check((st.counts.blip || 0) - b0 <= 2, `x1200: no stream of blips (${(st.counts.blip || 0) - b0} in 10 s)`);
  check(maxVoices <= 10, `x1200: at most ${maxVoices} cues sounding at once`);

  // the M key switches off (fade, then the context suspends) and on again
  await page.keyboard.press('m');
  await sleep(1400);
  st = await stats();
  check(!st.enabled && st.master < 0.02 && st.context === 'suspended', `M: sound off, master ${st.master.toFixed(3)}, context ${st.context}`);
  const n0 = total(st.counts);
  await page.click('#speed');
  await sleep(300);
  check(total((await stats()).counts) === n0, 'sound off: a click plays nothing');
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('mission-control-sound-v1')) === false), 'sound off: the choice is stored');
  await page.keyboard.press('m');
  await sleep(900);
  st = await stats();
  check(st.enabled && st.context === 'running' && st.master > 0.8, `M again: sound on, context ${st.context}`);

  // every cue once (clock paused, so no link takes a cue's turn), then a challenge with sound
  await page.evaluate(() => window.__demo.ctx.clock.play(false));
  await sleep(1000);
  const played = await page.evaluate(async () => {
    const s = window.__demo.sound, out = [];
    for (const n of s.cues) { out.push([n, s.play(n, { pan: 0.3, points: 80 })]); await new Promise((r) => setTimeout(r, 120)); }
    return out;
  });
  check(played.every(([, ok]) => ok), `every cue plays: ${played.filter(([, ok]) => !ok).map(([n]) => n).join(', ') || `all ${played.length}`}`);
  await open('m=routing&sound=1');
  await page.mouse.click(520, 300);
  await page.evaluate(() => { const d = window.__demo, R = d.data.routing; d.current.pick(R.contacts.findIndex((c) => c[2] === R.src_index && c[3] === R.dst_index)); });
  await page.evaluate(() => [...document.querySelectorAll('#panel button')].find((b) => b.textContent.startsWith('Send')).click());
  await page.waitForFunction('window.__demo.current.state.outcome', { timeout: 15000 });
  await sleep(1800);
  st = await stats();
  check(st.counts.send === 1 && (st.counts.delivered || st.counts.lost) && st.counts.score === 1 && st.counts.reveal === 1, `routing with sound: ${['send', 'delivered', 'lost', 'score', 'reveal'].map((k) => `${k} ${st.counts[k] || 0}`).join(', ')}`);
  // the title screen offers sound
  await page.goto(`${base}?intro=1&sound=0`, { waitUntil: 'networkidle0' });
  await page.waitForFunction('window.__demo && window.__demo.ready', { timeout: 20000 });
  await sleep(3000);
  await page.click('#intro-sound');
  await sleep(600);
  check(await page.evaluate(() => document.getElementById('intro-sound').textContent.trim() === 'Sound on' && window.__demo.sound.stats().context === 'running' && !document.getElementById('intro').hidden), 'title screen: "Sound on" starts the sound and the title stays');
  await page.screenshot({ path: join(shots, 'desktop-intro-sound.jpg'), type: 'jpeg', quality: 84 });
  await context.close();
}

try {
  for (const size of Object.keys(SIZES)) if (!process.env.ONLY || process.env.ONLY === size) await run(size);
  if (!process.env.ONLY || process.env.ONLY === 'sound') await runSound();
} catch (err) {
  check(false, `the run stopped: ${err.message}`);
} finally {
  check(errors.length === 0, `no console errors${errors.length ? `:\n    ${errors.join('\n    ')}` : ''}`);
  for (const [k, v] of Object.entries(perf)) console.log(`  frame time, ${k} (${v.tier}): mean ${v.mean.toFixed(1)} ms, 95th percentile ${v.p95.toFixed(1)} ms over ${v.n} frames`);
  await browser.close();
  server.kill();
}
console.log(`\n${passes} passed, ${fails} failed; screenshots in ${shots}`);
process.exit(fails ? 1 : 0);
