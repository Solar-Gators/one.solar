/**
 * New item, wherever it opens: the form (kit.js → itemForm) with the Space on top, which can be changed. Another Space has its own kinds of
 * work and questions, so choosing one opens the form there with what was typed. One they can't add to offers to ask for it instead (159).
 * Also: which Space a new item over every Space is most likely for (the Timeline).
 */
import { esc } from '../../ui.js';
import { kept, touched } from '../../../../shared/half-filled.js';
import { toast } from '../../../../shared/toast.js';
import { itemForm, loadConfig, can, itemHref, openAsk, spaceTile } from './kit.js';
import { openPicker } from './pick.js';
import { divisionOf } from './whichSpace.js';

const KEEP = ['title', 'kind', 'description', 'owner_id', 'priority', 'start_date', 'due_date'];

/** Every Space, by division; where this person can't add items, it says so. */
function spaceList(b, on) {
  const sort = (p) => b.divisionById.get(divisionOf(b, p))?.sort ?? 1e9;
  return b.projects.filter((p) => !p.archived_at || p.id === on).sort((x, y) => sort(x) - sort(y) || x.name.localeCompare(y.name))
    .map((p) => ({ value: p.id, label: p.name, group: b.divisionById.get(divisionOf(b, p))?.name || 'Other Spaces', html: `${spaceTile(b, p)}<span>${esc(p.name)}</span>`, hint: can(b, p.id, 'create') ? '' : 'Ask to work here' }));
}

function spaceChoice(b, project) {
  const list = spaceList(b, project.id);
  const choice = {
    html: list.length < 2 ? '' : `<div class="pm-create-head"><span>Space</span><button type="button" class="btn btn-sm" data-new-space aria-haspopup="listbox" aria-label="Space: ${esc(project.name)}. Change it">${spaceTile(b, project)}${esc(project.name)} <span class="pm-caret" aria-hidden="true">▾</span></button></div>`,
    to: null, typed: null,
    bind(form, read) {
      const dialog = form.closest('dialog');
      if (form.elements.title.value) touched(dialog);
      form.querySelector('[data-new-space]')?.addEventListener('click', async (e) => {
        const id = await openPicker(e.currentTarget, { label: 'Space', options: list, value: project.id, placeholder: 'Find a Space', width: 320 });
        if (!id || id === project.id) return;
        if (!can(b, id, 'create')) return openAsk(`works:${id}`);   // what's typed waits here
        const was = read();
        if (was.owner_id === b.me) delete was.owner_id;   // only the form's own guess: a request to builders starts with nobody
        choice.to = id;
        choice.typed = Object.fromEntries(KEEP.filter((k) => k in was).map((k) => [k, was[k]]));
        kept(dialog);
        dialog.close();
      });
    },
  };
  return choice;
}

/** The form. given: what's decided by where it opened (a column's status, a parent…). Resolves with the new item, or null. */
export async function createItemDialog(b, cfg, given = {}) {
  const from = cfg.project.id;
  let made = null;
  for (let p = cfg.project; p; ) {
    const choice = spaceChoice(b, p);
    made = await itemForm(b, p.id === from ? cfg : await loadConfig(b, p.id), given, choice);
    p = b.projectById.get(choice.to);
    given = choice.typed || {};
  }
  if (made?.project_id && made.project_id !== from) toast(`Added ${made.key} to ${b.projectById.get(made.project_id).name}.`, 'ok', { go: { label: 'Open', href: itemHref(made.key) } });
  return made;
}
