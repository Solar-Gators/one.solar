/**
 * Workbench: what the site's search (Ctrl+K, shared/command-palette.js) lists first here, and the keyboard shortcuts. Shortcuts work on the row or card under the mouse (or with the
 * keyboard focus): S status, A owner, D due date, P priority, E estimate, X select, Enter open; J / K move between
 * rows; C new item; G then a letter goes somewhere; / searches; ? lists them all. Nothing here saves anything by
 * itself: it opens the same pickers and forms as clicking would.
 */
import { esc, setFlash } from '../../ui.js';
import { noteVisit } from '../../../../shared/recent.js';
import { isLocked } from '../../../../shared/person-lock.js';
import { pm } from '../../projects/api.js';
import { builderRole } from '../../projects/core.js';
import { loadBase, loadConfig, canCreateProjects, invalidate, itemHref, projectHref, can, formDialog, toast, personName, spaceTile } from './kit.js';
import { likelySpaces, inZoom } from './whichSpace.js';
import { createItemDialog } from './newItem.js';
import { inWorkbench } from '../../appMode.js';
import { setMainAction } from '../../../../shared/frame.js';
import { pageAction, alsoHere } from '../../../../shared/main-action.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { openPalette, putFirst } from '../../../../shared/command-palette.js';


const PAGES = [
  ['My work', '#/projects', 'm'], ['All Spaces', '#/projects/all', 'p'], ['Inbox', '#/projects/inbox', 'i'], ['Boards', '#/projects/boards', 'b'],
  ['Timeline (every Space)', '#/projects/timeline', 't'], ['Calendar', '#/projects/calendar', 'c'], ['All work (search)', '#/projects/list', 'l'], ['Is the car on schedule?', '#/projects/dashboards/schedule', 'o'], ['Dashboards', '#/projects/dashboards/review', 'd'], ['Kinds of work', '#/projects/kinds', 'k'],
];
const TABS = [['Board', 'board'], ['Timeline', 'timeline'], ['Calendar', 'calendar'], ['List', 'list'], ['Backlog', 'backlog'], ['Files', 'files'], ['Links', 'docs'], ['Overview', 'overview']];
const RECENT = 'pm.recentItems';

