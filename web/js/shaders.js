// GLSL of the scene, after the Earth of the visuals project (talks/delta-show/globe)
// and the sky of Light Minutes. Colour management is off (scene.js): every colour is
// written as a display value; the Earth is lit in linear light and encoded at the end.

// ------------------------------------------------------------------ Earth
// Day albedo lit by the Sun, a warm band at the terminator, sun glint on the
// oceans, cloud shadows, city lights behind the terminator, a soft blue limb.
// The cloud layer itself is a second shell (cloudFrag), except at the low tier.
export const earthVert = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;
void main() {
  vUv = uv;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const earthFrag = /* glsl */ `
uniform sampler2D dayTex;
uniform sampler2D nightTex;
uniform sampler2D cloudTex;
uniform vec3 sunDir;
uniform float cloudsInline;   // 1: draw the clouds here (no cloud shell)
uniform float exposure;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;

vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
vec3 enc(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }

void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float mu = dot(N, sunDir);

  vec3 daySrgb = texture2D(dayTex, vUv).rgb;
  vec3 day = lin(daySrgb);
  // oceans: dark and blue in the Blue Marble
  float lum = dot(daySrgb, vec3(0.299, 0.587, 0.114));
  float water = smoothstep(0.015, 0.07, daySrgb.b - daySrgb.r) * (1.0 - smoothstep(0.22, 0.4, lum));

  float cl = smoothstep(0.08, 0.95, texture2D(cloudTex, vUv).r);
  // cloud shadow: the cloud map a little towards the Sun
  vec3 east = normalize(vec3(-N.z, 0.0, N.x) + 1e-5);
  vec3 north = cross(N, east);
  vec2 toSun = vec2(dot(sunDir, east), -dot(sunDir, north));
  float sh = smoothstep(0.1, 0.95, texture2D(cloudTex, vUv + toSun * 0.0016).r);

  vec3 alb = cloudsInline > 0.5 ? mix(day, vec3(0.66, 0.69, 0.74), cl * 0.85) : day * (1.0 - 0.45 * sh);
  // snow and ice: hold the brightest surfaces back so the poles do not blow out
  alb *= 1.0 - 0.32 * smoothstep(0.5, 0.9, lum);

  float lit = smoothstep(-0.05, 0.14, mu) * max(mu + 0.05, 0.0) / 1.05;
  // a warm band along the terminator, where sunlight crosses the most air
  vec3 sunCol = mix(vec3(1.0, 0.55, 0.28), vec3(1.0), smoothstep(0.0, 0.32, mu));
  vec3 col = alb * lit * 1.8 * sunCol;

  // sun glint on the water
  vec3 H = normalize(sunDir + V);
  float nh = max(dot(N, H), 0.0);
  float glint = (pow(nh, 220.0) * 0.55 + pow(nh, 30.0) * 0.05) * water * (1.0 - cl) * smoothstep(0.0, 0.12, mu);
  col += vec3(1.0, 0.92, 0.80) * glint;

  // city lights on the night side
  float night = 1.0 - smoothstep(-0.30, -0.02, mu);
  vec3 lights = pow(lin(texture2D(nightTex, vUv).rgb), vec3(1.5));
  col += lights * vec3(1.0, 0.60, 0.29) * 2.6 * (1.0 - 0.75 * cl) * night;

  // a faint navy ambient keeps the coastlines on the night side
  col += (day * 0.45 + vec3(0.9) * cl * 0.04 + vec3(0.004, 0.008, 0.018)) * vec3(0.25, 0.38, 0.75) * 0.12 * (1.0 - 0.75 * lit);

  // blue scattering towards the limb, on the sunlit side
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col += vec3(0.12, 0.32, 0.85) * fres * smoothstep(-0.15, 0.5, mu) * 0.6;

  col *= exposure;
  col = col / (1.0 + 0.55 * col);
  gl_FragColor = vec4(enc(col), 1.0);
}`;

// ------------------------------------------------------------- cloud shell
export const cloudFrag = /* glsl */ `
uniform sampler2D cloudTex;
uniform vec3 sunDir;
uniform float exposure;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec3 N = normalize(vN);
  float mu = dot(N, sunDir);
  float cl = smoothstep(0.08, 0.95, texture2D(cloudTex, vUv).r);
  float lit = smoothstep(-0.06, 0.16, mu) * (0.35 + 0.65 * max(mu, 0.0));
  vec3 sunCol = mix(vec3(1.0, 0.62, 0.40), vec3(1.0), smoothstep(0.0, 0.3, mu));
  vec3 c = vec3(0.80, 0.82, 0.86) * sunCol * lit * exposure + vec3(0.03, 0.045, 0.08);
  float a = cl * mix(0.10, 0.88, smoothstep(-0.12, 0.08, mu));
  gl_FragColor = vec4(c, a);
}`;

// ------------------------------------------------------------- atmosphere
// A glow that peaks just above the limb and decays outward, blue on the day side
// and orange at the terminator; its brightness follows the ray's closest approach
// to the Earth's centre, so the shell's own edge never shows.
export const atmoVert = /* glsl */ `
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const atmoFrag = /* glsl */ `
uniform vec3 sunDir;
uniform float strength;
varying vec3 vW;
void main() {
  vec3 C = cameraPosition;
  vec3 d = normalize(vW - cameraPosition);
  float tca = -dot(C, d);
  vec3 P = C + d * tca;
  float b = length(P);
  vec3 nT = P / max(b, 1e-4);
  float H = 0.03;
  float g = b >= 1.0 ? exp(-(b - 1.0) / H) : 0.8 * exp(-(1.0 - b) / (2.4 * H));
  float s = dot(nT, sunDir);
  float sunF = smoothstep(-0.30, 0.35, s);
  vec3 col = mix(vec3(1.0, 0.48, 0.22), vec3(0.36, 0.64, 1.0), smoothstep(-0.12, 0.28, s));
  float a = clamp(g * strength * (0.04 + 0.96 * sunF), 0.0, 1.0);
  // forward scattering: with the Sun behind the Earth, the limb lights up round it
  float mie = pow(max(dot(d, sunDir), 0.0), 14.0) * g * strength * 1.6;
  vec3 mieCol = vec3(1.0, 0.78, 0.52);
  float A = clamp(a + mie, 0.0, 1.0);
  gl_FragColor = vec4((col * a + mieCol * mie) / max(a + mie, 1e-4), A);
}`;

// --------------------------------------------------------------------- sky
// Deep navy, lifted towards the top, with a wide haze round the Earth (after the
// "navy" grade of the visuals project). Drawn first, behind everything.
export const skyVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.9999, 1.0); }`;

export const skyFrag = /* glsl */ `
uniform vec3 earthPx;      // centre x, y (px, origin bottom-left) and radius (px)
uniform float haze;
varying vec2 vUv;
float sm(float t) { t = clamp(t, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
void main() {
  float t = vUv.y;
  vec3 c = mix(vec3(3.0, 6.0, 14.0) / 255.0, vec3(8.0, 16.0, 36.0) / 255.0, sm(t));
  float d = length(gl_FragCoord.xy - earthPx.xy);
  float r = max(earthPx.z, 1.0);
  float od = max(d - r, 0.0) / r;
  c += (0.20 * exp(-od / 0.20) + 0.07 * exp(-od / 1.4)) * vec3(42.0, 91.0, 158.0) / 255.0 * haze;
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  c += (n - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;

// ------------------------------------------------------------------- stars
export const starVert = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
uniform float pxScale;
varying vec3 vC;
varying float vT;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 0.0);   // a direction: at infinity
  gl_Position = projectionMatrix * vec4(mv.xyz, 1.0);
  gl_Position.z = gl_Position.w * 0.99995;
  gl_PointSize = aSize * pxScale;
  vC = aColor;
  vT = aSize;
}`;

export const starFrag = /* glsl */ `
varying vec3 vC;
varying float vT;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = exp(-r * r * 4.0);
  gl_FragColor = vec4(vC * a, a);
}`;

// ------------------------------------------------------------------- beams
// An open cylinder from a to b (uv.y runs along it). A bright core that fades to
// the sides, and pulses that travel towards b: data on the link.
export const beamVert = /* glsl */ `
varying vec2 vUv;
varying float vF;
void main() {
  vUv = uv;
  vec3 n = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vF = abs(dot(n, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;

export const beamFrag = /* glsl */ `
uniform vec3 color;
uniform float time;
uniform float len;        // length in scene units, so pulses keep their spacing
uniform float speed;      // pulses per second along the beam; 0: none
uniform float opacity;
uniform float dash;       // 1: dashed (a planned or failing link)
varying vec2 vUv;
varying float vF;
void main() {
  float core = pow(vF, 2.2);
  float s = vUv.y * len * 18.0 - time * speed;
  float pulse = speed > 0.0 ? pow(0.5 + 0.5 * cos(6.2831853 * s), 18.0) : 0.0;
  float d = dash > 0.5 ? step(0.5, fract(vUv.y * len * 30.0 - time * 0.6)) : 1.0;
  float a = (0.42 * core + pulse * core * 0.9) * opacity * d;
  gl_FragColor = vec4(color * (0.85 + pulse * 0.55), a);
}`;

// -------------------------------------------------------------- soft cones
// The visibility cone of a station and the radar beam of a satellite: alpha
// fades from the apex (v = 0) to the rim (v = 1), stronger at grazing angles.
export const coneVert = /* glsl */ `
attribute float along;
varying float vA;
varying float vF;
void main() {
  vA = along;
  vec3 n = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vF = 1.0 - abs(dot(n, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;

export const coneFrag = /* glsl */ `
uniform vec3 color;
uniform float opacity;
uniform float time;
uniform float scan;      // 1: a bright band runs from the apex to the rim
varying float vA;
varying float vF;
void main() {
  float a = (0.10 + 0.55 * pow(vF, 2.0)) * mix(1.0, 0.35, vA);
  float band = scan > 0.5 ? pow(0.5 + 0.5 * cos(6.2831853 * (vA * 2.0 - time * 0.8)), 14.0) * 0.28 : 0.0;
  gl_FragColor = vec4(color, (a + band) * opacity);
}`;

// ----------------------------------------------------------- glow sprites
// Camera-facing quads with a soft round glow: satellite halos, the bundle, bursts.
export const glowVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const glowFrag = /* glsl */ `
uniform vec3 color;
uniform float opacity;
uniform float ring;      // 0: a soft disc; 1: a ring
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float disc = exp(-r * r * 6.0) + 0.6 * exp(-r * r * 40.0);
  float rg = exp(-pow((r - 0.72) / 0.09, 2.0));
  float a = mix(disc, rg, ring) * (1.0 - smoothstep(0.9, 1.0, r));
  gl_FragColor = vec4(color, a * opacity);
}`;

// -------------------------------------------------------------- the area
// The fishing area: a faint fill with a radar sweep that crosses it. With coverage on,
// the area becomes a mosaic of square tiles, one per sample point of CPD (the grid of
// the scenario): dark until the radar first looks at a tile, then amber, orange and
// pale gold as the looks of the day add up, brighter for an hour or two after each
// look, and pulsing with a ripple while a look is under way.
export const areaVert = /* glsl */ `
attribute vec2 ll;     // latitude, longitude (deg)
varying vec2 vLL;
void main() {
  vLL = ll;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const areaFrag = /* glsl */ `
uniform vec3 color;
uniform float time;
uniform float opacity;
uniform float coverage;       // 0: the plain grid; 1: the coverage mosaic
uniform float cellHalf;       // half the grid step (deg)
uniform vec4 cellA[NCELL];    // tile centre lat, lon (deg); looks so far; freshness (1 just seen)
uniform float cellOn[NCELL];  // 1 while the radar looks at the tile
varying vec2 vLL;

vec3 heat(float n) {
  vec3 c1 = vec3(1.0, 0.42, 0.10), c2 = vec3(1.0, 0.66, 0.22), c3 = vec3(1.0, 0.90, 0.58);
  return mix(mix(c1, c2, smoothstep(1.2, 1.9, n)), c3, smoothstep(2.2, 3.4, n));
}

void main() {
  float grid = max(step(0.94, fract(vLL.x / 2.0)), step(0.94, fract(vLL.y / 2.0)));
  float sweep = fract((vLL.y + 70.0) / 26.0 - time * 0.05);
  float band = smoothstep(0.0, 0.12, sweep) * (1.0 - smoothstep(0.12, 0.2, sweep));
  if (coverage < 0.5) {
    gl_FragColor = vec4(color, (0.07 + 0.10 * grid + 0.22 * band) * opacity);
    return;
  }
  // the tile under this fragment: the nearest centre in the grid's own (square) metric
  float best = 1e9; vec4 A = vec4(0.0); float on = 0.0;
  for (int i = 0; i < NCELL; i++) {
    vec2 d = abs(vLL - cellA[i].xy);
    float m = max(d.x, d.y);
    if (m < best) { best = m; A = cellA[i]; on = cellOn[i]; }
  }
  float e = best / cellHalf;                          // 0 at the centre, 1 at the edge
  float inside = 1.0 - smoothstep(0.97, 1.02, e);
  float seam = smoothstep(0.86, 0.95, e);             // dark joint between tiles
  float rim = smoothstep(0.74, 0.84, e) * (1.0 - seam);
  float n = A.z, fresh = A.w, seen = step(0.5, n);

  vec3 c = vec3(0.32, 0.42, 0.58);
  float a = 0.035 + 0.05 * rim;                       // never seen: a faint cold tile
  if (seen > 0.5) {
    c = heat(n) * (1.0 + 0.55 * fresh);
    a = (0.13 + 0.07 * min(n, 4.0) + 0.22 * fresh) * (1.0 - 0.32 * e) + rim * (0.20 + 0.25 * fresh);
  }
  if (on > 0.5) {
    // a look under way: the tile breathes and a ring runs out from its centre
    float pulse = 0.5 + 0.5 * sin(time * 6.0);
    float wave = fract(time * 0.8);
    float ring = exp(-pow((e - wave) / 0.07, 2.0)) * (1.0 - 0.7 * wave);
    c = mix(heat(max(n, 1.0)), vec3(1.0, 0.92, 0.74), 0.30);
    a = (0.16 + 0.08 * pulse) * (1.0 - 0.45 * e) + 0.38 * ring + rim * 0.42;
  }
  a *= (1.0 - 0.9 * seam) * inside;
  a += (0.03 + 0.10 * band) * (1.0 - inside * 0.5);  // the sweep, faint, over it all
  gl_FragColor = vec4(c, a * opacity);
}`;

// ------------------------------------------------------------------ the Sun
// A camera-facing disc drawn at infinity in the Sun's direction (like the stars), so it
// sits exactly where the light comes from: a limb-darkened core and a warm corona.
// position.xy spans -1..1; the quad's half-size is `size` (tan of the angle).
export const sunVert = /* glsl */ `
uniform vec3 dir;
uniform float size;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 c = projectionMatrix * viewMatrix * vec4(dir, 0.0);
  c.xy += position.xy * size * vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * c.w;
  c.z = c.w * 0.99993;
  gl_Position = c;
}`;

export const sunFrag = /* glsl */ `
uniform float quad;        // the quad's half-size in disc radii
uniform float intensity;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0 * quad;           // in disc radii
  float disc = 1.0 - smoothstep(0.92, 1.05, r);
  float limb = sqrt(max(1.0 - r * r, 0.0));
  vec3 core = vec3(1.0, 0.97, 0.90) * (0.62 + 0.38 * limb) * 3.2 * disc;
  float corona = 0.55 * exp(-max(r - 1.0, 0.0) * 1.7) + 0.16 * exp(-max(r - 1.0, 0.0) * 0.38);
  float edge = 1.0 - smoothstep(0.75 * quad, quad, r);
  vec3 col = core + vec3(1.0, 0.84, 0.60) * corona * (1.0 - disc);
  gl_FragColor = vec4(col * intensity * edge, 1.0);
}`;

// ----------------------------------------------------------------- the Moon
// A sphere at the Moon's distance, lit by the Sun, so the phase is the real one. The
// near side keeps its face to the Earth: the main maria and a few bright rayed craters
// are placed at their selenographic coordinates (moonMaria in scene.js), with noise
// for the highlands. Earthshine on the night side.
export const moonVert = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
void main() {
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const moonFrag = /* glsl */ `
uniform vec3 sunDir;
uniform vec3 toEarth;      // the Moon's frame: towards the Earth (selenographic 0, 0),
uniform vec3 north;        // its north pole
uniform vec3 east;         // and east (Mare Crisium's side)
uniform vec4 maria[NMARE]; // centre (unit vector in the frame above), angular radius (rad)
uniform float dark[NMARE]; // how dark: below 0 for a bright crater
varying vec3 vN;
varying vec3 vW;

float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.07; a *= 0.5; } return s; }

