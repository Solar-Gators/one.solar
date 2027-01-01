/**
 * A season's money from its rows, as plain functions (tests/pastSeasons.test.mjs): the same sums for a season that's going on,
 * for one that ended (the rows kept then, 138), and for what the New season page still asks about.
 */
import { LEDGER, setLedgerSettings, ledgerLines, budgetTable, fundingTotals, fundAmounts, countsIn, SPENT, NO_CATEGORY, linesIn } from './ledger.js';
import { isInKind } from './sponsorMeans.js';
import { budgetRows, seasonYears } from './financeMath.js';
import { stageMeans } from './sponsorMeans.js';

const round = (n) => Math.round(n * 100) / 100;
const num = (v) => Number(v) || 0;

/** The sponsor cards that count as money: paid ones, and ones promised. Which stages those are is the Sponsors board's choice. */
export function countedCards(cards, stages) {
  const list = Array.isArray(stages) ? stages : [];
  const paid = new Set(list.filter((s) => ['received', 'done'].includes(s.kind)).map((s) => s.key));
  const promised = new Set(list.filter((s) => stageMeans(s) === 'promised').map((s) => s.key));
  return cards.filter((c) => paid.has(c.stage) || promised.has(c.stage))
    .map((c) => ({ id: c.id, name: c.name, amount: c.amount, fund_id: c.fund_id || null, received_on: c.received_on || null, paid: paid.has(c.stage), inKind: isInKind(c.kind) }));
}

/** What came in and is expected, from funding sources and sponsor cards together (each card counted once; donated parts apart). */
export function seasonFunding(funds, sponsors) {
  const fundIds = new Set(funds.map((f) => f.id));
  const inSource = (c) => c.fund_id && fundIds.has(c.fund_id);
  const sumOf = (list) => list.reduce((t, c) => t + num(c.amount), 0);
  for (const f of funds) {
    const mine = sponsors.cards.filter((c) => c.fund_id === f.id);
    f.sponsorCards = mine;
    // cash only: donated parts are added up on their own (in a source that is itself in-kind, everything is)
    const counted = mine.filter((c) => isInKind(f.kind) || !c.inKind);
    f.sponsorIn = sumOf(counted.filter((c) => c.paid));
    f.sponsorDue = sumOf(counted.filter((c) => !c.paid));
  }
  const cashCards = sponsors.cards.filter((c) => !c.inKind && !inSource(c));
  sponsors.loose = cashCards;
  sponsors.received = sumOf(cashCards.filter((c) => c.paid));
  sponsors.pledged = sumOf(cashCards.filter((c) => !c.paid));
  const funding = fundingTotals(funds.filter((f) => !isInKind(f.kind)), sponsors.received, sponsors.pledged);
  const gifts = fundingTotals(funds.filter((f) => isInKind(f.kind)));
  const inKindFund = new Set(funds.filter((f) => isInKind(f.kind)).map((f) => f.id));
  const giftCards = sponsors.cards.filter((c) => c.inKind && !inKindFund.has(c.fund_id));
  funding.inKind = gifts.received + sumOf(giftCards.filter((c) => c.paid));
  funding.inKindExpected = gifts.expected + sumOf(giftCards);
  return funding;
}

/** Runs fn with a season's own purchasing steps (which of them count as spent can change later), then puts today's back. */
export function withSteps(ledger, fn) {
  if (!ledger) return fn();
  const now = LEDGER;
  setLedgerSettings(ledger);
  try {
    return fn();
  } finally {
    setLedgerSettings(now);
  }
}

