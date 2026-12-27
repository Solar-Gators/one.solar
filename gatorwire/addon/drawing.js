/** GatorWire add-on: working with the drawing itself. Lights up a run, keeps the clicked thing in sight, clicks for the search box. */
import { linkWires } from './facts.js';

const paper = () => document.querySelector('.diagram-paper svg');
const scroller = () => document.querySelector('.diagram-scroll');
export const shapeOf = (loaded, id) => { const cell = loaded.cellOf.get(id); return cell ? paper()?.querySelector(`g[data-cell-id="${CSS.escape(cell)}"]`) ?? null : null; };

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
    g.classList.toggle('gw-zone', state === 'zone');
    g.classList.toggle('gw-picked', picked.includes(loaded.entityOf.get(g.dataset.cellId)));
  }
  return () => { for (const g of cells) g.classList.remove('gw-off', 'gw-line', 'gw-zone', 'gw-picked'); };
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
  const line = drawing.lines.find((l) => { const link = ds.links.find((x) => x.id === l.id); return link && linkWires(ds, link, { nodes: [l.a, l.b] }).includes(wire); });
  return [line?.id, ...ends].find((id) => id && shapeOf(loaded, id));
}
