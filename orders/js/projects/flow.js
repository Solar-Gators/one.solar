/**
 * A workflow as a drawing (Settings → Statuses): where the steps and arrows go, and what adding, removing or moving one does
 * to the rest. No page and no database, so tests/workflowDrawing.test.mjs can check it. A workflow here is
 * { statuses: [{ id, name, category, color }], transitions: [{ id, name, from_status (null: from any), to_status, …rules }] }.
 */
import { CATEGORIES, newId, unreachableStatuses } from './core.js';

export const NODE = { w: 142, h: 54, any: 24 };   // `any`: the extra line for "from any step"
const GAP = 92, PAD = 20, EDGE = 6, LEVEL = 25;

const catIx = (cat) => CATEGORIES.findIndex(([k]) => k === cat);
export const stepIx = (m, id) => m.statuses.findIndex((s) => s.id === id);
export const stepName = (m, id) => m.statuses.find((s) => s.id === id)?.name || 'Any step';
const pairKey = (t) => `${t.from_status || ''}>${t.to_status}`;
export const hasRules = (t) => !!(t.role_ids?.length || t.require_fields?.length || t.require_comment || t.require_approval || t.conditions || t.actions?.length);

// ---------------------------------------------------------------- how items move

export const freeSet = (m) => m.statuses.map((s) => ({ from_status: null, to_status: s.id, name: s.name }));
export const stepSet = (m) => m.statuses.slice(0, -1).flatMap((s, n) => [
  { from_status: s.id, to_status: m.statuses[n + 1].id, name: `Move to ${m.statuses[n + 1].name}` },
  { from_status: m.statuses[n + 1].id, to_status: s.id, name: `Back to ${s.name}` }]);
const same = (m, set) => set.length === m.transitions.length && set.every((x) => m.transitions.some((t) => pairKey(t) === pairKey(x)));
/** 'free' (any step to any other), 'steps' (the next one, or back one) or 'custom' (the arrows that are drawn). */
export const modeOf = (m) => (m.statuses.length && same(m, freeSet(m)) ? 'free' : m.statuses.length > 1 && same(m, stepSet(m)) ? 'steps' : 'custom');

/** Use these moves; one that stays (same from and to) keeps its name and rules. */
const use = (m, set) => {
  m.transitions = set.map((x) => m.transitions.find((t) => pairKey(t) === pairKey(x)) || { id: newId(), ...x });
};
/** Steps in the order of their columns, and the moves the mode asks for. */
export function tidy(m, mode) {
  m.statuses = m.statuses.map((s, n) => [s, n]).sort((a, z) => catIx(a[0].category) - catIx(z[0].category) || a[1] - z[1]).map(([s]) => s);
  if (mode === 'free') use(m, freeSet(m));
  else if (mode === 'steps') use(m, stepSet(m));
}
/** The moves with rules that another way of moving would lose. */
export const lostBy = (m, mode) => {
  if (mode === 'custom') return [];
  const keep = new Set((mode === 'free' ? freeSet(m) : stepSet(m)).map(pairKey));
  return m.transitions.filter((t) => hasRules(t) && !keep.has(pairKey(t)));
};
/** From "Any order" to arrows of your own: start with step by step, and keep the moves that have rules. */
export function startCustom(m, was) {
  if (was !== 'free') return;
  m.transitions = [...stepSet(m).map((x) => ({ id: newId(), ...x })), ...m.transitions.filter(hasRules)];
}

// ---------------------------------------------------------------- arrows

export const defaultName = (m, from, to) => (!from ? stepName(m, to) : `${stepIx(m, to) < stepIx(m, from) ? 'Back' : 'Move'} to ${stepName(m, to)}`);
const plainName = (t, was) => ['', 'Move to ', 'Back to '].some((p) => t.name === p + was) || t.name.endsWith(` → ${was}`);
export const arrowBetween = (m, from, to, but = null) => m.transitions.find((t) => t !== but && (t.from_status || null) === (from || null) && t.to_status === to);

/** A new arrow, or the one that is already there. */
export function connect(m, from, to) {
  if (from === to) return null;
  const old = arrowBetween(m, from, to);
  if (old) return old;
  const t = { id: newId(), name: defaultName(m, from, to), from_status: from || null, to_status: to };
  m.transitions.push(t);
  return t;
}
/** An arrow's end put on another step: its rules stay, and its name too unless it was only the step's name. False: it can't go there. */
export function repoint(m, t, { from = t.from_status || null, to = t.to_status }) {
  if (from === to || arrowBetween(m, from, to, t)) return false;
  const plain = plainName(t, stepName(m, t.to_status));
  Object.assign(t, { from_status: from, to_status: to });
  if (plain) t.name = defaultName(m, from, to);
  return true;
}
/** A step's new name also goes on the buttons that were named after it. */
export function rename(m, s, name) {
  const was = s.name;
  s.name = name;
  for (const t of m.transitions) {
    if (t.to_status === s.id && plainName(t, was)) t.name = t.name.slice(0, t.name.length - was.length) + name;
    if (t.from_status === s.id && t.name.startsWith(`${was} → `)) t.name = name + t.name.slice(was.length);
  }
}

