/**
 * The sums behind Finances → Funding and its months, as plain functions (tests/financeFlow.test.mjs).
 * A season is one school year: from the day the team started it (106), or August 1 where that wasn't recorded.
 */
import { SPENT, NO_CATEGORY, fundAmounts, countsIn, findCategory, linesIn } from './ledger.js';
import { isInKind } from './sponsorMeans.js';

const round = (n) => Math.round(n * 100) / 100;
const num = (v) => Number(v) || 0;
const sum = (list) => round(list.reduce((t, x) => t + x.amount, 0));

/** The two years of "2026-2027", or null for a season named another way. */
export function seasonYears(season) {
  const m = /^(\d{4})-(\d{4})$/.exec(String(season || '').trim());
  return m && Number(m[2]) === Number(m[1]) + 1 ? [Number(m[1]), Number(m[2])] : null;
}

let current = null;   // { years, day }: the season that's going on and the day it was started
/** The team's settings say which season is on and when it started. A day that can't belong to the season doesn't count. */
export function setSeasonStart(season, day) {
  const years = seasonYears(season);
  const d = String(day || '').slice(0, 10);
  current = years && d >= `${years[0]}-01-01` && d < `${years[1]}-08-01` ? { years, day: d } : null;
}
/** [first day, the day after its last], or null. The season before the one that's going on ends where that one starts. */
function daysOf(season) {
  const y = seasonYears(season);
  if (!y) return null;
  const start = (year) => (current?.years[0] === year ? current.day : `${year}-08-01`);
  return [start(y[0]), start(y[1])];
}

