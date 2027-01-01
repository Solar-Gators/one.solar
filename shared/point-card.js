/**
 * The small card that opens where you point: what a mark in a chart says beyond what stands beside it. Mouse, Tab and touch open
 * it, Escape closes it, and a screen reader hears it as the description of what has the focus.
 *
 *   <a data-point="40% spent&#10;$7,250 free to spend" data-point-side="left">…</a>       (or pointAt([lines], { side, color }))
 *
 * The first line is the largest. One card for the whole page, over everything else and never off the screen, with the color of the
 * thing it's about on top: `color`, else its own --c. It stands beside the element, or beside the [data-point-anchor] in it.
 * On a touch screen the first tap opens the card, the second does what a tap did. Only say what isn't on the page already.
 */
const GAP = 10, EDGE = 8;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The attributes that give something a card. lines: plain text; empty ones are left out. side: 'top' (the usual), 'left' or 'right'. */
export function pointAt(lines, { side = '', color = '' } = {}) {
  const said = lines.filter(Boolean);
  return said.length ? ` data-point="${esc(said.join('\n'))}"${side ? ` data-point-side="${side}"` : ''}${color ? ` data-point-color="${esc(color)}"` : ''}` : '';
}
/** "$7,250 free to spend": the number that starts a line is bold. */
const lineHtml = (line) => esc(line).replace(/^([<$]?\d[\d,.]*[%K]?)(?=\s)/, '<strong>$1</strong>');

/** Where the card goes: beside `a` on the side it asks for, on the other one where there's no room, and always inside the window. */
export function placeCard(a, card, side, win) {
  const fit = (v, size, room) => Math.max(EDGE, Math.min(v, room - size - EDGE));
  if (side === 'left' || side === 'right') {
    const left = a.left - GAP - card.width, right = a.right + GAP;
    const x = side === 'left' ? (left >= EDGE ? left : right) : right + card.width <= win.width - EDGE ? right : left;
    return { x: fit(x, card.width, win.width), y: fit((a.top + a.bottom - card.height) / 2, card.height, win.height) };
  }
  const above = a.top - GAP - card.height;
  return { x: fit((a.left + a.right - card.width) / 2, card.width, win.width), y: fit(above >= EDGE ? above : a.bottom + GAP, card.height, win.height) };
}

function start() {
  const card = document.createElement('div');
  card.className = 'os-point';
  card.id = 'os-point';
  card.setAttribute('role', 'tooltip');
  if ('popover' in card) card.popover = 'manual';   // above an open window too
  card.hidden = true;
  let now = null, spoken = null, touch = false;

  const hide = () => {
    if (!now) return;
    now = null;
    spoken?.removeAttribute('aria-describedby');
    spoken = null;
    if (card.matches(':popover-open')) card.hidePopover();
    card.hidden = true;
  };
  const place = () => {
    const at = now.querySelector('[data-point-anchor]') || now;
    const { x, y } = placeCard(at.getBoundingClientRect(), card.getBoundingClientRect(), now.dataset.pointSide, { width: document.documentElement.clientWidth, height: innerHeight });
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
  };
  const show = (el, holder = null) => {
    if (el === now) return;
    hide();
    if (!el?.dataset.point) return;
    now = el;
    const [first, ...more] = el.dataset.point.split('\n');
    const at = el.querySelector('[data-point-anchor]') || el;
    card.innerHTML = `<strong class="os-point-first${/^[<$]?\d/.test(first) ? ' is-number' : ''}">${esc(first)}</strong>${more.map((l) => `<span>${lineHtml(l)}</span>`).join('')}`;
    card.style.setProperty('--point', el.dataset.pointColor || getComputedStyle(at).getPropertyValue('--c').trim() || 'var(--blue)');
    if (!card.isConnected) document.body.append(card);
    card.hidden = false;
    card.showPopover?.();
    place();
    if (!holder || holder.hasAttribute('aria-describedby')) return;
    spoken = holder;
    holder.setAttribute('aria-describedby', card.id);
  };
  const of = (t) => t?.closest?.('[data-point]') || null;
  /** What the keyboard is on: its card, or the one marked thing in it. */
  const inFocus = () => {
    const f = document.activeElement;
    if (!f?.matches?.(':focus-visible')) return [null, null];
    const inside = f.querySelectorAll('[data-point]');
    return [f.matches('[data-point]') ? f : inside.length === 1 ? inside[0] : null, f];
  };
  const back = () => { const [el, holder] = inFocus(); if (el) show(el, holder); else hide(); };

  document.addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; if (!touch) hide(); }, true);
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch' || e.buttons) return;   // (a button held: something is being dragged)
    const el = of(e.target);
    if (el) show(el);
    else if (now) back();
  });
  document.documentElement.addEventListener('pointerleave', (e) => e.pointerType !== 'touch' && now && back());   // (a finger that lifts leaves too)
  document.addEventListener('focusin', back);
  document.addEventListener('focusout', hide);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && hide());
  document.addEventListener('click', (e) => {
    const el = of(e.target);
    if (!touch || !e.detail || !el || el === now) return hide();   // (detail 0: Enter, or a click made by a script)
    e.preventDefault();
    e.stopPropagation();
    show(el, el.matches('a, button, [tabindex]') ? el : null);
  }, true);
  // Tab scrolls to what it goes to, so there the card comes along
  document.addEventListener('scroll', (e) => now && e.target.contains?.(now) && (now.contains(document.activeElement) || spoken ? place() : hide()), true);
  addEventListener('resize', hide);
  addEventListener('hashchange', hide);
}
if (globalThis.document?.createElement) start();
