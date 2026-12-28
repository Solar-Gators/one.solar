/** Loading a season's money for the pages that need all of it at once. The sums are in js/seasonMath.js. */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { workflowSettings } from '../workflow.js';
import { countedCards, seasonNumbers } from '../seasonMath.js';

const mayCards = () => auth.can('sponsors.view') || auth.can('sponsors.edit');

/** Money from the Sponsors board in a season: { cards }, only for people who can open that board. */
export async function sponsorIncome(config, season) {
  if (!mayCards()) return { received: 0, pledged: 0, cards: [] };
  const cards = (await api.listSponsorCards()).filter((c) => c.season === season);
  return { received: 0, pledged: 0, cards: countedCards(cards, config.sponsors?.stages) };
}

/** A season's numbers as they are now, added up exactly as Finances does: seasonNumbers(), and its notes. */
export async function numbersNow(config, season) {
  const [requests, purchases, funds, cards, info] = await Promise.all([
    api.listRequests(['Approved', 'Ordered', 'Received', 'Cancelled'], { season }), api.listPurchases(), api.listFunds(season),
    mayCards() ? api.listSponsorCards() : [], api.getFinanceSeason(season)]);
  return { ...seasonNumbers({ season, requests, purchases: purchases || [], funds, cards: cards.filter((c) => c.season === season), stages: config.sponsors?.stages, budgets: workflowSettings(config).budgets }), notes: info.notes || '' };
}

/** 107: a season's { received, spent, onHand }. */
export async function leftOver(config, season) {
  const { funding, table } = await numbersNow(config, season);
  return { received: funding.received, spent: table.total.spent, onHand: funding.onHand };
}
