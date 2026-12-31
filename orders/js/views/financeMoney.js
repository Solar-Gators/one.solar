/**
 * Finances: changing the budgets, from the table (financeEditBudgets.js) or a category's page (financeCategory.js): saving
 * them, moving money between two, their notes, and the list of moves.
 */
import { api } from '../api.js';
import { esc, fmtMoney, fmtDate, setFlash } from '../ui.js';
import { workflowSettings } from '../workflow.js';
import { CATEGORY_NOTES, NO_CATEGORY } from '../ledger.js';
import { pickDialog } from '../pickDialog.js';
import { track, toAmount, showBoxError } from './financeState.js';
import { againIn, loadError } from '../tryAgain.js';

const key = (c) => String(c || '').trim().toLowerCase();
export const noteOf = (name) => Object.entries(CATEGORY_NOTES).find(([k]) => key(k) === key(name))?.[1] || '';
/** A category's note is for whoever sees Finances (025). Throws when it isn't saved. */
export async function saveNote({ config, reloadConfig }, name, text) {
  const notes = Object.fromEntries(Object.entries(CATEGORY_NOTES).filter(([k]) => key(k) !== key(name)));
  if (text.trim()) notes[name] = text.trim();
  await api.updateSettings('ledger', { ...(config.ledger || {}), categoryNotes: notes });
  await reloadConfig();
}

let budgetSaving = Promise.resolve();   // budget saves wait for the one before
/**
 * `next`: what changes, or a function of the budgets as they are now (two amounts typed quickly are both kept).
 * One save at a time; if someone else changed the budgets meanwhile, the database refuses it (095). True when it's saved.
 */
export async function saveBudgets({ config, budgets, reloadConfig, rerender, showError }, next) {
  const saveNow = async () => {
    try {
      const now = typeof next === 'function' ? workflowSettings(config).budgets : budgets;
      await api.setBudgets({ ...now, ...(typeof next === 'function' ? next(now) : next) });
      await reloadConfig();
      return true;
    } catch (err) {
      if (!err.conflict) return (showBoxError(err), false);
      setFlash('The budgets were changed while this page was open. Here they are now: make your change again.', 'error');
      return reloadConfig().then(() => 'changed', (e) => (showError(e), false));
    }
  };
  budgetSaving = track(budgetSaving.then(saveNow));
  const saved = await budgetSaving;   // the redraw isn't part of the line: it may wait for the next amount
  if (saved !== false) await rerender();
  return saved === true;
}
/** One category's amount, whatever way its name is written there. '' takes it off. */
export const withAmount = (name, value) => (now) => {
  const amounts = Object.fromEntries(Object.entries(now.amounts || {}).map(([k, v]) => [k, key(k) === key(name) ? value : v]).filter(([, v]) => v !== ''));
  if (value !== '' && !Object.keys(amounts).some((k) => key(k) === key(name))) amounts[name] = value;
  return { amounts };
};

export async function moveMoney({ table, reloadConfig, rerender }, from = '') {
  const named = table.rows.filter((r) => r.category !== NO_CATEGORY);
  const budgeted = named.filter((r) => r.budget);
  const moved = await pickDialog({ title: 'Move money between categories', ok: 'Move it',
    body: `<div class="form-grid">
        <div class="field span-2"><label for="mm-from">From <span class="req">*</span></label><select id="mm-from" name="from" required>${budgeted.map((r) => `<option value="${esc(r.category)}" ${key(r.category) === key(from) ? 'selected' : ''}>${esc(`${'— '.repeat(r.depth)}${r.category}`)} (${esc(fmtMoney(r.budget))})</option>`).join('')}</select></div>
        <div class="field span-2"><label for="mm-to">To <span class="req">*</span></label><input id="mm-to" name="to" list="fin-move-to" required placeholder="A category, or a new one"><datalist id="fin-move-to">${named.map((r) => `<option value="${esc(r.category)}">`).join('')}</datalist></div>
        <div class="field span-2"><label for="mm-amount">Amount ($) <span class="req">*</span></label><input id="mm-amount" name="amount" inputmode="decimal" required placeholder="250"></div>
        <div class="field span-2"><label for="mm-note">Why</label><input id="mm-note" name="note" maxlength="500" placeholder="e.g. BMS needed more cells"></div></div>
      <p class="hint">Both budgets change, and so do the ones above them, so the team's total stays the same. The move is kept under "Money moves" with who, when and why.</p>`,
    read: async (f) => {
      const amount = toAmount(f.elements.amount.value);
      if (!amount || Number(amount) <= 0) throw new Error('Enter an amount more than $0.');
      await api.moveBudget(f.elements.from.value, f.elements.to.value.trim(), Number(amount), f.elements.note.value.trim());
      return `Moved ${fmtMoney(Number(amount))} from ${f.elements.from.value} to ${f.elements.to.value.trim()}.`;
    } });
  if (!moved) return;
  setFlash(moved);
  await reloadConfig();
  await rerender();
}

/** Money moves: who moved how much from where to where, and why (058). Read when it's opened. */
export const movesBox = () => '<details class="about" data-moves-box><summary>Money moves</summary><div data-moves><p class="muted small">Loading…</p></div></details>';
export function bindMoves(box) {
  const at = box.querySelector('[data-moves-box]');
  at?.addEventListener('toggle', async () => {
    if (!at.open || at.dataset.loaded) return;
    at.dataset.loaded = '1';
    await read();
  });
  const read = async () => {
    const list = at.querySelector('[data-moves]');
    try {
      const moves = await api.budgetMoves(100);
      list.innerHTML = moves.length
        ? `<div class="table-wrap"><table class="table stack-mobile"><thead><tr><th>When</th><th>From</th><th>To</th><th class="num">Amount</th><th>Why</th><th>Who</th></tr></thead><tbody>${moves.map((m) => `<tr>
            <td data-label="When">${esc(fmtDate(m.moved_at))}</td><td data-label="From">${esc(m.from_name)}</td><td data-label="To">${esc(m.to_name)}</td>
            <td class="num" data-label="Amount">${fmtMoney(Number(m.amount))}</td><td data-label="Why">${esc(m.note) || '<span class="muted">—</span>'}</td><td data-label="Who">${esc(m.moved_by_name)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted small">No money moved yet. "Move money…" moves budget from one category to another and keeps a record here.</p>';
    } catch (err) {
      list.innerHTML = loadError(err, 'the money moves');
      againIn(list, read);
    }
  };
}
