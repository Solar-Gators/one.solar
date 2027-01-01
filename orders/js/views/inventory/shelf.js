/**
 * Inventory's first page: what we have, with big − and + buttons. Made for someone in the shop with a phone and no
 * time: one tap takes one out, one tap puts one in, Undo fixes a slip. What's low or out comes first, and orders on
 * their way are above it: what arrived first, the rest folded to one line, and after what runs low, the batches that expire or aren't good and aren't said there. The detailed tools (lots, moves, counts, reports) are on the other tabs.
 */
import { esc, fmtDate, listDate, takeFlash, moreMenu, softReads } from '../../ui.js';
import { toast } from '../../../../shared/toast.js';
import { levelBar, vendorTile } from '../../../../shared/look.js';
import { appTitle, icon } from '../../../../shared/icons.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { isLead, pageLayout } from '../../pageLayout.js';
import { safeHref } from '../../../../shared/app-switcher.js';
import { inv } from '../../inventory/api.js';
import { isChemical, plainQty, takeFrom, putInto, oneLess, forecast, roughly, level, datedLot, batchDate, batchesToSay, pictureOf, orderedThatFit } from '../../inventory/simple.js';
import { placesOf, drawingSvg } from '../../inventory/places.js';
import { loadBase, invalidate, header, needsDatabase, itemHref, can, formDialog, newOpId, shortList, shortListClicks, attributionFields, bindAttribution, myStart } from './kit.js';
import { matches } from './items.js';
import { askPlace } from './place.js';
import { addHere, editItemDialog } from './itemDialog.js';
import { arriveDialog, arrivedMessage } from './arrive.js';
import { confirmRestock } from './restock.js';
import { presetsLeft } from '../../inventory/presets.js';
import { downloadWorkbook, catalogSheet, stockSheet, lowStockSheet, fileDate } from './exporting.js';

const VIEW = 'onesolar:inv-view';
const GENERAL = { use_for: 'general', division_id: null, subsystem_id: null };
const isoDay = (d) => d.toLocaleDateString('en-CA');
const LOW = 'Running low or out';
const RANK = { out: 0, low: 1, ok: 2 };

// ---- What is still being saved. Kept for the whole visit: the page is drawn again while someone goes on tapping. ----
const queue = new Map();    // item id → its last change, done or not (never rejects)
let run = null;             // taps in a row on one item share one notice and one Undo: { id, dir, at, takes: [{ op, location_id, lot_id, qty, failed }] }
let begun = 0;              // how many changes were sent so far
let shownItems = [];        // the items of the page that is drawn now
/** One after the other for each item. The answer rejects when it fails; the next change goes on anyway. */
const inTurn = (id, job) => {
  begun += 1;
  const p = (queue.get(id) || Promise.resolve()).then(job);
  queue.set(id, p.catch(() => {}));
  return p;
};
/** Draws the page again with what the database has, and once more if anything was tapped meanwhile. */
const refresh = async (ctx) => {
  for (let at = -1; at !== begun;) {
    await Promise.all(queue.values());
    at = begun;
    invalidate();
    await ctx.rerender();
  }
};
const kept = (r) => r.takes.filter((x) => !x.failed);
const sum = (takes) => Math.round(takes.reduce((n, x) => n + x.qty, 0) * 1e6) / 1e6;

