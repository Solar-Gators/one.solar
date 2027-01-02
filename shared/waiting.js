/**
 * "Waiting on you", the same on Today (hub/home.js) and in the Inbox (orders/js/views/osInbox.js): what kind of thing each line of
 * my_inbox() is, its one date, the words under it, the group it is in, and what comes first. No page code in here.
 *
 *   const near = readNear(db, me)                           what I own that isn't finished: ask it together with my_inbox()
 *   const { rows, requests } = await waitingRows(db, me, inbox, near, { moves })
 *   nextUp(rows)                                            the one to start on, or null
 *
 * The order: late (first what holds someone up), then what someone needs your answer to, then what is coming up. In each, firstUp
 * (look.js) decides, as in My work. A line still shows, with the words of the database, when the reads around it fail.
 */
import { daysTo, face, firstUp, kindTile, track, vendorTile, workKind } from './look.js';
import { FINISHED, buyWords, isToBuy, lineWords, requestWay, toBuy, whereTo } from './open-requests.js';
import { icon } from './icons.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What a line is: [tile, needs an answer, what its date is ('' when the database's date is only since when), someone waits for it]. */
const KINDS = {
  item: ['task', false, 'Due'], approval: ['task', true, '', true],
  request: ['request', false, 'Needed by'], queue: ['request', true, '', true],
  rsvp: ['event', true, 'On'], poll: ['poll', true, 'Answer by'], shift: ['event', true, 'On'], swap: ['event', true, 'On', true], approve: ['event', true, '', true],
  follow_up: ['sponsor', false, 'Follow up by'], promise: ['sponsor', false, 'Promised for'], thank: ['sponsor', true, '', true], eval: ['eval', false, ''],
  join: ['person', true, '', true], alum_join: ['alumni', true, '', true], space_access: ['space', true, '', true], wiring_access: ['gatorwire', true, '', true], ai_request: ['shield', true, ''],
  season_question: ['person', true, ''], season_work: ['space', true, ''], season_orders: ['request', true, ''],
  stuck: ['task', true, '', true], unstuck: ['task', true, ''], self_evals: ['eval', false, ''],
  team_date: ['milestone', false, 'Due'], team_date_nobody: ['milestone', true, 'Due'], team_date_check: ['milestone', true, ''],
  offer: ['alumni', true, '', true], offer_end: ['alumni', true, ''], offer_card: ['alumni', false, ''],
};
const APPS = { orders: 'request', projects: 'task', events: 'event', evals: 'eval', sponsors: 'sponsor', people: 'person', sgaa: 'alumni', inventory: 'part', ai: 'shield' };
/** The icon for a line, by its kind, else by its app. */
export const tileKind = (r) => KINDS[r.kind]?.[0] || APPS[r.app] || r.app;
/** The groups, in order: [key, what it is called]. */
export const GROUPS = [['late', 'Late'], ['answer', 'Needs your answer'], ['soon', 'Coming up']];
/** One press can't be made from here for these: they are only told about, not started on. */
const onTheWay = (r) => r.kind === 'queue' && (/delivery$/i.test(r.note || '') || r.answer === false);

export const itemKey = (r) => (r.kind === 'item' ? decodeURIComponent(r.href.split('/item/')[1] || '') : '');
const requestNumber = (r) => (r.kind === 'request' ? decodeURIComponent(r.href.split('/requests/')[1] || '') : '');
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const list = async (query) => { const { data, error } = await query; if (error) throw error; return Array.isArray(data) ? data : []; };
const REQUEST = '*, request_items(*), approvals(*), order_information(*)';

/** My unfinished items and requests, read beside my_inbox() so nothing waits for it. */
export const readNear = (db, me) => Promise.all([
  list(db.from('pm_items').select('id, key, type_id, due_date').eq('owner_id', me).neq('category', 'done').is('archived_at', null).order('due_date').limit(100)).catch(() => []),
  list(FINISHED.reduce((q, s) => q.neq('status', s), db.from('requests').select(REQUEST).eq('created_by', me)).order('updated_at', { ascending: false }).limit(30)).catch(() => null),
]);

/** The unfinished items of other people that wait for these: Map(item id → [title]). Only what I may see comes back. */
async function waitFor(db, me, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const deps = await list(db.from('pm_deps').select('from_item, to_item').in('from_item', ids));
  if (!deps.length) return out;
  const items = await list(db.from('pm_items').select('id, title, category, owner_id, archived_at').in('id', [...new Set(deps.map((d) => d.to_item))]));
  const theirs = new Map(items.filter((i) => i.category !== 'done' && !i.archived_at && i.owner_id && i.owner_id !== me).map((i) => [i.id, i.title]));
  for (const d of deps) if (theirs.has(d.to_item)) out.set(d.from_item, [...(out.get(d.from_item) || []), theirs.get(d.to_item)]);
  return out;
}

