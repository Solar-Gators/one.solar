/**
 * Finances → Purchases: the panel for the picked purchase. How far along it is and its next step, what's left in its category,
 * everything there is to change about it, and a place to drop its files. Under 1240 px it slides over the list.
 */
import { api } from '../api.js';
import { esc, fmtMoney, fmtDate, setFlash, selfApprovedTag, todayISO, refundedSoFar, tooMuchBack } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { STEPS, COMMITTED, SPENT, atDeptSince, findCategory, countsIn, stepChoices, STANDARD_STEPS, refundLeft, refundOf, refundText } from '../ledger.js';
import { lateThere } from '../queue.js';
import { day } from '../journey.js';
import { pickDialog } from '../pickDialog.js';
import { openAttachmentsDialog } from '../attachments.js';
import { at, track, showBoxError, stepChip, rowMenu, toAmount } from './financeState.js';
import { whole, useBar, plural } from './financeParts.js';
import { orgOptions, orgFields } from './financeAdd.js';
import { suggestNames } from '../suggestNames.js';
import { wholeDay } from '../dayBox.js';
import { endedBand } from '../seasonMenu.js';
import { saveLine, moveTo, addReceipt, cancelLine, nextButton, mayAttach, vendorOf, lineName, payBack, undoPayBack, handIn, undoHandIn } from './financePurchases.js';
import { companyName, vendorTile } from '../../../shared/look.js';

const SHORT = { sent: 'Sent', dept_approved: 'Approved' };
const input = (f, value, attrs = '') => `<input data-f="${f}" value="${esc(value ?? '')}" ${attrs}>`;

