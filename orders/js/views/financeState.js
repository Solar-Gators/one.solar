/**
 * What the pages of Finances share while you move between them: which place is open, the list's filters, and the care for
 * typing: a save redraws the page, and by then the person is typing in the next box.
 */
import { esc, errorBox, fmtMoney } from '../ui.js';
import { cursorOf } from '../keepTyping.js';
import { requestFields } from '../formFields.js';
import { stepOf } from '../ledger.js';

/**
 * season: the one showing; now: the one that's going on. tab: purchases, budget or funding. edit: Budget's or Funding's table for changing things. category: a category's own page.
 * source: the funding source to show in the table. when: a month ("2026-10") or "none" (no date). status: a step, or "@spent" /
 * "@waiting" / "@dept" for several. sort: '' is the usual one ("What's next" for whoever edits, else newest first).
 */
export const view = { tab: '', edit: false, page: '', source: '', season: '', now: '', q: '', status: '', category: '', receipt: '', when: '', sort: '', open: '', folded: { done: true, cancelled: true }, remembered: false };
/** The address of a place in Finances, in the season that's showing: at('budget/Aero'). This season's say no season. */
export const at = (place, season = view.season) => `#/finances/${season && season !== view.now ? `${season}/` : ''}${place}`;
export const clearFilters = () => Object.assign(view, { q: '', status: '', category: '', receipt: '', when: '' });
/** Where the page came from, for "← Back to …": [{ name, hash, filters }], the last one is the page before. */
export const trail = [];

export const money = (n) => (n === null || n === undefined || n === '' ? '' : fmtMoney(Number(n)));
export const toAmount = (v) => {
  const s = String(v ?? '').trim();
  if (s === '') return '';
  const n = Number(s.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n.toFixed(2) : null;
};

// ---- Typing while a save redraws the page ----
// A cost, category, date or budget redraws the whole page once it's saved, and by then the person is typing in the next
// box. So a redraw waits for the box being typed in (then reads again: that box was saved too), and gives the focus back.
export let saving = Promise.resolve();   // every save so far, whether it worked or not
export const track = (p) => ((saving = Promise.allSettled([saving, p])), p);
export const SAVED_BOXES = 'input[data-f], textarea[data-f], [data-budget], [data-category-note]';
/** The box being typed in. A date counts as long as it has the focus: it reports a change for every digit. */
export const typingIn = () => {
  const t = document.activeElement;
  return t?.matches(SAVED_BOXES) && t.closest('#fin-tab') && (t.type === 'date' || t.value !== t.defaultValue) ? t : null;
};
export let changes = 0;   // boxes changed so far: one that changed while a redraw was reading makes what it read old
globalThis.document?.addEventListener('change', (e) => { if (e.target.matches?.(SAVED_BOXES)) changes += 1; }, true);
export let boxError = '';   // why the last box couldn't be saved: stays through redraws (an earlier box's save) until the next change
export const showBoxError = (err) => {
  boxError = errorBox(err);
  const at = document.querySelector('#fin-errors');
  if (at) at.innerHTML = boxError;
};
export const typedIn = () => new Promise((done) => {
  const check = () => setTimeout(() => {   // after the box's own "change" has started its save
    if (typingIn()) return;
    for (const type of ['change', 'focusout']) document.removeEventListener(type, check);
    done();
  });
  for (const type of ['change', 'focusout']) document.addEventListener(type, check);
});
/** Gives the focus (and the cursor's place) to the same box after a redraw. */
export let refocus = () => {};
export function rememberFocus() {
  const t = document.activeElement?.closest('#fin-tab') && document.activeElement;
  const { f, budget } = t?.dataset || {};
  const css = CSS.escape;
  const same = t?.id ? `#${css(t.id)}` : f ? `[data-line="${css(t.closest('[data-line]')?.dataset.line || '')}"] [data-f="${css(f)}"]` : budget !== undefined ? `[data-budget="${css(budget)}"]` : '';
  const cursor = cursorOf(t);
  refocus = () => {
    refocus = () => {};
    const now = same && document.querySelector(`#fin-tab ${same}`);
    if (!now || now === document.activeElement) return;
    cursor(now);
  };
}

export const noBoxError = () => { boxError = ''; };

/** The dropdowns budgets can follow (Cost center, Subsystem…). */
export const budgetFields = (config) => requestFields(config).filter((f) => (f.type === 'select' || f.type === 'budget') && f.key !== 'priority' && !f.hidden);

export const stepChip = (key) => `<span class="step-chip step-${esc(stepOf(key).tone)}" title="${esc(stepOf(key).hint)}">${esc(stepOf(key).label)}</span>`;

/** A small menu under a button (B2): entries [{ label, run, danger? }]. Arrow keys, Esc, a click elsewhere. */
export function rowMenu(btn, entries) {
  document.querySelector('.fin-menu')?.remove();
  const pop = document.createElement('div');
  pop.className = 'fin-menu';
  pop.setAttribute('role', 'menu');
  pop.innerHTML = entries.map((x, n) => `<button type="button" role="menuitem" data-n="${n}"${x.danger ? ' class="is-danger"' : ''}>${esc(x.label)}</button>`).join('');
  document.body.append(pop);
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  pop.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
  pop.style.top = `${r.bottom + 4 + h > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
  btn.setAttribute('aria-expanded', 'true');
  const items = [...pop.querySelectorAll('button')];
  items[0]?.focus();
  const close = (back = false) => {
    pop.remove();
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', away);
    if (back) btn.focus();
  };
  const away = (e) => !pop.contains(e.target) && e.target !== btn && close();
  setTimeout(() => document.addEventListener('mousedown', away));
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    close();
    entries[Number(b.dataset.n)].run();
  });
  pop.addEventListener('keydown', (e) => {
    const at = items.indexOf(document.activeElement);
    if (e.key === 'Escape') (e.preventDefault(), close(true));
    else if (e.key === 'ArrowDown') (e.preventDefault(), items[(at + 1) % items.length].focus());
    else if (e.key === 'ArrowUp') (e.preventDefault(), items[(at - 1 + items.length) % items.length].focus());
    else if (e.key === 'Tab') close();
  });
}