/**
 * The lines with what is around them, in order. inbox: the answer of my_inbox(); near: readNear(), started at the same time;
 * moves(keys): what can be done with my items in one press (easyMoves). steps: also their checklists (r.steps), for a page that shows them.
 * addsPurchases: they change Finances, so the Treasurer's count has the purchases added there too.
 */
export async function waitingRows(db, me, inbox, near, { moves, steps = false, addsPurchases = false } = {}) {
  const lines = inbox.map((r) => ({ ...r }));
  const [items, mine] = await near;
  const byKey = new Map(items.map((i) => [i.key, i]));
  const keys = lines.map(itemKey).filter(Boolean);
  const own = lines.map((r) => byKey.get(itemKey(r))).filter(Boolean);
  const known = new Set((mine || []).map((r) => r.request_number));
  const others = lines.map(requestNumber).filter((n) => n && !known.has(n));   // someone else's, for me to decide
  const quiet = (p, none) => Promise.resolve(p).catch(() => none);
  const [can, holds, types, asked, standing, checks, buying] = await Promise.all([
    keys.length && moves ? quiet(moves(keys), new Map()) : new Map(),
    quiet(waitFor(db, me, own.map((i) => i.id)), new Map()),
    own.length ? quiet(list(db.from('pm_types').select('id, name, level, is_milestone').in('id', [...new Set(own.map((i) => i.type_id))])), []) : [],
    others.length ? quiet(list(db.from('requests').select(REQUEST).in('request_number', others)), []) : [],
    (mine || []).some((r) => r.status === 'Submitted') || others.length ? quiet(Promise.resolve(db.rpc('requests_waiting', {})).then(({ data }) => data || {}), {}) : {},
    steps && own.length ? quiet(list(db.from('pm_checklist').select('item_id, text, done').in('item_id', own.map((i) => i.id)).order('sort').order('id')), []) : [],
    lines.some(isToBuy) ? quiet(toBuy(db, { own: addsPurchases }), null) : null,
  ]);
  const all = [...(mine || []), ...asked];
  const who = [...new Set(all.flatMap((r) => approverIds(r, standing[r.id])).concat(all.map((r) => r.created_by)).filter(Boolean))];
  const names = new Map((who.length ? await quiet(list(db.from('profiles').select('id, full_name').in('id', who)), []) : []).map((p) => [p.id, p.full_name]));
  for (const r of all) r.way = requestWay(r, { standing: standing[r.id], names, me });
  const byNumber = new Map(all.map((r) => [r.request_number, r]));
  const typeOf = new Map(types.map((t) => [t.id, t]));
  const rows = lines.map((r) => around(r, {
    me, buying: isToBuy(r) && buying && buyWords(buying) ? buying : null, item: byKey.get(itemKey(r)), move: can.get(itemKey(r)) || null, waits: holds, type: typeOf.get(byKey.get(itemKey(r))?.type_id), request: byNumber.get(requestNumber(r)), steps: checks.filter((c) => c.item_id === byKey.get(itemKey(r))?.id),
  }));
  return { rows: inOrder(rows), requests: mine };
}

/** One or several people have to decide about it: their ids. */
function approverIds(r, now) {
  if (r.status !== 'Submitted' || !now) return [];
  const ids = now.anyone ? now.can : now.missing?.length ? now.missing : now.people;
  return ids?.length === 1 ? ids : [];
}

