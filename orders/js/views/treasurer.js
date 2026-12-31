/**
 * Treasurer: approved requests to order, and ordered requests awaiting delivery.
 * They read like a shopping list: the one needed soonest is the highlighted card, the others are rows with what to buy, the
 * purchasing step, the date and the amount. "Show as a table" has every column (Admin → Orders → Lists, layout & Excel), the notes
 * to write in, and what is late or needed soon on its own; the sort is the same in both.
 * Budgets live on Finances → Budget; this page only warns when one is over.
 * The Treasurer's working columns (025) always show for them: the purchasing step (a dropdown
 * in To order), how many items arrived, and their own notes (editable right in the list).
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { STATUS, LATE_DELIVERY_DAYS, esc, fmtMoney, fmtDateTime, todayISO, COLUMNS, requestTable, sortRows, bindRowLinks, bindSorting, errorBox, softReads, listDate, neededSoon, setFlash, takeFlash, introText, pageTabs } from '../ui.js';
import { dateChip, SOON_DAYS, vendorTile } from '../../../shared/look.js';
import { appTitle, icon } from '../../../shared/icons.js';
import { buyWords, fromEarlier, sentSteps } from '../../../shared/open-requests.js';
import { LEDGER, stepOf } from '../ledger.js';
import { hasBudgets, seesBudgets } from '../workflow.js';
import { listColumns, listSort } from '../listColumns.js';
import { requestFields } from '../formFields.js';
import { rememberedSort } from './listSortState.js';
import { bindPeek, bindPeekLinks } from '../peek.js';
import { withReceive, bindReceive, canMark, receivedButton } from './receiveButtons.js';
import { ago, daysOnTheWay, isSlow, whatIs } from '../journey.js';
import { row, rows as rowList, requestCard, mostUrgent, money, date, person, act, openButton, neededStill, whatFrom, viewOf, viewBar, bindView } from '../requestRows.js';

// Only what's late or needed within three days. Kept while the page redraws (marking one received), like each list's sort.
let soonOnly = false;

/** Here the needed-by date says how close it is, also once ordered: it can still arrive too late. */
const DATE_CELLS = {
  requested: (r) => listDate(r.created_at),
  approvedOn: (r) => (r.latest_approval ? listDate(r.latest_approval.created_at) : '—'),
  needed_by: (r) => dateChip(r.needed_by, { what: 'Needed by' }) || '—',
};
const withDates = (columns) => columns.map((c) => (DATE_CELLS[c.key] ? { ...c, cell: DATE_CELLS[c.key] } : c));

