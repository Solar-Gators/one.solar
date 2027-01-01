/**
 * The Treasurer's ledger (migration 018), as plain functions (tested in Node:
 * tests/ledger.test.mjs).
 *
 * A ledger line is either a request approved on this site (its description, cost
 * and order # come from the request; the Treasurer adds the department steps, M / E
 * and notes, and can change the budget category it counts toward) or a purchase logged on its own (bought outside the site).
 */

import { waitsFor } from '../../shared/open-requests.js';

/**
 * The purchasing steps, in order, with the colors of the Treasurer's old spreadsheet legend.
 * The Treasurer can rename, recolor and hide them, and add steps (Finances › Purchases ›
 * Edit steps; settings "ledger", migration 025). The keys of these standard ones are fixed:
 * Ordered / Received come from the request, Paid is for purchases added on Finances.
 */
export const STANDARD_STEPS = [
  { key: 'to_submit', label: 'To submit', tone: 'gray', hint: 'Approved here, not sent to the department yet', counts: 'pipeline' },
  { key: 'sent', label: 'Request sent', tone: 'pink', hint: 'Sent to MAE / ECE purchasing', counts: 'pipeline' },
  { key: 'dept_approved', label: 'Dept approved', tone: 'lightgreen', hint: 'The department approved it', counts: 'pipeline' },
  { key: 'ordered', label: 'Ordered', tone: 'green', hint: 'Ordered by the department', counts: 'spent' },
  { key: 'received', label: 'Received', tone: 'teal', hint: 'Arrived', counts: 'spent' },
  { key: 'paid', label: 'Paid', tone: 'teal', hint: 'Paid with nothing to order (a debt, a reimbursement); counts as spent, like Received', counts: 'spent' },
  { key: 'cancelled', label: 'Cancelled', tone: 'red', hint: "Not happening; doesn't count toward budgets", counts: 'none' },
];
export const STEP_TONES = ['gray', 'pink', 'lightgreen', 'green', 'teal', 'blue', 'amber', 'orange', 'purple', 'red'];
const STANDARD_KEYS = new Set(STANDARD_STEPS.map((s) => s.key));
export const isStandardStep = (key) => STANDARD_KEYS.has(key);

// Live bindings: they change when the settings load (setLedgerSettings).
export let STEPS = STANDARD_STEPS;
export let SPENT = new Set(['ordered', 'received', 'paid']);
/** Steps a request's line can be at before it's ordered (set by the Treasurer). */
export let COMMITTED = new Set(['to_submit', 'sent', 'dept_approved']);
export let CATEGORY_NOTES = {};
/** The settings in use, as given (seasonMath.js puts them back after adding up a season with its own steps). */
export let LEDGER = {};

/** Apply settings "ledger": { steps: [{ key, label, tone, hint, counts, hidden }], categoryNotes }. */
export function setLedgerSettings(ledger = {}) {
  LEDGER = ledger || {};
  const saved = Array.isArray(ledger?.steps) ? ledger.steps : [];
  STEPS = saved.length
    ? saved.map((x) => {
        const std = STANDARD_STEPS.find((s) => s.key === x.key);
        return {
          ...(std || { hint: '', counts: x.counts === 'spent' ? 'spent' : 'pipeline' }),
          key: x.key,
          label: String(x.label || std?.label || x.key),
          tone: STEP_TONES.includes(x.tone) ? x.tone : std?.tone || 'gray',
          hint: x.hint ?? std?.hint ?? '',
          hidden: !!x.hidden,
          ...(std ? {} : { counts: x.counts === 'spent' ? 'spent' : 'pipeline' }),
        };
      })
    : STANDARD_STEPS;
  // Standard steps someone's saved list is missing (it shouldn't be) go at the end.
  for (const std of STANDARD_STEPS) if (!STEPS.some((x) => x.key === std.key)) STEPS = [...STEPS, std];
  SPENT = new Set(STEPS.filter((x) => x.counts === 'spent').map((x) => x.key));
  COMMITTED = new Set(STEPS.filter((x) => x.counts === 'pipeline').map((x) => x.key));
  CATEGORY_NOTES = ledger?.categoryNotes && typeof ledger.categoryNotes === 'object' ? ledger.categoryNotes : {};
}

export const stepOf = (key) => STEPS.find((s) => s.key === key) || { key, label: key, tone: 'gray', hint: '', counts: 'pipeline' };
/** Steps to offer in a dropdown: not hidden, except the one it's at now. */
export const stepChoices = (filter, current) => STEPS.filter((x) => (!x.hidden || x.key === current) && filter(x));


