/** GatorWire add-on: keeps the board of pins and wires laid out (lanes.js) while it's worked on, with the wires' numbers and the run being pointed at on top. */
import { React } from './ui.js';
import { contactOf, nodeOf, pathOf, runsOfWires, wiresOf, wiringIndex } from './runs.js';
import { crossingPath, heightAt, labelSpots, layBoard, routePath } from './lanes.js';

const SVG = 'http://www.w3.org/2000/svg';
const make = (tag, attributes, text) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
};
const layouts = new WeakMap();   // board → { routes, gaps }
const columnsOf = (board) => [...board.querySelectorAll(':scope > section')];

/** A wire's path for GatorWire's own drawing, and where it crosses the wires drawn before it (`before`: the ones in this gap). Nothing until the board is laid out. */
export function wayOf(cable, id, before) {
  const board = cable.closest('.ce-board');
  const layout = layouts.get(board);
  const route = layout?.routes[id];
  if (!route || route.first >= layout.gaps.length) return undefined;
  const c = cable.getBoundingClientRect(), b = board.getBoundingClientRect();
  const dx = c.left - b.left - board.clientLeft + board.scrollLeft, dy = c.top - b.top - board.clientTop + board.scrollTop;
  const gap = layout.gaps[route.first];
  const x = (gap.x0 + gap.x1) / 2;
  const earlier = new Set(before.map((l) => l.id));
  const under = Object.entries(layout.routes).filter(([other, r]) => r.first < route.first || earlier.has(other)).map(([, r]) => r);
  return { d: routePath(route, layout.gaps, dx, dy), over: crossingPath(route, under, layout.gaps, dx, dy), x: x - dx, y: heightAt(gap, { y0: route.a.y, y1: route.ys[0] ?? route.b.y }, x) - dy };
}

