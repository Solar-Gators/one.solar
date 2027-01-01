/**
 * Finances → Purchases: several ticked purchases changed together. All of them or none: one database call each (137), with the
 * same checks as changing one, and an Undo. What can't be changed here (a site request is ordered and received on the request
 * itself) is left out, and the bar and the message say so.
 */
import { api } from '../api.js';
import { esc, fmtMoney } from '../ui.js';
import { toast } from '../../../shared/toast.js';
import { moneyOf, stepForAll, stepOf } from '../ledger.js';
import { pickDialog } from '../pickDialog.js';
import { track } from './financeState.js';
import { plural } from './financeParts.js';
import { orgOptions, orgFields, tooBig } from './financeAdd.js';
import { askHandIn, pickFile, mayAttach, lineName } from './financePurchases.js';

const nameOf = (l) => l.number || lineName(l);
const names = (list) => (list.length > 2 ? `${list.slice(0, 2).map(nameOf).join(', ')} and ${list.length - 2} more` : list.map(nameOf).join(' and '));
const verb = (step) => (step.key === 'ordered' ? 'ordered' : 'marked received');

export function severalBar(list, s) {
  const step = stepForAll(list);
  const files = list.filter(mayAttach);
  const btn = (what, label) => `<button type="button" class="btn btn-sm" data-several="${what}">${esc(label)}</button>`;
  const one = step?.out.length === 1;
  const out = step?.out.length ? `${names(step.out)} ${one ? 'is' : 'are'} ${verb(step)} on the request itself, so ${one ? 'it is' : 'they are'} left out.` : '';
  return `<div class="fin-several" role="region" aria-label="The picked purchases"><strong role="status">${list.length} picked</strong><span class="muted num">${fmtMoney(moneyOf(list).total)}</span>
    ${step ? btn('step', step.label) : ''}${btn('category', 'Category…')}${s.org && list.some((l) => l.kind === 'own') ? btn('org', 'For…') : ''}${
      files.length > 1 ? btn('receipt', `One receipt for ${files.length < list.length ? files.length : files.length === 2 ? 'both' : `all ${files.length}`}…`) : ''}
    <button type="button" class="link-btn" data-several="clear">Clear</button>${out ? `<span class="muted small fin-several-out">${esc(out)}</span>` : ''}</div>`;
}

/**
 * What to change, asked if needed: { can, says, out, to(l), back(l) }, or null when it was closed. to and back: the change to a
 * line, and the one that puts it back: { fields }, or { line, was } for a request's Budget line (079: it's on the request).
 */
async function plan(what, list, s) {
  if (what === 'step') {
    const step = stepForAll(list);
    return step && { can: step.can, says: `${plural(step.can.length, 'purchase')}: ${stepOf(step.key).label}.`,
      out: step.out.length ? `Left out: ${names(step.out)}, ${verb(step)} on the request itself.` : '',
      to: () => ({ fields: { dept_status: step.key } }), back: (l) => ({ fields: { dept_status: l.status } }) };
  }
  if (what === 'category') {
    const to = await pickDialog({ title: `Category for ${plural(list.length, 'purchase')}`, ok: 'Save',
      body: `<div class="field"><label for="sv-cat">Category <span class="req">*</span></label><input id="sv-cat" name="category" maxlength="80" list="sv-cats" autocomplete="off" required><datalist id="sv-cats">${s.categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>`,
      read: (f) => {
        const v = f.elements.category.value.trim();
        if (!v) throw new Error('Pick or type a category.');
        return v;
      } });
    const onRequest = (l) => l.kind === 'request' && s.budgets.field === 'budget_line';
    // a request that says this category itself just follows its own answer
    const field = (l, c) => ({ fields: { category: l.kind === 'request' && c.toLowerCase() === l.answer.toLowerCase() ? '' : c } });
    return to && { can: list, says: `${plural(list.length, 'purchase')} moved to ${to}.`, out: '',
      to: (l) => (onRequest(l) ? { line: to, was: l.answer } : field(l, to)), back: (l) => (onRequest(l) ? { line: l.category, was: to } : field(l, l.category)) };
  }
  const can = list.filter((l) => l.kind === 'own');
  const rest = list.filter((l) => l.kind !== 'own');
  const to = await pickDialog({ title: `Who ${can.length === 1 ? 'it is' : 'they are'} for`, ok: 'Save',
    body: `<div class="field"><label for="sv-org">For</label><select id="sv-org" name="org"><option value="">Not said</option>${orgOptions(s.org)}</select></div>${rest.length ? `<p class="hint">Left out: ${esc(names(rest))}. A request says itself who it is for.</p>` : ''}`,
    read: (f) => ({ value: f.elements.org.value, name: f.elements.org.selectedOptions[0].text }) });
  const isDivision = (id) => s.org.divisions.some((d) => d.id === id);
  return to && { can, says: `${plural(can.length, 'purchase')}: ${to.value ? `for ${to.name}` : 'not said who for'}.`, out: rest.length ? `Left out: ${names(rest)}, set on the request itself.` : '',
    to: () => ({ fields: orgFields(to.value) }), back: (l) => ({ fields: { division_id: isDivision(l.org) ? l.org : '', subsystem_id: isDivision(l.org) ? '' : l.org } }) };
}

/** what: step, category, org or receipt. clear(): untick them, once it's done. */
export async function runSeveral(what, list, s, clear = () => {}) {
  if (!list.length) return;
  if (what === 'step' && stepForAll(list)?.key === 'handed_in') return askHandIn(list, s, { paid: list.map((l) => l.request.paid_on), clear });
  const finish = async ({ says, out }, undo) => {
    clear();
    await s.rerender();
    toast(`${says}${out ? ` ${out}` : ''}`, 'ok', { undo: () => track(undo()).then(s.rerender).catch((err) => toast(`Couldn't undo it: ${err.message}`, 'bad')) });
  };
  try {
    if (what === 'receipt') {
      const can = list.filter(mayAttach);
      const rest = list.filter((l) => !mayAttach(l));
      const file = await pickFile();
      if (!file) return;
      if (tooBig(file)) throw new Error(tooBig(file));
      const ids = await track(api.addReceiptToSeveral(can.map((l) => ({ kind: l.kind === 'request' ? 'request' : 'purchase', id: l.kind === 'request' ? l.request.id : l.purchaseId })), file));
      return await finish({ says: `"${file.name}" is on ${plural(can.length, 'purchase')}.`, out: rest.length ? `Left out: ${names(rest)}, whose files you can't change.` : '' }, () => api.takeOffReceipts(ids));
    }
    const p = await plan(what, list, s);
    if (!p) return;
    const at = (l, change) => ({ ...(l.purchaseId && !('line' in change) ? { id: l.purchaseId } : { request_id: l.request.id }), ...change });
    const saved = await track(api.savePurchases(p.can.map((l) => at(l, p.to(l)))));
    p.can.forEach((l, i) => { l.purchaseId ||= saved[i].id || null; });
    await finish(p, () => api.savePurchases(p.can.map((l) => at(l, p.back(l)))));
  } catch (err) {
    s.showError(new Error(`Nothing was changed. ${err.message}`));
    document.querySelector('#fin-errors')?.scrollIntoView({ block: 'center' });
  }
}
