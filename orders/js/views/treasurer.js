/**
 * Treasurer: approved requests to order, and ordered requests awaiting delivery.
 * They read like a shopping list: the one needed soonest is the highlighted card, the others are rows with what to buy, the
 * purchasing step, the date and the amount. "Late or needed within 3 days" leaves only those.
 * Budgets live on Finances → Budget; this page only warns when one is over.
 * The Treasurer changes the purchasing step and writes their own notes right in the rows (025).
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { STATUS, esc, fmtMoney, todayISO, COLUMNS, sortRows, bindRowLinks, bindSorting, errorBox, softReads, neededSoon, setFlash, takeFlash, introText, pageTabs } from '../ui.js';
import { dateChip, vendorTile } from '../../../shared/look.js';
import { limit } from '../../../shared/limits.js';
import { appTitle, icon } from '../../../shared/icons.js';
import { fromEarlier, sentSteps } from '../../../shared/open-requests.js';
import { LEDGER, stepOf } from '../ledger.js';
import { hasBudgets, seesBudgets } from '../workflow.js';
import { budgetLeft, plainMoney } from '../budgetBar.js';
import { listColumns, listSort } from '../listColumns.js';
import { requestFields } from '../formFields.js';
import { rememberedSort } from './listSortState.js';
import { bindPeek, bindPeekLinks } from '../peek.js';
import { bindReceive, canMark, receivedButton } from './receiveButtons.js';
import { ago, daysOnTheWay, isSlow, whatIs } from '../journey.js';
import { row, rows as rowList, requestCard, mostUrgent, money, date, person, act, openButton, neededStill, whatFrom, sortBar } from '../requestRows.js';

// Only what's late or needed within three days. Kept while the page redraws (marking one received), like each list's sort.
let soonOnly = false;

export async function renderTreasurer(el, { config, rerender, params }) {
  const all = await api.listRequests([STATUS.APPROVED, STATUS.ORDERED]);
  const toOrder = all.filter((r) => r.status === STATUS.APPROVED);
  const inTransit = all.filter((r) => r.status === STATUS.ORDERED);
  const already = () => { const sent = sentSteps(LEDGER); return toOrder.filter((r) => sent.includes(r.purchase?.dept_status)).length; };   // as the count on Home and in the menu
  const sum = (rows) => fmtMoney(rows.reduce((s, r) => s + r.total, 0));
  // Every season's: an order from last season is still on its way. Finances and Requests show one season, so say how many are older.
  const older = (rows) => { const n = fromEarlier(rows.filter((r) => r.season && r.season !== config.season).length); return n ? `, ${n}` : ''; };
  const asksDate = requestFields(config).some((f) => f.key === 'needed_by' && !f.hidden);
  const soon = asksDate ? all.filter(neededSoon) : [];
  soonOnly = soonOnly && soon.length > 0;
  const ledgerOn = (auth.can('finances.view') || auth.can('finances.edit')) && Number(config.schemaVersion) >= 18;
  const load = softReads();
  const [purchases, budgets] = await Promise.all([
    ledgerOn ? load(api.listPurchases(), null, 'the purchases in Finances') : null,
    hasBudgets(config) && seesBudgets() ? load(api.budgetUse(), [], 'the budgets') : [],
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
  const tally = (rows) => (rows.length ? `<span class="muted">${rows === toOrder && buying.sent ? [buying.buy, `${buying.sent} already sent`].filter(Boolean).join(', ') : rows.length}, ${sum(rows)}${older(rows).replace(/^, /, ' · ')}</span>` : '');

  const tight = budgets.filter((b) => b.over || b.near).sort((a, b) => !a.over - !b.over || a.remaining / a.amount - b.remaining / b.amount);

  el.innerHTML = `
    ${takeFlash()}
    <div class="page-header">
      <div>
        <h1>${appTitle('orders', 'To order &amp; deliveries')}</h1>
        ${introText('treasurer', '') ? `<p class="page-intro">${introText('treasurer', '')}</p>` : ''}
        ${soon.length ? '<p class="subtitle"><button type="button" class="link-btn" id="soon-only" aria-pressed="false"></button></p>' : ''}
      </div>
    </div>
    ${pageTabs('queue', 'treasurer')}
    ${load.note(noLedger ? 'Steps and notes are left out.' : '')}

    ${tight.length ? `<ul class="budget-chips" aria-label="Budgets that are over or nearly used up">${tight.map((b) => `<li><a href="#/finances/budget/${encodeURIComponent(b.value)}" aria-label="${esc(`${b.value}: ${plainMoney(Math.abs(b.remaining))} ${b.over ? 'over' : 'left in'} its budget`)}">${budgetLeft(b, 0)}</a></li>`).join('')}</ul>` : ''}

    <div class="oj-head"><h2>${icon('cart', 18)} To order ${tally(toOrder)}<span class="muted" data-shown="treasurerToOrder"></span></h2>
      <div class="oj-bar">${auth.can('request.order') && toOrder.length > 1 ? '<button type="button" class="link-btn small" id="batch-open" aria-expanded="false" aria-controls="batch">Bought several in one checkout?</button>' : ''}${toOrder.length > 1 ? `<span data-sort-for="treasurerToOrder"></span>` : ''}</div></div>
    ${auth.can('request.order') && toOrder.length > 1 ? batchCard(toOrder, config) : ''}
    <div id="to-order"></div>

    <div class="oj-head" id="awaiting"><h2>${icon('orders', 18)} On the way ${tally(inTransit)}<span class="muted" data-shown="treasurerOrdered"></span></h2>${inTransit.length > 1 ? '<div class="oj-bar"><span data-sort-for="treasurerOrdered"></span></div>' : ''}</div>
    <div id="in-transit"></div>`;

  const lists = [
    ['treasurerToOrder', el.querySelector('#to-order'), toOrder, 'No approved requests are waiting to be ordered.'],
    ['treasurerOrdered', el.querySelector('#in-transit'), inTransit, 'Nothing is on order right now.'],
  ];
  const days = limit('needed_soon');
  const when = days ? `within ${days} day${days === 1 ? '' : 's'}` : 'today';
  const draws = [];
  for (const [name, box, rows, empty] of lists) {
    const columns = listColumns(name, config);
    const sort = rememberedSort(name, listSort(name, config), columns);
    const sorting = el.querySelector(`[data-sort-for="${name}"]`);
    const draw = () => {
      const shown = soonOnly ? rows.filter(neededSoon) : rows;
      el.querySelector(`[data-shown="${name}"]`).textContent = soonOnly ? `${shown.length} of ${rows.length}` : '';
      box.innerHTML = !shown.length ? `<div class="empty">${esc(rows.length ? `Nothing here is late or needed ${when}.` : empty)}</div>`
        : (name === 'treasurerToOrder' ? toOrderList : onTheWayList)(sortRows(shown, columns, sort), config);
    };
    draws.push(draw);
    bindReceive(box, rerender);
    if (sorting) { sorting.innerHTML = sortBar(columns, sort); bindSorting(sorting, sort, columns, draw); }
    bindPeek(box, { ctx: { config, rerender, live: true } });   // a click opens the request beside the list
    bindPeekLinks(box, { ctx: { config, rerender, live: true } });
    draw();
  }
  const soonBtn = el.querySelector('#soon-only');
  const near = (rows) => rows.filter(neededSoon).length;
  const label = () => {
    soonBtn.textContent = soonOnly ? 'Show all' : `Late or needed ${when}: ${near(toOrder)} to order, ${near(inTransit)} on the way`;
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
  bindBatch(el, toOrder, rerender);
  if (editable) bindLedgerEdits(el, all);
}

/** The Treasurer's own note on a request: press it to read or write it. Who can't write here reads it on hover. */
const noteMark = (r) => {
  const note = r.purchase?.notes || '';
  if (!r.editable) return note ? `<span class="oj-note oj-over" role="img" aria-label="${esc(`Note: ${note}`)}" title="${esc(note)}">${icon('comment', 14)}</span>` : '';
  return `<button type="button" class="oj-note oj-over${note ? ' has-note' : ''}" data-note-for="${esc(r.id)}" title="${esc(note || 'Add a note')}" aria-label="${esc(note ? `Note: ${note}` : `Add a note to ${r.request_number}`)}">${icon('comment', 14)}</button>`;
};
const needed = (r) => date(neededStill(r));

