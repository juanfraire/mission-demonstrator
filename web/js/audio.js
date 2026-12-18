// Sound: a quiet ambient bed and short cues, all invented for the experience; they carry
// no data. Off by default; the visitor switches it on (top bar, title screen, key M) and the
// choice stays in localStorage ('mission-control-sound-v1'); ?sound=1 or ?sound=0 overrides it.
// Nothing is created or fetched until sound is first switched on, and every call is a silent
// no-op while it is off or where Web Audio is missing.
//
//   bed (audio/bed.m4a, looped) ── low-pass (opens in sunlight) ── bed level ──┐
//   challenge layer (F#, A sines) ── level ────────────────────────────────────┼── music ──┐
//   data shimmer (F#, A sines, tremolo) ── level ──────────────────────────────┘           │
//   cues (synthesised per event) ── low-pass 3.8 kHz ── fx ──┬──────────────────────────────┼── master (fades) ── limiter ── out
//                                                            └── reverb send ── convolver ──┘
//
// The bed is rendered offline by tools/make_audio.py: 72 s, four chords of 18 s (Dmaj9, Bm9,
// Gmaj9, A6/9). Cues take their notes from the chord sounding at that moment (audio/bed.json),
// so nothing clashes; F sharp and A sit in all four chords and carry the live layers.
//
// Levels: the bed plays at about -30 LUFS, cues peak between about -44 and -26 dBFS, and
// nothing is meant to reach above about 4 kHz.

const PREF = 'mission-control-sound-v1';
const BED_LUFS = -30;           // the bed's level in the page
const FADE = 0.5;               // s, sound on and off
const MAX_VOICES = 8;           // cues sounding at once
export const DEFAULT_META = {   // audio/bed.json as tools/make_audio.py writes it
  file: 'bed.m4a', loopStart: 0.5, loopEnd: 72.5, loopSeconds: 72, chordSeconds: 18, lufs: -20.1,
  chords: [
    { name: 'Dmaj9', tones: [62, 66, 69, 74, 76, 81] },
    { name: 'Bm9', tones: [62, 66, 69, 71, 74, 78] },
    { name: 'Gmaj9', tones: [62, 66, 67, 71, 74, 79] },
    { name: 'A6/9', tones: [61, 64, 66, 69, 73, 76] },
  ],
};
// minimum seconds between two cues of one kind
const COOLDOWN = {
  tick: 0.04, toggle: 0.04, mode: 0.12, linkUp: 0.25, linkDown: 0.3, blip: 0.09, send: 0.3, hop: 0.2,
  delivered: 0.5, lost: 0.5, break: 0.08, repair: 0.08, down: 1.5, found: 0.4, battLow: 4, deny: 0.3,
  attack: 0.5, defend: 0.15, score: 0.6, reveal: 0.8, beat: 0.4, antennaOn: 0.06, antennaOff: 0.06, round: 0.5,
};
// cues that give way when the voices are full
const LOW = new Set(['tick', 'toggle', 'blip', 'linkUp', 'linkDown', 'attack']);

