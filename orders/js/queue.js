/**
 * What is in the Queue's "To order & deliveries" (views/treasurer.js) and what somebody may see and do there, as plain functions
 * (tested in Node: tests/treasurerQueue.test.mjs).
 */
import { groupOf, ledgerLines } from './ledger.js';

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

/** Everything on the page, each with what it waits for: [{ r, l, group, days }]. l: its line in Finances, null for who may not see those. */
export function queueOf({ requests, purchases, season, may, today, orgName = () => '' }) {
  if (!purchases) return requests.filter((r) => ['Approved', 'Ordered'].includes(r.status)).map((r) => ({ r, l: null, group: r.status === 'Approved' ? 'ready' : 'way', days: null }));
  const thisSeason = new Set(purchases.filter((p) => p.season === season).map((p) => p.id));
  return ledgerLines({ requests, purchases })
    .filter((l) => l.kind === 'request' || (may.own && thisSeason.has(l.purchaseId)))
    .map((l) => ({ r: l.request || asRequest(l, orgName), l, group: groupOf(l), days: l.date ? Math.round((Date.parse(today) - Date.parse(l.date)) / 864e5) : null }))
    .filter((x) => [...BUYING, 'way', 'owed'].includes(x.group));
}
