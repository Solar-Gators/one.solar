/**
 * Request detail page. Shows the full request, its items and history, plus
 * the one action panel that fits the request's status and the user's permissions:
 *   Draft / Changes Requested -> Edit (the person who created it); sent back with a question: also "Your answer" under it (179)
 *   Submitted                 -> Approve / Request Changes / Reject (request.review)
 *   Approved                  -> Purchasing step, Mark as Ordered, or Cancel (request.order); Cancel (the person who created it, 179)
 *   Ordered                   -> "Is it here?" above the items (arriving.js; request.order or the requester), or Cancel
 *   Cancelled                 -> Put it back (request.order)
 * Plus, for the Treasurer: private notes (the ledger line's), and deleting a request entirely (025).
 */
import { api } from '../api.js';
import { noteVisit } from '../../../shared/recent.js';
import { renderAttachments } from '../attachments.js';
import { openPicker } from './projects/pick.js';
import { auth } from '../auth.js';
import { typed } from '../keepTyping.js';
import { STATUS, DECISION_LABELS, esc, isDeleted, fmtMoney, totalSoFar, fmtDate, todayISO, isPaidAlready, selfApprovedTag, priorityTag, showPriorityInLists, seasonTag, errorBox, softReads, cancelNotes, setFlash, takeFlash, copyButton, bindCopyButtons, moreMenu, personChip, renderRichText, plainText } from '../ui.js';
import { getValue, displayValue, isVisible, MONEY_FIELDS, shippingPerRequest, requestFields, itemFields, budgetPath, budgetChoices } from '../formFields.js';
import { pageLayout, copyAllowed, detailFieldList, itemColumnList } from '../pageLayout.js';
import { nextToOrder, nextWaiting } from '../nextWaiting.js';
import { undoOf } from '../undoStep.js';
import { team, steps, nextWords } from '../journey.js';
import { dateChip, daysTo, stepPath, vendorTile } from '../../../shared/look.js';
import { budgetBar } from '../budgetBar.js';
import { orderRecord } from '../recordPage.js';
import { pressToChange } from '../logoPages.js';
import { approvalState, canReview, workflowSettings, budgetFor, hasBudgets, seesBudgets, near } from '../workflow.js';
import { COMMITTED, stepChoices, stepOf } from '../ledger.js';
import { inv } from '../inventory/api.js';
import { fmtNum } from '../inventory/core.js';
import { arriveDialog, arrivedMessage } from './inventory/arrive.js';
import { arrivals, hereCard, itemLines, bindLines } from '../arriving.js';
import { confetti } from '../confetti.js';
import { toast } from '../../../shared/toast.js';
import { appUrl } from '../../../shared/onesolar.js';
import { waitsFor } from '../../../shared/open-requests.js';
import { ask } from '../../../shared/ask.js';
import { pickDialog } from '../pickDialog.js';
import { relatedPanel, requestRelated } from '../related.js';
import { watchPanel } from '../watch.js';
import { activityFeed } from '../activity.js';
import { askHints, hintItem, hintLine } from '../requestHints.js';
import { TRY_AGAIN } from '../tryAgain.js';
import '../textPictures.js';   // pictures in its texts

/** Copy buttons (for pasting into purchasing forms) go to whoever Admin → Request page says. */
let changedSince = null; // 119: { id, err, comment } while a decision was refused because the request changed
let layout = null; // set on each render from the `layout` settings
let wholeOrderShipping = true; // Admin → Request form → Dropdowns & rules: shipping is one total per request
const showCopy = () => copyAllowed(layout);

/** Plain text to copy for a field value (dollars without "$", URLs as-is). */
function copyText(field, value) {
  if (value === null || value === undefined || value === '') return '';
  if (field.key === 'unit_price') return Number(value).toFixed(4).replace(/(\.\d\d\d*?)0+$/, '$1'); // 0.012 stays 0.012, 9.8 → 9.80
  if (MONEY_FIELDS.has(field.key)) return Number(value).toFixed(2);
  return String(value).includes('](picture:') ? plainText(value) : String(value);
}
// On phones only the ones people paste into purchasing forms stay (see .copy-keep).
const KEEP_COPY = ['part_number', 'product_link'];
const copyFor = (field, value) => (showCopy() ? copyButton(copyText(field, value), field.label, { keep: KEEP_COPY.includes(field.key) }) : '');

/** All items as tab-separated text (with a header row) — pastes into Excel or Sheets as a table. */
function itemsAsTable(r, config) {
  const perRequest = shippingPerRequest(config);
  const fields = itemFieldsShown(config);
  const clean = (v) => String(v ?? '').replace(/[\t\n\r]+/g, ' ');
  const header = [...fields.map((f) => f.label), 'Line total'];
  const rows = r.items.map((i) => [...fields.map((f) => clean(copyText(f, getValue(i, f)))), (i.item_total + (perRequest ? 0 : Number(i.shipping_cost) || 0)).toFixed(2)]);
  // Whole-order shipping: one extra line at the end.
  if (perRequest && r.shipping) rows.push(['Shipping (whole order)', ...fields.slice(1).map(() => ''), r.shipping.toFixed(2)]);
  return [header, ...rows].map((row) => row.join('\t')).join('\n');
}

/** The request's total; a draft says when prices are still missing. */
const totalText = (r) => (r.status === STATUS.DRAFT ? totalSoFar(r.total, r.items) : fmtMoney(r.total));

/** Item columns on this page; whole-order shipping is a line under the items, not a column. */
function itemFieldsShown(config, r = null) {
  const fields = itemColumnList(config, layout);
  // One vendor per request: the vendor is already in Details, so the items table
  // doesn't repeat it (the "Copy all items" table keeps it for purchasing forms).
  const oneVendor = r && config.oneVendorPerRequest !== false && r.vendors.length <= 1;
  return fields.filter((f) => !(shippingPerRequest(config) && f.key === 'shipping_cost') && !(oneVendor && f.key === 'vendor'));
}

// Long orders show the first items, with a button for the rest (the totals stay in view).
const ITEMS_SHOWN = 15;

function itemsTable(r, config) {
  if (!r.items.length) return '<div class="empty">No items yet.</div>';
  if (arrivals(r)) return itemLines(r, config, { fields: itemFieldsShown(config, r), copyFor, shown: ITEMS_SHOWN, total: totalText(r) });   // it's on its way or here
  const folded = r.items.length > ITEMS_SHOWN + 5; // not worth hiding just a few
  // Item name gets its own column with notes underneath; the other chosen fields follow.
  const fields = itemFieldsShown(config, r);
  const nameField = fields.find((f) => f.key === 'item_name');
  const notesField = fields.find((f) => f.key === 'notes');
  const cols = fields.filter((f) => f !== nameField && f !== notesField);
  const isNum = (f) => f.type === 'number';
  // A cell whose "show only when…" rule doesn't apply to this item shows a dash.
  const cell = (f, i) => (isVisible(f, r, i) ? `<span class="copy-wrap">${displayValue(f, getValue(i, f))}${copyFor(f, getValue(i, f))}</span>` : '<span class="muted">—</span>');
  // Phones skip empty answers instead of showing a row of dashes.
  const blank = (f, i) => !isVisible(f, r, i) || [null, undefined, ''].includes(getValue(i, f));
  const rows = r.items
    .map(
      (i, idx) => `<tr${folded && idx >= ITEMS_SHOWN ? ' class="item-extra" hidden' : ''} data-item="${esc(i.id)}">
        <td class="muted hide-mobile">${idx + 1}</td>
        <td class="cell-primary" data-label=""><strong>${esc(i.item_name || '—')}</strong>${nameField ? copyFor(nameField, i.item_name) : ''}${notesField && i.notes ? `<div class="muted small">${esc(i.notes)}</div>` : ''}</td>
        ${cols.map((f) => `<td class="${isNum(f) ? 'num' : ''}${blank(f, i) ? ' is-empty' : ''}" data-label="${esc(f.label)}">${cell(f, i)}</td>`).join('')}
        <td class="num" data-label="Total">${fmtMoney(i.item_total)}</td>
      </tr>`
    )
    .join('');
  const wide = totalText(r) !== fmtMoney(r.total); // "… so far, 3 prices missing" is too long for the Total column
  return `<div class="table-wrap flat"><table class="table detail-items stack-mobile" data-fit>
    <thead><tr><th>#</th><th>${esc(nameField?.label || 'Item')}</th>${cols
      .map((f) => `<th class="${isNum(f) ? 'num' : ''}">${esc(f.label)}</th>`)
      .join('')}<th class="num">Total</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot>
      ${folded ? `<tr class="items-more-row"><td colspan="${cols.length + 3}"><button type="button" class="btn btn-sm" data-show-items>Show all ${r.items.length} items</button>
        <span class="muted small">${r.items.length - ITEMS_SHOWN} more not shown</span></td></tr>` : ''}
      ${r.shipping ? `<tr class="subtotal"><td colspan="${cols.length + 2}" class="num">Items</td><td class="num">${fmtMoney(r.subtotal)}</td></tr>
      <tr class="subtotal"><td colspan="${cols.length + 2}" class="num">Shipping${shippingPerRequest(config) ? ' <span class="muted small">(whole order)</span>' : ''}</td>
        <td class="num"><span class="copy-wrap">${fmtMoney(r.shipping)}${showCopy() ? copyButton(r.shipping.toFixed(2), 'shipping') : ''}</span></td></tr>` : ''}
      ${r.items.length === 1 && !r.shipping && !wide ? '' : `<tr><td colspan="${wide ? 2 : cols.length + 2}" class="num"><strong>Request total</strong></td><td class="num"${wide ? ` colspan="${cols.length + 1}"` : ''}><strong>${totalText(r)}</strong></td></tr>`}
    </tfoot>
  </table></div>`;
}

/** Statuses in which the Treasurer can still adjust costs. */
const COST_EDITABLE = [STATUS.APPROVED, STATUS.ORDERED, STATUS.RECEIVED];
const canEditCosts = (r) => auth.can('request.order') && !r.paid_back_on && COST_EDITABLE.includes(r.status);

/** The Treasurer can change what's being bought while it's Approved or Ordered (034), e.g. something is out of stock. */
const canEditItems = (r, config) => auth.can('request.order') && [STATUS.APPROVED, STATUS.ORDERED].includes(r.status) && Number(config.schemaVersion) >= 34;

