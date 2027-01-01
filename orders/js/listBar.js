/**
 * One toolbar for every list (Orders → Requests, Inventory → Items, …), in one row (viewBar.js): on the left the views, the count
 * and the filters in use as chips (× takes one off); on the right search and one "View ▾" button with the list's filters and grouping, which names what is on.
 * (A list with views has its numbers on them: there the chips and the count come last.)
 *
 *   el.innerHTML = listBar({ id: 'requests', q, placeholder, filters, values, extra });
 *   bindListBar(el, { id: 'requests', filters, values, onChange });
 *
 * filters: [{ key, label, all: 'Any status', options: [[value, label], …] }]; values: { key: value } (changed in place).
 * The filters picked are remembered per list in this browser (localStorage "onesolar:list:<id>"), so a list opens the
 * way it was left (a filter's `was(value)` gives a renamed choice's new name). quick: html, other quick buttons or a switch on the left; look: html,
 * more choices for "How it looks" (viewField each); also: [words], what they changed, for the button; extra: more controls placed after the View button. season: { html, name }: a season picker for the panel, and the season to name on the button when it isn't this one.
 *
 * Views (at the start of the row): views: [{ key, label, values }] are ready-made sets of filter choices;
 * count(values) gives each one's number. "+ Save view" keeps the filters in use as a named view of your own (this
 * browser, localStorage "onesolar:views:<id>"). A tab is marked when the filters in use are exactly its choices; the chips and
 * the View button don't say it a second time.
 * group: { options: [[value, label], …], value, usual } adds "Group by" (remembered per list; read it back with
 * rememberedGroup); bindListBar's onGroup(value) is called when it changes. usual: the grouping the button doesn't name.
 */
import { esc } from './ui.js';
import { bindViewBar, filtersOn, quickButton, sayView, viewBar, viewField } from './viewBar.js';

const KEY = (id) => `onesolar:list:${id}`;
const VIEWS = (id) => `onesolar:views:${id}`;
const GROUP = (id) => `onesolar:list:${id}:group`;

export const rememberGroup = (id, value) => { try { localStorage.setItem(GROUP(id), value); } catch { /* private window: fine */ } };
/** "Group by" as it was left on this list ('' = no groups), if the list still offers it. */
export function rememberedGroup(id, options, fallback = '') {
  try {
    const v = localStorage.getItem(GROUP(id));
    if (v === null) return fallback;
    return v === '' || options.some(([o]) => o === v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function savedViews(id) {
  try {
    const list = JSON.parse(localStorage.getItem(VIEWS(id)) || '[]');
    return Array.isArray(list) ? list.filter((v) => v && v.label && v.values && typeof v.values === 'object') : [];
  } catch {
    return [];
  }
}
function storeViews(id, list) {
  try { localStorage.setItem(VIEWS(id), JSON.stringify(list)); } catch { /* private window: fine */ }
}
/** Two sets of filter choices are the same (blank = not filtered). */
const same = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k] || '') === (b[k] || ''));

/** The tabs above the bar: the list's views, then yours, then "+ Save view" when the filters in use aren't a view. */
function viewsHTML(id, views, count, values, filters) {
  const keys = new Set(filters.map((f) => f.key));
  const now = (k, v) => filters.find((f) => f.key === k)?.was?.(v) ?? v;
  const only = (vals) => Object.fromEntries(Object.entries(vals).filter(([k]) => keys.has(k)).map(([k, v]) => [k, now(k, v)]));
  const mine = savedViews(id).map((v, i) => ({ ...v, key: `saved:${i}`, saved: true, values: only(v.values) }));
  const all = [...views, ...mine];
  const current = only(values);
  const on = filters.some((f) => values[f.key]);
  const matched = all.some((v) => same(v.values, current));
  return `<div class="list-views" role="group" aria-label="Views" data-list-views>
      ${all.map((v) => `<span class="list-view${v.saved ? ' is-saved' : ''}">${quickButton(v.label, { n: count?.(v.values), on: same(v.values, current), attrs: `data-view="${esc(v.key)}"` })}${v.saved ? `<button type="button" class="list-view-x" data-unview="${esc(v.key)}" aria-label="Delete the ${esc(v.label)} view" title="Delete this view">×</button>` : ''}</span>`).join('')}
      ${on && !matched ? '<button type="button" class="list-view-save" data-view-save>+ Save view</button>' : ''}
    </div>`;
}

