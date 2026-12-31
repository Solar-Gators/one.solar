/**
 * Seasons in Finances: loading one with everything added up, the season button's lines, how a finished season ended (sea-03),
 * and the one thing that can still be added to it: late money or a refund. The sums are in js/seasonMath.js.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, fmtMoney, fmtDate, todayISO, setFlash, tooMuchBack } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { workflowSettings } from '../workflow.js';
import { dayOf, orderIn } from '../ledger.js';
import { countedCards, endedSeason, seasonNumbers, unfinished } from '../seasonMath.js';
import { pickDialog } from '../pickDialog.js';
import { whole, useBar } from './financeParts.js';
import { toAmount } from './financeState.js';

const mayCards = () => auth.can('sponsors.view') || auth.can('sponsors.edit');

/** Money from the Sponsors board in a season: { cards }, only for people who can open that board. */
export async function sponsorIncome(config, season) {
  if (!mayCards()) return { received: 0, pledged: 0, cards: [] };
  const cards = (await api.listSponsorCards()).filter((c) => c.season === season);
  return { received: 0, pledged: 0, cards: countedCards(cards, config.sponsors?.stages) };
}

/** The budgets a season is measured against: this one's, or the ones an earlier season ended with (097). */
export function budgetsOf(config, season, filed) {
  const inUse = workflowSettings(config).budgets;
  return season === config.season || Number(config.schemaVersion) < 97 ? inUse : { ...inUse, ...(filed || {}), amounts: filed?.amounts || {}, field: filed?.field || inUse.field };
}

/** A season with its numbers: seasonNumbers(), its notes, and for one that ended when that was (ended) and past, what was kept. */
export async function loadSeason(config, season) {
  const over = season < config.season;
  const schema = Number(config.schemaVersion);
  const [requests, purchases, funds, sponsors, info, past, filed] = await Promise.all([
    api.listRequests(['Approved', 'Ordered', 'Received', 'Cancelled'], { season }), api.listPurchases(), api.listFunds(season),
    sponsorIncome(config, season), api.getFinanceSeason(season), over && schema >= 138 ? api.finishedSeason(season) : null, over && schema >= 97 ? api.seasonBudgets(season) : null]);
  const rows = { season, requests, purchases: purchases || [], funds, counted: sponsors.cards, budgets: budgetsOf(config, season, filed) };
  const all = past ? endedSeason(past, { ...rows, stages: config.sponsors?.stages }) : rows;
  return { season, ...seasonNumbers(all), notes: info.notes || '', past, ended: dayOf(past?.ended) };
}

/** 107: a season's { received, spent, onHand }. */
export async function leftOver(config, season) {
  const { funding, table } = await loadSeason(config, season);
  return { received: funding.received, spent: table.total.spent, onHand: funding.onHand };
}

/** The three lines of a season in the menu. */
export function menuLines({ season, table, funding, ended = '' }, now, since = '') {
  const { budget, spent, left } = table.total;
  const figure = (n, more, less) => `<strong${n < 0 ? ' class="is-bad"' : ''}>${whole(Math.abs(n))}</strong> ${n < 0 ? less : more}`;
  const used = `<strong>${whole(spent)}</strong> spent`;
  if (season === now) return [since ? `This season, since ${fmtDate(since)}` : 'This season', budget ? figure(left, 'left to spend', 'over') : used, useBar(table.total)];
  return [ended ? `Ended ${fmtDate(ended)}` : 'Ended', funding.received ? figure(funding.onHand, 'left over', 'short') : used, useBar(table.total)];
}

