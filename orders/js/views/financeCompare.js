/**
 * Finances → Budget → "Compare": a season next to an earlier one, a line for each category: what was spent by the same day, all of
 * that season, and both budgets. Categories renamed since are matched, new and dropped ones say so. #/finances/compare, or with
 * the other season, #/finances/compare/2025-2026. The sums are compareSeasons() in js/seasonMath.js.
 */
import { api } from '../api.js';
import { esc, fmtMoney, fmtDate } from '../ui.js';
import { NO_CATEGORY } from '../ledger.js';
import { moneyIn } from '../financeMath.js';
import { compareSeasons, hasNumbers, sameDay } from '../seasonMath.js';
import { at } from './financeState.js';
import { whole, plural } from './financeParts.js';
import { loadSeason } from './financeSeason.js';
import { figures } from '../../../shared/look.js';
import { loadError } from '../tryAgain.js';

const dayName = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

export async function drawCompare(box, s) {
  const { season, over } = s;
  const others = s.seasons.filter((x) => x < season);
  const other = s.view.with || others[0] || s.lastSeason;
  const picker = others.length > 1 ? `<label class="fc-with">Compare with <select data-with aria-label="Compare with">${others.map((x) => `<option${x === other ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : '';
  const acts = `<div class="card-actions">${picker}<a class="btn" href="${at('budget')}" data-tab="budget">← Pie and numbers</a></div>`;
  const top = (inside) => `<div class="fin-row fin-top"><div>${inside}</div>${acts}</div>`;
  const pickOther = (e) => e.target.matches('[data-with]') && s.go({ tab: 'budget', compare: true, with: e.target.value });
  box.addEventListener('change', pickOther);
  box.innerHTML = `<section class="card fin-compare">${top(figures([{ lead: true, label: 'Spent', value: whole(s.table.total.spent) }]))}<p class="muted" role="status">Adding up ${esc(other)}…</p></section>`;
  let then;
  let renames;
  let payments;
  try {
    [then, renames, payments] = await Promise.all([other ? loadSeason(s.config, other) : null, s.schema >= 138 ? api.categoryRenames() : [], s.payments]);
  } catch (err) {
    box.querySelector('[role="status"]').outerHTML = loadError(err, other || 'that season');
    return;
  }
  if (!box.isConnected) return;
  const card = box.querySelector('.fin-compare');
  const empty = !then || !hasNumbers(then);
  if (empty || !hasNumbers(s)) {
    card.innerHTML = `${top('<strong class="fin-big">Nothing to compare yet</strong>')}<p class="fin-none" data-nothing>${empty
      ? `There are no purchases or budgets from ${esc(other || 'an earlier season')} here, so there's nothing to put next to ${esc(season)}. ${over ? '' : 'Once this season ends, its numbers are kept, and the next season can be compared with it.'}`
      : `${esc(season)} has no purchases or budgets yet. Once it does, they show here next to ${esc(other)}'s.`}</p>`;
    return;
  }
  const c = compareSeasons({ now: s, then, renames, today: over ? null : s.today, known: s.categories });
  const [now, was] = [c.total.now, c.total.then];
  const by = c.day ? dayName(s.today) : '';
  const most = Math.max(1, ...c.rows.flatMap((r) => [r.now?.spent || 0, (c.day ? r.then?.byDay : r.then?.spent) || 0]));
  const bar = (v, cls) => `<i class="${cls}" style="width:${Math.max(0, Math.min(100, (v / most) * 100)).toFixed(1)}%"></i>`;
  const num = (v, label, cls = '') => `<td class="num ${cls}" data-label="${esc(label)}"${v === null || v === undefined ? '' : ` title="${esc(fmtMoney(v))}"`}>${v === null || v === undefined ? '<span class="muted">–</span>' : whole(v)}</td>`;
  const name = (r) => (r.category === NO_CATEGORY ? 'No category' : r.category);
  const said = (r) => (r.isNew ? `new in ${esc(season)}` : r.gone ? `not in ${esc(season)}` : r.was.length === 1 ? `called ${esc(r.was[0])} in ${esc(other)}` : r.was.length ? `was ${esc(list(r.was))} in ${esc(other)}` : '');
  const link = (r) => (r.gone ? `<a href="${at(`budget/${encodeURIComponent(r.category)}`, other)}">${esc(name(r))}</a>` : `<a href="${at(`budget/${encodeURIComponent(r.category)}`)}" data-go-category="${esc(r.category)}">${esc(name(r))}</a>`);
  // an earlier season's category under its own name, when it's one
  const there = (r) => (!r.then || r.was.length > 1 ? '' : at(`budget/${encodeURIComponent(r.was[0] || r.category)}`, other));
  const whole2 = (r, label) => (there(r) ? `<td class="num" data-label="${esc(label)}" title="${esc(fmtMoney(r.then.spent))}"><a href="${there(r)}">${whole(r.then.spent)}</a></td>` : num(r.then?.spent, label));
  const labels = c.day ? [`${season}, by ${by}`, `${other}, by ${by}`, `All of ${other}`] : [`Spent in ${season}`, '', `Spent in ${other}`];
  const cells = (n, t, r = null) => `${num(n?.spent ?? (r && !r.isNew ? 0 : null), labels[0], 'fc-now')}${c.day ? num(t?.byDay, labels[1], 'muted') : ''}${r ? whole2(r, labels[2]) : num(t?.spent, labels[2])}${num(n?.budget || null, `Budget ${season}`)}${num(t?.budget || null, `Budget ${other}`, 'muted')}`;
  const cash = (x, pays, upTo) => moneyIn({ funds: x.funds, payments: pays, board: x.sponsors.loose }).reduce((t, p) => t + (!upTo || (p.date && p.date <= upTo) ? p.amount : 0), 0);
  const cut = c.day ? sameDay(s.today, season, other) : '';
  const [inNow, inThen, inAll] = [cash(s, payments, ''), cut ? cash(then, payments, cut) : 0, cash(then, payments, '')];
  // the two totals: this season beside the other one, by the same day and in all
  const sumRow = (label, a, b, all) => `<tr data-sum="${label}"><th scope="row">${label}</th>${[a, ...(by ? [b] : []), all].map((v, i) => `<td class="num" title="${esc(fmtMoney(v))}">${i ? whole(v) : `<strong>${whole(v)}</strong>`}</td>`).join('')}</tr>`;
  card.innerHTML = `${top(`<table class="fc-sums"><thead><tr><td></td><th scope="col">${esc(season)}${by ? ', so far' : ''}</th>${by ? `<th scope="col">${esc(other)}, by ${by}</th>` : ''}<th scope="col">${by ? `All of ${esc(other)}` : esc(other)}</th></tr></thead>
      <tbody>${sumRow('Spent', now.spent, was.byDay, was.spent)}${inNow || inAll ? sumRow('Came in', inNow, inThen, inAll) : ''}</tbody></table>`)}
    <p class="fin-key muted small"><span class="is-out">${esc(season)}</span><span class="is-then">${esc(other)}</span></p>
    <table class="fc-table${c.day ? '' : ' is-whole'}"><thead>
      <tr><th rowspan="2">Category</th><th colspan="${c.day ? 3 : 2}" class="fc-over">${by ? `Spent by ${by}` : `Spent in ${esc(season)}`}</th><th class="num fc-over">${by ? `All of ${esc(other)}` : `Spent in ${esc(other)}`}</th><th colspan="2" class="fc-over">Budget</th></tr>
      <tr><th><span class="sr-only">Side by side</span></th><th class="num">${esc(season)}</th>${c.day ? `<th class="num">${esc(other)}</th>` : ''}<th class="num">Spent</th><th class="num">${esc(season)}</th><th class="num">${esc(other)}</th></tr></thead>
      <tbody>${c.rows.map((r) => `<tr data-item="${esc(r.category)}"><td class="fb-name">${link(r)}${said(r) ? ` <span class="muted small">${said(r)}</span>` : ''}</td><td class="fc-bars" aria-hidden="true">${bar(r.now?.spent || 0, 'is-now')}${bar((c.day ? r.then?.byDay : r.then?.spent) || 0, 'is-then')}</td>${cells(r.now, r.then, r)}</tr>`).join('')}
      <tr class="fc-total"><td><strong>Total</strong></td><td class="fc-bars"></td>${cells(now, was)}</tr></tbody></table>
    <p class="hint">${c.undated.count && c.day ? `${plural(c.undated.count, 'purchase')} from ${esc(other)} (${whole(c.undated.amount)}) ${c.undated.count === 1 ? 'has' : 'have'} no date, so ${c.undated.count === 1 ? 'it counts' : 'they count'} only in all of ${esc(other)}. ` : ''}Click a category for its purchases, or an amount under "${by ? `All of ${esc(other)}` : `Spent in ${esc(other)}`}" for the ones from then.</p>`;
}
