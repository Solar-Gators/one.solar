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
 *   });
 *
 * Sidebar (Linear-style): search (Ctrl/⌘ + K), Inbox, Today, My work, the apps you can open under the home screen's
 * own headings and in its order (the one you're in shows its own pages under it; a heading folds), Help, and you. The page's top bar keeps the app's name, one "+ Create" menu (the
 * same everywhere, the app you're in first; a page can make it its own button, setMainAction) and the Inbox bell. Phones: Today, Inbox, Create, Apps (the sidebar as a
 * drawer) and Me along the bottom.
 *
 * The app list is the one the home screen saves (app-switcher.js listApps), so admins' names and order carry over.
 * Styles are in shared/onesolar.css ("Frame").
 */
import { appUrl } from './onesolar.js';
import { openPalette, setAccess, PALETTE_KEY } from './command-palette.js';
import { listApps, groupApps } from './app-switcher.js';
import { syncLogo } from './account-menu.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Line icons (24×24, stroked), one per app and place. */
export const ICONS = {
  inbox: 'M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z',
  today: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z',
  mywork: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM8 12l3 3l5-6',
  people: 'M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5c1.8.8 3 2.6 3 4.5',
  orders: 'M4 8l8-4l8 4v8l-8 4l-8-4zM4 8l8 4l8-4M12 12v8',
  projects: 'M12 4l8 4l-8 4l-8-4zM4 12l8 4l8-4M4 16l8 4l8-4',
  inventory: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  finances: 'M12 3v18M16 7h-6a2.5 2.5 0 0 0 0 5h4a2.5 2.5 0 0 1 0 5H8',
  sponsors: 'M12 4l2.5 5l5.5.8l-4 3.9l1 5.5l-5-2.6l-5 2.6l1-5.5l-4-3.9l5.5-.8z',
  events: 'M5 6h14v14H5zM5 10h14M9 4v4M15 4v4',
  vault: 'M3 6h6l2 2h10v11H3zM3 11h18',
  evals: 'M8 4h8v3H8zM6 5.5H5V21h14V5.5h-1M9 12h6M9 16h4',
  sgaa: 'M3 9l9-4l9 4l-9 4zM7 11v4c2 2 8 2 10 0v-4',
  gatorwire: 'M4 7h6v10H4zM14 7h6v10h-6zM10 12h4',
  scope: 'M4 6h16M4 12h16M4 18h16M8 4v4M16 10v4M11 16v4',
  help: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 17h.01',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  admin: 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4',
  plus: 'M12 5v14M5 12h14',
  down: 'M6 9l6 6l6-6',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0',
  apps: 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z',
  me: 'M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  menu: 'M4 7h16M4 12h16M4 17h16',
  collapse: 'M4 4h16v16H4zM9 4v16M15 10l-2 2l2 2',
};
export const icon = (name, size = 16) =>
  `<svg class="os-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name] || ICONS.link}"></path></svg>`;

/**
 * Everything "+ Create" can make, from every app. `perm`: any of these permissions (omitted: every team member).
 * The app you're in goes first.
 */
export const CREATE = [
  { app: 'orders', label: 'Purchase request', where: 'Orders', href: 'orders/#/new' },
  { app: 'projects', label: 'Work item', where: 'Workbench', href: 'projects/#/projects?create=1', perm: ['projects.view', 'projects.create', 'projects.manage'] },
  { app: 'events', label: 'Event', where: 'Events', href: 'events/#/events/new', perm: ['events.create'] },
  { app: 'events', label: '"Find a time" poll', where: 'Events', href: 'events/#/events/poll/new', perm: ['events.create'] },
  { app: 'events', label: 'Shift schedule', where: 'Events', href: 'events/#/events/schedule/new', perm: ['events.create'] },
  { app: 'inventory', label: 'Inventory part', where: 'Inventory', href: 'inventory/#/inventory/items/new', perm: ['inventory.manage'] },
  { app: 'inventory', label: 'Scan a label', where: 'Inventory', href: 'inventory/#/inventory/scan', perm: ['inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage'] },
  { app: 'inventory', label: 'Receive a delivery', where: 'Inventory', href: 'inventory/#/inventory/receive', perm: ['inventory.receive', 'inventory.manage'] },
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
const isCurrent = (href) => {
  const u = new URL(appUrl(href));
  return u.pathname === location.pathname && (u.hash || '') === (location.hash || '');
};

function row({ href, label, ico, current = false, count = '', countAttr = '', cls = '' }) {
  return `<a class="os-row${cls ? ` ${cls}` : ''}" href="${esc(href)}" title="${esc(label)}"${current ? ' aria-current="page"' : ''}>${icon(ico)}<span class="os-row-label">${esc(label)}</span>${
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
      <a class="os-row" href="${esc(external ? a.href : appUrl(on && a.id === 'projects' ? 'projects/#/projects' : a.href))}"${external ? ' target="_blank" rel="noopener"' : ''}${on ? ' data-here' : ''} title="${esc(a.name)}">${icon(ICONS[a.id] ? a.id : 'link')}<span class="os-row-label">${esc(a.name)}${external ? ' ↗' : ''}</span></a>
      ${on ? '<div class="os-subs" data-os-subs></div>' : ''}
    </div>`;
  };
  return (await groupApps(apps)).map((g) => `<details class="os-more" data-group="${esc(g.id)}"${!folded.includes(g.id) || g.apps.some((a) => a.id === app) ? ' open' : ''}><summary class="os-head" title="${esc(g.name)}">${esc(g.name)}</summary><nav aria-label="${esc(g.name)}">${g.apps.map(appRow).join('')}</nav></details>`).join('');
}

