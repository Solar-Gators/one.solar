/**
 * Finances → Funding → "Edit funding" ("See sources" for people who only look): a line for each place money comes from: what's
 * in, what's to come, and how late it is. Its payments, sponsor cards and note open under it. "+ Money in" records a payment
 * on its day (104), which is what the months are drawn from. A source's name opens its own page
 * (financeSource.js). "Done" goes back to Funding.
 */
import { api } from '../api.js';
import { esc, fmtMoney, fmtDate, moreMenu, setFlash } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { pickDialog } from '../pickDialog.js';
import { pressToChange } from '../logoPages.js';
import { suggestNames } from '../suggestNames.js';
import { kindTile, vendorTile, companyName } from '../../../shared/look.js';
import { fundAmounts } from '../ledger.js';
import { isFundInKind } from '../sponsorMeans.js';
import { BOARD, sourceKey } from '../financeMath.js';
import { whole, plural } from './financeParts.js';
import { sourceLink } from './financeFlow.js';

const FUND_KINDS = ['University allocation', 'Donations', 'Department', 'Sponsorship', 'Grant', 'Fundraiser', 'Other'];
const amountOf = (v, { blank = '' } = {}) => {
  const t = String(v ?? '').replace(/[$,\s]/g, '');
  if (!t) return blank;
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) throw new Error(`"${v}" isn't an amount. Type it like 2500 or 2500.50.`);
  return t;
};
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/** [tone, words] for when a source's money comes. */
export function fundWhen(s, expected, received, on) {
  if (received >= expected && received > 0) return ['is-ok', 'All in'];
  if (expected < 0) return ['is-near', 'Carried over'];   // 107: last season's shortfall
  if (!expected) return ['', ''];
  if (s.over) return ['', received > 0 ? 'Not all of it came' : "Didn't come"];
  if (on && on < s.today) return ['is-near', `${plural(daysBetween(on, s.today), 'day')} late`];
  return ['', on ? `Due ${fmtDate(on)}` : 'No date'];
}

