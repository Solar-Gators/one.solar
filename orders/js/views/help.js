/**
 * Help (help/, for all of one.solar): "Your first week" for each of your roles (built in, U-1), what each app
 * you can open is for, then the team's own instructions, written in Admin → one.solar → Banner & messages.
 */
import { auth } from '../auth.js';
import { esc, renderRichText } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { appIcon } from '../../../shared/icons.js';
import { APPS as HUB_APPS } from '../../../hub/apps.js';
import '../textPictures.js';   // pictures in its texts

/** What each built-in role does first. {path} becomes a one.solar link. */
export const FIRST_WEEK = {
  member: ['Member', [
    'Pick your subsystem in <a href="{account/}">My account</a> if you haven’t: until then you can look at Workbench but not change it. Its lead tells you what needs doing.',
    'Ask for parts with a <a href="{orders/#/new}">New request</a>: one vendor per request, a link and price for every item.',
    'Keep an eye on <a href="{orders/#/requests}">Requests</a>: you get a message when yours is approved, ordered or sent back.',
    'See what is assigned to you in <a href="{projects/}">Workbench → My work</a>, and keep the status of your items up to date.',
    'Look up a wire, connector or pin in <a href="{gatorwire/}">GatorWire</a>, or by name in the search (Ctrl+K). Everyone can look; to change the wiring, ask for access there.',
    'Answer invitations and check in at meetings in <a href="{events/}">Events</a>.',
    'Fill out your self-eval in <a href="{evals/}">Solar Evals</a> when your Chief Engineer asks for it.',
    'Pick which emails and Teams messages you get on <a href="{account/}">My account</a>.',
  ]],
  ce: ['Chief Engineer', [
    'Approve or send back requests in the <a href="{orders/#/approvals}">Queue</a>. Requests approved by the person who made them are marked “Self-approved”.',
    'Accept new people waiting on <a href="{}">Today</a> (once they have confirmed their email).',
    'Start evaluations for your members in <a href="{evals/}">Solar Evals</a>.',
  ]],
  subsystem_lead: ['Subsystem Lead', [
    'Open your subsystem’s Space in <a href="{projects/#/projects/all}">Workbench</a>. Look at what is overdue and what has no owner, and fix the dates that are wrong.',
    'Give new people a first item. Your <a href="{inbox/#/inbox/updates}">Inbox</a> says when someone joins your subsystem.',
    'Post an update on your Space’s Overview (On track, At risk or Off track) so the Chief Engineers don’t have to ask.',
    'Link each parts request to the item that needs it. The item then shows whether the part has arrived.',
    'Leaving the role? Use Hand over in <a href="{account/}">My account</a>: once for the role, once for what you still hold.',
  ]],
  integration_pm: ['Integration Project Manager', [
    'Open the <a href="{projects/#/projects/timeline}">Timeline</a> of every Space, and look for work that waits on another subsystem.',
    'Agree on dates with the subsystem leads, and add a dependency where one item has to wait for another.',
    'Go through what is late or blocked each week in <a href="{projects/#/projects/dashboards}">Dashboards</a>.',
  ]],
  inventory_manager: ['Inventory manager', [
    'See what is running low in <a href="{inventory/}">Inventory</a>, and ask for more with a <a href="{orders/#/new}">New request</a>.',
    'Receive parts as they arrive and give each one a place, so people can find it.',
    'Count one shelf or cabinet a week and correct the numbers.',
  ]],
  treasurer: ['Treasurer', [
    'Order approved requests from the <a href="{orders/#/treasurer}">Queue</a>, and mark each one ordered with its ticket number.',
    'Somebody paid for something themself? Once the department has paid them, mark it under Owed to people in <a href="{finances/#/finances/purchases}">Finances</a>.',
    'Keep <a href="{finances/}">Finances</a> up to date: steps, budgets, and purchases made outside the site.',
  ]],
  coordinator: ['Business Coordinator', [
    'Work the <a href="{sponsors/}">Sponsors board</a>: claim a sponsor, log each contact, and move cards as talks go on.',
  ]],
  eboard: ['E-board', [
    'Accept new people waiting on <a href="{}">Today</a>.',
    'See where money and sponsors stand in <a href="{finances/}">Finances</a> and <a href="{sponsors/}">Sponsors</a>. You can change things there too.',
  ]],
  admin: ['Admin', [
    'People, roles and deactivation are in <a href="{people/#/people}">People</a>.',
    'Check <a href="{admin/#/admin/diagnostics}">Admin → Diagnostics</a> after each release for errors and problem reports.',
  ]],
};

/** "Your first week" for the given roles (Member's list is shown to everyone on the team). */
export function firstWeekHTML(roles, url = appUrl) {
  const keys = ['member', ...roles.filter((r) => r !== 'member' && FIRST_WEEK[r])];
  const link = (html) => html.replace(/\{([^}]*)\}/g, (_, path) => esc(url(path)));
  return keys.map((k) => {
    const [label, steps] = FIRST_WEEK[k];
    return `<h3>${esc(label)}</h3><ul>${steps.map((text) => `<li>${link(text)}</li>`).join('')}</ul>`;
  }).join('');
}

