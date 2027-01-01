/**
 * Workbench → Spaces: every space I can see, by CE division (one space per subsystem, 072), with how each is doing.
 * Spaces last across car cycles (074): the car cycles are listed here to edit or start a new one, and the switcher
 * on each space and across Workbench picks which car's work shows. "New space" starts from a template (the whole
 * configuration: types, workflow, fields, forms, boards, rules, starter items).
 */
import { esc, fmtDate, setFlash, takeFlash, moreMenu, plainText } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { auth } from '../../auth.js';
import { askLimit, limitsReady } from '../../limitRows.js';
import { progressOf } from '../../projects/core.js';
import { todayISO } from '../../projects/schedule.js';
import { needsDatabase, loadBase, header, projectHref, personName, canCreateProjects, formDialog, peopleField, bindOrgPickers, attempt } from './kit.js';
import { MAKE } from './car.js';
import { updateChip, updateWords } from './updates.js';
import { dateChip, divisionDot, face, loadDivisionColors, subsystemTile } from '../../../../shared/look.js';
import { appTitle, icon } from '../../../../shared/icons.js';
import { supabase } from '../../supabase.js';
import { cyclesOf, currentCycle, carsAt, cycleDialog, newCycleDialog } from './cycles.js';

const view = { archived: false, q: '' };

/** A bar of to do / in progress / done, with the numbers in its label. */
export const progressBar = (p) => (p.total
  ? `<div class="pm-bar" role="img" aria-label="${p.done} done, ${p.doing} in progress, ${p.todo} to do">
      <span class="is-done" style="flex:${p.done}"></span><span class="is-doing" style="flex:${p.doing}"></span><span class="is-todo" style="flex:${p.todo}"></span></div>`
  : '<div class="pm-bar is-empty" role="img" aria-label="No items yet"></div>');

