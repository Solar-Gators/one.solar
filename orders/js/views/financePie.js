/**
 * Finances → Budget → Pie chart: how the season's budget (or what's spent) splits between the top categories. The biggest
 * six get a colour of their own, the rest share grey; "Everything else" opens those. A slice or a row opens the
 * purchases behind it. "Show subcategories" adds an outer ring that splits each category. Every category is listed beside the chart, so nothing depends on telling colours apart.
 */
import { esc, fmtMoney } from '../ui.js';
import { budgetTree } from '../financeMath.js';
import { whole, showSubs, subsSwitch } from './financeOverview.js';

const KEY = 'onesolar.finances.pie';
const MOST = 6;
const readBy = () => {
  try {
    return localStorage.getItem(KEY) === 'spent' ? 'spent' : 'budget';
  } catch {
    return 'budget';
  }
};
let by = readBy();

const nameOf = (r) => (r.category === '(no category)' ? 'No category' : r.category);
const share = (v, all) => (all > 0 ? (v / all) * 100 : 0);
const percent = (v) => (v > 0 && v < 1 ? '<1%' : `${Math.round(v)}%`);

/** A ring segment from a to b (0 to 1, clockwise from the top). */
function ring(a, b, outer = 98, inner = 60) {
  const end = Math.min(b, a + 0.99999);   // a full circle needs two different ends
  const at = (t, r) => `${(100 + r * Math.sin(t * 2 * Math.PI)).toFixed(3)} ${(100 - r * Math.cos(t * 2 * Math.PI)).toFixed(3)}`;
  const big = end - a > 0.5 ? 1 : 0;
  return `M${at(a, outer)}A${outer} ${outer} 0 ${big} 1 ${at(end, outer)}L${at(end, inner)}A${inner} ${inner} 0 ${big} 0 ${at(a, inner)}Z`;
}

