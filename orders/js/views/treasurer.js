/**
 * The Queue's "To order & deliveries": the one list the Treasurer works from. Every order is in one list by what it waits for (ready to order, to
 * submit, with the department, on the way, people to pay back), with one button for its next step; any other step is picked on the request.
 * The quick buttons on top leave only one of those lists, or what's late or needed soon. Purchases added in Finances are here too until they arrived.
 * The steps, and what is owed to people, are only for who may see Finances: without it, every approved request is ready to order.
 * Budgets live on Finances → Budget; this page only warns when one is over.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { STATUS, esc, fmtDate, fmtMoney, todayISO, sortRows, bindRowLinks, bindSorting, errorBox, softReads, neededSoon, setFlash, stepTag, takeFlash, introText, pageTabs } from '../ui.js';
import { vendorTile } from '../../../shared/look.js';
import { limit } from '../../../shared/limits.js';
import { appTitle, icon } from '../../../shared/icons.js';
import { toast } from '../../../shared/toast.js';
import { fromEarlier } from '../../../shared/open-requests.js';
import { GROUPS, atDeptSince, nextStep, stepForAll, stepOf } from '../ledger.js';
import { BUYING, lateThere, queueOf, reminderText, rights } from '../queue.js';
import { hasBudgets, seesBudgets } from '../workflow.js';
import { budgetLeft, plainMoney } from '../budgetBar.js';
import { listColumns, listSort } from '../listColumns.js';
import { rememberedSort } from './listSortState.js';
import { quickButton } from '../viewBar.js';
import { bindPeek, bindPeekLinks } from '../peek.js';
import { bindReceive, canMark, receivedButton } from './receiveButtons.js';
import { ago, day, daysOnTheWay, isSlow } from '../journey.js';
import { row, rows as rowList, requestCard, mostUrgent, money, date, person, act, openButton, neededStill, whatFrom, sortBar } from '../requestRows.js';
import { handIn, lineName, payBack } from './financePurchases.js';
import { stepChip } from './financeState.js';
import { runSeveral } from './financeSeveral.js';

// The one list that is left by a quick button ('soon', or a group), '' for all. Kept while the page redraws (marking one received), like each list's sort.
let only = '';

const NAMES = Object.fromEntries(GROUPS);
/** To submit is the Treasurer's own step: it shouldn't take longer than 7 days (the owner, 2026-12-29). */
const tooLong = (x) => (x.group === 'to_submit' ? x.days > 7 : lateThere(x.l, todayISO()));

