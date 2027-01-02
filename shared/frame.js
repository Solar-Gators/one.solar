/**
 * one.solar: the frame every app shares (2026-12). A left sidebar on laptops; a bottom tab bar on phones.
 *
 *   import { mountFrame } from '../shared/frame.js';
 *   mountFrame({
 *     app: 'orders',              // which app this page is (an id from hub/apps.js), or 'today', 'inbox', 'account', 'help'
 *     nav: document.querySelector('#main-nav'),     // optional: this app's own page links, shown under it in the sidebar
 *     account: document.querySelector('.account-menu'), // optional: the account menu, moved to the foot of the sidebar
 *     can: (perm) => true,        // what the Create menu may offer (permission keys)
 *     member: true,               // false for Guests and signed-out pages: no Create, no Inbox
 *     inboxCount: async () => 3,  // optional: the number on Inbox (what's waiting on you, from every app)
 *     mine: { db, uid },          // whoever is signed in: their own groups get a row under My work (my-groups.js)
 *   });
 *
 * Sidebar (Linear-style): search (Ctrl/⌘ + K), Inbox, Today, My work with your own groups under it, the apps you can open under the home screen's
 * own headings and in its order (the one you're in shows its own pages under it; a heading folds), Help, and you. The page's top bar keeps the app's name, one orange button with one list ("+ Create", the
 * same everywhere, the app you're in first; "+ New" in an app with several things to make; or the page's own, setMainAction) and the Inbox bell. Phones: Today, Inbox, Create, Apps (the sidebar as a
 * drawer) and Me along the bottom.
 *
 * The app list is the one the home screen saves (app-switcher.js listApps), so admins' names and order carry over.
 * Styles are in shared/onesolar.css ("Frame").
 */
import { appUrl } from './onesolar.js';
import { appIcon, icon } from './icons.js';
import { openPalette, setAccess, PALETTE_KEY } from './command-palette.js';
import { listApps, groupApps } from './app-switcher.js';
import { syncLogo, linkAppName, appHome, isHome } from './account-menu.js';
import { keepTrips, tripsNow } from './trip-open.js';
import { followGroups, placeGroups } from './my-groups.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export { ICONS, icon } from './icons.js';

/**
 * Everything the top bar's list can make, from every app. `perm`: any of these permissions (omitted: every team member).
 * `what`: one line saying what it's for. `short`: its name under "Something in another app".
 * An app with two or more of these for this person has one button for them, "+ New" (createItems, showMain).
 */
export const CREATE = [
  { app: 'orders', label: 'New request', what: 'Something the team needs to buy', short: 'request', ico: 'cart', where: 'Orders', href: 'orders/#/new' },
  { app: 'projects', label: 'Work item', what: 'Something to do or make, with an owner', short: 'work item', ico: 'task', where: 'Workbench', href: 'projects/#/projects?create=1', perm: ['projects.view', 'projects.create', 'projects.manage'] },
  { app: 'events', label: 'Event', what: 'A date and a place, and who\'s invited', short: 'event', ico: 'events', where: 'Events', href: 'events/#/events/new', perm: ['events.create'] },
  { app: 'events', label: 'Find a time', what: 'Ask when people are free, then pick', ico: 'clock', where: 'Events', href: 'events/#/events/poll/new', perm: ['events.create'] },
  { app: 'events', label: 'Shift schedule', what: 'People sign up for time slots', ico: 'people', where: 'Events', href: 'events/#/events/schedule/new', perm: ['events.create'] },
  { app: 'inventory', label: 'Inventory part', what: 'Something new to keep in the shop', short: 'part', ico: 'inventory', where: 'Inventory', href: 'inventory/#/inventory/items/new', perm: ['inventory.manage'] },
  { app: 'inventory', label: 'Scan a label', what: 'Point the camera at a part or a shelf', ico: 'camera', where: 'Inventory', href: 'inventory/#/inventory/scan', perm: ['inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage'] },
  { app: 'inventory', label: 'Receive a delivery', what: 'Say what arrived and where it goes', short: 'delivery', ico: 'truck', where: 'Inventory', href: 'inventory/#/inventory/receive', perm: ['inventory.receive', 'inventory.manage'] },
  { app: 'finances', label: 'Open a competition', what: 'So people can add what they pay for on the trip', short: 'competition', ico: 'cart', where: 'Finances', href: 'finances/#/finances/trips?new=1', perm: ['finances.edit'] },
];

