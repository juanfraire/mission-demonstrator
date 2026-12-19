// The WebGL scene: a lit Earth with clouds, glint and night lights under a real
// star field, with the Sun and the Moon where they are on the day; the swarm as small
// spacecraft models on their orbits; the stations with their visibility cones and
// antennas that track the satellites; the fishing area, whose tiles light up as the
// radar covers them; and the links CPD computed, drawn as beams with data pulses.
// Bloom and a lens flare where the device can afford them.
// Earth-fixed frame: the globe stands still, the Sun and the sky go round.
//
// Scene grid: the unit is one Earth radius; x points to 0 E on the equator, y to the
// north pole, z to 90 W (Earth-fixed x, z, -y). The camera always looks at the
// Earth's centre with north up; setInsets() shifts the lens so that the centre falls
// in the middle of the part of the screen the HUD leaves free.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import * as S from './shaders.js';
import { STARS } from './stars.js';
import { COLORS, ecef, circlePoints, satPosition, visibilityAngle } from './world.js';
import { moonFixed, eclipticPoleFixed } from './sky.js';
import { createLabels } from './labels.js';

// The near side of the Moon: the main maria and some bright rayed craters, as
// selenographic latitude, longitude (deg, east positive), radius (deg) and darkness
// (below 0: brighter than the highlands).
const MOON_FEATURES = [
  [18, -57, 20, 0.85], [-2, -48, 13, 0.7],                    // Oceanus Procellarum
  [33, -16, 13, 0.95], [28, 17, 8.5, 0.95], [8.5, 31, 10, 0.95], // Imbrium, Serenitatis, Tranquillitatis
  [17, 59, 6.5, 1.0], [-8, 51, 8, 0.8], [-15, 35, 5, 0.85],   // Crisium, Fecunditatis, Nectaris
  [-21, -17, 9, 0.7], [-24, -39, 4.5, 0.85], [13, 4, 3.5, 0.8], [-8, -25, 7, 0.55], // Nubium, Humorum, Vaporum, Insularum
  [56, 0, 5, 0.75], [55, -25, 5, 0.7], [57, 25, 4, 0.7],      // Frigoris
  [-43, -11, 2.2, -0.35], [-43, -11, 10, -0.07],              // Tycho and its rays
  [10, -20, 1.6, -0.25], [8, -38, 1.0, -0.2], [24, -47, 0.9, -0.35], // Copernicus, Kepler, Aristarchus
];
const MOON_RADIUS = 1737.4 / 6371;   // in Earth radii
const MOON_SCALE = 3;                // drawn three times its size
const SUN_DISC = 0.55;               // radius of the Sun's disc as drawn (deg), about twice the real one

// label offsets in px: LEO0 to the left of its model, LEO1 right and below, LEO2 right and above
const LABEL_OFFSETS = [[-58, 4], [14, 10], [14, -26]];
const D2R = Math.PI / 180;
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const col = (c) => new THREE.Color(c);

// Quality tiers: pixel ratio cap, bloom, texture set, cloud shell, sphere detail
export const TIERS = {
  high: { dpr: 2, bloom: 1, hd: true, cloudShell: true, seg: 160 },
  medium: { dpr: 1.5, bloom: 0.5, hd: false, cloudShell: true, seg: 128 },
  low: { dpr: 1, bloom: 0, hd: false, cloudShell: false, seg: 96 },
};

