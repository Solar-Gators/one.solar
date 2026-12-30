/**
 * GatorWire: what a click on the drawing shows.
 *
 * Follows every wire from the thing that was clicked to the item at each far end, through as many connectors and
 * splices as there are, and lays the result out in columns: item, connector(s), item. It never uses which end of a wire
 * was recorded first: that says nothing about the car, and it's what used to put a connector next to one random end.
 *
 * No page and no React in here, so tests/gatorwire.test.mjs can run it. `npm run gatorwire` copies it to gatorwire/.
 * What an AI reads and writes follows the same rules in SQL (aix_gw_* in migration 173): tests/aiGatorwire.test.mjs compares them.
 *
 * Words used below:
 *   node     an item (component), a connector or a splice (junction)
 *   contact  a pin, cavity or splice port
 *   arm      one way out of a node: { nodes, contacts, wires, end }, nodes ordered outwards
 *   run      two arms that meet in the same contact (or one, when the other side isn't connected yet)
 */
import { arrangeLanes } from './lanes.js';

const MAX_ARMS = 200;   // a loop of splices can't make the page hang

export const nodeOf = (end) => end.component ?? end.connector ?? end.junction;
export const contactOf = (end) => end.pin ?? end.cavity ?? end.port;
const at = (node, contact) => `${node}\n${contact}`;
const push = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };

/** The project, indexed the way following a wire needs it. */
export function wiringIndex(ds) {
  const nodes = new Map();
  for (const c of ds.components) nodes.set(c.id, { id: c.id, name: c.name, kind: 'component', contacts: c.pins.map((p) => p.pin) });
  for (const c of ds.connectors) nodes.set(c.id, { id: c.id, name: c.name, kind: 'connector', contacts: c.cavities.map((p) => p.cavity) });
  for (const j of ds.junctions) nodes.set(j.id, { id: j.id, name: j.name, kind: 'junction', contacts: j.ports.map((p) => p.port), bonding: j.bonding });

  const wiresAt = new Map();
  const wires = new Map();
  for (const s of ds.segments) {
    wires.set(s.id, s);
    for (const [here, away] of [[s.end_a, s.end_b], [s.end_b, s.end_a]]) {
      if (nodeOf(here)) push(wiresAt, at(nodeOf(here), contactOf(here)), { id: s.id, away });
    }
  }
  // Two connector halves plugged into each other.
  const mates = new Map();
  for (const m of ds.matings ?? []) {
    const a = nodes.get(m.connector_a), b = nodes.get(m.connector_b);
    if (!a || !b) continue;
    const pairs = m.mapping?.kind === 'identity' ? a.contacts.filter((c) => b.contacts.includes(c)).map((c) => ({ a: c, b: c })) : m.mapping?.pairs ?? [];
    for (const pair of pairs) {
      push(mates, at(a.id, pair.a), { node: b.id, contact: pair.b });
      push(mates, at(b.id, pair.b), { node: a.id, contact: pair.a });
    }
  }
  return { nodes, wires, wiresAt, mates };
}

/** The contacts joined to this one inside the node: all of a splice's ports, only itself for a connector. */
function joined(ix, nodeId, contact) {
  const node = ix.nodes.get(nodeId);
  if (node?.kind !== 'junction') return [contact];
  if (node.bonding?.kind === 'all_common') return [...new Set([contact, ...node.contacts])];
  return [...new Set([contact, ...(node.bonding?.groups ?? []).filter((g) => g.includes(contact)).flat()])];
}

/** Every way on from a contact, each followed to its far end(s). Wires in `used` are the way we came. */
function armsFrom(ix, nodeId, contact, used, seen) {
  const arms = [];
  for (const here of joined(ix, nodeId, contact)) {
    for (const wire of ix.wiresAt.get(at(nodeId, here)) ?? []) {
      if (used.has(wire.id)) continue;
      arms.push(...arrive(ix, wire.away, [wire.id], new Set([...used, wire.id]), seen).map((a) => ({ ...a, start: wire.id, from: here })));
    }
    for (const mate of ix.mates.get(at(nodeId, here)) ?? []) {
      if (seen.has(at(mate.node, mate.contact))) continue;
      arms.push(...reach(ix, mate.node, mate.contact, [], used, seen).map((a) => ({ ...a, start: `mate ${mate.node}`, from: here })));
    }
    if (arms.length > MAX_ARMS) break;
  }
  return arms.slice(0, MAX_ARMS);
}