export async function renderTreasurer(el, { config, rerender, params }) {
  const schema = Number(config.schemaVersion);
  const may = rights((p) => auth.can(p), schema);
  const load = softReads();
  const [all, purchases, owing, budgets] = await Promise.all([
    api.listRequests([STATUS.APPROVED, STATUS.ORDERED]),
    may.sees ? load(api.listPurchases(), null, 'the purchases in Finances') : null,
    may.sees && schema >= 149 ? load(api.listOwed({ cards: schema >= 172 }), [], 'who is owed money') : [],
    hasBudgets(config) && seesBudgets() ? load(api.budgetUse(), [], 'the budgets') : [],
  ]);
  const noLedger = load.missed.includes('the purchases in Finances');   // then steps and notes would be wrong
  const org = may.own && schema >= 137 && purchases?.some((p) => !p.request_id && (p.subsystem_id || p.division_id)) ? await load(api.orgTree(), null, 'the list of subsystems') : null;
  // Each request's line on Finances (its step and the Treasurer's note).
  if (purchases) {
    const byRequest = new Map(purchases.filter((p) => p.request_id).map((p) => [p.request_id, p]));
    for (const r of all) Object.assign(r, { purchase: byRequest.get(r.id) || null });
  }
  const queue = queueOf({ requests: purchases ? [...all, ...owing] : all, purchases, season: config.season, may, today: todayISO(),
    orgName: (id) => [...(org?.subsystems || []), ...(org?.divisions || [])].find((x) => x.id === id)?.name || '' });
  for (const x of queue) x.r.editable = !!purchases && (x.r.request_number ? may.notes : may.own);
  const isSoon = (x) => x.group !== 'owed' && neededSoon(x.r);
  const has = (key) => queue.filter((x) => (key === 'soon' ? isSoon(x) : x.group === key));
  const toOrder = all.filter((r) => r.status === STATUS.APPROVED);

  const tight = budgets.filter((b) => b.over || b.near).sort((a, b) => !a.over - !b.over || a.remaining / a.amount - b.remaining / b.amount);

  // From "awaiting delivery" on Today or in the Inbox, or a link to who is owed: start at that list, once.
  const start = { delivery: 'way', owed: 'owed' }[params?.query?.get('show')];
  if (start || !has(only).length) only = '';

  el.innerHTML = `
    ${takeFlash()}
    <div class="page-header">
      <div>
        <h1>${appTitle('orders', 'To order &amp; deliveries')}</h1>
        ${introText('treasurer') ? `<p class="page-intro">${introText('treasurer')}</p>` : ''}
        <div class="list-views oj-quick" role="group" aria-label="Quick lists"></div>
      </div>
    </div>
    ${pageTabs('queue', 'treasurer')}
    ${load.note(noLedger ? 'Steps and notes are left out.' : '')}

    ${tight.length ? `<ul class="budget-chips" aria-label="Budgets that are over or nearly used up">${tight.map((b) => `<li><a href="#/finances/budget/${encodeURIComponent(b.value)}" aria-label="${esc(`${b.value}: ${plainMoney(Math.abs(b.remaining))} ${b.over ? 'over' : 'left in'} its budget`)}">${budgetLeft(b, 0)}</a></li>`).join('')}</ul>` : ''}

    <div id="to-order"></div>
    <div id="in-transit"></div>
    <div id="owed"></div>`;

  // ---- The quick buttons: each leaves one list, pressed again all of them
  const days = limit('needed_soon');
  const quick = [['soon', 'Late or needed soon', days ? `Late or needed within ${days} day${days === 1 ? '' : 's'}` : 'Late or needed today'], ...[...BUYING, 'way', 'owed'].map((k) => [k, NAMES[k]])].filter(([key]) => has(key).length);
  const bar = el.querySelector('.oj-quick');
  bar.innerHTML = quick.map(([key, label, title]) => `<span class="list-view">${quickButton(label, { n: has(key).length, on: only === key, title, attrs: `data-view data-only="${key}"` })}</span>`).join('');

  // ---- The lists
  const batch = may.orders && toOrder.length > 1 ? batchCard(toOrder, config) : null;
  const shown = (key) => (!only || only === key ? has(key) : only === 'soon' ? has(key).filter(isSoon) : []);
  // "$217.20 · 1 from an earlier season": every season's are here, an order from last season is still on its way. Finances and Requests show one season.
  const heading = (key, list, { ico = '', end = '', id = '' } = {}) => {
    const sum = list.reduce((s, x) => s + (key === 'owed' ? x.l.owed : x.r.total), 0), older = fromEarlier(list.filter((x) => x.r.season && x.r.season !== config.season).length);
    return `<div class="oj-head${ico ? '' : ' is-plain'}"${id ? ` id="${id}"` : ''}><h2>${ico ? icon(ico, 18) : ''} ${NAMES[key]} ${list.length ? `<span class="muted">${fmtMoney(sum)}${older ? ` · ${older}` : ''}</span>` : ''}</h2>${end ? `<div class="oj-bar">${end}</div>` : ''}</div>`;
  };
  const sortOf = (name) => { const columns = listColumns(name, config); return { columns, sort: rememberedSort(name, listSort(name, config), columns) }; };
  const sorted = (list, { columns, sort }) => { const at = new Map(list.map((x) => [x.r, x])); return sortRows([...at.keys()], columns, sort).map((r) => at.get(r)); };
  const buys = sortOf('treasurerToOrder'), comes = sortOf('treasurerOrdered');
  const ctx = { config, may };

  const drawBuying = (box) => {
    const keys = BUYING.filter((key) => shown(key).length);
    const many = queue.filter((x) => BUYING.includes(x.group)).length > 1;
    const tools = `${batch ? `<button type="button" class="link-btn small" id="batch-open" aria-expanded="${!batch.hidden}" aria-controls="batch">Bought several in one checkout?</button>` : ''}${many ? sortBar(buys.columns, buys.sort) : ''}`;
    box.innerHTML = keys.map((key, i) => {
      const list = sorted(shown(key), buys);
      const together = key === 'to_submit' && may.steps && schema >= 137 && list.length > 1 ? stepForAll(list.map((x) => x.l)) : null;
      const allOf = together && !together.out.length && list.every((x) => x.l.kind === 'request' || may.own) ? `<button type="button" class="btn btn-sm" data-all-next>${esc(together.label.replace(/^Mark /, `Mark ${list.length === 2 ? 'both' : `all ${list.length}`} `))}</button>` : '';
      const late = key === 'dept' ? list.filter(tooLong).map((x) => x.l) : [];
      const remind = late.length ? `<button type="button" class="btn btn-sm" data-copy="${esc(reminderText(late, config.ledger?.reminder))}" data-copied-label="Copied ✓" title="${late.length === 1 ? 'A message about the one' : `A message about the ${late.length}`} there longer than ${limit('dept_late')} days">Copy a reminder</button>` : '';
      return heading(key, list, { ico: key === 'ready' ? 'cart' : '', end: (i ? '' : tools) + allOf + remind }) + (key === 'ready' ? readyList : stepList)(list, ctx);
    }).join('') || (only ? '' : `${heading('ready', [], { ico: 'cart' })}<div class="empty">No approved requests are waiting to be ordered.</div>`);
    if (batch && keys.length) box.querySelector('.oj-head').after(batch);
  };
  const drawComing = (box) => {
    const list = sorted(shown('way'), comes);
    box.innerHTML = list.length || !only ? heading('way', list, { ico: 'orders', id: 'awaiting', end: has('way').length > 1 ? sortBar(comes.columns, comes.sort) : '' }) + (list.length ? onTheWayList(list, ctx) : '<div class="empty">Nothing is on order right now.</div>') : '';
  };
  const drawOwed = (box) => {
    const list = shown('owed').sort((a, b) => a.l.sortDate.localeCompare(b.l.sortDate));   // who waits longest first
    box.innerHTML = list.length ? heading('owed', list) + owedList(list, ctx) : '';
  };
  const draws = [[el.querySelector('#to-order'), drawBuying, buys], [el.querySelector('#in-transit'), drawComing, comes], [el.querySelector('#owed'), drawOwed]];
  for (const [box, draw, sorting] of draws) {
    bindReceive(box, rerender);
    if (sorting) bindSorting(box, sorting.sort, sorting.columns, () => { draw(box); box.querySelector('[data-sort-select]')?.focus(); });
    bindPeek(box, { ctx: { config, rerender, live: true } });   // a click opens the request beside the list
    bindPeekLinks(box, { ctx: { config, rerender, live: true } });
    draw(box);
  }
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-only]');
    if (!b) return;
    only = only === b.dataset.only ? '' : b.dataset.only;
    bar.querySelectorAll('[data-only]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.only === only)));
    draws.forEach(([box, draw]) => draw(box));
  });
  if (start) {
    history.replaceState(history.state, '', '#/treasurer');
    setTimeout(() => el.querySelector(start === 'way' ? '#awaiting' : '#owed .oj-head')?.scrollIntoView({ block: 'start' }));
  }
  bindRowLinks(el);
  if (batch) bindBatch(el, batch, toOrder, rerender);
  bindNotes(el, queue.map((x) => x.r));
  bindSteps(el, queue, rerender);
}

