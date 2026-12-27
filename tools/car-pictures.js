/**
 * Draws the pictures of the world around the 3D car (orders/js/car/outside/*.webp): road, grass, and the plants of flat north Florida.
 * Our own drawings, no photos. Not part of the site: import it in a browser when a drawing
 * changes; pictures() gives a canvas for each file.
 */
import { CELL } from '../orders/js/car/outside/nature.js';
const random = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const page = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c.getContext('2d', { willReadFrequently: true }); };

/** A tile of road (stones in binder; alpha: how high) or of grass (blades from above, dry ones and clover among them; alpha: how high). */
function groundCanvas(kind, px) {
  const x = page(px, px), r = random(kind === 'road' ? 21 : 33), k = px / 1024;
  const again = (n, draw) => { for (let i = 0; i < n; i++) { const s = [r(), r(), r(), r()], a = s[0] * px, b = s[1] * px; for (const dx of a > px - 40 ? [0, px] : [0]) for (const dy of b > px - 40 ? [0, px] : [0]) draw(a - dx, b - dy, s[2], s[3], i / n); } };
  if (kind === 'road') {
    x.fillStyle = '#7b7a77'; x.fillRect(0, 0, px, px);
    again(26000, (a, b, u, v) => { const g = 95 + u * 95 | 0; x.fillStyle = `rgb(${g + v * 8 | 0},${g + v * 4 | 0},${g - 3 | 0})`; x.beginPath(); x.ellipse(a, b, (1.2 + v * 3.4) * k, (1 + u * 2.4) * k, u * 6, 0, 7); x.fill(); });
    again(5000, (a, b, u, v) => { x.fillStyle = `rgba(40,40,42,${0.25 + u * 0.4})`; x.beginPath(); x.ellipse(a, b, (0.8 + v * 2.2) * k, (0.8 + u * 1.6) * k, v * 6, 0, 7); x.fill(); });
  } else {
    x.fillStyle = '#47562a'; x.fillRect(0, 0, px, px);
    x.lineCap = 'round';
    again(52000, (a, b, u, v, t) => {
      const dry = u > 0.86, l = 0.45 + 0.65 * t + v * 0.15, c = dry ? [158, 146, 92] : [92 + 34 * v, 118 + 20 * u, 44 + 14 * v], turn = (u * 7.3 + v * 3.1) * Math.PI * 2, len = (6 + v * 15) * k;
      x.strokeStyle = `rgb(${c.map((q) => q * l | 0).join()})`; x.lineWidth = (1 + u * 1.1) * k;
      x.beginPath(); x.moveTo(a, b); x.quadraticCurveTo(a + Math.cos(turn) * len * 0.5, b + Math.sin(turn) * len * 0.5, a + Math.cos(turn + 0.5) * len, b + Math.sin(turn + 0.5) * len); x.stroke();
    });
    again(520, (a, b, u, v) => { x.fillStyle = `rgba(226,226,208,${0.55 + u * 0.4})`; x.beginPath(); x.arc(a, b, (1.4 + v * 1.8) * k, 0, 7); x.fill(); });
  }
  return x.canvas;
}

