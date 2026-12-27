/**
 * Shapes for the garages (pit.js): boxes with worn edges, tubes, wheels, cloth. Everything becomes one mesh. Metres; x right, y up, z to
 * the track, 0 at the doors. What a thing is made of is M: colour, roughness, metal, and the pattern pit-look.js draws on it.
 */

/** Patterns, by number, as pit-look.js knows them. */
export const P = { plain: 0, block: 1, epoxy: 2, ribs: 3, slats: 4, brushed: 5, carbon: 6, wood: 7, rubber: 8, cloth: 9, print: 10, screen: 11, lamp: 12, apron: 13, strip: 14, sign: 15, holes: 16, render: 17, cells: 18 };
const m = (c, r = 0.6, metal = 0, p = P.plain) => ({ c, r, m: metal, p });
export const M = {
  block: m('#d9dad4', 0.62, 0, P.block), epoxy: m('#73787c', 0.24, 0, P.epoxy), roof: m('#5b6066', 0.7), ceiling: m('#b9bcbd', 0.9, 0, P.ribs), render: m('#d3cec1', 0.86, 0, P.render), frame: m('#3a4047', 0.45, 0.3), cap: m('#8d9297', 0.42, 0.7), slats: m('#aeb3b6', 0.42, 0.55, P.slats), clad: m('#a9aeb0', 0.5, 0.25, P.ribs),
  steel: m('#a3a8ab', 0.34, 0.9, P.brushed), dull: m('#7c8287', 0.55, 0.7), chrome: m('#d5d8da', 0.14, 1), alu: m('#c3c7ca', 0.3, 0.85, P.brushed), black: m('#16181b', 0.5), satin: m('#25282c', 0.38), grey: m('#5d6369', 0.55), pale: m('#c9ccce', 0.5), white: m('#e6e6e1', 0.36), gel: m('#eceae2', 0.14),
  orange: m('#e0560f', 0.36), red: m('#a81c16', 0.3), blue: m('#1f4c8f', 0.42), navy: m('#14294a', 0.4), yellow: m('#e0a80f', 0.42), green: m('#1f6d45', 0.5), teal: m('#2f7f86', 0.5), foam: m('#6fa6cf', 0.9), mat: m('#2a4f7d', 0.8, 0, P.rubber), brass: m('#b98a3a', 0.32, 0.9), copper: m('#b8683a', 0.3, 0.95),
  rubber: m('#17181a', 0.82, 0, P.rubber), carbon: m('#2a2e32', 0.28, 0, P.carbon), cloth: m('#33383d', 0.55, 0, P.carbon), kevlar: m('#b58d2c', 0.7, 0, P.carbon), glass: m('#dfe3e2', 0.7, 0, P.carbon), film: m('#9fc0ae', 0.16, 0, P.cloth), rag: m('#a03a30', 0.95, 0, P.cloth), canvas: m('#e4e0d2', 0.95, 0, P.cloth),
  ply: m('#b98f5e', 0.62, 0, P.wood), pine: m('#cfa66d', 0.7, 0, P.wood), card: m('#a67c4e', 0.92), holes: m('#dadcd9', 0.6, 0, P.holes), print: m('#ffffff', 0.55, 0, P.print), screen: m('#ffffff', 0.12, 0, P.screen), lamp: m('#ffffff', 0.5, 0, P.lamp), strip: m('#f26b1d', 0.4, 0, P.strip), sign: m('#14294a', 0.8, 0, P.sign), lampOut: m('#fff3df', 0.5, 0, P.strip), apron: m('#a3a198', 0.86, 0, P.apron), cells: m('#141d3a', 0.16, 0, P.cells),
};

const bytes = new Map();
/** A colour as the square root of its light, in bytes: dark ones keep their steps. */
const tintOf = (hex) => { let t = bytes.get(hex); if (!t) bytes.set(hex, t = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return Math.round(Math.sqrt(c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 255); })); return t; };

