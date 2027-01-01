/** App bootstrap: connect to Supabase, load settings + the signed-in user, start the router. */
import { isConfigured, supabase } from './supabase.js';
import { api, setNotificationsOn } from './api.js';
import { auth } from './auth.js';
import { clearLinkErrorFromHash } from './emailLink.js';
import { startRouter, fetchAhead } from './router.js';
import { APP, APPS, homePath } from './appMode.js';
import { setLedgerSettings } from './ledger.js';
import { setGiftTypes } from './sponsorMeans.js';
import { setSeasonStart } from './financeMath.js';
import { useLimits } from '../../shared/limits.js';
import { mountAppSwitcher } from '../../shared/app-switcher.js';
import { mountFrame, updateCrumbs } from '../../shared/frame.js';
import { followMainAction } from '../../shared/main-action.js';
import { setAccess } from '../../shared/command-palette.js';
import { showWayBack } from './wayBack.js';
import { arriveAtSpot } from '../../shared/spot.js';
import { registerAppCommands } from './commands.js';
import { installShortcuts } from './shortcuts.js';


import { roleBadge } from '../../shared/account-menu.js';
import { startVersionCheck } from '../../shared/version-check.js';
import { SCHEMA_VERSION } from '../../shared/version.js';
import { MIGRATIONS } from './migrations.js';
import { startRichText } from '../../shared/rich-text.js';
import { startPageLogos } from './logoPages.js';
import { startErrorReporter, openReportDialog } from '../../shared/error-reporter.js';
import { rememberBrand, appUrl, isSafeNext, registerServiceWorker } from '../../shared/onesolar.js';
import { ask } from '../../shared/ask.js';
import { buyWords } from '../../shared/open-requests.js';
import { askAhead, dropAhead } from './ahead.js';
import { signedOutOnPurpose } from '../../shared/drafts.js';
import { maySignOut } from '../../shared/forget.js';
import { unsaved, unsavedKept, askLeave, releaseGuard } from './leaveGuard.js';
import { rejoinedFlag } from './access.js';
import { STATUS, STATUSES, EDITABLE_STATUSES, esc, setCurrentSeason, setAppearance, renderRichText, fitTables, adminSideNav, todayISO } from './ui.js';
import { loadError } from './tryAgain.js';


