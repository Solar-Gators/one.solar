/**
 * Finances → Purchases: a line for each purchase, in groups by what it needs next (To submit, With the department, On the
 * way, Done), with a button that does it. On top the money in three steps: to submit, on the way, done; press one for its list. "Newest first" and the other sorts are plain lists; people who may
 * only look, and seasons that are over, always get those, without the buttons. What came after a season ended is a group of its own on top. Pick a purchase for everything else about it
 * (financePanel.js), tick several to change them together (financeSeveral.js). The rows are also used on a category's page
 * (financeCategory.js).
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, fmtMoney, fmtDate, setFlash, askText, cancelNotes, todayISO } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { STEPS, COMMITTED, SPENT, NO_CATEGORY, GROUPS, groupOf, moneyOf, linesIn, nextStep, stepForAll, stepOf } from '../ledger.js';
import { seasonYears, monthsOf, monthIn } from '../financeMath.js';
import { listBar, bindListBar, rememberedFilters } from '../listBar.js';
import { quickButton, viewField } from '../viewBar.js';
import { kindTile, vendorTile } from '../../../shared/look.js';
import { icon } from '../../../shared/icons.js';
import { view, at, clearFilters, track, saving, showBoxError, stepChip } from './financeState.js';
import { monthName, plural, whole } from './financeParts.js';
import { tooBig } from './financeAdd.js';
import { panelHTML, bindPanel } from './financePanel.js';
import { severalBar, runSeveral } from './financeSeveral.js';

const SORTS = [['next', "What's next"], ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['category', 'By category'], ['cost', 'Highest cost']];
/** Waiting too long, in amber: 30 days on the way; to submit is the Treasurer's own step and shouldn't take longer than 7 (the owner, 2026-12-29). */
const tooLong = (status, days) => (status === 'to_submit' ? days > 7 : status === 'ordered' && days >= 30);
const picked = new Set();   // the ticked lines (their keys)

export const lineName = (l) => l.description || (l.number ? `Request ${l.number}` : 'New purchase');
/** Files on a request need request.order or request.review; on a purchase, finances.edit. The database checks it too. */
export const mayAttach = (l, s) => !s.over && (l.kind === 'request' ? auth.can('request.order') || auth.can('request.review') : auth.can('finances.edit') && !!l.purchaseId);
const daysSince = (date, today) => Math.round((Date.parse(today) - Date.parse(date)) / 864e5);
const forWhom = (l) => (l.kind === 'request' ? l.request.subsystem : l.orgName) || '';
export const vendorOf = (l) => (l.kind === 'request' ? (l.request.vendors || []).join(', ') : l.vendor) || '';

/** One change after another: the second change to a purchase needs to know the first one's version (and that it's there). */
export function saveLine(l, fields) {
  const before = saving;
  return track(before.then(async () => {
    try {
      if (l.purchaseId) await api.savePurchase(l.purchaseId, fields);
      else l.purchaseId = await api.savePurchase(null, { ...fields, request_id: l.request.id });
      return true;
    } catch (err) {
      showBoxError(err);
      return false;
    }
  }));
}

/** To another step, with an Undo. */
export async function moveTo(l, key, s) {
  const was = l.status;
  if (!(await saveLine(l, { dept_status: key }))) return false;
  await s.rerender();
  toast(`${lineName(l)}: ${stepOf(key).label}.`, 'ok', {
    undo: () => api.savePurchase(l.purchaseId, { dept_status: was }).then(s.rerender).catch((err) => toast(err.message, 'bad')),
  });
  return true;
}

/** 149: the department has paid somebody back for what they bought. on: which day, today when not said. */
export async function payBack(l, s, on = todayISO()) {
  try {
    const done = await track(api.markPaidBack(l.request.id, on, l.owed));
    await s.rerender();
    toast(`${done.name || 'They'} ${done.name ? 'was' : 'were'} paid back ${fmtMoney(done.amount)}`, 'ok', { undo: () => undoPayBack(l, s) });
  } catch (err) {
    if (err.conflict) await s.rerender();   // somebody else marked it, or its cost changed: show how it is now
    toast(err.message, 'bad');
  }
}
export const undoPayBack = (l, s) => track(api.undoPaidBack(l.request.id)).then(s.rerender).catch((err) => toast(err.message, 'bad'));

