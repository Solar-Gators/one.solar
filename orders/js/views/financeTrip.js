/**
 * Finances › a competition (172), #/finances/trips/<id>: what the trip cost so far of what's set aside, every purchase with who
 * bought it, and who is owed what. Opened from the ⋯ menu, and from a line above the tabs while a trip is open. Whoever edits
 * Finances opens, changes and closes trips and marks people paid back; people who only see Finances look.
 *
 * Every number comes from the same lines as the rest of Finances (js/ledger.js). What's added here are the purchases that count
 * nowhere yet: waiting for approval, or without an amount.
 */
import { api } from '../api.js';
import { esc, fmtMoney, fmtDate, todayISO, moreMenu, setFlash, STATUS } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { day } from '../journey.js';
import { askHandIn } from './financePurchases.js';
import { ask } from '../../../shared/ask.js';
import { icon } from '../../../shared/icons.js';
import { bar, emptyPage, face, figures, kindTile } from '../../../shared/look.js';
import { forgetTrips } from '../../../shared/trip-open.js';
import { pickDialog } from '../pickDialog.js';
import { touched } from '../../../shared/half-filled.js';
import { at, track, toAmount } from './financeState.js';
import { KINDS, purchaseOf, stateChips, owedTo, sumOf, tripBudget, budgetNames, startBudget, tripDays, whenBought, moneyWords, plural } from '../trips.js';

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
export const isOpen = (t) => !t.closed_at;
const today = () => todayISO();
/** "On now", "Starts Oct 12", "Closed". */
const standing = (t, over) => (over || !isOpen(t) ? ['Closed', 'gray'] : t.starts_on > today() ? [`Starts ${fmtDate(t.starts_on).replace(/, \d{4}$/, '')}`, 'blue'] : t.ends_on < today() ? ['Over, still open', 'amber'] : ['On now', 'blue']);

/** One line above the tabs of Finances, only while a trip is open. */
export const openTripLine = (trips) => trips.filter(isOpen).map((t) => `<p class="ft-line">${kindTile('purchase', { size: 'sm', name: '' })} <a href="${at(`trips/${t.id}`)}" data-go-trip="${esc(t.id)}"><strong>${esc(t.name)}</strong></a> <span class="muted">${esc(tripDays(t.starts_on, t.ends_on))} · what people buy there themselves</span></p>`).join('');

/** What this trip took of its category, beside what else counts there. */
function headline(t, s, list) {
  const lineOf = new Map(s.lines.filter((l) => l.kind === 'request').map((l) => [l.request.id, l.category]));
  const counted = list.filter((p) => p.status === STATUS.RECEIVED).map((p) => ({ ...p, line: lineOf.get(p.id) || t.category }));
  const waiting = list.filter((p) => p.status === STATUS.SUBMITTED);
  const b = tripBudget(t, counted, s.table.rows, s.budgets.parents);
  const free = Number(t.free_limit);
  const kinds = [...new Set(counted.map((p) => p.kind || 'Other'))].map((k) => [k, sumOf(counted.filter((p) => (p.kind || 'Other') === k))]).sort((x, y) => y[1] - x[1]);
  const over = b.left !== null && b.left < 0;
  const part = (n, name, look = 'main') => ({ n, name, look, says: `${fmtMoney(n)} ${name}` });
  const drawn = b.budget === null ? bar([part(b.spent, 'spent on this trip'), part(Math.max(0, free - b.spent), 'left before purchases need approval', 'rest')], { name: 'This trip', point: true })
    : bar([part(b.inside, 'spent on this trip'), part(b.other, 'other purchases', 'soft'), part(Math.max(0, b.left), 'left', 'rest')], { name: t.category, point: true });
  const usedUp = free > 0 && b.spent >= free;
  return `<section class="card ft-head">${figures([
    { lead: true, label: 'Spent here', value: fmtMoney(b.spent), barHtml: drawn, noteHtml: b.budget === null ? `${esc(t.category)} has no budget yet`
      : `of ${fmtMoney(b.budget)} set aside in <a href="${at(`budget/${encodeURIComponent(t.category)}`)}" data-go-category="${esc(t.category)}">${esc(t.category)}</a>` },
    b.budget !== null && { label: over ? 'Over the budget' : 'Left in the category', value: fmtMoney(Math.abs(b.left)), bad: over, note: b.other > 0 ? `after ${fmtMoney(b.other)} of other purchases` : '' },
    free > 0 && { label: 'Still free without approval', value: fmtMoney(Math.max(0, free - b.spent)), note: `of ${fmtMoney(free)}` }])}
    ${kinds.length > 1 ? `<p class="ft-kinds small">${kinds.map(([k, n]) => `<span>${esc(k)} <strong class="num">${fmtMoney(n)}</strong></span>`).join('')}</p>` : ''}
    ${usedUp || !(free > 0) || waiting.length ? `<p class="ft-free small">${usedUp ? 'New purchases wait for a Chief Engineer or the Treasurer.' : free > 0 ? '' : 'Every purchase waits for a Chief Engineer or the Treasurer.'}
      ${waiting.length ? ` <a href="${esc(s.approvals)}">${plural(waiting.length, 'purchase')} (${fmtMoney(sumOf(waiting))}) ${waiting.length === 1 ? 'is' : 'are'} waiting</a>` : ''}</p>` : ''}</section>`;
}