/** The Treasurer's own note: press it to read or write it. Who can't write here reads it on hover. */
const noteMark = (r) => {
  const note = r.purchase?.notes || '';
  if (!r.editable) return note ? `<span class="oj-note oj-over" role="img" aria-label="${esc(`Note: ${note}`)}" title="${esc(note)}">${icon('comment', 14)}</span>` : '';
  return `<button type="button" class="oj-note oj-over${note ? ' has-note' : ''}" data-note-for="${esc(r.id)}" title="${esc(note || 'Add a note')}" aria-label="${esc(note ? `Note: ${note}` : `Add a note to ${r.request_number || r.title}`)}">${icon('comment', 14)}</button>`;
};
const needed = (r) => date(neededStill(r));
/** A purchase added in Finances opens there, in its panel. */
const placeOf = (x) => (x.l?.kind === 'own' ? { href: `#/finances/purchases?open=${encodeURIComponent(x.l.purchaseId)}` } : {});
/** How long it has waited; who may not see Finances gets its step, where the team shares those. */
const since = (x) => `<span class="oj-step">${!x.l ? stepTag(x.r) : x.days === null || x.days < 0 ? '' : `<span class="oj-since${tooLong(x) ? ' is-late' : ''}" title="Since ${esc(fmtDate(x.since))}">${icon('clock', 13)} ${x.days ? `${x.days} day${x.days === 1 ? '' : 's'}` : 'Today'}</span>`}</span>`;
/** The one button: the next step, or for who can't take it, the request. */
const nextButton = (x, { may }) => {
  const step = x.l && nextStep(x.l);
  const allowed = step && !step.onRequest && (['paid_back', 'handed_in'].includes(step.key) ? may.pays : x.l.kind === 'own' ? may.own : may.steps);
  if (allowed) return `<button type="button" class="btn btn-sm" data-step="${esc(step.key)}" data-key="${esc(x.l.key)}" aria-label="${esc(`${step.label}: ${lineName(x.l)}`)}">${esc(step.label)}</button>`;
  if (x.l?.kind === 'own') return '';
  return openButton(x.r, x.group === 'ready' && may.orders ? 'Open to order' : 'Open');
};
const buyRow = (x, ctx) => row(x.r, { ...placeOf(x), line: [whatFrom(x.r), x.group === 'dept' && atDeptSince(x.l) && `sent ${esc(day(atDeptSince(x.l)))}`].filter(Boolean).join(' · '), more: noteMark(x.r), cells: [person(x.r, { name: false }), since(x), needed(x.r), money(x.r), act(nextButton(x, ctx))] });