const KIND = { in: 'came in from', refund: 'came back for', bill: 'was paid for' };
/** How a finished season ended: four numbers, and what came since, kept apart from them. s.closing: its numbers on that day, if they were kept. */
export function closingCard(s) {
  const { table, funding, closing, late, later, mayEdit } = s;
  const { budget, spent } = table.total;
  const stat = (label, v, note = '', bad = false) => `<div data-stat="${esc(label)}"><span class="muted small">${label}</span><strong class="${bad ? 'is-bad' : ''}" title="${esc(fmtMoney(v))}">${whole(v)}</strong>${note ? `<span class="muted small">${note}</span>` : ''}</div>`;
  const then = closing && { spent: closing.table.total.spent, came: closing.funding.received, left: closing.funding.onHand };
  const other = (was, now, says) => (closing && Math.abs(was - now) >= 0.005 ? `${whole(was)} when it ended` : says);
  const toCome = unfinished(s).funds;
  // what changed without being late money: an order that was on its way was changed or cancelled
  const byLate = late.reduce((t, x) => t + (x.kind === 'bill' ? Number(x.amount) : x.kind === 'refund' ? -Number(x.amount) : 0), 0);
  const drift = then ? Math.round((spent - then.spent - byLate) * 100) / 100 : 0;
  const lines = [
    ...late.map((x) => `<li><span>${fmtDate(x.on)}</span> <span><strong>${fmtMoney(Number(x.amount))}</strong> ${KIND[x.kind]} ${esc(x.what)}${x.carried_to ? `. Also added to ${esc(x.carried_to)}` : ''}${x.by ? ` <span class="muted">(${esc(x.by)})</span>` : ''}${
      mayEdit && (!x.carried_to || x.carried_to === s.now) ? ` <button type="button" class="link-btn" data-take-back="${x.id}" aria-label="${esc(`Take off the ${fmtMoney(Number(x.amount))}: ${x.what}`)}">Take it off</button>` : ''}</span></li>`),
    ...later.map((c) => `<li><span>${c.received_on ? fmtDate(c.received_on) : ''}</span> <span><strong>${fmtMoney(Number(c.amount))}</strong> ${c.inKind ? 'in donated parts ' : ''}from ${esc(c.name)}, a sponsor</span></li>`),
    ...(drift ? [`<li><span></span> <span>Orders that were still going on then changed what was spent by <strong>${drift < 0 ? '−' : ''}${fmtMoney(Math.abs(drift))}</strong>.</span></li>`] : []),
  ];
  return `<section class="card fin-ended" aria-label="How ${esc(s.season)} ended"><div class="fin-four">
      ${stat('Budget', budget)}
      ${stat('Spent', spent, other(then?.spent, spent, budget ? `${Math.round((spent / budget) * 100)}% of the budget` : ''))}
      ${stat('Came in', funding.received, other(then?.came, funding.received, funding.expected ? `${whole(funding.expected)} was expected` : ''))}
      ${stat(funding.onHand < 0 ? 'Short' : 'Left over', Math.abs(funding.onHand), then && Math.abs(then.left - funding.onHand) >= 0.005 ? `${then.left < 0 ? `${whole(-then.left)} short` : whole(then.left)} when it ended` : '', funding.onHand < 0)}</div>
    ${lines.length ? `<div class="fin-since"><strong>Since it ended</strong><ul>${lines.join('')}</ul></div>` : ''}
    ${toCome.length ? `<div class="fin-since"><strong>Still owed</strong> ${toCome.map((f) => `${esc(f.name)} ${whole(f.toCome)}`).join(', ')}</div>` : ''}
    ${closing || s.schema < 138 ? '' : `<div class="fin-since muted">${esc(s.season)} ended before seasons were kept, so this is from the records as they are now.</div>`}</section>`;
}

