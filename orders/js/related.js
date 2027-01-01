/**
 * Links between one.solar apps (migration 068, the link registry). Any page can use this; nothing here knows
 * about a particular app. Each kind of record is a row in os_link_types; its app says, through two database
 * functions, what matches a search and what each record is now (code, title, status, tone, detail, path).
 * Every read uses the person's own access, and each app decides what they may see. See docs/integrations.md.
 */
import { supabase } from './supabase.js';
import { auth } from './auth.js';
import { esc } from './ui.js';
import { appUrl } from '../../shared/onesolar.js';
import { againIn, TRY_AGAIN } from './tryAgain.js';
export { linkFromUrl, exactFirst } from './linkParse.js';

function unwrap({ data, error }) {
  if (error) {
    const err = new Error(error.message || 'Something went wrong.');
    err.code = error.code || '';
    throw err;
  }
  return data;
}

let typesCache = null;
/** The kinds of record that can be linked, in order: [{ key, app, label, noun, add_label, search_hint, note_hint }]. */
export async function linkTypes() {
  typesCache ||= supabase.from('os_link_types').select('key, app, label, noun, add_label, search_hint, note_hint, sort')
    .eq('active', true).order('sort').then(unwrap).catch((e) => ((typesCache = null), Promise.reject(e)));
  return typesCache;
}

/** Records of one kind matching what was typed (at most 12). Throws if the person can't use that kind. */
export const searchLinks = async (kind, q) => unwrap(await supabase.rpc('os_link_search', { p_kind: kind, p_q: q }));

/** Records by id, as they are now, for several kinds at once: Map(kind → Map(id → row)). Unknown or hidden ones are left out. */
export async function describeLinks(refs) {
  const byKind = new Map();
  for (const r of refs) (byKind.get(r.kind) || byKind.set(r.kind, new Set()).get(r.kind)).add(r.ref_id);
  const out = new Map();
  await Promise.all([...byKind].map(async ([kind, ids]) => {
    const rows = await supabase.rpc('os_link_describe', { p_kind: kind, p_ids: [...ids] }).then(unwrap).catch(() => []);
    out.set(kind, new Map((rows || []).map((x) => [x.id, x])));
  }));
  return out;
}

/** How a matching record reads in a picker: "SG27-900 · Nickel strip (Ordered)". */
export const linkOption = (r) => `${r.code ? `${r.code} · ` : ''}${r.title}${r.status ? ` (${r.status})` : ''}`;

/** The other side: the Projects items linked to a record that this person can see: [{ id, key, title }]. */
export async function linkedProjectItems(kind, refId) {
  // two plain reads (no embedded select), each limited by Projects' own row security
  const ids = [...new Set((unwrap(await supabase.from('pm_refs').select('item_id').eq('kind', kind).eq('ref_id', refId)) || []).map((x) => x.item_id))];
  if (!ids.length) return [];
  return unwrap(await supabase.from('pm_items').select('id, key, title').in('id', ids).order('key')) || [];
}

const PM_PERMS = ['projects.view', 'projects.create', 'projects.manage'];
// ---- The Related panel (approved record layout) ------------------------------------------------------------

const APP_NAMES = { orders: 'Orders', projects: 'Workbench', inventory: 'Inventory', events: 'Events', sponsors: 'Sponsors', finances: 'Finances' };

/**
 * The Related panel on a record page: what this record is linked to in other apps, as cards
 * (app · code · how it's related, then the title and a line of detail). `rows` come from the page:
 * [{ app, code, rel, title, meta, tone, href }] (href relative to the site, e.g. 'orders/#/requests/SG27-104').
 * The Workbench items linked to this record (kind, refId) are added here, for people who can open Workbench, and
 * "+ Link" lets them link one (the database checks they may edit that item). Nothing shows when there's nothing to
 * show and nothing they could link. Filled in after the page shows. `skip`: ids of items the page shows somewhere else.
 */