export async function renderProjects(el, { config, rerender, reloadConfig }) {
  const missing = needsDatabase(config);
  if (missing) return void (el.innerHTML = missing);
  const [b, rollup, latest] = await Promise.all([loadBase(), pm.rollup(), pm.latestUpdates().catch(() => ({}))]);
  carsAt(b, 'home');
  loadDivisionColors(supabase);
  const byProject = new Map();
  for (const g of rollup.groups) (byProject.get(g.project_id) || byProject.set(g.project_id, []).get(g.project_id)).push(g);
  const q = view.q.trim().toLowerCase();
  const shown = b.projects.filter((p) => !!p.archived_at === view.archived && (!q || `${p.name} ${p.key} ${plainText(p.description)}`.toLowerCase().includes(q)));
  // one section per CE division (a subsystem's space is in its division); spaces with none last
  const cycles = cyclesOf(b);
  const divs = b.divisions.filter((d) => !d.archived_at).sort((a, z) => (a.sort ?? 0) - (z.sort ?? 0) || a.name.localeCompare(z.name));
  const sections = [...divs.map((d) => ({ id: d.id, name: d.name })), { id: null, name: divs.length ? 'Other Spaces' : '' }];
  const divOf = (p) => p.division_id || b.subsystemById.get(p.subsystem_id)?.division_id || null;
  const now = currentCycle(b);
  const dates = (g) => [g.start_date && fmtDate(g.start_date), g.end_date && fmtDate(g.end_date)].filter(Boolean).join(' – ');

  const chip = (ico, text, tone = '') => `<span class="${tone ? `chip-tone tone-${tone}` : 'chip'} pm-with-ico">${icon(ico, 13)}${esc(text)}</span>`;
  const card = (p) => {
    const pr = progressOf(byProject.get(p.id) || []);
    const lead = p.lead_id && personName(b, p.lead_id);
    // a Space without a subsystem has the icon its own name asks for
    const tile = subsystemTile(b.subsystemById.get(p.subsystem_id) || { name: p.name, division_id: divOf(p) });
    const chips = [updateChip(p, latest[p.id]), pr.overdue && chip('events', `${pr.overdue} late`, 'red'), pr.blocked && chip('stop', `${pr.blocked} blocked`, 'red'),
      pr.unassigned && (p.key === MAKE ? chip('me', `${pr.unassigned} without a builder`) : chip('me', `${pr.unassigned} free to take`)), pr.nextMs && `<span class="pm-with-ico pm-next-ms">${icon('flag', 13)}${dateChip(pr.nextMs, { what: 'Next milestone' })}</span>`].filter(Boolean).join('');
    return `<a class="card pm-project os-division-edge" href="${projectHref(p.key)}" data-project="${esc(p.key)}" data-division="${esc(divOf(p) || '')}">
      <div class="pm-project-top">${tile}<div><h3>${esc(p.name)}</h3><span class="muted small">${pr.total - pr.done} open${p.visibility === 'private' ? ' · Private' : ''}</span></div>${lead ? face(lead) : ''}</div>
      ${progressBar(pr)}${chips ? `<div class="pm-project-chips">${chips}</div>` : ''}${updateWords(p, latest[p.id])}</a>`;
  };

  el.innerHTML = `${takeFlash()}${header(appTitle('projects', 'Spaces'), 'Every Space you can see. You can comment in all of them, and change the ones you work in.',
    `${canCreateProjects() ? `${moreMenu([`<button type="button" id="new-program">${cycles.length ? 'Start a new car cycle' : 'Add car cycles'}</button>`,
      ...(auth.can('projects.manage') && limitsReady(config) ? ['<button type="button" data-limit="update_missing">When "Update missing" shows…</button>'] : [])])}` : ''}`)}
    ${cycles.length ? `<div class="pm-cycle-list"><span class="muted small">Car cycles</span>${cycles.map((g) => `<span class="pm-cycle-chip${g.id === now?.id ? ' is-now' : ''}" title="${esc(dates(g))}">${esc(g.name)}${g.id === now?.id ? ' <span class="pm-cycle-now">now</span>' : ''}
        ${canCreateProjects() ? `<button type="button" class="link-btn" data-edit-program="${esc(g.id)}" aria-label="Edit ${esc(g.name)}">Edit</button>` : ''}</span>`).join('')}
      <span class="hint">Spaces last across cars; pick a car at the top of a Space to see its work.</span></div>` : ''}
    <div class="pm-filters"><input type="search" id="proj-q" placeholder="Find a Space" aria-label="Find a Space" value="${esc(view.q)}">
      <label class="pm-check"><input type="checkbox" id="proj-archived" ${view.archived ? 'checked' : ''}> Archived</label></div>
    ${sections.map((g) => {
      const list = shown.filter((p) => (divs.some((d) => d.id === divOf(p)) ? divOf(p) : null) === g.id);
      if (!list.length) return '';
      return `<section class="pm-program">${g.name ? `<h2>${divisionDot(g.id)} ${esc(g.name)}</h2>` : ''}
        <div class="pm-project-grid">${list.map(card).join('')}</div></section>`;
    }).join('')}
    ${shown.length ? '' : `<div class="empty"><p><strong>${view.archived ? 'No archived Spaces.' : q ? 'No Space matches.' : 'No Spaces yet.'}</strong></p>
      ${!view.archived && !q ? `<p>${canCreateProjects() ? 'Start one from a template: it comes with kinds of work, a workflow and a board you can change later.' : 'A Chief Engineer or an Admin can start one.'}</p>` : ''}</div>`}`;

  el.querySelector('#proj-q').oninput = (e) => {
    view.q = e.target.value;
    clearTimeout(view.t);
    view.t = setTimeout(rerender, 250);
  };
  el.querySelector('#proj-archived').onchange = (e) => {
    view.archived = e.target.checked;
    rerender();
  };
  el.querySelector('#new-program')?.addEventListener('click', async () => {
    if (!cycles.length) return void ((await cycleDialog(b)) && rerender());
    const r = await newCycleDialog(b);
    if (!r) return;
    setFlash(`${r.cycle.name} is ready. Every Space carries on; pick ${r.cycle.name} at the top of a Space to add its work.`);
    rerender();
  });
  el.querySelector('[data-limit]')?.addEventListener('click', async () => (await askLimit('update_missing', { config, reloadConfig })) && rerender());
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-edit-program]');
    if (t && (await cycleDialog(b, b.programs.find((g) => g.id === t.dataset.editProgram)))) rerender();
  });
}