export async function renderTreasurer(el, { config, rerender, params }) {
  const all = await api.listRequests([STATUS.APPROVED, STATUS.ORDERED]);
  const toOrder = all.filter((r) => r.status === STATUS.APPROVED);
  const inTransit = all.filter((r) => r.status === STATUS.ORDERED);
  const already = () => { const sent = sentSteps(LEDGER); return toOrder.filter((r) => sent.includes(r.purchase?.dept_status)).length; };   // as the count on Home and in the menu
  const sum = (rows) => fmtMoney(rows.reduce((s, r) => s + r.total, 0));
  // Every season's: an order from last season is still on its way. Finances and Requests show one season, so say how many are older.
  const older = (rows) => { const n = fromEarlier(rows.filter((r) => r.season && r.season !== config.season).length); return n ? `, ${n}` : ''; };
  const late = inTransit.filter(isSlow);
  const view = viewOf('treasurer');
  const asksDate = requestFields(config).some((f) => f.key === 'needed_by' && !f.hidden);
  const soon = asksDate ? all.filter(neededSoon) : [];
  soonOnly = soonOnly && soon.length > 0 && view === 'table';
  const ledgerOn = (auth.can('finances.view') || auth.can('finances.edit')) && Number(config.schemaVersion) >= 18;
  const load = softReads();
  const [purchases, budgets, deleted] = await Promise.all([
    ledgerOn ? load(api.listPurchases(), null, 'the purchases in Finances') : null,
    hasBudgets(config) && seesBudgets() ? load(api.budgetUse(), [], 'the budgets') : [],
    auth.can('request.order') && Number(config.schemaVersion) >= 25 ? load(api.listDeletedRequests(), null, 'deleted requests') : null,
  ]);
  const noLedger = load.missed.includes('the purchases in Finances');   // then steps and notes would be wrong
  // Each request's line on Finances (its step and the Treasurer's note).
  const editable = Number(config.schemaVersion) >= 25 && auth.can('request.order') && ledgerOn && !noLedger;
  if (ledgerOn && purchases) {
    const byRequest = new Map(purchases.filter((p) => p.request_id).map((p) => [p.request_id, p]));
    for (const r of all) Object.assign(r, { purchase: byRequest.get(r.id) || null, editable });
  }

  // "3, $217.20 · 1 from earlier seasons"; "2, 1 already sent, $217.20"
  const buying = { buy: toOrder.length - already(), sent: already() };
  const tally = (rows) => (rows.length && view === 'list' ? `<span class="muted">${rows === toOrder && buying.sent ? [buying.buy, `${buying.sent} already sent`].filter(Boolean).join(', ') : rows.length}, ${sum(rows)}${older(rows).replace(/^, /, ' · ')}</span>` : '');

  el.innerHTML = `
    ${takeFlash()}
    <div class="page-header">
      <div>
        <h1>${appTitle('orders', 'To order &amp; deliveries')}</h1>
        ${introText('treasurer', '') ? `<p class="page-intro">${introText('treasurer', '')}</p>` : ''}
        ${view === 'table' ? `<p class="subtitle"><span>${buyWords(buying) || '0 requests to buy'} (${sum(toOrder)})${older(toOrder)} · ${inTransit.length} on the way (${sum(inTransit)})${older(inTransit)}${late.length ? ` · <strong class="late-text">${late.length} ordered over ${LATE_DELIVERY_DAYS} days ago</strong>` : ''}${soon.length ? ` · <button type="button" class="link-btn" id="soon-only" aria-pressed="false"></button>` : ''}</span></p>` : ''}
      </div>
    </div>
    ${pageTabs('queue', 'treasurer')}
    ${load.note(noLedger ? 'Steps and notes are left out.' : '')}
    ${auth.can('request.order') ? '' : '<div class="alert alert-info">View only — only the <strong>Treasurer</strong> can mark requests as Ordered or Received.</div>'}

    ${budgets.some((b) => b.over)
      ? `<div class="alert alert-warning small">Over budget: ${budgets
          .filter((b) => b.over)
          .map((b) => `<strong>${esc(b.value)}</strong> by ${fmtMoney(-b.remaining)}`)
          .join(', ')}. <a href="#/finances/budget">See budgets in Finances</a></div>`
      : ''}
    ${budgets.some((b) => b.near)
      ? `<p class="hint">Nearly used up: ${budgets.filter((b) => b.near).map((b) => `<strong>${esc(b.value)}</strong> ${Math.round((b.used / b.amount) * 100)}%, ${fmtMoney(b.remaining)} left`).join(' · ')}</p>`
      : ''}

    <div class="oj-head"><h2>${icon('cart', 18)} To buy ${tally(toOrder)}<span class="muted" data-shown="treasurerToOrder"></span></h2>
      <div class="oj-bar">${auth.can('request.order') && toOrder.length > 1 ? '<button type="button" class="link-btn small" id="batch-open" aria-expanded="false" aria-controls="batch">Bought several in one checkout?</button>' : ''}${all.length ? viewBar('treasurer', view) : ''}</div></div>
    ${auth.can('request.order') && toOrder.length > 1 ? batchCard(toOrder, config) : ''}
    <div id="to-order"></div>

    <div class="oj-head" id="awaiting"><h2>${icon('orders', 18)} On the way ${tally(inTransit)}<span class="muted" data-shown="treasurerOrdered"></span></h2></div>
    <div id="in-transit"></div>
    ${deleted?.length ? deletedCard(deleted) : ''}`;

  const lists = [
    ['treasurerToOrder', el.querySelector('#to-order'), toOrder, 'No approved requests are waiting to be ordered.'],
    ['treasurerOrdered', el.querySelector('#in-transit'), inTransit, 'Nothing is on order right now.'],
  ];
  // The Treasurer's working columns show even if the list's saved columns predate them.
  const always = { treasurerToOrder: ['step', 'treasurerNote'], treasurerOrdered: ['arrived', 'treasurerNote'] };
  const draws = [];
  for (const [name, box, rows, empty] of lists) {
    const columns = listColumns(name, config);
    if (editable) {
      const all = new Map(listColumns(name, { ...config, lists: {} }).map((c) => [c.key, c]));
      for (const key of always[name]) if (!columns.some((c) => c.key === key) && all.get(key)) columns.push(all.get(key));
    }
    const sort = rememberedSort(name, listSort(name, config), columns);
    const shownColumns = withReceive(withDates(columns), rows, config);
    const drawList = () => {
      box.innerHTML = !rows.length ? `<div class="empty">${esc(empty)}</div>`
        : (name === 'treasurerToOrder' ? toBuyList : onTheWayList)(sortRows(rows, columns, sort), config);
    };
    const drawTable = () => {
      const shown = soonOnly ? rows.filter(neededSoon) : rows;
      el.querySelector(`[data-shown="${name}"]`).textContent = soonOnly ? `${shown.length} of ${rows.length}` : '';
      box.innerHTML = requestTable(shown, shownColumns, rows.length && !shown.length ? `Nothing here is late or needed within ${SOON_DAYS} days.` : empty, sort);
    };
    const draw = view === 'table' ? drawTable : drawList;
    draws.push(draw);
    bindReceive(box, rerender);
    bindSorting(box, sort, columns, draw);
    bindPeek(box, { ctx: { config, rerender, live: true } });   // a click opens the request beside the list
    bindPeekLinks(box, { ctx: { config, rerender, live: true } });
    draw();
  }
  const soonBtn = el.querySelector('#soon-only');
  const near = (rows) => rows.filter(neededSoon).length;
  const label = () => {
    soonBtn.textContent = soonOnly ? 'Show all' : `Late or needed within ${SOON_DAYS} days: ${near(toOrder)} to order, ${near(inTransit)} on the way`;
    soonBtn.setAttribute('aria-pressed', String(soonOnly));
  };
  if (soonBtn) label();
  soonBtn?.addEventListener('click', () => {
    soonOnly = !soonOnly;
    label();
    draws.forEach((d) => d());
  });
  // From "awaiting delivery" on Today or in the Inbox: start at that list, once.
  if (params?.query?.get('show') === 'delivery') {
    history.replaceState(history.state, '', '#/treasurer');
    setTimeout(() => el.querySelector('#awaiting')?.scrollIntoView({ block: 'start' }));
  }
  bindRowLinks(el);
  bindView(el, rerender);
  bindBatch(el, toOrder, rerender);
  if (editable) bindLedgerEdits(el, all);
}