const app = document.getElementById('app');
mountAppSwitcher({ supabase }); // ⊞ next to the logo, and the Ctrl/⌘ + K palette (finds requests, parts, sponsors…)
installShortcuts({ skip: () => /^#\/projects(\/|$)/.test(location.hash) }); // C, /, J/K, Enter, ? (Projects has its own)

if (isConfigured) startErrorReporter(supabase, APP); // errors reach Admin → Diagnostics (046)

/** Shared config object handed to every view. Mutated in place on reload. */
const config = {};

async function reloadConfig() {
  useSettings(await api.getSettings()); // `form` is only readable once signed in
}

function useSettings(settings) {
  Object.assign(config, {
    teamName: 'Solar Gators',
    season: '',
    requestIdPrefix: 'SG',
    allowedEmailDomains: [],
    subsystems: [],
    priorities: [],
    defaultPriority: '',
    ...settings.general,
    ...settings.form,
    statuses: STATUSES,
    editableStatuses: EDITABLE_STATUSES,
    lists: settings.lists || {}, // Admin → Orders → Lists, layout & Excel
    appearance: settings.appearance || {}, // Admin → one.solar → Logo & accent, Banner & messages; Orders → Statuses & colors, Page intros
    layout: settings.layout || {}, // Admin → Request page
    exports: settings.exports || {}, // Admin → Orders → Lists, layout & Excel
    workflow: settings.workflow || {}, // Admin → Workflow (rules, budgets)
    notifications: settings.notifications || {}, // Admin → Notifications
    sponsors: settings.sponsors || {}, // Sponsors board: stages, kinds, income sheet
    limits: settings.limits || {}, // when a warning shows, changed in each app's settings (188)
    ledger: settings.ledger || {}, // Finances: purchasing steps, category notes (migration 025)
  });
  setLedgerSettings(config.ledger);
  setGiftTypes(config.sponsors.gifts);
  if (settings.limits) useLimits(settings.limits);
  setCurrentSeason(config.season);
  setSeasonStart(config.season, config.seasonStarted);
  setNotificationsOn(config.notifications.enabled);
  setAppearance(config.appearance, { defaultPriority: config.defaultPriority });
  if (auth.signedIn && !auth.isGuest && Number(config.schemaVersion) >= 170) startPageLogos(auth.user.id);
  applyBranding();
}

/**
 * Logo and accent color from Admin → one.solar → Logo & accent (also shown on the sign-in page).
 * Remembered for the other apps too (shared/onesolar.js, rememberBrand).
 */
function applyBranding() {
  const a = config.appearance || {};
  document.querySelector('.brand-logo').src = a.logo || (isDark() ? '../shared/assets/solar-gators-logo-dark.png' : '../shared/assets/solar-gators-logo.png');
  rememberBrand(a);
}

/** The browser tab says which page is open: "SG26-139 Table banner · Orders · one.solar". Called after every page. */
function nameTab() {
  const id = app.querySelector('[data-crumb]')?.dataset.crumb || '';
  // Every settings page is headed "Admin" or "Orders settings"; the one that's open is the one picked in its menu.
  const setting = app.querySelector('[data-admin-jump]')?.selectedOptions[0]?.textContent;
  const h1 = app.querySelector('h1')?.cloneNode(true);
  h1?.querySelectorAll('[aria-hidden="true"], .pm-type').forEach((mark) => mark.remove());   // "▾", the kind of work's icon
  const heading = (setting || h1?.textContent || '').replace(/\s+/g, ' ').trim();
  const page = (heading.includes(id) ? heading : `${id} ${heading}`).trim().slice(0, 80);
  document.title = [page !== APPS[APP].name && page, APPS[APP].name, 'one.solar'].filter(Boolean).join(' · ');
}

/** Announcement banner (Admin → one.solar → Banner & messages) — hidden after its end date. */
function updateAnnouncement() {
  const box = document.getElementById('announcement');
  const ann = config.appearance?.announcement;
  const today = todayISO();
  const show = auth.signedIn && ann?.text && (!ann.until || today <= ann.until);
  box.hidden = !show;
  box.className = show ? `announcement announcement-${['info', 'warning', 'success', 'error'].includes(ann.tone) ? ann.tone : 'info'}` : 'announcement';
  box.innerHTML = show ? `<div class="container">${renderRichText(ann.text)}</div>` : '';
}

/**
 * People who manage people: a line under the top bar when someone who was removed
 * (035) has signed up again. Checked once per page load; People has the details.
 */
let rejoined = null;
function showRejoinedNotice() {
  let box = document.getElementById('people-flag');
  const ok = auth.signedIn && auth.can('users.manage') && Number(config.schemaVersion) >= 35;
  if (!ok) return box?.remove();
  rejoined ||= Promise.all([askAhead('removed', api.listRemovedPeople), askAhead('people', api.listProfiles)])   // People draws the same two lists
    .then(([removed, people]) => people.filter((p) => rejoinedFlag(p, removed)))
    .catch(() => []);
  rejoined.then((list) => {
    box = document.getElementById('people-flag');
    if (!list.length || /^#\/people\?.*show=again/.test(location.hash)) return box?.remove();
    if (!box) {
      box = document.createElement('div');
      box.id = 'people-flag';
      box.className = 'announcement announcement-warning';
      box.setAttribute('role', 'status');
      document.getElementById('banner').after(box);
    }
    const names = list.map((p) => esc(p.full_name || p.email)).join(', ');
    box.innerHTML = `<div class="container">⚠ ${list.length === 1 ? 'Someone who was removed has' : `${list.length} people who were removed have`} signed up again: ${names}.
      <a href="${esc(appUrl('people/#/people?show=again'))}">Review in People</a></div>`;
  });
}

/** "Your AI" in the menu under your name, below My account: for whoever may connect one, like the card on My account. */
function yourAiLine() {
  const account = document.querySelector('#account-pop [data-nav="account"]');
  if (!account) return;
  let line = document.getElementById('menu-ai');
  if (!line) {
    line = Object.assign(document.createElement('a'), { id: 'menu-ai', href: appUrl('account/#/account/ai'), textContent: 'Your AI' });
    account.after(line);
  }
  line.hidden = !auth.signedIn || auth.isGuest || !(Number(config.schemaVersion) >= 130);
}

/** Show/hide nav links by permission and fill in the account menu. */
function updateChrome() {
  if (!auth.signedIn) setAccess(null); // nobody's settings are offered any more
  registerAppCommands(); // what the Ctrl/⌘ + K palette offers this person
  document.querySelectorAll('.topbar [data-perm]').forEach((node) => {
    node.hidden = !auth.signedIn || !node.dataset.perm.split(' ').some((p) => auth.can(p));
  });
  // 040: Guests (not accepted yet) only get the waiting page, so no Requests / New Request.
  const guest = auth.signedIn && auth.isGuest;
  document.querySelectorAll('[data-nav="requests"], [data-nav="new"]').forEach((node) => (node.hidden = guest));
  // Help (help/) is for every app: "Your first week", then the team's own instructions.
  document.getElementById('nav-help').hidden = !auth.signedIn;
  yourAiLine();
  updateAnnouncement();
  // Tell leads (only) when the live database is missing a migration.
  const banner = document.getElementById('banner');
  const version = Number(config.schemaVersion) || 1;
  const missing = MIGRATIONS.filter((file) => Number(file.slice(0, 3)) > version);
  banner.hidden = !(auth.signedIn && auth.can('settings.edit') && version < SCHEMA_VERSION);
  banner.innerHTML = banner.hidden
    ? ''
    : `<div class="container"><strong>Database update needed.</strong> In Supabase → SQL Editor, run
       ${missing.map((f) => `<code>supabase/migrations/${esc(f)}</code>`).join(', then ')} from the GitHub repo.
       Until then, new features may not save correctly.</div>`;
  showRejoinedNotice();

  const account = document.getElementById('account-btn');
  account.innerHTML = auth.signedIn
    ? `<span class="account-name" title="${esc(auth.displayName)}">${esc(auth.displayName)}</span>${roleBadge(auth.roleLabel)}`
    : '';
}

/** Admin: how many new errors / problem reports in the last 24 hours, on the Diagnostics tab (046). */
async function refreshDiagnosticsBadge() {
  if (APP !== 'admin' || !auth.signedIn || !auth.can('site.admin') || Number(config.schemaVersion) < 77) return;
  const badges = document.querySelectorAll('[data-diag-count]');
  if (!badges.length) return;
  const n = await api.countRecentDiagnostics().catch(() => 0);
  badges.forEach((b) => ((b.textContent = n), (b.hidden = !n)));
}

async function refreshNavCounts() {
  if (!auth.signedIn || auth.isGuest || APP !== 'orders') return; // the counts are on Orders' menu
  let total = 0;
  const set = (id, n) => {
    const badge = document.getElementById(id);
    badge.textContent = n;
    badge.hidden = !n;
    if (id !== 'count-menu') total += n;
  };
  try {
    // Queue: what's waiting on you: approvals for reviewers, ordering for the Treasurer.
    let buying = null;   // what is with the department already isn't waiting on the Treasurer
    const queue = [
      auth.can('request.review') || auth.can('request.order')
        ? (await api.countToApprove()) ?? (auth.can('request.review') ? await api.countByStatus(STATUS.SUBMITTED) : 0) : 0,
      auth.can('request.order') ? (buying = await api.toBuy()).buy : 0,
    ];
    set('count-queue', queue[0] + queue[1]);
    // The Queue page's own tabs say which side is waiting.
    for (const [key, n] of [['approvals', queue[0]], ['treasurer', queue[1]]]) {
      const badge = document.querySelector(`[data-tab-count="${key}"]`);
      if (badge) (badge.textContent = n), (badge.hidden = !n), (badge.title = key === 'treasurer' && buying ? buyWords(buying) : '');
    }
    set('count-requests', await api.countMyChangesRequested(auth.user.id)); // yours to fix
    set('count-menu', total); // the folded menu on phones shows the sum
  } catch {
    /* counts are a nice-to-have */
  }
}

/**
 * Phones and tablets: the Menu button opens the page links. Everywhere: your name
 * opens the account menu (My account, Help, Sign out). Picking something, tapping
 * elsewhere or Escape closes them.
 */
function setMenu(open) {
  document.body.classList.toggle('nav-open', open);
  document.getElementById('menu-btn')?.setAttribute('aria-expanded', String(open));
}
function setAccountMenu(open) {
  document.getElementById('account-pop').hidden = !open;
  document.getElementById('account-btn').setAttribute('aria-expanded', String(open));
}
/** Pop-up menus made with <details> (Events' "+ New" and its "⋯" menus): the top bar's stays put between pages. */
const closePops = (except = null) => document.querySelectorAll('details.new-menu[open], details.ev-more[open]').forEach((d) => d !== except && (d.open = false));
const closeMenus = () => (setMenu(false), setAccountMenu(false), closePops());
function bindMenu() {
  // Finances, Sponsors and Admin have no page links in the top bar, so no Menu button.
  document.getElementById('menu-btn')?.addEventListener('click', () => setMenu(!document.body.classList.contains('nav-open')));
  document.getElementById('account-btn').addEventListener('click', () => setAccountMenu(document.getElementById('account-pop').hidden));
  document.getElementById('menu-sign-out').addEventListener('click', () => (closeMenus(), signOut()));
  document.getElementById('menu-report')?.addEventListener('click', () => (closeMenus(), openReportDialog()));
  bindInstall();
  bindTheme();
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#menu-btn, #main-nav')) setMenu(false);
    if (!e.target.closest('.account-menu') || e.target.closest('#account-pop a')) setAccountMenu(false);
    // Tapping outside a pop-up menu, or picking something in it, closes it.
    const pop = e.target.closest('details.new-menu, details.ev-more');
    closePops(pop && !e.target.closest('a, button:not(summary)') ? pop : null);
  });
  window.addEventListener('hashchange', () => closePops());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenus());
}