/** Name, key, template and who it's for. Resolves with the new project or null. */
export async function createProjectDialog(b, templateId = null) {
  const templates = await attempt(() => pm.templates());
  if (!templates) return null;
  templateId ||= templates.find((t) => !t.suggest)?.id;   // Build is picked on purpose, never by coming first in the list
  const keyFrom = (name) => (name.toUpperCase().match(/[A-Z0-9]+/g) || []).map((w, i, all) => (all.length === 1 ? w.slice(0, 4) : w[0])).join('').replace(/^[0-9]+/, '').slice(0, 6);
  return formDialog({
    title: 'New Space', submit: 'Create Space', wide: true,
    body: `<div class="form-grid">
        <div class="field span-3"><label for="np-name">Name</label><input id="np-name" name="name" type="text" maxlength="120" required placeholder="Battery Pack Development"></div>
        <div class="field"><label for="np-key">Key</label><input id="np-key" name="key" type="text" maxlength="10" required pattern="[A-Za-z][A-Za-z0-9]{1,9}" placeholder="BAT">
          <div class="hint">Starts every item's name (BAT-24). It can't change later.</div></div>
        <div class="field span-4"><label for="np-template">Start from</label><select id="np-template" name="template">${templates.map((t) => `<option value="${esc(t.id)}" ${t.id === templateId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
          <div class="hint" data-template-about></div></div>
        <div class="field span-2"><label for="np-lead">Space lead</label>${peopleField('lead', 'np-lead', b, b.me, { blank: 'Nobody yet' })}</div>
        <div class="field span-2"><label for="np-div">CE division</label><select id="np-div" name="division" data-division><option value="">—</option>${b.divisions.filter((d) => !d.archived_at).map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></div>
        <div class="field span-2"><label for="np-sub">Subsystem</label><select id="np-sub" name="subsystem" data-subsystem><option value="">—</option>${b.subsystems.filter((s) => !s.archived_at).map((s) => `<option value="${esc(s.id)}" data-div="${esc(s.division_id)}">${esc(s.name)}</option>`).join('')}</select></div>
        <div class="field span-2"><label for="np-vis">Who can see it</label><select id="np-vis" name="visibility"><option value="team">The whole team (they can comment)</option><option value="private">Only people added to it</option></select></div>
        <div class="field span-2"><label for="np-start">Start date</label><input id="np-start" name="start" type="date" value="${esc(todayISO())}"><div class="hint">A template's starter items get their dates from this day.</div></div>
      </div>`,
    onOpen(form) {
      bindOrgPickers(form);
      const about = () => (form.querySelector('[data-template-about]').textContent = templates.find((t) => t.id === form.elements.template.value)?.description || '');
      let typedKey = false;
      // 148: a template can have a usual name and key; what was typed stays
      let usual = null;
      const suggest = () => {
        const now = templates.find((t) => t.id === form.elements.template.value)?.suggest || null;
        for (const k of ['name', 'key']) if (!form.elements[k].value || form.elements[k].value === usual?.[k]) form.elements[k].value = now?.[k] || '';
        usual = now;
        typedKey = !!now && form.elements.key.value === now.key;
      };
      about();
      suggest();
      form.elements.template.onchange = () => (about(), suggest());
      form.elements.key.oninput = () => (typedKey = true);
      form.elements.name.oninput = () => !typedKey && (form.elements.key.value = keyFrom(form.elements.name.value));
    },
    async onSubmit(form) {
      const f = form.elements;
      return pm.saveProject(null, { name: f.name.value.trim(), key: f.key.value.trim().toUpperCase(), template_id: f.template.value, start_date: f.start.value,
        lead_id: f.lead.value || null, division_id: f.division.value || null, subsystem_id: f.subsystem.value || null, visibility: f.visibility.value });
    },
  });
}
