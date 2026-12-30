/**
 * One item: how much is left, with the buttons to use some or put it back (this is where a scanned label lands), how it went down
 * in 30 days and for which subsystems, where it is when that's more than one place, its lots, and its history (with Undo).
 * Details, suppliers, its label, files and every change to its record fold away.
 */
import { relatedPanel, inventoryWhereUsed } from '../../related.js';
import { esc, fmtDate, fmtDateTime, fmtMoney, takeFlash, setFlash, moreMenu, softReads } from '../../ui.js';
import { noteVisit } from '../../../../shared/recent.js';
import { renderAttachments } from '../../attachments.js';
import { activityFeed } from '../../activity.js';
import { inv } from '../../inventory/api.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { HAZARDS } from '../../inventory/core.js';
import { pictureOf, plainQty } from '../../inventory/simple.js';
import { pace, ticks, inDays, dayBefore, PACE_DAYS } from '../../inventory/pace.js';
import { supabase } from '../../supabase.js';
import { icon } from '../../../../shared/icons.js';
import { dateChip, divisionDot, loadDivisionColors, teamToday, companyName } from '../../../../shared/look.js';
import { loadBase, invalidate, header, needsDatabase, stateChip, hazardChips, qty, locHref, locLabel, can, actionsFor, stockDialog,
  formDialog, lotLabel, lotProblem, firstExpiringFirst } from './kit.js';
import { loadHistory, itemHistory, bindUndo } from './history.js';
import { labelHtml, setLabelSelection } from './labels.js';
import { suggestNames } from '../../suggestNames.js';

const SHOWN = 8;        // so much of its history is here; the rest is one click away
let unfolded = '';      // the item whose details are open: they stay open when the page is drawn again
const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });

/** How many there were, day by day; the dashed line is the amount to keep. The words are HTML, so they stay readable on a phone. */
function chartHtml(p, item, keep) {
  const top = Math.max(...p.points.map((x) => x.n), Number(keep) || 0) * 1.04 || 1;
  const y = (n) => 100 - (n / top) * 100;
  const last = p.points.length - 1;
  const line = p.points.map((x, i) => (i ? `H${((i / last) * 100).toFixed(2)}V${y(x.n).toFixed(2)}` : `M0 ${y(x.n).toFixed(2)}`)).join('');
  const [first, now] = [p.points[0], p.points[last]];
  return `<div class="part-chart" role="img" aria-label="${esc(`${plainQty(first.n, item.unit)} on ${shortDay(first.day)}, ${plainQty(now.n, item.unit)} today${keep > 0 ? `. Keep ${keep}` : ''}`)}">
    <div class="part-plot">${ticks(top, keep).map((n) => `<i class="part-tick" style="bottom:${(100 - y(n)).toFixed(2)}%"><span>${esc(n.toLocaleString('en-US'))}</span></i>`).join('')}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="part-area" d="${line}V100H0Z"/><path class="part-line" d="${line}"/></svg>
      ${keep > 0 ? `<i class="part-keep${y(keep) > 86 ? ' is-low' : ''}" style="bottom:${(100 - y(keep)).toFixed(2)}%"><span>Keep ${esc(Number(keep).toLocaleString('en-US'))}</span></i>` : ''}
      <b class="part-end" style="bottom:${(100 - y(now.n)).toFixed(2)}%"><span>${esc(now.n.toLocaleString('en-US'))}</span></b></div>
    <div class="part-days"><span>${esc(shortDay(first.day))}</span><span>${esc(shortDay(p.points[last / 2].day))}</span><span>Today</span></div></div>`;
}

/** Which subsystem used how much. Never which person: that's in the history. */
function usedHtml(p) {
  const most = p.by[0].n;
  const rows = p.by.length > 6 ? [...p.by.slice(0, 5), { name: `${p.by.length - 5} others`, division: '', n: p.by.slice(5).reduce((t, g) => t + g.n, 0) }] : p.by;
  return `<div class="part-used"><h2>Who used it <span class="muted">${esc(p.used.toLocaleString('en-US'))} in ${PACE_DAYS} days</span></h2>
    <ul>${rows.map((g) => `<li>${divisionDot(g.division)}<span>${esc(g.name)}</span><i aria-hidden="true"><i style="width:${Math.min(100, (g.n / most) * 100).toFixed(1)}%"></i></i><b>${esc(g.n.toLocaleString('en-US'))}</b></li>`).join('')}</ul></div>`;
}

