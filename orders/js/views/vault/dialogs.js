/** PLM Vault's forms: new project, folders, a file link, phases, moving, and what was removed. Each saves and says so. */
import { esc, fmtDate } from '../../ui.js';
import { pickDialog } from '../../pickDialog.js';
import { sp, whereIn } from '../../sharepoint.js';
import { vaultApi } from '../../vault/api.js';
import { STATES, linesOf, nameFromLink } from '../../vault/core.js';

// Only suggestions: nothing is added unless the lead picks it.
const FOLDERS = ['Overview', 'MCAD (mechanical CAD)', 'ECAD (electrical CAD)', 'MBOM (mechanical parts list)', 'EBOM (electrical parts list)', 'Analysis and tests', 'Manufacturing', 'Reviews'];
const PHASES = ['Concept', 'PDR', 'CDR', 'Build', 'Test readiness', 'FDR'];

const form = () => [...document.querySelectorAll('dialog.sheet-dialog[open] form')].pop();
const linesField = (id, label, hint, ideas) => `<div class="field"><label for="${id}">${label}</label>
  <textarea id="${id}" name="${id}" rows="4"></textarea><div class="hint">${hint}</div>
  <div class="vault-ideas" data-ideas="${id}">${ideas.map((i) => `<button type="button" class="btn btn-sm" data-idea="${esc(i)}">+ ${esc(i)}</button>`).join('')}</div></div>`;
/** A suggestion is added as a line, and taken off again by a second press. */
function wireIdeas(f) {
  f.querySelectorAll('[data-ideas]').forEach((box) => {
    const area = f.querySelector(`#${box.dataset.ideas}`);
    const show = () => box.querySelectorAll('[data-idea]').forEach((b) => b.setAttribute('aria-pressed', String(linesOf(area.value).includes(b.dataset.idea))));
    box.addEventListener('click', (e) => {
      const idea = e.target.closest('[data-idea]')?.dataset.idea;
      if (!idea) return;
      const lines = linesOf(area.value);
      area.value = (lines.includes(idea) ? lines.filter((l) => l !== idea) : [...lines, idea]).join('\n');
      show();
    });
    area.addEventListener('input', show);
    show();
  });
}

export function newProject({ sub, car, projects }) {
  const done = pickDialog({
    title: `New project in ${sub.name}`, ok: 'Create project',
    body: `<div class="field"><label for="v-name">Name</label><input id="v-name" name="name" maxlength="160" required autocomplete="off"></div>
      ${projects.length ? `<div class="field"><label for="v-copy">Start with</label><select id="v-copy" name="copy"><option value="">Folders I choose</option>${projects.map((p) => `<option value="${p.id}">Same folders and phases as ${esc(p.name)}</option>`).join('')}</select></div>` : ''}
      <div data-own>${linesField('v-folders', 'Folders (optional)', 'One per line. You can add, rename and move them later.', FOLDERS)}
      ${linesField('v-phases', 'Phases (optional)', 'One per line, in order.', PHASES)}</div>`,
    read: (f) => {
      const copy = f.elements.copy?.value || '';
      return vaultApi.addProject({ sub: sub.id, car: car?.id, name: f.elements.name.value, copy, folders: copy ? [] : linesOf(f.elements['v-folders'].value),
        phases: copy ? [] : linesOf(f.elements['v-phases'].value).map((name, i) => ({ id: `p${i + 1}`, name })) });
    },
  });
  const f = form();
  wireIdeas(f);
  f.elements.copy?.addEventListener('change', () => { f.querySelector('[data-own]').hidden = !!f.elements.copy.value; });
  f.elements.name.focus();
  return done;
}

export function newFolders(parent) {
  const done = pickDialog({ title: `New folders in ${parent.name}`, ok: 'Add folders', body: linesField('v-folders', 'Names', 'One per line.', parent.kind === 'project' ? FOLDERS : []),
    read: (f) => { const names = linesOf(f.elements['v-folders'].value); if (!names.length) throw new Error('Type a name.'); return vaultApi.addFolders(parent.id, names); } });
  wireIdeas(form());
  form().elements['v-folders'].focus();
  return done;
}

