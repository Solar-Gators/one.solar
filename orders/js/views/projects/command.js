/**
 * Projects: the command bar (Ctrl+K, or ⌘K on a Mac) and keyboard shortcuts. Type to jump to any project or item
 * or page, or to start something ("new item"). Shortcuts work on the row or card under the mouse (or with the
 * keyboard focus): S status, A owner, D due date, P priority, E estimate, X select, Enter open; J / K move between
 * rows; C new item; G then a letter goes somewhere; / searches; ? lists them all. Nothing here saves anything by
 * itself: it opens the same pickers and forms as clicking would.
 */
import { esc, setFlash } from '../../ui.js';
import { noteVisit } from '../../../../shared/recent.js';
import { isLocked } from '../../../../shared/person-lock.js';
import { pm } from '../../projects/api.js';
import { builderRole } from '../../projects/core.js';
import { loadBase, loadConfig, createItemDialog, canCreateProjects, invalidate, itemHref, projectHref, can, formDialog, toast, foundLine, personName, spaceTile } from './kit.js';
import { setMainAction } from '../../../../shared/frame.js';
import { claimPaletteKey, openPalette } from '../../../../shared/command-palette.js';


const PAGES = [
  ['My work', '#/projects', 'm'], ['All Spaces', '#/projects/all', 'p'], ['Inbox', '#/projects/inbox', 'i'], ['Boards', '#/projects/boards', 'b'],
  ['Timeline (every Space)', '#/projects/timeline', 't'], ['Calendar', '#/projects/calendar', 'c'], ['All work (search)', '#/projects/list', 'l'], ['Is the car on schedule?', '#/projects/dashboards/schedule', 'o'], ['Dashboards', '#/projects/dashboards', 'd'], ['Kinds of work', '#/projects/kinds', 'k'],
];
const TABS = [['Board', 'board'], ['Timeline', 'timeline'], ['Calendar', 'calendar'], ['List', 'list'], ['Backlog', 'backlog'], ['Files', 'files'], ['Links (documents)', 'docs'], ['Overview (summary)', 'overview']];
const RECENT = 'pm.recentItems';

