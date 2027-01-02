/**
 * Minimal hash router: "#/path" -> view function.
 * Each view is `async (el, ctx) => void` where
 *   ctx = { config, params, rerender, reloadConfig }.
 *
 * Signed-out users always get the sign-in page. Routes with `perm` are only
 * shown to users whose role has at least one of those permissions. Leads (CE
 * and Treasurer) can view both workflow queues, but each page only offers the
 * actions their role allows; the database enforces the same rules.
 */
import { returnToPlace } from './wayBack.js';
import { auth } from './auth.js';
import { renderLogin } from './views/login.js';
import { emailLink, emailLinkProblem } from './emailLink.js';
import { esc } from './ui.js';
import { api } from './api.js';
import { needsText, whoGivesRoles, rolesWith, isCodeError } from './messages.js';
import { carryTyping, restoreTyping } from './keepTyping.js';
import { startPlaces, keepSections, keepHeight } from './keepPlace.js';
import { dropDraftsOf, draftOwner, pageShownTo } from '../../shared/drafts.js';
import { pageFor } from '../../shared/person-lock.js';
import { unsaved, askLeave, releaseGuard } from './leaveGuard.js';
import { APP, APPS, appOf, homePath, folderOf } from './appMode.js';
import { appUrl, signInUrl } from '../../shared/onesolar.js';
import { ADMIN_TABS, INV_PERMS, PM_PERMS } from './access.js';
import { pageCode, reloadFresh } from './pageCode.js';
import { loadError, pageAgain } from './tryAgain.js';

// The pages. Each file is fetched when its page is opened (pageCode.js); only sign-in comes with every app.
const { renderAccount, renderResetPassword } = pageCode(() => import('./views/account.js'));
const { renderRoles, renderDropdowns, renderSeason, renderFormFields, renderImportOrders } = pageCode(() => import('./views/admin.js'));
const { renderAdminFront } = pageCode(() => import('./views/adminFront.js'));
const { renderAppearance, renderBrand, renderHistory } = pageCode(() => import('./views/adminSetup.js'));
const { renderDisplay, renderTextBanner } = pageCode(() => import('./views/adminPages.js'));
const { renderHomeScreen } = pageCode(() => import('./views/adminApps.js'));
const { renderWorkflow, renderNotifications } = pageCode(() => import('./views/adminWorkflow.js'));
const { renderDiagnostics } = pageCode(() => import('./views/diagnostics.js'));
const { renderAdminLogos } = pageCode(() => import('./views/adminLogos.js'));
const { renderAdminSharepoint } = pageCode(() => import('./views/adminSharepoint.js'));
const { renderYourAi } = pageCode(() => import('./views/ai/yourAi.js'));
const { renderAiConnect } = pageCode(() => import('./views/ai/connect.js'));
const { renderAdminAi } = pageCode(() => import('./views/ai/admin.js'));
const { renderHelp } = pageCode(() => import('./views/help.js'));
const { renderOsInbox } = pageCode(() => import('./views/osInbox.js'));
const { renderOsDeleted } = pageCode(() => import('./views/osDeleted.js'));
const { renderOsSeason } = pageCode(() => import('./views/osSeason.js'));
const { renderNewSeason } = pageCode(() => import('./views/newSeason.js'));
const { renderPeople } = pageCode(() => import('./views/peopleList.js'));
const { renderPerson } = pageCode(() => import('./views/people.js'));
const { renderHome } = pageCode(() => import('./views/home.js'));
const { renderRequestForm } = pageCode(() => import('./views/requestForm.js'));
const { renderRequestList } = pageCode(() => import('./views/requestList.js'));
const { renderRequestDetail } = pageCode(() => import('./views/requestDetail.js'));
const { renderApprovals } = pageCode(() => import('./views/approvals.js'));
const { renderTreasurer } = pageCode(() => import('./views/treasurer.js'));
const { renderBought } = pageCode(() => import('./views/bought.js'));
const { renderFinances } = pageCode(() => import('./views/finances.js'));
const { renderSponsors } = pageCode(() => import('./views/sponsors.js'));
const { renderSponsorCard } = pageCode(() => import('./views/sponsorCard.js'));
const { renderExport } = pageCode(() => import('./views/exportPage.js'));
const { renderArchive } = pageCode(() => import('./views/archive.js'));
const { renderInvShelf } = pageCode(() => import('./views/inventory/shelf.js'));
const { renderInvNew } = pageCode(() => import('./views/inventory/new.js'));
const { renderInvFirstCount } = pageCode(() => import('./views/inventory/firstCount.js'));
const { renderInvTools } = pageCode(() => import('./views/inventory/tools.js'));
const { renderInvItems } = pageCode(() => import('./views/inventory/items.js'));
const { renderInvItem } = pageCode(() => import('./views/inventory/item.js'));
const { renderInvItemForm } = pageCode(() => import('./views/inventory/itemForm.js'));
const { renderInvLocation } = pageCode(() => import('./views/inventory/location.js'));
const { renderInvReceive } = pageCode(() => import('./views/inventory/receive.js'));
const { renderInvActivity } = pageCode(() => import('./views/inventory/activity.js'));
const { renderInvCounts, renderInvCount } = pageCode(() => import('./views/inventory/counts.js'));
const { renderInvReports } = pageCode(() => import('./views/inventory/reports.js'));
const { renderInvSetup } = pageCode(() => import('./views/inventory/setup.js'));
const { renderOrgPage } = pageCode(() => import('./views/orgPage.js'));
const { renderInvLabels } = pageCode(() => import('./views/inventory/labels.js'));
const { renderInvScan } = pageCode(() => import('./views/inventory/scan.js'));
const { renderMyWork } = pageCode(() => import('./views/projects/myWork.js'));
const { renderProjects } = pageCode(() => import('./views/projects/projects.js'));
const { renderProject, renderAcross } = pageCode(() => import('./views/projects/project.js'));
const { renderItem } = pageCode(() => import('./views/projects/item.js'));
const { renderDashboards } = pageCode(() => import('./views/projects/dashboards.js'));
const { renderTemplates } = pageCode(() => import('./views/projects/templates.js'));
const { renderKinds } = pageCode(() => import('./views/projects/kinds.js'));
const { renderVault } = pageCode(() => import('./views/vault/vault.js'));
const { renderScope } = pageCode(() => import('./views/scope/scopeMap.js'));
const { renderEventsHome } = pageCode(() => import('./views/events/home.js'));
const { renderEventList } = pageCode(() => import('./views/events/list.js'));
const { renderEventForm } = pageCode(() => import('./views/events/form.js'));
const { renderEvent } = pageCode(() => import('./views/events/event.js'));
const { renderCheckin, renderCheckinScreen } = pageCode(() => import('./views/events/checkin.js'));
const { renderEventStats, renderPersonStats } = pageCode(() => import('./views/events/stats.js'));
const { renderEventSetup } = pageCode(() => import('./views/events/setup.js'));
const { renderTeamDates, renderTeamDate } = pageCode(() => import('./views/events/dates.js'));
const { renderPollForm, renderPoll } = pageCode(() => import('./views/events/poll.js'));
const { renderScheduleForm, renderSchedule } = pageCode(() => import('./views/events/schedule.js'));
const { renderJoin } = pageCode(() => import('./views/events/linkbox.js'));