/** "Edit items": remove, change quantity / part / link / price, or add a substitute, with a reason. */
function itemsEditor(r, config) {
  const perRequest = shippingPerRequest(config);
  const num = (v) => (v === null || v === undefined || v === '' ? '' : String(Number(v)));
  const row = (i) => `<tr ${i.id ? `data-id="${esc(i.id)}"` : 'data-new'}${i.arrived_on ? ' data-arrived' : ''}>
      <td data-label="Item"><input name="item_name" value="${esc(i.item_name || '')}" maxlength="300" placeholder="Item name" aria-label="Item name">
        <div class="item-sub"><input name="part_number" class="small-input" value="${esc(i.part_number || '')}" maxlength="200" placeholder="Part #" aria-label="Part number">
          <input name="product_link" class="small-input" type="url" value="${esc(i.product_link || '')}" maxlength="2000" placeholder="Link (https://…)" aria-label="Link"></div>
        <input name="notes" class="small-input" value="${esc(i.notes || '')}" maxlength="2000" placeholder="Notes (optional)" aria-label="Notes"></td>
      <td class="w-number" data-label="Qty"><input name="quantity" type="number" min="0" step="any" inputmode="decimal" value="${esc(num(i.quantity))}" aria-label="Quantity"></td>
      <td class="w-number" data-label="Unit price"><input name="unit_price" type="number" min="0" step="any" inputmode="decimal" value="${esc(num(i.unit_price))}" aria-label="Unit price"></td>
      ${perRequest ? '' : `<td class="w-number" data-label="Shipping"><input name="shipping_cost" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(num(i.shipping_cost))}" placeholder="—" aria-label="Shipping"></td>`}
      <td class="num w-total" data-label="Line total" data-role="line"></td>
      <td>${i.arrived_on ? '<span class="muted small" title="Already arrived: mark it not arrived first to remove it">Arrived</span>'
        : '<button type="button" class="btn btn-sm btn-ghost" data-remove title="Remove this item">Remove</button>'}</td>
    </tr>`;
  return `<form id="items-form" novalidate>
    <p class="muted small">For when the supplier is out of stock or suggests something else: remove items, change quantities, swap a part, or add a substitute.
      ${esc(r.requester || 'The requester')} is told what changed and why, and it's all in the History.
      If the total goes up into a different approval rule${r.status === STATUS.APPROVED ? ', it goes back for approval' : ' it can’t be saved here (it’s already ordered: put the extra on a new request)'}.</p>
    <div class="table-wrap flat"><table class="table cost-table stack-form items-edit-table">
      <thead><tr><th>Item · part # · link · notes</th><th class="num">Qty</th><th class="num">Unit price</th>${perRequest ? '' : '<th class="num">Shipping</th>'}<th class="num">Line total</th><th></th></tr></thead>
      <tbody>${r.items.map(row).join('')}</tbody>
    </table></div>
    <button type="button" class="btn btn-sm" id="items-add">+ Add an item</button>
    <div class="field">
      <label for="items-reason">Why? <span class="req">*</span></label>
      <input id="items-reason" name="reason" type="text" maxlength="500" placeholder='e.g. "Out of stock; McMaster suggested 91251A540"'>
    </div>
    <div id="items-errors"></div>
    <div class="form-actions">
      <span class="muted small" id="items-new-total"></span>
      <button type="button" class="btn btn-ghost" id="items-cancel">Cancel</button>
      <button type="submit" class="btn btn-primary">Save items</button>
    </div>
  </form>`;
}

/** Treasurer's "Edit costs" mode: unit price per item, shipping per item or for the whole order, with a reason. */
function costEditor(r, config) {
  const perRequest = shippingPerRequest(config);
  const money = (v) => (v === null || v === undefined || v === '' ? '' : String(Number(v)));
  return `<form id="cost-form" novalidate>
    <p class="muted small">Change what was actually paid. Every change is recorded in the history with your name and the reason.</p>
    <div class="table-wrap flat"><table class="table cost-table stack-form">
      <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit price</th>${perRequest ? '' : '<th class="num">Shipping</th>'}<th class="num">Line total</th></tr></thead>
      <tbody>${r.items
        .map(
          (i) => `<tr data-id="${esc(i.id)}">
            <td class="w-idx"><strong>${esc(i.item_name || '—')}</strong></td>
            <td class="num" data-label="Quantity">${esc(i.quantity ?? '—')}</td>
            <td class="w-number" data-label="Unit price"><input type="number" min="0" step="any" inputmode="decimal" name="unit_price"
              value="${esc(money(i.unit_price))}" data-original="${esc(money(i.unit_price))}" aria-label="Unit price for ${esc(i.item_name)}"></td>
            ${perRequest ? '' : `<td class="w-number" data-label="Shipping"><input type="number" min="0" step="0.01" inputmode="decimal" name="shipping_cost"
              value="${esc(money(i.shipping_cost))}" data-original="${esc(money(i.shipping_cost))}" placeholder="—" aria-label="Shipping for ${esc(i.item_name)}"></td>`}
            <td class="num w-total" data-label="Line total" data-role="line">${fmtMoney((Number(i.quantity) || 0) * (Number(i.unit_price) || 0) + (perRequest ? 0 : Number(i.shipping_cost) || 0))}</td>
          </tr>`
        )
        .join('')}</tbody>
    </table></div>
    ${
      perRequest
        ? `<div class="field order-shipping-field">
            <label for="cost-shipping">Shipping <span class="muted">(whole order)</span></label>
            <input id="cost-shipping" name="order_shipping" type="number" min="0" step="0.01" inputmode="decimal"
              value="${esc(r.shipping ? String(r.shipping) : '')}" data-original="${esc(r.shipping ? String(r.shipping) : '')}" placeholder="0.00">
          </div>`
        : ''
    }
    <div class="field">
      <label for="cost-reason">Reason <span class="muted">(optional, e.g. "price changed at checkout", "free shipping")</span></label>
      <input id="cost-reason" name="reason" type="text" maxlength="300">
    </div>
    <div id="cost-errors"></div>
    <div class="form-actions">
      <span class="muted small" id="cost-new-total"></span>
      <button type="button" class="btn btn-ghost" id="cost-cancel">Cancel</button>
      <button type="submit" class="btn btn-primary">Save costs</button>
    </div>
  </form>`;
}

/** Cost changes made in one save share a timestamp; show each save as one history entry. */
function costEvents(r) {
  const FIELD = { unit_price: 'unit price', shipping_cost: 'shipping' };
  const fmt = (v) => (v === null || v === undefined ? 'none' : fmtMoney(v));
  const groups = new Map();
  for (const c of r.cost_changes) {
    const key = `${c.created_at}|${c.changed_by_name}|${c.reason}`;
    if (!groups.has(key)) groups.set(key, { when: c.created_at, who: c.changed_by_name, reason: c.reason, lines: [] });
    // Whole-order shipping lives on the first item, so call it what it is.
    const what = wholeOrderShipping && c.field === 'shipping_cost' && c.item_id === r.items[0]?.id
      ? 'Shipping (whole order)'
      : `${esc(c.item_name)}: ${FIELD[c.field]}`;
    groups.get(key).lines.push(`${what} ${fmt(c.old_value)} → <strong>${fmt(c.new_value)}</strong>`);
  }
  return [...groups.values()].map((g) => ({
    when: g.when,
    text: `<strong>Costs adjusted</strong> by ${esc(g.who)}<ul class="change-list">${g.lines.map((l) => `<li>${l}</li>`).join('')}</ul>`,
    comment: g.reason,
    kind: 'cost',
  }));
}

/**
 * After submitting, wording can still be fixed (019): shown text answers that no approval
 * rule, budget or "show only when" looks at, plus item names and notes. The database checks the same.
 */
function wordingFields(config) {
  const wf = workflowSettings(config);
  const all = [...requestFields(config), ...itemFields(config)];
  const used = new Set([...wf.rules.map((x) => x.when?.field), wf.budgets.field, ...all.map((f) => f.showIf?.field)].filter(Boolean));
  return requestFields(config).filter((f) => ['text', 'textarea'].includes(f.type) && f.key !== 'requester' && !f.hidden && !used.has(f.key));
}
const canFixWording = (r, config) =>
  Number(config.schemaVersion) >= 19 && !r.trip_id && !config.editableStatuses.includes(r.status) &&
  (r.created_by === auth.user.id || auth.can('request.review') || auth.can('request.order'));

function wordingEditor(r, config) {
  const notesField = itemFields(config).find((f) => f.key === 'notes' && !f.hidden);
  const nameLabel = itemFields(config).find((f) => f.key === 'item_name')?.label || 'Item name';
  const field = (f) => {
    const v = esc(getValue(r, f) ?? '');
    const max = f.maxLength ? ` maxlength="${Number(f.maxLength)}"` : '';
    return `<div class="field"><label for="w-${esc(f.key)}">${esc(f.label)}</label>${
      f.type === 'textarea'
        ? `<textarea id="w-${esc(f.key)}" data-wkey="${esc(f.key)}" data-rich data-pictures="text" rows="3"${max}>${v}</textarea>`
        : `<input id="w-${esc(f.key)}" data-wkey="${esc(f.key)}" type="text" value="${v}"${max}>`
    }</div>`;
  };
  return `<form id="wording-form" novalidate>
    <p class="muted small">Fix typos without changing the order: vendor, links, part numbers, quantities and prices stay as they are.
      Every change is kept in the History.</p>
    ${wordingFields(config).map(field).join('')}
    ${r.items.length ? `<details class="wording-items" ${r.items.length <= 5 ? 'open' : ''}>
      <summary><strong>Item names${notesField ? ` and ${esc(notesField.label.toLowerCase())}` : ''}</strong> <span class="muted small">(${r.items.length})</span></summary>
      ${r.items.length > 10 ? '<input type="search" class="wording-find" placeholder="Find an item…" aria-label="Find an item">' : ''}
      ${r.items
      .map((i, n) => `<div class="wording-item" data-find="${esc(`${i.item_name || ''} ${i.notes || ''}`.toLowerCase())}">
        <div class="field"><label for="wi-${esc(i.id)}">${n + 1}. ${esc(nameLabel)}</label>
          <input id="wi-${esc(i.id)}" data-item="${esc(i.id)}" data-k="item_name" type="text" value="${esc(i.item_name || '')}"></div>
        ${notesField ? `<div class="field"><label for="wn-${esc(i.id)}">${esc(notesField.label)}</label>
          <input id="wn-${esc(i.id)}" data-item="${esc(i.id)}" data-k="notes" type="text" value="${esc(i.notes || '')}"></div>` : ''}
      </div>`)
      .join('')}</details>` : ''}
    <div id="wording-errors"></div>
    <div class="form-actions">
      <button type="button" class="btn btn-ghost" id="wording-cancel">Cancel</button>
      <button type="submit" class="btn btn-primary">Save fixes</button>
    </div>
  </form>`;
}

/** Request fields except the title/priority (shown in the header). Long text goes full width. */
/**
 * The request's fields, in the record layout: long text (and the section headings around it) reads down the main
 * column; the short fields are the Properties list on the side, with the ticket and where it is once ordered. The vendor,
 * the total and the dates of each step are in the header (journeyHead). Fields and order from Admin → Request page; fields whose "show only when…" rule doesn't apply to this
 * request are left out.
 */
const isLong = (f) => f.type === 'textarea' || f.type === 'section';
const canChangeBudgetLine = (config) => Number(config.schemaVersion) >= 79 && (auth.can('request.order') || auth.can('finances.edit'));
function longFields(r, config) {
  const fields = detailFieldList(config, layout).filter((f) => isVisible(f, r) && isLong(f) && !(r.trip_id && !getValue(r, f)));   // 172: something bought at a competition was never asked for those
  // A section heading with nothing long under it is left out (its short fields are in Properties).
  const shown = fields.filter((f, i) => f.type !== 'section' || (fields[i + 1] && fields[i + 1].type !== 'section'));
  return shown.map((f) => {
    if (f.type === 'section') return `<div class="os-record-section-title"><h3>${esc(f.label)}</h3>${f.help ? `<p class="muted small">${esc(f.help)}</p>` : ''}</div>`;
    const value = getValue(r, f);
    const leadOnly = layout.leadOnly.has(`request:${f.key}`) ? ' <span class="field-tag" title="Only Chief Engineers and Treasurers see this">Leads</span>' : '';
    return `<section class="os-record-text"><h2 class="os-label">${esc(f.label)}${leadOnly}</h2><div class="copy-wrap rt-text">${value ? renderRichText(value, { pictures: 'text' }) : '<span class="muted">—</span>'}${value ? copyFor(f, value) : ''}</div></section>`;
  }).join('');
}
function propsList(r, config, deciders = '') {
  const fields = detailFieldList(config, layout).filter((f) => isVisible(f, r) && !isLong(f) && !(r.already_paid && ['needed_by', 'priority'].includes(f.key)) && !(r.trip_id && f.type !== 'budget' && !getValue(r, f)));
  const row = (label, html, cls = '') => `<div class="os-prop"><dt>${label}</dt><dd class="${cls}">${html}</dd></div>`;
  const o = r.order || {};
  const imported = (r.events || []).find((e) => e.kind === 'imported');   // 142
  return `<dl class="os-props">${[
    ...fields.map((f) => {
      const value = getValue(r, f);
      const leadOnly = layout.leadOnly.has(`request:${f.key}`) ? ' <span class="field-tag" title="Only Chief Engineers and Treasurers see this">Leads</span>' : '';
      const shown = f.key === 'requester' && value ? personChip(value) : displayValue(f, value, config);
      // 079: the Treasurer can move the request to another budget line, at any time
      const change = f.type === 'budget' && canChangeBudgetLine(config)
        ? ` <button type="button" class="link-btn os-prop-edit" data-budget-line="${esc(value)}" title="Count this request against another budget category">Change</button>` : '';
      return row(`${esc(f.label)}${leadOnly}`, `<span class="copy-wrap">${shown}${f.type === 'budget' ? '' : copyFor(f, value)}</span>${change}`);
    }),
    r.already_paid && row('Paid by', r.paid_by_name ? personChip(r.paid_by_name) : '—'),   // 149
    r.already_paid && row('Paid on', r.paid_on ? fmtDate(r.paid_on) : '—'),
    r.trip_id && row('Bought at', `${esc(r.trip?.name || 'A competition')}${r.trip_kind ? ` <span class="muted">${esc(r.trip_kind)}</span>` : ''}`),   // 172
    r.trip_id && row('Paid with', r.team_card ? 'The team card' : 'Their own money'),
    isPaidAlready(r) && !r.team_card && r.handed_in_on && row('Handed in', fmtDate(r.handed_in_on)),   // 197
    isPaidAlready(r) && !r.team_card && row('Paid back', r.paid_back_on ? fmtDate(r.paid_back_on) : 'Not yet'),
    o.department_order_number && row('Ticket #', `<span class="copy-wrap">${esc(o.department_order_number)}${showCopy() ? copyButton(o.department_order_number, 'ticket number', { keep: true }) : ''}</span>`),
    o.received_date && row('Received', fmtDate(o.received_date)),
    o.received_notes && row('Where', esc(o.received_notes)),
    imported && row('Imported', `By ${esc(imported.actor_name || 'unknown')}, ${fmtDate(imported.created_at)}${imported.note ? `<div class="muted small">${esc(imported.note)}</div>` : ''}`),
    deciders && row('Can approve', deciders),
    imported?.changes?.length && row('In the sheet', imported.changes.map((c) => `<div>${esc(c)}</div>`).join('')),
  ].filter(Boolean).join('')}</dl>`;
}

/** 079: a budget category as its path, with the config of the page being drawn. */
let budgetPathFor = (name) => name;

/** What happened to the request, for the Activity feed (activity.js puts comments in between). */
function historyEntries(r) {
  const logged = r.events || []; // submitted / resubmitted / withdrawn / ordered / received (migration 013)
  const by = (kind) => [...logged].reverse().find((e) => e.kind === kind)?.actor_name;
  const events = [{ when: r.created_at, text: `Created by ${esc(r.requester || 'unknown')}` }];
  for (const e of logged) {
    if (e.kind === 'edited') {
      // Typos fixed after submitting (019): what changed, old → new.
      events.push({
        when: e.created_at,
        text: `<strong>${r.trip_id ? 'Changed' : 'Wording fixed'}</strong> by ${esc(e.actor_name || 'unknown')}<ul class="change-list">${(e.changes || []).map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`,
        kind: e.kind,
      });
      continue;
    }
    if (e.kind === 'cancelled' || e.kind === 'restored') {
      // The Treasurer cancelled it, or put it back (024; 025 says where it went back to).
      const back = r.trip_id ? 'Put back' : e.note === 'Paid' ? 'Put back (to be paid back)' : e.note === 'Ordered' ? 'Put back (Ordered)' : 'Put back in To order';
      events.push({
        when: e.created_at,
        text: `<strong>${e.kind === 'cancelled' ? 'Cancelled' : back}</strong> by ${esc(e.actor_name || 'unknown')}`,
        comment: e.kind === 'cancelled' ? e.note : '',
        kind: e.kind,
      });
      continue;
    }
    if (e.kind === 'paid_back' || e.kind === 'paid_back_undone') {
      // 149: the department paid the person back, or that was a mistake
      events.push({ when: e.created_at, text: `<strong>${e.kind === 'paid_back' ? 'Paid back' : 'Paid back undone'}</strong> · ${e.kind === 'paid_back' ? 'marked by' : 'by'} ${esc(e.actor_name || 'unknown')}`,
        comment: e.note || '', kind: e.kind === 'paid_back' ? 'received' : 'restored' });
      continue;
    }
    if (e.kind === 'handed_in' || e.kind === 'handed_in_undone') {   // 197
      events.push({ when: e.created_at, text: `<strong>${e.kind === 'handed_in' ? 'Handed in to the department' : 'Handed in undone'}</strong> · ${e.kind === 'handed_in' ? 'marked by' : 'by'} ${esc(e.actor_name || 'unknown')}`,
        comment: e.note || '', kind: e.kind === 'handed_in' ? 'ordered' : 'restored' });
      continue;
    }
    if (e.kind === 'moved') {
      // 107: moved to a new season when it started ("Was SG26-002 in 2026-2027")
      events.push({ when: e.created_at, text: `<strong>Moved to the new season</strong> by ${esc(e.actor_name || 'unknown')}<div class="muted small">${esc(e.note || '')}</div>`, kind: e.kind });
      continue;
    }
    if (e.kind === 'items_edited') {
      // The Treasurer changed the items (034): what changed, and why.
      events.push({
        when: e.created_at,
        text: `<strong>Items changed</strong> by ${esc(e.actor_name || 'unknown')}<ul class="change-list">${(e.changes || []).map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`,
        comment: e.note,
        kind: 'cost',
      });
      continue;
    }
    if (e.kind === 'unreceived') {
      // Undo received (033); the Received it undid is listed too.
      const prev = [...logged].filter((x) => x.kind === 'received' && x.created_at < e.created_at).pop();
      if (prev) events.push({ when: prev.created_at, text: `<strong>Marked received</strong> by ${esc(prev.actor_name || 'unknown')}`, kind: 'received' });
      events.push({ when: e.created_at, text: `<strong>Received undone</strong> by ${esc(e.actor_name || 'unknown')}: back to Ordered`, comment: e.note, kind: 'restored' });
      continue;
    }
    if (e.kind === 'budget_line') {
      // 079: the Treasurer moved the request to another budget line
      const [from = '', to = ''] = e.changes || [];
      events.push({ when: e.created_at, text: `<strong>Budget line changed</strong> by ${esc(e.actor_name || 'unknown')}: ${esc(budgetPathFor(from) || 'none')} → ${esc(budgetPathFor(to) || 'none')}`, comment: e.note || '', kind: 'edited' });
      continue;
    }
    if (e.kind === 'imported') {
      // 142: who brought it in from a spreadsheet, and what the sheet said when it waits for approval instead.
      events.push({
        when: e.created_at,
        text: `<strong>Imported</strong> by ${esc(e.actor_name || 'unknown')}${e.note ? ` from ${esc(e.note)}` : ''}${(e.changes || []).map((c) => `<div class="muted small">${esc(c)}</div>`).join('')}`,
        kind: e.kind,
      });
      continue;
    }
    if (e.kind === 'linked') {
      // 048: an imported request linked to its requester's account when they joined the team.
      events.push({ when: e.created_at, text: `<strong>${esc(e.note || 'Linked to an account')}</strong>`, kind: e.kind });
      continue;
    }
    if (e.kind === 'by_ai') {   // 168: "Prepared by their AI, confirmed by …", beside the decision itself
      events.push({ when: e.created_at, text: esc(e.note), kind: 'linked' });
      continue;
    }
    if (e.kind === 'inventory') {
      // 050: received in Inventory ("6 of 10 × M3 screws received: CAB-A").
      events.push({ when: e.created_at, text: `<strong>Received in Inventory</strong> by ${esc(e.actor_name || 'unknown')}`, comment: e.note || '', kind: e.kind });
      continue;
    }
    if (e.kind === 'arrived') {
      // Items arriving one by one (025).
      const undo = /^Not arrived after all: /.test(e.note || '');
      events.push({
        when: e.created_at,
        text: `<strong>${undo ? 'Marked not arrived' : 'Items arrived'}</strong> by ${esc(e.actor_name || 'unknown')}`,
        comment: String(e.note || '').replace(/^Not arrived after all: /, ''),
        kind: e.kind,
      });
      continue;
    }
    if (!['submitted', 'resubmitted', 'withdrawn'].includes(e.kind)) continue;
    const label = { submitted: 'Submitted', resubmitted: 'Resubmitted', withdrawn: 'Withdrawn' }[e.kind];
    events.push({
      when: e.created_at,
      text: `<strong>${label}</strong> by ${esc(e.actor_name || 'unknown')}${
        e.kind === 'resubmitted'
          ? e.changes?.length
            ? `<div class="muted small">Changed since the last review:</div><ul class="change-list">${e.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
            : ' <span class="muted small">(no changes)</span>'
          : (e.changes || []).map((c) => `<div class="muted small">${esc(c)}</div>`).join('') // 106: "Was SG26-002 in 2026-2027"
      }`,
      kind: e.kind,
    });
  }
  for (const a of r.approvals) {
    events.push({
      when: a.created_at,
      text: `<strong>${esc(DECISION_LABELS[a.decision] || a.decision)}</strong> by ${esc(a.approver)}`,
      comment: a.comment,
      kind: a.decision,
    });
  }
  if (r.order && !r.already_paid) {
    const orderedBy = by('ordered');
    events.push({
      when: r.order.order_date,
      sortAt: logged.find((e) => e.kind === 'ordered')?.created_at,
      dateOnly: true,
      text: `<strong>Ordered</strong>${orderedBy ? ` by ${esc(orderedBy)}` : ''}${r.order.department_order_number ? ` · Ticket # ${esc(r.order.department_order_number)}` : ''}`,
      comment: r.order.treasurer_notes,
      kind: 'ordered',
    });
    if (r.order.received_date || r.status === STATUS.RECEIVED) {
      const receivedBy = by('received');
      events.push({
        when: r.order.received_date,
        sortAt: [...logged].reverse().find((e) => e.kind === 'received')?.created_at,
        dateOnly: true,
        text: `<strong>Received</strong>${receivedBy ? ` by ${esc(receivedBy)}` : ''}${r.order.received_date ? '' : ' <span class="muted small">(date not recorded)</span>'}`,
        comment: r.order.received_notes,
        kind: 'received',
      });
    }
  }
  events.push(...costEvents(r));
  return events;
}

