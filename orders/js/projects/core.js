/**
 * Projects: small pure helpers shared by the pages (tested in Node: tests/projectsModules.test.mjs).
 * Nothing here talks to the database; the rules that matter are enforced there (migration 051).
 */
import { shownMessage, shownSpaceRole } from '../../../shared/shown-words.js';

/** What a project role can be allowed to do (pm_roles.caps), with the words the pages use. */
export const CAPS = [
  ['view', 'See the Space', 'Open the Space and read everything in it.'],
  ['comment', 'Comment', 'Write comments and mention people.'],
  ['create', 'Create items', 'Add work items, link documents, and edit items that are theirs.'],
  ['edit', 'Edit items', 'Change any item in the Space.'],
  ['assign', 'Assign people', 'Make someone else the owner of an item.'],
  ['transition', 'Move items between statuses', 'Make the moves the workflow allows (each move can still be limited to some roles).'],
  ['approve', 'Approve', 'Approve moves that need approval, and formally accept finished work.'],
  ['delete', 'Archive and delete items', 'Archive and restore items, delete them (deleted ones can be put back for 90 days), and remove other people\'s comments.'],
  ['plan', 'Plan and schedule', 'Dependencies, sprints, baselines, rescheduling and calendar events.'],
  ['boards', 'Shared boards and views', 'Save boards, views and dashboards that everyone in the Space sees.'],
  ['automations', 'Automation rules', 'Create and change the Space\'s rules.'],
  ['configure', 'Space settings, kinds of work and fields', 'Space details, kinds of work, custom fields and form layouts.'],
  ['workflows', 'Workflows', 'Statuses and the moves between them.'],
  ['members', 'Members and roles', 'Add people, change their role, and edit roles.'],
];

/** What a role's abilities add up to (the database's pmx_role_gives, 098): some come with others and have no tick box. */
export const roleGives = (caps) => [...caps, ...(caps.includes('delete') ? ['archive', ...(caps.includes('configure') ? ['space'] : [])] : [])];

export const PRIORITIES = [['urgent', 'Urgent', 'red-strong'], ['high', 'High', 'orange'], ['medium', 'Medium', 'blue'], ['low', 'Low', 'gray']];
export const CATEGORIES = [['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done']];
export const TONES = ['gray', 'blue', 'green', 'teal', 'amber', 'orange', 'red', 'pink', 'purple', 'navy'];
export const DEP_KINDS = { FS: 'Finish → start', SS: 'Start → start', FF: 'Finish → finish', SF: 'Start → finish' };
export const DOC_CATEGORIES = ['CAD', 'Drawings', 'Analysis', 'Manufacturing', 'Test Report', 'Design Review', 'Requirements', 'General Documentation'];

export const FIELD_TYPES = [
  ['text', 'Short text'], ['longtext', 'Long text'], ['richtext', 'Formatted text'], ['integer', 'Whole number'], ['decimal', 'Number'],
  ['date', 'Date'], ['datetime', 'Date and time'], ['checkbox', 'Checkbox'], ['select', 'Dropdown (one choice)'], ['multiselect', 'Dropdown (several choices)'],
  ['user', 'Person'], ['multiuser', 'People'], ['url', 'Link'], ['tags', 'Tags'], ['duration', 'Duration (hours)'], ['currency', 'Money'], ['formula', 'Calculated'],
  ['files', 'File'], ['pictures', 'Pictures'],   // 148: only a process asks for these (Processes and builders)
];
/** A field with a value of its own on the item, to list, filter, set or require: not worked out, not files. */
export const holdsValue = (f) => !['formula', 'files', 'pictures'].includes(f.type);

/** The built-in fields a form layout can hold (the title is always there), with their labels. */
export const BUILTIN_FIELDS = [
  ['description', 'Description'], ['priority', 'Priority'], ['owner', 'Owner'], ['collaborators', 'Collaborators'], ['division', 'CE division'],
  ['subsystem', 'Subsystem'], ['vehicle', 'Car'], ['start_date', 'Start date'], ['due_date', 'Due date'], ['estimate_hours', 'Estimate (hours)'],
  ['progress', 'Progress'], ['parent', 'Parent'], ['sprint', 'Sprint'], ['car', 'Car cycle'], ['labels', 'Labels'], ['acceptance', 'What "done" means'], ['blocked', 'Blocked'],
];
/** Built-in fields a workflow move can require. */
export const REQUIRABLE = ['owner', 'description', 'due_date', 'start_date', 'estimate_hours', 'division', 'subsystem', 'parent', 'sprint', 'acceptance', 'labels', 'vehicle'];