/** To order: the one needed soonest first, with the step to change right there. */
function toOrderList(rows) {
  const buys = auth.can('request.order');
  const first = buys ? mostUrgent(rows) : null;
  const step = (r) => (r.editable || r.purchaseStep || r.purchase !== undefined ? COLUMNS.step.cell(r) : '');
  const rest = rows.filter((r) => r !== first);
  return `${first ? requestCard(first, {
    why: 'Buy first', chip: neededStill(first), actions: openButton(first, 'Open to order', { primary: true }),
    facts: [whatFrom(first), `${person(first)}${step(first)}${noteMark(first)}`],
  }) : ''}${rest.length ? rowList(rest.map((r) => row(r, {
    more: noteMark(r), cells: [person(r, { name: false }), `<span class="oj-step">${step(r)}</span>`, needed(r), money(r), act(openButton(r, 'Open'))],
  })), 'buy', first ? 'Then order' : 'To order') : ''}`;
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
      node.closest('.oj-main, .os-next-main, .oj-row').insertAdjacentHTML('beforeend', errorBox(err));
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
    const main = btn.closest('.oj-main, .os-next-main');
    const open = main.querySelector('.note-input');
    if (open) return open.focus();
    main.insertAdjacentHTML('beforeend', `<textarea class="note-input oj-over" rows="2" maxlength="2000" aria-label="Treasurer note for ${esc(r.request_number)}"
      placeholder="Quote #, who you emailed, what's left…">${esc(r.purchase?.notes || '')}</textarea>`);
    const box = main.querySelector('.note-input');
    box.focus();
    let saving = false;
    const done = async () => {
      if (saving) return;
      saving = true;
      box.disabled = true;
      if (box.value !== (r.purchase?.notes || '') && !(await save(r, { notes: box.value }, box))) return (box.disabled = false), (saving = false);
      box.remove();
      main.querySelector('[data-note-for]').outerHTML = noteMark(r);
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
