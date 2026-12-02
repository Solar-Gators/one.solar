/**
 * one.solar Inbox (inbox/, the bell): what's waiting on you in every app, in one list (my_inbox, 067), with the
 * selected one beside it, Linear-style. Filters: everything, what needs action, or one app. Opening an item goes to
 * its page in its own app. The number on the bell and in the sidebar is the length of this list.
 */
import { api } from '../api.js';
import { esc, fmtDate } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { safeHref } from '../../../shared/app-switcher.js';
import { setInboxCount, icon } from '../../../shared/frame.js';

const APP_NAMES = { orders: 'Orders', projects: 'Workbench', events: 'Events', evals: 'Solar Evals', sponsors: 'Sponsors', inventory: 'Inventory', finances: 'Finances' };
const KIND_ACTION = { request: 'Open the request', item: 'Open in Workbench', rsvp: 'Answer the invitation', eval: 'Open the evaluation', follow_up: 'Open the sponsor', mention: 'Open the comment' };

let filter = 'all';
let picked = 0;

export async function renderOsInbox(el) {
  const rows = (await api.myInbox()).filter((r) => safeHref(r.href));
  setInboxCount(rows.length);
  const apps = [...new Set(rows.map((r) => r.app))];
  const draw = () => {
    const shown = rows.filter((r) => filter === 'all' || (filter === 'urgent' ? r.urgent : r.app === filter));
    picked = Math.min(picked, Math.max(shown.length - 1, 0));
    const sel = shown[picked];
    const chip = (key, label, n) => `<button type="button" class="os-chip" data-filter="${esc(key)}" aria-pressed="${filter === key}">${esc(label)}${n ? ` <span class="os-chip-n">${n}</span>` : ''}</button>`;
    el.innerHTML = `
      <div class="page-header"><div><h1>Inbox</h1><p class="subtitle">What's waiting on you in every app.</p></div></div>
      <div class="os-inbox">
        <section class="os-inbox-list" aria-label="Waiting on you">
          <div class="os-inbox-filters" role="group" aria-label="Show">
            ${chip('all', 'All', rows.length)}${chip('urgent', 'Needs action', rows.filter((r) => r.urgent).length)}
            ${apps.map((a) => chip(a, APP_NAMES[a] || a, rows.filter((r) => r.app === a).length)).join('')}
          </div>
          ${shown.length ? `<ul role="listbox" aria-label="Items">${shown.map((r, i) => `<li role="option" aria-selected="${i === picked}" data-i="${i}" tabindex="${i === picked ? 0 : -1}" class="os-inbox-row${r.urgent ? ' is-urgent' : ''}">
              <span class="os-inbox-dot" aria-hidden="true"></span>
              <span class="os-inbox-main">
                <span class="os-inbox-meta"><span>${esc(APP_NAMES[r.app] || r.app)}</span>${r.due ? `<span class="os-inbox-when">${esc(fmtDate(r.due))}</span>` : ''}</span>
                <span class="os-inbox-title">${esc(r.title)}</span>
                <span class="os-inbox-note">${esc(r.note || '')}</span>
              </span>
              ${r.count ? `<span class="os-count">${esc(r.count)}</span>` : ''}
            </li>`).join('')}</ul>`
            : `<p class="os-inbox-clear">${icon('mywork', 18)} ${filter === 'all' ? "You're all caught up. Nothing is waiting on you in any app." : 'Nothing here.'}</p>`}
        </section>
        <section class="os-inbox-preview card" aria-live="polite">${sel ? `
          <p class="eyebrow">${esc(APP_NAMES[sel.app] || sel.app)}${sel.urgent ? ' · <strong class="os-urgent">Needs action</strong>' : ''}</p>
          <h2>${esc(sel.title)}</h2>
          <p>${esc(sel.note || '')}</p>
          ${sel.due ? `<p class="muted small">${sel.urgent ? 'Since' : 'Date'}: ${esc(fmtDate(sel.due))}</p>` : ''}
          <div class="form-actions"><a class="btn btn-primary" href="${esc(appUrl(safeHref(sel.href)))}">${esc(KIND_ACTION[sel.kind] || 'Open')}</a></div>
          <p class="muted small">Tip: <kbd>J</kbd> / <kbd>K</kbd> move through the list, <kbd>Enter</kbd> opens.</p>` : '<p class="muted">Pick something on the left.</p>'}
        </section>
      </div>`;
  };
  draw();
  el.addEventListener('click', (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) { filter = f.dataset.filter; picked = 0; draw(); return; }
    const row = e.target.closest('[data-i]');
    if (row) {
      picked = Number(row.dataset.i);
      draw();
      // Phones show one column: open the item straight away.
      if (matchMedia('(max-width: 760px)').matches) el.querySelector('.os-inbox-preview .btn-primary')?.click();
      else el.querySelector('[data-i][tabindex="0"]')?.focus();
    }
  });
  el.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select')) return;
    const n = el.querySelectorAll('[data-i]').length;
    if (!n) return;
    if (['j', 'ArrowDown'].includes(e.key)) picked = Math.min(picked + 1, n - 1);
    else if (['k', 'ArrowUp'].includes(e.key)) picked = Math.max(picked - 1, 0);
    else if (e.key === 'Enter' && e.target.closest('[data-i]')) return el.querySelector('.os-inbox-preview .btn-primary')?.click();
    else return;
    e.preventDefault();
    draw();
    el.querySelector('[data-i][tabindex="0"]')?.focus();
  });
}