/** Rows that have a Treasurer's note say so; the note is on the request (and in the table). */
const noteMark = (r) => (r.purchase?.notes ? `<span class="oj-note oj-over" role="img" aria-label="${esc(`Note: ${r.purchase.notes}`)}" title="${esc(r.purchase.notes)}">${icon('comment', 14)}</span>` : '');
const needed = (r) => date(neededStill(r));

/** To buy: the one needed soonest first, with the step to change right there. */
function toBuyList(rows) {
  const buys = auth.can('request.order');
  const first = buys ? mostUrgent(rows) : null;
  const step = (r) => (r.editable || r.purchaseStep || r.purchase !== undefined ? COLUMNS.step.cell(r) : '');
  const rest = rows.filter((r) => r !== first);
  return `${first ? requestCard(first, {
    why: 'Buy first', chip: neededStill(first), actions: openButton(first, 'Open to order', { primary: true }),
    facts: [whatFrom(first), `${person(first)}${step(first)}${noteMark(first)}`],
  }) : ''}${rest.length ? rowList(rest.map((r) => row(r, {
    more: noteMark(r), cells: [person(r, { name: false }), `<span class="oj-step">${step(r)}</span>`, needed(r), money(r), act(openButton(r, 'Open'))],
  })), 'buy', first ? 'Then buy' : 'To buy') : ''}`;
}

/** On the way: from whom, the ticket, how long ago; red once it takes longer than a delivery should. */
function onTheWayList(rows, config) {
  return rowList(rows.map((r) => {
    const here = r.items.filter((i) => i.arrived_on).length, n = daysOnTheWay(r);
    const line = [esc(r.vendors.join(', ')), r.order?.department_order_number && `<span class="mono">${esc(r.order.department_order_number)}</span>`,
      n !== null && `<span${isSlow(r) ? ' class="late-text"' : ''}>ordered ${ago(n)}</span>`, here && `${here} of ${r.items.length} here`].filter(Boolean).join(' · ');
    return row(r, { line, more: noteMark(r), cells: [person(r, { name: false }), needed(r), money(r), act(canMark(r, config) ? receivedButton(r, config) : openButton(r, 'Open'))] });
  }), 'way', 'On the way');
}