export async function renderInvShelf(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const today = isoDay(new Date());
  const since = isoDay(new Date(Date.now() - 90 * 86400000));
  const lately = isoDay(new Date(Date.now() - 14 * 86400000));
  const load = softReads();
  const [b, stock, lots, moves, lines, loose] = await Promise.all([loadBase({ fresh: true }), inv.stock(), inv.allLots(),
    load(inv.allMovements({ from: since }), [], 'recent use, so "running low" may be off'), can.receive() ? load(inv.orderLines(null, true), [], 'what\'s on the way') : [], can.receive() ? load(inv.arrivedNotStored(lately), [], 'what arrived') : []]);
  const lotById = new Map(lots.map((l) => [l.id, l]));
  const catName = new Map(b.categories.map((c) => [c.id, c.name]));
  const usesOf = new Map();
  for (const m of moves) usesOf.set(m.item_id, [...(usesOf.get(m.item_id) || []), m]);
  const runs = new Map(b.items.map((i) => [i.id, forecast(i, usesOf.get(i.id) || [], today)]));
  const levelOf = (i) => level(i, runs.get(i.id));
  const items = b.items.filter((i) => i.status !== 'archived')
    .sort((x, y) => RANK[levelOf(x).key] - RANK[levelOf(y).key] || x.name.localeCompare(y.name));   // kept while they tap: rows don't jump
  shownItems = items;
  const chem = new Set(items.filter((i) => isChemical(i, catName.get(i.category_id))).map((i) => i.id));
  const group = new Map(items.map((i) => [i.id, levelOf(i).key === 'ok' ? catName.get(i.category_id) || 'Everything else' : LOW]));   // also kept while they tap
  const isLow = (i) => levelOf(i).key !== 'ok';

  // On the way, and what Orders says arrived but nobody put into inventory (so nothing slips past).
  const orders = new Map(loose.map((r) => [r.request_id, { ...r, here: true }]));
  for (const l of lines) {
    if (l.status !== 'Ordered' || orders.get(l.request_id)?.here) continue;
    if (!orders.has(l.request_id)) orders.set(l.request_id, { ...l, lines: [] });
    orders.get(l.request_id).lines.push(l.item_name);
  }

  // the shop can be a field for leads only: then its logo says nothing either
  const shopTile = isLead() || !pageLayout(ctx.config).leadOnly.has('item:vendor') ? vendorTile : () => '';
  const orderRow = (o) => `<li>${shopTile(o.vendor)}<div><strong title="${esc(o.title || o.request_number)}">${esc(o.title || o.request_number)}</strong>
      <div class="muted small" title="${esc(o.lines.join(', '))}">${esc(o.request_number)}${o.ordered_on ? ` · ordered ${listDate(o.ordered_on)}` : ''} · ${esc(o.lines.slice(0, 3).join(', '))}${o.lines.length > 3 ? ` and ${o.lines.length - 3} more` : ''}</div></div>
    <button type="button" class="btn btn-sm shelf-arrived" data-arrived="${esc(o.request_id)}" aria-label="${o.here ? 'Add to inventory' : 'Mark as received'}: ${esc(o.title || o.request_number)}">${o.here ? 'Add to inventory' : 'Mark as received'}</button></li>`;
  const arrivedBox = () => {
    const rows = [...orders.values()].filter((o) => o.here);
    return rows.length ? `<section class="shelf-wait"><h2>Arrived, not on a shelf yet <span>${rows.length}</span></h2>${shortList(rows.map(orderRow))}</section>` : '';
  };
  /** Still on the way: up to three in view; more than that is one line until it's opened. */
  const comingBox = () => {
    const rows = [...orders.values()].filter((o) => !o.here).sort((x, y) => String(x.ordered_on || '9').localeCompare(String(y.ordered_on || '9')));
    if (!rows.length) return '';
    const list = `<ul>${rows.map(orderRow).join('')}</ul>`;
    if (rows.length <= 3) return `<section class="shelf-wait"><h2>On the way <span>${rows.length}</span></h2>${list}</section>`;
    return `<details class="shelf-wait"><summary><h2>On the way <span>${rows.length} orders${rows[0].ordered_on ? `, the oldest from ${listDate(rows[0].ordered_on)}` : ''}</span></h2></summary>${list}</details>`;
  };

  /** Batches that expired, expire soon or aren't good, without what the rows under "Running low or out" (low) say already: up to three in view, like the orders. */
  const batchesBox = (rows, low) => {
    if (q) return '';
    const inLow = new Map(low.map((i) => [i.id, firstExpiry(i)])), here = new Set(rows.map((i) => i.id));
    const batches = batchesToSay(b.overview.lots || [], (id) => inLow.get(id)).filter((l) => (!shownPlace && view !== 'low') || here.has(l.item_id));
    if (!batches.length) return '';
    const row = (l) => {
      const i = b.itemById.get(l.item_id);
      return `<li><div><strong><a href="${itemHref(l.item_id)}">${esc(i?.name || 'Item')}</a></strong><div class="muted small">${esc(plainQty(l.qty, i?.unit))} left</div></div>
        <span class="chip chip-tone tone-${l.problem ? 'red' : 'amber'}">${esc(l.problem ? l.problem.replace(/\d{4}-\d\d-\d\d/, fmtDate) : `${batchDate(l)[1]} ${fmtDate(batchDate(l)[0])}`)}</span></li>`;
    };
    const head = `<h2>Batches to check <span>${batches.length}</span></h2>`, list = `<ul>${batches.map(row).join('')}</ul>`;
    return `<li class="shelf-batches" data-batches>${batches.length <= 3 ? `<section class="shelf-wait">${head}${list}</section>` : `<details class="shelf-wait"><summary>${head}</summary>${list}</details>`}</li>`;
  };

  let view = ctx.params.query?.get('show') || '';
  if (!['chem', 'low', 'all'].includes(view)) { try { view = localStorage.getItem(VIEW) || ''; } catch { view = ''; } }
  if (!['chem', 'low', 'all'].includes(view) || (view === 'chem' && !chem.size)) view = chem.size ? 'chem' : 'all';
  let q = ctx.params.query?.get('q') || '';
  const places = placesOf(items, stock, b.locations, (i) => putInto(i, stock));   // also kept while they tap
  let shownPlace = q ? null : places.find((p) => p.id === ctx.params.query?.get('place')) || null;

  el.innerHTML = `${takeFlash()}<div data-made></div>${header(appTitle('inventory', 'Inventory'), '',
    `${can.receive() ? '<button type="button" class="btn" data-new data-shortcut="create" data-main="Add item" data-main-without="inventory/#/inventory/items/new">+ Add item</button>' : ''}${moreMenu(['<button type="button" data-download>Download spreadsheet</button>'])}`)}
    ${load.note()}
    ${orders.size ? `<div class="shelf-orders">${arrivedBox()}${comingBox()}</div>` : ''}
    ${!items.length && can.receive() ? `<section class="card shelf-start"><h2>Set up the inventory</h2>
      <p>The ${presetsLeft([]).length} things from last time are ready to go. Walk around with your phone and type how many there are of each.</p>
      <a class="btn btn-lg" href="#/inventory/first-count">Start with last time's list</a></section>` : ''}
    <div class="shelf-bar">
      <input type="search" data-q placeholder="Find something…" aria-label="Find something in inventory" value="${esc(q)}" autocomplete="off">
      <div class="segmented shelf-tabs" role="group" aria-label="Show">
        ${[['chem', 'Chemicals'], ['low', 'Running low'], ['all', 'Everything']].map(([k, l]) => `<button type="button" data-view="${k}">${l} <span data-n="${k}"></span></button>`).join('')}
      </div>
    </div>
    ${places.length ? `<section class="card shop-places${orders.size ? ' is-small' : ''}" role="group" aria-label="Places in the shop" data-places>${places.map((p) => `<button type="button" class="shop-place" data-place="${esc(p.id)}" title="${esc(p.name)}"></button>`).join('')}</section>` : ''}
    <ul class="shelf" data-shelf></ul>`;
  const list = el.querySelector('[data-shelf]');

  // Looking for something that isn't on a shelf yet: what's on order, or came and wasn't put away, answers too. People who receive
  // have both lists already; for everybody else they're read at the first search.
  let coming = can.receive() ? { lines, loose } : null;
  const askComing = () => {
    if (coming || !q) return;
    coming = { lines: [], loose: [] };
    Promise.all([inv.orderLines(null, true), inv.arrivedNotStored(lately)])
      .then(([l, a]) => { coming = { lines: l, loose: a }; if (el.isConnected) draw(); })
      .catch((err) => { console.error(err); coming = null; });   // the next letter asks again
  };
  const onOrder = () => orderedThatFit(q, coming || {});
  const under = (x) => (x.title ? `, under “${esc(x.title)}”` : '');   // only when that is what fits
  const orderedRow = (x) => `<li class="shelf-ordered">${shopTile(x.vendor)}<div><strong>${esc(x.name)}</strong>
      <div class="muted small">${x.here ? `Here, but not on a shelf in Inventory yet (${esc(x.number)})${under(x)}` : `On order (${esc(x.number)}${x.on ? `, ${listDate(x.on)}` : ''})${under(x)}. Is it here?`}</div></div>
    <a class="btn btn-sm" href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(x.number)}`))}" aria-label="${esc(`Open the order for ${x.name}`)}">Open the order</a></li>`;

  const shown = () => items.filter((i) => (q ? matches(i, q) : shownPlace ? shownPlace.items.has(i.id) : view === 'all' || (view === 'chem' ? chem.has(i.id) : isLow(i))));
  const whereOf = (i) => {
    const ids = [...new Set(stock.filter((s) => s.item_id === i.id && Number(s.qty) > 0).map((s) => s.location_id))];
    if (!ids.length && putInto(i, stock)) ids.push(putInto(i, stock));
    return ids.map((id) => b.locById.get(id)?.name || b.locById.get(id)?.code).filter(Boolean).slice(0, 2).join(', ');
  };
  const firstExpiry = (i) => stock.filter((s) => s.item_id === i.id && s.lot_id && Number(s.qty) > 0).map((s) => lotById.get(s.lot_id)?.expires_on).filter(Boolean).sort()[0];
  const expiryOf = (i) => {
    const left = firstExpiry(i);
    if (!left) return '';
    const days = Math.round((Date.parse(left) - Date.parse(today)) / 86400000);
    if (days < 0) return `<span class="shelf-warn">expired ${esc(fmtDate(left))}</span>`;
    return days <= Number(b.settings.expiryWarnDays || 30) ? `<span class="shelf-warn">expires ${esc(fmtDate(left))}</span>` : `expires ${esc(fmtDate(left))}`;
  };
  /** Its photo, over the icon for what it is (which stays when the photo can't be loaded). */
  const pictureHtml = (i) => {
    const photo = /^https:/i.test(i.image_url || '') && safeHref(i.image_url);
    return `<span class="shelf-pic"><span class="os-tile is-lg tone-teal" aria-hidden="true">${icon(pictureOf(i, catName.get(i.category_id)), 20)}</span>${photo ? `<img src="${esc(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
  };
  /** How much is left against the amount to keep; without that amount, only a word when there is something to say. Whoever manages Inventory presses it to set the amount. */
  const levelHtml = (i, l) => {
    const keep = Number(i.reorder_point) || 0, word = l.label === 'Good' ? '' : l.label;
    const html = levelBar(Number(i.available) || 0, keep, { state: l.key, word }) || (word ? `<span class="os-level is-${l.key}"><span class="os-level-word"><b>${esc(word)}</b></span></span>` : '');
    if (!can.manage()) return html;
    const says = `${i.name}: ${[word, keep ? `keep ${plainQty(keep, i.unit)}` : 'no low level yet'].filter(Boolean).join(', ')}. ${keep ? 'Change' : 'Set'} when this counts as low`;
    return `<button type="button" class="shelf-level" data-level="${esc(i.id)}" title="${keep ? 'Change' : 'Set'} when this counts as low" aria-label="${esc(says)}">${html}${keep ? '' : '<span class="shelf-set">Set a low level</span>'}</button>`;
  };
  const row = (i) => {
    const l = levelOf(i);
    const have = Number(i.available) || 0;
    const r = runs.get(i.id);
    const bits = [i.description ? `<span class="shelf-note">${esc(i.description)}</span>` : '', esc(whereOf(i)), expiryOf(i), r && have > 0 ? `${esc(roughly(r.days))} left` : '', Number(i.unusable) ? `${esc(plainQty(i.unusable, i.unit))} can't be used` : '',
      l.coming ? 'more on the way' : l.key !== 'ok' ? `<button type="button" class="link-btn" data-order="${esc(i.id)}" aria-label="Order ${esc(i.name)}">Order</button>` : ''].filter(Boolean);
    return `<li class="shelf-row is-${l.key}" data-id="${esc(i.id)}">
      ${pictureHtml(i)}
      <div class="shelf-what"><a href="${itemHref(i.id)}">${esc(i.name)}</a>${i.hazardous ? ' <span class="inv-hazard-dot" title="Hazardous" aria-label="Hazardous">⚠</span>' : ''}
        <div class="muted small">${bits.join(' · ')}</div></div>
      <div class="shelf-state">${levelHtml(i, l)}</div>
      <div class="shelf-count">
        ${can.use() ? `<button type="button" class="shelf-btn shelf-minus" data-take="${esc(i.id)}" ${have > 0 ? '' : 'disabled'} aria-label="Used one ${esc(i.name)}"><b>−</b> Used 1</button>` : ''}
        <strong aria-live="polite">${esc(plainQty(have, i.unit))}</strong>
        ${can.use() || can.receive() ? `<button type="button" class="shelf-btn shelf-plus" data-add="${esc(i.id)}" aria-label="Add one ${esc(i.name)}"><b>+</b> Add 1</button>` : ''}
      </div>
      <div class="shelf-more">${can.use() ? `<button type="button" class="link-btn" data-gone="${esc(i.id)}" ${have > 0 ? '' : 'disabled'}>All gone</button>` : ''}
        ${can.manage() ? `<button type="button" class="link-btn" data-edit="${esc(i.id)}" aria-label="Edit ${esc(i.name)}">Edit</button>` : ''}</div>
    </li>`;
  };
  /** Each place: its drawing, how many things, and in words what is out or low there. */
  const drawPlaces = () => el.querySelectorAll('[data-place]').forEach((t) => {
    const p = places.find((x) => x.id === t.dataset.place), n = { out: 0, low: 0, ok: 0 };
    for (const i of items) if (p.items.has(i.id)) n[levelOf(i).key] += 1;
    t.setAttribute('aria-pressed', String(p === shownPlace));
    const html = `${drawingSvg(p.drawing, n)}<span class="shop-words"><b>${esc(p.name)}</b><small>${[`${p.items.size} thing${p.items.size === 1 ? '' : 's'}`, n.out && `<span class="is-out">${n.out} out</span>`, n.low && `<span class="is-low">${n.low} low</span>`].filter(Boolean).join(' · ')}</small></span>`;
    if (t.dataset.drawn !== `${n.out} ${n.low}`) (t.dataset.drawn = `${n.out} ${n.low}`, t.innerHTML = html);
  });
  const counts = () => {
    drawPlaces();
    const n = { chem: chem.size, low: items.filter(isLow).length, all: items.length };
    el.querySelectorAll('[data-n]').forEach((s) => (s.textContent = n[s.dataset.n]));
    el.querySelectorAll('[data-view]').forEach((t) => t.setAttribute('aria-pressed', String(!q && !shownPlace && t.dataset.view === view)));
    list.querySelectorAll('[data-low-n]').forEach((s) => (s.textContent = shown().filter(isLow).length));
    const all = list.querySelector('[data-order-all]');
    if (all) {
      all.hidden = !toOrder().length;
      all.textContent = toOrder().length === 1 ? 'Order it' : `Order all ${toOrder().length}`;
    }
  };
  /** What is low here and not on its way yet. */
  const toOrder = () => shown().filter((i) => isLow(i) && !levelOf(i).coming);
  const headHtml = (g) => `<li class="shelf-group"><h2>${esc(g)}${g === LOW ? ' <span data-low-n></span>' : ''}</h2>${g === LOW ? '<button type="button" class="btn btn-primary" data-order-all></button>' : ''}</li>`;
  const draw = () => {
    askComing();
    const rows = shown();
    const ordered = q ? onOrder() : [];
    const names = new Set(rows.map((i) => group.get(i.id)));
    const plainList = q || (view !== 'low' && names.size < 2 && !names.has(LOW));
    const heads = [LOW, ...[...new Set(rows.map((i) => group.get(i.id)))].filter((g) => ![LOW, 'Everything else'].includes(g)).sort(), 'Everything else'];
    const batches = batchesBox(rows, plainList ? [] : view === 'low' ? rows : rows.filter((i) => group.get(i.id) === LOW));
    list.innerHTML = rows.length ? (plainList ? batches + rows.map(row).join('') : view === 'low' ? headHtml(LOW) + rows.map(row).join('') + batches : heads.map((g) => {
      const mine = rows.filter((i) => group.get(i.id) === g);
      return (mine.length ? headHtml(g) + mine.map(row).join('') : '') + (g === LOW ? batches : '');
    }).join('')) : ordered.length ? '' : `<li class="empty">${q ? `Nothing called "${esc(q)}".` : view === 'low' ? 'Nothing is running low.' : `Nothing here yet.${can.receive() ? ' <a href="#/inventory/first-count">Count a shelf</a> or use + Add item.' : ''}`}</li>`;
    list.insertAdjacentHTML('beforeend', ordered.map(orderedRow).join(''));
    counts();
  };
  /** Redraw one row in place (the button they're tapping keeps the focus). */
  const redraw = (i) => {
    const li = list.querySelector(`[data-id="${CSS.escape(i.id)}"]`);
    if (!li) return counts();
    const focus = li.contains(document.activeElement) ? ['take', 'add', 'gone', 'level'].find((k) => document.activeElement.dataset[k]) : '';
    li.outerHTML = row(i);
    if (focus) list.querySelector(`[data-${focus}="${CSS.escape(i.id)}"]:not(:disabled)`)?.focus();
    counts();
  };

  // ---- tapping: the number changes at once, the database follows in order ------------------------------
  const bump = (s, d) => { s.qty = Number(s.qty) + d; };
  const change = (i, d) => { i.available = Number(i.available) + d; i.on_hand = Number(i.on_hand) + d; };
  const send = (i, job, one = null) => inTurn(i.id, job).catch((err) => {
    if (one) one.failed = true;
    run = null;
    toast(err.message, 'bad');
    return refresh(ctx);   // show what's really there
  });
  const notice = (i, dir, one) => {
    if (run?.id !== i.id || run.dir !== dir || Date.now() - run.at > 9000) run = { id: i.id, dir, takes: [] };
    run.takes.push(one);
    say(i, run);
  };
  const say = (i, mine) => {
    const dir = mine.dir;
    mine.at = Date.now();
    const l = levelOf(i);
    return toast(`${dir < 0 ? 'Used' : 'Added'} ${plainQty(sum(kept(mine)), i.unit)} × ${i.name}${dir < 0 ? ', for General shop' : ''}. ${dir < 0 && l.key !== 'ok' ? (l.key === 'out' ? 'That was the last one!' : `Only ${plainQty(i.available, i.unit)} left.`) : `${plainQty(i.available, i.unit)} now.`}`,
      'ok', { undo: () => undo(i, mine), ...(dir < 0 ? { also: { label: 'Change', title: 'Change what it was for', run: () => countFor(i, mine) } } : {}) });
  };
  /**
   * "Change" beside "for General shop": the same parts, counted for a division or subsystem instead (taken back, then taken out for it).
   * Unless it's saved everything stays: closed, or nothing picked, the same notice comes back and goes on counting. When it fails
   * halfway, what was done is put back.
   */
  const countFor = async (i, r) => {
    list.inert = true;   // until the window is there: a tap now would not be in it
    let start;
    try { start = await myStart(); } finally { list.inert = false; }
    let steps = null;   // what a save that failed may have done: { back: [{ one, by }], again: [{ op, location_id, lot_id, qty }] }
    const putBack = async () => {
      if (!steps) return;
      const { back, again } = steps;
      const did = new Set((await inv.movements({ opIds: [...back.map((x) => x.by), ...again.map((x) => x.op)] }, 1000)).map((m) => m.op_id));
      for (const x of again) if (did.has(x.op)) await inv.reverse(x.undo, x.op, 'The change was not saved');
      for (const x of back) if (did.has(x.by)) {
        const { location_id, lot_id, qty } = x.one;
        await inv.consume(x.redo, { item_id: i.id, location_id, lot_id, qty, ...GENERAL });
        x.one.op = x.redo;
        x.by = newOpId();   // done: not again if one of the others has to be tried again
      }
      steps = null;
    };
    const save = async (what) => {
      await putBack();
      const takes = kept(r), again = [];   // one use for each place it came from
      for (const { location_id, lot_id, qty } of takes) {
        const same = again.find((x) => x.location_id === location_id && x.lot_id === lot_id);
        if (same) same.qty = sum([same, { qty }]);
        else again.push({ location_id, lot_id, qty, op: newOpId(), undo: newOpId() });
      }
      if (!again.length) throw new Error('None of them were saved as used, so there is nothing to change.');
      steps = { back: takes.map((one) => ({ one, by: newOpId(), redo: newOpId() })).reverse(), again };
      try {
        for (const x of steps.back) await inv.reverse(x.by, x.one.op, 'Counted for something else');
        for (const { op, location_id, lot_id, qty } of again) await inv.consume(op, { item_id: i.id, location_id, lot_id, qty, ...what });
      } catch (err) {
        await putBack().catch(() => {});   // no connection, say: tried again with the next Save, or when it's closed
        throw err;
      }
      steps = null;
      const sub = b.subsystems.find((s) => s.id === what.subsystem_id), div = b.divisions.find((d) => d.id === what.division_id);
      return { name: (sub || div)?.name || '', takes: again };
    };
    let saving = null;
    const n = sum(kept(r));
    let res = await formDialog({
      title: `What was ${esc(i.name)} for?`, submit: 'Save',
      body: `<p class="hint">${esc(plainQty(n, i.unit))} used. This only changes what ${n === 1 ? 'it counts' : 'they count'} for.</p>${attributionFields(b, start)}`,
      onOpen: (f) => { f.readAttr = bindAttribution(f, b, start); },
      onSubmit: (f) => {
        const what = f.readAttr();
        if (what.use_for === 'general') return { same: true };
        if (run === r) run = null;   // what is tapped after closing the window while it's being saved is a new count
        return (saving = inTurn(i.id, () => save(what)));
      },
    });
    if (!res && saving) res = await saving.catch(() => null);   // closed while it was being saved
    if (res?.takes) {
      await refresh(ctx);
      return toast(`${plainQty(sum(res.takes), i.unit)} × ${i.name} used, for ${res.name}.`, 'ok', { undo: () => undo(i, res) });
    }
    if (steps) {
      try { await inTurn(i.id, putBack); } catch (err) {
        await refresh(ctx);
        return toast(`${i.name}: the change was not saved, and what was used may be back in stock. Check the number. (${err.message})`, 'bad');
      }
    }
    if (!kept(r).length || (run && run !== r)) return;
    run = r;
    say(shownItems.find((x) => x.id === i.id) || i, r).querySelector('.os-toast-also')?.focus({ preventScroll: true });   // where they were
  };
  const undo = (i, r) => {
    run = null;
    inTurn(i.id, async () => { for (const x of kept(r).reverse()) await inv.reverse(newOpId(), x.op, 'Undo (tapped by mistake)'); })
      .then(() => `Undone: ${i.name}`, (err) => ({ bad: err.message }))
      .then(async (said) => { await refresh(ctx); toast(said.bad || said, said.bad ? 'bad' : 'ok'); });
  };
  /** Take n out (n = Infinity: everything usable), a bucket at a time, soonest expiry first. */
  const take = (i, n) => {
    let left = n;
    for (const from of takeFrom(i, stock, lotById, today)) {
      if (left <= 0) break;
      const s = stock.find((x) => x.id === from.id);
      const amount = Math.min(left, Number(s.qty));
      const one = { op: newOpId(), location_id: s.location_id, lot_id: s.lot_id, qty: amount };
      const { op, ...what } = one;
      bump(s, -amount);
      change(i, -amount);
      left -= amount;
      send(i, () => inv.consume(op, { item_id: i.id, ...what, ...GENERAL }), one);
      notice(i, -1, one);
    }
    invalidate();
    redraw(i);
  };
  const add = async (i) => {
    let place = putInto(i, stock);
    let lot = null;
    if (i.track_lots) {   // it has an expiry date: the one thing worth asking
      const r = await formDialog({
        title: `Add one ${esc(i.name)}`, submit: 'Add it',
        body: '<div class="field"><label for="x-exp">When does it expire?</label><input id="x-exp" name="exp" type="date"><div class="hint">It\'s printed on the container. Leave it empty if there isn\'t one.</div></div>',
        onSubmit: (f) => ({ exp: f.exp.value }),
      });
      if (!r) return;
      lot = datedLot(today, r.exp);
    }
    if (!place) {
      place = await askPlace(b, i.name);
      if (!place) return;
      i.default_location_id = place;   // for the rest of this visit
    }
    const op = newOpId();
    const p = { item_id: i.id, location_id: place, qty: 1 };
    if (lot) {
      await send(i, () => inv.receive(op, { ...p, lot, source: 'Added by hand' }));
      return refresh(ctx);
    }
    let s = stock.find((x) => x.item_id === i.id && x.location_id === place && !x.lot_id && x.status === 'available');
    if (!s) stock.push((s = { id: op, item_id: i.id, location_id: place, lot_id: null, status: 'available', qty: 0 }));
    bump(s, 1);
    change(i, 1);
    const one = { op, qty: 1 };
    send(i, () => (can.receive() ? inv.receive(op, { ...p, source: 'Added by hand' }) : inv.putBack(op, { ...p, ...GENERAL })), one);
    notice(i, 1, one);
    invalidate();
    redraw(i);
  };
  /** "Tell us it's low at…", from the row (inventory managers). */
  const setLevel = async (i) => {
    const r = await formDialog({
      title: `When is ${esc(i.name)} low?`, submit: 'Save',
      body: `<div class="field"><label for="x-low">It's low when this many are left</label><input id="x-low" name="low" type="number" min="0" step="any" inputmode="decimal" value="${esc(i.reorder_point ?? '')}">
        <div class="hint">Then it moves to "Running low". Leave it empty to only hear about it when it's out.</div></div>`,
      onSubmit: async (f) => {
        const whole = await inv.item(i.id);   // saving an item sends all of it
        await inv.saveItem(i.id, { ...whole, reorder_point: f.low.value });
        return { low: f.low.value === '' ? null : Number(f.low.value) };
      },
    });
    if (!r) return;
    i.reorder_point = r.low;
    invalidate();
    redraw(i);
  };
  const order = async (picked) => {
    const html = await confirmRestock(picked);
    if (!html) return;
    el.querySelector('[data-made]').innerHTML = html;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const edit = async (id) => {
    await queue.get(id);   // a tap still being saved
    const r = await editItemDialog(b, id);
    if (!r) return;
    await refresh(ctx);
    toast(r.removed ? `${r.name} removed from inventory.` : `Saved: ${r.name}`);
  };

  draw();
  el.querySelector('[data-new]')?.addEventListener('click', () => addHere(b, {}, () => refresh(ctx)));
  if (ctx.params.adding) {   // #/inventory/items/new, from any page: the form over the first page, which is where closing it leaves them
    const start = ctx.params.query;
    ctx.params = { ...ctx.params, adding: false, query: new URLSearchParams() };
    history.replaceState(history.state, '', '#/inventory');
    addHere(b, { name: start?.get('name') || '', mpn: start?.get('mpn') || '', qty: start?.get('qty') || 1 }, () => refresh(ctx));
  }
  /** The search is in the address, so it's still there after an item is changed, or on the way back. */
  const keepAddress = (back = false) => {
    const p = new URLSearchParams(ctx.params.query);
    if (q) p.set('q', q);
    else p.delete('q');
    if (shownPlace) p.set('place', shownPlace.id);
    else p.delete('place');
    const to = `${location.hash.split('?')[0]}${p.size ? `?${p}` : ''}`;
    if (back) history.pushState(null, '', to);
    else history.replaceState(history.state, '', to);
  };
  el.querySelector('[data-q]').addEventListener('input', (e) => ((q = e.target.value.trim()), (shownPlace = null), keepAddress(), draw()));
  el.querySelector('.shelf-tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-view]');
    if (!t) return;
    view = t.dataset.view;
    q = '';
    shownPlace = null;
    el.querySelector('[data-q]').value = '';
    ctx.params.query?.delete('show');   // they picked another one
    keepAddress();
    try { localStorage.setItem(VIEW, view); } catch { /* fine without it */ }
    draw();
  });
  if (shownPlace) requestAnimationFrame(() => {   // it can be further along the row
    const t = el.querySelector('[data-place][aria-pressed="true"]'), row = t?.parentElement;
    if (row) row.scrollLeft = t.offsetLeft - row.offsetLeft - (row.clientWidth - t.offsetWidth) / 2;
  });
  /** A place shows everything in it, whatever was picked above; pressed again, everything. Each is a step for Back. */
  el.querySelector('[data-places]')?.addEventListener('click', (e) => {
    const t = e.target.closest('[data-place]');
    if (!t) return;
    shownPlace = shownPlace?.id === t.dataset.place ? null : places.find((p) => p.id === t.dataset.place);
    q = '';
    el.querySelector('[data-q]').value = '';
    if (shownPlace) ctx.params.query?.delete('show');
    else (view = 'all', ctx.params.query?.set('show', 'all'));
    keepAddress(true);
    draw();
  });
  const byId = (id) => items.find((i) => i.id === id);
  list.addEventListener('error', (e) => e.target.closest?.('.shelf-pic') && e.target.remove(), true);   // a photo that can't be loaded: its icon is under it
  list.addEventListener('click', (e) => {
    if (e.target.closest('[data-order-all]')) return order(toOrder());
    const t = e.target.closest('[data-take], [data-add], [data-gone], [data-order], [data-level], [data-edit]');
    if (!t) return;
    const { take: one, add: more, gone, order: buy, level: lvl } = t.dataset;
    if (lvl) return setLevel(byId(lvl));
    if (t.dataset.edit) return edit(t.dataset.edit);
    if (one) take(byId(one), oneLess(byId(one)));
    else if (more) add(byId(more));
    else if (gone) take(byId(gone), Infinity);
    else order([byId(buy)]);
  });
  shortListClicks(el);
  el.querySelector('.shelf-orders')?.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-arrived]');
    if (!t) return;
    const o = orders.get(t.dataset.arrived);
    t.disabled = true;
    try {
      const r = await arriveDialog({ id: o.request_id, request_number: o.request_number });
      if (!r) return;
      await refresh(ctx);
      toast(arrivedMessage(o.request_number, r));
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      t.disabled = false;
    }
  });
  el.querySelector('[data-download]').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await Promise.all(queue.values());
      const fresh = await loadBase({ fresh: true });
      await downloadWorkbook(`inventory-${fileDate()}.xlsx`, [catalogSheet(fresh), await stockSheet(fresh), lowStockSheet(fresh)]);
    } catch (err) {
      toast(`Couldn't make the spreadsheet: ${err.message}`, 'bad');
    } finally {
      e.target.disabled = false;
    }
  });
}
