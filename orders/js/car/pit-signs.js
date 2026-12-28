/**
 * The name painted on each garage's board (pit.js). Everything is in metres of the building, so a sign moves only as its wall does.
 * Tested by tests/carOnWorkbench.test.mjs.
 */
/** How high the wall over the doors is, the board on it (wide, high) and the letters: on a phone larger, to read and to tap. close: small ones wall to wall. */
export const boardOf = (small, phone, close) => (small ? { top: phone ? 1.8 : 1.25, w: close ? 2.96 : 3.1, h: phone ? 1.3 : 0.76, letters: phone ? 0.6 : 0.46 }
  : phone ? { top: 1.85, w: 6, h: 1.35, letters: 0.72 } : { top: 1.35, w: 5.5, h: 0.86, letters: 0.56 });

let pen = null;
const FACE = () => (typeof document === 'undefined' ? 'sans-serif' : getComputedStyle(document.body).fontFamily);
/** How wide a text is, in its own height. */
function width(text) {
  if (typeof document === 'undefined') return text.length * 0.58;
  pen ||= document.createElement('canvas').getContext('2d');
  pen.font = `800 100px ${FACE()}`;
  return pen.measureText(text).width / 100;
}
/** A name in one line, or in two where that's larger: { lines, size }. */
export function fitName(name, { w, h, letters }) {
  const words = name.trim().split(/\s+/), room = w - 0.3;
  const as = (lines) => ({ lines, size: Math.min(letters, room / Math.max(...lines.map(width)), (h - 0.12) / (lines.length * 1.08)) });
  let best = as([words.join(' ')]);
  for (let i = 1; i < words.length; i++) { const two = as([words.slice(0, i).join(' '), words.slice(i).join(' ')]); if (two.size > best.size * 1.12) best = two; }
  return best;
}

/** Paint one board: once, and sharp enough to stand close to. */
export function paintSign(name, board, canvas = document.createElement('canvas')) {
  const one = Math.min(256, 1400 / board.w), c = canvas.getContext('2d'), { lines, size } = fitName(name, board);
  Object.assign(canvas, { width: Math.round(board.w * one), height: Math.round(board.h * one) });
  c.setTransform(one * size / 100, 0, 0, one * size / 100, canvas.width / 2, canvas.height / 2);
  Object.assign(c, { font: `800 100px ${FACE()}`, textAlign: 'center', textBaseline: 'middle', fillStyle: '#fff' });
  lines.forEach((l, i) => c.fillText(l, 0, (i - (lines.length - 1) / 2) * 108 + 4));
  return canvas;
}
