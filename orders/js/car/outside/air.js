/**
 * The colour of the sky, worked out from the air: sunlight scattered by air, haze and ozone on its way through (the usual
 * Rayleigh, Mie and ozone figures). It gives blue noons, red sunsets and the blue hour by itself, for any height of the sun.
 * No page and no 3D library. Lengths in km; the sun outside the air is 1.
 */
const R = 6360, TOP = 6460, RAY = [5.802e-3, 13.558e-3, 33.1e-3], OZONE = [0.65e-3, 1.881e-3, 0.085e-3], HR = 8, HM = 1.2, RAD = Math.PI / 180;
/** Light scattered many times over has lost its red to space: it fills the shade with blue. */
const WARM = [0.88, 0.98, 1.08], COOL = [0.66, 0.92, 1.24];
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const thick = (h) => [Math.exp(-h / HR), Math.exp(-h / HM), Math.max(0, 1 - Math.abs(h - 25) / 15)];

/** haze: how much light the haze takes on its way straight down (0.06 very clear, 0.4 a milky summer day). */
export function makeAir(haze) {
  const mie = haze / HM, many = 0.08 + 0.12 * haze, cache = new Map();
  /** What's left of the sun at a height, for the sine of its angle. */
  function through(h, mu) {
    const key = Math.round(Math.sqrt(h) * 6) * 1000 + Math.round((mu + 1) * 400);
    let t = cache.get(key);
    if (t) return t;
    const r = R + h, b = r * mu, ground = b * b - r * r + R * R;
    if (mu < 0 && ground > 0) t = [0, 0, 0];
    else {
      const far = -b + Math.sqrt(b * b - r * r + TOP * TOP), n = 24; let a = 0, m = 0, o = 0;
      for (let i = 0; i < n; i++) { const s0 = (i / n) ** 2 * far, s1 = ((i + 1) / n) ** 2 * far, s = (s0 + s1) / 2, d = thick(Math.sqrt(r * r + s * s + 2 * r * s * mu) - R); a += d[0] * (s1 - s0); m += d[1] * (s1 - s0); o += d[2] * (s1 - s0); }
      t = [0, 1, 2].map((c) => Math.exp(-(RAY[c] * a + mie * m + OZONE[c] * o)));
    }
    cache.set(key, t);
    return t;
  }
  /** Light from one direction. up: its angle, off: round from the sun, sun: the sun's angle (degrees). Gives [air rgb, haze rgb before its glow round the sun]. */
  function look(up, off, sun) {
    const su = sun * RAD, u = up * RAD, dy = Math.sin(u), h0 = 0.03, r = R + h0, sy = Math.sin(su), sx = Math.cos(su), dx = Math.cos(u) * Math.cos(off * RAD);
    const cos = dx * sx + dy * sy, phase = 0.0597 * (1 + cos * cos), b = r * dy, far = Math.min(-b + Math.sqrt(b * b - r * r + TOP * TOP), 900), n = 26;
    const red = 0.45 + 0.4 * clamp((4 - sun) / 8) * Math.exp(-up / 12), out = [0, 0, 0, 0, 0, 0], seen = [1, 1, 1];
    for (let i = 0; i < n; i++) {
      const s0 = (i / n) ** 2.4 * far, s1 = ((i + 1) / n) ** 2.4 * far, s = (s0 + s1) / 2, d = s1 - s0, rr = Math.sqrt(r * r + s * s + 2 * r * s * dy), h = rr - R, k = thick(h);
      const mu = (sy * (r + s * dy) + sx * s * dx) / rr, t = through(Math.min(h, 98), mu), soft = through(Math.min(h + 6, 98), mu + 0.05);   // soft: light that was scattered more than once
      for (let c = 0; c < 3; c++) {
        const ray = RAY[c] * k[0], more = (1 - red) * (soft[0] * 0.3 + soft[1] * 0.4 + soft[2] * 0.3) * COOL[c] + red * soft[c], m = mie * k[1], loss = ray + m + OZONE[c] * k[2], part = seen[c] * (1 - Math.exp(-loss * d)) / Math.max(loss, 1e-9);
        out[c] += WARM[c] * part * (ray * phase * t[c] + (ray + m * 0.7) * more * many); out[c + 3] += part * m * 0.93 * t[c];
        seen[c] *= Math.exp(-loss * d);
      }
    }
    return out;
  }
  return { through, look };
}

export const COLS = 36, ROWS = 40;
/** Row of a height: finer near the horizon. */
export const upOf = (row) => 90 * (row / (ROWS - 1)) ** 2;
const glow = (cos, g) => 0.0796 * (1 - g * g) / (1 + g * g - 2 * g * cos) ** 1.5;
/** How the haze glows round the sun: a sharp part and a wide part. The sky's shader has the same line. */
export const hazeGlow = (cos) => 0.65 * glow(cos, 0.8) + 0.35 * glow(cos, 0.3);

/** The whole sky for one height of the sun: two tables of colours, the light it throws on flat ground, and the sun's own colour. */
export function skyOf(sun, haze) {
  const air = makeAir(haze), a = new Float32Array(COLS * ROWS * 4), b = new Float32Array(COLS * ROWS * 4), flat = [0, 0, 0], rim = [0, 0, 0];
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
    const up = upOf(j), off = 180 * i / (COLS - 1), v = air.look(up, off, sun), k = (j * COLS + i) * 4;
    if (sun < -2) { const e = 0.0032 * 10 ** ((sun + 2) / 5.2) * (0.55 + 0.6 * Math.exp(-up / 14)); v[0] += e * 0.42; v[1] += e * 0.68; v[2] += e * 1.25; }   // deep dusk: only light from high up
    a.set([v[0], v[1], v[2], 1], k); b.set([v[3], v[4], v[5], 1], k);
    const cos = Math.sin(up * RAD) * Math.sin(sun * RAD) + Math.cos(up * RAD) * Math.cos(sun * RAD) * Math.cos(off * RAD), g = hazeGlow(cos);
    const w = 2 * Math.PI * Math.cos(up * RAD) * Math.sin(up * RAD) * (upOf(Math.min(ROWS - 1, j + 0.5)) - upOf(Math.max(0, j - 0.5))) * RAD / COLS;
    for (let c = 0; c < 3; c++) { flat[c] += (v[c] + v[c + 3] * g) * w; if (j === 4) rim[c] += (v[c] + v[c + 3] * g) / COLS; }
  }
  const low = clamp((sun + 0.9) / 1.2);   // the disc going under
  return { a, b, flat, rim, sun: air.through(0.03, Math.sin(Math.max(sun, 0.05) * RAD)).map((x) => x * low), high: air.through(1.6, Math.sin((sun + 1.2) * RAD)) };
}