// ---------------------------------------------------------------- steps

/** A step at the end of its column, put into the line: what led on from the step before it leads on from this one, with its rules. */
export function addStep(m, category, mode, name = 'New step') {
  const at = m.statuses.reduce((last, q, k) => (catIx(q.category) <= catIx(category) ? k + 1 : last), 0);
  const before = m.statuses[at - 1], after = m.statuses[at];
  const names = new Set(m.statuses.map((s) => s.name.toLowerCase()));
  let label = name;
  for (let n = 2; names.has(label.toLowerCase()); n++) label = `${name} ${n}`;
  const s = { id: newId(), name: label, category, color: { todo: 'gray', doing: 'blue', done: 'green' }[category], x: 0, y: 0 };
  m.statuses.splice(at, 0, s);
  if (mode === 'free') return s;
  const on = before && after && arrowBetween(m, before.id, after.id), back = before && after && arrowBetween(m, after.id, before.id);
  if (on) on.from_status = s.id;
  if (back) repoint(m, back, { to: s.id });
  if (before) connect(m, before.id, s.id);
  if (before && back) connect(m, s.id, before.id);
  if (after) connect(m, s.id, after.id);
  return s;
}
/** Take a step out, and close the line it was in. */
export function removeStep(m, id) {
  const n = stepIx(m, id), before = m.statuses[n - 1]?.id, after = m.statuses[n + 1]?.id;
  if (before && after) {
    const [i, o, bi, bo] = [arrowBetween(m, before, id), arrowBetween(m, id, after), arrowBetween(m, after, id), arrowBetween(m, id, before)];
    if (i && o) repoint(m, o, { from: before });
    if (bi && bo) repoint(m, bo, { from: after });
  }
  m.statuses.splice(n, 1);
  m.transitions = m.transitions.filter((t) => t.from_status !== id && t.to_status !== id);
}
/** Put a step at place `n` (counted without it) in a column. */
export function placeStep(m, id, category, n) {
  const s = m.statuses.find((q) => q.id === id);
  m.statuses = m.statuses.filter((q) => q !== s);
  s.category = category;
  m.statuses.splice(n, 0, s);
}
/** One place left or right; at the edge of its column it goes into the next column. */
export function nudge(m, id, by) {
  const n = stepIx(m, id), [a, z] = [m.statuses[n], m.statuses[n + by]];
  if (!z) return false;
  if (a.category !== z.category) a.category = z.category;
  else [m.statuses[n], m.statuses[n + by]] = [z, a];
  return true;
}

/** Steps nothing leads to, and steps (not finished ones) nothing leads out of. */
export const problems = (m) => ({
  lost: unreachableStatuses(m.statuses, m.transitions),
  stuck: m.statuses.filter((s) => s.category !== 'done' && !m.transitions.some((t) => (!t.from_status || t.from_status === s.id) && t.to_status !== s.id)),
});

// ---------------------------------------------------------------- where everything goes

/**
 * Steps in one row, in their columns. Next step: a straight arrow. Further on: over the top. Back: underneath. Each of those
 * has a height of its own wherever two would lie on each other, so no arrow runs through a step or along another arrow.
 */
