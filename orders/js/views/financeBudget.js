/**
 * Finances → Budget: what's left, as a pie beside its numbers. Six categories have a color of their own (financeColors.js), the rest
 * share gray; "Everything else" opens those. Pick a slice or a line for that category's own page (financeCategory.js).
 * "Show subcategories" adds an outer ring, and lines under each category. "Edit budgets" is the table for changing them.
 */
import { esc, fmtMoney } from '../ui.js';
import { near } from '../workflow.js';
import { budgetRows, seasonGone } from '../financeMath.js';
import { NO_CATEGORY } from '../ledger.js';
import { at } from './financeState.js';
import { ring, share, percent } from './pie.js';
import { whole, useBar, showSubs, subsSwitch } from './financeParts.js';
import { figures } from '../../../shared/look.js';
import { movesBox, bindMoves } from './financeMoney.js';

const KEY = 'onesolar.finances.pie';
const readBy = () => {
  try {
    return localStorage.getItem(KEY) === 'spent' ? 'spent' : 'budget';
  } catch {
    return 'budget';
  }
};
let by = readBy();

const nameOf = (r) => (r.category === NO_CATEGORY ? 'No category' : r.category);
/** "$3,076 left", green, amber when it's nearly out, red when it's over. '' without a budget. */
export const leftPill = (r, over = false) => (r.left === null ? '<span class="muted small">No budget</span>'
  : `<span class="fin-pill ${r.left < 0 ? 'is-over' : !over && r.budget > 0 && (r.spent + r.pipeline) / r.budget >= near() ? 'is-near' : 'is-ok'}" title="${esc(fmtMoney(r.left))}">${r.left < 0 ? `${whole(-r.left)} over` : `${whole(r.left)} ${over ? 'not used' : 'left'}`}</span>`);
/** What the marks on the bars mean. */
export const barHint = (gone) => `${gone > 0 && gone < 1 ? `The mark on each bar is today: ${Math.round(gone * 100)}% of the season is gone. ` : ''}The paler part is approved and not ordered yet.`;