/** Remember an item I opened (the search lists them first in Workbench). */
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
const currentProjectKey = () => (location.hash.match(/^#\/projects\/p\/([^/?]+)/) || [])[1] || null;
const typing = (t) => !!t?.closest?.('input, textarea, select, [contenteditable="true"]');

let installed = false;
let hovered = null;
/** Turn on the shortcuts, and Workbench's own things first in the search (once; only on Workbench pages). */
export function installCommands() {
  if (installed) return;
  installed = true;
  putFirst(workbenchFirst());
  const ROW = '[data-item], [data-card], .pm-g-label[data-row]';
  let mouse = null;
  document.addEventListener('mouseover', (e) => {
    mouse = [e.clientX, e.clientY];
    hovered = e.target.closest?.(ROW) || hovered;
  });
  // (a list that was just drawn again has new rows: the one under the mouse counts, before the mouse moves)
  const underMouse = () => (!hovered || hovered.isConnected ? hovered : mouse && document.elementFromPoint(...mouse)?.closest(ROW)) || null;
  let g = 0;
  document.addEventListener('keydown', (e) => {
    if (!inWorkbench()) return;
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || document.querySelector('dialog[open], .pm-pick, .pm-cmd, .os-pal:not([hidden])')) return;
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
      return void (search ? search.focus() : openPalette());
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
    const target = (document.activeElement?.closest?.(ROW)) || underMouse();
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
  const page = document.getElementById('app');
  const own = pageAction(page);   // a page with something of its own to do first (data-main); New item is in the list under it
  if (own) return setMainAction(own);
  const also = alsoHere(page);
  const mine = b.projects.filter((p) => !p.archived_at && can(b, p.id, 'create'));
  if (/^#\/projects\/all\b/.test(at) && canCreateProjects()) return setMainAction({ label: 'New Space', where: 'Workbench', act: newSpace, without: mine.length ? [] : [WORK_ITEM] });
  const here = currentProjectKey() ? b.projectByKey.get(currentProjectKey().toUpperCase()) : null;
  if (here && !mine.includes(here)) {
    return setMainAction({ note: here.archived_at ? `${here.name} is archived, so nothing can be added to it.` : `You can't add items to ${here.name}. Use "Ask to work here" at the top. You can still create:`, without: mine.length ? [] : [WORK_ITEM] });
  }
  if (!mine.length) return setMainAction({ note: "You can't add items to any Space yet. Open one and press Ask to work here. You can still create:", without: [WORK_ITEM] });
  setMainAction({ label: 'New item', where: here ? `In ${here.name}` : 'Pick its Space next', act: newItem, without: [WORK_ITEM], also });
  // 148: in a making Space people send requests
  const cfg = here && await loadConfig(b, here.id).catch(() => null);
  if (cfg && builderRole(cfg) && at === location.hash) setMainAction({ label: 'New request', where: `In ${here.name}`, act: newItem, without: [WORK_ITEM], also });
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
/** The page in the address, without what is on there (?quick=, ?item=); a Space's bare address is its Board's. */
const pageNow = () => location.hash.split('?')[0].replace(/^(#\/projects\/p\/[^/]+)\/?$/, '$1/board');
export const stayAfterNew = (projectId, redraw) => (stay = { projectId, redraw, at: pageNow() });
/** The same for the Timeline over every Space: what it is zoomed into, the ids of the Spaces shown, and redraw(the Space it went to, is that outside the zoom?). */
export const newOnTimeline = (focus, shown, redraw) => (stay = { timeline: { focus, shown }, redraw, at: pageNow() });

/** "C" (and one.solar's "+ Create → Work item"): a new item in the project I'm looking at, or pick the project first. */
export async function newItem() {
  const at = pageNow();
  const b = await loadBase();
  const key = currentProjectKey();
  let project = key ? b.projectByKey.get(key.toUpperCase()) : null;
  const timeline = stay?.at === at ? stay.timeline : null;
  let mine = [];
  if (!project || !can(b, project.id, 'create')) {
    mine = b.projects.filter((p) => !p.archived_at && can(b, p.id, 'create'));
    if (!mine.length) return void toast('You can\'t add items to any Space yet. Open one and use "Ask to work here".', 'bad');
    const likely = timeline ? likelySpaces(b, mine, timeline.focus, timeline.shown) : [];
    if (mine.length === 1) project = mine[0];
    else if (likely.length === 1) project = likely[0];
    else {
      const id = await pickSpace('New item in which Space?', likely);
      project = id && b.projectById.get(id);
    }
  }
  if (!project) return;
  const made = await createItemDialog(b, await loadConfig(b, project.id));
  if (!made || pageNow() !== at) return;   // gone somewhere else meanwhile: leave them there
  if (stay?.at === at) {   // still on the page it was made from
    if (!timeline) return made.project_id === stay.projectId && stay.redraw();
    const p = b.projectById.get(made.project_id);
    if (p.id === project.id) toast(`Added ${made.key} to ${p.name}.`, 'ok', { go: { label: 'Open', href: itemHref(made.key) } });
    return stay.redraw(p.id, !inZoom(b, p, timeline.focus));
  }
  location.hash = itemHref(made.key);
}

/** Every word typed is in it. */
const has = (text, typed) => typed.trim().toLowerCase().split(/\s+/).every((w) => text.toLowerCase().includes(w));
/** Pick the Space first (the likely ones on top): resolves with its id, or null. */
async function pickSpace(title, likely = []) {
  if (document.querySelector('.pm-cmd')) return null;
  const b = await loadBase();
  const all = b.projects.filter((p) => !p.archived_at && can(b, p.id, 'create'));
  const mine = [...likely, ...all.filter((p) => !likely.includes(p))];
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'pm-cmd';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<input type="search" class="pm-cmd-q" placeholder="Find a Space" aria-label="${esc(title)}" autocomplete="off">
      <div class="pm-cmd-list" role="listbox"></div>
      <div class="pm-cmd-foot"><span>↑↓ to choose · Enter to open · Esc to close</span></div>`;
    document.body.append(dialog);
    const q = dialog.querySelector('.pm-cmd-q');
    const list = dialog.querySelector('.pm-cmd-list');
    let rows = [];
    let at = 0;
    let result = null;
    const pick = (p) => {
      if (!p) return;
      result = p.id;
      dialog.close();
    };
    const draw = () => {
      rows = mine.filter((p) => has(`${p.name} ${p.key}`, q.value));
      at = Math.min(at, Math.max(rows.length - 1, 0));
      list.innerHTML = rows.length ? `<div class="pm-cmd-group">Spaces</div>${rows.map((p, n) => `<button type="button" role="option" class="pm-cmd-row${n === at ? ' is-at' : ''}" data-n="${n}">
        <span>${spaceTile(b, p)}${esc(p.name)}</span><span class="pm-cmd-hint">${esc(p.key)}</span></button>`).join('')}` : '<div class="pm-cmd-none">Nothing matches.</div>';
      list.querySelector('.is-at')?.scrollIntoView({ block: 'nearest' });
    };
    q.addEventListener('input', () => ((at = 0), draw()));
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        at = (at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(rows.length, 1);
        draw();
      } else if (e.key === 'Enter') (e.preventDefault(), pick(rows[at]));
    });
    list.addEventListener('click', (e) => pick(rows[Number(e.target.closest('[data-n]')?.dataset.n)]));
    dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
    dialog.addEventListener('close', () => (dialog.remove(), resolve(result)));
    draw();
    dialog.showModal();
    q.focus();
  });
}

/** What the site's search (shared/command-palette.js) lists first while you're in Workbench. */
function workbenchFirst() {
  let b = null;   // the Spaces, once they are here
  const space = (p) => ({ title: p.name, keywords: p.key, tile: spaceTile(b, p, 'md'), hint: p.key, href: projectHref(p.key) });
  return {
    when: () => inWorkbench(), app: 'projects', failed: "Items couldn't be searched. Type again to retry.",
    ready: async () => (b = await loadBase()),
    groups(typed) {
      const here = currentProjectKey() ? b?.projectByKey.get(currentProjectKey().toUpperCase()) : null;
      const add = !here ? 'New item…' : can(b, here.id, 'create') ? `New item in ${here.name}` : '';
      return [
        ...(typed ? [] : [['Visited last', recentItems().map((r) => ({ title: r.title, under: r.key, icon: 'task', href: itemHref(r.key) })), 8]]),
        ['Do', [...(add ? [{ title: add, keywords: 'add create', icon: 'plus', hint: 'C', run: newItem, covers: appUrl(WORK_ITEM) }] : []),
          { title: 'Keyboard shortcuts', keywords: 'keys help', icon: 'help', hint: '?', run: helpDialog }], 2],
        ...(here ? [[here.name, TABS.map(([l, tab]) => ({ title: l, keywords: `${here.name} ${here.key}`, icon: 'arrow', hint: here.key, href: projectHref(here.key, tab) })), TABS.length]] : []),
        ['Go to', PAGES.filter(([, , k]) => k !== 'i').map(([title, href, k]) => ({ title, icon: 'arrow', hint: `G ${k.toUpperCase()}`, href })), PAGES.length - 1],   // Inbox is in the whole site's list
        ['Spaces', (b?.projects || []).filter((p) => !p.archived_at).map(space), typed ? 8 : 6],
      ];
    },
    async find(q) {
      const [res, base] = await Promise.all([pm.search({ q, limit: 8, sort: 'updated', dir: 'desc' }), loadBase()]);
      const exact = (i) => i.key.toLowerCase() === q;   // BAT-12
      return res.items.sort((x, y) => exact(y) - exact(x)).map((i) => ({
        kind: 'item', id: i.key, title: i.title, sub: i.category, now: { category: i.category, owner: i.owner_id ? personName(base, i.owner_id) : '' },
        under: [i.key, base.projectById.get(i.project_id)?.name, i.found && `In ${i.found.in}: ${i.found.text}`].filter(Boolean).join(' · '),
      }));
    },
  };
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
      <tr><th colspan="2">On an item's page</th></tr>${row(['A'], 'Assign it to me')}${row(['M'], 'Write a comment')}${row(['S'], 'Change its status')}${row(['E'], 'Rename it')}${row(['.'], 'Search')}
      ${row(['?'], 'This list')}</tbody></table>
      <p class="hint">Shortcuts don't work while you're typing in a box. Everything they do can also be done by clicking.</p>`,
  });
}
