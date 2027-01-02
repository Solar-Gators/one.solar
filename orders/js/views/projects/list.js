/**
 * Projects → List: a searchable, sortable table of items (one project's, or everything I can see), a page at a
 * time from the database. Columns, sort and filter can be saved as a view; several items can be changed at once.
 */
import { esc, fmtDate } from '../../ui.js';
import { PRIORITIES } from '../../projects/core.js';
import { pm } from '../../projects/api.js';
import { workBar, bindFilterBar, filterOf, itemTable, TABLE_COLUMNS, can, formDialog, attempt, treeOrder, personName, itemHref, projectHref, spaceLink, statusChip, typeBadge } from './kit.js';
import { viewField, viewLinks } from '../../viewBar.js';
import { loadViews, viewsFor, pickView, viewPicker, bindViewPicker, readySearches } from './saved.js';
import { emptySpace } from './emptySpace.js';
import { recentItems } from './command.js';
import { bindInline } from './inline.js';
import { bindSelection } from './select.js';
import { describeLinks } from '../../related.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { face, loadDivisionColors } from '../../../../shared/look.js';
import { supabase } from '../../supabase.js';
import { filterSheet } from '../../../../shared/filter-sheet.js';
import { quickAdd, addUnderButton, bindAddUnder } from './quick.js';
import { quickOf, quickFilter, quickCounts, recount, quickBar, quickEmpty, bindQuick, setQuick, quickList } from './quickFilters.js';

const PAGE = 50;
const states = new Map();
const SORTS = [['rank', 'Backlog order'], ['due', 'Due date'], ['updated', 'Last changed'], ['created', 'Created'], ['priority', 'Priority'], ['status', 'Status'], ['title', 'Title'], ['owner', 'Owner']];
const stateOf = (key) => states.get(key) || states.set(key, { f: { q: '', owner: '', category: 'open', priority: '', type: '', more: null }, sort: 'rank', dir: 'asc', page: 0, columns: null, view: undefined, dirty: false, tree: true }).get(key);
// W5: which items' children are folded away in the tree, on this device
const CLOSED_KEY = 'pm.listClosed';
const readClosed = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) || '[]'));
  } catch {
    return new Set();
  }
};
const saveClosed = (set) => {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...set].slice(-500)));
  } catch { /* private window: it just isn't remembered */ }
};

/**
 * What …/list?show= opens the List with (101, W6): Overview, Dashboards and Home link here. The address keeps the choice, so a
 * list can be shared or come back to. The buttons above the List are quickFilters.js.
 */
export const SHOW = {
  open: { category: 'open' },
  doing: { category: 'doing' },
  done: { category: 'done' },
  overdue: { category: 'open', more: { f: 'overdue' } },
  blocked: { category: 'open', more: { f: 'blocked' } },
  noowner: { category: 'open', owner: 'none' },
  finished: { category: 'done', more: { f: 'completed', op: 'last', v: 7 } },
  changed: { category: '', more: { f: 'updated', op: 'last', v: 7 } },
  added: { category: '', more: { f: 'created', op: 'last', v: 7 } },
  due: { category: 'open', more: { f: 'due', op: 'within', v: 7 } },
};
const BLANK = { q: '', owner: '', category: '', priority: '', type: '', more: null };
// which of the buttons above the List an address like these is the same as
const SAME = { overdue: 'late', blocked: 'blocked', noowner: 'noowner', due: 'week' };
const sameFilter = (f, show) => JSON.stringify(Object.keys(BLANK).map((k) => f[k] || null)) === JSON.stringify(Object.keys(BLANK).map((k) => show[k] || null));
/**
 * What the address asks for: ?show= (above) or ?owner=, narrowed by space, division, subsystem, status, priority, the week
 * it was finished and the car. Dashboards link here, so a list holds exactly what its number counted.
 * → { f: the filter bar's state, car: '' | 'all' | id, words: [what it shows, for the line above the list] } or null
 */