export async function renderInvItem(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const id = ctx.params.id;
  const load = softReads();
  const [b, item, stock, lots, parts, prefs, history, audit, reserved, moves] = await Promise.all([
    loadBase(), inv.item(id), inv.stock({ itemId: id }), inv.lots(id), inv.supplierParts(id), inv.myPrefs().catch(() => null),
    loadHistory({ itemId: id }, 60), load(inv.audit(id), [], 'the changes made to it'),
    load(inv.reserved([id]).then((r) => r[id] || null), null, 'what\'s reserved, so more may look available than is'),   // 061
    load(inv.movements({ itemId: id, from: dayBefore(teamToday()) }, 1000), [], 'how it was used lately'),
  ]);
  if (!item) {
    el.innerHTML = `<section class="card no-access"><h1>Item not found</h1><p>It may have been removed, or the label is from somewhere else.</p>
      <a class="btn" href="#/inventory/items">All items</a></section>`;
    return;
  }
  const totals = b.itemById.get(id) || { ...item, on_hand: 0, available: 0, quarantined: 0, on_order: 0 };
  const lotById = new Map(lots.map((l) => [l.id, l]));
  const here = stock.filter((s) => Number(s.qty) > 0).sort((a, c) => locLabel(b, a.location_id).localeCompare(locLabel(b, c.location_id)));
  const category = b.categories.find((c) => c.id === item.category_id);
  const actions = actionsFor(item);
  loadDivisionColors(supabase);   // not waited for: a division is slate until they're here
  const keep = item.reorder_point === null ? null : Number(item.reorder_point);
  const p = pace({ have: Number(totals.available), keep, moves, today: teamToday(), made: item.created_at ? String(item.created_at).slice(0, 10) : '' });
  // one plain shelf is said at the top; more of them, lots or something set aside need the table
  const manyPlaces = here.length > 1 || item.track_lots || here.some((s) => s.status !== 'available');
  const place = here.length === 1 ? here[0].location_id : here.length ? null : item.default_location_id;
  const placeName = place ? b.locById.get(place)?.name || locLabel(b, place) : '';
  // none left: there is nothing to use, so receiving takes its place for people who may
  const first = Number(totals.available) <= 0 && actions.some(([k]) => k === 'receive') ? ['receive', 'return'] : ['use', 'return'];
  const main = first.map((k) => actions.find(([a]) => a === k)).filter(Boolean), others = actions.filter(([k]) => !first.includes(k));
  const front = main.length ? main : others.splice(0, 1);
  const facts = [Number(totals.quarantined) && `${qty(totals.quarantined, item)} set aside`, Number(totals.unusable) && `${qty(totals.unusable, item)} in expired lots`,
    Number(totals.on_order) && `${qty(totals.on_order, item)} on order`, Number(totals.requested) && `${qty(totals.requested, item)} requested, not ordered yet`].filter(Boolean);
  const state = stateChip(totals);
  const lastCount = totals.last_counted ? fmtDate(totals.last_counted) : 'never';

  noteVisit({ id: item.sku, title: item.name, href: `inventory/#/inventory/items/${id}`, app: 'inventory' });
  el.innerHTML = `${takeFlash()}<div data-result></div>${header(`<span class="os-tile is-lg tone-teal" aria-hidden="true">${icon(pictureOf(item, category?.name), 22)}</span><span>${esc(item.name)}</span>`,
    `<span class="mono">${esc(item.sku)}</span>${item.mpn ? ` · ${esc(item.manufacturer)} ${esc(item.mpn)}` : ''}${place ? ` <a class="part-place" href="${locHref(place)}">${icon('orders', 14)} ${esc(placeName)}</a>` : here.length > 1 ? ` · ${here.length} places` : ''}
     ${item.status !== 'active' ? ` <span class="chip chip-tone tone-gray">${esc(item.status)}</span>` : ''}`,
    moreMenu([...others.map(([k, l]) => `<button type="button" data-act="${k}">${esc(l)}</button>`), can.manage() && `<a href="#/inventory/items/${esc(id)}/edit">Edit</a>`, '<button type="button" data-print-label>Print label</button>']))}
    ${load.note()}
    ${item.hazardous ? `<div class="alert alert-warning inv-safety"><strong>Hazardous.</strong> ${hazardChips(item.hazard_classes)}
      ${item.storage_notes ? `<div>Storage: ${esc(item.storage_notes)}</div>` : ''}${item.sds_url ? `<div><a href="${esc(item.sds_url)}" target="_blank" rel="noopener">Safety data sheet (SDS)</a></div>` : ''}
      <div class="small">This complements UF's official hazardous-material inventory and safety procedures; it doesn't replace them.</div></div>` : ''}

    <section class="card part-now" data-next>
      <div class="part-top"><div class="inv-big"><p><strong>${esc(plainQty(totals.available, item.unit))}</strong> left${/data-state="ok"/.test(state) ? '' : ` ${state}`}</p>
        ${p.days === null ? '' : `<p class="part-pace">At this pace it ${p.to ? `is down to ${esc(p.to.toLocaleString('en-US'))}` : 'runs out'} in ${esc(inDays(p.days))}</p>`}
        ${facts.length ? `<p class="part-facts">${esc(facts.join(' · '))}</p>` : ''}</div>
        ${front.length ? `<div class="inv-actions">${front.map(([k, l], i) => `<button type="button" class="btn ${i ? '' : 'btn-primary'}" data-act="${k}">${esc(k === 'use' ? 'Use some' : l)}</button>`).join('')}</div>` : ''}</div>
      ${p.moved || p.by.length ? `<div class="part-month">${p.moved ? chartHtml(p, item, keep) : ''}${p.by.length ? usedHtml(p) : ''}</div>` : ''}
    </section>

    ${reserved ? `<section class="card"><div class="card-head"><h2>Reserved for work</h2></div>
      <p><strong>${esc(qty(reserved.total, item))}</strong> reserved by open Workbench items${Number(totals.available) < Number(reserved.total) ? ` <span class="chip chip-tone tone-red">${esc(qty(Number(reserved.total) - Number(totals.available), item))} more than available</span>` : ` · <strong>${esc(qty(Number(totals.available) - Number(reserved.total), item))}</strong> free`}</p>
      <ul class="plain-list">${reserved.items.map((r) => `<li>${esc(qty(r.qty, item))} ${Number(r.used) ? 'more ' : ''}for ${r.key ? `<a href="${esc(appUrl(`projects/#/projects/item/${encodeURIComponent(r.key)}`))}">${esc(r.key)}</a> ${esc(r.title)} <span class="muted small">${esc(r.project)}</span>` : esc(r.project)}${r.start || r.due ? ` <span class="muted small">· ${r.start ? `starts ${esc(fmtDate(r.start))}</span>` : `</span>${dateChip(r.due)}`}` : ''}${Number(r.used) ? ` <span class="muted small">· used ${esc(qty(r.used, item))} of ${esc(qty(r.need, item))}</span>` : ''}</li>`).join('')}</ul>
      <p class="hint">Workbench items reserve parts when they say how many it needs. Using them for that item takes them out of stock and off this list.</p></section>` : ''}
    ${manyPlaces ? `<section class="card"><div class="card-head"><h2>Where it is</h2></div>
      ${here.length ? `<div class="table-wrap"><table class="table stack-mobile request-cards" data-fit><thead><tr><th>Location</th>${item.track_lots ? '<th>Lot</th><th>Expires</th>' : ''}<th>Status</th><th class="num">Quantity</th><th></th></tr></thead><tbody>
        ${here.map((s) => {
          const lot = lotById.get(s.lot_id);
          const problem = lotProblem(lot);
          return `<tr><td class="cell-primary" data-label="Location"><a href="${locHref(s.location_id)}">${esc(locLabel(b, s.location_id))}</a></td>
            ${item.track_lots ? `<td data-label="Lot">${lot ? esc(lotLabel(lot)) : '—'}</td><td data-label="Expires">${lot?.expires_on ? esc(lot.expires_on) : '—'}${problem ? ` <span class="chip chip-tone tone-red">${esc(problem)}</span>` : ''}</td>` : ''}
            <td data-label="Status">${s.status === 'quarantine' ? '<span class="chip chip-tone tone-amber">Set aside</span>' : 'Available'}</td>
            <td class="num" data-label="Quantity"><strong>${esc(qty(s.qty, item))}</strong></td>
            <td class="nowrap row-acts" data-label="">${s.status === 'available' && can.use() && !problem ? `<button type="button" class="btn btn-sm" data-act="use" data-loc="${esc(s.location_id)}" data-lot="${esc(s.lot_id || '')}">Use</button>` : ''}
              ${can.receive() ? `<button type="button" class="btn btn-sm btn-ghost" data-act="move" data-loc="${esc(s.location_id)}" data-lot="${esc(s.lot_id || '')}" data-status="${esc(s.status)}">Move</button>` : ''}</td></tr>`;
        }).join('')}</tbody></table></div>` : `<p class="empty">None in stock.${can.receive() ? ' Use Receive to add some.' : ''}</p>`}
    </section>` : ''}

    ${item.track_lots || lots.length ? `<section class="card"><div class="card-head"><h2>Lots</h2></div>
      ${lots.length ? `<div class="table-wrap"><table class="table stack-mobile request-cards" data-fit><thead><tr><th>Lot</th><th>Received</th><th>Opened</th><th>Expires</th><th>Retest</th><th>Condition</th><th></th></tr></thead><tbody>
        ${firstExpiringFirst(lots).map((l) => `<tr><td class="cell-primary" data-label="Lot">${esc(lotLabel(l))}</td><td data-label="Received">${esc(l.received_on || '—')}</td><td data-label="Opened">${esc(l.opened_on || '—')}</td>
          <td data-label="Expires">${esc(l.expires_on || '—')}</td><td data-label="Retest">${esc(l.retest_on || '—')}</td>
          <td data-label="Condition">${l.condition === 'good' && !lotProblem(l) ? 'Good' : `<span class="chip chip-tone tone-red">${esc(lotProblem(l) || l.condition)}</span>`}</td>
          <td class="row-acts" data-label="">${can.setAside() ? `<button type="button" class="btn btn-sm btn-ghost" data-lot-edit="${esc(l.id)}">Edit</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
        <p class="muted small">Use the lot that expires first. Expired, damaged or suspect lots can't be used or released until their dates or condition are fixed.</p>` : '<p class="empty">No lots yet: you\'re asked for the lot each time stock is received.</p>'}
    </section>` : ''}

    <section class="card part-past"><div class="card-head"><h2>History</h2>${history.groups.length > SHOWN ? `<a class="btn btn-sm btn-ghost" href="#/inventory/activity?item=${esc(id)}">All</a>` : ''}</div>
      <div data-history>${itemHistory([...history.groups].sort((a, c) => String(c.lines[0].occurred_on).localeCompare(String(a.lines[0].occurred_on))).slice(0, SHOWN), b, item)}</div></section>

    <details class="part-fold" data-more ${unfolded === id ? 'open' : ''}><summary>Details, label and suppliers</summary>
    <div class="two-col">
      <section class="card"><div class="card-head"><h2>Details</h2></div>
        <dl class="meta-grid">
          <div><dt>Unit</dt><dd>${esc(item.unit)}${item.decimals ? ` (to ${item.decimals} decimal place${item.decimals === 1 ? '' : 's'})` : ' (whole numbers)'}</dd></div>
          ${category ? `<div><dt>Category</dt><dd>${esc(category.name)}</dd></div>` : ''}
          <div><dt>Usual place</dt><dd>${item.default_location_id ? `<a href="${locHref(item.default_location_id)}">${esc(locLabel(b, item.default_location_id))}</a>` : '—'}</dd></div>
          <div><dt>Reorder</dt><dd>${item.reorder_point === null ? 'No reorder point' : `at ${esc(qty(item.reorder_point, item))}${item.reorder_qty ? `, order ${esc(qty(item.reorder_qty, item))}` : ''}`}</dd></div>
          <div><dt>Counting</dt><dd>every ${esc(b.settings?.countDays?.[item.count_class] ?? { A: 30, B: 90, C: 180 }[item.count_class])} days, ${lastCount === 'never' ? 'never counted' : `last counted ${esc(lastCount)}`}</dd></div>
          <div><dt>Unit cost</dt><dd>${item.unit_cost === null ? '—' : `${fmtMoney(item.unit_cost)} per ${esc(item.unit)} (estimate)`}</dd></div>
          ${!item.hazardous && item.storage_notes ? `<div><dt>Storage</dt><dd>${esc(item.storage_notes)}</dd></div>` : ''}
          ${Object.entries(item.specs || {}).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
        </dl>
        ${item.description ? `<p class="pre-wrap">${esc(item.description)}</p>` : ''}
        ${item.image_url ? `<img class="inv-photo" src="${esc(item.image_url)}" alt="${esc(item.name)}" loading="lazy">` : ''}
      </section>
      <section class="card"><div class="card-head"><h2>Suppliers</h2>${can.receive() ? '<button type="button" class="btn btn-sm" data-supplier="">Add</button>' : ''}</div>
        ${parts.length ? `<ul class="plain-list">${parts.map((p) => `<li>${p.preferred ? '<span class="chip chip-tone tone-green">Preferred</span> ' : ''}<strong>${companyName(p.supplier)}</strong>
          ${p.supplier_pn ? `<span class="mono">${esc(p.supplier_pn)}</span>` : ''}${Number(p.pack_qty) !== 1 ? ` · pack of ${esc(qty(p.pack_qty, item))}${p.pack_label ? ` (${esc(p.pack_label)})` : ''}` : ''}
          ${p.last_price !== null ? ` · ${fmtMoney(p.last_price)}` : ''}${p.url ? ` · <a href="${esc(p.url)}" target="_blank" rel="noopener">link</a>` : ''}
          ${can.manage() ? ` <button type="button" class="link-btn" data-supplier="${esc(p.id)}">edit</button>` : ''}</li>`).join('')}</ul>` : '<p class="empty">No suppliers yet.</p>'}
        <div class="inv-label-preview">${labelHtml({ kind: 'item', id, title: item.name, code: item.sku }, 'small')}</div>
      </section>
    </div>

    <section class="card inv-where-used" data-where-used></section>

    <div data-part-files></div>

    <details class="card inv-changes"><summary><h2>Changes to this item's record</h2></summary>
      ${audit.length ? `<ul class="plain-list small">${audit.map((a) => `<li><strong>${esc(a.action)}</strong> by ${esc(a.actor_name || 'someone')} · ${esc(fmtDateTime(a.created_at))}
        <span class="muted">${esc(Object.keys(a.changes || {}).filter((k) => k !== 'id').join(', '))}</span></li>`).join('')}</ul>` : '<p class="empty">No changes recorded.</p>'}</details></details>

    <div class="card" data-part-comments></div>`;
  el.querySelector('[data-more]').addEventListener('toggle', (e) => e.target.matches('[data-more]') && (unfolded = e.target.open ? id : ''));

  // Where used (approved record layout): Workbench items linked to it, and the requests that ordered it
  inventoryWhereUsed(id).catch(() => []).then((rows) => relatedPanel(el.querySelector('[data-where-used]'), { kind: 'inventory', refId: id, rows, title: 'Where used' }));
  const reopen = (result, message) => {
    invalidate();
    if (message) setFlash(message);
    ctx.rerender();
  };
  el.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      const kind = act.dataset.act;
      const res = await stockDialog(kind, b, { item, stock, lots, prefs: prefs || {}, locationId: act.dataset.loc || '', lotId: act.dataset.lot || '', status: act.dataset.status });
      if (res) reopen(res, `${{ use: 'Taken out', return: 'Put back', receive: 'Received', move: 'Moved', setaside: 'Set aside', release: 'Released', correct: 'Corrected' }[kind]}. ${item.name}: ${qty(res.available, item)} available now.${res.replay ? ' (It was already saved.)' : ''}`);
      return;
    }
    if (e.target.closest('[data-print-label]')) {
      setLabelSelection({ items: [id] });
      location.hash = '#/inventory/labels';
      return;
    }
    const sup = e.target.closest('[data-supplier]');
    if (sup) {
      const p = parts.find((x) => x.id === sup.dataset.supplier) || { pack_qty: 1 };
      const saved = await formDialog({
        title: p.id ? 'Edit supplier' : 'Add a supplier',
        body: `<div class="form-grid">
          <div class="field span-2"><label for="s-sup">Supplier</label><input id="s-sup" name="supplier" required maxlength="80" value="${esc(p.supplier || '')}"></div>
          <div class="field span-2"><label for="s-pn">Their part number</label><input id="s-pn" name="supplier_pn" maxlength="80" value="${esc(p.supplier_pn || '')}"></div>
          <div class="field span-2"><label for="s-pack">One unit they sell holds (${esc(item.unit)})</label><input id="s-pack" name="pack_qty" type="number" min="0" step="any" value="${esc(p.pack_qty)}"><div class="hint">1 unless it comes in packs (a box of 100 → 100).</div></div>
          <div class="field span-2"><label for="s-plabel">Pack name <span class="muted">(optional)</span></label><input id="s-plabel" name="pack_label" maxlength="40" value="${esc(p.pack_label || '')}" placeholder="box of 100"></div>
          <div class="field span-2"><label for="s-price">Price per pack</label><input id="s-price" name="last_price" type="number" min="0" step="any" value="${esc(p.last_price ?? '')}"></div>
          <div class="field span-2"><label for="s-url">Link</label><input id="s-url" name="url" type="url" maxlength="500" value="${esc(p.url || '')}" placeholder="https://"></div>
        </div><label class="inline-check"><input type="checkbox" name="preferred" ${p.preferred || !parts.length ? 'checked' : ''}> Preferred supplier (used when starting an Orders request)</label>
        ${p.id && can.manage() ? '<p><button type="button" class="link-btn danger-link" data-remove>Remove this supplier</button></p>' : ''}`,
        onOpen: (f) => {
          suggestNames(f.elements.supplier, { kinds: ['vendor'], label: 'Suppliers' });
          f.querySelector('[data-remove]')?.addEventListener('click', async () => {
            await inv.deleteSupplierPart(p.id);
            f.closest('dialog').close();
            reopen(null, 'Supplier removed.');
          });
        },
        onSubmit: (f) => inv.saveSupplierPart(p.id || null, id, { supplier: f.supplier.value, supplier_pn: f.supplier_pn.value, pack_qty: f.pack_qty.value || 1,
          pack_label: f.pack_label.value, last_price: f.last_price.value || null, url: f.url.value.trim(), preferred: f.preferred.checked }),
      });
      if (saved) reopen(saved, 'Supplier saved.');
      return;
    }
    const lotBtn = e.target.closest('[data-lot-edit]');
    if (lotBtn) {
      const l = lotById.get(lotBtn.dataset.lotEdit);
      const saved = await formDialog({
        title: `Lot ${esc(lotLabel(l))}`,
        body: `<div class="form-grid">
          <div class="field span-2"><label for="lt-code">Lot / batch</label><input id="lt-code" name="lot_code" maxlength="60" value="${esc(l.lot_code)}"></div>
          <div class="field span-2"><label for="lt-box">Container</label><input id="lt-box" name="container" maxlength="60" value="${esc(l.container)}"></div>
          <div class="field span-2"><label for="lt-rec">Received</label><input id="lt-rec" name="received_on" type="date" value="${esc(l.received_on || '')}"></div>
          <div class="field span-2"><label for="lt-open">Opened</label><input id="lt-open" name="opened_on" type="date" value="${esc(l.opened_on || '')}"></div>
          <div class="field span-2"><label for="lt-exp">Expires</label><input id="lt-exp" name="expires_on" type="date" value="${esc(l.expires_on || '')}"></div>
          <div class="field span-2"><label for="lt-ret">Retest by</label><input id="lt-ret" name="retest_on" type="date" value="${esc(l.retest_on || '')}"></div>
          <div class="field span-2"><label for="lt-cond">Condition</label><select id="lt-cond" name="condition">${['good', 'suspect', 'damaged', 'expired'].map((c) => `<option ${c === l.condition ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
          <div class="field span-2"><label for="lt-notes">Notes</label><input id="lt-notes" name="notes" maxlength="500" value="${esc(l.notes)}"></div>
        </div><p class="hint">Changing the dates after a retest is how an expired lot becomes usable again (then release it if it was set aside).</p>`,
        onSubmit: (f) => inv.saveLot(l.id, Object.fromEntries(['lot_code', 'container', 'received_on', 'opened_on', 'expires_on', 'retest_on', 'condition', 'notes'].map((k) => [k, f[k].value]))),
      });
      if (saved) reopen(saved, 'Lot saved.');
    }
  });
  bindUndo(el, () => reopen(null, ''));
  // 080: datasheets, drawings, supplier links (the shared files & links of every app)
  renderAttachments(el.querySelector('[data-part-files]'), { kind: 'part', ownerId: id, framed: true, canEdit: can.manage(),
    hint: 'Add a datasheet, drawing or supplier link' }).catch(() => {});
  // 082: comments, with @mentions (the shared Activity feed); the part's history is its own card above
  activityFeed(el.querySelector('[data-part-comments]'), { kind: 'part', id, title: 'Comments' });
  void HAZARDS;
}