/**
 * The top of the page: the vendor, the amount and when it's needed, then the way it goes with who did what and when, and one
 * sentence that says what happens next (journey.js).
 */
function journeyHead(r, who, owed, config) {
  const over = [STATUS.RECEIVED, STATUS.REJECTED, STATUS.CANCELLED].includes(r.status);
  const unsent = [STATUS.DRAFT, STATUS.CHANGES_REQUESTED].includes(r.status);
  const chip = over || r.already_paid ? '' : dateChip(r.needed_by, { what: 'Needed by', done: unsent && daysTo(r.needed_by) < 0 });
  const way = steps(r, who);
  const next = nextWords(r, who, { owed });
  return `<div class="oj-what">
      ${vendorTile(r.vendors[0])}<strong class="oj-vendor">${esc(r.vendors.join(', ') || 'No vendor yet')}</strong>
      <span class="copy-wrap oj-amount mono" data-total>${totalText(r)}${showCopy() ? copyButton(r.total.toFixed(2), 'request total', { keep: true }) : ''}</span>
      ${chip ? `<span class="oj-needed"><span class="muted small">Needed</span> ${chip}</span>` : ''}
    </div>
    <div class="oj-way${way.back ? ' is-back' : ''}" data-way style="--n:${way.steps.length}">${stepPath(way.steps, way.now, { label: 'Where it is' })}</div>
    ${next ? `<div class="oj-next${next.tone ? ` is-${next.tone}` : ''}" data-next-words>${next.icon}<p>${next.html}</p></div>` : ''}
    ${canAnswer(r, config) ? answerBox(r) : ''}`;
}

/** Sent back with a question, and it's mine: it can be answered and sent again without opening the form (179). */
const canAnswer = (r, config) => r.status === STATUS.CHANGES_REQUESTED && r.created_by === auth.user.id && !r.trip_id
  && r.latest_approval?.decision === 'request_changes' && Number(config.schemaVersion) >= 179;
const answerBox = (r) => `<form id="answer-form" class="oj-answer" novalidate>
      <label for="a-text">Your answer</label>
      <textarea id="a-text" data-typing="request:${esc(r.id)}:answer" name="answer" rows="2" required maxlength="4000"></textarea>
      <div data-errors></div>
      <div class="oj-answer-do"><button type="submit" class="btn btn-primary">Answer and send again</button>
        <a class="btn" href="#/requests/${esc(r.request_number)}/edit">Edit request</a></div>
    </form>`;