export function fromAddress(query, b) {
  const get = (k) => (query?.get?.(k) || '').slice(0, 80);
  const id = (k) => (/^[0-9a-f-]{36}$/i.test(get(k)) || get(k) === 'none' ? get(k) : '');
  const owner = get('owner').replace(/[^\w-]/g, '');
  const show = SHOW[get('show')] || null;
  const words = [];
  const all = [];
  const pick = (k, name) => {
    if (!id(k)) return;
    all.push(id(k) === 'none' ? { f: k, op: 'empty' } : { f: k, op: 'eq', v: id(k) });
    words.push(name(id(k)));
  };
  const space = b.projectByKey.get(get('space').toUpperCase());
  if (space) (all.push({ f: 'project', op: 'eq', v: space.id }), words.push(space.name));
  if (id('subsystem') === '' || id('subsystem') === 'none') pick('division', (d) => b.divisionById.get(d)?.name || 'No division');
  else if (id('division') && id('division') !== 'none') all.push({ f: 'division', op: 'eq', v: id('division') });
  pick('subsystem', (s) => (s === 'none' ? 'No subsystem' : [b.divisionById.get(b.subsystemById.get(s)?.division_id)?.name, b.subsystemById.get(s)?.name].filter(Boolean).join(' · ') || 'A subsystem'));
  if (get('status')) (all.push({ f: 'status_name', op: 'eq', v: get('status') }), words.push(get('status')));
  if (/^\d{4}-\d\d-\d\d$/.test(get('week'))) {
    const day = (n) => new Date(Date.parse(`${get('week')}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    all.push({ f: 'completed', op: 'gt', v: day(-1) }, { f: 'completed', op: 'lt', v: day(7) });
    words.push(`Finished in the week of ${fmtDate(get('week'))}`);
  }
  if (/^\d{4}-\d\d-\d\d$/.test(get('before'))) (all.push({ f: 'due', op: 'lt', v: get('before') }), words.push(`Due before ${fmtDate(get('before'))}`));   // the Calendar's late line
  const priority = PRIORITIES.find(([k]) => k === get('priority'));
  if (priority) words.push(`${priority[1]} priority`);
  const car = get('car') === 'all' ? 'all' : b.programs.some((p) => p.id === get('car')) ? get('car') : '';
  if (!show && !owner && !all.length && !priority) return null;
  const f = { ...BLANK, category: 'open', ...(show || {}), ...(owner ? { owner } : {}), ...(priority ? { priority: priority[0] } : {}) };
  if (get('week')) f.category = '';
  const more = [...(f.more ? [f.more] : []), ...all];
  return { f: { ...f, more: more.length > 1 ? { all: more } : more[0] || null }, car, words };
}
export async function renderList(el, scope) {
  const { b, project, cfg } = scope;
  if (!project) loadDivisionColors(supabase);   // each row's Space has its division's color
  const st = stateOf(project?.id || '');
  const views = [...readySearches(recentItems().map((r) => r.key)), ...viewsFor(await loadViews(), 'list', project?.id)];
  if (st.view === undefined) applyView(st, pickView(views.filter((v) => !v.ready), null, b.me));
  const { on, link: byLink } = quickOf(scope, st.quick);
  const query = scope.params?.query;
  const want = fromAddress(query, b);
  // which choice this is: a plain ?show= by its name (the filters above the list compare it), anything longer by its address
  const asked = new URLSearchParams(query || '');
  asked.delete('item');
  asked.delete('quick');
  const show = [...asked.keys()].join() === 'show' ? asked.get('show') : asked.toString();
  if (want && st.shown !== show) {
    // keep what the List showed before, to go back to it when the List is opened without ?show=
    if (!st.shown && !st.linked) st.before = { f: { ...st.f }, view: st.view, dirty: st.dirty, sort: st.sort, dir: st.dir, page: st.page };
    const kind = asked.get('show') || (asked.get('week') ? 'finished' : '');
    const recent = ['finished', 'changed', 'added', 'done'].includes(kind);
    Object.assign(st, { view: 'none', dirty: true, page: 0, sort: recent ? 'updated' : kind === 'open' ? 'rank' : 'due', dir: recent ? 'desc' : 'asc' });
    Object.assign(st.f, want.f);
    st.asked = JSON.stringify(st.f);
  } else if (!want && st.shown && st.before) {
    const { f, ...rest } = st.before;
    Object.assign(st, rest);
    Object.assign(st.f, f);
    st.before = null;
  }
  st.shown = want ? show : '';
  // …/list?quick=late shows all of them, whatever the list was narrowed to: whoever pressed a number sees what it counted. Then back as it was
  if (want) st.linked = false;
  else if (byLink && on.length) {
    if (!st.linked) st.before = { f: { ...st.f }, view: st.view, dirty: st.dirty, sort: st.sort, dir: st.dir, page: st.page };
    Object.assign(st, { linked: true, view: 'none', dirty: false, page: 0, sort: 'due', dir: 'asc', archived: false });
    Object.assign(st.f, BLANK, { category: 'open' });
  } else if (st.linked && !on.length) {
    const { f, ...rest } = st.before;
    Object.assign(st, rest, { linked: false, before: null });
    Object.assign(st.f, f);
  }
  // the car the link was about, instead of the one chosen at the top; every Space that isn't archived, like the Dashboards
  const only = !want?.car ? scope.only : want.car === 'all' ? null : { f: 'program', op: 'in', v: [want.car] };
  const within = want && !project ? { f: 'project', op: 'in', v: scope.projectIds } : null;
  const same = want ? SAME[Object.keys(SAME).find((k) => sameFilter(st.f, SHOW[k]))] : null;
  const quick = !want ? on : same ? [same] : [];   // an address says what it wants by itself
  const filter = (f = st.f, buttons = on) => {
    const all = [...(filterOf(f)?.all || []), ...(within ? [within] : []), ...(want ? [] : quickFilter(buttons, scope))];
    return all.length ? { all } : null;
  };
  if (st.archived) return renderArchived(el, scope, st);
  const current = views.find((v) => v.id === st.view) || null;
  const defaults = project ? ['title', 'status', 'owner', 'priority', 'due_date'] : ['title', 'project', 'status', 'owner', 'due_date'];
  const columns = st.columns || defaults;
  const custom = (cfg?.fields || []).filter((f) => !f.archived_at).map((f) => [`cf.${f.key}`, f.name]);

  let page;
  const counting = quickCounts(scope);
  // a search looks at open work only; say when finished items match too
  const alsoDone = st.f.q && st.f.category === 'open' ? pm.search({ project: project?.id, cars: only, filter: filter({ ...st.f, category: 'done' }, []), q: st.f.q, limit: 1 }).then((r) => r.total, () => 0) : 0;
  try {
    page = await pm.search({ project: project?.id, cars: only, filter: filter(), q: st.f.q, sort: st.sort, dir: st.dir, limit: PAGE, offset: st.page * PAGE });
  } catch (err) {
    el.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div><p><button type="button" class="btn" data-reset>Clear the filter</button></p>`;
    el.querySelector('[data-reset]').onclick = () => (states.delete(project?.id || ''), scope.rerender());
    return;
  }
  if (!page.total && !want && (await emptySpace(el, scope))) return;
  const pages = Math.max(1, Math.ceil(page.total / PAGE));
  // W5: in backlog order, items sit under their parent (when both are on this page); any other sort is a flat list
  const treeOn = st.tree && st.sort === 'rank';
  const tree = treeOn ? treeOrder(page.items, readClosed()) : null;
  const shown = tree ? tree.items : page.items;
  const canBulk = project ? can(b, project.id, 'edit') || can(b, project.id, 'create') : true;
  const [counts, under, finished, mine] = await Promise.all([counting, linksUnder(shown), alsoDone, canBulk ? null : pm.myPart(b.me, shown.map((i) => i.id)).catch((err) => (console.error(err), null))]);
  const canPick = canBulk || !!mine?.watch.size;   // somebody who may not change them can still stop watching several
  const doneToo = finished ? `<button type="button" class="link-btn" data-done-too>${finished} finished item${finished === 1 ? ' matches' : 's match'} too. Show ${finished === 1 ? 'it' : 'them'}</button>` : '';
  const words = want ? [...(st.asked === JSON.stringify(st.f) ? want.words : []), ...(want.car === 'all' ? ['Every car'] : want.car ? [b.programs.find((p) => p.id === want.car).name] : [])] : [];
  const linked = words.length ? `<p class="os-linked" data-linked>${words.map((w) => `<span class="chip">${esc(w)}</span>`).join('')} <a class="small" href="${scope.base}?show=open">Show all open items</a></p>` : '';

  el.innerHTML = `${workBar(b, st.f, { key: 'list', types: scope.types, quickHtml: quickBar(scope, quick, counts),
      saved: { name: 'Saved views', html: viewPicker(b, views, current, { dirty: st.dirty, inView: true }), current, dirty: st.dirty },
      look: `${viewField('Sort by', `<select data-sort aria-label="Sort">${SORTS.flatMap(([k, l]) => ['asc', 'desc'].map((d) => `<option value="${k}:${d}" ${st.sort === k && st.dir === d ? 'selected' : ''}>${l} ${d === 'asc' ? '↑' : '↓'}</option>`)).join('')}</select>`)}
        ${viewLinks([['data-tree', st.tree ? 'Show as a flat list' : 'Show as a tree (parents with the items under them)'], ['data-columns', 'Columns…'], ['data-csv', 'Download (CSV)'], ['data-show-archived', 'Show archived items']])}` })}
    ${linked}
    <p class="muted small pm-list-count${pages > 1 || doneToo ? '' : ' is-quiet'}" aria-live="polite"><span>${page.total} item${page.total === 1 ? '' : 's'}${page.total > PAGE ? `, showing ${st.page * PAGE + 1}–${Math.min(page.total, (st.page + 1) * PAGE)}` : ''}</span>
      ${doneToo}
      ${canPick && page.items.length ? `<button type="button" class="link-btn pm-pick-on" data-picking aria-pressed="${!!st.picking}">${st.picking ? 'Stop selecting' : 'Select'}</button>` : ''}</p>
    ${itemTable(b, shown, scope.cfgOf, { columns, cls: 'pm-rows', due: matchMedia('(max-width: 760px)').matches ? 'days' : 'short', select: canPick, tree, under, addUnder: (c, i) => addUnderButton(b, c, i),
      empty: quick.length && !want ? quickEmpty(scope, quick, !!st.f.q) : Object.values(st.f).some((v) => v && v !== 'open') ? '<p><strong>No items match.</strong></p><p><button type="button" class="btn btn-sm" data-clear-filters>Clear the filter</button></p>'
        : project ? '<p><strong>No open items in this Space yet.</strong></p><p>Type a title below and press Enter. You can fill in the rest later, right in the list.</p>'
          : '<p><strong>Nothing open that you can see.</strong></p><p>Items show here once they\'re added to a Space.</p>',
      foot: project && can(b, project.id, 'create') && !project.archived_at ? quickAdd(b, { project_id: project.id }, { placeholder: '+ Add an item (Enter to add, Shift+Enter for the full form)', cls: 'pm-qa-table' }) : '' })}
    ${pages > 1 ? `<nav class="pm-pages" aria-label="Pages"><button type="button" class="btn btn-sm" data-page="${st.page - 1}" ${st.page ? '' : 'disabled'}>← Previous</button>
      <span>Page ${st.page + 1} of ${pages}</span><button type="button" class="btn btn-sm" data-page="${st.page + 1}" ${st.page + 1 < pages ? '' : 'disabled'}>Next →</button></nav>` : ''}`;

  const changed = () => {
    st.page = 0;
    st.dirty = true;
    scope.rerender();
  };
  // a button takes over from whatever the address asked for
  bindQuick(el, scope, quick, (next) => {
    st.page = 0;
    if (current) st.dirty = true;
    if (!want) return scope.rerender();
    if (!next.length) return void (location.hash = scope.base);
    history.pushState({ quick: true }, '', `${scope.base}?${new URLSearchParams({ quick: next.join(' ') })}`);
    scope.rerender();
  });
  el.querySelector('[data-done-too]')?.addEventListener('click', () => ((st.f.category = ''), setQuick(scope, []), changed()));
  bindFilterBar(el, b, st.f, changed, { fields: cfg?.fields, statuses: scope.statuses, sprints: cfg?.sprints, layouts: cfg?.layouts });
  // phones: the bar opens from one Filter button; what a button above the list set isn't counted on it
  const { f } = st;
  filterSheet(el.querySelector('.pm-tbar'), { key: 'pm-list', done: `Show ${page.total} item${page.total === 1 ? '' : 's'}`,
    n: want && (quick.length || sameFilter(f, SHOW.open)) ? 0 : [f.owner, f.category && f.category !== 'open', f.type, f.priority, f.more].filter(Boolean).length,
    clear: () => el.querySelector('.pm-tbar [data-clear-filters]')?.click() });
  el.classList.toggle('is-picking', !!st.picking);
  el.querySelector('[data-picking]')?.addEventListener('click', (e) => {   // phones: tick boxes only while picking
    st.picking = !st.picking;
    el.classList.toggle('is-picking', st.picking);
    e.target.textContent = st.picking ? 'Stop selecting' : 'Select';
    e.target.setAttribute('aria-pressed', String(st.picking));
    if (!st.picking) document.querySelector('.pm-bulkbar [data-b="clear"]')?.click();
  });
  bindViewPicker(el, { b, kind: 'list', projectId: project?.id, views, current, getConfig: () => ({ filter_state: st.f, sort: st.sort, dir: st.dir, columns: st.columns, tree: st.tree, quick: want ? [] : on }),
    onPick: (v, id) => (applyView(st, v, id), setQuick(scope, st.quick), scope.rerender()) });
  el.querySelector('[data-sort]').onchange = (e) => (([st.sort, st.dir] = e.target.value.split(':')), changed());
  el.querySelectorAll('[data-page]').forEach((n) => (n.onclick = () => ((st.page = Number(n.dataset.page)), scope.rerender())));
  el.querySelector('[data-columns]').onclick = async () => {
    const all = [...TABLE_COLUMNS, ...custom];
    const picked = await formDialog({ title: 'Columns', submit: 'Show these',
      body: `<div class="pm-checks">${all.map(([k, l]) => `<label class="pm-check"><input type="checkbox" name="c" value="${esc(k)}" ${columns.includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>`,
      onSubmit: (f) => [...f.querySelectorAll('[name=c]:checked')].map((n) => n.value) });
    if (Array.isArray(picked) && picked.length) ((st.columns = picked), (st.dirty = true), scope.rerender());
  };
  el.querySelector('[data-tree]').onclick = () => ((st.tree = !st.tree), (st.dirty = true), scope.rerender());
  el.querySelector('[data-show-archived]').onclick = () => ((st.archived = true), (st.apage = 0), (st.aq = ''), scope.rerender());
  // fold / unfold without reloading the page
  el.addEventListener('click', (e) => {
    const tog = e.target.closest('[data-tree-tog]');
    if (!tog || !tree) return;
    const id = tog.dataset.treeTog;
    const closed = readClosed();
    if (closed.has(id)) closed.delete(id);
    else closed.add(id);
    saveClosed(closed);
    const next = treeOrder(page.items, closed);
    el.querySelectorAll('tr.pm-tree-row').forEach((r) => (r.hidden = next.hidden.has(r.dataset.item)));
    tog.setAttribute('aria-expanded', String(!closed.has(id)));
    tog.textContent = closed.has(id) ? '▸' : '▾';
  });
  el.querySelector('[data-csv]').onclick = async () => {
    const all = await attempt(() => pm.searchAll({ project: project?.id, cars: only, filter: filter(), q: st.f.q, sort: st.sort, dir: st.dir }));
    if (all) downloadCsv(b, all.items, scope, `${project?.key || 'projects'}-items.csv`);
  };

  // change in place, several at once, add with a title
  const byId = new Map(page.items.map((i) => [i.id, i]));
  bindInline(el, { b, itemOf: (id) => byId.get(id), cfgOf: scope.cfgOf, after: () => recount(el, scope) });
  if (canPick) bindSelection(el, { b, change: canBulk, items: () => page.items, cfgOf: scope.cfgOf, done: () => scope.rerender(), sprints: cfg?.sprints || [] });
  bindAddUnder(el, { b, done: () => scope.rerender() });   // also the quick-add lines (V8a)
  el.querySelector('.empty [data-clear-filters]')?.addEventListener('click', () => {
    Object.assign(st.f, { q: '', owner: '', category: '', priority: '', type: '', more: null });
    changed();
  });
}

/** 101: what's linked, under each title: its Orders requests with where they are now, and how many files. → (item) => html */
async function linksUnder(items) {
  const { orders, files } = await pm.itemLinks(items.map((i) => i.id)).catch(() => ({ orders: [], files: new Map() }));
  const live = orders.length ? (await describeLinks(orders.map((o) => ({ kind: 'order', ref_id: o.ref_id })))).get('order') || new Map() : new Map();
  return (i) => {
    const mine = orders.filter((o) => o.item_id === i.id).map((o) => live.get(o.ref_id)).filter(Boolean);
    const n = files.get(i.id) || 0;
    return `${mine.slice(0, 2).map((r) => `<a class="pm-t-order is-${['Cancelled', 'Rejected'].includes(r.status) ? 'dead' : esc(r.tone)}" href="${esc(appUrl(r.path))}" title="${esc(r.title)}">${esc(r.code)} ${esc(r.status)}</a>`).join('')}${
      mine.length > 2 ? `<a href="${itemHref(i.key)}">+${mine.length - 2} orders</a>` : ''}${n ? `<a href="${itemHref(i.key)}">${n} file${n === 1 ? '' : 's'}</a>` : ''}`;
  };
}

/**
 * 092: the List's "Show archived items" mode. Read-only: the items that were archived (not those archived with
 * them under them), newest first, each with Restore for whoever can archive in its Space (leads, 091).
 */
async function renderArchived(el, scope, st) {
  const { b, project } = scope;
  st.apage ||= 0;
  let page;
  try {
    page = await pm.archived({ project: project?.id || '', q: st.aq || '', limit: PAGE, offset: st.apage * PAGE });
  } catch (err) {
    el.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div><p><button type="button" class="btn" data-back>Back to open items</button></p>`;
    el.querySelector('[data-back]').onclick = () => ((st.archived = false), scope.rerender());
    return;
  }
  const pages = Math.max(1, Math.ceil(page.total / PAGE));
  const where = project ? `in ${esc(project.name)}` : 'you can see';
  const row = (i) => {
    const c = scope.cfgOf?.(i);
    const space = b.projectById.get(i.project_id);
    return `<tr data-item="${esc(i.id)}"><td data-label="Key"><a href="${itemHref(i.key)}" class="pm-keylink">${esc(i.key)}</a></td>
      <td data-label="Title">${typeBadge(c?.typeById?.get(i.type_id))} <a href="${itemHref(i.key)}">${esc(i.title)}</a>${Number(i.under) ? ` <span class="muted small">+${Number(i.under)} under it</span>` : ''}</td>
      ${project ? '' : `<td data-label="Space">${spaceLink(b, space)}</td>`}
      <td data-label="Status">${statusChip(c?.statusById?.get(i.status_id)) || '—'}</td>
      <td data-label="Owner">${i.owner_id ? `<span class="pm-with-ico">${face(personName(b, i.owner_id), { alone: false })}${esc(personName(b, i.owner_id))}</span>` : '<span class="muted">—</span>'}</td>
      <td data-label="Archived">${esc(fmtDate(i.archived_at))}</td>
      <td class="pm-archived-act">${can(b, i.project_id, 'archive') ? `<button type="button" class="btn btn-sm" data-restore="${esc(i.id)}" data-key="${esc(i.key)}">Restore</button>` : ''}</td></tr>`;
  };
  el.innerHTML = `<div class="pm-archived-bar"><span class="pm-archived-icon" aria-hidden="true">🗄</span>
      <div class="pm-archived-text"><strong>Archived items ${where} · ${page.total}</strong><div class="muted small">Restore brings an item back with everything under it.</div></div>
      <button type="button" class="btn btn-sm" data-back>Back to open items</button></div>
    <div class="pm-archived-tools"><input type="search" data-aq placeholder="Search archived items" aria-label="Search archived items" value="${esc(st.aq || '')}">
      <span class="muted small">Newest archived first</span></div>
    ${page.items.length ? `<div class="table-wrap"><table class="table pm-table pm-archived-table"><thead><tr><th>Key</th><th>Title</th>${project ? '' : '<th>Space</th>'}<th>Status</th><th>Owner</th><th>Archived</th><th><span class="sr-only">Restore</span></th></tr></thead>
      <tbody>${page.items.map(row).join('')}</tbody></table></div>`
    : `<div class="empty"><p><strong>${st.aq ? 'No archived items match.' : 'Nothing archived here.'}</strong></p><p>Items you archive show up here, so you can find them and bring them back.</p></div>`}
    ${pages > 1 ? `<nav class="pm-pages" aria-label="Pages"><button type="button" class="btn btn-sm" data-apage="${st.apage - 1}" ${st.apage ? '' : 'disabled'}>← Previous</button>
      <span>Page ${st.apage + 1} of ${pages}</span><button type="button" class="btn btn-sm" data-apage="${st.apage + 1}" ${st.apage + 1 < pages ? '' : 'disabled'}>Next →</button></nav>` : ''}`;

  el.querySelector('[data-back]').onclick = () => ((st.archived = false), scope.rerender());
  const q = el.querySelector('[data-aq]');
  let timer;
  q.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ((st.aq = q.value.trim()), (st.apage = 0), scope.rerender()), 300);
  };
  if (st.aq) (q.focus(), q.setSelectionRange(q.value.length, q.value.length));
  el.querySelectorAll('[data-apage]').forEach((n) => (n.onclick = () => ((st.apage = Number(n.dataset.apage)), scope.rerender())));
  el.querySelectorAll('[data-restore]').forEach((n) => (n.onclick = async () => {
    n.disabled = true;
    if (await attempt(() => pm.archiveItem(n.dataset.restore, false), `Restored ${n.dataset.key}.`)) scope.rerender();
    else n.disabled = false;
  }));
}

function applyView(st, v, id = null) {
  st.view = v?.id || id || 'none';
  st.dirty = false;
  st.page = 0;
  st.quick = quickList(v?.config.quick || []);
  if (!v) return;
  Object.assign(st.f, { q: '', owner: '', category: '', priority: '', type: '', more: null }, v.config.filter_state || {});
  st.sort = v.config.sort || 'rank';
  st.dir = v.config.dir || 'asc';
  st.columns = v.config.columns || null;
  st.tree = v.config.tree !== false;
}

/** A CSV of items (opens in Excel). Values that could be read as a formula are made plain text. */
function downloadCsv(b, items, scope, name) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join('; ') : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['Key', 'Title', 'Space', 'Kind', 'Status', 'Priority', 'Owner', 'CE division', 'Subsystem', 'Start', 'Due', 'Estimate (h)', 'Progress %', 'Blocked', 'Labels', 'Finished'];
  const lines = items.map((i) => {
    const c = scope.cfgOf(i);
    return [i.key, i.title, b.projectById.get(i.project_id)?.name, c?.typeById.get(i.type_id)?.name, c?.statusById.get(i.status_id)?.name, i.priority, b.personById.get(i.owner_id)?.full_name,
      b.divisionById.get(i.division_id)?.name, b.subsystemById.get(i.subsystem_id)?.name, i.start_date, i.due_date, i.estimate_hours, i.progress, i.blocked ? i.blocked_reason || 'Yes' : '',
      i.labels, (i.completed_at || '').slice(0, 10)].map(cell).join(',');
  });
  const url = URL.createObjectURL(new Blob([`﻿${head.join(',')}\n${lines.join('\n')}`], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
