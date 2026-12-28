/**
 * What stands in the garages (pit.js), at its real size, from pit-build.js's shapes. FILL[kind](k, room): room is { w, d, small }, x from
 * -w / 2 to w / 2, the doors at z = 0 and the back wall at z = -d. Only decoration: nothing here is the team's real equipment.
 */
import { M, P } from './pit-build.js';

const { PI } = Math;
/** The same mess every time. */
const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

// ---- things more than one garage has
function table(k, w, d, h, x, z, { top = M.ply, leg = M.dull, shelf = true, r = 0 } = {}) {
  k.at(x, 0, z, [0, r, 0], () => {
    k.box(w, 0.045, d, 0, h - 0.045, 0, top);
    for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.05, h - 0.045, 0.05, a * (w / 2 - 0.07), 0, b * (d / 2 - 0.07), leg);
    for (const b of [-1, 1]) k.box(w - 0.18, 0.05, 0.03, 0, h - 0.11, b * (d / 2 - 0.07), leg);
    if (shelf) k.box(w - 0.16, 0.025, d - 0.16, 0, 0.18, 0, M.grey);
  });
}
function chest(k, x, z, mat = M.red, r = 0, w = 0.95) {
  k.at(x, 0, z, [0, r, 0], () => {
    for (const a of [-1, 1]) for (const b of [-1, 1]) k.drum(0.055, 0.035, a * (w / 2 - 0.1), 0.055, b * 0.17, M.rubber, { axis: 'x', n: 12 });
    k.box(w, 0.82, 0.48, 0, 0.12, 0, mat, { c: 0.012 });
    k.box(w + 0.02, 0.03, 0.5, 0, 0.94, 0, M.rubber);
    let y = 0.15;
    for (const h of [0.2, 0.16, 0.12, 0.1, 0.1]) { k.box(w - 0.07, h - 0.012, 0.015, 0, y, 0.242, mat, { ghost: true }); k.box(w - 0.12, 0.016, 0.022, 0, y + h - 0.034, 0.256, M.chrome, { ghost: true }); y += h; }
    k.fine(() => { k.pipe([[w / 2, 0.8, -0.16], [w / 2 + 0.06, 0.82, -0.12], [w / 2 + 0.06, 0.82, 0.12], [w / 2, 0.8, 0.16]], 0.012, M.chrome); k.print('label', 0.14, 0.05, -w / 2 + 0.16, 0.845, 0.252); });
  });
}
/** A narrow solar car wheel. */
function wheel(k, x, y, z, { axis = 'z', r, cover = true } = {}) {
  k.at(x, y, z, r, () => {
    const R = 0.279, o = { axis, n: 32 };
    k.turned([[R - 0.055, -0.042], [R - 0.02, -0.047], [R - 0.004, -0.028], [R, 0], [R - 0.004, 0.028], [R - 0.02, 0.047], [R - 0.055, 0.042]], 0, 0, 0, M.rubber, o);
    k.turned([[0.03, -0.03], [R - 0.075, -0.036], [R - 0.055, -0.044], [R - 0.055, 0.044], [R - 0.075, 0.036], [0.05, 0.03]], 0, 0, 0, cover ? M.carbon : M.alu, o);
    k.turned([[0, -0.055], [0.045, -0.055], [0.05, -0.04], [0.05, 0.04], [0.045, 0.055], [0, 0.055]], 0, 0, 0, M.chrome, { axis, n: 14, ghost: true });
  });
}
function monitor(k, name, x, y, z, w = 0.56, r = 0) {
  k.at(x, y, z, [0, r, 0], () => {
    const h = w * 0.58;
    k.box(0.22, 0.012, 0.17, 0, 0, 0, M.satin); k.box(0.04, 0.2, 0.03, 0, 0.01, -0.03, M.satin);
    k.box(w, h, 0.03, 0, 0.13, 0, M.black); k.print(name, w - 0.022, h - 0.026, 0, 0.144, 0.0162, M.screen);
  });
}
function laptop(k, name, x, y, z, r = 0) {
  k.at(x, y, z, [0, r, 0], () => { k.box(0.34, 0.016, 0.23, 0, 0, 0, M.grey); k.fine(() => k.box(0.29, 0.003, 0.1, 0, 0.016, -0.03, M.black, { ghost: true })); k.at(0, 0.016, -0.11, [-0.3, 0, 0], () => { k.box(0.34, 0.225, 0.01, 0, 0, 0, M.black); k.print(name, 0.32, 0.205, 0, 0.01, 0.0062, M.screen); }); });
}
function chair(k, x, z, r, mat = M.satin) {
  k.at(x, 0, z, [0, r, 0], () => {
    for (let i = 0; i < 5; i++) { const a = i / 5 * PI * 2; k.pipe([[0, 0.1, 0], [Math.sin(a) * 0.27, 0.065, Math.cos(a) * 0.27]], 0.018, M.black, { straight: true }); k.drum(0.03, 0.03, Math.sin(a) * 0.27, 0.03, Math.cos(a) * 0.27, M.rubber, { axis: 'x', n: 8, ghost: true }); }
    k.drum(0.025, 0.36, 0, 0.08, 0, M.dull, { n: 10 }); k.box(0.46, 0.07, 0.45, 0, 0.44, 0, mat, { c: 0.03 }); k.box(0.42, 0.46, 0.05, 0, 0.6, 0.21, mat, { c: 0.02, r: [0.14, 0, 0] });
  });
}
function stool(k, x, z) { k.drum(0.17, 0.05, x, 0.6, z, M.satin, { n: 18 }); for (let i = 0; i < 4; i++) { const a = i * PI / 2 + 0.6; k.pipe([[x + Math.sin(a) * 0.11, 0.6, z + Math.cos(a) * 0.11], [x + Math.sin(a) * 0.2, 0, z + Math.cos(a) * 0.2]], 0.013, M.chrome, { straight: true }); } }
function boxes(k, x, y, z, seed = 7, n = 3) { const d = dice(seed); let h = y; for (let i = 0; i < n; i++) { const w = 0.46 - i * 0.07, t = 0.2 + d() * 0.12; k.box(w, t, 0.34 - i * 0.03, x + (d() - 0.5) * 0.06, h, z, M.card, { r: [0, (d() - 0.5) * 0.4, 0] }); k.box(0.05, 0.003, 0.345 - i * 0.03, x, h + t, z, M.pine, { ghost: true, c: 0 }); h += t + 0.003; } }
function bin(k, x, z, mat = M.blue) { k.turned([[0, 0.01], [0.17, 0.01], [0.21, 0.6], [0.225, 0.62], [0.2, 0.62], [0.17, 0.25], [0, 0.25]], x, 0, z, mat, { n: 18 }); }
export function cone(k, x, z, s = 1, y = 0) { k.box(0.3 * s, 0.03, 0.3 * s, x, y, z, M.orange, { c: 0.008, r: [0, x * 3, 0] }); k.turned([[0.115 * s, 0.03], [0.075 * s, 0.2 * s], [0.074 * s, 0.2 * s, M.white], [0.05 * s, 0.32 * s, M.white], [0.05 * s, 0.32 * s, M.orange], [0.022 * s, 0.47 * s, M.orange], [0, 0.47 * s, M.orange]], x, y, z, M.orange, { n: 16 }); }
function fireBottle(k, x, y, z) { k.drum(0.075, 0.42, x, y, z, M.red, { n: 16 }); k.drum(0.03, 0.06, x, y + 0.42, z, M.black, { n: 10 }); k.pipe([[x, y + 0.45, z], [x + 0.08, y + 0.44, z + 0.03], [x + 0.1, y + 0.25, z + 0.04]], 0.012, M.black); }
/** Steel shelves with whatever is on them. put(y, i): one shelf. */
function rack(k, w, d, h, x, z, n, put, r = 0) { k.at(x, 0, z, [0, r, 0], () => { for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.035, h, 0.035, a * w / 2, 0, b * d / 2, M.navy); for (let i = 0; i < n; i++) { const y = 0.14 + i * (h - 0.2) / (n - 1); k.box(w, 0.035, d, 0, y, 0, M.steel); put(y + 0.036, i); } }); }
function tubs(k, y, w, z, seed, cols = [M.blue, M.red, M.yellow, M.blue]) { const d = dice(seed), n = Math.floor(w / 0.2); for (let i = 0; i < n; i++) if (d() > 0.12) k.box(0.17, 0.11 + 0.05 * Math.round(d()), 0.27, -w / 2 + (i + 0.5) * w / n, y, z, cols[Math.floor(d() * cols.length)], { c: 0.015 }); }
function cans(k, y, w, z, seed) { const d = dice(seed), n = Math.floor(w / 0.17), c = [M.white, M.steel, M.yellow, M.white, M.teal]; for (let i = 0; i < n; i++) if (d() > 0.2) { const r = 0.045 + d() * 0.035; k.drum(r, 0.13 + d() * 0.13, -w / 2 + (i + 0.5) * w / n, y, z + (d() - 0.5) * 0.1, c[Math.floor(d() * 5)], { n: 14 }); } }
/** A bench vice, its handle to the front. */
function vice(k, x, y, z, r, mat = M.blue) { k.at(x, y, z, r, () => { k.box(0.14, 0.05, 0.16, 0, 0, 0, mat); k.box(0.12, 0.13, 0.1, 0, 0.04, -0.04, mat); k.box(0.14, 0.09, 0.05, 0, 0.09, 0.08, mat); k.drum(0.012, 0.18, 0, 0.09, 0.18, M.chrome, { axis: 'z', n: 8 }); k.drum(0.007, 0.16, 0, 0.09, 0.26, M.chrome, { axis: 'x', n: 6 }); }); }
/** A 3D printer at work: a dark frame, a light in its top, the plate, and a part (made: () => ..., from the plate up) under the hot end. */
function printer(k, x, y, z, high, made, r = 0) {
  k.at(x, y, z, [0, r, 0], () => {
    const w = 0.5, d = 0.46, h = 0.58;
    k.box(w, 0.09, d, 0, 0, 0, M.satin, { c: 0.01 }); k.box(w, 0.05, d, 0, h - 0.05, 0, M.satin, { c: 0.01 });
    for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.035, h - 0.14, 0.035, a * (w / 2 - 0.0175), 0.09, b * (d / 2 - 0.0175), M.satin, { ghost: true });
    k.box(w - 0.07, h - 0.14, 0.01, 0, 0.09, -d / 2 + 0.008, M.pale); k.box(w - 0.1, 0.012, 0.03, 0, h - 0.063, d / 2 - 0.05, M.lamp, { ghost: true, c: 0 });
    k.box(0.36, 0.014, 0.34, 0, 0.125, 0, M.steel); k.box(0.02, 0.03, 0.3, 0, 0.094, 0, M.black, { ghost: true });
    const top = 0.139 + high;
    for (const b of [-1, 1]) k.drum(0.008, w - 0.05, 0, top + 0.075 + b * 0.012, b * 0.02 - 0.03, M.chrome, { axis: 'x', n: 8, ghost: true });
    k.box(0.075, 0.1, 0.07, 0.03, top + 0.035, 0.005, M.orange, { ghost: true }); k.turned([[0.004, 0], [0.014, 0.022], [0.014, 0.036]], 0.03, top, 0.005, M.brass, { n: 8, ghost: true });
    k.fine(() => { k.pipe([[0.03, top + 0.13, 0], [0.06, h - 0.06, -0.04], [0.02, h + 0.05, -0.14], [-0.02, h + 0.02, -0.24]], 0.005, M.white); for (const a of [-1, 1]) k.box(0.04, 0.02, 0.3, a * 0.17, -0.012, 0, M.rubber, { ghost: true }); });
    k.box(0.15, 0.062, 0.012, 0.14, 0.014, d / 2 + 0.004, M.black, { ghost: true }); k.print('digits', 0.125, 0.045, 0.14, 0.022, d / 2 + 0.0112, M.screen);
    k.at(0, 0.139, 0, null, made);
  });
}
/** Spools of filament on a bar along the wall: the colours show between their flanges. */
function filament(k, x, y, z, n, seed, gap = 0.125) {
  const q = dice(seed), c = [M.orange, M.white, M.blue, M.yellow, M.green, M.black, M.red, M.teal];
  k.drum(0.012, n * gap + 0.08, x, y, z, M.steel, { axis: 'x', n: 8, ghost: true }); for (const s of [-1, 1]) k.box(0.02, 0.05, z < 0 ? 0.16 : 0.1, x + s * (n * gap / 2 + 0.03), y - 0.025, z - 0.05, M.navy, { ghost: true });
  for (let i = 0; i < n; i++) { const m = c[(i * 3 + seed) % 8], r = 0.066 + q() * 0.028; k.turned([[0.03, -0.044], [0.1, -0.044], [0.1, -0.038], [r, -0.037, M.satin], [r, 0.037, m], [0.1, 0.038, M.satin], [0.1, 0.044, M.satin], [0.03, 0.044, M.satin]], x + (i - (n - 1) / 2) * gap, y, z, M.satin, { axis: 'x', n: 14 }); }
}
/** A board with holes and the hand tools that hang on it. x: its middle, y: its foot. */
function toolBoard(k, x, y, z, w, h) {
  k.box(w, h, 0.03, x, y, z, M.holes); for (const e of [0, h]) k.box(w + 0.04, 0.03, 0.045, x, y + e - 0.015, z + 0.005, M.steel, { ghost: true });
  const f = z + 0.035, at = (i, n) => x + ((i + 0.5) / n - 0.5) * (w - 0.08), up = y + h - 0.09;
  for (let i = 0; i < 4; i++) { const a = at(i, 8), l = 0.32 - i * 0.045; k.box(0.017, l, 0.009, a, up - l, f, M.chrome, { ghost: true }); for (const b of [0, l]) k.drum(0.021, 0.012, a, up - b, f, M.chrome, { axis: 'z', n: 10, ghost: true }); }   // spanners
  { const a = at(5, 8); k.box(0.026, 0.32, 0.02, a, up - 0.3, f, M.pine, { ghost: true }); k.box(0.14, 0.05, 0.042, a, up - 0.01, f + 0.005, M.dull, { ghost: true }); }   // a hammer
  { const a = at(7, 8); for (const s of [-1, 1]) { k.box(0.016, 0.17, 0.012, a + s * 0.018, up - 0.25, f, M.red, { r: [0, 0, s * 0.12], ghost: true }); k.box(0.017, 0.07, 0.012, a + s * 0.009, up - 0.075, f, M.dull, { ghost: true }); } }   // pliers
  for (let i = 0; i < 4; i++) { const a = at(i, 8); k.box(0.012, 0.15, 0.012, a, y + 0.1, f, M.chrome, { ghost: true }); k.drum(0.02, 0.11, a, y + 0.25, f + 0.005, [M.orange, M.blue, M.orange, M.yellow][i], { n: 10, ghost: true }); }   // screwdrivers
  k.box(w * 0.38, 0.045, 0.02, at(5.7, 8), y + 0.12, f, M.yellow, { ghost: true }); k.box(0.045, 0.2, 0.02, at(5.7, 8) - w * 0.19 + 0.022, y + 0.12, f, M.yellow, { ghost: true });   // a square
}
/** Sheets of stock standing in a rack, the tall ones behind. */
function sheets(k, x, z, r, s = 1) {
  k.at(x, 0, z, [0, r, 0], () => {
    for (const a of [-1, 1]) { k.box(0.05, 0.05, 0.5, a * 0.36 * s, 0, 0, M.navy); k.box(0.04, 0.62, 0.04, a * 0.36 * s, 0.05, -0.22, M.navy); } k.box(0.76 * s, 0.04, 0.04, 0, 0.6, -0.22, M.navy);
    [[1.62, 0.8, M.ply, 0.018], [1.45, 0.72, M.alu, 0.008], [1.24, 0.78, M.carbon, 0.01], [1.06, 0.6, M.orange, 0.012], [0.84, 0.7, M.pine, 0.02]].forEach(([h, w, m, t], i) => k.box(w * s, h, t, (i % 2 ? 0.05 : -0.03) * s, 0.05, -0.16 + i * 0.075, m, { r: [-0.07, 0, 0], c: 0.002 }));
  });
}
/** What the printers make: a duct, a bracket with its hole, and a small car. All stand on y = 0. */
const PARTS = {
  duct: (k, m) => k.turned([[0.085, 0], [0.09, 0.012], [0.062, 0.06], [0.05, 0.11], [0.058, 0.155], [0.05, 0.155], [0.042, 0.11]], 0, 0, 0, m, { n: 24, ghost: true }),
  bracket(k, m) { k.box(0.2, 0.016, 0.13, 0, 0, 0, m, { ghost: true }); for (const s of [-1, 1]) k.box(0.05, 0.12, 0.02, s * 0.05, 0.016, -0.02, m, { ghost: true, r: [0, 0, s * 0.18] }); k.turned([[0.03, -0.016], [0.05, -0.016], [0.05, 0.016], [0.03, 0.016], [0.03, -0.016]], 0, 0.14, -0.02, m, { axis: 'z', n: 20, ghost: true }); },
  car(k, m) { k.sheet(12, 6, (u, v) => { const a = u * 2 - 1, half = 0.085 * Math.sqrt(Math.max(0, 1 - Math.abs(a) ** 2.6)), b = v * 2 - 1; return [a * 0.2, 0.02 + 0.045 * Math.sqrt(Math.max(0, 1 - Math.abs(b) ** 3)) * Math.sqrt(Math.max(0, 1 - Math.abs(a) ** 3)) + 0.05 * Math.exp(-(((a + 0.2) / 0.24) ** 2) - (b / 0.45) ** 2), -b * half]; }, m, { ghost: true, both: true }); for (const a of [-0.11, 0.1]) for (const s of [-1, 1]) k.drum(0.022, 0.012, a, 0.022, s * 0.055, M.black, { axis: 'z', n: 10, ghost: true }); },
};
/** Lines through the air: what hangs or lies about. */
const cable = (k, pts, mat = M.black, r = 0.011) => k.pipe(pts, r, mat, { n: 5 });

