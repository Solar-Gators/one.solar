/**
 * Finances → Budget → "Edit budgets": the table for changing the season's budgets. Type an amount, add, rename, move, fold
 * and combine categories, and copy last season's. "Done" goes back to the pie. Only for people who set budgets.
 */
import { api } from '../api.js';
import { esc, fmtMoney, setFlash, errorBox, about } from '../ui.js';
import { ask } from '../../../shared/ask.js';
import { NEAR } from '../workflow.js';
import { STEPS, CATEGORY_NOTES, NO_CATEGORY, moneyOf, linesIn, budgetSibling, moveBudgetRow, parseBudgetLines } from '../ledger.js';
import { seasonGone } from '../financeMath.js';
import { pickDialog } from '../pickDialog.js';
import { view, money, toAmount, track, showBoxError, budgetFields, rowMenu } from './financeState.js';
import { whole, useBar } from './financeParts.js';
import { noteOf, saveNote, saveBudgets as saveAll, withAmount, moveMoney, movesBox, bindMoves } from './financeMoney.js';

// Budget tab state kept while moving around: which groups are folded (in this browser), and where a row is
// being added (B1, B4).
const CLOSED_KEY = 'onesolar.finances.budgetClosed';
const readClosed = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) || '[]'));
  } catch {
    return new Set();
  }
};
const saveClosed = (set) => {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...set]));
  } catch {
    /* private window: folding just isn't remembered */
  }
};
let budgetAdding = null;   // null, or the category new ones go under ('' = top level)

