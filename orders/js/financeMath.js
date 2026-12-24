/**
 * The sums behind Finances → Overview and Cash flow, as plain functions (tests/financeFlow.test.mjs).
 * A season is one school year, August to July.
 */
import { SPENT, isInKind, fundAmounts } from './ledger.js';

const round = (n) => Math.round(n * 100) / 100;
const num = (v) => Number(v) || 0;
const sum = (list) => round(list.reduce((t, x) => t + x.amount, 0));

/** The two years of "2026-2027", or null for a season named another way. */
export function seasonYears(season) {
  const m = /^(\d{4})-(\d{4})$/.exec(String(season || '').trim());
  return m && Number(m[2]) === Number(m[1]) + 1 ? [Number(m[1]), Number(m[2])] : null;
}

/** How much of the season has gone by: 0 to 1, or null when its name doesn't say its years. */
export function seasonGone(season, date) {
  const y = seasonYears(season);
  if (!y) return null;
  const day = (s) => Date.parse(`${s}T00:00:00Z`);
  const from = day(`${y[0]}-08-01`);
  return Math.min(1, Math.max(0, (day(String(date).slice(0, 10)) - from) / (day(`${y[1]}-08-01`) - from)));
}

/** The spending so far as a line: [{ at: 0..1 of the season, total }], and what couldn't be placed (no date). */
export function spendingCurve(lines, season) {
  const spent = lines.filter((l) => SPENT.has(l.status) && l.amount);
  const dated = spent.filter((l) => l.date && seasonYears(season)).map((l) => ({ at: seasonGone(season, l.date), amount: l.amount })).sort((a, b) => a.at - b.at);
  const points = [{ at: 0, total: 0 }];
  for (const x of dated) points.push({ at: x.at, total: round(points.at(-1).total + x.amount) });
  return { points, undated: sum(spent.filter((l) => !l.date)) };
}

/** The 12 months of a season, August to July: ['2026-08', …, '2027-07']. None when its name doesn't say its years. */
export function monthsOf(season) {
  const y = seasonYears(season);
  return y ? Array.from({ length: 12 }, (_, i) => `${y[i < 5 ? 0 : 1]}-${String(((i + 7) % 12) + 1).padStart(2, '0')}`) : [];
}

/**
 * The month of a season a date counts in, or '' (no date). Something saved under this season but dated outside it (paid in
 * July for the next one) counts in the first or last month, so the months always add up to the season.
 */
export function monthIn(season, date) {
  const months = monthsOf(season);
  const m = String(date || '').slice(0, 7);
  if (!m || !months.length) return '';
  return m < months[0] ? months[0] : m > months[11] ? months[11] : m;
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

/** Money still to come: [{ source, amount, date, late }]. late: the day it was expected has passed. */
export function moneyDue(funds, boardPledged = 0, today = '') {
  const out = funds.filter((f) => !isInKind(f.kind)).map((f) => {
    const a = fundAmounts(f);
    return { source: f.name, amount: round(a.expected - a.received), date: f.expected_on || null, late: !!f.expected_on && f.expected_on < today };
  });
  return [...out, { source: 'Sponsors board', amount: boardPledged, date: null, late: false }].filter((x) => x.amount > 0);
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

/** Where a season's money came from and went, for the picture with the bands: both sides add up to the same. */
export function moneyBands(ins, spentBy, most = 6) {
  const group = (list) => {
    const m = new Map();
    for (const x of list) m.set(x.name, round((m.get(x.name) || 0) + x.amount));
    return [...m].map(([name, amount]) => ({ name, amount })).filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount);
  };
  const fold = (list) => (list.length <= most + 1 ? list : [...list.slice(0, most), { name: 'Everything else', amount: sum(list.slice(most)), rest: true }]);
  const from = fold(group(ins.map((x) => ({ name: x.source, amount: x.amount }))));
  const to = fold(group(spentBy));
  const gap = round(sum(from) - sum(to));
  if (gap > 0) to.push({ name: 'Still on hand', amount: gap, extra: true });
  if (gap < 0) from.push({ name: 'Not covered yet', amount: -gap, extra: true });
  return { from, to, total: Math.max(sum(from), sum(to)) };
}