/** Everything Finances shows about a season, from its rows: { lines, table, funds, sponsors, funding }. funding.onHand: in minus out. counted: the cards, if they're counted already. */
export function seasonNumbers({ season, requests = [], purchases = [], funds = [], cards = [], stages = [], budgets = {}, ledger = null, counted = null, asEnded = false }) {
  return withSteps(ledger, () => {
    const lines = ledgerLines({ requests, purchases, field: budgets.field, season, asEnded });
    const table = budgetTable(lines, budgets.amounts, budgets.order, budgets.parents);
    const sources = funds.map((f) => ({ ...f }));
    const sponsors = { cards: (counted || countedCards(cards, stages)).map((c) => ({ ...c })) };
    const funding = seasonFunding(sources, sponsors);
    funding.onHand = round(funding.received - table.total.spent);
    return { lines, table, funds: sources, sponsors, funding, bought: lines.filter((l) => countsIn(l) === 'spent').length, never: lines.filter((l) => countsIn(l) !== 'spent').length };
  });
}

/** What the New season page asks about in Finances: purchases never ordered, and money that hasn't come in. */
export function unfinished({ lines, funds }) {
  return {
    purchases: lines.filter((l) => l.kind === 'own' && l.status !== 'cancelled' && !SPENT.has(l.status)),
    // what a sponsor promised is on their card, not on the source, so it isn't asked here
    funds: funds.filter((f) => !isInKind(f.kind)).map((f) => ({ ...f, toCome: round(fundAmounts(f).expected - fundAmounts(f).received - num(f.sponsorDue)) })).filter((f) => f.toCome > 0 && num(f.expected) > num(f.received)),
  };
}

// ---- A season that ended ------------------------------------------------------------------------

const key = (x) => String(x || '').trim().toLowerCase();

/**
 * A finished season to look at: its rows as they are now (they can't be changed any more, but late money comes in and orders that
 * were on their way arrive), with everything that has a name as it was then. past: what finished_season() returns; stages: the
 * Sponsors board's now. Returns { requests, purchases, funds, counted, budgets, ledger, orgNames, later }, where later is the
 * sponsor cards that were paid after the end. Without a copy (it ended before 138) the rows stay as they are.
 */
export function endedSeason(past, { season, requests, purchases, funds, stages, budgets }) {
  const k = past?.kept;
  const now = countedCards(past?.cards || [], stages);
  if (!k) return { season, asEnded: true, requests, purchases, funds, counted: now, budgets, ledger: null, orgNames: new Map(), later: [] };
  const was = new Map(k.requests.map((r) => [r.id, r]));
  const here = new Set(requests.map((r) => r.id));
  const then = countedCards(k.cards, k.stages);
  const paidThen = new Set(then.filter((c) => c.paid).map((c) => c.id));
  const later = now.filter((c) => c.paid && !paidThen.has(c.id));
  const isLater = new Set(later.map((c) => c.id));
  return { season, asEnded: true, funds, budgets: k.budgets || {}, ledger: k.ledger, later,
    // a request deleted from Orders since still counts: the money was spent
    requests: [...requests.map((r) => (was.has(r.id) ? { ...r, subsystem: was.get(r.id).subsystem, title: was.get(r.id).title } : r)), ...k.requests.filter((r) => !here.has(r.id)).map((r) => ({ ...r, already_paid: false }))],   // (nobody is owed for one that was deleted)
    purchases: [...purchases, ...k.purchases.filter((p) => p.request_id && !here.has(p.request_id) && !purchases.some((x) => x.id === p.id))],
    counted: [...then.filter((c) => !isLater.has(c.id)), ...later],
    orgNames: new Map(k.purchases.filter((p) => p.org_name).map((p) => [p.id, p.org_name])) };
}

/** What was kept of a season, with which order each refund was for (144). purchases: today's rows, which say it; an order counts here as it did then. */
export function keptThen(kept, purchases) {
  const status = new Map(kept.requests.map((r) => [r.id, r.status]));
  const now = new Map(purchases.filter((p) => p.refund).map((p) => [p.id, p.refund]));
  return { ...kept, purchases: kept.purchases.map((p) => (now.has(p.id) ? { ...p, refund: { ...now.get(p.id), status: status.get(now.get(p.id).request_id) || now.get(p.id).status } } : p)) };
}