export function drawEditBudgets(box, s) {
  const { table, canBudget, config, budgets, reloadConfig, rerender, showError } = s;
  const saveBudgets = (next) => saveAll(s, next);
  const fields = budgetFields(config);
  // Reordering and renaming / combining need migration 021; notes per category 025; categories inside categories 058.
  const organize = Number(config.schemaVersion) >= 21;
  const notesOn = Number(config.schemaVersion) >= 25;
  const tree = Number(config.schemaVersion) >= 58;
  const key = (c) => String(c || '').trim().toLowerCase();
  const named = table.rows.filter((r) => r.category !== '(no category)');
  const parents = { ...(tree ? budgets.parents || {} : {}) };
  const byName = new Map(table.rows.map((r) => [key(r.category), r]));
  const cols = 6;
  const closed = readClosed();
  if (budgetAdding !== null && budgetAdding && !byName.has(key(budgetAdding))) budgetAdding = null;

  // spent, then approved (lighter), a mark for today, and how much of the budget that is
  const gone = seasonGone(s.season, s.today);
  const bar = (r) => {
    if (r.budget === null || r.budget <= 0) return '';
    const used = Math.round(((r.spent + r.pipeline) / r.budget) * 100);
    return `<div class="budget-bar-row">${useBar(r, gone)}<span class="budget-pct${used > 100 ? ' is-over' : used >= NEAR * 100 ? ' is-near' : ''}">${used}%</span></div>`;
  };
  const pill = (r) => (r.left === null ? '<span class="muted">—</span>'
    : `<span class="fin-pill ${r.left < 0 ? 'is-over' : r.budget > 0 && (r.spent + r.pipeline) / r.budget >= NEAR ? 'is-near' : 'is-ok'}">${money2(r.left)}</span>`);
  // B6: what a group's sub-budgets leave over, in one short line (the full figures on hover)
  const allocation = (r) => {
    if (r.allocated === null || r.budget === null || r.unallocated === 0) return '';
    const tip = `Its sub-budgets add up to ${fmtMoney(r.allocated)} of its ${fmtMoney(r.budget)} budget`;
    return r.unallocated < 0
      ? ` <span class="budget-alloc is-over" title="${esc(tip)}">sub-budgets ${fmtMoney(-r.unallocated)} over</span>`
      : ` <span class="budget-alloc" title="${esc(tip)}">${fmtMoney(r.unallocated)} not given out</span>`;
  };
  const money2 = (v) => (v === null ? '—' : v < 0 ? `${fmtMoney(-v)} over` : fmtMoney(v));

  const row = (r) => {
    const real = r.category !== '(no category)';
    const open = !closed.has(key(r.category));
    const chev = r.children
      ? `<button type="button" class="budget-chev" data-toggle="${esc(r.category)}" aria-expanded="${open}" title="${open ? 'Fold' : 'Unfold'}" aria-label="${open ? 'Hide' : 'Show'} what's under ${esc(r.category)}">${open ? '▾' : '▸'}</button>`
      : '<span class="budget-chev" aria-hidden="true"></span>';
    const grip = canBudget && real && organize
      ? `<span class="budget-grip" draggable="true" data-drag="${esc(r.category)}" title="Drag to move it${tree ? ', or onto another category to put it under that one' : ''}" aria-hidden="true">⋮⋮</span>`
      : '';
    return `<tr class="budget-row${r.left !== null && r.left < 0 ? ' is-over' : ''}${r.depth ? ' is-sub' : ''}${r.children ? ' is-group' : ''}" data-row="${esc(r.category)}">
      <td class="cell-primary budget-name" data-label="" style="--depth:${r.depth}">${grip}${chev}<span class="budget-label"><button type="button" class="budget-pick" data-pick="${esc(r.category)}" title="Last season, its purchases and notes">${esc(r.category)}</button>${allocation(r)}${noteOf(r.category) ? `<span class="budget-note-line muted" title="${esc(noteOf(r.category))}">${esc(noteOf(r.category))}</span>` : ''}</span></td>
      <td class="budget-bar-cell" data-label="Used">${bar(r)}</td>
      <td class="num" data-label="Budget">${canBudget && real
        ? `<input class="budget-input" data-budget="${esc(r.category)}" value="${r.budget === null ? '' : esc(fmtMoney(r.budget))}" inputmode="decimal" placeholder="Set" aria-label="Budget for ${esc(r.category)}">`
        : money(r.budget) || '—'}</td>
      <td class="num" data-label="Spent"><span>${fmtMoney(r.spent)}${r.pipeline ? `<span class="budget-next muted">+${fmtMoney(r.pipeline)} approved</span>` : ''}</span></td>
      <td class="num" data-label="Left">${pill(r)}</td>
      <td class="budget-more-cell" data-label="">${canBudget && real
        ? `<button type="button" class="icon-btn budget-more" data-row-menu="${esc(r.category)}" aria-haspopup="menu" aria-expanded="false" aria-label="More for ${esc(r.category)}" title="Rename, add under it, move, delete…">⋯</button>` : ''}</td>
    </tr>`;
  };
  // B1: typing new categories straight into the table, one after another
  const addRow = (under, depth) => `<tr class="budget-new-row" data-new-under="${esc(under)}">
      <td class="budget-name" style="--depth:${depth}"><span class="budget-chev" aria-hidden="true"></span><input data-new-name maxlength="80" placeholder="${under ? `New under ${esc(under)}` : 'New category'}" aria-label="${under ? `New category under ${esc(under)}` : 'New category'}"></td><td></td>
      <td class="num"><input class="budget-input is-open" data-new-amount inputmode="decimal" placeholder="Budget" aria-label="Its budget"></td>
      <td colspan="${cols - 3}" class="muted small">Enter adds it, ready for the next one · Esc when you're done <button type="button" class="link-btn" data-add-done>Done</button></td></tr>`;
  const addLink = (under, depth) => `<tr class="budget-add-link"><td colspan="${cols}" class="budget-name" style="--depth:${depth}"><span class="budget-chev" aria-hidden="true"></span>
      <button type="button" class="link-btn" data-add-under="${esc(under)}">+ Add under ${esc(under)}</button></td></tr>`;

  // the rows shown (folded groups hide what's under them), with each open group's "+ Add under" after its last row
  const body = [];
  const stack = [];
  let hideBelow = null;
  const closeGroups = (depth) => {
    while (stack.length && stack[stack.length - 1].depth >= depth) {
      const g = stack.pop();
      if (!canBudget || !tree) continue;
      body.push(key(budgetAdding ?? '\u0000') === key(g.category) ? addRow(g.category, g.depth + 1) : addLink(g.category, g.depth + 1));
    }
  };
  for (const r of table.rows) {
    if (hideBelow !== null && r.depth > hideBelow) continue;
    hideBelow = null;
    closeGroups(r.depth);
    body.push(row(r));
    const folded = closed.has(key(r.category));
    if (r.children && folded) hideBelow = r.depth;
    else if (r.children || key(budgetAdding ?? '\u0000') === key(r.category)) stack.push(r);   // a leaf gets its first sub-category this way
  }
  closeGroups(0);
  if (canBudget && budgetAdding === '') body.push(addRow('', 0));

  const copy = canBudget && s.copyFrom?.count ? s.copyFrom : null;
  const blank = !Object.keys(budgets.amounts || {}).length;
  box.innerHTML = `
    <div class="fin-row fin-edit-head"><div><h2>Edit budgets</h2><span class="muted">Type an amount. It saves when you leave the box.</span></div><button type="button" class="btn" data-done>Done</button></div>
    ${s.thisSeason ? '' : `<p class="hint">${s.filed ? `${esc(s.season)}'s budgets, as they were when that season ended.` : `No budgets were kept for ${esc(s.season)}. From now on they're kept when a new season starts.`}</p>`}
    ${copy && blank ? `<div class="alert alert-info">${esc(s.season)} has no budget amounts yet. <button type="button" class="btn btn-sm" data-copy-last>Copy ${esc(copy.season)}'s amounts</button></div>` : ''}
    ${canBudget ? `<div class="card-actions budget-tools">
        <button type="button" class="btn btn-sm" data-add-top>+ Add a category</button>
        ${tree ? `<button type="button" class="btn btn-sm" data-add-several>Add several…</button>
        <button type="button" class="btn btn-sm" data-move-money ${named.some((r) => r.budget) ? '' : 'disabled title="Set a budget first"'}>Move money…</button>
        <button type="button" class="btn btn-sm btn-ghost" data-from-org title="Adds each CE division as a category, with its subsystems under it (Admin → Divisions & subsystems). Nothing that's already there changes.">Start from divisions &amp; subsystems</button>` : ''}
        ${copy && !blank ? `<button type="button" class="btn btn-sm btn-ghost" data-copy-last title="Only fills in categories without an amount. Nothing you've set changes.">Copy ${copy.count} more from ${esc(copy.season)}</button>` : ''}
        ${table.rows.some((r) => r.children) ? `<span class="budget-fold-all"><button type="button" class="link-btn" data-fold="all">Fold all</button> · <button type="button" class="link-btn" data-fold="none">Unfold all</button></span>` : ''}
      </div>` : ''}
    <div class="ledger-split budget-split"><div class="table-wrap">
      <table class="table stack-mobile budget-ledger${table.rows.some((r) => r.depth) ? ' has-subs' : ''}">
        <thead><tr><th>Category</th><th>Used</th><th class="num">Budget</th><th class="num">Spent</th><th class="num">Left</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${body.join('') || `<tr><td colspan="${cols}" class="muted sheet-empty">No budgets yet.${canBudget ? ' "+ Add a category" starts one.' : ''}</td></tr>`}</tbody>
        <tfoot><tr><td><strong>Total</strong></td><td class="budget-bar-cell" data-label="Used">${bar(table.total)}</td><td class="num" data-label="Budget"><strong>${fmtMoney(table.total.budget)}</strong></td>
          <td class="num" data-label="Spent"><span><strong>${fmtMoney(table.total.spent)}</strong>${table.total.pipeline ? `<span class="budget-next muted">+${fmtMoney(table.total.pipeline)} approved</span>` : ''}</span></td>
          <td class="num" data-label="Left"><strong>${!table.rows.some((r) => r.budget !== null) ? '—' : money2(table.total.left)}</strong></td><td></td></tr></tfoot>
      </table>
    </div>
    <aside class="ledger-panel budget-panel" id="budget-panel" aria-label="The picked category"></aside></div>
    ${canBudget ? `<datalist id="fin-categories">${s.categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <details class="about"><summary>Budget settings</summary><div>
        <div class="field"><label for="budget-field">Requests count toward the budget of their</label>
          <select id="budget-field"><option value="">(choose a dropdown)</option>${fields.map((f) => `<option value="${esc(f.key)}" ${f.key === budgets.field ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select></div>
        <label class="rule-toggle"><input type="checkbox" id="budget-block" ${budgets.block ? 'checked' : ''}>
          <span>Approving over budget needs a written reason <span class="hint">The approver has to say why; it's kept in the request's History.</span></span></label>
      </div></details>` : ''}
    <p class="hint">${gone > 0 && gone < 1 ? `The mark on each bar is today: ${Math.round(gone * 100)}% of the season (August to July) is gone, so a bar past it is spending faster than that. ` : ''}Spent = ${STEPS.filter((x) => x.counts === 'spent' && !x.hidden).map((x) => x.label).join(', ')}. Approved = not ordered yet (${STEPS.filter((x) => x.counts === 'pipeline' && !x.hidden).map((x) => x.label).join(', ')}).${canBudget && organize ? ' Drag ⋮⋮ to reorder; drop onto a category to put it under that one.' : ''}</p>
    ${about(`<p>Purchases added by hand count too; cancelled ones don't. The same budgets warn approvers before a request goes over.${notesOn && s.canEdit ? ' Click a category to write a note on it, just for whoever sees Finances.' : ''}
      ${tree ? ' A category with others under it counts everything under it; approving checks its budget too. With "Approving over budget needs a written reason" on, sub-budgets also can\'t add up to more than their parent\'s.' : ''}</p>`, 'How budgets are counted', 'finances-budgets')}
    ${tree ? movesBox() : ''}`;

  // The picked category: last season beside this one, its purchases, a note
  const side = box.querySelector('#budget-panel');
  const spentIn = (list, name) => moneyOf(linesIn(list, table.rows, name));
  const drawSide = (slide = false) => {
    const r = view.budgetPick && byName.get(key(view.budgetPick));
    box.querySelectorAll('.budget-row').forEach((tr) => tr.classList.toggle('is-selected', !!r && key(tr.dataset.row) === key(r.category)));
    side.classList.toggle('is-open', !!r && slide);
    const line = (label, value) => `<div><dt>${label}</dt><dd><strong>${value}</strong></dd></div>`;
    if (!r) {
      const { budget, left } = table.total;
      side.innerHTML = `${budget ? `<p class="budget-left ${left < 0 ? 'is-bad' : ''}"><strong>${whole(Math.abs(left))}</strong>${left < 0 ? 'over the budget' : 'left to spend'}<span class="muted small">of ${whole(budget)}</span></p>` : ''}
        <p class="muted small">Click a category for last season's spending, its purchases and a note.</p>`;
      return;
    }
    const real = r.category !== NO_CATEGORY;
    const now = spentIn(s.lines, r.category);
    const before = s.lastLines.length ? spentIn(s.lastLines, r.category) : null;
    side.innerHTML = `<div class="ledger-panel-head"><h2>${esc(real ? r.category : 'No category')}</h2><button type="button" class="icon-btn" data-side-close aria-label="Close">&times;</button></div>
      <dl class="ledger-sum">${before ? line('Spent last season', whole(before.spent)) : ''}${line('Spent this season', whole(now.spent))}${line('Purchases', now.count)}</dl>
      ${real && notesOn && (s.canEdit || noteOf(r.category)) ? `<div class="field"><label for="budget-note">Note</label>${s.canEdit ? `<textarea id="budget-note" rows="3" maxlength="500" data-category-note="${esc(r.category)}">${esc(noteOf(r.category))}</textarea>` : `<p>${esc(noteOf(r.category))}</p>`}</div>` : ''}
      <div class="budget-side-acts"><a class="btn btn-sm" href="#/finances/budget/${encodeURIComponent(r.category)}" data-go-category="${esc(r.category)}">Its budget and purchases</a>
        ${canBudget && tree && r.budget ? `<button type="button" class="btn btn-sm" data-move-money="${esc(r.category)}">Move money from here…</button>` : ''}</div>`;
  };
  drawSide();
  // typing an amount shows what the category took last season
  box.addEventListener('focusin', (e) => {
    if (!e.target.dataset?.budget || key(e.target.dataset.budget) === key(view.budgetPick)) return;
    view.budgetPick = e.target.dataset.budget;
    drawSide();
  });

  bindMoves(box);

  const focusNew = () => requestAnimationFrame(() => document.querySelector('.budget-new-row [data-new-name]')?.focus());
  const startAdding = async (under) => {
    budgetAdding = under;
    if (under && closed.delete(key(under))) saveClosed(closed);
    await rerender();
    focusNew();
  };

  box.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.budget !== undefined) {
      const value = toAmount(t.value);
      if (value === null) return showBoxError(new Error(`"${t.value}" isn't a number.`));
      t.defaultValue = t.value;
      return saveBudgets(withAmount(t.dataset.budget, value));
    }
    if (t.id === 'budget-field') return saveBudgets({ field: t.value });
    if (t.dataset.categoryNote !== undefined) {
      t.defaultValue = t.value;
      return track(saveNote(s, t.dataset.categoryNote, t.value)).then(rerender).catch(showBoxError);
    }
    if (t.id === 'budget-block') return saveBudgets({ block: t.checked });
  });

  // B1: Enter in the new row adds it and leaves a fresh row for the next one
  const addOne = async (tr) => {
    const under = tr.dataset.newUnder;
    const name = tr.querySelector('[data-new-name]').value.trim();
    const amount = toAmount(tr.querySelector('[data-new-amount]').value);
    if (!name) return tr.querySelector('[data-new-name]').focus();
    if (amount === null) return showError(new Error('The budget has to be a number, like 1200 or $1,200.50.'));
    if (byName.has(key(name))) return showError(new Error(`There's already a category called "${name}". Use ⋯ → Move under… to put it somewhere else.`));
    if (under && key(name) === key(under)) return showError(new Error('Pick a different name from the category it goes under.'));
    if (!under && !amount) return showError(new Error('Give it a budget too: a category shows once it has a budget, a purchase or something under it.'));
    const next = { order: [...named.map((r) => r.category), name] };   // new ones go last, in the order typed
    if (amount) next.amounts = { ...(budgets.amounts || {}), [name]: amount };
    if (under) next.parents = { ...parents, [name]: under };
    if (await saveBudgets(next)) focusNew();
  };
  box.addEventListener('keydown', (e) => {
    const tr = e.target.closest('.budget-new-row');
    if (tr && e.key === 'Enter') (e.preventDefault(), addOne(tr));
    else if (tr && e.key === 'Escape') (e.preventDefault(), (budgetAdding = null), rerender());
    else if (e.target.matches('.budget-input:not([data-new-amount])') && e.key === 'Enter') (e.preventDefault(), e.target.blur());
  });

  // Moving: up / down among its siblings (B8), "put under" (B2), and drag and drop (B3)
  const moveTo = (name, target, where) => {
    const next = moveBudgetRow(table.rows, parents, name, target, where);
    if (!next) return showError(new Error(`"${name}" can't go inside what's under it.`));
    return saveBudgets(tree ? next : { order: next.order });
  };
  const reparent = async (name) => {
    const below = new Set([key(name)]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [c, p] of Object.entries(parents)) if (below.has(key(p)) && !below.has(key(c))) (below.add(key(c)), (grew = true));
    }
    const options = named.filter((r) => !below.has(key(r.category)));
    const now = Object.entries(parents).find(([c]) => key(c) === key(name))?.[1] || '';
    const to = await pickDialog({ title: `Put "${name}" under…`, ok: 'Save',
      body: `<div class="field"><label for="reparent-to">Category</label><select id="reparent-to" name="to">
          <option value="">(nothing: a top-level category)</option>${options.map((r) => `<option value="${esc(r.category)}" ${key(r.category) === key(now) ? 'selected' : ''}>${esc(`${'— '.repeat(r.depth)}${r.category}`)}</option>`).join('')}</select></div>
        <p class="hint">What's under "${esc(name)}" comes along.</p>`,
      read: (f) => f.elements.to.value });
    if (to === null) return;
    const next = Object.fromEntries(Object.entries(parents).filter(([c]) => key(c) !== key(name)));
    if (to) next[name] = to;
    return saveBudgets({ parents: next });
  };
  // B9: several at once, "Name, amount" per line
  const addSeveral = async () => {
    const done = await pickDialog({ title: 'Add several categories', ok: 'Add them',
      body: `<div class="field"><label for="several-under">Under</label><select id="several-under" name="under">
          <option value="">(nothing: top-level categories)</option>${named.map((r) => `<option value="${esc(r.category)}">${esc(`${'— '.repeat(r.depth)}${r.category}`)}</option>`).join('')}</select></div>
        <div class="field"><label for="several-lines">One per line: name, budget <span class="req">*</span></label><textarea id="several-lines" name="lines" rows="8" required placeholder="Cells, 1200&#10;Busbars, 250&#10;Fuses $40"></textarea>
          <p class="hint">Pasting from a spreadsheet works too (a name column and an amount column). Sub-categories can leave the budget out.</p></div>`,
      read: async (f) => {
        const under = f.elements.under.value;
        const list = parseBudgetLines(f.elements.lines.value);
        if (!list.length) throw new Error('Type at least one name.');
        const clash = list.filter((x) => byName.has(key(x.name)) || key(x.name) === key(under)).map((x) => x.name);
        if (clash.length) throw new Error(`These are already categories: ${clash.join(', ')}.`);
        const noBudget = under ? [] : list.filter((x) => !x.amount).map((x) => x.name);
        if (noBudget.length) throw new Error(`Top-level categories need a budget: ${noBudget.join(', ')}.`);
        const amounts = { ...(budgets.amounts || {}) };
        const nextParents = { ...parents };
        for (const x of list) {
          if (x.amount) amounts[x.name] = x.amount;
          if (under) nextParents[x.name] = under;
        }
        const order = [...named.map((r) => r.category), ...list.map((x) => x.name)];   // in the order pasted
        await api.setBudgets({ ...budgets, amounts, order, ...(tree ? { parents: nextParents } : {}) });
        return { under, text: `Added ${list.length} categor${list.length === 1 ? 'y' : 'ies'}${under ? ` under ${under}` : ''}.` };
      } });
    if (!done) return;
    setFlash(done.text);
    if (done.under && closed.delete(key(done.under))) saveClosed(closed);
    await reloadConfig();
    return rerender();
  };

  box.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-done]')) return s.go({ tab: 'budget' });
    const fold = t.closest('[data-toggle]');
    if (fold) {
      const k = key(fold.dataset.toggle);
      if (!closed.delete(k)) closed.add(k);
      saveClosed(closed);
      return rerender();
    }
    const all = t.closest('[data-fold]');
    if (all) {
      closed.clear();
      if (all.dataset.fold === 'all') table.rows.filter((r) => r.children).forEach((r) => closed.add(key(r.category)));
      saveClosed(closed);
      return rerender();
    }
    if (t.closest('[data-add-top]')) return startAdding('');
    const under = t.closest('[data-add-under]');
    if (under) return startAdding(under.dataset.addUnder);
    if (t.closest('[data-add-done]')) return ((budgetAdding = null), rerender());
    if (t.closest('[data-add-several]')) return addSeveral();
    if (t.closest('[data-move-money]')) return moveMoney(s, t.closest('[data-move-money]').dataset.moveMoney || '');
    const pick = t.closest('[data-pick]');
    if (pick || t.closest('[data-side-close]')) {
      view.budgetPick = pick && key(pick.dataset.pick) !== key(view.budgetPick) ? pick.dataset.pick : '';
      return drawSide(true);
    }
    if (t.closest('[data-copy-last]')) {
      try {
        const filled = await api.copySeasonBudgets(copy.season);
        setFlash(`Filled in ${filled} budget${filled === 1 ? '' : 's'} from ${copy.season}. Change any that are different this season.`);
        await reloadConfig();
        return await rerender();
      } catch (err) {
        return showError(err);
      }
    }
    const more = t.closest('[data-row-menu]');
    if (more) {
      const name = more.dataset.rowMenu;
      const r = byName.get(key(name));
      const up = organize && budgetSibling(table.rows, name, -1);
      const down = organize && budgetSibling(table.rows, name, 1);
      return rowMenu(more, [
        tree && { label: 'Add a sub-category', run: () => startAdding(name) },
        organize && { label: 'Rename, or combine with another…', run: () => moveCategory(name, 'rename', s) },
        tree && { label: 'Move under…', run: () => reparent(name) },
        up && { label: `Move up (above ${up})`, run: () => moveTo(name, up, 'before') },
        down && { label: `Move down (below ${down})`, run: () => moveTo(name, down, 'after') },
        tree && r?.budget && { label: 'Move money from here…', run: () => moveMoney(s, name) },
        { label: 'Delete…', danger: true, run: () => moveCategory(name, 'delete', s) },
      ].filter(Boolean));
    }
    if (t.closest('[data-from-org]')) {
      try {
        const { divisions, subsystems } = await api.orgTree();
        if (!divisions.length) return showError(new Error('There are no CE divisions yet. Add them in Admin → Divisions & subsystems.'));
        const has = new Set([...table.rows.map((r) => key(r.category)), ...Object.keys(parents).map(key)]);
        const next = { ...parents };
        const order = [...(budgets.order || [])];
        let added = 0;
        for (const d of divisions) {
          const subs = subsystems.filter((y) => y.division_id === d.id && !has.has(key(y.name)));
          if (!subs.length) continue;   // a category shows once it has something under it, a budget or a purchase
          if (!has.has(key(d.name)) && !order.some((o) => key(o) === key(d.name))) (order.push(d.name), (added += 1));
          for (const x of subs) {
            next[x.name] = d.name;
            order.push(x.name);
            added += 1;
          }
        }
        if (!added) return showError(new Error('Every CE division (with subsystems) is already here.'));
        setFlash(`Added ${added} categor${added === 1 ? 'y' : 'ies'} from the CE divisions and subsystems. Give them budgets.`);
        return saveBudgets({ parents: next, order });
      } catch (err) {
        return showError(err);
      }
    }
  });

  // B3: drag ⋮⋮ onto a row: its top or bottom edge puts it before / after, the middle puts it under that row
  let dragging = null;
  const clearDrop = () => box.querySelectorAll('.drop-before, .drop-after, .drop-into, .drop-no').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into', 'drop-no'));
  const zone = (tr, e) => {
    const r = tr.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return !tree ? (y < 0.5 ? 'before' : 'after') : y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'into';
  };
  box.addEventListener('dragstart', (e) => {
    const g = e.target.closest?.('[data-drag]');
    if (!g) return;
    dragging = g.dataset.drag;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragging);
    const tr = g.closest('tr');
    e.dataTransfer.setDragImage(tr, 16, tr.offsetHeight / 2);
    tr.classList.add('is-dragging');
  });
  box.addEventListener('dragover', (e) => {
    const tr = e.target.closest('tr[data-row]');
    if (!dragging || !tr || tr.dataset.row === '(no category)') return;
    e.preventDefault();
    clearDrop();
    const ok = tr.dataset.row !== dragging && moveBudgetRow(table.rows, parents, dragging, tr.dataset.row, zone(tr, e));
    tr.classList.add(ok ? `drop-${zone(tr, e)}` : 'drop-no');
    e.dataTransfer.dropEffect = ok ? 'move' : 'none';
  });
  box.addEventListener('dragleave', (e) => !box.contains(e.relatedTarget) && clearDrop());
  box.addEventListener('drop', (e) => {
    const tr = e.target.closest('tr[data-row]');
    const name = dragging;
    clearDrop();
    if (!name || !tr || tr.dataset.row === name) return;
    e.preventDefault();
    moveTo(name, tr.dataset.row, zone(tr, e));
  });
  box.addEventListener('dragend', () => {
    dragging = null;
    clearDrop();
    box.querySelectorAll('.is-dragging').forEach((x) => x.classList.remove('is-dragging'));
  });
}

