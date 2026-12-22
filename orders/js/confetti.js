/**
 * Confetti when an order arrives. Falls for about three seconds over the page, never gets in the way of a tap, and
 * doesn't run for people whose device asks for less motion.
 */
const COLORS = ['#f26b1d', '#0b2545', '#1d4ed8', '#ffb703', '#17803d'];

export function confetti({ pieces = 240, ms = 3200 } = {}) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelector('.os-confetti')?.remove();   // two orders in a row: start again, don't pile up
  const canvas = document.createElement('canvas');
  canvas.className = 'os-confetti';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '9999' });
  const w = innerWidth;
  const h = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  document.body.append(canvas);

  // Two bursts, from the bottom corners up towards the middle.
  const speed = Math.sqrt(h) * 62;
  const bits = Array.from({ length: pieces }, (_, i) => {
    const left = i % 2 === 0;
    const angle = (left ? -1 : -Math.PI + 1) + (Math.random() - 0.5) * 0.9;
    const v = speed * (0.55 + Math.random() * 0.6);
    return { x: left ? 0 : w, y: h, vx: Math.cos(angle) * v * Math.min(1, w / 900 + 0.35), vy: Math.sin(angle) * v, size: 8 + Math.random() * 8,
      color: COLORS[Math.floor(Math.random() * COLORS.length)], turn: Math.random() * 6.3, spin: (Math.random() - 0.5) * 12, sway: Math.random() * 6.3 };
  });
  const start = performance.now();
  let before = start;
  const frame = (now) => {
    const dt = Math.min((now - before) / 1000, 0.05);
    before = now;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = Math.min(1, Math.max(0, (ms - (now - start)) / 700));   // fade out at the end
    for (const b of bits) {
      b.vx *= 1 - 1.4 * dt;
      b.vy = b.vy * (1 - 1.4 * dt) + 900 * dt;
      b.x += (b.vx + Math.sin(now / 300 + b.sway) * 30) * dt;
      b.y += b.vy * dt;
      b.turn += b.spin * dt;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.turn);
      ctx.scale(1, Math.cos(now / 160 + b.sway));   // flutter
      ctx.fillStyle = b.color;
      ctx.fillRect(-b.size / 2, -b.size / 3, b.size, b.size * 0.66);
      ctx.restore();
    }
    if (now - start < ms && canvas.isConnected) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}