/** A budget row of a season that ended: what's left is what wasn't spent, whatever was still approved then. */
export const settled = (r) => (r.budget === null || r.budget === undefined ? r : { ...r, left: round(r.budget - r.spent) });

/** An earlier season's category under the name it has in another one: a function of the name. renames: category_renames, oldest first. */
export function namesNow(renames, from, to = '9999') {
  const list = renames.filter((r) => r.season > from && r.season <= to).sort((a, b) => a.id - b.id);
  return (name) => list.reduce((n, r) => (key(n) === key(r.from_name) ? r.to_name : n), name === NO_CATEGORY ? '' : name) || NO_CATEGORY;
}

/** The same day in another season: "2027-11-15" in 2027-2028 is "2026-11-15" in 2026-2027. */
export function sameDay(day, season, other) {
  const [a, b] = [seasonYears(season), seasonYears(other)];
  return a && b ? `${Number(day.slice(0, 4)) + b[0] - a[0]}${day.slice(4)}` : '';
}

/**
 * Two seasons side by side, by the categories at the top: { rows, total, day, undated }. now and then: { season, lines, table }.
 * Each row: { category, now: { spent, budget }, then: { byDay, spent, budget }, was: [names it had then], isNew, gone }, now or
 * then null when the category wasn't there. today: up to when "byDay" counts (null: only the whole seasons). known: categories
 * of the season now that have no budget and no purchase yet. undated: spent then without a date, so not in byDay: { count, amount }.
 */
export function compareSeasons({ now, then, renames = [], today = null, known = [] }) {
  const day = today ? sameDay(today, now.season, then.season) : '';
  const toNow = namesNow(renames, then.season, now.season);
  const at = new Map(now.table.rows.map((r) => [key(r.category), r]));
  const top = (name) => {
    let r = at.get(key(name));
    for (let n = 0; r?.parent && n < 50; n++) r = at.get(key(r.parent));
    return r?.category;
  };
  const spentBy = (list) => round(list.reduce((t, l) => t + (SPENT.has(l.status) && l.date && l.date <= day ? l.amount || 0 : 0), 0));
  const rows = new Map();
  const row = (name) => rows.get(key(name)) || rows.set(key(name), { category: name, now: null, then: null, was: [], gone: false }).get(key(name));
  for (const r of budgetRows(now.table.rows)) row(r.category).now = { spent: r.spent, budget: r.share };
  for (const r of budgetRows(then.table.rows)) {
    const name = toNow(r.category);
    const here = top(name) || known.find((c) => key(c) === key(name)) || (name === NO_CATEGORY ? name : '');
    const x = row(here || r.category);
    x.gone = !here;
    x.then ||= { byDay: 0, spent: 0, budget: 0 };
    x.then.byDay = round(x.then.byDay + (day ? spentBy(linesIn(then.lines, then.table.rows, r.category)) : 0));
    x.then.spent = round(x.then.spent + r.spent);
    x.then.budget = round(x.then.budget + r.share);
    if (key(here || r.category) !== key(r.category)) x.was.push(r.category);
    else x.same = true;
  }
  const list = [...rows.values()];
  for (const x of list) if (x.same && x.was.length) x.was.unshift(x.category);   // combined since: it had these as well
  const add = (side, k) => round(list.reduce((t, x) => t + (x[side]?.[k] || 0), 0));
  const undated = then.lines.filter((l) => SPENT.has(l.status) && !l.date && l.amount);
  return { day, rows: list.map(({ same, ...x }) => ({ ...x, isNew: !x.then })),
    total: { now: { spent: now.table.total.spent, budget: add('now', 'budget') }, then: { byDay: add('then', 'byDay'), spent: then.table.total.spent, budget: add('then', 'budget') } },
    undated: { count: undated.length, amount: round(undated.reduce((t, l) => t + l.amount, 0)) } };
}
/** Is there anything to put next to something else? */
export const hasNumbers = (x) => x.table.rows.some((r) => r.budget || r.spent || r.pipeline);
