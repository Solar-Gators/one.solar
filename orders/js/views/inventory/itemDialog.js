/**
 * "Add item", from anywhere, and "Edit" on Inventory's first page: one short form with only what people need day to day. Everything else
 * (code, suppliers, lots, safety links…) is behind "More details", which takes along what was typed (itemForm.js).
 */
import { esc, errorBox } from '../../ui.js';
import { inv } from '../../inventory/api.js';
import { soundsLikeChemical, guessUnit, plainQty, datedLot, putInto, typedAddress } from '../../inventory/simple.js';
import { toast } from '../../../../shared/toast.js';
import { can, formDialog, invalidate, newOpId, itemHref } from './kit.js';
import { placeField, bindPlace } from './place.js';
import { unitOptions } from './arrive.js';
import { presetsLeft, presetNamed } from '../../inventory/presets.js';

const today = () => new Date().toLocaleDateString('en-CA');
const WHY = 'Edited on the Inventory page';

/** Pick a category, or (inventory managers) type a new one. */
const categoryField = (b, selected) => `<div class="field"><label for="x-cat">Category</label>
  <select id="x-cat" name="category"><option value="">None</option>${b.categories.filter((c) => !c.archived_at).map((c) => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}${can.manage() ? '<option value="new">＋ A new category…</option>' : ''}</select>
  <input name="category_name" maxlength="80" placeholder="Name the category" aria-label="Name of the new category" hidden></div>`;
function bindCategory(f) {
  f.category.addEventListener('change', () => {
    f.category_name.hidden = f.category.value !== 'new';
    if (!f.category_name.hidden) f.category_name.focus();
  });
  return async () => {
    if (f.category.value !== 'new') return f.category.value || null;
    const name = f.category_name.value.trim();
    if (!name) throw new Error('Name the category.');
    const id = await inv.saveCategory(null, name, null);
    f.category.insertBefore(new Option(name, id), f.category.lastElementChild);
    f.category.value = id;
    f.category_name.hidden = true;
    return id;
  };
}

const lowField = (value = '') => `<div class="field"><label for="x-low">Warn when this many are left</label><input id="x-low" name="low" type="number" min="0" step="any" inputmode="decimal" value="${esc(value ?? '')}" placeholder="Only when it's out"></div>`;
const notesField = (value = '') => `<div class="field"><label for="x-notes">Notes <span class="muted">(optional)</span></label><input id="x-notes" name="notes" maxlength="500" value="${esc(value)}" placeholder="e.g. Mix 2 resin : 1 hardener"></div>`;

/** Add something new. start: what is known already ({ name, mpn, qty }). Resolves with { name }, { more: the address of the long form } or null. */
export function addItemDialog(b, start = {}) {
  let place;
  let category;
  let id = null;   // made already, if putting it on the shelf failed and they try again
  return formDialog({
    title: 'Add item', submit: 'Add to inventory',
    body: `<div class="field"><label for="x-name">What is it?</label><input id="x-name" name="name" maxlength="120" required autocomplete="off" list="x-names" value="${esc(start.name || '')}" placeholder="e.g. Acetone (1 gal)">
        <datalist id="x-names">${presetsLeft(b.items.filter((i) => i.status !== 'archived')).map((p) => `<option value="${esc(p.name)}"></option>`).join('')}</datalist></div>
      <div class="x-two"><div class="field"><label for="x-qty">How many?</label><input id="x-qty" name="qty" type="number" min="0" step="any" inputmode="decimal" value="${esc(start.qty ?? 1)}" required></div>
        <div class="field"><label for="x-unit">Counted in</label><select id="x-unit" name="unit">${unitOptions('ea')}</select></div></div>
      ${placeField(b, { label: 'Where is it?' })}
      ${categoryField(b, '')}
      <div class="x-two">${lowField()}<div class="field"><label for="x-exp">Expires <span class="muted">(if it says)</span></label><input id="x-exp" name="expires" type="date"></div></div>
      ${notesField()}
      <label class="inline-check"><input type="checkbox" name="chem"> It's a chemical</label>
      <p class="x-more"><button type="button" class="link-btn" data-more>More details</button></p>`,
    onOpen: (f, close) => {
      place = bindPlace(f, b);
      category = bindCategory(f);
      let own = false;
      f.chem.addEventListener('change', () => (own = true));
      f.unit.addEventListener('change', () => (f.unit.dataset.own = '1'));
      f.elements.name.addEventListener('input', (e) => {
        const p = presetNamed(e.target.value);
        if (p) {   // one of last time's items: fill in the rest
          f.chem.checked = p.chemical;
          f.unit.value = p.unit;
          f.notes.value = p.notes;
          const cat = b.categories.find((c) => !c.archived_at && c.name.toLowerCase() === p.category.toLowerCase());
          if (cat) f.category.value = cat.id;
          const at = b.locations.find((l) => !l.archived_at && l.name.toLowerCase() === p.place.toLowerCase());
          if (at) f.place.value = at.id;
          return;
        }
        if (!own) f.chem.checked = soundsLikeChemical(e.target.value);
        if (!f.unit.dataset.own) f.unit.value = guessUnit(e.target.value);
      });
      if (start.name) f.elements.name.dispatchEvent(new Event('input'));
      f.querySelector('[data-more]').addEventListener('click', () => close({
        more: typedAddress({ ...Object.fromEntries(['qty', 'unit', 'place', 'place_name', 'category', 'category_name', 'low', 'expires', 'notes'].map((k) => [k, f[k].value])), name: f.elements.name.value, chem: f.chem.checked, mpn: start.mpn }),
      }));
    },
    onSubmit: async (f, op) => {
      const name = f.elements.name.value.trim().replace(/\s+/g, ' ');
      const where = await place();
      const lots = !!f.expires.value;
      id ||= await inv.saveItem(null, { name, unit: f.unit.value, decimals: 2, category_id: await category(), hazardous: f.chem.checked, track_lots: lots,
        mpn: start.mpn || '', default_location_id: where, reorder_point: f.low.value, description: f.notes.value.trim() });
      if (Number(f.qty.value) > 0) await inv.receive(op, { item_id: id, location_id: where, qty: f.qty.value, source: 'Added by hand', ...(lots ? { lot: datedLot(today(), f.expires.value) } : {}) });
      invalidate();
      return { name };
    },
  });
}