/** A file for one purchase: picked (no file given), or dropped on the panel. */
export async function addReceipt(l, s, file = null) {
  const one = file || (await pickFile());
  if (!one) return;
  if (tooBig(one)) return void s.showError(new Error(tooBig(one)));
  try {
    const request = l.kind === 'request';
    await track(api.uploadAttachment(request ? 'request' : 'purchase', request ? l.request.id : l.purchaseId, one));
    await s.rerender();
    toast(`Added "${one.name}" to ${lineName(l)}.`);
  } catch (err) {
    s.showError(err);
  }
}
export const pickFile = () => new Promise((done) => {
  const box = document.createElement('input');
  box.type = 'file';
  box.accept = '.pdf,image/*';
  box.dataset.receiptPicker = '';
  box.hidden = true;
  document.body.append(box);
  const end = (file) => (box.remove(), done(file));
  box.addEventListener('change', () => end(box.files[0] || null));
  box.addEventListener('cancel', () => end(null));
  box.click();
});

/** Cancelling a request asks why, and tells whoever asked for it. */
export async function cancelLine(l, s) {
  const facts = await api.cancelFacts(l.request.id).catch((err) => (console.error(err), null));   // cancelling works without it
  const reason = await askText({ title: `Cancel ${l.number}?`, warn: cancelNotes(facts).join(' '), label: `Why is "${l.description}" cancelled?`, hint: `${l.request.requester || 'The requester'} is told.`, placeholder: 'e.g. Found spares in the shop', ok: 'Cancel request', cancel: 'Keep it', danger: true, multiline: true });
  if (!reason?.trim()) return;
  try {
    await api.cancelRequest(l.request.id, reason);
    setFlash(`${l.number} cancelled. Put it back from the request if that was a mistake.`);
    await s.rerender();
  } catch (err) {
    s.showError(err);
  }
}

// ---- A row ------------------------------------------------------------------------------------

/** The button for what a purchase needs next, or ''. A season that's over doesn't ask for anything. */
export function nextButton(l, s) {
  if (!s.canEdit || s.over) return '';
  const step = nextStep(l);
  if (step?.onRequest) return `<a class="btn btn-sm" href="#/requests/${esc(l.number)}" title="Done on the request itself: it records the ${step.key === 'ordered' ? 'date and order number' : 'date and where it is'}">${esc(step.label)} ↗</a>`;
  if (step) return `<button type="button" class="btn btn-sm" data-next="${esc(step.key)}" aria-label="${esc(`${step.label}: ${lineName(l)}`)}">${esc(step.label)}</button>`;
  return '';
}
/** 149: where paying somebody back is at, instead of the step. */
export const payChip = (l) => `<span class="step-chip step-${l.pay === 'owed' ? 'lightgreen' : 'teal'}">${{ owed: 'To be paid back', back: 'Paid back', none: 'Refunded', card: 'Team card' }[l.pay]}</span>`;
/**
 * cols: which columns, in order: pick, name, category, status, since, date, cost, next. chip: false where the group
 * already says the status. tile: with the vendor's letters in front.
 */
