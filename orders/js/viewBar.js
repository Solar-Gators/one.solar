/**
 * The one row above a list or a board: on the left the quick buttons and the count, on the right search and one "View ▾" button
 * with everything else that changes what the page shows. The button names what is on ("View: Monday check-in", "View: only mine, 2 filters").
 * Every list has it through listBar.js; Board, List, Backlog and Calendar in Workbench through workBar (views/projects/kit.js).
 *
 *   el.innerHTML = viewBar({ quickHtml, leftHtml, searchHtml, words: ['only mine'], parts: [['Show only', html], ['How it looks', html]] });
 *   bindViewBar(el.querySelector('.view-bar'));
 *   sayView(bar, words)      after a choice that doesn't draw the bar again
 *
 * The quick buttons are quickButton() everywhere, also where there is no row (Inbox, CE Scope Map): one look, .quick-btn in
 * shared/onesolar.css.
 *
 * key: a page that draws itself again after each choice keeps the panel open for the next one, with the cursor where it was.
 * wide: two columns. attrs, cls: on the row. leftHtml: after the quick buttons (the count, the filters in use). afterHtml: after the View button.
 * On phones shared/filter-sheet.js takes the same row apart: one Filter button, and the rest opens from the bottom.
 */
import { esc } from './ui.js';
import { whenShown } from '../../shared/filter-sheet.js';

const CONTROLS = 'select, input, button';
let keep = null;        // { key, n }: the panel is open, and the cursor was on its nth control
let bound = false;

const label = (words) => `<span class="view-on">${words.length ? `View: ${esc(words.join(', '))}` : 'View'}</span><span aria-hidden="true">▾</span>`;
const hint = (words) => (words.length ? `This page is changed by: ${words.join(', ')}` : 'Filters, grouping and saved views');
/** "2 filters" */
export const filtersOn = (n) => (n ? [`${n} filter${n === 1 ? '' : 's'}`] : []);

/**
 * A button that filters a list in one press; on = pressed. n: how many it finds (left out when it isn't known), mark: a class on
 * that number (is-late, is-zero), icon: html, attrs: its data-attributes, cls: what the page calls it.
 */
export const quickButton = (words, { n, on = false, attrs = '', cls = '', mark = '', icon = '', title = '' } = {}) =>
  `<button type="button" class="quick-btn${cls ? ` ${cls}` : ''}" ${attrs} aria-pressed="${!!on}"${title ? ` title="${esc(title)}"` : ''}>${icon}${esc(words)}${n === undefined || n === null ? '' : ` <b${mark ? ` class="${mark}"` : ''}>${n}</b>`}</button>`;

/** A control in the panel, with its name before it. */
export const viewField = (name, controlHtml) => `<label><span>${esc(name)}</span>${controlHtml}</label>`;
/** Less-used actions, as links: [[data-attribute, label], …] (empty ones are left out). */
export const viewLinks = (items) => (items.some(Boolean) ? `<div class="view-links">${items.filter(Boolean).map(([attr, l]) => `<button type="button" ${attr}>${l}</button>`).join('')}</div>` : '');

export function viewBar({ key = '', cls = '', attrs = '', quickHtml = '', leftHtml = '', searchHtml, words = [], parts, wide = false, afterHtml = '' }) {
  const shown = parts.filter((p) => p?.[1]);
  if (key && !keep) {   // the page draws itself again by itself (its data came in) while the panel is open: it stays open
    const now = [...document.querySelectorAll('.view-menu[open]')].find((m) => m.dataset.viewMenu === key && !m.closest('.fs-body'));
    if (now) keep = { key, n: [...now.querySelectorAll(`.view-panel :is(${CONTROLS})`)].indexOf(document.activeElement) };
  }
  return `<div class="view-bar${cls ? ` ${cls}` : ''}" ${attrs}>${quickHtml || leftHtml ? `<div class="view-left">${quickHtml}${leftHtml}</div>` : ''}${searchHtml}
    ${shown.length ? `<details class="view-menu" data-view-menu="${esc(key)}"${keep && keep.key === key ? ' open' : ''}><summary class="btn btn-sm${words.length ? ' is-on' : ''}" title="${esc(hint(words))}">${label(words)}</summary>
      <div class="view-panel${wide ? ' is-wide' : ''}">${shown.map(([name, html]) => `<div class="view-part"><p>${esc(name)}</p>${html}</div>`).join('')}</div></details>` : ''}${afterHtml}</div>`;
}
export function sayView(bar, words) {
  const s = bar.querySelector('.view-menu > summary');
  if (!s) return;
  s.innerHTML = label(words);
  s.title = hint(words);
  s.classList.toggle('is-on', !!words.length);
}

/** The panel, under its button, inside the page and no longer than the screen. */
function place(menu) {
  const panel = menu.querySelector('.view-panel');
  if (!menu.open || menu.closest('.fs-body')) return;
  panel.style.translate = '';
  panel.style.maxHeight = `${Math.max(180, innerHeight - menu.getBoundingClientRect().bottom - 18)}px`;
  const over = Math.max(8, menu.parentElement.getBoundingClientRect().left) - panel.getBoundingClientRect().left;
  if (over > 0) panel.style.translate = `${over}px 0`;
}

export function bindViewBar(bar) {
  const menu = bar?.querySelector('.view-menu');
  if (!menu) return;
  const panel = menu.querySelector('.view-panel'), key = menu.dataset.viewMenu;
  const nth = (t) => [...panel.querySelectorAll(CONTROLS)].indexOf(t);
  if (keep) {
    const { n } = keep;
    const mine = keep.key === key;
    keep = null;
    if (mine) whenShown(menu, () => {
      place(menu);
      if (document.activeElement === document.body && !menu.closest('.fs-body')) (panel.querySelectorAll(CONTROLS)[n] || menu.querySelector('summary')).focus({ preventScroll: true });
    });
  }
  menu.addEventListener('toggle', () => (menu.open ? place(menu) : (keep = null)));
  // A choice in it draws the page again: open for the next one. Not after another saved view, which is a page of its own.
  if (key) {
    const stay = (e) => { if (menu.open && !e.target.matches('[data-view-pick]')) keep = { key, n: nth(e.target) }; };
    panel.addEventListener('input', (e) => (e.target.matches('[data-view-pick]') ? (menu.open = false) : e.target.matches('select, input[type="checkbox"]') && stay(e)), true);
    panel.addEventListener('click', (e) => e.target.closest('[data-clear-filters]') && stay(e), true);
  }
  panel.addEventListener('click', (e) => { if (e.target.closest('button') && !e.target.closest('[data-clear-filters], [data-unfilter]')) menu.open = false; });
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !menu.open || menu.closest('.fs-body')) return;
    e.stopPropagation();
    menu.open = false;
    menu.querySelector('summary').focus();
  });
  if (bound) return;
  bound = true;
  document.addEventListener('click', (e) => document.querySelectorAll('details:is(.view-menu, .list-display)[open]').forEach((d) => { if (!d.contains(e.target) && e.target.isConnected) d.open = false; }));
  addEventListener('resize', () => document.querySelectorAll('.view-menu[open]').forEach(place));
  addEventListener('hashchange', () => { keep = null; });
}