/** Step dropdowns and note editing right in the lists; both save to the request's Finances line. */
function bindLedgerEdits(el, rows) {
  const save = async (r, fields, node) => {
    try {
      const id = await api.savePurchase(r.purchase?.id || null, r.purchase?.id ? fields : { ...fields, request_id: r.id });
      r.purchase = { ...(r.purchase || { id }), ...fields };
      return true;
    } catch (err) {
      node.closest('td, .oj-main, .os-next-main, .oj-row').insertAdjacentHTML('beforeend', errorBox(err));
      return false;
    }
  };
  el.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-step-for]');
    if (!sel) return;
    const r = rows.find((x) => x.id === sel.dataset.stepFor);
    sel.className = `step-select step-${stepOf(sel.value).tone}`;
    await save(r, { dept_status: sel.value }, sel);
  });
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-note-for]');
    if (!btn) return;
    const r = rows.find((x) => x.id === btn.dataset.noteFor);
    const cell = btn.closest('td');
    cell.innerHTML = `<textarea class="note-input" rows="2" maxlength="2000" aria-label="Treasurer note for ${esc(r.request_number)}"
      placeholder="Quote #, who you emailed, what's left…">${esc(r.purchase?.notes || '')}</textarea>`;
    const box = cell.querySelector('textarea');
    box.focus();
    let saving = false;
    const done = async () => {
      if (saving) return;
      saving = true;
      box.disabled = true;
      if (box.value !== (r.purchase?.notes || '') && !(await save(r, { notes: box.value }, box))) return (box.disabled = false), (saving = false);
      cell.innerHTML = `<span class="note-text">${esc(r.purchase?.notes || '')}</span><button type="button" class="icon-btn note-edit" data-note-for="${esc(r.id)}" title="Edit note" aria-label="Edit note">✎</button>`;
    };
    box.addEventListener('blur', done);
    box.addEventListener('change', done);
    box.addEventListener('keydown', (k) => {
      if (k.key === 'Enter' && !k.shiftKey) {
        k.preventDefault();
        box.blur();
      }
    });
  });
}

/** Requests the Treasurer deleted entirely (duplicates, mistakes), with why. A copy of each is kept. */
function deletedCard(rows) {
  return `<details class="card deleted-requests">
    <summary><strong>Deleted requests</strong> <span class="muted small">${rows.length} · removed entirely, e.g. duplicates. A copy of each is kept in the database.</span></summary>
    <div class="table-wrap flat"><table class="table stack-mobile" data-fit>
      <thead><tr><th>Request</th><th>Status</th><th class="num">Total</th><th>Deleted</th><th>Why</th></tr></thead>
      <tbody>${rows.map((d) => `<tr>
        <td class="cell-primary" data-label=""><span class="mono small">${esc(d.request_number)}</span> ${esc(d.title || 'Untitled')}</td>
        <td data-label="Status">${esc(d.status)}</td>
        <td class="num" data-label="Total">${fmtMoney(d.total)}</td>
        <td data-label="Deleted">${fmtDateTime(d.deleted_at)}<div class="muted small">${esc(d.deleted_by_name || '')}</div></td>
        <td data-label="Why">${esc(d.reason)}</td></tr>`).join('')}</tbody>
    </table></div>
  </details>`;
}

/**
 * Several approved requests bought in one checkout (often the same vendor):
 * tick them and enter the order date / ticket number once.
 */