void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  vec3 q = vec3(dot(N, toEarth), dot(N, north), dot(N, east));   // the normal in the Moon's frame
  float hi = fbm(q * 6.0);
  float alb = 0.70 + 0.16 * (hi - 0.5) + 0.06 * (fbm(q * 23.0) - 0.5);
  float wobble = 0.10 * (fbm(q * 9.0 + 3.1) - 0.5);
  for (int i = 0; i < NMARE; i++) {
    float ang = acos(clamp(dot(q, maria[i].xyz), -1.0, 1.0));
    float rr = maria[i].w;
    float k = 1.0 - smoothstep(rr * 0.70, rr * 1.15, ang + wobble * rr * 2.0);
    alb = dark[i] > 0.0 ? mix(alb, 0.30 + 0.08 * hi, k * dark[i]) : alb + (-dark[i]) * k;
  }
  float mu = dot(N, sunDir), mv = max(dot(N, V), 1e-3);
  float lit = smoothstep(-0.015, 0.05, mu) * 2.0 * max(mu, 0.0) / (max(mu, 0.0) + mv + 1e-3);   // Lommel-Seeliger
  vec3 col = vec3(1.0, 0.98, 0.94) * alb * lit * 1.35;
  col += vec3(0.50, 0.60, 0.82) * alb * 0.035 * (1.0 - smoothstep(-0.05, 0.1, mu));           // earthshine
  gl_FragColor = vec4(col, 1.0);
}`;

// ------------------------------------------------------------ lens flare
// A post pass over the rendered frame: glare and a starburst at the Sun, a halo, ghosts
// along the line through the centre of the screen and a faint horizontal streak. Its
// strength comes from scene.js: zero when the Earth covers the Sun or the Sun is off
// screen, with a short burst as the Sun clears the limb.
export const flareVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export const flareFrag = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 sunUv;
uniform float aspect;
uniform float amount;
uniform float burst;
varying vec2 vUv;

float disc(vec2 uv, vec2 c, float r, float soft) {
  float l = length((uv - c) * vec2(aspect, 1.0));
  return 1.0 - smoothstep(r * (1.0 - soft), r, l);
}
float ring(vec2 uv, vec2 c, float r, float w) {
  float l = length((uv - c) * vec2(aspect, 1.0));
  return exp(-pow((l - r) / w, 2.0));
}
float hexa(vec2 uv, vec2 c, float r) {
  vec2 p = abs((uv - c) * vec2(aspect, 1.0));
  float d = max(p.x * 0.866025 + p.y * 0.5, p.y);
  return 1.0 - smoothstep(r * 0.82, r, d);
}

void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  float k = amount + burst;
  if (k <= 0.0005) { gl_FragColor = base; return; }
  vec2 s = sunUv, axis = vec2(0.5) - s;
  vec2 d = (vUv - s) * vec2(aspect, 1.0);
  float r = length(d), ang = atan(d.y, d.x);
  float rays = pow(abs(cos(ang * 4.0 + 0.4)), 70.0) + 0.7 * pow(abs(cos(ang * 7.0 + 1.3)), 110.0) + 0.35 * pow(abs(cos(ang * 11.0 + 0.2)), 160.0);
  // the starburst flares up as the Sun clears the limb, then settles to its open-sky size
  float star = rays * exp(-r * (6.5 - 2.0 * burst)) * (0.42 * amount + 0.80 * burst);
  float glare = (exp(-r * 16.0) * 0.55 + exp(-r * 3.6) * 0.10) * (amount + 0.7 * burst);
  vec3 halo = vec3(ring(vUv, s, 0.300, 0.016), ring(vUv, s, 0.292, 0.016), ring(vUv, s, 0.284, 0.016)) * 0.07;
  vec3 g = vec3(0.0);
  g += vec3(0.35, 0.60, 1.00) * 0.10 * disc(vUv, s + axis * 0.55, 0.030, 0.6);
  g += vec3(1.00, 0.62, 0.30) * 0.07 * disc(vUv, s + axis * 1.20, 0.060, 0.4);
  g += vec3(0.45, 1.00, 0.70) * 0.06 * ring(vUv, s + axis * 1.55, 0.085, 0.012);
  g += vec3(0.70, 0.55, 1.00) * 0.06 * hexa(vUv, s + axis * 1.85, 0.045);
  g += vec3(1.00, 0.90, 0.55) * 0.05 * disc(vUv, s + axis * 2.30, 0.020, 0.8);
  float streak = exp(-abs(d.y) * 110.0) * exp(-abs(d.x) * 2.2) * 0.22;
  vec3 flare = vec3(1.0, 0.93, 0.82) * (glare + star) + (halo + g + vec3(0.62, 0.78, 1.0) * streak) * amount;
  gl_FragColor = vec4(base.rgb + flare, base.a);
}`;

// ---------------------------------------------------------- battery ring
// A ring round the satellite: the share v of the available charge, from the top,
// clockwise; the colour comes from scene.js.
export const ringFrag = /* glsl */ `
uniform vec3 color;
uniform float value;
uniform float opacity;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float ang = atan(p.x, p.y);                       // 0 at the top, clockwise
  float f = (ang < 0.0 ? ang + 6.2831853 : ang) / 6.2831853;
  float band = smoothstep(0.70, 0.74, r) * (1.0 - smoothstep(0.90, 0.94, r));
  float on = step(f, value);
  vec3 c = mix(vec3(0.16, 0.22, 0.32), color, on);
  float a = band * mix(0.45, 1.0, on);
  gl_FragColor = vec4(c * (0.8 + 0.6 * on), a * opacity);
}`;
