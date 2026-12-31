/**
 * "Where does it go?": the places as buttons to tap, a few ready-made ones, and "Other…" to type a new one. Remembers the
 * last pick in this browser, so it's usually already right. With many places (over a dozen) it's a list instead.
 *
 * The <select> is always the real answer; the buttons only set it.
 */
import { esc } from '../../ui.js';
import { inv } from '../../inventory/api.js';
import { placeCode } from '../../inventory/simple.js';
import { can, formDialog, invalidate } from './kit.js';

/** Offered before they exist; picking one makes it (inventory managers). */
export const READY_PLACES = ['Yellow Chemical Cabinet', 'Rest of Shop', 'Office'];
const MANY = 12;
const KEY = 'onesolar:inv-place';
const last = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
const remember = (id) => { try { localStorage.setItem(KEY, id); } catch { /* fine without it */ } };

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const known = (b, name) => b.locations.find((l) => !l.archived_at && (l.code === placeCode(name) || same(l.name, name)));

const making = new Map();   // name → being made, so two quick taps make it once
/** The id of the place with this name, made if it isn't there yet; null if this person can't make one. */
export async function placeNamed(b, name) {
  const code = placeCode(name);
  if (!code) throw new Error('Name the place, e.g. "Flammables cabinet".');
  if (known(b, name)) return known(b, name).id;
  if (!can.manage()) return null;
  if (!making.has(code)) {
    making.set(code, inv.saveLocation(null, { code, name }).then((id) => {
      const l = { id, code, name, parent_id: null, archived_at: null, depth: 0, path: code };
      b.locations.push(l);
      b.tree.push(l);
      b.locById.set(id, l);
      invalidate();
      return id;
    }).finally(() => making.delete(code)));
  }
  return making.get(code);
}

/** "Cabinet A › Shelf 2": names, not codes. */
const nameOf = (b, l) => {
  const names = [];
  for (let x = l, n = 0; x && n < 20; x = b.locById.get(x.parent_id), n++) names.unshift(x.name || x.code);
  return names.join(' › ');
};
const choices = (b) => [
  ...b.tree.map((l) => [l.id, nameOf(b, l)]),
  ...(can.manage() ? READY_PLACES.filter((n) => !known(b, n)).map((n) => [`ready:${n}`, n]) : []),
  ...(can.manage() ? [['new', 'Other…']] : []),
];
const optionsHTML = (b, selected) => `<option value="">Pick a place</option>${choices(b).map(([v, l]) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(l)}</option>`).join('')}`;

export function placeField(b, { selected = '', label = 'Where does it go?', id = 'place' } = {}) {
  const pick = [selected, last(), b.tree.length === 1 && !can.manage() ? b.tree[0].id : ''].find((x) => x && b.tree.some((l) => l.id === x)) || '';
  return `<div class="field inv-place" data-place><label for="${id}" id="${id}-label">${esc(label)} <span class="req">*</span></label>
    <div class="place-picks" role="group" aria-labelledby="${id}-label" data-picks></div>
    <select id="${id}" name="place" hidden>${optionsHTML(b, pick)}</select>
    <input name="place_name" maxlength="60" placeholder="Type where, e.g. Flammables cabinet" aria-label="Name of the place" hidden>
    ${choices(b).length ? '' : '<div class="hint">No places yet: ask an inventory manager or an Admin to add one.</div>'}</div>`;
}

/** Make the field work. Returns an async reader for the place's id (making it if new); reader.sync() redraws it after places were added elsewhere. */
export function bindPlace(root, b) {
  const box = root.querySelector('[data-place]');
  const sel = box.querySelector('select');
  const name = box.querySelector('[name="place_name"]');
  const picks = box.querySelector('[data-picks]');
  const draw = () => {
    const list = [...sel.options].filter((o) => o.value);
    const many = list.length > MANY;
    sel.hidden = !many;
    picks.hidden = many;
    picks.innerHTML = many ? '' : list.map((o) => `<button type="button" class="place-pick" data-pick-place="${esc(o.value)}" aria-pressed="${o.value === sel.value}">${esc(o.textContent)}</button>`).join('');
    name.hidden = sel.value !== 'new';
  };
  picks.addEventListener('click', (e) => {
    const t = e.target.closest('[data-pick-place]');
    if (!t) return;
    sel.value = t.dataset.pickPlace;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    (sel.value === 'new' ? name : [...picks.children].find((x) => x.dataset.pickPlace === sel.value))?.focus();
  });
  sel.addEventListener('change', draw);
  draw();
  const sync = () => {
    const now = sel.value.startsWith('ready:') ? known(b, sel.value.slice(6))?.id || sel.value : sel.value;
    sel.innerHTML = optionsHTML(b, now);
    draw();
  };
  const read = async () => {
    let id = sel.value;
    if (id === 'new' || id.startsWith('ready:')) {
      id = await placeNamed(b, id === 'new' ? name.value.trim() : id.slice(6));
      sel.innerHTML = optionsHTML(b, id);
      name.value = '';
      draw();
    }
    if (!id) throw new Error('Pick where it goes.');
    remember(id);
    return id;
  };
  return Object.assign(read, { sync });
}

/** Ask once, in a small dialog. Resolves with a location id or null. */
export function askPlace(b, itemName) {
  let read;
  return formDialog({
    title: `Where is ${esc(itemName)} kept?`, body: placeField(b, { label: 'Place' }), submit: 'Add it here',
    onOpen: (f) => (read = bindPlace(f, b)), onSubmit: () => read(),
  });
}
