/**
 * "From last time": the ready-made items (inventory/presets.js) as a checklist on "Count a shelf". Type how many there are and
 * press Enter (or tap Add): the item is made with its name, category, place and notes, and the cursor goes to the next one.
 */
import { esc } from '../../ui.js';
import { inv } from '../../inventory/api.js';
import { presetsLeft } from '../../inventory/presets.js';
import { plainQty } from '../../inventory/simple.js';
import { can, invalidate, newOpId } from './kit.js';
import { placeNamed } from './place.js';

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** The category with this name, made if it isn't there yet (inventory managers). One at a time, so it's made once. */
const finding = new Map();
function once(key, fn) {
  if (!finding.has(key)) finding.set(key, fn().finally(() => finding.delete(key)));
  return finding.get(key);
}
export async function categoryNamed(b, name) {
  const known = () => b.categories.find((c) => !c.archived_at && same(c.name, name));
  if (known()) return known().id;
  if (!can.manage()) return null;
  return once(`category ${name}`, async () => {
    const id = await inv.saveCategory(null, name, null);
    b.categories.push({ id, name, parent_id: null, archived_at: null });
    return id;
  });
}

/** Make a ready-made item and put `qty` of it on its shelf (0: it's listed as out). `state` keeps a retry from making it twice. */
async function addPreset(b, p, qty, place, state) {
  state.id ||= await inv.saveItem(null, { name: p.name, unit: p.unit, decimals: 2, category_id: await categoryNamed(b, p.category), hazardous: p.chemical,
    default_location_id: place, manufacturer: p.brand, description: p.notes });
  if (qty > 0) await inv.receive(state.op, { item_id: state.id, location_id: place, qty, source: 'Counted in the shop' });
  invalidate();
}

/** Draw the checklist into `box`. pickedPlace(): the id of the place chosen on the page, used when the usual one can't be made. onAdded(name, qty, unit, placeId). */
export function presetList(box, b, { pickedPlace, onAdded }) {
  const left = presetsLeft(b.items.filter((i) => i.status !== 'archived'));
  if (!left.length) return (box.innerHTML = '');
  const places = [...new Set(left.map((p) => p.place))];
  const states = left.map(() => ({ op: newOpId(), id: null, done: false }));
  const row = (p) => {
    const n = left.indexOf(p);
    return `<li data-n="${n}"><div><strong>${esc(p.name)}</strong><div class="muted small">${esc([p.notes, `last time: ${typeof p.last === 'number' ? plainQty(p.last, p.unit) : p.last}`].filter(Boolean).join(' · '))}</div></div>
      <input type="number" inputmode="decimal" enterkeyhint="next" min="0" step="any" placeholder="Qty" aria-label="How many ${esc(p.name)}">
      <button type="button" class="btn" data-add-preset>Add</button><span class="preset-ok" hidden>✓ Added</span><div class="preset-error text-danger small" role="alert"></div></li>`;
  };
  box.innerHTML = `<section class="card presets"><div class="card-head"><h2>From last time</h2><span class="muted small" data-left></span></div>
    <p class="muted">Type how many there are and press Enter. Half a container is 0.5; none left is 0. Skip anything you don't keep any more.</p>
    ${places.map((pl) => `<details open><summary><h3>${esc(pl)}</h3></summary>${[...new Set(left.filter((p) => p.place === pl).map((p) => p.category))].map((c) => `<h4>${esc(c)}</h4>
      <ul>${left.filter((p) => p.place === pl && p.category === c).map(row).join('')}</ul>`).join('')}</details>`).join('')}</section>`;
  const count = () => {
    const n = states.filter((s) => !s.done).length;
    box.querySelector('[data-left]').textContent = n ? `${n} to go` : 'All done';
  };
  count();

  const add = async (li) => {
    const n = Number(li.dataset.n);
    const input = li.querySelector('input');
    const error = li.querySelector('.preset-error');
    const btn = li.querySelector('[data-add-preset]');
    if (states[n].done || states[n].busy) return;
    error.textContent = '';
    if (input.value === '' || !(Number(input.value) >= 0)) {
      error.textContent = 'Type how many there are (0 if none).';
      return input.focus();
    }
    states[n].busy = true;
    input.disabled = btn.disabled = true;
    const qty = Math.round(Number(input.value) * 100) / 100;
    [...box.querySelectorAll('li[data-n]')].slice([...box.querySelectorAll('li[data-n]')].indexOf(li) + 1).find((x) => !states[x.dataset.n].done && !states[x.dataset.n].busy)?.querySelector('input').focus();
    try {
      const place = (await placeNamed(b, left[n].place)) || pickedPlace();
      if (!place) throw new Error('Pick where you are at the top of the page first.');
      await addPreset(b, left[n], qty, place, states[n]);
      states[n].done = true;
      li.classList.add('is-done');
      btn.hidden = true;
      li.querySelector('.preset-ok').hidden = false;
      onAdded({ id: states[n].id, name: left[n].name, unit: left[n].unit, hazardous: left[n].chemical, track_lots: false, available: qty, status: 'active', default_location_id: place }, qty, place);
      count();
    } catch (err) {
      error.textContent = err.message;
      input.disabled = btn.disabled = false;
    } finally {
      states[n].busy = false;
    }
  };
  box.querySelector('.presets').addEventListener('click', (e) => e.target.closest('[data-add-preset]') && add(e.target.closest('li')));
  box.querySelector('.presets').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input')) return;
    e.preventDefault();
    add(e.target.closest('li'));
  });
}
