/**
 * Puts the garages of pit.js up: the buildings, what's in them, and the light in every corner. Only numbers in and numbers out, no
 * three.js and no page, so it can be done beside the page or in a test. x along the building, y up, z to the track, 0 at the doors.
 */
import { builder, M } from './pit-build.js';
import { fill, cone } from './pit-things.js';
import { lampsOf, lightAt, spillAt } from './pit-light.js';

/** How deep the paving in front of the doors is. */
export const PAVE = 9.6;
export const REACH = PAVE + 2;   // how far out of the doors their light is worked out

/** The building of one garage, x and y from its middle and foot. over(x, half): whether another stands on its roof there. */
function shell(k, s, n, first, last, over) {
  const half = s.w / 2, top = s.h + s.top, w = s.w - 0.26, door = s.h - 0.26;
  k.zone(n, false);
  for (const at of [-half, half]) k.box(0.26, s.h, s.d, at, 0, -s.d / 2, M.render, { c: 0.02 });
  k.box(s.w + 0.26, s.top, s.d, 0, s.h, -s.d / 2, M.render, { c: 0.02 });
  // the board: a frame, its face, and lamps on arms over it
  const bw = s.board.w + 0.1, bh = s.board.h + 0.1, by = s.h + 0.14 + (s.top - 0.14 - bh) / 2;
  k.box(bw, bh, 0.05, 0, by, 0.025, M.frame); for (const e of [-1, 1]) { k.box(0.05, bh, 0.05, e * (bw / 2 - 0.025), by, 0.055, M.steel, { ghost: true }); k.box(bw, 0.05, 0.05, 0, e > 0 ? by + bh - 0.05 : by, 0.055, M.steel, { ghost: true }); }
  k.print('full', bw - 0.1, bh - 0.1, 0, by + 0.05, 0.064, M.sign);
  k.fine(() => { for (let i = 0, m = s.small ? 2 : 4; i < m; i++) { const x = ((i + 0.5) / m - 0.5) * bw * 0.94; k.pipe([[x, top - 0.1, 0.02], [x, top - 0.08, 0.26], [x, top - 0.13, 0.34]], 0.014, M.frame); k.at(x, top - 0.2, 0.33, [0.5, 0, 0], () => { k.box(0.34, 0.05, 0.12, 0, 0, 0, M.frame); k.box(0.3, 0.012, 0.08, 0, -0.012, 0, M.lampOut, { ghost: true, c: 0 }); }); } });
  // the roof's edge with its gutter, and the line that lights up
  k.box(s.w + 0.42, 0.14, s.d + 0.6, 0, top, -s.d / 2 + 0.2, M.roof); k.box(s.w + 0.42, 0.17, 0.05, 0, top - 0.02, 0.52, M.cap, { c: 0.012 }); k.box(s.w + 0.42, 0.03, 0.12, 0, top + 0.13, 0.5, M.cap);
  k.box(s.w + 0.26, 0.09, 0.06, 0, s.h + 0.02, 0.03, M.strip, { c: 0.01 });
  // round the opening: a steel frame, the tracks, and the door rolled up in its box
  for (const e of [-1, 1]) { k.box(0.07, s.h, 0.1, e * (w / 2 - 0.035), 0, -0.06, M.steel, { ghost: true }); k.box(0.035, s.h, 0.05, e * (w / 2 - 0.09), 0, -0.13, M.black, { ghost: true }); }
  k.box(w, 0.07, 0.12, 0, s.h - 0.07, -0.06, M.steel, { ghost: true }); k.box(w - 0.15, 0.2, 0.03, 0, door + 0.03, -0.14, M.slats, { c: 0, ghost: true }); k.box(w - 0.15, 0.055, 0.055, 0, door - 0.02, -0.14, M.steel, { ghost: true }); k.box(w - 0.15, 0.025, 0.03, 0, door - 0.04, -0.14, M.black, { ghost: true });
  for (const e of [-0.32, 0.32]) k.box(0.13, 0.02, 0.04, e * w, door + 0.02, -0.1, M.black, { ghost: true });
  // what's on the front: a downpipe between two garages, a lamp, posts that keep cars off the corners
  if (!first && !s.close) { const x = -half - 0.15; k.pipe([[x, top - 0.04, 0.46], [x, top - 0.25, 0.3], [x, top - 0.45, 0.075], [x, 0.35, 0.075], [x, 0.18, 0.09], [x, 0.1, 0.2]], 0.045, M.cap, { n: 10, steps: 4 }); k.fine(() => { for (const y of [0.6, 1.9, 3.1]) if (y < top - 0.6) k.box(0.15, 0.03, 0.12, x, y, 0.06, M.dull, { ghost: true }); }); }
  for (const e of [-1, 1]) if (s.small ? e > 0 : true) k.fine(() => { k.drum(0.055, 0.85, e * (half + 0.02), 0, 0.3, M.yellow, { n: 14 }); k.drum(0.057, 0.09, e * (half + 0.02), 0.62, 0.3, M.black, { n: 14, ghost: true }); });
  if (last) k.fine(() => { k.box(0.02, 0.5, 0.34, half + 0.14, 1.15, -0.9, M.grey); k.pipe([[half + 0.15, 1.65, -0.9], [half + 0.15, s.h + 0.3, -0.9]], 0.018, M.dull, { straight: true }); k.pipe([[half + 0.18, top, -s.d + 0.5], [half + 0.18, 0.1, -s.d + 0.5]], 0.045, M.cap, { straight: true, n: 10 }); });
  k.fine(() => { if (!s.small && !over(half * 0.5, 0.55)) k.box(1.1, 0.62, 0.8, half * 0.5, top + 0.2, -1.9, M.pale); if (!s.small && !over(-half * 0.55, 0.16)) k.drum(0.16, 0.4, -half * 0.55, top + 0.14, -1.4, M.cap, { n: 16 }); });
  // inside: what holds the roof, the lamps, a duct and a tray for cables
  k.zone(n, true);
  const lamp = (x, y, z, long, tip) => k.at(x, y, z, [tip, 0, 0], () => { k.box(long + 0.06, 0.06, 0.13, 0, 0, 0, M.white, { ghost: true }); k.box(long, 0.03, 0.07, 0, -0.026, 0, M.lamp, { ghost: true, c: 0.008 }); });
  for (const z of s.d > 4 ? [-1.25, -3.35] : [-1.7]) for (const e of [-1, 1]) lamp(e * w * 0.2, s.h - 0.27, z, w * 0.36, 0);
  lamp(0, s.h - 0.46, -s.d + 0.36, w * 0.6, -0.7);
  k.fine(() => {
    for (let z = -0.7; z > -s.d + 0.3; z -= 1.15) { k.box(w, 0.06, 0.05, 0, s.h - 0.1, z, M.grey, { ghost: true }); k.box(w, 0.04, 0.05, 0, s.h - 0.26, z, M.grey, { ghost: true }); const pts = []; for (let i = 0; i <= 16; i++) pts.push([(i / 16 - 0.5) * w, s.h - (i % 2 ? 0.09 : 0.24), z]); k.pipe(pts, 0.012, M.grey, { straight: true, n: 4 }); }
    k.drum(0.11, s.d - 1.5, w * 0.34, s.h - 0.3, -s.d / 2 - 0.65, M.cap, { axis: 'z', n: 18, ghost: true }); k.box(0.22, 0.05, s.d - 0.3, -w * 0.38, s.h - 0.38, -s.d / 2, M.steel, { ghost: true });
  });
  k.box(w, 0.09, 0.025, 0, 0, -s.d + 0.075, M.black, { ghost: true }); for (const e of [-1, 1]) k.box(0.025, 0.09, s.d - 0.3, e * (w / 2 - 0.02), 0, -s.d / 2, M.black, { ghost: true });
}

