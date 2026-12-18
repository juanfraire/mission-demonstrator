#!/usr/bin/env python3
"""The ambient bed of the web demonstrator: a slow, warm pad loop, rendered offline.

    .venv/bin/python tools/make_audio.py            render, encode, verify (about 20 s)
    .venv/bin/python tools/make_audio.py --no-encode    wav and wav checks only

Writes web/audio/bed.m4a (AAC, 64 kbit/s, stereo, 48 kHz) and web/audio/bed.json (loop points,
chords, loudness), and keeps the master, the encoder input, the decoded round trips and the
verification printout in out/web-audio/.  Needs numpy only (the repository's .venv has it) and
ffmpeg with an AAC encoder (AudioToolbox `aac_at` on macOS, else the native `aac`).

Adapted from the Light Minutes teaser and the Late Braker race-music generators of the visuals
project (left as they are): the chords and the detuned-saw pad of the first, the circular
rendering, the wrapped pre-roll and the loop-point metadata of the second.

Music.  72 s, four chords of 18 s in D major, low register, no drums and no melody:
Dmaj9, Bm9, Gmaj9, A6/9, then back to D across the loop point.  A soft root drone under the
pad, a breath of band-passed air, a few quiet bell glints on chord tones, one long reverb.
F sharp and A sit in all four chords; the page's live layer and its sound effects use them.

Seamless by construction.  Every frequency is a whole number of cycles over the loop
(quantised to 1/72 Hz, at most 0.007 Hz off), every envelope and modulation is periodic over
the loop, the reverb is a circular FFT convolution, and the 12 kHz synthesis is brought to 48 kHz
by zero-padding its spectrum.  The loop is therefore its own periodic extension to the sample.
Every random generator is seeded; a run repeats exactly.

AAC adds encoder priming and padding.  As in Late Braker, the m4a holds 0.5 s of wrapped audio
before and after the loop, and bed.json gives loopStart and loopEnd for the player
(AudioBufferSourceNode.loopStart / loopEnd), so the loop is seamless whether or not the
decoder honours the edit list.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import wave

import numpy as np

SR = 48_000                    # output rate
SYN = 12_000                   # synthesis rate: everything in the bed sits below 5 kHz
LOOP_S = 72.0
N = int(LOOP_S * SR)           # 3 456 000
NS = int(LOOP_S * SYN)         # 864 000
CHORD_S = 18.0
XFADE_S = 7.0                  # chord cross-fade, centred on each change
PREROLL = SR // 2              # wrapped audio before and after the loop in the m4a
AAC_KBPS = 64
FILE_LUFS = -20.0              # level of the file; the page plays it about 10 dB lower (bed.json `lufs`)
SEED = 46

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB_AUDIO = os.path.join(ROOT, "web", "audio")
OUT = os.path.join(ROOT, "out", "web-audio")

# Chords: pad voicing (MIDI), drone root, and the tones the page's effects use while the chord
# sounds (the same lists are in web/js/audio.js).
CHORDS = [
    {"name": "Dmaj9", "pad": (50, 57, 61, 64, 66), "root": 38, "tones": (62, 66, 69, 74, 76, 81)},
    {"name": "Bm9", "pad": (47, 54, 57, 61, 62), "root": 35, "tones": (62, 66, 69, 71, 74, 78)},
    {"name": "Gmaj9", "pad": (43, 50, 54, 57, 59), "root": 43, "tones": (62, 66, 67, 71, 74, 79)},
    {"name": "A6/9", "pad": (45, 52, 59, 61, 66), "root": 33, "tones": (61, 64, 66, 69, 73, 76)},
]

T = np.arange(NS) / SYN


def hz(m: float) -> float:
    return 440.0 * 2.0 ** ((m - 69) / 12.0)


def q(f: float) -> float:
    """Frequency rounded to a whole number of cycles over the loop."""
    return max(1, round(f * LOOP_S)) / LOOP_S


def chord_window(c: int) -> np.ndarray:
    """Periodic gate of chord c: sin^2 in and cos^2 out over XFADE_S, centred on its changes.
    Adjacent windows sum to 1, so a note held by two chords stays level through the change."""
    s0, s1 = c * CHORD_S, (c + 1) * CHORD_S
    half = XFADE_S / 2

    def ramp(edge):          # 0 before edge - half, 1 after edge + half, circular distance
        d = (T - edge + LOOP_S / 2) % LOOP_S - LOOP_S / 2
        x = np.clip((d + half) / XFADE_S, 0, 1)
        return np.sin(x * math.pi / 2) ** 2
    return ramp(s0) * (1 - ramp(s1))


def note_env(notes_of) -> dict:
    env = {}
    for c, ch in enumerate(CHORDS):
        w = chord_window(c)
        for m in notes_of(ch):
            env[m] = env.get(m, 0) + w
    return env


def lfo(cycles: int, phase: float) -> np.ndarray:
    """A sine that makes `cycles` whole turns over the loop."""
    return np.sin(2 * math.pi * cycles * T / LOOP_S + phase)


def build_pad(rng) -> np.ndarray:
    """Detuned saw-like voices, additive: harmonics 1/k^1.2 under a soft 700 Hz roll-off, two voices
    per channel at +-6 cents (1.5 cents apart between channels); each note gated by its chords and
    breathing slowly."""
    out = np.zeros((2, NS))
    for m, g in note_env(lambda ch: ch["pad"]).items():
        f0 = hz(m)
        lvl = 0.75 if m < 48 else 1.0
        breath = 1.0 + 0.18 * lfo(int(rng.integers(2, 6)), rng.uniform(0, 6.28))
        note = np.zeros((2, NS))
        for c in range(2):
            for cents in (-6.0, 6.0):
                f = f0 * 2 ** ((cents + (1.5 if c else -1.5)) / 1200)
                k = 1
                while k <= 10 and k * f < 2600:
                    a = (1 / k ** 1.2) / (1 + (k * f / 700) ** 2)
                    note[c] += a * np.sin(2 * math.pi * q(k * f) * T + rng.uniform(0, 6.28))
                    k += 1
        out += note * (lvl * g * breath)
    return out / 4.0


def build_drone(rng) -> np.ndarray:
    """The chord roots, low and soft: a sine with a little 2nd and 3rd harmonic (phone speakers)."""
    out = np.zeros(NS)
    for m, g in note_env(lambda ch: (ch["root"],)).items():
        f = hz(m)
        ph = rng.uniform(0, 6.28)
        tone = (np.sin(2 * math.pi * q(f) * T + ph) + 0.25 * np.sin(2 * math.pi * q(2 * f) * T + 2 * ph)
                + 0.08 * np.sin(2 * math.pi * q(3 * f) * T + 3 * ph))
        out += g * tone
    out *= 0.9 + 0.1 * lfo(5, 0.3)
    return np.stack([out, out]) * 0.32


def build_air(rng) -> np.ndarray:
    """Band-passed air: random-phase noise shaped in the spectrum (periodic by construction),
    swelling slowly three times a loop."""
    fr = np.fft.rfftfreq(NS, 1 / SYN)
    mag = np.exp(-0.5 * (np.log(np.maximum(fr, 1) / 520) / 0.55) ** 2)
    out = np.zeros((2, NS))
    for c in range(2):
        spec = mag * np.exp(1j * rng.uniform(0, 2 * math.pi, len(fr)))
        spec[0] = 0
        x = np.fft.irfft(spec, NS)
        out[c] = x / np.sqrt(np.mean(x ** 2))
    return out * (0.55 + 0.45 * lfo(3, 1.1)) * 0.022


def build_glints(rng) -> np.ndarray:
    """Two soft bell glints per chord, on its tones an octave up, at seeded times away from the
    changes; a sine and a quiet inharmonic partial, 3 s decay, placed circularly."""
    out = np.zeros((2, NS))
    n = int(4.5 * SYN)
    t = np.arange(n) / SYN
    for c, ch in enumerate(CHORDS):
        times = np.sort(rng.uniform(c * CHORD_S + 4.0, (c + 1) * CHORD_S - 4.0, 2))
        for k, t0 in enumerate(times):
            m = ch["tones"][int(rng.integers(1, len(ch["tones"])))] + 12
            f = hz(m)
            s = (np.sin(2 * math.pi * f * t) + 0.12 * np.sin(2 * math.pi * 2.76 * f * t) * np.exp(-t / 0.4))
            s *= np.exp(-t / 1.1) * np.minimum(1, t / 0.012)
            s *= np.minimum(1, (n - np.arange(n)) / (0.2 * SYN))
            pan = rng.uniform(-0.6, 0.6)
            a = (pan + 1) * math.pi / 4
            idx = (int(t0 * SYN) + np.arange(n)) % NS
            out[0, idx] += s * math.cos(a) * 0.05
            out[1, idx] += s * math.sin(a) * 0.05
    return out


def reverb(x: np.ndarray, rng, rt60=4.5, wet=0.35, bright=2200.0) -> np.ndarray:
    """Circular FFT convolution with a decaying noise tail, darker as it fades."""
    n = int(rt60 * 1.1 * SYN)
    t = np.arange(n) / SYN
    out = np.zeros_like(x)
    fr = np.fft.rfftfreq(NS, 1 / SYN)
    tone = 1 / (1 + (fr / bright) ** 2)
    for c in range(2):
        ir = rng.standard_normal(n) * np.exp(-6.9 * t / rt60)
        ir[: int(0.02 * SYN)] = 0
        ir /= math.sqrt(np.sum(ir ** 2))
        m = x.mean(axis=0)
        out[c] = np.fft.irfft(np.fft.rfft(m) * np.fft.rfft(ir, NS) * tone, NS)
    return x + wet * out


def to_output_rate(x: np.ndarray) -> np.ndarray:
    """12 kHz to 48 kHz by zero-padding the spectrum (exact for a periodic signal), with a
    gentle tilt above 3 kHz and nothing below 28 Hz."""
    spec = np.fft.rfft(x, axis=1)
    fr = np.fft.rfftfreq(NS, 1 / SYN)
    tilt = np.where(fr > 3000, np.cos(np.clip((fr - 3000) / 2600, 0, 1) * math.pi / 2) ** 2, 1.0)
    tilt[fr < 28] = 0
    big = np.zeros((2, N // 2 + 1), dtype=complex)
    big[:, : spec.shape[1]] = spec * tilt
    return np.fft.irfft(big, N, axis=1) * (SR / SYN)


# --------------------------------------------------------------------------- #
# Loudness (ITU-R BS.1770-4) of a periodic signal, and true peak.  The K-weighting is applied
# as the two biquads' frequency response on the loop's spectrum: their steady state, exactly.
# --------------------------------------------------------------------------- #

_KS = ([1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585])
_KH = ([1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621])


def _resp(ba, w):
    b, a = ba
    z = np.exp(-1j * w)
    return (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)


def lufs(x: np.ndarray) -> float:
    n = x.shape[1]
    w = 2 * math.pi * np.fft.rfftfreq(n, 1 / SR) / SR
    y = np.fft.irfft(np.fft.rfft(x, axis=1) * _resp(_KS, w) * _resp(_KH, w), n, axis=1)
    blk, hop = int(0.4 * SR), int(0.1 * SR)
    y2 = np.concatenate([y, y[:, :blk]], axis=1) ** 2
    cs = np.concatenate([np.zeros((2, 1)), np.cumsum(y2, axis=1)], axis=1)
    st = np.arange(0, n, hop)
    ms = (cs[:, st + blk] - cs[:, st]) / blk
    lv = -0.691 + 10 * np.log10(ms.sum(axis=0) + 1e-20)
    keep = lv > -70
    rel = -0.691 + 10 * np.log10(np.mean(ms[:, keep].sum(axis=0)) + 1e-20) - 10
    keep &= lv > rel
    return float(-0.691 + 10 * np.log10(np.mean(ms[:, keep].sum(axis=0)) + 1e-20))


def true_peak_db(x: np.ndarray) -> float:
    n = x.shape[1]
    spec = np.fft.rfft(x, axis=1)
    big = np.zeros((2, 2 * n + 1), dtype=complex)
    big[:, : spec.shape[1]] = spec
    up = np.fft.irfft(big, 4 * n, axis=1) * 4
    return 20 * math.log10(np.abs(up).max() + 1e-20)


def db(v: float) -> float:
    return 20 * math.log10(max(v, 1e-20))


# --------------------------------------------------------------------------- #
# Files and checks
# --------------------------------------------------------------------------- #

def write_wav24(path: str, x: np.ndarray):
    qx = np.clip(np.round(x.T * 8388607.0), -8388608, 8388607).astype("<i4")
    b = np.ascontiguousarray(qx).view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(3)
        w.setframerate(SR)
        w.writeframes(b)


def decode(path: str, ignore_editlist=False) -> np.ndarray:
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error"] + (["-ignore_editlist", "1"] if ignore_editlist else []) + \
          ["-i", path, "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype="<f4").reshape(-1, 2).T.astype(np.float64)


def ffmpeg_measure(path: str) -> dict:
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true,volumedetect",
                       "-f", "null", "-"], capture_output=True, text=True).stderr
    i = r.rfind("Summary:")
    g = lambda pat, s=r[i:]: float(re.search(pat, s).group(1))  # noqa: E731
    return {"I": g(r"I:\s+(-?[\d.]+) LUFS"), "LRA": g(r"LRA:\s+(-?[\d.]+) LU"), "TP": g(r"Peak:\s+(-?[\d.]+) dBFS"),
            "mean": g(r"mean_volume: (-?[\d.]+) dB", r), "max": g(r"max_volume: (-?[\d.]+) dB", r)}


def seam(loop: np.ndarray, W=256) -> dict:
    """First-difference RMS in a window across the wrap, against windows inside the loop."""
    n = loop.shape[1]
    x = np.concatenate([loop[:, n - W:], loop[:, :W]], axis=1)
    s = float(np.sqrt(np.mean(np.diff(x, axis=1) ** 2)))
    mids = [np.sqrt(np.mean(np.diff(loop[:, k - W:k + W], axis=1) ** 2)) for k in range(W, n - W - 1, 4000)]
    return {"seam": s, "median": float(np.median(mids)), "max": float(np.max(mids)),
            "step": float(np.abs(loop[:, 0] - loop[:, -1]).max())}


def fmt_seam(s: dict) -> str:
    return ("diff-RMS across the wrap %.2e, inside the loop median %.2e and max %.2e (ratio to median %.2f); last-to-first step %.2e"
            % (s["seam"], s["median"], s["max"], s["seam"] / s["median"], s["step"]))


def best_offset(ref: np.ndarray, dec: np.ndarray, search=6000) -> int:
    a = ref[0, :1 << 17]
    b = dec[0, :(1 << 17) + search]
    cc = np.array([np.dot(b[k:k + len(a)], a) for k in range(0, search)])
    return int(np.argmax(cc))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--no-encode", action="store_true")
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    log = []

    def P(s=""):
        print(s)
        log.append(s)

    rng = np.random.default_rng(SEED)
    pad = build_pad(rng)
    drone = build_drone(rng)
    air = build_air(rng)
    glints = build_glints(rng)
    wet = reverb(pad * 0.9 + glints, rng, rt60=4.5, wet=0.45)
    mix = wet + drone + air
    x = to_output_rate(mix)
    x *= 10 ** ((FILE_LUFS - lufs(x)) / 20)
    x = np.clip(np.round(x * 8388607.0), -8388608, 8388607) / 8388607.0   # what the wav holds

    P("MISSION Control ambient bed: %.1f s loop, %d samples at %d Hz, 4 chords of %.0f s (%s)"
      % (LOOP_S, N, SR, CHORD_S, ", ".join(c["name"] for c in CHORDS)))
    P("master: %.2f LUFS integrated, true peak %.2f dBTP, sample peak %.2f dBFS" % (lufs(x), true_peak_db(x), db(np.abs(x).max())))
    spec = np.abs(np.fft.rfft(x[0])) ** 2
    fr = np.fft.rfftfreq(N, 1 / SR)
    P("energy above 4 kHz: %.4f %% of the total; above 2 kHz: %.2f %%; below 100 Hz: %.1f %%"
      % (100 * spec[fr > 4000].sum() / spec.sum(), 100 * spec[fr > 2000].sum() / spec.sum(), 100 * spec[fr < 100].sum() / spec.sum()))
    P("seam of the master: " + fmt_seam(seam(x)))
    master = os.path.join(OUT, "bed-master.wav")
    write_wav24(master, x)
    write_wav24(os.path.join(OUT, "bed-preview-2x.wav"), np.concatenate([x, x], axis=1))

    if args.no_encode:
        open(os.path.join(OUT, "verify.txt"), "w").write("\n".join(log) + "\n")
        return

    enc = "aac_at" if "aac_at" in subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True, text=True).stdout else "aac"
    src = np.concatenate([x[:, N - PREROLL:], x, x[:, :PREROLL]], axis=1)
    srcp = os.path.join(OUT, "bed-preroll.wav")
    write_wav24(srcp, src)
    os.makedirs(WEB_AUDIO, exist_ok=True)
    m4a = os.path.join(WEB_AUDIO, "bed.m4a")
    tmp = m4a + ".tmp.m4a"
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", srcp, "-c:a", enc, "-b:a", "%dk" % AAC_KBPS,
                    "-ar", str(SR), "-movflags", "+faststart", tmp], check=True)
    shutil.move(tmp, m4a)
    size = os.path.getsize(m4a)
    loop_start, loop_end = PREROLL / SR, (PREROLL + N) / SR
    P("")
    P("web/audio/bed.m4a: %s, %d kbit/s, %d bytes (%.0f kB); encoder input %d samples (%.1f s wrapped pre-roll + loop + post-roll)"
      % (enc, AAC_KBPS, size, size / 1000, src.shape[1], PREROLL / SR))
    ls, le = PREROLL, PREROLL + N
    dec_loop = None
    for tag, ign in (("honouring", False), ("ignoring", True)):
        d = decode(m4a, ign)
        off = best_offset(src, d)
        P("  decode %s the edit list: %d samples (%+d vs input), content offset %d samples (%.2f ms)"
          % (tag, d.shape[1], d.shape[1] - src.shape[1], off, 1000 * off / SR))
        wrap = np.concatenate([d[:, le - 256:le], d[:, ls:ls + 256]], axis=1)
        s = seam(d[:, ls:le])
        s["seam"] = float(np.sqrt(np.mean(np.diff(wrap, axis=1) ** 2)))
        s["step"] = float(np.abs(d[:, ls] - d[:, le - 1]).max())
        P("    player wrap at loopStart/loopEnd: " + fmt_seam(s))
        if not ign:
            dec_loop = d[:, ls:le]
            err = d[:, off + ls:off + le] - x
            P("    codec error in the loop: RMS %.1f dBFS" % db(float(np.sqrt(np.mean(err ** 2)))))
    write_wav24(os.path.join(OUT, "bed-decoded-loop.wav"), dec_loop)
    P("  decoded loop: %.2f LUFS, true peak %.2f dBTP (own measure)" % (lufs(dec_loop), true_peak_db(dec_loop)))
    for nm, pth in (("master wav", master), ("bed.m4a", m4a)):
        m = ffmpeg_measure(pth)
        P("  ffmpeg on %-10s ebur128 I %.1f LUFS, LRA %.1f LU, true peak %.1f dBFS; volumedetect mean %.1f dB, max %.1f dB"
          % (nm, m["I"], m["LRA"], m["TP"], m["mean"], m["max"]))

    meta = {
        "file": "bed.m4a", "sampleRate": SR, "loopStart": loop_start, "loopEnd": loop_end, "loopSeconds": LOOP_S,
        "lufs": round(lufs(dec_loop), 2), "chordSeconds": CHORD_S,
        "chords": [{"name": c["name"], "tones": list(c["tones"])} for c in CHORDS],
        "seed": SEED,
    }
    with open(os.path.join(WEB_AUDIO, "bed.json"), "w") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")
    P("")
    P("web/audio/bed.json: loopStart %.3f s, loopEnd %.3f s, lufs %.2f" % (loop_start, loop_end, meta["lufs"]))
    open(os.path.join(OUT, "verify.txt"), "w").write("\n".join(log) + "\n")


if __name__ == "__main__":
    main()