/** The filters remembered for this list (only keys and values the list still has). */
export function rememberedFilters(id, filters) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY(id)) || '{}');
    const out = {};
    for (const f of filters) {
      const v = f.was?.(saved[f.key]) ?? saved[f.key];
      if (v && f.options.some(([o]) => o === v)) out[f.key] = v;
    }
    return out;
  } catch {
    return {};
  }
}
function remember(id, values) {
  if (!id) return;   // a list that keeps its filters in its address instead
  try { localStorage.setItem(KEY(id), JSON.stringify(values)); } catch { /* private window: fine */ }
}

const chips = (filters, values) => filters.filter((f) => values[f.key]).map((f) => {
  const label = f.options.find(([v]) => v === values[f.key])?.[1] || values[f.key];
  return `<span class="list-chip">${esc(f.label)}: <strong>${esc(label)}</strong><button type="button" data-unfilter="${esc(f.key)}" aria-label="Remove the ${esc(f.label)} filter">×</button></span>`;
}).join('');

/** Is one of the views (the list's or your own) exactly the filters in use? */
const onView = (id, views, filters, values) => {
  if (!views) return false;
  const use = (v) => Object.fromEntries(filters.map((f) => [f.key, f.was?.(v[f.key]) ?? v[f.key]]));
  return [...views, ...savedViews(id)].some((v) => same(use(v.values), use(values)));
};
const nOn = (filters, values) => filters.filter((f) => values[f.key]).length;
/** What the View button names. `by`: the grouping, if there is one to pick. */
const wordsOf = ({ id, views, filters, values, season, by, usual = '', groups = [], also = [] }) => [...(onView(id, views, filters, values) ? [] : filtersOn(nOn(filters, values))),
  ...(season ? [season] : []), ...also, ...(by === undefined || by === usual ? [] : [by ? `by ${(groups.find(([v]) => v === by)?.[1] || by).toLowerCase()}` : 'no groups'])];
const clearAll = '<button type="button" class="link-btn" data-unfilter="*">Clear all filters</button>';