const FILL = {
  // Aero & Composites: an upper shell in its mould under a vacuum bag, cloth on rolls, resin, a foam plug
  bodywork(k, { w, d, small }) {
    const x0 = small ? -0.1 : -0.75, z0 = -d * 0.5, s = small ? 0.68 : 1;
    k.at(x0, 0, z0, [0, 0.1, 0], () => {
      for (const x of [-0.95, 0.95]) { k.box(0.09, 0.05, 1.15, x * s, 0.72, 0, M.pine); for (const b of [-1, 1]) for (const e of [-1, 1]) k.pipe([[x * s + e * 0.03, 0.73, b * 0.42], [x * s + e * 0.2, 0, b * 0.5]], 0.022, M.pine, { straight: true, n: 4 }); k.box(0.3, 0.05, 0.03, x * s, 0.3, 0.46, M.pine); }
      k.box(3 * s, 0.05, 1.42, 0, 0.77, 0, M.ply);
      // the shell: long and low, like a drop from above
      const shape = (u, v, grow) => { const a = u * 2 - 1, half = (0.56 + grow) * Math.sqrt(Math.max(0, 1 - Math.abs(a) ** 2.6)) * (1 - 0.18 * a), b = v * 2 - 1; const hump = 0.17 * Math.exp(-(((a + 0.16) / 0.26) ** 2) - (b / 0.42) ** 2); return [a * (1.33 + grow) * s, 0.83 + (0.17 + grow * 0.3) * Math.pow(Math.max(0, 1 - Math.abs(b) ** 3), 0.6) * Math.sqrt(Math.max(0, 1 - Math.abs(a) ** 3)) + hump, -b * half]; };
      k.sheet(26, 16, (u, v) => shape(u, v, 0), M.gel, { ghost: true });
      // half of it still under the film, with its tape and a breather line
      k.sheet(22, 16, (u, v) => { const p = shape(0.44 + u * 0.56, v, 0.035), f = Math.sin(u * 41 + v * 9) * Math.sin(v * 33 - u * 11); return [p[0], p[1] + 0.012 + f * 0.007, p[2]]; }, M.film, { ghost: true });
      k.fine(() => k.pipe([[-0.12 * s, 0.83, 0.6], [-0.14 * s, 1.03, 0.36], [-0.15 * s, 1.17, 0], [-0.14 * s, 1.03, -0.36], [-0.12 * s, 0.83, -0.6]], 0.013, M.yellow));
      k.drum(0.035, 0.05, 0.55 * s, 1.0, 0.1, M.brass, { n: 12 });
      cable(k, [[0.55 * s, 1.05, 0.1], [0.75 * s, 1.18, 0.35], [1.2 * s, 0.95, 0.74], [1.3 * s, 0.4, 0.86], [1.25 * s, 0.12, 1.0]], M.red, 0.014);
    });
    // the vacuum pump and its catch pot
    k.at(x0 + 1.3 * s, 0, z0 + 1.12, [0, -0.5, 0], () => { k.box(0.42, 0.05, 0.2, 0, 0.02, 0, M.black); k.drum(0.085, 0.24, -0.06, 0.17, 0, M.blue, { axis: 'x', n: 18 }); k.box(0.14, 0.16, 0.14, 0.13, 0.07, 0, M.alu); k.drum(0.02, 0.1, 0.13, 0.22, 0, M.black, { n: 8 }); k.drum(0.075, 0.25, 0.32, 0, 0.02, M.steel, { n: 18 }); });
    if (!small) {
      // cloth on a stand, one length pulled down
      k.at(w / 2 - 0.72, 0, -d * 0.6, [0, -0.38, 0], () => {
        for (const a of [-1, 1]) { k.box(0.05, 1.86, 0.05, a * 0.62, 0, 0, M.navy); k.box(0.05, 0.05, 0.62, a * 0.62, 0, 0, M.navy); }
        [[1.68, 0.11, M.cloth], [1.27, 0.13, M.glass], [0.86, 0.09, M.kevlar], [0.47, 0.13, M.cloth]].forEach(([y, r, c]) => { k.drum(0.024, 1.3, 0, y, 0, M.dull, { axis: 'x', n: 10, ghost: true }); k.drum(r, 1.06, 0, y, 0, c, { axis: 'x', n: 24 }); });
        k.sheet(6, 10, (u, v) => [-0.53 + u * 1.06, 1.68 - v * (0.62 + u * 0.05), 0.112 + 0.02 * Math.sin(v * 5 + u * 3)], M.cloth, { both: true });
      });
      k.box(0.5, 0.36, 1.05, -w / 2 + 0.36, 0, -1.25, M.foam, { r: [0, 0.12, 0] }); k.box(0.4, 0.22, 0.75, -w / 2 + 0.35, 0.36, -1.3, M.foam, { r: [0, -0.1, 0] });
      k.drum(0.29, 0.86, w / 2 - 0.5, 0, -0.95, M.blue, { n: 24 }); k.fine(() => { for (const y of [0.28, 0.57]) k.turned([[0.29, y - 0.012], [0.302, y], [0.29, y + 0.012]], w / 2 - 0.5, 0, -0.95, M.blue, { n: 24, ghost: true }); k.print('resin', 0.26, 0.2, w / 2 - 0.53, 0.32, -0.655, M.print, [0, -0.06, 0]); });
    }
    if (!small) k.at(-w / 2 + 1.05, 0, -0.95, [0, 0.35, 0], () => {   // two wheel covers, trimmed and waiting on a trolley
      k.box(0.95, 0.03, 0.55, 0, 0.62, 0, M.grey); k.box(0.95, 0.03, 0.55, 0, 0.16, 0, M.grey); for (const a of [-1, 1]) for (const b of [-1, 1]) { k.box(0.03, 0.6, 0.03, a * 0.45, 0.06, b * 0.25, M.dull); k.drum(0.04, 0.03, a * 0.45, 0.04, b * 0.25, M.rubber, { axis: 'x', n: 10 }); }
      for (const x of [-0.24, 0.24]) k.sheet(12, 8, (a, b) => { const t = a * 2 - 1, q = b * 2 - 1, f = Math.sqrt(Math.max(0, 1 - Math.abs(t) ** 2.4)); return [x + q * 0.1 * f, 0.65 + 0.24 * f * Math.sqrt(1 - q * q), t * 0.3]; }, x < 0 ? M.carbon : M.gel, { both: true });
      k.drum(0.05, 0.16, -0.25, 0.175, 0, M.white, { n: 12 }); k.box(0.3, 0.12, 0.3, 0.2, 0.175, 0, M.card);
    });
    // the shelf on the wall: resin, cups, brushes; finished panels leaning under it
    const sw = small ? 1.6 : 2.6, sx = small ? 0 : -1.1;
    k.box(sw, 0.03, 0.32, sx, 1.52, -d + 0.2, M.pine); cansAt(k, sx, 1.55, sw, -d + 0.2, 11);
    k.at(small ? 1.0 : -2.5, 0, -d + 0.3, [-0.16, 0, 0], () => k.sheet(8, 12, (u, v) => [-0.3 + u * 0.6 * (1 - v * 0.35), v * 1.36, 0.1 * Math.sin(u * PI)], M.carbon, { both: true }));
    if (!small) { k.at(0.95, 0, -d + 0.5, [0, 0.62, 0], () => { k.box(0.34, 0.03, 0.62, 0, 0, 0, M.black); k.sheet(22, 1, (u, v) => { const t = u * 2 - 1, a = 1 - Math.abs(t), th = 0.42 * (0.2969 * Math.sqrt(a) - 0.126 * a - 0.3516 * a ** 2 + 0.2843 * a ** 3 - 0.1036 * a ** 4) * 1.35; return [t > 0 ? th : -th, 0.03 + v * 1.3, 0.28 - a * 0.56]; }, M.gel, { both: true }); k.box(0.2, 0.035, 0.6, 0, 1.33, 0, M.carbon, { c: 0.01 }); k.box(0.215, 0.05, 0.6, 0, 0.42, 0, M.orange, { ghost: true, c: 0.02 }); }); k.print('plan', 1.1, 0.62, 0.55, 1.42, -d + 0.075); }
  },

  // Mechanical: tools on their board, a corner of the suspension on the bench, wheels, an axle on stands, a press
  workshop(k, { w, d, small }) {
    const bw = small ? 2.3 : 3.5, bx = small ? 0.1 : -0.75, bz = -d + 0.5;
    k.box(bw, 1.0, 0.03, bx, 1.12, -d + 0.09, M.holes); k.box(bw + 0.05, 0.03, 0.05, bx, 1.1, -d + 0.1, M.steel); k.box(bw + 0.05, 0.03, 0.05, bx, 2.12, -d + 0.1, M.steel);
    const z = -d + 0.125, r = dice(5);
    let x = bx - bw / 2 + 0.12;
    for (let i = 0; i < 9; i++, x += 0.085) { const h = 0.44 - i * 0.032; k.box(0.014, h, 0.008, x, 1.98 - h, z, M.chrome, { ghost: true }); k.drum(0.019, 0.012, x, 1.98 - h, z, M.chrome, { axis: 'z', n: 10, ghost: true }); k.drum(0.017, 0.012, x, 1.98, z, M.chrome, { axis: 'z', n: 10, ghost: true }); }   // spanners, long to short
    x += 0.08;
    for (let i = 0; i < 5; i++, x += 0.1) { k.box(0.012, 0.2, 0.012, x, 1.58, z, M.chrome, { ghost: true }); k.drum(0.019, 0.12, x, 1.78, z + 0.01, [M.orange, M.black, M.orange, M.yellow, M.black][i], { n: 10, ghost: true }); }   // screwdrivers
    if (!small) {
      for (let i = 0; i < 2; i++, x += 0.22) { k.box(0.024, 0.34, 0.02, x, 1.56, z + 0.01, i ? M.black : M.pine, { ghost: true }); k.box(0.13, 0.045, 0.04, x, 1.88, z + 0.015, M.dull, { ghost: true }); }   // hammers
      for (let i = 0; i < 3; i++, x += 0.15) for (const s of [-1, 1]) { k.box(0.014, 0.18, 0.012, x + s * 0.016, 1.62, z, i % 2 ? M.red : M.blue, { r: [0, 0, s * 0.12], ghost: true }); k.box(0.016, 0.07, 0.012, x + s * 0.01, 1.8, z, M.dull, { ghost: true }); }   // pliers
      k.box(0.62, 0.05, 0.03, x + 0.2, 1.86, z, M.orange, { r: [0, 0, 0.05], ghost: true }); k.box(0.4, 0.05, 0.03, x + 0.2, 1.66, z, M.yellow, { ghost: true });   // a level and a square
      k.fine(() => { for (let i = 0; i < 12; i++) k.drum(0.012 + i * 0.0012, 0.05, bx - bw / 2 + 0.16 + i * 0.06, 1.3, z + 0.03, M.chrome, { n: 10, ghost: true }); k.box(0.76, 0.015, 0.06, bx - bw / 2 + 0.49, 1.285, z + 0.03, M.red, { ghost: true }); });
      k.turned([[0.06, 0], [0.1, 0], [0.1, 0.04], [0.06, 0.04]], bx + 1.4, 1.4, z - 0.02, M.yellow, { axis: 'z', n: 18, ghost: true });
    }
    table(k, bw, 0.72, 0.9, bx, bz + 0.05, { top: M.ply });
    // a vice, and an upright with its arms and spring
    vice(k, bx - bw / 2 + 0.32, 0.9, bz + 0.27);
    k.at(bx + (small ? 0.35 : 0.1), 0.9, bz + 0.12, [0, 0.25, 0], () => {
      k.box(0.07, 0.3, 0.09, 0, 0.03, 0, M.alu, { c: 0.02 }); k.drum(0.07, 0.07, 0.06, 0.18, 0, M.steel, { axis: 'x', n: 16 });
      for (const y of [0.07, 0.3]) for (const s of [-1, 1]) k.pipe([[-0.02, y, 0], [-0.55, y + 0.03, s * 0.17]], 0.014, M.satin, { straight: true });
      k.pipe([[-0.08, 0.1, 0.02], [-0.42, 0.46, 0.02]], 0.02, M.chrome, { straight: true, n: 8 });
      const coil = []; for (let i = 0; i <= 40; i++) { const t = i / 40, a = t * PI * 12; coil.push([-0.13 - 0.23 * t + Math.sin(a) * 0.03, 0.153 + 0.245 * t + Math.sin(a) * 0.03, 0.02 + Math.cos(a) * 0.043]); } k.pipe(coil, 0.007, M.orange, { straight: true, n: 5 });
    });
    k.fine(() => { k.box(0.34, 0.07, 0.2, bx + bw / 2 - 0.55, 0.9, bz, M.blue); k.drum(0.05, 0.13, bx + bw / 2 - 0.2, 0.9, bz + 0.1, M.yellow, { n: 12 }); k.sheet(5, 5, (u, v) => [bx + 0.72 + u * 0.25 + v * 0.03, 0.91 + 0.012 * Math.sin(u * 9 + v * 7) ** 2, bz + 0.3 - v * 0.2], M.rag, { ghost: true }); for (let i = 0; i < 4; i++) k.box(0.17, 0.007, 0.018, bx + 0.6 + i * 0.05, 0.9, bz - 0.05 + i * 0.07, M.chrome, { r: [0, r() * 3, 0], ghost: true }); });
    // the front axle on stands
    const ax = small ? -0.25 : -0.95, az = -d * 0.42;
    k.at(ax, 0, az, [0, 0.16, 0], () => {
      const h = small ? 0.62 : 0.95;
      k.box(h * 1.5, 0.06, 0.1, 0, 0.58, -0.09, M.alu); k.box(h * 1.5, 0.06, 0.1, 0, 0.58, 0.12, M.alu); for (const x of [-0.4, 0, 0.4]) k.box(0.05, 0.05, 0.22, x * h, 0.585, 0.015, M.alu);
      for (const s of [-1, 1]) { wheel(k, s * (h + 0.12), 0.6, 0, { axis: 'x', cover: s < 0 }); k.drum(0.03, 0.16, s * (h + 0.02), 0.6, 0, M.steel, { axis: 'x', n: 12 }); for (const y of [0.52, 0.7]) for (const q of [-0.13, 0.13]) k.pipe([[s * h * 0.72, 0.61, q], [s * (h + 0.02), y, 0]], 0.013, M.satin, { straight: true }); k.pipe([[s * h * 0.6, 0.86, 0.02], [s * (h - 0.04), 0.55, 0.02]], 0.028, M.orange, { straight: true, n: 10 });
        for (const a of [-1, 1]) for (const b of [-1, 1]) k.pipe([[s * h * 0.45, 0.42, 0.01], [s * h * 0.45 + a * 0.15, 0, 0.01 + b * 0.15]], 0.016, M.red, { straight: true, n: 4 }); k.drum(0.022, 0.2, s * h * 0.45, 0.39, 0.01, M.chrome, { n: 10 }); }
      k.pipe([[-h * 0.7, 0.67, 0.2], [0, 0.69, 0.2], [h * 0.7, 0.67, 0.2]], 0.013, M.chrome, { straight: true });
    });
    chest(k, small ? 1.05 : 1.45, small ? -1.3 : -d * 0.45, M.red, -0.3, small ? 0.7 : 1.05);
    if (small) return;
    k.fine(() => k.at(1.45, 0.97, -d * 0.45, [0, -0.3, 0], () => { k.box(0.3, 0.09, 0.17, -0.2, 0, 0, M.orange); k.drum(0.04, 0.2, 0.25, 0, 0.05, M.blue, { n: 12 }); k.box(0.24, 0.012, 0.03, 0.1, 0, 0.16, M.chrome, { r: [0, 0.5, 0] }); }));
    // spare wheels against the wall, and a press
    k.at(w / 2 - 0.34, 0, -1.2, [0, -PI / 2 + 0.1, 0], () => { for (let i = 0; i < 3; i++) wheel(k, i * 0.36 - 0.4, 0.28, i * 0.04, { r: [-0.16, 0.12 * i, 0], cover: i !== 1 }); });
    k.at(w / 2 - 0.72, 0, -d + 0.42, null, () => { for (const s of [-1, 1]) { k.box(0.09, 1.72, 0.09, s * 0.36, 0, 0, M.blue); k.box(0.09, 0.06, 0.6, s * 0.36, 0, 0, M.blue); } for (const y of [0.72, 1.6]) for (const z2 of [-0.05, 0.05]) k.box(0.82, 0.14, 0.03, 0, y, z2, M.blue); k.drum(0.07, 0.3, 0, 1.36, 0, M.dull, { n: 16 }); k.drum(0.035, 0.24, 0, 1.14, 0, M.chrome, { n: 12 }); k.box(0.3, 0.05, 0.16, 0, 0.86, 0, M.steel); k.print('gauge', 0.12, 0.12, 0.24, 1.42, 0.07); });
    // spare parts by the left wall, wheels hung over them, and a jack
    k.at(-w / 2 + 0.3, 0, -2.5, [0, PI / 2, 0], () => rack(k, 1.3, 0.42, 1.25, 0, 0, 3, (y, i) => (i === 1 ? cans(k, y, 1.2, 0, 31) : tubs(k, y, 1.24, 0, 17 + i))));
    for (const z2 of [-2.2, -2.85]) { wheel(k, -w / 2 + 0.12, 1.75, z2, { axis: 'x', cover: z2 < -2.5 }); k.box(0.1, 0.02, 0.02, -w / 2 + 0.06, 1.79, z2, M.steel, { ghost: true }); }
    k.at(-1.7, 0, -0.85, [0, 0.9, 0], () => { for (const s of [-1, 1]) { k.box(0.6, 0.1, 0.03, 0, 0.05, s * 0.11, M.red); k.drum(0.05, 0.04, 0.26, 0.05, s * 0.13, M.dull, { axis: 'z', n: 12 }); k.drum(0.035, 0.03, -0.27, 0.035, s * 0.11, M.dull, { axis: 'z', n: 10 }); } k.box(0.5, 0.05, 0.12, 0.02, 0.13, 0, M.red, { r: [0, 0, 0.12] }); k.drum(0.06, 0.03, 0.24, 0.19, 0, M.steel, { n: 14 }); k.pipe([[-0.25, 0.14, 0], [-0.75, 0.82, 0]], 0.016, M.black, { straight: true, n: 8 }); });
    fireBottle(k, 1.35, 0.75, -d + 0.17);
  },

  // Electrical: two benches of instruments, the harness on its board, spools of wire, a rack with its lights
  screens(k, { w, d, small }) {
    const bw = small ? 2.2 : 3.3, bx = small ? -0.1 : -0.95, bz = -d + 0.62;
    table(k, bw, 0.8, 0.78, bx, bz, { top: M.pale, leg: M.navy, shelf: false });
    k.box(bw * 0.34, 0.006, 0.5, bx + bw * 0.31, 0.78, bz + 0.08, M.mat, { ghost: true });
    k.box(bw, 0.03, 0.26, bx, 1.4, -d + 0.2, M.pale); for (const s of [-1, 1]) k.box(0.03, 0.62, 0.24, bx + s * (bw / 2 - 0.03), 0.78, -d + 0.2, M.navy);
    monitor(k, 'track', bx - bw * 0.36, 0.78, bz - 0.06, 0.6, 0.2); monitor(k, 'lines', bx - bw * 0.15, 0.78, bz - 0.12, 0.6, 0);
    if (!small) monitor(k, 'bars', bx + bw * 0.06, 0.78, bz - 0.06, 0.6, -0.2);
    k.fine(() => { for (const x of [-0.36, -0.13]) { k.box(0.42, 0.016, 0.13, bx + bw * x, 0.78, bz + 0.24, M.satin); k.box(0.055, 0.02, 0.09, bx + bw * x + 0.3, 0.78, bz + 0.24, M.black, { c: 0.01 }); } k.drum(0.04, 0.09, bx + 0.12, 0.78, bz + 0.26, M.orange, { n: 14 }); });
    // on the shelf: an oscilloscope, a supply, a meter; below on the mat the iron and a board under work
    const sx = bx + bw * 0.27;
    k.at(sx - 0.1, 1.43, -d + 0.21, null, () => { k.box(0.38, 0.21, 0.15, 0, 0, 0, M.pale); k.print('scope', 0.36, 0.19, 0, 0.01, 0.0765, M.screen); k.box(0.24, 0.16, 0.2, 0.38, 0, 0, M.grey); k.print('supply', 0.225, 0.145, 0.38, 0.008, 0.1015, M.screen); });
    k.fine(() => tubsAt(k, bx - bw * 0.2, 1.43, bw * 0.52, -d + 0.2, 3));
    k.at(bx + bw * 0.4, 0.786, bz + 0.02, null, () => { k.box(0.13, 0.11, 0.15, 0, 0, 0, M.blue); k.print('digits', 0.09, 0.04, 0, 0.055, 0.0765, M.screen); k.turned([[0.055, 0], [0.05, 0.02], [0.02, 0.025]], -0.18, 0, 0.05, M.black, { n: 12 }); k.pipe([[-0.18, 0.02, 0.05], [-0.13, 0.13, 0.1], [-0.11, 0.17, 0.12]], 0.011, M.yellow); cable(k, [[0, 0.03, 0.08], [-0.05, 0.01, 0.17], [-0.12, 0.12, 0.13]], M.black, 0.005); });
    k.box(0.26, 0.012, 0.18, bx + bw * 0.25, 0.79, bz + 0.16, M.green); k.print('board', 0.255, 0.175, bx + bw * 0.25, 0.8035, bz + 0.2475, M.print, [-PI / 2, 0, 0]);
    k.pipe([[bx + bw * 0.46, 0.78, bz - 0.25], [bx + bw * 0.46, 1.2, bz - 0.2], [bx + bw * 0.38, 1.28, bz], [bx + bw * 0.28, 1.12, bz + 0.12]], 0.022, M.black, { n: 8 }); k.turned([[0.03, 0], [0.09, -0.07]], bx + bw * 0.28, 1.13, bz + 0.12, M.satin, { n: 16 });   // the fume arm
    chair(k, bx - bw * 0.24, bz + 0.78, 0.35); if (!small) chair(k, bx + bw * 0.2, bz + 0.86, -0.5, M.blue);
    k.print('wide', small ? 1.4 : 2.0, small ? 0.42 : 0.56, small ? -0.1 : bx - 0.25, 1.56 + (small ? 0.1 : 0.06), -d + 0.1, M.screen);
    if (!small) k.box(2.05, 0.61, 0.03, bx - 0.25, 1.595, -d + 0.08, M.black);
    // spools
    const rod = (x, y, z, n, seed) => { const q = dice(seed), c = [M.red, M.black, M.yellow, M.blue, M.green, M.orange, M.white]; k.drum(0.01, n * 0.12 + 0.06, x, y, z, M.steel, { axis: 'x', n: 6, ghost: true }); for (let i = 0; i < n; i++) { const X = x + (i - (n - 1) / 2) * 0.12, m2 = c[Math.floor(q() * 7)]; k.turned([[0.012, -0.045], [0.075, -0.045], [0.075, -0.038], [0.04 + q() * 0.03, -0.037, m2], [0.055, 0.037, m2], [0.075, 0.038, M.satin], [0.075, 0.045, M.satin], [0.012, 0.045, M.satin]], X, y, z, M.satin, { axis: 'x', n: 16 }); } };
    const hx = small ? 1.05 : 1.55;
    // the harness, laid out on a board on its easel
    k.at(hx, 0, small ? -1.5 : -d * 0.48, [0, -0.3, 0], () => {
      const W = small ? 0.8 : 1.5, H = small ? 0.7 : 0.95;
      for (const s of [-1, 1]) { k.box(0.05, 1.6, 0.05, s * W * 0.36, 0, -0.09, M.pine, { r: [-0.09, 0, 0] }); k.box(0.05, 0.05, 0.6, s * W * 0.36, 0, -0.2, M.pine); }
      k.at(0, 0.66, 0, [-0.1, 0, 0], () => {
        k.box(W, H, 0.03, 0, 0, 0, M.ply);
        const C = [M.red, M.black, M.yellow, M.blue, M.orange, M.green], X = W * 0.42;
        C.forEach((c, i) => { const y = H * 0.5 + (i - 2.5) * 0.013, e = H * (0.14 + i * 0.145); k.pipe([[-X, H * 0.5 + (i - 2.5) * 0.05, 0.03], [-X * 0.6, y, 0.03], [0, y, 0.03 + (i % 2) * 0.012], [X * 0.3 + i * 0.03 * W, y + (e - y) * 0.15, 0.03], [X * 0.62, e, 0.03], [X, e, 0.03]], 0.0085, c, { n: 5 }); k.box(0.07, 0.045, 0.03, X, e - 0.022, 0.018, i % 2 ? M.black : M.white, { ghost: true }); });
        k.box(0.08, 0.32 * H + 0.05, 0.035, -X, H * 0.32, 0.018, M.black); k.pipe([[-X * 0.4, H * 0.5, 0.03], [-X * 0.45, H * 0.78, 0.03], [-X * 0.1, H * 0.86, 0.03]], 0.009, M.red); k.box(0.12, 0.09, 0.03, -X * 0.02, H * 0.82, 0.018, M.alu, { ghost: true });
        k.fine(() => k.print('note', 0.2, 0.14, -X * 0.7, H * 0.06, 0.017));
      });
    });
    if (small) return;
    // the rack
    k.at(w / 2 - 0.42, 0, -d + 0.45, [0, -0.06, 0], () => { k.box(0.62, 1.92, 0.66, 0, 0, 0, M.black, { c: 0.012 }); for (let i = 0; i < 9; i++) { const y = 0.2 + i * 0.18; k.box(0.5, 0.15, 0.02, 0, y, 0.33, i % 4 === 2 ? M.grey : M.satin); k.print(i % 3 ? 'leds' : 'digits', i % 3 ? 0.3 : 0.12, 0.035, i % 3 ? 0.06 : -0.12, y + 0.06, 0.342, M.screen); } k.fine(() => { for (let i = 0; i < 4; i++) cable(k, [[0.2 - i * 0.04, 0.45 + i * 0.18, 0.34], [0.26, 0.6 + i * 0.12, 0.4], [0.18 - i * 0.05, 0.85 + i * 0.18, 0.34]], [M.blue, M.yellow, M.blue, M.orange][i], 0.006); }); });
    k.at(1.72, 0, -d + 0.2, null, () => { k.box(0.95, 0.04, 0.05, 0, 1.96, -0.1, M.navy); rod(0, 1.82, 0, 6, 4); rod(0, 1.6, 0, 7, 9); rod(0, 1.38, 0, 6, 15); for (const s of [-1, 1]) k.box(0.025, 0.72, 0.05, s * 0.46, 1.26, -0.06, M.navy); });
    k.at(-w / 2 + 0.42, 0, -1.5, [0, PI / 2 - 0.15, 0], () => { k.box(0.62, 0.62, 0.45, 0, 0, 0, M.navy); laptop(k, 'lines', 0, 0.62, 0.02, -0.15); });
    k.at(-w / 2 + 0.28, 0, -2.75, [0, PI / 2, 0], () => rack(k, 1.15, 0.42, 1.7, 0, 0, 4, (y, i) => (i === 2 ? (k.box(0.4, 0.13, 0.3, -0.3, y, 0, M.grey), k.box(0.36, 0.09, 0.3, 0.2, y, 0, M.pale)) : tubs(k, y, 1.08, 0, 41 + i * 3, [M.pale, M.blue, M.black, M.orange]))));
    k.fine(() => { cable(k, [[0.7, 0.02, -d * 0.52], [0.2, 0.015, -2.1], [-0.35, 0.015, -2.5], [-0.6, 0.02, -3.2], [-0.7, 0.05, -4]], M.orange, 0.01); boxes(k, 2.35, 0, -1.0, 21, 3); });
  },

  // Powertrain: cells on a rubber-topped bench, the charger, a hub motor on its test stand, a string of solar cells, and the warnings
  battery(k, { w, d, small }) {
    const bw = small ? 1.9 : 2.7, bx = small ? -0.45 : -1.25, bz = small ? -d + 0.75 : -d * 0.56;
    table(k, bw, 0.85, 0.86, bx, bz, { top: M.pine, leg: M.navy, r: small ? 0 : 0.06 });
    k.at(bx, 0.86, bz, [0, small ? 0 : 0.06, 0], () => {
      k.box(bw - 0.06, 0.014, 0.8, 0, 0, 0, M.orange, { c: 0.004 });
      const n = small ? 3 : 4;
      for (let i = 0; i < n; i++) k.at((i - (n - 1) / 2) * 0.5 + (i === n - 1 ? 0.09 : 0), 0.014, -0.08, [0, i === n - 1 ? -0.2 : 0, 0], () => {
        k.box(0.42, 0.05, 0.5, 0, 0, 0, M.black, { c: 0.008 });
        for (const s of [-1, 1]) k.box(0.012, 0.13, 0.5, s * 0.205, 0.05, 0, i === 2 ? M.white : M.navy);
        const c = k.rough ? 3 : 6, r2 = k.rough ? 3 : 7, step = 0.38 / c;
        for (let a = 0; a < c; a++) for (let b = 0; b < r2; b++) k.turned([[step * 0.44, 0.05], [step * 0.44, 0.118], [step * 0.4, 0.12, M.white], [0.008, 0.121, M.steel]], (a - (c - 1) / 2) * step, 0, (b - (r2 - 1) / 2) * 0.48 / r2, i === 1 ? M.teal : M.green, { n: 8, ghost: true });
        if (i !== n - 1) for (let a = 0; a < c; a += 2) k.box(step * 1.55, 0.006, 0.47, (a - (c - 1) / 2 + 0.5) * step, 0.122, 0, i % 2 ? M.steel : M.copper, { c: 0, ghost: true });
        if (i !== n - 1) for (const s of [-1, 1]) k.pipe([[s * 0.13, 0.13, 0.2], [s * 0.13, 0.2, 0.27], [s * 0.13 + 0.12, 0.17, 0.33], [s * 0.13 + 0.25, 0.14, 0.24]], 0.013, M.orange);
      });
      k.fine(() => { k.box(0.13, 0.05, 0.2, -bw / 2 + 0.2, 0.014, 0.28, M.yellow, { c: 0.012 }); k.print('digits', 0.1, 0.05, -bw / 2 + 0.2, 0.0655, 0.25, M.screen, [-PI / 2, 0, 0]); cable(k, [[-bw / 2 + 0.24, 0.03, 0.36], [-bw / 2 + 0.5, 0.02, 0.36], [-bw / 2 + 0.55, 0.16, 0.2]], M.red, 0.005); for (const s of [0, 1]) k.sheet(6, 4, (u, v) => [bw / 2 - 0.35 + s * 0.13 + v * 0.1, 0.02 + 0.03 * Math.sin(u * PI) * Math.sin(v * PI), 0.36 - u * 0.3], M.red, { ghost: true, both: true }); });
    });
    // signs and drawings on the back wall
    k.print('volts', 0.42, 0.42, small ? 1.15 : 0.35, 1.52, -d + 0.08); k.print('notice', 0.34, 0.46, small ? -1.1 : -0.15, 1.5, -d + 0.08);
    if (!small) { k.box(1.24, 0.74, 0.03, -1.6, 1.36, -d + 0.08, M.alu); k.print('pack', 1.18, 0.68, -1.6, 1.39, -d + 0.098); }
    // the charger: a tall cabinet with its meters, orange leads to the bench
    const cx = small ? 1.12 : w / 2 - 0.5, cz = small ? -d + 0.5 : -d + 0.45;
    k.at(cx, 0, cz, [0, small ? 0 : -0.1, 0], () => { k.box(0.66, 1.7, 0.55, 0, 0.08, 0, M.white, { c: 0.02 }); k.box(0.6, 0.08, 0.48, 0, 0, 0, M.black); k.print('charge', 0.44, 0.26, 0, 1.36, 0.277, M.screen); k.print('volts', 0.2, 0.2, -0.16, 1.02, 0.277); k.drum(0.032, 0.03, 0.16, 1.1, 0.285, M.red, { axis: 'z', n: 14 }); for (let i = 0; i < 7; i++) k.box(0.46, 0.014, 0.012, 0, 0.3 + i * 0.05, 0.275, M.grey, { ghost: true, c: 0 }); });
    if (!small) cable(k, [[cx - 0.2, 0.9, cz + 0.28], [cx - 0.45, 0.35, cz + 0.5], [cx - 0.9, 0.03, cz + 0.65], [0.3, 0.03, -3.0], [0.0, 0.3, -2.75], [0.02, 0.92, -2.8]], M.orange, 0.018);
    if (small) return;
    // the motor on its stand, belted to a brake
    k.at(1.35, 0, -d * 0.42, [0, -0.42, 0], () => {
      k.box(1.25, 0.09, 0.62, 0, 0.28, 0, M.dull); for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.07, 0.28, 0.07, a * 0.55, 0, b * 0.24, M.dull); k.box(1.1, 0.05, 0.05, 0, 0.1, 0.24, M.dull);
      for (const s of [-1, 1]) k.box(0.06, 0.5, 0.05, -0.28 + s * 0.0, 0.37, s * 0.14, M.alu);
      k.turned([[0.03, -0.075], [0.09, -0.08], [0.235, -0.068], [0.25, -0.05], [0.25, 0.05], [0.235, 0.068], [0.09, 0.08], [0.03, 0.075]], -0.28, 0.8, 0.0, M.alu, { axis: 'z', n: 36 }); k.turned([[0.2, 0.0715], [0.2, 0.078], [0.12, 0.084], [0.12, 0.07]], -0.28, 0.8, 0, M.orange, { axis: 'z', n: 36, ghost: true }); k.drum(0.045, 0.24, -0.28, 0.8, 0, M.chrome, { axis: 'z', n: 14 });
      k.fine(() => { for (let i = 0; i < 12; i++) { const a = i / 12 * PI * 2; k.drum(0.009, 0.012, -0.28 + Math.cos(a) * 0.222, 0.8 + Math.sin(a) * 0.222, 0.066, M.black, { axis: 'z', n: 6, ghost: true }); } });
      k.box(0.4, 0.36, 0.36, 0.3, 0.37, 0, M.blue, { c: 0.02 }); k.drum(0.12, 0.05, 0.3, 0.62, 0.22, M.steel, { axis: 'z', n: 24 }); for (let i = 0; i < 6; i++) k.box(0.38, 0.03, 0.012, 0.3, 0.4 + i * 0.05, 0.185, M.navy, { ghost: true, c: 0 });
      for (const s of [-1, 1]) k.pipe([[-0.28, 0.8 + s * 0.1, 0.225], [0.3, 0.62 + s * 0.12, 0.225]], 0.008, M.rubber, { straight: true, n: 4 });
      cable(k, [[-0.4, 0.72, -0.08], [-0.62, 0.55, -0.2], [-0.8, 0.12, -0.2], [-1.0, 0.03, 0.1], [-1.3, 0.03, 0.05]], M.orange, 0.016);
      k.box(0.03, 0.62, 0.03, 0.58, 0.37, -0.2, M.satin); k.at(0.58, 0.98, -0.18, [0, 0.1, 0], () => { k.box(0.34, 0.23, 0.03, 0, 0, 0, M.black); k.print('bars', 0.32, 0.2, 0, 0.014, 0.0162, M.screen); });
    });
    // the pack's own box, open, on a trolley
    k.at(w / 2 - 0.75, 0, -0.85, [0, 0.25, 0], () => { k.box(1.0, 0.04, 0.62, 0, 0.3, 0, M.dull); for (const a of [-1, 1]) for (const b of [-1, 1]) k.drum(0.06, 0.04, a * 0.42, 0.06, b * 0.25, M.rubber, { axis: 'x', n: 12 }); for (const a of [-1, 1]) { k.box(0.04, 0.24, 0.02, a * 0.42, 0.07, 0.25, M.dull); k.box(0.94, 0.26, 0.018, 0, 0.34, a * 0.27, M.carbon); k.box(0.018, 0.26, 0.54, a * 0.46, 0.34, 0, M.carbon); } k.box(0.9, 0.01, 0.52, 0, 0.345, 0, M.kevlar, { ghost: true }); k.print('volts', 0.13, 0.13, -0.3, 0.4, 0.281); });
    // a string of solar cells leaning at the side
    k.at(-w / 2 + 0.2, 0.02, -1.55, [0, PI / 2 - 0.05, 0], () => k.at(0, 0, 0, [-0.13, 0, 0], () => { k.box(1.5, 1.05, 0.02, 0, 0, 0, M.white); k.print('one', 1.45, 1.0, 0, 0.025, 0.0115, M.cells); }));
    fireBottle(k, 0.95, 0.72, -d + 0.17);
    k.fine(() => { for (const x of [-2.72, 0.24]) k.box(0.04, 0.95, 0.04, x, 0, -1.55, M.yellow); for (const y of [0.88]) k.pipe([[-2.72, y, -1.55], [-1.24, y - 0.14, -1.53], [0.24, y, -1.55]], 0.009, M.yellow); for (const x of [-2.72, 0.24]) k.drum(0.14, 0.03, x, 0, -1.55, M.black, { n: 16 }); });
  },

  // The scrutineers' bay: four scales and their ramps, the frame a car has to fit through, a height gauge, the checklist
  inspection(k, { w, d, small }) {
    const s = small ? 1 : 1.35, fx = small ? -0.35 : -0.7, fz = small ? -1.55 : -2.3;
    for (const x of [-1, 1]) { k.box(0.045, 1.72, 0.045, fx + x * 0.82 * s, 0, fz, M.alu); k.box(0.045, 0.045, 0.7, fx + x * 0.82 * s, 0, fz, M.alu); k.pipe([[fx + x * 0.82 * s, 0.4, fz], [fx + x * 0.82 * s, 0.04, fz + 0.3]], 0.014, M.dull, { straight: true }); k.box(0.06, 0.5, 0.012, fx + x * 0.82 * s, 1.0, fz + 0.03, M.orange); }
    k.box(1.64 * s + 0.05, 0.045, 0.045, fx, 1.72, fz, M.alu); k.box(1.64 * s - 0.05, 0.09, 0.012, fx, 1.6, fz + 0.005, M.orange); k.fine(() => k.print('rule', 1.3 * s, 0.05, fx, 1.62, fz + 0.013));
    for (const x of [-1, 1]) for (const z of [-0.95, 0.55]) { k.box(0.42, 0.06, 0.42, fx + x * 0.5 * s, 0, fz + z, M.alu, { c: 0.012 }); k.box(0.34, 0.006, 0.34, fx + x * 0.5 * s, 0.06, fz + z, M.rubber, { ghost: true }); k.box(0.38, 0.03, 0.3, fx + x * 0.5 * s, 0, fz + z + 0.36, M.yellow, { r: [0.09, 0, 0], c: 0.004 }); }
    k.fine(() => { for (const x of [-1, 1]) cable(k, [[fx + x * 0.3 * s, 0.03, fz + 0.55], [fx + x * 0.12, 0.015, fz + 0.1], [fx + 0.5, 0.015, fz - 0.6], [fx + 1.1 * s, 0.02, fz - 0.55]], M.black, 0.008); });
    // the readout on a trolley, and the gauge
    const tx = small ? 1.05 : 1.75;
    k.at(tx, 0, fz - (small ? 0.5 : 0.4), [0, -0.25, 0], () => { k.box(0.5, 0.03, 0.4, 0, 0.25, 0, M.grey); k.box(0.5, 0.03, 0.4, 0, 0.84, 0, M.grey); for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.03, 0.87, 0.03, a * 0.23, 0, b * 0.18, M.dull); k.box(0.4, 0.27, 0.05, 0, 0.88, 0, M.black, { r: [-0.25, 0, 0] }); k.at(0, 0.88, 0.0, [-0.25, 0, 0], () => k.print('scales', 0.37, 0.24, 0, 0.015, 0.027, M.screen)); k.box(0.3, 0.2, 0.25, 0, 0.28, 0, M.orange); });
    k.at(tx + (small ? 0.18 : 0.6), 0, -0.75, null, () => { k.drum(0.16, 0.03, 0, 0, 0, M.black, { n: 20 }); k.box(0.05, 1.55, 0.02, 0, 0.03, 0, M.white); k.print('ruler', 0.045, 1.5, 0, 0.05, 0.0112); k.box(0.42, 0.025, 0.05, -0.18, 0.98, 0, M.orange); k.box(0.09, 0.07, 0.05, 0, 0.96, 0, M.black); });
    // the checklist and the notices
    k.box(small ? 0.86 : 1.1, small ? 1.12 : 1.2, 0.03, small ? 0.72 : 0.4, 0.86, -d + 0.09, M.alu); k.print('list', small ? 0.8 : 1.04, small ? 1.06 : 1.14, small ? 0.72 : 0.4, 0.89, -d + 0.108);
    k.print('plan', small ? 0.95 : 1.4, small ? 0.54 : 0.8, small ? -0.62 : -1.5, 1.32, -d + 0.08);
    k.at(small ? -0.85 : -1.6, 0, -d + 0.36, null, () => { table(k, small ? 1.0 : 1.6, 0.5, 0.78, 0, 0, { top: M.white, leg: M.dull, shelf: false }); laptop(k, 'bars', 0.12, 0.78, 0.02, 0.2); k.box(0.22, 0.03, 0.3, -0.25, 0.78, 0.03, M.white, { r: [0, 0.2, 0] }); });
    cone(k, small ? -1.22 : -2.4, small ? -0.55 : -0.9, 0.9); if (!small) { cone(k, 1.0, -0.85, 0.9); chest(k, 2.2, -d + 0.5, M.blue, -0.1); }
  },

  // Where parts are made: 3D printers at work under their filament, a bench with a vice, hand tools on the wall, sheets to cut
  printing(k, { w, d, small }) {
    const n = small ? 2 : 3, bw = small ? 1.36 : 2.3, bx = small ? -0.33 : -0.75, bz = -d + 0.42, H = 0.84;
    table(k, bw, 0.68, H, bx, bz, { top: M.ply, leg: M.navy });
    const made = [[0.13, () => PARTS.duct(k, M.orange)], [0.17, () => PARTS.bracket(k, M.white)], [0.1, () => PARTS.car(k, M.blue)]];
    for (let i = 0; i < n; i++) printer(k, bx + (i - (n - 1) / 2) * (small ? 0.64 : 0.74), H, bz, ...made[i], small ? 0 : 0.05 * (1 - i));
    const rows = small ? [1.62, 1.86] : [1.68, 1.94];
    rows.forEach((y, j) => filament(k, bx, y, -d + 0.21, small ? 8 : 15, 3 + j * 4));
    // the bench along the right wall, its vice to the door
    const rx = w / 2 - 0.36, long = small ? 1.75 : 2.5, rz = -d + 0.12 + long / 2;
    table(k, long, 0.6, 0.88, rx, rz, { top: M.pine, leg: M.navy, r: PI / 2 });
    vice(k, rx - 0.02, 0.88, rz + long / 2 - 0.2, [0, -0.45, 0], M.red);
    k.at(rx + 0.02, 0.88, rz - 0.1, [0, -0.5, 0], () => PARTS.car(k, M.white));
    k.fine(() => { k.box(0.3, 0.006, 0.42, rx - 0.08, 0.88, rz + 0.22, M.mat, { ghost: true }); k.box(0.2, 0.008, 0.02, rx - 0.08, 0.887, rz + 0.25, M.chrome, { r: [0, 0.7, 0], ghost: true }); k.drum(0.045, 0.12, rx + 0.18, 0.88, rz - 0.45, M.yellow, { n: 12 }); k.box(0.2, 0.09, 0.3, rx, 0.206, rz, M.blue); });
    const tw = small ? 0.86 : 1.7;
    toolBoard(k, small ? 0.93 : 1.55, 1.2, -d + 0.09, tw, small ? 0.76 : 0.85);
    sheets(k, -w / 2 + (small ? 0.36 : 0.5), small ? -1.75 : -d + 1.9, small ? 0.95 : 0.85, small ? 0.8 : 1.15);
    if (small) return;
    k.at(-w / 2 + 0.3, 0, -1.1, [0, PI / 2, 0], () => rack(k, 1.1, 0.42, 1.5, 0, 0, 4, (y, i) => (i % 2 ? tubs(k, y, 1, 0, 4 + i) : cans(k, y, 1, 0, 8 + i))));
    laptop(k, 'lines', rx - 0.02, 0.88, rz - 0.75, -1.1); chair(k, 0.9, -d + 1.5, 0.5); boxes(k, w / 2 - 0.45, 0, -1.2, 5, 3);
  },
};
const cansAt = (k, x, y, w, z, seed) => k.at(x, 0, 0, null, () => cans(k, y, w, z, seed)), tubsAt = (k, x, y, w, z, seed) => k.at(x, 0, 0, null, () => tubs(k, y, w, z, seed));

/** Everything in one garage, with what any garage has: a bin, sockets, a hose. */
export function fill(k, kind, room) {
  const { w, d, small } = room;
  (FILL[kind] || FILL.workshop)(k, room);
  if (small) return;
  bin(k, -w / 2 + 0.35, -d + 0.4, kind === 'battery' ? M.red : M.grey);
  k.fine(() => { for (const s of [-1, 1]) for (const z of [-1.2, -3]) { k.box(0.02, 0.12, 0.09, s * (w / 2 - 0.03), 1.14, z, M.white, { ghost: true }); k.box(0.02, 1.3, 0.02, s * (w / 2 - 0.02), 1.26, z, M.white, { ghost: true, c: 0 }); } });
}