/** `main` is a ref to the element around GatorWire's board; `first` is the box to start at, `wire` the wire. */
function useLanes(main, store, wordsOf, first, wire) {
  const now = React.useRef();
  now.current = { ds: store.ds, wordsOf };
  React.useLayoutEffect(() => {
    const box = main.current;
    let hot = null, board = null;
    const watchSize = new ResizeObserver(() => lay());

    const lay = () => {
      board = box.querySelector('.ce-board');
      // While something is being dragged its place changes under the pointer; the board settles when it's let go.
      if (!board || document.querySelector('.ce-drag-ghost')) return;
      const { ds } = now.current;
      const columns = columnsOf(board);
      const here = new Set(columns.flatMap((c) => [...c.querySelectorAll('.ce-node[data-node]')].map((n) => n.dataset.node)));
      const wires = ds.segments.filter((s) => here.has(nodeOf(s.end_a)) && here.has(nodeOf(s.end_b))).map((s) => ({ id: s.id, a: [nodeOf(s.end_a), contactOf(s.end_a)], b: [nodeOf(s.end_b), contactOf(s.end_b)] }));
      layouts.set(board, layBoard(board, columns, '.ce-node', wires));
      for (const el of [board, ...board.querySelectorAll('.ce-node')]) watchSize.observe(el);
      board.querySelector('.ce-contacts')?.dispatchEvent(new Event('scroll'));   // GatorWire draws its wires again
      paint();
    };

    /** Numbers over everything, and the run being pointed at in front of the rest. */
    const paint = () => {
      const layout = board && layouts.get(board);
      if (!layout) return;
      let over = board.querySelector(':scope > .gw-over');
      if (!over) { over = make('svg', { class: 'gw-over', width: 1, height: 1, 'aria-hidden': 'true' }); board.append(over); }
      const { ds, wordsOf: words } = now.current;
      const home = board.getBoundingClientRect();
      const drawn = new Map([...board.querySelectorAll('.ce-line')].map((g) => [g.querySelector('.gw-halo')?.dataset.wire, g]));
      const routes = Object.fromEntries(Object.entries(layout.routes).filter(([id]) => drawn.has(id)));
      const boxes = [...board.querySelectorAll('.ce-gap-insert, .ce-node, .ce-drop-node')].map((el) => el.getBoundingClientRect()).map((r) => {
        const x = board.scrollLeft - home.left - board.clientLeft, y = board.scrollTop - home.top - board.clientTop;
        return { left: r.left + x, right: r.right + x, top: r.top + y, bottom: r.bottom + y };
      });
      const ids = Object.keys(routes);
      const wide = Math.max(0, ...ids.map((id) => id.length)) * 6 + 6;
      const spots = labelSpots(routes, layout.gaps, boxes, wide, 13);
      let front = new Set(), nodes = [];
      if (hot && drawn.has(hot)) {
        const ix = wiringIndex(ds);
        const runs = runsOfWires(ix, [hot]);
        front = new Set([hot, ...runs.flatMap(wiresOf)]);
        nodes = [...new Set(runs.flatMap((r) => pathOf(r)))];
      }
      const parts = [];
      if (nodes.length) parts.push(make('style', {}, `${nodes.map((n) => `.ce-board [data-node="${CSS.escape(n)}"]`).join()} { opacity: 1 !important }`));
      for (const id of ids.filter((x) => front.has(x))) {
        const d = routePath(routes[id], layout.gaps, 0, 0);
        parts.push(make('path', { class: 'gw-front-halo', d }), make('path', { class: 'gw-front', d, stroke: drawn.get(id).querySelector('.ce-line-wire').getAttribute('stroke') }));
      }
      for (const id of [...ids].sort((a, b) => front.has(a) - front.has(b))) {
        const g = drawn.get(id);
        const state = front.has(id) || g.matches('.selected') ? 'on' : front.size || g.matches('.cold, .faded') ? 'off' : '';
        const label = make('text', { class: `gw-number ${state}`, x: spots[id].x.toFixed(1), y: (spots[id].y + 3).toFixed(1), 'data-wire': id }, id);
        const more = id === hot ? words(id) : '';
        if (more) label.append(make('tspan', { x: spots[id].x.toFixed(1), dy: 12 }, more));
        parts.push(label);
      }
      over.replaceChildren(...parts);
    };

    const watch = new MutationObserver((changes) => {
      const mine = changes.filter((m) => !m.target.closest?.('.gw-over') && ![...m.addedNodes, ...m.removedNodes].some((n) => n.matches?.('.gw-over')));
      if (!mine.length) return;
      if (mine.some((m) => m.type !== 'attributes' && !(m.target.closest ? m.target : m.target.parentElement)?.closest('.ce-cable'))) lay(); else paint();
    });
    watch.observe(box, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['d', 'class', 'stroke'] });
    const over = (e) => {
      const id = e.target.closest?.('.ce-line')?.querySelector('.gw-halo')?.dataset.wire ?? null;
      if (id !== hot) { hot = id; paint(); }
    };
    const up = () => setTimeout(lay, 0);
    box.addEventListener('pointerover', over);
    box.addEventListener('pointerleave', over);
    addEventListener('pointerup', up);
    lay();
    // A tall board opens at the thing that was clicked.
    const start = (wire && board?.querySelector(`.gw-number[data-wire="${CSS.escape(wire)}"]`)) || (first && board?.querySelector(`[data-node="${CSS.escape(first)}"]`));
    if (start) {
      const [r, b] = [start.getBoundingClientRect(), board.getBoundingClientRect()];
      if (r.bottom > b.bottom || r.right > b.right || r.top < b.top || r.left < b.left) { board.scrollTop += (r.top + r.bottom - b.top - b.bottom) / 2; board.scrollLeft += (r.left + r.right - b.left - b.right) / 2; }
    }
    return () => { watch.disconnect(); watchSize.disconnect(); box.removeEventListener('pointerover', over); box.removeEventListener('pointerleave', over); removeEventListener('pointerup', up); };
  }, []);
  // A wire added, removed or moved to another pin.
  React.useEffect(() => { dispatchEvent(new Event('pointerup')); }, [store.ds]);
}

/** Around GatorWire's board. */
export function Lanes({ store, wordsOf, first, wire, children }) {
  const main = React.useRef(null);
  useLanes(main, store, wordsOf, first, wire);
  return React.createElement('div', { className: 'gw-lanes', ref: main }, children);
}
