/**
 * Inventory's first page: what we have, with big − and + buttons. Made for someone in the shop with a phone and no
 * time: one tap takes one out, one tap puts one in, Undo fixes a slip. What's low or out comes first, and orders on
 * their way are above it: what arrived first, the rest folded to one line. The detailed tools (lots, moves, counts, reports) are on the other tabs.
 */
import { esc, fmtDate, listDate, takeFlash, moreMenu, softReads } from '../../ui.js';
import { toast } from '../../../../shared/toast.js';
import { levelBar, vendorTile } from '../../../../shared/look.js';
import { appTitle, icon } from '../../../../shared/icons.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { isLead, pageLayout } from '../../pageLayout.js';
import { safeHref } from '../../../../shared/app-switcher.js';
import { inv } from '../../inventory/api.js';
import { isChemical, plainQty, takeFrom, putInto, oneLess, forecast, roughly, level, datedLot, pictureOf } from '../../inventory/simple.js';
import { placesOf, drawingSvg } from '../../inventory/places.js';
import { loadBase, invalidate, header, needsDatabase, itemHref, can, formDialog, newOpId, shortList, shortListClicks, attributionFields, bindAttribution, myStart } from './kit.js';
import { matches } from './items.js';
import { askPlace } from './place.js';
import { addItemDialog, editItemDialog } from './itemDialog.js';
import { arriveDialog, arrivedMessage } from './arrive.js';
import { confirmRestock } from './restock.js';
import { presetsLeft } from '../../inventory/presets.js';
import { downloadWorkbook, catalogSheet, stockSheet, lowStockSheet, fileDate } from './exporting.js';