const row = (p) => {
  const under = [p.what ? p.kind : '', p.shop, whenBought(p.paid_on, p.created_at)].filter(Boolean).join(' · ');
  return `<li class="ft-row"><a href="#/requests/${esc(p.number)}">${face(p.name, { size: 'lg', alone: false })}
    <span class="ft-what"><span><strong>${esc(p.what || 'Something bought')}</strong> <span class="muted">${esc(p.name)}</span></span><span class="muted small">${esc(under)}</span></span>
    <span class="ft-chips">${stateChips(p)}</span><span class="num ft-amount">${esc(moneyWords(p))}</span></a></li>`;
};

/** " · handed in Nov 9", or how many of them are. */
const handedWords = (x) => {
  const there = x.ready.filter((p) => p.handed_in_on).map((p) => p.handed_in_on).sort();
  return there.length ? ` · ${there.length < x.ready.length ? `${there.length} ` : ''}handed in ${esc(day(there[0]))}` : '';
};
/** One line per person, with everything that can be paid back in one press. */
function owedHTML(list, s) {
  const people = owedTo(list);
  const back = list.filter((p) => p.paid_back_on);
  if (!people.length && !back.length) return '';
  return `<section class="ft-owed"><div class="ft-title"><h3>Owed to people</h3>${people.length ? `<span class="muted num">${fmtMoney(sumOf(people, (x) => x.amount + x.missingAmount))}</span>` : ''}</div>
    ${people.length ? `<ul class="card ft-rows">${people.map((x, n) => `<li class="ft-row"><div>${face(x.name, { size: 'lg', alone: false })}
      <span class="ft-what"><strong>${esc(x.name)}</strong><span class="muted small">${x.ready.length ? plural(x.ready.length, 'purchase') : 'Nothing to pay back yet'}${handedWords(x)}</span></span>
      <span class="ft-chips">${x.missing.length ? `<span class="chip-tone tone-amber" title="${esc(x.missing.map((p) => p.what).join(', '))}">${x.ready.length ? `${x.missing.length} more without a receipt, ${fmtMoney(x.missingAmount)}` : `${plural(x.missing.length, 'purchase')} without a receipt, ${fmtMoney(x.missingAmount)}`}</span>` : ''}</span>
      <span class="num ft-amount">${x.amount ? fmtMoney(x.amount) : ''}</span>
      ${s.mayPay && x.toHandIn.length ? `<button type="button" class="btn btn-sm" data-hand="${n}" aria-label="${esc(`Mark what ${x.name} paid handed in`)}">Mark handed in</button>` : ''}${s.mayPay && x.ready.length ? `<button type="button" class="btn btn-sm" data-pay="${n}" aria-label="${esc(`Mark ${x.name} paid back`)}">Mark paid back</button>` : ''}</div></li>`).join('')}</ul>` : '<p class="muted">Everyone is paid back.</p>'}
    ${back.length ? `<p class="muted small">${fmtMoney(sumOf(back, (p) => p.paid_back_amount))} paid back so far, for ${plural(back.length, 'purchase')}.</p>` : ''}</section>`;
}

