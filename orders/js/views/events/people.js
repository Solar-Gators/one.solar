/**
 * Events: picking people, the same way as everywhere else in one.solar (Workbench's picker, projects/pick.js): a box
 * that looks like a dropdown; tapping it opens a list you can type into to filter, with arrow keys and Enter.
 *   peoplePicker: several people. Those picked show as chips with ×; the form reads them as ticked boxes named
 *     `name` (hidden), so readers use [name=…]:checked as before.
 *   personSelect: one person (host, organizer, check in by hand). The value is a hidden input named `name`.
 * Both fire "change" on their box when the choice changes.
 */
import { esc } from '../../ui.js';
import { openPicker } from '../projects/pick.js';

const nameOf = (b, id) => {
  const p = b.people.find((x) => x.id === id);
  return p ? p.full_name || p.email : 'Someone';
};
const chip = (b, name, id) => `<span class="ev-chip" data-id="${esc(id)}"><input type="checkbox" name="${esc(name)}" value="${esc(id)}" checked hidden>
  <span class="ev-chip-name">${esc(nameOf(b, id))}</span><button type="button" class="ev-chip-x" data-remove aria-label="Remove ${esc(nameOf(b, id))}">×</button></span>`;

/** Several people. label: the box's words ("Add people", "Add a co-host"). */
export function peoplePicker(b, name, picked = [], { label = 'Add people' } = {}) {
  const ids = [...new Set(picked || [])].filter((id) => b.people.some((p) => p.id === id));
  return `<div class="ev-people" data-people="${esc(name)}" data-label="${esc(label)}">
    <div class="ev-chips" data-chips>${ids.map((id) => chip(b, name, id)).join('')}</div>
    <button type="button" class="ev-select" data-people-add aria-haspopup="listbox" aria-expanded="false">
      <span class="ev-select-text">${esc(label)}…</span><span class="ev-select-caret" aria-hidden="true">▾</span></button>
  </div>`;
}

/** Make every peoplePicker in root work. b: the team (loadBase). hint(person): a note in the list (optional). */
export function bindPeoplePicker(root, b = null, { hint = null } = {}) {
  root.querySelectorAll('[data-people]').forEach((box) => {
    if (box.dataset.bound) return;
    box.dataset.bound = '1';
    const team = b;
    const name = box.dataset.people;
    const chips = box.querySelector('[data-chips]');
    const changed = () => box.dispatchEvent(new Event('change', { bubbles: true }));
    const add = box.querySelector('[data-people-add]');
    add.addEventListener('click', async () => {
      const have = new Set([...chips.querySelectorAll('input')].map((i) => i.value));
      const options = team.people.filter((p) => !have.has(p.id))
        .map((p) => ({ value: p.id, label: p.full_name || p.email, hint: hint ? hint(p) : (p.full_name ? p.email : '') }));
      const v = await openPicker(add, { label: box.dataset.label, options, search: true, placeholder: 'Type a name',
        width: Math.min(320, Math.max(240, add.offsetWidth)) });
      if (!v) return;
      chips.insertAdjacentHTML('beforeend', chip(team, name, v));
      changed();
      add.focus();
    });
    chips.addEventListener('click', (e) => {
      const x = e.target.closest('[data-remove]');
      if (!x) return;
      x.closest('.ev-chip').remove();
      changed();
      add.focus();
    });
  });
}

/**
 * One person. people: who can be picked (default: the whole team). id: for a <label for>. placeholder: shown when
 * nobody is picked. hint(person): a note in the list (e.g. "not invited").
 */
export function personSelect(b, name, value = '', { id = '', placeholder = 'Pick someone', people = null } = {}) {
  const list = people || b.people;
  const current = list.find((p) => p.id === value);
  return `<span class="ev-person-select" data-person-select data-placeholder="${esc(placeholder)}">
    <input type="hidden" name="${esc(name)}" value="${esc(current ? value : '')}">
    <button type="button" class="ev-select" ${id ? `id="${esc(id)}"` : ''} aria-haspopup="listbox" aria-expanded="false">
      <span class="ev-select-text${current ? '' : ' is-empty'}">${esc(current ? current.full_name || current.email : `${placeholder}…`)}</span><span class="ev-select-caret" aria-hidden="true">▾</span></button>
  </span>`;
}
export function bindPersonSelects(root, b, { people = null, hint = null, label = 'Pick someone' } = {}) {
  root.querySelectorAll('[data-person-select]').forEach((box) => {
    if (box.dataset.bound) return;
    box.dataset.bound = '1';
    const input = box.querySelector('input');
    const btn = box.querySelector('button');
    const text = btn.querySelector('.ev-select-text');
    btn.addEventListener('click', async () => {
      const list = (typeof people === 'function' ? people() : people) || b.people;
      const options = list.map((p) => ({ value: p.id, label: p.full_name || p.email, hint: hint ? hint(p) : '' }));
      const v = await openPicker(btn, { label: box.dataset.placeholder || label, options, value: input.value, search: true, placeholder: 'Type a name',
        width: Math.min(320, Math.max(240, btn.offsetWidth)) });
      if (!v) return;
      input.value = v;
      const p = list.find((x) => x.id === v);
      text.textContent = p ? p.full_name || p.email : '';
      text.classList.remove('is-empty');
      box.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
}
/** Clear a personSelect back to its placeholder. */
export function resetPersonSelect(box) {
  box.querySelector('input').value = '';
  const text = box.querySelector('.ev-select-text');
  text.textContent = `${box.dataset.placeholder}…`;
  text.classList.add('is-empty');
}
