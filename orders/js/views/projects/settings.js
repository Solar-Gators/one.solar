/**
 * A Space's Settings (the gear): one page with a list of parts at the side, the everyday ones first. Each part saves by itself, shows
 * only to people whose role may change it, and the database checks every save again. On a phone the list is the first thing, and a
 * part opens in its place.
 */
import { esc, fmtDateTime, setFlash, softReads } from '../../ui.js';
import { auth } from '../../auth.js';
import { ask } from '../../../../shared/ask.js';
import { guardLeaving, releaseGuard } from '../../leaveGuard.js';
import { pm } from '../../projects/api.js';
import { holdsValue, builderRole, isProcess, CAPS, roleGives, TONES, FIELD_TYPES, BUILTIN_FIELDS, PRIORITIES, DOC_CATEGORIES, fieldLabel, layoutFor, filterText, starterRules, newId } from '../../projects/core.js';
import { checkFormula, FORMULA_FUNCTIONS, FORMULA_BUILTINS } from '../../projects/formula.js';
import { can, formDialog, attempt, toast, invalidate, loadConfig, peopleField, personName, avatar, bindOrgPickers, typeBadge, formSections, canCreateProjects, conditionDialog, projectHref, OPTIONAL_TABS, infoTip } from './kit.js';
import { renderWorkflows, actionsEditor } from './workflowEditor.js';
import { pickPerson } from './pick.js';
import { FILE_KINDS } from '../../answers.js';
import { applyConfigDialog, download } from './templates.js';

// [address, name, the capability it takes, its group], or the part it sits under when it isn't in the list itself
const GROUPS = { day: 'Everyday', work: 'How work is set up' };
const PARTS = [['about', 'About', 'configure', 'day'], ['making', 'Processes and builders', 'members', 'day'], ['people', 'People', 'members', 'day'], ['dates', 'Dates', 'configure', 'day'],
  ['types', 'Kinds of work', 'configure', 'work'], ['workflows', 'Statuses', 'workflows', 'work'], ['rules', 'Automatic rules', 'automations', 'work'], ['access', 'Who may do what', 'members', 'work'],
  ['templates', 'Templates', 'configure', 'work'], ['tabs', 'Tabs and planning', 'configure', 'work'], ['archive', 'Archive or delete', 'configure', 'work'],
  ['fields', 'Fields', 'configure', 'types'], ['forms', 'Forms', 'configure', 'types']];
