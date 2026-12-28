/**
 * PLM Vault: #/vault (the divisions), #/vault/d/<division>, #/vault/s/<subsystem>, #/vault/f/<project or folder>. Works like a folder window:
 * the folder list on the left, what's in the open folder in the middle, a file's details on the right. Leads and above set it
 * up; it starts empty. How it looks (columns, sizes, sorting, pins) is each person's own. The 3D model (js/car/model.js) is a second way
 * in: the Vault opens on it when the car has one, and its assemblies open the folders the leads chose.
 */
import { esc, fmtDate, moreMenu, takeFlash } from '../../ui.js';
import { ask, askText } from '../../../../shared/ask.js';
import { toast } from '../../../../shared/toast.js';
import { friendlyMessage } from '../../messages.js';
import { vaultApi } from '../../vault/api.js';
import { labelOf } from '../../car/areas.js';
import { divisionsOf, COLUMNS, readView, buildTree, sorted, grouped, search, fileType, openLabel } from '../../vault/core.js';
import { aroundHtml } from '../../vault/around.js';
import { SKIES, lookOf, weatherNow } from '../../car/sky.js';
import { newProject, newFolders, fileForm, phasesForm, moveForm, linkForm, removedList } from './dialogs.js';

const PATHS = {
  folder: '<path d="M1.500 4h5l1.500 1.500h6.500V13h-13z"/>', asm: '<path d="M8 1.500l5.500 3v6L8 14l-5.500-3.500v-6zM2.500 4.500L8 8l5.500-3.500M8 8v6"/>', prt: '<path d="M3 4.500l5-2.500 5 2.500v6.500l-5 2.500-5-2.500z"/>',
  pcb: '<rect x="2" y="3" width="12" height="10" rx="1"/><rect x="6" y="6" width="4" height="4"/><path d="M4 6h2M4 10h2M10 6h2M10 10h2"/>', xls: '<rect x="2.500" y="2" width="11" height="12" rx="1"/><path d="M2.500 6h11M2.500 10h11M6.500 2v12"/>',
  doc: '<path d="M4 1.500h5l3.500 3.500v9.500H4zM9 1.500V5h3.500M6 8h4.500M6 11h4.500"/>',
};
const icon = (k) => `<svg class="vault-icon is-${k}" viewBox="0 0 16 16" aria-hidden="true">${PATHS[k]}</svg>`;
const TONE = { Working: 'info', 'In review': 'warning', Released: 'success' };
const stateTag = (s) => (s ? `<span class="vault-state is-${TONE[s]}">${s}</span>` : '');
const WIDTH = { name: 340, number: 130, rev: 70, state: 120, type: 160, changed: 120, by: 160 };
const SIZES = { 1: [15, 28, 100], 2: [18, 34, 130], 3: [24, 44, 165], 4: [32, 58, 210] };
const phone = () => matchMedia('(max-width: 760px)').matches;

let data = null, view = null, open = new Set(), saveTimer;
async function load(fresh) {
  if (data && !fresh && Date.now() - data.at < 30000) return data;
  const [home, rows] = await Promise.all([vaultApi.home(), vaultApi.nodes()]);
  view ||= readView(home.prefs);
  data = { at: Date.now(), cars: home.cars, subs: home.subsystems, subById: new Map(home.subsystems.map((s) => [s.id, s])), models: home.models, parts: home.parts, admin: home.admin, rows, tree: buildTree(rows) };
  return data;
}
let last3d = '';     // the last assembly clicked: several can open the same folder
let opened = false;  // the divisions start open in the folder list
let inner = null;    // one part of what's alone: { key, part, at: the folder it was opened with }
let land = '';       // what gets the keyboard after the page is drawn again: a data-key, or 'first' for the first row
let skyWeather = null, skyTimer = 0;
let car3d = null;   // { path, view } : the model that's open; kept between folders
const around = new Map();   // subsystem ids → { at, got }: what the other apps have (131)
/** Saved with the person's account a moment after their last change. */
const saveView = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => vaultApi.saveView(view).catch(() => toast('Your view couldn\'t be saved this time.', 'bad')), 600); };

