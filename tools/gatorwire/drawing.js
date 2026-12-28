/** GatorWire add-on: working with the drawing itself. Lights up a run, keeps the clicked thing in sight, clicks for the search box. */
import { linkWires } from './facts.js';

const paper = () => document.querySelector('.diagram-paper svg');
const scroller = () => document.querySelector('.diagram-scroll');
export const shapeOf = (loaded, id) => { const cell = loaded.cellOf.get(id); return cell ? paper()?.querySelector(`g[data-cell-id="${CSS.escape(cell)}"]`) ?? null : null; };

/** The orange band behind a lit line. Not the line's own clickable copy: that stays wide, so it can be clicked again. */
function band(g, on) {
  const hits = [...g.querySelectorAll('.diagram-hit')].filter((p) => p.closest('g[data-cell-id]') === g);
  for (const hit of hits) {
    const has = hit.previousElementSibling?.matches('.gw-band') ? hit.previousElementSibling : null;
    if (on && !has) { const b = hit.cloneNode(false); b.removeAttribute('style'); b.setAttribute('class', 'gw-band'); hit.before(b); }
    if (!on) has?.remove();
  }
}

/** Lights up `lit` ({ nodes, lines }) and dims the rest. Boxes that only group things (zones) stay as they are. Gives back the undo. */
export function lightUp(loaded, ds, lit, picked) {
  const svg = paper();
  if (!svg) return () => {};
  const zones = new Set(ds.enclosures.map((e) => e.id));
  const cells = [...svg.querySelectorAll('g[data-cell-id]')].filter((g) => !['0', '1'].includes(g.dataset.cellId));
  const stateOf = (g) => {
    for (let at = g; at && at !== svg; at = at.parentElement?.closest('g[data-cell-id]')) {
      const id = loaded.entityOf.get(at.dataset.cellId);
      if (!id) continue;
      if (zones.has(id)) return at === g ? 'zone' : 'off';
      return lit.lines.has(id) ? 'line' : lit.nodes.has(id) ? 'on' : 'off';   // a pin or label drawn inside a box goes with it
    }
    return 'off';
  };
  for (const g of cells) {
    const state = stateOf(g);
    g.classList.toggle('gw-off', state === 'off');
    g.classList.toggle('gw-line', state === 'line');
    band(g, state === 'line');
    g.classList.toggle('gw-zone', state === 'zone');
    g.classList.toggle('gw-picked', picked.includes(loaded.entityOf.get(g.dataset.cellId)));
  }
  return () => { for (const g of cells) band(g, false); for (const g of cells) g.classList.remove('gw-off', 'gw-line', 'gw-zone', 'gw-picked'); };
}

function bring(shape, centre) {
  const box = scroller();
  if (!box || !shape?.isConnected) return;
  const view = box.getBoundingClientRect(), r = shape.getBoundingClientRect();
  const move = (from, to, low, high) => {
    const margin = Math.min(28, (high - low) / 8);
    if (centre || to - from > high - low - 2 * margin) return (from + to) / 2 - (low + high) / 2;
    return from < low + margin ? from - low - margin : to > high - margin ? to - high + margin : 0;
  };
  box.scrollLeft += move(r.left, r.right, view.left, view.right);
  box.scrollTop += move(r.top, r.bottom, view.top, view.bottom);
}

/**
 * Keeps a shape in sight while the panel opens and the drawing settles into the space left, or (`centre`) zooms to it.
 * Stops as soon as the person moves the drawing themselves.
 */
export function follow(shape, centre) {
  const box = scroller();
  if (!box || !shape) return () => {};
  const step = () => bring(shape, centre);
  const watcher = new ResizeObserver(step);
  const stop = () => { watcher.disconnect(); clearTimeout(timer); for (const e of ['pointerdown', 'wheel']) box.removeEventListener(e, stop); };
  const timer = setTimeout(stop, 900);
  for (const e of ['pointerdown', 'wheel']) box.addEventListener(e, stop, { passive: true });
  watcher.observe(box);
  watcher.observe(box.firstElementChild);
  // The panel has to be open first, or "Fit" would undo this zoom.
  if (centre) setTimeout(() => { if (box.clientWidth) box.gwZoom?.(Math.max(1.2, Number(box.firstElementChild.offsetWidth) / (paper()?.viewBox.baseVal.width || Infinity))); step(); }, 60);
  return stop;
}

/**
 * The boxes on the drawing with the keyboard: one Tab stop, the arrow keys go from box to box, Enter opens. Lines aren't in it:
 * every box lists its wires. Only on the page itself; what's saved and exported stays as it was. Gives back the undo.
 */
export function reachable(loaded, ds) {
  const kinds = [['components', 'part'], ['connectors', 'connector'], ['junctions', 'splice']];
  const boxes = kinds.flatMap(([list, kind]) => ds[list].map((r) => { const el = shapeOf(loaded, r.id); return el && { el, at: el.getBoundingClientRect(), words: `${r.name ?? r.id}, ${kind}` }; })).filter(Boolean);
  if (!boxes.length) return () => {};
  const row = (b) => Math.round((b.at.top + b.at.height / 2) / (boxes[0].at.height || 1));
  boxes.sort((a, b) => row(a) - row(b) || a.at.left - b.at.left);
  const els = boxes.map((b) => b.el);
  const stop = (el) => { for (const x of els) x.setAttribute('tabindex', x === el ? '0' : '-1'); };
  boxes.forEach(({ el, words }) => { el.setAttribute('role', 'button'); el.setAttribute('aria-label', words); });
  stop(els.find((el) => el === document.activeElement) ?? els[0]);
  const svg = paper();
  const key = (e) => {
    const i = els.indexOf(e.target);
    if (i < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: els.length - 1 }[e.key];
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); clickShape(els[i]); }
    else if (to !== undefined) { e.preventDefault(); const el = els[(to + els.length) % els.length]; el.focus({ preventScroll: true }); bring(el); }
  };
  const focus = (e) => { if (els.includes(e.target)) stop(e.target); };
  svg.addEventListener('keydown', key);
  svg.addEventListener('focusin', focus);
  return () => { svg.removeEventListener('keydown', key); svg.removeEventListener('focusin', focus); for (const el of els) for (const a of ['role', 'aria-label', 'tabindex']) el.removeAttribute(a); };
}

/** The same as clicking it on the drawing. */
export function clickShape(shape) {
  const r = shape.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  shape.dispatchEvent(new PointerEvent('pointerdown', at));   // GatorWire compares the two places, to tell a click from a drag
  shape.dispatchEvent(new PointerEvent('pointerup', at));
  shape.dispatchEvent(new MouseEvent('click', at));
}

/** Where to click for a wire: the line it's drawn on, or else the thing at one of its ends. */
export function placeOfWire(loaded, ds, drawing, wire, ends) {
  const line = drawing.lines.find((l) => { const link = ds.links.find((x) => x.id === l.id); return link && linkWires(ds, link, { nodes: [l.a, l.b] }, drawing.lines).includes(wire); });
  return [line?.id, ...ends].find((id) => id && shapeOf(loaded, id));
}