export function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** "cf.test_date" or "due_date" → its label in this project. */
export function fieldLabel(key, fields = []) {
  if (key === 'comment') return 'A comment';
  if (key.startsWith('cf.')) return fields.find((f) => f.key === key.slice(3))?.name || key.slice(3);
  return BUILTIN_FIELDS.find(([k]) => k === key)?.[1] || key;
}

/**
 * The form for a kind of item: the type's own layout, else the project's, else the standard one (every built-in
 * field, then every custom field that applies to the type). → [{ title, fields: [{ key, required }] }]
 */
export function layoutFor(cfg, typeId, kind, transitionId = null) {
  const own = (cfg.layouts || []).filter((l) => l.kind === kind && (l.transition_id || null) === transitionId);
  const hit = own.find((l) => l.type_id === typeId) || own.find((l) => !l.type_id);
  if (hit) return hit.sections;
  if (kind === 'transition') return [];
  const custom = (cfg.fields || []).filter((f) => !f.archived_at && (!f.type_ids?.length || f.type_ids.includes(typeId)));
  const basic = kind === 'create'
    ? ['description', 'owner', 'priority', 'due_date', 'parent']
    : ['description', 'owner', 'collaborators', 'priority', 'start_date', 'due_date', 'estimate_hours', 'progress', 'division', 'subsystem', 'parent', 'sprint', 'car', 'labels', 'acceptance', 'blocked'];
  return [
    { title: 'Details', fields: basic.map((key) => ({ key })) },
    ...(custom.length ? [{ title: 'More', fields: custom.map((f) => ({ key: `cf.${f.key}` })) }] : []),
  ];
}

/** 148: a making Space has a role with the key "builder"; its moves belong to a process's own list of builders (pm_builders), not to a role. */
export const builderRole = (cfg) => cfg.roles?.find((r) => r.key === 'builder')?.id || null;
/** Is this kind of work a process: does its workflow have moves only builders make? */
export const isProcess = (cfg, type) => {
  const role = builderRole(cfg);
  return !!role && !!type && cfg.transitions.some((t) => t.workflow_id === type.workflow_id && t.role_ids?.includes(role));
};
/** A move only for "me as the requester / owner" isn't offered to anyone else. Any other condition is left to the database. */
const mineOnly = (c, item, me) => {
  if (c?.any) return c.any.some((x) => mineOnly(x, item, me));
  const col = { reporter: 'reporter_id', owner: 'owner_id' }[c?.f];
  return !col || c.op !== 'eq' || c.v !== 'me' || !me || item[col] === undefined || item[col] === me;
};