export function drawPie(box, s) {
  let rest = false;   // showing only "Everything else"
  const value = (r) => Math.max(0, by === 'spent' ? r.spent : r.share);
  // biggest budget first in both views, so a category keeps its colour when switching between Budget and Spent
  const rows = budgetTree(s.table.rows).filter((r) => r.share > 0 || r.spent > 0);
  const hasSubs = rows.some((r) => r.kids.length);
  const top = rows.slice(0, MOST);
  const others = rows.slice(MOST);

  /** A category's part of the outer ring, split into its sub-categories. What isn't in any of them stays empty. */
  const split = (r, from, to, tone) => {
    const kids = r.kids.filter((k) => value(k) > 0);
    const whole1 = Math.max(value(r), kids.reduce((t, k) => t + value(k), 0));
    let at = from;
    return kids.map((k) => {
      const next = at + (value(k) / whole1) * (to - from);
      const d = ring(at, next, 98, 78);
      at = next;
      return `<path d="${d}" class="pie-${tone} is-sub" data-slice="${esc(k.category)}"></path>`;
    }).join('');
  };
  /** Everything under a category, for the list: [{ row, depth }]. */
  const under = (r, depth = 1) => r.kids.filter((k) => k.share > 0 || k.spent > 0).flatMap((k) => [{ r: k, depth }, ...under(k, depth + 1)]);

  const draw = () => {
    const shown = rest ? others : rows;
    const total = shown.reduce((t, r) => t + value(r), 0);
    const all = rows.reduce((t, r) => t + value(r), 0);   // percentages are of the whole, also inside "Everything else"
    const parts = shown.map((r) => ({ key: r.category, name: nameOf(r), value: value(r), tone: rest ? others.indexOf(r) % MOST + 1 : top.indexOf(r) + 1 }));
    const slices = parts.filter((p) => p.tone && p.value > 0 && (!rest || others.length <= MOST || parts.indexOf(p) < MOST));
    const left = total - slices.reduce((t, p) => t + p.value, 0);
    if (left > 0.004) slices.push({ key: '', name: 'Everything else', value: left, tone: 0 });
    const subs = hasSubs && showSubs();
    let from = 0;
    const paths = slices.map((p) => {
      const to = from + p.value / total;
      const d = subs ? ring(from, to, 76, 48) : ring(from, to);
      const outer = subs && p.key ? split(shown.find((r) => r.category === p.key), from, to, p.tone) : '';
      from = to;
      return `<path d="${d}" class="pie-${p.tone}" data-slice="${esc(p.key)}"></path>${outer}`;
    }).join('');
    const items = parts.flatMap((p, i) => {
      const tone = slices.some((x) => x.key === p.key) ? p.tone : 0;
      return [{ ...p, tone, r: shown[i], depth: 0 }, ...(subs ? under(shown[i]).map(({ r, depth }) => ({ key: r.category, name: r.category, value: value(r), tone, r, depth })) : [])];
    });
    const word = by === 'spent' ? 'spent' : 'budgeted';
    box.innerHTML = `<section class="card fin-pie">
      <div class="fin-row"><div class="segmented" role="group" aria-label="Pie of">${[['budget', 'Budget'], ['spent', 'Spent']].map(([k, l]) => `<button type="button" data-pie-by="${k}" aria-pressed="${by === k}">${l}</button>`).join('')}</div>
        ${hasSubs ? subsSwitch() : ''}
        ${rest ? '<button type="button" class="link-btn" data-pie-rest="">← All categories</button>' : '<span class="muted small">Click a category for its purchases</span>'}</div>
      ${total > 0 ? `<div class="fin-pie-split">
        <div class="fin-pie-ring"><svg viewBox="0 0 200 200" aria-hidden="true">${paths}</svg><p class="fin-pie-mid"><span class="muted small" data-mid-name></span><strong data-mid-sum></strong><span class="muted small" data-mid-note></span></p></div>
        <div class="fin-pie-list${items.some((p) => p.depth) ? ' has-subs' : ''}">${items.map((p) => `<button type="button" data-go-category="${esc(p.key)}"${p.depth ? ` class="is-sub" style="--depth:${p.depth}"` : ''}><i class="pie-${p.tone}" aria-hidden="true"></i><span class="fin-went-name">${esc(p.name)}</span>
          <span class="muted small">${percent(share(p.value, all))}</span><strong title="${esc(fmtMoney(p.value))}">${whole(p.value)}</strong><span class="muted small fin-pie-of">${by === 'spent' ? (p.r.share ? `of ${whole(p.r.share)}` : 'no budget') : `${whole(p.r.spent)} spent`}</span></button>`).join('')}</div>
      </div>` : `<p class="muted fin-none">${by === 'spent' ? 'Nothing is bought yet this season.' : 'No budgets are set for this season.'}</p>`}</section>`;
    if (!(total > 0)) return;
    const mid = (p) => {
      box.querySelector('[data-mid-name]').textContent = p ? p.name : rest ? 'Everything else' : by === 'spent' ? 'Spent' : 'Budget';
      box.querySelector('[data-mid-sum]').textContent = whole(p ? p.value : total);
      box.querySelector('[data-mid-note]').textContent = p ? `${percent(share(p.value, all))} of what's ${word}` : '';
      box.querySelector('.fin-pie').classList.toggle('is-hover', !!p);
      box.querySelectorAll('[data-slice]').forEach((x) => x.classList.toggle('is-on', !!p && x.dataset.slice === (box.querySelector(`[data-slice="${CSS.escape(p.key)}"]`) ? p.key : '')));
      box.querySelectorAll('[data-go-category]').forEach((x) => x.classList.toggle('is-on', !!p && x.dataset.goCategory === p.key));
    };
    mid(null);
    // pointing at a slice or a row says what it is, in the middle of the ring
    const about = (e) => {
      const x = e.target.closest?.('[data-slice], [data-go-category]');
      mid(!x ? null : x.dataset.slice === '' ? slices.at(-1) : items.find((p) => p.key === (x.dataset.slice ?? x.dataset.goCategory)));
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
    const x = e.target.closest('[data-pie-by], [data-pie-rest], [data-slice], [data-go-category]');
    if (!x) return;
    if (x.dataset.pieBy) {
      by = x.dataset.pieBy;
      try { localStorage.setItem(KEY, by); } catch { /* private window: it just isn't remembered */ }
      draw();
      return box.querySelector(`[data-pie-by="${by}"]`).focus();
    }
    if (x.dataset.pieRest === '') return ((rest = false), draw());
    if (x.dataset.slice === '') return ((rest = !rest), draw());
    s.openPurchases({ category: x.dataset.slice || x.dataset.goCategory, status: by === 'spent' ? '@spent' : '' });
  };
}
