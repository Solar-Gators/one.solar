/**
 * "Your first week" (Help): what each role does first. Every role's list can be changed in Admin → Roles & permissions, and a role the team added gets one
 * there too: app_settings "first_week", { role: text } (191). A role without a text of its own has the standard one below; empty is standard.
 * Written like every text with marks (shared/rich-text.js); a link to a page here is [its name]({path}), so it works wherever the site is.
 */
import { appUrl, ROOT } from '../../shared/onesolar.js';
import { formatText } from '../../shared/rich-text.js';
import { shownRoles } from '../../shared/positions.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const LISTS = {
  member: [
    'Pick your subsystem in [My account]({account/}) if you haven’t: until then you can look at Workbench but not change it. Its lead tells you what needs doing.',
    'Ask for parts with a [New request]({orders/#/new}): one vendor per request, a link and price for every item.',
    'Keep an eye on [Requests]({orders/#/requests}): you get a message when yours is approved, ordered or sent back.',
    'See what is assigned to you in [Workbench → My work]({projects/}), and keep the status of your items up to date.',
    'Look up a wire, connector or pin in [GatorWire]({gatorwire/}), or by name in the search (Ctrl+K). Everyone can look; to change the wiring, ask for access there.',
    'Answer invitations and check in at meetings in [Events]({events/}).',
    'Fill out your self-eval in [Solar Evals]({evals/}) when your Chief Engineer asks for it.',
    'Pick which emails and Teams messages you get on [My account]({account/}).',
  ],
  ce: [
    'Approve or send back requests in the [Queue]({orders/#/approvals}). Requests approved by the person who made them are marked “Self-approved”.',
    'Accept new people waiting on [Today]({}) (once they have confirmed their email).',
    'Start evaluations for your members in [Solar Evals]({evals/}).',
  ],
  subsystem_lead: [
    'Open your subsystem’s Space in [Workbench]({projects/#/projects/all}). Look at what is overdue and what has no owner, and fix the dates that are wrong.',
    'Give new people a first item. Your [Inbox]({inbox/#/inbox/updates}) says when someone joins your subsystem.',
    'Post an update on your Space’s Overview (On track, At risk or Off track) so the Chief Engineers don’t have to ask.',
    'Link each parts request to the item that needs it. The item then shows whether the part has arrived.',
    'Leaving the role? Use Hand over in [My account]({account/}): once for the role, once for what you still hold.',
  ],
  integration_pm: [
    'Open the [Timeline]({projects/#/projects/timeline}) of every Space, and look for work that waits on another subsystem.',
    'Agree on dates with the subsystem leads, and add a dependency where one item has to wait for another.',
    'Go through what is late or blocked each week in [Dashboards]({projects/#/projects/dashboards}).',
  ],
  inventory_manager: [
    'See what is running low in [Inventory]({inventory/}), and press Order all.',
    'Receive parts as they arrive and give each one a place, so people can find it.',
    'Count one shelf or cabinet a week and correct the numbers.',
  ],
  treasurer: [
    'Order approved requests from the [Queue]({orders/#/treasurer}), and mark each one ordered with its ticket number.',
    'Somebody paid for something themself? Once the department has paid them, mark it under Owed to people in the [Queue]({orders/#/treasurer?show=owed}).',
    'Keep [Finances]({finances/}) up to date: steps, budgets, and purchases made outside the site.',
  ],
  coordinator: [
    'Work the [Sponsors board]({sponsors/}): claim a sponsor, log each contact, and move cards as talks go on.',
  ],
  eboard: [
    'Accept new people waiting on [Today]({}).',
    'See where money and sponsors stand in [Finances]({finances/}) and [Sponsors]({sponsors/}). You can change things there too.',
  ],
  admin: [
    'People, roles and deactivation are in [People]({people/#/people}).',
    'Check [Admin → Diagnostics]({admin/#/admin/diagnostics}) after each release for errors and problem reports.',
  ],
};

const STANDARD = Object.fromEntries(Object.entries(LISTS).map(([role, steps]) => [role, steps.map((s) => `- ${s}`).join('\n')]));

/** Nobody in these is on the team, so they have no first week. */
export const hasFirstWeek = (role) => role !== 'guest' && role !== 'alumni';
export const standardFirstWeek = (role) => STANDARD[role] || '';
export const firstWeekOf = (role, saved = {}) => String(saved?.[role] || '').trim() || standardFirstWeek(role);

/** For the box it's written in: links have their whole address there. And back, for what is kept. */
export const toWrite = (text, url = appUrl) => text.replace(/\]\(\{([^}]*)\}\)/g, (_, path) => `](${url(path)})`);
export const toKeep = (text, root = ROOT.href) => text.trim().replaceAll(`](${root}`, '](\u0000').replace(/\(\u0000([^)]*)\)/g, '({$1})');

/** The settings after one role's text was saved: what is empty or as it comes isn't kept, and neither is a role that is gone. */
export function withFirstWeek(saved, role, text, roles, root = ROOT.href) {
  const next = Object.fromEntries(Object.entries(saved || {}).filter(([k]) => k !== role && roles.some((r) => r.key === k)));
  const kept = toKeep(text, root);
  return !kept || kept === standardFirstWeek(role) ? next : { ...next, [role]: kept };
}

/** A text as HTML. Pages of this site open here, everything else in a new tab. */
export const firstWeekText = (text, url = appUrl) => formatText(toWrite(text, url))
  .replace(/<a href="([^"]*)" target="_blank" rel="noopener noreferrer">/g, (link, href) => (href.startsWith(esc(url(''))) ? `<a href="${href}">` : link));

/** For Help: everyone on the team has Member's list, then their other roles', under the names the roles have now. What the E-board does is under the position it came with. mine: role keys; roles: [{ key, label, in_eboard }]. */
export const firstWeekHTML = (mine, { saved = {}, roles = [], url = appUrl } = {}) => {
  const shown = shownRoles(mine, roles);
  const withBoard = shown.length < mine.length && shown.find((r) => roles.some((x) => x.key === r && x.in_eboard));
  return ['member', ...shown.filter((r) => r !== 'member' && hasFirstWeek(r))]
    .map((role) => [role, [firstWeekOf(role, saved), role === withBoard ? firstWeekOf('eboard', saved) : ''].filter(Boolean).join('\n')]).filter(([, text]) => text)
    .map(([role, text]) => `<h3>${esc(roles.find((r) => r.key === role)?.label || role)}</h3>${firstWeekText(text, url)}`).join('');
};