/** CE or Treasurer: sees every queue, so explain which role can act. */
const isLead = () => auth.can('request.review') || auth.can('request.order');

const waitingCard = (title, text, more = '') => `<section class="card action-card" data-record-next><h2>${title}</h2><p class="muted">${text}</p>${more}</section>`;

/** Who has to approve (from Admin → Workflow rules). */
function approvalNote(r, names) {
  const s = approvalState(r);
  const rule = s.rule ? ` <span class="muted">(rule "${esc(s.rule)}")</span>` : '';
  const gone = s.left.map((id) => esc(names[id] || 'Someone')).join(' and ');
  const left = gone ? `<p class="muted small" data-left>${gone} ${s.left.length > 1 ? 'are' : 'is'} no longer on the team${s.type === 'people' ? ', so this doesn\'t wait for them' : ''}.</p>` : '';
  if (s.type !== 'people') {
    // Few enough to name them: a small team sees exactly who to ask, also when it's one Admin.
    const who = s.can.length && s.can.length <= 4 ? s.can.map((id) => names[id] || 'Someone').sort().map((name) => `<strong>${esc(name)}</strong>`).join(' or ') : 'Any Chief Engineer or Admin';
    return `<p class="small" data-can>${who} can approve${rule}.</p>${left}`;
  }
  const people = s.people
    .map((id) => `<li>${esc(names[id] || 'Someone who left')}${s.approvedBy.includes(id) ? ' <span class="approval-done">✓ approved</span>' : ''}</li>`)
    .join('');
  return `<p class="small">Needs approval from${s.left.length && s.people.length === 1 ? '' : ` <strong>${s.needAll ? 'all' : 'any one'}</strong> of`}${rule}:</p><ul class="approver-list">${people}</ul>${left}${s.finish ? '<p class="small">Everyone still on the team has approved. One of them has to approve again to finish it.</p>' : ''}`;
}

/** The same in Properties, for whoever decides: names, with "you" at their own. A rule that names people says who did already. */
function decidersFact(r, names) {
  const s = approvalState(r), me = auth.user.id;
  const say = (id) => `${esc(names[id] || (id === me ? auth.displayName : 'Someone who left'))}${id === me ? ' (you)' : ''}${s.approvedBy.includes(id) ? ' <span class="approval-done">✓ approved</span>' : ''}`;
  const listed = (ids) => [...ids].sort((a, b) => String(names[a]).localeCompare(String(names[b]))).map(say).join(', ');
  const ids = s.type === 'people' ? s.people : s.can.length <= 4 ? s.can : [];
  const all = s.type === 'people' ? s.people.length === 1 ? '' : s.needAll ? 'All of: ' : 'Any one of: ' : ids.length ? '' : 'Any Chief Engineer or Admin';
  const gone = s.left.map((id) => esc(names[id] || 'Someone')).join(' and ');
  return `<div data-can>${all}${listed(ids)}${ids.includes(me) ? '' : `. You sign as ${esc(auth.displayName)}`}${s.rule ? ` <span class="muted">(rule "${esc(s.rule)}")</span>` : ''}</div>${
    gone ? `<div class="muted small" data-left>${gone} ${s.left.length > 1 ? 'are' : 'is'} no longer on the team${s.type === 'people' ? ', so this doesn\'t wait for them' : ''}.</div>` : ''}`;
}

/** Would approving it go over its budget? (Submitted; an approved one counts already.) */
const goesOver = (r, budget) => !!budget && budget.used + (r.status === STATUS.SUBMITTED ? r.total : 0) > budget.amount;

/** Budget for this request's cost center / subsystem (only for people who see Finances, 125). */
function budgetNote(r, config, budget, { short = false } = {}) {
  if (!budget) return '';
  if (budget.unknown) return `<div class="budget-note is-near" role="alert" data-missed>Couldn't check the budget. Try again before you decide. ${TRY_AGAIN}</div>`;
  const over = goesOver(r, budget);
  const blocks = over && r.status === STATUS.SUBMITTED && workflowSettings(config).budgets.block;
  return budgetBar(budget, r.status === STATUS.SUBMITTED ? r.total : 0, { near: near(), short, moreHtml: blocks && !short ? '<p>To approve it anyway, add a note below saying why.</p>' : '' });
}

/** Whoever asked for it can stop it themself (179), unless cancelFacts() says why it's too late. The Treasurer has the fuller box anyway. */
const canCancelOwn = (r, config) => r.status === STATUS.APPROVED && r.created_by === auth.user.id && !r.already_paid && !r.trip_id
  && !auth.can('request.order') && Number(config.schemaVersion) >= 179;
const isMyOrder = (r) => r.created_by === auth.user.id && !auth.can('request.order');

/** Cancel: Approved (024) or Ordered (025), for the Treasurer; Approved, for the person who asked for it (179). */
function cancelBox(r, config, facts) {
  const ordered = r.status === STATUS.ORDERED;
  const paid = r.already_paid;
  if (canCancelOwn(r, config)) {
    return `<details class="cancel-order">
    <summary>Don't need it any more? Cancel it</summary>
    <form id="cancel-form" novalidate>
      ${cancelNotes(facts).map((x) => `<div class="alert alert-warning">${esc(x)}</div>`).join('')}
      <div class="field">
        <label for="c-reason">Why is it cancelled? <span class="req">*</span></label>
        <textarea id="c-reason" data-typing="request:${esc(r.id)}:cancel" name="reason" rows="2" required placeholder="e.g. We got some for free"></textarea>
        <p class="hint">Whoever approved it and the Treasurer are told why. It stops counting toward the budget. Only the Treasurer can put it back.</p>
      </div>
      <button type="submit" class="btn btn-danger btn-block">Cancel this request</button>
    </form>
  </details>`;
  }
  if (!auth.can('request.order') || Number(config.schemaVersion) < (ordered ? 25 : 24)) return '';
  return `<details class="cancel-order">
    <summary>${paid ? 'Not paying it back after all? Cancel it' : ordered ? 'Order fell through? Cancel it' : 'Not ordering it after all?'}</summary>
    <form id="cancel-form" novalidate>
      ${cancelNotes(facts).map((x) => `<div class="alert alert-warning">${esc(x)}</div>`).join('')}
      <div class="field">
        <label for="c-reason">Why is it cancelled? <span class="req">*</span></label>
        <textarea id="c-reason" data-typing="request:${esc(r.id)}:cancel" name="reason" rows="2" required placeholder="${paid ? 'e.g. Taken back to the shop' : ordered ? 'e.g. The vendor cancelled the order' : 'e.g. Found spares in the shop, or the vendor is out of stock'}"></textarea>
        <p class="hint">${esc(r.requester || 'The requester')} is told why. It ${paid ? 'leaves Owed to people' : ordered ? 'leaves On the way' : 'leaves To order'} and stops counting toward the budget; you can put it back afterwards.</p>
      </div>
      <button type="submit" class="btn btn-danger btn-block">Cancel this request</button>
    </form>
  </details>`;
}

/** The Treasurer's purchasing step for an approved request (Request sent, Dept approved…; 025). */
function stepPicker(purchase, config) {
  if (!auth.can('request.order') || Number(config.schemaVersion) < 25) return '';
  const current = purchase && COMMITTED.has(purchase.dept_status) ? purchase.dept_status : 'to_submit';
  return `<div class="field step-field">
    <label for="r-step">Purchasing step</label>
    <select id="r-step" class="step-select step-${esc(stepOf(current).tone)}">${stepChoices((x) => COMMITTED.has(x.key), current)
      .map((x) => `<option value="${esc(x.key)}" ${x.key === current ? 'selected' : ''} title="${esc(x.hint || '')}">${esc(x.label)}</option>`)
      .join('')}</select>
    <span class="muted small" id="r-step-status"></span>
  </div>`;
}

/** 119: the request changed while the approver had it open: what changed, above the new version. */
function changedNotice(err) {
  return `<div class="alert alert-warning" role="alert" id="changed-since"><strong>${esc(err.message)}</strong>
    <ul>${err.details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul></div>`;
}

const SHOWN_HERE = 3;
/** The first items in a line each, above the decision; the whole table stands below. Only what this person sees in the table. */
function firstItems(r, config) {
  const fields = itemFieldsShown(config, r), has = (key, i) => { const f = fields.find((x) => x.key === key); return f && isVisible(f, r, i) && ![null, undefined, ''].includes(getValue(i, f)) ? displayValue(f, getValue(i, f)) : ''; };
  return r.items.length ? `<ul class="decide-items">${r.items.slice(0, SHOWN_HERE).map((i) => `<li>${has('quantity', i) ? `<span class="n">${has('quantity', i)} ×</span>` : ''}<span>${esc(i.item_name || '—')}</span>${has('product_link', i)}<span class="m">${fmtMoney(i.item_total)}</span></li>`).join('')}${
    r.items.length > SHOWN_HERE ? `<li><button type="button" class="link-btn" data-all-items>All ${r.items.length} items</button></li>` : ''}</ul>` : '';
}
/** It waits for this person: why, what, what it does to the budget, and the decision, in one box at the top (details: the reason's own card). */
const decides = (r) => r.status === STATUS.SUBMITTED && canReview(r) && !alreadySaid(r);
function decisionBox(r, config, { names, budget, details }) {
  const needsWhy = workflowSettings(config).budgets.block && goesOver(r, budget);
  return `<section class="os-decide" aria-label="Your decision">
      ${spentAlready(r)}
      ${layout.itemsFirst ? firstItems(r, config) + details : details + firstItems(r, config)}
      ${budgetNote(r, config, budget, { short: true })}
      ${approvalState(r).finish ? '<p class="small">Everyone still on the team has approved. One of them has to approve again to finish it.</p>' : ''}
      ${steppingIn(r, names)}
      <form id="review-form" novalidate>
        <div id="action-errors"></div>
        <div class="decide-do">
          <textarea id="r-comment" data-typing="request:${esc(r.id)}:review" name="comment" rows="1" aria-label="Comment, needed ${needsWhy ? 'here, since it goes over budget' : 'unless you approve'}" placeholder="${needsWhy ? 'Say why it may go over budget' : 'Say why, unless you approve'}"></textarea>
          <button type="submit" class="btn btn-warning" data-decision="request_changes">Request changes</button>
          <button type="submit" class="btn btn-danger" data-decision="reject">Reject</button>
          <button type="submit" class="btn btn-success" data-decision="approve">Approve</button>
        </div>
      </form>${withdrawBox(r)}
    </section>`;
}
/** The "All of" rule: I said yes already, and it waits for the others. */
function alreadySaid(r) {
  const s = approvalState(r);
  return s.needAll && !s.finish && s.approvedBy.includes(auth.user.id);
}
const spentAlready = (r) => (r.already_paid ? `<p class="small" data-paid-already><strong>${esc(r.paid_by_name || r.requester || 'The requester')}</strong> already paid for this${r.paid_on ? ` on ${fmtDate(r.paid_on)}` : ''}. ${r.team_card ? 'The team card paid for it.' : 'Once it\'s approved, the department pays them back.'}</p>` : '');
/** Only for people the database lets decide anyway (workflow.edit, normally Admins). */
function steppingIn(r, names) {
  const state = approvalState(r);
  return state.type === 'people' && !state.people.includes(auth.user.id) && auth.can('workflow.edit')
    ? `<p class="muted small" data-step-in>You aren't one of the listed approvers, but your role can step in${state.needAll && !state.finish
      ? `: you can request changes or reject it. If you approve, that is recorded, but it still waits for ${state.waitingOn.map((id) => esc(names[id] || 'someone')).join(' and ')}` : ' and decide anyway'}.</p>`
    : '';
}
/** 172: something bought at a competition is changed on its own short page. */
const changeLink = (r) => (r.trip_id && r.created_by === auth.user.id && !r.paid_back_on ? `<a class="btn" href="#/bought/${esc(r.request_number)}">Change it</a>` : '');
/** The requester can pull it back (no longer needed, or to change it before review). */
const withdrawBox = (r, own = false) => (r.trip_id ? changeLink(r) : r.created_by === auth.user.id
  ? `${own ? '<div id="action-errors"></div>' : ''}
         <p class="muted small withdraw-why">Don't need it any more, or want to change it? Take it back: it's a draft again that you can edit or delete.</p>
         <button type="button" class="btn btn-sm" id="withdraw-request">Withdraw request</button>`
  : '');