const OLD = { details: 'about' };   // addresses from before, still good
const opt = (v, l, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(l)}</option>`;
const TRIGGERS = [['created', 'An item is created'], ['updated', 'An item is changed'], ['status', 'An item changes status'], ['assigned', 'An item gets a new owner'], ['comment', 'Someone comments'],
  ['dependency_done', 'Everything it was waiting on is finished'], ['milestone', 'A milestone is reached'], ['due_soon', 'An item is due soon'], ['overdue', 'An item is overdue'], ['schedule', 'On a schedule']];

export async function renderSettings(el, scope) {
  const { b, project } = scope;
  const parts = PARTS.filter(([k, , cap]) => can(b, project.id, cap) && (k !== 'making' || builderRole(scope.cfg)) && (k !== 'archive' || can(b, project.id, 'space') || auth.can('projects.manage')));
  if (!parts.length) return void (el.innerHTML = '<div class="empty"><p><strong>Your role in this Space can\'t change its settings.</strong></p><p>Ask the Space lead.</p></div>');
  const asked = OLD[scope.params.sub] || scope.params.sub;
  const [tab, , , under] = parts.find(([k]) => k === asked) || parts[0];
  const base = projectHref(project.key, 'settings');
  const at = GROUPS[under] ? tab : under;
  const up = GROUPS[under] ? null : parts.find(([k]) => k === under);
  const group = (g) => {
    const list = parts.filter(([, , , x]) => x === g);
    return list.length ? `<h2>${GROUPS[g]}</h2><ul>${list.map(([k, l]) => `<li><a href="${base}/${k}" ${k === at ? 'aria-current="page"' : ''}>${l}</a></li>`).join('')}</ul>` : '';
  };
  el.innerHTML = `<div class="pm-settings${asked ? '' : ' is-index'}"><nav class="pm-set-nav" aria-label="Settings">${Object.keys(GROUPS).map(group).join('')}</nav>
    <div class="pm-set-part"><p class="pm-back-line pm-set-back"><a href="${base}">← Settings</a></p>${up ? `<p class="pm-back-line"><a href="${base}/${up[0]}">← ${esc(up[1])}</a></p>` : ''}<div data-pane></div></div></div>`;
  const pane = el.querySelector('[data-pane]');
  const s = { ...scope, base, reload: async () => (invalidate(project.id), await loadConfig(b, project.id), scope.rerender()) };
  return ({ about, making, people, dates, types, workflows: renderWorkflows, fields, forms, rules, access, templates, tabs: tabsAndPlanning, archive })[tab](pane, s);
}

/** A part that is one form: its Save saves only what's in it. */
const partForm = (title, body, intro = '') => `<form class="card" data-part><h2>${title}</h2>${intro ? `<p class="muted">${intro}</p>` : ''}${body}<div class="form-actions"><button type="submit" class="btn btn-primary">Save</button></div></form>`;
/** read(form) → what to save, or nothing when it already said what's wrong. Leaving with something unsaved asks first. */
function bindPart(el, { project, rerender }, read) {
  const form = el.querySelector('[data-part]');
  let dirty = false;
  form.addEventListener('input', () => (dirty = true));
  form.addEventListener('change', () => (dirty = true));
  guardLeaving(form, () => dirty);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const p = read(form);
    if (p && (await attempt(() => pm.saveProject(project.id, { version: project.version, ...p }), 'Saved.'))) (releaseGuard(), invalidate(), rerender());
  };
  return form;
}
const lines = (v) => v.split('\n').map((x) => x.trim()).filter(Boolean);
// 098: moving, hiding or archiving a space takes more than leading it (the database checks again)
const lockedFor = (b, project) => (can(b, project.id, 'space') ? '' : ' disabled title="This takes a Space admin or an Admin"');

// ---- About ---------------------------------------------------------------------------------------------
function about(el, scope) {
  const { b, project } = scope;
  const locked = lockedFor(b, project);
  const others = project.participants.length;
  el.innerHTML = partForm('About', `
      <div class="form-grid"><div class="field span-3"><label for="pd-name">Name</label><input id="pd-name" name="name" type="text" maxlength="120" required value="${esc(project.name)}"></div>
        <div class="field"><label>Key</label><output class="pm-formula">${esc(project.key)}</output><div class="hint">Can't change: it's in every item's name.</div></div>
        <div class="field span-4"><label for="pd-desc">About this Space</label><textarea id="pd-desc" data-rich data-pictures="space:${esc(project.id)}" name="description" rows="3">${esc(project.description)}</textarea></div>
        <div class="field span-2"><label for="pd-lead">Space lead</label>${peopleField('lead', 'pd-lead', b, project.lead_id, { blank: 'Nobody' })}</div>
        <div class="field span-2"><label for="pd-vehicle">Car (optional)</label><input id="pd-vehicle" name="vehicle" type="text" maxlength="80" value="${esc(project.vehicle)}"></div>
        <div class="field span-2"><label for="pd-div">CE division</label><select id="pd-div" name="division" data-division${locked}>${opt('', '—', !project.division_id)}${b.divisions.filter((d) => !d.archived_at || d.id === project.division_id).map((d) => opt(d.id, d.name, d.id === project.division_id)).join('')}</select></div>
        <div class="field span-2"><label for="pd-sub">Subsystem</label><select id="pd-sub" name="subsystem" data-subsystem${locked}>${opt('', '—', !project.subsystem_id)}${b.subsystems.filter((s) => !s.archived_at || s.id === project.subsystem_id).map((s) => `<option value="${esc(s.id)}" data-div="${esc(s.division_id)}" ${s.id === project.subsystem_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div></div>
      <fieldset class="pm-section"><legend>Other subsystems involved</legend><details class="pm-multi"><summary>${others || 'No'} other subsystem${others === 1 ? '' : 's'}</summary>
        <div class="pm-checks">${b.subsystems.filter((s) => !s.archived_at).map((s) => `<label class="pm-check"><input type="checkbox" name="part" value="${esc(s.id)}" data-div="${esc(s.division_id)}" ${project.participants.some((p) => p.subsystem_id === s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('')}</div></details></fieldset>`);
  bindPart(el, scope, (form) => {
    const f = form.elements;
    return { name: f.name.value.trim(), description: f.description.value, lead_id: f.lead.value || null, division_id: f.division.value || null, subsystem_id: f.subsystem.value || null, vehicle: f.vehicle.value,
      participants: [...form.querySelectorAll('[name=part]:checked')].map((n) => ({ division_id: n.dataset.div, subsystem_id: n.value })) };
  });
  bindOrgPickers(el);
}

// ---- Dates ---------------------------------------------------------------------------------------------
/** V4: one phase: name, from, to, color. */
const phaseRow = (ph) => `<div class="pm-phase-row"><input type="text" data-ph="name" maxlength="40" value="${esc(ph.name || '')}" placeholder="Design" aria-label="Phase name">
  <input type="date" data-ph="start" value="${esc(ph.start || '')}" aria-label="Starts"><input type="date" data-ph="end" value="${esc(ph.end || '')}" aria-label="Ends">
  <select data-ph="tone" aria-label="Color">${TONES.map((t) => `<option value="${t}" ${(ph.tone || 'blue') === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
  <button type="button" class="btn btn-sm btn-ghost" data-del-phase aria-label="Remove this phase">✕</button></div>`;

function dates(el, scope) {
  const st = scope.project.settings;
  const days = st.working_days?.length ? st.working_days.map(Number) : [1, 2, 3, 4, 5];
  el.innerHTML = partForm('Dates', `
      <fieldset class="pm-section"><legend>Working days</legend><div class="pm-checks">${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, n) => `<label class="pm-check"><input type="checkbox" name="wd" value="${n}" ${days.includes(n) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
        <p class="hint">The Timeline uses these to forecast when work will finish.</p></fieldset>
      <div class="field"><label for="pd-off">Days off (one date per line, e.g. 2027-03-15)</label><textarea id="pd-off" name="holidays" rows="3" placeholder="2027-03-15">${esc((st.holidays || []).join('\n'))}</textarea></div>
      <fieldset class="pm-section"><legend>Phases</legend><p class="hint" style="margin-top:0">Stretches of time like Design, Build and Test, shaded on the Timeline. They never move items.</p>
        <div data-phases class="pm-phases">${(st.phases || []).map(phaseRow).join('')}</div>
        <p><button type="button" class="btn btn-sm" data-add-phase>+ Phase</button></p></fieldset>`);
  const box = el.querySelector('[data-phases]');
  const form = bindPart(el, scope, (f) => {
    const phases = [...box.querySelectorAll('.pm-phase-row')].map((r) => ({ name: r.querySelector('[data-ph=name]').value.trim(), start: r.querySelector('[data-ph=start]').value,
      end: r.querySelector('[data-ph=end]').value, tone: r.querySelector('[data-ph=tone]').value })).filter((p) => p.name || p.start || p.end);
    const bad = phases.find((p) => !p.name || !p.start || !p.end || p.end < p.start);
    if (bad) return void toast(bad.name ? `"${bad.name}" needs a start and an end, and the end can't be before the start.` : 'Give each phase a name.', 'bad');
    return { settings: { working_days: [...f.querySelectorAll('[name=wd]:checked')].map((n) => Number(n.value)), holidays: lines(f.elements.holidays.value), phases } };
  });
  el.querySelector('[data-add-phase]').onclick = () => {
    if (box.children.length >= 20) return toast('Up to 20 phases.', 'bad');
    box.insertAdjacentHTML('beforeend', phaseRow({}));
    box.lastElementChild.querySelector('input').focus();
  };
  box.addEventListener('click', (e) => {
    const x = e.target.closest('[data-del-phase]');
    if (x) (x.closest('.pm-phase-row').remove(), form.dispatchEvent(new Event('change')));
  });
}

// ---- Tabs and planning ---------------------------------------------------------------------------------
function tabsAndPlanning(el, scope) {
  const st = scope.project.settings;
  const off = st.hidden_tabs || [];
  el.innerHTML = partForm('Tabs and planning', `
      <fieldset class="pm-section"><legend>Tabs</legend><p class="hint" style="margin-top:0">Untick the ones this Space doesn't use. Board, Files and Overview always show; a hidden tab still opens from a link.</p>
        <div class="pm-checks">${OPTIONAL_TABS.map(([k, l]) => `<label class="pm-check"><input type="checkbox" name="tab" value="${esc(k)}" ${off.includes(k) ? '' : 'checked'}> ${esc(l)}</label>`).join('')}</div></fieldset>
      <fieldset class="pm-section"><legend>Sprints</legend><label class="pm-check"><input type="checkbox" name="sprints" ${st.sprints ? 'checked' : ''}> Plan in sprints: a week or two of work at a time, on a Backlog tab of its own</label>
        <div class="field" style="max-width:220px;margin-top:8px"><label for="pd-sprint-days">A sprint lasts (days)</label><input id="pd-sprint-days" name="sprint_days" type="number" min="1" max="90" value="${esc(st.sprint_days || 14)}"></div></fieldset>
      <div class="field"><label for="pd-cats">Categories for links (one per line)</label><textarea id="pd-cats" name="cats" rows="4">${esc((st.doc_categories?.length ? st.doc_categories : DOC_CATEGORIES).join('\n'))}</textarea></div>`);
  bindPart(el, scope, (form) => {
    const gone = OPTIONAL_TABS.map(([k]) => k).filter((k) => !form.querySelector(`[name=tab][value="${k}"]`).checked);
    return { settings: { sprints: form.elements.sprints.checked, sprint_days: Number(form.elements.sprint_days.value) || 14, doc_categories: lines(form.elements.cats.value), hidden_tabs: gone } };
  });
}

// ---- Archive or delete ---------------------------------------------------------------------------------
function archive(el, { b, project, rerender }) {
  const may = can(b, project.id, 'space');
  el.innerHTML = `${may ? `<section class="card"><h2>${project.archived_at ? 'This Space is archived' : 'Archive this Space'}</h2>
      <p class="muted">${project.archived_at ? 'Everything in it is still here, but nothing new can be added until it\'s restored.' : 'Nothing is deleted. It leaves the list of Spaces, and nothing new can be added until it\'s restored.'}</p>
      <button type="button" class="btn" data-archive-space>${project.archived_at ? 'Restore this Space' : 'Archive this Space'}</button></section>` : ''}
    ${auth.can('projects.manage') ? `<section class="card pm-danger-zone"><h2>Delete this Space</h2>
      <p class="muted">Deletes ${esc(project.name)} and everything in it for good: items, comments, history, workflows, boards and files.${project.subsystem_id ? ' Its subsystem gets a fresh, empty Space right away.' : ''} To keep it but hide it, archive it instead.</p>
      <button type="button" class="btn btn-danger" data-delete-space>Delete this Space…</button></section>` : ''}`;
  el.querySelector('[data-archive-space]')?.addEventListener('click', async () => {
    const on = !project.archived_at;
    if (on && !(await ask({ title: `Archive ${project.name}?`, text: 'Nothing is deleted, and it can be restored here.', ok: 'Archive' }))) return;
    if (await attempt(() => pm.saveProject(project.id, { version: project.version, archived: on }), on ? `${project.name} is archived.` : `${project.name} is back.`)) (invalidate(), rerender());
  });
  el.querySelector('[data-delete-space]')?.addEventListener('click', async () => {
    const res = await formDialog({ title: `Delete ${esc(project.name)} for good?`, submit: 'Delete this Space', danger: true,
      body: `<p class="alert alert-error">Everything in <strong>${esc(project.name)}</strong> is deleted: every item, comment, history, workflow, board and file. This can't be undone.</p>
        <div class="field"><label for="del-key">Type its key, <strong>${esc(project.key)}</strong>, to confirm</label><input id="del-key" name="key" type="text" autocomplete="off" required pattern="${esc(project.key)}|${esc(project.key.toLowerCase())}"></div>`,
      onSubmit: (f) => pm.deleteProject(project.id, f.elements.key.value) });
    if (!res) return;
    setFlash(`Deleted ${res.key}${res.items ? ` and its ${res.items} item${res.items === 1 ? '' : 's'}` : ''}.${res.new_space ? ` Its subsystem has a fresh, empty space: ${res.new_space}.` : ''}`);
    invalidate();
    location.hash = '#/projects/all';
  });
}

// ---- Processes and builders (148: only in a making Space) ------------------------------------------------
function making(el, scope) {
  const { b, project, cfg, base, reload } = scope;
  const list = cfg.types.filter((t) => !t.archived_at && isProcess(cfg, t));
  const setUp = can(b, project.id, 'configure');
  const asked = setUp && list.find((t) => t.id === scope.params.sub2);
  if (asked) return questions(el, scope, asked);
  const buildersOf = (t) => cfg.builders.filter((x) => x.type_id === t.id);
  el.innerHTML = `<section class="card"><h2>Processes and builders</h2>
      <p class="muted">Anyone on the team can send a request. Only a process's builders can review it, start it and say it's ready; so can the people who manage this Space.</p>
      <ul class="pm-mini pm-processes">${list.map((t) => `<li data-type="${esc(t.id)}"><h3>${typeBadge(t, true)}</h3>
        ${setUp ? `<a href="${base}/making/${esc(t.id)}" aria-label="What we ask for: ${esc(t.name)}">What we ask for</a>` : ''}
        <div class="pm-builders">${buildersOf(t).map((x) => `<span class="chip">${esc(personName(b, x.user_id))}<button type="button" class="icon-btn" data-drop="${esc(x.user_id)}" aria-label="Take ${esc(personName(b, x.user_id))} off ${esc(t.name)}" title="Take off the list">&times;</button></span>`).join('') || '<span class="muted">No builders yet. New requests go to the Space lead.</span>'}
          <button type="button" class="btn btn-sm" data-add-builder aria-label="Add a builder for ${esc(t.name)}">+ Builder</button></div></li>`).join('')}</ul>
      ${setUp ? `<p><button type="button" class="btn" data-add-process ${list.length ? '' : 'disabled'}>Add a process</button></p>
      <p class="hint">Every process has the same steps and its own questions. Rename or archive one under <a href="${base}/types">Kinds of work</a>.</p>` : ''}</section>`;
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    const type = t && list.find((x) => x.id === t.closest('[data-type]')?.dataset.type);
    if (t?.dataset.addBuilder !== undefined) {
      const on = buildersOf(type).map((x) => x.user_id);
      const id = await pickPerson(t, b, null, { blank: null, label: `Builder for ${type.name}`, among: b.people.map((p) => p.id).filter((p) => !on.includes(p)) });
      if (id && (await attempt(() => pm.setBuilder(type.id, id, true), `${personName(b, id)} can build: ${type.name}.`))) reload();
    } else if (t?.dataset.drop) {
      const name = personName(b, t.dataset.drop);
      if (await ask({ title: `Take ${name} off ${type.name}?`, text: 'They can\'t make builder moves any more. Requests they have stay theirs until someone else takes them.', ok: 'Take off the list' })
        && (await attempt(() => pm.setBuilder(type.id, t.dataset.drop, false), `${name} is off the list.`))) reload();
    } else if (t?.dataset.addProcess !== undefined) {
      const made = await formDialog({ title: 'Add a process', submit: 'Next: what we ask for',
        body: `<div class="form-grid"><div class="field span-2"><label for="pr-name">Name</label><input id="pr-name" name="name" type="text" maxlength="40" required placeholder="Waterjet"></div>
            <div class="field"><label for="pr-icon">Icon (optional)</label><input id="pr-icon" name="icon" type="text" maxlength="8" placeholder="⚙"></div>
            <div class="field span-4"><label for="pr-from">Start from</label><select id="pr-from" name="from">${list.map((x) => opt(x.id, x.name)).join('')}</select>
              <div class="hint">Copies its questions. Changing one process never changes the other.</div></div></div>`,
        onSubmit: (f) => pm.addProcess(project.id, { name: f.elements.name.value.trim(), icon: f.elements.icon.value.trim(), color: TONES.find((x) => x !== 'gray' && !cfg.types.some((t) => t.color === x)) || 'blue', copy_from: f.elements.from.value }) });
      if (made) {
        toast(`${made.name} is added. Say what it asks for, then pick its builders.`);
        invalidate(project.id);
        await loadConfig(b, project.id);
        location.hash = `${base.replace(/^[^#]*#/, '#')}/making/${made.id}`;
      }
    }
  });
}

const ASK_KINDS = [['files', 'File'], ['pictures', 'Pictures'], ['select', 'Choice'], ['text', 'Short text'], ['longtext', 'Long text'], ['decimal', 'Number'], ['date', 'Date'], ['url', 'Link']];
const NEEDS = [['required', 'Required'], ['optional', 'Optional'], ['off', 'Not asked']];
const kindName = (k) => ASK_KINDS.find(([x]) => x === k)?.[1] || (k === 'integer' ? 'Number' : FIELD_TYPES.find(([x]) => x === k)?.[1] || 'Short text');
const OWN = { due_date: 'date', start_date: 'date', description: 'longtext', acceptance: 'longtext' };   // the item's own fields

/**
 * What one process asks for (settings/making/<its id>), in order. Everything the request form says is on this page: a question's hint is in
 * its own row, and the preview is the real form drawn from the same list.
 */
function questions(el, { b, cfg, base, reload }, type) {
  const saved = cfg.layouts.find((l) => l.kind === 'create' && l.type_id === type.id);
  const rows = (saved?.sections || []).flatMap((s) => s.fields);
  const mine = cfg.fields.filter((f) => !f.archived_at && f.type_ids.length === 1 && f.type_ids[0] === type.id);
  const row = (key, need, said = {}) => {
    const f = cfg.fields.find((x) => `cf.${x.key}` === key);
    return { key, need, name: f?.name || said.label || fieldLabel(key), kind: f?.type || OWN[key], hint: (f ? f.description : said.hint) || '', options: f?.options || [], start: f?.default_value ?? '', field: f,
      shared: !!f && !mine.includes(f) };
  };
  const qs = [...rows.map((r) => row(r.key, r.required ? 'required' : 'optional', r)), ...mine.filter((f) => !rows.some((r) => r.key === `cf.${f.key}`)).map((f) => row(`cf.${f.key}`, 'off'))];
  let open = -1;
  let dirty = false;
  let n = 0;

  const about = (q) => (q.kind === 'files' ? `File: ${q.options.join(', ') || 'pick at least one kind'}` : ['select', 'multiselect'].includes(q.kind) ? `Choice: ${q.options.join(', ') || 'no answers yet'}` : kindName(q.kind))
    + (q.start !== '' ? `, starts as ${q.start}` : '');
  const editor = (q, i) => `<div class="pm-q-edit"><div class="form-grid">
        <div class="field span-2"><label for="q-name">Question</label><input id="q-name" type="text" maxlength="60" data-q="name" value="${esc(q.name)}" placeholder="Drawing"></div>
        <div class="field span-2"><label>Kind</label><output class="pm-q-kind">${esc(kindName(q.kind))}</output></div>
        ${q.kind === 'files' ? `<div class="field span-4"><label id="q-files">File types it takes</label><div class="pm-q-kinds" role="group" aria-labelledby="q-files">${FILE_KINDS.map((k) => `<button type="button" class="btn btn-sm" data-kind-on="${k}" aria-pressed="${q.options.includes(k)}">${q.options.includes(k) ? '✓ ' : ''}${k}</button>`).join('')}</div></div>` : ''}
        ${['select', 'multiselect'].includes(q.kind) ? `<div class="field span-4"><label for="q-options">Answers, one per line</label><textarea id="q-options" rows="4" data-q="options">${esc(q.options.join('\n'))}</textarea></div>` : ''}</div>
      <div class="form-actions"><button type="button" class="btn btn-ghost" data-remove="${i}">Remove</button><button type="button" class="btn" data-done>Done</button></div></div>`;
  const draw = () => {
    el.querySelector('[data-questions]').innerHTML = `<li class="pm-q-first"><div class="pm-q-row"><span class="pm-q-name"><strong>What do you need made?</strong><span class="muted small">The request's title. Always asked first.</span></span></div></li>${qs.map((q, i) => `<li data-i="${i}" class="${q.need === 'off' ? 'is-off' : ''}${i === open ? ' is-open' : ''}"><div class="pm-q-row">
        <span class="pm-q-move"><button type="button" class="icon-btn" data-move="-1" ${i ? '' : 'disabled'} aria-label="Move ${esc(q.name || 'this question')} up">↑</button><button type="button" class="icon-btn" data-move="1" ${i < qs.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(q.name || 'this question')} down">↓</button></span>
        <span class="pm-q-name"><strong data-name>${esc(q.name || 'New question')}</strong><span class="muted small" data-about>${esc(about(q))}</span></span>
        <select data-need aria-label="${esc(q.name || 'New question')}: required or not">${NEEDS.map(([k, l]) => `<option value="${k}" ${k === q.need ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${q.shared ? '<span class="muted small" title="Other kinds of work have this field too. Change it under Kinds of work, All fields.">Shared</span>' : `<button type="button" class="btn btn-sm" data-edit aria-expanded="${i === open}" aria-label="Edit ${esc(q.name || 'this question')}">Edit</button>`}</div>
        <input type="text" class="pm-q-hint" data-q="hint" maxlength="500" value="${esc(q.hint)}" placeholder="Hint under the question (optional)" aria-label="Hint under ${esc(q.name || 'this question')}" ${q.shared ? 'disabled' : ''}>
        ${i === open ? editor(q, i) : ''}</li>`).join('')}`;
    preview();
  };
  const preview = () => {
    const as = qs.filter((q) => q.need !== 'off').map((q, i) => ({ ...q, at: q.key || `cf.new_${i}` }));
    const fields = as.filter((q) => q.at.startsWith('cf.')).map((q) => ({ validation: {}, type_ids: [], default_value: null, ...q.field, key: q.at.slice(3), name: q.name || 'New question', type: q.kind, description: q.hint, options: q.options }));
    el.querySelector('[data-preview]').innerHTML = `<div class="field"><input type="text" class="pm-create-title" placeholder="What do you need made?" aria-label="What do you need made?"></div>${formSections([{ title: '',
      fields: as.map((q) => ({ key: q.at, required: q.need === 'required', ...(q.at.startsWith('cf.') ? {} : { label: q.name, hint: q.hint }) })) }], { b, cfg: { ...cfg, fields }, item: {}, parents: [], collaborators: [] })}`;
  };
  const changed = () => {
    dirty = true;
    el.querySelector('[data-save]').disabled = false;
  };

  el.innerHTML = `<p class="pm-back-line"><a href="${base}/making">← Processes and builders</a></p><section class="card pm-questions"><h2>What we ask for: ${typeBadge(type, true)}</h2>
      <p class="muted">Requests already sent keep their answers and files. Changes are only for new requests.</p>
      <div class="pm-q-cols"><div><ul data-questions></ul>
          <button type="button" class="btn" data-add aria-expanded="false">+ Add a question</button>
          <div class="pm-q-kinds" data-kinds hidden role="group" aria-label="What kind of question">${ASK_KINDS.map(([k, l]) => `<button type="button" class="btn btn-sm" data-new="${k}">${l}</button>`).join('')}</div>
          <div class="form-actions"><button type="button" class="btn btn-primary" data-save disabled>Save changes</button></div></div>
        <div><h3>Preview</h3><div class="pm-form-preview" data-preview inert></div></div></div></section>`;
  draw();
  guardLeaving(el.querySelector('.pm-questions'), () => dirty);

  const list = el.querySelector('[data-questions]');
  const at = (t) => Number(t.closest('[data-i]')?.dataset.i);
  list.addEventListener('input', (e) => {
    const q = qs[at(e.target)];
    const k = e.target.dataset.q;
    if (!q || !k) return;
    q[k] = k === 'options' ? e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) : e.target.value;
    const li = e.target.closest('li');
    li.querySelector('[data-name]').textContent = q.name || 'New question';
    li.querySelector('[data-about]').textContent = about(q);
    changed();
    preview();
  });
  list.addEventListener('change', (e) => {
    if (!e.target.matches('[data-need]')) return;
    qs[at(e.target)].need = e.target.value;
    e.target.closest('li').classList.toggle('is-off', e.target.value === 'off');
    changed();
    preview();
  });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    const i = at(t);
    const focus = (what) => el.querySelector(what)?.focus();
    if (d.move) {
      const j = i + Number(d.move);
      [qs[i], qs[j]] = [qs[j], qs[i]];
      open = open === i ? j : open === j ? i : open;
      (changed(), draw(), focus(`[data-i="${j}"] [data-move="${d.move}"]:not(:disabled), [data-i="${j}"] [data-move]:not(:disabled)`));
    } else if ('edit' in d) {
      open = open === i ? -1 : i;
      (draw(), focus(open === i ? '#q-name' : `[data-i="${i}"] [data-edit]`));
    } else if ('done' in d) {
      open = -1;
      (draw(), focus(`[data-i="${i}"] [data-edit]`));
    } else if (d.remove) {
      qs.splice(i, 1);
      open = -1;
      (changed(), draw(), focus('[data-add]'));
    } else if (d.kindOn) {
      const q = qs[i];
      q.options = FILE_KINDS.filter((k) => (k === d.kindOn) !== q.options.includes(k));
      (changed(), draw(), focus(`[data-kind-on="${d.kindOn}"]`));
    } else if ('add' in d) {
      const box = el.querySelector('[data-kinds]');
      box.hidden = !box.hidden;
      t.setAttribute('aria-expanded', !box.hidden);
    } else if (d.new) {
      qs.push({ key: '', id: ++n, need: 'optional', name: '', kind: d.new, hint: '', options: d.new === 'files' ? ['PDF'] : [], start: '' });
      open = qs.length - 1;
      el.querySelector('[data-kinds]').hidden = true;
      el.querySelector('[data-add]').setAttribute('aria-expanded', 'false');
      (changed(), draw(), focus('#q-name'));
    } else if ('save' in d) {
      t.disabled = true;
      const done = await attempt(() => pm.saveQuestions(type.id, { seen: saved?.updated_at || null, questions: qs.map(({ key, name, kind, hint, options, need }) => ({ key, name, kind, hint, options, need })) }));
      if (!done) return void (t.disabled = false);
      releaseGuard();
      toast(done.kept.length ? `Saved. ${done.kept.join(', ')}: requests already sent have answers, so it stays here as "Not asked".` : 'Saved. New requests ask this from now on.');
      reload();
    }
  });
}

// ---- People, and who may do what -----------------------------------------------------------------------
const withinMine = (b, project) => {
  const mine = new Set(b.caps[project.id]);
  return (caps) => roleGives(caps).every((c) => mine.has(c));
};
async function people(el, { b, project, cfg, reload }) {
  const within = withinMine(b, project);
  const roleOpts = (sel) => cfg.roles.filter((r) => r.key !== 'builder').map((r) => `<option value="${esc(r.id)}" ${r.id === sel ? 'selected' : ''} ${within(r.caps) ? '' : 'disabled'}>${esc(r.name)}</option>`).join('');
  const outside = b.people.filter((p) => !cfg.members.some((m) => m.user_id === p.id));
  const crew = project.subsystem_id ? (await pm.subsystemPeople(project.subsystem_id).catch(() => [])).filter((x) => b.personById.get(x.user_id) && !cfg.members.some((m) => m.user_id === x.user_id)) : [];
  const sub = b.subsystemById.get(project.subsystem_id)?.name || 'the subsystem';
  el.innerHTML = `<section class="card"><h2>People</h2>
      <p class="muted">${project.visibility === 'team' ? 'The whole team can see this Space. People listed here can do more, by their role.' : 'Only these people (and anyone who manages all Spaces) can see this Space.'} <a href="${projectHref(project.key, 'settings/access')}">What each role may do</a></p>
      ${cfg.members.length ? `<div class="table-wrap"><table class="table pm-table"><thead><tr><th>Person</th><th>Role in this Space</th><th></th></tr></thead><tbody>${cfg.members.map((m) => `<tr data-user="${esc(m.user_id)}">
        <td>${avatar(b, m.user_id)} ${esc(personName(b, m.user_id))}</td><td><select data-role aria-label="Role of ${esc(personName(b, m.user_id))}">${roleOpts(m.role_id)}</select></td>
        <td><button type="button" class="btn btn-sm btn-ghost" data-remove>Remove</button></td></tr>`).join('')}</tbody></table></div>` : ''}
      <form data-add class="pm-filters" style="margin-top:10px">${peopleField('user', 'pm-add-member', b, null, { blank: 'Add someone…', required: true, among: outside.map((p) => p.id) })}
        <select name="role" aria-label="Their role">${roleOpts(cfg.roles.find((r) => ['contributor', 'requester'].includes(r.key))?.id)}</select><button type="submit" class="btn">Add</button></form>
      <p class="hint">You can only hand out roles that can do no more than your own.</p></section>
    ${crew.length ? `<section class="card"><h2>In ${esc(sub)}</h2><p class="muted">They're in the subsystem, so they can work here without being added above. Who is in it is set on <a href="../people/#/people">People</a>.</p>
      <ul class="pm-mini">${crew.map((x) => `<li>${avatar(b, x.user_id)} ${esc(personName(b, x.user_id))}${x.leads ? ' <span class="muted">Subsystem lead</span>' : ''}</li>`).join('')}</ul></section>` : ''}`;
  el.addEventListener('change', async (e) => {
    const user = e.target.closest('[data-user]')?.dataset.user;
    if (user && e.target.matches('[data-role]')) (await attempt(() => pm.setMember(project.id, user, e.target.value), 'Role changed.')) ? (invalidate(), reload()) : reload();
  });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    const user = t?.closest('[data-user]')?.dataset.user;
    if (t?.dataset.remove !== undefined && (await ask({ title: `Remove ${personName(b, user)} from this Space?`, text: 'Their items and history stay.', ok: 'Remove from Space', danger: true }))) (await attempt(() => pm.setMember(project.id, user, null), 'Removed.')) && (invalidate(), reload());
  });
  el.querySelector('[data-add]').onsubmit = async (e) => {
    e.preventDefault();
    if (await attempt(() => pm.setMember(project.id, e.target.elements.user.value, e.target.elements.role.value), 'Added.')) (invalidate(), reload());
  };
}

function access(el, scope) {
  const { b, project, reload } = scope;
  const cfg = { ...scope.cfg, roles: scope.cfg.roles.filter((r) => r.key !== 'builder') };   // 148: builders are a list, not a role to hand out
  const within = withinMine(b, project);
  const locked = lockedFor(b, project);
  const save = can(b, project.id, 'configure');
  el.innerHTML = `${save ? partForm('Who can see it', `
      <label class="pm-check"><input type="radio" name="visibility" value="team" ${project.visibility === 'team' ? 'checked' : ''}${locked}> The whole team</label>
      <label class="pm-check"><input type="radio" name="visibility" value="private" ${project.visibility === 'private' ? 'checked' : ''}${locked}> Only the people added to it (a sensitive Space)</label>
      <div class="field" style="max-width:340px;margin-top:8px"><label for="pd-team-role">Role for team members who haven't been added</label>
        <select id="pd-team-role" name="team_role">${opt('', 'Viewer only (can see, nothing more)', !project.team_role_id)}${cfg.roles.map((r) => opt(r.id, r.name, r.id === project.team_role_id)).join('')}</select>
        <div class="hint">Only for a Space the whole team can see. People added to the Space get the role you give them.</div></div>`) : ''}
    <section class="card"><h2>Roles</h2><p class="muted">What each role can do in this Space. A tick saves as soon as you make it.</p>
      <div class="table-wrap"><table class="table pm-table pm-caps"><thead><tr><th>Can…</th>${cfg.roles.map((r) => `<th>${esc(r.name)}</th>`).join('')}</tr></thead><tbody>
        ${CAPS.map(([cap, label, about]) => `<tr><td title="${esc(about)}">${esc(label)}<div class="muted small">${esc(about)}</div></td>${cfg.roles.map((r) => `<td><input type="checkbox" data-cap="${cap}" data-role-id="${esc(r.id)}" ${r.caps.includes(cap) ? 'checked' : ''}
          ${cap === 'view' || !within(r.caps) || !within([...r.caps, cap]) ? 'disabled' : ''} aria-label="${esc(r.name)}: ${esc(label)}"></td>`).join('')}</tr>`).join('')}
        <tr><td></td>${cfg.roles.map((r) => `<td><button type="button" class="btn btn-sm btn-ghost" data-rename="${esc(r.id)}">Rename</button><button type="button" class="btn btn-sm btn-ghost" data-del-role="${esc(r.id)}">Delete</button></td>`).join('')}</tr></tbody></table></div>
      <p><button type="button" class="btn btn-sm" data-new-role>+ Role</button></p></section>`;
  if (save) bindPart(el, scope, ({ elements: f }) => ({ visibility: f.visibility.value, team_role_id: f.team_role.value || null }));
  el.addEventListener('change', async (e) => {
    if (!e.target.dataset.cap) return;
    const r = cfg.roles.find((x) => x.id === e.target.dataset.roleId);
    const caps = e.target.checked ? [...r.caps, e.target.dataset.cap] : r.caps.filter((c) => c !== e.target.dataset.cap);
    (await attempt(() => pm.saveRole(project.id, r.id, { name: r.keptName, caps }), 'Saved.')) ? (invalidate(), reload()) : reload();
  });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.newRole !== undefined || t.dataset.rename) {
      const r = cfg.roles.find((x) => x.id === t.dataset.rename);
      const res = await formDialog({ title: r ? 'Rename role' : 'New role', submit: 'Save',
        body: `<div class="field"><label for="rl-name">Name</label><input id="rl-name" name="name" type="text" maxlength="60" required value="${esc(r?.name || '')}" placeholder="Test lead"></div>
          ${r ? '' : '<p class="hint">A new role can see and comment. Tick anything else it should be able to do in the table.</p>'}`,
        onSubmit: (f) => pm.saveRole(project.id, r?.id || null, { name: f.elements.name.value.trim() === r?.name ? r.keptName : f.elements.name.value.trim(), caps: r?.caps || ['view', 'comment'] }) });
      if (res) (invalidate(), reload());
    } else if (t.dataset.delRole && (await ask({ title: 'Delete this role?', ok: 'Delete role', danger: true }))) (await attempt(() => pm.deleteRole(t.dataset.delRole), 'Deleted.')) && reload();
  });
}

// ---- Work types ----------------------------------------------------------------------------------------
async function types(el, { b, project, cfg, reload }) {
  const flows = cfg.workflows.filter((w) => !w.archived_at);
  const mayFlows = can(b, project.id, 'workflows');
  const sharing = (t) => cfg.types.filter((x) => !x.archived_at && x.workflow_id === t.workflow_id).length;
  const list = [...cfg.types].sort((x, y) => !!x.archived_at - !!y.archived_at || x.level - y.level || x.sort - y.sort);
  el.innerHTML = `<section class="card"><h2>Kinds of work ${infoTip(`Each type has its own workflow, its own forms and its place in the hierarchy. The ones marked <span class="chip">Team</span> are on the whole team's list (<a href="#/projects/kinds">Kinds of work</a>): their name, icon and color are the same in every Space, and only leads change them. You can still hide one here, and pick its workflow and what it goes under. Level 0 is the top (an epic); an item can go under any item of a lower-numbered level, or only under the types you name.`)}</h2>
    <div class="table-wrap"><table class="table pm-table"><thead><tr><th>Kind</th><th>Level</th><th>Goes under</th><th>Statuses</th><th></th></tr></thead><tbody>${list.map((t) => `<tr class="${t.archived_at ? 'is-done' : ''}">
      <td>${typeBadge(t)} <strong>${esc(t.name)}</strong>${t.kind_id ? ' <span class="chip" title="On the whole team\'s list of kinds of work">Team</span>' : ''}${t.is_milestone ? ' <span class="chip">Milestone</span>' : ''}${t.archived_at ? ` <span class="chip-tone tone-gray">${t.kind_id ? 'Hidden here' : 'Archived'}</span>` : ''}<div class="muted small">${esc(t.description)}</div></td>
      <td>${t.level}</td><td>${t.parent_type_ids.length ? t.parent_type_ids.map((id) => esc(cfg.typeById.get(id)?.name || '')).join(', ') : t.level === 0 ? '<span class="muted">Top level</span>' : '<span class="muted">Anything higher up</span>'}</td>
      <td>${mayFlows ? `<a href="${projectHref(project.key, `settings/workflows/${t.workflow_id}`)}">${esc(flows.find((w) => w.id === t.workflow_id)?.name || '')}</a>` : esc(flows.find((w) => w.id === t.workflow_id)?.name || '')}
        ${mayFlows && !t.archived_at && sharing(t) > 1 ? `<div class="muted small">Shared by ${sharing(t)} kinds · <button type="button" class="link-btn" data-own-flow="${esc(t.id)}">Give it its own</button></div>` : ''}</td><td class="pm-nowrap"><button type="button" class="btn btn-sm" data-edit-type="${esc(t.id)}">Edit</button>
        ${t.archived_at ? '' : `<a class="btn btn-sm" href="${projectHref(project.key, 'settings/forms')}" data-type-form="${esc(t.id)}">Form &amp; fields</a>`}</td></tr>`).join('')}</tbody></table></div>
    <p><button type="button" class="btn" data-new-type>+ Kind of work</button></p>
    </section>
    <div data-fields-here></div>`;
  fields(el.querySelector('[data-fields-here]'), { project, cfg, reload });
  // V5: straight to this type's form, with the fields beside it
  el.querySelectorAll('[data-type-form]').forEach((a) => (a.onclick = () => Object.assign(formState, { type: a.dataset.typeForm, kind: 'create', transition: '', draft: null })));
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (t?.dataset.ownFlow) return ownWorkflow(cfg.typeById.get(t.dataset.ownFlow));
    if (!t || (t.dataset.newType === undefined && !t.dataset.editType)) return;
    const ty = cfg.typeById.get(t.dataset.editType);
    const res = await formDialog({ title: ty ? `Kind of work: ${esc(ty.name)}` : 'New kind of work', submit: 'Save', wide: true,
      body: `${ty?.kind_id ? '<p class="alert alert-info">On the whole team\'s list: its name, icon and color are changed in <a href="#/projects/kinds">Kinds of work</a> (leads), for every Space at once.</p>' : ''}<div class="form-grid"><div class="field span-2"><label for="ty-name">Name</label><input id="ty-name" name="name" type="text" maxlength="40" required value="${esc(ty?.name || '')}" placeholder="Design Review" ${ty?.kind_id ? 'readonly' : ''}></div>
          <div class="field"><label for="ty-icon">Icon (a symbol or emoji)</label><input id="ty-icon" name="icon" type="text" maxlength="4" value="${esc(ty?.icon || '')}" placeholder="☑" ${ty?.kind_id ? 'readonly' : ''}></div>
          <div class="field"><label for="ty-color">Color</label><select id="ty-color" name="color" ${ty?.kind_id ? 'disabled' : ''}>${TONES.map((c) => opt(c, c, (ty?.color || 'blue') === c)).join('')}</select></div>
          <div class="field span-4"><label for="ty-desc">What it's for</label><input id="ty-desc" name="description" type="text" maxlength="500" value="${esc(ty?.description || '')}"></div>
          <div class="field"><label for="ty-level">Level</label><select id="ty-level" name="level">${[[0, '0 · top (epic)'], [1, '1 · ordinary work'], [2, '2 · under level 1'], [3, '3'], [4, '4']].map(([n, l]) => opt(n, l, (ty?.level ?? 1) === n)).join('')}</select></div>
          <div class="field span-3"><label for="ty-flow">Workflow</label><select id="ty-flow" name="workflow">${flows.map((w) => opt(w.id, w.name, w.id === ty?.workflow_id)).join('')}</select></div></div>
        <fieldset class="pm-section"><legend>Can only go under these types (leave empty for "any higher level")</legend><div class="pm-checks">${cfg.types.filter((x) => !x.archived_at).map((x) => `<label class="pm-check"><input type="checkbox" name="parent" value="${esc(x.id)}" ${ty?.parent_type_ids.includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('')}</div></fieldset>
        <fieldset class="pm-section"><legend>New items of this type start with</legend><div class="form-grid">
          <div class="field"><label for="ty-prio">Priority</label><select id="ty-prio" name="priority">${PRIORITIES.map(([k, l]) => opt(k, l, (ty?.defaults?.priority || 'medium') === k)).join('')}</select></div>
          <div class="field"><label for="ty-est">Estimate (hours)</label><input id="ty-est" name="estimate" type="number" min="0" step="any" value="${esc(ty?.defaults?.estimate_hours ?? '')}"></div>
          <div class="field span-4"><label for="ty-body">Description (a starting outline)</label><textarea id="ty-body" data-rich data-pictures="space:${esc(project.id)}" name="body" rows="2">${esc(ty?.defaults?.description || '')}</textarea></div>
          <div class="field span-4"><label for="ty-acc">What "done" means</label><textarea id="ty-acc" data-rich data-pictures="space:${esc(project.id)}" name="acceptance" rows="2">${esc(ty?.defaults?.acceptance || '')}</textarea></div></div></fieldset>
        <label class="pm-check"><input type="checkbox" name="milestone" ${ty?.is_milestone ? 'checked' : ''}> A milestone (a date, not a stretch of work)</label>
        ${ty ? `<label class="pm-check"><input type="checkbox" name="archived" ${ty.archived_at ? 'checked' : ''}> ${ty.kind_id ? 'Hidden in this Space (existing items stay; no new ones here)' : 'Archived (existing items stay; no new ones)'}</label>` : ''}
        <div data-mapping></div>`,
      async onSubmit(f) {
        const x = f.elements;
        const p = { name: x.name.value.trim(), icon: x.icon.value.trim(), color: x.color.value, description: x.description.value, level: Number(x.level.value), workflow_id: x.workflow.value,
          parent_type_ids: [...f.querySelectorAll('[name=parent]:checked')].map((n) => n.value), is_milestone: x.milestone.checked,
          defaults: { priority: x.priority.value, ...(x.estimate.value ? { estimate_hours: Number(x.estimate.value) } : {}), ...(x.body.value.trim() ? { description: x.body.value } : {}), ...(x.acceptance.value.trim() ? { acceptance: x.acceptance.value } : {}) },
          ...(ty ? { archived: x.archived.checked } : {}),
          mapping: Object.fromEntries([...f.querySelectorAll('[data-map]')].map((n) => [n.dataset.map, n.value])) };
        try {
          return await pm.saveType(project.id, ty?.id || null, p);
        } catch (err) {
          if (!err.needs?.length || typeof err.needs[0] !== 'object') throw err;
          // moving to another workflow: say what each status in use becomes there
          const targets = cfg.statuses.filter((s) => s.workflow_id === x.workflow.value);
          f.querySelector('[data-mapping]').innerHTML = `<fieldset class="pm-section"><legend>${esc(ty.name)} items are in statuses the new workflow doesn't have</legend>${err.needs.map((s) => `<div class="field"><label>${esc(s.name)} (${s.items} item${s.items === 1 ? '' : 's'}) becomes</label>
            <select data-map="${esc(s.id)}" required><option value="">Pick a status</option>${targets.map((q) => opt(q.id, q.name, q.id === s.to)).join('')}</select></div>`).join('')}</fieldset>`;
          throw Object.assign(new Error('map'), { stay: true });
        }
      } });
    if (res) reload();
  });

  /** A copy of the type's shared workflow that only this type uses, so its statuses and moves can change on their own. Its items keep their status (the copy of it). */
  async function ownWorkflow(ty) {
    const wf = cfg.workflows.find((w) => w.id === ty.workflow_id);
    const ok = await formDialog({ title: `Give ${esc(ty.name)} its own workflow?`, submit: 'Make a copy for it',
      body: `<p>${esc(ty.name)} shares "${esc(wf.name)}" with ${sharing(ty) - 1} other type${sharing(ty) === 2 ? '' : 's'}. This makes a copy named "${esc(ty.name)} workflow" that only ${esc(ty.name)} uses, so you can change it without touching the others.</p>
        <p class="hint">Its items stay in the same status (in the copy). An approval that's waiting on one of them is cancelled and can be asked for again.</p>`,
      onSubmit: async () => {
        const ids = new Map(cfg.statuses.filter((q) => q.workflow_id === wf.id).map((q) => [q.id, newId()]));
        const copy = await pm.saveWorkflow(project.id, null, { name: `${ty.name} workflow`.slice(0, 80), description: `Made from "${wf.name}" for ${ty.name}.`,
          statuses: cfg.statuses.filter((q) => q.workflow_id === wf.id).sort((x, y) => x.sort - y.sort).map(({ id, name, category, color, sort, x, y }) => ({ id: ids.get(id), name, category, color, sort, x, y })),
          transitions: cfg.transitions.filter((q) => q.workflow_id === wf.id).map((q, n) => ({ id: newId(), name: q.name, from_status: q.from_status ? ids.get(q.from_status) : null, to_status: ids.get(q.to_status),
            description: q.description || '', role_ids: q.role_ids || [], require_fields: q.require_fields || [], require_comment: !!q.require_comment, require_approval: !!q.require_approval,
            no_self_approval: !!q.no_self_approval, conditions: q.conditions || null, actions: q.actions || [], sort: (n + 1) * 10 })) });
        await pm.saveType(project.id, ty.id, { workflow_id: copy.id, mapping: Object.fromEntries(ids) });
        return copy;
      } });
    if (!ok) return;
    toast(`${ty.name} has its own workflow now.`);
    await reload();
  }
}

// ---- Fields --------------------------------------------------------------------------------------------
async function fields(el, { project, cfg, reload }) {
  const typeName = (t) => FIELD_TYPES.find(([k]) => k === t)?.[1] || t;
  const list = [...cfg.fields].sort((x, y) => !!x.archived_at - !!y.archived_at || x.sort - y.sort);
  el.innerHTML = `<section class="card" id="pm-all-fields"><h2>All fields ${infoTip('Every field can also be a list column, a filter and a board swimlane.')}</h2><p class="muted">Extra information kept on items. Put them on a type's <a href="${projectHref(project.key, 'settings/forms')}">form</a>.</p>
    ${list.length ? `<div class="table-wrap"><table class="table pm-table"><thead><tr><th>Field</th><th>Kind</th><th>On</th><th></th></tr></thead><tbody>${list.map((f) => `<tr class="${f.archived_at ? 'is-done' : ''}">
      <td><strong>${esc(f.name)}</strong> <code class="muted small">${esc(f.key)}</code>${f.archived_at ? ' <span class="chip-tone tone-gray">Archived</span>' : ''}<div class="muted small">${esc(f.description)}</div></td>
      <td>${esc(typeName(f.type))}${f.options.length ? `<div class="muted small">${esc(f.options.slice(0, 6).join(', '))}${f.options.length > 6 ? '…' : ''}</div>` : ''}${f.type === 'formula' ? `<div class="muted small"><code>${esc(f.formula)}</code></div>` : ''}</td>
      <td>${f.type_ids.length ? f.type_ids.map((id) => esc(cfg.typeById.get(id)?.name || '')).join(', ') : '<span class="muted">Every kind</span>'}</td>
      <td><button type="button" class="btn btn-sm" data-edit-field="${esc(f.id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No custom fields yet.</p>'}
    <p><button type="button" class="btn" data-new-field>+ Field</button></p></section>`;
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t || (t.dataset.newField === undefined && !t.dataset.editField)) return;
    const res = await fieldDialog(project, cfg, cfg.fields.find((x) => x.id === t.dataset.editField));
    if (res) reload();
  });
}

/** A custom field's dialog (new when fd is empty). Resolves with the saved field, or null. Fields and Forms (V5) use it. */
function fieldDialog(project, cfg, fd, preset = {}) {
    const keyFrom = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 40);
    return formDialog({ title: fd ? `Field: ${esc(fd.name)}` : 'New field', submit: 'Save', wide: true,
      body: `<div class="form-grid"><div class="field span-2"><label for="fd-name">Name</label><input id="fd-name" name="name" type="text" maxlength="60" required value="${esc(fd?.name || preset.name || '')}" placeholder="Test date"></div>
          <div class="field"><label for="fd-key">Key</label><input id="fd-key" name="key" type="text" maxlength="40" pattern="[a-z][a-z0-9_]*" required value="${esc(fd?.key || '')}" ${fd ? 'readonly' : ''}><div class="hint">Used in formulas and filters. Can't change later.</div></div>
          <div class="field"><label for="fd-type">Kind</label><select id="fd-type" name="type" ${fd ? 'disabled' : ''}>${FIELD_TYPES.filter(([k]) => !['files', 'pictures'].includes(k) || fd?.type === k).map(([k, l]) => opt(k, l, (fd?.type || 'text') === k)).join('')}</select>${fd ? '<div class="hint">Can\'t change once it exists.</div>' : ''}</div>
          <div class="field span-4"><label for="fd-desc">Help text shown under it</label><input id="fd-desc" name="description" type="text" maxlength="500" value="${esc(fd?.description || '')}"></div>
          <div class="field span-4" data-for="select multiselect"><label for="fd-options">Choices (one per line)</label><textarea id="fd-options" name="options" rows="4">${esc((fd?.options || []).join('\n'))}</textarea>
            <div class="hint">Give choices a color to show them as colored tags on cards, lists and items (optional).</div><div class="pm-tone-rows" data-tones></div></div>
          <div class="field" data-for="integer decimal currency duration"><label for="fd-min">At least</label><input id="fd-min" name="min" type="number" step="any" value="${esc(fd?.validation?.min ?? '')}"></div>
          <div class="field" data-for="integer decimal currency duration"><label for="fd-max">At most</label><input id="fd-max" name="max" type="number" step="any" value="${esc(fd?.validation?.max ?? '')}"></div>
          <div class="field" data-for="text longtext richtext"><label for="fd-maxlen">Longest (characters)</label><input id="fd-maxlen" name="maxlen" type="number" min="1" value="${esc(fd?.validation?.maxlen ?? '')}"></div>
          <div class="field span-2" data-for="text"><label for="fd-pattern">Must look like (a pattern, optional)</label><input id="fd-pattern" name="pattern" type="text" maxlength="200" value="${esc(fd?.validation?.pattern ?? '')}" placeholder="^DWG-[0-9]{4}$"></div>
          <div class="field span-4" data-for="formula"><label for="fd-formula">Formula</label><input id="fd-formula" name="formula" type="text" maxlength="500" value="${esc(fd?.formula || '')}" placeholder="round(spent / budget * 100, 1)">
            <div class="hint">Field keys: ${cfg.fields.filter((x) => x.type !== 'formula').map((x) => `<code>${esc(x.key)}</code>`).join(' ') || 'none yet'} ${FORMULA_BUILTINS.map((x) => `<code>${x}</code>`).join(' ')}. Functions: ${FORMULA_FUNCTIONS.map((x) => `<code>${x}()</code>`).join(' ')}. + - * / and comparisons.</div>
            <div data-formula-check class="small" aria-live="polite"></div></div>
          <div class="field span-2" data-for="text integer decimal currency duration select date url"><label for="fd-default">Starts as (optional)</label><input id="fd-default" name="default" type="text" value="${esc(fd?.default_value ?? '')}"></div></div>
        <fieldset class="pm-section"><legend>Only on these kinds of work (none ticked: all of them)</legend><div class="pm-checks">${cfg.types.filter((x) => !x.archived_at).map((x) => `<label class="pm-check"><input type="checkbox" name="types" value="${esc(x.id)}" ${(fd ? fd.type_ids.includes(x.id) : preset.type_id === x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('')}</div></fieldset>
        ${fd ? `<label class="pm-check"><input type="checkbox" name="archived" ${fd.archived_at ? 'checked' : ''}> Archived (its values are kept; it leaves forms and filters)</label>` : ''}`,
      onOpen(f) {
        const show = () => f.querySelectorAll('[data-for]').forEach((n) => (n.hidden = !n.dataset.for.split(' ').includes(f.elements.type.value)));
        show();
        f.elements.type.onchange = show;
        // 069: a color per choice, kept while the choices are edited
        const tones = { ...(fd?.option_tones || {}) };
        const toneBox = f.querySelector('[data-tones]');
        const drawTones = () => {
          const opts = [...new Set(f.elements.options.value.split('\n').map((x) => x.trim()).filter(Boolean))].slice(0, 200);
          toneBox.innerHTML = opts.map((o) => `<label class="pm-tone-row"><span class="chip-tone tone-${esc(tones[o] || 'gray')}">${esc(o)}</span>
            <select data-tone-for="${esc(o)}" aria-label="Color for ${esc(o)}"><option value="">No color</option>${TONES.map((t) => `<option value="${t}" ${tones[o] === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`).join('');
        };
        drawTones();
        f.elements.options.addEventListener('input', drawTones);
        toneBox.addEventListener('change', (e) => {
          const o = e.target.dataset.toneFor;
          if (o === undefined) return;
          if (e.target.value) tones[o] = e.target.value; else delete tones[o];
          drawTones();
        });
        f.readTones = () => Object.fromEntries([...toneBox.querySelectorAll('[data-tone-for]')].filter((s) => s.value).map((s) => [s.dataset.toneFor, s.value]));
        let typedKey = !!fd;
        f.elements.key.oninput = () => (typedKey = true);
        f.elements.name.oninput = () => !typedKey && (f.elements.key.value = keyFrom(f.elements.name.value));
        f.elements.formula.oninput = () => {
          const bad = checkFormula(f.elements.formula.value, cfg.fields.map((x) => x.key));
          f.querySelector('[data-formula-check]').innerHTML = f.elements.formula.value ? (bad ? `<span class="is-late">${esc(bad)}</span>` : '<span style="color:var(--green)">✓ Reads fine</span>') : '';
        };
      },
      onSubmit(f) {
        const x = f.elements;
        const type = fd?.type || x.type.value;
        if (type === 'formula') {
          const bad = checkFormula(x.formula.value, cfg.fields.map((q) => q.key));
          if (bad) throw new Error(bad);
        }
        const num = (v) => (v === '' ? undefined : Number(v));
        const validation = Object.fromEntries(Object.entries({ min: num(x.min.value), max: num(x.max.value), maxlen: num(x.maxlen.value), pattern: x.pattern.value || undefined }).filter(([, v]) => v !== undefined));
        return pm.saveField(project.id, fd?.id || null, { key: x.key.value, name: x.name.value.trim(), type, description: x.description.value,
          options: x.options.value.split('\n').map((s) => s.trim()).filter(Boolean), option_tones: f.readTones ? f.readTones() : {}, validation, formula: x.formula.value.trim(),
          default_value: x.default.value.trim() === '' ? null : x.default.value.trim(), type_ids: [...f.querySelectorAll('[name=types]:checked')].map((n) => n.value), ...(fd ? { archived: x.archived.checked } : {}) });
      } });
}