function arrive(ix, end, wires, used, seen) {
  const node = nodeOf(end);
  if (!node || !ix.nodes.has(node)) return [{ nodes: [], contacts: [], wires, end: { kind: 'open' } }];
  return reach(ix, node, contactOf(end), wires, used, seen);
}

function reach(ix, node, contact, wires, used, seen) {
  const step = { nodes: [node], contacts: [contact], wires };
  if (ix.nodes.get(node).kind === 'component') return [{ ...step, end: { kind: 'item', node, contact } }];
  const here = at(node, contact);
  if (seen.has(here)) return [{ ...step, end: { kind: 'stops', node, contact } }];
  const on = armsFrom(ix, node, contact, used, new Set([...seen, here]));
  if (!on.length) return [{ ...step, end: { kind: 'stops', node, contact } }];
  return on.map((a) => ({ nodes: [node, ...a.nodes], contacts: [contact, ...a.contacts], wires: [...wires, ...a.wires], end: a.end }));
}

const startArms = (ix, node, contact) => armsFrom(ix, node, contact, new Set(), new Set([at(node, contact)]));

/** Every run through a connector or splice, or out of a component. */
export function runsThrough(ix, id) {
  const node = ix.nodes.get(id);
  if (!node) return [];
  if (node.kind === 'component') {
    return node.contacts.flatMap((contact) => startArms(ix, id, contact).map((arm) => ({ contact, arms: [arm] })));
  }
  const runs = [];
  const done = new Set();
  for (const contact of node.contacts) {
    if (done.has(contact)) continue;
    for (const c of joined(ix, id, contact)) done.add(c);   // a splice's ports are one place, not one run each
    const arms = startArms(ix, id, contact);
    const pairs = [];
    for (let i = 0; i < arms.length; i++) {
      for (let j = i + 1; j < arms.length; j++) if (arms[i].start !== arms[j].start) pairs.push([arms[i], arms[j]]);
    }
    if (pairs.length) runs.push(...pairs.slice(0, MAX_ARMS).map((pair) => ({ contact, arms: pair })));
    else runs.push(...arms.map((arm) => ({ contact, arms: [arm] })));
  }
  return runs;
}

/** Every run that uses one of these wires, end to end. */
export function runsOfWires(ix, ids) {
  const runs = [];
  for (const id of ids) {
    const wire = ix.wires.get(id);
    if (!wire) continue;
    const [left, right] = [wire.end_a, wire.end_b].map((end) => arrive(ix, end, [], new Set([id]), new Set()));
    for (const a of left) for (const b of right) if (runs.length < MAX_ARMS) runs.push({ wire: id, arms: [a, b] });
  }
  return runs;
}

/** The whole path of a run, one end to the other, through `middle` (the clicked connector) when there is one. */
export const pathOf = (run, middle) => [...[...run.arms[0].nodes].reverse(), ...(middle ? [middle] : []), ...(run.arms[1]?.nodes ?? [])];
export const wiresOf = (run) => [...new Set([...run.arms.flatMap((a) => a.wires), ...(run.wire ? [run.wire] : [])])];

/** Is the run missing an end? `true` when it stops at the clicked thing, at a connector further on, or in mid-air. */
export const unfinished = (run, isItem) => run.arms.some((a) => a.end.kind !== 'item') || (run.arms.length === 1 && !isItem);