/** rough: a phone, so no worn edges and rounder things with fewer sides. prints: where each picture is (pit-look.js). */
export function builder({ rough, prints }) {
  const solids = [];
  let index = new Uint32Array(131072), corners = 0;
  let room = 32768, total = 0, pos = new Float32Array(room * 3), nor = new Int8Array(room * 3), tint = new Uint8Array(room * 4), surf = new Uint8Array(room * 4), uv = new Float32Array(room * 2), part = new Uint16Array(room);
  const more = () => { room *= 2; [pos, nor, tint, surf, uv, part] = [pos, nor, tint, surf, uv, part].map((a) => { const b = new a.constructor(a.length * 2); b.set(a); return b; }); };
  let at = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], zone = 0, one = 0, lo = null, hi = null;
  const turn = (rx, ry, rz) => { const [a, b, c, d, e, f] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)]; return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c]; };
  /** r: turned by [x, y, z] about where it stands. */
  const within = (x, y, z, r, fn) => {
    const was = at, q = r ? turn(...r) : null, n = at.slice();
    for (let i = 0; i < 3; i++) { const [a, b, c] = [was[i * 3], was[i * 3 + 1], was[i * 3 + 2]]; n[9 + i] = was[9 + i] + a * x + b * y + c * z; if (q) for (let k = 0; k < 3; k++) n[i * 3 + k] = a * q[k] + b * q[3 + k] + c * q[6 + k]; }
    at = n; fn(); at = was;
  };
  const vert = (x, y, z, a, b, c, mat, u = 0, v = 0) => {
    const X = at[0] * x + at[1] * y + at[2] * z + at[9], Y = at[3] * x + at[4] * y + at[5] * z + at[10], Z = at[6] * x + at[7] * y + at[8] * z + at[11], l = Math.hypot(a, b, c) || 1;
    if (total === room) more();
    const i = total * 3, j = total * 4, t = tintOf(mat.c), k = 127 / l;
    pos[i] = X; pos[i + 1] = Y; pos[i + 2] = Z; nor[i] = (at[0] * a + at[1] * b + at[2] * c) * k; nor[i + 1] = (at[3] * a + at[4] * b + at[5] * c) * k; nor[i + 2] = (at[6] * a + at[7] * b + at[8] * c) * k;
    tint[j] = t[0]; tint[j + 1] = t[1]; tint[j + 2] = t[2]; tint[j + 3] = 255; surf[j] = mat.r * 255; surf[j + 1] = mat.m * 255; surf[j + 2] = mat.p; surf[j + 3] = zone; uv[total * 2] = u; uv[total * 2 + 1] = v; part[total] = one;
    if (lo) { if (X < lo[0]) lo[0] = X; if (Y < lo[1]) lo[1] = Y; if (Z < lo[2]) lo[2] = Z; if (X > hi[0]) hi[0] = X; if (Y > hi[1]) hi[1] = Y; if (Z > hi[2]) hi[2] = Z; }
    return total++;
  };
  const quad = (a, b, c, d) => { if (corners + 6 > index.length) { const was = index; index = new Uint32Array(was.length * 2); index.set(was); } const i = corners; index[i] = a; index[i + 1] = b; index[i + 2] = c; index[i + 3] = a; index[i + 4] = c; index[i + 5] = d; corners += 6; };
  /** One thing: keeps light from what's behind it, if it's large enough (ghost: never). */
  const thing = (fn, ghost) => { one++; lo = [1e9, 1e9, 1e9]; hi = [-1e9, -1e9, -1e9]; fn(); const s = hi.map((x, i) => x - lo[i]).sort((a, b) => a - b); if (!ghost && s[1] > 0.09 && s[2] > 0.2) solids.push([one, zone, ...lo, ...hi]); lo = hi = null; };
  const AX = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];

  const kit = {
    solids, rough, get index() { return index.subarray(0, corners); },
    get pos() { return pos; }, get nor() { return nor; }, get surf() { return surf; }, get part() { return part; },
    count: () => total, arrays: () => ({ pos: pos.slice(0, total * 3), nor: nor.slice(0, total * 3), tint: tint.slice(0, total * 4), surf: surf.slice(0, total * 4), uv: uv.slice(0, total * 2) }),
    /** What comes next is of this garage (its number), inside it or not. */
    zone(i, inside) { zone = i + (inside ? 32 : 0); },
    at: within,
    /** Only where there's power for small things. */
    fine(fn) { if (!rough) fn(); },
    /** Stands on y. o.c: how much its edges are worn round. o.r: turned about its foot. */
    box(w, h, d, x, y, z, mat, o = {}) {
      const s = [w / 2, h / 2, d / 2], c = rough || o.c === 0 || w + h + d < 0.4 ? 0 : Math.min(o.c ?? 0.006, w / 3, h / 3, d / 3);
      within(x, y, z, o.r, () => thing(() => within(0, h / 2, 0, null, () => {
        for (const [i, j, k] of AX) for (const e of [-1, 1]) {
          const nu = k === 0 || s[j] < 0.3 || rough ? 1 : Math.ceil(s[j] / 0.2), nv = s[k] < 0.3 || rough ? 1 : Math.ceil(s[k] / 0.2), g = i === 1 && e > 0 ? [nu, nv] : [1, 1], ids = [], p = [0, 0, 0], n = [0, 0, 0];
          n[i] = e;
          for (let a = 0; a <= g[0]; a++) for (let b = 0; b <= g[1]; b++) { p[i] = e * s[i]; p[j] = (s[j] - c) * (a / g[0] * 2 - 1); p[k] = (s[k] - c) * (b / g[1] * 2 - 1); ids.push(vert(...p, ...n, mat)); }
          for (let a = 0; a < g[0]; a++) for (let b = 0; b < g[1]; b++) { const q = a * (g[1] + 1) + b, r = q + g[1] + 1; e > 0 ? quad(ids[q], ids[r], ids[r + 1], ids[q + 1]) : quad(ids[q], ids[q + 1], ids[r + 1], ids[r]); }
          if (c) for (const f of [-1, 1]) {   // the worn edge between side i and side j
            const y1 = [], n1 = [0, 0, 0]; n1[i] = e; n1[j] = f;
            for (const v of [-1, 1]) for (const w2 of [0, 1]) { p[i] = e * (s[i] - (w2 ? c : 0)); p[j] = f * (s[j] - (w2 ? 0 : c)); p[k] = v * (s[k] - c); y1.push(vert(...p, ...n1, mat)); }
            e * f > 0 ? quad(y1[0], y1[1], y1[3], y1[2]) : quad(y1[0], y1[2], y1[3], y1[1]);
          }
        }
      }), o.ghost));
    },
    /** Turned round an axis: steps are [radius, how far along]. axis: 'y' stands on y; 'x' and 'z' lie, centred there. */
    turned(steps, x, y, z, mat, { axis = 'y', n = 20, ghost, r } = {}) {
      const k = rough ? Math.max(6, n >> 1) : n, lay = axis === 'x' ? [0, 0, -Math.PI / 2] : axis === 'z' ? [Math.PI / 2, 0, 0] : null;
      within(x, y, z, r, () => within(0, 0, 0, lay, () => thing(() => {
        for (let i = 0; i + 1 < steps.length; i++) {
          const [r1, h1] = steps[i], [r2, h2, mat2] = steps[i + 1], a = h2 - h1, b = r1 - r2, from = total;
          if (!a && !b) continue;
          for (let q = 0; q <= k; q++) { const t = q / k * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); vert(r1 * c, h1, r1 * s, c * a, b, s * a, mat2 || mat); vert(r2 * c, h2, r2 * s, c * a, b, s * a, mat2 || mat); }
          for (let q = 0; q < k; q++) { const v = from + q * 2; quad(v, v + 1, v + 3, v + 2); }
        }
      }, ghost)));
    },
    /** A round bar or a drum. */
    drum(r, h, x, y, z, mat, o = {}) { const e = Math.min(0.012, r / 5, h / 5), y0 = o.axis && o.axis !== 'y' ? -h / 2 : 0; kit.turned([[0, y0], [r - e, y0], [r, y0 + e], [r, y0 + h - e], [r - e, y0 + h], [0, y0 + h]], x, y, z, mat, o); },
    /** A pipe, hose or wire through these points, bent smoothly. */
    pipe(points, r, mat, o = {}) {
      const n = rough ? 4 : o.n || 5, steps = o.straight ? 1 : rough ? 3 : o.steps || 5, line = [], P2 = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
      for (let i = 0; i + 1 < points.length; i++) for (let s = 0; s < steps; s++) { const t = s / steps, [a, b, c, d] = [P2(i - 1), P2(i), P2(i + 1), P2(i + 2)]; line.push([0, 1, 2].map((k) => (o.straight ? b[k] + (c[k] - b[k]) * t : 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)))); }
      line.push(points.at(-1));
      thing(() => {
        const from = total; let u = [0, 0, 0];
        line.forEach((p, i) => {
          const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], d = b.map((x, k) => x - a[k]), l = Math.hypot(...d) || 1, t = d.map((x) => x / l);
          if (!i) u = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
          const k = u[0] * t[0] + u[1] * t[1] + u[2] * t[2]; u = u.map((x, j) => x - k * t[j]); const q = Math.hypot(...u) || 1; u = u.map((x) => x / q);
          const v = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
          for (let j = 0; j <= n; j++) { const w = j / n * Math.PI * 2, c = Math.cos(w), s = Math.sin(w), e = [0, 1, 2].map((g) => u[g] * c + v[g] * s); vert(p[0] + e[0] * r, p[1] + e[1] * r, p[2] + e[2] * r, ...e, mat); }
        });
        for (let i = 0; i + 1 < line.length; i++) for (let j = 0; j < n; j++) { const v = from + i * (n + 1) + j; quad(v, v + 1, v + n + 2, v + n + 1); }
      }, true);
    },
    /** A bent surface: fn(u, v), both 0 to 1, says where. both: seen from behind too. */
    sheet(nu, nv, fn, mat, { both, ghost } = {}) {
      if (rough) { nu = Math.max(2, nu >> 1); nv = Math.max(2, nv >> 1); }
      thing(() => {
        for (const side of both ? [1, -1] : [1]) {
          const from = total, h = 0.004;
          for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
            const u = i / nu, v = j / nv, p = fn(u, v), a = fn(Math.min(1, u + h), v), a0 = fn(Math.max(0, u - h), v), b = fn(u, Math.min(1, v + h)), b0 = fn(u, Math.max(0, v - h)), d = a.map((x, k) => x - a0[k]), e = b.map((x, k) => x - b0[k]);
            vert(...p, (d[1] * e[2] - d[2] * e[1]) * side, (d[2] * e[0] - d[0] * e[2]) * side, (d[0] * e[1] - d[1] * e[0]) * side, mat, u, v);
          }
          for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const q = from + i * (nv + 1) + j, r = q + nv + 1; side > 0 ? quad(q, r, r + 1, q + 1) : quad(q, q + 1, r + 1, r); }
        }
      }, ghost);
    },
    /** A picture on a flat face, looking to +z; its foot at y. */
    print(name, w, h, x, y, z, mat = M.print, r) {
      const [a, b, c, d] = prints[name];
      within(x, y, z, r, () => thing(() => quad(vert(-w / 2, 0, 0, 0, 0, 1, mat, a, d), vert(w / 2, 0, 0, 0, 0, 1, mat, c, d), vert(w / 2, h, 0, 0, 0, 1, mat, c, b), vert(-w / 2, h, 0, 0, 0, 1, mat, a, b)), true));
    },
    /** Floor, walls and paving: a flat piece whose light is in the light picture, at map [u0, v0, u1, v1]. o: a corner, a and b: its sides. */
    flat(o, a, b, mat, map) {
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], c = [[0, 0], [1, 0], [1, 1], [0, 1]];
      one++;
      quad(...c.map(([u, v]) => { const i = vert(...o.map((x, k) => x + a[k] * u + b[k] * v), ...n, mat, map ? map[0] + (map[2] - map[0]) * u : 0, map ? map[1] + (map[3] - map[1]) * v : 0); if (map) tint[i * 4 + 3] = 0; return i; }));
    },
  };
  return kit;
}