/** Every trip of the season, when more than one or none is there. */
function listHTML(s) {
  const mayOpen = s.canEdit;
  if (!s.trips.length) return emptyPage({ icon: 'cart', title: 'No competitions yet', text: 'Open one before the team leaves. People can then add what they buy themselves, with a photo of the receipt, and you see who is owed what.',
    actionHtml: mayOpen ? '<button type="button" class="btn" data-new-trip>Open a competition…</button>' : '' });
  return `<div class="ft-title"><h2>Competitions</h2>${mayOpen ? '<button type="button" class="btn" data-new-trip>Open a competition…</button>' : ''}</div>
    <ul class="card ft-rows">${s.trips.map((t) => {
    const [says, tone] = standing(t, s.over);
    return `<li class="ft-row"><a href="${at(`trips/${t.id}`)}" data-go-trip="${esc(t.id)}"><span class="ft-what"><strong>${esc(t.name)}</strong><span class="muted small">${esc(tripDays(t.starts_on, t.ends_on))}</span></span>
      <span class="ft-chips"><span class="chip-tone tone-${tone}">${esc(says)}</span></span><span class="num ft-amount">${fmtMoney(sumOf(s.lines.filter((l) => l.request?.trip_id === t.id && l.status === 'received')))}</span></a></li>`;
  }).join('')}</ul>`;
}

export function drawTrips(box, s) {
  const trip = s.trip;
  if (!trip) {
    box.innerHTML = listHTML(s);
  } else {
    const owed = new Map(s.lines.filter((l) => l.kind === 'request').map((l) => [l.request.id, l.pay === 'owed' ? l.owed : 0]));
    const list = s.tripRequests.filter((r) => r.status !== STATUS.CANCELLED).map((r) => purchaseOf(r, owed.get(r.id) ?? null));
    const first = (p) => (p.status === STATUS.SUBMITTED ? 0 : 1);
    const shown = [...list].sort((a, b) => first(a) - first(b));
    const [says, tone] = standing(trip, s.over);
    const receipts = list.some((p) => p.status === STATUS.RECEIVED);
    box.innerHTML = `<div class="ft-page"><div class="ft-title"><div><h2>${esc(trip.name)} <span class="chip-tone tone-${tone}">${esc(says)}</span></h2><p class="muted">${esc(tripDays(trip.starts_on, trip.ends_on))}</p></div>
        <div class="card-actions">${receipts ? `<button type="button" class="btn" data-receipts>${icon('file', 16)} All receipts</button>` : ''}
          ${s.canEdit ? moreMenu([`<button type="button" data-edit-trip>Change this competition…</button>`, `<button type="button" data-close-trip>${isOpen(trip) ? 'Close it' : 'Open it again'}</button>`,
    s.tripRequests.length ? '' : '<button type="button" data-delete-trip>Delete it…</button>', '<button type="button" data-new-trip>Open another competition…</button>', s.trips.length > 1 ? `<a href="${at('trips')}" data-go-trip="">All competitions</a>` : ''], 'More about this competition') : ''}</div></div>
      ${isOpen(trip) && !s.over && trip.ends_on < today() && s.canEdit ? `<p class="ft-over muted">The trip is over. Once everyone has added their receipts, close it so nothing new comes in.</p>` : ''}
      ${headline(trip, s, list)}
      ${owedHTML(list, s)}
      <section><div class="ft-title"><h3>What was bought</h3><span class="muted">${list.length ? plural(list.length, 'purchase') : ''}</span></div>
      ${shown.length ? `<ul class="card ft-rows">${shown.map(row).join('')}</ul>` : `<p class="muted">Nothing yet. ${isOpen(trip) ? 'Everyone on the team finds "I bought something" in + Create, and on Today during the trip.' : ''}</p>`}</section></div>`;
    box.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => payBack(owedTo(list)[Number(b.dataset.pay)], trip, s)));
    box.querySelectorAll('[data-hand]').forEach((b) => b.addEventListener('click', () => {
      const x = owedTo(list)[Number(b.dataset.hand)];
      askHandIn(x.toHandIn.map((p) => ({ id: p.id, number: p.number, description: p.what })), s, { title: `Mark what ${x.name} paid handed in?`, paid: x.toHandIn.map((p) => p.paid_on) });
    }));
    box.querySelector('[data-receipts]')?.addEventListener('click', (e) => allReceipts(e.target.closest('button'), trip, list, s));
  }
  box.querySelectorAll('[data-new-trip]').forEach((b) => b.addEventListener('click', () => editTrip(null, s)));
  box.querySelector('[data-edit-trip]')?.addEventListener('click', () => editTrip(trip, s));
  box.querySelector('[data-close-trip]')?.addEventListener('click', () => closeTrip(trip, s));
  box.querySelector('[data-delete-trip]')?.addEventListener('click', async () => {
    if (!(await ask({ title: `Delete ${trip.name}?`, text: 'Nobody added anything to it.', ok: 'Delete', danger: true }))) return;
    await track(api.deleteTrip(trip.id)).then(() => (forgetTrips(), setFlash(`${trip.name} is deleted.`), s.go({ tab: 'trips', trip: '' })), (err) => s.showError(err));
  });
}