export function purchaseRow(l, s, { cols, chip = true, on = false, tile = false }) {
  const days = l.date ? daysSince(l.date, s.today) : -1;
  const late = s.over ? 'muted' : 'is-late';
  const about = [l.number, l.pay ? `${l.request.paid_by_name || 'Someone'} paid` : vendorOf(l), forWhom(l) && `for ${forWhom(l)}`].filter(Boolean).join(' · ');
  const cell = {
    pick: () => `<td class="fp-pick"><input type="checkbox" data-tick ${picked.has(l.key) ? 'checked' : ''} aria-label="Pick ${esc(lineName(l))}"></td>`,
    name: () => `<td class="fp-name${tile ? ' has-tile' : ''}">${tile ? `<span class="fp-tile" aria-hidden="true">${vendorTile(vendorOf(l))}</span>` : ''}<button type="button" data-open title="${esc(lineName(l))}">${esc(lineName(l))}</button><span title="${esc(about)}">${esc(about) || '&nbsp;'}</span></td>`,
    category: () => `<td class="fp-cat"><a href="${at(`budget/${encodeURIComponent(l.category || NO_CATEGORY)}`)}" data-go-category="${esc(l.category)}" title="${esc(l.category || 'No category')}">${esc(l.category || 'No category')}</a></td>`,
    status: () => `<td class="fp-status">${s.over && l.amount < 0 ? '<span class="step-chip step-lightgreen">Refund</span>' : chip ? (l.pay ? payChip(l) : stepChip(l.status)) : ''}</td>`,
    since: () => `<td class="fp-since">${days >= 0 && l.status !== 'cancelled' ? `<span class="${tooLong(l.status, days) ? late : 'muted'}" title="Since ${esc(fmtDate(l.date))}">${days ? plural(days, 'day') : 'Today'}</span>` : ''}</td>`,
    date: () => `<td class="fp-date muted">${l.date ? fmtDate(l.date) : 'No date'}</td>`,
    cost: () => `<td class="num fp-cost"><strong>${l.amount === null ? '' : fmtMoney(l.amount)}</strong></td>`,
    next: () => `<td class="fp-next">${nextButton(l, s)}</td>`,
  };
  return `<tr data-line="${esc(l.key)}"${l.purchaseId ? ` data-purchase="${esc(l.purchaseId)}"` : ''} class="${on ? 'is-selected' : ''}${l.status === 'cancelled' ? ' is-cancelled' : ''}">${cols.map((c) => cell[c]()).join('')}</tr>`;
}
const HEADS = { pick: '<th class="fp-pick"><span class="sr-only">Pick</span></th>', name: '<th>Purchase</th>', category: '<th class="fp-cat">Category</th>', status: '<th class="fp-status">Status</th>', since: '<th class="fp-since" title="Counted from the purchase date">Since</th>',
  date: '<th class="fp-date">Date</th>', cost: '<th class="num fp-cost">Cost</th>', next: '<th class="fp-next">Next</th>' };
/** The table they go in needs the class is-buys: its columns are as wide as what is in them, and the name gets the rest. */
export const purchaseHead = (cols) => `<thead><tr>${cols.map((c) => HEADS[c]).join('')}</tr></thead>`;

/** The buttons in a row, wherever the row is. Returns true when the click was one of them. */
export function rowClick(e, l, s) {
  const b = e.target.closest('[data-next]');
  if (!b || !l) return false;
  b.disabled = true;   // a second click waits for the first
  (b.dataset.next === 'paid_back' ? payBack(l, s) : moveTo(l, b.dataset.next, s)).finally(() => { b.disabled = false; });
  return true;
}

// ---- The list ---------------------------------------------------------------------------------