/** Names and addresses of the apps built from the shared code, for when the list above doesn't have them. */
const THIS_APP = {
  orders: { name: 'Orders', href: 'orders/' }, projects: { name: 'Workbench', href: 'projects/' }, inventory: { name: 'Inventory', href: 'inventory/' },
  finances: { name: 'Finances', href: 'finances/' }, sponsors: { name: 'Sponsors', href: 'sponsors/' }, events: { name: 'Events', href: 'events/' }, vault: { name: 'PLM Vault', href: 'vault/' },
  admin: { name: 'Admin', href: 'admin/' },
};

let state = null;

/** The number on Inbox and the bell (also set by the Inbox and Today pages when they load the list themselves). */
export function setInboxCount(n) {
  const v = Number(n) || 0;
  try { sessionStorage.setItem('onesolar:inbox-count', JSON.stringify({ n: v, at: Date.now() })); } catch {}
  document.querySelectorAll('[data-os-inbox-count]').forEach((b) => {
    b.textContent = v > 99 ? '99+' : String(v);
    b.hidden = !v;
  });
}
function cachedCount() {
  try {
    const c = JSON.parse(sessionStorage.getItem('onesolar:inbox-count'));
    return c && Date.now() - c.at < 60000 ? c.n : null;
  } catch { return null; }
}