/** The garages' light, spot by spot: floors and walls into one picture, everything else in its corners. */
function bake(k, rooms, from, to, coarse) {
  const each = (coarse ? 0.26 : 0.21), W = 192, sizes = (r) => [[r.w, r.d], [r.w, r.h], [r.d, r.h], [r.d, r.h]].map(([a, b]) => [Math.max(4, Math.round(a / each)), Math.max(4, Math.round(b / each))]);
  let y = 1; const places2 = rooms.map((r) => { const z = sizes(r); let x = 1; const at = z.map(([a, b]) => { const p = [x, y, a, b]; x += a + 2; return p; }); y += Math.max(...z.map((q) => q[1])) + 2; return at; });
  const road = [1, y, W - 2, 26], H = y + 28, data = new Uint8Array(W * H * 4), got = [0, 0, 0], put = (x, y2, l) => { const i = (y2 * W + x) * 4; data[i] = Math.min(255, Math.sqrt(l[0] / 3) * 255); data[i + 1] = Math.min(255, Math.sqrt(l[1]) * 255); data[i + 2] = l[2] * 255; data[i + 3] = 255; };
  const map = ([x, y2, a, b]) => [(x + 0.5) / W, (y2 + 0.5) / H, (x + a - 0.5) / W, (y2 + b - 0.5) / H];
  rooms.forEach((r, n) => {
    k.zone(n, true);
    const { w, h, d } = r, L = r.lamps, flats = [[[-w / 2, 0.012, 0.05], [w, 0, 0], [0, 0, -d - 0.05], M.epoxy], [[-w / 2, 0, -d + 0.06], [w, 0, 0], [0, h, 0], M.block], [[-w / 2 + 0.006, 0, 0], [0, 0, -d], [0, h, 0], M.block], [[w / 2 - 0.006, 0, -d], [0, 0, d], [0, h, 0], M.block]];
    flats.forEach(([o, a, b, mat], i) => {
      const at = places2[n][i], e = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...e), [nx, ny, nz] = e.map((q) => q / l), soft = new Float32Array(at[2] * at[3] * 3);
      for (let q = 0; q < at[3]; q++) for (let p = 0; p < at[2]; p++) { const f = p / (at[2] - 1), g = q / (at[3] - 1); lightAt(r, L, 0, o[0] + a[0] * f + b[0] * g + nx * 0.02, o[1] + a[1] * f + b[1] * g + ny * 0.02, Math.min(-0.03, o[2] + a[2] * f + b[2] * g + nz * 0.02), nx, ny, nz, got); soft.set(got, (q * at[2] + p) * 3); }
      for (let q = 0; q < at[3]; q++) for (let p = 0; p < at[2]; p++) {   // lamps are long: no hard edges
        got.fill(0); let m = 0;
        for (let j = -1; j < 2; j++) for (let i2 = -1; i2 < 2; i2++) { const x = p + i2, z = q + j; if (x < 0 || z < 0 || x >= at[2] || z >= at[3]) continue; const f = (i2 ? 1 : 2) * (j ? 1 : 2); m += f; for (let c = 0; c < 3; c++) got[c] += f * soft[(z * at[2] + x) * 3 + c]; }
        for (let c = 0; c < 3; c++) got[c] /= m; put(at[0] + p, at[1] + q, got);
      }
      k.at(r.x, r.y, 0, null, () => k.flat(o, a, b, mat, map(at)));
    });
    k.at(r.x, r.y, 0, null, () => k.flat([-w / 2, h - 0.03, -d], [w, 0, 0], [0, 0, d], M.ceiling));
  });
  const low = rooms.filter((r) => !r.y);
  for (let q = 0; q < road[3]; q++) for (let p = 0; p < road[2]; p++) { const x = from + (to - from) * p / (road[2] - 1), z = 0.03 + REACH * q / (road[3] - 1); let l = 0; for (const r of low) if (Math.abs(x - r.x) < r.w * 1.4) l += spillAt(r, r.lamps, x - r.x, z); put(road[0] + p, road[1] + q, [l, 1, 0.62 + 0.38 * Math.min(1, z / 0.8)]); }
  // everything else
  const { pos, nor, surf, part } = k, n = k.count(), out = new Uint8Array(n * 4), known = new Map(), stands = new Set(k.solids.map((q) => q[0])), dir = (q) => Math.round(q * 1.45) + 1;
  for (let i = 0; i < n; i++) {
    const z0 = surf[i * 4 + 3], r = rooms[z0 & 31], x = pos[i * 3], y2 = pos[i * 3 + 1], z = pos[i * 3 + 2], nx = nor[i * 3] / 127, ny = nor[i * 3 + 1] / 127, nz = nor[i * 3 + 2] / 127;
    let l = [0, 1, 1];
    if (z0 >= 32) {
      const px = x - r.x, py = y2 - r.y, cell = py > r.h - 0.32 ? 0.7 : coarse ? 0.36 : 0.32, key = (stands.has(part[i]) ? part[i] : -1 - (z0 & 31)) * 2 ** 27 + ((Math.round((px + 4) / cell) * 128 + Math.round((py + 0.5) / cell)) * 128 + Math.round((z + 6) / cell)) * 32 + dir(nx) * 9 + dir(ny) * 3 + dir(nz);
      l = known.get(key); if (!l) { lightAt(r, r.lamps, part[i], px + nx * 0.02, py + ny * 0.02, Math.min(z + nz * 0.02, -0.03), nx, ny, nz, got); known.set(key, l = got.slice()); }
    } else if (y2 < 1.2 && z > 0.12) l = [spillAt(r, r.lamps, x - r.x, z) * (0.35 + 0.65 * Math.max(ny, -nz, 0)), 1, 0.55 + 0.45 * Math.min(1, y2 / 0.3)];
    else if (z < 0.02 && z > -0.3 && y2 - r.y < r.h && Math.abs(x - r.x) < r.w / 2 + 0.01) l = [0.5, 0.8, 0.7];   // the door's own frame
    out[i * 4] = Math.min(255, Math.sqrt(l[0] / 3) * 255); out[i * 4 + 1] = Math.min(255, Math.sqrt(l[1]) * 255); out[i * 4 + 2] = l[2] * 255;
  }
  return { lit: { data, W, H }, out, road: map(road) };
}

