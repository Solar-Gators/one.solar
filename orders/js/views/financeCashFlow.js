/**
 * Finances → Cash flow: one season, month by month, two ways. Money in and out: what came in and went out, and from where
 * to where. Spent vs budget: how much of the budget is used by the end of each month, and each category against its own.
 * Pick a month for its numbers. Another season: the picker on top of the page.
 * The sums are in js/financeMath.js.
 */
import { esc, fmtMoney } from '../ui.js';
import { moneyIn, moneyBands, seasonGone, seasonMonths, monthIn } from '../financeMath.js';
import { whole, useBar, niceTop, shortMoney, monthName } from './financeOverview.js';

const KEY = 'onesolar.finances.cashflow';
const readShow = () => {
  try {
    return localStorage.getItem(KEY) === 'budget' ? 'budget' : 'flow';
  } catch {
    return 'flow';
  }
};
let show = readShow();
const nameOf = (r) => (r.category === '(no category)' ? 'No category' : r.category);

export function drawCashFlow(box, s) {
  const { funding, table, season } = s;
  const { budget, spent, pipeline, left } = table.total;
  const ins = moneyIn({ funds: s.funds, payments: s.payments, board: s.sponsors.loose });
  const { months, none } = seasonMonths({ season, lines: s.lines, ins, due: s.due, today: s.today });
  let picked = '';   // a month; none: the whole season
  const total = (list) => list.reduce((t, d) => t + d.amount, 0);
  const cell = (label, value, { bad = false, note = '', attrs = '' } = {}) => `<div data-stat="${esc(label)}"><span class="muted small">${label}</span>
    <strong class="${bad ? 'is-bad' : ''}" title="${esc(fmtMoney(value))}">${attrs ? `<button type="button" class="fin-num" ${attrs}>${whole(value)}</button>` : whole(value)}</strong>${note ? `<span class="muted small">${note}</span>` : ''}</div>`;
  const cells = (list) => `<div class="fin-three">${list.join('')}</div>`;

  /** Is there money for what's approved, and what's still to come. */
  const cashLine = () => {
    const { onHand } = funding;
    if (!funding.received && !spent) return '<strong>No money in or out yet this season.</strong>';
    const after = onHand - pipeline;
    const late = total(s.due.filter((d) => d.late));
    const first = onHand < 0 ? `<strong class="is-bad">${whole(-onHand)} more went out than came in.</strong>` : `<strong>${whole(onHand)} is still on hand.</strong>`;
    const then = !pipeline ? '' : after < 0 ? `Ordering everything approved needs ${whole(-after)} more to come in.` : `Ordering everything approved leaves ${whole(after)}.`;
    return `${first} <span class="muted">${then}${late ? ` ${whole(late)} is past the day it was expected.` : ''}</span>${late ? ' <button type="button" class="link-btn" data-go-tab="funding">See it in Funding</button>' : ''}`;
  };
  const budgetLine = () => (!budget
    ? `<span class="muted">No budgets ${s.thisSeason ? 'are set for this season yet' : 'were kept for this season'}.</span>${s.thisSeason ? ' <button type="button" class="link-btn" data-go-tab="budget">Set them in Budget</button>' : ''}`
    : `<strong class="${left < 0 ? 'is-bad' : ''}">${left < 0 ? `${whole(-left)} over the budget.` : `${whole(left)} of ${whole(budget)} is left.`}</strong> <span class="muted">${Math.round((spent / budget) * 100)}% is spent${pipeline ? `, and ${whole(pipeline)} more is approved` : ''}.</span>`);

  /** Twelve columns. draw: a month's bars; say: the same in words. */
  const chart = (say, bars, key) => (!months.length ? '' : `<div class="fin-months">${months.map((m) => `<button type="button" class="fin-month${m.key === picked ? ' is-on' : ''}${m.key === monthIn(season, s.today) ? ' is-now' : ''}" data-month="${m.key}" aria-pressed="${m.key === picked}" aria-label="${esc(`${monthName(m.key)}: ${say(m)}`)}">
      ${bars(m)}<span class="fin-month-name">${monthName(m.key, 'short')}</span></button>`).join('')}</div>
    <p class="fin-key muted small">${key}</p>`);
  const size = (v, top) => `height:${Math.max(0, Math.min(100, (v / top) * 100)).toFixed(2)}%`;
  const amount = (v) => (v ? `<em>${shortMoney(v)}</em>` : '');
  /** The picked month's own numbers; nothing picked: the season's. */
  const strip = (season12, one) => {
    const m = months.find((x) => x.key === picked);
    return `<div class="fin-row fin-strip"><strong>${m ? monthName(m.key) : `All of ${esc(season)}`}</strong>${m ? '<button type="button" class="link-btn" data-month="">Show the whole season</button>' : months.length ? '<span class="muted small">Pick a month for its numbers</span>' : ''}</div>${cells(m ? one(m) : season12)}`;
  };
  const outOf = (m) => (m.out ? `data-when="${m.key}"` : '');

  const flowChart = () => {
    const up = niceTop(Math.max(...months.map((m) => m.in + m.inAhead), 0));
    const down = niceTop(Math.max(...months.map((m) => m.out), 0));
    const share = (up / (up + down)) * 100;
    const undated = [none.in ? `${whole(none.in)} in` : '', none.out ? `${whole(none.out)} out` : ''].filter(Boolean).join(' and ');
    return chart((m) => `${whole(m.in)} in, ${whole(m.out)} out${m.inAhead ? `, ${whole(m.inAhead)} expected` : ''}`,
      (m) => `<span class="fin-plot"><span class="fin-up" style="height:${share}%"><i class="is-money" style="${size(m.in, up)}"></i><i class="is-money is-next" style="${size(m.inAhead, up)}"></i>${amount(m.in + m.inAhead)}</span><span class="fin-down" style="height:${100 - share}%"><i class="is-out" style="${size(m.out, down)}"></i>${amount(m.out)}</span></span>`,
      `<span class="is-money">In</span>${months.some((m) => m.inAhead) ? '<span class="is-next">Expected</span>' : ''}<span class="is-out">Out</span>${undated ? `<span>${undated} ${none.in && none.out ? 'have' : 'has'} no date, so not in a month</span>` : ''}${none.in && s.canEdit ? '<button type="button" class="link-btn" data-go-tab="funding">Add the dates in Funding</button>' : ''}`);
  };
  const budgetChart = () => {
    const top = niceTop(Math.max(budget, ...months.map((m) => m.used || 0)));
    return chart((m) => (m.used === null ? 'still to come' : `${whole(m.used)} spent by the end of it${budget ? ` of ${whole(budget)}` : ''}`),
      (m) => `<span class="fin-plot is-budget">${budget ? `<b style="${size(budget, top)}"></b>` : ''}<span class="fin-up${budget && m.used > budget ? ' is-over' : ''}" style="height:100%"><i class="is-out" style="${size(m.used || 0, top)}"></i>${m.used === null ? '' : `<em>${budget ? `${Math.round((m.used / budget) * 100)}%` : shortMoney(m.used)}</em>`}</span></span>`,
      `<span class="is-out">Spent by the end of the month</span>${budget ? '<span class="is-budget">The season\'s budget</span>' : ''}${none.out ? `<span>${whole(none.out)} has no date, so not in a month</span>` : ''}`);
  };

  const flow = () => {
    const coming = total(s.due);
    return flowChart() + strip([
      cell('In', funding.received, { note: coming ? `${whole(coming)} still to come` : '', attrs: 'data-go-tab="funding"' }),
      cell('Out', spent, { note: pipeline ? `${whole(pipeline)} more approved` : '', attrs: 'data-go-status="@spent"' }),
      cell('Left', funding.onHand, { bad: funding.onHand < 0, note: 'In minus out' }),
    ], (m) => [
      cell('In', m.in, { note: m.inAhead ? `${whole(m.inAhead)} more expected` : '' }),
      cell('Out', m.out, { attrs: outOf(m) }),
      cell('Difference', m.in - m.out),
      ...(m.cash === null ? [] : [cell('Left at the end', m.cash, { bad: m.cash < 0 && !none.in, note: none.in ? `Without the ${whole(none.in)} that has no date` : 'Since August' })]),
    ]) + bands();
  };
  const bands = () => {
    const went = table.rows.filter((r) => !r.depth && r.spent > 0).map((r) => ({ name: nameOf(r), amount: r.spent }));
    const { from, to, total: all } = moneyBands(ins, went);
    if (!from.length || !to.length) return '';
    const W = 1000;
    const thick = 210;
    const H = thick + 13 * (Math.max(from.length, to.length) - 1) + 24;
    const red = (x) => x.extra && x.name === 'Not covered yet';
    const side = (list, edge, middle, isLeft) => {
      const gap = list.length > 1 ? (H - 16 - thick) / (list.length - 1) : 0;
      let a = list.length > 1 ? 8 : (H - thick) / 2;
      let mid = (H - thick) / 2;
      let label = -99;   // names under thin bands keep a line's distance
      return list.map((x) => {
        const t = (x.amount / all) * thick;
        const tone = red(x) ? 'is-bad' : isLeft || x.extra ? 'is-money' : 'is-out';
        const h = (edge + middle) / 2;
        label = Math.max(label + 17, a + t / 2 + 4);
        const band = `<path class="${tone}" d="M${edge} ${a}C${h} ${a} ${h} ${mid} ${middle} ${mid}V${mid + t}C${h} ${mid + t} ${h} ${a + t} ${edge} ${a + t}Z"/><rect class="${tone}" x="${isLeft ? edge - 6 : edge}" y="${a}" width="6" height="${Math.max(1, t)}"/>
          <text x="${isLeft ? edge - 14 : edge + 14}" y="${label}" text-anchor="${isLeft ? 'end' : 'start'}"><tspan class="is-name">${esc(x.name.length > 26 ? `${x.name.slice(0, 25)}…` : x.name)}</tspan><tspan dx="7" class="is-sum">${whole(x.amount)}</tspan></text>`;
        a += t + gap;
        mid += t;
        return band;
      }).join('');
    };
    // the picture on a computer; the same as two lists on phones and for screen readers
    const list = (rows) => `<ul>${rows.map((x) => `<li><span>${esc(x.name)}</span><strong class="${red(x) ? 'is-bad' : ''}">${whole(x.amount)}</strong></li>`).join('')}</ul>`;
    return `<h2 class="fin-sub">Where it came from, and where it went</h2>
      <svg class="fin-bands" viewBox="0 0 ${W} ${H}" aria-hidden="true">${side(from, 270, 490, true)}${side(to, 720, 496, false)}<rect class="is-mid" x="490" y="${(H - thick) / 2}" width="6" height="${thick}"/></svg>
      <div class="fin-bands-list"><div><h3>Came from</h3>${list(from)}</div><div><h3>Went to</h3>${list(to)}</div></div>`;
  };

  const versus = () => {
    const gone = seasonGone(season, s.today);
    const rows = table.rows.filter((r) => !r.depth && (r.budget || r.spent || r.pipeline));
    return budgetChart() + strip([
      cell('Budget', budget, { attrs: 'data-go-tab="budget"' }),
      cell('Spent', spent, { note: pipeline ? `${whole(pipeline)} more approved` : '', attrs: 'data-go-status="@spent"' }),
      cell(left < 0 ? 'Over' : 'Left', Math.abs(left), { bad: left < 0, note: 'Counting what\'s approved' }),
    ], (m) => [
      cell('Spent that month', m.out, { attrs: outOf(m) }),
      ...(m.used === null ? [] : [cell('Spent since August', m.used, { note: budget ? `${Math.round((m.used / budget) * 100)}% of the budget` : '' }),
        ...(budget ? [cell(m.used > budget ? 'Over' : 'Left of the budget', Math.abs(budget - m.used), { bad: m.used > budget })] : [])]),
    ]) + (rows.length ? `<h2 class="fin-sub">By category</h2><div class="fin-cats">${rows.map((r) => `<button type="button" data-go-category="${esc(r.category)}"><span class="fin-went-name">${esc(nameOf(r))}</span>${useBar(r, gone) || '<span class="muted small">No budget</span>'}
        <span class="fin-cat-of"><strong>${whole(r.spent)}</strong>${r.budget ? ` <span class="muted">of ${whole(r.budget)}</span>` : ''}</span>
        <span class="fin-pill ${r.left === null ? '' : r.left < 0 ? 'is-over' : 'is-ok'}">${r.left === null ? '' : r.left < 0 ? `${whole(-r.left)} over` : `${whole(r.left)} left`}</span></button>`).join('')}</div>
      <p class="hint">The paler part is approved and not ordered yet.${gone > 0 && gone < 1 ? ' The mark is today: a bar past it is spending faster than the season is going.' : ''}</p>` : '');
  };

  const draw = () => {
    box.innerHTML = `<section class="card fin-flow">
      <div class="segmented" role="group" aria-label="Show">${[['flow', 'Money in and out'], ['budget', 'Spent vs budget']].map(([k, l]) => `<button type="button" data-show="${k}" aria-pressed="${show === k}">${l}</button>`).join('')}</div>
      <p class="fin-say">${show === 'budget' ? budgetLine() : cashLine()}</p>
      ${show === 'budget' ? versus() : flow()}</section>`;
  };
  draw();
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.show) {
      show = b.dataset.show;
      try { localStorage.setItem(KEY, show); } catch { /* private window: it just isn't remembered */ }
      draw();
      box.querySelector(`[data-show="${show}"]`).focus();
    } else if (b.dataset.month !== undefined) {
      const was = picked;
      picked = b.dataset.month === picked ? '' : b.dataset.month;
      draw();
      box.querySelector(`.fin-month[data-month="${picked || was}"]`)?.focus();
    } else if (b.dataset.when) s.openPurchases({ status: '@spent', when: b.dataset.when });
    else if (b.dataset.goStatus) s.openPurchases({ status: b.dataset.goStatus });
    else if (b.dataset.goCategory) s.openPurchases({ status: '@spent', category: b.dataset.goCategory });
    else if (b.dataset.goTab) s.openTab(b.dataset.goTab);
  });
}