// ---- Forms ---------------------------------------------------------------------------------------------
const formState = { type: '', kind: 'create', transition: '', draft: null };
async function forms(el, { b, project, cfg, reload }) {
  const st = formState;
  if (st.type && !cfg.typeById.has(st.type)) st.type = '';
  const moves = cfg.transitions.filter((t) => !st.type || t.workflow_id === cfg.typeById.get(st.type).workflow_id);
  if (st.kind === 'transition' && !moves.some((t) => t.id === st.transition)) st.transition = moves[0]?.id || '';
  const trId = st.kind === 'transition' ? st.transition || null : null;
  const own = cfg.layouts.find((l) => l.kind === st.kind && (l.type_id || '') === st.type && (l.transition_id || null) === trId);
  const typeId = st.type || cfg.types.find((t) => !t.archived_at)?.id;
  // V5: an unsaved form survives making a new field (which reloads the page)
  const draftKey = `${st.type}|${st.kind}|${trId || ''}`;
  if (st.draft && st.draft.key !== draftKey) st.draft = null;
  let sections = JSON.parse(JSON.stringify(st.draft ? st.draft.sections : own ? own.sections : layoutFor(cfg, typeId, st.kind, trId)));
  if (!sections.length) sections = [{ title: '', fields: [] }];
  let dirty = !!st.draft;
  const keep = () => (st.draft = { key: draftKey, sections });
  const available = () => {
    const used = new Set(sections.flatMap((s) => s.fields.map((f) => f.key)));
    return [...BUILTIN_FIELDS.map(([k]) => k), ...cfg.fields.filter((f) => !f.archived_at && (!st.type || !f.type_ids.length || f.type_ids.includes(st.type))).map((f) => `cf.${f.key}`)].filter((k) => !used.has(k));
  };
  const draw = () => {
    el.querySelector('[data-builder]').innerHTML = `${sections.map((s, si) => `<fieldset class="pm-section pm-form-sec" data-si="${si}">
        <div class="pm-col-head"><input type="text" data-sec-title maxlength="80" value="${esc(s.title || '')}" placeholder="Section title (optional)" aria-label="Section title">
          <button type="button" class="btn btn-sm btn-ghost" data-sec-up ${si ? '' : 'disabled'} aria-label="Move section up">↑</button><button type="button" class="btn btn-sm btn-ghost" data-sec-down ${si < sections.length - 1 ? '' : 'disabled'} aria-label="Move section down">↓</button>
          <button type="button" class="btn btn-sm btn-ghost" data-sec-del>Remove section</button></div>
        <ul class="pm-form-fields">${s.fields.map((f, fi) => `<li data-fi="${fi}"><span>${esc(fieldLabel(f.key, cfg.fields))}</span>
          ${st.kind === 'view' ? '' : `<label class="pm-check"><input type="checkbox" data-req ${f.required ? 'checked' : ''} ${['blocked', 'progress', 'priority', 'collaborators'].includes(f.key) || cfg.fields.find((q) => `cf.${q.key}` === f.key)?.type === 'formula' ? 'disabled' : ''}> Required</label>`}
          <span><button type="button" class="btn btn-sm btn-ghost" data-f-up ${fi ? '' : 'disabled'} aria-label="Move up">↑</button><button type="button" class="btn btn-sm btn-ghost" data-f-down ${fi < s.fields.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button>
            <button type="button" class="btn btn-sm btn-ghost" data-f-del aria-label="Take off the form">✕</button></span></li>`).join('') || '<li class="muted">No fields in this section.</li>'}</ul>
        <select data-add-field aria-label="Add a field to this section"><option value="">+ Add a field…</option>${available().map((k) => opt(k, fieldLabel(k, cfg.fields))).join('')}</select></fieldset>`).join('')}
      <p><button type="button" class="btn btn-sm" data-sec-add>+ Section</button></p>`;
    // V5: every field not on the form yet; click one to add it to the last section
    el.querySelector('[data-palette]').innerHTML = available().map((k) => `<button type="button" class="pm-pal-item" data-pal="${esc(k)}">+ ${esc(fieldLabel(k, cfg.fields))}</button>`).join('')
      || '<p class="muted small">Every field is on this form.</p>';
    el.querySelector('[data-preview]').innerHTML = `<div class="field"><label>Title <span class="pm-req">*</span></label><input type="text" disabled placeholder="(always first)"></div>${formSections(sections, { b, cfg, item: {}, parents: [], collaborators: [] })}`;
    el.querySelector('[data-preview]').querySelectorAll('input, select, textarea').forEach((n) => (n.disabled = true));
    el.querySelector('[data-save-form]').classList.toggle('btn-primary', dirty);
  };
  const KINDS = [['create', 'When creating an item'], ['edit', 'When editing an item'], ['view', 'On the item\'s page'], ['transition', 'When making a move']];
  el.innerHTML = `<section class="card"><h2>Forms ${infoTip("A kind of work without its own form uses the Space's; without that, the standard form.")}</h2><p class="muted">Which fields each form shows, in what order, and which are required.</p>
      <div class="pm-filters"><label class="inline-field">For <select data-form-type>${opt('', 'Every kind (the Space\'s form)', !st.type)}${cfg.types.filter((t) => !t.archived_at).map((t) => opt(t.id, t.name, t.id === st.type)).join('')}</select></label>
        <label class="inline-field">Form <select data-form-kind>${KINDS.map(([k, l]) => opt(k, l, k === st.kind)).join('')}</select></label>
        ${st.kind === 'transition' ? `<label class="inline-field">Move <select data-form-move>${moves.map((t) => opt(t.id, `${t.name} → ${cfg.statusById.get(t.to_status)?.name}`, t.id === st.transition)).join('') || '<option value="">No moves</option>'}</select></label>` : ''}
        <span class="chip-tone tone-${own ? 'blue' : 'gray'}">${own ? 'Has its own form' : 'Using the default'}</span></div>
      <div class="pm-form-build"><div><h3>Build</h3><div data-builder></div></div>
        <div><h3>Fields</h3><p class="hint" style="margin-top:0">Click one to add it to the last section.</p><div class="pm-palette" data-palette></div>
          <p><button type="button" class="btn btn-sm" data-new-field-here>New field</button></p>
          <h3>Preview</h3><div class="pm-form-preview" data-preview></div></div></div>
      <div class="form-actions">${own ? '<button type="button" class="btn btn-ghost" data-reset-form>Back to the default form</button>' : ''}<button type="button" class="btn" data-save-form>Save this form</button></div></section>`;
  draw();
  const touch = () => ((dirty = true), keep(), draw());
  el.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-form-type]')) ((st.type = t.value), (st.draft = null), reload());
    else if (t.matches('[data-form-kind]')) ((st.kind = t.value), (st.draft = null), reload());
    else if (t.matches('[data-form-move]')) ((st.transition = t.value), (st.draft = null), reload());
    else if (t.matches('[data-add-field]') && t.value) (sections[Number(t.closest('[data-si]').dataset.si)].fields.push({ key: t.value }), touch());
    else if (t.matches('[data-req]')) ((sections[Number(t.closest('[data-si]').dataset.si)].fields[Number(t.closest('[data-fi]').dataset.fi)].required = t.checked), touch());
  });
  el.addEventListener('input', (e) => e.target.matches('[data-sec-title]') && ((sections[Number(e.target.closest('[data-si]').dataset.si)].title = e.target.value), (dirty = true), keep()));
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const si = Number(t.closest('[data-si]')?.dataset.si);
    const fi = Number(t.closest('[data-fi]')?.dataset.fi);
    const d = t.dataset;
    if (d.pal) {
      if (!sections.length) sections.push({ title: '', fields: [] });
      sections[sections.length - 1].fields.push({ key: d.pal });
    } else if (d.newFieldHere !== undefined) {
      // V5: make a field here; it goes onto this form (not saved until "Save this form")
      const made = await fieldDialog(project, cfg, null, { type_id: st.type });
      if (!made) return;
      if (!sections.length) sections.push({ title: '', fields: [] });
      sections[sections.length - 1].fields.push({ key: `cf.${made.key}` });
      keep();
      toast(`"${made.name}" is on the form. Save the form to keep it there.`);
      return void reload();
    } else if (d.secAdd !== undefined) sections.push({ title: 'New section', fields: [] });
    else if (d.secDel !== undefined) sections.splice(si, 1);
    else if (d.secUp !== undefined) sections.splice(si - 1, 0, sections.splice(si, 1)[0]);
    else if (d.secDown !== undefined) sections.splice(si + 1, 0, sections.splice(si, 1)[0]);
    else if (d.fDel !== undefined) sections[si].fields.splice(fi, 1);
    else if (d.fUp !== undefined) sections[si].fields.splice(fi - 1, 0, sections[si].fields.splice(fi, 1)[0]);
    else if (d.fDown !== undefined) sections[si].fields.splice(fi + 1, 0, sections[si].fields.splice(fi, 1)[0]);
    else if (d.saveForm !== undefined || d.resetForm !== undefined) {
      const body = d.resetForm !== undefined ? [] : sections.filter((s) => s.fields.length).map((s) => ({ title: s.title || '', fields: s.fields.map((f) => ({ key: f.key, ...(f.required ? { required: true } : {}) })) }));
      if (d.saveForm !== undefined && !body.length) return toast('Add at least one field, or use "Back to the default form".', 'bad');
      if (await attempt(() => pm.saveLayout(project.id, { type_id: st.type || null, kind: st.kind, transition_id: trId, sections: body }), d.resetForm !== undefined ? 'Back to the default form.' : 'Form saved.')) ((st.draft = null), reload());
      return;
    } else return;
    touch();
  });
}