export function drawBudget(box, s) {
  let rest = false;   // showing only "Everything else"
  const { total } = s.table;
  const gone = seasonGone(s.season, s.today);
  const value = (r) => Math.max(0, by === 'spent' ? r.spent : r.share);
  const rows = budgetRows(s.table.rows);
  const hasSubs = rows.some((r) => r.kids.length);
  const others = rows.filter((r) => !r.tone);
  const GRAYS = [0, '0b', '0c'];   // inside "Everything else": still no color, as everywhere else, only told apart
  const none = !Object.keys(s.budgets.amounts || {}).length;

  // the whole budget is in the middle of the ring; when that shows something else, it's said here
  const head = (ringSaysBudget) => `<div class="fin-row fin-top"><div>${figures(total.budget ? [
    { lead: true, label: total.left < 0 ? 'Over the budget' : s.over ? 'Not used' : 'Left to spend', value: whole(Math.abs(total.left)), title: fmtMoney(total.left), bad: total.left < 0, barHtml: useBar(total, gone), note: ringSaysBudget ? '' : `of ${whole(total.budget)}` },
    { label: 'Spent', value: whole(total.spent), title: fmtMoney(total.spent), note: `${percent(share(total.spent, total.budget))} of the budget` },
    total.pipeline && { label: 'Approved, not ordered', value: whole(total.pipeline), title: fmtMoney(total.pipeline) },
  ] : [
    { lead: true, label: 'Spent', value: whole(total.spent), title: fmtMoney(total.spent), note: s.thisSeason ? 'No budgets are set for this season yet' : `No budgets were kept for ${s.season}` },
    total.pipeline && { label: 'Approved, not ordered', value: whole(total.pipeline), title: fmtMoney(total.pipeline) },
  ])}</div>
    <div class="card-actions">${s.years ? `<button type="button" class="btn" data-compare>Compare with ${esc(s.seasons.find((x) => x < s.season) || s.lastSeason)}</button>` : ''}${s.canBudget ? `<button type="button" class="btn" data-edit-budgets>${none ? 'Set budgets' : 'Edit budgets'}</button>` : ''}</div></div>`;

  /** A category's part of the outer ring, split into its sub-categories. What isn't in any of them stays empty. */
  const split = (r, from, to, tone) => {
    const kids = r.kids.filter((k) => value(k) > 0);
    const whole1 = Math.max(value(r), kids.reduce((t, k) => t + value(k), 0));
    let at = from;
    return kids.map((k) => {
      const next = at + (value(k) / whole1) * (to - from);
      const d = ring(at, next, 98, 78);
      at = next;
      return `<path d="${d}" class="pie-${k.tone || tone} is-sub" data-slice="${esc(k.category)}"></path>`;
    }).join('');
  };
  /** Everything under a category, for the list: [{ row, depth }]. */
  const under = (r, depth = 1) => r.kids.filter((k) => k.share || k.spent || k.pipeline).flatMap((k) => [{ r: k, depth }, ...under(k, depth + 1)]);

  const draw = () => {
    const shown = rest ? others : rows;
    const sum = shown.reduce((t, r) => t + value(r), 0);
    const all = rows.reduce((t, r) => t + value(r), 0);   // percentages are of the whole, also inside "Everything else"
    const parts = shown.map((r) => ({ key: r.category, name: nameOf(r), value: value(r), tone: rest ? GRAYS[others.indexOf(r) % 3] : r.tone }));
    const slices = parts.filter((p) => (rest || p.tone) && p.value > 0);
    const left = sum - slices.reduce((t, p) => t + p.value, 0);
    if (left > 0.004) slices.push({ key: '', name: 'Everything else', value: left, tone: 0 });
    const subs = hasSubs && showSubs();
    let from = 0;
    const paths = slices.map((p) => {
      const to = from + p.value / sum;
      const d = subs ? ring(from, to, 76, 48) : ring(from, to);
      const outer = subs && p.key ? split(shown.find((r) => r.category === p.key), from, to, p.tone) : '';
      from = to;
      return `<path d="${d}" class="pie-${p.tone}" data-slice="${esc(p.key)}"></path>${outer}`;
    }).join('');
    const items = parts.flatMap((p, i) => [{ ...p, r: shown[i], depth: 0 }, ...(subs ? under(shown[i]).map(({ r, depth }) => ({ key: r.category, name: r.category, value: value(r), tone: r.tone || p.tone, r, depth })) : [])]);
    const link = (p) => `<a href="${at(`budget/${encodeURIComponent(p.key)}`)}" data-go-category="${esc(p.key)}">${esc(p.name)}</a>`;
    const num = (v, cls = '') => `<td class="num ${cls}" title="${esc(fmtMoney(v || 0))}">${v ? whole(v) : ''}</td>`;
    box.innerHTML = `<section class="card fin-pie">${head(sum > 0 && by === 'budget' && !rest)}
      ${items.length ? `<div class="fin-row fin-pie-bar"><div class="segmented" role="group" aria-label="Pie of">${[['budget', 'Budget'], ['spent', 'Spent']].map(([k, l]) => `<button type="button" data-pie-by="${k}" aria-pressed="${by === k}">${l}</button>`).join('')}</div>
        ${hasSubs ? subsSwitch() : ''}
        ${rest ? '<button type="button" class="link-btn" data-pie-rest="">← All categories</button>' : '<span class="muted small fin-pie-hint">Click one for its budget and purchases</span>'}</div>
      <div class="fin-pie-split">
        ${sum > 0 ? `<div class="fin-pie-ring"><svg viewBox="0 0 200 200" aria-hidden="true">${paths}</svg><p class="fin-pie-mid"><span class="muted small" data-mid-name></span><strong data-mid-sum></strong><span class="muted small" data-mid-note></span></p></div>`
          : `<p class="muted fin-none">${by === 'spent' ? 'Nothing is bought yet this season.' : 'No budgets to draw.'}</p>`}
        <table class="fin-budgets${items.some((p) => p.depth) ? ' has-subs' : ''}"><thead><tr><th>Category</th><th><span class="sr-only">Used</span></th><th class="num">Budget</th><th class="num">Spent</th><th class="num">Approved</th><th class="num">${s.over ? 'At the end' : 'Left'}</th></tr></thead>
          <tbody>${items.map((p) => `<tr data-item="${esc(p.key)}" class="pie-${p.tone}${p.depth ? ' is-sub' : ''}" style="--depth:${p.depth}"><td class="fb-name"><i aria-hidden="true"></i>${link(p)}</td><td class="fb-bar">${useBar(p.r, gone)}</td>
            ${num(p.r.budget)}${num(p.r.spent, 'fb-spent')}${num(p.r.pipeline, 'muted fb-next')}<td class="num fb-left">${leftPill(p.r, s.over)}</td></tr>`).join('')}</tbody></table>
      </div>` : `<p class="muted fin-none">${s.thisSeason ? 'Nothing is bought yet this season.' : `Nothing was bought in ${esc(s.season)}.`}</p>`}</section>
      ${items.length ? `<p class="hint">${!s.thisSeason && (s.closing || s.filed) ? 'The names and amounts are the ones the season ended with. ' : ''}${barHint(gone)}</p>` : ''}
      ${s.schema >= 58 && !s.canBudget && !s.over ? movesBox() : ''}`;
    bindMoves(box);
    if (!(sum > 0)) return;
    const mid = (p) => {
      box.querySelector('[data-mid-name]').textContent = p ? p.name : rest ? 'Everything else' : by === 'spent' ? 'Spent' : 'Budget';
      box.querySelector('[data-mid-sum]').textContent = p ? percent(share(p.value, all)) : whole(sum);   // (its amount is in its row)
      box.querySelector('[data-mid-note]').textContent = p ? `of what's ${by === 'spent' ? 'spent' : 'budgeted'}` : '';
      box.querySelector('.fin-pie').classList.toggle('is-hover', !!p);
      box.querySelectorAll('[data-slice]').forEach((x) => x.classList.toggle('is-on', !!p && x.dataset.slice === (box.querySelector(`[data-slice="${CSS.escape(p.key)}"]`) ? p.key : '')));
      box.querySelectorAll('[data-item]').forEach((x) => x.classList.toggle('is-on', !!p && x.dataset.item === p.key));
    };
    mid(null);
    // pointing at a slice or a line says what it is, in the middle of the ring
    const about = (e) => {
      const x = e.target.closest?.('[data-slice], [data-item]');
      mid(!x ? null : x.dataset.slice === '' ? slices.at(-1) : items.find((p) => p.key === (x.dataset.slice ?? x.dataset.item)));
    };
    const area = box.querySelector('.fin-pie-split');
    area.addEventListener('pointerover', about);
    area.addEventListener('pointerleave', () => mid(null));
    area.addEventListener('focusin', about);
  };
  draw();
  box.onchange = (e) => {
    if (!e.target.matches('[data-subs]')) return;
    showSubs(e.target.checked);
    draw();
    box.querySelector('[data-subs]').focus();
  };
  box.onclick = (e) => {
    if (e.target.closest('a')) return;   // a category's name is a link: finances.js opens it
    const x = e.target.closest('[data-edit-budgets], [data-compare], [data-pie-by], [data-pie-rest], [data-slice], [data-item]');
    if (!x) return;
    if (x.hasAttribute('data-compare')) return s.go({ tab: 'budget', compare: true });
    if (x.hasAttribute('data-edit-budgets')) return s.go({ tab: 'budget', edit: true });
    if (x.dataset.pieBy) {
      by = x.dataset.pieBy;
      try { localStorage.setItem(KEY, by); } catch { /* private window: it just isn't remembered */ }
      draw();
      return box.querySelector(`[data-pie-by="${by}"]`).focus();
    }
    if (x.dataset.pieRest === '') return ((rest = false), draw());
    if (x.dataset.slice === '') return ((rest = !rest), draw());
    s.openCategory(x.dataset.slice || x.dataset.item);
  };
}