function actionPanel(r, config, { names = {}, budget = null, purchase = null, facts = null, owed = null } = {}) {
  const isOwner = r.created_by === auth.user.id;
  const changeIt = changeLink(r);
  if (r.trip_id && config.editableStatuses.includes(r.status)) {
    const draft = r.status === STATUS.DRAFT;
    return `<section class="card action-card" data-record-next><h2>${draft ? 'No amount yet' : 'Sent back'}</h2>
      <p class="muted">${draft ? 'It isn\'t counted until it says how much it was.' : 'It waits for approval again once it\'s changed.'}</p>${changeIt.replace('class="btn"', 'class="btn btn-primary"')}</section>`;
  }

  if (config.editableStatuses.includes(r.status)) {
    const heading = r.status === STATUS.DRAFT ? 'Draft' : 'Changes requested';
    if (!isOwner) return `<section class="card action-card" data-record-next><h2>${heading}</h2><p class="muted">Waiting on ${esc(r.requester || 'the requester')} to finish and submit.</p></section>`;
    if (canAnswer(r, config)) return '';   // the answer, and "Edit request", are under the question
    return `<section class="card action-card" data-record-next>
      <h2>${heading}</h2>
      <p class="muted">${r.status === STATUS.DRAFT ? 'This request has not been submitted yet.' : 'Update the request and resubmit it for approval.'}</p>
      <a class="btn btn-primary" href="#/requests/${esc(r.request_number)}/edit">Edit request</a>
    </section>`;
  }

  if (r.status === STATUS.SUBMITTED) {
    const state = approvalState(r);
    const who = spentAlready(r) + approvalNote(r, names) + budgetNote(r, config, budget) + steppingIn(r, names);
    const withdraw = withdrawBox(r, true);
    // "All of" rule: you already approved; it's waiting on the others.
    const waitingOthers = alreadySaid(r)
      ? state.waitingOn.map((id) => esc(names[id] || 'someone')).join(', ')
      : '';
    if (waitingOthers) {
      return `<section class="card action-card" data-record-next><h2>You approved this</h2>${who}
        <p class="muted small">Still waiting on ${waitingOthers}.</p>${withdraw}</section>`;
    }
    if (!canReview(r)) {
      return `<section class="card action-card" data-record-next><h2>Awaiting approval</h2>${who}
        ${isLead() ? '<p class="muted small">View only — you are not one of the approvers for this request.</p>' : ''}${withdraw}</section>`;
    }
    return '';   // it's theirs to decide: decisionBox
  }

  if (r.status === STATUS.APPROVED) {
    if (canCancelOwn(r, config) && facts?.too_late) return waitingCard('Ready to order', esc(facts.too_late));
    if (!auth.can('request.order')) return waitingCard('Ready to order', isLead() ? 'View only — only the <strong>Treasurer</strong> can mark this as Ordered.' : 'The Treasurer will place this order.',
      canCancelOwn(r, config) ? `<div id="action-errors"></div>${cancelBox(r, config, facts)}` : '');
    return `<section class="card action-card" data-record-next>
      <h2>Place order</h2>
      ${stepPicker(purchase, config)}
      <form id="order-form" novalidate>
        <div class="field">
          <label for="o-date">Order date</label>
          <input id="o-date" data-typing="~${esc(r.id)}:o-date" name="order_date" type="date" value="${todayISO()}">
        </div>
        <div class="field">
          <label for="o-number">Ticket / Dept. Order #${config.requireOrderNumber === false ? ' <span class="muted">(optional)</span>' : ' <span class="req">*</span>'}</label>
          <input id="o-number" data-typing="~${esc(r.id)}:o-number" name="department_order_number" type="text" placeholder="e.g. 6046" ${config.requireOrderNumber === false ? '' : 'required'}>
        </div>
        <div class="field">
          <label for="o-notes">Note for ${esc(r.requester || 'the requester')} <span class="muted">(optional)</span></label>
          <textarea id="o-notes" data-typing="request:${esc(r.id)}:order-note" name="treasurer_notes" rows="2" placeholder="e.g. Ships in 2 weeks; it'll come to the shop"></textarea>
          <p class="hint">Shown in this request's History, so ${esc(r.requester || 'the requester')} sees it. Private notes go in <strong>Treasurer notes 🔒</strong> below.</p>
        </div>
        <div id="action-errors"></div>
        <button type="submit" class="btn btn-primary btn-block">Mark as Ordered</button>
      </form>
      ${cancelBox(r, config, facts)}
    </section>`;
  }

  if (isPaidAlready(r) && r.team_card) return `<section class="card action-card" data-record-next><h2>Paid with the team card</h2><p class="muted small">It counts in the budget. Nobody is owed anything.</p>${changeIt}<div id="action-errors"></div>${cancelBox(r, config, facts)}</section>`;
  // 172: a receipt first, then the money
  if (isPaidAlready(r) && r.trip_id && !r.paid_back_on && r.trip?.receipt === false) return `<section class="card action-card" data-record-next><h2>No receipt yet</h2><p class="muted">${r.paid_by === auth.user.id ? 'Add a photo of it and the Treasurer can pay you back.' : `${esc(r.paid_by_name || 'The person who bought it')} can be paid back once the receipt is here.`}</p>${changeIt.replace('Change it', 'Add the receipt')}<div id="action-errors"></div>${cancelBox(r, config, facts)}</section>`;
  if (isPaidAlready(r)) {
    const mine = r.paid_by === auth.user.id;
    const name = esc(r.paid_by_name || 'the person who paid');
    const marks = auth.can('finances.edit');
    if (r.paid_back_on) {
      return `<section class="card action-card" data-record-next id="pay-card"><h2>${mine ? 'You were paid back' : 'Paid back'}</h2>
        <p><strong>${fmtMoney(r.paid_back_amount)}</strong>${mine ? '' : ` to ${name}`} on ${fmtDate(r.paid_back_on)}</p>
        ${mine ? '<p class="muted small">Didn’t get it? Tell the Treasurer in a comment.</p>' : ''}
        <div id="action-errors"></div>
        ${marks ? '<button type="button" class="btn btn-block" id="undo-paid-back">Undo</button>' : ''}</section>`;
    }
    if (owed === 0) return `<section class="card action-card" data-record-next id="pay-card"><h2>Nothing to pay back</h2><p class="muted small">The shop refunded all of it.</p><div id="action-errors"></div>${cancelBox(r, config, facts)}</section>`;
    // 197: first it is handed in to the department, which can be skipped. Both buttons use the day above them.
    const toHand = r.handed_in_on === null;
    const payBtn = (id, label, main) => `<button type="submit" name="${id}" class="btn btn-block${main ? ' btn-primary' : ''}">${label}</button>`;
    return `<section class="card action-card" data-record-next id="pay-card"><h2>${r.handed_in_on ? 'With the department' : 'Waiting to be paid back'}</h2>
      <p>${owed === null ? `To ${name}` : `<strong>${fmtMoney(owed)}</strong> to ${name}`}</p>
      ${r.handed_in_on ? `<p class="muted small">Since ${fmtDate(r.handed_in_on)}${marks ? ' <button type="button" class="link-btn" id="undo-handed-in">Undo</button>' : ''}</p>` : ''}
      ${marks ? `<form id="pay-form" novalidate><div class="field"><label for="pay-on">${toHand ? 'Handed in, or paid back, on' : 'The department paid them on'}</label>
          <input id="pay-on" name="on" type="date" value="${todayISO()}" min="${esc(r.paid_on || '')}" max="${todayISO()}"></div>
        <div id="action-errors"></div>${toHand ? payBtn('hand', 'Mark handed in', true) : ''}${payBtn('paid', 'Mark paid back', !toHand)}</form>`
        : `<p class="muted small">It’s approved. ${mine ? 'You see it here once the Treasurer marks it as paid.' : 'The Treasurer marks it here when the department has paid them.'}</p>${changeIt}<div id="action-errors"></div>`}
      ${cancelBox(r, config, facts)}</section>`;
  }

  if (r.status === STATUS.CANCELLED) {
    const wasOrdered = r.order && !r.already_paid;
    const ev = [...(r.events || [])].reverse().find((e) => e.kind === 'cancelled');
    return `<section class="card action-card" data-record-next>
      <h2>Cancelled</h2>
      <p class="muted">${wasOrdered ? 'Ordered' : 'Approved'}, then cancelled${ev ? ` by ${esc(ev.actor_name || 'the Treasurer')} on ${fmtDate(ev.created_at)}` : ''}${wasOrdered || r.already_paid ? '' : ' before it was ordered'}.</p>
      ${auth.can('request.order') ? `<div id="action-errors"></div>
        <button type="button" class="btn btn-block" id="restore-request">${r.already_paid ? 'Put it back (to be paid back)' : wasOrdered ? 'Put it back (Ordered)' : 'Put it back in To order'}</button>` : ''}
    </section>`;
  }

  if (r.status === STATUS.ORDERED) {
    // Whoever can say it's here has the card above the items (arriving.js); the rest of the Treasurer's part is here.
    if (isMyOrder(r)) return waitingCard('Ordered', 'It\'s ordered, so it\'s too late to cancel it.');
    if (hereCard(r, config)) return cancelBox(r, config, facts) && `<section class="card here-cancel"><div id="action-errors"></div>${cancelBox(r, config, facts)}</section>`;
    return waitingCard('Ordered', isLead() ? 'View only — only the <strong>Treasurer</strong> or the requester can mark this as Received.' : 'Waiting for delivery.');
  }

  if (r.status === STATUS.RECEIVED && canUndoReceived(r, config)) {
    const auto = r.items.filter((i) => i.arrived_with_request).length;
    const own = r.items.filter((i) => i.arrived_on && !i.arrived_with_request).length;
    return `<section class="card action-card" data-record-next>
      <h2>Received</h2>
      <p class="muted small">Marked received by mistake, or not everything is here? Undo puts it back to <strong>Ordered</strong>.
        ${arrivals(r) ? `${own ? `${own === 1 ? 'The item' : `The ${own} items`} marked one by one ${own === 1 ? 'stays' : 'stay'} arrived` : 'Nothing was marked one by one'}${auto ? `; ${auto === 1 ? 'the one' : `the ${auto}`} marked with "All of it is here" ${auto === 1 ? 'goes' : 'go'} back to not here` : ''}.` : ''}
        Nobody is emailed.</p>
      <div id="action-errors"></div>
      <button type="button" class="btn btn-block" id="undo-received">↶ Undo received</button>
    </section>`;
  }

  return ''; // Rejected / Received: nothing left to do
}

/** Whoever could mark it Received can undo it (033). */
const canUndoReceived = (r, config) => Number(config.schemaVersion) >= 33 && (auth.can('request.order') || r.created_by === auth.user.id);

/**
 * The Treasurer's own notes on a request: the same note as its line on Finances,
 * only for people who see Finances (quote numbers, who was emailed, what's left).
 */