/** Can this person open a home-screen app? (hub/apps.js access: 'public', 'signedIn' or a list of permissions.) */
const canOpen = (a) => a.access === 'public' || a.access === 'signedIn' || (Array.isArray(a.access) && a.access.some((p) => auth.can(p)));

/** "The apps": one line on each app this person can open, linked. */
export function appsHTML(url = appUrl) {
  const apps = HUB_APPS.filter((a) => a.section === 'apps' && canOpen(a));
  return `<dl class="help-apps">${apps.map((a) => `<div><dt>${appIcon(a.id)} <a href="${esc(/^https?:/.test(a.href) ? a.href : url(a.href))}">${esc(a.name)}</a></dt><dd>${esc(a.blurb || '')}</dd></div>`).join('')}</dl>`;
}

/** 139: what people have, and where it goes in Workbench. */
const WHERE = [
  ['A test result or a decision', 'Write it as a comment (Enter posts it, Shift+Enter starts a new line), then press "Pin" under it. It stays under Pinned at the top of the item.'],
  ['A photo', 'Paste it or drop it anywhere on the item. On a phone: "Add a photo" next to Comment.'],
  ['A picture in a comment or a description', 'Paste it or drop it in the box, or press the picture button over it. Click it to size it.'],
  ['A CAD folder on your computer or a shared drive', 'Paste its path (like C:\\Team\\Battery Pack) under Files & links. Others press "Copy path".'],
  ['A Teams or SharePoint file', 'Paste its link under Files & links, or put the item\'s key (like BAT-12) in the file\'s name and it shows up on its own.'],
  ['A part, an order or a web shop', 'Paste its link under Files & links. Orders and Inventory parts show how they are right now.'],
  ['"I\'m waiting for someone"', 'Press "Waiting on…" at the top of the item and say who and until when. It shows on the card too.'],
  ['Meeting notes', 'Write them as a comment, and make an item for each thing someone has to do. Type @ to tell them.'],
];

export async function renderHelp(el, { config }) {
  const own = String(config.appearance?.helpText || '').trim();
  el.innerHTML = `
    <div class="page-header"><div><h1>Help</h1></div></div>
    ${auth.isFormer ? `<section class="card help-page" id="help-former">
      <h2>Your access has ended</h2>
      <p>Your account was moved to former members, so the team's apps aren't available to you any more. Everything you did is still there, with your name on it.</p>
      <p>If this is a mistake, ask an Admin to reactivate you.</p>
    </section>` : auth.isGuest ? `<section class="card help-page" id="help-waiting">
      <h2>Waiting to be let in</h2>
      <p>one.solar is where the Solar Gators order parts, plan work, run events and keep track of the team. It opens once someone on the team accepts your account.</p>
      <ol><li><strong>Confirm your email.</strong> Click the link in the message one.solar sent you.</li>
        <li><strong>Tell a Chief Engineer or an Admin that you signed up.</strong> They accept you on Today, their first page. Your subsystem lead can pass it on.</li>
        <li><strong>Come back here and reload.</strong> The apps show up on the left, and this page lists what to do in your first week.</li></ol>
      <p class="muted small">Not on the team yet? Come to a meeting first and say hello; whoever runs it can point you to the right person.</p>
    </section>` : `<section class="card help-page first-week" id="first-week">
      <h2>Your first week</h2>
      ${firstWeekHTML(auth.user?.roles || [])}
      <p class="muted small">Something not working? Use <strong>Report a problem</strong> in your account menu.</p>
    </section>
    ${auth.isGuest ? '' : `<section class="card help-page" id="help-where">
      <h2>Where do I put…?</h2>
      <p>Open the work item it's about (or make one), then:</p>
      <dl class="help-apps">${WHERE.map(([what, where]) => `<div><dt>${esc(what)}</dt><dd>${esc(where)}</dd></div>`).join('')}</dl>
      <p style="margin-top:14px">Can't find it again? Search (Ctrl+K). It looks in everything written in an item and says where it found it.</p>
    </section>`}
    <section class="card help-page" id="help-apps">
      <h2>The apps</h2>
      <p class="muted small">Every app uses the same one.solar account. Press <kbd>Ctrl</kbd> + <kbd>K</kbd> (Mac: <kbd>⌘</kbd> + <kbd>K</kbd>) anywhere to find a request, part, person, wire or page.</p>
      ${appsHTML()}
    </section>`}
    ${
      own
        ? `<section class="card help-page">${renderRichText(own, { pictures: 'text' })}</section>`
        : auth.can('site.customize')
          ? '<div class="empty">Add the team\'s own instructions in <a href="../admin/#/admin/text">Admin → one.solar → Banner &amp; messages</a>; they show here for everyone.</div>'
          : ''
    }`;
}