/** Add a file (parent) or change one (node). */
export function fileForm({ parent = null, node = null }) {
  const n = node || { name: '', link: '', path: '', number: '', rev: '', state: '' };
  const done = pickDialog({
    title: node ? `Edit ${node.name}` : `Add a file to ${parent.name}`, ok: node ? 'Save' : 'Add file',
    body: `<p class="muted">The file stays where it is. This adds a way to find it.</p>
      <div class="field"><label for="v-find">Find it in Teams</label><input id="v-find" type="search" autocomplete="off" placeholder="Part of its name"><div class="vault-found" data-found aria-live="polite"></div></div>
      <div class="field"><label for="v-link">Or paste a link</label><input id="v-link" name="link" value="${esc(n.link)}" maxlength="2000" autocomplete="off" placeholder="https:// (Teams, Altium 365…)"></div>
      <div class="field"><label for="v-path">Or its place in SolidWorks PDM</label><input id="v-path" name="path" value="${esc(n.path)}" maxlength="500" autocomplete="off" placeholder="C:\\SolarGators\\Car Five\\…"></div>
      <div class="field"><label for="v-name">Name</label><input id="v-name" name="name" value="${esc(n.name)}" maxlength="160" required autocomplete="off"></div>
      <div class="vault-three"><div class="field"><label for="v-number">Number</label><input id="v-number" name="number" value="${esc(n.number)}" maxlength="80" autocomplete="off"></div>
      <div class="field"><label for="v-rev">Revision</label><input id="v-rev" name="rev" value="${esc(n.rev)}" maxlength="20" autocomplete="off"></div>
      <div class="field"><label for="v-state">State</label><select id="v-state" name="state"><option value="">None</option>${STATES.map((s) => `<option${n.state === s ? ' selected' : ''}>${s}</option>`).join('')}</select></div></div>`,
    read: (f) => {
      const v = Object.fromEntries(['link', 'path', 'number', 'rev', 'state'].map((k) => [k, f.elements[k].value]));
      return node ? vaultApi.change(node, f.elements.name.value, v).then(() => node.id) : vaultApi.addFile(parent.id, f.elements.name.value, v);
    },
  });
  const f = form(), name = f.elements.name, found = f.querySelector('[data-found]');
  let typed = !!n.name, turn = 0, wait;
  const suggest = (v) => { if (!typed && v) name.value = v; };
  name.addEventListener('input', () => { typed = !!name.value; });
  f.elements.link.addEventListener('input', () => suggest(nameFromLink(f.elements.link.value.trim())));
  f.elements.path.addEventListener('input', () => suggest(f.elements.path.value.trim().split(/[\\/]/).pop()));
  f.querySelector('#v-find').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  f.querySelector('#v-find').addEventListener('input', (e) => {
    clearTimeout(wait);
    const q = e.target.value.trim(), mine = ++turn;
    if (q.length < 2) return void (found.innerHTML = '');
    wait = setTimeout(async () => {
      let html;
      try {
        const rows = await sp.search(q, { limit: 8 });
        html = rows.map((r) => `<button type="button" data-link="${esc(r.link || '')}" data-name="${esc(r.name)}"><strong>${esc(r.name)}</strong><span>${esc(whereIn(r))}</span></button>`).join('') || '<p class="muted">Nothing found. You can paste its link instead.</p>';
      } catch { html = '<p class="muted">The search didn\'t load. You can paste its link instead.</p>'; }
      if (mine === turn) found.innerHTML = html;
    }, 250);
  });
  found.addEventListener('click', (e) => {
    const b = e.target.closest('[data-link]');
    if (!b) return;
    f.elements.link.value = b.dataset.link;
    suggest(b.dataset.name);
    found.innerHTML = `<p class="muted">Picked ${esc(b.dataset.name)}</p>`;
    name.focus();
  });
  return done;
}