const ledgerViewer = () => auth.can('finances.view') || auth.can('finances.edit');
const notesShown = (r) => ![STATUS.DRAFT, STATUS.CHANGES_REQUESTED].includes(r.status);
function treasurerNotesCard(r, purchase) {
  const canEdit = auth.can('finances.edit') || auth.can('request.order');
  const notes = purchase?.notes || '';
  return `<section class="card treasurer-notes">
    <div class="card-head"><h2>Treasurer notes</h2><span class="muted small" title="Only people who can see Finances read these">🔒 Finances only</span></div>
    ${canEdit
      ? `<textarea id="t-notes" rows="3" maxlength="2000" placeholder="Anything to remember: quote numbers, who you emailed, what's left to do…">${esc(notes)}</textarea>
         <div class="muted small" id="t-notes-status">Same note as this request's line on Finances. Saves when you click away.</div>`
      : `<p class="prewrap">${notes ? esc(notes) : '<span class="muted">No notes.</span>'}</p>`}
  </section>`;
}

/** The requester deletes one that wasn't sent, or was sent back; the Treasurer any, e.g. an accidental duplicate (025). */
const deletesOwn = (r, config) => !r.trip_id && r.created_by === auth.user.id && config.editableStatuses.includes(r.status);
const purges = (config) => auth.can('request.order') && Number(config.schemaVersion) >= 25;
/** "⋯" beside the title, the same in every state: what this person can do besides the next step. */
const headMenu = (r, config) => {
  const again = r.items.length && !r.trip_id && `<a href="#/requests/${esc(r.request_number)}/again" title="Start a new request with these items. You can change anything before submitting.">Order again</a>`;
  const fix = canFixWording(r, config) && '<button type="button" id="fix-wording" title="Fix a typo in the title, description or item names">Fix wording</button>';
  const own = deletesOwn(r, config);
  const gone = (own || purges(config)) && `<button type="button" class="danger-link" id="${own ? 'delete-request' : 'purge-request'}">Delete this request${own ? '' : '…'}</button>`;
  return moreMenu([again, fix, (again || fix) && gone && '<hr>', gone]);
};

/** The Treasurer's delete: says why, in a window. Resolves to true once it's deleted. */
function purgeDialog(r) {
  return pickDialog({ title: `Delete ${r.request_number} "${r.title || 'Untitled'}"?`, ok: 'Delete request', danger: true,
    body: `<p class="muted small">For duplicates and requests made by mistake. It disappears for everyone and goes to <a href="${esc(appUrl('inbox/#/deleted'))}">Recently deleted</a>, where you can put it back for 90 days.</p>
      <div class="field"><label for="p-reason">Why? <span class="req">*</span></label><input id="p-reason" name="reason" maxlength="500" placeholder="e.g. Duplicate of SG-014"></div>`,
    read: async (f) => {
      if (!f.elements.reason.value.trim()) throw new Error('Say why it\'s being deleted (e.g. "Duplicate of SG-014").');
      await api.purgeRequest(r.id, f.elements.reason.value);
      return true;
    } });
}

/**
 * Leads: whose account a request belongs to ("My requests", notifications, editing).
 * Imported requests are matched by name automatically; this fixes a wrong or missing match.
 */
function ownerCard(r, people, names) {
  const who = r.created_by ? esc(names[r.created_by] || 'Someone who left') : '<span class="muted">No account</span>';
  const how = r.owner_set_by_hand ? 'set by hand' : '';
  const sorted = people.filter((p) => !isDeleted(p) || p.id === r.created_by).sort((a, b) => (a.full_name || a.email).localeCompare(b.full_name || b.email));
  return `<section class="card owner-card">
    <details>
      <summary><span class="muted small">Account:</span> ${who}${how ? ` <span class="muted small">(${how})</span>` : ''} <span class="link small">Change</span></summary>
      <p class="muted small">Whose "My requests" this shows in and who gets its notifications. Requests imported from a spreadsheet are matched to accounts by the Requester name (${esc(r.requester || 'blank')}).</p>
      <div class="field"><select id="owner-select" aria-label="Account">
        <option value="">No account</option>
        ${sorted.map((p) => `<option value="${p.id}" ${p.id === r.created_by ? 'selected' : ''}>${esc(p.full_name || p.email)} · ${isDeleted(p) ? 'account deleted' : esc(p.email)}</option>`).join('')}
      </select></div>
      <div id="owner-errors"></div>
      <button type="button" class="btn btn-sm" id="owner-save">Save</button>
    </details>
  </section>`;
}

export async function renderRequestDetail(el, { config, params, rerender }) {
  let r;
  try {
    r = await api.getRequest(params.id);
    if (r) noteVisit({ id: r.request_number, title: r.title || 'Untitled request', href: `orders/#/requests/${r.request_number}`, app: 'orders' });
  } catch (err) {
    if (!/was not found/.test(err.message)) throw err;
    el.innerHTML = `<a class="back-link" href="#/requests">← All requests</a>
      <div class="empty"><h2>Request not found</h2>
        <p>${params.id.length > 20 ? 'There is no such request' : `There is no request <strong>${esc(params.id)}</strong>`}. It may have been deleted, or the link is wrong.</p>
        <a class="btn" href="#/requests">Back to requests</a></div>`;
    return;
  }
  const refused = changedSince?.id === r.id && r.status === STATUS.SUBMITTED ? changedSince : null;
  changedSince = null;
  layout = pageLayout(config);
  budgetPathFor = (name) => (name ? budgetPath(config, name) : '');
  wholeOrderShipping = shippingPerRequest(config);
  // People (approvers' names, whose request it is) and the budget, for the side panel.
  const showWatchers = r.status !== STATUS.DRAFT;
  const load = softReads();
  const [who, summary, purchase, facts, owed, trip] = await Promise.all([
    team({ fresh: isLead() }),   // whoever can change whose request it is picks from everyone who is here now
    isLead() && seesBudgets() && hasBudgets(config) && [STATUS.SUBMITTED, STATUS.APPROVED].includes(r.status)
      ? api.budgetUse().catch((err) => (console.error(err), null))
      : [],
    ledgerViewer() && notesShown(r) && Number(config.schemaVersion) >= 18 ? load(api.getRequestPurchase(r.id), null, 'its line in Finances') : null,
    canCancelOwn(r, config) || (auth.can('request.order') && ([STATUS.APPROVED, STATUS.ORDERED].includes(r.status) || (isPaidAlready(r) && !r.paid_back_on)) && Number(config.schemaVersion) >= 144) ? api.cancelFacts(r.id).catch((err) => (console.error(err), null)) : null,
    isPaidAlready(r) && !r.paid_back_on ? load(api.owedBack(r.id), null, 'how much is owed') : null,
    r.trip_id ? load(api.tripOf(r), null, 'the competition it was bought at') : null,   // 172
  ]);
  r.trip = trip;
  if (r.status === STATUS.APPROVED && purchase?.sent_on && waitsFor(purchase.dept_status, config.ledger) === 'dept') r.sent = purchase.sent_on;   // 197
  const budget = !summary ? { unknown: true } : budgetFor(config, r, summary);   // unknown: it couldn't be worked out, and the page says so
  const { people, names } = who;
  // The long fields (Justification, …); "Fix wording" (in the ⋯) swaps them for the editor.
  const detailsCard = `<div id="details-card"><div id="details-body">${longFields(r, config)}</div></div>`;

  const deciding = decides(r);

  el.innerHTML = `
    ${takeFlash()}
    ${load.note()}
    ${refused ? changedNotice(refused.err) : ''}
    <div class="os-record" data-record="900" data-record-panel>
      <header class="os-record-head">
        <div class="os-record-meta"><span class="os-record-id muted small copy-wrap mono">${esc(r.request_number)}${showCopy() ? copyButton(r.request_number, 'request ID', { keep: true }) : ''}</span>${
          r.already_paid || !showPriorityInLists(r.priority) ? '' : priorityTag(r.priority)}${selfApprovedTag(r)}${seasonTag(r)}</div>
        <div class="oj-name"><h1 data-crumb="${esc(r.request_number)}">${esc(r.title || 'Untitled request')}</h1>${headMenu(r, config)}</div>
        ${journeyHead(r, who, owed, config)}
      </header>
      <div class="os-record-main" data-record-main>
        ${deciding ? decisionBox(r, config, { names, budget, details: detailsCard }) : layout.itemsFirst ? '' : detailsCard}
        ${hereCard(r, config)}
        <section class="os-record-block" id="items-card">
          <div class="os-record-block-head">
            ${arrivals(r) ? `<h2 class="here-items">Items <span>${r.items.length}${r.vendors.length ? ` from ${esc(r.vendors.join(', '))}` : ''}</span>`
              : `<h2 class="os-label">Items (${r.items.length})${r.vendors.length ? ` · ${esc(r.vendors.join(', '))}` : ''}`}${r.cost_changes.length ? ' <span class="field-tag" title="See Activity">Costs adjusted</span>' : ''}</h2>
            <div class="card-actions">
              ${showCopy() && r.items.length ? `<button type="button" class="btn btn-sm" data-copy="${esc(itemsAsTable(r, config))}" data-copied-label="Copied ✓"
                title="Copies every item as a table — paste into Excel, Sheets, or a form">Copy all items</button>` : ''}
              ${canEditItems(r, config) && r.items.length ? '<button type="button" class="btn btn-sm" id="edit-items" title="Out of stock? Remove, swap or add items">Edit items</button>' : ''}
              ${canEditCosts(r) && r.items.length ? '<button type="button" class="btn btn-sm" id="edit-costs">Edit costs</button>' : ''}
            </div>
          </div>
          <div id="items-body">${itemsTable(r, config)}</div>
        </section>
        ${layout.itemsFirst && !deciding ? detailsCard : ''}
        <div id="activity" data-record-activity></div>
      </div>
      <aside class="os-record-side" aria-label="Details" data-record-side>
        ${actionPanel(r, config, { names, budget, purchase, facts, owed })}
        <section class="os-record-props" aria-label="Properties"><h2 class="os-label">Properties</h2>${propsList(r, config, deciding ? decidersFact(r, names) : '')}</section>
        ${showWatchers ? '<div id="watch-panel"></div>' : ''}
        <div class="os-related" id="related">
          <div id="inventory-panel"></div>
          <div id="projects-panel"></div>
        </div>
        <div id="request-files"></div>
        ${ledgerViewer() && notesShown(r) && Number(config.schemaVersion) >= 18 ? treasurerNotesCard(r, purchase) : ''}
        ${isLead() && !r.trip_id ? ownerCard(r, people, names) : ''}
      </aside>
    </div>`;

  orderRecord(el);
  bindCopyButtons(el);
  el.querySelector('[data-all-items]')?.addEventListener('click', () => {
    el.querySelector('[data-show-items]')?.click();
    const list = el.querySelector('#items-card');
    list.tabIndex = -1;
    list.focus({ preventScroll: true });
    list.scrollIntoView({ block: 'start' });
  });
  pressToChange(el.querySelector('.oj-what'), r.vendors[0], 'vendor');
  inventoryPanel(el.querySelector('#inventory-panel'), r, config);
  // Related (approved record layout): Workbench items it's for, Inventory parts it restocks, earlier orders of the same parts
  requestRelated(r).catch(() => []).then((rows) => relatedPanel(el.querySelector('#projects-panel'), { kind: 'order', refId: r.id, rows }));

  // 112: whoever approves or orders it sees the same line under an item as the requester did ("12 on the shelf in Cabinet A")
  if (isLead() && [STATUS.SUBMITTED, STATUS.APPROVED].includes(r.status)) {
    askHints(config, r.items.map((i) => hintItem(i, i.vendor)), '', r.id).then((got) => {
      for (const l of got?.lines || []) {
        el.querySelector(`#items-body tr[data-item="${r.items[l.n].id}"] .cell-primary`)?.insertAdjacentHTML('beforeend', `<div class="item-hint">${hintLine(l)}</div>`);
      }
    });
  }

  const errors = el.querySelector('#action-errors');
  const commentBox = el.querySelector('#r-comment');
  if (refused && commentBox) commentBox.value = refused.comment;   // what they typed isn't lost
  // `message` may be a function, worked out after the action (e.g. "still waiting on Cara").
  const run = async (form, fn, message, next = () => null, undo = null) => {
    form.querySelectorAll('button').forEach((b) => (b.disabled = true));
    const said = form.querySelector('[data-errors]') || errors;   // beside the button that was pressed
    said.innerHTML = '';
    try {
      await fn();
      form.querySelectorAll('[data-typing]').forEach((b) => typed(b.dataset.typing));
      const words = typeof message === 'function' ? await message() : message;
      if (words) setFlash(words, 'success', await next(), undo);
      await rerender();
    } catch (err) {
      // Someone else acted first (this page was out of date): show the latest instead.
      const stale = String(err.message).match(/is "([^"]+)", not (Submitted|Approved|Ordered|Cancelled)/);
      if (stale) {
        setFlash(`Someone else already updated ${r.request_number}: it's now ${stale[1]}. Here's the latest.`);
        await rerender();
        return;
      }
      if (err.conflict && form.id === 'review-form') {
        changedSince = { id: r.id, err, comment: form.comment.value };   // drawn above the new version, to decide on
        await rerender();
        document.getElementById('changed-since')?.scrollIntoView({ block: 'center' });
        return;
      }
      // a newer question, or it went to the department meanwhile: the page as it is now, with the words typed still in their box
      if (err.conflict && ['answer-form', 'cancel-form'].includes(form.id)) {
        setFlash(err.message, 'error');
        await rerender();
        return;
      }
      said.innerHTML = errorBox(err);
      form.querySelectorAll('button').forEach((b) => (b.disabled = false));
    }
  };

  // ---- The requester: answer the question, withdraw a submitted request, or delete a draft ----
  el.querySelector('#answer-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const box = e.target.answer;
    if (!box.value.trim()) {
      e.target.querySelector('[data-errors]').innerHTML = errorBox(new Error('Write your answer first.'));
      box.classList.add('is-invalid');
      box.focus();
      return;
    }
    let number = r.request_number;
    run(e.target, async () => (number = await api.answerRequest(r.id, box.value.trim(), r.latest_approval.id)),
      () => (number === r.request_number ? `${number} is sent again, with your answer.` : `${r.request_number} is sent again, with your answer. It's ${number} now.`));
  });
  el.querySelector('#withdraw-request')?.addEventListener('click', async (e) => {
    if (!(await ask({ title: `Withdraw ${r.request_number}?`, text: 'It goes back to a draft. Only you can edit it, and besides you only the people who approve and place orders can see it.', ok: 'Withdraw request' }))) return;
    run(e.target.closest('section'), () => api.withdrawRequest(r.id), `${r.request_number} withdrawn. It's a draft again.`);
  });
  el.querySelector('#delete-request')?.addEventListener('click', async (e) => {
    if (!(await ask({ title: `Delete ${r.request_number} for good?`, text: "This can't be undone.", ok: 'Delete request', danger: true }))) return;
    e.target.disabled = true;
    try {
      await api.deleteRequest(r.id);
      setFlash(`${r.request_number} deleted.`);
      location.hash = '#/requests';
    } catch (err) {
      toast(err.message, 'bad');
      e.target.disabled = false;
    }
  });

  // ---- Files (quotes, receipts…): the requester and leads can add ----
  renderAttachments(el.querySelector('#request-files'), {
    kind: 'request', ownerId: r.id, framed: true,
    canEdit: r.created_by === auth.user.id || isLead(),
    canRemove: !(r.trip_id && r.paid_back_on),   // 172: what they were paid back on stays
    hint: 'Attach a quote, receipt or spec sheet',
  }).catch(() => {});

  // ---- Activity: history and comments (the shared feed, 082) ----
  activityFeed(el.querySelector('#activity'), { kind: 'request', id: r.id, history: historyEntries(r) });

  // ---- Watching (the shared panel, 081) ----
  if (showWatchers) watchPanel(el.querySelector('#watch-panel'), { kind: 'request', id: r.id, hint: 'Get an email / Teams message when this request changes status' });

  el.querySelector('#owner-save')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await api.setRequestOwner(r.id, el.querySelector('#owner-select').value || null);
      setFlash(`${r.request_number} now belongs to ${el.querySelector('#owner-select').selectedOptions[0].text.split(' · ')[0]}.`);
      await rerender();
    } catch (err) {
      el.querySelector('#owner-errors').innerHTML = errorBox(err);
      e.target.disabled = false;
    }
  });

  // ---- 149: the department paid the person back ----
  el.querySelector('#pay-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.submitter?.name === 'hand') {
      return void run(e.target, async () => {
        await api.markHandedIn([r.id], e.target.on.value || todayISO());
        toast('Handed in to the department.', 'ok', { undo: () => api.undoHandedIn([r.id]).then(rerender).catch((err) => toast(err.message, 'bad')) });
      }, '');
    }
    run(e.target, async () => {
      const done = await api.markPaidBack(r.id, e.target.on.value || todayISO(), owed);
      toast(`${done.name || 'They'} ${done.name ? 'was' : 'were'} paid back ${fmtMoney(done.amount)}`, 'ok', { undo: () => api.undoPaidBack(r.id).then(rerender).catch((err) => toast(err.message, 'bad')) });
    }, '');
  });
  el.querySelector('#undo-handed-in')?.addEventListener('click', (e) => run(e.target.closest('section'), () => api.undoHandedIn([r.id]), 'Undone: it isn\'t handed in yet.'));
  el.querySelector('#undo-paid-back')?.addEventListener('click', (e) => run(e.target.closest('section'), () => api.undoPaidBack(r.id), 'Undone: it\'s still to be paid back.'));

  el.querySelector('#review-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const decision = e.submitter?.dataset.decision;
    const comment = e.target.comment.value.trim();
    if (decision !== 'approve' && !comment) {
      errors.innerHTML = errorBox(new Error('Please add a comment explaining what needs to change.'));
      const box = e.target.comment;
      box.classList.add('is-invalid');
      box.addEventListener('input', () => box.classList.remove('is-invalid'), { once: true });
      box.focus();
      return;
    }
    let next = null;
    const undo = decision === 'approve' ? undoOf([{ id: r.id, number: r.request_number }], config, rerender) : null;
    run(e.target, async () => {
      await api.review(r.id, decision, comment, r.updated_at);
      next = nextWaiting(r, config).catch(() => null);   // it's saved whatever happens here
    }, async () => {
      if (decision !== 'approve') return `${r.request_number} ${DECISION_LABELS[decision].toLowerCase()}.`;
      // "All of" rules: your approval may not be the last one.
      const now = await api.getRequest(r.request_number).catch(() => null);
      if (now?.status !== STATUS.SUBMITTED) return `${r.request_number} approved.`;
      const waiting = approvalState(now).waitingOn || [];
      return `Your approval is recorded. ${r.request_number} is still waiting on ${waiting.map((id) => names[id] || 'another approver').join(', ')}.`;
    }, () => next, undo);
  });

  el.querySelector('#order-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const ticket = e.target.department_order_number;
    if (ticket.required && !ticket.value.trim()) {
      errors.innerHTML = errorBox(new Error('Enter the ticket / Dept. order number.'));
      ticket.classList.add('is-invalid');
      ticket.focus();
      return;
    }
    let next = null;
    const undo = undoOf([{ id: r.id, number: r.request_number }], config, rerender);
    run(e.target, async () => {
      await api.markOrdered(r.id, Object.fromEntries(new FormData(e.target)));
      next = nextToOrder(r, config).catch(() => null);   // it's saved whatever happens here
    }, `${r.request_number} marked as ordered.`, () => next, undo);
  });

  el.querySelector('#cancel-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const own = canCancelOwn(r, config);
    const reason = e.target.reason;
    if (!reason.value.trim()) {
      errors.innerHTML = errorBox(new Error(`Say why it's cancelled, so ${own ? 'the Treasurer' : r.requester || 'the requester'} knows.`));
      reason.classList.add('is-invalid');
      reason.focus();
      return;
    }
    if (!(await ask({ title: `Cancel ${r.request_number}?`, text: `It won't be ordered, and ${own ? 'whoever approved it and the Treasurer are' : `${r.requester || 'the requester'} is`} told why.`, ok: 'Cancel request', cancel: 'Keep it', danger: true }))) return;
    run(e.target, () => api.cancelRequest(r.id, reason.value), own ? `${r.request_number} cancelled. It won't be ordered.` : `${r.request_number} cancelled. It's off the ${r.status === STATUS.ORDERED ? 'On the way' : 'To order'} list.`);
  });
  el.querySelector('#restore-request')?.addEventListener('click', async (e) => {
    const where = r.order ? 'Ordered (On the way)' : 'Approved (To order)';
    if (!(await ask({ title: `Put ${r.request_number} back?`, text: r.trip_id ? 'It counts again if it was approved, or if the trip\'s amount still allows it. Otherwise it waits for approval.' : `It's ${where} again and counts toward the budget. ${r.requester || 'The requester'} isn't sent a message about this.`, ok: 'Put it back' }))) return;
    let to = '';
    run(e.target.closest('section'), async () => (to = await api.restoreRequest(r.id)), () => `${r.request_number} is back: ${to === 'Submitted' ? 'waiting for approval' : to === 'Draft' ? 'it still needs an amount' : to === 'Paid' ? 'to be paid back' : to === 'Ordered' ? 'Ordered, on the way' : 'in To order'}.`);
  });

  // ---- Treasurer: purchasing step, own notes, deleting (025) ------------------------------------
  el.querySelector('#r-step')?.addEventListener('change', async (e) => {
    const status = el.querySelector('#r-step-status');
    e.target.className = `step-select step-${stepOf(e.target.value).tone}`;
    try {
      await api.savePurchase(purchase?.id || null, purchase?.id ? { dept_status: e.target.value } : { request_id: r.id, dept_status: e.target.value });
      status.textContent = 'Saved ✓';
    } catch (err) {
      status.innerHTML = errorBox(err);
    }
  });
  el.querySelector('#t-notes')?.addEventListener('change', async (e) => {
    const status = el.querySelector('#t-notes-status');
    try {
      await api.savePurchase(purchase?.id || null, purchase?.id ? { notes: e.target.value } : { request_id: r.id, notes: e.target.value });
      status.textContent = 'Saved ✓';
    } catch (err) {
      status.innerHTML = errorBox(err);
    }
  });
  el.querySelector('#purge-request')?.addEventListener('click', async () => {
    const counted = purchase || [STATUS.APPROVED, STATUS.ORDERED, STATUS.RECEIVED, STATUS.CANCELLED].includes(r.status);
    if (counted && /^\d{4}-\d{4}$/.test(r.season) && r.season < config.season) return void toast(`${r.request_number} counts in ${r.season}, which has ended, so it can't be deleted.`, 'bad');
    if (!(await purgeDialog(r))) return;
    setFlash(`${r.request_number} was deleted.`);
    location.hash = auth.can('request.order') ? '#/treasurer' : '#/requests';
  });

  // ---- Is it here? The circles, and the card's buttons (arriving.js) ----
  if (arrivals(r)) bindLines(el, r, rerender);
  el.querySelector('#it-arrived')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const done = await arriveDialog(r, { all: true });
      if (!done) return;
      setFlash(arrivedMessage(r.request_number, done));
      await rerender();
    } catch (err) {
      setFlash(err.message, 'error');
      await rerender();
    } finally {
      btn.disabled = false;
    }
  });

  el.querySelector('#receive-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const { received_notes: where, received_date: day, note } = e.target;
    if (!where.value.trim()) {
      e.target.querySelector('[data-errors]').innerHTML = errorBox(new Error('Say where it is: where you picked it up, or where you left it (e.g. "in our office").'));
      where.classList.add('is-invalid');
      where.addEventListener('input', () => where.classList.remove('is-invalid'), { once: true });
      where.focus();
      return;
    }
    run(e.target, async () => {
      await api.markReceived(r.id, { received_date: day?.value || todayISO(), received_notes: note?.value.trim() ? `${where.value.trim()} (${note.value.trim()})` : where.value });
      confetti();
    },
      canUndoReceived(r, config) ? `${r.request_number} marked as received. Didn't mean to? Use "Undo received" on this page.` : `${r.request_number} marked as received.`);
  });
  el.querySelector('#undo-received')?.addEventListener('click', async (e) => {
    const auto = r.items.filter((i) => i.arrived_with_request).length;
    if (!(await ask({ title: `Undo received for ${r.request_number}?`, ok: 'Undo received', text: `It goes back to Ordered (On the way).${
      auto ? `\n\n${auto === 1 ? '1 item' : `${auto} items`} marked with "All of it is here" ${auto === 1 ? 'goes' : 'go'} back to not here. Items marked one by one stay arrived.` : ''}${r.items.some((i) => i.arrived_via_inventory) ? '\n\nWhat was added to inventory stays there.' : ''}` }))) return;
    let n = 0;
    run(e.target.closest('section'), async () => (n = await api.undoReceived(r.id)),
      () => `${r.request_number} is back to Ordered.${n ? ` ${n} item${n === 1 ? '' : 's'} back to not here; the ones marked one by one stay.` : ''}`);
  });
  // ---- 079: the Treasurer changes the budget line --------------------------------------
  el.querySelector('[data-budget-line]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const options = budgetChoices(config).map((c) => ({ value: c.value, label: c.label }));
    const v = await openPicker(btn, { label: 'Budget line', options, value: btn.dataset.budgetLine, search: true, placeholder: 'Type a category', width: 340 });
    if (v === undefined || v.toLowerCase() === btn.dataset.budgetLine.toLowerCase()) return;
    btn.disabled = true;
    try {
      const now = await api.setRequestBudgetLine(r.id, v);
      setFlash(`${r.request_number} now counts against ${budgetPath(config, now)}.`);
      rerender();
    } catch (err) {
      btn.disabled = false;
      const box = el.querySelector('#action-errors');
      if (box) box.innerHTML = errorBox(err);
      else btn.insertAdjacentHTML('afterend', errorBox(err));
    }
  });

  // ---- Fix wording after submitting (019) -------------------------------------------
  el.querySelector('#fix-wording')?.addEventListener('click', (e) => {
    e.target.disabled = true;   // (in the ⋯)
    const body = el.querySelector('#details-body');
    body.innerHTML = wordingEditor(r, config);
    body.querySelector('input, textarea')?.focus();
    const form = body.querySelector('#wording-form');
    body.querySelector('#wording-cancel').addEventListener('click', () => rerender());
    body.querySelector('.wording-find')?.addEventListener('input', (ev) => {
      const words = ev.target.value.toLowerCase().split(/\s+/).filter(Boolean);
      body.querySelectorAll('.wording-item').forEach((d) => (d.hidden = !words.every((w) => d.dataset.find.includes(w))));
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const request = Object.fromEntries([...form.querySelectorAll('[data-wkey]')].map((x) => [x.dataset.wkey, x.value]));
      const byItem = new Map();
      for (const x of form.querySelectorAll('[data-item]')) byItem.set(x.dataset.item, { ...(byItem.get(x.dataset.item) || { id: x.dataset.item }), [x.dataset.k]: x.value });
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        const n = await api.fixRequestWording(r.id, request, [...byItem.values()]);
        setFlash(n ? `Saved ${n} fix${n === 1 ? '' : 'es'} to ${r.request_number}.` : 'Nothing was changed.');
        rerender();
      } catch (err) {
        form.querySelector('#wording-errors').innerHTML = errorBox(err);
        btn.disabled = false;
      }
    });
  });

  // ---- Treasurer: edit costs ------------------------------------------------------
  el.querySelector('#items-body').addEventListener('click', (e) => {
    const more = e.target.closest('[data-show-items]');
    if (!more) return;
    el.querySelectorAll('#items-body .item-extra').forEach((x) => (x.hidden = false));
    more.closest('.items-more-row').remove();
  });
  el.querySelector('#edit-items')?.addEventListener('click', () => {
    el.querySelectorAll('#edit-items, #edit-costs').forEach((b) => (b.hidden = true));
    const body = el.querySelector('#items-body');
    body.innerHTML = itemsEditor(r, config);
    const form = body.querySelector('#items-form');
    const tbody = form.querySelector('tbody');
    const blankRow = () => {
      const tr = document.createElement('tbody');
      tr.innerHTML = itemsEditor({ ...r, items: [{}] }, config).match(/<tbody>([\s\S]*)<\/tbody>/)[1];
      return tr.firstElementChild;
    };
    const live = () => [...tbody.querySelectorAll('tr')].filter((tr) => !tr.classList.contains('is-removed'));
    const recalc = () => {
      let total = 0;
      for (const tr of tbody.querySelectorAll('tr')) {
        const v = (n) => Number(tr.querySelector(`[name=${n}]`)?.value) || 0;
        const line = v('quantity') * v('unit_price') + v('shipping_cost');
        tr.querySelector('[data-role=line]').textContent = tr.classList.contains('is-removed') ? 'Removed' : fmtMoney(line);
        if (!tr.classList.contains('is-removed')) total += line;
      }
      // Whole-order shipping stays on the first item; it isn't edited here.
      if (shippingPerRequest(config)) total += Number(r.shipping) || 0;
      body.querySelector('#items-new-total').innerHTML = Math.abs(total - r.total) > 0.004
        ? `New total <strong>${fmtMoney(total)}</strong> (was ${fmtMoney(r.total)})` : '';
    };
    recalc();
    form.addEventListener('input', recalc);
    tbody.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-remove]');
      if (!b) return;
      const tr = b.closest('tr');
      if (tr.hasAttribute('data-new')) tr.remove();
      else {
        const off = tr.classList.toggle('is-removed');
        tr.querySelectorAll('input').forEach((x) => (x.disabled = off));
        b.textContent = off ? 'Keep' : 'Remove';
      }
      recalc();
    });
    body.querySelector('#items-add').addEventListener('click', () => {
      const tr = blankRow();
      tbody.append(tr);
      tr.querySelector('[name=item_name]').focus();
      recalc();
    });
    body.querySelector('#items-cancel').addEventListener('click', () => rerender());
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errs = body.querySelector('#items-errors');
      errs.innerHTML = '';
      const val = (tr, n) => tr.querySelector(`[name=${n}]`)?.value.trim() ?? '';
      const items = live().map((tr) => {
        const old = r.items.find((i) => i.id === tr.dataset.id);
        return {
          ...(tr.dataset.id ? { id: tr.dataset.id } : {}),
          item_name: val(tr, 'item_name'), notes: val(tr, 'notes'), part_number: val(tr, 'part_number'), product_link: val(tr, 'product_link'),
          quantity: val(tr, 'quantity'), unit_price: val(tr, 'unit_price'),
          // Whole-order shipping isn't edited here: keep what each item had.
          shipping_cost: shippingPerRequest(config) ? (old?.shipping_cost ?? '') : val(tr, 'shipping_cost'),
        };
      });
      if (!form.reason.value.trim()) {
        errs.innerHTML = errorBox(new Error('Say why the items changed, e.g. "Out of stock; McMaster suggested 91251A540". It goes in the History and to the requester.'));
        form.reason.focus();
        return;
      }
      const removed = tbody.querySelectorAll('tr.is-removed').length;
      if (removed && !(await ask({ title: `Remove ${removed} item${removed === 1 ? '' : 's'} from ${r.request_number}?`, ok: `Remove ${removed} item${removed === 1 ? '' : 's'}`, danger: true }))) return;
      const buttons = form.querySelectorAll('button');
      buttons.forEach((b) => (b.disabled = true));
      try {
        const res = await api.editRequestItems(r.id, items, form.reason.value.trim());
        setFlash(!res.changes ? 'Nothing changed.'
          : res.reapproval
            ? `Items changed. The total is now ${fmtMoney(res.total)}, which needs approval again, so ${r.request_number} is back to Submitted and the approvers were asked.`
            : `Items changed on ${r.request_number} (now ${fmtMoney(res.total)}).${r.created_by === auth.user.id ? '' : ` ${r.requester || 'The requester'} is told what changed.`}${res.received ? ' Everything left on it has arrived, so it\'s now Received.' : ''}`);
        await rerender();
      } catch (err) {
        errs.innerHTML = errorBox(err);
        buttons.forEach((b) => (b.disabled = false));
      }
    });
    form.querySelector('[name=item_name]')?.focus();
  });
  el.querySelector('#edit-costs')?.addEventListener('click', (e) => {
    e.target.hidden = true;
    const body = el.querySelector('#items-body');
    body.innerHTML = costEditor(r, config);
    const form = body.querySelector('#cost-form');
    const newTotal = body.querySelector('#cost-new-total');

    const recalc = () => {
      let total = 0;
      form.querySelectorAll('tr[data-id]').forEach((tr) => {
        const item = r.items.find((i) => i.id === tr.dataset.id);
        const line = (Number(item.quantity) || 0) * (Number(tr.querySelector('[name=unit_price]').value) || 0) +
          (Number(tr.querySelector('[name=shipping_cost]')?.value) || 0);
        tr.querySelector('[data-role=line]').textContent = fmtMoney(line);
        total += line;
      });
      total += Number(form.querySelector('[name=order_shipping]')?.value) || 0; // whole-order shipping
      newTotal.innerHTML = Math.abs(total - r.total) > 0.004
        ? `New total <strong>${fmtMoney(total)}</strong> (was ${fmtMoney(r.total)})`
        : '';
    };
    form.addEventListener('input', recalc);
    form.querySelector('input[name=unit_price]')?.focus();

    body.querySelector('#cost-cancel').addEventListener('click', () => rerender());

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errs = body.querySelector('#cost-errors');
      errs.innerHTML = '';
      // Only send values that actually changed.
      const changes = [];
      for (const tr of form.querySelectorAll('tr[data-id]')) {
        const change = { id: tr.dataset.id };
        for (const input of tr.querySelectorAll('input')) {
          if (input.value.trim() !== input.dataset.original) change[input.name] = input.value.trim();
        }
        if (Object.keys(change).length > 1) changes.push(change);
      }
      // Whole-order shipping: the new amount goes on the first item, and any
      // shipping left on other items (e.g. from an old import) is cleared.
      const ship = form.querySelector('[name=order_shipping]');
      if (ship && ship.value.trim() !== ship.dataset.original) {
        r.items.forEach((item, idx) => {
          const value = idx === 0 ? ship.value.trim() : '';
          const had = item.shipping_cost === null || item.shipping_cost === undefined ? '' : String(Number(item.shipping_cost));
          if (value === had) return;
          const change = changes.find((c) => c.id === item.id);
          if (change) change.shipping_cost = value;
          else changes.push({ id: item.id, shipping_cost: value });
        });
      }
      if (!changes.length) return rerender();
      const bad = changes.find((c) => c.unit_price !== undefined && c.unit_price === '');
      if (bad) {
        errs.innerHTML = errorBox(new Error('Unit price can’t be blank — enter 0 if the item was free.'));
        return;
      }
      const buttons = form.querySelectorAll('button');
      buttons.forEach((b) => (b.disabled = true));
      try {
        const n = await api.updateItemCosts(r.id, changes, form.reason.value.trim());
        setFlash(`Costs updated for ${r.request_number} (${n} change${n === 1 ? '' : 's'}).`);
        await rerender();
      } catch (err) {
        errs.innerHTML = errorBox(err);
        buttons.forEach((b) => (b.disabled = false));
      }
    });
  });
}

