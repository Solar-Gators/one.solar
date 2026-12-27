/**
 * What grows and lies around the track: the plants of flat north Florida (tall open pines over palmetto, a few live oaks with moss,
 * sabal palms), and the pictures of them, of road and of grass. The pictures are our own drawings, made once by draw.js.
 */
const random = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Red, green: chance, set up so one look-up gives noise in three directions. Blue, alpha: clouds of noise, coarse and fine. It repeats. */
export function noiseTexture(T) {
  const n = 256, r = random(9), a = new Uint8Array(n * n * 4), chance = Uint8Array.from({ length: n * n }, () => r() * 256);
  const grid = (m) => { const g = Float32Array.from({ length: m * m }, r); return (x, y) => { const u = x * m / n, v = y * m / n, i = Math.floor(u), j = Math.floor(v), s = (u - i) ** 2 * (3 - 2 * (u - i)), t = (v - j) ** 2 * (3 - 2 * (v - j)), at = (p, q) => g[(q % m) * m + (p % m)]; return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t; }; };
  const sets = [[4, 8, 16, 32, 64], [16, 32, 64, 128]].map((ms) => ms.map(grid));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = (y * n + x) * 4;
    a[k] = chance[y * n + x];
    a[k + 1] = chance[((y - 17 + n) % n) * n + ((x - 37 + n) % n)];
    sets.forEach((set, c) => { let s = 0, w = 0.5, all = 0; for (const f of set) { s += f(x, y) * w; all += w; w *= 0.5; } a[k + 2 + c] = Math.min(255, Math.max(0, ((s / all - 0.5) * 1.7 + 0.5) * 255)); });
  }
  const t = new T.DataTexture(a, n, n);
  Object.assign(t, { wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, magFilter: T.LinearFilter, minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true, needsUpdate: true });
  return t;
}

/** Where each plant is on the sheet: left, top, width, height (of 2048 by 1024). */
export const CELL = { pine: [0, 0, 384, 1024], pine2: [384, 0, 384, 1024], oak: [768, 0, 768, 700], palm: [1536, 0, 512, 700], palmetto: [768, 704, 384, 320], tuft: [1152, 704, 384, 320], shrub: [1536, 704, 512, 320] };

/** The four pictures. The plants' colour is carried on under their clear parts, so no dark edges show from afar. */
export async function pictures(T, sharp) {
  const get = async (name, back) => {
    const bits = await createImageBitmap(await (await fetch(new URL(`${name}.webp`, import.meta.url))).blob(), { premultiplyAlpha: 'none' }), c = document.createElement('canvas'), w = c.width = bits.width, h = c.height = bits.height, x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(bits, 0, 0);
    const p = x.getImageData(0, 0, w, h).data;
    if (back) for (let i = 0; i < p.length; i += 4) if (p[i + 3] < 8) { p[i] = back[0]; p[i + 1] = back[1]; p[i + 2] = back[2]; p[i + 3] = 0; }
    const t = new T.DataTexture(new Uint8Array(p.buffer), w, h);
    return Object.assign(t, { wrapS: T.RepeatWrapping, wrapT: back ? T.ClampToEdgeWrapping : T.RepeatWrapping, colorSpace: T.SRGBColorSpace, magFilter: T.LinearFilter, minFilter: T.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: sharp, needsUpdate: true });
  };
  const [plants, woods, road, grass] = await Promise.all([get('plants', [58, 68, 38]), get('woods', [54, 64, 38]), get('road'), get('grass')]);
  return { plants, woods, road, grass };
}

/** Where they stand: [x, z, width, height, cell or strip, tint]. few: a phone's share. The pit garages' ground (x -20 to 20, z -5 to -17) stays clear. */
export function plantsOut(few) {
  const r = random(1234), out = [], put = (kind, x, z, h, tint = 0.86 + r() * 0.28) => { const c = CELL[kind]; out.push([x, z, h * c[2] / c[3] * (r() < 0.5 ? 1 : -1), h, c[0] / 2048, c[1] / 1024, c[2] / 2048, c[3] / 1024, tint, 0]); };
  const free = (x, z) => { const bend = Math.max(Math.abs(x) - 7, 0), road = z + 0.0045 * bend * bend; return Math.abs(road) > 7.5 && !(Math.abs(x) < 24 && z < 0 && z > -21); };
  const some = (n, near, far, make) => { for (let i = 0, k = 0; i < n * (few ? 0.5 : 1) && k < 9000; k++) { const a = r() * Math.PI * 2, d = near + (far - near) * Math.sqrt(r()), x = Math.cos(a) * d, z = Math.sin(a) * d; if (!free(x, z) || Math.abs(z) < (d > 30 ? 16 : 0)) continue; make(x, z, d); i++; } };
  // pines stand in loose groups, with palmetto and bushes at their feet
  some(26, 46, 120, (cx, cz, d) => { for (let i = 0; i < 3 + r() * 6; i++) { const x = cx + (r() - 0.5) * 24, z = cz + (r() - 0.5) * 16; if (Math.hypot(x, z) < 40 || !free(x, z)) continue; put(r() < 0.55 ? 'pine' : 'pine2', x, z, 13 + r() * 9); for (let k = 0; k < 3; k++) put(r() < 0.7 ? 'palmetto' : 'shrub', x + (r() - 0.5) * 11, z + (r() - 0.5) * 7, 1.1 + r() * 1.5); } void d; });
  for (const [x, z, h] of [[-46, -44, 12], [58, -52, 13], [34, 58, 12], [-70, 40, 13]]) put('oak', x, z, h, 0.95);
  for (const [x, z, h] of [[-30, -27, 7.5], [29, -30, 8.5], [33.5, -27.5, 6.8], [-41, 27, 8], [47, 30, 7.5], [-14, 33, 8]]) put('palm', x, z, h, 1);
  some(420, 62, 125, (x, z) => { if (Math.abs(z) > 46) put(r() < 0.7 ? 'palmetto' : 'shrub', x, z, 0.9 + r() * 1.7); });   // the field is mown up to the woods
  some(1100, 5.5, 15, (x, z) => put('tuft', x, z, 0.05 + r() * r() * r() * (z > 0 ? 0.1 : 0.26), 1.25 + r() * 0.5));
  for (const side of [-1, 1]) for (let i = 0; i < (few ? 200 : 520); i++) { const x = (r() - 0.5) * 60, b = Math.max(Math.abs(x) - 7, 0), z = side * (5.45 + r() * r() * 2.6) - 0.0045 * b * b; if (side > 0 || Math.abs(x) > 21) put('tuft', x, z, side > 0 ? 0.05 + r() * 0.08 : 0.07 + r() * 0.17, 1.1 + r() * 0.5); }   // left long along the kerb
  // three rows of far woods, one behind the other
  for (const [d, h, n] of [[128, 13, 18], [178, 18, 20], [250, 25, 22]]) for (let i = 0; i < n; i++) { const laps = Math.max(2, Math.round(2 * Math.PI * d / (h * 8))), a = i / n * Math.PI * 2, w = 2.16 * Math.PI * d / n; out.push([Math.cos(a) * d, Math.sin(a) * d, w * 0.93, h, i * laps / n + d * 0.137, 0, laps / n, 1, 0.9, 1]); }
  return out;
}
