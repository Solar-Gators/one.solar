/** The light in a garage (pit-make.js), for one spot at a time: how much of its lamps and of the daylight at the door reaches it, and how shut in it is. */
/** Six ways up from a surface, evenly spread by what each brings. */
const WAYS = Array.from({ length: 6 }, (_, i) => { const r = Math.sqrt((i + 0.5) / 6), a = i * 2.39996; return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]; });
/** The lamps as spots, each [x, y, z, how strong, under the roof or on the wall]: two rows of tubes, and one over the back wall. */
export function lampsOf({ w, h, d }) {
  const list = [];
  for (const z of d > 4 ? [-1.25, -3.35] : [-1.7]) for (let i = 0; i < 3; i++) list.push([((i + 0.5) / 3 - 0.5) * w * 0.76, h - 0.3, z, d > 4 ? 1.33 : 1.66, 1]);
  for (let i = 0; i < 2; i++) list.push([((i + 0.5) / 2 - 0.5) * w * 0.6, h - 0.42, -d + 0.42, 0.51, 0]);
  return list;
}
const near = new Float32Array(7 * 200), ways = Float32Array.from(WAYS.flat());   // near: what stands close to a spot
/** Is the way from (px, py, pz) by (dx, dy, dz) open, past n numbers of s? How far along it stops, else 1. What the spot is inside of doesn't count. any: one thing in the way is enough. */
function free(s, n, me, px, py, pz, dx, dy, dz, any) {
  let stop = 1;
  const ix = 1 / (dx < 1e-6 && dx > -1e-6 ? 1e-6 : dx), iy = 1 / (dy < 1e-6 && dy > -1e-6 ? 1e-6 : dy), iz = 1 / (dz < 1e-6 && dz > -1e-6 ? 1e-6 : dz);
  for (let i = 0; i < n; i += 7) {
    let u = (s[i + 1] - px) * ix, v = (s[i + 4] - px) * ix, a = u, b = v;
    if (u > v) { a = v; b = u; }
    if (b <= 0 || a >= stop) continue;
    u = (s[i + 2] - py) * iy; v = (s[i + 5] - py) * iy;
    if (u > v) { const t = u; u = v; v = t; }
    if (u > a) a = u; if (v < b) b = v;
    if (a >= b || b <= 0 || a >= stop) continue;
    u = (s[i + 3] - pz) * iz; v = (s[i + 6] - pz) * iz;
    if (u > v) { const t = u; u = v; v = t; }
    if (u > a) a = u; if (v < b) b = v;
    if (a >= b || a <= 0 || a >= stop || s[i] === me) continue;
    if (any) return 0;
    stop = a;
  }
  return stop;
}
/** room: { w, h, d, door, solids: 7 numbers each (which thing, low corner, high corner) }. me: the thing the spot is on. In the garage's own place: x and y from its middle and floor. Into out: lamps, daylight, how open. */
export function lightAt(room, lamps, me, px, py, pz, nx, ny, nz, out) {
  const h = room.h, d = room.d, w = room.w, s = room.solids, n = s.length;
  let lamp = 0, sky = 0, open = 0;
  for (let i = 0; i < lamps.length; i++) {
    const q = lamps[i], a = q[0] - px, b = q[1] - py, c = q[2] - pz, at = a * nx + b * ny + c * nz;
    if (at <= 0) continue;
    const r2 = a * a + b * b + c * c + 0.02, r = Math.sqrt(r2), e = q[3] * at / r * (q[4] ? 0.12 + 0.88 * (b > 0 ? b / r : 0) : 0.6) / r2;
    if (e > 0.02 && free(s, n, me, px, py, pz, a, b, c, true)) lamp += e;
  }
  if (nz > -0.9) for (let i = 0; i < 4; i++) {
    const a = ((i & 1) - 0.5) * w * 0.5 - px, b = (i < 2 ? 0.25 : 0.72) * room.door - py, c = 0.05 - pz, at = a * nx + b * ny + c * nz;
    if (at <= 0) continue;
    const r2 = a * a + b * b + c * c, e = at * c / r2 / (r2 + 0.4) * w * room.door / 4 / Math.PI;
    if (e > 0.004 && free(s, n, me, px, py, pz, a, b, c, true)) sky += e;
  }
  // how shut in: only what's within 1.2 m
  let m = 0;
  for (let i = 0; i < n && m < 1386; i += 7) if (s[i] !== me && s[i + 1] < px + 1.2 && s[i + 4] > px - 1.2 && s[i + 2] < py + 1.2 && s[i + 5] > py - 1.2 && s[i + 3] < pz + 1.2 && s[i + 6] > pz - 1.2) { for (let q = 0; q < 7; q++) near[m + q] = s[i + q]; m += 7; }
  const flat = ny > 0.9 || ny < -0.9, l = flat ? 1 : Math.sqrt(nz * nz + nx * nx), ax = flat ? 1 : nz / l, az = flat ? 0 : -nx / l, bx = ny * az, by = nz * ax - nx * az, bz = -ny * ax;
  for (let i = 0; i < ways.length; i += 3) {
    const u = ways[i], v = ways[i + 1], q = ways[i + 2], x = ax * u + bx * v + nx * q, y = by * v + ny * q, z = az * u + bz * v + nz * q;
    let f = m ? free(near, m, me, px, py, pz, x * 1.2, y * 1.2, z * 1.2, false) : 1;
    // the walls and the floor shut in too
    const side = (x > 0 ? w / 2 - px : w / 2 + px) / Math.max(x > 0 ? x * 0.7 : x * -0.7, 1e-3), end = (d + pz) / Math.max(z * -0.7, 1e-3), foot = y < 0 ? py / (y * -0.7) : 1;
    f = Math.min(f, side, end, foot); if (f > 0) open += f;
  }
  open /= WAYS.length;
  const deep = Math.max(0, 1 + pz / (d * 1.25)), shut = 0.3 + 0.7 * open;
  out[0] = lamp * 0.86 * shut + 0.2 * open * (0.7 + 0.3 * Math.min(1, py / h)); out[1] = Math.min(1, sky * 0.9 + 0.16 * open * deep * deep); out[2] = open;
}

/** The same on the ground z metres out of the door: past its edges only what the walls send out. */
export function spillAt({ w, d, door }, lamps, x, z) {
  let l = 0;
  for (const [a, b, c, k] of lamps) { const s = z / (z - c), dx = a - x, r2 = dx * dx + b * b + (c - z) ** 2, r = Math.sqrt(r2), at = Math.abs(x + dx * s), edge = Math.min(1, Math.max(0, (w / 2 - 0.08 - at) / 0.25 + 0.5)); if (b * s < door) l += k * edge * (b / r) * (0.18 + 0.82 * b / r) / r2; }
  let f = 0;
  for (let i = 0; i < 8; i++) { const dx = ((i % 4 + 0.5) / 4 - 0.5) * w - x, b = (i < 4 ? 0.28 : 0.75) * door, r2 = dx * dx + b * b + z * z; f += b * z / (r2 * r2 + 0.3); }
  return l * 1.15 + f * w * door / 8 / Math.PI * 1.35;
}