const INV_PERMS = ['inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage'];
/**
 * 050: what Inventory has received of an ordered request, line by line, with a link to receive the rest there.
 * Only for people with an Inventory permission, once the request is ordered. Filled in after the page shows.
 */
async function inventoryPanel(box, r, config) {
  if (!box || Number(config.schemaVersion) < 50 || ![STATUS.ORDERED, STATUS.RECEIVED].includes(r.status) || !INV_PERMS.some((p) => auth.can(p))) return;
  const lines = await inv.orderLines(r.id, false).catch(() => null);
  if (!lines?.length || !box.isConnected) return;
  if (r.already_paid && !lines.some((l) => Number(l.received) > 0)) return;   // 149: nothing is coming
  const got = lines.filter((l) => Number(l.received) > 0).length;
  const open = lines.filter((l) => Number(l.outstanding) > 0).length;
  const canReceive = auth.can('inventory.receive') || auth.can('inventory.manage');
  const href = appUrl(`inventory/#/inventory/receive/${encodeURIComponent(r.request_number)}`);
  box.innerHTML = `<section class="card"><div class="card-head"><h2>Inventory</h2>${canReceive && open
    ? `<a class="btn btn-sm btn-primary" href="${esc(href)}">Receive in Inventory</a>` : ''}</div>
    ${got ? `<ul class="plain-list small">${lines.map((l) => `<li>${esc(l.item_name || 'Item')}: <strong>${esc(fmtNum(l.received))} of ${esc(fmtNum(l.quantity))}</strong> received${l.link ? ` · <a href="${esc(appUrl(`inventory/#/inventory/items/${l.link.item_id}`))}">${esc(l.link.sku)}</a>` : ''}</li>`).join('')}</ul>`
      : '<p class="muted small">Nothing received in Inventory yet. Receiving it there puts it on the shelf (or straight to a subsystem) and marks lines arrived here.</p>'}
  </section>`;
}