/** stand: [{ kind, small, x, y, s (its sizes), last }], left to right. a, b: where the row begins and ends. Gives the arrays of one mesh. */
export function make({ stand, a, b, coarse, prints }) {
  const k = builder({ rough: coarse, prints });
  const rooms = stand.map(({ kind, small, x, y, s, last }, n) => {
    const w = s.w - 0.26, r = { x, y, w, h: s.h, d: s.d, door: s.h - 0.28 };
    k.at(x, y, 0, null, () => { shell(k, s, n, !n, last, (at, half) => stand.some((q) => q.y > y && Math.abs(q.x - x - at) < q.s.w / 2 + half + 0.15)); fill(k, kind, { w, d: s.d, small }); });
    r.lamps = lampsOf(r);
    r.solids = new Float32Array(k.solids.filter((q) => q[1] === n + 32).flatMap(([id, , x0, y0, z0, x1, y1, z1]) => [id, x0 - x + 0.008, y0 - y + 0.008, z0 + 0.008, x1 - x - 0.008, y1 - y - 0.008, z1 - 0.008]));
    return r;
  });
  const from = a - 2.4, to = b + 2.4, low = stand.map((q, n) => ({ ...q, n })).filter((q) => !q.y);
  k.zone(0, false); k.fine(() => { cone(k, a + 0.1, 1.15); cone(k, a - 0.45, 0.75, 0.9); });
  const { lit, out, road } = bake(k, rooms, from, to, coarse), first = k.count();
  // the concrete in front of the doors and between the buildings, a piece to each garage
  const cut = [from, ...low.slice(1).map((q, i) => (q.x - q.s.w / 2 + low[i].x + low[i].s.w / 2) / 2), to], mapX = (x) => road[0] + (road[2] - road[0]) * (x - from) / (to - from), mapZ = (z) => road[1] + (road[3] - road[1]) * (z - 0.03) / REACH;
  low.forEach((q, i) => { k.zone(q.n, false); k.flat([cut[i], 0.014, PAVE], [cut[i + 1] - cut[i], 0, 0], [0, 0, -PAVE], M.apron, [mapX(cut[i]), mapZ(PAVE), mapX(cut[i + 1]), mapZ(0)]); });
  k.zone(0, false); k.flat([from, 0.01, 0], [to - from, 0, 0], [0, 0, -6.5], M.apron, [mapX(from), mapZ(0.2), mapX(to), mapZ(0.1)]);
  const n = k.count(), light = new Uint8Array(n * 4).fill(255);
  light.set(out);
  // three lists of corners: the epoxy floors, what they mirror (inside, and low enough to be seen in them), and everything
  const { index, surf, pos } = k, lists = [0, 1, 2].map(() => new Uint32Array(index.length)), size = [0, 0, 0], put = (l, i) => { const a = lists[l]; let n2 = size[l]; a[n2++] = index[i]; a[n2++] = index[i + 1]; a[n2++] = index[i + 2]; size[l] = n2; };
  for (let i = 0; i < index.length; i += 3) {
    const v = index[i], z = surf[v * 4 + 3];
    if (surf[v * 4 + 2] === M.epoxy.p) { put(0, i); continue; }
    put(2, i);
    if (z >= 32 && pos[v * 3 + 1] - stand[z - 32].y < 1.5) put(1, i);
  }
  const [floors, mirrored, rest] = lists.map((a, l) => a.slice(0, size[l]));
  return { ...k.arrays(), light, lit, floors, mirrored, rest, from, to, past: [road[0], mapZ(REACH), road[2], mapZ(PAVE)] };
}