function batchCard(toOrder, config) {
  const byVendor = new Map();
  for (const r of toOrder) {
    const v = r.vendors.join(', ') || 'No vendor';
    if (!byVendor.has(v)) byVendor.set(v, []);
    byVendor.get(v).push(r);
  }
  const required = config.requireOrderNumber !== false;
  const tile = (vendor, rows) => (rows[0].vendors.length ? vendorTile(rows[0].vendors[0], { size: 'sm', name: '' }) : '');
  return `<section class="card batch-order" id="batch" aria-label="Bought several in one checkout" hidden>
    <form id="batch-form" novalidate>
      <div class="batch-groups">${[...byVendor.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([vendor, rows]) => `<fieldset>
          <legend>${rows.length > 1 && rows[0].vendors.length ? `<label class="batch-vendor"><input type="checkbox" data-vendor aria-label="${esc(`Pick all ${rows.length} from ${vendor}`)}">${tile(vendor, rows)} ${esc(vendor)}</label>` : `${tile(vendor, rows)} ${esc(vendor)}`}</legend>
          ${rows.map((r) => `<label class="batch-row"><input type="checkbox" name="pick" value="${esc(r.id)}" data-number="${esc(r.request_number)}">
            <span class="mono small">${esc(r.request_number)}</span> ${esc(r.title || 'Untitled')} <span class="muted small">${fmtMoney(r.total)}</span></label>`).join('')}
        </fieldset>`)
        .join('')}</div>
      <div class="form-grid batch-fields">
        <div class="field"><label for="b-date">Order date</label><input id="b-date" name="order_date" type="date" value="${todayISO()}"></div>
        <div class="field"><label for="b-number">Ticket / Dept. Order #${required ? ' <span class="req">*</span>' : ' <span class="muted">(optional)</span>'}</label>
          <input id="b-number" name="department_order_number" type="text" placeholder="e.g. 6046"></div>
        <div class="field span-2"><label for="b-notes">Treasurer notes <span class="muted">(optional)</span></label><input id="b-notes" name="treasurer_notes" type="text"></div>
      </div>
      <div id="batch-errors"></div>
      <div class="batch-go"><button type="submit" class="btn btn-primary" id="batch-go" disabled>Mark selected as ordered</button>
        <span id="batch-total" role="status"></span></div>
    </form>
  </section>`;
}

function bindBatch(el, toOrder, rerender) {
  const form = el.querySelector('#batch-form');
  if (!form) return;
  const opener = el.querySelector('#batch-open'), box = el.querySelector('#batch');
  opener.addEventListener('click', () => {
    box.hidden = !box.hidden;
    opener.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) form.querySelector('input').focus();
  });
  const go = form.querySelector('#batch-go');
  const picked = () => [...form.querySelectorAll('[name=pick]:checked')];
  const totals = new Map(toOrder.map((r) => [r.id, r.total]));
  form.addEventListener('change', (e) => {
    if (e.target.matches('[data-vendor]')) e.target.closest('fieldset').querySelectorAll('[name=pick]:not(:disabled)').forEach((b) => (b.checked = e.target.checked));
    form.querySelectorAll('[data-vendor]').forEach((v) => {
      const boxes = [...v.closest('fieldset').querySelectorAll('[name=pick]:not(:disabled)')], on = boxes.filter((b) => b.checked).length;
      v.checked = on > 0 && on === boxes.length;
      v.indeterminate = on > 0 && on < boxes.length;
      v.disabled = !boxes.length;   // all ordered
    });
    const n = picked().length;
    // to compare with the checkout before marking them
    form.querySelector('#batch-total').innerHTML = n ? `${n} picked, <strong>${fmtMoney(picked().reduce((sum, b) => sum + (Number(totals.get(b.value)) || 0), 0))}</strong>` : '';
    go.disabled = !n;
    go.textContent = n ? `Mark ${n} as ordered` : 'Mark selected as ordered';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errs = form.querySelector('#batch-errors');
    const rows = picked();
    const data = Object.fromEntries(new FormData(form));
    const ticket = form.querySelector('#b-number');
    if (ticket.closest('.field').querySelector('.req') && !data.department_order_number.trim()) {
      errs.innerHTML = errorBox(new Error('Enter the ticket / Dept. order number.'));
      ticket.classList.add('is-invalid');
      ticket.focus();
      return;
    }
    go.disabled = true;
    errs.innerHTML = '';
    const done = [];
    const failed = [];
    for (const box of rows) {
      try {
        await api.markOrdered(box.value, data);
        done.push(box.dataset.number);
        (box.checked = false), (box.disabled = true);   // ordered: "Mark as ordered" again only does the rest
      } catch (err) {
        failed.push(`${box.dataset.number}: ${err.message}`);
      }
    }
    if (failed.length) {
      errs.innerHTML = errorBox(Object.assign(new Error(`${done.length} marked as ordered; ${failed.length} couldn't be:`), { details: failed }));
      form.dispatchEvent(new Event('change'));   // the button counts what's left
      return;
    }
    setFlash(`${done.join(', ')} marked as ordered.`);
    await rerender();
  });
}