// Either workflow permission lets you view both queues (actions are still limited by role).
const LEADS = ['request.review', 'request.order'];

const tabPerms = (name) => ADMIN_TABS.find(([key]) => key === name)[2];

/** A page your role can't open: say who to ask, and give a way out. */
/** This person may open the app itself: then it's only this one page that's closed. */
const appOpens = () => {
  if (APP === 'admin') return ADMIN_TABS.some(([, , perms]) => perms?.some((p) => auth.can(p)));
  const front = ROUTES.find((r) => r.pattern?.test(homePath()));
  return !front?.perm || front.perm.some((p) => auth.can(p));
};
async function noAccess(perms) {
  const name = APPS[APP].name;
  // U-2: name the permission and the roles that have it (both readable by everyone signed in).
  const [needs, ask] = await Promise.all([api.listPermissions(), api.listRolePermissions()])
    .then(([permissions, rolePermissions]) => [needsText(perms, { permissions, rolePermissions, roles: auth.roles }), whoGivesRoles(rolePermissions, auth.roles)])
    .catch(() => ['', 'an Admin']);
  return `<section class="card no-access">
    <h1>${appOpens() ? "You can't open this page" : `You don't have access to ${esc(name)}`}</h1>
    ${needs ? `<p data-needs>${esc(needs)}</p>` : ''}
    <p class="muted">Your role (${esc(auth.roleLabel)}) can't open it. If you need it, ask ${esc(ask)} to give you a role that can.</p>
    <div class="form-actions">
      <a class="btn btn-primary" href="${esc(appUrl(''))}">Today</a>
      ${appOpens() && APP !== 'orders' ? `<a class="btn" href="#${esc(homePath())}">${esc(name)}</a>` : APP !== 'orders' ? `<a class="btn" href="${esc(appUrl('orders/'))}">Orders</a>` : '<a class="btn" href="#/home">Orders home</a>'}
    </div>
  </section>`;
}

/** 040: a Guest (signed up, not accepted yet) sees this instead of the team's pages. */
async function waitingPage() {
  const name = auth.displayName;
  // 052: alumni (and people who signed up to join as one) belong on SGAA, the alumni hub.
  const alum = await api.myAlumStatus(auth.user?.id);
  const sgaa = esc(appUrl('sgaa/'));
  if (alum === 'alum') {
    return `<section class="card no-access">
    <h1>Welcome back${name ? `, ${esc(name.split(' ')[0])}` : ''}!</h1>
    <p>As a Solar Gators alum, your part of one.solar is the Alumni page: what the team needs, how to help, updates,
      events, and other alumni.</p>
    <div class="form-actions">
      <a class="btn btn-primary" href="${sgaa}">Go to the Alumni page</a>
      <a class="btn" href="${esc(appUrl('account/'))}">My account</a>
    </div>
  </section>`;
  }
  if (alum === 'pending') {
    // Signed up on "Join as an alum" (052): approved in SGAA, not here. The join page asks for anything missing.
    return `<section class="card no-access">
    <h1>Your alumni account is waiting for approval</h1>
    <p>Someone on the team will check it soon. If you haven't yet, tell them when you graduated and what you did on the
      team on the Alumni page. You don't have to wait to help: open something the team needs there and press “I can help”.</p>
    <div class="form-actions">
      <a class="btn btn-primary" href="${sgaa}#/join">Go to the Alumni page</a>
    </div>
  </section>`;
  }
  if (auth.isFormer) {
    return `<section class="card no-access">
    <h1>Your one.solar access has ended</h1>
    <p>Your account was moved to former members, so the team's orders, evals and other apps aren't available to you any more.
      Everything you did is still there, with your name on it.</p>
    <p class="muted">If this is a mistake, ask an Admin to reactivate you.</p>
    <div class="form-actions">
      <a class="btn btn-primary" href="${esc(appUrl(''))}">Today</a>
      <button type="button" class="btn" id="guest-check">Check again</button>
    </div>
  </section>`;
  }
  // U-1: where they stand. Email confirmed (043 needs it), and which positions can accept them.
  const accepters = await api.listRolePermissions()
    .then((rp) => rolesWith(['people.accept'], rp, auth.roles).filter((r) => r !== 'Member'))
    .catch(() => []);
  const confirmed = auth.emailConfirmed;
  return `<section class="card no-access">
    <h1>You're signed up${name ? `, ${esc(name.split(' ')[0])}` : ''}. Almost in!</h1>
    <p>Someone on the team needs to accept you before you can see orders, evals and the rest of one.solar.
      Ask ${accepters.length ? `your ${esc(accepters.join(', ').replace(/, ([^,]*)$/, ' or $1'))}` : 'your Chief Engineer or anyone on the e-board'} to accept you on Today, the first page of one.solar.</p>
    <ul class="waiting-steps">
      <li class="${confirmed ? 'done' : 'todo'}" data-email-confirmed="${confirmed}">${confirmed
        ? '✓ Email address confirmed'
        : '✗ Email address not confirmed yet. Click the link in the email we sent you; nobody can accept you until you do.'}</li>
      <li class="todo">… Waiting for someone to accept you</li>
    </ul>
    <p class="muted">Until then you can use the public tools on Today. This page updates once you're in.</p>
    <div class="form-actions">
      <a class="btn btn-primary" href="${esc(appUrl(''))}">Today</a>
      <button type="button" class="btn" id="guest-check">Check again</button>
      <a class="btn btn-ghost" href="${esc(appUrl('account/'))}">My account</a>
    </div>
  </section>`;
}
/** The page's own code didn't arrive, or belongs to a newer one.solar than the rest of this tab (pageCode.js). */
function codeCard(updated) {
  const div = document.createElement('div');
  div.innerHTML = `<section class="card no-access" role="alert" data-page-code="${updated ? 'updated' : 'failed'}">
    <h1>${updated ? 'one.solar was updated' : "This page didn't load"}</h1>
    <p>${updated ? 'Reload to open this page in the new version.' : 'Check your connection, then try again.'}</p>
    <div class="form-actions"><button type="button" class="btn btn-primary">${updated ? 'Reload' : 'Try again'}</button></div>
  </section>`;
  return div;
}
const GUEST_OK = /^\/(account|reset-password|help)$/;

const ROUTES = [
  { pattern: /^\/home$/, nav: 'home', view: renderHome },
  { pattern: /^\/new$/, nav: 'new', view: renderRequestForm },
  // 172: "I bought something", and one of them to change.
  { pattern: /^\/bought(?:\/([^/]+))?$/, nav: 'home', view: renderBought },
  { pattern: /^\/requests$/, nav: 'requests', view: renderRequestList },
  { pattern: /^\/requests\/([^/]+)\/edit$/, nav: 'requests', view: renderRequestForm },
  // "Order again": a new request pre-filled from this one.
  { pattern: /^\/requests\/([^/]+)\/again$/, nav: 'new', view: renderRequestForm, copy: true },
  { pattern: /^\/requests\/([^/]+)$/, nav: 'requests', view: renderRequestDetail },
  { pattern: /^\/approvals$/, nav: 'queue', view: renderApprovals, perm: LEADS },
  { pattern: /^\/treasurer$/, nav: 'queue', view: renderTreasurer, perm: LEADS },
  // Queue opens on what you do: ordering for the Treasurer, approving for everyone else.
  { pattern: /^\/queue$/, redirect: () => (auth.can('request.order') && !auth.can('request.review') ? '#/treasurer' : '#/approvals') },
  { pattern: /^\/finances(?:\/(\d{4}-\d{4}))?(?:\/([a-z-]+))?(?:\/(.+))?$/, nav: 'finances', view: renderFinances, perm: ['finances.view', 'finances.edit'] },
  { pattern: /^\/sponsors$/, nav: 'sponsors', view: renderSponsors, perm: ['sponsors.view', 'sponsors.edit'] },
  { pattern: /^\/sponsors\/([^/]+)$/, nav: 'sponsors', view: renderSponsorCard, perm: ['sponsors.view', 'sponsors.edit'] },
  { pattern: /^\/archive$/, nav: 'requests', view: renderArchive },
  // Inventory (050). Anyone with an Inventory permission can look; each page offers only what their role can do.
  { pattern: /^\/inventory$/, nav: 'inv-home', view: renderInvShelf, perm: INV_PERMS },
  { pattern: /^\/inventory\/first-count$/, nav: 'inv-first', view: renderInvFirstCount, perm: INV_PERMS },
  { pattern: /^\/inventory\/tools$/, nav: 'inv-tools', view: renderInvTools, perm: INV_PERMS },
  { pattern: /^\/inventory\/overview$/, redirect: () => '#/inventory' },   // the first page before; its value is in Reports
  { pattern: /^\/inventory\/items$/, nav: 'inv-tools', view: renderInvItems, perm: INV_PERMS },
  { pattern: /^\/inventory\/items\/new$/, nav: 'inv-home', view: renderInvNew, perm: INV_PERMS },
  { pattern: /^\/inventory\/items\/new\/details$/, nav: 'inv-tools', view: renderInvItemForm, perm: INV_PERMS },
  { pattern: /^\/inventory\/items\/([^/]+)\/edit$/, nav: 'inv-tools', view: renderInvItemForm, perm: INV_PERMS },
  { pattern: /^\/inventory\/items\/([^/]+)$/, nav: 'inv-tools', view: renderInvItem, perm: INV_PERMS },
  { pattern: /^\/inventory\/locations\/([^/]+)$/, nav: 'inv-tools', view: renderInvLocation, perm: INV_PERMS },
  { pattern: /^\/inventory\/receive(?:\/([^/]+))?$/, nav: 'inv-tools', view: renderInvReceive, perm: INV_PERMS },
  { pattern: /^\/inventory\/activity$/, nav: 'inv-tools', view: renderInvActivity, perm: INV_PERMS },
  { pattern: /^\/inventory\/counts$/, nav: 'inv-tools', view: renderInvCounts, perm: INV_PERMS },
  { pattern: /^\/inventory\/counts\/([^/]+)$/, nav: 'inv-tools', view: renderInvCount, perm: INV_PERMS },
  { pattern: /^\/inventory\/reports$/, nav: 'inv-tools', view: renderInvReports, perm: INV_PERMS },
  { pattern: /^\/inventory\/setup(?:\/(\w+))?$/, nav: 'inv-setup', view: renderInvSetup, perm: [...INV_PERMS, 'settings.edit'] },
  { pattern: /^\/inventory\/labels$/, nav: 'inv-tools', view: renderInvLabels, perm: INV_PERMS },
  { pattern: /^\/inventory\/scan$/, nav: 'inv-tools', view: renderInvScan, perm: INV_PERMS },
  // Projects (051). Anyone who can open Projects gets the pages; what they can do in a project is their role in it.
  { pattern: /^\/projects$/, nav: 'pm-mine', view: renderMyWork, perm: PM_PERMS },
  { pattern: /^\/projects\/all$/, nav: 'pm-projects', view: renderProjects, perm: PM_PERMS },
  { pattern: /^\/projects\/item\/([^/]+)$/, nav: 'pm-projects', view: renderItem, perm: PM_PERMS },
  { pattern: /^\/projects\/p\/([^/]+)(?:\/([\w-]+))?(?:\/([\w-]+))?(?:\/([\w-]+))?$/, nav: 'pm-projects', view: renderProject, perm: PM_PERMS },
  { pattern: /^\/projects\/(boards)$/, nav: 'pm-boards', view: renderAcross, perm: PM_PERMS },
  { pattern: /^\/projects\/(timeline)$/, nav: 'pm-timeline', view: renderAcross, perm: PM_PERMS },
  { pattern: /^\/projects\/(calendar)$/, nav: 'pm-calendar', view: renderAcross, perm: PM_PERMS },
  { pattern: /^\/projects\/(list)$/, nav: 'pm-list', view: renderAcross, perm: PM_PERMS },
  { pattern: /^\/projects\/dashboards(?:\/([\w-]+))?$/, nav: 'pm-dash', view: renderDashboards, perm: PM_PERMS },
  { pattern: /^\/projects\/templates$/, nav: 'pm-templates', view: renderTemplates, perm: ['projects.create', 'projects.manage'] },
  { pattern: /^\/projects\/inbox$/, view: async () => location.replace(`${appUrl('inbox/')}${location.search}#/inbox/updates`) },   // 101: one Inbox
  { pattern: /^\/projects\/kinds$/, nav: 'pm-kinds', view: renderKinds, perm: PM_PERMS },
  // PLM Vault (129). Everyone on the team looks; leads and above change their subsystem's part.
  { pattern: /^\/vault(?:\/(?:([sf])\/([0-9a-f-]{36})|(d)\/([a-z0-9~-]{1,80})))?$/, nav: 'vault', view: renderVault },
  // CE Scope Map (162). Everyone on the team looks; Chief Engineers and Admins change it.
  { pattern: /^\/scope(?:\/(map|list|rules|changes|old))?$/, nav: 'scope', view: renderScope },
  // Events (064). Every member: their invitations, RSVPs, check-in. Leads: create, run check-in, stats.
  { pattern: /^\/events$/, nav: 'ev-mine', view: renderEventsHome },
  { pattern: /^\/events\/dates$/, nav: 'ev-dates', view: renderTeamDates },   // 201
  { pattern: /^\/events\/dates\/([^/]+)$/, nav: 'ev-dates', view: renderTeamDate },
  { pattern: /^\/events\/all$/, nav: 'ev-all', view: renderEventList },
  { pattern: /^\/events\/new$/, nav: 'ev-new', view: renderEventForm, perm: ['events.create'] },
  { pattern: /^\/events\/e\/([^/]+)\/edit$/, nav: 'ev-all', view: renderEventForm },
  { pattern: /^\/events\/e\/([^/]+)\/screen$/, nav: 'ev-all', view: renderCheckinScreen },
  { pattern: /^\/events\/e\/([^/]+)(?:\/(log))?$/, nav: 'ev-all', view: renderEvent },
  { pattern: /^\/events\/checkin\/([^/]+)$/, nav: 'ev-mine', view: renderCheckin },
  { pattern: /^\/events\/join\/([^/]+)$/, nav: 'ev-mine', view: renderJoin },
  { pattern: /^\/events\/stats\/person\/([^/]+)$/, nav: 'ev-stats', view: renderPersonStats, perm: ['events.attendance'] },
  { pattern: /^\/events\/stats(?:\/(events|groups))?$/, nav: 'ev-stats', view: renderEventStats, perm: ['events.attendance'] },
  { pattern: /^\/events\/poll\/new$/, nav: 'ev-new', view: renderPollForm, perm: ['events.create'] },
  { pattern: /^\/events\/poll\/([^/]+)\/edit$/, nav: 'ev-all', view: renderPollForm },
  { pattern: /^\/events\/poll\/([^/]+)$/, nav: 'ev-mine', view: renderPoll },
  { pattern: /^\/events\/schedule\/new$/, nav: 'ev-new', view: renderScheduleForm, perm: ['events.create'] },
  { pattern: /^\/events\/s\/([^/]+)\/settings$/, nav: 'ev-all', view: renderScheduleForm },
  { pattern: /^\/events\/s\/([^/]+)(?:\/(sheet|people|log))?$/, nav: 'ev-mine', view: renderSchedule },
  { pattern: /^\/events\/setup$/, nav: 'ev-setup', view: renderEventSetup, perm: ['events.create'] },
  { pattern: /^\/export$/, nav: 'requests', view: renderExport },
  // Users and Divisions & people were pages here until 2026-12; People does both now.
  { pattern: /^\/admin\/(?:users|people)$/, view: async (el, { params }) => location.replace(`${appUrl('people/')}#/people${params.query?.size ? `?${params.query}` : ''}`) },
  { pattern: /^\/settings\/fields$/, nav: 'settings', view: renderFormFields, perm: tabPerms('fields') },
  { pattern: /^\/admin\/roles$/, nav: 'admin', view: renderRoles, perm: tabPerms('roles') },
  { pattern: /^\/settings\/dropdowns$/, nav: 'settings', view: renderDropdowns, perm: tabPerms('dropdowns') },
  { pattern: /^\/admin\/season$/, nav: 'admin', view: renderSeason, perm: tabPerms('season') },
  { pattern: /^\/admin\/new-season(?:\/([1-7]))?$/, nav: 'admin', view: renderNewSeason, perm: ['seasons.manage'] },   // 107
  // The old Settings page is now Dropdowns & rules + Team & season.
  { pattern: /^\/admin\/settings$/, redirect: () => (auth.can('settings.edit') ? '#/settings/dropdowns' : '#/admin/season') },
  { pattern: /^\/settings\/display(?:\/(lists|page|exports))?$/, nav: 'settings', view: renderDisplay, perm: tabPerms('display') },
  // Old addresses of what are now sections of "Lists, layout & Excel".
  { pattern: /^\/(?:admin|settings)\/(lists|page|exports)$/, redirect: () => `#/settings/display/${location.hash.split('/').pop()}` },
  { pattern: /^\/settings\/import$/, nav: 'settings', view: renderImportOrders, perm: tabPerms('import') },
  { pattern: /^\/settings\/appearance$/, nav: 'settings', view: renderAppearance, perm: tabPerms('appearance') },
  // Orders' own settings were Admin → Orders until 2026-12: old links open them in Orders.
  { pattern: /^\/admin\/(fields|dropdowns|workflow|display|appearance|import)(\/\w+)?$/, redirect: () => location.hash.replace('#/admin/', '#/settings/') },
  // "Settings" in Orders' menu opens the first page this person can use.
  { pattern: /^\/settings$/, redirect: () => `#/settings/${(ADMIN_TABS.find(([, , perms, group, hidden]) => group === 'Orders' && !hidden && perms.some((p) => auth.can(p))) || ['fields'])[0]}` },
  { pattern: /^\/admin\/brand$/, nav: 'admin', view: renderBrand, perm: tabPerms('brand') },
  { pattern: /^\/admin\/intros$/, redirect: () => '#/admin/text?spot=intros' },   // its boxes are in Banner & messages
  { pattern: /^\/admin\/home$/, nav: 'admin', view: renderHomeScreen, perm: tabPerms('home') },
  { pattern: /^\/admin\/org$/, nav: 'admin', view: renderOrgPage, perm: tabPerms('org') },
  { pattern: /^\/admin\/apps$/, redirect: () => '#/admin' },   // All settings has every app's
  { pattern: /^\/admin\/text$/, nav: 'admin', view: renderTextBanner, perm: tabPerms('text') },
  { pattern: /^\/settings\/workflow$/, nav: 'settings', view: renderWorkflow, perm: tabPerms('workflow') },
  { pattern: /^\/admin\/notifications$/, nav: 'admin', view: renderNotifications, perm: tabPerms('notifications') },
  { pattern: /^\/admin\/diagnostics$/, nav: 'admin', view: renderDiagnostics, perm: tabPerms('diagnostics') },
  { pattern: /^\/admin\/logos$/, nav: 'admin', view: renderAdminLogos, perm: tabPerms('logos') },
  { pattern: /^\/admin\/sharepoint$/, nav: 'admin', view: renderAdminSharepoint, perm: tabPerms('sharepoint') },
  { pattern: /^\/admin\/ai$/, nav: 'admin', view: renderAdminAi, perm: tabPerms('ai') },   // 130
  { pattern: /^\/help$/, nav: 'help', view: renderHelp },
  { pattern: /^\/inbox(?:\/(updates))?$/, nav: 'inbox', view: renderOsInbox },
  { pattern: /^\/inbox\/season$/, nav: 'inbox', view: renderOsSeason },   // 107: are you coming back?
  { pattern: /^\/deleted$/, nav: 'deleted', view: renderOsDeleted },
  { pattern: /^\/people$/, nav: 'people', view: renderPeople },
  { pattern: /^\/people\/([0-9a-fA-F-]{36})$/, nav: 'people', view: renderPerson },
  { pattern: /^\/admin\/history(?:\/([\w,]+))?$/, nav: 'admin', view: renderHistory, perm: tabPerms('history') },
  // "Admin" opens on every setting this person can change (find-01).
  { pattern: /^\/admin\/?$/, nav: 'admin', view: renderAdminFront },
  { pattern: /^\/account$/, nav: 'account', view: renderAccount },
  // Your AI (130): connect your own AI, and approve what it asks for.
  { pattern: /^\/account\/ai$/, nav: 'account', view: renderYourAi },
  { pattern: /^\/account\/ai\/connect$/, nav: 'account', view: renderAiConnect },
  // Signed in already (or just now, with nowhere to go back to): the one.solar home screen.
  { pattern: /^\/sign-in$/, view: async () => location.replace(appUrl('')) },
  { pattern: /^\/reset-password$/, view: renderResetPassword },
];

