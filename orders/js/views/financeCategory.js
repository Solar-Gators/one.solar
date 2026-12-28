/**
 * Finances → Budget → one category's own page: what's left, where its budget is (its subcategories, and the rest), and its
 * purchases, whose sum is what the budget counts. Its address can be shared: #/finances/budget/Mechanical.
 */
import { api } from '../api.js';
import { esc, fmtMoney, moreMenu, setFlash } from '../ui.js';
import { pageUrl } from '../appMode.js';
import { NO_CATEGORY, findCategory, linesIn, moneyOf, splitCategory } from '../ledger.js';
import { seasonGone } from '../financeMath.js';
import { settled } from '../seasonMath.js';
import { pickDialog } from '../pickDialog.js';
import { at, toAmount } from './financeState.js';
import { whole, useBar, plural } from './financeParts.js';
import { leftPill } from './financeBudget.js';
import { noteOf, saveNote, saveBudgets, withAmount, moveMoney } from './financeMoney.js';
import { moveCategory } from './financeEditBudgets.js';
import { purchaseHead, purchaseRow, rowClick } from './financePurchases.js';

export function drawCategory(box, s) {
  const { table, lines, view, canBudget, canEdit } = s;
  const real = view.page !== NO_CATEGORY;
  // one with only cancelled purchases, or none yet, has no line in the budget table: the same page, at zero
  const r = findCategory(table.rows, view.page) || { category: view.page, budget: null, spent: 0, pipeline: 0, left: null, parent: null, ownSpent: 0, ownPipeline: 0, allocated: null };
  const name = real ? r.category : 'No category';
  const gone = seasonGone(s.season, s.today);
  const mine = linesIn(lines, table.rows, r.category).sort((a, b) => !a.date - !b.date || b.sortDate.localeCompare(a.sortDate));
  const m = moneyOf(mine);
  const last = s.lastLines.length ? moneyOf(linesIn(s.lastLines, table.rows, r.category)).spent : null;
  const { kids, rest: part0 } = splitCategory(table.rows, r.category);
  const rest = s.over && part0 ? settled(part0) : part0;
  const note = real ? noteOf(r.category) : '';
  const tree = s.schema >= 58;

  const link = (c) => `<a href="${at(`budget/${encodeURIComponent(c)}`)}" data-go-category="${esc(c)}">${esc(c)}</a>`;
  const stat = (label, v, says = '') => `<div data-stat="${esc(label)}"><span class="muted small">${label}</span><strong title="${esc(fmtMoney(v))}">${whole(v)}</strong>${says ? `<span class="muted small">${says}</span>` : ''}</div>`;
  const num = (v, cls = '') => `<td class="num ${cls}" title="${esc(fmtMoney(v || 0))}">${v === null ? '' : whole(v)}</td>`;
  const part = (label, k, says = '') => `<tr data-part="${esc(k.category || '')}"><td class="fb-name">${label}${says ? `<span class="muted small">${says}</span>` : ''}</td><td class="fb-bar">${useBar(k, gone)}</td>${num(k.budget)}${num(k.spent, 'fb-spent')}${num(k.pipeline, 'muted fb-next')}<td class="num fb-left">${leftPill(k, s.over)}</td></tr>`;
  const acts = canBudget && real ? `<button type="button" class="btn btn-sm" data-edit-budget>${r.budget === null ? 'Set a budget' : 'Edit budget'}</button>
      ${tree && r.budget ? '<button type="button" class="btn btn-sm" data-move-money>Move money…</button>' : ''}
      ${moreMenu(['<button type="button" data-rename>Rename, or combine with another…</button>', '<button type="button" data-in-table>See it in the table of budgets</button>', '<button type="button" class="danger-link" data-delete>Delete…</button>'], `More for ${name}`)}`
    : !canEdit && real && s.thisSeason ? `<a class="btn btn-sm" href="${esc(pageUrl(`/new?budget=${encodeURIComponent(r.category)}`))}">New request for ${esc(name)}</a>` : '';
  const cols = ['name', 'category', 'status', 'receipt', 'date', 'cost', ...(canEdit && !s.over ? ['next'] : [])];
  box.innerHTML = `
    <section class="card fin-cat">
      <div class="fin-row fin-top"><div><h2>${esc(name)}</h2><span class="fin-big${r.left < 0 ? ' is-bad' : ''}" title="${esc(fmtMoney(r.left ?? m.total))}">${r.left === null ? `${whole(m.total)} used` : r.left < 0 ? `${whole(-r.left)} over` : `${whole(r.left)} ${s.over ? 'not used' : 'left'}`}</span>
        <span class="muted">${r.budget === null ? 'No budget of its own' : `of ${whole(r.budget)}`}${r.parent ? `, part of ${link(r.parent)}` : ''}</span></div>
        ${acts ? `<div class="card-actions">${acts}</div>` : ''}</div>
      ${useBar(r, gone)}
      <div class="fin-three">${stat('Spent', m.spent, m.onWay > 0 ? `${whole(m.onWay)} of it on the way` : '')}${stat('Approved, not ordered', m.pipeline)}${last === null ? '' : stat(s.over ? `Spent in all of ${s.lastSeason}` : 'Spent in all of last season', last)}</div>
      ${note ? `<p class="fund-note">${esc(note)}</p>` : ''}
    </section>
    ${kids.length ? `<section class="card fin-parts"><table class="fin-budgets"><thead><tr><th>${r.budget === null ? 'What it is made of' : `Where the ${whole(r.budget)} is`}</th><th><span class="sr-only">Used</span></th><th class="num">Budget</th><th class="num">Spent</th><th class="num">Approved</th><th class="num">${s.over ? 'At the end' : 'Left'}</th></tr></thead>
      <tbody>${kids.map((k) => part(link(k.category), k)).join('')}${part('Not in a subcategory', rest, rest.unbudgeted ? `also pays for the ${whole(rest.unbudgeted)} in subcategories without a budget` : '')}</tbody></table></section>` : ''}
    <section class="card fp-card"><div class="fp-head"><h2>Purchases</h2><span class="muted"><span data-purchases-sum>${m.count} · ${fmtMoney(m.total)}</span>${m.spent && m.pipeline ? ` <span class="small">= ${fmtMoney(m.spent)} spent + ${fmtMoney(m.pipeline)} approved</span>` : ''}</span></div>
      ${mine.length ? `<table class="fp-table is-plain">${purchaseHead(cols)}<tbody>${mine.map((l) => purchaseRow(l, s, { cols })).join('')}</tbody></table>` : `<p class="muted fin-none">Nothing is bought here ${s.over ? `in ${esc(s.season)}` : 'yet'}.</p>`}</section>`;

  const editBudget = async () => {
    const saved = await pickDialog({ title: `Budget for ${name}`, ok: 'Save',
      body: `<div class="field"><label for="eb-amount">Budget ($)</label><input id="eb-amount" name="amount" inputmode="decimal" value="${r.budget === null ? '' : esc(r.budget.toFixed(2))}"></div>
        ${s.schema >= 25 ? `<div class="field"><label for="eb-note">Note <span class="muted">(optional, for whoever sees Finances)</span></label><textarea id="eb-note" name="note" rows="3" maxlength="500">${esc(note)}</textarea></div>` : ''}
        <p class="hint">${whole(m.total)} is spent or approved here.${r.parent ? ` It's part of ${esc(r.parent)}, whose own budget stays the same.` : ''} "Move money…" takes it from another category instead.</p>`,
      read: async (f) => {
        const amount = toAmount(f.elements.amount.value);
        if (amount === null) throw new Error(`"${f.elements.amount.value}" isn't a number.`);
        const text = f.elements.note?.value ?? note;
        if (text.trim() !== note.trim()) await saveNote(s, r.category, text);
        return { amount };
      } });
    if (!saved) return;
    if (saved.amount === (r.budget === null ? '' : r.budget.toFixed(2))) return s.rerender();
    if (await saveBudgets(s, withAmount(r.category, saved.amount))) return;
  };

  box.addEventListener('click', (e) => {
    const l = lines.find((x) => x.key === e.target.closest('[data-line]')?.dataset.line);
    if (l) {
      if (rowClick(e, l, s) || !e.target.closest('[data-open]')) return;
      return void s.openPurchases({ open: l.purchaseId ? `p:${l.purchaseId}` : l.key });
    }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-edit-budget')) return void editBudget();
    if (b.hasAttribute('data-move-money')) return void moveMoney(s, r.category);
    if (b.hasAttribute('data-in-table')) return ((view.budgetPick = r.category), void s.go({ tab: 'budget', edit: true }));
    if (b.hasAttribute('data-rename')) return void moveCategory(r.category, 'rename', s);
    if (b.hasAttribute('data-delete')) return void moveCategory(r.category, 'delete', s);
  });
}