/**
 * Light / dark mode (dark follows GatorWire's navy and UF orange). The account menu's
 * Appearance picks Auto (the device's setting), Light or Dark, remembered on this device.
 * index.html sets data-theme before the page draws; this keeps it in step after that.
 */
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
let pickedTheme = 'auto'; // when storage is blocked (some private windows), until reload
const themePref = () => {
  try {
    return localStorage.getItem('theme') || pickedTheme;
  } catch {
    return pickedTheme;
  }
};
const isDark = () => document.documentElement.dataset.theme === 'dark';
function applyTheme() {
  const pref = themePref();
  const dark = pref === 'dark' || (pref === 'auto' && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#14171b' : '#ffffff';
  document.querySelectorAll('[data-theme-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeSet === pref)));
  applyBranding();
}
function bindTheme() {
  darkQuery.addEventListener('change', () => themePref() === 'auto' && applyTheme());
  document.querySelectorAll('[data-theme-set]').forEach((b) =>
    b.addEventListener('click', () => {
      pickedTheme = b.dataset.themeSet;
      try {
        localStorage.setItem('theme', pickedTheme);
      } catch {
        /* storage blocked: pickedTheme holds it until reload */
      }
      applyTheme();
    })
  );
  applyTheme();
}

/**
 * The installable app (PWA). Chrome / Edge (Android, Windows, Mac) offer to install
 * it, so "Install the app" in the account menu opens their prompt. iPhones and iPads
 * have no prompt: the button explains Share → Add to Home Screen instead.
 */
function bindInstall() {
  registerServiceWorker(); // one install for all of one.solar (../manifest.webmanifest, ../sw.js)
  const btn = document.getElementById('menu-install');
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let prompt = null;
  if (installed) return;
  if (ios) btn.hidden = false;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e;
    btn.hidden = false;
  });
  addEventListener('appinstalled', () => (btn.hidden = true));
  btn.addEventListener('click', async () => {
    closeMenus();
    if (prompt) {
      prompt.prompt();
      if ((await prompt.userChoice).outcome === 'accepted') btn.hidden = true;
      prompt = null;
    } else {
      ask({ title: 'Install one.solar', text: 'To install it on an iPhone or iPad: open this site in Safari, tap Share (the square with the arrow), then "Add to Home Screen".', ok: 'Got it', cancel: '' });
    }
  });
}