function around(r, { me, buying, item, move, waits, type, request, steps }) {
  const [tile, answer, what, held] = KINDS[r.kind] || [tileKind(r), false, ''];
  const key = itemKey(r);
  const row = { ...r, href: whereTo(r), title: lineWords(r.title), key, item, move, type, request, steps, what, due: what ? r.due : null, since: what ? null : r.due, holding: [], answer: answer && !onTheWay(r) };
  row.holds = !!held && !onTheWay(r);
  row.tile = tile;
  if (['item', 'approval'].includes(r.kind)) row.title = row.title.replace(/^[A-Z][A-Z0-9]*-\d+ · /, '');   // its code is on its own page
  if (r.kind === 'item') {
    row.holding = waits.get(item?.id) || [];
    row.holds = row.holding.length > 0;
    row.tile = type ? workKind(type) : 'task';
  }
  if (r.kind === 'request') {
    const back = /sent back/.test(r.note || '') || request?.status === 'Changes Requested';
    const toMe = !back && /needs your approval/.test(r.note || '');
    // the database's date is the day it was last changed; what counts is when it's needed. Not sent (again) yet: not late (docs/orders.md)
    row.due = toMe ? r.due : daysTo(request?.needed_by) >= 0 ? request?.needed_by || null : null;
    row.since = null;
    row.answer = back || toMe;
    row.holds = toMe;
    row.back = back;
    row.toMe = toMe;
  }
  row.line = lineOf(row);
  if (buying) {
    row.title = buyWords(buying);
    if (!buying.buy) row.answer = row.holds = false;   // all of them are with the department
  }
  row.blocked = isStopped(row);
  row.group = row.due && daysTo(row.due) < 0 ? 'late' : row.answer ? 'answer' : 'soon';
  return row;
}
/** It can't go on: somebody said what it waits on, or other work comes first. */
export const isStopped = (r) => !!r.move?.blocked || !!r.move?.waits_on;

/** What sent it back: the last decision, when that is what it was. */
export const sentBack = (request) => {
  const last = [...(request?.approvals || [])].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).pop();
  return last?.decision === 'request_changes' ? last : null;
};
const first = (name) => String(name || '').trim().split(/\s+/)[0] || '';

/** The words under a title: why it is here, never its app or its date (the tile and the chip say those). */
export function lineOf(r) {
  if (r.kind === 'item') {
    if (r.move?.blocked) return r.move.blocked_reason ? `Waiting on: ${r.move.blocked_reason}` : 'Blocked';
    if (r.move?.waits_on) return `After ${r.move.waits_on}`;
    if (r.holding.length) return r.holding.length === 1 ? `${r.holding[0]} waits for it` : `${r.holding.length} others wait for it`;
    return r.move?.status || '';
  }
  if (r.kind === 'request') {
    const said = sentBack(r.request);
    if (r.back) return said ? `${first(said.approver) || 'A reviewer'} sent it back${said.comment ? `: ${said.comment}` : ''}` : 'Sent back: make the changes and send it again';
    if (r.toMe) return r.request?.requester ? `${r.request.requester} asks for your approval` : 'Needs your approval';
    return 'Draft: not sent yet';
  }
  if (r.help) return r.help.title;   // who asks is the title; what they ask is beside it
  const note = lineWords(r.note);
  if (['queue', 'follow_up', 'join', 'alum_join', 'team_date', 'team_date_check'].includes(r.kind)) return '';   // the title says it
  if (r.kind === 'promise') return /nobody is on it/.test(note) ? 'Nobody is on it' : '';
  return capital(note.replace(/^(Workbench|Projects|Events|Sponsors|Solar Evals)( · |$)/, ''));
}

const FEW = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
/** Whose work can't go on without it, in a sentence: "Two others can't go on until it's done: Busbars and Module 5." */
export function heldWords(r) {
  const n = r.holding.length;
  if (n < 2) return n ? `${r.holding[0]} can't go on until it's done.` : '';
  const [names, more] = [r.holding.slice(0, 2), n - 2];
  return `${FEW[n] || n} others can't go on until it's done: ${more ? `${names.join(', ')} and ${more} more` : names.join(' and ')}.`;
}

const at = Object.fromEntries(GROUPS.map(([k], i) => [k, i]));
/** Late, then your answers (first what someone waits for), then what is coming up. */
export function inOrder(rows) {
  const by = firstUp((r) => ({ due: r.due, holds: r.holds, blocked: r.blocked }));
  return rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => at[a.group] - at[b.group] || (a.group === 'answer' ? b.holds - a.holds : 0) || by(a, b) || i - j).map(([r]) => r);
}
/** The one to start on: the first that can go on and is something to do (not a heading with work under it, nor a milestone). */
export const nextUp = (rows) => rows.find((r) => !r.blocked && !onTheWay(r) && !(r.type && (r.type.level === 0 || r.type.is_milestone))) || null;

export const tileOf = (r, size = 'md') => kindTile(r.tile, { size, name: '' });
/** How far a request is, as a thin line, and under it who has it now. mine: my name, for my own face. */
export const wayHtml = (way, mine = '') => `<span class="os-way">${way.stopped ? '' : track(way.done, way.of, { back: way.back })}<span class="os-way-who">${
  way.vendor ? vendorTile(way.vendor, { size: 'sm' }) : way.name || way.mine ? face(way.name || mine, { size: 'sm', alone: false }) : icon(way.icon, 15)}<span>${esc(way.text)}</span></span></span>`;