/** A category's note follows it when it's renamed or combined (joined to the other's), and goes when it's deleted. */
async function moveCategoryNote(config, from, to) {
  const key = (c) => String(c || '').trim().toLowerCase();
  const notes = { ...CATEGORY_NOTES };
  const fromKey = Object.keys(notes).find((k) => key(k) === key(from));
  if (!fromKey || Number(config.schemaVersion) < 25) return;
  const text = notes[fromKey];
  delete notes[fromKey];
  if (to) {
    const toKey = Object.keys(notes).find((k) => key(k) === key(to));
    if (toKey) notes[toKey] = `${notes[toKey]}\n${text}`;
    else notes[to] = text;
  }
  await api.updateSettings('ledger', { ...(config.ledger || {}), categoryNotes: notes });
}

/**
 * Rename a category, combine it with another (mode 'rename'), or delete it ('delete'):
 * every purchase in it (requests too) moves to the other category. Renaming carries
 * the budget over (added to the other's when combining); deleting drops it.
 */
export async function moveCategory(name, mode, { lines, categories, budgets, season, config, reloadConfig, rerender, showError }) {
  const key = (c) => String(c || '').trim().toLowerCase();
  const all = Number(config.schemaVersion) >= 21; // one step, every season (migration 021)
  const using = lines.filter((l) => key(l.category) === key(name));
  const others = categories.filter((c) => key(c) !== key(name));
  const deleting = mode === 'delete';
  /** What was looking at this category looks at the other one now (its own page has a new address). */
  const follow = (to) => {
    if (key(view.category) === key(name)) view.category = to;
    if (view.page && key(view.page) === key(name)) history.replaceState(history.state, '', `#/finances/budget${to ? `/${encodeURIComponent(to)}` : ''}`);
  };
  if (deleting && !using.length) {
    if (!(await ask({ title: `Delete the "${name}" category and its budget?`, ok: 'Delete category', danger: true }))) return;
    const amounts = Object.fromEntries(Object.entries(budgets.amounts || {}).filter(([k]) => key(k) !== key(name)));
    const order = (budgets.order || []).filter((c) => key(c) !== key(name));
    return api.setBudgets({ ...budgets, amounts, order })
      .then(() => (Number(config.schemaVersion) >= 58 ? api.renameInBudgetTree(name, '', true) : null))
      .then(() => moveCategoryNote(config, name, null)).then(() => follow('')).then(reloadConfig).then(rerender).catch(showError);
  }
  const count = `${using.length} purchase${using.length === 1 ? '' : 's'}`;
  const dialog = document.createElement('dialog');
  dialog.className = 'card sheet-dialog';
  dialog.innerHTML = `<form method="dialog" novalidate>
    <h2>${deleting ? 'Delete' : 'Rename or combine'} "${esc(name)}"</h2>
    <p>${deleting
      ? `${count} in ${esc(season)} ${using.length === 1 ? 'is' : 'are'} in this category. Move ${using.length === 1 ? 'it' : 'them'} to:`
      : 'New name, or an existing category to combine it with:'}</p>
    <div class="field"><input id="move-to" list="move-categories" value="${deleting ? '' : esc(name)}" placeholder="e.g. Cost center 1" aria-label="Category" required>
      <datalist id="move-categories">${others.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
    <p class="hint" id="move-hint"></p>
    <div id="move-errors"></div>
    <div class="form-actions"><button type="button" class="btn btn-ghost" id="move-cancel">Cancel</button>
      <button type="submit" class="btn ${deleting ? 'btn-danger' : 'btn-primary'}">${deleting ? 'Move and delete' : 'Save'}</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const box = dialog.querySelector('#move-to');
  const hint = () => {
    const to = box.value.trim();
    const into = others.find((c) => key(c) === key(to));
    dialog.querySelector('#move-hint').textContent = [
      into && !deleting ? `Combines "${name}" into "${into}"${budgets.amounts && Object.keys(budgets.amounts).some((k) => key(k) === key(name)) ? '; their budgets are added up' : ''}.` : '',
      deleting ? `Its budget is removed.` : '',
      Number(config.schemaVersion) >= 138 ? 'Seasons that ended keep the names they had.' : all ? `Purchases in every season move, not just ${season}.` : '',
      'Requests keep their own answer; only the category they count toward on Finances changes.',
    ].filter(Boolean).join(' ');
  };
  box.addEventListener('input', hint);
  hint();
  const close = () => (dialog.close(), dialog.remove());
  dialog.querySelector('#move-cancel').addEventListener('click', close);
  dialog.addEventListener('cancel', close);
  dialog.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const to = box.value.trim();
    const errors = dialog.querySelector('#move-errors');
    if (!to) return (errors.innerHTML = errorBox(new Error('Type a category.')));
    if (to === name) return close();
    if (deleting && key(to) === key(name)) return (errors.innerHTML = errorBox(new Error('Pick another category to move them to.')));
    const btn = dialog.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      let moved = using.length;
      if (all) {
        btn.textContent = 'Moving…';
        moved = await api.renameCategory(name, to, deleting);
      } else {
        for (const [i, l] of using.entries()) {
          btn.textContent = `Moving ${i + 1} of ${using.length}…`;
          // Moving a request back to its own answer means following the request again.
          const category = l.kind === 'request' && key(to) === key(l.answer) ? '' : to;
          if (l.purchaseId) await api.savePurchase(l.purchaseId, { category });
          else await api.savePurchase(null, { request_id: l.request.id, category });
        }
        await api.setBudgets({ ...budgets, amounts: Object.fromEntries(Object.entries(budgets.amounts || {}).filter(([k]) => key(k) !== key(name))) });
      }
      // 058: what was under it comes along (renaming), or moves one level up (deleting)
      if (Number(config.schemaVersion) >= 58) await api.renameInBudgetTree(name, deleting ? '' : to, deleting);
      await moveCategoryNote(config, name, deleting ? null : to);
      close();
      const what = `${moved} purchase${moved === 1 ? '' : 's'}`;
      setFlash(deleting ? `Deleted "${name}"; moved ${what} to "${to}".`
        : others.some((c) => key(c) === key(to)) ? `Combined "${name}" into "${to}" (${what} moved).` : `Renamed "${name}" to "${to}" (${what}).`);
      follow(to);
      await reloadConfig();
      rerender();
    } catch (err) {
      errors.innerHTML = errorBox(err);
      btn.disabled = false;
      btn.textContent = deleting ? 'Move and delete' : 'Save';
    }
  });
  dialog.showModal();
  box.focus();
  box.select();
}
