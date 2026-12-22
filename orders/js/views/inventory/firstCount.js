/**
 * "Add what's on the shelves": for walking around the shop the first time. Pick the place once, then type a name and
 * how many, Enter, next. Something already in the catalog gets its count set; anything else is added.
 */
import { esc, takeFlash, errorBox } from '../../ui.js';
import { inv } from '../../inventory/api.js';
import { soundsLikeChemical, guessUnit, plainQty, datedLot } from '../../inventory/simple.js';
import { loadBase, invalidate, header, needsDatabase, can, itemHref, newOpId } from './kit.js';
import { placeField, bindPlace } from './place.js';
import { unitOptions } from './arrive.js';
import { presetList, categoryNamed } from './presetList.js';
import { presetNamed } from '../../inventory/presets.js';

export async function renderInvFirstCount(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  if (!can.receive()) {
    el.innerHTML = '<section class="card no-access"><h1>Adding stock needs "Receive & move stock"</h1><p>Ask an inventory manager or an Admin.</p></section>';
    return;
  }
  const b = await loadBase({ fresh: true });
  const items = b.items.filter((i) => i.status !== 'archived');
  const names = new Map(items.map((i) => [i.name.toLowerCase(), i]));
  let n = 0;
  el.innerHTML = `${takeFlash()}${header('Count a shelf', 'Go down last time\'s list, or type in anything new.', '<a class="btn" href="#/inventory">Done</a>')}
    <div data-presets></div>
    <section class="card first-count"><h2>Something else</h2><form novalidate>
      ${placeField(b, { label: 'I\'m looking at' })}
      <div class="first-row">
        <div class="field first-name"><label for="fc-name">What is it?</label><input id="fc-name" name="name" list="fc-names" maxlength="120" required autocomplete="off" placeholder="e.g. Acetone, 1 gal">
          <datalist id="fc-names">${items.map((i) => `<option value="${esc(i.name)}"></option>`).join('')}</datalist></div>
        <div class="field"><label for="fc-qty">How many? <span class="muted small">(0.5 = half full)</span></label><input id="fc-qty" name="qty" type="number" inputmode="decimal" min="0" step="any" value="1" required></div>
        <div class="field"><label for="fc-unit">Counted in</label><select id="fc-unit" name="unit">${unitOptions('ea')}</select></div>
      </div>
      <div class="first-row first-more">
        <label class="inline-check"><input type="checkbox" name="chem"> Chemical</label>
        <label class="inline-check">Expires <input type="date" name="expires"></label>
        <label class="inline-check">Tell us it's low at <input type="number" name="low" min="0" step="any" inputmode="decimal" placeholder="1"></label>
      </div>
      <div data-hint class="hint" aria-live="polite"></div><div data-error aria-live="polite"></div>
      <button type="submit" class="btn btn-primary btn-lg">Add</button>
    </form></section>
    <section class="card" data-expected hidden><div class="card-head"><h2>Usually here</h2><span class="muted small">Tap one, check the number, Enter</span></div><div class="first-expected"></div></section>
    <section class="card"><div class="card-head"><h2>Added just now</h2><span class="muted small" data-total></span></div><ul class="plain-list first-list" data-added><li class="empty">Nothing yet.</li></ul></section>`;
  const f = el.querySelector('form');
  const readPlace = bindPlace(f, b);
  let touched = {};
  let op = newOpId();
  let madeId = null;   // the item was made but putting it on the shelf failed: don't make it twice

  // What the system thinks is in this place and hasn't been counted this visit: a checklist to tap through.
  const counted = new Set();
  const stock = await inv.stock();
  const added = (item, amount, place) => {
    n++;
    const box = el.querySelector('[data-added]');
    box.querySelector('.empty')?.remove();
    box.insertAdjacentHTML('afterbegin', `<li><a href="${itemHref(item.id)}">${esc(item.name)}</a>${item.hazardous ? ' <span class="inv-hazard-dot" title="Hazardous">⚠</span>' : ''} · ${esc(plainQty(amount, item.unit))} · <span class="muted">${esc(b.locById.get(place)?.name || '')}</span></li>`);
    el.querySelector('[data-total]').textContent = `${n} so far`;
  };
  const drawExpected = () => {
    const here = f.place.value;
    const left = !here || here === 'new' ? [] : items.filter((i) => !counted.has(i.id)
      && (i.default_location_id === here || stock.some((s) => s.item_id === i.id && s.location_id === here && Number(s.qty) > 0)));
    const box = el.querySelector('[data-expected]');
    box.hidden = !left.length;
    box.querySelector('.first-expected').innerHTML = left.map((i) => `<button type="button" class="btn btn-sm" data-expect="${esc(i.id)}">${esc(i.name)} <span class="muted">${esc(plainQty(i.available, i.unit))}</span></button>`).join('');
  };
  f.place.addEventListener('change', drawExpected);
  el.querySelector('[data-expected]').addEventListener('click', (e) => {
    const t = e.target.closest('[data-expect]');
    if (!t) return;
    const item = items.find((i) => i.id === t.dataset.expect);
    f.elements.name.value = item.name;
    f.elements.name.dispatchEvent(new Event('input'));
    f.qty.value = stock.filter((s) => s.item_id === item.id && s.location_id === f.place.value && s.status === 'available').reduce((n2, s) => n2 + Number(s.qty), 0);
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
    f.qty.select();
  });
  f.elements.name.addEventListener('input', () => {
    const value = f.elements.name.value;
    const item = names.get(value.trim().toLowerCase());
    if (!touched.chem) f.chem.checked = item ? !!item.hazardous : soundsLikeChemical(value);
    if (!touched.unit) f.unit.value = item && [...f.unit.options].some((o) => o.value === item.unit) ? item.unit : guessUnit(value);
    for (const x of [f.chem, f.unit, f.low]) x.disabled = !!item;
    el.querySelector('[data-hint]').textContent = item ? `Already in inventory (${plainQty(item.available, item.unit)} in all). This sets how many are in this place.` : '';
  });
  f.chem.addEventListener('change', () => (touched.chem = true));
  f.unit.addEventListener('change', () => (touched.unit = true));

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = f.querySelector('[type="submit"]');
    if (btn.disabled) return;
    if (!f.checkValidity()) return f.reportValidity();
    const error = el.querySelector('[data-error]');
    error.innerHTML = '';
    btn.disabled = true;
    try {
      const name = f.elements.name.value.trim().replace(/\s+/g, ' ');
      const place = await readPlace();
      const day = new Date().toLocaleDateString('en-CA');
      const amount = Number(f.qty.value);
      let item = names.get(name.toLowerCase());
      let was = null;
      if (item && !madeId) {
        if (item.track_lots) {
          if (!(amount > 0)) throw new Error('To take some away, use − on the Inventory page.');
          await inv.receive(op, { item_id: item.id, location_id: place, qty: amount, lot: datedLot(day, f.expires.value), source: 'Counted in the shop' });
        } else {
          was = (await inv.stock({ itemId: item.id })).filter((s) => s.location_id === place && s.status === 'available' && !s.lot_id).reduce((t, s) => t + Number(s.qty), 0);
          if (amount > was && was === 0) await inv.receive(op, { item_id: item.id, location_id: place, qty: amount, source: 'Counted in the shop' });
          else if (amount !== was) await inv.adjust(op, { item_id: item.id, location_id: place, set_to: amount, expected: was, reason: 'Counted in the shop' });
        }
      } else {
        const preset = presetNamed(name);
        const lots = f.chem.checked && !!f.expires.value;
        madeId ||= await inv.saveItem(null, { name, unit: f.unit.value, decimals: 2, hazardous: f.chem.checked, track_lots: lots, default_location_id: place, reorder_point: f.low.value,
          ...(preset ? { category_id: await categoryNamed(b, preset.category), manufacturer: preset.brand, description: preset.notes } : {}) });
        if (amount > 0) await inv.receive(op, { item_id: madeId, location_id: place, qty: amount, source: 'Counted in the shop', ...(lots ? { lot: datedLot(day, f.expires.value) } : {}) });
        item = { id: madeId, name, unit: f.unit.value, hazardous: f.chem.checked, track_lots: lots, available: 0 };
        names.set(name.toLowerCase(), item);
        f.querySelector('datalist').append(Object.assign(document.createElement('option'), { value: name }));
      }
      invalidate();
      item.available = item.track_lots || was === null ? Number(item.available) + amount : Number(item.available) - was + amount;
      added({ ...item, name }, amount, place);
      counted.add(item.id);
      drawExpected();
      op = newOpId();
      madeId = null;
      touched = {};
      for (const x of [f.chem, f.unit, f.low]) x.disabled = false;
      Object.assign(f.elements.name, { value: '' });
      f.qty.value = '1';
      f.low.value = '';
      f.expires.value = '';
      f.chem.checked = false;
      f.unit.value = 'ea';
      el.querySelector('[data-hint]').textContent = '';
      f.elements.name.focus();
    } catch (err) {
      error.innerHTML = errorBox(err);
    } finally {
      btn.disabled = false;
    }
  });
  drawExpected();
  presetList(el.querySelector('[data-presets]'), b, {
    pickedPlace: () => (f.place.value === 'new' ? null : f.place.value),
    onAdded: (item, amount, place) => {
      names.set(item.name.toLowerCase(), item);
      items.push(item);
      counted.add(item.id);
      readPlace.sync();   // its place may be new
      added(item, amount, place);
    },
  });
  if (!el.querySelector('.presets')) f.elements.name.focus();
}
