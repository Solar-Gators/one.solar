/**
 * "It arrived": one window that puts an order into inventory. Everything still to come is ticked and matched already;
 * most of the time it's "It arrived" → "Add to inventory". Something we already keep goes to its usual place; a line that
 * isn't in the catalog becomes a new item, and only then does it ask where.
 * Used by Inventory's main page and by the request's page in Orders. Each line is its own database operation with its
 * own id, so if one fails (or the connection drops) trying again only does what's left.
 */
import { esc } from '../../ui.js';
import { friendlyMessage, isNoAnswer } from '../../messages.js';
import { inv } from '../../inventory/api.js';
import { fmtNum } from '../../inventory/core.js';
import { matchLine, unitsPer, soundsLikeChemical, guessUnit, plainQty, datedLot, putInto } from '../../inventory/simple.js';
import { loadBase, invalidate, formDialog, newOpId } from './kit.js';
import { placeField, bindPlace } from './place.js';
import { confetti } from '../../confetti.js';

const UNITS = [['ea', 'pieces'], ['bottle', 'bottles'], ['can', 'cans'], ['tube', 'tubes'], ['box', 'boxes'], ['bag', 'bags'], ['roll', 'rolls'], ['sheet', 'sheets']];
export const unitOptions = (selected) => UNITS.map(([v, l]) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${l}</option>`).join('');
const today = () => new Date().toLocaleDateString('en-CA');

function lineRow(l, b, items, here) {
  const match = matchLine(l, items);
  const chem = soundsLikeChemical(l.item_name);
  const id = esc(l.line_id);
  return `<li class="arrive-line" data-line="${id}">
    <label class="arrive-pick"><input type="checkbox" data-here ${here ? 'checked' : ''}> <strong>${esc(l.item_name || 'Item')}</strong></label>
    <label class="arrive-qty"><input type="number" data-qty inputmode="decimal" min="0" step="any" value="${esc(fmtNum(l.outstanding).replace(/,/g, ''))}" aria-label="How many ${esc(l.item_name)} came"> of ${esc(fmtNum(l.outstanding))}</label>
    <div class="arrive-as"><select data-as aria-label="Add ${esc(l.item_name)} to">
        <option value="new" ${match ? '' : 'selected'}>New item in inventory</option>
        <option value="skip">Don't keep track of this</option>
        ${items.length ? `<optgroup label="Add to what we have">${items.map((i) => `<option value="${esc(i.id)}" ${i.id === match ? 'selected' : ''}>${esc(i.name)} (${esc(plainQty(i.available, i.unit))} now)</option>`).join('')}</optgroup>` : ''}
      </select><span class="muted small" data-home></span>
      <span class="arrive-new" data-new><select data-unit aria-label="Counted in">${unitOptions(guessUnit(l.item_name))}</select>
        <label class="inline-check"><input type="checkbox" data-chem ${chem ? 'checked' : ''}> Chemical</label></span>
      <label class="arrive-exp" data-exp>Expires <input type="date" data-expires aria-label="${esc(l.item_name)} expires on"> <span class="muted small">if it says</span></label>
    </div></li>`;
}

/**
 * Open the window for one request ({ id, request_number }). Resolves with { added, skipped, left, status } or null if
 * cancelled. When some of the order was marked as here, only that is ticked; all: "All of it is here" was pressed, so everything is.
 */
export async function arriveDialog(request, { all = false } = {}) {
  const [b, lines, stock] = await Promise.all([loadBase({ fresh: true }), inv.orderLines(request.id, true), inv.stock()]);
  const items = b.items.filter((i) => i.status !== 'archived').sort((x, y) => x.name.localeCompare(y.name));
  // Everything is in Inventory already (e.g. after "Undo received"): only the order is left to mark (096)
  if (!lines.length) return { added: 0, skipped: 0, left: 0, already: true, status: await inv.finishOrder(request.id) };
  const marked = !all && lines.some((l) => l.arrived_on) && !lines.every((l) => l.arrived_on);
  const homeOf = (as) => (b.itemById.has(as) ? putInto(b.itemById.get(as), stock) : null);   // a known item's usual place
  const done = new Map(); // line id → what happened (kept if a later line fails and they try again)
  const ops = new Map(lines.map((l) => [l.line_id, newOpId()]));
  const made = new Map(); // line id → the new item's id
  let readPlace;

  const sync = (li) => {
    const as = li.querySelector('[data-as]').value;
    const here = li.querySelector('[data-here]').checked;
    const item = b.itemById.get(as);
    li.classList.toggle('is-off', !here);
    li.querySelector('[data-new]').hidden = as !== 'new';
    const home = homeOf(as);
    const l = lines.find((x) => x.line_id === li.dataset.line);
    const per = item ? unitsPer(l, as) : 1;
    li.querySelector('[data-home]').textContent = [
      per !== 1 ? `Packs of ${fmtNum(per)}: adds ${plainQty(Number(li.querySelector('[data-qty]').value) * per, item.unit)}.` : '',
      home ? `Goes in ${b.locById.get(home)?.name || b.locById.get(home)?.code}` : ''].filter(Boolean).join(' ');
    li.querySelector('[data-exp]').hidden = !(as === 'new' ? li.querySelector('[data-chem]').checked : item?.track_lots);
  };

  const asks = (li) => li.querySelector('[data-here]').checked && !done.has(li.dataset.line) && li.querySelector('[data-as]').value !== 'skip' && !homeOf(li.querySelector('[data-as]').value);
  const syncPlace = (f) => {
    const box = f.querySelector('[data-place]');
    box.hidden = ![...f.querySelectorAll('[data-line]')].some(asks);
    box.querySelectorAll('select, input').forEach((x) => (x.disabled = box.hidden));
  };

  const result = await formDialog({
    title: `${esc(request.request_number)} arrived`,
    wide: true,
    submit: 'Add to inventory',
    body: `<p class="hint">${marked ? 'Ticked is what was marked as here. Tick the rest once it comes.' : 'Untick anything that hasn\'t come yet.'}</p>
      <ul class="arrive-lines">${lines.map((l) => lineRow(l, b, items, !marked || !!l.arrived_on)).join('')}</ul>
      ${placeField(b, { label: 'Where do the new things go?' })}`,
    onOpen: (f) => {
      f.closest('dialog').classList.add('arrive-dialog');
      readPlace = bindPlace(f, b);
      f.querySelectorAll('[data-line]').forEach(sync);
      syncPlace(f);
      f.addEventListener('change', (e) => {
        const li = e.target.closest('[data-line]');
        if (li) (sync(li), syncPlace(f));
      });
    },
    onSubmit: async (f) => {
      const rows = [...f.querySelectorAll('[data-line]')].filter((li) => li.querySelector('[data-here]').checked && !done.has(li.dataset.line));
      if (!rows.length && !done.size) throw new Error('Tick what arrived.');
      const newPlace = rows.some(asks) ? await readPlace() : null;
      const problems = [];
      let unsure = false;   // no answer came for one of them: it may be saved
      let status = '';
      for (const li of rows) {
        const l = lines.find((x) => x.line_id === li.dataset.line);
        const as = li.querySelector('[data-as]').value;
        const qty = li.querySelector('[data-qty]').value;
        const expires = li.querySelector('[data-expires]').value;
        const place = homeOf(as) || newPlace;
        try {
          let itemId = as;
          let lots = b.itemById.get(as)?.track_lots;
          if (as === 'new') {
            const chem = li.querySelector('[data-chem]').checked;
            lots = chem && !!expires;
            itemId = made.get(l.line_id) || (await inv.saveItem(null, {
              name: l.item_name, unit: li.querySelector('[data-unit]').value, decimals: 2, hazardous: chem, track_lots: lots, default_location_id: place,
              unit_cost: l.unit_price ?? '',
              supplier: l.vendor ? { supplier: l.vendor, supplier_pn: l.part_number || '', url: /^https?:\/\/\S+$/.test(l.product_link || '') ? l.product_link : '', last_price: l.unit_price ?? '' } : null,
            }));
            made.set(l.line_id, itemId);
          }
          if (as !== 'skip' && l.link?.item_id !== itemId) await inv.linkOrderLine(l.line_id, itemId, unitsPer(l, itemId));
          const r = await inv.receiveOrder(ops.get(l.line_id), {
            line_id: l.line_id, qty, destination: as === 'skip' ? 'non_inventory' : 'stock', location_id: as === 'skip' ? null : place,
            ...(as !== 'skip' && lots ? { lot: datedLot(today(), expires) } : {}),
          });
          status = r.request_status;
          done.set(l.line_id, { skipped: as === 'skip', outstanding: Number(r.outstanding) });
          li.classList.add('is-done');
          li.querySelectorAll('input, select').forEach((x) => (x.disabled = true));
        } catch (err) {
          unsure ||= isNoAnswer(err);
          problems.push(`${l.item_name || 'Item'}: ${friendlyMessage(err)}`);
        }
      }
      invalidate();
      if (problems.length) {
        const err = new Error(done.size ? 'Some of it was added. These still need fixing:' : unsure ? 'This may not be in inventory yet:' : 'Nothing was added yet:');
        err.details = problems;
        throw err;
      }
      const all = [...done.values()];
      return { added: all.filter((d) => !d.skipped).length, skipped: all.filter((d) => d.skipped).length,
        left: lines.filter((l) => !done.has(l.line_id) || done.get(l.line_id).outstanding > 0).length, status };
    },
  });
  if (result) confetti();
  if (!result && done.size) return { added: done.size, skipped: 0, left: lines.length - done.size, status: '' };
  return result;
}

/** One sentence about what the window did. */
export const arrivedMessage = (number, r) =>
  r.already ? `${number} is marked received. Its items were already in inventory.` : `${number}: ${r.added} item${r.added === 1 ? '' : 's'} added to inventory.${r.left ? ` ${r.left} still to come.` : ' Everything is here.'}`;
