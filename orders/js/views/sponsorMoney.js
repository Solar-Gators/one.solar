/**
 * Asked when a sponsor card moves to a "money received" stage (board and card page): how much came in, when, and which
 * Finances source it's part of. Without that, money was easily left out, or counted twice next to a source it belongs to.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, fmtMoney, todayISO } from '../ui.js';
import { pickDialog } from '../pickDialog.js';
import { fundAmounts } from '../ledger.js';
import { isFundInKind, isInKind } from '../sponsorMeans.js';

/** The fields to save with the move ({ amount, fund_id?, received_on? }), or null if they cancelled. */
export async function askSponsorMoney(card, config) {
  const schema = Number(config.schemaVersion);
  const sees = schema >= 86 && card.season && (auth.can('finances.view') || auth.can('finances.edit'));
  const gift = isInKind(card.kind);
  const funds = sees ? (await api.listFunds(card.season)).filter((f) => isFundInKind(f.kind) === gift || f.id === card.fund_id) : [];
  // most teams keep one "Sponsors" line in Funding: that's where it belongs unless they say otherwise
  const likely = card.fund_id || (gift ? '' : funds.find((f) => /sponsor/i.test(`${f.kind} ${f.name}`))?.id) || '';
  const share = (f) => {
    const a = fundAmounts(f);
    return a.expected ? ` (${fmtMoney(a.received)} of ${fmtMoney(a.expected)} received)` : '';
  };
  return pickDialog({
    title: gift ? `What did ${card.name} give?` : `Money in from ${card.name}`, ok: 'Mark received',
    body: `<p class="muted">${gift ? 'Donated parts and services are kept apart from money in Finances.' : 'Finances adds it to what the team has received.'}</p>
      <div class="field"><label for="sm-amount">${gift ? "What it's worth ($)" : 'How much ($)'}</label><input id="sm-amount" name="amount" inputmode="decimal" value="${card.amount === null || card.amount === undefined ? '' : Number(card.amount).toFixed(2)}">
        <div class="hint">Leave it blank if you don't know yet. It counts once there's an amount.</div></div>
      ${funds.length ? `<div class="field"><label for="sm-fund">It counts toward</label><select id="sm-fund" name="fund"><option value="">On its own (adds a Sponsors board line)</option>${funds.map((f) => `<option value="${esc(f.id)}" ${f.id === likely ? 'selected' : ''}>${esc(f.name + share(f))}</option>`).join('')}</select>
        <div class="hint">Pick the source it's part of, so it isn't counted twice in Funding.</div></div>` : ''}
      ${schema >= 104 ? `<div class="field"><label for="sm-on">Came in on</label><input id="sm-on" name="on" type="date" value="${esc(card.received_on || todayISO())}"></div>` : ''}`,
    read: (form) => {
      const el = form.elements;
      const amount = el.amount.value.replace(/[$,\s]/g, '');
      if (amount && !/^\d+(\.\d{1,2})?$/.test(amount)) throw new Error('The amount must be a number, like 2500 or 2500.50.');
      return { amount, ...(el.fund ? { fund_id: el.fund.value } : {}), ...(el.on ? { received_on: el.on.value } : {}) };
    },
  });
}
