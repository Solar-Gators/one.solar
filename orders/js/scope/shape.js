/**
 * The CE Scope Map's drawing: four circles (stretched ones), which of them a point is in, and where labels fit.
 * No page, no database: tests/scopeMap.test.mjs uses it too. A "region" is the circles a label is in, "aero-vd" for two
 * of them, "all" for the middle. Places are in the drawing's own numbers (VIEW), whatever size it's shown at.
 */
export const CES = ['aero', 'vd', 'powertrain', 'electrical'];
/** Whose jobs "Who does what" shows, the owner first: who owns it and who helps, all four when they own it together. The database's aix_scope_doing (181) says the same. */
export const doing = (t) => [...new Set([t.owner, ...CES])].filter((c) => CES.includes(c) && (t.owner === 'shared' || c === t.owner || t.helps?.includes(c)) && t[`does.${c}`]?.length);
/** What is written for a division that neither owns it nor helps: kept in the record, shown nowhere but in the form. */
export const keptOf = (t) => CES.filter((c) => t[`does.${c}`]?.length && !doing(t).includes(c));
export const VIEW = { x: 140, y: 87, w: 1120, h: 722 };
export const CIRCLES = [
  { ce: 'vd', cx: 530, cy: 515, rx: 420, ry: 220, rotate: 34 },
  { ce: 'aero', cx: 660, cy: 395, rx: 420, ry: 220, rotate: 34 },
  { ce: 'powertrain', cx: 740, cy: 395, rx: 420, ry: 220, rotate: -34 },
  { ce: 'electrical', cx: 870, cy: 515, rx: 420, ry: 220, rotate: -34 },
];
/** Where each circle's name stands. */
export const PLATES = { aero: [246, 124], powertrain: [1130, 124], vd: [248, 782], electrical: [1160, 782] };

const STEP = 4, GW = Math.ceil((VIEW.x + VIEW.w) / STEP), GH = Math.ceil((VIEW.y + VIEW.h) / STEP);
const bit = Object.fromEntries(CIRCLES.map((c, i) => [c.ce, 1 << i]));

function maskAt(x, y) {
  let m = 0;
  for (const c of CIRCLES) {
    const a = (c.rotate * Math.PI) / 180, dx = x - c.cx, dy = y - c.cy;
    const lx = dx * Math.cos(a) + dy * Math.sin(a), ly = dy * Math.cos(a) - dx * Math.sin(a);
    if ((lx / c.rx) ** 2 + (ly / c.ry) ** 2 <= 1) m |= bit[c.ce];
  }
  return m;
}
/** Which circles this point is in: "aero", "aero-vd", "all", or "" outside all of them. */
export function regionAt(x, y) {
  const m = maskAt(x, y), ids = CES.filter((c) => m & bit[c]);
  return ids.length === CES.length ? 'all' : ids.join('-');
}
export const cesOf = (region) => (region === 'all' ? CES : region.split('-'));

/** About how wide a label is, in the drawing's numbers. */
export const labelOf = (t) => t.short || t.name;
export const widthOf = (t) => labelOf(t).length * 7.3 + 44 + (t.confirm ? 20 : 0);
const HIGH = 28;

let grid = null;
const cells = () => (grid ||= Uint8Array.from({ length: GW * GH }, (_, i) => maskAt((i % GW) * STEP, Math.floor(i / GW) * STEP)));

/** `n` places in a region, well apart and away from `taken` ({ x, y, w, h }), top to bottom. */
function slots(region, n, chip, taken) {
  const all = cells(), want = cesOf(region).reduce((m, c) => m | bit[c], 0), d = new Float32Array(GW * GH);
  for (let i = 0; i < d.length; i++) d[i] = all[i] === want ? 1e6 : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= GW || y >= GH ? 0 : d[y * GW + x]);
  // how far each cell is from the region's edge
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) if (at(x, y)) d[y * GW + x] = Math.min(at(x, y), at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414);
  for (let y = GH - 1; y >= 0; y--) for (let x = GW - 1; x >= 0; x--) if (at(x, y)) d[y * GW + x] = Math.min(at(x, y), at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414);
  const clear = (cx, cy, hw, hh) => {
    for (let y = Math.max(0, Math.floor((cy - hh) / STEP)); y <= Math.min(GH - 1, Math.ceil((cy + hh) / STEP)); y++)
      for (let x = Math.max(0, Math.floor((cx - hw) / STEP)); x <= Math.min(GW - 1, Math.ceil((cx + hw) / STEP)); x++) d[y * GW + x] = 0;
  };
  for (const b of taken) clear(b.x, b.y, (b.w + chip.w) / 2, (b.h + chip.h) / 2);
  const out = [];
  for (let k = 0; k < n; k++) {
    let best = 0, i = -1;
    for (let j = 0; j < d.length; j++) if (d[j] > best) (best = d[j]), (i = j);
    if (i < 0) break;
    const p = { x: (i % GW) * STEP, y: Math.floor(i / GW) * STEP };
    out.push(p);
    clear(p.x, p.y, chip.w, chip.h);
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** A tidy place for every topic: { id: [x, y] }. The regions where circles meet go first: they have the least room. */
export function tidy(topics) {
  const taken = [], out = {};
  const regions = [...new Set(topics.map((t) => t.region))].sort((a, b) => cesOf(b).length - cesOf(a).length || a.localeCompare(b));
  for (const region of regions) {
    const list = topics.filter((t) => t.region === region).sort((a, b) => labelOf(a).localeCompare(labelOf(b)) || String(a.id).localeCompare(String(b.id)));
    let chip = { w: Math.max(96, ...list.map(widthOf)), h: cesOf(region).length === 1 ? 31 : 27.5 }, places = [];
    // a crowded region: closer together, then on top of each other rather than nowhere
    for (; places.length < list.length && chip.w > 4; chip = { w: chip.w * 0.85, h: chip.h * 0.92 }) places = slots(region, list.length, chip, taken);
    list.forEach((t, i) => {
      const p = places[i] || slots(region, 1, { w: 4, h: 4 }, [])[0];
      out[t.id] = [p.x, p.y];
      taken.push({ ...p, w: widthOf(t), h: 22 });
    });
  }
  return out;
}

/** The free place nearest to `at` for this topic in that region. `others`: the topics already on the map. */
export function nearest(t, at, region, others) {
  const busy = (x, y) => others.some((o) => o.id !== t.id && Math.abs(o.x - x) < (widthOf(o) + widthOf(t)) / 2 && Math.abs(o.y - y) < HIGH);
  for (let far = 0; far < 700; far += 8) {
    for (let a = 0; a < 6.28; a += far ? Math.min(0.5, 12 / far) : 7) {
      const x = Math.round(at.x + far * Math.cos(a)), y = Math.round(at.y + far * Math.sin(a));
      if (regionAt(x, y) === region && !busy(x, y)) return { x, y };
    }
  }
  return regionAt(at.x, at.y) === region ? at : middle(region);
}
/** The roomiest place of a region, whatever else is there. */
export function middle(region) {
  return slots(region, 1, { w: 4, h: 4 }, [])[0] || { x: 700, y: 450 };
}
/** Every region the circles make, one circle first. */
export function regions() {
  const n = {};
  for (const m of cells()) if (m) n[m] = (n[m] || 0) + 1;
  return Object.keys(n).filter((m) => n[m] > 60).map((m) => CES.filter((c) => m & bit[c])).sort((a, b) => a.length - b.length || CES.indexOf(a[0]) - CES.indexOf(b[0]))
    .map((ids) => (ids.length === CES.length ? 'all' : ids.join('-')));
}
