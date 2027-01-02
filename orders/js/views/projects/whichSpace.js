/** New item over every Space (the Timeline): which Space it's most likely for, and the line in the form that says it and can change it. */
import { esc } from '../../ui.js';
import { kept, touched } from '../../../../shared/half-filled.js';

const divisionOf = (b, p) => p.division_id || b.subsystemById.get(p.subsystem_id)?.division_id || '';
/** Is this Space in what the Timeline is zoomed into ({ kind: 'division' | 'subsystem', id }, or null: everything)? */
export const inZoom = (b, p, focus) => !focus || (focus.kind === 'subsystem' ? p.subsystem_id : divisionOf(b, p)) === focus.id;

/**
 * Of the Spaces somebody may add to (`mine`), the likely ones, best first. One: that's the one. `shown`: the ids of those with a row
 * now. Zoomed into nothing, it's the Space of their own subsystem.
 */
export function likelySpaces(b, mine, focus, shown) {
  if (!focus) return mine.filter((p) => p.subsystem_id && p.subsystem_id === b.myOrg?.subsystem_id);
  const here = mine.filter((p) => inZoom(b, p, focus));
  const seen = here.filter((p) => shown.includes(p.id));
  return seen.length === 1 ? seen : [...seen, ...here.filter((p) => !seen.includes(p))];
}

/** "Space: [Battery Pack]", by division. */
function spaceField(b, spaces, on) {
  const list = [...spaces].sort((x, y) => x.name.localeCompare(y.name));
  const sort = (id) => b.divisionById.get(id)?.sort ?? 1e9;
  const groups = [...new Set(list.map((p) => divisionOf(b, p)))].sort((x, y) => sort(x) - sort(y));
  return `<div class="pm-create-head"><label for="pm-new-space">Space</label><select id="pm-new-space" class="pm-create-kind">${groups
    .map((id) => `<optgroup label="${esc(b.divisionById.get(id)?.name || 'Other')}">${list.filter((p) => divisionOf(b, p) === id)
      .map((p) => `<option value="${esc(p.id)}"${p.id === on ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>`).join('')}</select></div>`;
}
const KEEP = ['title', 'kind', 'description', 'owner_id', 'priority', 'start_date', 'due_date'];
/**
 * That line for New item's form (kit.js). Another Space has its own kinds of work and questions, so choosing one closes the form and
 * leaves `to` (its id) and `typed` here: command.js opens it there with what was typed.
 */
export function spaceChoice(b, spaces, on) {
  const choice = {
    html: spaceField(b, spaces, on), to: null, typed: null,
    bind(form, read) {
      const dialog = form.closest('dialog');
      if (form.elements.title.value) touched(dialog);   // typed before it moved here
      form.querySelector('#pm-new-space').addEventListener('change', (e) => {
        const was = read();
        if (was.owner_id === b.me) delete was.owner_id;   // only the form's own guess: a request to builders starts with nobody
        choice.to = e.target.value;
        choice.typed = Object.fromEntries(KEEP.filter((k) => k in was).map((k) => [k, was[k]]));
        kept(dialog);
        dialog.close();
      });
    },
  };
  return choice;
}
