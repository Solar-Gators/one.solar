/** App bootstrap: connect to Supabase, load settings + the signed-in user, start the router. */
import { isConfigured, supabase } from './supabase.js';
import { api, setNotificationsOn } from './api.js';
import { auth } from './auth.js';
import { clearLinkErrorFromHash } from './emailLink.js';
import { startRouter, fetchAhead } from './router.js';
import { APP, APPS, homePath } from './appMode.js';
import { setLedgerSettings } from './ledger.js';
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
import { startRichText } from '../../shared/rich-text.js';
import { startErrorReporter, openReportDialog } from '../../shared/error-reporter.js';
import { rememberBrand, appUrl, isSafeNext, registerServiceWorker } from '../../shared/onesolar.js';
import { ask } from '../../shared/ask.js';
import { signedOutOnPurpose } from '../../shared/drafts.js';
import { unsaved, unsavedKept, askLeave, releaseGuard } from './leaveGuard.js';
import { rejoinedFlag } from './access.js';
import { STATUS, STATUSES, EDITABLE_STATUSES, esc, errorBox, setCurrentSeason, setAppearance, renderRichText, fitTables, adminSideNav, todayISO } from './ui.js';


const app = document.getElementById('app');
mountAppSwitcher({ supabase }); // ⊞ next to the logo, and the Ctrl/⌘ + K palette (finds requests, parts, sponsors…)
installShortcuts({ skip: () => /^#\/projects(\/|$)/.test(location.hash) }); // C, /, J/K, Enter, ? (Projects has its own)

if (isConfigured) startErrorReporter(supabase, APP); // errors reach Admin → Diagnostics (046)

// Bump when adding a file to supabase/migrations/ (the migration sets general.schemaVersion).
const REQUIRED_SCHEMA_VERSION = 147;
const MIGRATIONS = { 2: '002_form_fields.sql', 3: '003_archive_and_import.sql', 4: '004_cost_adjustments.sql', 5: '005_editable_permissions.sql', 6: '006_seasons.sql', 7: '007_one_vendor_per_request.sql', 8: '008_roles_admin_history.sql', 9: '009_form_rules_layout_exports.sql', 10: '010_workflow_budgets_notifications.sql', 11: '011_notification_choices.sql', 12: '012_link_imported_requests.sql', 13: '013_history_drafts_ticket.sql', 14: '014_finances.sql', 15: '015_sponsors.sql', 16: '016_request_watchers.sql', 17: '017_attachments.sql', 18: '018_treasurer_ledger.sql', 19: '019_fix_wording_pickup.sql', 20: '020_ledger_category.sql', 21: '021_budget_categories.sql', 22: '022_paid_status.sql', 23: '023_rename_category_fix.sql', 24: '024_cancel_approved.sql', 25: '025_treasurer_tools.sql', 26: '026_sponsor_history.sql', 27: '027_sponsor_outreach.sql', 28: '028_solar_evals.sql', 29: '029_onesolar.sql', 30: '030_onesolar_wording.sql', 31: '031_eval_self_reviews.sql', 32: '032_eval_questions.sql', 33: '033_undo_received.sql', 34: '034_edit_approved_items.sql', 35: '035_people_admin_only.sql', 36: '036_eval_types.sql', 37: '037_eval_form_names.sql', 38: '038_eval_communication.sql', 39: '039_eval_more_forms.sql', 40: '040_guests.sql', 41: '041_migration_ledger.sql', 42: '042_role_guard.sql', 43: '043_accept_guard.sql', 44: '044_deactivate.sql', 45: '045_conflicts.sql', 46: '046_diagnostics.sql', 47: '047_soft_delete.sql', 48: '048_imports_links.sql', 49: '049_steps_in_orders.sql', 50: '050_inventory.sql', 51: '051_projects.sql', 52: '052_sgaa.sql', 53: '053_eval_assignments.sql', 54: '054_eval_chart.sql', 55: '055_eval_see_every.sql', 56: '056_people_subsystems.sql', 57: '057_people_org_from_evals.sql', 58: '058_budget_tree.sql', 59: '059_eval_change_evaluator.sql', 60: '060_project_spend.sql', 61: '061_project_planning.sql', 62: '062_season_start.sql', 63: '063_kinds_and_car_cycles.sql', 64: '064_events.sql', 65: '065_eval_guardrails.sql', 66: '066_search.sql', 67: '067_inbox.sql', 68: '068_link_registry.sql', 69: '069_projects_stage2.sql', 70: '070_workflow_owners.sql', 71: '071_template_field_types.sql', 72: '072_spaces.sql', 73: '073_delete.sql', 74: '074_car_on_items.sql', 75: '075_scheduling.sql', 76: '076_invite_links.sql', 77: '077_site_admin.sql', 78: '078_today.sql', 79: '079_budget_line.sql', 80: '080_files_everywhere.sql', 81: '081_watch.sql', 82: '082_comments.sql', 83: '083_recently_deleted.sql', 84: '084_eval_ce_and_lead_access.sql', 85: '085_fund_dates.sql', 86: '086_sponsor_counts_toward.sql', 87: '087_sharepoint_index.sql', 88: '088_sharepoint_names.sql', 89: '089_sharepoint_channels.sql', 90: '090_sharepoint_sweep.sql', 91: '091_leads_archive.sql', 92: '092_archived_list.sql', 93: '093_workbench_mentions.sql', 94: '094_internal_functions.sql', 95: '095_budget_fixes.sql', 96: '096_bug_fixes.sql', 97: '097_season_budgets.sql', 98: '098_leads_manage_spaces.sql', 99: '099_link_fixes.sql', 100: '100_plain_notices.sql', 101: '101_inbox_and_space_updates.sql', 102: '102_people_waiting.sql', 103: '103_practice_year_fixes.sql', 104: '104_fund_payments.sql', 105: '105_inbox_shared_and_cancelled.sql', 106: '106_season_safety.sql', 107: '107_new_season_page.sql', 108: '108_hand_over_roles.sql', 109: '109_hand_over_any_time.sql', 110: '110_role_notices.sql', 111: '111_sponsor_promises.sql', 112: '112_request_hints.sql', 113: '113_nothing_silent.sql', 114: '114_florida_time.sql', 115: '115_role_safety.sql', 116: '116_role_notes.sql', 117: '117_approvals_leavers.sql', 118: '118_first_week.sql', 119: '119_approve_what_you_see.sql', 120: '120_undo_delivery.sql', 121: '121_event_lessons.sql', 122: '122_use_parts.sql', 123: '123_fast_reads.sql', 124: '124_message_retries.sql', 125: '125_true_budget.sql', 126: '126_approve_treasurer_edits.sql', 127: '127_checklist_steps.sql', 128: '128_season_gaps.sql', 129: '129_plm_vault.sql', 130: '130_ai_access.sql', 131: '131_subsystem_around.sql', 132: '132_ai_fewer_lookups.sql', 133: '133_ai_for_everyone.sql', 134: '134_team_wiring.sql', 135: '135_deleted_evals_private.sql', 136: '136_over_budget_finances_only.sql', 137: '137_finance_purchases.sql', 138: '138_past_seasons.sql', 139: '139_item_information.sql', 140: '140_car_on_workbench.sql', 141: '141_event_times.sql', 142: '142_safer_accounts.sql', 143: '143_kept_free.sql', 144: '144_kept_free.sql', 145: '145_kept_free.sql', 146: '146_people_and_org.sql', 147: '147_request_news.sql' };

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
    ledger: settings.ledger || {}, // Finances: purchasing steps, category notes (migration 025)
  });
  setLedgerSettings(config.ledger);
  setCurrentSeason(config.season);
  setNotificationsOn(config.notifications.enabled);
  setAppearance(config.appearance, { defaultPriority: config.defaultPriority });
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
  rejoined ||= Promise.all([api.listRemovedPeople(), api.listProfiles()])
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
  const missing = Object.entries(MIGRATIONS).filter(([v]) => Number(v) > version).map(([, file]) => file);
  banner.hidden = !(auth.signedIn && auth.can('settings.edit') && version < REQUIRED_SCHEMA_VERSION);
  banner.innerHTML = banner.hidden
    ? ''
    : `<div class="container"><strong>Database update needed.</strong> In Supabase → SQL Editor, run
       ${missing.map((f) => `<code>supabase/migrations/${esc(f)}</code>`).join(', then ')} from the GitHub repo.
       Until then, new features may not save correctly.</div>`;
  showRejoinedNotice();

  const account = document.getElementById('account-btn');
  account.innerHTML = auth.signedIn
    ? `<span class="account-name">${esc(auth.displayName)}</span>${roleBadge(auth.roleLabel)}`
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
    const queue = [
      auth.can('request.review') || auth.can('request.order')
        ? (await api.countToApprove()) ?? (auth.can('request.review') ? await api.countByStatus(STATUS.SUBMITTED) : 0) : 0,
      auth.can('request.order') ? await api.countByStatus(STATUS.APPROVED) : 0,
    ];
    set('count-queue', queue[0] + queue[1]);
    // The Queue page's own tabs say which side is waiting.
    for (const [key, n] of [['approvals', queue[0]], ['treasurer', queue[1]]]) {
      const badge = document.querySelector(`[data-tab-count="${key}"]`);
      if (badge) (badge.textContent = n), (badge.hidden = !n);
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
  document.querySelector('meta[name="theme-color"]').content = dark ? '#06182f' : '#ffffff';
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
  });
}

