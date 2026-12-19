// The Sun and the Moon in the Earth-fixed frame of the scene, from the low-precision
// formulae of the Astronomical Almanac (Sun about 0.01°, Moon about 0.3°, both of date).
// The page takes the Sun from CPD; sunFixed() is here so the check script can confirm
// that both agree, which also confirms the sidereal angle that turns the Moon and the stars.

const D = Math.PI / 180;

export const julianDay = (unix) => unix / 86400 + 2440587.5;

// Greenwich mean sidereal angle (rad) at Julian day jd
export const gmst = (jd) => (((280.46061837 + 360.98564736629 * (jd - 2451545.0)) % 360) + 360) % 360 * D;

const eclToEq = (l, b, eps) => {
  const x = Math.cos(b) * Math.cos(l), y = Math.cos(b) * Math.sin(l), z = Math.sin(b);
  return [x, y * Math.cos(eps) - z * Math.sin(eps), y * Math.sin(eps) + z * Math.cos(eps)];
};
const toFixed = (v, th) => [v[0] * Math.cos(th) + v[1] * Math.sin(th), -v[0] * Math.sin(th) + v[1] * Math.cos(th), v[2]];

// Geocentric direction of the Moon (equator and equinox of date) and its distance in Earth radii
export function moonEquatorial(jd) {
  const T = (jd - 2451545.0) / 36525;
  const s = (a, b) => Math.sin((a + b * T) * D), c = (a, b) => Math.cos((a + b * T) * D);
  const lam = 218.32 + 481267.881 * T
    + 6.29 * s(135.0, 477198.87) - 1.27 * s(259.3, -413335.36) + 0.66 * s(235.7, 890534.22)
    + 0.21 * s(269.9, 954397.74) - 0.19 * s(357.5, 35999.05) - 0.11 * s(186.5, 966404.03);
  const bet = 5.13 * s(93.3, 483202.02) + 0.28 * s(228.2, 960400.89) - 0.28 * s(318.3, 6003.15) - 0.17 * s(217.6, -407332.21);
  const par = 0.9508 + 0.0518 * c(135.0, 477198.87) + 0.0095 * c(259.3, -413335.36) + 0.0078 * c(235.7, 890534.22) + 0.0028 * c(269.9, 954397.74);
  return { dir: eclToEq(lam * D, bet * D, (23.439291 - 0.0130042 * T) * D), r: 1 / Math.sin(par * D) };
}

export function sunEquatorial(jd) {
  const n = jd - 2451545.0;
  const L = 280.460 + 0.9856474 * n, g = (357.528 + 0.9856003 * n) * D;
  const lam = L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g);
  return eclToEq(lam * D, 0, (23.439 - 0.0000004 * n) * D);
}

// Earth-fixed (x to 0° E on the equator, z to the north pole) directions at unix time u
export const moonFixed = (u) => { const jd = julianDay(u), m = moonEquatorial(jd); return { dir: toFixed(m.dir, gmst(jd)), r: m.r }; };
export const sunFixed = (u) => { const jd = julianDay(u); return toFixed(sunEquatorial(jd), gmst(jd)); };

// The pole of the ecliptic, Earth-fixed: close enough to the Moon's own north pole to
// keep its face upright as seen from the Earth
export const eclipticPoleFixed = (u) => {
  const jd = julianDay(u), eps = (23.439291 - 0.0130042 * ((jd - 2451545.0) / 36525)) * D;
  return toFixed([0, -Math.sin(eps), Math.cos(eps)], gmst(jd));
};

// Illuminated fraction of the Moon's disc seen from the Earth's centre (moon: geocentric
// direction, sun: direction; both unit vectors)
export const moonPhase = (moon, sun) => (1 - (moon[0] * sun[0] + moon[1] * sun[1] + moon[2] * sun[2])) / 2;
