// An offline mix of the page's sound, to audition levels without opening the page: the
// bed and a short script of cues rendered with the page's own engine (web/js/audio.js) in an
// OfflineAudioContext of headless Chrome, written as WAV files and measured with ffmpeg.
//
//   node tools/audio_preview.mjs
//
// Writes into out/web-audio/: preview-mix.wav (45 s: the bed in sunlight, link chimes, data
// blips, a routing run, a broken part and the mission going down, an eclipse, a challenge
// layer, the score and the reveal), preview-bed.wav (the bed alone, 72 s, at the page's level)
// and preview-cues.txt (the peak of every cue alone). Needs puppeteer-core and Chrome, found
// as by tools/shots_web.mjs, and ffmpeg.

import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'out', 'web-audio');
mkdirSync(out, { recursive: true });
const core = process.env.PUPPETEER_CORE || join(homedir(), 'Documents/Code/visuals/talks/delta-show/globe/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
const puppeteer = (await import(pathToFileURL(core).href)).default;
const PORT = 8048, base = `http://127.0.0.1:${PORT}/`;
const server = spawn('python3', [join(here, 'serve_web.py'), String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 700));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });

// the script: [seconds, cue, options]; mood changes as [seconds, 'mood', {...}]
const SCRIPT = [
  [0, 'mood', { sun: 1 }],
  [2.0, 'mode'], [3.5, 'tick'], [4.2, 'toggle'],
  [6.0, 'linkUp', { pan: -0.4 }], [6.8, 'linkUp', { pan: 0.3 }],
  ...Array.from({ length: 10 }, (_, i) => [7.5 + i * 0.62, 'blip', { pan: (i % 2 ? 0.3 : -0.4), n: i }]),
  ...Array.from({ length: 3 }, (_, i) => [8.1 + i * 2.3, 'blip', { isl: true, n: i }]),
  [14.5, 'linkDown', { pan: -0.4 }],
  [16.0, 'beat'],
  [18.0, 'mood', { sun: 1, challenge: true }],
  [19.0, 'send'], [20.7, 'hop'], [22.4, 'delivered'], [23.4, 'score', { points: 100 }], [24.2, 'reveal'],
  [27.0, 'break', { pan: 0.2 }], [27.6, 'break', { pan: -0.3 }], [27.75, 'down'], [28.4, 'found'],
  [30.0, 'mood', { sun: 0, challenge: true }],
  [31.0, 'battLow'], [33.0, 'battLow', { severe: true }], [34.0, 'deny'],
  [35.0, 'defend'], [36.2, 'attack'], [37.8, 'attack'], [39.0, 'lost'],
  [40.5, 'mood', { sun: 1, challenge: false, data: 1 }],
  [41.0, 'antennaOn', { pan: -0.5 }], [42.0, 'round'], [43.0, 'linkUp', { pan: 0.5, fast: true }], [43.6, 'linkDown', { pan: 0.5, fast: true }],
];

const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.goto(`${base}audio/bed.json`);
const res = await page.evaluate(async (script) => {
  const { createEngine } = await import('/js/audio.js');
  const meta = await (await fetch('/audio/bed.json')).json();
  const bytes = await (await fetch(`/audio/${meta.file}`)).arrayBuffer();
  const SR = 48000;
  const render = async (seconds, fill) => {
    const oc = new OfflineAudioContext(2, Math.round(SR * seconds), SR);
    const e = createEngine(oc, meta);
    e.master.gain.value = 1;
    await fill(oc, e);
    const buf = await oc.startRendering();
    return [buf.getChannelData(0), buf.getChannelData(1)];
  };
  const bedBuf = await new OfflineAudioContext(2, 48000, SR).decodeAudioData(bytes.slice(0));
  const pcm16 = ([l, r]) => {
    const n = l.length, b = new Uint8Array(4 * n), v = new DataView(b.buffer);
    for (let i = 0; i < n; i++) { v.setInt16(4 * i, Math.max(-1, Math.min(1, l[i])) * 32767, true); v.setInt16(4 * i + 2, Math.max(-1, Math.min(1, r[i])) * 32767, true); }
    let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const peak = ([l, r]) => { let m = 0; for (let i = 0; i < l.length; i++) m = Math.max(m, Math.abs(l[i]), Math.abs(r[i])); return 20 * Math.log10(m + 1e-12); };
  // the mix
  const mix = await render(45, (oc, e) => {
    e.startBed(bedBuf, 0);
    for (const [t, name, o] of script) { if (name === 'mood') e.mood(o, t); else e.cue(name, t + 0.01, o || {}); }
  });
  // the bed alone at the page's level, one full loop
  const bed = await render(meta.loopSeconds, (oc, e) => { e.startBed(bedBuf, 0); e.mood({ sun: 1 }, 0); });
  // each cue alone, no bed, no limiter in play at these levels
  const cues = {};
  for (const name of ['tick', 'toggle', 'mode', 'linkUp', 'linkDown', 'blip', 'send', 'hop', 'delivered', 'lost', 'break', 'repair', 'down', 'found', 'battLow', 'deny', 'attack', 'defend', 'score', 'reveal', 'beat', 'antennaOn', 'antennaOff', 'round']) {
    cues[name] = peak(await render(3.5, (oc, e) => { e.cue(name, 0.05, { points: 100 }); }));
  }
  return { mix: pcm16(mix), bed: pcm16(bed), mixPeak: peak(mix), bedPeak: peak(bed), cues };
}, SCRIPT);

const wav = (b64) => {
  const data = Buffer.from(b64, 'base64'), h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(48000, 24);
  h.writeUInt32LE(48000 * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
};
const lines = [];
const P = (s) => { console.log(s); lines.push(s); };
for (const [name, b64] of [['preview-mix.wav', res.mix], ['preview-bed.wav', res.bed]]) {
  const path = join(out, name);
  writeFileSync(path, wav(b64));
  let txt = '';
  try { execFileSync('ffmpeg', ['-hide_banner', '-nostats', '-i', path, '-af', 'ebur128=peak=true,volumedetect', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { txt = String(e.stderr); }
  if (!txt) txt = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${path}" -af ebur128=peak=true,volumedetect -f null - 2>&1`]).toString();
  const sum = txt.slice(txt.lastIndexOf('Summary:'));
  const I = /I:\s+(-?[\d.]+) LUFS/.exec(sum), TP = /Peak:\s+(-?[\d.]+) dBFS/.exec(sum), MV = /mean_volume: (-?[\d.]+) dB/.exec(txt), XV = /max_volume: (-?[\d.]+) dB/.exec(txt);
  P(`${name}: integrated ${I && I[1]} LUFS, true peak ${TP && TP[1]} dBFS, mean ${MV && MV[1]} dB, max ${XV && XV[1]} dB`);
}
P('peak of each cue alone (dBFS): ' + Object.entries(res.cues).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', '));
writeFileSync(join(out, 'preview-cues.txt'), lines.join('\n') + '\n');
console.log(`written to ${out}`);
await browser.close();
server.kill();