export function layout(m, { arrows = true } = {}) {
  const pos = {}, zones = [];
  let x = EDGE;
  for (const [key, label] of CATEGORIES) {
    const list = m.statuses.filter((s) => s.category === key);
    const w = 2 * PAD + (list.length ? list.length * NODE.w + (list.length - 1) * GAP : NODE.w);
    list.forEach((s, n) => (pos[s.id] = x + PAD + n * (NODE.w + GAP)));
    zones.push({ key, label, x, w });
    x += w + GAP - 2 * PAD;
  }
  const width = x - (GAP - 2 * PAD) + EDGE;
  const h = NODE.h + (arrows && m.transitions.some((t) => !t.from_status) ? NODE.any : 0);

  const list = arrows ? m.transitions.filter((t) => t.from_status && t.from_status in pos && t.to_status in pos).map((t) => ({ t, a: stepIx(m, t.from_status), z: stepIx(m, t.to_status) })) : [];
  const straight = new Set();
  for (const q of list) if (q.z - q.a === 1 && !straight.has(q.a)) { straight.add(q.a); q.side = 'line'; } else q.side = q.z > q.a ? 'top' : 'bottom';
  const heights = (side) => {
    const levels = [];
    for (const q of list.filter((k) => k.side === side).sort((c, d) => Math.abs(c.z - c.a) - Math.abs(d.z - d.a))) {
      const [lo, hi] = [Math.min(q.a, q.z), Math.max(q.a, q.z)];
      let n = 0;
      while (levels[n]?.some(([l, r]) => lo < r && l < hi)) n++;
      (levels[n] ||= []).push([lo, hi]);
      q.level = n;
    }
    return levels.length ? 24 + (levels.length - 1) * LEVEL + 12 : 10;
  };
  const base = 32 + heights('top'), under = heights('bottom'), bottom = base + h;
  // Where on a step's edge each arrow starts or ends: in the order that keeps them from crossing there.
  const ends = {};
  for (const q of list) if (q.side !== 'line') for (const [end, at, other] of [['from', q.a, q.z], ['to', q.z, q.a]]) (ends[`${q.side}${at}`] ||= []).push({ q, end, left: other < at });
  for (const [key, all] of Object.entries(ends)) {
    all.sort((c, d) => d.left - c.left || (c.left ? c.q.level - d.q.level : d.q.level - c.q.level));
    const left = pos[m.statuses[Number(key.replace(/\D/g, ''))].id];
    all.forEach((e, n) => (e.q[`${e.end}X`] = left + (NODE.w * (n + 1)) / (all.length + 1)));
  }
  const drawn = list.map((q) => {
    if (q.side === 'line') {
      const [x1, x2, y] = [pos[q.t.from_status] + NODE.w, pos[q.t.to_status], base + NODE.h / 2];
      return { t: q.t, d: `M${x1} ${y} H${x2 - 3}`, label: [(x1 + x2) / 2, y], from: [x1 + 7, y], to: [x2 - 9, y] };
    }
    const up = q.side === 'top' ? -1 : 1;
    const edge = up < 0 ? base : bottom, y = edge + up * (24 + q.level * LEVEL);
    const [x1, x2] = [q.fromX, q.toX], go = Math.sign(x2 - x1), r = Math.min(9, Math.abs(x2 - x1) / 2);
    return { t: q.t, d: `M${x1} ${edge} V${y - up * r} Q${x1} ${y} ${x1 + go * r} ${y} H${x2 - go * r} Q${x2} ${y} ${x2} ${y - up * r} V${edge + up * 3}`,
      label: [(x1 + x2) / 2, y], from: [x1, edge + up * 7], to: [x2, edge + up * 9] };
  });
  return { width, height: bottom + under + 40, base, h, pos, zones, arrows: drawn };
}

/** Where a step dropped with its middle at `x` goes: its column, and its place counted without it. */
export function dropAt(m, l, id, x) {
  const far = (z) => (x < z.x ? z.x - x : x > z.x + z.w ? x - z.x - z.w : 0);
  const zone = l.zones.reduce((best, z) => (far(z) < far(best) ? z : best));
  const others = m.statuses.filter((s) => s.id !== id);
  let n = others.findIndex((s) => catIx(s.category) > catIx(zone.key) || (s.category === zone.key && l.pos[s.id] + NODE.w / 2 > x));
  if (n < 0) n = others.length;
  return { category: zone.key, n };
}

// ---------------------------------------------------------------- something close to start from

const step = (name, category, color) => ({ name, category, color });
export const STARTS = [
  { key: 'simple', name: 'Simple', about: 'To do, doing, done. In any order.', mode: 'free', steps: [step('To Do', 'todo', 'gray'), step('In Progress', 'doing', 'blue'), step('Done', 'done', 'green')] },
  { key: 'checked', name: 'Checked before done', about: 'Someone other than the owner approves it first.', mode: 'steps',
    steps: [step('To Do', 'todo', 'gray'), step('In Progress', 'doing', 'blue'), step('In Review', 'doing', 'purple'), step('Done', 'done', 'green')],
    rules: { '2>3': { name: 'Approve', require_approval: true, no_self_approval: true }, '2>1': { name: 'Ask for changes', require_comment: true } } },
  { key: 'request', name: 'Request and pickup', about: 'Someone asks, someone makes it, they pick it up.', mode: 'steps',
    steps: [step('Requested', 'todo', 'gray'), step('Reviewing', 'doing', 'amber'), step('In Progress', 'doing', 'blue'), step('Ready to pickup', 'doing', 'purple'), step('Done', 'done', 'green')],
    rules: { '1>0': { name: 'Ask for more', require_comment: true }, '2>3': { name: 'Ready to pick up', actions: [{ type: 'notify', to: 'reporter', message: '{key} is ready to pick up' }] } } },
  { key: 'empty', name: 'Empty', about: 'A first and a last step.', mode: 'steps', steps: [step('To Do', 'todo', 'gray'), step('Done', 'done', 'green')] },
];
export function startFrom(key) {
  const s = STARTS.find((q) => q.key === key);
  const m = { statuses: s.steps.map((q) => ({ id: newId(), ...q, x: 0, y: 0 })), transitions: [] };
  tidy(m, s.mode);
  for (const [pair, rules] of Object.entries(s.rules || {})) {
    const [a, z] = pair.split('>').map((n) => m.statuses[n].id);
    Object.assign(arrowBetween(m, a, z), structuredClone(rules));
  }
  return m;
}
