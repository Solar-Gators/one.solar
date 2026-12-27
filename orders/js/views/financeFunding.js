/**
 * Finances → Funding: a card for each place money comes from (how much is in, how much is to come, how late it is), with
 * every payment under it. "+ Money in" records a payment on its day (104), which is what the Overview's months are drawn from.
 */
import { api } from '../api.js';
import { esc, fmtMoney, fmtDate, moreMenu, setFlash } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { pickDialog } from '../pickDialog.js';
import { fundAmounts, isInKind } from '../ledger.js';
import { whole, plural } from './financeOverview.js';

const FUND_KINDS = ['University allocation', 'Donations', 'Department', 'Sponsorship', 'Grant', 'Fundraiser', 'Other'];
const amountOf = (v, { blank = '' } = {}) => {
  const t = String(v ?? '').replace(/[$,\s]/g, '');
  if (!t) return blank;
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) throw new Error(`"${v}" isn't an amount. Type it like 2500 or 2500.50.`);
  return t;
};
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

export function drawFunding(box, s) {
  const { funds, funding, sponsors, table, canEdit, season, today, rerender, showError } = s;
  const dated = s.schema >= 104;
  const paymentsOf = (f) => s.payments.filter((p) => p.fund_id === f.id);
  /** What came in before payments were listed one by one: the total, minus the ones listed. */
  const before = (f) => Math.round(((Number(f.received) || 0) - paymentsOf(f).reduce((t, p) => t + Number(p.amount), 0)) * 100) / 100;

  const status = (expected, received, on) => {
    if (received >= expected && received > 0) return ['is-ok', 'All in'];
    if (expected < 0) return ['is-near', 'Carried over'];   // 107: last season's shortfall
    if (!expected) return ['', ''];
    if (on && on < today) return ['is-near', `${plural(daysBetween(on, today), 'day')} late`];
    return ['', received > 0 ? 'Partly in' : 'Not in yet'];
  };
  const card = ({ id, name, kind, expected, received, on, notes, body = '', actions = '', gift = false, isBoard = false }) => {
    const [tone, word] = status(expected, received, on);
    return `<section class="card fund-card" data-fund-card="${esc(id)}" aria-label="${esc(name)}">
      <div class="fin-row"><div><h2>${isBoard ? `<a href="#/sponsors">${esc(name)}</a>` : esc(name)}</h2>${kind ? `<span class="muted small">${esc(kind)}</span>` : ''}</div>${actions}</div>
      <p class="fin-row"><span><strong class="fund-in" title="${esc(fmtMoney(received))}">${whole(received)}</strong>${expected ? ` <span class="muted">of ${whole(expected)}</span>` : ''}</span>${expected ? `<span class="muted">${Math.round((received / expected) * 100)}%</span>` : ''}</p>
      ${expected > 0 ? `<span class="fin-bar is-money"><i style="width:${Math.max(0, Math.min(100, (received / expected) * 100))}%"></i></span>` : ''}
      <dl class="fund-facts">${on ? `<div><dt>Expected by</dt><dd>${fmtDate(on)}</dd></div>` : ''}${word ? `<div><dt>Status</dt><dd class="fund-word ${tone}">${word}</dd></div>` : ''}${expected > received ? `<div><dt>Still to come</dt><dd><strong>${whole(expected - received)}</strong></dd></div>` : ''}</dl>
      ${gift ? '<p class="muted small">Donated parts or services: not money, so not in the totals.</p>' : ''}${body}${notes ? `<p class="fund-note">${esc(notes)}</p>` : ''}</section>`;
  };
  const sourceCard = (f) => {
    const a = fundAmounts(f);
    const paid = paymentsOf(f);
    const old = before(f);
    const rows = [
      ...paid.map((p) => `<li><span>${fmtDate(p.received_on)}${p.note ? ` <span class="muted">${esc(p.note)}</span>` : ''}</span><span>${fmtMoney(Number(p.amount))}${canEdit ? ` <button type="button" class="icon-btn" data-take-off="${esc(p.id)}" aria-label="Take off the ${esc(fmtMoney(Number(p.amount)))} payment of ${esc(fmtDate(p.received_on))}" title="Take it off">&times;</button>` : ''}</span></li>`),
      ...(old ? [`<li><span>${f.received_on ? fmtDate(f.received_on) : 'No date'}${paid.length ? ' <span class="muted">earlier</span>' : ''}</span><span>${fmtMoney(old)}</span></li>`] : []),
      ...(f.sponsorCards || []).map((c) => `<li><span><a href="#/sponsors/${esc(c.id)}">${esc(c.name)}</a> <span class="muted">${c.paid ? (c.received_on ? fmtDate(c.received_on) : 'sponsor') : 'promised'}${c.inKind ? ', donated parts' : ''}</span></span><span>${fmtMoney(Number(c.amount) || 0)}</span></li>`),
    ];
    return card({ id: f.id, name: f.name, kind: f.kind, expected: a.expected, received: a.received, on: f.expected_on, notes: f.notes, gift: isInKind(f.kind),
      body: rows.length ? `<details class="fund-pays"${rows.length < 4 ? ' open' : ''}><summary>${plural(rows.length, 'payment')}</summary><ul>${rows.join('')}</ul></details>` : '',
      actions: canEdit ? `<span class="fund-acts">${dated ? `<button type="button" class="btn btn-sm" data-money-in="${esc(f.id)}">+ Money in</button>` : ''}${moreMenu([`<button type="button" data-edit-fund="${esc(f.id)}">Edit…</button>`, `<button type="button" class="danger-link" data-delete-fund="${esc(f.id)}">Delete</button>`], `More for ${f.name}`)}</span>` : '' });
  };
  const board = sponsors.received || sponsors.pledged ? card({ id: 'sponsors', name: 'Sponsors board', kind: 'Adds itself up from sponsor cards', expected: sponsors.received + sponsors.pledged, received: sponsors.received, isBoard: true,
    body: `<details class="fund-pays"><summary>${plural(sponsors.loose.length, 'sponsor')}</summary><ul>${sponsors.loose.map((c) => `<li><span><a href="#/sponsors/${esc(c.id)}">${esc(c.name)}</a> <span class="muted">${c.paid ? (c.received_on ? fmtDate(c.received_on) : 'received') : 'promised'}</span></span><span>${fmtMoney(Number(c.amount) || 0)}</span></li>`).join('')}</ul></details>` }) : '';

  const gap = table.total.budget - funding.expected;
  const cell = (label, v, bad = false) => `<div data-stat="${label}"><span class="muted small">${label}</span><strong class="${bad ? 'is-bad' : ''}" title="${esc(fmtMoney(v))}">${whole(v)}</strong></div>`;
  box.innerHTML = `
    <section class="card fin-three">${cell('Received', funding.received)}${cell('Still to come', Math.max(0, funding.expected - funding.received))}${table.total.budget
      ? cell(gap > 0 ? 'Short of the budget' : 'More than the budget', Math.abs(gap), gap > 0) : ''}${funding.inKindExpected ? cell('Donated parts', funding.inKindExpected) : ''}</section>
    ${canEdit ? '<div class="card-actions fund-tools"><button type="button" class="btn btn-sm btn-primary" data-add-fund>+ Add a source</button></div>' : ''}
    <div class="fund-grid">${funds.map(sourceCard).join('')}${board}</div>
    ${!funds.length && !board ? `<p class="muted fin-none">No funding sources yet${canEdit ? '. Add the university allocation, donations, or money from a department.' : '.'}</p>` : ''}`;

  const editFund = async (f) => {
    const listed = f ? paymentsOf(f).reduce((t, p) => t + Number(p.amount), 0) : 0;
    const old = f ? before(f) : 0;
    const val = (v) => esc(v ?? '');
    const done = await pickDialog({ title: f ? `Edit ${f.name}` : 'Add a source', ok: f ? 'Save' : 'Add it',
      body: `<div class="form-grid">
        <div class="field span-2"><label for="fd-name">Where it comes from</label><input id="fd-name" name="name" required maxlength="120" value="${val(f?.name)}" placeholder="e.g. Student Government"></div>
        <div class="field"><label for="fd-kind">Type</label><input id="fd-kind" name="kind" maxlength="40" list="fd-kinds" value="${val(f?.kind)}" placeholder="e.g. Donations"><datalist id="fd-kinds">${[...FUND_KINDS, 'In-kind (parts or services)'].map((k) => `<option value="${esc(k)}">`).join('')}</datalist></div>
        <div class="field"><label for="fd-expected">How much we expect ($)</label><input id="fd-expected" name="expected" inputmode="decimal" value="${f?.expected === null || !f ? '' : val(Number(f.expected).toFixed(2))}"></div>
        <div class="field"><label for="fd-by">Expected by</label><input id="fd-by" name="by" type="date" value="${val(f?.expected_on)}"></div>
        ${!dated || old || (f && !listed) ? `<div class="field"><label for="fd-old">${listed ? 'Received before the payments listed ($)' : 'Received already ($)'}</label><input id="fd-old" name="old" inputmode="decimal" value="${old ? old.toFixed(2) : ''}"></div>
        <div class="field"><label for="fd-old-on">On</label><input id="fd-old-on" name="oldOn" type="date" value="${val(f?.received_on)}"></div>` : ''}
        <div class="field span-2"><label for="fd-notes">Notes</label><textarea id="fd-notes" name="notes" rows="2" maxlength="2000">${val(f?.notes)}</textarea></div></div>
        ${dated ? `<p class="hint">${f ? 'New money goes under "+ Money in", so it keeps its date.' : 'Record what comes in with "+ Money in" on its card.'}</p>` : ''}`,
      read: async (form) => {
        const el = form.elements;
        const fields = { name: el.name.value.trim(), kind: el.kind.value.trim(), expected: amountOf(el.expected.value), expected_on: el.by.value, notes: el.notes.value.trim() };
        if (el.old) Object.assign(fields, { received: ((Number(amountOf(el.old.value, { blank: '0' })) || 0) + listed).toFixed(2), received_on: el.oldOn.value });
        if (el.old && !Number(fields.received)) fields.received = '';
        await api.saveFund(f?.id || null, { ...fields, ...(f ? {} : { season }) });
        return true;
      } });
    if (done) await rerender();
  };
  const moneyIn = async (f) => {
    const done = await pickDialog({ title: `Money in from ${f.name}`, ok: 'Add it',
      body: `<div class="form-grid"><div class="field"><label for="mi-amount">How much ($)</label><input id="mi-amount" name="amount" inputmode="decimal" required></div>
        <div class="field"><label for="mi-on">Came in on</label><input id="mi-on" name="on" type="date" required value="${today}"></div>
        <div class="field span-2"><label for="mi-note">Note</label><input id="mi-note" name="note" maxlength="300" placeholder="e.g. Second half of the allocation"></div></div>`,
      read: async (form) => {
        const amount = amountOf(form.elements.amount.value);
        await api.addFundPayment(f.id, amount, form.elements.on.value, form.elements.note.value.trim());
        return `${fmtMoney(Number(amount))} from ${f.name} added.`;
      } });
    if (!done) return;
    setFlash(done);
    await rerender();
  };

  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const fund = (id) => funds.find((f) => f.id === id);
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
        await rerender();
        toast('Deleted the funding source.', 'ok', {
          undo: () => api.undoDelete('fund', id).then(rerender).catch((err) => toast(err.message, 'bad')),
        });
      }
    } catch (err) {
      showError(err);
    }
  });
}