/**
 * The one.solar frame (shared/frame.js): the sidebar with every app, this app's pages under it, Create and Inbox.
 * Mounted once someone is signed in; the sign-in page has none.
 */
let framed = false;
function frame() {
  if (framed || !auth.signedIn || APP === 'signin') return;
  framed = true;
  const member = !auth.isGuest;
  mountFrame({
    app: APP,
    nav: document.getElementById('main-nav'),
    account: document.querySelector('.topbar .account-menu'),
    can: (p) => auth.can(p),
    member,
    inboxCount: async () => (await api.myInbox()).length,
    trips: () => api.openTrips(),
    mine: { db: supabase, uid: auth.user?.id },
  });
}

/** "+ Create → Work item" from another app opens Workbench at #/projects?create=1: start the new item there. */
function createFromLink() {
  if (APP !== 'projects' || !auth.signedIn || !/[?&]create=1\b/.test(location.hash)) return;
  history.replaceState(history.state, '', location.pathname + location.hash.replace(/[?&]create=1\b/, ''));
  import('./views/projects/command.js').then((m) => m.newItem()).catch(() => {});
}

/** Workbench's orange button in the top bar: a new item here (a new Space on the list of Spaces). Other apps keep "+ Create". */
function mainButton() {
  if (APP === 'projects' && auth.signedIn && !auth.isGuest) import('./views/projects/command.js').then((m) => m.mainButton()).catch(() => {});
}

