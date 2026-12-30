/**
 * Admin's front page (#/admin): every setting this person may change, in every app, in seven plain groups. What's on it comes
 * from shared/settings-list.js. On top: the settings used lately (this browser) and anything that needs a look.
 */
import { appTitle } from '../../../shared/icons.js';
import { settingsSearch } from './settingsSearch.js';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, takeFlash } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { settingGroups, settingHref, maySee } from '../../../shared/settings-list.js';
import { latelyUsed } from '../../../shared/spot.js';

const FOLD = 5;   // a longer group shows this many, then "Show all"
const who = () => ({ can: (p) => auth.can(p), member: auth.signedIn && !auth.isGuest });
const opened = new Set();   // groups unfolded here stay open while this tab is

const line = (s) => `<a href="${esc(appUrl(settingHref(s)))}" data-setting="${esc(s.id)}">
  ${['Admin', s.name].includes(s.app) ? '' : `<em>in ${esc(s.app)}</em>`}<b>${esc(s.name)}</b><span>${esc(s.line)}</span></a>`;

function group(g) {
  const fold = g.items.length > FOLD && !opened.has(g.key);
  return `<section class="set-group" data-group="${esc(g.key)}" aria-labelledby="set-g-${esc(g.key)}">
    <h2 id="set-g-${esc(g.key)}">${esc(g.name)}${g.items.length > FOLD ? ` <span class="muted">${g.items.length}</span>` : ''}</h2>
    ${(fold ? g.items.slice(0, FOLD) : g.items).map(line).join('')}
    ${fold ? `<button type="button" data-all="${esc(g.key)}">Show all ${g.items.length}</button>` : ''}</section>`;
}

/** What needs a look, each { text, href }: loads after the page, and says nothing when there's nothing. */
async function needsALook() {
  const people = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const [waiting, errors, unsent] = await Promise.all([
    auth.can('people.accept') ? api.countWaitingToJoin().catch(() => 0) : 0,
    auth.can('site.admin') ? api.countRecentDiagnostics().catch(() => 0) : 0,
    auth.can('site.admin') ? api.retryFailedNotifications({ onlyCount: true }).then((r) => (Number(r?.retried) || 0) + (Number(r?.left_out) || 0)).catch(() => 0) : 0,
  ]);
  return [
    waiting && { text: `${people(waiting, 'person', 'people')} waiting to join`, href: auth.can('users.manage') ? 'people/#/people?show=waiting' : '#waiting' },
    errors && { text: people(errors, 'new error or problem report', 'new errors and problem reports'), href: 'admin/#/admin/diagnostics' },
    unsent && { text: `${people(unsent, 'message', 'messages')} not sent`, href: 'admin/#/admin/notifications?spot=log' },
  ].filter(Boolean);
}

export async function renderAdminFront(el) {
  const groups = settingGroups(who());
  if (!groups.length) return void location.replace('#/admin/roles');   // nothing to change: that page says who to ask
  const lately = latelyUsed(8).filter((s) => maySee(s, who())).slice(0, 3);
  el.innerHTML = `${takeFlash()}
    <div class="page-header"><div><h1>${appTitle('admin', 'Admin')}</h1><p class="subtitle">Everything you can change on one.solar, in one place.</p></div></div>
    ${settingsSearch({ big: true })}
    <div class="set-lately" ${lately.length ? '' : 'hidden'}>
      ${lately.length ? `<span>You used lately</span>${lately.map((s) => `<a href="${esc(appUrl(settingHref(s)))}">${esc(s.name)}</a>`).join('')}` : ''}
      <span class="set-look" role="status"></span></div>
    <div class="set-groups">${groups.map(group).join('')}</div>`;
  el.querySelector('.set-groups').addEventListener('click', (e) => {
    const key = e.target.closest('[data-all]')?.dataset.all;
    if (!key) return;
    opened.add(key);
    const g = groups.find((x) => x.key === key);
    const box = e.target.closest('.set-group');
    box.outerHTML = group(g);
    el.querySelectorAll(`[data-group="${CSS.escape(key)}"] a`)[FOLD]?.focus();   // on from where they were
  });
  needsALook().then((list) => {
    if (!list.length) return;
    el.querySelector('.set-look').innerHTML = `<span>Needs a look</span>${list.map((x) => `<a class="is-warn" href="${esc(appUrl(x.href))}">${esc(x.text)}</a>`).join('')}`;
    el.querySelector('.set-lately').hidden = false;
  });
}
