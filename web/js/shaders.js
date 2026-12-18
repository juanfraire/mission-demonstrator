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
  gl_FragColor = vec4(col, a);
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
// The fishing area: a faint fill with a radar sweep that crosses it.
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
varying vec2 vLL;
void main() {
  float grid = max(step(0.94, fract(vLL.x / 2.0)), step(0.94, fract(vLL.y / 2.0)));
  float sweep = fract((vLL.y + 70.0) / 26.0 - time * 0.05);
  float band = smoothstep(0.0, 0.12, sweep) * (1.0 - smoothstep(0.12, 0.2, sweep));
  float a = 0.07 + 0.10 * grid + 0.22 * band;
  gl_FragColor = vec4(color, a * opacity);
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
