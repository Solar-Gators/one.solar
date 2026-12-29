/**
 * Esc, Cancel or Back on a half-filled pop-up asks before what was typed is thrown away. An untouched one closes at once.
 * It works by itself for every <dialog> on a page that loads this file (error-reporter.js does, so all of them):
 *   - "touched" means something in it was typed, ticked or picked and isn't back to what it was;
 *   - Cancel is a button with data-cancel, data-close, value="cancel" or an id ending in -cancel;
 *   - Back on a page is keepPlace.js, and beside a list peek.js: both call closeAsking().
 *
 *   touched(dialog)      changed by a button instead of a field (a row added, an icon picked)
 *   kept(dialog)         what was in it is saved, though it stays open
 *   closeAsking(dialog)  close it, asking first if it's half filled in
 */
import { ask } from './ask.js';

const OWN = '.ask-dialog, .pm-cmd, .ppl-panel';   // a question, a search box, and a pop-up that asks its own question
const CANCEL = '[data-cancel], [data-close], [data-pick-cancel], [data-report-cancel], [id$="-cancel"], [value="cancel"]';

const half = new WeakMap();   // dialog → Map(field → what was in it before, or null: changed, whatever it says now)
const before = new WeakMap();   // field → what was in it when they came to it

const valueOf = (f) => (f.isContentEditable ? f.closest('.rt')?.querySelector('.rt-src')?.value ?? `${f.textContent.trim()}${f.querySelectorAll('img').length}`
  : ['checkbox', 'radio'].includes(f.type) ? String(f.checked) : f.multiple && f.options ? [...f.selectedOptions].map((o) => o.value).join('\n') : f.value);
const fieldOf = (el) => el.closest?.('[contenteditable="true"]') || el;

export function touched(dialog, field = dialog, was = null) {
  if (!half.has(dialog)) half.set(dialog, new Map());
  const fields = half.get(dialog);
  if (!fields.has(field)) fields.set(field, was);
}
export const kept = (dialog) => void half.delete(dialog);
/** A field that's gone (the pop-up went on to its next step) still counts: it was filled in. */
const halfFilled = (dialog) => [...half.get(dialog) || []].some(([f, was]) => was === null || !f.isConnected || valueOf(f) !== was);

/** The pop-up on top, or undefined. */
export const topDialog = () => [...document.querySelectorAll('dialog[open]')].at(-1);

const mayClose = async (dialog) => {
  if (dialog.matches(OWN) || !halfFilled(dialog)) return true;
  const gone = new AbortController();   // it finished saving meanwhile, or the page was left: nothing to ask any more
  dialog.addEventListener('close', () => gone.abort(), { signal: gone.signal });
  addEventListener('hashchange', () => gone.abort(), { signal: gone.signal });
  const yes = await ask({ title: 'Close without saving?', text: 'What you filled in will be lost.', ok: 'Close without saving', cancel: 'Keep editing', danger: true, until: gone.signal });
  gone.abort();
  if (yes) kept(dialog);
  return yes;
};

export async function closeAsking(dialog) {
  if (!(await mayClose(dialog)) || !dialog.open) return;
  if (dialog.dispatchEvent(new Event('cancel', { cancelable: true })) && dialog.open) dialog.close();   // as Esc does: some tidy up then
}

if (globalThis.document) {
  document.addEventListener('focusin', (e) => {
    const f = fieldOf(e.target);
    if (f.closest?.('dialog') && !before.has(f) && (f.isContentEditable || 'value' in f)) before.set(f, valueOf(f));
  }, true);
  for (const type of ['input', 'change']) document.addEventListener(type, (e) => {
    const dialog = e.target.closest?.('dialog');
    if (!dialog || e.target.closest('.pm-pick') || dialog.matches(OWN)) return;   // (the search box of a list to pick from)
    // a picker says "change" on its box itself; other events made by code aren't the person
    if (!e.isTrusted && (type === 'input' || 'value' in e.target)) return;
    const f = fieldOf(e.target);
    touched(dialog, f, before.get(f) ?? null);
  }, true);
  document.addEventListener('close', (e) => half.delete(e.target), true);   // the same pop-up opened again starts clean

  addEventListener('click', async (e) => {
    const button = e.target.closest?.('dialog button');
    const dialog = button?.closest('dialog');
    if (!button?.matches(CANCEL) || button.closest('.pm-pick') || dialog.matches(OWN) || !halfFilled(dialog)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (await mayClose(dialog) && button.isConnected) button.click();
  }, true);
  // Esc, after whatever is open in the pop-up had it (a list of names closes first). Not left to "cancel": a browser lets that
  // be stopped only once in a row.
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    const dialog = topDialog();
    if (!dialog || dialog.matches(OWN) || !halfFilled(dialog)) return;
    e.preventDefault();
    if (!e.repeat) closeAsking(dialog);
  });
  // a phone's Back button or gesture
  document.addEventListener('cancel', (e) => {
    if (!e.target.matches?.('dialog') || e.target.matches(OWN) || !halfFilled(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeAsking(e.target);
  }, true);
  // closing the tab, or Back into another app: only the browser's own question is possible there
  addEventListener('beforeunload', (e) => {
    const dialog = topDialog();
    if (!dialog || dialog.matches(OWN) || !halfFilled(dialog) || dialog.querySelector('[type="submit"]:disabled')) return;
    e.preventDefault();
    e.returnValue = '';
  });
}