/** What can be done with a source, for the table and for its own page: click(button) does what the button's data- says. */
export function fundActions(s, { afterEdit = null, afterDelete = null } = {}) {
  const { funds, season, today, rerender, showError } = s;
  const dated = s.schema >= 104;
  const paymentsOf = (f) => s.payments.filter((p) => p.fund_id === f.id);
  /** What came in before payments were listed one by one: the total, minus the ones listed. */
  const before = (f) => Math.round(((Number(f.received) || 0) - paymentsOf(f).reduce((t, p) => t + Number(p.amount), 0)) * 100) / 100;

  const editFund = async (f) => {
    const listed = f ? paymentsOf(f).reduce((t, p) => t + Number(p.amount), 0) : 0;
    const old = f ? before(f) : 0;
    const val = (v) => esc(v ?? '');
    const done = await pickDialog({ title: f ? `Edit ${f.name}` : 'Add a source', ok: f ? 'Save' : 'Add it',
      onOpen: (form) => suggestNames(form.elements.name, { kinds: ['fund'], label: 'Funding sources' }),
      body: `<div class="form-grid fin-add-form">
        <div class="field span-2"><label for="fd-name">Where it comes from <span class="req">*</span></label><div class="os-tile-in">${f?.name ? vendorTile(f.name, { size: 'sm', name: '' }) : ''}<input id="fd-name" name="name" required maxlength="120" value="${val(f?.name)}" placeholder="e.g. Student Government"></div></div>
        <div class="field"><label for="fd-kind">Type</label><input id="fd-kind" name="kind" maxlength="40" list="fd-kinds" value="${val(f?.kind)}" placeholder="e.g. Donations"><datalist id="fd-kinds">${[...FUND_KINDS, 'In-kind (parts or services)'].map((k) => `<option value="${esc(k)}">`).join('')}</datalist></div>
        <div class="field"><label for="fd-expected">How much we expect ($)</label><input id="fd-expected" name="expected" inputmode="decimal" value="${f?.expected === null || !f ? '' : val(Number(f.expected).toFixed(2))}"></div>
        <div class="field"><label for="fd-by">Expected by</label><input id="fd-by" name="by" type="date" value="${val(f?.expected_on)}"></div>
        ${!dated || old || (f && !listed) ? `<div class="field"><label for="fd-old">${listed ? 'Received before the payments listed ($)' : 'Received already ($)'}</label><input id="fd-old" name="old" inputmode="decimal" value="${old ? old.toFixed(2) : ''}"></div>
        <div class="field"><label for="fd-old-on">On</label><input id="fd-old-on" name="oldOn" type="date" value="${val(f?.received_on)}"></div>` : ''}
        <div class="field span-2"><label for="fd-notes">Notes</label><textarea id="fd-notes" name="notes" rows="2" maxlength="2000">${val(f?.notes)}</textarea></div></div>
        ${dated ? `<p class="hint">${f ? 'New money goes under "+ Money in", so it keeps its date.' : 'Record what comes in with "+ Money in" on its line.'}</p>` : ''}`,
      read: async (form) => {
        const el = form.elements;
        const fields = { name: el.name.value.trim(), kind: el.kind.value.trim(), expected: amountOf(el.expected.value), expected_on: el.by.value, notes: el.notes.value.trim() };
        if (el.old) Object.assign(fields, { received: ((Number(amountOf(el.old.value, { blank: '0' })) || 0) + listed).toFixed(2), received_on: el.oldOn.value });
        if (el.old && !Number(fields.received)) fields.received = '';
        await api.saveFund(f?.id || null, { ...fields, ...(f ? {} : { season }) });
        return fields;
      } });
    if (done) await (afterEdit ? afterEdit(done) : rerender());
  };
  /** From one source, or (the button on top of Funding) from the one picked there; a new one can be typed. */
  const moneyIn = async (f, { pick = false } = {}) => {
    const due = (x) => { const a = fundAmounts(x); return a.expected > a.received; };
    const from = [...funds.filter(due), ...funds.filter((x) => !due(x))];   // who still owes first
    let made = '';   // the new source, if only its payment failed
    const done = await pickDialog({ title: pick ? 'Money in' : `Money in from ${f.name}`, ok: 'Add it',
      onOpen: (form) => {
        const box = form.elements.from, other = form.querySelector('[data-new-source]');
        if (!box) return;
        const draw = () => { other.hidden = !!box.value; form.elements.source.required = !box.value; };
        box.addEventListener('change', () => { draw(); if (!box.value) form.elements.source.focus(); });
        draw();
      },
      body: `<div class="form-grid fin-add-form">${pick ? `<div class="field span-2"><label for="mi-from">From</label><select id="mi-from" name="from">${from.map((x) => `<option value="${esc(x.id)}"${x.id === f?.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}<option value="">A new source…</option></select></div>
        <div class="field span-2" data-new-source><label for="mi-source">Who it came from <span class="req">*</span></label><input id="mi-source" name="source" maxlength="120" autocomplete="off" required></div>` : ''}<div class="field"><label for="mi-amount">How much ($) <span class="req">*</span></label><input id="mi-amount" name="amount" inputmode="decimal" required></div>
        <div class="field"><label for="mi-on">Came in on <span class="req">*</span></label><input id="mi-on" name="on" type="date" required value="${today}"></div>
        <div class="field span-2"><label for="mi-note">Note</label><input id="mi-note" name="note" maxlength="300" placeholder="e.g. Second half of the allocation"></div></div>`,
      read: async (form) => {
        const amount = amountOf(form.elements.amount.value);
        const el = form.elements;
        let to = pick ? funds.find((x) => x.id === el.from.value) : f;
        if (!to) {
          const name = el.source.value.trim();
          if (!name) throw new Error('Say who it came from.');
          to = funds.find((x) => x.name.trim().toLowerCase() === name.toLowerCase()) || { id: (made ||= await api.saveFund(null, { name, season })), name };
        }
        await api.addFundPayment(to.id, amount, el.on.value, el.note.value.trim());
        return `${fmtMoney(Number(amount))} from ${to.name} added.`;
      } });
    if (!done) return;
    setFlash(done);
    await rerender();
  };

  const fund = (id) => funds.find((f) => f.id === id);
  const click = async (b) => {
    if (b.dataset.moneyIn) return moneyIn(fund(b.dataset.moneyIn));
    if (b.dataset.editFund) return editFund(fund(b.dataset.editFund));
    if (b.hasAttribute('data-add-fund')) return editFund(null);
    try {
      if (b.dataset.takeOff) {
        const p = s.payments.find((x) => x.id === b.dataset.takeOff);
        await api.deleteFundPayment(p.id);
        await rerender();
        toast(`Took off the ${fmtMoney(Number(p.amount))} payment.`, 'ok', {
          undo: () => api.addFundPayment(p.fund_id, String(p.amount), p.received_on, p.note).then(rerender).catch((err) => toast(err.message, 'bad')),
        });
      } else if (b.dataset.deleteFund) {
        const id = b.dataset.deleteFund;
        await api.deleteFund(id);
        await (afterDelete || rerender)();
        toast('Deleted the funding source.', 'ok', {
          undo: () => api.undoDelete('fund', id).then(rerender).catch((err) => toast(err.message, 'bad')),
        });
      }
    } catch (err) {
      showError(err);
    }
  };
  return { dated, paymentsOf, before, click, moneyIn };
}

export function drawSources(box, s) {
  const { funds, funding, sponsors, canEdit } = s;
  const act = fundActions(s);
  const { dated, paymentsOf, before } = act;
  /** list: what opens under it: payments and sponsor cards. */
  const row = ({ id, name, kind, expected, received, on, notes = '', list = [], word, actions = '', gift = false, isBoard = false }) => {
    const [tone, says] = fundWhen(s, expected, received, on);
    const open = name.toLowerCase() === String(s.view.source).toLowerCase();
    const more = list.length ? plural(list.length, word) : notes ? 'Note' : '';
    return `<tbody data-fund="${esc(id)}" data-name="${esc(name)}" aria-label="${esc(name)}"${open ? ' class="is-picked"' : ''}><tr>
      <td class="fp-name has-tile"><span class="fp-tile">${isBoard ? kindTile('sponsors', { name: '' }).replace('tone-gray', 'tone-blue') : vendorTile(name, { name: '' })}</span><strong>${sourceLink(isBoard ? name : sourceKey(funds.find((f) => f.id === id), funds), name)}</strong><span>${[esc(kind), gift ? 'donated parts, not money' : '', more ? `<button type="button" class="link-btn" data-pays="1" aria-expanded="${open}">${more}</button>` : ''].filter(Boolean).join(' · ') || '&nbsp;'}</span></td>
      <td class="fs-bar">${expected > 0 ? `<span class="fin-bar is-money"><i style="width:${Math.max(0, Math.min(100, (received / expected) * 100))}%"></i></span>` : ''}</td>
      <td class="num fs-in"><strong title="${esc(fmtMoney(received))}">${whole(received)}</strong>${expected ? ` <span class="muted">of ${whole(expected)}</span>` : ''}</td>
      <td class="num fs-due">${expected > received ? `<strong title="${esc(fmtMoney(expected - received))}">${whole(expected - received)}</strong>` : ''}</td>
      <td class="fs-when"><span class="fund-word ${tone}"${on ? ` title="Expected by ${esc(fmtDate(on))}"` : ''}>${says}</span></td>
      ${canEdit ? `<td class="fs-acts">${actions}</td>` : ''}</tr>
      ${more ? `<tr class="fs-more"${open ? '' : ' hidden'}><td colspan="${canEdit ? 6 : 5}">${list.length ? `<ul class="fund-pays">${list.join('')}</ul>` : ''}${notes ? `<p class="fund-note">${esc(notes)}</p>` : ''}</td></tr>` : ''}</tbody>`;
  };
  const cardLine = (c, paidWord) => `<li><span>${companyName(c.name, `<a href="#/sponsors/${esc(c.id)}">${esc(c.name)}</a>`)} <span class="muted">${c.paid ? (c.received_on ? fmtDate(c.received_on) : paidWord) : 'promised'}${c.inKind ? ', donated parts' : ''}</span></span><span>${fmtMoney(Number(c.amount) || 0)}</span></li>`;
  const sourceRow = (f) => {
    const a = fundAmounts(f);
    const paid = paymentsOf(f);
    const old = before(f);
    return row({ id: f.id, name: f.name, kind: f.kind || '', expected: a.expected, received: a.received, on: f.expected_on, notes: f.notes || '', gift: isFundInKind(f.kind), word: 'payment',
      list: [
        ...paid.map((p) => `<li><span>${fmtDate(p.received_on)}${p.note ? ` <span class="muted">${esc(p.note)}</span>` : ''}</span><span>${fmtMoney(Number(p.amount))}${canEdit ? ` <button type="button" class="icon-btn" data-take-off="${esc(p.id)}" aria-label="Take off the ${esc(fmtMoney(Number(p.amount)))} payment of ${esc(fmtDate(p.received_on))}" title="Take it off">&times;</button>` : ''}</span></li>`),
        ...(old ? [`<li><span>${f.received_on ? fmtDate(f.received_on) : 'No date'}${paid.length ? ' <span class="muted">earlier</span>' : ''}</span><span>${fmtMoney(old)}</span></li>`] : []),
        ...(f.sponsorCards || []).map((c) => cardLine(c, 'sponsor')),
      ],
      actions: canEdit ? `<span class="fund-acts">${dated ? `<button type="button" class="btn btn-sm" data-money-in="${esc(f.id)}" aria-label="Money in from ${esc(f.name)}">+ Money in</button>` : ''}${moreMenu([`<button type="button" data-edit-fund="${esc(f.id)}">Edit…</button>`, `<button type="button" class="danger-link" data-delete-fund="${esc(f.id)}">Delete</button>`], `More for ${f.name}`)}</span>` : '' });
  };
  const board = sponsors.received || sponsors.pledged ? row({ id: 'sponsors', name: BOARD, kind: 'Adds itself up from sponsor cards', expected: sponsors.received + sponsors.pledged, received: sponsors.received, isBoard: true, word: 'sponsor',
    list: sponsors.loose.map((c) => cardLine(c, 'received')) }) : '';
  const toCome = s.due.reduce((t, d) => t + d.amount, 0);

  box.innerHTML = `
    <div class="fin-row fin-edit-head"><div><h2>${canEdit ? 'Edit funding' : 'Sources'}</h2><span class="muted">Where the season's money comes from.</span></div>
      <div class="card-actions">${canEdit ? '<button type="button" class="btn" data-add-fund>Add a source</button>' : ''}<button type="button" class="btn" data-done>${canEdit ? 'Done' : 'Back to Funding'}</button></div></div>
    ${funds.length || board ? `<section class="card fp-card"><table class="fp-table fs-table"><thead><tr><th>Source</th><th><span class="sr-only">How much is in</span></th><th class="num">Received</th><th class="num">Still to come</th><th>When</th>${canEdit ? '<th><span class="sr-only">Actions</span></th>' : ''}</tr></thead>
      ${funds.map(sourceRow).join('')}${board}
      <tfoot><tr><td><strong>Total</strong></td><td class="fs-bar"></td><td class="num fs-in"><strong title="${esc(fmtMoney(funding.received))}">${whole(funding.received)}</strong> <span class="muted">of ${whole(funding.expected)}</span></td><td class="num fs-due"><strong title="${esc(fmtMoney(toCome))}">${whole(toCome)}</strong></td><td colspan="${canEdit ? 2 : 1}" class="muted small">${funding.inKindExpected ? `Not counting ${whole(funding.inKindExpected)} in donated parts` : ''}</td></tr></tfoot></table></section>`
      : `<p class="muted fin-none">No funding sources yet${canEdit ? '. Add the university allocation, donations, or money from a department.' : '.'}</p>`}`;
  if (canEdit) for (const f of funds) pressToChange(box.querySelector(`[data-fund="${CSS.escape(f.id)}"] .fp-tile`), f.name, 'fund');
  if (s.view.source) box.querySelector('.is-picked')?.scrollIntoView({ block: 'center' });

  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-done')) return s.go({ tab: 'funding' });
    if (b.dataset.pays) {
      const more = b.closest('tbody').querySelector('.fs-more');
      more.hidden = !more.hidden;
      return b.setAttribute('aria-expanded', String(!more.hidden));
    }
    act.click(b);
  });
}
