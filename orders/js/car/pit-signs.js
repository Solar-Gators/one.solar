/**
 * The names painted on the garages' boards (pit.js): the division large, its subsystems under it, all the same size on every board.
 * Everything is measured in metres of the building, so a sign moves only as its wall does. Tested by tests/carOnWorkbench.test.mjs.
 */
export const LEAST = 13;   // a subsystem's name smaller than so many dots on the page isn't painted: the page has it as a button then
const TITLE = 0.86, PAD = 0.15, GAP = 0.12, LINE = 1.36, EDGE = 0.17, TALLEST = 6;

let pen = null;
const face = () => (typeof document === 'undefined' ? 'sans-serif' : getComputedStyle(document.body).fontFamily);
/** How wide a text is, in its own height. */
function width(text, bold) {
  if (typeof document === 'undefined') return text.length * 0.56;
  pen ||= document.createElement('canvas').getContext('2d');
  pen.font = `${bold ? 800 : 600} 100px ${face()}`;
  return pen.measureText(text).width / 100;
}
/** Words in lines no wider than room. */
const wrap = (text, size, room, bold) => text.trim().split(/\s+/).reduce((all, word) => { const next = all.length ? `${all.at(-1)} ${word}` : word; if (all.length && width(next, bold) * size <= room) all[all.length - 1] = next; else all.push(word); return all; }, []);

/** Where the names go on one board: [{ key, text, x, y, w, h }] from its middle and its top, and how high that is. */
function flow(names, size, room) {
  const out = [];
  let row = [], used = 0, y = 0;
  const end = () => { let x = -(used - GAP) / 2; for (const n of row) { out.push({ ...n, x: x + n.w / 2, y: y + (size * LINE) / 2 }); x += n.w + GAP; } if (row.length) y += size * LINE; row = []; used = 0; };
  for (const n of names) { const w = Math.min(room, width(n.name) * size + PAD * 2); if (used + w > room + 0.01) end(); row.push({ ...n, w, h: size * LINE }); used += w + GAP; }
  end();
  return { spots: out, high: y };
}

/**
 * perMetre: how many dots a metre of the building is on the page. board: how wide a large board is, least: the lowest one.
 * { top: how high the wall over the doors is, size: the subsystems' names in metres, or 0 where they'd be too small to read }.
 */
export function planSigns(list, { perMetre, board, least }) {
  const big = list.filter((p) => !p.small), room = board - EDGE * 2;
  const headOf = (p) => wrap(p.name, TITLE, room, true).length * TITLE * 1.12, head = Math.max(TITLE * 1.12, ...big.map(headOf));
  const bare = { top: Math.max(least, Math.round((head + 0.75) * 10) / 10), size: 0 };
  const most = Math.min(0.7, 24 / perMetre);
  for (let size = Math.max(most, 0.42); size * perMetre >= LEAST - 0.01; size -= 0.02) {
    const top = Math.max(head, ...big.map((p) => headOf(p) + 0.15 + flow(p.names, size, room).high)) + 0.75;
    if (top <= TALLEST) return { top: Math.max(least, Math.ceil(top * 10) / 10), size };
  }
  return bare;
}

/**
 * Paint one board, w by h metres. on: the name pointed at. canvas: the one it had, to paint again.
 * Returns { canvas, spots: where each name is, from the board's middle and its top }.
 */
export function paintSign(p, { w, h, size, on = '', canvas = document.createElement('canvas'), dots = 150 }) {
  const c = canvas.getContext('2d'), room = w - EDGE * 2, one = Math.min(dots, 1024 / w), W = Math.round(w * one), H = Math.round(h * one);
  if (canvas.width !== W || canvas.height !== H) Object.assign(canvas, { width: W, height: H });
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, W, H);
  c.setTransform(one, 0, 0, one, W / 2, 0);
  Object.assign(c, { textAlign: 'center', textBaseline: 'middle' });
  const write = (text, x, y, high, bold, most) => { c.save(); c.translate(x, y); c.scale(high / 100, high / 100); c.font = `${bold ? 800 : 600} 100px ${face()}`; c.fillText(text, 0, 4, (most / high) * 100); c.restore(); };
  // a small garage has one name, as large as fits
  let title = p.small ? 0.8 : TITLE, lines = wrap(p.name, title, room, true);
  if (p.small) while (title > 0.4 && (lines.length * title * 1.12 > h - 0.2 || lines.some((l) => width(l, true) * title > room))) { title -= 0.04; lines = wrap(p.name, title, room, true); }
  const names = size && !p.small ? flow(p.names, size, room) : { spots: [], high: 0 }, head = lines.length * title * 1.12;
  let y = names.high ? 0.12 : Math.max(0.08, (h - head) / 2);   // the divisions in one line along the building
  c.fillStyle = '#fff';
  for (const l of lines) { write(l, 0, y + title * 0.56, title, true, room); y += title * 1.12; }
  y += 0.15;
  const spots = names.spots.map((n) => ({ ...n, y: n.y + y }));
  for (const n of spots) {
    const lit = n.key === on;
    if (!n.quiet || lit) { c.fillStyle = lit ? '#fff' : 'rgba(255,255,255,.15)'; c.beginPath(); c.roundRect(n.x - n.w / 2, n.y - n.h / 2 + 0.03, n.w, n.h - 0.06, 0.1); c.fill(); }
    c.fillStyle = lit ? '#0c2447' : n.quiet ? '#bccadd' : '#fff';
    write(n.name, n.x, n.y, size, false, n.w - PAD);
  }
  return { canvas, spots };
}
