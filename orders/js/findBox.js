/**
 * A search box with suggestions under it as you type (settings in Admin, "Who can do this?"). Arrow keys move, Enter opens the
 * marked one, Esc closes, then empties. A page puts findBox() in its HTML; everything listens here once, so it keeps working
 * after a redraw.
 *
 *   addFinder('who', { rows: (q) => [{ html, attrs?, href? }], none: (q) => html, pick: (row, box, event) => {} });
 *   findBox({ source: 'who', label: 'Who can do this?', placeholder: 'Type a name' })
 */
import { esc } from './ui.js';

const sources = {};
export const addFinder = (name, finder) => (sources[name] = finder);

export const findBox = ({ source, label, placeholder, big = false }) => `<div class="set-find${big ? ' is-big' : ''}" data-find-box="${esc(source)}" role="search">
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4"/></svg>
  <input type="text" inputmode="search" enterkeyhint="go" role="combobox" aria-label="${esc(label)}" aria-autocomplete="list" aria-expanded="false" aria-controls="find-${esc(source)}"
    placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false"${source === 'settings' ? ' data-shortcut="search"' : ''}>
  <div class="set-results" id="find-${esc(source)}" role="listbox" aria-label="${esc(label)}" hidden></div></div>`;

let at = 0;
const boxOf = (node) => node?.closest?.('[data-find-box]');
const rowsIn = (box) => [...box.querySelectorAll('[role="option"]')];

export function draw(box) {
  const input = box.querySelector('input');
  const list = box.querySelector('.set-results');
  const source = box.dataset.findBox;
  const q = input.value.trim();
  const rows = q ? sources[source].rows(q) : [];
  list.innerHTML = rows.map((r, i) => `<${r.href ? 'a' : 'div'} role="option" id="find-${source}-${i}" tabindex="-1" aria-selected="${i === at}"${r.href ? ` href="${esc(r.href)}"` : ''} ${r.attrs || ''}>${r.html}</${r.href ? 'a' : 'div'}>`).join('')
    || `<p role="status">${q ? sources[source].none(q) : ''}</p>`;
  list.hidden = !q;
  input.setAttribute('aria-expanded', String(Boolean(q)));
  if (rows.length) input.setAttribute('aria-activedescendant', `find-${source}-${at}`);
  else input.removeAttribute('aria-activedescendant');
}
export function shut(box) {
  box.querySelector('.set-results').hidden = true;
  box.querySelector('input').setAttribute('aria-expanded', 'false');
  box.querySelector('input').removeAttribute('aria-activedescendant');
}
/** The box again with these words and what they find. */
export function searchFor(box, words) {
  const input = box.querySelector('input');
  input.value = words;
  at = 0;
  input.focus();
  draw(box);
}
function mark(box, i) {
  const rows = rowsIn(box);
  if (!rows.length) return;
  at = (i + rows.length) % rows.length;
  rows.forEach((r, n) => r.setAttribute('aria-selected', String(n === at)));
  rows[at].scrollIntoView({ block: 'nearest' });
  box.querySelector('input').setAttribute('aria-activedescendant', rows[at].id);
}

if (typeof document !== 'undefined') {
  document.addEventListener('input', (e) => boxOf(e.target) && ((at = 0), draw(boxOf(e.target))));
  document.addEventListener('focusin', (e) => {
    const box = boxOf(e.target);
    if (box && e.target.matches('input') && e.target.value.trim() && box.querySelector('.set-results').hidden) ((at = 0), draw(box));
    document.querySelectorAll('[data-find-box]').forEach((b) => b !== box && shut(b));
  });
  document.addEventListener('pointerdown', (e) => document.querySelectorAll('[data-find-box]').forEach((b) => b !== boxOf(e.target) && shut(b)));
  document.addEventListener('keydown', (e) => {
    const box = boxOf(e.target);
    if (!box || !e.target.matches('input') || e.isComposing) return;
    const list = box.querySelector('.set-results');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (e.preventDefault(), list.hidden ? draw(box) : mark(box, at + (e.key === 'ArrowDown' ? 1 : -1)));
    else if (e.key === 'Enter') (e.preventDefault(), !list.hidden && rowsIn(box)[at]?.click());
    else if (e.key === 'Escape' && (e.target.value || !list.hidden)) {
      e.preventDefault();
      e.stopPropagation();
      if (list.hidden) e.target.value = '';
      else shut(box);
    }
  });
  document.addEventListener('mousemove', (e) => {
    const row = e.target.closest?.('.set-results [role="option"]');
    if (row && row.getAttribute('aria-selected') !== 'true') mark(boxOf(row), rowsIn(boxOf(row)).indexOf(row));
  });
  document.addEventListener('click', (e) => {
    const row = e.target.closest?.('.set-results [role="option"]');
    if (!row) return;
    const box = boxOf(row);
    sources[box.dataset.findBox].pick?.(row, box, e);
    shut(box);
  });
}