export async function relatedPanel(box, { kind, refId, rows = [], title = 'Related', skip = [] } = {}) {
  if (!box) return;
  const pm = PM_PERMS.some((p) => auth.can(p));
  let work = [];
  let failed = false;
  if (pm && kind && refId) {
    const items = (await linkedProjectItems(kind, refId).catch((err) => (console.error(err), (failed = true), []))).filter((i) => !skip.includes(i.id));
    const live = items.length ? (await describeLinks(items.map((i) => ({ kind: 'item', ref_id: i.id })))).get('item') || new Map() : new Map();
    work = items.map((i) => {
      const d = live.get(i.id);
      return { app: 'projects', code: i.key, rel: 'Work item', title: i.title, meta: d?.status || '', tone: d?.tone || '', href: `projects/#/projects/item/${encodeURIComponent(i.key)}` };
    });
  }
  if (!box.isConnected) return;
  const all = [...work, ...rows];
  if (failed) againIn(box, () => relatedPanel(box, { kind, refId, rows, title, skip }));
  if (!all.length && !pm && !failed) {
    box.innerHTML = '';
    return;
  }
  const card = (r) => `<a class="os-rel-card" href="${esc(appUrl(r.href))}">
      <span class="os-rel-top"><span class="os-rel-app">${esc(APP_NAMES[r.app] || r.app)}</span>${r.code ? `<span class="os-rel-code">${esc(r.code)}</span>` : ''}<span class="os-rel-how">${esc(r.rel || '')}</span></span>
      <span class="os-rel-title" title="${esc(r.title || '')}">${esc(r.title || '')}</span>
      ${r.meta ? `<span class="os-rel-meta">${r.tone ? `<span class="os-rel-dot tone-${esc(r.tone)}" aria-hidden="true"></span>` : ''}${esc(r.meta)}</span>` : ''}
    </a>`;
  box.innerHTML = `<section class="os-rel" aria-label="${esc(title)}">
      <div class="os-rel-head"><h2 class="os-label">${esc(title)}</h2>${pm && kind && refId ? '<button type="button" class="link-btn os-rel-add" data-rel-add aria-expanded="false">+ Link</button>' : ''}</div>
      <div class="os-rel-find" data-rel-find hidden>
        <input type="search" placeholder="Find a Workbench item by key or title" aria-label="Find a Workbench item to link" autocomplete="off">
        <div class="os-rel-results" aria-label="Workbench items"></div>
        <div data-rel-error></div>
      </div>
      ${all.length ? `<div class="os-rel-list">${all.map(card).join('')}</div>` : failed ? '' : '<p class="muted small">Nothing linked yet.</p>'}${failed ? `<p class="muted small" role="alert">Linked Workbench items couldn't be loaded. ${TRY_AGAIN}</p>` : ''}
    </section>`;

  const find = box.querySelector('[data-rel-find]');
  const add = box.querySelector('[data-rel-add]');
  if (!find || !add) return;
  const q = find.querySelector('input');
  const results = find.querySelector('.os-rel-results');
  const errorBox = find.querySelector('[data-rel-error]');
  let timer = null;
  let seq = 0;
  const search = async () => {
    const mine = ++seq;
    errorBox.textContent = '';
    const found = await searchLinks('item', q.value.trim()).catch((e) => ((errorBox.textContent = e.message), []));
    if (mine !== seq) return;
    const have = new Set(work.map((w) => w.code));
    const left = (found || []).filter((x) => !have.has(x.code));
    results.innerHTML = left.map((x) => `<button type="button" class="os-rel-pick" data-rel-pick="${esc(x.id)}">${esc(linkOption(x))}</button>`).join('')
      || `<p class="muted small">${q.value.trim() ? 'No Workbench item matches.' : 'Type to find a Workbench item.'}</p>`;
  };
  add.addEventListener('click', () => {
    find.hidden = !find.hidden;
    add.setAttribute('aria-expanded', String(!find.hidden));
    if (!find.hidden) (q.focus(), search());
  });
  q.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(search, 200);
  });
  q.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter' && !e.isComposing && q.value.trim()) {   // links the first one, for what is typed now
      e.preventDefault();
      clearTimeout(timer);
      const typed = q.value;
      await search();
      if (q.isConnected && q.value === typed) results.querySelector('[data-rel-pick]:not([disabled])')?.click();
      return;
    }
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    find.hidden = true;
    add.setAttribute('aria-expanded', 'false');
    add.focus();
  });
  results.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rel-pick]');
    if (!b) return;
    b.disabled = true;
    errorBox.textContent = '';
    try {
      unwrap(await supabase.rpc('pm_add_ref', { p_item: b.dataset.relPick, p_kind: kind, p_ref: refId, p_note: '' }));
      relatedPanel(box, { kind, refId, rows, title, skip });
    } catch (err) {
      b.disabled = false;
      errorBox.innerHTML = `<p class="field-error">${esc(err.message)}</p>`;
    }
  });
}

/** A request's other links: the Inventory parts its lines restock, and earlier requests for the same part numbers. */
export async function requestRelated(r) {
  const rows = [];
  const itemIds = (r.items || []).map((i) => i.id).filter(Boolean);
  // Each part on its own: one that can't load leaves the others.
  // Inventory parts these lines are matched to (only people who can see Inventory get any back)
  if (itemIds.length) try {
    const links = await supabase.from('inventory_order_links').select('item_id').in('request_item_id', itemIds).then(unwrap).catch(() => []);
    const ids = [...new Set((links || []).map((l) => l.item_id))];
    if (ids.length) {
      const parts = (await describeLinks(ids.map((id) => ({ kind: 'inventory', ref_id: id })))).get('inventory') || new Map();
      for (const p of parts.values()) rows.push({ app: 'inventory', code: p.code, rel: 'Restocks', title: p.title, meta: p.detail || p.status || '', tone: p.tone || '', href: p.path });
    }
  } catch { /* leave it out */ }
  // Ordered before: other requests with a line of the same part number
  const pns = [...new Set((r.items || []).map((i) => String(i.part_number || '').trim()).filter((x) => x.length >= 3))];
  if (pns.length) try {
    const lines = await supabase.from('request_items').select('request_id, part_number').in('part_number', pns).neq('request_id', r.id).limit(40).then(unwrap).catch(() => []);
    const ids = [...new Set((lines || []).map((l) => l.request_id))];
    if (ids.length) {
      let ask = supabase.from('requests').select('id, request_number, title, status, season, created_at').in('id', ids).neq('status', 'Draft');
      if (r.created_at) ask = ask.lt('created_at', r.created_at);   // only the ones before this request
      const reqs = await ask.order('created_at', { ascending: false }).limit(4).then(unwrap).catch(() => []);
      for (const x of reqs || []) {
        rows.push({ app: 'orders', code: x.request_number, rel: 'Ordered before', title: x.title || 'Untitled request',
          meta: `${x.status}${x.season && x.season !== r.season ? ` · ${x.season} season` : ''}`, href: `orders/#/requests/${encodeURIComponent(x.request_number)}` });
      }
    }
  } catch { /* leave it out */ }
  return rows;
}