function drawPlants(x) {
  const r = random(5), rgb = (c, l) => `rgb(${c.map((v) => Math.min(255, v * l) | 0).join()})`;
  const clip = (name, draw) => { const [a, b, w, h] = CELL[name]; x.save(); x.beginPath(); x.rect(a + 2, b + 2, w - 4, h - 2); x.clip(); x.translate(a, b); draw(w, h); x.restore(); };
  x.lineCap = 'round';
  const limb = (ax, ay, bx, by, w0, w1, c, bend = 0) => { const n = 10; let px = ax, py = ay; for (let i = 1; i <= n; i++) { const t = i / n, qx = ax + (bx - ax) * t + Math.sin(t * Math.PI) * bend, qy = ay + (by - ay) * t; x.strokeStyle = c; x.lineWidth = w0 + (w1 - w0) * t; x.beginPath(); x.moveTo(px, py); x.lineTo(qx, qy); x.stroke(); px = qx; py = qy; } };
  // Slash and longleaf pine: a bare trunk two thirds up, then an open crown of needle tufts with sky between them.
  const pine = (open, lean) => (w, h) => {
    const mid = w / 2, top = 40;
    limb(mid - lean, h, mid + lean, top + 30, 19, 4, '#5d5047', lean * 0.6);
    for (let y = h; y > 330; y -= 9) { x.fillStyle = r() < 0.5 ? '#4a3f3880' : '#8a776a70'; { const t = (h - y) / (h - 70), wide = 19 - 15 * t; x.fillRect(mid - lean + 2 * lean * t + Math.sin(t * Math.PI) * lean * 0.6 - wide / 2 + r() * wide * 0.5, y, wide * 0.4, 6); } }
    const tufts = [];
    for (let i = 0; i < 30; i++) {
      const t = i / 30, y = top + 14 + t * 400 * open, reach = (14 + 142 * Math.sin(Math.min(1, t * 1.15 + 0.06) * Math.PI * 0.84)) * (0.35 + r() * 0.72), side = i % 2 ? 1 : -1, ex = mid + side * reach, ey = y - 14 - r() * 26 + t * 30;
      if (t > 0.6 && r() < 0.5) continue;
      limb(mid, y, ex, ey, 4.5, 1.5, '#54473d', 0);
      for (let k = 0; k < 7; k++) { const s = 0.62 + 0.42 * r(); tufts.push([mid + (ex - mid) * s + (r() - 0.5) * 34, y + (ey - y) * s + (r() - 0.65) * 26]); }
    }
    for (let k = 0; k < 7; k++) tufts.push([mid + lean * 0.8 + (r() - 0.5) * 30, top + r() * 60]);
    tufts.sort(() => r() - 0.5).forEach(([a, b], i) => {
      const lit = 0.42 + 0.62 * (i / tufts.length) + 0.12 * (1 - b / 500);
      for (let k = 0; k < 40; k++) { const t = -Math.PI / 2 + (r() - 0.5) * 4.6, l = 10 + r() * 14; x.strokeStyle = rgb([84, 98, 60], lit * (0.75 + r() * 0.5)); x.lineWidth = 1.3; x.beginPath(); x.moveTo(a, b); x.lineTo(a + Math.cos(t) * l, b + Math.sin(t) * l * 0.85 + 2); x.stroke(); }
    });
  };
  clip('pine', pine(1, 5)); clip('pine2', pine(0.78, -9));
  /** Leaves in clumps, each lighter on top, dark gaps between. */
  const leaves = (clumps, per, size, c) => clumps.forEach(([a, b, s], i) => { for (let k = 0; k < per; k++) { const t = r() * Math.PI * 2, d = Math.sqrt(r()) * s, px = a + Math.cos(t) * d * 1.25, py = b + Math.sin(t) * d * 0.8, l = 0.36 + 0.5 * (0.5 - (py - b) / (2 * s)) + 0.2 * (i / clumps.length) + r() * 0.22; x.fillStyle = rgb(c, l); x.beginPath(); x.ellipse(px, py, size * (0.6 + r() * 0.7), size * (0.35 + r() * 0.4), r() * 3, 0, 7); x.fill(); } });
  clip('oak', (w, h) => {
    limb(384, h, 372, 430, 46, 34, '#5a5148');
    for (const [ex, ey] of [[110, 330], [210, 210], [330, 150], [470, 160], [580, 230], [670, 340]]) limb(374, 470, ex, ey, 24, 5, '#544b43', (ex - 380) * 0.12);
    const cl = []; for (let i = 0; i < 120; i++) { const t = Math.PI * (1.02 + 0.96 * r()), d = 0.45 + 0.55 * Math.sqrt(r()); cl.push([384 + Math.cos(t) * 330 * d, 390 + Math.sin(t) * 320 * d + r() * 30, 22 + r() * 24]); }
    cl.sort((p, q) => q[1] - p[1] + (r() - 0.5) * 160); leaves(cl, 150, 4.6, [82, 98, 50]);
    for (let i = 0; i < 260; i++) { const a = 60 + r() * 650, e = 1 - ((a - 384) / 350) ** 2, b = 330 + r() * 90 * e, l = 30 + r() * 85 * (0.4 + e); x.strokeStyle = `rgba(${128 + r() * 34 | 0},${134 + r() * 30 | 0},${118 + r() * 24 | 0},.6)`; x.lineWidth = 1.6; x.beginPath(); x.moveTo(a, b); x.quadraticCurveTo(a + 4, b + l * 0.5, a + (r() - 0.5) * 8, b + l); x.stroke(); }
  });
  clip('palm', (w, h) => {
    for (let y = h; y > 215; y -= 5) { const t = (h - y) / h, m = 256 + Math.sin(t * 2.4) * 8, s = 14 - t * 2; const g = x.createLinearGradient(m - s, 0, m + s, 0); g.addColorStop(0, '#574f46'); g.addColorStop(0.5, '#8d8376'); g.addColorStop(1, '#5f564c'); x.fillStyle = g; x.fillRect(m - s + r() * 2, y, s * 2 - r() * 3, 6); if (r() < 0.35) { x.fillStyle = '#0003'; x.fillRect(m - s, y, s * 2, 2); } }
    for (let i = 0; i < 64; i++) {
      const front = i / 64, a = r() * Math.PI * 2, d = 18 + Math.sqrt(r()) * 104, bx = 260 + Math.cos(a) * d, by = 190 + Math.sin(a) * d * 0.8 + 22, dir = Math.atan2(by - 196, bx - 260), brown = Math.sin(a) > 0.75 && r() < 0.45;
      x.strokeStyle = rgb([92, 104, 58], 0.5 + 0.4 * front); x.lineWidth = 2.6; x.beginPath(); x.moveTo(260, 206); x.quadraticCurveTo(260 + Math.cos(a) * d * 0.55, 180 + Math.sin(a) * d * 0.5, bx, by); x.stroke();
      for (let k = -13; k <= 13; k++) { const t = dir + k * 0.1, l = (62 + r() * 20) * (1 - Math.abs(k) / 34), v = (0.48 + 0.5 * front) * (1.05 - 0.28 * Math.max(0, Math.sin(a))) * (0.85 + r() * 0.3), ex = bx + Math.cos(t) * l, ey = by + Math.sin(t) * l * 0.85; x.strokeStyle = rgb(brown ? [142, 122, 88] : [88, 106, 56], v); x.lineWidth = 2; x.beginPath(); x.moveTo(bx, by); x.quadraticCurveTo((bx + ex) / 2, (by + ey) / 2 - 5, ex, ey + 12 + r() * 12); x.stroke(); }
    }
  });
  clip('palmetto', (w, h) => { for (let i = 0; i < 30; i++) { const front = i / 30, bx = 60 + r() * 264, by = 60 + front * 150 + r() * 60, a = -Math.PI / 2 + (bx - 192) / 200 + (r() - 0.5) * 0.7; x.strokeStyle = '#4c5630'; x.lineWidth = 2; x.beginPath(); x.moveTo(192 + (bx - 192) * 0.4, h); x.lineTo(bx, by); x.stroke(); for (let k = -10; k <= 10; k++) { const t = a + k * 0.15, l = (58 + r() * 14) * (1 - Math.abs(k) / 40); x.strokeStyle = rgb([96, 116, 62], (0.42 + 0.55 * front) * (0.8 + r() * 0.4)); x.lineWidth = 3; x.beginPath(); x.moveTo(bx, by); x.lineTo(bx + Math.cos(t) * l, by + Math.sin(t) * l); x.stroke(); } } });
  clip('tuft', (w, h) => { for (let i = 0; i < 420; i++) { const a = 60 + r() * 264, l = (70 + r() * 215) * (1 - ((a - 192) / 170) ** 2 * 0.6), b = (a - 192) * 0.45 + (r() - 0.5) * 70, dry = r() < 0.24; x.strokeStyle = rgb(dry ? [168, 152, 98] : [98, 120, 50], 0.42 + 0.6 * (i / 420)); x.lineWidth = 2.6; x.beginPath(); x.moveTo(a, h); x.quadraticCurveTo(a + b * 0.2, h - l * 0.7, a + b, h - l); x.stroke(); } });
  clip('shrub', (w, h) => { const cl = []; for (let i = 0; i < 46; i++) { const a = r() * 420 + 46, e = Math.sqrt(1 - ((a - 256) / 235) ** 2); cl.push([a, h - 10 - r() * 215 * e, 26 + r() * 22]); } leaves(cl, 120, 4.4, [78, 98, 46]); });
}