/** The steps it goes through, with the one it's at. */
function progress(l) {
  if (l.pay && !['none', 'card'].includes(l.pay)) {   // 149: somebody's own money
    const names = ['Approved', 'Owed', ...(l.handedOn || (l.handedOn === null && l.pay === 'owed') ? ['Handed in'] : []), 'Paid back'];   // 196: the step between can be skipped
    const at = l.pay === 'owed' ? (l.handedOn ? 2 : 1) : names.length - 1;
    return `<ol class="fin-steps" aria-label="How far along it is">${names.map((x, i) => `<li class="${i < at ? 'is-done' : i === at ? 'is-now' : ''}"${i === at ? ' aria-current="step"' : ''}>${x}</li>`).join('')}</ol>`;
  }
  // Cancelled, Paid, or a step of the team's own that counts as bought: nothing comes before or after it
  if (l.status === 'cancelled' || (SPENT.has(l.status) && !['ordered', 'received'].includes(l.status))) return `<p>${stepChip(l.status)}</p>`;
  const all = STEPS.filter((x) => x.key === l.status || (!x.hidden && (x.counts === 'pipeline' || ['ordered', 'received'].includes(x.key))));
  const at = all.findIndex((x) => x.key === l.status);
  const label = (x) => (SHORT[x.key] && STANDARD_STEPS.find((y) => y.key === x.key).label === x.label ? SHORT[x.key] : x.label);
  return `<ol class="fin-steps" aria-label="How far along it is">${all.map((x, i) => `<li class="${i < at ? 'is-done' : i === at ? 'is-now' : ''}"${i === at ? ' aria-current="step"' : ''}>${esc(label(x))}</li>`).join('')}</ol>`;
}
/** 149: paying somebody back, or that it's done. Also in a season that ended: the money can come later. */
function payRow(l, s) {
  const who = esc(l.request.paid_by_name || 'the person who paid');
  if (l.pay === 'card') return `<p class="muted small">${who[0].toUpperCase()}${who.slice(1)} bought it with the team card, so nobody is owed anything.</p>`;   // 172
  if (l.pay === 'none') return `<p class="muted small">The shop refunded all of it, so ${who} isn't owed anything.</p>`;
  if (l.pay === 'back') return `<div class="fin-row"><span>The department paid ${who} back on <strong>${fmtDate(l.request.paid_back_on)}</strong>.</span>${s.mayPay ? '<button type="button" class="link-btn" data-undo-paid>Undo</button>' : ''}</div>`;
  const less = l.refunded ? `<p class="muted small">${fmtMoney(l.owed)} is owed: the shop refunded the rest.</p>` : '';
  // 196: first it is handed in to the department; that can be skipped
  if (l.handedOn === null && s.mayPay) return `<div class="fin-row fin-pay"><label class="field"><span>Handed in, or paid back, on</span><input type="date" data-paid-on value="${todayISO()}" min="${esc(l.request.paid_on || '')}" max="${todayISO()}"></label><button type="button" class="btn" data-hand-in>Mark handed in</button><button type="button" class="btn btn-ghost" data-pay-back>Mark paid back</button></div>${less}`;
  const handed = l.handedOn ? `<div class="fin-row"><span${lateThere(l, s.today) ? ' class="is-late"' : ''}>With the department since <strong>${esc(day(l.handedOn))}</strong></span>${s.mayPay ? '<button type="button" class="link-btn" data-undo-handed>Undo</button>' : ''}</div>` : '';
  return handed + (s.mayPay ? `<div class="fin-row fin-pay"><label class="field"><span>The department paid them on</span><input type="date" data-paid-on value="${todayISO()}" min="${esc(l.request.paid_on || '')}" max="${todayISO()}"></label><button type="button" class="btn" data-pay-back>Mark paid back</button></div>${less}`
    : `<p class="muted small">${who[0].toUpperCase()}${who.slice(1)} isn't paid back yet.</p>${less}`);
}
/** What it does to its category's budget. */
function effect(l, s) {
  const r = l.category && findCategory(s.table.rows, l.category);
  const says = l.refund ? `${esc(l.refund.number || 'Its order')} doesn't count any more, so this refund isn't taken off on top.` : l.status === 'cancelled' ? "It's cancelled, so it isn't counted." : l.amount === null ? "It's counted once it has a cost." : s.over ? `It counts in ${esc(s.season)}.` : 'This purchase is already counted.';
  if (!r) return `<div class="fin-effect"><span class="muted">${l.category ? says : 'No category yet, so no budget counts it.'}</span></div>`;
  return `<div class="fin-effect"><div class="fin-row"><a href="${at(`budget/${encodeURIComponent(r.category)}`)}" data-go-category="${esc(r.category)}"><strong>${esc(r.category)} ›</strong></a><span>${
    r.left === null ? '<span class="muted">No budget</span>' : `<strong class="${r.left < 0 ? 'is-bad' : ''}">${r.left < 0 ? `${whole(-r.left)} over` : `${whole(r.left)} ${s.over ? 'not used' : 'left'}`}</strong> <span class="muted">of ${whole(r.budget)}</span>`}</span></div>
    ${useBar(r)}<span class="muted">${says}</span></div>`;
}