async function closeTrip(t, s) {
  const closing = isOpen(t);
  try {
    await track(api.closeTrip(t.id, closing));
    forgetTrips();
    await s.rerender();
    toast(closing ? `${t.name} is closed. Nothing new can be added.` : `${t.name} is open again.`, 'ok', { undo: () => api.closeTrip(t.id, !closing).then(() => (forgetTrips(), s.rerender())).catch((err) => toast(err.message, 'bad')) });
  } catch (err) {
    s.showError(err);
  }
}

function payBack(x, trip, s) {
  return pickDialog({ title: `Mark ${x.name} paid back?`, ok: 'Mark paid back',
    body: `<p><strong class="num">${fmtMoney(x.amount)}</strong> for ${plural(x.ready.length, 'purchase')}.${x.missing.length ? ` <span class="muted">${x.missing.length === 1 ? 'One without a receipt stays' : `${x.missing.length} without a receipt stay`} owed.</span>` : ''}</p>
      <div class="field"><label for="ft-on">The day they were paid</label><input id="ft-on" type="date" name="on" value="${today()}" min="${esc(x.ready.map((p) => p.paid_on).sort().at(-1) || '')}" max="${today()}"></div>`,
    read: async (form) => {
      const done = await track(api.payBackTrip(trip.id, x.person, form.elements.on.value || today(), x.amount));
      s.rerender().then(() => toast(`${x.name} was paid back ${fmtMoney(done.amount)}`, 'ok', { undo: () => api.undoPayBackTrip(done.ids).then(s.rerender).catch((err) => toast(err.message, 'bad')) }));
      return done;
    } });
}

/** The list and every receipt in one PDF. A receipt that is a PDF itself can't go inside: it's saved beside it. */
async function allReceipts(btn, trip, list, s) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = 'Getting the receipts…';
  try {
    const { receiptsFile } = await import('../receiptsFile.js');
    const counted = list.filter((p) => p.status === STATUS.RECEIVED).sort((a, b) => String(a.paid_on).localeCompare(String(b.paid_on)) || a.created_at.localeCompare(b.created_at));
    const { missed } = await receiptsFile({ trip, season: s.season, purchases: counted, read: api.receiptFile });
    if (missed.length) toast(`Saved. ${plural(missed.length, 'receipt')} couldn't be read; the list says which.`, 'bad');
    else toast('Saved the list and the receipts.');
  } catch (err) {
    s.showError(err);
  } finally {
    btn.disabled = false;
    btn.innerHTML = label;
  }
}

/**
 * Opening one, or changing it. Only budgets that exist can be picked: the last trip's to begin with, or none. The kinds start as the
 * categories under it with the same names.
 */