/** Runs that go the same way (same ends, through the same things) as one entry: "Battery → Motor, 2 wires". */
export function groupRuns(ix, runs, middle) {
  const isItem = middle ? ix.nodes.get(middle)?.kind === 'component' : false;
  const groups = new Map();
  for (const run of runs) {
    const path = pathOf(run, middle);
    const back = [...path].reverse();
    const open = unfinished(run, isItem);
    const key = `${[path.join('>'), back.join('>')].sort()[0]}${open ? ' open' : ''}`;
    if (!groups.has(key)) groups.set(key, { key, path, runs: [], wires: [], contacts: [], unfinished: open });
    const group = groups.get(key);
    group.runs.push(run);
    group.wires = [...new Set([...group.wires, ...wiresOf(run)])];
    if (run.contact !== undefined && !group.contacts.includes(run.contact)) group.contacts.push(run.contact);
  }
  return [...groups.values()];
}

/**
 * Which side each neighbour goes on: the two arms of a run on opposite sides, and otherwise as they are on the drawing
 * (further left on the drawing = further left here). `where(id)` gives a place on the drawing, or undefined.
 */
function chooseSides(runs, where, middle, isSplice) {
  const key = (arm) => arm.nodes.at(-1);
  const x = (id) => where(id)?.x;
  const side = new Map();
  const ends = [...new Set(runs.flatMap((r) => r.arms.map(key)).filter(Boolean))];
  const centre = x(middle);
  if (isSplice) {
    // Everything on a splice meets in one place, so there are no pairs to keep apart: only the drawing decides.
    const ordered = [...ends].sort((a, b) => (x(a) ?? 0) - (x(b) ?? 0));
    ordered.forEach((id, i) => side.set(id, x(id) === undefined || centre === undefined ? (i ? 'right' : 'left') : x(id) < centre ? 'left' : 'right'));
    const sides = new Set(side.values());
    if (ordered.length > 1 && sides.size === 1) side.set(sides.has('left') ? ordered.at(-1) : ordered[0], sides.has('left') ? 'right' : 'left');
    return side;
  }
  const across = new Map();
  for (const run of runs) {
    const [a, b] = run.arms.map(key);
    if (a && b && a !== b) { push(across, a, b); push(across, b, a); }
  }
  for (const first of ends) {
    if (side.has(first)) continue;
    const groups = [[first], []];   // everything tied to this one, split in two
    const todo = [[first, 0]];
    const placed = new Map([[first, 0]]);
    while (todo.length) {
      const [id, n] = todo.shift();
      for (const other of across.get(id) ?? []) {
        if (placed.has(other) || side.has(other)) continue;
        placed.set(other, 1 - n); groups[1 - n].push(other); todo.push([other, 1 - n]);
      }
    }
    const mean = (ids) => { const xs = ids.map(x).filter((v) => v !== undefined); return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : undefined; };
    const [m0, m1] = groups.map(mean);
    const flip = groups[1].length ? (m0 ?? 0) > (m1 ?? 0) : m0 !== undefined && centre !== undefined && m0 > centre;
    groups.forEach((ids, n) => ids.forEach((id) => side.set(id, (n === 0) !== flip ? 'left' : 'right')));
  }
  return side;
}

/** Columns for the board around `middle`: the far ends outermost, whatever is on the way in between. */
export function columnsAround(ix, middle, runs, where = () => undefined) {
  const node = ix.nodes.get(middle);
  const isItem = node?.kind === 'component';
  const side = isItem ? new Map() : chooseSides(runs, where, middle, node?.kind === 'junction');
  const arms = { left: [], right: [] };
  for (const run of runs) for (const arm of run.arms) if (arm.nodes.length) arms[isItem ? 'right' : side.get(arm.nodes.at(-1)) ?? 'right'].push(arm);

  const placed = new Set([middle]);
  const build = (list) => {
    const depth = Math.max(0, ...list.map((a) => a.nodes.length));
    const columns = Array.from({ length: depth }, () => []);
    const put = (id, column) => { if (!placed.has(id)) { placed.add(id); columns[column].push(id); } };
    for (const arm of list) arm.nodes.slice(0, -1).forEach((id, i) => put(id, i));   // on the way, nearest first
    for (const arm of list) put(arm.nodes.at(-1), depth - 1);                          // then the far ends
    return columns.filter((c) => c.length).map((c) => sortByPlace(c, where));
  };
  const left = build(arms.left).reverse();
  const right = build(arms.right);
  if (isItem) return [[middle], ...right];
  // Nothing on one side: leave a gap there, so it's plain that this end is still to do.
  return [...(left.length ? left : [[]]), [middle], ...(right.length ? right : [[]])];
}