/** Part of an address as it was typed: a stray % (cut off in a chat, or typed by hand) stays as it is. */
const decoded = (x) => {
  try {
    return decodeURIComponent(x);
  } catch {
    return x;
  }
};

const routeOf = (path) => ROUTES.find((r) => r.pattern.test(path));

/** Fetch a page's code ahead of time: "#/requests" → the Requests page's file. Nothing shows if it fails; opening the page tries again. */
export function fetchAhead(hash) {
  const path = (hash.replace(/^#/, '') || homePath()).split('?')[0];
  if ((appOf(path) || APP) !== APP) return;
  const route = routeOf(path);
  if (route?.redirect) return void (auth.signedIn && fetchAhead(route.redirect()));
  if (auth.signedIn && route?.perm && !route.perm.some((p) => auth.can(p))) return;
  route?.view.code?.().catch(() => {});
}

/**
 * After the first page: the pages in this app's menu, so the next click doesn't wait for code (not on a slow or metered
 * connection), and any page whose link is pointed at or touched.
 */
function fetchNextPages() {
  const ahead = (e) => {
    const link = e.target.closest?.('a[href^="#/"], [data-href^="#/"]');
    if (link) fetchAhead(link.getAttribute('href') || link.dataset.href);
  };
  for (const type of ['pointerover', 'focusin']) document.addEventListener(type, ahead, { passive: true });
  const { saveData, effectiveType = '4g' } = navigator.connection || {};
  if (saveData || effectiveType !== '4g') return;
  setTimeout(() => document.querySelectorAll('a[data-nav][href^="#/"]').forEach((a) => !a.hidden && fetchAhead(a.getAttribute('href'))), 1500);
}

let renderToken = 0;
let shownAt = null;     // its whole address, without the filters: Finances' tabs are places of their own
let shownPath = null;   // W7: the page on screen, so a redraw of the same page never flashes placeholders
const pageOf = (path) => path.replace(/^\/finances\/.*/, '/finances');   // (its tabs and category pages are one page)

/**
 * Grey placeholder shapes in the layout the page is about to show, drawn when opening another page takes more than a
 * moment, instead of a blank or stale page. Shaped like the approved list and record layouts: a record page (head,
 * main column, side panel of properties), a board (columns of cards), or a list (title, toolbar, rows).
 */
const RECORD_PAGE = /^\/(requests\/(?!new$)[^/]+|inventory\/items\/[0-9a-f-]{36}|projects\/item\/[^/]+|events\/e\/[0-9a-f-]{36}|sponsors\/[0-9a-f-]{36}|people\/[0-9a-f-]{36})$/;
/** Pages to fill in, set up or read keep a width you can read (onesolar.css .is-form); every other page takes what the window has. */
const FORM_PAGE = /^\/(new|export|bought|requests\/[^/]+\/(edit|again)|inventory\/(items\/(new\/details|[^/]+\/edit)|setup|labels|scan|first-count)|events\/(new|setup|(poll|schedule)\/new|(e|poll)\/[^/]+\/edit|s\/[^/]+\/settings)|(admin|settings|account)|help|inbox\/season|reset-password)(\/|$)/;
const showIn = (app, path, el) => { app.classList.toggle('is-form', FORM_PAGE.test(path)); app.replaceChildren(el); };
function placeholder(path) {
  const sk = (cls = '', w = '') => `<span class="sk${cls ? ` ${cls}` : ''}"${w ? ` style="width:${w}"` : ''}></span>`;
  const div = document.createElement('div');
  div.className = 'sk-page';
  div.setAttribute('aria-busy', 'true');
  div.setAttribute('aria-label', 'Loading');
  if (RECORD_PAGE.test(path)) {
    const prop = (w) => `<div class="sk-prop">${sk('sk-label')}${sk('', w)}</div>`;
    div.innerHTML = `<div class="sk-record">
        <div class="sk-record-head">${sk('sk-title', '320px')}<div class="sk-chips">${sk('sk-chip')}${sk('sk-chip')}${sk('', '140px')}</div></div>
        <div class="sk-record-main">${['92%', '86%', '64%'].map((w) => sk('', w)).join('')}<div class="sk-box">${[70, 55, 62, 48].map((w) => sk('', `${w}%`)).join('')}</div></div>
        <div class="sk-record-side">${sk('sk-label')}${['70%', '55%', '62%', '48%', '66%', '40%'].map(prop).join('')}</div>
      </div>`;
  } else if (/\/(board|boards)$/.test(path)) {
    div.innerHTML = `${sk('sk-title')}<div class="sk-bar">${sk('sk-search')}${sk('sk-chip')}${sk('sk-chip')}</div>
      <div class="sk-cols">${[3, 2, 1, 1].map((n) => `<div class="sk-col">${sk('sk-label')}${sk('sk-card').repeat(n)}</div>`).join('')}</div>`;
  } else {
    const row = (w) => `<div class="sk-row">${sk('sk-code')}${sk('', `${w}%`)}${sk('sk-chip')}${sk('sk-meta')}</div>`;
    div.innerHTML = `${sk('sk-title')}<div class="sk-bar">${sk('sk-search')}${sk('sk-chip')}${sk('sk-chip')}<span class="sk-grow"></span>${sk('sk-btn')}</div>
      <div class="sk-table"><div class="sk-row sk-thead">${sk('sk-code')}${sk('', '18%')}${sk('sk-chip')}${sk('sk-meta')}</div>${[62, 48, 70, 40, 55, 66, 35, 58].map(row).join('')}</div>`;
  }
  return div;
}

export function startRouter(ctx, { onRender } = {}) {
  const places = startPlaces();
  let leaving = null;   // while "Leave this page without saving?" is up: { from: the page's address, stop() }
  const render = async () => {
    leaving?.stop();   // the page is being replaced (it finished saving), so there's nothing left to ask
    places.here();
    const token = ++renderToken;
    // A page that takes more than a moment shows a thin bar at the top (apps that style body.is-loading).
    const slow = setTimeout(() => token === renderToken && document.body.classList.add('is-loading'), 250);
    const path = (location.hash.replace(/^#/, '') || '').split('?')[0];
    const sk = auth.signedIn && pageOf(path) !== shownPath
      ? setTimeout(() => token === renderToken && showIn(document.getElementById('app'), path, placeholder(path)), 300) : null;
    try {
      // `quiet`: the view is waiting for the person, not loading, so no bar
      await renderPage(token, () => (clearTimeout(slow), token === renderToken && document.body.classList.remove('is-loading')));
    } finally {
      clearTimeout(slow);
      clearTimeout(sk);
      if (token === renderToken) (document.body.classList.remove('is-loading'), (shownPath = pageOf((location.hash.replace(/^#/, '') || path).split('?')[0])));   // (Finances fills in its own address)
    }
  };
  pageAgain(render);
  const renderPage = async (token, quiet) => {
    const who = draftOwner();
    // No address (the app was just opened): the app's own first page (Orders' Home, the Sponsors board…).
    // "#/inventory/items?q=bolt": the page, then its filters (kept in the address, so a link or Back keeps them).
    const [path, search = ''] = (location.hash.replace(/^#/, '') || homePath()).split('?');
    // A page of another one.solar app (e.g. an old orders/#/sponsors/… link): open it there.
    const owner = appOf(path);
    if (owner && owner !== APP) {
      location.replace(`${appUrl(`${folderOf(owner)}/`)}${location.search}#${path}${search ? `?${search}` : ''}`);
      return;
    }
    let route = routeOf(path);

    // An unused email link (password reset / confirm email) gets its button page, even if someone is signed in here.
    if (emailLink.tokenHash && !emailLink.used) route = { view: renderLogin, bare: true };
    else if (auth.signedIn && auth.recovering) route = { view: renderResetPassword };
    else if (!auth.signedIn && APP !== 'signin' && !emailLinkProblem(false)) {
      // One sign-in page for all of one.solar; it comes back here afterwards. (A broken email link stays here, so
      // the sign-in form below can say what went wrong with it.)
      location.replace(signInUrl(location.pathname + location.hash));
      return;
    } else if (!auth.signedIn) route = { view: renderLogin, bare: true };
    else if (!route) {
      location.hash = `#${homePath()}`;
      return;
    } else if (route.redirect) {
      location.hash = route.redirect();
      return;
    }
    const guest = auth.signedIn && !auth.recovering && auth.isGuest && !GUEST_OK.test(path);

    document.body.classList.toggle('signed-out', !auth.signedIn);
    if (!auth.signedIn) window.osBootDone?.(false);
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === route.nav));

    const match = route.pattern ? path.match(route.pattern) : [];
    const params = { id: match?.[1] ? decoded(match[1]) : null, copy: !!route.copy, query: new URLSearchParams(search), parts: (match || []).slice(1).map((x) => (x ? decoded(x) : '')) };

    // Render into a detached element so a slow, stale view can't overwrite a newer one.
    const el = document.createElement('div');
    try {
      if (guest) {
        el.innerHTML = await waitingPage();
        el.querySelector('#guest-check')?.addEventListener('click', async () => {
          await auth.refresh();
          if (auth.isGuest) el.querySelector('.muted').textContent = auth.isFormer ? 'Still a former member. Ask an Admin to reactivate you.' : 'Not yet. Ask someone on the team to accept you, then check again.';
          else render();
        });
      } else if (route.perm && !route.perm.some((p) => auth.can(p))) {
        el.innerHTML = await noAccess(route.perm);
      } else {
        const updated = await route.view.code?.();
        // Someone already went on to another page while this one's code was coming: don't start it at all.
        if (token !== renderToken) return;
        // Nothing has been typed in a tab that just opened: get the new version straight away. Otherwise ask, so
        // whatever is still being saved finishes first.
        if (updated && !auth.recovering && shownPath === null) return void (await reloadFresh());
        if (updated && !auth.recovering) {
          el.replaceChildren(codeCard(true));
          el.querySelector('button').onclick = () => reloadFresh();
        } else await route.view(el, { ...ctx, params, rerender: render, quiet });
      }
    } catch (err) {
      if (isCodeError(err)) {
        console.warn(err);
        el.replaceChildren(codeCard(false));
        // A reload, because some browsers remember a file that failed. Files that don't fit together: fetch them all anew.
        el.querySelector('button').onclick = () => (err instanceof SyntaxError ? reloadFresh() : location.reload());
      } else el.innerHTML = loadError(err);
    }
    if (token !== renderToken) return;
    const app = document.getElementById('app');
    const typeOn = carryTyping(app, el, who);   // someone was typing while this was drawn: it moves over
    const here = location.hash.split('?')[0];
    const same = shownAt === here;
    shownAt = here;
    const stayOn = keepSections(app, el, same);
    if (same) keepHeight();   // the same page drawn again stays where it is
    showIn(app, path, el);
    pageShownTo(who);
    pageFor(auth.user?.id);
    typeOn();
    stayOn();
    restoreTyping(el);
    places.shown();
    onRender?.();
    if (shownPath === null && auth.signedIn) fetchNextPages();
  };

  // Leaving a page with unsaved changes asks first; "Stay" puts the address back. While the question is up the address
  // is already the new one (so Back and Forward stay in order) and can change again: "Leave" goes to the newest, and
  // coming back to this page's own address takes the question away.
  let reverting = false;
  window.addEventListener('hashchange', async (e) => {
    places.heard();
    if (reverting) {
      reverting = false;
      places.stayed();
      return;
    }
    if (leaving && location.hash === leaving.from) return void (places.stayed(), leaving.stop());
    if (unsaved()) {
      if (leaving) return;
      const question = new AbortController();
      const mine = { from: new URL(e.oldURL).hash, stop: () => ((leaving = null), question.abort()) };
      leaving = mine;
      const leave = await askLeave(question.signal);
      if (leaving !== mine) return;   // taken away: see above
      leaving = null;
      if (!leave) {
        reverting = true;
        location.hash = mine.from;
        return;
      }
      releaseGuard();
      dropDraftsOf(mine.from);
    }
    const drawn = render();
    places.moved();   // to the top; Back returns to where they were, once the page is drawn
    drawn.then(returnToPlace);   // a link up to a page ("‹ Workbench") does too
  });
  render();
  return render;
}
