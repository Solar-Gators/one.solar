/**
 * New Request / Edit Request page. The fields come from the form settings
 * (Admin → Form fields) — see js/formFields.js.
 *
 * Items live in a local array; typing updates the array and totals in place
 * (no re-render) so inputs keep focus. Adding/removing rows re-renders the rows.
 */
import { openPicker } from './projects/pick.js';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { STATUS, todayISO, esc, fmtMoney, fmtPrice, fmtDate, fmtDateTime, itemTotal, totalSoFar, round2, statusBadge, errorBox, setFlash, introText } from '../ui.js';
import { requestFields, itemFields, shown, fieldOptions, getValue, setValue, renderInput, isVisible, shippingPerRequest, budgetChoices, budgetPath } from '../formFields.js';
import { settingsButton } from '../setRows.js';
import { guardLeaving, releaseGuard } from '../leaveGuard.js';
import { openItemImport } from './itemImportDialog.js';
import { ask } from '../../../shared/ask.js';
import { askHints, hintItem, hintKey, hintLine, vendorHint } from '../requestHints.js';
import { team, planFor, approver, paidBackWords } from '../journey.js';
import { dateChip, face, kindTile, vendorTile } from '../../../shared/look.js';
import { appUrl } from '../../../shared/onesolar.js';
import { orderForItem } from '../orderForItem.js';
import { TRY_AGAIN } from '../tryAgain.js';
import { logosReady, shopOf } from '../../../shared/logos.js';
import { suggestNames } from '../suggestNames.js';
import { icon } from '../../../shared/icons.js';
import { workflowSettings, budgetFor, hasBudgets, seesBudgets } from '../workflow.js';
import { budgetBar } from '../budgetBar.js';
import '../textPictures.js';   // pictures in its texts

// Example placeholders for built-in item columns (custom fields use their help text).
const ITEM_PLACEHOLDERS = {
  item_name: 'e.g. M5 socket head screw',
  vendor: 'McMaster-Carr',
  part_number: '91292A113',
  quantity: 'e.g. 2',
  unit_price: '0.00',
};

/** Item text and links: a box that wraps onto more lines as you type instead of hiding the end. */
const itemInput = (f, value, config, attrs) => {
  if (!['text', 'url'].includes(f.type)) return renderInput(f, value, config, attrs);
  const ph = f.placeholder || (f.type === 'url' ? 'https://…' : '');
  const max = f.maxLength ? ` maxlength="${Number(f.maxLength)}"` : '';
  return `<textarea rows="1" class="grow"${max} ${attrs}${ph ? ` placeholder="${esc(ph)}"` : ''}>${esc(value ?? '')}</textarea>`;
};
// Longer lists start as one line per item (click one to fill it in).
const COMPACT_AT = 15;

/** Fit a growing box to its text (one line when short). */
const fitBox = (ta) => fitBoxes([ta]);
/** Many at once: measure them all, then size them all (one layout instead of one per box). */
const fitBoxes = (list) => {
  const shown = [...list].filter((ta) => {
    if (ta.offsetParent) return true;
    ta.style.height = ''; // hidden: back to one line
    return false;
  });
  shown.forEach((ta) => (ta.style.height = 'auto'));
  const heights = shown.map((ta) => ta.scrollHeight);
  shown.forEach((ta, i) => (ta.style.height = `${heights[i] + 2}px`));
};

// A new request that wasn't saved is kept on this device, so leaving the page doesn't lose it.
const KEPT_DAYS = 30;
const keptKey = (item) => `onesolar:unfinished-request:${auth.user.id}${item ? `:${item}` : ''}`;   // one for a work item is kept by itself
function readKept(item) {
  try {
    const kept = JSON.parse(localStorage.getItem(keptKey(item)));
    if (kept?.items?.length && Date.now() - kept.at < KEPT_DAYS * 864e5) return kept;
  } catch { /* nothing kept, or it can't be read */ }
  return null;
}
function dropKept(item) {
  try { localStorage.removeItem(keptKey(item)); } catch { /* private window: nothing was kept */ }
}

