/**
 * Finances → Funding: what's still to come and whether it's enough, the picture of where the money comes from and goes
 * (financeFlow.js), then the money in and out month by month, and the season's notes. Pick a month for its numbers and where its money came from. "Edit funding" (for people who only look: "See
 * sources") is the table with a line for each source (financeSources.js). The sums are in js/financeMath.js.
 */
import { api } from '../api.js';
import { esc, fmtMoney, renderRichText } from '../ui.js';
import { SPENT } from '../ledger.js';
import { moneyIn, moneyFlow, seasonMonths, monthIn, fundingSays, sourceKey } from '../financeMath.js';
import { whole, plural, niceTop, shortMoney, monthName } from './financeParts.js';
import { drawFlow, sourceLink, sourceHref } from './financeFlow.js';
import { dateChip, companyName } from '../../../shared/look.js';
import { picturesReady } from '../textPictures.js';

let picked = '';   // a month; none: just the chart. Kept while you look at its purchases

export function drawMonths(box, s) {
  const { funding, season } = s;
  const says = fundingSays(s);
  const sourceRow = (key, html) => `<a href="${esc(sourceHref(key))}" data-go-source="${esc(key)}">${html}</a>`;
  const toSource = (name) => { const f = s.funds.find((x) => x.name === name); return sourceLink(f ? sourceKey(f, s.funds) : name, name); };
  const allIn = moneyIn({ funds: s.funds, payments: s.payments, board: s.sponsors.loose });
  // what came after the season ended has a column of its own
  const late = (x) => !!s.ended && x.date > s.ended;
  const [ins, after] = [allIn.filter((x) => !late(x)), allIn.filter(late)];
  const lines = s.lines.filter((l) => !s.over || !s.isAfter(l));
  const outAfter = s.lines.filter((l) => s.over && s.isAfter(l) && SPENT.has(l.status) && l.amount);
  const { months, none } = seasonMonths({ season, lines, ins, due: s.due, today: s.today });
  const sum = (list) => Math.round(list.reduce((t, x) => t + x.amount, 0) * 100) / 100;
  // money back counts as money in here, so the column goes the way the money went
  const back = outAfter.filter((l) => l.amount < 0);
  const tail = after.length || outAfter.length ? { in: sum(after) - sum(back), out: sum(outAfter.filter((l) => l.amount > 0)) } : null;
  if (!months.some((m) => m.key === picked)) picked = '';

  /** Nobody has to open the table to know what's missing: the late ones are named here. */
  const head = () => {
    const { toCome, expected, received, onHand, short, budget } = says;
    const big = toCome > 0 ? `${whole(toCome)} ${s.over ? 'never came in' : 'still to come'}` : `${whole(received)} is in`;
    const of = toCome > 0 ? `of ${whole(expected)}. ${whole(received)} is in.` : expected ? 'Nothing more is expected.' : 'No funding sources yet.';
    const cash = !received && !s.table.total.spent ? '' : onHand < 0 ? `<strong class="is-bad">${whole(-onHand)} more went out than came in.</strong>` : `<strong>${whole(onHand)} is still on hand.</strong>`;
    // the same end as the picture's whole season: what's already over its budget counts too
    const end = s.over ? null : moneyFlow({ funds: s.funds, table: s.table, board: s.sponsors, due: s.due, plan: true });
    const cover = !budget || !expected ? ''
      : s.over ? (short ? `It is ${whole(Math.abs(short))} ${short > 0 ? 'short of' : 'more than'} the budget.` : '')
        : end.gap ? `${toCome > 0 ? 'Even if all of it comes in, it is' : 'It is'} ${whole(end.gap)} short of what's planned.`
          : end.leftDue ? `With ${toCome > 0 ? 'all of it in and ' : ''}every budget spent, ${whole(end.leftDue)} is left over.` : '';
    // each late one: what came in (green), what didn't (striped), and how late. A donated part is never in this list
    const late = says.late.map((x) => {
      const f = s.funds.find((y) => y.name === x.source);
      const bar = `<span class="money-bar" role="img" aria-label="${esc(`${whole(x.got)} of ${whole(x.got + x.amount)} is in`)}" title="${esc(`${whole(x.got)} of ${whole(x.got + x.amount)} is in`)}">${x.got ? `<i class="is-in" style="flex-grow:${x.got}"></i>` : ''}<i class="is-soon" style="flex-grow:${x.amount}"></i></span>`;
      return `<li>${sourceRow(f ? sourceKey(f, s.funds) : x.source, `<strong>${companyName(x.source)}</strong>${bar}<span class="fin-late-sum"><strong>${whole(x.amount)}</strong> to come</span>${dateChip(x.date, { what: 'Expected', today: s.today })}`)}</li>`;
    }).join('');
    return `<div class="fin-row fin-top"><div><span class="fin-big" title="${esc(fmtMoney(toCome > 0 ? toCome : received))}">${big}</span> <span class="muted">${of}</span>
        ${cash || cover ? `<p class="fin-say">${cash} <span class="muted">${cover}</span></p>` : ''}
        ${late ? `<ul class="fin-late">${late}</ul>` : ''}${funding.inKind ? `<p class="muted small">Plus ${whole(funding.inKind)} in donated parts, which isn't money.</p>` : ''}</div>
      <button type="button" class="btn" data-sources>${s.canEdit ? (s.funds.length ? 'Edit funding' : 'Add funding') : 'See sources'}</button></div>`;
  };

  const size = (v, top) => `height:${Math.max(0, Math.min(100, (v / top) * 100)).toFixed(2)}%`;
  const amount = (v) => (v ? `<em>${shortMoney(v)}</em>` : '');
  const chart = () => {
    if (!months.length) return '<p class="muted fin-none">This season\'s name doesn\'t say its years, so it can\'t be drawn by month.</p>';
    if (!ins.length && !s.table.total.spent && !s.due.some((d) => d.date)) return '<p class="muted fin-none">No money in or out yet. Each month shows here once there is.</p>';
    const up = niceTop(Math.max(...months.map((m) => m.in + m.inAhead), tail?.in || 0, 0));
    const down = niceTop(Math.max(...months.map((m) => m.out), tail?.out || 0, 0));
    const share = (up / (up + down)) * 100;
    const undated = [none.in ? `${whole(none.in)} in` : '', none.out ? `${whole(none.out)} out` : ''].filter(Boolean).join(' and ');
    const now = monthIn(season, s.today);
    const plot = (m) => `<span class="fin-plot"><span class="fin-up" style="height:${share}%"><i class="is-money" style="${size(m.in, up)}"></i>${amount(m.in)}</span><span class="fin-down" style="height:${100 - share}%"><i class="is-out" style="${size(m.out, down)}"></i>${amount(m.out)}</span></span>`;
    return `<div class="fin-months${tail ? ' has-after' : ''}">${months.map((m) => `<button type="button" class="fin-month${m.key === picked ? ' is-on' : ''}${m.key === now && !s.over ? ' is-now' : ''}" data-month="${m.key}" aria-pressed="${m.key === picked}" aria-label="${esc(`${monthName(m.key)}: ${whole(m.in)} in, ${whole(m.out)} out${m.inAhead ? `, ${whole(m.inAhead)} expected` : ''}`)}">
        <span class="fin-plot"><span class="fin-up" style="height:${share}%"><i class="is-money" style="${size(m.in, up)}"></i><i class="is-money is-next" style="${size(m.inAhead, up)}"></i>${amount(m.in + m.inAhead)}</span><span class="fin-down" style="height:${100 - share}%"><i class="is-out" style="${size(m.out, down)}"></i>${amount(m.out)}</span></span><span class="fin-month-name">${monthName(m.key, 'short')}</span></button>`).join('')}${tail ? `<div class="fin-month is-after" role="img" aria-label="${esc(`After it ended: ${whole(tail.in)} in, ${whole(tail.out)} out`)}">${plot(tail)}<span class="fin-month-name">After</span></div>` : ''}</div>
      <p class="fin-key muted small"><span class="is-money">In</span>${months.some((m) => m.inAhead) ? '<span class="is-next">Expected</span>' : ''}<span class="is-out">Out</span>${undated ? `<span>${undated} ${none.in && none.out ? 'have' : 'has'} no date, so not in a month</span>` : ''}${none.out ? '<button type="button" class="link-btn" data-when="none">See the purchases without a date</button>' : ''}${picked ? '' : '<span>Pick a month for its numbers</span>'}</p>`;
  };

  const cell = (label, value, { bad = false, note = '', attrs = '' } = {}) => `<div data-stat="${esc(label)}"><span class="muted small">${label}</span>
    <strong class="${bad ? 'is-bad' : ''}" title="${esc(fmtMoney(value))}">${attrs ? `<button type="button" class="fin-num" ${attrs}>${whole(value)}</button>` : whole(value)}</strong>${note ? `<span class="muted small">${note}</span>` : ''}</div>`;
  /** The picked month's own numbers, where its money came from (or is expected from), and its purchases one click away. */
  const strip = () => {
    const m = months.find((x) => x.key === picked);
    if (!m) return '';
    const from = [...ins.filter((x) => monthIn(season, x.date) === m.key).map((x) => ({ ...x, says: '' })), ...s.due.filter((d) => d.date && !d.late && monthIn(season, d.date) === m.key).map((d) => ({ ...d, says: ' expected' }))];
    const bySource = [...new Set(from.map((x) => x.source + x.says))].map((k) => from.filter((x) => x.source + x.says === k)).map((list) => ({ ...list[0], amount: list.reduce((t, x) => t + x.amount, 0) }));
    const n = lines.filter((l) => SPENT.has(l.status) && monthIn(season, l.date) === m.key).length;
    return `<div class="fin-row fin-strip"><strong>${monthName(m.key)}</strong><button type="button" class="link-btn" data-month="">Close</button></div>
      <div class="fin-three">${[
    cell('In', m.in, { note: m.inAhead ? `${whole(m.inAhead)} more expected` : '' }),
    cell('Out', m.out, { attrs: m.out ? `data-when="${m.key}"` : '' }),
    cell('Difference', m.in - m.out),
    ...(m.cash === null ? [] : [cell('Left at the end', m.cash, { bad: m.cash < 0 && !none.in, note: none.in ? `Without the ${whole(none.in)} that has no date` : 'Since August' })])].join('')}</div>
      ${bySource.length ? `<p class="fin-from">From ${bySource.map((x) => `${toSource(x.source)} <strong>${whole(x.amount)}</strong>${x.says}`).join(', ')}</p>` : ''}
      ${n ? `<p class="fin-see"><button type="button" class="btn btn-sm" data-when="${m.key}">See ${monthName(m.key).split(' ')[0]}'s ${plural(n, 'purchase')} →</button></p>` : ''}`;
  };

  box.innerHTML = '<section class="card fin-flow"><div data-head></div><div data-bands></div></section><section class="card is-months"></section><section class="card fin-notes"><h2></h2><div></div></section>';
  box.querySelector('.fin-notes h2').textContent = s.over ? `Notes from ${season}` : 'Notes for this season';
  const flow = box.querySelector('.is-months');
  const draw = () => { flow.innerHTML = `<h2>Month by month</h2>${chart()}${strip()}`; };
  draw();
  box.querySelector('[data-head]').innerHTML = head();
  drawFlow(box.querySelector('[data-bands]'), s);
  box.querySelector('[data-sources]').addEventListener('click', () => s.go({ tab: 'funding', edit: true }));
  drawNotes(box.querySelector('.fin-notes > div'), s);
  flow.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.month !== undefined) {
      const was = picked;
      picked = b.dataset.month === picked ? '' : b.dataset.month;
      draw();
      flow.querySelector(`.fin-month[data-month="${picked || was}"]`)?.focus();
    } else if (b.dataset.when) s.openPurchases({ status: '@spent', when: b.dataset.when });
  });
}

function drawNotes(box, s) {
  const { canEdit, seasonInfo, season, showError } = s;
  box.innerHTML = canEdit
    ? `<textarea id="fin-notes" data-rich data-pictures="text" rows="4" aria-label="Notes for this season" placeholder="Plans and reminders for this season, e.g. $13,970 minimum for competition; could get $5,400 from ECE…">${esc(seasonInfo.notes || '')}</textarea>
       <p class="muted small" id="notes-status">Saves when you click away.</p>`
    : `<div class="rich rt-text">${seasonInfo.notes ? renderRichText(seasonInfo.notes, { pictures: 'text' }) : `<p class="muted">No notes${s.over ? '' : ' yet'}.</p>`}</div>`;
  const text = box.querySelector('#fin-notes');
  const save = async () => {
    // a picture still on its way: saved right after it
    if (!(await picturesReady(text))) return void (box.querySelector('#notes-status').textContent = 'Not saved yet: a picture didn\'t upload. Try again, or take it out.');
    try {
      seasonInfo.notes = text.value;   // first: the page may be drawn again meanwhile
      await api.saveFinanceSeason(season, { notes: text.value });
      box.querySelector('#notes-status').textContent = 'Saved.';
    } catch (err) {
      showError(err);
    }
  };
  text?.addEventListener('change', save);
  box.onclick = (e) => text && e.composedPath().some((n) => n.matches?.('[data-again]')) && setTimeout(save);
}
