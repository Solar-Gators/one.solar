/**
 * Finances → Cash flow: one season, month by month, two ways. Money in and out: what came in and went out, and from where
 * to where. Spent vs budget: how much of the budget is used by the end of each month, and each category against its own.
 * Pick a month for its numbers. Categories and spending open the purchases behind them, sources open Funding. Another season: the picker on top of the page.
 * The sums are in js/financeMath.js.
 */
import { esc, fmtMoney } from '../ui.js';
import { SPENT } from '../ledger.js';
import { budgetTree, moneyIn, moneyBands, seasonGone, seasonMonths, monthIn } from '../financeMath.js';
import { whole, plural, showSubs, subsSwitch, useBar, niceTop, shortMoney, monthName } from './financeOverview.js';

const KEY = 'onesolar.finances.cashflow';
const readShow = () => {
  try {
    return localStorage.getItem(KEY) === 'budget' ? 'budget' : 'flow';
  } catch {
    return 'flow';
  }
};
let show = readShow();
let picked = '';        // a month; none: the whole season. Kept while you look at its purchases
let everything = false;  // the bands show every category, not just the biggest
const nameOf = (r) => (r.category === '(no category)' ? 'No category' : r.category);

export function drawCashFlow(box, s) {
  const { funding, table, season } = s;
  const { budget, spent, pipeline, left } = table.total;
  const ins = moneyIn({ funds: s.funds, payments: s.payments, board: s.sponsors.loose });
  const { months, none } = seasonMonths({ season, lines: s.lines, ins, due: s.due, today: s.today });
  if (!months.some((m) => m.key === picked)) picked = '';
  const tree = budgetTree(table.rows);
  const hasSubs = table.rows.some((r) => r.depth && (r.budget || r.spent || r.pipeline));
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
    return `<div class="fin-row fin-strip"><strong>${m ? monthName(m.key) : `All of ${esc(season)}`}</strong>${m ? '<button type="button" class="link-btn" data-month="">Show the whole season</button>' : months.length ? '<span class="muted small">Pick a month for its numbers</span>' : ''}</div>${cells(m ? one(m) : season12)}${see(m)}`;
  };
  /** The purchases behind the numbers, one click away. */
  const see = (m) => {
    const n = s.lines.filter((l) => SPENT.has(l.status) && (!m || monthIn(season, l.date) === m.key)).length;
    return n ? `<p class="fin-see"><button type="button" class="btn btn-sm" ${m ? `data-when="${m.key}"` : 'data-go-status="@spent"'}>See ${m ? `${monthName(m.key).split(' ')[0]}'s` : n === 1 ? 'the' : 'all'} ${plural(n, 'purchase')} →</button></p>` : '';
  };
  const outOf = (m) => (m.out ? `data-when="${m.key}"` : '');

  const flowChart = () => {
    const up = niceTop(Math.max(...months.map((m) => m.in + m.inAhead), 0));
    const down = niceTop(Math.max(...months.map((m) => m.out), 0));
    const share = (up / (up + down)) * 100;
    const undated = [none.in ? `${whole(none.in)} in` : '', none.out ? `${whole(none.out)} out` : ''].filter(Boolean).join(' and ');
    return chart((m) => `${whole(m.in)} in, ${whole(m.out)} out${m.inAhead ? `, ${whole(m.inAhead)} expected` : ''}`,
      (m) => `<span class="fin-plot"><span class="fin-up" style="height:${share}%"><i class="is-money" style="${size(m.in, up)}"></i><i class="is-money is-next" style="${size(m.inAhead, up)}"></i>${amount(m.in + m.inAhead)}</span><span class="fin-down" style="height:${100 - share}%"><i class="is-out" style="${size(m.out, down)}"></i>${amount(m.out)}</span></span>`,
      `<span class="is-money">In</span>${months.some((m) => m.inAhead) ? '<span class="is-next">Expected</span>' : ''}<span class="is-out">Out</span>${undated ? `<span>${undated} ${none.in && none.out ? 'have' : 'has'} no date, so not in a month</span>` : ''}${none.out ? '<button type="button" class="link-btn" data-when="none">See the purchases without a date</button>' : ''}${none.in && s.canEdit ? '<button type="button" class="link-btn" data-go-tab="funding">Add the dates in Funding</button>' : ''}`);
  };
  const budgetChart = () => {
    const top = niceTop(Math.max(budget, ...months.map((m) => m.used || 0)));
    return chart((m) => (m.used === null ? 'still to come' : `${whole(m.used)} spent by the end of it${budget ? ` of ${whole(budget)}` : ''}`),
      (m) => `<span class="fin-plot is-budget">${budget ? `<b style="${size(budget, top)}"></b>` : ''}<span class="fin-up${budget && m.used > budget ? ' is-over' : ''}" style="height:100%"><i class="is-out" style="${size(m.used || 0, top)}"></i>${m.used === null ? '' : `<em>${budget ? `${Math.round((m.used / budget) * 100)}%` : shortMoney(m.used)}</em>`}</span></span>`,
      `<span class="is-out">Spent by the end of the month</span>${budget ? '<span class="is-budget">The season\'s budget</span>' : ''}${none.out ? `<span>${whole(none.out)} has no date, so not in a month</span><button type="button" class="link-btn" data-when="none">See them</button>` : ''}`);
  };

  const flow = () => {
    const coming = total(s.due);
    return flowChart() + strip([
      cell('In', funding.received, { note: coming ? `${whole(coming)} still to come` : '', attrs: 'data-go-tab="funding"' }),
      cell('Out', spent, { note: pipeline ? `${whole(pipeline)} more approved` : '', attrs: 'data-go-status="@spent"' }),
      cell('Left', funding.onHand, { bad: funding.onHand < 0, note: 'In minus out' }),
    ], (m) => [
      cell('In', m.in, { note: m.inAhead ? `${whole(m.inAhead)} more expected` : '', attrs: m.in || m.inAhead ? 'data-go-tab="funding"' : '' }),
      cell('Out', m.out, { attrs: outOf(m) }),
      cell('Difference', m.in - m.out),
      ...(m.cash === null ? [] : [cell('Left at the end', m.cash, { bad: m.cash < 0 && !none.in, note: none.in ? `Without the ${whole(none.in)} that has no date` : 'Since August' })]),
    ]) + bands();
  };
  const bands = () => {
    const went = table.rows.filter((r) => !r.depth && r.spent > 0).map((r) => ({ name: nameOf(r), amount: r.spent }));
    const { from, to, total: all } = moneyBands(ins, went, everything ? 99 : 6);
    // what a band opens: a category its purchases, a source its card in Funding, "Everything else" the rest of them
    const goes = (x, isLeft) => (x.extra ? '' : x.rest ? 'data-all="1"' : isLeft ? `data-source="${esc(x.name)}"` : `data-go-category="${esc(x.name === 'No category' ? '(no category)' : x.name)}"`);
    const says = (x, isLeft) => `${x.name}, ${whole(x.amount)}: ${x.rest ? 'show each' : isLeft ? 'see it in Funding' : 'see its purchases'}`;
    if (!from.length || !to.length) return '';
    const W = 1000;
    const thick = 210;
    const LINE = 17;   // names keep a line's distance
    const subs = hasSubs && showSubs();
    // what a category splits into, the biggest first; what's bought on the category itself has no band of its own
    const kidsOf = (x) => (subs && !x.extra && !x.rest ? (tree.find((r) => nameOf(r) === x.name)?.kids || []).filter((k) => k.spent > 0).sort((a, b) => b.spent - a.spent) : []);
    const red = (x) => x.extra && x.name === 'Not covered yet';
    const band = (x0, y0, x1, y1, t) => { const h = (x0 + x1) / 2; return `M${x0} ${y0}C${h} ${y0} ${h} ${y1} ${x1} ${y1}V${y1 + t}C${h} ${y1 + t} ${h} ${y0 + t} ${x0} ${y0 + t}Z`; };
    const thickOf = (amount) => (amount / all) * thick;
    const link = (attrs, title, inside) => (attrs ? `<a href="#/finances" ${attrs} aria-label="${esc(title)}"><title>${esc(title)}</title>${inside}</a>` : inside);
    const label = (x, y, name, amount, end) => `<text x="${x}" y="${y}" text-anchor="${end ? 'end' : 'start'}"><tspan class="is-name">${esc(name.length > 26 ? `${name.slice(0, 25)}…` : name)}</tspan><tspan dx="7" class="is-sum">${whole(amount)}</tspan></text>`;
    const tallKids = (kids) => kids.reduce((t, k) => t + Math.max(LINE, thickOf(k.spent)), 0);
    const slots = (list, split) => list.map((x) => { const kids = split ? kidsOf(x) : []; return { x, kids, t: thickOf(x.amount), h: Math.max(thickOf(x.amount), tallKids(kids), split && subs ? LINE : 0) }; });
    const [ins1, outs] = [slots(from, false), slots(to, true)];
    const tall = (list) => list.reduce((t, r) => t + r.h, 0);
    const H = Math.max(tall(ins1) + 13 * (ins1.length - 1), tall(outs) + 13 * (outs.length - 1)) + 24;
    const mid = (H - thick) / 2;
    const [L, M, R, E] = subs ? [250, 420, 600, 790] : [270, 490, 720, 0];   // sources, the middle, categories, subcategories
    const side = (list, isLeft) => {
      const gap = list.length > 1 ? (H - 16 - tall(list)) / (list.length - 1) : 0;
      let top = list.length > 1 ? 8 : (H - tall(list)) / 2;
      let at = mid;
      let last = -99;
      return list.map(({ x, kids, t, h }) => {
        const a = top + (h - t) / 2;
        const tone = red(x) ? 'is-bad' : isLeft || x.extra ? 'is-money' : 'is-out';
        last = Math.max(last + LINE, a + t / 2 + 4);
        const d = isLeft ? band(L, a, M, at, t) : band(M + 6, at, R, a, t);
        const picture = `<path class="${tone}" d="${d}"/><rect class="${tone}" x="${isLeft ? L - 6 : R}" y="${a}" width="6" height="${Math.max(1, t)}"/><rect class="is-hit" x="${isLeft ? 0 : R}" y="${last - 13}" width="${isLeft ? L : 190}" height="18"/>${isLeft ? label(L - 14, last, x.name, x.amount, true) : label(R + 14, last, x.name, x.amount)}`;
        // subcategories: on from the category, each with a line of its own
        let from1 = a;
        let below = top + (h - tallKids(kids)) / 2;
        const more = kids.map((k) => {
          const kt = thickOf(k.spent);
          const slot = below + (Math.max(LINE, kt) - kt) / 2;
          below += Math.max(LINE, kt);
          const piece = link(`data-go-category="${esc(k.category)}"`, `${k.category}, ${whole(k.spent)}: see its purchases`, `<rect class="is-hit" x="${E}" y="${slot + kt / 2 - 9}" width="${W - E}" height="18"/><path class="is-out" d="${band(R + 6, from1, E, slot, kt)}"/><rect class="is-out" x="${E}" y="${slot}" width="6" height="${Math.max(1, kt)}"/>${label(E + 14, slot + kt / 2 + 4, k.category, k.spent)}`);
          from1 += kt;
          return piece;
        }).join('');
        top += h + gap;
        at += t;
        return more + link(goes(x, isLeft), says(x, isLeft), picture);   // its name on top of the bands that go on from it
      }).join('');
    };
    // the picture on a computer; the same as two lists on phones
    const list = (rows, isLeft) => `<ul${!isLeft && rows.some((x) => kidsOf(x).length) ? ' class="has-subs"' : ''}>${rows.flatMap((x) => [x, ...(isLeft ? [] : kidsOf(x).map((k) => ({ name: k.category, amount: k.spent, sub: true })))]).map((x) => `<li${x.sub ? ' class="is-sub"' : ''}>${goes(x, isLeft) ? `<button type="button" class="link-btn" ${goes(x, isLeft)}>${esc(x.name)}</button>` : `<span>${esc(x.name)}</span>`}<strong class="${red(x) ? 'is-bad' : ''}">${whole(x.amount)}</strong></li>`).join('')}</ul>`;
    return `<div class="fin-row fin-sub"><h2>Where it came from, and where it went</h2>${hasSubs ? subsSwitch() : ''}${everything ? '<button type="button" class="link-btn" data-all="">Show only the biggest</button>' : '<span class="muted small">Click one to see what\'s in it</span>'}</div>
      <svg class="fin-bands" viewBox="0 0 ${W} ${H}" role="group" aria-label="Where the money came from, and where it went">${side(ins1, true)}${side(outs, false)}<rect class="is-mid" x="${M}" y="${mid}" width="6" height="${thick}"/></svg>
      <div class="fin-bands-list"><div><h3>Came from</h3>${list(from, true)}</div><div><h3>Went to</h3>${list(to, false)}</div></div>`;
  };

  const versus = () => {
    const gone = seasonGone(season, s.today);
    const rows = table.rows.filter((r) => (!r.depth || showSubs()) && (r.budget || r.spent || r.pipeline));
    return budgetChart() + strip([
      cell('Budget', budget, { attrs: 'data-go-tab="budget"' }),
      cell('Spent', spent, { note: pipeline ? `${whole(pipeline)} more approved` : '', attrs: 'data-go-status="@spent"' }),
      cell(left < 0 ? 'Over' : 'Left', Math.abs(left), { bad: left < 0, note: 'Counting what\'s approved' }),
    ], (m) => [
      cell('Spent that month', m.out, { attrs: outOf(m) }),
      ...(m.used === null ? [] : [cell('Spent since August', m.used, { note: budget ? `${Math.round((m.used / budget) * 100)}% of the budget` : '' }),
        ...(budget ? [cell(m.used > budget ? 'Over' : 'Left of the budget', Math.abs(budget - m.used), { bad: m.used > budget })] : [])]),
    ]) + (rows.length ? `<div class="fin-row fin-sub"><h2>By category</h2>${hasSubs ? subsSwitch() : ''}</div><div class="fin-cats${rows.some((r) => r.depth) ? ' has-subs' : ''}">${rows.map((r) => `<button type="button" data-go-category="${esc(r.category)}"${r.depth ? ` class="is-sub" style="--depth:${r.depth}"` : ''}><span class="fin-went-name">${esc(nameOf(r))}</span>${useBar(r, gone) || '<span class="muted small">No budget</span>'}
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
  box.addEventListener('change', (e) => {
    if (!e.target.matches('[data-subs]')) return;
    showSubs(e.target.checked);
    draw();
    box.querySelector('[data-subs]').focus();
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button, a[href]');
    if (!b) return;
    e.preventDefault();
    if (b.dataset.all !== undefined) {
      everything = !!b.dataset.all;
      draw();
    } else if (b.dataset.source !== undefined) {
      const name = b.dataset.source;
      Promise.resolve(s.openTab('funding')).then(() => {
        const card = [...document.querySelectorAll('.fund-card')].find((x) => x.getAttribute('aria-label') === name);
        card?.classList.add('is-picked');
        card?.scrollIntoView({ block: 'center' });
      });
    } else if (b.dataset.show) {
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