/** The sidebar's HTML: brand, search, places, the apps, help. */
function sidebarHTML({ app, apps, groups, member }) {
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
      ${member ? row({ href: appUrl('inbox/'), label: 'Inbox', ico: 'inbox', current: app === 'inbox' && !/^#\/deleted/.test(location.hash || ''), countAttr: 'data-os-inbox-count' }) : ''}
      ${row({ href: appUrl(''), label: 'Today', ico: 'today', current: app === 'today' })}
      ${member && projects ? row({ href: appUrl('projects/#/projects'), label: 'My work', ico: 'mywork', current: app === 'projects' && /^#\/projects\/?$/.test(location.hash || '') }) : ''}
      ${member ? row({ href: appUrl('people/'), label: 'People', ico: 'people', current: app === 'people' }) : ''}
    </nav>
    <div class="os-apps" data-os-apps>${groups}</div>
    <div class="os-grow"></div>
    <nav class="os-foot" aria-label="Help">
      ${member ? row({ href: appUrl('inbox/#/deleted'), label: 'Recently deleted', ico: 'trash', current: app === 'inbox' && /^#\/deleted/.test(location.hash || '') }) : ''}
      ${row({ href: appUrl('help/'), label: 'Help', ico: 'help', current: app === 'help' })}
    </nav>
    <div class="os-me" data-os-me></div>`;
}

/** The Create menu: the app you're in first, then the rest. */
function createItems(app, can) {
  const ok = CREATE.filter((c) => !c.perm || c.perm.some((p) => can(p)));
  return [...ok.filter((c) => c.app === app), ...ok.filter((c) => c.app !== app)];
}
function createMenuHTML(items) {
  return `<div class="os-create-pop" role="menu" aria-label="Create" hidden>
    <p class="os-create-note" data-os-create-note hidden></p>
    <button type="button" role="menuitem" class="os-create-main" data-os-create-main hidden></button>
    ${items.map((c) => `<a role="menuitem" href="${esc(appUrl(c.href))}"><span class="os-create-label">${esc(c.label)}</span><span class="os-create-where">${esc(c.where)}</span></a>`).join('')}
    <div class="os-create-sep" role="separator"></div>
    <button type="button" role="menuitem" data-os-report><span class="os-create-label">Report a problem</span><span class="os-create-where">one.solar</span></button>
  </div>`;
}

/**
 * The orange button in the top bar, as this page's own: setMainAction({ label: 'New item', act: () => … }) (or href).
 * One click does it; the arrow beside it opens the menu with everything else. setMainAction() is the plain "+ Create".
 *   without: ['projects/#/projects?create=1']   menu entries the button already covers, or that can't be used here
 *   note: "You can't add items here."           a line on top of the menu
 */
let main = null;
let showMain = () => {};
export function setMainAction(action = null) {
  main = action;
  showMain();
}

/**
 * The breadcrumb in the top bar, after the app's name (Linear-style): "Orders / Requests / SG27-104".
 * The middle part is the app's menu entry for this page (the sidebar link marked active); the last part is the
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
  const main = document.getElementById('app');
  const link = document.querySelector('.os-subnav a.active, .os-subnav a[aria-current="page"]');
  const nameOf = (a) => [...a.childNodes].filter((n) => n.nodeType === 3 || n.classList?.contains('os-row-label')).map((n) => n.textContent).join('').trim();
  const section = link && !/^home$/i.test(nameOf(link)) ? link : null;
  const mark = [...(main?.querySelectorAll('[data-crumb]') || [])].find((x) => !x.closest('.peek'));
  const named = mark?.dataset.crumb || '';
  // A page can say what it's inside (data-crumb-up / -href), instead of the menu entry: "Workbench / Battery / BATT-3".
  const inside = mark?.dataset.crumbUp !== undefined ? { name: mark.dataset.crumbUp, href: mark.dataset.crumbHref } : null;
  const heading = main?.querySelector('h1')?.textContent.trim() || '';
  const linkHash = section ? (section.getAttribute('href') || '').replace(/^.*#/, '#') : '';
  const deeper = section && linkHash && location.hash !== linkHash && location.hash.startsWith(linkHash.replace(/\/$/, '') + '/');
  const last = named || (deeper && heading && heading !== nameOf(section) ? heading : '');
  const sep = '<span class="os-crumb-sep" aria-hidden="true">/</span>';
  document.querySelectorAll('.os-subnav details').forEach((d) => { if (d.querySelector('a.active')) d.open = true; });
  box.innerHTML = [
    inside ? (inside.name ? `${sep}<a href="${esc(inside.href)}" data-up>${esc(inside.name)}</a>` : '') : section ? (last ? `${sep}<a href="${esc(section.getAttribute('href'))}">${esc(nameOf(section))}</a>` : `${sep}<span aria-current="page">${esc(nameOf(section))}</span>`) : '',
    last ? `${sep}<span aria-current="page" class="${/^[A-Z0-9]+-\d+$/i.test(named) ? 'os-crumb-id' : ''}">${esc(last.length > 60 ? `${last.slice(0, 57)}…` : last)}</span>` : '',
  ].join('');
}

export async function mountFrame({ app = '', nav = null, account = null, can = () => true, member = true, inboxCount = null, onReport = null } = {}) {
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
    // "Workbench" at the top left goes to its front page (it's inside the logo's link, which goes to Today: so it moves out of it)
    const name = bar.querySelector('.brand > .brand-app');
    if (name && app === 'projects') {
      const a = Object.assign(document.createElement('a'), { className: 'brand-app', href: appUrl('projects/#/projects'), textContent: name.textContent, title: 'Workbench\'s front page' });
      name.closest('.brand').after(a);
      name.remove();
    }
    const tools = document.createElement('div');
    tools.className = 'os-tools';
    const items = member ? createItems(app, can) : [];
    tools.innerHTML = `
      <button type="button" class="os-menu" aria-controls="os-side" aria-expanded="false" aria-label="Open the menu">${icon('menu', 18)}</button>
      ${items.length ? `<div class="os-create"><button type="button" class="btn btn-primary btn-sm os-create-btn" aria-haspopup="true" aria-expanded="false">${icon('plus', 14)}<span>Create</span></button><button type="button" class="btn btn-primary btn-sm os-create-more" aria-haspopup="true" aria-expanded="false" aria-label="Create something else" title="Create something else" hidden>${icon('down', 14)}</button>${createMenuHTML(items)}</div>` : ''}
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
  const setCreate = (open) => {
    if (!createBox) return;
    createBox.querySelector('.os-create-pop').hidden = !open;
    opener().setAttribute('aria-expanded', String(open));
    if (open) menuItems()[0]?.focus();
  };
  const toggleCreate = (e) => (e.stopPropagation(), setCreate(createBox.querySelector('.os-create-pop').hidden));
  const doMain = () => (setCreate(false), main.act ? main.act() : location.assign(appUrl(main.href)));
  mainBtn?.addEventListener('click', (e) => (main?.label ? doMain() : toggleCreate(e)));
  moreBtn?.addEventListener('click', toggleCreate);
  createBox?.querySelector('[data-os-create-main]').addEventListener('click', doMain);
  showMain = () => {
    if (!createBox) return;
    const own = !!main?.label;
    setCreate(false);
    createBox.classList.toggle('is-split', own);
    moreBtn.hidden = !own;
    mainBtn.querySelector('span').textContent = own ? main.label : 'Create';
    for (const k of ['aria-haspopup', 'aria-expanded']) own ? mainBtn.removeAttribute(k) : mainBtn.setAttribute(k, k === 'aria-expanded' ? 'false' : 'true');
    const first = createBox.querySelector('[data-os-create-main]');   // phones: the + opens the menu, and this comes first
    first.hidden = !own;
    first.innerHTML = own ? `<span class="os-create-label">${esc(main.label)}</span><span class="os-create-where">${esc(main.where || '')}</span>` : '';
    const note = createBox.querySelector('[data-os-create-note]');
    note.hidden = !main?.note;
    note.textContent = main?.note || '';
    createBox.querySelectorAll('.os-create-pop a').forEach((a) => (a.hidden = !!main?.without?.some((h) => appUrl(h) === a.href)));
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
    side.querySelectorAll('.os-places a, .os-foot > a').forEach((a) => a.toggleAttribute('aria-current', isCurrent(a.getAttribute('href'))));
  };
  addEventListener('hashchange', () => (setCreate(false), setDrawer(false), markCurrent()));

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