/** Ready to order: the one needed soonest is the highlighted card, for who orders. */
function readyList(list, ctx) {
  const first = ctx.may.orders ? mostUrgent(list.filter((x) => x.r.request_number).map((x) => x.r)) : null;
  const top = list.find((x) => x.r === first), rest = list.filter((x) => x !== top);
  return `${top ? requestCard(first, {
    why: 'Order first', chip: neededStill(first), actions: openButton(first, 'Open to order', { primary: true }),
    facts: [whatFrom(first), `${person(first)}${top.l ? stepChip(top.l.status) : stepTag(first)}${noteMark(first)}`],
  }) : ''}${rest.length ? rowList(rest.map((x) => buyRow(x, ctx)), 'buy', top ? 'Then order' : NAMES.ready) : ''}`;
}
/** To submit, and with the department. */
const stepList = (list, ctx) => rowList(list.map((x) => buyRow(x, ctx)), 'buy', NAMES[list[0].group]);

/** On the way: from whom, the ticket, how long ago; red once it takes longer than a delivery should. */
function onTheWayList(list, ctx) {
  return rowList(list.map((x) => {
    const { r } = x, here = r.items.filter((i) => i.arrived_on).length, n = daysOnTheWay(r);
    const line = [esc(r.vendors.join(', ')), r.order?.department_order_number && `<span class="mono">${esc(r.order.department_order_number)}</span>`,
      n !== null && `<span${isSlow(r) ? ' class="late-text"' : ''}>ordered ${ago(n)}</span>`, here && `${here} of ${r.items.length} here`].filter(Boolean).join(' · ');
    return row(r, { ...placeOf(x), line, more: noteMark(r), cells: [person(r, { name: false }), needed(r), money(r), act(r.request_number && canMark(r, ctx.config) ? receivedButton(r, ctx.config) : nextButton(x, ctx))] });
  }), 'way', NAMES.way);
}

/** Bought with somebody's own money and not paid back yet: who, since when, and what they get (less what the shop refunded). */
const owedList = (list, ctx) => rowList(list.map((x) => row(x.r, {
  line: esc([`${x.r.paid_by_name || 'Someone'} paid`, x.r.vendors.join(', '), atDeptSince(x.l) && `handed in ${day(atDeptSince(x.l))}`].filter(Boolean).join(' · ')),
  cells: [person({ ...x.r, requester: x.r.paid_by_name }, { name: false }), since(x), date(''), money({ total: x.l.owed }), act(nextButton(x, ctx))],
})), 'buy', NAMES.owed);

/** The button of a row, and "Mark all sent". Each can be undone from its message. */
function bindSteps(el, queue, rerender) {
  const fail = (err) => toast(err.message, 'bad');
  const move = async (l, to) => {
    const was = l.status;
    l.purchaseId = await api.savePurchase(l.purchaseId, l.purchaseId ? { dept_status: to } : { dept_status: to, request_id: l.request.id });
    await rerender();
    toast(`${lineName(l)}: ${stepOf(to).label}.`, 'ok', { undo: () => api.savePurchase(l.purchaseId, { dept_status: was }).then(rerender).catch(fail) });
  };
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-step], [data-all-next]');
    if (!b) return;
    b.disabled = true;   // a second click waits for the first
    const l = queue.find((x) => x.l?.key === b.dataset.key)?.l;
    try {
      if (b.hasAttribute('data-all-next')) await runSeveral('step', queue.filter((x) => x.group === 'to_submit' && (only !== 'soon' || neededSoon(x.r))).map((x) => x.l), { rerender, showError: fail });
      else if (b.dataset.step === 'paid_back') await payBack(l, { rerender });
      else if (b.dataset.step === 'handed_in') await handIn([l], { rerender });
      else await move(l, b.dataset.step);
    } catch (err) {
      fail(err);
    }
    b.disabled = false;
  });
}

/** Writing a note right in the list; it is saved on the request's line in Finances. */
function bindNotes(el, rows) {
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
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-note-for]');
    if (!btn) return;
    const r = rows.find((x) => x.id === btn.dataset.noteFor);
    const main = btn.closest('.oj-main, .os-next-main');
    const open = main.querySelector('.note-input');
    if (open) return open.focus();
    main.insertAdjacentHTML('beforeend', `<textarea class="note-input oj-over" rows="2" maxlength="2000" aria-label="Treasurer note for ${esc(r.request_number || r.title)}"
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
  const box = document.createElement('div');
  box.innerHTML = `<section class="card batch-order" id="batch" aria-label="Bought several in one checkout" hidden>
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
  return box.firstElementChild;   // one box that stays as it was filled in while the lists around it are drawn again
}

function bindBatch(el, box, toOrder, rerender) {
  const form = box.querySelector('#batch-form');
  el.addEventListener('click', (e) => {
    const opener = e.target.closest('#batch-open');
    if (!opener) return;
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