export function phasesForm(project) {
  let rows = project.phases.map((p) => ({ ...p })), now = project.phase, seq = 0;
  const id = () => { let x; do x = `p${++seq}`; while (rows.some((r) => r.id === x)); return x; };
  const done = pickDialog({ title: `Phases of ${project.name}`, ok: 'Save', body: '<div data-phases></div><button type="button" class="btn btn-sm" data-add-phase>Add a phase</button>',
    read: () => vaultApi.setPhases(project, rows.filter((r) => r.name.trim()), now).then(() => true) });
  const f = form(), box = f.querySelector('[data-phases]');
  const draw = (focus) => {
    box.innerHTML = rows.map((r, i) => `<div class="vault-phase-row"><label title="The project is in this phase now"><input type="radio" name="now" value="${esc(r.id)}"${r.id === now ? ' checked' : ''}> Now</label>
      <input data-name="${i}" value="${esc(r.name)}" maxlength="60" aria-label="Phase ${i + 1}" placeholder="Name">
      <button type="button" class="btn btn-sm" data-up="${i}"${i ? '' : ' disabled'} aria-label="Move ${esc(r.name || 'phase')} up">↑</button>
      <button type="button" class="btn btn-sm" data-x="${i}" aria-label="Remove ${esc(r.name || 'phase')}">✕</button></div>`).join('') || '<p class="muted">No phases yet.</p>';
    if (focus) box.querySelector(focus)?.focus();
  };
  box.addEventListener('input', (e) => { if (e.target.dataset.name) rows[e.target.dataset.name].name = e.target.value; });
  box.addEventListener('change', (e) => { if (e.target.name === 'now') now = e.target.value; });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.up) { const i = Number(b.dataset.up); [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; draw(`[data-name="${i - 1}"]`); }
    if (b.dataset.x) { rows = rows.filter((_, i) => i !== Number(b.dataset.x)); draw(); f.querySelector('[data-add-phase]').focus(); }
  });
  f.querySelector('[data-add-phase]').addEventListener('click', () => { rows.push({ id: id(), name: '' }); draw(`[data-name="${rows.length - 1}"]`); });
  draw();
  return done;
}

/** places: [{ id, label }] */
export function moveForm(node, places) {
  return pickDialog({ title: `Move ${node.name}`, ok: 'Move', body: `<div class="field"><label for="v-to">Into</label><select id="v-to" name="to">${places.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}</select></div>`,
    read: (f) => vaultApi.move(node.id, f.elements.to.value).then(() => f.elements.to.value) });
}

/** What a part of the model opens. places: [{ id, label }]; an id is "n:<folder>" or "s:<subsystem>". */
export function linkForm(area, places, now) {
  return pickDialog({ title: `What does ${area.name} open?`, ok: 'Save', body: `<div class="field"><label for="v-to">Folder</label><select id="v-to" name="to"><option value="">Nothing yet</option>${places.map((p) => `<option value="${p.id}"${p.id === now ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</select><div class="hint">For everyone on the team.</div></div>`,
    read: (f) => ({ to: f.elements.to.value }) });
}

/** Resolves true when something was put back. mayEdit(subsystemId) */
export async function removedList(mayEdit, nameOf) {
  const rows = (await vaultApi.removed()).filter((n) => mayEdit(n.subsystem_id));
  const done = pickDialog({ title: 'Recently removed', ok: 'Put back', body: rows.length
    ? `<div class="vault-removed">${rows.map((n, i) => `<label><input type="radio" name="id" value="${n.id}"${i ? '' : ' checked'}><span><strong>${esc(n.name)}</strong><small class="muted">${esc(nameOf(n.subsystem_id))}, removed ${esc(fmtDate(n.archived_at))}${n.updated_by_name ? ` by ${esc(n.updated_by_name)}` : ''}</small></span></label>`).join('')}</div>`
    : '<p class="muted">Nothing was removed.</p>',
  read: (f) => (rows.length ? vaultApi.putBack(f.elements.id.value).then(() => true) : null) });
  if (!rows.length) { form().querySelector('[type="submit"]').remove(); form().querySelector('[data-pick-cancel]').textContent = 'Close'; }
  return done;
}
