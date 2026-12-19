# MISSION Control: the web demonstrator

The public face of Deliverable D4.6 (Artifact: Demonstrator) of the EU project
[MISSION](https://mission-project.eu) (H2020 MSCA-RISE, grant agreement 101008233).
A browser game on a full-screen 3D globe: the visitor is the operator of the SARE
maritime-surveillance swarm for one day and plays five short challenges. Each
challenge is tied to one model of the MISSION model library (Deliverable D4.5), is
scored against that model's precomputed answer, and ends with a reveal of how the model
solves it plus links to its papers.

On first visit a title sequence flies in from deep space to Argentina and offers a
guided tour (nine beats, about 80 s, skippable, replayable from the top bar): the
published case study, the swarm, the day, one beat per model, then the hand-over.
Sound is off until the visitor switches it on: a quiet ambient pad and soft cues for
buttons, links and the challenges (see Sound below).

Plain HTML, CSS and ES modules. No build step, no server code, no network requests
beyond its own files; all URLs are relative, so the folder works under any subpath.
three.js r170 and its official postprocessing addons (bloom) are vendored in
`vendor/three/`. About 4.9 MB in all, without `shots/` (0.6 MB of it is the sound bed).

## Run it

```sh
cd web && python3 -m http.server 8046        # then open http://localhost:8046
python3 tools/serve_web.py 8046              # same, caching off; also reachable from a phone on the network
```

ES modules need http, so opening `index.html` from disk does not work. Any static
host serves the folder as it is.

## Rebake the data

Every number on the page comes from `data/*.json`, written by one command from the
real pipeline (CPD, the D1.3 scheduler, Modest, the fault tree, the attack-tree
library):

```sh
.venv/bin/python tools/bake_web.py           # about one minute; needs Modest (see demonstrator/to_modest.py)
node tools/check_web.mjs                     # consistency checks of the data and of the page's logic
node tools/shots_web.mjs                     # browser test in headless Chrome, screenshots into web/shots/
```

`shots_web.mjs` needs puppeteer-core and Chrome; set `PUPPETEER_CORE` and `CHROME`
if they are not where the script looks. It plays every mode at 1440x900 and 390x844
(`ONLY=desktop` or `ONLY=phone` for one size), checks overlaps, tooltips, sideways
scroll and console errors, and measures the frame time of the main scene; then it
checks the sound in a fresh profile (`ONLY=sound` for that part alone).
`tools/stars_web.py` regenerates `js/stars.js` (Yale Bright Star Catalogue to V 5.5). Intermediate files of the bake go to
`out/web-bake/`.

The Modest estimates (LSS, Q-learning) are statistical and move slightly from bake
to bake, even with fixed seeds.

## Data files

| File | Size | Content | Source |
|---|---|---|---|
| `scenario.json` | 4 KB | epoch, stations, fishing-area polygon and its 40 sample points, formation elements, per-formation statistics | `demonstrator/sare.py`, CPD (D4.5 #6) |
| `orbit-st2.json`, `orbit-st8.json`, `orbit-ct8.json` | 85 KB each | satellite positions (Earth-fixed, one a minute, 0.1 km units), Sun direction every 10 min, ground passes, SAR accesses per area point, ISLs, sunlight windows | CPD |
| `schedule.json` | 8 KB | the 28 task windows of LEO0 (06:00 to 18:00 UTC), power and battery parameters, and for two starting charges the chosen schedule, its value and its battery trace | D1.3 scheduler (D4.5 #3) on CPD windows |
| `routing.json` | 2 KB | the conflict-free contact plan of ST2 (06:00 to 12:00 UTC), contact probabilities, the exact optimum, LSS and QL estimates with 95 % intervals, for ST2, ST8 and CT8 | `demonstrator/to_modest.py`, Modest (D4.5 #7) |
| `faulttree.json` | 6 KB | 14 components, the tree as an OR of AND gates, 38 minimal cut sets, structure function, unavailabilities, top-event probability, Birnbaum importance, contact probabilities | COMPASS tree of RWTH (D4.5 #5), `demonstrator/fault_trees.py` |
| `attacktree.json` | 2 KB | gates, steps, the 5 minimal attacks, metrics for uniform step probabilities, the effect of hardening each step, the best use of 1 to 3 hardenings | CubeSat tree (D4.5 #10), library of D4.5 #11 |
| `extras.json` | 1 KB | LoRa throughput on CPD coverage (D4.5 #8), probabilistic counter with Storm (D4.5 #1); optional | `demonstrator/lora.py`, stormpy |

About 280 KB in all. Times are seconds after the epoch (1 January 2024, 00:00 UTC),
except in `routing.json`, where they count from the start of the routing window.

## The challenges and their scores

Each score runs from 0 to 100; the best try counts and scores stay in the browser
(`localStorage`). The challenges use formation ST2.

1. **Contacts** (CPD, D4.5 #6). Three orbits of the morning pass block. The operator
   clicks a station on the globe (or presses C and T) to switch its antenna on while a
   satellite is inside its visibility cone; tags say "on target" or "empty sky". The
   reveal sweeps CPD's windows onto the timeline under the operator's antenna time. Score: 100 x (seconds on target minus seconds on an empty sky) / seconds of
   contact CPD offers.
2. **Energy** (D1.3 scheduler, D4.5 #3). Choose passes, the radar access and ISL
   sessions of LEO0 within the battery limits; the battery curve follows the plan
   live, with the scheduler's kinetic battery equations, on a board under the globe;
   the satellite carries a battery ring and its active tasks light up as beams. The
   reveal draws the scheduler's tasks and battery curve over the operator's. Score: 70 x (downlink
   seconds / scheduler's) + 30 x (value of radar and ISL tasks / scheduler's), each
   capped at 1. A plan that breaks a battery limit cannot be submitted.
3. **Routing** (Modest, D4.5 #7). Pick the contacts a bundle travels over from LEO2
   to CETT on the contact-plan board; the bundle then travels as a light pulse along
   the links, the camera follows it, and each contact is drawn with its probability (a
   failed one bursts). The reveal lights the optimal route and compares the route with
   the exact optimum and the LSS and QL estimates, with their intervals, as bars. Score: 100 x
   (delivery probability of the chosen route) / (exact optimum of the Modest model
   checker). The draw does not change the score.
4. **Reliability** (COMPASS fault tree of RWTH, D4.5 #5). Break components: click a
   satellite for a radial menu of its four parts, click a station to break it; links
   go dark and satellites grey out. The reveal flashes the minimal cut sets over the
   swarm one by one, with Birnbaum importance bars. 40 points
   for losing the mission with 2 failures, 10 for each of three different minimal
   cut sets of size 3 with both stations working, 30 for naming the satellite
   component with the highest Birnbaum importance (15 for the second or third).
5. **Security** (CubeSat attack tree, D4.5 #10 and #11). Harden two attack steps on
   the tree drawn over the dimmed scene. Every node shows its full name and meaning
   (`content/glossary.json`) on hover, keyboard focus or tap; a hint says so the first
   time. The reveal runs the five minimal attacks one after another and marks in green
   the steps shared by all of them.
   Score: 100 x log(base / yours) / log(base / best), on the probability of the
   attacker's most likely attack.

Explore is the free mode: the day runs, the time bar scrubs it, and the formation
switches between ST2, ST8 and CT8. Drag to orbit, wheel or pinch to zoom.

## Honesty

The ABOUT panel of the page carries this list in full (`js/about.js`). The badge
"Precomputed with the MISSION model library" on the scene opens it at the list of
models, each with its D4.5 entry and links from `content/links.json`.

**Computed**: orbits, passes, SAR accesses, ISLs and sunlight (CPD, D4.5 #6); the
energy plan and its battery trace (D1.3 scheduler, D4.5 #3); the exact routing
optimum and the LSS and QL estimates (Modest, D4.5 #7); cut sets, top-event
probability and importance (COMPASS tree, D4.5 #5); contact probabilities derived
from the component unavailabilities; attack probabilities (D4.5 #10 with the library
of #11); LoRa throughput (D4.5 #8) and the probabilistic counter (D4.5 #1); the
coverage tiles of Explore, which count CPD's radar looks per area point since
midnight. Worked out in the browser: the pass telemetry of the station cards
(elevation, azimuth, range and range rate from CPD's positions on a spherical Earth,
then Doppler, path loss, SNR and data rate with the X-band ground-link budget of the
SARE paper, Table 5: 8.25 GHz, 33 dBm, 13 dBi, 58.7 dBi for the 13 m dish, 500 MHz,
2 dB noise figure, Shannon capacity capped at 225 Mbit/s; `GSL_LINK` in
`js/logic.js`), and the Sun and the Moon at the hour shown (`js/sky.js`, low-precision
formulas of the Astronomical Almanac: within 0.16° of CPD's Sun, within 0.05° of an
astropy lunar ephemeris). The Moon is drawn three times its size, the Sun about twice.

**Chosen**: the day (1 January 2024) and the 06:00 dawn-dusk orbit plane; the
sampling of the fishing area and the 70° elevation that stands for the radar's field
of regard; the GomX-4A power and battery model of D1.3 (SARE's is not public) and its
task values; ISL sessions of 10 minutes every 30; the low starting charge of
challenge 2 (58 %); the illustrative unavailabilities (platform 0.005, radar 0.03,
ground link 0.05, ISL 0.02, station 0.05); the illustrative attack-step probabilities
(0.5, hardened 0.01); the routing question and its plan; the names LEO0 to LEO2, CETT
and Tolhuin for the tree's Sat1 to Sat3, GS1 and GS2; the Earth-fixed view and the
clock speeds. Illustrative values carry a tag on screen.

**Invented for the game**: the operator, the challenges and the score formulas; the
antenna switches of challenge 1; the dice of challenge 3; the budget of two
hardenings and the three goals of challenge 4. Decoration: the tour, the camera
moves, the pulses on the links, the radar sweep, the glow of the coverage tiles, the
lens flare, the drift of the clouds, and the antennas between passes (they wait facing
the next pass and stow at the zenith; during a pass they point along the computed
elevation and azimuth). The sound
is made for the experience and carries no data. Satellites,
stations, antennas and links are drawn far larger than to scale, and the spacecraft
and antenna models are generic. The star field is real (Yale Bright Star Catalogue, turned with sidereal
time).

The page's own logic (`js/logic.js`: the battery model, the routing optimum, the
tree evaluations) is checked against the models' results by `tools/check_web.mjs`.

## URL parameters

| Parameter | Effect |
|---|---|
| `m=explore\|contacts\|energy\|routing\|reliability\|security\|score` | mode to open |
| `f=st2\|st8\|ct8` | formation in Explore |
| `t=HH:MM` or `t=<seconds>` | time of day (UTC) at start |
| `speed=60\|300\|1200`, `paused=1` | clock speed (default 60), start paused |
| `case=low\|nominal` | starting charge in the energy challenge |
| `r=2d` | flat map on a 2D canvas instead of the WebGL globe (also the fallback when WebGL is missing) |
| `seed=<n>` | seed of the dice in the routing challenge |
| `about=1` | open the ABOUT panel |
| `reset=1` | clear the stored scores |
| `intro=1`, `intro=0` | force or skip the title sequence (shown by default on the first visit without `m`) |
| `tour=1` | start the guided tour |
| `q=high\|medium\|low` | quality tier; fixes it (no automatic step-down) |
| `motion=0` | reduced motion, as with the system setting `prefers-reduced-motion` |
| `sound=1`, `sound=0` | sound on or off for this visit, over the stored choice (on still waits for a first click or key) |

Keys: space plays and pauses; M switches the sound on and off; Esc closes menus, cards
and the tour; arrows step the tour; C and T switch the antennas in challenge 1.

`localStorage` keys: `mission-control-scores-v1` (scores), `mission-control-intro-v1`
(intro and tour seen), `mission-control-tip-v1` (security hint seen),
`mission-control-sound-v1` (sound on or off).

## Sound

Off by default, for everyone: browsers block sound before a click, and a project page
should not surprise its visitors. The speaker in the top bar, the "Sound off" chip on
the title screen and the M key switch it; the choice is stored, and `?sound=` overrides
it. Until sound is first switched on the page creates no `AudioContext` and fetches no
audio file. It fades in and out over half a second and stops while the tab is hidden.

- **Bed**: `audio/bed.m4a`, a 72 s loop, four chords of 18 s in D major (Dmaj9, Bm9,
  Gmaj9, A6/9), a detuned additive pad over a soft root drone, a breath of air and a few
  bell glints in a long reverb; no drums, no melody. It plays at about -30 LUFS through a
  low-pass that opens in sunlight and closes in eclipse, dips 3 dB during the tour, and a
  quiet layer of sustained F sharp and A joins it during a challenge.
- **Cues**, synthesised live in Web Audio (`js/audio.js`), each in the chord of the
  moment: a faint tick for buttons and a softer one for toggles (none on hover); a
  rising two-note chime when a ground contact or a satellite link opens and a falling one
  when it closes, panned to where it is on screen; faint blips as the beam pulses reach
  the end of a link carrying data, thinned and capped near 1.4 a second, and at x300 and
  x1200 a soft shimmer instead; bundle sent, hop, delivered and lost (routing); part
  broken, repaired, mission down and minimal cut set found (reliability); battery low
  (energy); a step hardened, a hardening refused and each attack of the reveal
  (security); antenna on and off and the end of an orbit (contacts); the score, the
  model's answer and the tour's beats. At most 8 cues sound at once, and each kind has
  a cooldown.
- **Levels**: cues peak between about -41 dBFS (data blips) and -22 dBFS (mission down,
  low and soft); a soft-clip limiter sits at -6 dBFS and does not act at these levels.
  Nothing is meant to reach above 4 kHz: the cues pass a 3.8 kHz low-pass and the bed rolls
  off above 3 kHz.

```sh
.venv/bin/python tools/make_audio.py         # the bed: render, encode, verify (about 10 s); needs numpy and ffmpeg
node tools/audio_preview.mjs                 # an offline mix with the page's engine, into out/web-audio/, with loudness
```

`make_audio.py` is adapted from the music generators of the Light Minutes teaser and
the Late Braker race music. It is seeded, so a run repeats exactly. Every frequency
makes a whole number of cycles in the loop, every envelope is periodic and the reverb
is circular, so the loop is its own continuation; the m4a carries 0.5 s of wrapped
audio on both sides, and `audio/bed.json` gives the loop points for
`AudioBufferSourceNode.loopStart` and `loopEnd`, so the seam stays clean whether or not
the decoder trims the AAC priming. The script prints the seam, loudness and peak checks
into `out/web-audio/verify.txt`; `audio_preview.mjs` writes `preview-mix.wav` (45 s of
the bed and cues), `preview-bed.wav` and the peak of every cue.

## Quality tiers

| Tier | Pixel ratio cap | Bloom | Earth textures | Cloud shell | Default on |
|---|---|---|---|---|---|
| high | 2 | full | 4096 x 2048 (`tex/hd/`) | yes | desktop |
| medium | 1.5 | half | 2048 x 1024 | yes | phones and touch devices |
| low | 1 | none | 2048 x 1024 | no | step-down only |

The lens flare is a pass of the bloom composer, so the low tier has none.
Without `q=`, the scene steps down one tier when the mean frame time stays above
30 ms for 3 s. Reduced motion stops the idle drift, the eased camera flights, the
scan bands and the HUD animations. Without WebGL the page falls back to the flat map
(`r=2d`), with the same modes and hotspots.

## Layout

The 3D scene fills the window in every mode. The interface floats over it as a glass
HUD: the top bar (brand, mode steps with points, total, Tour, About), the clock and
timeline docked at the bottom, a card on the right that folds to its title (a bottom
sheet with a drag handle on phones), and a board above the dock for the diagrams of
challenges 2, 3 and 5. The camera is shifted (`setViewOffset`) so the globe stays
centred in the free area.

```
index.html            HUD markup: top bar, card, board, dock, radial menu, intro, tour, ABOUT dialog
css/style.css         glass HUD, phone sheet (below 760 px), animations, reduced motion
js/app.js             boot, clock, timeline, HUD layout, modes, scores, intro, URL parameters
js/tour.js            the guided tour
js/audio.js           the sound: the bed, the live layers and the cues, off until switched on
js/world.js           the world at one instant, from the baked CPD data (also the tracked and next pass per station)
js/scene.js           WebGL scene: Earth, clouds, atmosphere, stars, Sun, Moon, satellites, antennas, cones, beams, coverage, bloom, lens flare, camera
js/shaders.js         Earth, cloud, atmosphere, sky, star, Sun, Moon, lens-flare, coverage, beam, cone, glow and ring shaders
js/sky.js             Sun and Moon directions, sidereal time (Astronomical Almanac, low precision)
js/telemetry.js       the pass cards: sky plot, look angles, link budget, Doppler strip
js/labels.js          DOM labels over the scene, also the click targets of satellites and stations
js/stars.js           2887 stars (generated by tools/stars_web.py)
js/map2d.js           the same scene on a flat map, without WebGL
js/logic.js           pure logic shared with the check script (also look angles and the link budget)
js/modes/*.js         Explore, the five challenges, the score card
js/about.js           computed, chosen, invented; models and links; funding
js/ui.js              DOM helpers, icons, model chips, Learn more
data/                 baked data (tools/bake_web.py)
audio/                bed.m4a (the ambient loop, AAC 64 kbit/s) and bed.json (loop points, chords, level); tools/make_audio.py
content/              links.json (models, D4.5 entries, papers) and glossary.json (attack-tree names); see content/README.md
img/                  MISSION logo, EU emblem, first page of the SARE paper; see img/README.md
fonts/                Jost (SIL OFL), display type
tex/                  Earth day, night and cloud maps, 2048 x 1024 (NASA Blue Marble and Black Marble, public domain)
tex/hd/               day and night at 4096 x 2048, high tier only
vendor/three/         three.js r170 and its postprocessing addons (MIT)
shots/                screenshots written by tools/shots_web.mjs
```
