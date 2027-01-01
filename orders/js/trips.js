/**
 * What people buy at a competition (172), as plain functions for its pages: views/bought.js (whoever bought it),
 * views/financeTrip.js (people who see Finances). Tested in Node: tests/tripPages.test.mjs.
 */
import { esc, fmtMoney, fmtDate, STATUS } from './ui.js';

export const KINDS = ['Car parts', 'Food', 'Gas', 'Camping'];

/** What a purchase still needs, or how it ended: { text, tone, needs }. null: nothing to say. p: status, team_card, receipt, paid_back_on. */
export function stateOf(p) {
  switch (p.status) {
    case STATUS.DRAFT: return { text: 'How much?', tone: 'amber', needs: true };
    case STATUS.SUBMITTED: return { text: 'Waiting for approval', tone: 'blue' };
    case STATUS.CHANGES_REQUESTED: return { text: 'Sent back', tone: 'amber', needs: true };
    case STATUS.REJECTED: return { text: 'Not approved', tone: 'red' };
    case STATUS.CANCELLED: return { text: 'Cancelled', tone: 'gray' };
    default:
  }
  if (p.paid_back_on) return { text: `Paid back ${fmtDate(p.paid_back_on).replace(/, \d{4}$/, '')}`, tone: 'teal' };
  if (!p.receipt) return { text: 'No receipt yet', tone: 'amber', needs: true };
  if (p.handed_in_on && !p.team_card) return { text: `With the department since ${fmtDate(p.handed_in_on).replace(/, \d{4}$/, '')}`, tone: 'blue' };   // 197
  return p.team_card ? { text: 'Team card', tone: 'gray' } : null;
}
export const stateChips = (p) => {
  const s = stateOf(p);
  const card = p.team_card && s?.text !== 'Team card' ? '<span class="chip-tone tone-gray">Team card</span>' : '';
  const missing = !p.receipt && [STATUS.SUBMITTED, STATUS.CHANGES_REQUESTED].includes(p.status) ? '<span class="chip-tone tone-amber">No receipt yet</span>' : '';
  return `${s ? `<span class="chip-tone tone-${s.tone}">${esc(s.text)}</span>` : ''}${missing}${card}`;
};
export const mayChange = (p) => !p.paid_back_on && [STATUS.DRAFT, STATUS.SUBMITTED, STATUS.CHANGES_REQUESTED, STATUS.RECEIVED].includes(p.status);

const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
/** When it was bought: the day, and the time it was added when that was the same day. */
export function whenBought(paidOn, addedAt, today = DAY.format(new Date())) {
  const at = addedAt ? new Date(addedAt) : null;
  const day = !paidOn ? '' : paidOn === today ? 'Today' : fmtDate(paidOn).replace(/, \d{4}$/, '');
  return [day, at && DAY.format(at) === paidOn ? TIME.format(at).replace(' ', '\u00a0') : ''].filter(Boolean).join(', ');
}

/** "Oct 12 to 16", "Oct 30 to Nov 2", "Oct 12". */
export function tripDays(from, to) {
  const [a, b] = [from, to].map((d) => fmtDate(d).replace(/, \d{4}$/, ''));
  return a === b ? a : a.split(' ')[0] === b.split(' ')[0] ? `${a} to ${b.split(' ')[1]}` : `${a} to ${b}`;
}

/** "What's typed is an amount": '' when nothing is, null when it isn't one. */
export function amountOf(text) {
  const s = String(text ?? '').replace(/[$,\s]/g, '');
  if (!s) return '';
  return /^\d*\.?\d+$/.test(s) && Number(s) > 0 ? Number(s).toFixed(2) : null;
}

/** A request with trip_id (api.tripPurchases) as one purchase. owed: what's owed for it now (the ledger's, less refunds). */
export const purchaseOf = (r, owed = null) => ({
  id: r.id, number: r.request_number, status: r.status, team_card: !!r.team_card, receipt: r.receipts.length > 0, receipts: r.receipts,
  person: r.paid_by, name: r.paid_by_name || r.requester, what: r.items[0]?.item_name || '', shop: r.items[0]?.vendor || '', kind: r.trip_kind,
  amount: r.status === STATUS.DRAFT && !r.total ? null : r.total, paid_on: r.paid_on, handed_in_on: r.handed_in_on, paid_back_on: r.paid_back_on, paid_back_amount: r.paid_back_amount, created_at: r.created_at,
  owed: r.team_card || r.paid_back_on || r.status !== STATUS.RECEIVED ? 0 : owed ?? r.total,
});

/** Who is owed what: [{ person, name, ready: [purchases], amount, toHandIn: [those of them the department doesn't have yet (197)], missing: [without a receipt], missingAmount }], the most first. */
export function owedTo(purchases) {
  const by = new Map();
  for (const p of purchases) {
    if (!(p.owed > 0)) continue;
    const key = p.person || p.name;
    if (!by.has(key)) by.set(key, { person: p.person, name: p.name, ready: [], amount: 0, toHandIn: [], missing: [], missingAmount: 0 });
    const row = by.get(key);
    if (p.receipt) (row.ready.push(p), row.amount = cents(row.amount + p.owed), p.handed_in_on === null && row.toHandIn.push(p));
    else (row.missing.push(p), row.missingAmount = cents(row.missingAmount + p.owed));
  }
  return [...by.values()].sort((a, b) => b.amount + b.missingAmount - a.amount - a.missingAmount || a.name.localeCompare(b.name));
}
const cents = (n) => Math.round(n * 100) / 100;
export const sumOf = (list, of = (p) => p.amount) => cents(list.reduce((t, p) => t + (Number(of(p)) || 0), 0));

/** The budgets a trip can count toward: categories with an amount set. rows: the budget table's. */
export const budgetNames = (rows) => rows.filter((r) => r.budget !== null && r.budget !== undefined).map((r) => r.category);
/** Chosen to begin with on a new trip: the last one's budget, if it is still there. '' when it has to be picked. nowCalled: its name today. */
export const startBudget = (last, names, nowCalled = (c) => c) => (last?.category && names.find((c) => c.trim().toLowerCase() === nowCalled(last.category).trim().toLowerCase())) || '';

/**
 * The bar on a trip's page: what the trip took of the budget of its category, beside what else counts there.
 * rows: the budget table's; parents: { subcategory: its category }. inside: this trip's part that counts in the category (a kind can count elsewhere).
 */
export function tripBudget(trip, counted, rows, parents = {}) {
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const row = rows.find((r) => same(r.category, trip.category));
  const up = new Map(Object.entries(parents).map(([k, v]) => [k.trim().toLowerCase(), v]));
  const isIn = (line) => { for (let l = line, n = 0; l && n < 20; l = up.get(String(l).trim().toLowerCase()), n++) if (same(l, trip.category)) return true; return false; };
  const spent = sumOf(counted);
  const inside = sumOf(counted.filter((p) => isIn(p.line)));
  const budget = row?.budget ?? null;
  const used = row ? cents(row.spent + row.pipeline) : inside;
  return { spent, inside, budget, other: Math.max(0, cents(used - inside)), left: budget === null ? null : row.left };
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const moneyWords = (p) => (p.amount === null || p.amount === undefined ? '' : fmtMoney(p.amount));
