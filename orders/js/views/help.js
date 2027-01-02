/**
 * Help (help/, for all of one.solar): "Your first week" for each of your roles (firstWeek.js), what each app
 * you can open is for, then the team's own instructions, written in Admin → one.solar → Banner & messages.
 */
import { auth } from '../auth.js';
import { esc, renderRichText } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { appIcon } from '../../../shared/icons.js';
import { setMainAction } from '../../../shared/frame.js';
import { openApps } from '../../../hub/cards.js';
import { firstWeekHTML } from '../firstWeek.js';
import '../textPictures.js';   // pictures in its texts

/** "The apps": one line on each app this person can open, linked, with the names and lines the home screen has now. */
function appsHTML(cards, url = appUrl) {
  const apps = openApps(cards, (p) => auth.can(p));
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
  ['Meeting notes', 'Open the event and type each thing under "What we agreed": who, by when, Enter. It is an item at once; a decision stays on the event.'],
];

export async function renderHelp(el, { config }) {
  const own = String(config.appearance?.helpText || '').trim();
  setMainAction({ label: 'Report a problem', report: true });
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
      ${firstWeekHTML(auth.user?.roles || [], { saved: config.firstWeek, roles: auth.roles })}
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
      ${appsHTML(config.homeScreen)}
    </section>`}
    ${
      own
        ? `<section class="card help-page">${renderRichText(own, { pictures: 'text' })}</section>`
        : auth.can('site.customize')
          ? '<div class="empty">Add the team\'s own instructions in <a href="../admin/#/admin/text">Admin → one.solar → Banner &amp; messages</a>; they show here for everyone.</div>'
          : ''
    }`;
}