const here = () => location.pathname + location.hash;
/** The place in the side menu this address is, by its name there; '' for an app's own page. */
const placeAt = (app, hash) => (app === 'inbox' ? (/^#\/deleted/.test(hash) ? 'Recently deleted' : 'Inbox')
  : app === 'projects' ? (isHome(hash, '#/projects') ? 'My work' : '') : { today: 'Today', people: 'People', help: 'Help' }[app] || '');

function row({ href, label, ico, current = false, count = '', countAttr = '', cls = '' }) {
  return `<a class="os-row${cls ? ` ${cls}` : ''}" href="${esc(href)}" title="${esc(label)}"${current ? ' aria-current="page"' : ''}>${ico === 'people' ? appIcon(ico) : icon(ico)}<span class="os-row-label">${esc(label)}</span>${
    countAttr ? `<span class="os-count" ${countAttr} hidden></span>` : count ? `<span class="os-count">${esc(count)}</span>` : ''}</a>`;
}

/** The headings someone folded, remembered in this browser. */
const FOLDED = 'onesolar:folded-groups';
const foldedGroups = () => { try { return JSON.parse(localStorage.getItem(FOLDED)) || []; } catch { return []; } };
function rememberFold(id, folded) {
  try { localStorage.setItem(FOLDED, JSON.stringify([...foldedGroups().filter((x) => x !== id), ...(folded ? [id] : [])])); } catch {}
}

/** The apps, as on the home screen: its headings, names and order. The app you're in is always there, and never folded away. */
async function appsHTML({ app, apps }) {
  apps = [...apps];
  // The app you're in is always listed (with its pages under it), even if the home screen hides its card.
  if (app && !apps.some((a) => a.id === app) && THIS_APP[app]) apps = [...apps, { id: app, section: 'apps', ...THIS_APP[app] }];
  const folded = foldedGroups();
  const appRow = (a) => {
    const external = /^https?:/i.test(a.href);
    const on = a.id === app;
    return `<div class="os-app${on ? ' open' : ''}" data-app-id="${esc(a.id)}">
      <a class="os-row" href="${esc(external ? a.href : appUrl(on && a.id === 'projects' ? 'projects/#/projects' : a.href))}"${external ? ' target="_blank" rel="noopener"' : ''}${on ? ' data-here' : ''} title="${esc(a.name)}">${appIcon(a)}<span class="os-row-label">${esc(a.name)}${external ? ' ↗' : ''}</span></a>
      ${on ? '<div class="os-subs" data-os-subs></div>' : ''}
    </div>`;
  };
  return (await groupApps(apps)).map((g) => `<details class="os-more" data-group="${esc(g.id)}"${!folded.includes(g.id) || g.apps.some((a) => a.id === app) ? ' open' : ''}><summary class="os-head" title="${esc(g.name)}">${esc(g.name)}</summary><nav aria-label="${esc(g.name)}">${g.apps.map(appRow).join('')}</nav></details>`).join('');
}

/** The sidebar's HTML: brand, search, places, the apps, help. */
function sidebarHTML({ app, apps, groups, member }) {
  const place = placeAt(app, location.hash), at = (label) => ({ label, current: label === place });
  const projects = apps.some((a) => a.id === 'projects');
  return `
    <a class="os-brand" href="${esc(appUrl(''))}" aria-label="one.solar: Today">
      <img class="brand-logo" data-auto-logo src="${esc(appUrl('shared/assets/solar-gators-logo.png'))}" alt="Solar Gators" width="800" height="237">
      <span class="brand-divider" aria-hidden="true"></span>
      <span class="os-brand-name">one<span class="brand-accent">.solar</span></span>
    </a>
    <button type="button" class="os-collapse" data-os-collapse aria-label="Collapse the sidebar" title="Collapse the sidebar ( [ )">${icon('collapse', 16)}</button>
    <button type="button" class="os-search" data-os-search>${icon('search', 15)}<span>Search</span><kbd>${esc(PALETTE_KEY)}</kbd></button>
    <nav class="os-places" aria-label="one.solar">
      ${member ? row({ href: appUrl('inbox/'), ...at('Inbox'), ico: 'inbox', countAttr: 'data-os-inbox-count' }) : ''}
      ${row({ href: appUrl(''), ...at('Today'), ico: 'today' })}
      ${member && projects ? row({ href: appUrl('projects/#/projects'), ...at('My work'), ico: 'mywork' }) : ''}
      ${member ? row({ href: appUrl('people/'), ...at('People'), ico: 'people' }) : ''}
    </nav>
    <div class="os-apps" data-os-apps>${groups}</div>
    <nav class="os-foot" aria-label="Help">
      ${member ? row({ href: appUrl('inbox/#/deleted'), ...at('Recently deleted'), ico: 'trash' }) : ''}
      ${row({ href: appUrl('help/'), ...at('Help'), ico: 'help' })}
    </nav>
    <div class="os-me" data-os-me></div>`;
}

/** The Create menu: the app you're in first, then the rest. */
function createItems(app, can) {
  const ok = CREATE.filter((c) => !c.perm || c.perm.some((p) => can(p)));
  return [...ok.filter((c) => c.app === app), ...ok.filter((c) => c.app !== app)];
}
const createRow = (ico, label, what, where = '') => `<span class="os-create-ico">${icon(ico, 17)}</span><span class="os-create-text"><span class="os-create-label">${esc(label)}</span>${where ? `<span class="os-create-where">${esc(where)}</span>` : ''}${what ? `<span class="os-create-what">${esc(what)}</span>` : ''}</span>`;
/** One list for every app. With "+ New" it has two pages: this app's own, and "Something in another app" (showMain says which rows show). */
function createMenuHTML(items, app) {
  const others = items.filter((c) => c.app !== app).map((c) => c.short).filter(Boolean).join(', ');
  return `<div class="os-create-pop" role="menu" aria-label="Create" hidden>
    <p class="os-create-note" data-os-create-note hidden></p>
    <p class="os-create-head" data-os-create-head hidden></p>
    <button type="button" role="menuitem" data-os-create-back hidden><span class="os-create-ico is-back">${icon('arrow', 16)}</span><span class="os-create-label"></span></button>
    <button type="button" role="menuitem" class="os-create-main" data-os-create-main hidden></button>
    ${items.map((c) => `<a role="menuitem" href="${esc(appUrl(c.href))}"${c.app === app ? ' data-os-own' : ''}>${createRow(c.ico, c.label, c.what, c.where)}</a>`).join('')}
    <div class="os-create-sep" role="separator"></div>
    ${others ? `<button type="button" role="menuitem" data-os-create-others hidden>${createRow('apps', 'Something in another app', others[0].toUpperCase() + others.slice(1))}<span class="os-create-go">${icon('arrow', 16)}</span></button>` : ''}
    <button type="button" role="menuitem" class="os-create-report" data-os-report><span class="os-create-ico">${icon('bug', 17)}</span><span class="os-create-label">Report a problem</span></button>
  </div>`;
}

/**
 * The orange button in the top bar, as this page's own: setMainAction({ label: 'New item', act: () => … }) (or href).
 * One click does it; the arrow beside it opens the list with everything else. setMainAction() is the plain "+ Create", in white.
 *   without: ['projects/#/projects?create=1']   entries of the list the button already covers, or that can't be used here
 * An app with several things to make (Events, Inventory) has "+ New" instead, which opens the list; what this page does itself
 * (`without` names one of the app's own) is then pressed from there. A page with something else to do keeps its button.
 *   also: [{ label: 'New topic', act: () => … }]   more this page makes, in the list under the button's own
 *   alone: true                                  the only thing to do here: no plus, and no list beside it (a phone's + still has it)
 *   plain: true                                  it makes nothing new: no plus
 *   report: true                                 this page's button is "Report a problem", in white: it isn't a next step (Help)
 *   note: "You can't add items here."           a line on top of the menu
 */
let main = null;
let showMain = () => {};
let showHere = () => {};   // the page you're on, in view in the sidebar's list (mountFrame)
export function setMainAction(action = null) {
  main = action?.report ? { ico: 'bug', act: () => document.querySelector('[data-os-report]')?.click(), ...action } : action;
  showMain();
}

/**
 * The breadcrumb in the top bar, after the app's name (Linear-style): "Orders / Requests / SG27-104".
 * The middle part is the app's menu entry for this page (the sidebar link marked active; one they don't have in their menu is
 * left out), a link unless it's the page they are on; the last part is the
 * record's ID or name: a page names it with data-crumb on any element (e.g. <h1 data-crumb="SG27-104">), otherwise a
 * page under that menu entry uses its heading. Called after every page draws (main.js).
 */
export function updateCrumbs() {
  const bar = document.querySelector('body.os-framed .topbar-inner');
  if (!bar) return;
  let box = bar.querySelector('.os-crumbs');
  if (!box) {
    box = document.createElement('nav');
    box.className = 'os-crumbs';
    box.setAttribute('aria-label', 'Breadcrumb');
    (bar.querySelector('a.brand-app') || bar.querySelector('.brand'))?.after(box);
  }
  const main = document.getElementById('app') || document.querySelector('main');   // (Solar Evals has its own page code)
  showHere();
  const link = document.querySelector('.os-subnav a.active, .os-subnav a[aria-current="page"]');
  const nameOf = (a) => [...a.childNodes].filter((n) => n.nodeType === 3 || n.classList?.contains('os-row-label')).map((n) => n.textContent).join('').trim();
  const entry = link && !/^home$/i.test(nameOf(link)) ? link : null, section = entry?.hidden ? null : entry;
  const mark = [...(main?.querySelectorAll('[data-crumb]') || [])].find((x) => !x.closest('.peek'));
  const named = mark?.dataset.crumb || '';
  // A page can say what it's inside (data-crumb-up / -href), instead of the menu entry: "Workbench / Battery / BATT-3".
  const inside = mark?.dataset.crumbUp !== undefined ? { name: mark.dataset.crumbUp, href: mark.dataset.crumbHref } : null;
  const heading = main?.querySelector('h1, .tb-t h2')?.textContent.trim() || '';
  const at = isHome(location.hash, appHome()) ? appHome() : location.hash.split('?')[0];
  const linkHash = entry ? (entry.getAttribute('href') || '').replace(/^.*#/, '#') : '';
  // A page under that entry, also when its address doesn't say so ("#/requests/SG-044"). The Queue is its two tabs.
  const deeper = linkHash && at !== linkHash && !(linkHash === '#/queue' && /^#\/(approvals|treasurer)$/.test(at));
  const last = named || (deeper && heading && heading !== nameOf(entry) ? heading : '');
  const sep = '<span class="os-crumb-sep" aria-hidden="true">/</span>';
  document.querySelectorAll('.os-subnav details').forEach((d) => { if (d.querySelector('a.active')) d.open = true; });
  box.innerHTML = [
    inside ? (inside.name ? `${sep}<a href="${esc(inside.href)}" data-up>${esc(inside.name)}</a>` : '') : section ? (last ? `${sep}<a href="${esc(section.getAttribute('href'))}">${esc(nameOf(section))}</a>` : `${sep}<span aria-current="page">${esc(nameOf(section))}</span>`) : '',
    last ? `${sep}<span aria-current="page" title="${esc(last)}" class="${/^[A-Z0-9]+-\d+$/i.test(named) ? 'os-crumb-id' : ''}">${esc(last.length > 60 ? `${last.slice(0, 57)}…` : last)}</span>` : '',
  ].join('');
}

export async function mountFrame({ app = '', nav = null, account = null, can = () => true, member = true, inboxCount = null, trips = null, mine = null, onReport = null } = {}) {
  setAccess({ can, member });   // Ctrl/⌘ + K also finds the settings this person may change
  if (state) return state.refresh?.();
  const apps = await listApps({ can }).catch(() => []);
  let groups = await appsHTML({ app, apps }).catch(() => '');
  document.body.classList.add('os-framed');
  try { localStorage.setItem('onesolar:framed', '1'); } catch {}
  window.osBootDone?.(true);

  // ---- sidebar ----
  const side = document.createElement('aside');
  side.className = 'os-side';
  side.id = 'os-side';
  side.setAttribute('aria-label', 'one.solar');
  side.innerHTML = sidebarHTML({ app, apps, groups, member });
  document.body.prepend(side);
  side.addEventListener('click', (e) => {   // folding a heading (not 'toggle': that also comes when a page opens one by itself)
    const box = e.target.closest('details[data-group] > summary')?.parentElement;
    if (box) rememberFold(box.dataset.group, box.open);
  });
  // The first Tab on a page: straight to the page, past the sidebar's links (a button: an address with # changes the page)
  const skip = document.createElement('button');
  skip.type = 'button';
  skip.className = 'btn os-skip';
  skip.textContent = 'Skip to the page';
  skip.onclick = () => {
    const page = document.querySelector('main');
    if (!page) return;
    if (!page.hasAttribute('tabindex')) page.tabIndex = -1;
    page.focus();
  };
  document.body.prepend(skip);
  syncLogo();   // the dark-mode logo when it's dark (and the team's own, if set)
  const scrim = document.createElement('div');
  scrim.className = 'os-scrim';
  scrim.hidden = true;
  document.body.append(scrim);

  // This app's own pages (the top bar's links until now) go under it in the sidebar; they keep their ids,
  // data-nav and counts, so the app's code that marks the current page and fills in counts still works.
  const subs = side.querySelector('[data-os-subs]');
  if (subs && nav) {
    nav.classList.add('os-subnav');
    nav.classList.remove('nav');
    subs.append(nav);
  }
  if (account) side.querySelector('[data-os-me]').append(account);

  // ---- top bar: the app's name, Create, the bell ----
  const bar = document.querySelector('.topbar-inner');
  if (bar) {
    linkAppName();   // "Sponsors" at the top left goes to Sponsors' first page
    const tools = document.createElement('div');
    tools.className = 'os-tools';
    const items = member ? createItems(app, can) : [];
    tools.innerHTML = `
      <button type="button" class="os-menu" aria-controls="os-side" aria-expanded="false" aria-label="Open the menu">${icon('menu', 18)}</button>
      ${items.length ? `<div class="os-create"><button type="button" class="btn btn-primary btn-sm os-create-btn" aria-haspopup="true" aria-expanded="false">${icon('plus', 14)}<span>Create</span>${icon('down', 14)}</button><button type="button" class="btn btn-primary btn-sm os-create-more" aria-haspopup="true" aria-expanded="false" aria-label="Create something else" title="Create something else" hidden>${icon('down', 14)}</button>${createMenuHTML(items, app)}</div>` : ''}
      <button type="button" class="os-find" data-os-find aria-label="Search" title="Search">${icon('search', 18)}</button>
      ${member ? `<a class="os-bell" href="${esc(appUrl('inbox/'))}" aria-label="Inbox" title="Inbox">${icon('bell', 16)}<span class="os-count" data-os-inbox-count hidden></span></a>` : ''}`;
    bar.append(tools);
    updateCrumbs();
    bar.querySelector('.os-menu').onclick = () => setDrawer(!document.body.classList.contains('os-side-open'));
  }

  // ---- phones: the bottom tab bar ----
  const tabs = document.createElement('nav');
  tabs.className = 'os-tabs';
  tabs.setAttribute('aria-label', 'one.solar');
  const tab = (href, label, ico, on, extra = '') => `<a href="${esc(href)}"${on ? ' aria-current="page"' : ''}>${icon(ico, 20)}<span>${esc(label)}</span>${extra}</a>`;
  tabs.innerHTML = `
    ${tab(appUrl(''), 'Today', 'today', app === 'today')}
    ${member ? tab(appUrl('inbox/'), 'Inbox', 'inbox', app === 'inbox', '<span class="os-count" data-os-inbox-count hidden></span>') : ''}
    ${member ? `<button type="button" class="os-tab-create" aria-label="Create">${icon('plus', 22)}<span>Create</span></button>` : ''}
    <button type="button" class="os-tab-apps" aria-controls="os-side" aria-expanded="false">${icon('apps', 20)}<span>Apps</span></button>
    ${tab(appUrl('account/'), 'Me', 'me', app === 'account')}`;
  document.body.append(tabs);

  // ---- behaviour ----
  let drawerFrom = null;   // the button that opened it: the keyboard goes back there
  function setDrawer(open) {
    if (open) drawerFrom = document.activeElement;
    else if (side.contains(document.activeElement) && document.body.classList.contains('os-side-open')) drawerFrom?.focus();
    document.body.classList.toggle('os-side-open', open);
    scrim.hidden = !open;
    document.querySelectorAll('[aria-controls="os-side"]').forEach((b) => b.setAttribute('aria-expanded', String(open)));
    if (open) side.querySelector('a, button')?.focus();
  }
  const createBox = document.querySelector('.os-create');
  const mainBtn = createBox?.querySelector('.os-create-btn');
  const moreBtn = createBox?.querySelector('.os-create-more');
  const menuItems = () => [...createBox.querySelectorAll('[role="menuitem"]')].filter((n) => n.offsetParent);
  const opener = () => (moreBtn.hidden ? mainBtn : moreBtn);
  const part = (name) => createBox.querySelector(`[data-os-${name}]`);
  let others = false;   // "+ New", turned to "Something in another app"
  let isNew = false;
  let said = null;   // what the button said last
  /** Which rows of the list show. */
  const drawList = () => {
    const covered = (a) => !!main?.without?.some((h) => appUrl(h) === a.href);
    createBox.querySelectorAll('.os-create-pop a').forEach((a) => {
      const own = a.hasAttribute('data-os-own');
      a.hidden = isNew ? own === others : covered(a);
      a.querySelector('.os-create-where').hidden = isNew && own;
    });
    part('create-head').hidden = !isNew || others;
    part('create-back').hidden = !isNew || !others;
    part('create-others')?.toggleAttribute('hidden', !isNew || others);
  };
  const turn = (to) => {
    others = to;
    drawList();
    (to ? menuItems()[1] : part('create-others')).focus();   // the first thing there, not the way back
  };
  const setCreate = (open) => {
    if (!createBox) return;
    others = false;
    drawList();
    createBox.querySelector('.os-create-pop').hidden = !open;
    opener().setAttribute('aria-expanded', String(open));
    if (open) menuItems()[0]?.focus();
  };
  const toggleCreate = (e) => (e.stopPropagation(), setCreate(createBox.querySelector('.os-create-pop').hidden));
  const doMain = () => (setCreate(false), main.act ? main.act() : location.assign(appUrl(main.href)));
  mainBtn?.addEventListener('click', (e) => (main?.label && !isNew ? doMain() : toggleCreate(e)));
  moreBtn?.addEventListener('click', toggleCreate);
  createBox?.querySelector('[data-os-create-main]').addEventListener('click', doMain);
  createBox?.querySelector('[data-os-create-others]')?.addEventListener('click', () => turn(true));
  createBox?.querySelector('[data-os-create-back]').addEventListener('click', () => turn(false));
  // What this page does itself is done here (a dialog, say); with Ctrl or the middle button the row is a link like any other.
  createBox?.querySelector('.os-create-pop').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-os-own]');
    if (!a || !isNew || !main?.act || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !main.without?.some((h) => appUrl(h) === a.href)) return;
    e.preventDefault();
    doMain();
  });
  // A competition is on (172): what people buy there themselves, last in the list. Nothing at all the rest of the year.
  const drawTrip = (list) => {
    createBox.querySelector('[data-os-trip]')?.remove();
    if (list.length) createBox.querySelector('.os-create-sep').insertAdjacentHTML('beforebegin', `<a role="menuitem" href="${esc(appUrl('orders/#/bought'))}" data-os-trip>${createRow('camera', 'I bought something', `Yourself, at ${list.length === 1 ? list[0].name : 'a competition'}`, 'Orders')}</a>`);
    drawList();
  };
  if (createBox && member && trips) {
    drawTrip(tripsNow());
    keepTrips(trips).then(drawTrip);
  }
  showMain = () => {
    if (!createBox) return;
    const mine = [...createBox.querySelectorAll('a[data-os-own]')];
    isNew = mine.length > 1 && (!main?.label || mine.some((a) => main.without?.some((h) => appUrl(h) === a.href)));
    const own = !!main?.label && !isNew;
    // The page drew itself again (saved something, came back online): a list that says the same stays open.
    const says = isNew ? 'new' : JSON.stringify([main?.label, main?.where, main?.note, main?.without, main?.also?.map((x) => x.label)]);
    if (says === said) return;
    said = says;
    setCreate(false);
    createBox.classList.toggle('is-new', isNew);
    createBox.classList.toggle('is-split', own);
    createBox.classList.toggle('is-alone', own && !!main.alone);
    createBox.classList.toggle('is-plain', own && !!(main.alone || main.plain));
    createBox.classList.toggle('is-quiet', own && !!main.report);   // (its last row goes: the button says it already)
    moreBtn.hidden = !own || !!main.alone;
    mainBtn.querySelector('span').textContent = own ? main.label : isNew ? 'New' : 'Create';
    for (const k of ['aria-haspopup', 'aria-expanded']) own ? mainBtn.removeAttribute(k) : mainBtn.setAttribute(k, k === 'aria-expanded' ? 'false' : 'true');
    const first = createBox.querySelector('[data-os-create-main]');   // phones: the + opens the menu, and this comes first
    first.hidden = !own;
    first.innerHTML = own ? createRow(main.ico || (main.plain ? 'check' : 'plus'), main.label, main.where || '') : '';
    createBox.querySelectorAll('[data-os-also]').forEach((n) => n.remove());
    if (!isNew) for (const [n, x] of (main?.also || []).entries()) {
      const row = Object.assign(document.createElement('button'), { type: 'button', innerHTML: createRow('plus', x.label, main.where || ''), onclick: () => (setCreate(false), main.also[n].act()) });
      row.setAttribute('role', 'menuitem');
      row.dataset.osAlso = '';
      (createBox.querySelector('[data-os-also]:last-of-type') || first).after(row);
    }
    const note = createBox.querySelector('[data-os-create-note]');
    note.hidden = !main?.note;
    note.textContent = main?.note || '';
    const here = `In ${document.querySelector('.topbar .brand-app')?.textContent.trim() || THIS_APP[app]?.name || 'this app'}`;
    part('create-head').textContent = here;
    part('create-back').querySelector('.os-create-label').textContent = here;
  };
  showMain();
  tabs.querySelector('.os-tab-create')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setCreate(createBox?.querySelector('.os-create-pop').hidden ?? false);
  });
  tabs.querySelector('.os-tab-apps').onclick = () => setDrawer(!document.body.classList.contains('os-side-open'));
  scrim.onclick = () => setDrawer(false);
  document.querySelector('[data-os-find]')?.addEventListener('click', () => openPalette());
  side.querySelector('[data-os-search]').onclick = () => (setDrawer(false), openPalette());
  document.querySelector('[data-os-report]')?.addEventListener('click', async () => {
    setCreate(false);
    if (onReport) return onReport();
    const { openReportDialog } = await import('./error-reporter.js');
    openReportDialog();
  });
  document.addEventListener('click', (e) => {
    if (createBox && !e.composedPath().includes(createBox) && !e.target.closest?.('.os-tab-create')) setCreate(false);
    if (e.target.closest?.('.os-side a[href]') && !e.target.closest('summary')) setDrawer(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (createBox && !createBox.querySelector('.os-create-pop').hidden) (setCreate(false), opener().focus());
    if (document.body.classList.contains('os-side-open')) setDrawer(false);
  });
  // Arrow keys move through the Create menu.
  createBox?.querySelector('.os-create-pop').addEventListener('keydown', (e) => {
    const items = menuItems();
    const i = items.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    items[(i + step + items.length) % items.length]?.focus();
  });
  const markCurrent = () => {
    const place = placeAt(app, location.hash);
    side.querySelectorAll('.os-places > a, .os-foot > a').forEach((a) => (a.title === place ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    myGroups?.light();
  };
  addEventListener('hashchange', () => (setCreate(false), setDrawer(false), markCurrent()));

  // ---- your own groups, under My work: what this browser remembers at once; asked again now and then ----
  const myWork = side.querySelector('.os-places > a[title="My work"]');
  const myGroups = mine?.uid && myWork ? placeGroups(side, { after: myWork, inWorkbench: app === 'projects', onGo: () => setDrawer(false) }) : null;
  if (myGroups) followGroups({ ...mine, inWorkbench: app === 'projects', set: myGroups.set });

  // ---- laptops: collapse the sidebar to a strip of icons (remembered on this device; "[" toggles it) ----
  const MINI = 'onesolar:side-mini';
  const setMini = (on) => {
    document.body.classList.toggle('os-side-mini', on);
    const b = side.querySelector('[data-os-collapse]');
    b.setAttribute('aria-label', on ? 'Expand the sidebar' : 'Collapse the sidebar');
    b.title = `${on ? 'Expand' : 'Collapse'} the sidebar ( [ )`;
    b.setAttribute('aria-expanded', String(!on));
    try { on ? localStorage.setItem(MINI, '1') : localStorage.removeItem(MINI); } catch {}
  };
  try { if (localStorage.getItem(MINI) === '1') setMini(true); } catch {}
  side.querySelector('[data-os-collapse]').onclick = () => setMini(!document.body.classList.contains('os-side-mini'));
  document.addEventListener('keydown', (e) => {
    if (e.key !== '[' || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    setMini(!document.body.classList.contains('os-side-mini'));
  });

  // ---- the list of apps scrolls by itself: it stays where it was on the next page, with the app you're in in view ----
  const list = side.querySelector('[data-os-apps]'), PLACE = 'onesolar:side-place';
  const yOf = (el) => el.getBoundingClientRect().top - list.getBoundingClientRect().top;
  const bring = (el) => {   // only as far as needed, and not at all when it's in view
    if (!el || !el.offsetParent) return;
    const y = yOf(el), over = y + el.offsetHeight + 8 - list.clientHeight;
    if (y < 8) list.scrollTop += y - 8;
    else if (over > 0) list.scrollTop += Math.min(over, y - 8);
  };
  const openApp = () => list.querySelector('.os-app.open');
  const hereLink = () => list.querySelector('.os-subnav a.active, .os-subnav a[aria-current="page"]');
  let pressed = null, shown = null;
  list.addEventListener('click', (e) => {
    const r = e.target.closest('.os-app > .os-row');
    pressed = r && !e.ctrlKey && !e.metaKey && !e.shiftKey ? { app: r.parentElement.dataset.appId, y: yOf(r) } : null;
  });
  addEventListener('hashchange', () => (pressed = null));
  addEventListener('pageshow', () => (pressed = null));
  addEventListener('pagehide', () => { try { sessionStorage.setItem(PLACE, JSON.stringify({ top: list.scrollTop, ...pressed })); } catch {} });
  try {
    const was = JSON.parse(sessionStorage.getItem(PLACE));
    if (was) list.scrollTop = was.top;
    // The app just pressed stays under the pointer, also when the pages of the one before it are no longer above it
    if (was?.app && was.app === app && openApp()) list.scrollTop += yOf(openApp()) - was.y;
  } catch {}
  showHere = () => {   // when the page changed, not each time it draws: whoever scrolled the list keeps their place
    const link = hereLink();
    if (link && link !== shown) bring(shown = link);
  };
  const showApp = () => { bring(openApp()); bring(hereLink()); };
  new ResizeObserver(showApp).observe(list);   // now, and when the window gets lower

  // ---- the Inbox number ----
  const cached = cachedCount();
  if (cached !== null) setInboxCount(cached);
  if (member && inboxCount) inboxCount().then((n) => n != null && setInboxCount(n)).catch(() => {});

  // The home screen draws again after a change to its cards or favorites: the sidebar follows (other pages: on their next load)
  const refresh = async () => {
    if (subs) return;
    const now = await appsHTML({ app, apps: await listApps({ can }) }).catch(() => groups);
    if (now !== groups) side.querySelector('[data-os-apps]').innerHTML = groups = now;
  };
  state = { side, setDrawer, refresh };
  return state;
}

export { here };
