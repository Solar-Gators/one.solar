/**
 * A season's money from its rows, as plain functions (tests/pastSeasons.test.mjs): the same sums for a season that's going on,
 * for one that ended (the rows kept then, 135), and for what the New season page still asks about.
 */
import { LEDGER, setLedgerSettings, ledgerLines, budgetTable, fundingTotals, fundAmounts, isInKind, countsIn, SPENT } from './ledger.js';

const round = (n) => Math.round(n * 100) / 100;
const num = (v) => Number(v) || 0;

/** The sponsor cards that count as money: paid ones, and ones promised. Which stages those are is the Sponsors board's choice. */
export function countedCards(cards, stages) {
  const list = Array.isArray(stages) ? stages : [];
  const paid = new Set(list.filter((s) => ['received', 'done'].includes(s.kind)).map((s) => s.key));
  const promised = new Set(list.filter((s) => (s.kind || 'open') === 'open' && /commit|pledge|promis/i.test(`${s.key} ${s.label}`)).map((s) => s.key));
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

/** Everything Finances shows about a season, from its rows: { lines, table, funds, sponsors, funding }. funding.onHand: in minus out. */
export function seasonNumbers({ season, requests = [], purchases = [], funds = [], cards = [], stages = [], budgets = {}, ledger = null }) {
  return withSteps(ledger, () => {
    const lines = ledgerLines({ requests, purchases, field: budgets.field, season });
    const table = budgetTable(lines, budgets.amounts, budgets.order, budgets.parents);
    const sources = funds.map((f) => ({ ...f }));
    const sponsors = { cards: countedCards(cards, stages) };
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
