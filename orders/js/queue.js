/**
 * What is in the Queue's "To order & deliveries" (views/treasurer.js) and what somebody may see and do there, as plain functions
 * (tested in Node: tests/treasurerQueue.test.mjs).
 */
import { dateWords } from '../../shared/look.js';
import { limit } from '../../shared/limits.js';
import { fmtMoney } from './ui.js';
import { atDeptSince, groupOf, ledgerLines } from './ledger.js';

const dollars = (n) => Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' });   // ui.js can't be loaded in Node

/** The lists before an order is placed, in the order of the page. */
export const BUYING = ['ready', 'to_submit', 'dept'];

/** What this person may see and do here. The database checks it too. */
export function rights(can, schema) {
  const sees = schema >= 18 && (can('finances.view') || can('finances.edit'));
  return {
    sees,   // steps, notes, and what people are owed
    orders: can('request.order'),
    steps: sees && schema >= 25 && (can('request.order') || can('finances.edit')),
    notes: sees && schema >= 25 && can('request.order'),
    own: sees && schema >= 25 && can('finances.edit'),   // purchases added in Finances
    pays: schema >= 149 && can('finances.edit'),
  };
}

/** A purchase added in Finances, as a request is drawn and sorted here. */
const asRequest = (l, orgName) => ({
  id: l.key, request_number: '', title: l.description || 'New purchase', vendors: [l.vendor].filter(Boolean), subsystem: orgName(l.org), requester: '', total: l.amount || 0, items: [],
  status: l.status === 'ordered' ? 'Ordered' : 'Approved', created_at: l.sortDate, order: { order_date: l.date, department_order_number: l.orderNumber }, purchase: { id: l.purchaseId, dept_status: l.status, notes: l.notes },
});

/** Since when it waits, { since, days }: for what the department has, since it was sent or handed in. Sent before that was kept: nothing, instead of a guess. */
export function waiting(l, today) {
  const since = atDeptSince(l) || (groupOf(l) === 'dept' && l.sentOn !== undefined ? '' : l.date);
  return { since, days: since ? Math.round((Date.parse(today) - Date.parse(since)) / 864e5) : null };
}
/** The department has had it longer than the Treasurer's limit. */
export const lateThere = (l, today) => !!l && !!atDeptSince(l) && waiting(l, today).days > limit('dept_late');

/** What the reminder says when nobody wrote another one (Finances → ⋯ → Purchasing steps). {days} and {list} are filled in. */
export const REMINDER = 'Hello,\n\nThese orders have been with the department for more than {days} days:\n\n{list}\n\nCould you tell us where they are?\n\nThank you.';
/** The message about orders (lines) that have been at the department too long, the longest first. */
export const reminderText = (lines, words = '') => (words || REMINDER).replaceAll('{days}', limit('dept_late')).replaceAll('{list}', () => [...lines].sort((a, b) => a.sentOn.localeCompare(b.sentOn))
  .map((l) => ['- ' + (l.number || l.description || 'Purchase'), l.request ? l.request.vendors.join(', ') : l.vendor, l.amount === null ? '' : dollars(l.amount), `sent ${dateWords(l.sentOn, { done: true }).text}`].filter(Boolean).join(', ')).join('\n'));

/** Everything on the page, each with what it waits for: [{ r, l, group, since, days }]. l: its line in Finances, null for who may not see those. */
export function queueOf({ requests, purchases, season, may, today, orgName = () => '' }) {
  if (!purchases) return requests.filter((r) => ['Approved', 'Ordered'].includes(r.status)).map((r) => ({ r, l: null, group: r.status === 'Approved' ? 'ready' : 'way', days: null }));
  const thisSeason = new Set(purchases.filter((p) => p.season === season).map((p) => p.id));
  return ledgerLines({ requests, purchases })
    .filter((l) => l.kind === 'request' || (may.own && thisSeason.has(l.purchaseId)))
    .map((l) => ({ r: l.request || asRequest(l, orgName), l, group: groupOf(l), ...waiting(l, today) }))
    .filter((x) => [...BUYING, 'way', 'owed'].includes(x.group));
}