function plantCanvases() {
  const x = page(2048, 1024), sheet = x.canvas;
  drawPlants(x);
  const s = page(2048, 256), r = random(77);
  // far woods: dark undergrowth, then crowns of uneven height standing over it, a gap here and there
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < [80, 100, 90][pass]; i++) {
    const kind = pass === 2 ? 'shrub' : r() < 0.74 ? (r() < 0.5 ? 'pine' : 'pine2') : r() < 0.6 ? 'oak' : 'shrub', [a, b, w, h] = CELL[kind], a2 = r() * 2048, wave = 0.86 + 0.14 * Math.sin(a2 / 2048 * Math.PI * 6 + 1);
    const tall = { pine: 225, pine2: 205, oak: 128, palm: 120, shrub: 74 }[kind] * (0.7 + r() * 0.36) * wave, wide = tall * w / h * (kind.startsWith('pine') ? 1.5 : 1.25);
    s.filter = `brightness(${0.62 + pass * 0.16 + r() * 0.12})`;
    for (const o of [0, 2048, -2048]) s.drawImage(sheet, a, b, w, h, a2 - wide / 2 + o, 256 - tall, wide, tall);
  }
  s.filter = 'none';
  return { sheet, strip: s.canvas };
}

export function pictures() {
  const half = (c, w, h) => { const x = page(w, h); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, w, h); return x.canvas; };
  const { sheet, strip } = plantCanvases();
  return { plants: half(sheet, 1024, 512), woods: strip, road: half(groundCanvas('road', 1024), 512, 512), grass: half(groundCanvas('grass', 1024), 512, 512) };
}
