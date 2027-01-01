/**
 * Events → Settings ("Create events"): the team's event categories (Town hall, Testing day…) and
 * the saved sets of sign-in questions, and lists of people (Machinists, Drivers…) a shift's role can be limited to.
 */
import { esc } from '../../ui.js';
import { openPicker } from '../projects/pick.js';
import { EVENT_PICTURES, categoryPicture } from '../../events/pictures.js';
import { ev } from '../../events/api.js';
import { showsLine } from '../../setRows.js';
import { ask } from '../../../../shared/ask.js';
import { loadBase, needsDatabase, header, mayCreate, invalidate, attempt, formDialog, personName, CATEGORY_TONES, categoryTone } from './kit.js';
import { hasDay } from './dayRows.js';
import { questionsEditor, bindQuestions, readQuestions, peoplePicker, bindPeoplePicker } from './form.js';
import { appTitle, icon } from '../../../../shared/icons.js';

export async function renderEventSetup(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const [b, templates, lists, listMembers] = await Promise.all([loadBase({ fresh: true }), ev.templates(), ev.lists().catch(() => []), ev.listMembers().catch(() => [])]);
  const membersOf = (id) => listMembers.filter((m) => m.list_id === id).map((m) => m.user_id);
  const may = mayCreate();
  const cats = [...b.categories].sort((a, z) => (!!a.archived_at - !!z.archived_at) || a.sort - z.sort);
  el.innerHTML = `${header(appTitle('events', 'Settings'), 'Event categories (the stats can be filtered by them), sign-in questions to reuse, and lists of people for shift roles.')}${showsLine('events')}
    <section class="card" data-spot="ev-categories"><div class="card-head"><h2>Categories</h2>${may ? '<button type="button" class="btn btn-sm" data-add-cat>+ Add a category</button>' : ''}</div>
      <ul class="ev-setup-list">${cats.map((c) => `<li class="${c.archived_at ? 'is-archived' : ''}" data-cat="${esc(c.id)}">
        ${icon(categoryPicture(c), 16)} <span class="chip-tone tone-${esc(categoryTone(c))}">${esc(c.name)}</span>${c.archived_at ? ' <span class="muted small">(retired)</span>' : ''}
        ${may ? `<span class="ev-setup-actions"><button type="button" class="btn btn-ghost btn-sm" data-edit-cat>Edit</button>
          <button type="button" class="btn btn-ghost btn-sm" data-retire-cat>${c.archived_at ? 'Bring back' : 'Retire'}</button></span>` : ''}</li>`).join('')}</ul>
      <p class="hint">Retiring a category keeps it on past events; it just isn't offered for new ones.</p></section>
    <section class="card" data-spot="ev-questions"><div class="card-head"><h2>Saved sign-in questions</h2>${may ? '<button type="button" class="btn btn-sm" data-add-set>+ New set</button>' : ''}</div>
      ${templates.length ? `<ul class="ev-setup-list">${templates.map((t) => `<li data-set="${esc(t.id)}"><strong>${esc(t.name)}</strong>
        <span class="muted small">${t.questions.map((q) => esc(q.label)).join(' · ')}</span>
        ${may ? `<span class="ev-setup-actions"><button type="button" class="btn btn-ghost btn-sm" data-edit-set>Edit</button><button type="button" class="btn btn-ghost btn-sm" data-delete-set>Delete</button></span>` : ''}</li>`).join('')}</ul>`
        : '<p class="empty">None yet. Save a set from an event\'s form ("Save these questions as a set"), or make one here.</p>'}</section>
    <section class="card"><div class="card-head"><h2>Lists of people</h2>${may ? '<button type="button" class="btn btn-sm" data-add-list>+ New list</button>' : ''}</div>
      ${lists.length ? `<ul class="ev-setup-list">${lists.map((l) => `<li class="${l.archived_at ? 'is-archived' : ''}" data-list="${esc(l.id)}"><strong>${esc(l.name)}</strong>${l.archived_at ? ' <span class="muted small">(retired)</span>' : ''}
        <span class="muted small">${membersOf(l.id).length} · ${membersOf(l.id).slice(0, 6).map((u) => esc(personName(b, u))).join(', ')}${membersOf(l.id).length > 6 ? '…' : ''}</span>
        ${may ? `<span class="ev-setup-actions"><button type="button" class="btn btn-ghost btn-sm" data-edit-list>Edit</button><button type="button" class="btn btn-ghost btn-sm" data-retire-list>${l.archived_at ? 'Bring back' : 'Retire'}</button></span>` : ''}</li>`).join('')}</ul>`
        : '<p class="empty">None yet. A list (e.g. trained machinists, drivers) lets a shift role be taken only by the people on it.</p>'}</section>`;

  const catDialog = (c = null) => formDialog({
    title: c ? `Edit ${esc(c.name)}` : 'New category',
    body: `<div class="field"><label for="cat-name">Name</label><input id="cat-name" name="name" maxlength="40" required value="${esc(c?.name || '')}" placeholder="e.g. Competition prep"></div>
      <div class="field"><label for="cat-color">Color</label><select id="cat-color" name="color">${CATEGORY_TONES.map((t) => `<option value="${t.key}" ${(c ? categoryTone(c) : 'blue') === t.key ? 'selected' : ''}>${t.label}</option>`).join('')}</select></div>
      <div class="field"><label for="cat-icon">Picture</label><button type="button" class="btn" id="cat-icon" data-cat-icon aria-haspopup="listbox"></button><input type="hidden" name="icon" value="${esc(c?.icon || '')}"></div>
      ${hasDay(b) ? `<fieldset class="field pm-checks"><legend>On its events</legend>${[['agreed', 'What we agreed', c?.agreed ?? true], ['jobs', 'Jobs for this day', !!c?.jobs]].map(([k, l, on]) => `<label class="pm-check"><input type="checkbox" name="${k}" ${on ? 'checked' : ''}> ${l}</label>`).join('')}</fieldset>` : ''}`,
    onSubmit: (f) => ev.saveCategory(c?.id || null, { name: f.elements.name.value.trim(), color: f.elements.color.value, icon: f.elements.icon.value,
      ...(hasDay(b) ? { agreed: f.elements.agreed.checked, jobs: f.elements.jobs.checked } : {}) }),
    onOpen: (f) => {
      const btn = f.querySelector('[data-cat-icon]'), field = f.elements.icon;
      const fitting = () => categoryPicture({ name: f.elements.name.value });
      const html = (k, label) => `${icon(k, 16)} <span>${esc(label)}</span>`;
      const draw = () => (btn.innerHTML = field.value ? html(field.value, EVENT_PICTURES.find(([k]) => k === field.value)?.[1] || '') : html(fitting(), 'Fits its name'));
      f.elements.name.addEventListener('input', draw);
      btn.addEventListener('click', async () => {
        const to = await openPicker(btn, { label: 'Picture', value: field.value, search: true, placeholder: 'Find a picture',
          options: [{ value: '', label: 'Fits its name', html: html(fitting(), 'Fits its name') }, ...EVENT_PICTURES.map(([k, label]) => ({ value: k, label, html: html(k, label) }))] });
        if (to !== undefined) (field.value = to, draw());
      });
      draw();
    },
  });
  const setDialog = (t = null) => formDialog({
    title: t ? `Edit ${esc(t.name)}` : 'New set of sign-in questions', wide: true,
    body: `<div class="field"><label for="set-name">Name</label><input id="set-name" name="name" maxlength="80" required value="${esc(t?.name || '')}" placeholder="e.g. Testing day sign-in"></div>
      ${questionsEditor(t?.questions || [{}])}`,
    onOpen: (f) => bindQuestions(f),
    onSubmit: (f) => {
      const questions = readQuestions(f);
      if (!questions.length) throw new Error('Add at least one question.');
      return ev.saveTemplate(t?.id || null, { name: f.elements.name.value.trim(), questions });
    },
  });
  const listDialog = (l = null) => formDialog({
    title: l ? `Edit ${esc(l.name)}` : 'New list', wide: true,
    body: `<div class="field"><label for="list-name">Name</label><input id="list-name" name="name" maxlength="60" required value="${esc(l?.name || '')}" placeholder="e.g. Trained machinists"></div>
      <div class="field"><span class="label">People</span>${peoplePicker(b, 'member', l ? membersOf(l.id) : [])}</div>`,
    onOpen: (f) => bindPeoplePicker(f, b),
    onSubmit: (f) => ev.saveList(l?.id || null, { name: f.elements.name.value.trim(), members: [...f.querySelectorAll('[name=member]:checked')].map((i) => i.value) }),
  });
  const done = () => (invalidate(), ctx.rerender());
  el.querySelector('[data-add-list]')?.addEventListener('click', async () => (await listDialog()) && done());
  el.querySelector('[data-add-cat]')?.addEventListener('click', async () => (await catDialog()) && done());
  el.querySelector('[data-add-set]')?.addEventListener('click', async () => (await setDialog()) && done());
  el.addEventListener('click', async (x) => {
    const cat = b.categoryById.get(x.target.closest('[data-cat]')?.dataset.cat);
    const set = templates.find((t) => t.id === x.target.closest('[data-set]')?.dataset.set);
    if (x.target.closest('[data-edit-cat]') && (await catDialog(cat))) done();
    if (x.target.closest('[data-retire-cat]') && (await attempt(() => ev.saveCategory(cat.id, { archived: !cat.archived_at }), cat.archived_at ? 'Brought back' : 'Retired'))) done();
    if (x.target.closest('[data-edit-set]') && (await setDialog(set))) done();
    const list = lists.find((l) => l.id === x.target.closest('[data-list]')?.dataset.list);
    if (x.target.closest('[data-edit-list]') && (await listDialog(list))) done();
    if (x.target.closest('[data-retire-list]') && (await attempt(() => ev.saveList(list.id, { archived: !list.archived_at }), list.archived_at ? 'Brought back' : 'Retired'))) done();
    if (x.target.closest('[data-delete-set]') && (await ask({ title: `Delete the set "${set.name}"?`, text: 'Events that used it keep their questions.', ok: 'Delete set', danger: true }))
      && (await attempt(() => ev.saveTemplate(set.id, { archived: true }), 'Deleted'))) done();
  });
}