/** Late money, a refund or a bill for a season that ended: the only thing that can still be added to it. */
export async function lateMoney(s) {
  const { season, now, categories, org } = s;
  const owed = unfinished(s).funds;
  const sources = [...owed, ...s.funds.filter((f) => !owed.some((x) => x.id === f.id))];
  const name = `Left over from ${season}`;
  const there = (await api.listFunds(now)).find((f) => f.name === name);
  const left = s.funding.onHand;
  const say = (v) => (v < 0 ? `${fmtMoney(-v)} short` : fmtMoney(v));
  const asked = pickDialog({ title: 'Late money or refund', ok: 'Save',
    body: `<p class="muted">It counts in <strong>${esc(season)}</strong>, the season it belongs to.</p>
      <div class="segmented lm-kind" role="radiogroup" aria-label="What is it">${[['in', 'Money came in'], ['refund', 'Refund'], ['bill', 'A late bill']].map(([k, l], i) => `<label><input type="radio" name="kind" value="${k}"${i ? '' : ' checked'}><span>${l}</span></label>`).join('')}</div>
      <div class="form-grid fin-add-form">
        <div class="field span-2" data-for="in"><label for="lm-from">From</label><select id="lm-from" name="fund">${sources.map((f) => `<option value="${esc(f.id)}" data-due="${f.toCome || ''}">${esc(f.name)}${f.toCome ? ` (${whole(f.toCome)} still to come)` : ''}</option>`).join('')}<option value="">Someone else…</option></select></div>
        <div class="field span-2" data-for="new"><label for="lm-source">Who it came from</label><input id="lm-source" name="source" maxlength="120" autocomplete="off"></div>
        <div class="field span-2" data-for="out"><label for="lm-what">What it was for</label><input id="lm-what" name="what" maxlength="200" autocomplete="off"><p class="hint">For an order, write its number too, so the two stay together.</p></div>
        <div class="field"><label for="lm-amount">Amount ($) <span class="req">*</span></label><input id="lm-amount" name="amount" inputmode="decimal" required autocomplete="off"></div>
        <div class="field"><label for="lm-on">Day <span class="req">*</span></label><input id="lm-on" name="on" type="date" required value="${todayISO()}"></div>
        <div class="field span-2" data-for="out"><label for="lm-cat">Category <span class="muted">(optional)</span></label><select id="lm-cat" name="category"><option value="">Not said</option>${categories.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>
      </div>
      <div class="lm-sum"><p data-sum></p><label><input type="checkbox" name="carry" checked> <span>Add it to ${esc(now)} too, so it can be spent<span class="muted small" data-carry></span></span></label></div>`,
    read: async (form) => {
      const f = form.elements;
      const kind = f.kind.value;
      const amount = toAmount(f.amount.value);
      if (!amount || Number(amount) <= 0) throw new Error('Enter an amount more than $0.');
      if (!f.on.value) throw new Error('Pick the day.');
      if (kind !== 'in' && !f.what.value.trim()) throw new Error('Say what it was for.');
      if (kind === 'in' && !f.fund.value && !f.source.value.trim()) throw new Error('Say who it came from.');
      const order = kind === 'refund' && orderIn(s.lines, f.what.value);   // the same limit as "Record a refund"
      const no = order ? tooMuchBack(order, Number(amount)) : '';
      if (no) throw new Error(`${order.number}: ${no}`);
      await api.recordLateMoney(season, kind, kind === 'in' ? { fund: f.fund.value, source: f.source.value.trim(), amount, on: f.on.value } : { description: f.what.value.trim(), amount, on: f.on.value, category: f.category.value }, f.carry.checked);
      return { says: `${fmtMoney(Number(amount))} added to ${season}${f.carry.checked ? `, and to ${now}` : ''}.` };
    } });
  const form = [...document.querySelectorAll('dialog form')].at(-1);
  const f = form.elements;
  let typed = false;
  const draw = () => {
    const kind = f.kind.value;
    for (const x of form.querySelectorAll('[data-for]')) x.hidden = x.dataset.for === 'in' ? kind !== 'in' : x.dataset.for === 'new' ? kind !== 'in' || !!f.fund.value : kind === 'in';
    const due = kind === 'in' ? f.fund.selectedOptions[0]?.dataset.due : '';
    if (!typed) f.amount.value = due ? Number(due).toFixed(2) : '';
    const by = (Number(toAmount(f.amount.value)) || 0) * (kind === 'bill' ? -1 : 1);
    form.querySelector('[data-sum]').innerHTML = `${esc(season)} left over: ${say(left)} → <strong>${say(left + by)}</strong>`;
    const was = Number(there?.received || 0);
    form.querySelector('[data-carry]').textContent = `"${name}" goes from ${say(was)} to ${say(was + by)}`;
    f.carry.nextElementSibling.firstChild.textContent = kind === 'bill' ? `Take it off what ${now} got too` : `Add it to ${now} too, so it can be spent`;
  };
  form.addEventListener('input', (e) => {
    if (e.target === f.amount) typed = true;
    draw();
  });
  draw();
  const saved = await asked;
  if (!saved) return;
  setFlash(saved.says);
  await s.rerender();
}

export async function takeBack(id, s) {
  const x = s.late.find((l) => l.id === id);
  try {
    await api.takeBackLateMoney(id);
    await s.rerender();
    toast(`Took off the ${fmtMoney(Number(x.amount))}.`);
  } catch (err) {
    s.showError(err);
  }
}