export async function renderVault(el, ctx) {
  if (Number(ctx.config.schemaVersion) < 129) {
    el.innerHTML = '<section class="card no-access"><h1>PLM Vault isn\'t set up yet</h1><p>The database needs the update <code>supabase/migrations/129_plm_vault.sql</code>.</p></section>';
    return;
  }
  const [kind, id] = ctx.params.parts.filter(Boolean);
  await load();
  if (kind === 'f' && !data.tree.byId.has(id)) await load(true);   // a link to something someone just added
  let q = '', picked = null, panel = false, sheet = false;
  const { tree } = data;
  const node = kind === 'f' ? tree.byId.get(id) : null;
  const folder = node?.kind === 'file' ? tree.byId.get(node.parent_id) : node;
  if (node?.kind === 'file') picked = node.id;
  const sub = kind === 's' ? data.subById.get(id) : folder ? data.subById.get(folder.subsystem_id) : null;
  const divisions = divisionsOf(data.subs), top = [...divisions.list, ...divisions.rest];
  const division = kind === 'd' ? divisions.list.find((d) => d.slug === id) : sub && divisions.list.find((d) => d.subs.includes(sub));
  if (!opened) { opened = true; divisions.list.forEach((d) => open.add(d.id)); }
  const lost = !!kind && !sub && !division;
  const project = folder && (folder.kind === 'project' ? folder : tree.trail(folder.id)[0]);
  // The car: the project's, the one last looked at, or the current one. Projects made without one have their own place.
  const loose = data.rows.some((n) => n.kind === 'project' && !n.program_id);
  const cars = [...data.cars, ...(loose || !data.cars.length ? [{ id: '', name: data.cars.length ? 'No car' : 'Vault' }] : [])];
  const car = cars.find((c) => c.id === (project ? project.program_id || '' : view.car === 'none' ? '' : view.car || cars[0].id)) || cars[0];
  const model = data.models.find((m) => m.car === car.id) || null;
  let mode = model && !q && view.mode === 'model' ? 'model' : 'files', area = null, hidden = 0, trouble = '';
  const linkOf = (a) => { const l = a && (linkRow(a) || (a.of && data.parts.find((p) => p.car === car.id && p.part === a.of))); return (l ? (l.node ? tree.byId.get(l.node) : data.subById.get(l.sub)) : a && namesake(a)) || null; };
  /** Nobody chose a folder: the subsystem called the same. */
  const namesake = (a) => data.subs.find((s) => a.path.length > 1 && s.name.trim().toLowerCase() === a.path[1].trim().toLowerCase());
  const splits = () => new Set(data.parts.filter((p) => p.car === car.id && p.split).map((p) => p.part));
  const linkRow = (a) => data.parts.find((p) => p.car === car.id && p.part === a.key);
  const mayEdit = (s) => !!data.subById.get(s)?.edit;
  const edit = !!sub?.edit;
  const href = (n) => (n.division === true ? `#/vault/d/${n.slug}` : n.kind ? `#/vault/f/${n.id}` : `#/vault/s/${n.id}`);
  const kidsOf = (x) => (x.division === true ? x.subs : x.kind ? sorted(tree.kids(x.id), { sort: 'order', dir: 1 }).folders : sorted(tree.projects(x.id, car.id), { sort: 'order', dir: 1 }).folders);
  const trail = [division, sub, ...(folder ? [...tree.trail(folder.id), folder] : [])].filter(Boolean);
  trail.forEach((n) => open.add(n.id));
  const placeOf = (n) => [data.subById.get(n.subsystem_id)?.name, ...tree.trail(n.id).map((x) => x.name)].filter(Boolean).join(' › ');

  // In a folder the model stays beside the files, showing only what the folder belongs to.
  const beside = () => mode === 'model' && trail.length > 0;
  const subKey = (key) => key.split(' / ').slice(0, 2).join(' / ');
  /** What the 3D file calls this division: the same, or whatever its subsystems are under there. */
  const headsOf = (d) => [...new Set(car3d.view.areas.filter((a) => a.path.length > 1 && (a.path[0] === d.name || d.subs.includes(namesake(a)))).map((a) => a.path[0]))];
  /** The assembly that opens this folder, or the nearest folder around it. */
  function keyHere() {
    for (const n of [...trail].reverse()) {
      const at = data.parts.filter((p) => p.car === car.id && (p.node || p.sub) === n.id && (n.kind ? p.node : !p.node)).map((p) => p.part);
      // A project without a folder of its own stays in its subsystem's.
      if (!at.length && n === sub) {   // by its name
        const a = car3d.view.areas.find((x) => !x.of && !linkRow(x) && namesake(x) === n);
        if (a) return subKey(last3d) === a.key ? last3d : a.key;
      }
      if (at.length) return at.includes(last3d) || (at.includes(subKey(last3d)) && !data.parts.some((p) => p.car === car.id && p.part === last3d && (p.node || p.sub))) ? last3d : at.sort((a, b) => a.length - b.length)[0];
    }
    return '';
  }

  // ---- what the other apps have, under a subsystem's or a division's folders ----
  const aroundSubs = Number(ctx.config.schemaVersion) >= 131 && !folder ? (sub ? [sub] : division ? division.subs : []).map((s) => s.id) : [];
  const aroundKey = aroundSubs.join();
  async function readAround() {
    if (!aroundKey || !view.around || Date.now() - (around.get(aroundKey)?.at || 0) < 60000) return;
    around.set(aroundKey, { ...around.get(aroundKey), at: Date.now() });
    const got = await vaultApi.around(aroundSubs).catch(() => ({ error: true }));
    around.set(aroundKey, { at: got.error ? 0 : Date.now(), got });
    if (el.isConnected && el.querySelector('.vault-around')) draw();
  }
  const aroundPart = () => (!view.around || q || lost ? '' : aroundKey ? aroundHtml(around.get(aroundKey)?.got, { name: (sub || division).name, subs: aroundSubs, open: view.lines })
    : folder && sub ? `<p class="vault-around-up"><a href="${href(sub)}" data-key="around-up">Work, orders and people of ${esc(sub.name)}</a></p>` : '');

  // ---- drawing ----
  const menuFor = (n) => {
    const may = mayEdit(n.subsystem_id), b = (act, label, cls = '') => `<button type="button" data-act="${act}" data-id="${n.id}"${cls && ` class="${cls}"`}>${label}</button>`;
    return moreMenu([
      n.link && `<a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${openLabel(n.link)}</a>`,
      n.path && b('path', 'Copy PDM path'), n.kind !== 'file' && b('pin', view.pins.includes(n.id) ? 'Unpin' : 'Pin to the left'), b('link', 'Copy link'),
      may && n.kind === 'file' && b('edit', 'Edit'), may && n.kind !== 'file' && b('rename', 'Rename'), may && n.kind === 'project' && b('phases', 'Phases'),
      may && b('up', 'Move up'), may && b('down', 'Move down'), may && n.kind !== 'project' && b('move', 'Move to…'), may && b('remove', 'Remove', 'danger-link'),
    ], `Options for ${n.name}`);
  };
  const nameOf = (n) => (n.kind === 'file'
    ? `<button type="button" class="vault-name" data-pick="${n.id}" data-key="n-${n.id}" title="${esc(n.name)}">${icon(fileType(n).icon)}<span>${esc(n.name)}</span></button>`
    : `<a class="vault-name" href="${href(n)}" data-key="n-${n.id}" title="${esc(n.name)}">${icon('folder')}<span>${esc(n.name)}</span></a>`);
  const cell = (n, c) => (n.kind === 'file'
    ? { number: esc(n.number), rev: esc(n.rev), state: stateTag(n.state), type: esc(fileType(n).label), changed: esc(fmtDate(n.updated_at)), by: esc(n.updated_by_name) }[c]
    : c === 'type' ? `${tree.count(n.id) || 'No'} file${tree.count(n.id) === 1 ? '' : 's'}` : c === 'changed' ? esc(fmtDate(n.updated_at)) : c === 'by' ? esc(n.updated_by_name) : '');
  const small = (n) => (q ? esc(placeOf(n)) : n.kind === 'file' ? [n.state && stateTag(n.state), n.rev && `Rev ${esc(n.rev)}`, esc(n.number)].filter(Boolean).join('<span aria-hidden="true"> · </span>') : `${tree.count(n.id) || 'No'} file${tree.count(n.id) === 1 ? '' : 's'}`);
  function listing(folders, files) {
    const groups = [...(folders.length ? [[view.group ? 'Folders' : '', folders]] : []), ...grouped(files, view.group).filter(([, l]) => l.length)];
    if (view.as !== 'details' || phone()) return `<div class="vault-tiles ${view.as === 'icons' ? 'is-icons' : 'is-list'}">${groups.map(([h, l]) => (h ? `<h2>${esc(h)}</h2>` : '') + l.map((n) => `<div class="vault-tile${picked === n.id ? ' is-on' : ''}" data-row="${n.id}">${nameOf(n)}<small>${small(n)}</small>${menuFor(n)}</div>`).join('')).join('')}</div>`;
    const cols = ['name', ...view.cols], w = (c) => Number(view.widths[c]) || WIDTH[c];
    const arrow = (c) => (view.sort === c ? (view.dir > 0 ? ' ↑' : ' ↓') : '');
    return `<table class="vault-table" style="width:${cols.reduce((t, c) => t + w(c), 48)}px"><colgroup>${cols.map((c) => `<col data-col="${c}" style="width:${w(c)}px">`).join('')}<col style="width:48px"></colgroup>
      <thead><tr>${cols.map((c) => `<th aria-sort="${view.sort === c ? (view.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${c}" data-key="s-${c}">${c === 'name' ? 'Name' : COLUMNS[c]}${arrow(c)}</button><span class="vault-grip" data-grip="${c}" aria-hidden="true"></span></th>`).join('')}<th><span class="sr-only">Options</span></th></tr></thead>
      <tbody>${groups.map(([h, l]) => (h ? `<tr class="vault-group"><td colspan="${cols.length + 1}">${esc(h)}</td></tr>` : '') + l.map((n) => `<tr class="${picked === n.id ? 'is-on' : ''}" data-row="${n.id}"><td>${nameOf(n)}${q ? `<small>${esc(placeOf(n))}</small>` : ''}</td>${view.cols.map((c) => `<td>${cell(n, c)}</td>`).join('')}<td>${menuFor(n)}</td></tr>`).join('')).join('')}</tbody></table>`;
  }
  const empty = (title, text = '', actions = '') => `<div class="vault-empty">${icon('folder')}<h2>${title}</h2>${text ? `<p>${text}</p>` : ''}${actions ? `<div>${actions}</div>` : ''}</div>`;
  function middle() {
    if (q) {
      const hits = sorted(search(tree, q), view);
      return `<p class="vault-found-head" role="status">${hits.folders.length + hits.files.length || 'No'} result${hits.folders.length + hits.files.length === 1 ? '' : 's'} for "${esc(q)}" in the whole Vault</p>${hits.folders.length + hits.files.length ? listing(hits.folders, hits.files) : empty('Nothing found', 'Try part of the name or its number.')}`;
    }
    if (lost) return empty('This was moved or removed', 'The link is old, or a lead took it out.', '<a class="btn" href="#/vault">Go to the Vault</a>');
    if (!sub) return data.subs.length
      ? `<div class="vault-tiles is-list">${(division ? division.subs : top).map((s) => { const c = kidsOf(s).length; return `<div class="vault-tile"><a class="vault-name" href="${href(s)}" data-key="n-${esc(s.id)}">${icon('folder')}<span>${esc(s.name)}</span></a><small>${c || 'No'} ${s.division === true ? 'subsystem' : 'project'}${c === 1 ? '' : 's'}</small></div>`; }).join('')}</div>`
      : empty('No subsystems yet', 'An Admin adds them in Admin → Divisions & subsystems.');
    if (!folder) {
      const list = sorted(tree.projects(sub.id, car.id), view).folders;
      return list.length ? listing(list, []) : empty(`No projects in ${esc(sub.name)} yet`, edit ? 'A project is one thing you design, with its own folders.' : 'Its leads add projects, folders and files here.', edit ? '<button type="button" class="btn btn-primary" data-act="project" data-key="new-project">New project</button>' : '');
    }
    const { folders, files } = sorted(tree.kids(folder.id), view);
    return folders.length + files.length ? listing(folders, files) : empty('Nothing here yet', edit ? 'Add folders to sort things, or a file from Teams, Altium or PDM.' : 'The leads add folders and files here.',
      edit ? '<button type="button" class="btn btn-primary" data-act="file" data-key="new-file">Add a file</button> <button type="button" class="btn" data-act="folders" data-key="new-folder">Add folders</button>' : '');
  }
  const branch = (x, depth) => {
    const kids = kidsOf(x), on = open.has(x.id), here = (folder || sub || division)?.id === x.id;
    return `<li><div class="vault-node${here ? ' is-here' : ''}" style="--depth:${depth}">${kids.length ? `<button type="button" class="vault-twist" data-twist="${esc(x.id)}" data-key="t-${esc(x.id)}" aria-expanded="${on}" aria-label="${on ? 'Close' : 'Open'} ${esc(x.name)}">${on ? '▾' : '▸'}</button>` : '<span class="vault-twist"></span>'}<a href="${href(x)}" data-key="l-${esc(x.id)}"${here ? ' aria-current="page"' : ''} title="${esc(x.name)}">${icon('folder')}<span>${esc(x.name)}</span></a></div>${on && kids.length ? `<ul>${kids.map((k) => branch(k, depth + 1)).join('')}</ul>` : ''}</li>`;
  };
  function side() {
    const pins = view.pins.map((p) => tree.byId.get(p)).filter(Boolean);
    return `<nav class="vault-side" aria-label="Folders">${pins.length ? `<h2>Pinned</h2><ul>${pins.map((p) => `<li><div class="vault-node" style="--depth:0"><span class="vault-twist"></span><a href="${href(p)}" data-key="p-${p.id}">${icon('folder')}<span>${esc(p.name)}</span></a></div></li>`).join('')}</ul>` : ''}<h2>${esc(car.name)}</h2><ul>${top.map((s) => branch(s, 0)).join('')}</ul></nav>`;
  }
  function areaDetails() {
    if (!area || !about || beside()) return '';
    const to = linkOf(area), row = linkRow(area), may = row ? mayEdit(row.sub) : data.subs.some((s) => s.edit);
    return `<aside class="vault-info" aria-label="${esc(area.name)}"><header><h2>${esc(area.name)}</h2><button type="button" class="btn btn-sm btn-ghost" data-act="close" data-key="close" aria-label="Close">✕</button></header>
      ${area.path.length > 1 ? `<p class="muted">${esc(area.path.slice(0, -1).join(' › '))}</p>` : ''}
      <div class="vault-info-do">${to ? `<a class="btn btn-primary" href="${href(to)}" data-key="open-area">Open ${esc(to.name)}</a>` : ''}${may ? `<button type="button" class="btn${to ? '' : ' btn-primary'}" data-act="linkArea" data-key="link-area">${to ? 'Change folder' : 'Choose its folder'}</button>` : ''}<button type="button" class="btn" data-act="hideArea" data-key="hide-area">Hide it</button></div>
      ${row && may && area.projects ? `<label class="vault-split-on"><input type="checkbox" data-split-area data-key="split-area"${row.split ? ' checked' : ''}> Pick its projects one by one<small class="muted">For everyone. Otherwise a click picks all of ${esc(area.name)}.</small></label>` : ''}
      <dl><div><dt>Opens</dt><dd>${to ? esc(to.kind ? `${placeOf(to)} › ${to.name}` : to.name) : 'No folder yet. Its leads choose one.'}</dd></div><div><dt>Parts</dt><dd>${area.parts.map((p) => esc(labelOf(p))).join('<br>')}</dd></div></dl></aside>`;
  }
  function stage() {
    const v = car3d?.view;
    return `<div class="vault-stage">${trouble ? empty('The 3D model didn\'t open', esc(trouble), '<button type="button" class="btn" data-act="files">Show the files</button>') : v ? '' : '<p class="vault-wait" role="status">Opening the 3D model…</p>'}</div>
      ${v ? `<div class="vault-tools"><button type="button" class="btn btn-sm" data-act="home" data-key="home">Reset view</button>${hidden ? '<button type="button" class="btn btn-sm" data-act="showAll" data-key="show-all">Show hidden</button>' : ''}${v.motions.length ? `<details class="head-more"><summary class="btn btn-sm" data-key="open-parts">Open ▾</summary><div class="head-more-pop">${v.motions.map((m) => `<button type="button" data-motion="${esc(m)}" aria-pressed="${v.isOpen(m)}">${esc(m)}</button>`).join('')}</div></details>` : ''}${area && !about ? '' : `<details class="head-more"><summary class="btn btn-sm" data-key="sky">Sky ▾</summary><div class="head-more-pop">${Object.entries(SKIES).map(([k, t]) => `<button type="button" data-sky="${k}" aria-pressed="${view.sky === k}">${t}${k === 'now' ? '<small data-weather></small>' : ''}</button>`).join('')}</div></details>`}</div><div class="vault-tip" hidden></div>${area && !about ? caption() : ''}` : ''}`;
  }
  /** Under a subsystem that's shown alone: its name, the way back, and its folder if it has none. */
  function caption() {
    const up = area.of && car3d.view.areas.find((a) => a.key === area.of), row = linkRow(area), may = row ? mayEdit(row.sub) : data.subs.some((s) => s.edit);
    const kids = inner ? [] : car3d.view.areas.filter((a) => (area.whole ? !a.of && area.parts.includes(a.parts[0]) : a.of === area.key) && (area.whole || a.housing || a.parts.length < area.parts.length)), held = inner || !area.housing ? [] : car3d.view.inside(area.key);
    const step = (name, attrs) => `<span aria-hidden="true">›</span>${attrs ? `<button type="button" class="link-btn" ${attrs}>${esc(name)}</button>` : `<strong>${esc(name)}</strong>`}`;
    return `<div class="vault-alone"><nav aria-label="On the car"><button type="button" class="link-btn" data-act="car" data-key="whole">Whole car</button>${up ? step(up.name, `data-area="${esc(up.key)}" data-key="up-area"`) : ''}${step(area.name, inner && `data-area="${esc(area.key)}" data-key="in-area"`)}${inner ? step(inner.part) : ''}</nav>
      ${kids.length ? `<div class="vault-kids">${kids.map((k) => `<span class="vault-node"><button type="button" class="btn btn-sm" data-area="${esc(k.key)}" data-key="k-${esc(k.key)}">${esc(k.name)}</button></span>`).join('')}</div>` : ''}
      ${held.length ? `<div class="vault-kids" role="group" aria-label="Inside it">${held.map((x) => `<button type="button" class="btn btn-sm" data-part="${esc(x.part)}" data-of="${esc(x.area.key)}" data-key="p-${esc(x.part)}">${esc(x.part)}</button>`).join('')}</div>` : ''}
      ${inner || area.whole || ((row || linkOf(area)) && !(area.of && may)) ? '' : may ? `<button type="button" class="btn btn-sm" data-act="linkArea" data-key="link-area">${row ? 'Change folder' : 'Choose its folder'}</button>` : '<small class="muted">No folder yet</small>'}</div>`;
  }
  /** The model's assemblies as a list: the same as clicking them, for the keyboard and for finding one. */
  function areaSide() {
    const v = car3d?.view;
    if (!v) return '<nav class="vault-side" aria-label="Assemblies"></nav>';
    let last = null;
    return `<nav class="vault-side" aria-label="Subsystems on the car"><ul>${v.areas.map((a) => {
      const head = a.path.length < 2 ? 'Other' : a.path[0], d = head === last ? null : divisions.list.find((x) => headsOf(x).includes(head)), h = head === last ? '' : `</ul><h2>${d ? `<a href="${href(d)}" data-key="h-${esc(d.slug)}">${esc(d.name)}</a>` : esc(head)}</h2><ul>`;
      last = head;
      return `${h}<li><div class="vault-node${area === a ? ' is-here' : ''}" style="--depth:${a.of ? 1 : 0}"><span class="vault-twist" aria-hidden="true">${linkOf(a) ? '•' : ''}</span><button type="button" class="vault-name" data-area="${esc(a.key)}" data-key="a-${esc(a.key)}"${area === a ? ' aria-current="true"' : ''}><span>${esc(a.name)}</span></button><button type="button" class="vault-twist" data-area="${esc(a.key)}" data-about data-key="i-${esc(a.key)}" aria-label="About ${esc(a.name)}">⋯</button></div></li>`;
    }).join('')}</ul></nav>`;
  }
  async function openCar() {
    try {
      if (car3d?.path !== model.path || car3d.view?.gone) {
        car3d?.view?.dispose();
        const mine = (car3d = { path: model.path, view: null });
        const { openModel } = await import('../../car/model.js');
        const view3 = await openModel(await vaultApi.modelFile(model.path), { onPick: (a, part) => mine.tap(a, part), onHover: (a, e) => mine.hover(a, e) });
        mine.view = view3;
      }
      Object.assign(car3d, { tap, hover });
      if (car3d.view) {
        car3d.view.peeks = view.peek;
        light();
        car3d.view.group(splits());
        if (inner && inner.at !== (trail.at(-1)?.id || '')) inner = null;
        const key = inner?.key || keyHere();
        area = division && !sub ? car3d.view.division(division.name, headsOf(division)) : car3d.view.isolate(key, key && subKey(key), inner?.part);
      }
    } catch (err) { trouble = /WebGL/i.test(err.message) ? 'This browser can\'t show 3D. The files are all here.' : friendlyMessage(err); car3d = null; }
    draw();
  }
  /** The light around the car, kept up with the clock and the weather while it's on screen. */
  function light() {
    clearTimeout(skyTimer);
    const v = car3d?.view;
    if (!v || v.gone || !el.isConnected || mode !== 'model') return;
    const set = (w) => {
      if (v.gone || !el.isConnected) return;
      v.sky = lookOf(view.sky, new Date(), w);
      el.querySelectorAll('[data-weather]').forEach((x) => { x.textContent = w?.text || ''; });
    };
    if (view.sky !== 'now') return set(null);
    set(skyWeather);
    weatherNow().then((w) => { skyWeather = w; if (view.sky === 'now') set(w); });
    skyTimer = setTimeout(light, 300000);
  }
  /** A click shows it alone, and opens its folder beside it if it has one. about: only say more about it. */
  let about = false;
  function pick(a, go = true, see = false) {
    if (!a) return;
    inner = null;
    last3d = a.key;
    about = !go;
    if (!go && !beside()) { area = a; car3d.view.select(a.key, see); return draw(); }
    const to = linkOf(a), same = to && to.id === trail.at(-1)?.id;
    if (to && !same && (linkRow(a) || area?.whole || !beside())) return void (location.hash = href(to));
    area = car3d.view.isolate(a.key, subKey(a.key));
    draw();
  }
  /** A click on the model. With something alone it only ever goes further in: to a project of it, then to one part. */
  function tap(a, part) {
    if (!a || inner) return;
    if (!area || about || area.whole || a.of === area.key) return pick(a);
    if (part && (a !== area || area.parts.length > 1)) into(a, part);
  }
  function into(a, part) {
    const to = a !== area && linkOf(a), here = trail.at(-1)?.id || '';
    inner = { key: area.key, part, at: to ? to.id : here };
    if (to && to.id !== here) return void (location.hash = href(to));
    area = car3d.view.isolate(area.key, subKey(area.key), part);
    draw();
  }
  function hover(at, e) {
    const tip = el.querySelector('.vault-tip'), a = at?.area;
    if (!tip) return;
    tip.hidden = !a;
    if (!a) return;
    const box = tip.parentElement.getBoundingClientRect(), to = linkOf(a);
    const words = [at.cover ? 'Behind this panel' : at.part !== a.name && at.part, to && to.id !== trail.at(-1)?.id && `Click to open ${to.name}`].filter(Boolean).join(' · ');
    tip.innerHTML = `<strong>${esc(a.name)}</strong>${words ? `<small>${esc(words)}</small>` : ''}`;
    tip.style.left = `${Math.max(4, Math.min(e.clientX - box.left + 18, box.width - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(4, e.clientY - box.top - tip.offsetHeight - 14)}px`;   // above the mouse: what's inside is mostly below it
  }
  function details() {
    if (mode === 'model' && !beside()) return areaDetails();
    const n = picked && tree.byId.get(picked);
    if (!n || !(view.info || phone())) return '';
    const row = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '');
    return `<aside class="vault-info" aria-label="Details of ${esc(n.name)}"><header><h2>${esc(n.name)}</h2><button type="button" class="btn btn-sm btn-ghost" data-act="close" data-key="close" aria-label="Close details">✕</button></header>
      <div class="vault-info-do">${n.link ? `<a class="btn btn-primary" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${openLabel(n.link)}</a>` : ''}${n.path ? `<button type="button" class="btn${n.link ? '' : ' btn-primary'}" data-act="path" data-id="${n.id}" data-key="path">Copy PDM path</button>` : ''}${q ? `<a class="btn" href="#/vault/f/${n.id}">Show in folder</a>` : ''}${mayEdit(n.subsystem_id) ? `<button type="button" class="btn" data-act="edit" data-id="${n.id}" data-key="edit">Edit</button>` : ''}</div>
      ${n.path ? '<p class="muted">Paste the path in File Explorer to open it from your PDM vault.</p>' : ''}
      <dl>${row('Number', esc(n.number))}${row('Revision', esc(n.rev))}${row('State', stateTag(n.state))}${row('Type', esc(fileType(n).label))}${row('PDM path', esc(n.path))}${row('Changed', `${esc(fmtDate(n.updated_at))}${n.updated_by_name ? ` by ${esc(n.updated_by_name)}` : ''}`)}</dl></aside>`;
  }
  const choice = (k, label, opts) => `<label>${label}<select data-view="${k}" data-key="v-${k}">${opts.map(([v, t]) => `<option value="${v}"${String(view[k]) === String(v) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const viewPanel = () => `<div class="vault-view" id="vault-view" role="group" aria-label="My view"><p><strong>My view</strong><br><span class="muted">Only changes what you see.</span></p>
    ${choice('as', 'Show as', [['details', 'Details'], ['list', 'List'], ['icons', 'Icons']])}${choice('size', 'Size', [[1, 'Small'], [2, 'Medium'], [3, 'Large'], [4, 'Extra large']])}
    ${choice('sort', 'Sort by', [['order', 'The leads\' order'], ['name', 'Name'], ...Object.entries(COLUMNS)])}${choice('dir', 'Order', [[1, 'First to last'], [-1, 'Last to first']])}${choice('group', 'Group files by', [['', 'Nothing'], ['state', 'State'], ['type', 'Type']])}
    <fieldset><legend>Columns</legend>${Object.entries(COLUMNS).map(([k, t]) => `<label><input type="checkbox" data-column="${k}" data-key="c-${k}"${view.cols.includes(k) ? ' checked' : ''}> ${t}</label>`).join('')}</fieldset>
    <label><input type="checkbox" data-flag="side" data-key="f-side"${view.side ? ' checked' : ''}> Folder list on the left</label><label><input type="checkbox" data-flag="around" data-key="f-around"${view.around ? ' checked' : ''}> Work, orders and more under a subsystem</label><label><input type="checkbox" data-flag="info" data-key="f-info"${view.info ? ' checked' : ''}> File details on the right</label><label><input type="checkbox" data-flag="peek" data-key="f-peek"${view.peek ? ' checked' : ''}> Open parts of the car when I point at them</label>
    <button type="button" class="btn btn-sm" data-act="reset" data-key="reset">Back to normal</button></div>`;
  const addMenu = () => (!edit ? '' : !folder ? '<button type="button" class="btn btn-primary" data-act="project" data-key="bar-project">New project</button>'
    : `<details class="head-more"><summary class="btn btn-primary" data-key="add">Add</summary><div class="head-more-pop"><button type="button" data-act="file">File</button><button type="button" data-act="folders">Folders</button></div></details>`);
  const phases = () => (!project?.phases.length || folder !== project || q ? '' : `<ol class="vault-phases" aria-label="Phases">${project.phases.map((p, i) => { const at = project.phases.findIndex((x) => x.id === project.phase); return `<li class="${i < at ? 'is-done' : i === at ? 'is-now' : ''}"${i === at ? ' aria-current="step"' : ''}>${esc(p.name)}</li>`; }).join('')}${edit ? `<li class="vault-phase-edit"><button type="button" class="link-btn" data-act="phases" data-id="${project.id}" data-key="phases">Change</button></li>` : ''}</ol>`);

  function draw(focus) {
    const active = document.activeElement, key = focus || (el.contains(active) ? active.dataset.key : ''), caret = active?.matches?.('[data-find]') ? active.selectionStart : null;
    const scrolls = ['.vault-main', '.vault-side', '.vault-view'].map((s) => [s, el.querySelector(s)?.scrollTop || 0]);
    const up = trail.length > 1 ? href(trail.at(-2)) : '#/vault', z = SIZES[view.size], showSide = phone() ? sheet : view.side;
    el.innerHTML = `${takeFlash()}<h1 class="sr-only">${trail.length ? esc(trail.at(-1).name) : 'PLM Vault'}</h1><div class="vault" style="--side:${view.sideWidth}px;--icon:${z[0]}px;--row:${z[1]}px;--tile:${z[2]}px">
      <div class="vault-bar"><button type="button" class="btn btn-ghost vault-square" data-act="side" data-key="side" aria-expanded="${showSide}" aria-label="Folder list">☰</button>
        <a class="btn btn-ghost vault-square${trail.length ? '' : ' is-off'}" href="${up}" data-key="up" aria-label="Up one folder"${trail.length ? '' : ' aria-disabled="true"'}>↑</a>
        <nav class="vault-path" aria-label="Where you are">${cars.length > 1 && !trail.length ? `<select data-car data-key="car" aria-label="Car">${cars.map((c) => `<option value="${c.id}"${c.id === car.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>` : `<a href="#/vault">${esc(car.name)}</a>`}${trail.map((n, i) => `<span aria-hidden="true">›</span><a href="${href(n)}"${i === trail.length - 1 ? ' aria-current="page"' : ''}>${esc(n.name)}</a>`).join('')}</nav>
        <input type="search" data-find data-key="find" value="${esc(q)}" placeholder="Find a file or folder" aria-label="Find a file or folder">
        <span class="vault-modes" role="group" aria-label="View"><button type="button" class="btn${mode === 'model' ? ' is-on' : ''}" data-act="${model || !data.admin ? 'model' : 'firstModel'}" data-key="model" aria-pressed="${mode === 'model'}"${model ? '' : data.admin ? ` title="Add a 3D model${car.id ? ` of ${esc(car.name)}` : ''}"` : ' disabled title="No 3D model yet"'}>Model</button><button type="button" class="btn${mode === 'files' ? ' is-on' : ''}" data-act="files" data-key="files" aria-pressed="${mode === 'files'}">Files</button></span>
        <button type="button" class="btn" data-act="view" data-key="view" aria-expanded="${panel}" aria-controls="vault-view">My view</button>${addMenu()}
        ${data.subs.some((s) => s.edit) ? moreMenu([folder && `<button type="button" data-act="rename" data-id="${folder.id}">Rename ${esc(folder.name)}</button>`, project && edit && `<button type="button" data-act="phases" data-id="${project.id}">Phases of ${esc(project.name)}</button>`, '<button type="button" data-act="removed">Recently removed</button>', data.admin && `<button type="button" data-act="newModel">${model ? 'Replace' : 'Add'} the 3D model</button>`].filter((x) => x && (edit || /removed|newModel/.test(x))), 'More') : ''}
        ${panel ? viewPanel() : ''}</div>
      <div class="vault-body">${showSide ? `${sheet && phone() ? '<button type="button" class="vault-shade" data-act="side" aria-label="Close the folder list"></button>' : ''}${mode === 'model' && !beside() ? areaSide() : side()}<div class="vault-split" data-split aria-hidden="true"></div>` : ''}${beside() ? `<section class="vault-main">${phases() + middle() + aroundPart()}</section><section class="vault-beside" aria-label="On the car">${stage()}</section>` : `<section class="vault-main${mode === 'model' ? ' is-model' : ''}">${mode === 'model' ? stage() : phases() + middle() + aroundPart()}</section>`}${details()}</div></div>`;
    if (mode === 'model' && car3d?.view) { el.querySelector('.vault-stage')?.append(car3d.view.el); car3d.view.watch(); el.querySelectorAll('[data-weather]').forEach((x) => { x.textContent = skyWeather?.text || ''; }); }
    fit();
    const path = el.querySelector('.vault-path');
    path.scrollLeft = path.scrollWidth;   // the end says where you are
    for (const [s, y] of scrolls) if (y && el.querySelector(s)) el.querySelector(s).scrollTop = y;
    const back = key && el.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (back) { back.focus({ preventScroll: true }); if (caret !== null) back.setSelectionRange(caret, caret); }
  }
  const fit = () => { const box = el.querySelector('.vault'); if (box && el.isConnected) box.style.setProperty('--top', `${Math.round(box.getBoundingClientRect().top + scrollY)}px`); const pop = el.querySelector('.vault-view'); if (pop) pop.style.maxHeight = `${Math.max(160, innerHeight - pop.getBoundingClientRect().top - (phone() ? parseFloat(getComputedStyle(document.body).paddingBottom) || 0 : 0) - 8)}px`; };

  // ---- doing ----
  let acted = '';
  const again = async (words, undo) => { try { await load(true); } catch { return toast('That was saved, but the page couldn\'t load it again. Reload the page.', 'bad'); } if (words) toast(words, 'ok', undo ? { undo } : {}); land = acted; ctx.rerender(); };
  const tryIt = async (fn) => { try { await fn(); } catch (err) { toast(friendlyMessage(err), 'bad'); if (err.conflict) again(); } };
  const copy = (text, words) => navigator.clipboard.writeText(text).then(() => toast(words), () => askText({ title: 'Copy this', label: 'Text', value: text, readonly: true, ok: 'Done' }));
  const does = {
    view: () => { panel = !panel; draw(); },
    side: () => { if (phone()) sheet = !sheet; else { view.side = !view.side; saveView(); } draw('side'); },
    car: () => { last3d = ''; inner = null; if (trail.length) location.hash = '#/vault'; else { area = null; car3d.view.isolate(''); draw(); } },
    model: () => { mode = 'model'; q = ''; view.mode = 'model'; saveView(); trouble = ''; draw(); openCar(); },
    aroundAgain: () => { around.delete(aroundKey); draw(); readAround(); },
    files: () => { mode = 'files'; view.mode = 'files'; saveView(); area = null; draw(); },
    home: () => { car3d.view.home(); },
    hideArea: () => { car3d.view.hide(area.key); hidden++; area = null; car3d.view.select(); draw('show-all'); },
    showAll: () => { car3d.view.showAll(); hidden = 0; draw('home'); },
    linkArea: async () => {
      const places = [...data.subs.filter((s) => s.edit).map((s) => ({ id: `s:${s.id}`, label: s.name })),
        ...[...tree.byId.values()].filter((x) => x.kind !== 'file' && mayEdit(x.subsystem_id)).map((x) => ({ id: `n:${x.id}`, label: `${placeOf(x)} › ${x.name}` }))].sort((a, b) => a.label.localeCompare(b.label));
      const at = linkOf(area), got = await linkForm(area, places, at ? `${at.kind ? 'n' : 's'}:${at.id}` : '');
      if (!got) return;
      await vaultApi.linkPart(car.id, area.key, got.to.startsWith('n:') ? { node: got.to.slice(2) } : got.to ? { sub: got.to.slice(2) } : {});
      await load(true);
      toast(got.to ? `${area.name} opens that folder now` : 'Link taken away');
      draw();
    },
    firstModel: async () => { if (await ask({ title: car.id ? `${car.name} has no 3D model yet` : 'There is no 3D model yet', text: 'Choose its .glb file, up to 20 MB. Everyone who can open the Vault then sees it.', ok: 'Choose the file' })) does.newModel(); },
    newModel: () => {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.glb' });
      input.onchange = () => tryIt(async () => {
        const f = input.files[0];
        if (!f) return;
        if (!/\.glb$/i.test(f.name) || new TextDecoder().decode(await f.slice(0, 4).arrayBuffer()) !== 'glTF') throw new Error('That isn\'t a .glb file.');
        if (f.size > 20 * 1024 * 1024) throw new Error('That file is over 20 MB. Make it smaller first.');
        toast('Uploading the model…');
        await vaultApi.setModel(car.id, f);
        view.mode = 'model'; saveView();
        await again('The new model is here');
      });
      input.click();
    },
    close: () => { if (picked) { const was = `n-${picked}`; picked = null; return draw(was); } if (mode === 'model' && !about) return does.car(); picked = null; area = null; about = false; car3d?.view?.select(); draw(); },
    reset: () => { view = readView({ pins: view.pins, car: view.car }); saveView(); draw(); },
    project: async () => { const made = await newProject({ sub, car, projects: data.rows.filter((n) => n.kind === 'project' && tree.byId.has(n.id)) }); if (made) { await load(true); toast('Project created'); location.hash = `#/vault/f/${made}`; } },
    folders: async () => { if (await newFolders(folder)) again('Folders added'); },
    file: async () => { if (await fileForm({ parent: folder })) again('File added'); },
    edit: async (n) => { if (await fileForm({ node: n })) again('Saved'); },
    phases: async (n) => { if (await phasesForm(n)) again('Phases saved'); },
    removed: async () => { if (await removedList(mayEdit, (s) => data.subById.get(s)?.name || '')) again('Put back'); },
    rename: async (n) => { const name = await askText({ title: `Rename ${n.name}`, label: 'Name', value: n.name, ok: 'Rename' }); if (name && name !== n.name) { await vaultApi.change(n, name); again('Renamed'); } },
    up: async (n) => { await vaultApi.shift(n.id, true); if (view.sort !== 'order') toast('Moved. Sort by "The leads\' order" to see it.'); again(); },
    down: async (n) => { await vaultApi.shift(n.id, false); if (view.sort !== 'order') toast('Moved. Sort by "The leads\' order" to see it.'); again(); },
    move: async (n) => {
      const inside = (x) => x.id === n.id || tree.trail(x.id).some((t) => t.id === n.id);
      const places = [...tree.byId.values()].filter((x) => x.kind !== 'file' && x.id !== n.parent_id && mayEdit(x.subsystem_id) && !inside(x)).map((x) => ({ id: x.id, label: `${placeOf(x)} › ${x.name}` })).sort((a, b) => a.label.localeCompare(b.label));
      if (!places.length) return toast('There is no other folder to move it to yet.', 'bad');
      if (await moveForm(n, places)) again('Moved');
    },
    remove: async (n) => {
      const files = n.kind === 'file' ? 0 : tree.count(n.id);
      if (!(await ask({ title: `Remove ${n.name}?`, text: `${n.kind === 'file' ? 'Only its place in the Vault goes.' : `Everything in it goes too (${files} file${files === 1 ? '' : 's'}).`} The files themselves stay in Teams, Altium and PDM, and you can put it back.`, ok: 'Remove', danger: true }))) return;
      await vaultApi.remove(n.id);
      if (trail.some((t) => t.id === n.id)) location.hash = '#/vault';
      again(`${n.name} removed`, () => tryIt(async () => { await vaultApi.putBack(n.id); await again('Put back'); }));
    },
    pin: (n) => { view.pins = view.pins.includes(n.id) ? view.pins.filter((p) => p !== n.id) : [...view.pins, n.id]; saveView(); draw(); },
    path: (n) => copy(n.path, 'Path copied'),
    link: (n) => copy(`${location.href.split('#')[0]}#/vault/f/${n.id}`, 'Link copied'),
  };
  el.onclick = (e) => {
    const t = e.target, b = t.closest('button, a');
    if (panel && !t.closest('.vault-view') && b?.dataset.act !== 'view') { panel = false; if (!b) return draw(); el.querySelector('.vault-view')?.remove(); }
    if (!b) return;
    if (b.getAttribute('aria-disabled') === 'true') return e.preventDefault();
    if (b.matches('a[href^="#/vault"]') && !e.detail) land = b.closest('.vault-side') ? b.dataset.key : 'first';   // opened with the keyboard
    acted = b.dataset.id ? `n-${b.dataset.id}` : '';
    if (b.dataset.act) return void tryIt(async () => does[b.dataset.act](tree.byId.get(b.dataset.id)));
    if (b.dataset.sky) { view.sky = b.dataset.sky; saveView(); draw('sky'); return light(); }
    if (b.dataset.motion) { car3d.view.move(b.dataset.motion, !car3d.view.isOpen(b.dataset.motion)); el.querySelectorAll('[data-motion]').forEach((x) => x.setAttribute('aria-pressed', car3d.view.isOpen(x.dataset.motion))); return; }
    if (b.dataset.part) return into(car3d.view.areas.find((a) => a.key === b.dataset.of), b.dataset.part);
    if (b.dataset.area) return pick(car3d.view.areas.find((a) => a.key === b.dataset.area), !('about' in b.dataset), true);
    if (b.dataset.around) { const x = b.dataset.around; view.lines = view.lines.includes(x) ? view.lines.filter((l) => l !== x) : [...view.lines, x]; saveView(); return draw(); }
    if (b.dataset.pick) { picked = b.dataset.pick; return draw(); }
    if (b.dataset.twist) { const x = b.dataset.twist; open.has(x) ? open.delete(x) : open.add(x); return draw(); }
    if (b.dataset.sort) { const c = b.dataset.sort; view.dir = view.sort === c ? -view.dir : 1; view.sort = c; saveView(); return draw(); }
  };
  const showListed = (e) => { if (mode === 'model') car3d?.view?.show(e.target.closest?.('.vault-node')?.querySelector('[data-area]')?.dataset.area); };
  el.onpointerover = (e) => { if (e.pointerType === 'mouse') showListed(e); };
  el.onpointerleave = () => car3d?.view?.show();
  el.ondblclick = (e) => { const n = tree.byId.get(e.target.closest('[data-pick]')?.dataset.pick); if (n?.link) window.open(n.link, '_blank', 'noopener'); };
  el.oncontextmenu = (e) => {
    const menu = e.target.closest('[data-row]')?.querySelector('details.head-more');
    if (!menu || e.shiftKey) return;   // Shift + right-click: the browser's own menu
    e.preventDefault();
    const { clientX: x, clientY: y } = e;
    menu.addEventListener('toggle', () => {
      const pop = menu.querySelector('.head-more-pop');
      if (x || y) {   // at the pointer; from the keyboard's menu key it stays by the button
        pop.style.right = 'auto';
        pop.style.left = `${Math.max(8, Math.min(x, innerWidth - pop.offsetWidth - 8))}px`;
        pop.style.top = `${Math.max(8, Math.min(y, innerHeight - pop.offsetHeight - 8))}px`;
      }
      pop.querySelector('a, button')?.focus({ preventScroll: true });
    }, { once: true });
    menu.open = true;
  };
  el.onchange = (e) => {
    const t = e.target, d = t.dataset;
    if ('splitArea' in d) {
      const key = area.key, on = t.checked;
      return void tryIt(async () => { await vaultApi.splitPart(car.id, key, on); await load(true); car3d.view.group(splits()); area = car3d.view.areas.find((a) => a.key === key) || null; draw('split-area'); });
    }
    if ('car' in d) { view.car = t.value || 'none'; }
    else if (d.view) view[d.view] = ['size', 'dir'].includes(d.view) ? Number(t.value) : t.value;
    else if (d.column) view.cols = Object.keys(COLUMNS).filter((c) => (c === d.column ? t.checked : view.cols.includes(c)));
    else if (d.flag) { view[d.flag] = t.checked; if (d.flag === 'peek' && car3d?.view) car3d.view.peeks = t.checked; if (d.flag === 'around') readAround(); }
    else return;
    saveView();
    'car' in d ? ctx.rerender() : draw();
  };
  el.oninput = (e) => { if ('find' in e.target.dataset) { q = e.target.value.trimStart(); picked = null; mode = 'files'; draw(); } };
  el.onkeydown = (e) => { if (e.key === 'Escape' && panel) { panel = false; draw('view'); } else if (e.key === 'Escape' && (picked || area) && !e.target.closest('details')) does.close(); };
  // Drag a column's edge, or the edge of the folder list.
  el.onpointerdown = (e) => {
    const col = e.target.dataset?.grip, split = 'split' in (e.target.dataset || {});
    if (!col && !split) return;
    e.preventDefault();
    const x0 = e.clientX, from = col ? Number(view.widths[col]) || WIDTH[col] : view.sideWidth, table = el.querySelector('.vault-table'), whole = table?.offsetWidth;
    const move = (m) => {
      const w = Math.round(Math.max(col ? 60 : 160, Math.min(col ? 900 : 520, from + m.clientX - x0)));
      if (col) { view.widths[col] = w; el.querySelector(`col[data-col="${col}"]`).style.width = `${w}px`; table.style.width = `${whole + w - from}px`; } else { view.sideWidth = w; el.querySelector('.vault').style.setProperty('--side', `${w}px`); }
    };
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop); saveView(); };
    addEventListener('pointermove', move); addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
  };
  let small0 = phone();
  const resized = () => { if (!el.isConnected || !el.querySelector('.vault')) return removeEventListener('resize', resized); if (small0 !== phone()) { small0 = phone(); draw(); } fit(); };
  const to = land;
  land = '';
  draw(to);
  if (to && !el.contains(document.activeElement)) requestAnimationFrame(() => (el.querySelector(`[data-key="${CSS.escape(to)}"]`) || el.querySelector('.vault-main :is(.vault-name, .btn)'))?.focus({ preventScroll: true }));
  if (mode === 'model') openCar();
  readAround();
  // the router puts the page on screen after this returns; only then does it have a height
  requestAnimationFrame(() => { fit(); addEventListener('resize', resized); });
}