const VIEW = 'onesolar:inv-view';
const GENERAL = { use_for: 'general', division_id: null, subsystem_id: null };
const isoDay = (d) => d.toLocaleDateString('en-CA');
const LOW = 'Running low or out';
const RANK = { out: 0, low: 1, ok: 2 };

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
      <div class="shelf-tabs" role="group" aria-label="Show">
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
  const onOrder = () => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const fits = (...of) => words.every((w) => of.join(' ').toLowerCase().includes(w));
    const came = (coming?.loose || []).flatMap((r) => r.lines.filter((name) => fits(name)).map((name) => ({ name, number: r.request_number, vendor: r.vendor, here: true })));
    const has = new Set(came.map((x) => `${x.number} ${x.name}`));
    const still = (coming?.lines || []).filter((l) => l.status === 'Ordered' && fits(l.item_name, l.part_number || '') && !has.has(`${l.request_number} ${l.item_name}`))
      .map((l) => ({ name: l.item_name, number: l.request_number, vendor: l.vendor, here: !!l.arrived_on, on: l.ordered_on }));
    return [...came, ...still].slice(0, 5);
  };
  const orderedRow = (x) => `<li class="shelf-ordered">${shopTile(x.vendor)}<div><strong>${esc(x.name)}</strong>
      <div class="muted small">${x.here ? `Here, but not on a shelf in Inventory yet (${esc(x.number)})` : `On order (${esc(x.number)}${x.on ? `, ${listDate(x.on)}` : ''}). Is it here?`}</div></div>
    <a class="btn btn-sm" href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(x.number)}`))}" aria-label="${esc(`Open the order for ${x.name}`)}">Open the order</a></li>`;

  const shown = () => items.filter((i) => (q ? matches(i, q) : shownPlace ? shownPlace.items.has(i.id) : view === 'all' || (view === 'chem' ? chem.has(i.id) : isLow(i))));
  const whereOf = (i) => {
    const ids = [...new Set(stock.filter((s) => s.item_id === i.id && Number(s.qty) > 0).map((s) => s.location_id))];
    if (!ids.length && putInto(i, stock)) ids.push(putInto(i, stock));
    return ids.map((id) => b.locById.get(id)?.name || b.locById.get(id)?.code).filter(Boolean).slice(0, 2).join(', ');
  };
  const expiryOf = (i) => {
    const left = stock.filter((s) => s.item_id === i.id && s.lot_id && Number(s.qty) > 0).map((s) => lotById.get(s.lot_id)?.expires_on).filter(Boolean).sort()[0];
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
    list.innerHTML = rows.length ? (plainList ? rows.map(row).join('') : view === 'low' ? headHtml(LOW) + rows.map(row).join('') : heads.map((g) => {
      const mine = rows.filter((i) => group.get(i.id) === g);
      return mine.length ? headHtml(g) + mine.map(row).join('') : '';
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
  const queue = new Map();    // item id → the last change still being saved
  let run = null;             // { id, dir, n, ops }: taps in a row on one item share one notice and one Undo
  const bump = (s, d) => { s.qty = Number(s.qty) + d; };
  const change = (i, d) => { i.available = Number(i.available) + d; i.on_hand = Number(i.on_hand) + d; };
  const send = (i, job) => {
    const p = (queue.get(i.id) || Promise.resolve()).then(job).catch((err) => {
      run = null;
      invalidate();
      toast(err.message, 'bad');
      return ctx.rerender();   // show what's really there
    });
    queue.set(i.id, p);
    return p;
  };
  const notice = (i, dir, n, op, from = null) => {
    if (run?.id !== i.id || run.dir !== dir || Date.now() - run.at > 9000) run = { id: i.id, dir, n: 0, ops: [], from: [] };
    run.n += n;
    run.at = Date.now();
    run.ops.push(op);
    if (from) run.from.push(from);
    const mine = run;
    const l = levelOf(i);
    toast(`${dir < 0 ? 'Used' : 'Added'} ${plainQty(run.n, i.unit)} × ${i.name}${dir < 0 ? ', for General shop' : ''}. ${dir < 0 && l.key !== 'ok' ? (l.key === 'out' ? 'That was the last one!' : `Only ${plainQty(i.available, i.unit)} left.`) : `${plainQty(i.available, i.unit)} now.`}`,
      'ok', { undo: () => undo(i, mine), ...(dir < 0 ? { also: { label: 'Change', title: 'Change what it was for', run: () => countFor(i, mine) } } : {}) });
  };
  /** "Change" beside "for General shop": the same parts, counted for a division or subsystem instead (taken back, then taken out for it). */
  const countFor = async (i, r) => {
    run = null;
    const start = await myStart();
    const back = r.ops.map((op) => ({ op, by: newOpId(), done: false }));
    const again = [];   // one use for each place it came from
    for (const f of r.from) {
      const same = again.find((x) => x.location_id === f.location_id && x.lot_id === f.lot_id);
      if (same) same.qty += f.qty;
      else again.push({ ...f, op: newOpId(), done: false });
    }
    const res = await formDialog({
      title: `What was ${esc(i.name)} for?`, submit: 'Save',
      body: `<p class="hint">${esc(plainQty(r.n, i.unit))} used. This only changes what ${r.n === 1 ? 'it counts' : 'they count'} for.</p>${attributionFields(b, start)}`,
      onOpen: (f) => { f.readAttr = bindAttribution(f, b, start); },
      onSubmit: async (f) => {
        await queue.get(i.id);
        const what = f.readAttr();
        if (what.use_for === 'general') return { same: true };
        for (const x of [...back].reverse()) if (!x.done) (await inv.reverse(x.by, x.op, 'Counted for something else'), (x.done = true));
        for (const { op, done, ...x } of again) {
          if (done) continue;
          await inv.consume(op, { item_id: i.id, ...x, ...what });
          again.find((a) => a.op === op).done = true;
        }
        const sub = b.subsystems.find((s) => s.id === what.subsystem_id), div = b.divisions.find((d) => d.id === what.division_id);
        return { name: (sub || div)?.name || '' };
      },
    });
    if (res?.same) return;
    if (!res && !back.some((x) => x.done)) return;
    invalidate();
    await ctx.rerender();
    if (res) toast(`${plainQty(r.n, i.unit)} × ${i.name} used, for ${res.name}.`);
    else toast(`${i.name} is back in stock: it wasn't counted for anything.`, 'bad');
  };
  const undo = (i, r) => {
    run = null;
    send(i, async () => {
      for (const op of [...r.ops].reverse()) await inv.reverse(newOpId(), op, 'Undo (tapped by mistake)');
      invalidate();
      await ctx.rerender();
      toast(`Undone: ${i.name}`);
    });
  };
  /** Take n out (n = Infinity: everything usable), a bucket at a time, soonest expiry first. */
  const take = (i, n) => {
    let left = n;
    for (const from of takeFrom(i, stock, lotById, today)) {
      if (left <= 0) break;
      const s = stock.find((x) => x.id === from.id);
      const amount = Math.min(left, Number(s.qty));
      const op = newOpId();
      bump(s, -amount);
      change(i, -amount);
      left -= amount;
      send(i, () => inv.consume(op, { item_id: i.id, location_id: s.location_id, lot_id: s.lot_id, qty: amount, ...GENERAL }));
      notice(i, -1, amount, op, { location_id: s.location_id, lot_id: s.lot_id, qty: amount });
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
      invalidate();
      return ctx.rerender();
    }
    let s = stock.find((x) => x.item_id === i.id && x.location_id === place && !x.lot_id && x.status === 'available');
    if (!s) stock.push((s = { id: op, item_id: i.id, location_id: place, lot_id: null, status: 'available', qty: 0 }));
    bump(s, 1);
    change(i, 1);
    send(i, () => (can.receive() ? inv.receive(op, { ...p, source: 'Added by hand' }) : inv.putBack(op, { ...p, ...GENERAL })));
    notice(i, 1, 1, op);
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
    await ctx.rerender();
    toast(r.removed ? `${r.name} removed from inventory.` : `Saved: ${r.name}`);
  };

  draw();
  el.querySelector('[data-new]')?.addEventListener('click', async () => {
    const r = await addItemDialog(b);
    if (!r) return;
    await ctx.rerender();
    toast(`${r.name} added to inventory.`);
  });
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
      await ctx.rerender();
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