const num = (v) => {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const answer = (r, key) => String(r?.[key] ?? r?.data?.[key] ?? '').trim();

/** The day a moment was, here ("2026-10-31" at 10 pm, when it's November in world time). A date alone stays as it is. */
export function dayOf(at) {
  if (!at || String(at).length <= 10) return String(at || '');
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Ledger lines for a season: requests that are Approved / Ordered / Received (or
 * Cancelled after approval, migration 024), plus purchases logged on their own. `field` is the request field budgets go by (e.g.
 * the Cost center), so a request's category is its answer, unless the Treasurer
 * picked another one for its line (migration 020; `answer` keeps the request's own).
 * A refund counts only while its order does (144, p.refund from api.listPurchases): once that is cancelled, all of its cost is off
 * already, so the refund's line is cancelled with it (`refund` says which order).
 * `refunded` is what came back so far for a purchase: every refund of its order, whichever season it was recorded in; for a purchase
 * that isn't a request, every refund that says it is for it (refund_of_purchase), and the season's older "Refund: <its name>" lines, when no
 * other purchase has that name.
 * asEnded: a season that ended keeps the days it showed then (cut from world time, so an evening approval can be a day late).
 */
export function ledgerLines({ requests = [], purchases = [], field = '', season = '', asEnded = false }) {
  const byRequest = new Map(purchases.filter((p) => p.request_id).map((p) => [p.request_id, p]));
  const lines = [];
  const counted = new Set(requests.filter((r) => ['Approved', 'Ordered', 'Received'].includes(r.status)).map((r) => r.id));   // with the deleted ones an ended season kept
  const off = (p) => !!p.refund && !['Approved', 'Ordered', 'Received'].includes(p.refund.status) && !counted.has(p.refund.request_id);
  const back = new Map();   // request id → what came back
  const isBack = (p) => !p.request_id && num(p.amount) < 0 && p.dept_status !== 'cancelled';
  for (const p of purchases) if (p.refund?.request_id && isBack(p)) back.set(p.refund.request_id, (back.get(p.refund.request_id) || 0) - num(p.amount));
  const byId = new Map();   // the same for a purchase of our own, when its refund says which one it was
  for (const p of purchases) if (p.refund_of_purchase && isBack(p)) byId.set(p.refund_of_purchase, (byId.get(p.refund_of_purchase) || 0) - num(p.amount));
  const named = (p) => {
    const same = (x) => !x.request_id && x.season === p.season;
    if (!p.description || num(p.amount) <= 0 || purchases.some((x) => x !== p && same(x) && num(x.amount) > 0 && x.description === p.description)) return 0;
    const text = refundText(p.description);
    return purchases.reduce((sum, x) => (same(x) && !x.refund && !x.refund_of_purchase && isBack(x) && x.description === text ? sum - num(x.amount) : sum), 0);
  };
  for (const r of requests) {
    if (!['Approved', 'Ordered', 'Received', 'Cancelled'].includes(r.status)) continue;
    if (season && r.season && r.season !== season) continue;
    const p = byRequest.get(r.id);
    // Ordered / Received / Cancelled come from the request itself; before that, the Treasurer's step.
    // (A line marked Cancelled on Finances before 024 counts as cancelled; 025 makes those cancelled requests.)
    const before = p && (COMMITTED.has(p.dept_status) || p.dept_status === 'cancelled') ? p.dept_status : 'to_submit';
    const status = { Ordered: 'ordered', Received: 'received', Cancelled: 'cancelled' }[r.status] || before;
    // 149: bought with somebody's own money. It counts like any other; what's left to do is paying them back.
    const refunded = round(back.get(r.id) || 0);
    const owed = Math.max(0, round(num(r.total) - refunded));
    const pay = r.already_paid && status === 'received' ? (r.team_card ? 'card' : r.paid_back_on ? 'back' : owed > 0 ? 'owed' : 'none') : '';
    const sortDate = String(r.order?.order_date || r.latest_approval?.created_at || r.created_at || '');
    lines.push({
      key: `r:${r.id}`,
      kind: 'request',
      request: r,
      purchaseId: p?.id || null,
      description: r.title || 'Untitled request',
      number: r.request_number,
      sentOn: p?.sent_on,   // 196: the day it went to the department; undefined where the database doesn't keep it
      handedOn: r.handed_in_on,   // 196: the day what somebody paid for themself was handed in there
      amount: num(r.total),
      refunded,
      pay,   // '' for what the team ordered; else 'owed', 'back' (paid back), 'none' (the shop refunded it all) or 'card' (172: the team's card, so nobody is owed)
      owed: pay === 'owed' ? owed : pay === 'back' ? num(r.paid_back_amount) : 0,
      category: String(p?.category || '').trim() || (field ? answer(r, field) : ''),
      answer: field ? answer(r, field) : '',
      dept: p?.dept || '',
      status,
      orderNumber: r.order?.department_order_number || '',
      date: asEnded ? sortDate.slice(0, 10) : dayOf(sortDate),
      sortDate,
      notes: p?.notes || '',
    });
  }
  for (const p of purchases) {
    if (p.request_id) continue;
    if (season && p.season !== season) continue;
    lines.push({
      key: `p:${p.id}`,
      kind: 'own',
      purchaseId: p.id,
      description: p.description || '',
      amount: p.amount === null || p.amount === undefined || p.amount === '' ? null : num(p.amount),
      category: p.category || '',
      dept: p.dept || '',
      status: off(p) ? 'cancelled' : p.dept_status || 'to_submit',
      refund: off(p) ? p.refund : null,
      refunded: round((num(p.amount) > 0 && byId.get(p.id) || 0) + named(p)),
      orderNumber: p.order_number || '',
      sentOn: p.sent_on,
      date: String(p.purchased_on || '').slice(0, 10), // blank when not known (e.g. imported)
      sortDate: String(p.purchased_on || p.created_at || ''),
      notes: p.notes || '',
      vendor: p.vendor || '',
      org: p.subsystem_id || p.division_id || '',   // 137: a subsystem, or a whole division
    });
  }
  return lines;
}

/** What a refund's line is called. A request's says its number first: refunds of before 144 are found by it. */
export const refundText = (description, number = '') => `Refund: ${number ? `${number} ` : ''}${description}`.slice(0, 200);
/** Which purchase a refund is for: an order, or a purchase of our own (176). Its words can change, and two purchases can have one name. */
export const refundOf = (l) => (l.request ? { refund_of: l.request.id } : l.purchaseId ? { refund_of_purchase: l.purchaseId } : {});
/** What can still come back for a purchase. */
export const refundLeft = (l) => Math.max(0, round((l.amount || 0) - (l.refunded || 0)));
/** The order a typed text is about, by the number in it ("SG27-300, sent back"). null when it names none, or more than one. */
export function orderIn(lines, text) {
  const words = new Set(String(text).toUpperCase().match(/[A-Z0-9]+(?:-[A-Z0-9]+)+/g) || []);
  const found = lines.filter((l) => l.kind === 'request' && words.has(String(l.number).toUpperCase()));
  return found.length === 1 ? found[0] : null;
}

/**
 * Which sum a line is part of: 'spent' (ordered, received, paid), 'pipeline' (approved, not ordered yet), or '' (cancelled,
 * or no cost yet). The one rule behind every total in Finances: the budget table and moneyOf() both use it.
 */
export const countsIn = (l) => (l.status === 'cancelled' || l.amount === null ? '' : SPENT.has(l.status) ? 'spent' : 'pipeline');

/** What these lines add up to: total = spent + pipeline, onWay = the part of spent that's ordered and not here yet. */
export function moneyOf(lines) {
  const m = { count: 0, spent: 0, pipeline: 0, onWay: 0 };
  for (const l of lines) {
    if (l.status !== 'cancelled') m.count += 1;
    const part = countsIn(l);
    if (!part) continue;
    m[part] += l.amount;
    if (l.status === 'ordered') m.onWay += l.amount;
  }
  for (const k of ['spent', 'pipeline', 'onWay']) m[k] = round(m[k]);
  return { ...m, total: round(m.spent + m.pipeline) };
}

/**
 * The budget table: one row per category (every budgeted one, plus any category a
 * line uses), with budget, spent (ordered + received), in the pipeline (to submit /
 * sent / approved by the department) and left = budget − both. Matching ignores
 * case and spaces. Lines with no category show as "(no category)". `order` is the
 * Treasurer's order of the categories (migration 021).
 *
 * Categories can sit inside others (058): `parents` is { child: parent }. Then a row's spent and pipeline
 * include everything under it (ownSpent / ownPipeline are its own lines), `left` compares that with its
 * budget, and `allocated` is what its sub-categories' budgets add up to (null if none has one), with
 * `unallocated` = budget − allocated (negative: the sub-budgets are more than its budget). Rows come in tree
 * order with `depth` and `parent`; the totals count each line once and each budget once (a budget under a
 * budgeted category is already part of that one).
 */
export function budgetTable(lines, amounts = {}, order = [], parents = {}) {
  const rows = new Map();
  const row = (name) => {
    const k = norm(name);
    if (!rows.has(k)) rows.set(k, { category: name || '(no category)', budget: null, spent: 0, pipeline: 0 });
    return rows.get(k);
  };
  for (const [name, amount] of Object.entries(amounts || {})) {
    if (amount === '' || amount === null || amount === undefined) continue;
    row(name).budget = num(amount);
  }
  // every category named as a parent or a child has a row, even with no budget or lines yet
  const up = new Map();
  for (const [child, parent] of Object.entries(parents || {})) {
    if (!String(child).trim() || !String(parent).trim() || norm(child) === norm(parent)) continue;
    row(parent);
    row(child);
    up.set(norm(child), norm(parent));
  }
  for (const l of lines) {
    const part = countsIn(l);
    if (part) row(l.category)[part] += l.amount;
  }
  // a loop (shouldn't happen: the database refuses them) is cut where it closes
  const parentOf = (k) => {
    const p = up.get(k);
    if (!p) return null;
    for (let x = p, n = 0; x && n < 50; x = up.get(x), n++) if (x === k) return null;
    return p;
  };
  const kids = new Map();
  for (const k of rows.keys()) {
    const p = parentOf(k);
    if (p) (kids.get(p) || kids.set(p, []).get(p)).push(k);
  }
  const rolled = new Map();
  const roll = (k) => {
    if (rolled.has(k)) return rolled.get(k);
    const r = rows.get(k);
    const sum = { spent: r.spent, pipeline: r.pipeline };
    rolled.set(k, sum);
    for (const c of kids.get(k) || []) {
      const s = roll(c);
      sum.spent += s.spent;
      sum.pipeline += s.pipeline;
    }
    return sum;
  };
  const budgetedAbove = (k) => {
    for (let p = parentOf(k), n = 0; p && n < 50; p = parentOf(p), n++) if (rows.get(p).budget !== null) return true;
    return false;
  };
  const shaped = new Map([...rows].map(([k, r]) => {
    const s = roll(k);
    const sub = (kids.get(k) || []).map((c) => rows.get(c).budget).filter((b) => b !== null);
    const allocated = sub.length ? round(sub.reduce((a, b) => a + b, 0)) : null;
    return [k, {
      ...r,
      ownSpent: round(r.spent),
      ownPipeline: round(r.pipeline),
      spent: round(s.spent),
      pipeline: round(s.pipeline),
      left: r.budget === null ? null : round(r.budget - s.spent - s.pipeline),
      parent: parentOf(k) ? rows.get(parentOf(k)).category : null,
      children: (kids.get(k) || []).length,
      allocated,
      unallocated: r.budget !== null && allocated !== null ? round(r.budget - allocated) : null,
    }];
  }));
  const list = [...shaped.values()];
  const total = {
    budget: round([...shaped].filter(([k]) => !budgetedAbove(k)).reduce((s, [, r]) => s + (r.budget || 0), 0)),
    spent: round(list.reduce((s, r) => s + r.ownSpent, 0)),
    pipeline: round(list.reduce((s, r) => s + r.ownPipeline, 0)),
  };
  total.left = round(total.budget - total.spent - total.pipeline);
  // The Treasurer's order; then budgeted categories (in the order they were set), then the rest; children
  // right under their parent, in the same order.
  const place = new Map((order || []).map((name, i) => [norm(name), i]));
  const rank = (r) => (place.has(norm(r.category)) ? place.get(norm(r.category)) : r.budget !== null ? 1e6 : 2e6);
  const index = new Map([...shaped.keys()].map((k, i) => [k, i]));
  const sorted = (keys) => [...keys].sort((a, b) => rank(shaped.get(a)) - rank(shaped.get(b)) || index.get(a) - index.get(b));
  const out = [];
  const walk = (k, depth) => {
    out.push({ ...shaped.get(k), depth });
    for (const c of sorted(kids.get(k) || [])) walk(c, depth + 1);
  };
  for (const k of sorted([...shaped.keys()].filter((k) => !parentOf(k)))) walk(k, 0);
  return { rows: out, total };
}

const round = (n) => Math.round(n * 100) / 100;

// ---- One category, with everything under it ----------------------------------------------------

export const NO_CATEGORY = '(no category)';
const nameKey = (name) => (name === NO_CATEGORY ? '' : norm(name));
/** The budget table's row for a name, or null. Case and spaces don't matter. */
export const findCategory = (rows, name) => rows.find((r) => nameKey(r.category) === nameKey(name)) || null;

/** The lines a category's row adds up: its own and those of everything under it. */
export function linesIn(lines, rows, name) {
  const under = new Set([nameKey(name)]);
  for (const r of rows) if (r.parent && under.has(nameKey(r.parent))) under.add(nameKey(r.category));   // rows come parents first
  return lines.filter((l) => under.has(norm(l.category)));
}

/**
 * Where a category's budget is: { kids: the rows right under it, rest: what's on the category itself }. The rest is worked
 * out from the category's own row, so the parts always add up to it: { budget, spent, pipeline, left, unbudgeted }.
 * unbudgeted: spent and approved in subcategories without a budget of their own, which comes out of the rest.
 */
export function splitCategory(rows, name) {
  const r = findCategory(rows, name);
  const kids = r ? rows.filter((k) => k.parent && nameKey(k.parent) === nameKey(name)) : [];
  if (!kids.length) return { kids, rest: null };
  const add = (list, f) => round(list.reduce((t, k) => t + f(k), 0));
  return { kids, rest: {
    budget: r.budget === null ? null : round(r.budget - (r.allocated || 0)),
    spent: r.ownSpent,
    pipeline: r.ownPipeline,
    left: r.left === null ? null : round(r.left - add(kids.filter((k) => k.left !== null), (k) => k.left)),
    unbudgeted: add(kids.filter((k) => k.budget === null), (k) => k.spent + k.pipeline),
  } };
}

// ---- What each purchase needs next ----------------------------------------------------------

const VERBS = { sent: 'Mark sent', dept_approved: 'Mark approved', ordered: 'Mark ordered', received: 'Mark received' };
const stepVerb = (key) => (STANDARD_STEPS.find((x) => x.key === key)?.label === stepOf(key).label && VERBS[key]) || `Mark "${stepOf(key).label}"`;
/**
 * The step after the one a line is at: { key, label, onRequest }, or null when there's none. Hidden steps are skipped.
 * onRequest: a site request is ordered and received on the request itself (it records the date and ticket number).
 * 'paid_back' isn't a step of the department's: it's its own change to the request (149), and so is 'handed_in' before it (196), which can be skipped.
 */
export function nextStep(l) {
  let key = '';
  if (l.pay === 'owed' && l.handedOn === null) return { key: 'handed_in', label: 'Mark handed in', onRequest: false };
  if (l.pay === 'owed') return { key: 'paid_back', label: 'Mark paid back', onRequest: false };
  if (COMMITTED.has(l.status)) {
    const at = STEPS.findIndex((x) => x.key === l.status);
    key = (STEPS.slice(at + 1).find((x) => x.counts === 'pipeline' && !x.hidden) || { key: 'ordered' }).key;
  } else if (l.status === 'ordered') key = 'received';
  return key ? { key, label: stepVerb(key), onRequest: l.kind === 'request' && SPENT.has(key) } : null;
}

/** One step for several lines: { key, label, can, out }, or null when they don't all need the same one, or none can be done here. */
export function stepForAll(lines) {
  const all = lines.map(nextStep);
  if (!all.length || all.some((x) => !x || x.key === 'paid_back' || x.key !== all[0].key)) return null;
  const can = lines.filter((l, i) => !all[i].onRequest);
  return can.length ? { ...all[0], can, out: lines.filter((l, i) => all[i].onRequest) } : null;
}

/** Purchases by what they wait for. Every line is in exactly one group; what an approved order waits for is waitsFor() in shared/open-requests.js. */
export const GROUPS = [['ready', 'Ready to order'], ['owed', 'Owed to people'], ['to_submit', 'To submit'], ['dept', 'With the department'], ['way', 'On the way'], ['done', 'Done'], ['cancelled', 'Cancelled']];
export function groupOf(l) {
  if (l.status === 'cancelled') return 'cancelled';
  if (l.pay === 'owed') return 'owed';
  if (COMMITTED.has(l.status)) return waitsFor(l.status, LEDGER);
  if (l.status === 'ordered') return 'way';
  return 'done';
}
/** Since when the department has it: the day it was sent, or its receipt was handed in (196). '' when it isn't there, or went before that was kept. */
export const atDeptSince = (l) => (l.pay === 'owed' ? l.handedOn : groupOf(l) === 'dept' ? l.sentOn : '') || '';


/** Funding: totals of expected and received, plus what the Sponsors board brought in (and has been promised). */
/**
 * A source's amounts with the sponsor cards that count toward it (086): their paid money adds to Received,
 * and Expected is at least what's in plus what's committed (it usually already includes them, e.g. a drive's goal).
 * blank: what to say for an amount nobody filled in (the spreadsheet leaves its cell empty).
 */
export function fundAmounts(f, blank = 0) {
  const received = round(num(f.received) + num(f.sponsorIn));
  const expected = round(Math.max(num(f.expected), received + num(f.sponsorDue)));
  const said = (v, sum) => (sum || (v !== null && v !== undefined && v !== '') ? sum : blank);
  return { expected: said(f.expected, expected), received: said(f.received, received) };
}

export function fundingTotals(funds = [], sponsorsReceived = 0, sponsorsPledged = 0) {
  // sponsors committed but not paid yet count as expected, not received
  const expected = round(funds.reduce((s, f) => s + fundAmounts(f).expected, 0) + sponsorsReceived + sponsorsPledged);
  const received = round(funds.reduce((s, f) => s + fundAmounts(f).received, 0) + sponsorsReceived);
  return { expected, received };
}

// ---- Budget tab: moving categories around, and adding several at once ----------------------------

/**
 * Move category `name` (with everything under it) next to `target` ('before' / 'after', taking target's
 * parent) or into it ('into', as its last sub-category). `rows` is budgetTable().rows (in the order shown).
 * Returns the new { parents, order }, or null when it can't go there (itself, or inside what's under it).
 */
export function moveBudgetRow(rows, parents, name, target, where) {
  const named = rows.filter((r) => r.category !== '(no category)');
  const k = norm(name);
  const t = norm(target);
  const i = named.findIndex((r) => norm(r.category) === k);
  const j = named.findIndex((r) => norm(r.category) === t);
  if (i < 0 || j < 0 || i === j || !['before', 'after', 'into'].includes(where)) return null;
  const end = (list, at) => {
    let e = at + 1;
    while (e < list.length && list[e].depth > list[at].depth) e += 1;
    return e;
  };
  const block = named.slice(i, end(named, i));
  if (block.some((r) => norm(r.category) === t)) return null;
  const rest = [...named.slice(0, i), ...named.slice(end(named, i))];
  const tj = rest.findIndex((r) => norm(r.category) === t);
  const pos = where === 'before' ? tj : end(rest, tj);
  const order = [...rest.slice(0, pos), ...block, ...rest.slice(pos)].map((r) => r.category);
  const parent = where === 'into' ? named[j].category : named[j].parent;
  const next = Object.fromEntries(Object.entries(parents || {}).filter(([c]) => norm(c) !== k));
  if (parent) next[named[i].category] = parent;
  return { parents: next, order };
}

/** The category just before (dir -1) or after (dir 1) `name` under the same parent, or null. */
export function budgetSibling(rows, name, dir) {
  const named = rows.filter((r) => r.category !== '(no category)');
  const i = named.findIndex((r) => norm(r.category) === norm(name));
  if (i < 0) return null;
  const me = named[i];
  for (let x = i + dir; x >= 0 && x < named.length; x += dir) {
    if (named[x].depth < me.depth) return null;
    if (named[x].depth === me.depth) return norm(named[x].parent) === norm(me.parent) ? named[x].category : null;
  }
  return null;
}

/**
 * "Name, amount" per line, for adding several categories at once: "Cells, 1200", "Cells; $1,200",
 * "Cells<tab>1200", "Cells $1,200", or just "Cells" (no budget yet). Amounts come back as "1200.00" ('' for none).
 */
export function parseBudgetLines(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^(.+?)\s*(?:[,;\t]|\s(?=\$))\s*\$?\s*(-?[\d,]*\d(?:\.\d{1,2})?)\s*$/);
    const name = (m ? m[1] : line).replace(/[,;\t\s]+$/, '').trim();
    const amount = m ? Number(m[2].replace(/,/g, '')) : NaN;
    return { name, amount: Number.isFinite(amount) ? amount.toFixed(2) : '' };
  }).filter((x) => x.name);
}