// ---- Rules (automation) ----------------------------------------------------------------------------------
async function rules(el, { b, project, cfg, reload }) {
  const load = softReads();
  const runs = await load(pm.automationRuns(project.id), [], 'the run log');
  const starters = starterRules(cfg);   // 069
  const trigger = (r) => {
    const tc = r.trigger_config || {};
    const base = TRIGGERS.find(([k]) => k === r.trigger)?.[1] || r.trigger;
    if (r.trigger === 'status') return `${base}${tc.from ? ` from "${cfg.statusById.get(tc.from)?.name || '?'}"` : ''}${tc.to ? ` to "${cfg.statusById.get(tc.to)?.name || '?'}"` : ''}`;
    if (r.trigger === 'updated' && tc.field) return `${fieldLabel(tc.field.replace(/_id$/, ''), cfg.fields)} is changed`;
    if (r.trigger === 'due_soon') return `An item is due within ${tc.days ?? 2} day(s)`;
    if (r.trigger === 'schedule') return tc.every === 'day' ? 'Every day' : tc.every === 'month' ? `Every month on day ${tc.day ?? 1}` : `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][tc.weekday ?? 1]}`;
    return base;
  };
  el.innerHTML = `<section class="card"><h2>Automatic rules ${infoTip('Rules are built from lists, not code. Each run is logged below; a rule that fails never stops what the person was doing. Timed rules (due soon, overdue, on a schedule) are checked when someone opens Workbench, at most every half hour, or by the scheduled job if an Admin set it up. Rules can set each other off at most three deep, and a rule that runs 60 times in a minute is paused.')}</h2><p class="muted">"When this happens, if these things are true, do that."</p>
      ${cfg.automations.length ? `<div class="table-wrap"><table class="table pm-table"><thead><tr><th>Rule</th><th>When</th><th>Then</th><th>On</th><th></th></tr></thead><tbody>${cfg.automations.map((r) => `<tr class="${r.enabled ? '' : 'is-done'}">
        <td><strong>${esc(r.name)}</strong><div class="muted small">${r.last_run_at ? `Last ran ${esc(fmtDateTime(r.last_run_at))}` : 'Hasn\'t run yet'}</div></td>
        <td>${esc(trigger(r))}${r.conditions ? `<div class="muted small">if ${esc(filterText(r.conditions))}</div>` : ''}</td><td>${r.actions.length} action${r.actions.length === 1 ? '' : 's'}</td>
        <td><input type="checkbox" data-toggle-rule="${esc(r.id)}" ${r.enabled ? 'checked' : ''} aria-label="${esc(r.name)} is on"></td>
        <td><button type="button" class="btn btn-sm" data-edit-rule="${esc(r.id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No rules yet.</p>'}
      <p><button type="button" class="btn" data-new-rule>+ Rule</button></p>
      ${starters.length ? `<p class="muted small">Or start from a common one (you can change it before saving):</p><p>${starters.map((x) => `<button type="button" class="btn btn-sm" data-rule-template="${esc(x.key)}">${esc(x.label)}</button>`).join(' ')}</p>` : ''}
    </section>
    <section class="card"><h2>Run log</h2>${load.note()}${runs.length ? `<div class="table-wrap"><table class="table pm-table"><thead><tr><th>When</th><th>Rule</th><th>Result</th></tr></thead><tbody>${runs.map((r) => `<tr>
      <td>${esc(fmtDateTime(r.created_at))}</td><td>${esc(cfg.automations.find((a) => a.id === r.rule_id)?.name || 'A deleted rule')}</td>
      <td><span class="chip-tone tone-${r.status === 'ok' ? 'green' : r.status === 'error' ? 'red' : 'amber'}">${r.status === 'ok' ? 'Ran' : r.status === 'error' ? 'Failed' : 'Skipped'}</span> ${esc(r.detail)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing has run yet.</p>'}</section>`;
  el.addEventListener('change', async (e) => {
    if (e.target.dataset.toggleRule) (await attempt(() => pm.saveAutomation(project.id, e.target.dataset.toggleRule, { enabled: e.target.checked }), e.target.checked ? 'Rule is on.' : 'Rule is off.')) && reload();
  });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t || (t.dataset.newRule === undefined && !t.dataset.editRule && !t.dataset.ruleTemplate)) return;
    const r = cfg.automations.find((x) => x.id === t.dataset.editRule);
    const seed = r || starters.find((x) => x.key === t.dataset.ruleTemplate)?.rule;   // 069: a starter rule fills in a new one
    let conditions = seed?.conditions || null;
    const acts = actionsEditor(b, cfg, seed?.actions || [{ type: 'notify', to: 'owner', message: '' }]);
    const tc = seed?.trigger_config || {};
    const read = (f) => {
      const x = f.elements;
      const trig = x.trigger.value;
      return { name: x.name.value.trim(), enabled: x.enabled.checked, trigger: trig, conditions, actions: acts.read(),
        trigger_config: trig === 'status' ? { from: x.from.value, to: x.to.value } : trig === 'updated' ? { field: x.field.value } : trig === 'due_soon' ? { days: Number(x.days.value) || 2 }
          : trig === 'schedule' ? { every: x.every.value, weekday: Number(x.weekday.value), day: Number(x.day.value) || 1 } : {} };
    };
    const changeable = [['', 'Anything'], ...['title', 'description', 'priority', 'owner_id', 'due_date', 'start_date', 'estimate_hours', 'progress', 'blocked', 'labels', 'subsystem_id', 'sprint_id', 'parent_id'].map((k) => [k, fieldLabel(k.replace(/_id$/, ''))]),
      ...cfg.fields.filter((f) => !f.archived_at && holdsValue(f)).map((f) => [`cf.${f.key}`, f.name])];
    const res = await formDialog({ title: r ? `Rule: ${esc(r.name)}` : 'New rule', submit: 'Save', wide: true,
      body: `<div class="field"><label for="ru-name">Name</label><input id="ru-name" name="name" type="text" maxlength="80" required value="${esc(seed?.name || '')}" placeholder="Review requested → tell the lead"></div>
        <fieldset class="pm-section"><legend>When</legend><div class="pm-cond-row"><select name="trigger" aria-label="When">${TRIGGERS.map(([k, l]) => opt(k, l, (seed?.trigger || 'status') === k)).join('')}</select>
          <span data-for="status">from <select name="from" aria-label="From status">${opt('', 'any status', !tc.from)}${cfg.statuses.map((s) => opt(s.id, s.name, tc.from === s.id)).join('')}</select> to <select name="to" aria-label="To status">${opt('', 'any status', !tc.to)}${cfg.statuses.map((s) => opt(s.id, s.name, tc.to === s.id)).join('')}</select></span>
          <span data-for="updated">what changed: <select name="field" aria-label="Field">${changeable.map(([k, l]) => opt(k, l, (tc.field || '') === k)).join('')}</select></span>
          <span data-for="due_soon">within <input name="days" type="number" min="0" max="60" value="${esc(tc.days ?? 2)}" style="width:80px" aria-label="Days"> days</span>
          <span data-for="schedule"><select name="every" aria-label="How often">${[['day', 'every day'], ['week', 'every week on'], ['month', 'every month on day']].map(([k, l]) => opt(k, l, (tc.every || 'week') === k)).join('')}</select>
            <select name="weekday" aria-label="Weekday">${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, n) => opt(n, d, (tc.weekday ?? 1) === n)).join('')}</select>
            <input name="day" type="number" min="1" max="28" value="${esc(tc.day ?? 1)}" style="width:80px" aria-label="Day of the month"></span></div></fieldset>
        <fieldset class="pm-section"><legend>If</legend><p><span data-cond-text class="muted">${esc(filterText(conditions) || 'always')}</span> <button type="button" class="btn btn-sm" data-cond>Set conditions</button></p></fieldset>
        <fieldset class="pm-section"><legend>Then</legend>${acts.html()}</fieldset>
        <label class="pm-check"><input type="checkbox" name="enabled" ${seed?.enabled === false ? '' : 'checked'}> On</label>
        <p><button type="button" class="btn btn-sm" data-try>Try it (changes nothing)</button> <span data-try-out class="muted" aria-live="polite"></span></p>
        ${r ? '<label class="pm-check"><input type="checkbox" name="delete"> Delete this rule</label>' : ''}`,
      onOpen(f) {
        acts.bind(f);
        const show = () => f.querySelectorAll('[data-for]').forEach((n) => (n.hidden = n.dataset.for !== f.elements.trigger.value));
        show();
        f.elements.trigger.onchange = show;
        f.querySelector('[data-cond]').onclick = async () => {
          const next = await conditionDialog(b, conditions, { fields: cfg.fields, statuses: cfg.statuses, sprints: cfg.sprints }, 'Only for items where…');
          if (next !== undefined) ((conditions = next), (f.querySelector('[data-cond-text]').textContent = filterText(conditions) || 'always'));
        };
        f.querySelector('[data-try]').onclick = async () => {
          const out = f.querySelector('[data-try-out]');
          try {
            const res2 = await pm.testAutomation(project.id, read(f));
            out.textContent = `${res2.matches} item${res2.matches === 1 ? '' : 's'} match the conditions right now${res2.sample.length ? `: ${res2.sample.slice(0, 5).map((s) => s.key).join(', ')}${res2.matches > 5 ? '…' : ''}` : ''}. The rule would act on such an item when its trigger happens.`;
          } catch (err) {
            out.textContent = err.message;
          }
        };
      },
      onSubmit: (f) => (f.elements.delete?.checked ? pm.deleteAutomation(r.id).then(() => true) : pm.saveAutomation(project.id, r?.id || null, { ...read(f), ...(r ? { version: r.version } : {}) })) });
    if (res) reload();
  });
}

// ---- Templates -----------------------------------------------------------------------------------------
async function templates(el, { b, project, reload }) {
  const [list] = await Promise.all([pm.templates()]);
  const others = b.projects.filter((p) => p.id !== project.id && !p.archived_at);
  el.innerHTML = `<section class="card"><h2>Reuse this Space's set-up</h2>
      <p>Save how this Space works (roles, workflows, kinds of work, fields, forms, shared boards, rules and settings) as a template for new Spaces, or download it as a file.</p>
      <div class="card-actions"><button type="button" class="btn" data-save-template>Save as a template…</button><button type="button" class="btn" data-export>Download the configuration</button></div></section>
    <section class="card"><h2>Bring a set-up into this Space</h2>
      <p>From a template or another Space. You choose the parts and see exactly what would change first. It only adds and updates: nothing is removed and no item is touched.</p>
      <div class="pm-filters"><select data-from aria-label="Take it from"><optgroup label="Templates">${list.map((t) => opt(`t:${t.id}`, t.name)).join('')}</optgroup>
        ${others.length ? `<optgroup label="Other Spaces">${others.map((p) => opt(`p:${p.id}`, p.name)).join('')}</optgroup>` : ''}</select>
        <button type="button" class="btn" data-apply>Choose parts and preview…</button></div>
      ${canCreateProjects() ? '<p class="hint"><a href="#/projects/templates">All templates</a></p>' : ''}</section>`;
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.saveTemplate !== undefined) {
      const res = await formDialog({ title: 'Save as a template', submit: 'Save template',
        body: `<div class="field"><label for="st-name">Template name</label><input id="st-name" name="name" type="text" maxlength="80" required value="${esc(project.name)} set-up"></div>
          <div class="field"><label for="st-desc">What it's for</label><textarea id="st-desc" name="description" rows="2"></textarea></div>
          <label class="pm-check"><input type="checkbox" name="items"> Include this Space's items as starter items</label>`,
        onSubmit: (f) => pm.saveTemplate(null, { name: f.elements.name.value.trim(), description: f.elements.description.value, from_project: project.id, include_items: f.elements.items.checked }) });
      if (res) toast('Template saved. New Spaces can start from it.');
    } else if (t.dataset.export !== undefined) {
      const cfg2 = await attempt(() => pm.exportConfig(project.id, false));
      if (cfg2) download(`${project.key.toLowerCase()}.onesolar-project.json`, { onesolar: 'project-template', name: `${project.name} set-up`, description: '', config: cfg2 });
    } else if (t.dataset.apply !== undefined) {
      const v = el.querySelector('[data-from]').value;
      const name = el.querySelector('[data-from]').selectedOptions[0].textContent;
      if (await applyConfigDialog(b, [project], v.startsWith('t:') ? { template_id: v.slice(2) } : { from_project: v.slice(2) }, `"${name}"`)) reload();
    }
  });
}
