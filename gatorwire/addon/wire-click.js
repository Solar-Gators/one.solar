/**
 * GatorWire add-on: a click on a line or a box of the drawing opens its panel; a double click (or double tap) opens its pins
 * and wires at once.
 *
 * The first click lights it up straight away, and the panel follows a moment later: opening it moves the drawing, and
 * the second click would land on something else. The two clicks are matched by where they are on the screen, so a slow
 * double click still counts when the panel is already there, also where it covers the drawing on a phone.
 */
import { live } from './ui.js';
import { onDrawing, openView, readDrawing } from './runs.js';
import { KINDS, linkWires } from './facts.js';
import { clickShape, lightUp } from './drawing.js';

const WAIT = 280;    // for the second click, before the panel opens
const SLOW = 500;    // a second click this late is still a double click
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= (b.touch ? 28 : 8);
const scroller = () => document.querySelector('.diagram-scroll');

let press = null;    // where the last real press was
let first = null;    // the click that may become a double click: { id, go, x, y, at, timer, undo, panel, left, top, page }
let second = false;  // this press is the second one
let onBox = false;   // a line was clicked where it lies over a box, and the click is handed on to the box

function drop() {
  if (first?.timer) { clearTimeout(first.timer); first.undo(); }
  first = null;
}
if (typeof document !== 'undefined') {
  addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    press = { x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', at: e.timeStamp };   // when it happened, however busy the page was
    second = !!first && press.at - first.at < SLOW && near(first, press);
    if (second) e.stopImmediatePropagation();
    else if (first && e.target.closest?.('.diagram-scroll')) drop();   // on to something else
  }, true);
  addEventListener('click', (e) => {
    if (!e.isTrusted || !second) return;
    second = false;
    if (!first) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const want = first;
    clearTimeout(want.timer);
    first = null;
    if (!live.toBoard?.(want)) { live.wantBoard = want; want.go(); }
  }, true);
}

/** The line closest to a press, and what box is there: lines lie close together, and are thin when zoomed out. */
function closest({ x, y }) {
  const { entityOf } = live.loaded;
  let best = null, box = null;
  for (const el of document.elementsFromPoint(x, y)) {
    const cell = el.closest?.('.diagram-paper g[data-cell-id]');
    const id = cell && entityOf.get(cell.dataset.cellId);
    if (!id) continue;
    if (!el.classList.contains('diagram-hit')) {
      if (!box && ['components', 'connectors', 'junctions'].some((list) => live.store.ds[list].some((r) => r.id === id))) box = cell;
      continue;
    }
    if (!live.store.ds.links.some((l) => l.id === id)) continue;
    const to = el.getScreenCTM(), long = el.getTotalLength();
    const steps = Math.min(600, Math.ceil(long / 4));
    let away = Infinity;
    for (let i = 0; i <= steps; i++) { const p = el.getPointAtLength(long * i / steps).matrixTransform(to); away = Math.min(away, Math.hypot(p.x - x, p.y - y)); }
    if (!best || away < best.away) best = { id, away };
  }
  return { line: best, box };
}

function light(id) {
  const { loaded, store: { ds } } = live;
  if (Object.values(KINDS).some((list) => list !== 'segments' && ds[list].some((r) => r.id === id))) {
    const drawing = readDrawing(loaded.diagram, loaded.entityOf);
    return lightUp(loaded, ds, onDrawing(ds, openView(ds, drawing, { node: id }), drawing, { node: id }), [id]);
  }
  const link = ds.links.find((l) => l.id === id);
  if (!link) return () => {};
  const drawing = readDrawing(loaded.diagram, loaded.entityOf);
  const drawn = drawing.lines.find((l) => l.id === id);
  const target = { link: id, nodes: drawn ? [drawn.a, drawn.b] : [], wires: linkWires(ds, link, drawn ? { nodes: [drawn.a, drawn.b] } : null, drawing.lines) };
  return lightUp(loaded, ds, onDrawing(ds, openView(ds, drawing, target), drawing, target), [id]);
}

/** Around what GatorWire does when a line is clicked (`open`). A click made by the page itself, as from the search box, doesn't wait. */
export const lineClick = (open) => (id) => {
  if (!globalThis.event?.isTrusted || !press || !live.loaded || !live.store) return open(id);
  const { line, box } = closest(press);
  // A wide line ends on top of the box it goes to: there, the box was meant.
  if (box && line?.away > 5) { onBox = true; try { return clickShape(box); } finally { onBox = false; } }
  // The drawing keeps the cursor on the button used last (Zoom, Fit), and Enter would press that again.
  document.activeElement?.blur?.();
  wait(line?.id ?? id, () => open(line?.id ?? id));
  return undefined;
};

/** The same for a connector, an item or a splice. `thing` is { kind, id }; a zone has no panel. */
export const boxClick = (open) => (thing) => {
  if (thing.kind === 'enclosure' || !(globalThis.event?.isTrusted || onBox) || !press || !live.loaded || !live.store) return open(thing);
  wait(thing.id, () => open(thing));
  return undefined;
};

/** Light it up now, open its panel (`go`) in a moment, unless a second click comes first. */
function wait(id, go) {
  const at = scroller();
  drop();
  const mine = first = {
    id, go, x: press.x, y: press.y, at: press.at, undo: light(id),
    panel: !!document.querySelector('.gw-dock'), left: at.scrollLeft, top: at.scrollTop, page: document.scrollingElement.scrollTop,
  };
  mine.timer = setTimeout(() => { mine.timer = null; go(); }, WAIT);
}

/** Back from the board to where the drawing was, once it has its room again. */
export function putBack({ left, top, page }) {
  const set = () => { const at = scroller(); if (!at) return; at.scrollTo({ left, top, behavior: 'instant' }); document.scrollingElement.scrollTo({ top: page, behavior: 'instant' }); };
  requestAnimationFrame(() => { set(); requestAnimationFrame(() => requestAnimationFrame(set)); });
}