export function createScene(host, labelHost, data, opts = {}) {
  const { scenario } = data;
  const R = scenario.earth_radius_km;
  const V = (p, out = new THREE.Vector3()) => out.set(p[0] / R, p[2] / R, -p[1] / R);
  const reduced = Boolean(opts.reducedMotion);
  let tier = TIERS[opts.tier] ? opts.tier : 'high';
  let Q = TIERS[tier];

  THREE.ColorManagement.enabled = false;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!renderer.getContext()) throw new Error('no WebGL context');
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(0x03060e, 1);
  renderer.autoClear = true;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.01, 400);
  const sunDir = new THREE.Vector3(1, 0, 0);
  const uTime = { value: 0 };

  // ------------------------------------------------------------------ sky
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: S.skyVert, fragmentShader: S.skyFrag,
    uniforms: { earthPx: { value: new THREE.Vector3() }, haze: { value: 0.9 } },
    depthWrite: false, depthTest: false,
  });
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), skyMat);
  sky.frustumCulled = false; sky.renderOrder = -10;
  scene.add(sky);

  // Bright Star Catalogue to V 5.5, at its sidereal angle (stars.js)
  const stars = (() => {
    const n = STARS.length / 4, pos = new Float32Array(3 * n), size = new Float32Array(n), cl = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const ra = STARS[4 * i] * D2R, de = STARS[4 * i + 1] * D2R, v = STARS[4 * i + 2], bv = STARS[4 * i + 3];
      // ECI direction, in the scene's axes (x, z, -y)
      const x = Math.cos(de) * Math.cos(ra), y = Math.cos(de) * Math.sin(ra), z = Math.sin(de);
      pos.set([x * 100, z * 100, -y * 100], 3 * i);
      size[i] = Math.max(1.1, 5.2 * Math.pow(10, -0.4 * (v + 1.2) * 0.42));
      const warm = Math.max(-0.3, Math.min(1.6, bv));
      const c = warm < 0.4 ? [0.78 + 0.5 * warm, 0.86 + 0.2 * warm, 1] : [1, 0.98 - 0.2 * (warm - 0.4), 0.92 - 0.45 * (warm - 0.4)];
      const b = Math.min(1, 0.35 + 0.95 * Math.pow(10, -0.4 * (v - 1.0)));
      cl.set(c.map((k) => k * b), 3 * i);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(cl, 3));
    const m = new THREE.ShaderMaterial({
      vertexShader: S.starVert, fragmentShader: S.starFrag, uniforms: { pxScale: { value: 1 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false; p.renderOrder = -9;
    scene.add(p);
    return p;
  })();
  // Greenwich mean sidereal angle at the scenario's epoch plus t (Earth-fixed sky)
  const JD0 = scenario.epoch_unix / 86400 + 2440587.5;
  const gmst = (t) => ((280.46061837 + 360.98564736629 * (JD0 + t / 86400 - 2451545.0)) % 360) * D2R;

  // ------------------------------------------------------ the Sun, the Moon
  // The Sun: a disc at infinity in the direction CPD gives, hidden by the Earth through
  // the depth test. The Moon: a sphere at its distance on the day (sky.js), lit by the
  // Sun, so its phase is right; drawn three times its size.
  const SUN_Q = 11;                                  // the quad's half-size, in disc radii
  const sunMat = new THREE.ShaderMaterial({
    vertexShader: S.sunVert, fragmentShader: S.sunFrag,
    uniforms: { dir: { value: sunDir }, size: { value: Math.tan(SUN_DISC * D2R) * SUN_Q }, quad: { value: SUN_Q }, intensity: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const sunDisc = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sunMat);
  sunDisc.frustumCulled = false; sunDisc.renderOrder = -8;
  scene.add(sunDisc);
  const moonDir = new THREE.Vector3(), moonPole = new THREE.Vector3();
  const moonMat = new THREE.ShaderMaterial({
    vertexShader: S.moonVert, fragmentShader: S.moonFrag, defines: { NMARE: MOON_FEATURES.length },
    uniforms: {
      sunDir: { value: sunDir }, toEarth: { value: new THREE.Vector3() }, north: { value: new THREE.Vector3() }, east: { value: new THREE.Vector3() },
      maria: { value: MOON_FEATURES.map(([la, lo, r]) => new THREE.Vector4(Math.cos(la * D2R) * Math.cos(lo * D2R), Math.sin(la * D2R), Math.cos(la * D2R) * Math.sin(lo * D2R), r * D2R)) },
      dark: { value: MOON_FEATURES.map((m) => m[3]) },
    },
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), moonMat);
  moon.scale.setScalar(MOON_RADIUS * MOON_SCALE);
  scene.add(moon);
  const placeMoon = (t) => {
    const u = scenario.epoch_unix + t, m = moonFixed(u), p = eclipticPoleFixed(u);
    moonDir.set(m.dir[0], m.dir[2], -m.dir[1]);
    moon.position.copy(moonDir).multiplyScalar(m.r);
    const U = moonMat.uniforms, e = U.toEarth.value.copy(moonDir).negate();
    moonPole.set(p[0], p[2], -p[1]);
    U.north.value.copy(moonPole).addScaledVector(e, -moonPole.dot(e)).normalize();
    U.east.value.crossVectors(U.north.value, e).normalize();
  };

  // ---------------------------------------------------------------- Earth
  const loader = new THREE.TextureLoader();
  const loadTex = (name, hd) => {
    const t = loader.load(`tex/${hd ? 'hd/' : ''}${name}.jpg`, () => { api.dirty = true; api.texturesLoaded++; }, undefined, () => {
      if (hd) { const sd = loadTex(name, false); earthMat.uniforms[name === 'earth_day' ? 'dayTex' : 'nightTex'].value = sd; }
    });
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  };
  const cloudTex = loadTex('clouds', false);
  const earthMat = new THREE.ShaderMaterial({
    vertexShader: S.earthVert, fragmentShader: S.earthFrag,
    uniforms: {
      dayTex: { value: null }, nightTex: { value: null }, cloudTex: { value: cloudTex },
      sunDir: { value: sunDir }, cloudsInline: { value: Q.cloudShell ? 0 : 1 }, exposure: { value: 1 },
    },
  });
  earthMat.uniforms.dayTex.value = loadTex('earth_day', Q.hd);
  earthMat.uniforms.nightTex.value = loadTex('earth_night', Q.hd);
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, Q.seg, Q.seg / 2), earthMat);
  scene.add(earth);
  const cloudMat = new THREE.ShaderMaterial({
    vertexShader: S.earthVert, fragmentShader: S.cloudFrag,
    uniforms: { cloudTex: { value: cloudTex }, sunDir: { value: sunDir }, exposure: { value: 1 } },
    transparent: true, depthWrite: false,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(1.007, Q.seg, Q.seg / 2), cloudMat);
  clouds.visible = Q.cloudShell;
  clouds.renderOrder = 1;
  scene.add(clouds);
  const atmo = new THREE.Mesh(
    new THREE.SphereGeometry(1.32, 96, 48),
    new THREE.ShaderMaterial({ vertexShader: S.atmoVert, fragmentShader: S.atmoFrag, uniforms: { sunDir: { value: sunDir }, strength: { value: 0.9 } }, transparent: true, depthWrite: false, side: THREE.BackSide }),
  );
  atmo.renderOrder = 2;
  scene.add(atmo);

  // light for the spacecraft models
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  scene.add(sun);
  scene.add(new THREE.AmbientLight(0x5f7cb0, 0.55));

  // ---------------------------------------------------------- shared bits
  const glowGeo = new THREE.PlaneGeometry(1, 1);
  const glow = (color, opacity = 1, ringV = 0, additive = true) => {
    const m = new THREE.Mesh(glowGeo, new THREE.ShaderMaterial({
      vertexShader: S.glowVert, fragmentShader: S.glowFrag,
      uniforms: { color: { value: col(color) }, opacity: { value: opacity }, ring: { value: ringV } },
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    m.renderOrder = 6;
    scene.add(m);
    return m;
  };
  const lineOf = (points, color, opacity = 1, loop = true) => {
    const g = new THREE.BufferGeometry().setFromPoints(points);
    const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
    const l = loop ? new THREE.LineLoop(g, m) : new THREE.Line(g, m);
    l.renderOrder = 3;
    scene.add(l);
    return l;
  };
  const coneMat = (color, opacity) => new THREE.ShaderMaterial({
    vertexShader: S.coneVert, fragmentShader: S.coneFrag,
    uniforms: { color: { value: col(color) }, opacity: { value: opacity }, time: uTime, scan: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });

  // -------------------------------------------------- the fishing area
  const poly = scenario.aoi.polygon;
  // its coverage tiles: one per sample point, on the scenario's grid (shaders.js)
  const NT = scenario.aoi.targets.length;
  const areaMat = new THREE.ShaderMaterial({
    vertexShader: S.areaVert, fragmentShader: S.areaFrag, defines: { NCELL: NT },
    uniforms: {
      color: { value: col(COLORS.aoi) }, time: uTime, opacity: { value: 1 }, coverage: { value: 0 },
      cellHalf: { value: scenario.aoi.grid_deg / 2 },
      cellA: { value: scenario.aoi.targets.map(([la, lo]) => new THREE.Vector4(la, lo, 0, 0)) },
      cellOn: { value: new Array(NT).fill(0) },
    },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  {
    const pts = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length];
      for (let k = 0; k < 12; k++) pts.push(V(ecef(p[0] + ((q[0] - p[0]) * k) / 12, p[1] + ((q[1] - p[1]) * k) / 12, R * 1.003)));
    });
    lineOf(pts, COLORS.aoi, 0.9);
    // fill: the polygon triangulated in latitude and longitude, each triangle split
    // until it follows the sphere
    const contour = poly.map((p) => new THREE.Vector2(p[1], p[0]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const pos = [], ll = [];
    const emit = (a) => { pos.push(...V(ecef(a[0], a[1], R * 1.002)).toArray()); ll.push(a[0], a[1]); };
    const split = (a, b, c, n) => {
      if (n === 0) { emit(a); emit(b); emit(c); return; }
      const m = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
      const ab = m(a, b), bc = m(b, c), ca = m(c, a);
      split(a, ab, ca, n - 1); split(ab, b, bc, n - 1); split(ca, bc, c, n - 1); split(ab, bc, ca, n - 1);
    };
    for (const [i, j, k] of tris) split(poly[i], poly[j], poly[k], 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('ll', new THREE.Float32BufferAttribute(ll, 2));
    const fill = new THREE.Mesh(g, areaMat);
    fill.renderOrder = 2;
    scene.add(fill);
  }
  // the sample points: dim until the radar sees them, then a glow that fades over hours
  const targets = scenario.aoi.targets.map((p) => V(ecef(p[0], p[1], R * 1.004)));
  const dotTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace;
    return t;
  })();
  const targetColors = new Float32Array(3 * targets.length);
  const targetGeo = new THREE.BufferGeometry().setFromPoints(targets);
  targetGeo.setAttribute('color', new THREE.BufferAttribute(targetColors, 3));
  const targetPts = new THREE.Points(targetGeo, new THREE.PointsMaterial({ size: 0.02, map: dotTex, sizeAttenuation: true, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  targetPts.renderOrder = 4;
  scene.add(targetPts);
  let targetWins = null;
  const indexTargets = () => {
    targetWins = targets.map(() => []);
    for (const c of data.orbit.aoi) targetWins[c[1]].push([c[2], c[3], c[0] - 1]);
    for (const w of targetWins) w.sort((a, b) => a[0] - b[0]);
  };

  // ----------------------------------------------------------- stations
  const orbitR = R + scenario.altitude_km;
  // the antenna's parts (buildDish below): a paraboloid of focal length f and rim radius
  // rim (f/D 0.35), on a pedestal with a yoke, the feed on four struts
  const DISH = { f: 0.42, rim: 0.6 };
  DISH.depth = (DISH.rim * DISH.rim) / (4 * DISH.f);
  const dishMats = {
    dish: new THREE.MeshStandardMaterial({ color: 0xe8edf4, metalness: 0.3, roughness: 0.36, emissive: 0x0d1220, side: THREE.DoubleSide, transparent: true }),
    mount: new THREE.MeshStandardMaterial({ color: 0x9aa5b6, metalness: 0.55, roughness: 0.42, emissive: 0x080b12, transparent: true }),
  };
  const dishParts = {
    dish: new THREE.LatheGeometry(Array.from({ length: 14 }, (_, i) => { const r = (DISH.rim * i) / 13; return new THREE.Vector2(r, (r * r) / (4 * DISH.f)); }), 56),
    rim: new THREE.TorusGeometry(DISH.rim, 0.02, 6, 56).rotateX(Math.PI / 2),
    ped: new THREE.CylinderGeometry(0.1, 0.19, 0.55, 20).translate(0, 0.275, 0),
    head: new THREE.BoxGeometry(0.36, 0.1, 0.28),
    arm: new THREE.BoxGeometry(0.05, 0.34, 0.13),
    feed: new THREE.CylinderGeometry(0.028, 0.05, 0.12, 12),
    strut: new THREE.CylinderGeometry(0.009, 0.009, 1, 5).translate(0, 0.5, 0),
    led: new THREE.SphereGeometry(0.03, 12, 8),
  };
  const stations = scenario.stations.map((s) => {
    const p = V(ecef(s.lat, s.lon, R + s.alt_km));
    const rim = circlePoints(s.lat, s.lon, visibilityAngle(scenario, s), orbitR, 96).map((q) => V(q));
    // the cone from the station to its visibility circle at orbit height
    const pos = [], along = [];
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i], b = rim[(i + 1) % rim.length];
      pos.push(...p.toArray(), ...a.toArray(), ...b.toArray());
      along.push(0, 1, 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
    g.computeVertexNormals();
    const cone = new THREE.Mesh(g, coneMat(COLORS.gsl, 0.35));
    cone.renderOrder = 3;
    scene.add(cone);
    const ring = lineOf(rim, COLORS.gsl, 0.5);
    const mark = glow(COLORS.station, 0.7, 0);
    const halo = glow(COLORS.gsl, 0.0, 1);
    mark.material.depthTest = false; halo.material.depthTest = false;
    return { ...s, p, cone, ring, mark, halo, dish: buildDish(p) };
  });

  // ------------------------------------------------------------ the antennas
  // The 13 m dish of each station on an azimuth-elevation mount, drawn far larger than
  // to scale. It follows the highest satellite in view (snap.track), turns to where the
  // next pass will rise once it is less than 25 minutes away (snap.aos), and otherwise
  // rests pointing at the zenith. A light on the feed: green tracking, amber waiting
  // for a pass or searching, red when the station is down.
  // Model frame: y up from the ground, x east, z south; the dish looks along its +y.
  function buildDish(p) {
    const add = (parent, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.renderOrder = 2; parent.add(m); return m; };
    const base = new THREE.Group(), az = new THREE.Group(), el = new THREE.Group();
    add(base, dishParts.ped, dishMats.mount);
    az.position.y = 0.55; base.add(az);
    add(az, dishParts.head, dishMats.mount, 0, 0.05, 0);
    add(az, dishParts.arm, dishMats.mount, 0.2, 0.22, 0); add(az, dishParts.arm, dishMats.mount, -0.2, 0.22, 0);
    el.position.y = 0.36; az.add(el);
    add(el, dishParts.dish, dishMats.dish, 0, -0.06, 0);
    add(el, dishParts.rim, dishMats.mount, 0, -0.06 + DISH.depth, 0);
    const feedY = -0.06 + DISH.f;
    const feed = add(el, dishParts.feed, dishMats.mount, 0, feedY, 0);
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = new THREE.Vector3(x * DISH.rim * 0.96, -0.06 + DISH.depth, z * DISH.rim * 0.96), b = new THREE.Vector3(0, feedY, 0);
      const s = add(el, dishParts.strut, dishMats.mount);
      s.position.copy(a); s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); s.scale.y = a.distanceTo(b);
    }
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true });
    const led = add(el, dishParts.led, ledMat, 0, feedY + 0.08, 0);
    const ledGlow = glow(COLORS.gsl, 0.8, 0);
    // the station's local frame: x east, y up, z south
    const up = p.clone().normalize(), east = new THREE.Vector3(0, 1, 0).cross(up).normalize(), south = new THREE.Vector3().crossVectors(east, up);
    base.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, up, south));
    base.position.copy(p);
    scene.add(base);
    return { base, az, el, feed, led, ledMat, ledGlow, a: 0, e: Math.PI / 2, feedW: p.clone(), ledW: p.clone(), state: 'stow' };
  }

  // ------------------------------------------------------ the spacecraft
  // Bus with gold foil, two solar wings, and the long SAR antenna under it.
  // Model frame: x along the velocity, y away from the Earth, z across the track.
  const panelTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 32;
    const x = c.getContext('2d');
    x.fillStyle = '#0d1f4a'; x.fillRect(0, 0, 128, 32);
    x.strokeStyle = '#4a6fb5'; x.lineWidth = 1;
    for (let i = 0; i <= 128; i += 8) { x.beginPath(); x.moveTo(i + 0.5, 0); x.lineTo(i + 0.5, 32); x.stroke(); }
    for (let j = 0; j <= 32; j += 8) { x.beginPath(); x.moveTo(0, j + 0.5); x.lineTo(128, j + 0.5); x.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4;
    return t;
  })();
  const matBus = new THREE.MeshStandardMaterial({ color: 0xd8ad55, metalness: 0.35, roughness: 0.38, emissive: 0x1b1408 });
  const matPanel = new THREE.MeshStandardMaterial({ color: 0xffffff, map: panelTex, metalness: 0.4, roughness: 0.3, emissive: 0x050a18 });
  const matSar = new THREE.MeshStandardMaterial({ color: 0xe8edf5, metalness: 0.1, roughness: 0.55, emissive: 0x0d1118 });
  const matDead = new THREE.MeshStandardMaterial({ color: 0x55595f, metalness: 0, roughness: 0.9, emissive: 0x110606 });
  const busGeo = new THREE.BoxGeometry(1.0, 1.0, 1.0);
  const wingGeo = new THREE.BoxGeometry(1.1, 0.06, 2.3);
  const sarGeo = new THREE.BoxGeometry(3.4, 0.12, 0.7);
  const strutGeo = new THREE.BoxGeometry(0.12, 0.12, 0.5);
  const buildSat = () => {
    const g = new THREE.Group();
    const parts = [];
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); parts.push([m, mat]); return m; };
    add(busGeo, matBus, 0, 0, 0);
    add(wingGeo, matPanel, 0, 0.1, 1.75); add(wingGeo, matPanel, 0, 0.1, -1.75);
    add(strutGeo, matSar, 0, 0.1, 0.6); add(strutGeo, matSar, 0, 0.1, -0.6);
    add(sarGeo, matSar, 0, -0.62, 0);
    scene.add(g);
    return { g, parts };
  };
  const sats = scenario.sats.map((s) => {
    const model = buildSat();
    const halo = glow('#ffffff', 0.5);
    const ring = glow(COLORS.bundle, 0, 1);
    const n = 61, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * n), 3));
    const cl = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const past = i <= 15;                                     // 30 min behind, 92 min ahead
      const a = past ? 0.08 + 0.5 * (i / 15) ** 1.6 : 0.22 * (1 - (i - 15) / 46) + 0.02;
      cl.set([0.62 * a, 0.78 * a, 1.0 * a], 3 * i);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
    const trail = new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    trail.frustumCulled = false; trail.renderOrder = 3;
    scene.add(trail);
    // the radar beam: a cone from the satellite to its footprint
    const cg = new THREE.ConeGeometry(1, 1, 40, 1, true);
    cg.translate(0, -0.5, 0); cg.rotateX(Math.PI / 2);                // apex at the origin, rim at z = 1
    const along = new Float32Array(cg.attributes.position.count);
    for (let i = 0; i < along.length; i++) along[i] = cg.attributes.position.getZ(i);
    cg.setAttribute('along', new THREE.BufferAttribute(along, 1));
    const radar = new THREE.Mesh(cg, coneMat(COLORS.sar, 0.9));
    radar.material.uniforms.scan.value = 1;
    radar.renderOrder = 4; radar.visible = false;
    scene.add(radar);
    return { ...s, model, halo, ring, trail, radar, p: new THREE.Vector3(), q: new THREE.Quaternion() };
  });

  // ---------------------------------------------------------------- beams
  const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
  const beams = [];
  let beamN = 0;
  const flows = [];     // the beams that carry pulses this frame, for the sound (audio.js)
  const upY = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const beam = (a, b, color, width, o = {}) => {
    let m = beams[beamN];
    if (!m) {
      m = beams[beamN] = new THREE.Mesh(beamGeo, new THREE.ShaderMaterial({
        vertexShader: S.beamVert, fragmentShader: S.beamFrag,
        uniforms: { color: { value: new THREE.Color() }, time: uTime, len: { value: 1 }, speed: { value: 1 }, opacity: { value: 1 }, dash: { value: 0 } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      m.renderOrder = 5;
      scene.add(m);
    }
    beamN++;
    m.visible = true;
    const u = m.material.uniforms;
    u.color.value.set(color);
    u.opacity.value = o.opacity ?? 1;
    u.speed.value = reduced ? 0 : (o.speed ?? 1.4);
    u.dash.value = o.dash ? 1 : 0;
    tmp.subVectors(b, a);
    const len = tmp.length();
    u.len.value = len;
    m.position.copy(a).addScaledVector(tmp, 0.5);
    m.quaternion.setFromUnitVectors(upY, tmp.normalize());
    m.scale.set(width, len, width);
    if (o.key && (o.speed ?? 1.4) > 0) flows.push({ key: o.key, kind: o.kind, speed: o.speed ?? 1.4, len, end: b });   // (also with reduced motion)
  };

  // ------------------------------------------------ bundle, bursts, battery
  const bundle = glow(COLORS.bundle, 1, 0);
  const bundleRing = glow(COLORS.bundle, 1, 1);
  const burst = glow(COLORS.bad, 0, 1);
  let burstT = -1;
  const batt = new THREE.Mesh(glowGeo, new THREE.ShaderMaterial({
    vertexShader: S.glowVert, fragmentShader: S.ringFrag,
    uniforms: { color: { value: col(COLORS.gsl) }, value: { value: 0.5 }, opacity: { value: 1 } },
    transparent: true, depthWrite: false,
  }));
  batt.renderOrder = 7; batt.visible = false;
  scene.add(batt);

  // -------------------------------------------------------------- labels
  const labels = createLabels(labelHost, scenario, (kind, i, el) => api.onPick && api.onPick(kind, i, el));
  const aoiCentre = V(ecef(-38.5, -46.7, R * 1.003));

  // ---------------------------------------------------------- the camera
  const cam = { lat: -40, lon: -58, dist: 3.4 };
  const drift = { since: performance.now(), amp: 0 };
  let flight = null;
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const dirOf = (lat, lon) => { const p = ecef(lat, lon, 1); return new THREE.Vector3(p[0], p[2], -p[1]); };
  const latLonOf = (v) => [Math.asin(Math.max(-1, Math.min(1, v.y))) / D2R, Math.atan2(-v.z, v.x) / D2R];
  const touch = () => { drift.since = performance.now(); };
  const placeCamera = (now) => {
    if (flight) {
      const k = ease(Math.min(1, (now - flight.t0) / flight.ms));
      const d = flight.a.clone().lerp(flight.b, k);
      if (d.lengthSq() < 1e-6) d.copy(flight.b);
      // a slerp through the normalised lerp, plus an arc out and back for long hops
      d.normalize();
      const [la, lo] = latLonOf(d);
      cam.lat = la; cam.lon = lo;
      cam.dist = Math.exp(Math.log(flight.d0) + (Math.log(flight.d1) - Math.log(flight.d0)) * k) * (1 + flight.arc * Math.sin(Math.PI * k));
      if (k >= 1) { flight = null; touch(); }
      api.dirty = true;
    }
    // idle drift: a slow sway after 8 s without input
    let dLon = 0, dLat = 0;
    if (!reduced && !flight && api.idle) {
      const idle = (now - drift.since) / 1000;
      drift.amp += ((idle > 8 ? 1 : 0) - drift.amp) * 0.02;
      const w = (now / 1000) * ((2 * Math.PI) / 46);
      dLon = drift.amp * 5 * Math.sin(w); dLat = drift.amp * 1.6 * Math.sin(w * 0.5);
    }
    const p = ecef(Math.max(-85, Math.min(85, cam.lat + dLat)), cam.lon + dLon, cam.dist);
    camera.position.set(p[0], p[2], -p[1]);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
  };

  const pointers = new Map();
  let pinch = 0;
  const el = renderer.domElement;
  el.style.touchAction = 'none';
  el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; flight = null; touch(); });
  el.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 1) {
      const k = (0.2 * (cam.dist - 1)) / 2.5;
      cam.lon -= (e.clientX - prev[0]) * k;
      cam.lat = Math.max(-85, Math.min(85, cam.lat + (e.clientY - prev[1]) * k));
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) cam.dist = Math.max(1.2, Math.min(12, (cam.dist * pinch) / d));
      pinch = d;
    }
    touch();
    api.dirty = true;
  });
  const drop = (e) => { pointers.delete(e.pointerId); pinch = 0; };
  el.addEventListener('pointerup', drop);
  el.addEventListener('pointercancel', drop);
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    flight = null;
    cam.dist = Math.max(1.2, Math.min(12, cam.dist * Math.exp(e.deltaY * 0.0012)));
    touch();
    api.dirty = true;
  }, { passive: false });

  // Is a point hidden behind the globe, seen from the camera?
  const hidden = (p) => {
    const d = tmp2.subVectors(p, camera.position), len = d.length();
    d.divideScalar(len);
    const tca = -camera.position.dot(d);
    if (tca < 0 || tca > len) return false;
    return camera.position.lengthSq() - tca * tca < 0.995;
  };
  const proj = new THREE.Vector3();
  let W = 1, H = 1;
  const toScreen = (p) => {
    proj.copy(p).project(camera);
    if (hidden(p) || proj.z > 1 || Math.abs(proj.x) > 1.05 || Math.abs(proj.y) > 1.05) return null;
    return [((proj.x + 1) / 2) * W, ((1 - proj.y) / 2) * H];
  };
  const locate = (at) => {
    if (!at) return null;
    if (at.sat != null) return toScreen(sats[at.sat].p);
    if (at.station != null) return toScreen(stations[at.station].p);
    if (at.ll) return toScreen(V(ecef(at.ll[0], at.ll[1], R * 1.01)));
    if (at.node != null) return toScreen(nodePos(at.node));
    return null;
  };
  const nodePos = (n) => (n < 3 ? sats[n].p : stations[n - 3].p);

  // ---------------------------------------------------------- bloom
  let composer = null, bloomPass = null, flarePass = null;
  const setupComposer = () => {
    if (composer) { composer.dispose(); composer = null; }
    flarePass = null;
    if (!Q.bloom) return;
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.40, 0.42, 0.82);
    composer.addPass(bloomPass);
    flarePass = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, sunUv: { value: new THREE.Vector2() }, aspect: { value: 1 }, amount: { value: 0 }, burst: { value: 0 } },
      vertexShader: S.flareVert, fragmentShader: S.flareFrag,
    });
    flarePass.enabled = false;
    composer.addPass(flarePass);
    composer.addPass(new OutputPass());
  };
  // The flare's strength: the Sun on screen and clear of the Earth (its angular distance
  // from the Earth's centre against the Earth's angular radius, seen from the camera),
  // with a burst in the moment it clears the limb.
  const sunScreen = new THREE.Vector3(), camDir = new THREE.Vector3();
  const updateFlare = () => {
    if (!flarePass) return;
    const C = camera.position, dist = C.length();
    camera.getWorldDirection(camDir);
    const ahead = sunDir.dot(camDir);
    sunScreen.copy(C).addScaledVector(sunDir, 50).project(camera);
    const sep = Math.acos(Math.max(-1, Math.min(1, -sunDir.dot(C) / dist))), limb = Math.asin(Math.min(1, 1.004 / dist));
    const edge = Math.min(1 - Math.abs(sunScreen.x), 1 - Math.abs(sunScreen.y));
    const onScreen = ahead > 0 ? Math.max(0, Math.min(1, (edge + 0.08) / 0.2)) : 0;
    const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const amount = 0.85 * smooth(limb + 0.002, limb + 0.03, sep) * onScreen;
    const burst = 1.1 * Math.exp(-(((sep - limb - 0.006) / 0.008) ** 2)) * onScreen;
    const U = flarePass.uniforms;
    U.sunUv.value.set((sunScreen.x + 1) / 2, (sunScreen.y + 1) / 2);
    U.aspect.value = W / Math.max(H, 1);
    U.amount.value = amount; U.burst.value = burst;
    flarePass.enabled = amount + burst > 0.002;
  };

  // ------------------------------------------------------------- frames
  const frameMs = [];
  let lastFrame = 0, slowSince = 0;
  const sizeAll = () => {
    W = host.clientWidth || window.innerWidth; H = host.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, Q.dpr);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    el.style.width = `${W}px`; el.style.height = `${H}px`;
    camera.aspect = W / Math.max(H, 1);
    camera.fov = camera.aspect < 0.9 ? 46 : 34;
    const cx = insets.left + (W - insets.left - insets.right) / 2, cy = insets.top + (H - insets.top - insets.bottom) / 2;
    camera.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H);
    camera.updateProjectionMatrix();
    stars.material.uniforms.pxScale.value = dpr;
    if (composer) {
      composer.setPixelRatio(dpr);
      composer.setSize(W, H);
      bloomPass.resolution.set(W * Q.bloom, H * Q.bloom);
    }
    api.dirty = true;
  };

  const api = {
    dirty: true, kind: 'webgl', camera: cam, labels, idle: true, texturesLoaded: 0,
    get tier() { return tier; },
    onPick: null,
    resize: sizeAll,
    setInsets(o) { Object.assign(insets, o); sizeAll(); },
    setTier(name) {
      if (!TIERS[name] || name === tier) return;
      tier = name; Q = TIERS[name];
      clouds.visible = Q.cloudShell; earthMat.uniforms.cloudsInline.value = Q.cloudShell ? 0 : 1;
      setupComposer(); sizeAll();
    },
    lookAt(lat, lon, dist) { flight = null; cam.lat = lat; cam.lon = lon; if (dist) cam.dist = dist; touch(); api.dirty = true; },
    flyTo(lat, lon, dist, ms = 1600, arc = 0) {
      if (reduced || ms <= 0) { api.lookAt(lat, lon, dist); return; }
      flight = { a: dirOf(cam.lat, cam.lon), b: dirOf(lat, lon), d0: cam.dist, d1: dist || cam.dist, t0: performance.now(), ms, arc };
      touch();
    },
    get flying() { return Boolean(flight); },
    screenOf(kind, i) { return kind === 'sat' ? toScreen(sats[i].p) : kind === 'station' ? toScreen(stations[i].p) : null; },
    subSatellite(i) { return latLonOf(sats[i].p.clone().normalize()); },
    frameStats() {
      const a = [...frameMs].sort((x, y) => x - y);
      return { n: a.length, mean: a.reduce((s, x) => s + x, 0) / Math.max(1, a.length), p95: a[Math.floor(a.length * 0.95)] || 0 };
    },
    retarget() { indexTargets(); },
    // the antennas' state and pointing (deg), and the flare's strength: for the browser test
    get dishes() { return stations.map((s) => ({ state: s.dish.state, az: (((s.dish.a / D2R) % 360) + 360) % 360, el: s.dish.e / D2R })); },
    get flare() { return flarePass ? { on: flarePass.enabled, amount: flarePass.uniforms.amount.value, burst: flarePass.uniforms.burst.value } : null; },
    // the pulsing beams of the last frame, with the screen position (0..1) of their far end
    get flows() { return flows.map((f) => { const p = toScreen(f.end); return { key: f.key, kind: f.kind, speed: f.speed, len: f.len, x: p ? p[0] / W : 0.5 }; }); },

    render(snap, view = {}, now = performance.now()) {
      const dtS = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0.016;
      if (lastFrame) {
        const dt = now - lastFrame;
        frameMs.push(dt); if (frameMs.length > 240) frameMs.shift();
        // step down a tier when frames stay slow for 3 s (never while hidden)
        if (opts.autoTier && dt < 200) {
          const m = frameMs.slice(-60).reduce((s, x) => s + x, 0) / Math.min(60, frameMs.length);
          if (m > 30 && frameMs.length > 90) { if (!slowSince) slowSince = now; else if (now - slowSince > 3000) { slowSince = 0; frameMs.length = 0; api.setTier(tier === 'high' ? 'medium' : 'low'); } } else slowSince = 0;
        }
      }
      lastFrame = now;
      uTime.value = now / 1000;
      if (!targetWins) indexTargets();
      placeCamera(now);
      const k = cam.dist;                              // keeps markers a steady size on screen
      sunDir.set(snap.sun[0], snap.sun[2], -snap.sun[1]);
      sun.position.copy(sunDir).multiplyScalar(10);
      stars.rotation.y = -gmst(snap.t);
      placeMoon(snap.t);
      clouds.rotation.y = reduced ? 0 : (now / 1000) * 0.0012;

      // the haze round the Earth: its centre and radius on screen
      {
        proj.set(0, 0, 0).project(camera);
        const dpr = renderer.getPixelRatio();
        const ang = Math.asin(Math.min(1, 1 / camera.position.length()));
        const rpx = (Math.tan(ang) / Math.tan((camera.fov * D2R) / 2)) * (H / 2);
        skyMat.uniforms.earthPx.value.set(((proj.x + 1) / 2) * W * dpr, ((proj.y + 1) / 2) * H * dpr, rpx * dpr);
      }

      const orbit = data.orbit;
      const flash = view.flash || null, flashOn = flash && Math.sin(now / 110) > -0.2;
      const failed = view.failed || null;
      const satFlash = (i) => flash && [0, 1, 2, 3].some((j) => flash.has(4 * i + j));
      snap.sats.forEach((s, i) => {
        const o = sats[i];
        V(s.pos, o.p);
        // attitude: x along the velocity, y away from the Earth
        const ahead = V(satPosition(scenario, orbit, o.id, Math.min(snap.t + 20, scenario.duration_s - 1)));
        const up = o.p.clone().normalize();
        const fwd = ahead.sub(o.p); fwd.addScaledVector(up, -fwd.dot(up)).normalize();
        const side = new THREE.Vector3().crossVectors(fwd, up);
        o.q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(fwd, up, side));
        const size = 0.0021 * k * (view.focusSat === i ? 1.35 : 1);
        o.model.g.position.copy(o.p);
        o.model.g.quaternion.copy(o.q);
        o.model.g.scale.setScalar(size);
        const dead = s.dead;
        for (const [m, mat] of o.model.parts) m.material = dead ? matDead : mat;
        const partial = !dead && failed && [1, 2, 3].some((j) => failed.has(4 * i + j));
        o.halo.position.copy(o.p); o.halo.quaternion.copy(camera.quaternion);
        o.halo.scale.setScalar(size * (satFlash(i) ? 12 : 6.5));
        o.halo.material.uniforms.color.value.set(satFlash(i) ? COLORS.bad : dead ? '#5a2a2a' : partial ? COLORS.sar : s.sunlit ? '#cfe2ff' : '#5d7196');
        o.halo.material.uniforms.opacity.value = satFlash(i) ? (flashOn ? 1 : 0.25) : dead ? 0.35 : s.sunlit ? 0.55 : 0.3;
        const sel = view.selected && view.selected.kind === 'sat' && view.selected.i === i;
        o.ring.visible = sel || view.focusSat === i;
        if (o.ring.visible) {
          o.ring.position.copy(o.p); o.ring.quaternion.copy(camera.quaternion);
          o.ring.scale.setScalar(size * 13 * (1 + 0.06 * Math.sin(now / 260)));
          o.ring.material.uniforms.opacity.value = 0.85;
          o.ring.material.uniforms.color.value.set(sel ? '#ffffff' : COLORS.bundle);
        }
        o.label.classList.toggle('dead', dead);
        o.label.classList.toggle('focus', view.focusSat === i);
        const arr = o.trail.geometry.attributes.position.array;
        for (let j = 0; j < 61; j++) {
          const tt = Math.max(0, Math.min(scenario.duration_s, snap.t + (j - 15) * 120));
          const p = satPosition(scenario, orbit, o.id, tt);
          arr[3 * j] = p[0] / R; arr[3 * j + 1] = p[2] / R; arr[3 * j + 2] = -p[1] / R;
        }
        o.trail.geometry.attributes.position.needsUpdate = true;
        const lp = toScreen(o.p);
        labels.place(o.label, lp ? lp[0] + LABEL_OFFSETS[i][0] : 0, lp ? lp[1] + LABEL_OFFSETS[i][1] : 0, Boolean(lp));
      });

      stations.forEach((s, g) => {
        const inView = snap.gsl.some((c) => c.station === g);
        const tracking = view.tracking ? view.tracking[g] : false;
        const down = snap.stationDown[g];
        const fl = flash && flash.has(12 + g);
        const c = fl || down ? COLORS.bad : tracking ? COLORS.bundle : COLORS.gsl;
        const live = inView && !view.hideContacts;
        s.cone.material.uniforms.color.value.set(c);
        s.cone.material.uniforms.opacity.value = fl ? (flashOn ? 0.9 : 0.2) : down ? 0.25 : tracking ? (inView ? 0.5 : 0.3 + 0.1 * Math.sin(now / 180)) : live ? 0.6 : view.cones === false ? 0 : 0.16;
        s.cone.material.uniforms.scan.value = tracking && !reduced ? 1 : 0;
        s.ring.material.color.set(c);
        s.ring.material.opacity = tracking || live ? 0.9 : 0.3;
        const sz = 0.008 * k;
        s.mark.visible = s.halo.visible = !hidden(s.p);
        s.mark.position.copy(s.p); s.mark.quaternion.copy(camera.quaternion); s.mark.scale.setScalar(sz * 0.8);   // small: the antenna marks the station
        // the antenna: what it points at, then a smooth slew there (fast while tracking)
        {
          const d = s.dish, tr = snap.track ? snap.track[g] : null, next = snap.aos ? snap.aos[g] : null;
          let target = null, state = 'stow';
          if (down) state = 'down';
          else if (view.hideContacts) { if (tracking) { if (tr) { target = tr; state = 'track'; } else state = 'search'; } }
          else if (tr) { target = tr; state = 'track'; }
          else if (next && next.t - snap.t < 1500) { target = next; state = 'ready'; }
          let tA = d.a, tE = Math.PI / 2;
          if (target) { tA = target.az * D2R; tE = Math.max(0, target.el) * D2R; }
          else if (state === 'search') { tA = d.a + (reduced ? 0 : 0.8 * dtS); tE = 72 * D2R; }
          const tau = reduced ? 0 : state === 'track' ? 0.16 : state === 'search' ? 0.05 : 0.9;
          const f = tau ? 1 - Math.exp(-dtS / tau) : 1;
          const dA = ((((tA - d.a) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
          d.a += dA * f; d.e += (tE - d.e) * f;
          d.az.rotation.y = -d.a; d.el.rotation.x = -(Math.PI / 2 - d.e);
          d.base.scale.setScalar(0.0092 * k);
          d.base.updateMatrixWorld(true);
          d.feed.getWorldPosition(d.feedW); d.led.getWorldPosition(d.ledW);
          d.state = state;
          const blink = reduced || state === 'stow' ? 1 : state === 'track' ? 0.85 + 0.15 * Math.sin(now / 240) : (Math.sin(now / (state === 'search' ? 90 : 380)) > 0 ? 1 : 0.25);
          const lc = state === 'track' ? COLORS.gsl : state === 'down' ? COLORS.bad : state === 'stow' ? '#5d6f8f' : COLORS.bundle;
          d.ledMat.color.set(lc).multiplyScalar(state === 'stow' ? 1 : 1.8);
          d.ledGlow.visible = state !== 'stow' && !hidden(d.ledW);
          d.ledGlow.position.copy(d.ledW); d.ledGlow.quaternion.copy(camera.quaternion); d.ledGlow.scale.setScalar(0.007 * k);
          d.ledGlow.material.uniforms.color.value.set(lc); d.ledGlow.material.uniforms.opacity.value = 0.85 * blink;
        }
        s.mark.material.uniforms.color.value.set(down ? COLORS.bad : COLORS.station);
        s.halo.position.copy(s.p); s.halo.quaternion.copy(camera.quaternion);
        s.halo.scale.setScalar(sz * (4 + (reduced ? 0 : 0.5 * Math.sin(now / 300))));
        s.halo.material.uniforms.color.value.set(c);
        s.halo.material.uniforms.opacity.value = tracking || live || down || fl ? 0.9 : 0.35;
        s.label.classList.toggle('dead', down);
        s.label.classList.toggle('on', Boolean(tracking));
        const lp = toScreen(s.p);
        labels.place(s.label, lp ? lp[0] + 12 : 0, lp ? lp[1] - 10 : 0, Boolean(lp));
      });
      const ap = toScreen(aoiCentre);
      labels.place(labels.aoi, ap ? ap[0] + 10 : 0, ap ? ap[1] - 8 : 0, Boolean(ap) && view.aoiLabel !== false);
      // the area's label steps back when a satellite flies over it
      if (ap) {
        const near = sats.some((o) => { const q = toScreen(o.p); return q && Math.abs(q[0] - ap[0] - 40) < 70 && Math.abs(q[1] - ap[1]) < 26; });
        const op = near ? '0.15' : '';
        if (labels.aoi.style.opacity !== op) labels.aoi.style.opacity = op;
      }

      // the fishing area's points: seen now, seen earlier today, never; with coverage on,
      // the tiles carry the count of the day's looks and the points step back
      const seen = new Set(snap.sar.map((c) => c.target));
      const cov = Boolean(view.coverage);
      areaMat.uniforms.coverage.value = cov ? 1 : 0;
      const cellA = areaMat.uniforms.cellA.value, cellOn = areaMat.uniforms.cellOn.value;
      for (let i = 0; i < targets.length; i++) {
        let age = Infinity, n = 0;
        for (const w of targetWins[i]) { if (w[0] > snap.t) break; n++; age = Math.max(0, snap.t - w[1]); }
        const f = seen.has(i) ? 1 : cov ? 0.14 : Number.isFinite(age) ? 0.25 + 0.55 * Math.exp(-age / 9000) : 0.18;
        const c = seen.has(i) ? [1.2, 1.0, 0.6] : [1.0 * f, 0.55 * f, 0.2 * f];
        targetColors.set(c, 3 * i);
        cellA[i].z = n; cellA[i].w = Number.isFinite(age) ? Math.exp(-age / 5400) : 0; cellOn[i] = seen.has(i) ? 1 : 0;
      }
      targetGeo.attributes.color.needsUpdate = true;
      targetPts.material.size = 0.0075 * k;

      // ---- links
      beamN = 0;
      flows.length = 0;
      const w = 0.0017 * k;
      const en = view.energy;
      const shown = (c) => !view.hideContacts || (view.tracking && view.tracking[c.station]);
      // a ground link ends at the feed of the antenna that tracks it, else at the station
      const gEnd = (c) => { const d = stations[c.station].dish, tr = snap.track && snap.track[c.station]; return d.state === 'track' && tr && tr.sat === c.sat ? d.feedW : stations[c.station].p; };
      for (const c of snap.gsl) {
        if (!shown(c)) continue;
        if (en && c.sat === en.sat && en.task.gsl !== c.station) { beam(sats[c.sat].p, gEnd(c), COLORS.gsl, w * 0.6, { opacity: 0.25, speed: 0 }); continue; }
        const tracked = view.tracking && view.tracking[c.station];
        beam(sats[c.sat].p, gEnd(c), tracked ? COLORS.bundle : COLORS.gsl, w * (tracked ? 1.3 : 1), { speed: 1.6, key: `g${c.sat}-${c.station}`, kind: 'gsl' });
      }
      for (const c of snap.isl) {
        const idle = en && (c.a === en.sat || c.b === en.sat) && !en.task.isl;
        beam(sats[c.a].p, sats[c.b].p, COLORS.isl, w * 0.8, idle ? { opacity: 0.25, speed: 0 } : { speed: 1.1, key: `i${c.a}-${c.b}`, kind: 'isl' });
      }
      if (view.hop) {
        const anim = view.bundleAnim;
        beam(nodePos(view.hop[0]), nodePos(view.hop[1]), anim && anim.lost && anim.k > 0.5 ? COLORS.bad : COLORS.bundle, w * 2.0, { speed: 2.4, dash: anim && anim.lost && anim.k > 0.5, key: 'hop', kind: 'hop' });
      }
      for (let i = beamN; i < beams.length; i++) beams[i].visible = false;

      // ---- radar beams
      const bySat = [[], [], []];
      for (const c of snap.sar) bySat[c.sat].push(c.target);
      sats.forEach((o, i) => {
        const list = bySat[i];
        const on = list.length && (!en || en.sat !== i || en.task.sar);
        o.radar.visible = Boolean(on);
        if (!on) return;
        const ctr = new THREE.Vector3();
        for (const tI of list) ctr.add(targets[tI]);
        ctr.normalize().multiplyScalar(1.003);
        let rad = 0.012;
        for (const tI of list) rad = Math.max(rad, targets[tI].distanceTo(ctr) + 0.006);
        const dir = tmp.subVectors(ctr, o.p), len = dir.length();
        o.radar.position.copy(o.p);
        o.radar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
        o.radar.scale.set(rad, rad, len);
      });

      // ---- the bundle
      const anim = view.bundleAnim;
      let bpos = null;
      if (anim) {
        const a = nodePos(anim.from), b = nodePos(anim.to);
        const kk = anim.lost ? Math.min(anim.k, 0.5) : anim.k;
        bpos = a.clone().lerp(b, ease(kk));
        if (anim.lost && anim.k > 0.5) {
          if (burstT < 0) burstT = now;
          bpos = null;
        }
      } else if (view.bundleNode != null) bpos = nodePos(view.bundleNode).clone();
      if (!anim || !anim.lost) burstT = -1;
      bundle.visible = bundleRing.visible = Boolean(bpos);
      if (bpos) {
        const pulse = 1 + (reduced ? 0 : 0.18 * Math.sin(now / 160));
        bundle.position.copy(bpos); bundle.quaternion.copy(camera.quaternion); bundle.scale.setScalar(0.03 * k * pulse);
        bundleRing.position.copy(bpos); bundleRing.quaternion.copy(camera.quaternion); bundleRing.scale.setScalar(0.042 * k * pulse);
      }
      burst.visible = burstT > 0;
      if (burst.visible && anim) {
        const age = (now - burstT) / 900;
        const a = nodePos(anim.from), b = nodePos(anim.to);
        burst.position.copy(a).lerp(b, 0.5); burst.quaternion.copy(camera.quaternion);
        burst.scale.setScalar(0.02 * k * (1 + 5 * Math.min(age, 1.5)));
        burst.material.uniforms.opacity.value = Math.max(0, 1 - age);
      }

      // ---- the battery ring
      batt.visible = Boolean(en && en.soc != null);
      if (batt.visible) {
        const o = sats[en.sat];
        batt.position.copy(o.p); batt.quaternion.copy(camera.quaternion);
        batt.scale.setScalar(0.0021 * k * 13);
        batt.material.uniforms.value.value = Math.max(0, Math.min(1, en.soc));
        batt.material.uniforms.color.value.set(en.socColor || COLORS.gsl);
      }

      labels.tags(view.tags, locate);

      updateFlare();
      if (composer) composer.render(); else renderer.render(scene, camera);
    },
  };
  sats.forEach((s, i) => { s.label = labels.sats[i]; });
  stations.forEach((s, i) => { s.label = labels.stations[i]; });
  setupComposer();
  sizeAll();
  return api;
}