const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// A small seeded generator for the reverb's impulse, so the room is the same on every visit.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- the engine
// The graph and the cues on one (Offline)AudioContext, with explicit times. The page wraps it
// in createSound() below; tools/audio_preview.mjs drives it offline.
export function createEngine(ac, meta = DEFAULT_META) {
  const M = { ...DEFAULT_META, ...meta };
  const g = (v, to) => { const n = ac.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };
  const lp = (f, q = 0.5, to) => { const n = ac.createBiquadFilter(); n.type = 'lowpass'; n.frequency.value = f; n.Q.value = q; if (to) n.connect(to); return n; };

  // the limiter: a soft-clip curve, straight up to -6 dBFS and bending to a ceiling of -1 dBFS.
  // (A DynamicsCompressorNode adds its own make-up gain, several dB at these levels.)
  const limiter = ac.createWaveShaper();
  {
    const n = 4096, c = new Float32Array(n), k = 0.5, top = 0.89;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
      c[i] = Math.sign(x) * (a <= k ? a : k + (top - k) * Math.tanh((a - k) / (top - k)));
    }
    limiter.curve = c; limiter.oversample = '2x';
  }
  limiter.connect(ac.destination);
  const master = g(0, limiter);
  const music = g(1, master);
  const bedLevel = g(10 ** ((BED_LUFS - M.lufs) / 20), music);
  const bedLP = lp(1500, 0.4, bedLevel);
  const fx = g(1.5, master);
  const fxIn = lp(3800, 0.5, fx);
  const verb = ac.createConvolver();
  {
    const n = Math.round(ac.sampleRate * 2.6), buf = ac.createBuffer(2, n, ac.sampleRate), r = rng(4242);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let acc = 0;
      for (let i = 0; i < n; i++) { const k = i / n; acc = acc * (0.4 + 0.55 * k) + (r() * 2 - 1) * (0.6 - 0.55 * k); d[i] = acc * Math.exp(-5.2 * k) * Math.min(1, i / (0.012 * ac.sampleRate)); }
    }
    verb.buffer = buf;
  }
  const send = g(0.3, verb);
  verb.connect(fx);
  fxIn.connect(send);

  // the chord sounding at time t (the bed's own clock: loop position 0 at context time 0)
  const tones = (t) => M.chords[Math.floor((((t % M.loopSeconds) + M.loopSeconds) % M.loopSeconds) / M.chordSeconds) % M.chords.length].tones;

  // live layers: sines on F#4 and A4 (in every chord), off until asked for
  const layer = g(0, music), shimmer = g(0, music);
  const sine = (f, to, detune = 0) => { const o = ac.createOscillator(); o.frequency.value = f; o.detune.value = detune; o.connect(to); o.start(); return o; };
  const lfoTo = (rate, depth, param) => { const o = ac.createOscillator(); o.frequency.value = rate; const d = g(depth); o.connect(d); d.connect(param); o.start(); };
  for (const [m, pan, rate] of [[57, -0.3, 0.07], [66, 0.3, 0.05], [69, 0, 0.09]]) {
    const a = g(0.33); lfoTo(rate, 0.12, a.gain);
    const p = ac.createStereoPanner ? ac.createStereoPanner() : null;
    if (p) { p.pan.value = pan; a.connect(p); p.connect(layer); } else a.connect(layer);
    sine(hz(m), a, -3); sine(hz(m), a, 3);
  }
  for (const [m, pan, rate] of [[78, -0.4, 6.1], [81, 0.4, 7.3]]) {
    const a = g(0.25); lfoTo(rate, 0.25, a.gain);
    const p = ac.createStereoPanner ? ac.createStereoPanner() : null;
    if (p) { p.pan.value = pan; a.connect(p); p.connect(shimmer); } else a.connect(shimmer);
    sine(hz(m), a);
  }

  // ---- building blocks for the cues
  const out = (pan) => {
    if (!pan || !ac.createStereoPanner) return fxIn;
    const p = ac.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); p.connect(fxIn); return p;
  };
  const envelope = (param, t, peak, a, d) => {
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(peak, t + a);
    param.exponentialRampToValueAtTime(0.0001, t + a + d);
  };
  // a soft FM bell: carrier f, modulator 2f, index falling fast
  const bell = (t, f, peak, d = 0.8, pan = 0, o = {}) => {
    const dst = out(pan), v = g(0, dst);
    envelope(v.gain, t, peak, o.a ?? 0.006, d);
    const c = ac.createOscillator(); c.frequency.value = f; c.connect(v);
    const mo = ac.createOscillator(); mo.frequency.value = f * 2;
    const mi = g(0); mo.connect(mi); mi.connect(c.frequency);
    mi.gain.setValueAtTime(f * (o.index ?? 0.9), t); mi.gain.exponentialRampToValueAtTime(f * 0.02, t + d * 0.5);
    c.start(t); mo.start(t); c.stop(t + d + 0.1); mo.stop(t + d + 0.1);
    return t + d;
  };
  const tone = (t, f, peak, d, o = {}) => {
    const dst = out(o.pan), v = g(0, o.lp ? lp(o.lp, 0.6, dst) : dst);
    envelope(v.gain, t, peak, o.a ?? 0.004, d);
    const c = ac.createOscillator(); c.type = o.type || 'sine'; c.frequency.setValueAtTime(f, t);
    if (o.to) c.frequency.exponentialRampToValueAtTime(o.to, t + (o.glide ?? d));
    c.connect(v); c.start(t); c.stop(t + (o.a ?? 0.004) + d + 0.05);
    return t + d;
  };
  let noiseBuf = null;
  const noise = (t, dur, f0, f1, peak, o = {}) => {
    if (!noiseBuf) {
      const n = ac.sampleRate, r = rng(77);
      noiseBuf = ac.createBuffer(1, n, ac.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
    }
    const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = o.type || 'bandpass'; bp.Q.value = o.q ?? 1.1;
    bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const v = g(0, out(o.pan));
    v.gain.setValueAtTime(0.0001, t); v.gain.linearRampToValueAtTime(peak, t + dur * (o.peakAt ?? 0.4)); v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(bp); bp.connect(v); s.start(t, (t * 7.3) % 0.9); s.stop(t + dur + 0.05);
    return t + dur;
  };

  // ---- the cues: (t, opts) -> end time. Peaks are linear (0.03 is about -30 dBFS).
  const T = (t, i, up = 12) => hz(tones(t)[i] + up);
  const CUES = {
    tick: (t) => tone(t, T(t, 4), 0.012, 0.03, { a: 0.002 }),
    toggle: (t) => tone(t, T(t, 2), 0.008, 0.025, { a: 0.002 }),
    mode: (t) => { bell(t, T(t, 0), 0.016, 0.5, 0, { index: 0.5 }); return bell(t + 0.06, T(t, 2), 0.009, 0.6, 0, { index: 0.4 }); },
    linkUp: (t, o) => {
      if (o.fast) return bell(t, T(t, 4), 0.011, 0.5, o.pan);
      bell(t, T(t, 2), 0.026, 0.55, o.pan);
      return bell(t + 0.11, T(t, 4), 0.022, 0.9, o.pan);
    },
    linkDown: (t, o) => {
      if (o.fast) return bell(t, T(t, 1), 0.008, 0.4, o.pan);
      bell(t, T(t, 4), 0.017, 0.45, o.pan);
      return bell(t + 0.12, T(t, 1), 0.015, 0.7, o.pan);
    },
    blip: (t, o) => tone(t, o.isl ? T(t, (o.n || 0) % 3) : T(t, 3 + ((o.n || 0) % 3)), o.isl ? 0.004 : 0.006, 0.045, { a: 0.003, pan: o.pan }),
    send: (t) => { noise(t, 0.6, 320, 1400, 0.02, { q: 1.2 }); return bell(t + 0.08, T(t, 3), 0.018, 0.6); },
    hop: (t, o) => bell(t, T(t, 3), 0.015, 0.45, o.pan),
    delivered: (t) => { [2, 3, 4, 5].forEach((i, k) => bell(t + 0.09 * k, T(t, i), 0.026 - 0.003 * k, 0.9)); return t + 1.3; },
    lost: (t) => { noise(t, 0.3, 700, 300, 0.016, { type: 'lowpass', q: 0.7, peakAt: 0.15 }); return tone(t, T(t, 2, 0), 0.03, 0.9, { to: T(t, 2, -12), glide: 0.6, type: 'triangle', lp: 900 }); },
    break: (t, o) => { noise(t, 0.14, 500, 200, 0.014, { type: 'lowpass', q: 0.7, peakAt: 0.1, pan: o.pan }); return tone(t, 98, 0.048, 0.28, { to: 68, glide: 0.25, pan: o.pan }); },
    repair: (t, o) => { bell(t, T(t, 1), 0.016, 0.4, o.pan); return bell(t + 0.07, T(t, 3), 0.016, 0.6, o.pan); },
    down: (t) => { tone(t, hz(45), 0.042, 2.0, { a: 0.25, to: hz(38), glide: 1.4 }); return tone(t, hz(57), 0.014, 1.8, { a: 0.3, to: hz(50), glide: 1.4, type: 'triangle', lp: 700 }); },
    found: (t) => { bell(t, T(t, 4), 0.016, 0.5); return bell(t + 0.07, T(t, 5), 0.016, 0.8); },
    battLow: (t, o) => { const f = hz(69), pk = o.severe ? 0.024 : 0.018; tone(t, f, pk, 0.12, { type: 'triangle', lp: 1200, a: 0.01 }); return tone(t + 0.22, f, pk, 0.14, { type: 'triangle', lp: 1200, a: 0.01 }); },
    deny: (t) => tone(t, 220, 0.02, 0.09, { to: 196, a: 0.004 }),
    attack: (t) => tone(t, T(t, 3, 0), 0.014, 0.32, { to: T(t, 1, 0), glide: 0.2, type: 'triangle', lp: 1100 }),
    defend: (t) => { noise(t, 0.28, 900, 1800, 0.01, { q: 1.4 }); bell(t, T(t, 2), 0.022, 0.6); return bell(t + 0.04, T(t, 5), 0.014, 0.8); },
    score: (t, o) => {
      const n = 2 + Math.round(clamp(o.points ?? 50, 0, 100) / 34);
      for (let k = 0; k < n; k++) bell(t + 0.1 * k, T(t, 1 + k), 0.024 - 0.002 * k, 0.9);
      return t + 0.1 * n + 0.9;
    },
    reveal: (t) => { [0, 2, 4].forEach((i, k) => tone(t + 0.05 * k, T(t, i, 0), 0.016, 2.6, { a: 0.35, pan: [-0.4, 0, 0.4][k] })); return t + 3; },
    beat: (t) => { noise(t, 0.9, 380, 900, 0.011, { q: 0.9, peakAt: 0.5 }); return bell(t + 0.2, T(t, 0), 0.012, 0.8, 0, { index: 0.5 }); },
    antennaOn: (t, o) => { tone(t, T(t, 2), 0.012, 0.05, { pan: o.pan }); return tone(t + 0.05, T(t, 3), 0.012, 0.08, { pan: o.pan }); },
    antennaOff: (t, o) => { tone(t, T(t, 3), 0.009, 0.05, { pan: o.pan }); return tone(t + 0.05, T(t, 2), 0.009, 0.08, { pan: o.pan }); },
    round: (t) => { bell(t, T(t, 3), 0.02, 0.6); return bell(t + 0.1, T(t, 5), 0.018, 0.9); },
  };

  let bedSrc = null;
  return {
    ac, master, CUES, tones,
    names: Object.keys(CUES),
    // start the bed so that its chord follows tones(): loop position = context time modulo the loop
    startBed(buffer, at = ac.currentTime + 0.05) {
      if (bedSrc || !buffer) return;
      const s = ac.createBufferSource();
      s.buffer = buffer; s.loop = true; s.loopStart = M.loopStart; s.loopEnd = Math.min(M.loopEnd, buffer.duration);
      s.connect(bedLP);
      s.start(at, M.loopStart + (at % M.loopSeconds));
      bedSrc = s;
    },
    get bedPlaying() { return Boolean(bedSrc); },
    // bed.json, once fetched: the file's loudness and loop points, the chords
    configure(m) { Object.assign(M, m); bedLevel.gain.value = 10 ** ((BED_LUFS - M.lufs) / 20); },
    cue(name, t, o = {}) { const f = CUES[name]; return f ? f(t, o) : t; },
    setMaster(v, t = ac.currentTime, tau = FADE / 3) { master.gain.cancelScheduledValues(t); master.gain.setTargetAtTime(v, t, tau); },
    // the slow controls: sunlight 0..1, challenge on, tour on, data shimmer 0..1
    mood({ sun = 1, challenge = false, tour = false, data = 0 } = {}, t = ac.currentTime) {
      bedLP.frequency.setTargetAtTime(650 + 1250 * clamp(sun, 0, 1), t, 1.5);
      music.gain.setTargetAtTime(tour ? 0.72 : 1, t, 0.6);
      layer.gain.setTargetAtTime(challenge ? 0.006 : 0, t, 1.2);
      shimmer.gain.setTargetAtTime(0.0045 * clamp(data, 0, 1), t, 0.4);
    },
  };
}