export function drawPurchases(box, s) {
  const { canEdit, categories, lines } = s;
  const asks = canEdit && !s.over;   // says what's next
  const several = canEdit && s.schema >= 137;   // changing several is one database call (137)
  const sorts = asks ? SORTS : SORTS.slice(1);
  const sort = sorts.some(([k]) => k === view.sort) ? view.sort : sorts[0][0];
  for (const k of picked) if (!lines.some((l) => l.key === k)) picked.delete(k);
  if (!several) picked.clear();
  const isDept = (l) => groupOf(l) === 'dept';
  const statusIs = (l, st) => (st === '@owed' ? l.pay === 'owed' : st === '@spent' ? SPENT.has(l.status) : st === '@waiting' ? COMMITTED.has(l.status) : st === '@dept' ? isDept(l) : st === '@done' ? groupOf(l) === 'done' : st === '@never' ? !SPENT.has(l.status) : l.status === st);

  const shown = () => {
    const words = view.q.toLowerCase().split(/\s+/).filter(Boolean);
    const inCategory = view.category ? new Set(linesIn(lines, s.table.rows, view.category)) : null;   // what's under it too, so the list adds up to its budget row
    const list = lines.filter((l) => (!view.status || statusIs(l, view.status)) && (!inCategory || inCategory.has(l))
      && (!view.when || (monthIn(s.season, l.date) || 'none') === view.when)
      && words.every((w) => [l.description, l.number, l.category, l.dept, l.orderNumber, l.notes, vendorOf(l), forWhom(l), l.request?.paid_by_name].join(' ').toLowerCase().includes(w)));
    const newest = (a, b) => !a.date - !b.date || b.sortDate.localeCompare(a.sortDate);   // no date: at the end
    return list.sort({ next: newest, newest, oldest: (a, b) => !a.date - !b.date || a.sortDate.localeCompare(b.sortDate),
      category: (a, b) => a.category.localeCompare(b.category) || newest(a, b), cost: (a, b) => (b.amount || 0) - (a.amount || 0) }[sort]);
  };
  const filtered = () => !!(view.q || view.status || view.category || view.when);
  const isOpen = (l) => !!view.open && (view.open === l.key || (l.purchaseId && view.open === `p:${l.purchaseId}`));

  // ---- What the list looks like: groups, months, or plain
  const allCols = [...(several ? ['pick'] : []), 'name', 'category', 'status', sort === 'next' ? 'since' : 'date', 'cost', ...(asks ? ['next'] : [])];
  let cols = allCols;
  const owedSum = (list) => `${list.length} · <span class="num">${fmtMoney(list.reduce((t, l) => t + l.owed, 0))}</span>`;
  // the amount too, where the steps above don't have it: they count every purchase, not what a filter leaves
  const inSteps = (key) => !filtered() && steps.some((x) => x.status === ({ way: 'ordered', done: '@done' }[key] || key));
  const sum = (list, key) => { const m = moneyOf(list); return inSteps(key) ? m.count : `${m.count} · <span class="num">${fmtMoney(m.total)}</span>`; };
  // A tick box in a group's heading ticks the lines shown under it, and only those: `groups` has which ones, by its number.
  let groups = [];
  const heading = (inside, cls = '', list = [], name = '') => {
    const tick = several && list.length ? `<input type="checkbox" data-tick-group="${groups.push(list.map((l) => l.key)) - 1}" aria-label="${esc(`Pick ${list.length === 1 ? 'the one' : `all ${list.length}`} in ${name}`)}">` : '';
    return `<tr class="fp-group${cls}"><td colspan="${cols.length}"><div>${tick ? inside.replace(/<strong>.*?<\/strong>/, (title) => `<label class="fp-group-pick">${tick}${title}</label>`) : inside}</div></td></tr>`;
  };
  const drawGroups = () => box.querySelectorAll('[data-tick-group]').forEach((b) => {
    const keys = groups[b.dataset.tickGroup], n = keys.filter((k) => picked.has(k)).length;
    b.checked = n === keys.length;
    b.indeterminate = n > 0 && n < keys.length;
  });
  const rows = (list, chip = true) => list.map((l) => purchaseRow(l, s, { cols, chip, on: isOpen(l), tile: true })).join('');
  const byMonth = (list) => [...new Set(list.map((l) => l.date.slice(0, 7)))].map((k) => {
    const of = list.filter((l) => l.date.slice(0, 7) === k);
    const m = moneyOf(of);
    return heading(`<span><strong>${k ? monthName(k) : 'No date'}</strong> ${plural(m.count, 'purchase')}</span><span class="num">${fmtMoney(m.total)}</span>`, ' is-month', of, k ? monthName(k) : 'No date') + rows(of);
  }).join('');
  const months = (list) => {
    const after = s.over ? list.filter(s.isAfter) : [];
    if (!after.length) return byMonth(list);
    const m = moneyOf(after);
    return heading(`<span><strong>After it ended</strong> ${plural(m.count, 'purchase')}</span><span class="num">${fmtMoney(m.total)}</span>`, '', after, 'After it ended') + rows(after) + byMonth(list.filter((l) => !s.isAfter(l)));
  };
  const grouped = (list) => GROUPS.map(([key, label]) => {
    const of = list.filter((l) => groupOf(l) === key);
    if (!of.length) return key === 'owed' && s.owedBefore?.length && !filtered() ? heading('<span><strong>Owed to people</strong></span>') + earlier() : '';
    const folds = key === 'done' || key === 'cancelled';
    const folded = folds && view.folded[key] && !filtered();   // looking for something: nothing stays hidden
    const all = several && key === 'to_submit' && of.length > 1 ? stepForAll(of) : null;
    return heading(`<span><strong>${label}</strong> ${key === 'cancelled' ? of.length : key === 'owed' ? owedSum(of) : sum(of, key)}</span>${all && !all.out.length ? `<button type="button" class="btn btn-sm" data-all-next>${esc(all.label.replace(/^Mark /, `Mark all ${of.length} `))}</button>` : ''}${
      folds && !filtered() ? `<button type="button" class="link-btn" data-fold="${key}" aria-expanded="${!folded}">${folded ? `Show them${key === 'done' ? ', by month' : ''} ▸` : 'Hide them ▾'}</button>` : ''}`, '', folded ? [] : of, label)
      + (folded ? '' : key === 'done' ? months(of) : rows(of, !['owed', 'to_submit', 'way', 'cancelled'].includes(key)))
      + (key === 'owed' ? earlier() : '');
  }).join('');
  // 149: a season can end before everybody is paid back. That stays on this list until it's done.
  const earlier = () => (s.owedBefore || []).map((x) => `<tr class="fp-earlier"><td colspan="${cols.length}">${x.n} from ${esc(x.season)} ${x.n === 1 ? 'is' : 'are'} still owed · <a href="#/finances/${encodeURIComponent(x.season)}/purchases">Open ${esc(x.season)}</a></td></tr>`).join('');

  // ---- The money moving through three steps: each is its list, with everything else off; pressed again, all of them.
  // The other lists somebody opens a lot are small buttons under it. A season that's over has only those.
  const wait = (list) => Math.max(0, ...list.filter((l) => l.date).map((l) => daysSince(l.date, s.today)));
  const steps = s.over || !lines.length ? [] : [['to_submit', 'send', 'to submit'], ['ordered', 'truck', 'on the way'], ['@done', 'check', 'done']].map(([status, ico, says]) => {
    const list = lines.filter((l) => statusIs(l, status));
    return { status, ico, says, n: list.length, total: moneyOf(list).total, days: status === '@done' ? 0 : wait(list) };
  });
  const quick = [
    ...(steps.length ? [] : [{ label: 'All', status: '', n: lines.length }]),
    { label: 'Owed to people', status: '@owed', n: lines.filter((l) => l.pay === 'owed').length },
    ...(asks ? [{ label: 'With the dept', status: '@dept', n: lines.filter(isDept).length }] : []),
    ...(s.over ? [{ label: 'Never bought', status: '@never', n: lines.filter((l) => !SPENT.has(l.status)).length }] : []),
  ];
  const isOn = (x) => view.status === x.status && !view.q && !view.category && !view.when;
  const drawQuick = () => {
    const { quickList: at, stepList } = document.activeElement?.dataset || {};
    const bar = box.querySelector('[data-steps]');
    if (bar) {
      bar.innerHTML = steps.map((x, i) => `<button type="button" class="fp-step" data-step-list="${i}" aria-pressed="${isOn(x)}">${kindTile(x.ico, { name: '' })}
        <span class="fp-step-sum"><strong title="${esc(fmtMoney(x.total))}">${whole(x.total)}</strong> <span>${x.n} ${x.says}</span></span>${x.days ? ` <span class="os-date${tooLong(x.status, x.days) ? ' is-soon' : ''}">${icon('clock', 13)} longest ${plural(x.days, 'day')}</span>` : ''}</button>`).join('');
      if (stepList !== undefined) bar.querySelector(`[data-step-list="${stepList}"]`)?.focus();
    }
    const host = box.querySelector('[data-quick]');
    host.innerHTML = quick.map((x, i) => (x.n || isOn(x) || !x.status ? `<span class="list-view">${quickButton(x.label, { n: x.n, on: isOn(x), attrs: `data-view data-quick-list="${i}"` })}</span>` : '')).join('');
    if (at !== undefined) host.querySelector(`[data-quick-list="${at}"]`)?.focus();
  };
  const drawBar = () => {
    const list = lines.filter((l) => picked.has(l.key));
    box.querySelector('[data-several-host]').innerHTML = list.length ? severalBar(list, s) : '';
    drawGroups();
  };
  const drawList = () => {
    drawQuick();
    groups = [];
    const list = shown();
    // no column of empty cells: under To submit and On the way the heading says the status already
    const says = (l) => ['dept', 'done'].includes(groupOf(l)) && !(groupOf(l) === 'done' && view.folded.done && !filtered());
    cols = sort !== 'next' || list.some(says) ? allCols : allCols.filter((c) => c !== 'status');
    const table = box.querySelector('.fp-table');
    const had = table.contains(document.activeElement) && document.activeElement;
    const at = had && [had.closest('[data-line]')?.dataset.line, ['open', 'tick', 'next'].find((k) => k in had.dataset)];
    table.innerHTML = list.length
      ? `${purchaseHead(cols)}<tbody id="ledger-body">${sort === 'next' ? grouped(list) : ['newest', 'oldest'].includes(sort) ? months(list) : rows(list)}</tbody>`
      : `<tbody id="ledger-body"><tr><td class="muted sheet-empty">${lines.length ? 'Nothing matches.' : s.over ? `Nothing was bought in ${esc(s.season)}.` : 'No purchases yet this season. Approved requests show up here on their own.'}</td></tr>${lines.length || !asks ? '' : earlier()}</tbody>`;
    if (at?.[0] && at[1]) table.querySelector(`[data-line="${CSS.escape(at[0])}"] [data-${at[1]}]`)?.focus();
    const count = box.querySelector('[data-list-count]');
    count.textContent = `${list.length === lines.length ? lines.length : `${list.length} of ${lines.length}`} · ${fmtMoney(moneyOf(list).total)}`;
    count.title = 'Total not counting cancelled';
    box.querySelector('.fin-tools').classList.toggle('is-filtered', filtered());
    drawBar();
  };

  // ---- The panel: only for a purchase that was picked
  const openLine = (l, { focus = false } = {}) => {
    const was = view.open;
    view.open = l ? (l.purchaseId ? `p:${l.purchaseId}` : l.key) : '';
    const side = box.querySelector('#ledger-panel');
    side.hidden = !l;
    side.dataset.line = l ? l.key : '';
    box.querySelector('.ledger-split').classList.toggle('has-panel', !!l);
    const rowsNow = [...box.querySelectorAll('#ledger-body tr[data-line]')];
    rowsNow.forEach((tr) => tr.classList.toggle('is-selected', !!l && tr.dataset.line === l.key));
    side.innerHTML = l ? panelHTML(l, s) : '';
    if (!focus) return;
    if (l) side.querySelector('[data-panel-close]').focus();
    else rowsNow.find((tr) => was === tr.dataset.line || was === `p:${tr.dataset.purchase}`)?.querySelector('[data-open]').focus();
  };

  const count = (test) => lines.filter(test).length;
  const filters = [
    { key: 'status', label: 'Step', all: 'Any step', options: [...(s.over ? [['@never', `Never bought (${count((l) => !SPENT.has(l.status))})`]] : []), ['@waiting', `Approved, not ordered (${count((l) => COMMITTED.has(l.status))})`], ['@dept', `With the department (${count(isDept)})`], ['@spent', `Bought (${count((l) => SPENT.has(l.status))})`], ...(s.over ? [] : [['@done', `Done (${count((l) => groupOf(l) === 'done')})`]]),
      ...STEPS.filter((x) => !x.hidden || lines.some((l) => l.status === x.key)).map((x) => [x.key, `${x.label} (${count((l) => l.status === x.key)})`])] },
    { key: 'category', label: 'Category', all: 'All categories', options: [...categories.map((c) => [c, c]), ...(lines.some((l) => !l.category) ? [[NO_CATEGORY, 'No category']] : [])] },
    ...(seasonYears(s.season) ? [{ key: 'when', label: 'Month', all: 'All season', options: [...monthsOf(s.season).map((m) => [m, monthName(m)]), ['none', 'No date']] }] : [])];
  const inOrder = () => (sort === sorts[0][0] ? [] : [sorts.find(([k]) => k === sort)[1].toLowerCase()]);   // named on the View button
  if (!view.remembered) Object.assign(view, rememberedFilters('finances-purchases', filters), { remembered: true });
  box.innerHTML = `
    ${steps.length ? '<div class="card fp-steps" role="group" aria-label="Steps" data-steps></div>' : ''}
    <div class="fin-tools">${listBar({ q: view.q, placeholder: s.over ? `Search ${s.season}` : 'Search', filters, values: view, searchAttr: 'id="ledger-q" data-list-q',
        quick: '<div class="list-views" role="group" aria-label="Quick lists" data-quick></div>', also: inOrder(),
        look: viewField('Sort by', `<select id="ledger-sort" aria-label="Sort by">${sorts.map(([k, l]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`) })}</div>
    <div class="ledger-split fp-split">
      <div class="card fp-card"><table class="fp-table is-buys"></table></div>
      <aside class="card ledger-panel fin-panel" id="ledger-panel" aria-label="The picked purchase" hidden></aside>
    </div>
    <div data-several-host></div>`;

  bindListBar(box, { id: 'finances-purchases', filters, values: view, also: inOrder, onChange: drawList });
  const lineOf = (node) => lines.find((l) => l.key === node.closest('[data-line]')?.dataset.line);
  const together = (what, list) => void runSeveral(what, list, s, () => {
    picked.clear();
    if (box.isConnected) drawList();   // done: the ticks and their bar go right away, not after the redraw
  });

  box.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'ledger-sort') {
      view.sort = t.value;
      const fresh = box.cloneNode(false);   // other columns: drawn again, with nothing bound twice
      box.replaceWith(fresh);
      drawPurchases(fresh, s);
      return fresh.querySelector('.view-menu > summary').focus();
    }
    if (t.matches('[data-tick]')) {
      const { key } = lineOf(t);
      if (t.checked) picked.add(key);
      else picked.delete(key);
      drawBar();
    }
    if (t.matches('[data-tick-group]')) {
      const keys = new Set(groups[t.dataset.tickGroup]);
      for (const k of keys) t.checked ? picked.add(k) : picked.delete(k);
      ticks().forEach((b) => { if (keys.has(lineOf(b).key)) b.checked = t.checked; });
      drawBar();
    }
  });
  // Shift and a click ticks (or unticks) everything between this one and the last one, as in Workbench
  const ticks = () => [...box.querySelectorAll('#ledger-body [data-tick]')];
  let last = '';
  box.addEventListener('mousedown', (e) => { if (e.shiftKey && e.target.matches('[data-tick]')) e.preventDefault(); });   // no text selected
  box.addEventListener('click', (e) => {
    if (!e.target.matches('[data-tick]')) return;
    const all = ticks(), here = all.indexOf(e.target), from = all.findIndex((b) => lineOf(b).key === last);
    if (e.shiftKey && from >= 0) {
      for (const b of all.slice(Math.min(here, from), Math.max(here, from) + 1)) {
        b.checked = e.target.checked;
        picked[b.checked ? 'add' : 'delete'](lineOf(b).key);
      }
    }
    last = lineOf(e.target).key;   // (the change event after this draws the bar)
  });
  box.addEventListener('input', (e) => {
    if (e.target.id !== 'ledger-q') return;
    view.q = e.target.value;
    drawList();
  });
  box.addEventListener('click', (e) => {
    const l = e.target.closest('#ledger-body') && lineOf(e.target);
    if (l) {
      if (rowClick(e, l, s) || e.target.closest('a, input, .fp-pick')) return;
      return openLine(l, { focus: e.detail === 0 });   // Enter on the name: on into the panel
    }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.fold) {
      view.folded[b.dataset.fold] = !view.folded[b.dataset.fold];
      if (view.folded[b.dataset.fold]) lines.filter((x) => groupOf(x) === b.dataset.fold).forEach((x) => picked.delete(x.key));   // out of sight: not changed with the rest
      drawList();
      return box.querySelector(`[data-fold="${b.dataset.fold}"]`)?.focus();
    }
    if (b.hasAttribute('data-all-next')) return together('step', shown().filter((x) => x.status === 'to_submit'));
    if (b.dataset.several) {
      if (b.dataset.several !== 'clear') return together(b.dataset.several, lines.filter((x) => picked.has(x.key)));
      picked.clear();
      return drawList();
    }
    if (b.dataset.quickList || b.dataset.stepList) {
      const x = b.dataset.stepList ? steps[b.dataset.stepList] : quick[b.dataset.quickList];
      const off = isOn(x) && !!steps.length;
      clearFilters();
      view.status = off ? '' : x.status;
      box.querySelector('#ledger-q').value = '';
      const pick = box.querySelector('[data-filter="category"]');   // changed in the bar, so its chips follow
      pick.value = '';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && view.open && e.target.closest('#ledger-panel')) (e.preventDefault(), openLine(null, { focus: true }));
  });
  bindPanel(box, s, { lineOf, redraw: drawList, close: () => openLine(null, { focus: true }) });
  drawList();
  openLine(lines.find(isOpen) || null);
}