/** How much of the season has gone by: 0 to 1, or null when its name doesn't say its years. */
export function seasonGone(season, date) {
  const days = daysOf(season);
  if (!days) return null;
  const [from, to] = days.map((s) => Date.parse(`${s}T00:00:00Z`));
  return Math.min(1, Math.max(0, (Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`) - from) / (to - from)));
}

/**
 * The months of a season: ['2026-08', …, '2027-07'], earlier when it was started before August. One started later still begins in
 * August, so what was paid until then keeps its own month. None when its name doesn't say its years.
 */
export function monthsOf(season) {
  const days = daysOf(season);
  if (!days) return [];
  const y = seasonYears(season);
  const nr = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
  const first = nr([days[0], `${y[0]}-08-01`].sort()[0]);
  const last = nr(new Date(Date.parse(`${days[1]}T00:00:00Z`) - 864e5).toISOString());
  return Array.from({ length: Math.max(1, Math.min(nr(`${y[1]}-07`), last) - first + 1) }, (_, i) => `${Math.floor((first + i) / 12)}-${String(((first + i) % 12) + 1).padStart(2, '0')}`);
}

/** The season somebody joined in, "2026-2027". */
export function seasonOn(date) {
  const day = String(date).slice(0, 10);
  const y = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 8 ? 1 : 0);
  if (!current) return `${y}-${y + 1}`;
  const year = day >= current.day ? Math.max(y, current.years[0]) : Math.min(y, current.years[0] - 1);
  return `${year}-${year + 1}`;
}

/**
 * The month of a season a date counts in, or '' (no date). Something saved under this season but dated outside it (paid in
 * July for the next one) counts in the first or last month, so the months always add up to the season.
 */
export function monthIn(season, date) {
  const months = monthsOf(season);
  const m = String(date || '').slice(0, 7);
  if (!m || !months.length) return '';
  return m < months[0] ? months[0] : m > months.at(-1) ? months.at(-1) : m;
}

/**
 * Money that came in, a line per payment: [{ source, amount, date }]. A source's received total is its payments (104), then
 * whatever came in before payments were listed, then the sponsor cards that count toward it; the other cards are the
 * Sponsors board. Donated parts aren't money, so they're left out.
 */
export function moneyIn({ funds = [], payments = [], board = [] }) {
  const card = (source) => (c) => ({ source, amount: num(c.amount), date: c.received_on || null });
  const paid = (cards) => (cards || []).filter((c) => c.paid && !c.inKind);
  return [
    ...funds.filter((f) => !isInKind(f.kind)).flatMap((f) => {
      const listed = payments.filter((p) => p.fund_id === f.id).map((p) => ({ source: f.name, amount: num(p.amount), date: p.received_on }));
      return [...listed, { source: f.name, amount: round(num(f.received) - sum(listed)), date: f.received_on || null }, ...paid(f.sponsorCards).map(card(f.name))];
    }),
    ...paid(board).map(card('Sponsors board')),
  ].filter((x) => x.amount);
}

/**
 * A season month by month: [{ key, in, out, inAhead, used, cash }], and none: { in, out } without a date.
 * inAhead: money expected that month. used and cash: spent, and in minus out, from the start of the season to the end of
 * that month (null for months still to come).
 */
export function seasonMonths({ season, lines, ins, due = [], today }) {
  const now = monthIn(season, today);
  const add = (list, key) => sum(list.filter((x) => monthIn(season, x.date) === key));
  const spent = lines.filter((l) => SPENT.has(l.status) && l.amount);
  let used = 0;
  let cash = 0;
  const months = monthsOf(season).map((key) => {
    const m = { key, in: add(ins, key), out: add(spent, key), inAhead: add(due.filter((d) => d.date && !d.late), key) };
    used = round(used + m.out);
    cash = round(cash + m.in - m.out);
    const future = key > now && !m.in && !m.out;
    return { ...m, used: future ? null : used, cash: future ? null : cash };
  });
  return { months, none: { in: add(ins, ''), out: add(spent, '') } };
}

/** Money still to come: [{ source, amount, got, date, late }]. got: what is in already. late: the day it was expected has passed. */
export function moneyDue(funds, boardPledged = 0, today = '') {
  const out = funds.filter((f) => !isInKind(f.kind)).map((f) => {
    const a = fundAmounts(f);
    return { source: f.name, amount: round(a.expected - a.received), got: Math.max(0, a.received), date: f.expected_on || null, late: !!f.expected_on && f.expected_on < today };
  });
  return [...out, { source: 'Sponsors board', amount: boardPledged, got: 0, date: null, late: false }].filter((x) => x.amount > 0);
}

/**
 * What the top of Funding says: { expected, received, toCome, onHand, budget, short, late }. toCome is what moneyDue lists,
 * added up. short: how far below the budget everything expected is (negative: above it). late: [{ source, amount, got, date, days }].
 */
export function fundingSays({ funding, table, due, today }) {
  const day = (s) => Date.parse(`${s}T00:00:00Z`);
  return {
    expected: funding.expected, received: funding.received, toCome: sum(due),
    onHand: round(funding.received - table.total.spent),
    budget: table.total.budget, short: round(table.total.budget - funding.expected),
    late: due.filter((d) => d.late).map((d) => ({ source: d.source, amount: d.amount, got: d.got || 0, date: d.date, days: Math.round((day(today) - day(d.date)) / 864e5) })).sort((a, b) => b.days - a.days),
  };
}

/**
 * The budget table's rows as a tree, for the charts: [{ ...row, share, kids }], the biggest budget first. share: its budget, or, when only its
 * sub-categories have one, theirs added up, so the top level adds up to the table's total.
 */
export function budgetTree(rows) {
  const top = [];
  const open = [];
  for (const r of rows) {
    const node = { ...r, kids: [] };
    open.length = r.depth;
    (r.depth ? open[r.depth - 1].kids : top).push(node);
    open.push(node);
  }
  const shape = (list) => {
    for (const n of list) {
      shape(n.kids);
      n.share = n.budget ?? round(n.kids.reduce((t, k) => t + k.share, 0));
    }
    return list.sort((a, b) => b.share - a.share || b.spent - a.spent);
  };
  return shape(top);
}

export const BOARD = 'Sponsors board';
/** What a source is called in its page's address: its name, or its id when another has the same name. */
export function sourceKey(f, funds) {
  const k = (x) => String(x.name || '').trim().toLowerCase();
  return !k(f) || k(f) === BOARD.toLowerCase() || funds.some((x) => x.id !== f.id && k(x) === k(f)) ? f.id : f.name;
}
/** The source an address is about: a funding source, { board: true } for the Sponsors board, or null. */
export function findSource(funds, key) {
  const k = String(key || '').trim().toLowerCase();
  return funds.find((f) => f.id === key) || (k === BOARD.toLowerCase() ? { board: true, name: BOARD } : funds.find((f) => sourceKey(f, funds).trim().toLowerCase() === k)) || null;
}

/** Budget's categories with something in them, as a tree, each with its color, `tone`: from categoryColors (financeColors.js), or 0. */
export const budgetRows = (rows) => budgetTree(rows).filter((r) => r.share || r.spent || r.pipeline).map((r) => ({ ...r, tone: r.tone || 0 }));

/**
 * The season's money as a picture: ins → the season → outs and what's left.
 *   ins: [{ key, name, got, due, date, late }], the biggest first; a category with more refunds than purchases is one too (refund).
 *   outs: [{ key, name, amount, budget, tone, kids, rest, squeeze }] in Budget's order; a source below zero (last season's
 *         shortfall) is one too (owed). squeeze: makes subcategories fit when one of them is a refund.
 *   came, coming, went: the three sums. left: came - went, or gap when more went. leftDue: what's left of what's coming.
 * Always: came - went = received - spent, as the top of the page says. Donated parts aren't money, so they're left out.
 * plan: the whole season instead of so far. Each category also has next, what its budget (or what's approved, if that's more) still
 *   leaves to be spent, and past, how far over its budget that goes. planned is the sum of next, and left or gap is what everything
 *   expected leaves after every budget. A group without a budget of its own is its parts added up, so one can't use another's.
 * over: a season that ended. What didn't come in then isn't coming, so it's listed apart (never).
 */
export function moneyFlow({ funds, table, board = {}, due = [], over = false, plan = false }) {
  const add = (list, f) => round(list.reduce((t, x) => t + f(x), 0));
  const cash = funds.filter((f) => !isInKind(f.kind));
  const all = cash.map((f) => {
    const a = fundAmounts(f);
    return { key: sourceKey(f, funds), name: f.name || 'A source without a name', got: a.received, due: Math.max(0, round(a.expected - a.received)), date: f.expected_on || null, late: due.some((d) => d.late && d.source === f.name && d.date === f.expected_on) };
  });
  if (board.received || board.pledged) all.push({ key: BOARD, name: BOARD, got: num(board.received), due: num(board.pledged), date: null, late: false });
  const never = over ? all.filter((x) => x.due > 0) : [];
  const sources = over ? all.map((x) => ({ ...x, due: 0 })) : all;
  const rows = budgetRows(table.rows);
  const label = (r) => (r.category === NO_CATEGORY ? 'No category' : r.category);
  const ins = [...sources.filter((x) => x.got > 0 || x.due > 0).map((x) => ({ ...x, got: Math.max(0, x.got) })),
    ...rows.filter((r) => r.spent < 0).map((r) => ({ key: r.category, name: label(r), got: round(-r.spent), due: 0, refund: true }))]
    .sort((a, b) => b.got + b.due - a.got - a.due);
  const needs = (r) => (r.budget ? Math.max(r.budget, r.spent + r.pipeline) : r.ownSpent + r.ownPipeline + r.kids.reduce((t, k) => t + needs(k), 0));
  const next = (r) => (plan ? Math.max(0, round(needs(r) - r.spent)) : 0);
  const past = (r) => (plan && r.share ? Math.max(0, round(needs(r) - r.share)) : 0);
  const outs = [...rows.filter((r) => r.spent > 0 || next(r)).map((r) => {
    const kids = r.kids.filter((k) => k.spent > 0 || next(k)).map((k) => ({ key: k.category, name: k.category, amount: Math.max(0, k.spent), next: next(k), past: past(k), budget: plan ? k.share : k.budget, tone: k.tone || r.tone }));
    const amount = Math.max(0, r.spent);
    return { key: r.category, name: label(r), amount, next: next(r), past: past(r), budget: plan ? r.share : r.budget, tone: r.category === NO_CATEGORY ? 0 : r.tone, kids,
      rest: round(r.spent - add(r.kids, (k) => k.spent)), squeeze: kids.length ? Math.min(1, (amount + next(r)) / add(kids, (k) => k.amount + k.next)) : 1 };
  }), ...sources.filter((x) => x.got < 0).map((x) => ({ key: x.key, name: x.name, amount: -x.got, owed: true, kids: [], tone: 0, rest: 0, squeeze: 1 }))];
  const [came, coming, went] = [add(ins, (x) => x.got), add(ins, (x) => x.due), add(outs, (x) => x.amount)];
  if (plan) {
    const planned = add(outs, (x) => x.next || 0);
    const after = round(came + coming - went - planned);
    return { ins, outs, never, came, coming, went, planned, left: 0, gap: Math.max(0, -after), leftDue: Math.max(0, after), total: Math.max(round(came + coming), round(went + planned)), hasSubs: outs.some((x) => x.kids.length) };
  }
  const net = round(came - went);
  return { ins, outs, never, came, coming, went, left: Math.max(0, net), gap: Math.max(0, -net), leftDue: net >= 0 ? coming : Math.max(0, round(net + coming)),
    total: Math.max(round(came + coming), went), hasSubs: outs.some((x) => x.kids.length) };
}

const dollars = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const percentOf = (part, all) => { const p = (part / all) * 100; return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`; };
/**
 * What pointing at a band of the picture adds to the amounts that stand beside it, a line each, the answer first. kind and x: 'in' or
 * 'out' and an entry of moneyFlow(). lines: the season's (ledger.js); all: all the money of the season; day: how a date is written.
 */
export function flowSays(kind, x, { table, lines = [], over = false, all = 0, subs = false, day = String }) {
  if (kind === 'in') {
    if (x.refund) return ['More came back here than was spent'];
    const whole = x.got + x.due;
    return [!x.due ? (over ? '' : 'All of it is in') : x.got ? `${percentOf(x.got, whole)} is in` : 'Nothing is in yet',
      !x.due ? '' : !x.date ? 'No date for the rest' : x.late ? `Late since ${day(x.date)}` : `Expected by ${day(x.date)}`,
      all > 0 ? `${percentOf(whole, all)} of the season's money` : ''].filter(Boolean);
  }
  if (x.owed) return ['Paid from this season\'s money'];
  const r = findCategory(table.rows, x.key);
  const next = over || !r ? 0 : r.pipeline;
  const left = x.budget ? round(x.budget - x.amount - next) : 0;
  const n = next ? linesIn(lines, table.rows, x.key).filter((l) => countsIn(l) === 'pipeline').length : 0;
  return [...(!x.budget ? ['No budget'] : left < 0 ? [`${dollars(-left)} over`, `${percentOf(x.amount, x.budget)} of the budget is spent`]
    : [`${percentOf(x.amount, x.budget)} spent`, `${dollars(left)} ${over ? 'not used' : 'free to spend'}`]),
  n ? `${dollars(next)} in ${n} ${n === 1 ? 'order' : 'orders'} waiting to be bought` : '',
  subs && x.kids?.length && x.rest > 0 ? `${dollars(x.rest)} not in a subcategory` : ''].filter(Boolean);
}
