/**
 * Requests page: this season's requests (or a past season), filterable and sortable.
 * Columns, filters and the default sort come from Admin → Lists, layout & Excel (js/listColumns.js).
 * On top: your own requests that need you (from any season). Newcomers start on Home.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { softReads, esc, requestTable, sortSelect, bindRowLinks, bindSorting, sortRows, statusBadge, selfApprovedTag, stepTag, takeFlash, introText, pageTabs, moreMenu } from '../ui.js';
import { listColumns, listSort, listFilters, OPEN } from '../listColumns.js';
import { listBar, bindListBar, rememberedFilters, rememberedGroup, setListCount } from '../listBar.js';
import { filterSheet } from '../../../shared/filter-sheet.js';
import { bindPeek } from '../peek.js';
import { withReceive, bindReceive } from './receiveButtons.js';

// Kept while navigating around the app; the filters are also remembered in this browser (listBar.js).
// season '' means "the current season"; values holds each filter's choice (null: not read from the browser yet).
const state = { season: '', q: '', values: null, sort: null, sortFrom: '', group: null };
const PAGE = 100;

/** Everything a search can match: IDs, names, vendors, items, part numbers, ticket #, custom answers. */
function searchText(r) {
  return [
    r.request_number, r.title, r.requester, ...r.vendors, ...Object.values(r.data || {}),
    r.order?.department_order_number,
    ...r.items.flatMap((i) => [i.item_name, i.part_number, ...Object.values(i.data || {})]),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export async function renderRequestList(el, { config, rerender }) {
  const season = state.season || config.season;
  const load = softReads();
  const [all, seasons, mine, watched] = await Promise.all([
    api.listRequests(null, { season }),
    api.listSeasons(),
    load(api.listMyUnfinished(auth.user.id), [], 'your drafts'),
    load(api.listMyWatchedRequestIds(auth.user.id), [], 'which requests you watch'),
  ]);
  const watching = new Set(watched);
  const seasonList = [...new Set([config.season, ...seasons])].filter(Boolean).sort().reverse();
  const isCurrent = season === config.season;
  for (const r of all) r._search = searchText(r);

  const columns = listColumns('requests', config);
  const filters = listFilters(config);
  state.values ||= rememberedFilters('requests', filters);
  // Start from the configured default sort; re-apply it if an admin changes the default.
  const defaultSort = listSort('requests', config);
  const defaultKey = `${defaultSort.key}:${defaultSort.dir}`;
  if (!state.sort || state.sortFrom !== defaultKey || !columns.some((c) => c.key === state.sort.key)) {
    state.sort = { ...defaultSort };
    state.sortFrom = defaultKey;
  }

  // Views (tabs above the list): ready-made filter sets, each with its count. Only the filters this list shows.
  const has = (k) => filters.some((f) => f.key === k);
  const hasStatus = (s) => filters.find((f) => f.key === 'status')?.options.some(([v]) => v === s);
  const views = [
    has('status') && { key: 'open', label: 'All open', values: { status: OPEN } },
    has('owner') && { key: 'mine', label: 'Mine', values: { owner: 'mine' } },
    hasStatus('Submitted') && { key: 'approve', label: 'Waiting for approval', values: { status: 'Submitted' } },
    hasStatus('Approved') && { key: 'order', label: 'To order', values: { status: 'Approved' } },
    hasStatus('Ordered') && { key: 'ordered', label: 'Ordered', values: { status: 'Ordered' } },
    { key: 'all', label: 'All', values: {} },
  ].filter(Boolean);
  const ctx = { userId: auth.user.id, watching };
  const count = (values) => all.filter((r) => filters.every((f) => !values[f.key] || f.match(r, values[f.key], ctx))).length;
  // Display → Group by: status (default) or any of the list's filters.
  const groupOptions = filters.filter((f) => f.value && f.key !== 'owner').map((f) => [f.key, f.label]);
  state.group ??= rememberedGroup('requests', groupOptions, groupOptions.some(([k]) => k === 'status') ? 'status' : '');
  const groupFilter = () => filters.find((f) => f.key === state.group);
  const grouping = () => {
    const f = groupFilter();
    if (!f) return null;
    return {
      of: f.value,
      order: f.options.map(([v]) => v).filter((v) => v !== OPEN),
      head: (k) => (f.key === 'status' ? statusBadge(k) : k ? esc(f.options.find(([v]) => v === k)?.[1] || k) : `<span class="muted">No ${esc(f.label.toLowerCase())}</span>`),
    };
  };

  // Your requests that need you: sent back for changes first, then drafts. Any season.
  const needsYou = [...mine].sort((a, b) => (a.status === b.status ? 0 : a.status === 'Changes Requested' ? -1 : 1));
  const needsYouStrip = needsYou.length
    ? `<section class="card needs-you">
        <h2>Needs your action</h2>
        <ul class="needs-list">${needsYou
          .map(
            (r) => `<li>
              <a href="#/requests/${esc(r.request_number)}"><span class="mono small">${esc(r.request_number)}</span> ${esc(r.title || 'Untitled request')}</a>
              ${statusBadge(r.status)}${stepTag(r)}${selfApprovedTag(r)}
              <span class="muted small">${r.status === 'Changes Requested' ? `${esc(r.latest_approval?.approver || 'A reviewer')} asked for changes` : 'Not submitted yet'}${r.season && r.season !== config.season ? ` · ${esc(r.season)} season` : ''}</span>
            </li>`
          )
          .join('')}</ul>
      </section>`
    : '';

  el.innerHTML = `
    ${takeFlash()}
    ${load.note()}
    <div class="page-header">
      <div>
        <h1>Requests</h1>
        <p class="subtitle">${isCurrent ? introText('requests', `Purchase requests for the ${esc(season)} season.`) : `Past season: ${esc(season)}.`}</p>
      </div>
      <div class="card-actions"><a class="btn btn-primary" href="#/new">+ New request</a>${moreMenu(['<a href="#/export">Download Excel</a>'])}</div>
    </div>
    ${pageTabs('requests', 'requests')}
    ${needsYouStrip}
    ${isCurrent ? '' : `<div class="alert alert-info small">You're looking at <strong>${esc(season)}</strong>. <a href="#" id="back-current">Back to ${esc(config.season)}</a></div>`}
    ${listBar({
      id: 'requests', views, count, group: groupOptions.length ? { options: groupOptions, value: state.group } : null,
      q: state.q, placeholder: 'Search ID, title, person, vendor, item, part #, ticket #…', filters, values: state.values, searchAttr: 'id="q"',
      extra: `${seasonList.length > 1 ? `<select id="season" class="list-bar-select" aria-label="Season">${seasonList.map((s) => `<option value="${esc(s)}" ${s === season ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>` : ''}<label class="sheet-only"><span>Sort by</span>${sortSelect(columns, state.sort)}</label>`,
    })}
    <div id="results" class="two-line"></div>`;

  let limit = PAGE;
  let sheet = null;   // phones: the filters open from one button
  const apply = () => {
    const words = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = all.filter(
      (r) => filters.every((f) => !state.values[f.key] || f.match(r, state.values[f.key], ctx)) && words.every((w) => r._search.includes(w))
    );
    setListCount(el, rows.length, all.length);
    sheet?.set({ n: filters.filter((f) => state.values[f.key]).length, done: `Show ${rows.length} request${rows.length === 1 ? '' : 's'}` });
    const results = el.querySelector('#results');
    if (!rows.length && state.values.owner === 'mine' && !all.some((r) => r.created_by === auth.user.id) && !words.length) {
      results.innerHTML = `<div class="empty">You haven't made a request ${isCurrent ? 'this season' : 'in this season'} yet.
        <div><a class="btn btn-primary btn-sm" href="#/new">+ New Request</a></div></div>`;
      return;
    }
    const sorted = sortRows(rows, columns, state.sort);
    results.innerHTML =
      requestTable(
        sorted.slice(0, limit),
        withReceive(columns, sorted.slice(0, limit), config),
        all.length ? 'No requests match these filters.' : isCurrent ? 'No requests yet this season. Create one with “New Request”.' : 'No requests in this season.',
        state.sort,
        grouping()
      ) + (rows.length > limit ? `<p class="center"><button type="button" class="btn" id="more">Show ${Math.min(PAGE, rows.length - limit)} more</button></p>` : '');
  };

  el.querySelector('#q').addEventListener('input', (e) => {
    state.q = e.target.value;
    limit = PAGE;
    apply();
  });
  bindListBar(el, {
    id: 'requests', filters, values: state.values, views, count,
    onChange: () => ((limit = PAGE), apply()),
    onGroup: (g) => ((state.group = g), apply()),
  });
  el.querySelector('#results').addEventListener('click', (e) => {
    if (e.target.id !== 'more') return;
    limit += PAGE;
    apply();
  });
  // Changing season loads that season's requests.
  el.querySelector('#season')?.addEventListener('change', (e) => {
    state.season = e.target.value === config.season ? '' : e.target.value;
    rerender();
  });
  el.querySelector('#back-current')?.addEventListener('click', (e) => {
    e.preventDefault();
    state.season = '';
    rerender();
  });

  bindReceive(el.querySelector('#results'), rerender);
  bindSorting(el.querySelector('#results'), state.sort, columns, apply);
  bindSorting(el.querySelector('.list-bar'), state.sort, columns, apply);
  sheet = filterSheet(el.querySelector('.list-bar'), {
    key: 'requests',
    clear: () => el.querySelector('.list-bar [data-unfilter="*"]')?.click(),
  });
  bindPeek(el.querySelector('#results'), { ctx: { config, rerender } });   // a click opens the request beside the list
  bindRowLinks(el);
  apply();
}