export async function editTrip(t, s) {
  const parents = s.budgets.parents || {};
  const under = (cat) => (cat ? s.categories.filter((c) => same(parents[c] ?? s.table.rows.find((r) => same(r.category, c))?.parent, cat)) : []);
  const budgets = budgetNames(s.table.rows);
  if (!t && !budgets.length) {   // nothing to count it toward
    const go = await ask({ title: 'Set a budget first', text: `A competition counts toward a budget, and ${s.season} has none yet.${s.canBudget ? '' : ' Whoever sets the budgets can add one.'}`, ok: s.canBudget ? 'Edit budgets' : 'OK', cancel: s.canBudget ? 'Cancel' : '' });
    return void (go && s.canBudget && s.go({ tab: 'budget', edit: true }));
  }
  const names = (cat) => [...new Set([cat, ...under(cat), ...budgets].filter(Boolean))];
  const last = t ? null : await api.lastTrip().catch((err) => (console.error(err), null));
  const start = t?.category || startBudget(last, budgets, last ? s.nowCalled(last.season) : undefined);
  const lineFor = (kind, cat) => under(cat).find((c) => same(c, kind)) || cat;
  const kindRow = (k, cat) => `<li class="ft-kind"><input name="kind" value="${esc(k.name)}" maxlength="40" aria-label="Kind" autocomplete="off" placeholder="e.g. Tools"><span class="muted small">counts toward</span>
    <select name="line" aria-label="Counts toward">${k.line ? '' : '<option value="" selected>The trip\'s budget</option>'}${[...new Set([k.line, ...names(cat)].filter(Boolean))].map((c) => `<option${same(c, k.line) ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select><button type="button" class="icon-btn" data-less aria-label="Remove ${esc(k.name || 'this kind')}">&times;</button></li>`;
  const kinds = t ? t.kinds : KINDS.map((name) => ({ name, line: lineFor(name, start) }));
  return pickDialog({ title: t ? `Change ${t.name}` : 'Open a competition', ok: t ? 'Save' : 'Open it',
    body: `<p class="muted small">${t ? 'What was bought already keeps the category it counts toward.' : 'Until you close it, everyone on the team can add what they buy themselves.'}</p>
      <div class="form-grid"><div class="field span-2"><label for="ft-name">Name <span class="req">*</span></label><input id="ft-name" name="name" required maxlength="80" autocomplete="off" placeholder="e.g. Competition 2027" value="${esc(t?.name || '')}"></div>
      <div class="field"><label for="ft-from">First day <span class="req">*</span></label><input id="ft-from" name="from" type="date" required value="${esc(t?.starts_on || '')}"></div>
      <div class="field"><label for="ft-to">Last day <span class="req">*</span></label><input id="ft-to" name="to" type="date" required value="${esc(t?.ends_on || '')}"></div>
      <div class="field"><label for="ft-cat">Budget category <span class="req">*</span></label><select id="ft-cat" name="category" required>${start ? '' : '<option value="" selected disabled>Pick a budget…</option>'}${
        [...new Set([...budgets, start].filter(Boolean))].map((c) => `<option value="${esc(c)}"${c === start ? ' selected' : ''}>${esc(c)}${budgets.includes(c) ? '' : ' (no budget yet)'}</option>`).join('')}</select></div>
      <div class="field"><label for="ft-free">No approval up to ($) <span class="req">*</span></label><input id="ft-free" name="free" required inputmode="decimal" autocomplete="off" value="${t ? Number(t.free_limit) : ''}" aria-describedby="ft-free-hint"></div>
      <p class="hint span-2" id="ft-free-hint">For the whole trip together. Once it's used up, new purchases wait for a Chief Engineer or the Treasurer. People aren't told the amount.</p></div>
      <fieldset class="field"><legend>Kinds people pick from</legend><ul class="ft-kinds-edit">${kinds.map((k) => kindRow(k, start)).join('')}</ul><button type="button" class="link-btn" data-more-kinds>+ Add a kind</button></fieldset>`,
    onOpen: (form) => {
      const ul = form.querySelector('.ft-kinds-edit');
      const dialog = form.closest('dialog');
      dialog.classList.add('ft-dialog');
      form.addEventListener('click', (e) => {
        if (e.target.closest('[data-less]')) (e.target.closest('li').remove(), touched(dialog));
        if (e.target.closest('[data-more-kinds]')) {
          ul.insertAdjacentHTML('beforeend', kindRow({ name: '', line: form.elements.category.value }, form.elements.category.value));
          ul.lastElementChild.querySelector('input').focus();
        }
      });
      // another category: kinds that followed the old one follow the new one
      let was = start;
      form.elements.category.addEventListener('change', (e) => {
        const cat = e.target.value;
        if (!cat) return;
        ul.innerHTML = [...ul.children].map((li) => {
          const name = li.querySelector('[name="kind"]').value, line = li.querySelector('[name="line"]').value;
          return kindRow({ name, line: same(line, lineFor(name, was)) ? lineFor(name, cat) : line }, cat);
        }).join('');
        was = cat;
      });
    },
    read: async (form) => {
      const f = form.elements;
      const free = toAmount(f.free.value);
      if (free === null || free === '') throw new Error('Say up to what amount nobody has to approve. 0 means every purchase waits.');
      const id = await track(api.saveTrip(t?.id || null, { name: f.name.value.trim(), starts_on: f.from.value, ends_on: f.to.value, category: f.category.value, free_limit: free, seen: t?.updated_at,
        kinds: [...form.querySelectorAll('.ft-kind')].map((li) => ({ name: li.querySelector('[name="kind"]').value.trim(), line: li.querySelector('[name="line"]').value })).filter((k) => k.name) }));
      forgetTrips();
      (t ? s.rerender() : s.go({ tab: 'trips', trip: id })).then(() => toast(t ? 'Saved.' : `${f.name.value.trim()} is open.`));
      return id;
    } });
}