/**
 * Inventory "where used": the requests that ordered this part (requested, on order, or received into it), newest
 * first. The Workbench items that link it come from relatedPanel itself; reservations keep their own card.
 */
export async function inventoryWhereUsed(itemId) {
  const [links, received] = await Promise.all([
    supabase.from('inventory_order_links').select('request_item_id').eq('item_id', itemId).limit(100).then(unwrap).catch(() => []),
    supabase.from('inventory_receipts').select('request_id').eq('item_id', itemId).not('request_id', 'is', null).limit(100).then(unwrap).catch(() => []),
  ]);
  const lineIds = [...new Set((links || []).map((l) => l.request_item_id))];
  let reqIds = (received || []).map((x) => x.request_id);
  if (lineIds.length) {
    const lines = await supabase.from('request_items').select('request_id').in('id', lineIds).then(unwrap).catch(() => []);
    reqIds = reqIds.concat((lines || []).map((l) => l.request_id));
  }
  reqIds = [...new Set(reqIds.filter(Boolean))];
  if (!reqIds.length) return [];
  const reqs = await supabase.from('requests').select('id, request_number, title, status, season, requester, created_at').in('id', reqIds)
    .order('created_at', { ascending: false }).limit(8).then(unwrap).catch(() => []);
  const rel = { Ordered: 'On order', Received: 'Received from', Approved: 'To order', Submitted: 'Requested' };
  return (reqs || []).map((x) => ({
    app: 'orders', code: x.request_number, rel: rel[x.status] || x.status, title: x.title || 'Untitled request',
    meta: [x.requester, x.season].filter(Boolean).join(' · '), href: `orders/#/requests/${encodeURIComponent(x.request_number)}`,
  }));
}