/** "Sign out": asks first if something isn't saved. */
async function signOut() {
  if (unsaved() && !(await askLeave())) return;
  if (!(await maySignOut())) return;
  releaseGuard();
  await auth.signOut();
}

/**
 * The sign-in ended by itself while something on this page isn't saved and couldn't be put back later: the page stays,
 * with a line saying what to do. `back`: the same person is signed in again (from another tab), so the line goes.
 */
let stayingFor = null;
function stayOnPage(uid) {
  stayingFor = uid;
  document.getElementById('signed-out-note')?.remove();
  if (!uid) return;
  document.getElementById('banner').insertAdjacentHTML('afterend', `<div id="signed-out-note" class="announcement announcement-warning" role="alert"><div class="container">
    Your sign-in expired. What you typed here isn't saved yet: <a href="${esc(appUrl('sign-in/'))}" target="_blank" rel="noopener">sign in again in another tab</a>, then come back here and save.</div></div>`);
}

async function main() {
  if (!isConfigured) {
    app.innerHTML = `
      <div class="auth-wrap"><div class="auth-card card">
        <h1>Almost there</h1>
        <p>This site isn't connected to a database yet. Add your Supabase project URL and anon key to
        <code>js/site-config.js</code> — see the README's <strong>Setup</strong> section.</p>
      </div></div>`;
    document.body.classList.add('signed-out');
    window.osBootDone?.(false);
    return;
  }

  // one.solar's home screen sends people here to sign in (?next=/one.solar/): go back there afterwards.
  const next = new URLSearchParams(location.search).get('next');
  if (next && isSafeNext(next)) {
    try { sessionStorage.setItem('sg-next', next); } catch {}
  }
  const goNext = () => {
    let to = null;
    try {
      to = sessionStorage.getItem('sg-next');
      sessionStorage.removeItem('sg-next');
    } catch {}
    if (to) location.href = to;
    return !!to;
  };

  // Signed in already: the page's own code can come while that is being checked.
  supabase.auth.getSession().then(({ data }) => data.session && fetchAhead(location.hash)).catch(() => {});
  try {
    let lastUser = null;
    const settings = await auth.init(async (event) => {
      if (event === 'SIGNED_IN' && goNext()) return;
      const expired = event === 'SIGNED_OUT' && !signedOutOnPurpose();
      if (expired && unsaved()) {
        if (!unsavedKept()) return stayOnPage(lastUser);
        releaseGuard();
      }
      if (auth.user) lastUser = auth.user.id;
      const back = stayingFor && auth.user?.id === stayingFor;
      if (auth.signedIn || !expired) stayOnPage(null);
      if (back && unsaved()) return;   // the page is as they left it
      await reloadConfig().catch(() => {});
      updateChrome();
      if (event === 'SIGNED_OUT' && !expired) location.hash = `#${homePath()}`;   // (expired: signing in comes back to this page)
      render();
    }, () => api.getSettings());
    lastUser = auth.user?.id || null;
    useSettings(settings);
  } catch (err) {
    app.innerHTML = loadError(err, 'one.solar');
    return;
  }
  if (auth.signedIn && !auth.recovering && goNext()) return; // already signed in (a reset link sets the password here first)

  // Remove ?code=… / ?error=… left by email links once Supabase has used them (emailLink.js read them already,
  // so the sign-in page can still say what went wrong), and an error left in the hash (#error=…).
  clearLinkErrorFromHash();
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);

  bindMenu();
  updateChrome();
  fitTables(app);
  adminSideNav(app);
  followMainAction(app);   // the page's main button goes in the top bar
  startRichText(); // long text boxes get a formatting toolbar (textarea data-rich)
  startVersionCheck(supabase); // "one.solar was updated. Reload." / "being updated" (shared/version-check.js)
  // Going to another page closes the menus. The same page drawn again, or for the first time, leaves one that was just opened.
  let drawn = '';
  const leaving = () => { const was = drawn; drawn = location.hash; if (was && was !== drawn) closeMenus(); };
  const render = startRouter({ config, reloadConfig }, { onRender: () => (nameTab(), showWayBack(), auth.signedIn && arriveAtSpot(app), leaving(), updateChrome(), dropAhead(), frame(), updateCrumbs(), mainButton(), createFromLink(), refreshNavCounts(), refreshDiagnosticsBadge()) });
}

main();