/** The short form, then what follows on any page: the long form, or the page again with a word about it. */
export async function addHere(b, start, redraw) {
  const r = await addItemDialog(b, start);
  if (r?.more) location.hash = r.more;
  else if (r) {
    await redraw();
    toast(`${r.name} added to inventory.`);
  }
  return r;
}

/** Change an item (inventory managers): its name, how many, where, and so on; or take it off the list. */
export async function editItemDialog(b, id) {
  const [item, all] = await Promise.all([inv.item(id), inv.stock({ itemId: id })]);
  const stock = all.filter((s) => Number(s.qty) > 0);
  const simple = !item.track_lots && stock.length <= 1 && stock.every((s) => s.status === 'available');
  const at = stock[0] || null;
  const have = stock.reduce((n, s) => n + Number(s.qty), 0);
  let place;
  let category;
  return formDialog({
    title: 'Edit item', submit: 'Save',
    body: `<div class="field"><label for="x-name">Name</label><input id="x-name" name="name" maxlength="120" required value="${esc(item.name)}"></div>
      ${simple ? `<div class="field"><label for="x-qty">How many are there?</label><input id="x-qty" name="qty" type="number" min="0" step="any" inputmode="decimal" value="${esc(have)}" required></div>
        ${placeField(b, { selected: at?.location_id || putInto(item, all) || '', label: 'Where is it?' })}`
        : `<p class="hint">${esc(plainQty(have, item.unit))} in more than one place or batch. <a href="${itemHref(id)}" data-full>Change the amounts on its own page</a>.</p>`}
      ${categoryField(b, item.category_id)}
      ${lowField(item.reorder_point)}
      ${notesField(item.description)}
      <label class="inline-check"><input type="checkbox" name="chem" ${item.hazardous ? 'checked' : ''}> Hazardous (shows ⚠)</label>
      <p class="x-more"><a href="${itemHref(id)}" data-full>All details and history</a> <button type="button" class="link-btn text-danger" data-remove>Remove from inventory</button></p>`,
    onOpen: (f) => {
      const dialog = f.closest('dialog');
      if (simple) place = bindPlace(f, b);
      category = bindCategory(f);
      f.querySelectorAll('[data-full]').forEach((a) => a.addEventListener('click', () => dialog.close()));
      const remove = f.querySelector('[data-remove]');
      remove.addEventListener('click', async () => {
        if (!remove.dataset.sure) {
          remove.dataset.sure = '1';
          remove.textContent = 'Tap again to remove it (its history is kept)';
          return;
        }
        remove.disabled = true;
        try {
          for (const s of stock) await inv.adjust(newOpId(), { item_id: id, location_id: s.location_id, lot_id: s.lot_id, status: s.status, set_to: 0, expected: s.qty, reason: 'Removed from inventory' });
          await inv.saveItem(id, { ...item, status: 'archived' });
          invalidate();
          f.dataset.removed = '1';
          f.requestSubmit();
        } catch (err) {
          const said = f.querySelector('.inv-dialog-error');
          said.innerHTML = errorBox(err);
          said.scrollIntoView({ block: 'nearest' });
          remove.disabled = false;
        }
      });
    },
    onSubmit: async (f, op) => {
      if (f.dataset.removed) return { name: item.name, removed: true };
      const where = simple ? await place() : null;
      const qty = simple ? Number(f.qty.value) : have;
      const fine = qty !== Math.round(qty * 100) / 100 ? 4 : qty % 1 ? 2 : 0;
      await inv.saveItem(id, { ...item, name: f.elements.name.value.trim(), category_id: await category(), reorder_point: f.low.value, description: f.notes.value.trim(),
        hazardous: f.chem.checked, hazard_classes: f.chem.checked ? item.hazard_classes : [], default_location_id: where || item.default_location_id, decimals: Math.max(item.decimals, fine) });
      if (simple) {
        const moved = at && at.location_id !== where;
        if (moved && qty > 0) await inv.transfer(newOpId(), { item_id: id, from_id: at.location_id, to_id: where, lot_id: null, qty: have, note: WHY });
        const now = moved && qty > 0 ? where : at?.location_id || where;
        if (qty !== have) await inv.adjust(op, { item_id: id, location_id: now, set_to: qty, expected: have, reason: WHY });
      }
      invalidate();
      return { name: f.elements.name.value.trim() };
    },
  });
}