/** Columns for whole runs with nothing in particular in the middle (a line on the drawing was clicked). */
export function columnsOfPaths(runs, where = () => undefined) {
  const x = (id) => where(id)?.x ?? 0;
  const paths = runs.map((r) => pathOf(r)).filter((p) => p.length).map((p) => (x(p[0]) > x(p.at(-1)) ? [...p].reverse() : p));
  const depth = Math.max(0, ...paths.map((p) => p.length));
  const columns = Array.from({ length: depth }, () => []);
  const placed = new Set();
  const put = (id, column) => { if (!placed.has(id)) { placed.add(id); columns[column].push(id); } };
  for (const p of paths) p.slice(0, -1).forEach((id, i) => put(id, i));
  for (const p of paths) put(p.at(-1), depth - 1);
  const shown = columns.filter((c) => c.length).map((c) => sortByPlace(c, where));
  return shown.length === 1 ? [...shown, []] : shown;
}

const sortByPlace = (ids, where) => [...ids].sort((a, b) => (where(a)?.y ?? 0) - (where(b)?.y ?? 0));

/** Where things are on the drawing, and which of them a line on the drawing joins. */
export function readDrawing(diagram, entityOf) {
  const byCell = diagram.byCellId;
  const place = (cell) => {
    if (!cell?.geometry || cell.geometry.x === undefined) return undefined;
    let { x, y = 0 } = cell.geometry;
    let parent = byCell.get(cell.parent);
    for (let i = 0; parent && i < 20; i++) { x += parent.geometry?.x ?? 0; y += parent.geometry?.y ?? 0; parent = byCell.get(parent.parent); }
    return { x: x + (cell.geometry.width ?? 0) / 2, y: y + (cell.geometry.height ?? 0) / 2 };
  };
  const lines = [];
  for (const cell of byCell.values()) {
    if (cell.kind !== 'edge') continue;
    const a = entityOf.get(cell.source), b = entityOf.get(cell.target);
    if (a && b && a !== b) lines.push({ id: cell.entityId, a, b });
  }
  return { where: (id) => place(diagram.byEntityId.get(id)), lines };
}

/** Things a line on the drawing joins to `id` that no recorded wire leads towards. */
export function drawnOnly(ix, drawing, id, runs) {
  const reached = new Set(runs.flatMap((r) => r.arms.flatMap((a) => a.nodes)));
  const drawn = drawing.lines.filter((l) => l.a === id || l.b === id).map((l) => (l.a === id ? l.b : l.a));
  return [...new Set(drawn)].filter((other) => ix.nodes.has(other) && other !== id && !reached.has(other));
}

/**
 * Everything a click needs: `{ kind, id, groups, columns, wires, drawn }`.
 *   target: { node: id } for an item, connector or splice; { link: id, wires, nodes } for a line on the drawing
 *   only:   the key of one group, to show just that one
 */
export function openView(ds, drawing, target, only) {
  const ix = wiringIndex(ds);
  const name = (id) => ix.nodes.get(id)?.name ?? id;
  let tidy;   // worked out when a board asks for it: pointing at things only needs the words
  if (target.node) {
    const id = target.node;
    const all = runsThrough(ix, id);
    const groups = groupRuns(ix, all, id).map((g) => withWords(ix, g, drawing));
    const runs = only ? groups.find((g) => g.key === only)?.runs ?? all : all;
    const drawn = drawnOnly(ix, drawing, id, all);
    let columns = columnsAround(ix, id, runs, drawing.where);
    if (!only) columns = fillGaps(columns, id, drawn, drawing.where, ix.nodes.get(id)?.kind === 'component');
    return { ix, name, id, groups, get columns() { return (tidy ??= fewestCrossings(ds, ix, columns)); }, drawn, wires: [...new Set(runs.flatMap(wiresOf))] };
  }
  const all = runsOfWires(ix, target.wires ?? []);
  const groups = groupRuns(ix, all).map((g) => withWords(ix, g, drawing));
  const runs = only ? groups.find((g) => g.key === only)?.runs ?? all : all;
  const columns = runs.length ? columnsOfPaths(runs, drawing.where) : (target.nodes ?? []).map((n) => (n ? [n] : []));
  while (columns.length < 2) columns.push([]);
  return { ix, name, link: target.link, groups, get columns() { return (tidy ??= fewestCrossings(ds, ix, columns)); }, drawn: [], wires: [...new Set(runs.flatMap(wiresOf))] };
}