/** The moves someone can pick for an item: the workflow's transitions out of its status (not ones they're shut out of). */
export function movesFor(cfg, item, { roleIds = [], manage = false, lead = false, me = null } = {}) {
  const type = cfg.types.find((t) => t.id === item.type_id);
  if (!type) return [];
  const builder = builderRole(cfg);
  const builds = lead || !!cfg.builders?.some((x) => x.type_id === type.id && x.user_id === me);
  return cfg.transitions
    .filter((t) => t.workflow_id === type.workflow_id && (t.from_status === item.status_id || !t.from_status) && t.to_status !== item.status_id)
    .filter((t) => manage || !t.role_ids?.length || t.role_ids.some((r) => (r === builder ? builds : roleIds.includes(r))))
    .filter((t) => mineOnly(t.conditions, item, me))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

/** The move that takes an item to a status (a specific "from" beats "from any"), or null. */
export const moveTo = (cfg, item, statusId, who) => {
  const list = movesFor(cfg, item, who).filter((t) => t.to_status === statusId);
  return list.find((t) => t.from_status) || list[0] || null;
};

/** What a move asks for before it happens: the fields to fill and whether a comment is needed. */
export function moveNeeds(cfg, item, tr) {
  const layout = layoutFor(cfg, item.type_id, 'transition', tr.id);
  const keys = [...new Set([...(tr.require_fields || []), ...layout.flatMap((s) => s.fields.map((f) => f.key))])];
  const required = new Set([...(tr.require_fields || []), ...layout.flatMap((s) => s.fields.filter((f) => f.required).map((f) => f.key))]);
  return { keys, required, comment: !!tr.require_comment, approval: !!tr.require_approval };
}

/** A board's columns: the saved ones (without statuses that no longer exist), or one per status of the workflows in play. */
export function boardColumns(config, statuses) {
  const known = new Map(statuses.map((s) => [s.id, s]));
  const saved = (config?.columns || [])
    .map((c) => ({ name: c.name, wip: Number(c.wip) || null, status_ids: (c.status_ids || []).filter((id) => known.has(id)) }))
    .filter((c) => c.name);
  if (saved.length) return saved;
  // No saved columns: statuses with the same name share a column (handy across projects).
  const byName = new Map();
  for (const s of [...statuses].sort((a, b) => ['todo', 'doing', 'done'].indexOf(a.category) - ['todo', 'doing', 'done'].indexOf(b.category) || a.sort - b.sort)) {
    const k = s.name.trim().toLowerCase();
    if (!byName.has(k)) byName.set(k, { name: s.name, wip: null, status_ids: [] });
    byName.get(k).status_ids.push(s.id);
  }
  return [...byName.values()];
}

/** A rank between two neighbours (either may be missing). */
export function rankBetween(before, after) {
  const a = before === null || before === undefined ? null : Number(before);
  const b = after === null || after === undefined ? null : Number(after);
  if (a === null && b === null) return 1000;
  if (a === null) return b - 1000;
  if (b === null) return a + 1000;
  return (a + b) / 2;
}

/**
 * Progress three ways, each labelled with how it's worked out (a count of closed items alone says little).
 * rows: pm_rollup groups (or sums of them).
 */
export function progressOf(rows) {
  const sum = (k) => rows.reduce((s, r) => s + Number(r[k] || 0), 0);
  const total = sum('total');
  const estTotal = sum('est_total');
  const ms = sum('ms_total');
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);
  return {
    total, done: sum('done'), doing: sum('doing'), todo: sum('todo'), overdue: sum('overdue'), blocked: sum('blocked'), unassigned: sum('unassigned'),
    byCount: { value: pct(sum('done'), total), how: 'Items finished ÷ all items' },
    byEffort: { value: pct(sum('est_done'), estTotal), how: `Estimated hours finished ÷ all estimated hours${sum('est_missing') ? ` (${sum('est_missing')} item${sum('est_missing') === 1 ? ' has' : 's have'} no estimate and aren't counted)` : ''}` },
    byMilestones: { value: pct(sum('ms_done'), ms), how: `Milestones reached ÷ all milestones (${sum('ms_done')} of ${ms})` },
    msLate: sum('ms_late'),
    nextMs: rows.map((r) => r.next_ms).filter(Boolean).sort()[0] || null,
  };
}

/** A kind's symbol. A tick reads as "done", so a kind set up with one (Task, in the templates) shows a square instead. */
export const kindIcon = (t) => (/^[✓✔☑✅]\uFE0F?$/u.test(t.icon || '') ? '■' : t.icon || t.name[0]);

/** Does a project need someone to step in? → the reasons (empty: it's fine). */
export function attention(p) {
  const why = [];
  if (p.msLate) why.push(`${p.msLate} milestone${p.msLate === 1 ? '' : 's'} late`);
  // compared with what's still open: against everything ever done, the warning went quiet as a season went on
  const open = p.total - p.done;
  if (open && p.overdue / open >= 0.2) why.push(`${p.overdue} of ${open} open items overdue`);
  if (p.blocked >= 3) why.push(`${p.blocked} items blocked`);
  if (open >= 5 && p.unassigned / open >= 0.4) why.push(`${p.unassigned} open items have no owner`);
  return why;
}

/** Hours of open work per person per week (by due date; undated work in "No date"). → { weeks: [iso], rows: [{ id, total, byWeek, hours }] } */
export function workload(items, people, prefs = [], { weeks = 6, today = new Date() } = {}) {
  const monday = (d) => {
    const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
    return x;
  };
  const start = monday(today);
  const labels = Array.from({ length: weeks }, (_, i) => new Date(start.getTime() + i * 7 * 86400000).toISOString().slice(0, 10));
  const cap = new Map(prefs.map((p) => [p.user_id, p.hours_per_week === null || p.hours_per_week === undefined ? null : Number(p.hours_per_week)]));
  const rows = new Map();
  const row = (id) => rows.get(id) || rows.set(id, { id, total: 0, items: 0, unestimated: 0, byWeek: Object.fromEntries(labels.map((w) => [w, 0])), undated: 0, late: 0, hours: cap.get(id) ?? null }).get(id);
  for (const it of items) {
    if (it.category === 'done') continue;
    const r = row(it.owner_id || '');
    const h = Number(it.estimate_hours) || 0;
    r.items++;
    if (!h) r.unestimated++;
    r.total += h;
    if (!it.due_date) r.undated += h;
    else {
      const w = monday(new Date(`${it.due_date}T12:00:00`)).toISOString().slice(0, 10);
      if (w < labels[0]) r.late += h;
      else if (w in r.byWeek) r.byWeek[w] += h;
    }
  }
  for (const p of people) row(p.id);
  return { weeks: labels, rows: [...rows.values()].sort((a, b) => b.total - a.total) };
}

/** "3 days ago", "in 2 days", "today". */
/**
 * 151: a Space's update, written from its items after the stand-up. One line each for what was finished and started since the last
 * update, what is stuck, late and without an owner; a line with nothing in it is left out, and an item is in one line only.
 * items: from pm_search. since: when the last update was posted. nameOf(user id), statusOf(item): { name, first } (first: the first
 * "in progress" status, so its items are the ones that were started).
 */
export function standupText(items, { since, today, nameOf, statusOf, most = 6 }) {
  const day = String(since).slice(0, 10);
  const some = (list, tail = () => '') => {
    const who = new Map();   // "A, B (Mel), C (Sam)": one name after what's theirs
    list.slice(0, most).forEach((i) => { const n = tail(i); who.set(n, [...(who.get(n) || []), i.title]); });
    return [...who].map(([n, titles]) => titles.join(', ') + (n ? ` (${n})` : '')).join(', ') + (list.length > most ? ` and ${list.length - most} more` : '');
  };
  const owner = (i) => (i.owner_id ? nameOf(i.owner_id) : '');
  const open = items.filter((i) => i.category !== 'done');
  const stuck = open.filter((i) => i.blocked);
  const late = open.filter((i) => !i.blocked && i.due_date && i.due_date < today);
  const calm = open.filter((i) => !stuck.includes(i) && !late.includes(i));
  const doing = calm.filter((i) => i.category === 'doing');
  const further = new Map();
  doing.filter((i) => !statusOf(i).first).forEach((i) => { const n = statusOf(i).name; further.set(n, [...(further.get(n) || []), i]); });
  const say = (label, list, tail) => (list.length ? `${label}: ${some(list, tail)}.` : '');
  const why = (i) => { const w = String(i.blocked_reason || '').replace(/^waiting (on|for)[:\s]*/i, '').replace(/[.\s]+$/, ''); return w ? `${i.title} waits on ${w}` : `${i.title} can't go on`; };
  return [
    say('Finished', items.filter((i) => i.category === 'done' && i.completed_at && i.completed_at > since), owner),
    say('Started', doing.filter((i) => statusOf(i).first && i.actual_start && i.actual_start >= day), owner),
    ...[...further].map(([name, list]) => say(name, list, owner)),
    stuck.length ? `Stuck: ${stuck.slice(0, most).map(why).join('; ')}${stuck.length > most ? `; and ${stuck.length - most} more` : ''}.` : '',
    say('Late', late, owner),
    say('Nobody has', calm.filter((i) => i.category === 'todo' && !i.owner_id)),
  ].filter(Boolean).join('\n');
}

/** People by first name, or their full name when two of them share it: "Sam", "Lee Example". */
export function firstNames(people) {
  const first = (p) => (p.full_name || '').trim().split(/\s+/)[0];
  const times = new Map();
  people.forEach((p) => times.set(first(p), (times.get(first(p)) || 0) + 1));
  const names = new Map(people.map((p) => [p.id, first(p) && times.get(first(p)) === 1 ? first(p) : p.full_name || p.email || 'Someone']));
  return (id) => names.get(id) || 'Someone';
}

export function relDay(iso, today = new Date()) {
  if (!iso) return '';
  const d = Math.round((Date.parse(`${String(iso).slice(0, 10)}T00:00:00`) - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d === -1) return 'yesterday';
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
}

/** People mentioned in a comment as @First Last (longest names first, so "@Ana Li" isn't read as "@Ana"). */
export function findMentions(text, people) {
  const found = [];
  const lower = String(text || '').toLowerCase();
  for (const p of [...people].sort((a, b) => (b.full_name || '').length - (a.full_name || '').length)) {
    const name = (p.full_name || '').trim().toLowerCase();
    if (name && lower.includes(`@${name}`)) found.push(p.id);
  }
  return found;
}

/** A filter (pmx_where's model) in words, for chips and previews. `names` resolves ids: { status: Map, … }. */
export function filterText(c, names = {}) {
  if (!c || typeof c !== 'object' || !Object.keys(c).length) return '';
  if (c.all || c.any) {
    const parts = (c.all || c.any).map((x) => filterText(x, names)).filter(Boolean);
    return parts.length > 1 ? `(${parts.join(c.all ? ' and ' : ' or ')})` : parts[0] || '';
  }
  if (c.not) return `not ${filterText(c.not, names)}`;
  const label = { mine: 'mine', overdue: 'overdue', blocked: 'blocked', open_deps: 'waiting on something', milestone: 'milestones', awaiting: 'awaiting approval',
    unassigned: 'no owner', watching: 'watching', accepted: 'accepted', children_done: 'everything under it done', worked_on: 'worked on by me' }[c.f];
  if (label) return c.v === false || c.op === 'ne' ? `not ${label}` : label;
  const val = (v) => (v === 'me' ? 'me' : names[c.f]?.get?.(v) || String(v));
  const v = Array.isArray(c.v) ? c.v.map(val).join(' or ') : val(c.v ?? '');
  if (c.f === 'been_in') return `${['ne', 'nin'].includes(c.op) ? 'has never been' : 'has been'} in ${v}`;   // 069
  const op = { eq: 'is', ne: 'is not', in: 'is', nin: 'is not', lt: '<', lte: '≤', gt: '>', gte: '≥', contains: 'has', empty: 'is empty', notempty: 'is set',
    within: 'in the next', past: 'more than', last: 'in the last' }[c.op || 'eq'];
  const unit = ['within', 'past', 'last'].includes(c.op) ? (c.op === 'past' ? ' days ago' : ' days') : '';
  return `${String(c.f).replace(/^cf\./, '').replace(/_/g, ' ')} ${op}${['empty', 'notempty'].includes(c.op) ? '' : ` ${v}${unit}`}`;
}

/**
 * 069: statuses no item can ever get to. New items start in the first status; a move "from any status" reaches its
 * status from anywhere. Returns the statuses (in order) that no chain of moves from the first one reaches.
 */
export function unreachableStatuses(statuses = [], transitions = []) {
  if (!statuses.length) return [];
  const reached = new Set([statuses[0].id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of transitions) {
      if ((!t.from_status || reached.has(t.from_status)) && !reached.has(t.to_status)) {
        reached.add(t.to_status);
        grew = true;
      }
    }
  }
  return statuses.filter((s) => !reached.has(s.id));
}

/**
 * 069: common rules to start from, filled in for this project (its statuses and work types). Picking one opens the
 * normal rule dialog with it filled in; nothing is saved until Save. Recurring work is just a rule on a schedule
 * that creates an item. One whose project has nothing to point it at (no Done status…) is left out.
 */
export function starterRules(cfg = {}) {
  const statuses = cfg.statuses || [];
  const done = statuses.find((s) => s.category === 'done');
  const doing = statuses.find((s) => s.category === 'doing');
  const types = (cfg.types || []).filter((t) => !t.archived_at);
  const type = types.find((t) => t.level === 1 && !t.is_milestone) || types.find((t) => !t.is_milestone) || types[0];
  const list = [
    done && { key: 'close_parent', label: 'Close the parent when everything under it is done',
      rule: { name: 'Close the parent when everything under it is done', trigger: 'status', trigger_config: {},
        conditions: { f: 'category', op: 'eq', v: 'done' }, actions: [{ type: 'move_parent', status: done.id }] } },
    done && { key: 'close_children', label: 'Close the items under it when it\'s done',
      rule: { name: 'Close the items under it when it\'s done', trigger: 'status', trigger_config: {},
        conditions: { f: 'category', op: 'eq', v: 'done' }, actions: [{ type: 'move_children', status: done.id }] } },
    doing && { key: 'assign_on_start', label: 'Assign it to whoever starts it',
      rule: { name: 'Assign it to whoever starts it', trigger: 'status', trigger_config: { to: doing.id },
        conditions: { f: 'unassigned' }, actions: [{ type: 'assign', user: 'actor' }] } },
    { key: 'due_heads_up', label: 'Tell everyone on it 3 days before it\'s due',
      rule: { name: 'Heads-up 3 days before it\'s due', trigger: 'due_soon', trigger_config: { days: 3 },
        conditions: null, actions: [{ type: 'notify', to: 'watchers', message: '{key} "{title}" is due {due}.' }] } },
    type && { key: 'recurring', label: 'Recurring work: a new item every week',
      rule: { name: 'Every Monday: weekly check', trigger: 'schedule', trigger_config: { every: 'week', weekday: 1, day: 1 },
        conditions: null, actions: [{ type: 'create_item', type_id: type.id, title: 'Weekly check', owner: 'lead', due_in_days: 4 }] } },
  ];
  return list.filter(Boolean);
}

/**
 * W5: a page of items in tree order: each one followed by the items under it that are on the same page (indented),
 * keeping the page's order otherwise. Items whose parent isn't on the page stay at the top level.
 * closed: ids whose children are folded away. Returns { items, depth, kids, hidden, closed }.
 */
export function treeOrder(items, closed = new Set()) {
  const ids = new Set(items.map((i) => i.id));
  const under = new Map();
  for (const i of items) if (i.parent_id && ids.has(i.parent_id) && i.parent_id !== i.id) under.set(i.parent_id, [...(under.get(i.parent_id) || []), i]);
  const out = [];
  const depth = new Map();
  const hidden = new Set();
  const seen = new Set();
  const walk = (i, d, folded) => {
    if (seen.has(i.id)) return;
    seen.add(i.id);
    out.push(i);
    depth.set(i.id, d);
    if (folded) hidden.add(i.id);
    for (const k of under.get(i.id) || []) walk(k, d + 1, folded || closed.has(i.id));
  };
  for (const i of items) if (!i.parent_id || !ids.has(i.parent_id)) walk(i, 0, false);
  for (const i of items) walk(i, 0, false);   // anything left (a loop in the data) still shows
  return { items: out, depth, kids: new Set(under.keys()), hidden, closed };
}

/**
 * The database still says "project" (pm_projects); the website calls them Spaces (072). api.js rewords its
 * messages once, for every Workbench call. Names of roles and permissions get the words people read (shared/shown-words.js);
 * anything else quoted stays as it is.
 */
export function spaceWords(message) {
  return shownMessage(message || '').replace(/open Projects\b/g, 'open Workbench').split(/("[^"]*")/).map((part, n) => (n % 2 ? part
    : part.replace(/\bproject manager\b/g, 'Space lead').replace(/\b(Project Administrator|Project Manager)\b|\b(Projects?|projects?)\b/g, (m, role, w) => (role && shownSpaceRole(role))
      || ({ Project: 'Space', Projects: 'Spaces', project: 'Space', projects: 'Spaces' })[w]))).join('');
}