export async function renderRequestForm(el, ctx) {
  const { config, params } = ctx;
  let existing = null;
  let source = null; // "Order again": the request being copied (this form makes a new one)
  if (params.id && params.copy) {
    source = await api.getRequest(params.id);
  } else if (params.id) {
    existing = await api.getRequest(params.id);
    if (existing.trip_id) return void location.replace(`#/bought/${encodeURIComponent(existing.request_number)}`);   // 172: it has a short page of its own
    if (existing.created_by !== auth.user.id) {
      el.innerHTML = `
        <div class="alert alert-info">Only the person who created ${esc(existing.request_number)} can edit it.</div>
        <a class="btn" href="#/requests/${esc(existing.request_number)}">Back to request</a>`;
      return;
    }
    if (!config.editableStatuses.includes(existing.status)) {
      el.innerHTML = `
        <div class="alert alert-info">${esc(existing.request_number)} is ${statusBadge(existing.status)} and can no longer be edited.</div>
        <a class="btn" href="#/requests/${esc(existing.request_number)}">Back to request</a>`;
      return;
    }
  }

  // "Order a part" on a work item (#/new?item=BAT-12&part=…): filled in from there, and linked to it once it's saved
  const query = ctx.params?.query, oneVendorOn = config.oneVendorPerRequest !== false;
  const forItem = !existing && !source && query?.get('item') ? await orderForItem(query.get('item'), { only: query.get('part') || '', today: todayISO(), oneVendor: oneVendorOn }).catch((err) => (console.error(err), null)) : null;
  const keptFor = forItem ? `${forItem.item.key}${query.get('part') ? `:${query.get('part')}` : ''}` : '';
  const kept = existing || source ? null : readKept(keptFor);
  // 045: one per form. Clicking Submit twice, or again after a dropped connection, makes one request; also after a
  // reload, as it's kept with what was typed once it has been sent (145). "Order again" is a new request each time it's opened.
  const clientToken = kept?.token || crypto.randomUUID();
  let sent = !!kept?.token;   // it was sent, and may have arrived
  let unsure = sent;          // it was sent and no answer came
  // 149: bought already, with somebody's own money. It changes what else is asked.
  const mayBePaid = Number(config.schemaVersion) >= 149;
  let paid = mayBePaid && !!(existing || kept?.request)?.already_paid;
  /** Not asked when it's bought already: how soon it's needed, and a link or part number (a shop has neither). */
  const NOT_WHEN_PAID = ['priority', 'needed_by'];
  const LOOSE_WHEN_PAID = ['product_link', 'part_number'];
  const mustHave = (f) => !!f.required && !(paid && LOOSE_WHEN_PAID.includes(f.key));

  const rFields = shown(requestFields(config));
  const iFields = shown(itemFields(config)).map((f) => ({
    ...f,
    placeholder: f.help || ITEM_PLACEHOLDERS[f.key] || '',
  }));

  // Default values (Admin → Form fields) pre-fill new requests and new item rows.
  const withDefaults = (record, fields) => {
    for (const f of fields) {
      if (f.default !== undefined && f.default !== '' && f.type !== 'section' && getValue(record, f) === '') setValue(record, f, f.default);
    }
    return record;
  };
  const req = existing
    ? { ...existing, data: { ...existing.data } }
    : withDefaults({ requester: auth.user.full_name, priority: config.defaultPriority, data: {} }, rFields);
  // Order again: the same answers, except who's asking, when it's needed and why (written fresh).
  const NOT_COPIED = new Set(['requester', 'needed_by', 'justification']);
  if (source) {
    for (const f of rFields) {
      if (f.type === 'section' || NOT_COPIED.has(f.key)) continue;
      const v = getValue(source, f);
      if (v !== null && v !== undefined && v !== '') setValue(req, f, v);
    }
  }
  if (forItem && !kept) {
    for (const f of rFields) {
      const v = ['title', 'subsystem', 'needed_by', 'justification'].includes(f.key) ? forItem[f.key] : '';
      if (f.key === 'subsystem' && f.type === 'select') { const has = fieldOptions(f, config).find((o) => String(o).trim().toLowerCase() === v.trim().toLowerCase()); if (v && has) setValue(req, f, has); }
      else if (v) setValue(req, f, v);
    }
  }
  // A new one starts with your subsystem, when you are in exactly one and the list has it
  const subsystemField = rFields.find((f) => f.key === 'subsystem');
  if (!existing && !source && !kept && subsystemField && !getValue(req, subsystemField)) {
    const mine = (await api.myOnlySubsystem(auth.user.id).catch((err) => (console.error(err), ''))).trim().toLowerCase();
    const yours = mine && fieldOptions(subsystemField, config).find((o) => String(o).trim().toLowerCase() === mine) || '';
    if (yours) setValue(req, subsystemField, yours);
  }
  if (kept) Object.assign(req, kept.request, { data: { ...req.data, ...kept.request.data } });
  /** A copied item: its answers only (not its id or which request it belonged to). */
  const copyItem = (i) => {
    const item = { data: {} };
    for (const f of iFields) if (f.type !== 'section') setValue(item, f, getValue(i, f) ?? '');
    return item;
  };
  const shared = new Set(); // keys of item fields filled in once for every item (below)
  // New rows start with the defaults, and with any "same for every item" values.
  const blankItem = () => {
    const item = withDefaults({ data: {} }, iFields);
    for (const f of iFields) if (shared.has(f.key)) setValue(item, f, getValue(items[0], f));
    return item;
  };
  const items = existing?.items.length
    ? existing.items.map((i) => ({ ...i, data: { ...i.data } }))
    : source?.items.length
      ? source.items.map(copyItem)
      : kept
        ? kept.items.map((i) => ({ ...i, data: { ...i.data } }))
        : forItem?.items.length
          ? forItem.items.map((part) => { const item = withDefaults({ data: {} }, iFields); for (const f of iFields) if (part[f.key]) setValue(item, f, part[f.key]); return item; })
          : [blankItem()];

  // One vendor per request (Settings, on by default): the vendor is entered once,
  // above the items, instead of in every row. The database enforces the same rule.
  const vendorField = iFields.find((f) => f.key === 'vendor');
  const oneVendor = config.oneVendorPerRequest !== false && !!vendorField;
  // Shipping for the whole order (Settings, on by default): one box under the
  // items instead of a column. Saved on the first item, so totals add up the same.
  const shipField = iFields.find((f) => f.key === 'shipping_cost');
  const oneShipping = shippingPerRequest(config) && !!shipField;
  const shipNumbers = items.map((i) => i.shipping_cost).filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
  let orderShipping = shipNumbers.length ? String(round2(shipNumbers.reduce((s, v) => s + (Number(v) || 0), 0))) : '';
  const inTable = (f) => !(oneVendor && f === vendorField) && !(oneShipping && f === shipField);
  // "Same for every item": any required item field (plus the link, e.g. one
  // shared Digi-Key / McMaster cart) can be filled in once instead of per row.
  // Every item keeps a copy of the value, so totals, rules and saving work as usual.
  const sharable = iFields.filter(
    (f) => f.type !== 'section' && f.key !== 'item_name' && inTable(f) && (f.required || f.key === 'product_link')
  );
  const sameEverywhere = (f) => {
    const values = items.map((i) => String(getValue(i, f) ?? '').trim());
    return items.length > 1 && values[0] !== '' && values.every((v) => v === values[0]);
  };
  for (const f of sharable.filter(sameEverywhere)) shared.add(f.key); // reopening a draft keeps them
  const tableFields = () => iFields.filter((f) => inTable(f) && !shared.has(f.key));
  const fillAll = (f, value) => items.forEach((i) => setValue(i, f, value));
  const existingVendors = [...new Set(items.map((i) => (i.vendor || '').trim()).filter(Boolean))];
  const vendorBox = oneVendor
    ? `<div class="field vendor-field">
        <label for="f-vendor">${esc(vendorField.label)}${vendorField.required ? ' <span class="req">*</span>' : ''}</label>
        <div class="os-tile-in"><input id="f-vendor" type="text" value="${esc(existingVendors[0] || '')}" placeholder="e.g. McMaster-Carr" autocomplete="off"></div>
        <div class="hint" id="vendor-from-link" role="status"></div>
        <div class="hint vendor-time" id="vendor-hint" aria-live="polite"${paid ? ' hidden' : ''}></div>
        <div class="hint hint-warn" id="two-vendors" aria-live="polite" hidden>Every item in this request comes from one ${esc(vendorField.label.toLowerCase())}. Buying from another one too? Submit a separate request for it.</div>
        ${existingVendors.length > 1 ? `<div class="alert alert-warning small">This request has items from ${existingVendors.map(esc).join(', ')}. Keep one ${esc(vendorField.label.toLowerCase())} here and move the other items into a new request.</div>` : ''}
      </div>`
    : '';

  const latest = existing?.latest_approval;
  const canAnswer = latest?.decision === 'request_changes' && existing.created_by === auth.user.id && Number(config.schemaVersion) >= 179;   // on its page
  const changesNote =
    existing?.status === 'Changes Requested' && latest
      ? `<div class="alert alert-warning"><strong>Changes requested by ${esc(latest.approver)}:</strong> ${esc(latest.comment)}${canAnswer
        ? `<br>Nothing to change? <a href="#/requests/${esc(existing.request_number)}">Answer and send it again</a>` : ''}</div>`
      : '';

  const copiedOn = source && (source.order?.order_date ? `ordered ${fmtDate(source.order.order_date)}` : `requested ${fmtDate(source.created_at)}`);
  const copyNote = source
    ? `<div class="alert alert-info">Copied from <a href="#/requests/${esc(source.request_number)}">${esc(source.request_number)}</a>
        (${esc(source.title || 'untitled')}, ${copiedOn}). <strong>Check prices and quantities before submitting</strong>, and add when you need it and why.</div>`
    : '';

  const itemUrl = forItem ? appUrl(`projects/#/projects/item/${encodeURIComponent(forItem.item.key)}`) : '';
  const star = (f) => (mustHave(f) ? ' <span class="req">*</span>' : '');
  const span = (f) => (f.type === 'textarea' ? 'span-full' : f.key === 'title' ? 'span-2' : '');

  const subtitle = () => (paid ? 'Say what you bought. Once it’s approved, the Treasurer gets the department to pay you back. The department takes a while.'
    : introText('new'));
  // It's rare, so it isn't a question at the top: one quiet line under the details turns the form into the paid-back one, and back.
  const paidNote = `<div class="alert alert-info paid-note" data-paid-note${paid ? '' : ' hidden'}><span id="paid-note">You’re asking to be paid back for something you already bought.</span>
      <button type="button" class="link-btn" data-paid="">Not a refund? Go back to a normal request</button></div>`;
  const askPaid = `<p class="ask-paid muted small span-full" data-ask-paid${paid ? ' hidden' : ''}>Already bought it yourself?
      <button type="button" class="link-btn" data-paid="1">Ask to be paid back</button></p>`;
  const paidOn = `<div class="field" data-wrap="paid_on" hidden><label for="f-paid_on">Paid on <span class="req">*</span></label>
      <input id="f-paid_on" type="date" aria-describedby="paid-note" max="${todayISO()}" value="${esc((existing || kept?.request)?.paid_on || '')}"></div>`;
  const dayField = rFields.find((f) => f.key === 'needed_by') || rFields.find((f) => f.key === 'subsystem') || rFields.find((f) => f.key === 'title');

  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1>${existing ? `Edit ${esc(existing.request_number)}` : 'New request'}</h1>
        ${forItem ? `<p class="rf-for" data-for-item>${kindTile('task', { size: 'sm', name: '' })} <span>For <a href="${esc(itemUrl)}">${esc(forItem.item.title)}</a></span>${
          forItem.more.length ? `<span class="muted small">Also short, from another supplier: ${forItem.more.map((p) => `<a href="#/new?item=${encodeURIComponent(forItem.item.key)}&amp;part=${encodeURIComponent(p.id)}">${esc(p.name)}</a>`).join(', ')}</span>` : ''}</p>` : ''}
        <p class="subtitle">${existing ? statusBadge(existing.status) : subtitle()}</p>
      </div>
      <div class="card-actions">${settingsButton('Form settings', [
        ['dropdowns', 'Choices in the lists', 'Subsystem, priority and the rest', 'dd-lists'], ['fields', 'Fields on this form', 'Add, rename, reorder, make required'],
        ['budget', 'Budget lines', 'Opens in Finances'], ['workflow', 'Approval rules', 'Who approves what']])}</div>
    </div>
    ${changesNote}${copyNote}
    <div id="form-errors"></div>

    ${kept ? `<div class="alert alert-info" data-kept>${kept.token ? `Here's the request you sent ${esc(fmtDateTime(kept.at))}, when no answer came. It may be saved already; sending it again still makes only one.`
      : `Here's the request you started ${esc(fmtDateTime(kept.at))}. It's only on this device until you save or submit it.`} <button type="button" class="link-btn" data-start-over>Start over</button></div>` : ''}
    <div class="rf-wrap"><form id="request-form" class="rf" novalidate><div class="rf-main">
      ${mayBePaid ? paidNote : ''}
      <section class="card">
        <h2 id="details-head" tabindex="-1">Request details</h2>
        <div class="form-grid">
          ${rFields
            .map((f) =>
              f.type === 'section'
                ? `<div class="form-section span-full" data-wrap="${esc(f.key)}">
                    <h3>${esc(f.label)}</h3>${f.help ? `<p class="muted small">${esc(f.help)}</p>` : ''}
                  </div>`
                : `<div class="field ${span(f)}" data-wrap="${esc(f.key)}">
                    <label for="f-${esc(f.key)}">${esc(f.label)}${star(f)}</label>
                    ${renderInput({ ...f, placeholder: f.type === 'textarea' ? f.help : '' }, getValue(req, f), config, `id="f-${esc(f.key)}" data-rfield="${esc(f.key)}"${f.type === 'textarea' ? ' data-pictures="text"' : ''}`)}
                    ${f.help && f.type !== 'textarea' ? `<div class="hint">${esc(f.help)}</div>` : ''}
                  </div>${mayBePaid && f === dayField ? paidOn : ''}`
            )
            .join('')}
          ${mayBePaid ? '<div class="field span-full" data-wrap="paid_file" hidden></div><input type="file" hidden data-paid-file accept=".pdf,image/png,image/jpeg,image/webp,image/gif" aria-label="A photo of the receipt">' : ''}
          ${mayBePaid ? askPaid : ''}
        </div>
      </section>

      <section class="card">
        <h2>Items</h2>
        ${vendorBox}
        ${sharable.length ? '<div id="shared-box" class="shared-fields"></div>' : ''}
        <div id="import-note"></div>
        <div id="compact-bar" class="compact-bar" hidden></div>
        <div class="table-wrap flat">
          <table class="table items-table stack-form is-stacked">
            <thead id="items-head"></thead>
            <tbody id="items-body"></tbody>
            <tfoot>
              ${
                oneShipping
                  ? `<tr class="shipping-row">
                      <td id="ship-label" class="num"><label for="f-shipping"><strong>${esc(shipField.label)}${star(shipField)}</strong>
                        <span class="muted small">for the whole order, as the vendor charges it</span></label></td>
                      <td class="num ship-input"><input id="f-shipping" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(orderShipping)}" placeholder="0.00"></td>
                      <td></td>
                    </tr>`
                  : ''
              }
              <tr>
                <td id="total-label" class="num"><strong>Request total</strong> <span class="muted small">(incl. shipping)</span></td>
                <td class="num"><strong id="grand-total">$0.00</strong></td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div class="budget-note" id="budget-heads" role="status" hidden></div>
        <div class="add-row">
          <button type="button" class="btn btn-sm" data-action="add-item">+ Add another item</button>
          <button type="button" class="btn btn-sm" data-action="import-items">Import items from Excel…</button>
        </div>
      </section>

      <div class="form-actions">
        <a class="btn btn-ghost" href="${existing || source ? `#/requests/${esc((existing || source).request_number)}` : esc(itemUrl) || '#/requests'}">Cancel</a>
        <button type="submit" class="btn" data-submit="draft">Save Draft</button>
      </div></div>
      <aside class="rf-side" aria-label="Your request so far"><div class="rf-sum" data-side></div>
        <button type="submit" class="btn btn-primary" data-submit="submit">Submit Request</button></aside>
    </form></div>`;

  const form = el.querySelector('#request-form');
  const tbody = el.querySelector('#items-body');
  const grandTotal = el.querySelector('#grand-total');
  const errorsEl = el.querySelector('#form-errors');
  let sideReady = false;   // the card beside the form can be drawn (drawSide)

  // ---- "Show only when…" conditions (the database applies the same rules) ----
  const answerFields = rFields.filter((f) => f.type !== 'section');
  /** The request as currently typed (built-in at the top level, custom in data). */
  const currentRequest = () => {
    const r = { data: {} };
    for (const f of answerFields) setValue(r, f, form.querySelector(`[data-rfield="${f.key}"]`)?.value ?? '');
    if (mayBePaid) Object.assign(r, { already_paid: paid, paid_on: paid ? form.querySelector('#f-paid_on').value : '' });
    return r;
  };
  /** Item as the conditions see it: the single vendor box counts as each item's vendor. */
  const itemForRules = (item) => (oneVendor ? { ...item, vendor: form.querySelector('#f-vendor').value } : item);

  const applyConditions = () => {
    const r = currentRequest();
    for (const f of rFields) {
      if (!f.showIf) continue;
      const wrap = form.querySelector(`[data-wrap="${f.key}"]`);
      if (wrap) wrap.hidden = !isVisible(f, r);
    }
    drawPaid();
    if (sideReady) drawSide();
    tbody.querySelectorAll('tr[data-index]:not(.item-summary)').forEach((tr) => {
      const item = itemForRules(items[Number(tr.dataset.index)]);
      for (const f of tableFields()) {
        if (!f.showIf) continue;
        const td = tr.querySelector(`td.k-${f.key}`);
        const on = isVisible(f, r, item);
        td.classList.toggle('cond-off', !on); // keeps the table's columns lined up
        td.querySelector('input, select, textarea').disabled = !on;
      }
    });
  };
  /**
   * Draw a part again only when it says something else. Leaving a box reports its change in the middle of the next click: what is
   * drawn anew then is gone from under the mouse, and the click (or the cursor) with it.
   */
  const drawn = new WeakMap();
  const put = (box, html) => {
    if (drawn.get(box) === html) return;
    box.innerHTML = html;
    drawn.set(box, html);
  };
  // ---- 149: bought already, to be paid back ----
  const drawPaid = () => {
    if (!mayBePaid) return;
    form.querySelector('[data-paid-note]').hidden = !paid;
    form.querySelector('[data-ask-paid]').hidden = paid;
    for (const key of NOT_WHEN_PAID) {
      const f = rFields.find((x) => x.key === key);
      const wrap = form.querySelector(`[data-wrap="${key}"]`);
      if (wrap) wrap.hidden = paid || !isVisible(f, currentRequest());
    }
    form.querySelector('[data-wrap="paid_on"]').hidden = !paid;
    form.querySelector('[data-wrap="paid_file"]').hidden = !paid;
    const wrap = form.querySelector('[data-wrap="paid_file"]');
    const has = paidFile?.name || receiptOn;
    put(wrap, `<label id="paid-file-label">Picture of the receipt${needsReceipt ? ' <span class="req">*</span>' : ''}</label>
      <div class="paid-file">${has ? `<span>📎 <strong>${esc(has)}</strong></span>` : ''}
        <button type="button" class="${has ? 'link-btn' : 'btn btn-sm'}" data-pick-file aria-describedby="paid-file-label">${has ? 'Change it' : '📎 Add the receipt'}</button>
        ${paidFile ? '<button type="button" class="link-btn" data-no-file>Take it off</button>' : ''}
        ${has ? '' : '<span class="muted small">A photo, a screenshot or a PDF.</span>'}</div>`);
    if (!existing) put(el.querySelector('.subtitle'), subtitle());
  };
  // 156: it can't be submitted without one, and a draft can
  const needsReceipt = Number(config.schemaVersion) >= 156;
  const NO_RECEIPT = 'A picture of the receipt is required.';
  let paidFile = null;   // added to the request once it's saved
  let receiptOn = '';    // the name of the one that's on it already
  if (mayBePaid && existing) {
    api.listAttachments('request', existing.id).then((files) => {
      const a = (files || []).find((x) => x.path && (/^image\/|^application\/pdf$/.test(x.mime) || /\.(pdf|png|jpe?g|webp|gif)$/i.test(x.file_name)));
      if (a) (receiptOn = a.file_name || 'The receipt', drawPaid());
    }).catch(console.error);   // submitting still checks
  }
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-paid], [data-pick-file], [data-no-file]');
    if (!b) return;
    if ('paid' in b.dataset) {
      if (paid === !!b.dataset.paid) return;
      paid = !!b.dataset.paid;
      dirty = true;
      applyConditions();
      drawShared();
      renderRows();
      // The button that was pressed is gone now: go on where the form changed, with the notice in view when both fit.
      const next = form.querySelector(paid ? '#f-paid_on' : '#details-head');
      if (paid) form.querySelector('[data-paid-note]').scrollIntoView({ block: 'nearest' });
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: 'nearest' });
      return;
    }
    if ('pickFile' in b.dataset) return form.querySelector('[data-paid-file]').click();
    paidFile = null;
    drawPaid();
  });
  form.querySelector('[data-paid-file]')?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return void showErrors(new Error('That file is over 10 MB. Pick a smaller one.'));
    paidFile = file;
    drawPaid();
  });
  form.addEventListener('input', applyConditions);
  form.addEventListener('change', applyConditions);

  // ---- 079: Budget line — picked from the budget's categories; it follows Subsystem until you pick one ----
  const budgetFrom = config.workflow?.budgets?.defaultFrom || '';
  const lineBox = form.querySelector('[data-rfield="budget_line"]');
  const lineBtn = form.querySelector('[data-budget-pick]');
  const setBudget = (v) => {
    lineBox.value = v;
    lineBtn.innerHTML = v ? esc(budgetPath(config, v)) : '<span class="muted">Pick a budget line…</span>';
    lineBox.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const fromValue = () => (budgetFrom ? form.querySelector(`[data-rfield="${budgetFrom}"]`)?.value || '' : '');
  const isCategory = (v) => budgetChoices(config).some((c) => c.value.toLowerCase() === String(v).trim().toLowerCase());
  let budgetFollows = !!lineBox && (!lineBox.value || lineBox.value.toLowerCase() === fromValue().toLowerCase());
  if (lineBox && budgetFollows && !lineBox.value && isCategory(fromValue())) setBudget(budgetChoices(config).find((c) => c.value.toLowerCase() === fromValue().toLowerCase()).value);
  if (lineBox && budgetFrom) {
    form.querySelector(`[data-rfield="${budgetFrom}"]`)?.addEventListener('change', () => {
      if (!budgetFollows) return;
      const v = fromValue();
      setBudget(isCategory(v) ? budgetChoices(config).find((c) => c.value.toLowerCase() === v.toLowerCase()).value : '');
    });
  }
  lineBtn?.addEventListener('click', async () => {
    const options = budgetChoices(config).map((c) => ({ value: c.value, label: c.label }));
    const v = await openPicker(lineBtn, { label: 'Budget line', options, value: lineBox.value, search: true, placeholder: 'Type a category', width: 340 });
    if (v === undefined) return;
    budgetFollows = false;
    setBudget(v);
    lineBtn.focus();
  });

  // "New request for Mechanical" on a budget category's page (#/new?budget=Mechanical): that category, already picked
  const forBudget = ctx.params?.query?.get('budget') || '';
  const forChoice = forBudget && budgetChoices(config).find((c) => c.value.toLowerCase() === forBudget.toLowerCase());
  if (forChoice && lineBox) {
    budgetFollows = false;
    setBudget(forChoice.value);
  } else if (forBudget && !lineBox) {
    // budgets that follow another dropdown (Subsystem): the same choice there
    for (const key of [config.workflow?.budgets?.field, budgetFrom].filter(Boolean)) {
      const field = form.querySelector(`select[data-rfield="${CSS.escape(key)}"]`);
      const option = field && [...field.options].find((o) => o.value.toLowerCase() === forBudget.toLowerCase());
      if (option) field.value = option.value;
    }
  }

  const requestTotal = () => {
    // Request total = items (quantity × unit price) + shipping.
    const shipping = oneShipping ? Number(orderShipping) || 0 : items.reduce((s, i) => s + (Number(i.shipping_cost) || 0), 0);
    return round2(items.reduce((s, i) => s + itemTotal(i), 0) + shipping);
  };
  const drawTotal = () => {
    grandTotal.textContent = totalSoFar(requestTotal(), items);
    drawSide();
  };
  form.addEventListener('input', drawTotal); // naming an item can add a missing price
  const updateTotals = () => {
    drawTotal();
    updateBudget();
  };

  // ---- Beside the form: the total as it grows, who decides about it and who buys it. One line at the bottom on phones and for long lists ----
  let who;   // the team's names, once they're read
  team().then((t) => ((who = t), form.isConnected && drawSide()));
  const sideBox = el.querySelector('[data-side]');
  function drawSide() {
    const r = currentRequest();
    const total = requestTotal();
    const vendors = [...new Set((oneVendor ? [form.querySelector('#f-vendor').value] : items.map((i) => i.vendor)).map((v) => String(v || '').trim()).filter(Boolean))];
    const plan = planFor(config, r, total, who);
    const a = plan.approval_plan.type === 'auto' ? null : approver(plan, who);
    const missing = totalSoFar(total, items).match(/\d+ prices? missing$/)?.[0] || '';
    const line = (mark, words) => `<li>${mark}<span>${words}</span></li>`;
    const mark = (name) => `<span class="rf-mark">${icon(name, 14)}</span>`;
    const many = plan.approval_plan.needAll && plan.approval_plan.people.length > 1;
    const html = `<div class="rf-from">${vendorTile(vendors[0])}<span><strong title="${esc(vendors.join(', '))}">${esc(vendors.join(', ') || 'No vendor yet')}</strong><span class="muted small">${items.length} item${items.length === 1 ? '' : 's'}</span></span></div>
      <div class="rf-total"><span class="muted small">Total so far</span><strong class="mono" data-side-total>${fmtMoney(total)}</strong>${missing ? `<span class="muted small">${esc(missing)}</span>` : ''}</div>
      ${!paid && r.needed_by ? `<div class="rf-date">${dateChip(r.needed_by, { what: 'Needed by' })} <span class="muted small">needed</span></div>` : ''}
      <ul class="rf-who">${a ? line(a.name ? face(a.name, { alone: false }) : mark('shield'), `<strong>${esc(a.name || a.role)}</strong> approve${many ? '' : 's'} it`) : line(mark('check'), 'It’s approved by itself')}
        ${paid ? line(who?.buyer ? face(who.buyer, { alone: false }) : mark('finances'), `<strong>${esc(who?.buyer || 'The Treasurer')}</strong> gets the department to pay you back. That takes a while.`) : `${line(who?.buyer ? face(who.buyer, { alone: false }) : mark('cart'), `<strong>${esc(who?.buyer || 'The Treasurer')}</strong> buys it`)}${line(mark('orders'), 'You hear when it’s here')}`}</ul>`;
    if (sideBox.dataset.now !== html) sideBox.innerHTML = sideBox.dataset.now = html;
    form.classList.toggle('is-folded', items.length > COMPACT_AT);
  }
  sideReady = true;
  const twoVendors = (v) => /[;/]|,(?!\s*(inc|llc|ltd|co|gmbh)\b)|\s(and|plus|\+)\s/i.test(v);
  const drawTwoVendors = () => { const x = form.querySelector('#two-vendors'); if (x) x.hidden = !twoVendors(form.querySelector('#f-vendor').value.trim()); };
  form.addEventListener('input', drawTwoVendors);
  form.addEventListener('change', drawSide);

  // ---- When this request goes over its budget (Finances → Budget), for people who may see Finances ----
  const budgetBox = el.querySelector('#budget-heads');
  let budgets = null; // loaded the first time it matters
  const loadBudgets = () =>
    (budgets ||= api.budgetUse(existing?.id).catch((err) => (console.error(err), (budgets = null))));   // tried again at the next change
  function updateBudget() {
    if (!seesBudgets() || !hasBudgets(config)) return;
    const unknown = () => {
      budgetBox.hidden = !requestTotal();
      budgetBox.className = 'budget-note is-near';
      budgetBox.textContent = "Couldn't check the budget. You can still submit; the approver sees where it stands.";
    };
    const block = workflowSettings(config).budgets.block;
    const andNow = `You can still submit it; ${block ? 'the approver has to give a reason to approve it.' : 'the approver sees the same warning.'}`;
    loadBudgets().then((summary) => {
      if (!summary) return unknown();
      const b = budgetFor(config, currentRequest(), summary);
      const total = requestTotal();
      const after = b ? b.used + b.pending + total : 0;
      budgetBox.hidden = !b || !(total > 0) || after <= b.amount;
      if (budgetBox.hidden) return;
      budgetBox.className = 'budget-box';
      budgetBox.innerHTML = budgetBar(b, total, { waiting: b.pending, moreHtml: `<p>${andNow}</p>` });
    });
  }
  form.addEventListener('change', (e) => e.target.matches?.('[data-rfield]') && updateBudget());

  // ---- "Needed by" in the past: say so (old requests can keep their date) ----
  const neededBy = form.querySelector('#f-needed_by');
  if (neededBy) {
    const note = document.createElement('div');
    note.className = 'hint hint-warn';
    note.hidden = true;
    neededBy.after(note);
    const check = () => {
      const past = neededBy.value && neededBy.value < todayISO();
      note.hidden = !past;
      note.textContent = past ? `That date (${fmtDate(neededBy.value)}) has already passed. Is it right?` : '';
    };
    neededBy.addEventListener('change', check);
    neededBy.addEventListener('input', check);
  }

  // ---- 112: "12 on the shelf in Cabinet A", "SG27-041 has this too" and how long the vendor takes ----
  // Asked for every item at once, just after a box is left. Only ever extra: if it can't be asked, nothing is said.
  const HINT_FIELDS = ['item_name', 'part_number', 'product_link', 'vendor'];
  const vendorInput = form.querySelector('#f-vendor');
  const vendorTime = form.querySelector('#vendor-hint');
  const vendorName = () => (vendorInput?.value || '').trim();
  const asHint = (item) => hintItem(item, oneVendor ? vendorName() : item.vendor);
  let hints = new Map(); // what an item says → its line, so a changed item loses its line at once
  let usual = null;      // { vendor, days, orders }
  let asked = '';
  let hintTimer = 0;
  const hintFor = (item) => hintLine(hints.get(hintKey(asHint(item))));
  const drawHints = () => {
    tbody.querySelectorAll('tr[data-index]').forEach((tr) => {
      const box = tr.querySelector('[data-hint]');
      const html = hintFor(items[Number(tr.dataset.index)]);
      if (box.dataset.now !== html) box.innerHTML = box.dataset.now = html;
    });
    if (!vendorTime) return;
    const said = !paid && usual && usual.vendor === vendorName() ? vendorHint(usual, neededBy?.value) : null;
    vendorTime.hidden = paid;   // else its line stays, also while it's empty: nothing moves when the words come
    vendorTime.classList.toggle('hint-warn', !!said?.late);
    if (vendorTime.textContent !== (said?.text || '')) vendorTime.textContent = said?.text || '';
  };
  function checkHints() {
    clearTimeout(hintTimer);
    hintTimer = setTimeout(async () => {
      if (!form.isConnected) return;
      const list = items.map(asHint);
      const vendor = vendorName();
      const now = JSON.stringify([list, vendor]);
      if (now === asked) return;
      asked = now;
      const got = await askHints(config, list, vendor, existing?.id);
      if (now !== asked) return; // something newer was asked
      if (!got) return void (asked = ''); // asked again at the next change
      hints = new Map(got.lines.map((l) => [hintKey(list[l.n]), l]));
      usual = got.vendor && { ...got.vendor, vendor };
      drawHints();
    }, 300);
  }
  form.addEventListener('change', (e) => {
    if (e.target === neededBy) drawHints();
    else if (e.target === vendorInput || HINT_FIELDS.includes(e.target.dataset?.ifield || e.target.dataset?.shared)) checkHints();
  });
  vendorInput?.addEventListener('input', drawHints);

  // ---- A pasted link to a shop we know fills in an empty vendor, once; what somebody typed always stays ----
  const fromLink = form.querySelector('#vendor-from-link');
  const setVendor = (name, said = '') => {
    vendorInput.value = name;
    vendorInput.dispatchEvent(new Event('input', { bubbles: true }));   // (this also takes away the line of the last one)
    vendorInput.dispatchEvent(new Event('change', { bubbles: true }));
    if (!name) return;
    vendorInput.insertAdjacentHTML('beforebegin', vendorTile(name, { size: 'sm', name: '' }));
    fromLink.innerHTML = said;
  };
  let mayFill = !!vendorInput;
  form.addEventListener('input', async (e) => {
    if (e.target === vendorInput) {
      vendorInput.parentElement.querySelector('.os-tile')?.remove();
      fromLink.textContent = '';
    }
    const link = e.target.dataset?.ifield || e.target.dataset?.shared;
    if (link !== 'product_link' || !mayFill || vendorName()) return;
    await logosReady();
    const shop = shopOf(e.target.value);
    if (!shop || vendorName()) return;
    mayFill = false;
    setVendor(shop, 'Filled in from your link. <button type="button" class="link-btn" data-not-that-vendor>Undo</button>');
  });
  fromLink?.addEventListener('click', (e) => {
    if (!e.target.closest('[data-not-that-vendor]')) return;
    setVendor('');
    vendorInput.focus();
  });

  // ---- Long lists: one line per item until it's opened ----
  let compact = items.length > COMPACT_AT;
  let open = new Set(); // items shown in full while compact
  const missing = (item) => {
    const r = currentRequest();
    return tableFields().filter(
      (f) => mustHave(f) && f.type !== 'section' && isVisible(f, r, itemForRules(item)) && String(getValue(item, f) ?? '').trim() === ''
    );
  };
  const summaryRow = (item, idx, colspan) => {
    const need = missing(item);
    const bits = [
      String(item.quantity ?? '') !== '' && String(item.unit_price ?? '') !== '' ? `${esc(item.quantity)} × ${fmtPrice(Number(item.unit_price) || 0)}` : '',
      ...tableFields().filter((f) => ['part_number', 'vendor'].includes(f.key) && item[f.key]).map((f) => esc(item[f.key])),
    ].filter(Boolean);
    return `<tr data-index="${idx}" class="item-summary ${need.length ? 'needs-more' : ''}">
      <td class="w-idx muted">${idx + 1}</td>
      <td class="item-summary-cell" colspan="${colspan}"><button type="button" class="item-summary-btn" data-action="expand-item">
        <span class="item-summary-name">${esc(item.item_name || '(no name)')}</span>
        <span class="muted small">${bits.join(' · ')}</span>
        ${need.length ? `<span class="item-needs small">Needs ${esc(need.map((f) => f.label.toLowerCase()).join(', '))}</span>` : ''}
      </button><div class="item-hint" data-hint>${hintFor(item)}</div></td>
      <td class="num w-total" data-role="row-total">${fmtMoney(itemTotal(item))}</td>
      <td class="w-remove"><button type="button" class="icon-btn" data-action="remove-item" title="Remove item" aria-label="Remove item ${idx + 1}" ${items.length === 1 ? 'disabled' : ''}>&times;</button></td>
    </tr>`;
  };
  const drawCompactBar = () => {
    const bar = el.querySelector('#compact-bar');
    bar.hidden = items.length <= COMPACT_AT && !compact;
    if (bar.hidden) return;
    const need = items.filter((i) => missing(i).length).length;
    bar.innerHTML = `<span class="small"><strong>${items.length} items</strong>${need ? ` · <span class="item-needs">${need} still need details</span>` : ' · all filled in'}</span>
      ${compact && need ? '<button type="button" class="btn btn-sm" data-action="next-missing">Open the next one that needs details</button>' : ''}
      <button type="button" class="btn btn-sm btn-ghost" data-action="toggle-compact">${compact ? 'Show every item in full' : 'Show as a compact list'}</button>`;
  };

  const renderRows = () => {
    const cols = tableFields();
    el.querySelector('#items-head').innerHTML = `<tr>
      <th class="w-idx">#</th>
      ${cols.map((f) => `<th class="w-${esc(f.type)} k-${esc(f.key)}">${esc(f.label)}${star(f)}</th>`).join('')}
      <th class="num w-total">Total</th>
      <th class="w-remove"><span class="sr-only">Remove</span></th>
    </tr>`;
    el.querySelector('#total-label').colSpan = cols.length + 1;
    if (oneShipping) el.querySelector('#ship-label').colSpan = cols.length + 1;
    tbody.innerHTML = items
      .map((item, idx) => (compact && !open.has(idx) ? summaryRow(item, idx, cols.length) : fullRow(item, idx, cols)))
      .join('');
    updateTotals();
    applyConditions();
    checkHints();
    fitBoxes(tbody.querySelectorAll('textarea.grow'));
    drawCompactBar();
  };
  const fullRow = (item, idx, cols) => `
        <tr data-index="${idx}" ${compact ? 'class="item-open"' : ''}>
          <td class="w-idx muted"><span class="only-mobile">Item </span>${idx + 1}</td>
          ${cols
            .map(
              (f) => `<td class="w-${esc(f.type)} k-${esc(f.key)}" data-label="${esc(f.label)}${mustHave(f) ? ' *' : ''}">${itemInput(
                f,
                getValue(item, f),
                config,
                `data-ifield="${esc(f.key)}" aria-label="${esc(f.label)} (item ${idx + 1})"`
              )}</td>`
            )
            .join('')}
          <td class="item-hint" data-hint aria-live="polite">${hintFor(item)}</td>
          <td class="num w-total" data-label="Item total" data-role="row-total">${fmtMoney(itemTotal(item))}</td>
          <td class="w-remove">
            <button type="button" class="icon-btn" data-action="remove-item" title="Remove item" aria-label="Remove item ${idx + 1}"
              ${items.length === 1 ? 'disabled' : ''}>&times;</button>
            ${compact ? '<button type="button" class="btn btn-sm btn-ghost item-done" data-action="collapse-item" title="Back to one line">Done</button>' : ''}
          </td>
        </tr>`;

  const onItemInput = (e) => {
    const key = e.target.dataset.ifield;
    if (!key) return;
    if (e.target.matches('textarea.grow')) {
      // One line of text (a pasted line break becomes a space); the box just wraps it.
      if (/\n/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*\n+\s*/g, ' ');
      fitBox(e.target);
    }
    const row = e.target.closest('tr');
    const item = items[Number(row.dataset.index)];
    setValue(item, iFields.find((f) => f.key === key), e.target.value);
    if (HINT_FIELDS.includes(key)) drawHints();
    if (key === 'quantity' || key === 'unit_price') row.querySelector('[data-role="row-total"]').textContent = fmtMoney(itemTotal(item));
    if (key === 'quantity' || key === 'unit_price' || key === 'shipping_cost') updateTotals();
  };
  tbody.addEventListener('input', onItemInput);
  // A wider or narrower window wraps the text differently.
  const refit = () => (el.isConnected ? fitBoxes(tbody.querySelectorAll('textarea.grow')) : window.removeEventListener('resize', refit));
  window.addEventListener('resize', refit);
  tbody.addEventListener('change', onItemInput); // selects

  el.querySelector('#f-shipping')?.addEventListener('input', (e) => {
    orderShipping = e.target.value;
    updateTotals();
  });

  // ---- "Same for every item" ----
  const sharedBox = el.querySelector('#shared-box');
  const drawShared = () => {
    if (!sharedBox) return;
    const on = sharable.filter((f) => shared.has(f.key));
    sharedBox.innerHTML = `
      <div class="shared-toggles">
        <span class="small"><strong>Same for every item:</strong></span>
        ${sharable
          .map((f) => `<label class="role-chip ${shared.has(f.key) ? 'on' : ''}"><input type="checkbox" data-share="${esc(f.key)}" ${shared.has(f.key) ? 'checked' : ''}>${esc(f.label)}</label>`)
          .join('')}
      </div>
      ${
        on.length
          ? `<div class="form-grid shared-inputs">${on
              .map(
                (f) => `<div class="field w-${esc(f.type)}">
                  <label for="s-${esc(f.key)}">${esc(f.label)}${star(f)} <span class="muted small">(every item)</span></label>
                  ${renderInput({ ...f, placeholder: f.key === 'product_link' ? 'e.g. a shared Digi-Key or McMaster-Carr cart link' : f.placeholder }, getValue(items[0], f), config, `id="s-${esc(f.key)}" data-shared="${esc(f.key)}"`)}
                </div>`
              )
              .join('')}</div>`
          : ''
      }
      ${on.length ? '<p class="hint">Every item still needs its own row below.</p>' : ''}`;
  };
  sharedBox?.addEventListener('change', (e) => {
    const key = e.target.dataset.share;
    if (!key) return;
    const f = iFields.find((x) => x.key === key);
    if (e.target.checked) {
      // Start from the first value already typed in a row.
      shared.add(key);
      fillAll(f, items.map((i) => getValue(i, f)).find((v) => String(v ?? '').trim() !== '') ?? '');
    } else {
      shared.delete(key); // every row keeps the shared value, ready to edit
    }
    drawShared();
    renderRows();
    if (e.target.checked) sharedBox.querySelector(`#s-${CSS.escape(key)}`)?.focus();
  });
  let last = '';   // what the rows have already: a typed box says it again ("change") when it's left, in the middle of a click on a row
  const onSharedInput = (e) => {
    const key = e.target.dataset.shared;
    if (!key) return;
    const now = `${key}=${e.target.value}`;
    if (e.type === 'change' && now === last) return;
    last = now;
    fillAll(iFields.find((x) => x.key === key), e.target.value);
    if (['quantity', 'unit_price', 'shipping_cost'].includes(key)) renderRows(); // row totals (focus stays up here)
  };
  sharedBox?.addEventListener('input', onSharedInput);
  sharedBox?.addEventListener('change', onSharedInput); // selects

  /** A new row starts at the box shown first (on phones the order on screen isn't the order in the page). */
  const focusRow = (row) => {
    const boxes = [...(row?.querySelectorAll('input, select, textarea') || [])].filter((x) => !x.disabled && x.offsetParent !== null);
    const at = new Map(boxes.map((x) => [x, x.getBoundingClientRect()]));
    boxes.sort((a, z) => at.get(a).top - at.get(z).top || at.get(a).left - at.get(z).left)[0]?.focus();
  };
  el.addEventListener('click', (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'add-item') {
      items.push(blankItem());
      dirty = true;
      renderRows();
      focusRow(tbody.lastElementChild);
    } else if (action === 'remove-item' && items.length > 1) {
      const gone = Number(e.target.closest('tr').dataset.index);
      items.splice(gone, 1);
      open = new Set([...open].filter((i) => i !== gone).map((i) => (i > gone ? i - 1 : i)));
      dirty = true;
      renderRows();
    } else if (action === 'expand-item' || action === 'collapse-item') {
      const idx = Number(e.target.closest('tr').dataset.index);
      if (action === 'expand-item') open.add(idx);
      else open.delete(idx);
      renderRows();
      const row = tbody.querySelector(`tr[data-index="${idx}"]`);
      if (action === 'expand-item') row?.querySelector('input, select, textarea')?.focus();
      else row?.querySelector('.item-summary-btn')?.focus();
    } else if (action === 'next-missing') {
      const idx = items.findIndex((i, n) => !open.has(n) && missing(i).length);
      if (idx < 0) return;
      open.add(idx);
      renderRows();
      const row = tbody.querySelector(`tr[data-index="${idx}"]`);
      row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const first = missing(items[idx])[0];
      (row?.querySelector(`[data-ifield="${first?.key}"]`) || row?.querySelector('input, select, textarea'))?.focus({ preventScroll: true });
    } else if (action === 'toggle-compact') {
      compact = !compact;
      open.clear();
      renderRows();
    } else if (action === 'import-items') {
      openItemImport({
        config,
        oneVendor,
        hasItems: items.some((i) => String(i.item_name ?? '').trim() || String(i.unit_price ?? '').trim()),
        currentVendor: oneVendor ? form.querySelector('#f-vendor').value : '',
        onImport: importItems,
      });
    } else if (action === 'drop-file') {
      pendingFile = null;
      drawImportNote();
    }
  });

  // ---- Importing a parts list (js/views/itemImportDialog.js) ----
  let pendingFile = null; // attached to the request once it's saved
  let importMessage = '';
  const drawImportNote = () => {
    el.querySelector('#import-note').innerHTML =
      importMessage || pendingFile
        ? `<div class="alert alert-info import-note">${importMessage}
          ${pendingFile ? `<div class="small">📎 <strong>${esc(pendingFile.name)}</strong> will be attached to this request when you save it.
            <button type="button" class="link-btn" data-action="drop-file">Don't attach it</button></div>` : ''}</div>`
        : '';
  };
  const attachTo = async (number, file, note = 'Imported parts list') => {
    const saved = await api.getRequest(number);
    await api.uploadAttachment('request', saved.id, file, note);
  };
  const drafted = new Map();   // the other vendors' drafts of an import that has to be tried again: vendor → the id of its request
  const importItems = async ({ items: incoming, mode, vendor, others, file }) => {
    // The other vendors' drafts first: if one can't be saved, the form is left as it was.
    const drafts = [];
    if (others.length) {
      const base = currentRequest();
      for (const g of others) {
        const request = { ...base, data: { ...base.data }, title: `${String(base.title || 'Parts').trim()} (${g.vendor})`.slice(0, 200) };
        const number = await api.saveRequest(null, {
          action: 'draft',
          clientToken: drafted.get(g.vendor) || drafted.set(g.vendor, crypto.randomUUID()).get(g.vendor),
          request,
          items: g.items.map((i) => ({ ...i, data: { ...i.data }, vendor: g.vendor })),
        });
        const draft = { number, vendor: g.vendor, noFile: false };
        drafts.push(draft);
        if (file) await attachTo(number, file).catch(() => (draft.noFile = true));
      }
    }
    drafted.clear();
    // Each row: the defaults and "same for every item" values, then what the list says.
    const rows = incoming.map((i) => {
      const item = blankItem();
      for (const f of iFields) {
        if (f.type === 'section') continue;
        const v = getValue(i, f);
        if (v !== '' && v !== null && v !== undefined) setValue(item, f, v);
      }
      return item;
    });
    for (const key of [...shared]) {
      const f = iFields.find((x) => x.key === key);
      if (incoming.some((i) => String(getValue(i, f) ?? '').trim())) shared.delete(key); // the list has its own values
    }
    const blankForm = !items.some((i) => String(i.item_name ?? '').trim() || String(i.unit_price ?? '').trim());
    if (rows.length && (mode === 'replace' || blankForm)) items.length = 0; // all saved as drafts: the form stays as it was
    items.push(...rows);
    let vendorNote = '';
    if (oneVendor && vendor && rows.length) {
      const box = form.querySelector('#f-vendor');
      if (!box.value.trim() || mode === 'replace' || blankForm) box.value = vendor;
      else if (box.value.trim().toLowerCase() !== vendor.toLowerCase()) {
        vendorNote = ` These items are from <strong>${esc(vendor)}</strong>, but this request's vendor is <strong>${esc(box.value.trim())}</strong>: change one of them.`;
      }
    }
    compact = items.length > COMPACT_AT;
    open.clear();
    dirty = true;
    if (file && rows.length) pendingFile = file;
    const need = items.filter((i) => missing(i).length).length;
    const one = rows.length === 1;
    importMessage = `${rows.length
      ? `Imported ${rows.length} item${one ? '' : 's'}${file ? ` from ${esc(file.name)}` : ''}.
        ${need ? `${need} ${need === 1 ? 'item still needs' : 'still need'} details${compact ? ' (marked below)' : ''}: fill ${need === 1 ? 'it' : 'them'} in before submitting.` : `Check ${one ? 'it' : 'them'} before submitting.`}`
      : 'Nothing was added to this request.'}${vendorNote}
      ${drafts.length ? `<div class="small">Saved as separate drafts, for you to finish: ${drafts
        .map((d) => `${esc(d.vendor)} → <a href="#/requests/${esc(d.number)}" target="_blank" rel="noopener">${esc(d.number)}</a>${d.noFile ? ` (${esc(file.name)} couldn't be attached: add it there)` : ''}`)
        .join(', ')}.</div>` : ''}`;
    drawShared();
    renderRows();
    drawImportNote();
    el.querySelector('#import-note').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  /** Everything typed so far, the way it's saved. */
  const typed = () => {
    const request = currentRequest();
    return { request, items: items.map((i, idx) => {
      const out = { data: {} };
      for (const f of iFields) if (f.type !== 'section') setValue(out, f, getValue(i, f));
      if (oneVendor) out.vendor = form.querySelector('#f-vendor').value.trim();
      if (oneShipping) out.shipping_cost = idx === 0 ? orderShipping.trim() : '';
      return out;
    }) };
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const action = e.submitter?.dataset.submit || 'draft';

    // Built-in fields go at the top level, custom fields in `data`.
    // Fields hidden by a "show only when…" condition are sent empty.
    const request = currentRequest();
    for (const f of answerFields) if (!isVisible(f, request) || (paid && NOT_WHEN_PAID.includes(f.key))) setValue(request, f, '');
    const payload = {
      action,
      request,
      items: items.map((i, idx) => {
        const out = { data: {} };
        for (const f of iFields) setValue(out, f, getValue(i, f));
        if (oneVendor) out.vendor = form.querySelector('#f-vendor').value.trim(); // same vendor for every item
        // Whole-order shipping goes on the first item (0 on the rest if Shipping is required).
        if (oneShipping) out.shipping_cost = idx === 0 ? orderShipping.trim() : shipField.required ? '0' : '';
        for (const f of iFields) if (!isVisible(f, request, out)) setValue(out, f, '');
        return out;
      }),
    };

    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => (b.disabled = true));
    errorsEl.innerHTML = '';
    clearMarks();
    const fresh = !existing && !source;
    if (fresh) (sent = true, keep());
    try {
      const save = (as) => api.saveRequest(existing?.id, { ...payload, action: as, clientToken: existing ? undefined : clientToken });
      const number = await save(action).catch(async (err) => {
        // Everything but the receipt is right: it goes on the draft first, then it's submitted (156).
        if (!paid || !paidFile || !err.details?.includes(NO_RECEIPT)) throw err;
        err.details = err.details.filter((x) => x !== NO_RECEIPT);
        if (err.details.length) throw err;
        const draft = await save('draft');
        await attachTo(draft, paidFile, '').catch((e) => {
          throw new Error(`${draft} is saved as a draft, but the receipt couldn't be uploaded. ${e.message} Press Submit to try again.`);
        });
        receiptOn = paidFile.name;
        paidFile = null;
        return save('submit');
      });
      let attached = '';
      if (pendingFile) {
        attached = await attachTo(number, pendingFile).then(
          () => ` ${pendingFile.name} is attached.`,
          () => ` (${pendingFile.name} couldn't be attached: add it under Files on the request.)`
        );
      }
      if (paid && paidFile) {
        attached += await attachTo(number, paidFile, '').then(
          () => ` ${paidFile.name} is attached.`,
          () => ` (${paidFile.name} couldn't be attached: add it under Files on the request.)`
        );
      }
      // Say what it is now, not which button was pressed: an approval rule may have approved it on the spot ("Approve
      // automatically"), and an earlier try whose answer was lost may have submitted it. Bought already: approved is Received (149).
      const saved = await api.getRequest(number).catch(() => null);
      if (forItem) {
        const { pm } = await import('../projects/api.js');
        attached += await (saved ? pm.addRef(forItem.item.id, 'order', saved.id, '') : Promise.reject(new Error('the saved request could not be read')))
          .then(() => ` It's linked to ${forItem.item.title}.`, (err) => (console.error(err), ` It couldn't be linked to ${forItem.item.title}: link it there, under Files & links.`));
      }
      const status = saved?.status || (action === 'submit' ? STATUS.SUBMITTED : STATUS.DRAFT);
      setFlash((status === STATUS.DRAFT ? `${number} saved as a draft.` : status === STATUS.APPROVED ? `${number} was approved automatically and is ready to order.`
        : paid && status === STATUS.RECEIVED ? `${number} was approved automatically. ${paidBackWords(who || undefined, { start: true, done: true })}`
        : action === 'submit' ? `${number} submitted for approval.` : `${number} was already submitted for approval on your first try.`) + attached);
      releaseGuard(); // saved: leaving is fine now
      if (fresh) (clearTimeout(keepTimer), dropKept(keptFor));
      location.hash = `#/requests/${number}`;
    } catch (err) {
      buttons.forEach((b) => (b.disabled = false));
      if (!err.code) unsure = true;
      else if (fresh && !unsure && !err.conflict) (sent = false, keep());   // refused: nothing was saved
      // An earlier try was saved after all, and this can't change it any more (145): the way to it.
      const saved = !existing && err.conflict && err.details?.[0];
      if (saved) err.details = [];
      // Compact list: open the items with problems so they can be marked and fixed.
      for (const line of err.details || []) {
        const m = line.match(/^Item (\d+):/);
        if (m) open.add(Number(m[1]) - 1);
        else if (/^Add at least one item/.test(line)) open.add(0);
      }
      renderRows(); // restore "remove" disabled state (before marking item fields)
      showErrors(err);
      if (saved) {
        errorsEl.querySelector('.alert').insertAdjacentHTML('beforeend', `<p><a href="#/requests/${esc(saved)}" data-saved-request>Open ${esc(saved)}</a></p>`);
      }
    }
  });

  // ---- Errors: in the form's order, said plainly, and marked on the fields ----
  const fieldStarting = (fields, text) =>
    [...fields].filter((f) => f.type !== 'section' && text.startsWith(f.label)).sort((a, b) => b.label.length - a.label.length)[0];
  function explain(lines) {
    const out = [];
    let vendorSaid = false;
    for (const line of lines) {
      const m = line.match(/^Item (\d+): (.*)$/);
      if (m) {
        const n = Number(m[1]);
        const f = fieldStarting(iFields, m[2]);
        // The single vendor / shipping box: say it once, about that box.
        if (oneVendor && f === vendorField) {
          if (!vendorSaid) out.push({ order: 900, text: m[2], el: form.querySelector('#f-vendor') });
          vendorSaid = true;
          continue;
        }
        if (oneShipping && f === shipField) {
          out.push({ order: 90000, text: m[2], el: form.querySelector('#f-shipping') });
          continue;
        }
        const el = f && shared.has(f.key)
          ? sharedBox?.querySelector(`[data-shared="${f.key}"]`)
          : tbody.querySelectorAll('tr[data-index]')[n - 1]?.querySelector(`[data-ifield="${f?.key}"]`);
        out.push({ order: 1000 + n * 100 + (f ? iFields.indexOf(f) : 99), text: line, el });
        continue;
      }
      if (/^Add at least one item/.test(line)) {
        // Every required box at once, so nobody has to submit twice to find the rest.
        if (oneVendor && !vendorSaid && !form.querySelector('#f-vendor').value.trim()) {
          out.push({ order: 900, text: `${vendorField.label} is required.`, el: form.querySelector('#f-vendor') });
          vendorSaid = true;
        }
        const row = tbody.querySelector('tr[data-index]');
        const needed = iFields.filter((x) => mustHave(x) && x.type !== 'section' && !(oneVendor && x === vendorField) && !(oneShipping && x === shipField));
        for (const x of needed) {
          const el = shared.has(x.key) ? sharedBox?.querySelector(`[data-shared="${x.key}"]`) : row?.querySelector(`[data-ifield="${x.key}"]`);
          if (el && String(el.value ?? '').trim() !== '') continue;
          out.push({ order: 1100 + iFields.indexOf(x), text: `Item 1: ${x.label} is required.`, el });
        }
        continue;
      }
      if (line === NO_RECEIPT) {
        out.push({ order: rFields.indexOf(dayField) + 0.5, text: line, el: form.querySelector('[data-pick-file]') });
        continue;
      }
      if (/^Paid on /.test(line)) {
        out.push({ order: rFields.indexOf(dayField), text: line, el: form.querySelector('#f-paid_on') });
        continue;
      }
      const f = fieldStarting(rFields, line);
      out.push({ order: f ? rFields.indexOf(f) : 899, text: line, el: f ? form.querySelector(`[data-rfield="${f.key}"]`) : null });
    }
    return out.sort((a, b) => a.order - b.order);
  }
  function clearMarks() {
    form.querySelectorAll('.is-invalid').forEach((x) => {
      x.classList.remove('is-invalid');
      x.removeAttribute('aria-invalid');
    });
  }
  function showErrors(err) {
    const problems = err.details?.length ? explain(err.details) : [];
    if (problems.length) err.details = [...new Set(problems.map((p) => p.text))];
    errorsEl.innerHTML = errorBox(err);
    for (const p of problems) {
      if (!p.el) continue;
      p.el.classList.add('is-invalid');
      p.el.setAttribute('aria-invalid', 'true');
    }
    const first = problems.find((p) => p.el)?.el;
    if (first) {
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      first.focus({ preventScroll: true });
    } else {
      errorsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
  form.addEventListener('input', (e) => {
    if (e.target.classList.contains('is-invalid')) {
      e.target.classList.remove('is-invalid');
      e.target.removeAttribute('aria-invalid');
    }
  });

  // ---- Enter moves to the next box (and adds a row from the last one); it never submits ----
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || !e.target.matches('input, select, textarea.grow')) return;
    e.preventDefault();
    const row = e.target.closest('#items-body tr');
    const rowFields = row ? [...row.querySelectorAll('input, select, textarea')].filter((x) => !x.disabled) : [];
    if (row && row === tbody.lastElementChild && rowFields.at(-1) === e.target) {
      items.push(blankItem());
      dirty = true;
      renderRows();
      focusRow(tbody.lastElementChild);
      return;
    }
    const all = [...form.querySelectorAll('input, select, textarea')].filter((x) => !x.disabled && x.type !== 'checkbox' && x.offsetParent !== null);
    all[all.indexOf(e.target) + 1]?.focus();
  });

  // ---- Unsaved changes: switching pages or closing the tab asks first ----
  let dirty = false;   // also for a copy ("Order again"): nobody typed anything, and it can be opened again
  form.addEventListener('input', () => (dirty = true));
  form.addEventListener('change', () => (dirty = true));
  // A new request is kept as you type, so there's nothing to ask about (unless it can't be, or a file would be lost).
  let keepTimer = 0;
  let safe = false;
  const keep = () => {
    clearTimeout(keepTimer);
    try {
      localStorage.setItem(keptKey(keptFor), JSON.stringify({ at: Date.now(), ...(sent ? { token: clientToken } : {}), ...typed() }));
      safe = true;
    } catch { safe = false; }
  };
  if (!existing && !source) {
    const later = () => (clearTimeout(keepTimer), (keepTimer = setTimeout(() => form.isConnected && keep(), 400)));
    for (const type of ['input', 'change', 'click']) form.addEventListener(type, (e) => (type !== 'click' || dirty) && !e.target.closest('[data-submit]') && later());
  }
  guardLeaving(el, () => {
    if (!dirty) return false;
    if (!existing && !source) keep();   // what was typed in the last moment too
    return !safe || !!pendingFile || (paid && !!paidFile);
  });
  el.querySelector('[data-start-over]')?.addEventListener('click', async () => {
    if (!(await ask({ title: 'Clear what you typed and start over?', ok: 'Clear and start over', danger: true }))) return;
    releaseGuard();
    clearTimeout(keepTimer);
    dropKept(keptFor);
    renderRequestForm(el, ctx);
  });
  if (oneVendor) suggestNames(vendorInput, { kinds: ['vendor'], label: 'Vendors' });
  else form.addEventListener('focusin', (e) => e.target.matches('[data-ifield="vendor"]:not([role])') && suggestNames(e.target, { kinds: ['vendor'], label: 'Vendors' }));

  drawShared();
  renderRows();
}
