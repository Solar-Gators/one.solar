/**
 * Requests page: this season's requests (or a past season, or every season), filterable and sortable.
 * Columns, filters and the default sort come from Admin → Lists, layout & Excel (js/listColumns.js).
 * On top: your own requests that need you (from any season). Newcomers start on Home.
 * The address keeps the filters once they're changed (#/requests?status=Approved&subsystem=Battery), so a link opens the
 * same list. A Space's money card also links here with its own two: subsystem_id= and numbers= (LINK_FILTERS).
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { softReads, esc, fmtMoney, requestTable, sortSelect, bindRowLinks, bindSorting, sortRows, statusBadge, takeFlash, introText, pageTabs, moreMenu } from '../ui.js';
import { listColumns, listSort, listFilters, availableFilters, OPEN } from '../listColumns.js';
import { listBar, bindListBar, rememberedFilters, rememberedGroup, setListCount } from '../listBar.js';
import { filterSheet } from '../../../shared/filter-sheet.js';
import { bindPeek } from '../peek.js';
import { withReceive, statusSaidAbove, bindReceive } from './receiveButtons.js';
import { team, approversOf, firstName } from '../journey.js';
import { rows as rowList, yourTurn } from '../requestRows.js';
import { face, vendorTile } from '../../../shared/look.js';
import { appTitle } from '../../../shared/icons.js';

// Kept while navigating around the app; the filters are also remembered in this browser (listBar.js).
// season '' means "the current season", EVERY all of them; values holds each filter's choice (null: not read from the browser yet).
const state = { season: '', q: '', values: null, sort: null, sortFrom: '', group: null, linked: false, limit: 0, of: '' };
// a Space's money card asks for several statuses at once: status=@spent, or @sent for everything it counts
const SEVERAL = { '@spent': ['Ordered or received', ['Ordered', 'Received']], '@sent': ['Sent in, not refused', ['Submitted', 'Approved', 'Ordered', 'Received']] };
const PAGE = 100;
const EVERY = 'every';
const UUID = /^[0-9a-f-]{36}$/i;

/** Filters only a link can set: ordered or received together, a subsystem by its id (renamed or not), a list of requests. */
function linkFilters(query, filters, config, all) {
  // a subsystem that was archived isn't a choice any more, but its requests can still be found
  const names = (f) => [...new Set(all.map((r) => r.subsystem).filter((s) => s && !f.options.some(([v]) => v === s)))].sort().map((s) => [s, s]);
  const out = filters.map((f) => (f.key === 'subsystem' ? { ...f, options: [...f.options, ...names(f)] } : f)).map((f) => (f.key === 'status' && Object.hasOwn(SEVERAL, query.get('status'))
    ? { ...f, options: [[query.get('status'), SEVERAL[query.get('status')][0]], ...f.options], match: (r, v, ctx) => (Object.hasOwn(SEVERAL, v) ? SEVERAL[v][1].includes(r.status) : f.match(r, v, ctx)) } : f));
  // a filter this list doesn't normally show still counts when a link asks for it
  for (const f of availableFilters(config)) if (query.get(f.key) && !out.some((x) => x.key === f.key)) out.push(f.key === 'status' ? linkFilters(query, [f], config, all)[0] : f);
  const sub = query.get('subsystem_id') || '';
  if (UUID.test(sub)) out.push({ key: 'subsystem_id', label: 'Subsystem', all: 'Any', options: [[sub, all.find((r) => r.subsystem_id === sub)?.subsystem || 'This subsystem']], match: (r, v) => r.subsystem_id === v });
  const numbers = (query.get('numbers') || '').split(',').filter(Boolean).slice(0, 100);
  if (numbers.length) out.push({ key: 'numbers', label: 'Linked to', all: 'Any', options: [[numbers.join(','), query.get('space')?.slice(0, 80) || 'a Space']], match: (r) => numbers.includes(r.request_number) });
  return out;
}