export function listBar({ id = '', q = '', placeholder = 'Search…', filters = [], values = {}, quick = '', look = '', also = [], extra = '', searchAttr = 'data-list-q', views = null, count = null, group = null, season = null }) {
  const show = filters.length || season ? `<div class="view-fields" data-filter-box>${filters.map((f) => viewField(f.label, `<select data-filter="${esc(f.key)}" aria-label="${esc(f.label)}">
          <option value="">${esc(f.all)}</option>${f.options.map(([v, l]) => `<option value="${esc(v)}" ${values[f.key] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)).join('')}${season?.html ? viewField('Season', season.html) : ''}
          ${nOn(filters, values) ? clearAll : ''}</div>` : '';
  const by = group || look ? `<div class="view-fields">${group ? viewField('Group by', `<select data-list-group aria-label="Group by"><option value="">No grouping</option>${group.options.map(([v, l]) => `<option value="${esc(v)}" ${group.value === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`) : ''}${look}</div>` : '';
  const says = `<span class="list-chips" data-list-chips>${chips(filters, values)}</span>`, count_ = '<span class="list-count muted" data-list-count></span>';
  return viewBar({ cls: `list-bar${onView(id, views, filters, values) ? ' is-on-view' : ''}`,
    attrs: `${season?.name ? `data-season="${esc(season.name)}" ` : ''}data-usual="${esc(group?.usual || '')}"`,
    quickHtml: views ? viewsHTML(id, views, count, values, filters) : quick,
    leftHtml: views ? '' : `${count_}${says}`,
    searchHtml: `<input type="search" ${searchAttr} value="${esc(q)}" placeholder="${esc(placeholder)}" aria-label="Search" autocomplete="off">`,
    words: wordsOf({ id, views, filters, values, season: season?.name, by: group?.value, usual: group?.usual, groups: group?.options, also }),
    parts: [['Show only', show], ['How it looks', by]],
    afterHtml: `${extra}${views ? `${says}${count_}` : ''}` });
}

/**
 * Wire the bar: a filter change (menu, chip ×, Clear all) updates `values`, is remembered, and calls onChange().
 * also(): the words for what listBar's `look` changed. Returns say(season): for a choice of the page's own, names it on the button.
 */
export function bindListBar(el, { id, filters, values, onChange, views = null, count = null, onGroup = null, also = null }) {
  const bar = el.querySelector('.list-bar');
  if (!bar) return;
  const pick = bar.querySelector('[data-list-group]');
  const redraw = () => {
    bar.querySelector('[data-list-chips]').innerHTML = chips(filters, values);
    bar.classList.toggle('is-on-view', onView(id, views, filters, values));
    sayView(bar, wordsOf({ id, views, filters, values, season: bar.dataset.season, by: pick?.value, usual: bar.dataset.usual, groups: [...(pick?.options || [])].map((o) => [o.value, o.textContent]), also: also?.() }));
    bar.querySelectorAll('[data-filter]').forEach((s) => { s.value = values[s.dataset.filter] || ''; });
    const box = bar.querySelector('[data-filter-box]');
    box?.querySelector('[data-unfilter="*"]')?.remove();
    if (box && nOn(filters, values)) box.insertAdjacentHTML('beforeend', clearAll);
    const tabs = views && el.querySelector('[data-list-views]');
    if (tabs) tabs.outerHTML = viewsHTML(id, views, count, values, filters);
  };
  const changed = () => (remember(id, values), redraw(), onChange());
  bar.addEventListener('change', (e) => {
    const g = e.target.closest('[data-list-group]');
    if (g) {
      rememberGroup(id, g.value);
      const menu = g.closest('details');
      menu.open = false;
      redraw();
      onGroup?.(g.value);
      return;
    }
    const s = e.target.closest('[data-filter]');
    if (!s) return;
    values[s.dataset.filter] = s.value;
    const menu = s.closest('details');
    if (menu) menu.open = false;   // the menu sits over the list: close it so the list shows
    changed();
  });
  bar.addEventListener('click', (e) => {
    const x = e.target.closest('[data-unfilter]');
    if (!x) return;
    if (x.dataset.unfilter === '*') for (const f of filters) values[f.key] = '';
    else values[x.dataset.unfilter] = '';
    changed();
  });
  if (views) {
    el.addEventListener('click', (e) => {
      const host = e.target.closest('[data-list-views]');
      if (!host) return;
      const x = e.target.closest('[data-unview]');
      if (x) {
        const i = Number(x.dataset.unview.split(':')[1]);
        storeViews(id, savedViews(id).filter((_, j) => j !== i));
        redraw();
        return;
      }
      const save = e.target.closest('[data-view-save]');
      if (save) {
        save.outerHTML = '<form class="list-view-form" data-view-form><input type="text" maxlength="40" placeholder="Name this view" aria-label="Name this view" required><button type="submit" class="btn btn-sm">Save</button></form>';
        host.querySelector('[data-view-form] input').focus();
        return;
      }
      const b = e.target.closest('[data-view]');
      if (!b) return;
      const key = b.dataset.view;
      const v = key.startsWith('saved:') ? savedViews(id)[Number(key.split(':')[1])] : views.find((w) => w.key === key);
      if (!v) return;
      for (const f of filters) values[f.key] = v.values[f.key] && f.options.some(([o]) => o === v.values[f.key]) ? v.values[f.key] : '';
      changed();
    });
    el.addEventListener('submit', (e) => {
      const form = e.target.closest('[data-view-form]');
      if (!form) return;
      e.preventDefault();
      const label = form.querySelector('input').value.trim();
      if (!label) return;
      const picked = Object.fromEntries(filters.filter((f) => values[f.key]).map((f) => [f.key, values[f.key]]));
      storeViews(id, [...savedViews(id), { label, values: picked }].slice(-12));
      redraw();
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && e.target.closest('[data-view-form]')) {
        e.stopPropagation();
        redraw();
      }
    });
  }
  bindViewBar(bar);
  return (season) => {
    if (season !== undefined) bar.dataset.season = season;
    redraw();
  };
}

/** "12 of 40" (or just "40") in the bar. */
export function setListCount(el, shown, total, noun = '') {
  const c = el.querySelector('[data-list-count]');
  if (c) c.textContent = shown === total ? `${total}${noun ? ` ${noun}` : ''}` : `${shown} of ${total}${noun ? ` ${noun}` : ''}`;
}