/**
 * What lights up on the drawing for a view: { nodes, lines }. `only` is the key of one group, as in openView.
 * A step of a run with no line of its own (the drawing often leaves a connector out) takes the line that skips over it.
 */
export function onDrawing(ds, view, drawing, target, only) {
  const nodes = new Set([target.node, ...(target.nodes ?? [])].filter(Boolean));
  const lines = new Set([target.link].filter(Boolean));
  const recorded = new Map(ds.links.map((l) => [l.id, l.conductor_ids ?? []]));
  const between = (a, b, wires) => drawing.lines.filter((l) => ((l.a === a && l.b === b) || (l.a === b && l.b === a))
    && (!wires || !recorded.get(l.id)?.length || recorded.get(l.id).some((w) => wires.includes(w))));   // two lines side by side: only the one with these wires
  for (const g of view.groups) {
    if (only && g.key !== only) continue;
    const { path } = g;
    for (const id of path) nodes.add(id);
    const missing = [];
    for (let i = 1; i < path.length; i++) {
      const drawn = between(path[i - 1], path[i], g.wires);
      for (const l of drawn) lines.add(l.id);
      if (!drawn.length) missing.push(i);
    }
    for (let i = 0; i < path.length; i++) {
      for (let j = i + 2; j < path.length; j++) if (missing.some((m) => m > i && m <= j)) for (const l of between(path[i], path[j], g.wires)) lines.add(l.id);
    }
  }
  if (!only) for (const other of view.drawn ?? []) { nodes.add(other); for (const l of between(view.id, other)) lines.add(l.id); }
  return { nodes, lines };
}

/** The boxes in each column, in the order that crosses the fewest wires. */
function fewestCrossings(ds, ix, columns) {
  const wires = ds.segments.filter((s) => nodeOf(s.end_a) && nodeOf(s.end_b)).map((s) => ({ id: s.id, a: [nodeOf(s.end_a), contactOf(s.end_a)], b: [nodeOf(s.end_b), contactOf(s.end_b)] }));
  return arrangeLanes(columns.map((ids) => ids.map((id) => ({ id, pins: ix.nodes.get(id)?.contacts ?? [] }))), wires, true).order.map((items) => items.filter((x) => !x.lane).map((x) => x.id));
}

/** An empty side takes what the drawing shows there, so the person only has to join the pins. */
function fillGaps(columns, middle, drawn, where, isItem) {
  if (!drawn.length) return columns;
  if (isItem) return columns.length > 1 ? columns : [...columns, sortByPlace(drawn, where)];
  const first = !columns[0].length, last = !columns.at(-1).length;
  if (!first && !last) return columns;
  const x = (id) => where(id)?.x ?? 0;
  let left = first ? drawn : [], right = first ? [] : drawn;
  if (first && last) {
    left = drawn.filter((id) => x(id) < x(middle));
    right = drawn.filter((id) => !left.includes(id));
  }
  return columns.map((c, i) => (c.length ? c : sortByPlace(i === 0 ? left : right, where)));
}

/** Read left to right as on the drawing, and say it in words. */
function withWords(ix, group, drawing) {
  const x = (id) => drawing.where(id)?.x ?? 0;
  const path = group.path.length > 1 && x(group.path[0]) > x(group.path.at(-1)) ? [...group.path].reverse() : group.path;
  return { ...group, path, names: path.map((id) => ix.nodes.get(id)?.name ?? id) };
}