/** Everything a search can match: IDs, names, vendors, items, part numbers, ticket #, custom answers. */
function searchText(r) {
  return [
    r.request_number, r.title, r.requester, r.subsystem, r.justification, ...r.vendors, ...Object.values(r.data || {}),
    r.order?.department_order_number,
    ...r.items.flatMap((i) => [i.item_name, i.part_number, i.product_link, i.notes, ...Object.values(i.data || {})]),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export async function renderRequestList(el, { config, rerender, params }) {
  const query = params?.query || new URLSearchParams();
  const linked = [...query.keys()].length > 0;
  if (linked) Object.assign(state, { q: query.get('q') || '', season: query.get('season') === config.season ? '' : query.get('season') || '' });
  else if (state.linked) Object.assign(state, { q: '', season: '', values: null });   // back to the list as it was left
  state.linked = linked;
  const numbers = !!query.get('numbers');   // these can be from any season
  const season = state.season || config.season, every = season === EVERY;
  const load = softReads();
  const [all, seasons, mine, watched, who, archive] = await Promise.all([
    api.listRequests(null, { standing: true, ...(numbers || every ? {} : { season }) }),
    api.listSeasons(),
    load(api.listMyUnfinished(auth.user.id), [], 'your drafts'),
    load(api.listMyWatchedRequestIds(auth.user.id), [], 'which requests you watch'),
    team(),
    load(api.hasArchive(), false, 'whether there is an archive'),
  ]);
  const watching = new Set(watched);
  const seasonList = [...new Set([config.season, ...seasons])].filter(Boolean).sort().reverse();
  const isCurrent = numbers || season === config.season;
  for (const r of all) r._search = searchText(r);

  // the vendor's tile before the title
  const columns = listColumns('requests', config).map((c) => (c.key === 'vendors' ? { ...c, cell: (r) => esc(r.vendors.join(', ') || '—') } : c.key !== 'title' ? c : { ...c, cell: (r, after) => c.cell(r, after).replace('<span class="title-line">', `$&${vendorTile(r.vendors[0], { size: 'sm' })}`) }));
  const filters = linkFilters(query, listFilters(config), config, all);
  const asked = (f) => f.was?.(query.get(f.key)) ?? query.get(f.key);
  if (linked) state.values = Object.fromEntries(filters.filter((f) => f.options.some(([v]) => v === asked(f)) || (f.key === 'numbers' && numbers)).map((f) => [f.key, f.key === 'numbers' ? f.options[0][0] : asked(f)]));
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
  // View → Group by: status (default) or any of the list's filters.
  const groupOptions = filters.filter((f) => f.value && f.key !== 'owner').map((f) => [f.key, f.label]);
  const usualGroup = groupOptions.some(([k]) => k === 'status') ? 'status' : '';
  state.group ??= rememberedGroup('requests', groupOptions, usualGroup);
  const groupFilter = () => filters.find((f) => f.key === state.group);
  /** Beside a status: whose turn it is. */
  const turn = (status, rows) => {
    const said = {
      Submitted: () => approversOf(rows.filter((r) => r.status === status), who),
      'Changes Requested': () => ({ text: 'Back with the person who asked' }),
      Approved: () => (who.buyer ? { name: who.buyer, text: `${firstName(who.buyer)} is buying these` } : { text: 'The Treasurer buys these' }),
      Ordered: () => ({ text: 'On the way' }),
    }[status]?.();
    return said ? `<span class="oj-turn">${said.name ? face(said.name, { size: 'sm', alone: false }) : ''}${esc(said.text)}</span>` : '';
  };
  const grouping = (rows) => {
    const f = groupFilter();
    if (!f) return null;
    return {
      of: f.value,
      order: f.options.map(([v]) => v).filter((v) => v !== OPEN),
      head: (k) => (f.key === 'status' ? statusBadge(k) + turn(k, rows) : k ? esc(f.options.find(([v]) => v === k)?.[1] || k) : `<span class="muted">No ${esc(f.label.toLowerCase())}</span>`),
    };
  };

  // Your requests that need you: sent back for changes first, then drafts. Any season.
  const yours = yourTurn(mine, { button: 'Fix it', asked: true });

  el.innerHTML = `
    ${takeFlash()}
    ${load.note()}
    <div class="page-header">
      <div>
        <h1>${appTitle('orders', 'Requests')}</h1>
        ${isCurrent && !introText('requests', '') ? '' : `<p class="subtitle">${isCurrent ? introText('requests', '') : every ? 'Every season.' : `Past season: ${esc(season)}.`}</p>`}
      </div>
      <div class="card-actions"><a class="btn" href="#/new" data-main="New request" data-main-without="orders/#/new">+ New request</a>${moreMenu(['<a href="#/export">Download Excel</a>'])}</div>
    </div>
    ${archive ? pageTabs('requests', 'requests') : ''}
    ${yours.card}${yours.rest.length ? rowList(yours.rest, 'todo', 'Yours to finish') : ''}
    ${isCurrent ? '' : `<div class="alert alert-info small">You're looking at <strong>${every ? 'every season' : esc(season)}</strong>. <a href="#" id="back-current">Back to ${esc(config.season)}</a></div>`}
    ${listBar({
      id: 'requests', views, count, group: groupOptions.length ? { options: groupOptions, value: state.group, usual: usualGroup } : null,
      q: state.q, placeholder: 'Search ID, title, person, vendor, item, part #, ticket #…', filters, values: state.values, searchAttr: 'id="q"',
      season: seasonList.length > 1 && !numbers ? { name: isCurrent ? '' : every ? 'Every season' : season, html: `<select id="season" aria-label="Season"><option value="${EVERY}" ${every ? 'selected' : ''}>Every season</option>${seasonList.map((s) => `<option value="${esc(s)}" ${s === season ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>` } : null,
      extra: `<label class="sheet-only"><span>Sort by</span>${sortSelect(columns, state.sort)}</label>`,
    })}
    <div id="results" class="two-line"></div>`;

  /** The filters in the address, so it can be copied, reloaded or come back to. */
  const keepAddress = () => {
    const q = new URLSearchParams();
    for (const f of filters) if (state.values[f.key]) q.set(f.key, state.values[f.key]);
    if (state.values.numbers && query.get('space')) q.set('space', query.get('space'));
    if (state.q) q.set('q', state.q);
    if (state.season) q.set('season', state.season);
    if (!q.size) q.set('status', '');   // "all of them" is a choice too, not the filters remembered from last time
    history.replaceState(history.state, '', `#/requests?${q}`);
    state.linked = true;
  };
  // "Show more" stays pressed when the list is drawn again or come back to; another season or filter starts over.
  const listNow = () => JSON.stringify([season, state.values, state.q]);
  if (state.of !== listNow()) Object.assign(state, { of: listNow(), limit: PAGE });
  let sheet = null;   // phones: the filters open from one button
  const apply = () => {
    const words = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = all.filter(
      (r) => filters.every((f) => !state.values[f.key] || f.match(r, state.values[f.key], ctx)) && words.every((w) => r._search.includes(w))
    );
    // opened from an amount: say what these add up to
    const sums = state.values.subsystem_id || state.values.numbers ? `· ${fmtMoney(rows.reduce((s, r) => s + (Number(r.total) || 0), 0))}` : '';
    setListCount(el, rows.length, all.length, sums);
    sheet?.set({ n: filters.filter((f) => state.values[f.key]).length, done: `Show ${rows.length} request${rows.length === 1 ? '' : 's'}` });
    const results = el.querySelector('#results');
    if (!rows.length && state.values.owner === 'mine' && !all.some((r) => r.created_by === auth.user.id) && !words.length) {
      results.innerHTML = `<div class="empty">You haven't made a request ${isCurrent ? 'this season yet' : every ? 'yet' : 'in this season'}.
        <div><a class="btn btn-sm" href="#/new">+ New request</a></div></div>`;
      return;
    }
    const sorted = sortRows(rows, columns, state.sort);
    results.innerHTML =
      requestTable(
        sorted.slice(0, state.limit),
        (state.group === 'status' ? statusSaidAbove : withReceive)(columns, sorted.slice(0, state.limit), config),
        all.length ? 'No requests match these filters.' : isCurrent ? 'No requests yet this season. Create one with “New request”.' : every ? 'No requests yet.' : 'No requests in this season.',
        state.sort,
        grouping(rows)
      ) + (rows.length > state.limit ? `<p class="center"><button type="button" class="btn" id="more">Show ${Math.min(PAGE, rows.length - state.limit)} more</button></p>` : '');
  };

  el.querySelector('#q').addEventListener('input', (e) => {
    state.q = e.target.value;
    Object.assign(state, { limit: PAGE, of: listNow() });
    keepAddress();
    apply();
  });
  bindListBar(el, {
    id: 'requests', filters, values: state.values, views, count,
    onChange: () => (Object.assign(state, { limit: PAGE, of: listNow() }), keepAddress(), apply()),
    onGroup: (g) => ((state.group = g), apply()),
  });
  el.querySelector('#results').addEventListener('click', (e) => {
    if (e.target.id !== 'more') return;
    state.limit += PAGE;
    apply();
  });
  // Changing season loads that season's requests.
  el.querySelector('#season')?.addEventListener('change', (e) => {
    state.season = e.target.value === config.season ? '' : e.target.value;
    keepAddress();
    rerender();
  });
  el.querySelector('#back-current')?.addEventListener('click', (e) => {
    e.preventDefault();
    state.season = '';
    keepAddress();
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