// ------------------------------------------------------------- the page side
export function createSound({ store, params } = {}) {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  const urlPref = params && params.get('sound');
  let enabled = urlPref === '1' ? true : urlPref === '0' ? false : Boolean(store && store.get(PREF, false));
  let ac = null, engine = null, bedState = 'idle', offTimer = 0;
  const listeners = new Set();
  const last = {};              // cue -> context time it last played
  let voices = [];              // end times of the cues sounding
  let claimedAt = -1;           // performance.now() of the last cue asked for (a handler's cue replaces the tick)
  const counts = {};            // cue -> times played (for the browser test)
  let bucket = 2, bucketT = 0, lastInput = typeof performance !== 'undefined' ? performance.now() : 0;
  const pulses = new Map();     // flow key -> last pulse counter
  let mood = { sun: 1, challenge: false, tour: false, data: 0 };

  const notify = () => { for (const f of listeners) f(enabled); };
  const running = () => Boolean(ac && engine && ac.state === 'running' && enabled && !document.hidden);

  function loadBed() {
    if (bedState !== 'idle' || typeof fetch !== 'function') return;
    bedState = 'loading';
    fetch('audio/bed.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((m) => { engine.configure(m); return fetch(`audio/${m.file}`); })
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((bytes) => new Promise((ok, no) => { const p = ac.decodeAudioData(bytes, ok, no); if (p && p.catch) p.catch(no); }))
      .then((buffer) => { engine.startBed(buffer); bedState = 'playing'; })
      .catch((err) => { bedState = 'none'; console.warn('sound: the ambient bed is unavailable', err); });
  }

  function start() {
    if (!AC) return false;
    if (!ac) {
      try { ac = new AC({ latencyHint: 'playback' }); } catch { try { ac = new AC(); } catch { ac = null; return false; } }
      engine = createEngine(ac, DEFAULT_META);
      engine.mood(mood);
      loadBed();
    }
    clearTimeout(offTimer);
    if (ac.state !== 'running') ac.resume().catch(() => {});
    engine.setMaster(1);
    return true;
  }

  function stop() {
    if (!ac) return;
    engine.setMaster(0);
    clearTimeout(offTimer);
    offTimer = setTimeout(() => { if (!enabled && ac.state === 'running') ac.suspend().catch(() => {}); }, FADE * 1000 + 300);
  }

  const api = {
    get enabled() { return enabled; },
    get supported() { return Boolean(AC); },
    cues: Object.keys(COOLDOWN),
    onChange(f) { listeners.add(f); f(enabled); return () => listeners.delete(f); },
    // switch sound on or off (call it from a click or a key, so the browser lets it start)
    setEnabled(on, persist = true) {
      enabled = Boolean(on);
      if (persist && store) store.set(PREF, enabled);
      if (enabled) { start(); setTimeout(() => api.play('mode'), 120); } else stop();
      notify();
    },
    toggle() { api.setEnabled(!enabled); },
    // any user gesture: start or resume the context when sound is on
    unlock() {
      lastInput = performance.now();
      if (!enabled || document.hidden) return;
      if (!ac || ac.state !== 'running') start();
    },
    // a cue; o.pan (-1..1), o.delay (s) and cue-specific options. Returns whether it plays.
    play(name, o = {}) {
      claimedAt = performance.now();
      if (!running() || !engine.CUES[name]) return false;
      const now = ac.currentTime, t = now + 0.01 + (o.delay || 0);
      const cd = (o.fast && (name === 'linkUp' || name === 'linkDown')) ? 0.8 : COOLDOWN[name] ?? 0.05;
      if (last[name] != null && t - last[name] < cd) return false;
      voices = voices.filter((e) => e > now);
      if (voices.length >= MAX_VOICES && (LOW.has(name) || voices.length >= MAX_VOICES + 2)) return false;
      last[name] = t;
      voices.push(engine.cue(name, t, o));
      counts[name] = (counts[name] || 0) + 1;
      return true;
    },
    // the button tick, unless a handler asked for its own cue during the same click
    uiClick(e) {
      if (!running()) return;
      const el = e.target.closest && e.target.closest('button, summary, [role="button"], .hit, .tag3d');
      if (!el || el.disabled || el.id === 'sound-btn' || el.id === 'intro-sound') return;
      if (performance.now() - claimedAt < 60) return;
      api.play(el.hasAttribute('aria-pressed') || el.tagName === 'SUMMARY' || el.closest('.seg') ? 'toggle' : 'tick');
    },
    // once a frame: sunlight (0..1), challenge, tour, clock speed, playing, the drawn flows
    // [{ key, kind: 'gsl' | 'isl' | 'hop', speed (pulses a second), len, x (0..1 on screen) }]
    frame({ sun = 1, challenge = false, tour = false, speed = 60, flows = [], reduced = false } = {}) {
      const gsl = flows.filter((f) => f.kind === 'gsl').length;
      const fast = speed >= 300 || reduced;
      const next = { sun, challenge, tour, data: fast ? Math.min(1, gsl / 2) : 0 };
      if (next.sun !== mood.sun || next.challenge !== mood.challenge || next.tour !== mood.tour || next.data !== mood.data) {
        mood = next;
        if (engine) engine.mood(mood);
      }
      if (!running()) { pulses.clear(); return; }
      // data blips, tied to the beam pulses: one may sound as a pulse reaches the end of its
      // beam; thinned (ISLs rarely), then a bucket of 2 refilled at 1.4 a second, less when idle
      const nowS = performance.now() / 1000;
      const idle = performance.now() - lastInput > 30000;
      bucket = Math.min(2, bucket + (nowS - (bucketT || nowS)) * (idle ? 0.5 : 1.4));
      bucketT = nowS;
      const seen = new Set();
      for (const f of flows) {
        seen.add(f.key);
        const n = Math.floor(nowS * f.speed - (f.len || 0) * 18);
        const prev = pulses.get(f.key);
        pulses.set(f.key, n);
        if (fast || prev == null || n === prev) continue;
        const p = f.kind === 'hop' ? 0.5 : f.kind === 'gsl' ? 0.7 : 0.12;
        if (Math.random() > p || bucket < 1) continue;
        if (api.play('blip', { isl: f.kind === 'isl', pan: (f.x - 0.5) * 1.2, n })) bucket -= 1;
      }
      for (const k of pulses.keys()) if (!seen.has(k)) pulses.delete(k);
    },
    // for the browser test
    stats() {
      return { enabled, context: ac ? ac.state : null, bed: bedState, master: engine ? engine.master.gain.value : 0, counts: { ...counts }, voices: voices.length, mood: { ...mood } };
    },
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!ac) return;
      if (document.hidden) ac.suspend().catch(() => {});
      else if (enabled) { ac.resume().catch(() => {}); engine.setMaster(1); }
    });
    const gesture = () => api.unlock();
    document.addEventListener('pointerdown', gesture, true);
    document.addEventListener('keydown', gesture, true);
    document.addEventListener('click', (e) => api.uiClick(e));
  }
  return api;
}