/** "+ Create → Work item" from another app opens Workbench at #/projects?create=1: start the new item there. */
function createFromLink() {
  if (APP !== 'projects' || !auth.signedIn || !/[?&]create=1\b/.test(location.hash)) return;
  history.replaceState(null, '', location.pathname + location.hash.replace(/[?&]create=1\b/, ''));
  import('./views/projects/command.js').then((m) => m.newItem()).catch(() => {});
}

/** Workbench's orange button in the top bar: a new item here (a new Space on the list of Spaces). Other apps keep "+ Create". */
function mainButton() {
  if (APP === 'projects' && auth.signedIn && !auth.isGuest) import('./views/projects/command.js').then((m) => m.mainButton()).catch(() => {});
}

/** "Sign out": asks first if something isn't saved. */
async function signOut() {
  if (unsaved() && !(await askLeave())) return;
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
    app.innerHTML = errorBox(new Error(`Could not connect to the database: ${err.message}`));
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
  const render = startRouter({ config, reloadConfig }, { onRender: () => (nameTab(), showWayBack(), auth.signedIn && arriveAtSpot(app), closeMenus(), updateChrome(), frame(), updateCrumbs(), mainButton(), createFromLink(), refreshNavCounts(), refreshDiagnosticsBadge()) });
}

main();