/** Remember an item I opened (for the command bar's "Recent"). */
export function noteRecentItem(item) {
  if (isLocked()) return;   // somebody else signed in meanwhile
  noteVisit({ id: item.key, title: item.title, href: `projects/#/projects/item/${item.key}`, app: 'projects' });
  try {
    const list = JSON.parse(localStorage.getItem(RECENT) || '[]').filter((x) => x.key !== item.key);
    localStorage.setItem(RECENT, JSON.stringify([{ key: item.key, title: item.title }, ...list].slice(0, 8)));
  } catch { /* fine */ }
}
export const recentItems = () => {
  try {
    return JSON.parse(localStorage.getItem(RECENT) || '[]');
  } catch {
    return [];
  }
};
const inProjects = () => /^#\/projects(\/|$)/.test(location.hash);
const currentProjectKey = () => (location.hash.match(/^#\/projects\/p\/([^/?]+)/) || [])[1] || null;
const typing = (t) => !!t?.closest?.('input, textarea, select, [contenteditable="true"]');

let installed = false;
let hovered = null;
/** Turn on the command bar and the shortcuts (once; they only act on Projects pages). */
export function installCommands() {
  if (installed) return;
  installed = true;
  claimPaletteKey(inProjects);   // Ctrl+K here is this command bar; it offers the one.solar-wide search too
  document.addEventListener('mouseover',
 (e) => (hovered = e.target.closest?.('[data-item], [data-card], .pm-g-label[data-row]') || hovered));
  let g = 0;
  document.addEventListener('keydown', (e) => {
    if (!inProjects()) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      return void openCommandBar();
    }
    if (mod || e.altKey || typing(e.target) || document.querySelector('dialog[open], .pm-pick, .pm-cmd')) return;
    const k = e.key;
    if (Date.now() - g < 1200) {
      g = 0;
      const page = PAGES.find((p) => p[2] === k.toLowerCase());
      if (page) (e.preventDefault(), (location.hash = page[1]));
      return;
    }
    if (k === 'g') return void (g = Date.now());
    if (k === '?') return void (e.preventDefault(), helpDialog());
    if (k === '/') {
      e.preventDefault();
      const search = document.querySelector('#app [data-f="q"], #app #proj-q, #app input[type="search"]');
      return void (search ? search.focus() : openCommandBar());
    }
    if (k === 'c') return void (e.preventDefault(), newItem());
    const rows = [...document.querySelectorAll('#app [data-item], #app [data-card]')].filter((n) => n.offsetParent);
    if (k === 'j' || k === 'k') {
      if (!rows.length) return;
      e.preventDefault();
      const at = rows.indexOf(document.activeElement?.closest?.('[data-item], [data-card]') || hovered);
      const next = rows[Math.max(0, Math.min(rows.length - 1, at + (k === 'j' ? 1 : -1)))] || rows[0];
      if (!next.hasAttribute('tabindex')) next.tabIndex = -1;
      next.focus();
      hovered = next;
      return;
    }
    const target = (document.activeElement?.closest?.('[data-item], [data-card], .pm-g-label[data-row]')) || (hovered?.isConnected ? hovered : null);
    if (!target) return;
    const field = { s: 'status', a: 'owner', d: 'due', p: 'priority', e: 'estimate' }[k.toLowerCase()];
    if (field) {
      const btn = target.querySelector(`[data-ie="${field}"]`);
      if (btn) (e.preventDefault(), btn.click());
    } else if (k === 'x') {
      const box = target.querySelector('[data-select]');
      if (box) (e.preventDefault(), box.click());
    } else if (k === 'Enter' && target === document.activeElement) {
      // (the row itself, picked with J / K: Enter on a button inside a row presses that button)
      const a = target.querySelector('a[href^="#/projects/item/"]');
      if (a) (e.preventDefault(), (location.hash = a.getAttribute('href')));
    }
  });
}

const WORK_ITEM = 'projects/#/projects?create=1';   // the frame's own entry, which the button here covers
/** The top bar's orange button on this page (main.js calls it after every page draws). */
export async function mainButton() {
  const at = location.hash;
  const b = await loadBase().catch(() => null);
  if (!b || at !== location.hash) return;
  const mine = b.projects.filter((p) => !p.archived_at && can(b, p.id, 'create'));
  if (/^#\/projects\/all\b/.test(at) && canCreateProjects()) return setMainAction({ label: 'New Space', where: 'Workbench', act: newSpace, without: mine.length ? [] : [WORK_ITEM] });
  const here = currentProjectKey() ? b.projectByKey.get(currentProjectKey().toUpperCase()) : null;
  if (here && !mine.includes(here)) {
    return setMainAction({ note: here.archived_at ? `${here.name} is archived, so nothing can be added to it.` : `You can't add items to ${here.name}. Use "Ask to work here" at the top. You can still create:`, without: mine.length ? [] : [WORK_ITEM] });
  }
  if (!mine.length) return setMainAction({ note: "You can't add items to any Space yet. Open one and press Ask to work here. You can still create:", without: [WORK_ITEM] });
  setMainAction({ label: 'New item', where: here ? `In ${here.name}` : 'Pick its Space next', act: newItem, without: [WORK_ITEM] });
  // 148: in a making Space people send requests
  const cfg = here && await loadConfig(b, here.id).catch(() => null);
  if (cfg && builderRole(cfg) && at === location.hash) setMainAction({ label: 'New request', where: `In ${here.name}`, act: newItem, without: [WORK_ITEM] });
}

/** "+ New space": from a template, then opens it. */
async function newSpace() {
  const { createProjectDialog } = await import('./projects.js');
  const b = await loadBase();
  const p = await createProjectDialog(b);
  if (!p) return;
  invalidate();
  const runs = p.lead_id === b.me ? 'You run it: set' : p.lead_id ? `${personName(b, p.lead_id)} runs it. Set` : 'Set';
  setFlash(`${p.name} is ready. ${runs} it up in Settings, or just start adding items.`);
  location.hash = projectHref(p.key);
}

/** The Space page that's open redraws after a new item, so you stay where you were: project.js sets it. */
let stay = null;
export const stayAfterNew = (projectId, redraw) => (stay = { projectId, redraw, at: location.hash });

/** "C" (and one.solar's "+ Create → Work item"): a new item in the project I'm looking at, or pick the project first. */
export async function newItem() {
  const at = location.hash;
  const b = await loadBase();
  const key = currentProjectKey();
  let project = key ? b.projectByKey.get(key.toUpperCase()) : null;
  if (!project || !can(b, project.id, 'create')) {
    const mine = b.projects.filter((p) => !p.archived_at && can(b, p.id, 'create'));
    if (!mine.length) return void toast('You can\'t add items to any Space yet. Open one and use "Ask to work here".', 'bad');
    if (mine.length === 1) project = mine[0];
    else {
      const id = await openCommandBar({ mode: 'project', title: 'New item in which Space?' });
      project = id && b.projectById.get(id);
    }
  }
  if (!project) return;
  const made = await createItemDialog(b, await loadConfig(b, project.id));
  if (!made || location.hash !== at) return;   // gone somewhere else meanwhile: leave them there
  if (stay?.projectId === project.id && stay.at === at) return stay.redraw();
  location.hash = itemHref(made.key);
}

/** The command bar. mode 'project' only lists projects and resolves with the one picked. */
export async function openCommandBar({ mode = 'all', title = 'Go to or do anything' } = {}) {
  if (document.querySelector('.pm-cmd')) return null;
  const b = await loadBase();
  const here = currentProjectKey() ? b.projectByKey.get(currentProjectKey().toUpperCase()) : null;
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'pm-cmd';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<input type="search" class="pm-cmd-q" placeholder="${esc(mode === 'project' ? 'Find a Space' : 'Type a Space, an item (BAT-12 or words), or a page…')}" aria-label="${esc(title)}" autocomplete="off">
      <div class="pm-cmd-list" role="listbox"></div>
      <div class="pm-cmd-foot"><span>↑↓ to choose · Enter to open · Esc to close</span>${mode === 'all' ? '<button type="button" class="pm-cmd-help" data-help>Shortcuts (?)</button>' : ''}</div>`;
    document.body.append(dialog);
    const q = dialog.querySelector('.pm-cmd-q');
    const list = dialog.querySelector('.pm-cmd-list');
    let rows = [];
    let at = 0;
    let found = [];
    let searchFailed = false;
    let seq = 0;
    let result = null;
    const run = (r) => {
      if (!r) return;
      if (mode === 'project') result = r.value;
      dialog.close();
      if (r.href) location.hash = r.href;
      else r.act?.();
    };
    const draw = () => {
      const needle = q.value.trim().toLowerCase();
      const has = (s) => !needle || s.toLowerCase().includes(needle);
      const projects = b.projects.filter((p) => !p.archived_at && has(`${p.name} ${p.key}`));
      if (mode === 'project') rows = projects.filter((p) => can(b, p.id, 'create')).map((p) => ({ group: 'Spaces', label: p.name, tile: spaceTile(b, p), hint: p.key, value: p.id }));
      else {
        rows = [
          ...(needle ? [] : recentItems().map((r) => ({ group: 'Recent', label: r.title, hint: r.key, href: itemHref(r.key) }))),
          ...found.map((i) => ({ group: 'Items', label: i.title, found: foundLine(i), hint: `${i.key} · ${b.projectById.get(i.project_id)?.name || ''}`, href: itemHref(i.key) })),
          ...(here && can(b, here.id, 'create') && has(`new item add create ${here.name}`) ? [{ group: 'Do', label: `New item in ${here.name}`, hint: 'C', act: () => newItem() }] : []),
          ...(has('new item add create') && !here ? [{ group: 'Do', label: 'New item…', hint: 'C', act: () => newItem() }] : []),
          ...(here ? TABS.filter(([l]) => has(`${here.name} ${here.key} ${l}`)).map(([l, tab]) => ({ group: here.name, label: l, hint: here.key, href: projectHref(here.key, tab) })) : []),
          ...PAGES.filter(([l]) => has(l)).map(([l, href, k]) => ({ group: 'Go to', label: l, hint: `G ${k.toUpperCase()}`, href })),
          ...projects.slice(0, needle ? 8 : 6).map((p) => ({ group: 'Spaces', label: p.name, tile: spaceTile(b, p), hint: p.key, href: projectHref(p.key) })),
          ...(needle ? [{ group: 'Everywhere', label: 'Search all of one.solar', hint: 'Requests, parts, sponsors, events…', act: () => openPalette(q.value.trim()) }] : []),
        ];
      }
      at = Math.min(at, Math.max(rows.length - 1, 0));
      let group = null;
      list.innerHTML = (searchFailed && needle ? '<div class="pm-cmd-none" role="alert">Items couldn\'t be searched. Type again to retry.</div>' : '') + rows.map((r, n) => `${r.group !== group ? `<div class="pm-cmd-group">${esc((group = r.group))}</div>` : ''}<button type="button" role="option" class="pm-cmd-row${n === at ? ' is-at' : ''}" data-n="${n}">
        <span>${r.tile || ''}${esc(r.label)}${r.found || ''}</span>${r.hint ? `<span class="pm-cmd-hint">${esc(r.hint)}</span>` : ''}</button>`).join('') || `<div class="pm-cmd-none">${found.length || !needle ? 'Nothing here.' : 'Nothing matches yet…'}</div>`;
      list.querySelector('.is-at')?.scrollIntoView({ block: 'nearest' });
    };
    const search = async () => {
      const text = q.value.trim();
      const mine = ++seq;
      if (mode !== 'all' || text.length < 2) return ((found = []), draw());
      const res = await pm.search({ q: text, limit: 8, sort: 'updated', dir: 'desc' }).catch((err) => (console.error(err), null));
      if (mine !== seq) return;
      searchFailed = !res;
      if (!res) return ((found = []), draw());
      // an exact key first (BAT-12)
      found = res.items.sort((x, y) => (y.key.toLowerCase() === text.toLowerCase()) - (x.key.toLowerCase() === text.toLowerCase()));
      draw();
    };
    let timer;
    q.addEventListener('input', () => {
      at = 0;
      draw();
      clearTimeout(timer);
      timer = setTimeout(search, 180);
    });
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        at = (at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(rows.length, 1);
        draw();
      } else if (e.key === 'Enter') (e.preventDefault(), run(rows[at]));
    });
    list.addEventListener('click', (e) => {
      const r = e.target.closest('[data-n]');
      if (r) run(rows[Number(r.dataset.n)]);
    });
    dialog.querySelector('[data-help]')?.addEventListener('click', () => (dialog.close(), helpDialog()));
    dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
    dialog.addEventListener('close', () => (dialog.remove(), resolve(result)));
    draw();
    dialog.showModal();
    q.focus();
  });
}

/** "?": every shortcut on one page. */
export function helpDialog() {
  const row = (keys, what) => `<tr><td>${keys.map((k) => `<kbd>${esc(k)}</kbd>`).join(' ')}</td><td>${esc(what)}</td></tr>`;
  return formDialog({
    title: 'Keyboard shortcuts', submit: '',
    body: `<table class="pm-keys"><tbody>
      ${row(['Ctrl', 'K'], 'Go to or do anything (⌘K on a Mac)')}${row(['C'], 'New item')}${row(['/'], 'Search this page')}
      ${row(['J', 'K'], 'Next / previous row')}${row(['Enter'], 'Open the row')}
      ${row(['S'], 'Change status of the row under the mouse')}${row(['A'], 'Change owner')}${row(['D'], 'Change due date')}${row(['P'], 'Change priority')}${row(['E'], 'Change estimate')}
      ${row(['X'], 'Select the row (Shift-click a box to select a range)')}${row(['Esc'], 'Close, or clear the selection')}
      ${PAGES.map(([l, , k]) => row(['G', k.toUpperCase()], l)).join('')}
      <tr><th colspan="2">On an item's page</th></tr>${row(['A'], 'Assign it to me')}${row(['M'], 'Write a comment')}${row(['S'], 'Change its status')}${row(['E'], 'Rename it')}${row(['.'], 'The command bar')}
      ${row(['?'], 'This list')}</tbody></table>
      <p class="hint">Shortcuts don't work while you're typing in a box. Everything they do can also be done by clicking.</p>`,
  });
}