export function panelHTML(l, s) {
  const { canEdit, schema } = s;
  const own = l.kind === 'own';
  const mine = own && canEdit;
  const files = s.fileCount(l);
  const line = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const moved = !own && l.category !== l.answer;
  const category = mine || (canEdit && schema >= 20)
    ? input('category', l.category, `list="fin-categories" maxlength="80" aria-label="Category" placeholder="${esc((!own && l.answer) || 'Pick or type one')}"${own ? '' : ` title="${esc(moved ? `Moved here by the Treasurer. The request says ${l.answer ? `"${l.answer}"` : 'nothing'}; clear this box to go back to it.` : 'From the request. Type another category to count it there instead.')}"`}`)
    : esc(l.category || 'None');
  const onRequest = !own && ['Received', 'Cancelled'].includes(l.request.status);
  const steps = !onRequest && !l.refund;   // a refund whose order was cancelled has no step until the order is put back
  const refunds = canEdit && countsIn(l) === 'spent' && refundLeft(l) > 0;
  const org = !s.org || !(mine || l.orgName) ? '' : mine
    ? `<select data-f="org" aria-label="Subsystem"><option value="">Not said</option>${orgOptions(s.org, l.org)}${l.org && !l.orgName ? `<option value="x:${esc(l.org)}" selected>One that was removed</option>` : ''}</select>` : esc(l.orgName);
  return `${s.over ? endedBand({ season: s.season, now: s.now, small: true }) : ''}<div class="ledger-panel-head"><div>${mine
    ? `${input('description', l.description, 'class="fin-panel-name" maxlength="300" placeholder="What was bought" aria-label="What was bought"')}${input('amount', l.amount === null ? '' : fmtMoney(l.amount), 'class="fin-panel-cost" inputmode="decimal" placeholder="$0.00" aria-label="Cost"')}`
    : `<h2>${esc(lineName(l))}</h2><p class="fin-panel-cost">${l.amount === null ? 'No cost yet' : fmtMoney(l.amount)}</p>`}</div>
      <button type="button" class="icon-btn" data-panel-close aria-label="Close">&times;</button></div>
    ${own ? '' : `<p><a href="#/requests/${esc(l.number)}">Open ${esc(l.number)}</a>${selfApprovedTag(l.request)}</p>`}
    ${progress(l)}
    ${l.pay ? payRow(l, s) : canEdit ? `<div class="fin-row">${nextButton(l, s)}${onRequest ? '<span class="muted small">Its step is changed on the request.</span>' : !steps ? '' : '<button type="button" class="link-btn" data-other-step aria-haspopup="menu" aria-expanded="false">Another step ▾</button>'}</div>` : ''}
    ${effect(l, s)}
    <dl>
      ${line('Refunded so far', refundedSoFar(l))}
      ${line('Category', category)}
      ${line('For', own ? org : esc(l.request.subsystem || ''))}
      ${line('Vendor', mine && schema >= 137 ? `<span class="os-tile-in">${l.vendor ? vendorTile(l.vendor, { size: 'sm', name: '' }) : ''}${input('vendor', l.vendor, 'maxlength="120" placeholder="Who sold it" aria-label="Vendor"')}</span>` : companyName(l.kind === 'request' ? l.request.vendors?.[0] : l.vendor, esc(vendorOf(l))))}
      ${own ? '' : line(l.pay ? 'Paid by' : 'Asked by', esc((l.pay && l.request.paid_by_name) || l.request.requester || ''))}
      ${line(l.pay ? 'Paid on' : 'Date', mine ? input('purchased_on', l.date, 'type="date" aria-label="Date"') : l.date ? fmtDate(l.date) : 'None')}
      ${l.pay || !atDeptSince(l) ? '' : line('Sent', `<span${lateThere(l, s.today) ? ' class="is-late"' : ''}>${esc(day(l.sentOn))}</span>`)}
      ${l.pay ? '' : line('Order #', mine ? input('order_number', l.orderNumber, `aria-label="Order #" maxlength="60"${countsIn(l) === 'pipeline' ? ' placeholder="Comes when it\'s ordered"' : ''}`) : esc(l.orderNumber))}
      ${line('M/E', esc(l.dept))}
      ${line('Notes', canEdit ? `<textarea data-f="notes" rows="2" maxlength="2000" aria-label="Notes">${esc(l.notes || '')}</textarea>` : esc(l.notes))}
    </dl>
    ${files ? `<button type="button" class="btn btn-sm" data-files>📎 ${plural(files, 'file')}</button>` : ''}
    ${mayAttach(l, s) ? `<div class="fin-drop" data-drop>📎 Drop ${files ? 'another file' : 'a file'} here, or <button type="button" class="link-btn" data-add-receipt>pick a file</button>${files ? '' : ' or <button type="button" class="link-btn" data-files>paste a link</button>'}</div>` : ''}
    ${refunds || mine ? `<div class="ledger-panel-foot">${refunds ? '<button type="button" class="btn btn-sm" data-refund>Record a refund…</button>' : ''}${mine ? '<button type="button" class="btn btn-sm btn-ghost danger-link" data-delete>Delete</button>' : ''}</div>` : ''}
    ${canEdit ? `<datalist id="fin-categories">${s.categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>` : ''}`;
}

/** Any step, from the panel: the ones this purchase can have, and for a request what's done on the request itself. */
function otherSteps(l, s) {
  const to = (x) => ({ label: x.label, run: () => moveTo(l, x.key, s) });
  if (l.kind === 'own') return stepChoices((x) => x.key !== l.status && (x.key !== 'paid' || s.schema >= 22), l.status).map(to);
  const ordered = l.request.status === 'Ordered';
  const onIt = (label) => ({ label, run: () => { location.hash = `#/requests/${l.number}`; } });
  return [...(ordered ? [onIt('Received… (on the request)')] : [...stepChoices((x) => COMMITTED.has(x.key) && x.key !== l.status, l.status).map(to), onIt('Ordered… (on the request)')]),
    ...(s.schema >= (ordered ? 25 : 24) ? [{ label: 'Cancelled… (asks why)', danger: true, run: () => cancelLine(l, s) }] : [])];
}

/** A refund comes from the same store, for the same subsystem. */
function refundFor(l, s) {
  if (s.schema < 137) return {};
  const division = s.org?.divisions.some((d) => d.id === l.org);
  return { vendor: vendorOf(l), ...(l.org ? { division_id: division ? l.org : '', subsystem_id: division ? '' : l.org } : l.request?.subsystem_id ? { subsystem_id: l.request.subsystem_id } : {}) };
}
async function refund(l, s) {
  const left = refundLeft(l);
  const before = l.refunded > 0;   // some of it came back already
  const once = {};   // this window's own refund (api.addPurchaseOnce)
  const done = await pickDialog({ title: `Refund for ${l.number || `"${l.description}"`}`, ok: 'Record it',
    body: `<div class="form-grid"><div class="field"><label for="rf-amount">Money back ($) <span class="req">*</span></label><input id="rf-amount" name="amount" inputmode="decimal" required value="${esc(left.toFixed(2))}"></div>
        <div class="field"><label for="rf-date">Date</label><input id="rf-date" name="date" type="date" value="${todayISO()}"></div>
        <div class="field span-2"><label for="rf-note">Why</label><input id="rf-note" name="note" maxlength="300" placeholder="e.g. Two cells arrived damaged"></div></div>
      ${before ? `<p class="hint"><strong>${fmtMoney(l.refunded)} of its ${fmtMoney(l.amount)} was refunded already.</strong></p>` : ''}<p class="hint">Adds a line of its own with a minus amount${l.category ? `, so ${esc(l.category)} gets it back` : ''}. The original purchase stays as it was.</p>`,
    read: async (f) => {
      const amount = toAmount(f.elements.amount.value);
      if (!amount || Number(amount) <= 0) throw new Error('Enter an amount more than $0.');
      const no = tooMuchBack(l, Number(amount));
      if (no) throw new Error(no);
      await api.addPurchaseOnce(once, { season: s.season, description: refundText(l.description, l.number), amount: `-${amount}`, category: l.category,
        dept: l.dept, order_number: l.orderNumber, ...refundFor(l, s), purchased_on: f.elements.date.value || todayISO(), dept_status: 'received', notes: f.elements.note.value.trim(), ...refundOf(l) });
      return `Refund of ${fmtMoney(Number(amount))} recorded.`;
    } });
  if (!done) return;
  setFlash(done);
  await s.rerender();
}

/** A date being typed reports a change for every digit ("0002-11-05"): only the one it ends on is saved. False for the others. */
const settled = (box) => new Promise((done) => {
  box.dispatchEvent(new Event('typed-on'));
  const end = (ok) => {
    clearTimeout(timer);
    box.removeEventListener('blur', last);
    box.removeEventListener('typed-on', more);
    done(ok);
  };
  const last = () => end(true);
  const more = () => end(false);
  const timer = setTimeout(() => (!box.value || wholeDay(box.value)) && last(), 900);   // a half-typed year waits for its other digits
  box.addEventListener('blur', last);
  box.addEventListener('typed-on', more);
});

export function bindPanel(box, s, { lineOf, redraw, close }) {
  const side = box.querySelector('#ledger-panel');
  // (the panel is drawn again for every purchase, so the box is a new one each time)
  side.addEventListener('focusin', (e) => e.target.matches('[data-f="vendor"]:not([role])') && suggestNames(e.target, { kinds: ['vendor', 'bought'], label: 'Vendors' }));
  side.addEventListener('change', async (e) => {
    const t = e.target;
    const { f } = t.dataset;
    const l = f && lineOf(t);
    if (!l) return;
    if (t.type === 'date') {
      if (!(await settled(t))) return;
      if (t.value && !wholeDay(t.value)) return showBoxError(new Error('Check the year of that date: it isn\'t saved.'));
    }
    let value = t.value.trim();
    // 079: a request's category is its Budget line, on the request itself (kept in its History).
    if (f === 'category' && l.kind === 'request' && s.budgets.field === 'budget_line') {
      t.defaultValue = t.value;
      try {
        await track(api.setRequestBudgetLine(l.request.id, value));
      } catch (err) {
        t.value = t.defaultValue = l.category;
        return showBoxError(err);
      }
      return s.rerender();
    }
    // Typing the request's own answer again (or nothing) goes back to following it.
    if (f === 'category' && l.kind === 'request' && value.toLowerCase() === l.answer.toLowerCase()) value = '';
    if (f === 'amount') {
      value = toAmount(value);
      if (value === null) return showBoxError(new Error(`"${t.value}" isn't a number.`));
      t.value = value;
    }
    if (f === 'org' && value.startsWith('x:')) return;
    if (t.type !== 'date') t.defaultValue = t.value;   // being saved, so no longer "being typed" if Enter left the cursor here
    if (!(await saveLine(l, f === 'org' ? orgFields(value) : { [f]: value }))) return;
    if (['amount', 'category', 'purchased_on'].includes(f)) return s.rerender();   // totals change
    if (f === 'org') Object.assign(l, { org: value.slice(2), orgName: value ? t.selectedOptions[0].text.replace(/^All of /, '') : '' });
    else l[f === 'order_number' ? 'orderNumber' : f] = value;
    redraw();
  });
  side.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    const l = b && lineOf(b);
    if (!l) return;
    if (b.hasAttribute('data-panel-close')) return close();
    if (b.dataset.next) {
      b.disabled = true;
      return void moveTo(l, b.dataset.next, s).finally(() => { b.disabled = false; });
    }
    if (b.hasAttribute('data-undo-paid')) {
      b.disabled = true;
      return void undoPayBack(l, s);
    }
    if (b.hasAttribute('data-undo-handed')) {
      b.disabled = true;
      return void undoHandIn([l.request.id], s);
    }
    if (b.hasAttribute('data-hand-in')) {
      b.disabled = true;
      return void handIn([l], s, side.querySelector('[data-paid-on]').value || todayISO()).finally(() => { b.disabled = false; });
    }
    if (b.hasAttribute('data-pay-back')) {
      b.disabled = true;
      return void payBack(l, s, side.querySelector('[data-paid-on]').value || todayISO()).finally(() => { b.disabled = false; });
    }
    if (b.hasAttribute('data-add-receipt')) return void addReceipt(l, s);
    if (b.hasAttribute('data-other-step')) return rowMenu(b, otherSteps(l, s));
    if (b.hasAttribute('data-refund')) return void refund(l, s);
    if (b.hasAttribute('data-files')) {
      const request = l.kind === 'request';
      let changed = false;
      openAttachmentsDialog({ title: `Files · ${l.number || lineName(l)}`, kind: request ? 'request' : 'purchase', ownerId: request ? l.request.id : l.purchaseId, canEdit: mayAttach(l, s),
        onChange: () => { changed = true; }, onClose: () => changed && s.rerender() });
    } else if (b.hasAttribute('data-delete')) {
      try {
        await api.deletePurchase(l.purchaseId);
        await s.rerender();
        toast(`Deleted "${l.description || 'a purchase'}".`, 'ok', {
          undo: () => api.undoDelete('purchase', l.purchaseId).then(s.rerender).catch((err) => toast(err.message, 'bad')),
        });
      } catch (err) {
        s.showError(err);
      }
    }
  });
  // a receipt dropped anywhere on the panel
  const zone = () => side.querySelector('[data-drop]');
  side.addEventListener('dragover', (e) => {
    if (!zone() || ![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    zone().classList.add('is-over');
  });
  side.addEventListener('dragleave', (e) => !side.contains(e.relatedTarget) && zone()?.classList.remove('is-over'));
  side.addEventListener('drop', (e) => {
    const l = lineOf(side);
    if (!zone() || !l || !e.dataTransfer.files.length) return;
    e.preventDefault();
    zone().classList.remove('is-over');
    addReceipt(l, s, e.dataTransfer.files[0]);
  });
}
