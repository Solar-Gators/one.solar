/**
 * Archive: old order sheets imported from Excel, searchable (click a row to see every original column). A tab on Requests
 * once something was imported (Orders → Settings → Import old orders); without any, its address opens Requests with every
 * season. Requests made on this site stay on Requests: View → Season.
 */
import { api } from '../api.js';
import { esc, fmtMoney, listDate, introText, pageTabs } from '../ui.js';
import { listBar, bindListBar, rememberedFilters, setListCount } from '../listBar.js';
import { vendorTile } from '../../../shared/look.js';

// Filters persist while moving around the app.
const filters = { q: '', values: null };   // kept while navigating around the app; the filters are also remembered (listBar.js)
const PAGE = 200;

/** Who sold it: the old sheet's own Vendor column. */
const vendorOf = (r) => Object.entries(r.fields || {}).find(([k, v]) => /^vendor\b/i.test(k) && v && !/https?:/i.test(v))?.[1] || '';

export async function renderArchive(el) {
  const [imports, rows] = await Promise.all([
    api.listArchiveImports(),
    api.listArchive(),
  ]);
  const columnsByImport = Object.fromEntries(imports.map((i) => [i.id, i.columns]));
  for (const r of rows) r._search = Object.values(r.fields).join(' ').toLowerCase();
  const seasons = [...new Set(rows.map((r) => r.season))].sort().reverse();

  if (!rows.length) return location.replace('#/requests?season=every');   // nothing was imported: past seasons are there

  const distinct = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  const opts = (list) => list.map((v) => [v, v]);
  const barFilters = [
    { key: 'season', label: 'Season', all: 'All seasons', options: opts(seasons) },
    { key: 'subteam', label: 'Subsystem', all: 'All subsystems', options: opts(distinct('subteam')) },
    { key: 'status', label: 'Status', all: 'Any status', options: opts(distinct('status')) },
  ];
  const values = filters.values ||= rememberedFilters('archive', barFilters);
  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Archive</h1>
        ${introText('archive', '') ? `<p class="subtitle">${introText('archive', '')}</p>` : ''}
      </div>
    </div>
    ${pageTabs('requests', 'archive')}
    ${listBar({ q: filters.q, placeholder: 'Search anything: item, vendor, part #, person, ticket…', filters: barFilters, values })}
    <p class="muted small" id="summary"></p>
    <div id="results"></div>`;

  let limit = PAGE;

  const detail = (r) => {
    const cols = columnsByImport[r.import_id] || Object.keys(r.fields);
    const cells = cols
      .filter((c) => r.fields[c])
      .map((c) => {
        const v = r.fields[c];
        const url = v.match(/https?:\/\/\S+/)?.[0]?.replace(/[)\]]+$/, '');
        return `<div><dt>${esc(c)}</dt><dd>${esc(v)}${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">↗</a>` : ''}</dd></div>`;
      })
      .join('');
    return `<tr class="archive-detail"><td colspan="8"><dl class="meta-grid">${cells}</dl>
      <p class="muted small">${esc(r.season)} · row ${r.row_number} of the original sheet</p></td></tr>`;
  };

  const apply = () => {
    const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = rows.filter(
      (r) =>
        (!values.season || r.season === values.season) &&
        (!values.subteam || r.subteam === values.subteam) &&
        (!values.status || r.status === values.status) &&
        words.every((w) => r._search.includes(w))
    );
    const total = hits.reduce((s, r) => s + (Number(r.cost) || 0), 0);
    setListCount(el, hits.length, rows.length, 'rows');
    el.querySelector('#summary').textContent = `${fmtMoney(total)} in total`;

    const shown = hits.slice(0, limit);
    el.querySelector('#results').innerHTML = hits.length
      ? `<div class="table-wrap"><table class="table archive-table stack-mobile">
          <thead><tr><th>Season</th><th>Date</th><th>Requester</th><th>Subsystem</th><th class="th-item">Item</th>
            <th class="num">Cost</th><th>Status</th><th>Ticket</th></tr></thead>
          <tbody>${shown
            .map(
              (r) => `<tr class="clickable" data-id="${esc(r.id)}" tabindex="0" aria-expanded="false">
                <td class="nowrap" data-label="Season">${esc(r.season)}</td>
                <td class="nowrap" data-label="Date">${r.order_date ? listDate(r.order_date) : esc(r.fields?.Date || '—')}</td>
                <td data-label="Requester">${esc(r.requester || '—')}</td>
                <td data-label="Subsystem">${esc(r.subteam || '—')}</td>
                <td class="cell-title cell-primary" data-label=""><span class="title-line">${vendorOf(r) ? vendorTile(vendorOf(r), { size: 'sm' }) : ''}<span class="title-link" title="${esc(r.item || '')}">${esc(r.item || '—')}</span></span></td>
                <td class="num" data-label="Cost">${r.cost === null ? '—' : fmtMoney(r.cost)}</td>
                <td data-label="Status">${esc(r.status || '—')}</td>
                <td data-label="Ticket">${esc(r.ticket || '—')}</td>
              </tr>`
            )
            .join('')}</tbody></table></div>
        ${hits.length > limit ? `<p class="center"><button type="button" class="btn" id="more">Show ${Math.min(PAGE, hits.length - limit)} more</button></p>` : ''}`
      : '<div class="empty">No archived orders match.</div>';
  };

  const toggle = (tr) => {
    const row = rows.find((r) => r.id === tr.dataset.id);
    const open = tr.nextElementSibling?.classList.contains('archive-detail');
    if (open) tr.nextElementSibling.remove();
    else tr.insertAdjacentHTML('afterend', detail(row));
    tr.setAttribute('aria-expanded', String(!open));
  };

  el.addEventListener('click', (e) => {
    if (e.target.id === 'more') {
      limit += PAGE;
      apply();
      return;
    }
    if (e.target.closest('a')) return;
    const tr = e.target.closest('tr[data-id]');
    if (tr) toggle(tr);
  });
  el.addEventListener('keydown', (e) => {
    const tr = e.target.closest?.('tr[data-id]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      toggle(tr);
    }
  });
  el.querySelector('[data-list-q]').addEventListener('input', (e) => ((filters.q = e.target.value), (limit = PAGE), apply()));
  bindListBar(el, { id: 'archive', filters: barFilters, values, onChange: () => ((limit = PAGE), apply()) });

  apply();
}
