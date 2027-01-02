/**
 * "My account": name, role, notifications, change password, sign out. Also the password-reset landing page.
 * Saving one card draws the page again; what's typed in the others moves over (data-typing, keepTyping.js). Their names start
 * with "~", so none of it, passwords least of all, is kept anywhere but in the page itself.
 */
import { homePath } from '../appMode.js';
import { api } from '../api.js';
import { handOver } from './handOver.js';
import { auth } from '../auth.js';
import { esc, errorBox, fmtDate, setFlash, takeFlash } from '../ui.js';
import { accountOrgSection } from './peopleOrg.js';
import { pm } from '../projects/api.js';
import { openPicker } from './projects/pick.js';
import { saved, typed } from '../keepTyping.js';
import { renderRoleNotes, notesHref } from './roleNotes.js';
import { ask } from '../../../shared/ask.js';
import { pushHere, turnOffHere, turnOnHere } from '../../../shared/push.js';
import { device, deviceName, howTo, stepsHtml, installApp, canInstall, thisOne, unblock } from '../../../shared/install.js';
import { maySignOut } from '../../../shared/forget.js';
import { mayUseAi } from './ai/core.js';
import { againIn, loadError } from '../tryAgain.js';

/** Messages that also sit in the Inbox, under Waiting on you, until they're done (my_inbox): that can't be turned off. */
const ALWAYS_IN_INBOX = ['submitted', 'ready_to_order', 'changes_requested', 'event_invite', 'event_schedule', 'event_poll'];
/** 113: messages that are also an update in the Inbox unless you say no, and which of them are, when it isn't all. Kept in notify_events as "inbox". */
const INBOX_CHOICE = { approved: '', ordered: '', rejected: '', cancelled: '', received: '', request_update: "when it's rejected, cancelled or arrives", sponsor_update: "when you're made the lead" };
/** 101: Workbench's messages, one by one: [kind, wording, by email / Teams unless you say no]. Kept in pm_prefs.notify. */
const WORKBENCH = [['assigned', 'Something is assigned to you', true], ['mentioned', 'Someone mentions you', true], ['review', 'Someone asks for your approval, or decides on a request you made', true],
  ['due', 'Something of yours is due tomorrow, today, or overdue', true], ['dependency', "What you were waiting on is finished or here, or an order for it isn't coming", true], ['automation', 'A Space rule sends you a message', true],
  ['comment', "A comment on something you're on", false], ['status', "A status change on something you're on", false], ['updated', "Dates, priority or owner change on something you're on", false]];

function passwordForm(buttonLabel) {
  return `
    <form id="password-form" novalidate>
      <div class="field"><label for="a-pass">New password</label>
        <input id="a-pass" data-typing="~account-pass" name="password" type="password" autocomplete="new-password" minlength="8"></div>
      <div class="field"><label for="a-pass2">Confirm new password</label>
        <input id="a-pass2" data-typing="~account-pass2" name="confirm" type="password" autocomplete="new-password"></div>
      <div id="password-errors"></div>
      <button type="submit" class="btn">${buttonLabel}</button>
    </form>`;
}

function bindPasswordForm(el, onDone) {
  const form = el.querySelector('#password-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { password, confirm } = Object.fromEntries(new FormData(form));
    const errors = el.querySelector('#password-errors');
    errors.innerHTML = '';
    if (password.length < 8) return (errors.innerHTML = errorBox(new Error('Password must be at least 8 characters.')));
    if (password !== confirm) return (errors.innerHTML = errorBox(new Error('Passwords do not match.')));
    try {
      await auth.updatePassword(password);
      typed('~account-pass');
      typed('~account-pass2');
      onDone();
    } catch (err) {
      errors.innerHTML = errorBox(err);
    }
  });
}

/** A UF address (also @something.ufl.edu): turned off soon after graduation. */
export const SCHOOL_EMAIL = /@([\w-]+\.)*ufl\.edu$/i;

/**
 * The messages this person can get, worded for them, grouped by the app they come from.
 * Events' messages go by email unless the team turned that off (`onByDefault`), the reminder an hour before (153) on Teams too. Invitations,
 * shifts and polls go to Teams once an Admin ticks it (187).
 */
export function myEvents(config) {
  const me = auth.user.id;
  const namedInRule = (config.workflow?.rules || []).some((r) => !r.disabled && (r.then?.people || []).includes(me));
  const approver = auth.can('request.review') || auth.can('workflow.edit') || namedInRule;
  const orders = (e) => ({ ...e, app: 'Orders' });
  return [
    approver && orders({ key: 'submitted', mine: 'A request needs your approval' }),
    auth.can('request.order') && orders({ key: 'ready_to_order', mine: 'A request is approved and ready to order' }),
    orders({ key: 'approved', mine: 'Your request was approved' }),
    orders({ key: 'changes_requested', mine: 'Changes were requested on your request' }),
    orders({ key: 'rejected', mine: 'Your request was rejected' }),
    orders({ key: 'cancelled', mine: approver || auth.can('request.order') ? 'Your request was cancelled, or somebody cancelled theirs after you approved it or before you ordered it' : 'Your request was cancelled' }),
    orders({ key: 'ordered', mine: 'Your request was ordered' }),
    orders({ key: 'received', mine: 'Your request arrived' }),
    (config.ledger?.showStepsInOrders === 'requester' || config.ledger?.showStepsInOrders === 'team') &&
      orders({ key: 'purchase_step', mine: 'Your approved request (or one you watch) moves to another purchasing step, e.g. "Request sent"' }),
    orders({ key: 'items_changed', mine: 'The Treasurer changed the items on your request (e.g. something was out of stock)' }),
    orders({ key: 'request_update', mine: 'A request you watch changes status' }),
    (auth.can('projects.view') || auth.can('projects.create') || auth.can('projects.manage')) && { app: 'Workbench', key: 'project_update', mine: 'All Workbench messages' },
    { app: 'Events', key: 'event_invite', mine: "You're invited to an event, or an event is moved or cancelled", onByDefault: ['email'] },
    Number(config.schemaVersion) >= 153 && { app: 'Events', key: 'event_reminder', mine: 'An event you\'re invited to starts in an hour (when its host asked for reminders)', onByDefault: ['email', 'teams'] },
    { app: 'Events', key: 'event_schedule', mine: 'You were put on a shift, or a shift you signed up for changed', onByDefault: ['email'] },
    config.notifications?.push && { app: 'Events', key: 'event_poll', mine: 'Someone asks when you\'re free, or a time was picked', onByDefault: ['email'] },
    Number(config.schemaVersion) >= 201 && (auth.profile?.roles || []).some((r) => !['member', 'guest', 'alumni'].includes(r)) && { app: 'Events', key: 'event_date_late', mine: 'A team date of your role is late', onByDefault: ['email'] },
    (auth.can('sponsors.view') || auth.can('sponsors.edit')) && { app: 'Sponsors', key: 'sponsor_update', mine: "You're made the lead for a sponsor, or a card you watch moves or gets a note" },
    { app: 'Solar Evals', key: 'eval_update', mine: "Someone submits a self-eval to you, you're asked for input on an eval, or your own eval / eval meeting is ready" },
  ].filter(Boolean);
}

const many = (n) => `${n} thing${n === 1 ? '' : 's'}`;
/** "Workbench items, sponsors and events" */
function whatKinds({ groups, others }) {
  const kinds = new Set([...groups, ...others].map((g) => (g.kind === 'finished' ? 'eval' : g.kind)));
  const words = [['space', 'Spaces you lead'], ['builder', 'lists of builders'], ['making', 'requests to make'], ['item', 'Workbench items'], ['sponsor', 'sponsors'], ['request', 'orders'], ['eval', 'evaluations'], ['event', 'events']].filter(([k]) => kinds.has(k)).map(([, w]) => w);
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** The roles I have, each with its notes (116) and "Hand over…" (109: it moves right away); then roles I had, to finish or read my notes. 
 * Below them what I still hold, whether I have a role or not (150). Hidden for people with none of these. */
async function rolesCard(el, config, rerender) {
  const card = el.querySelector('#roles-card');
  const hasNotes = Number(config.schemaVersion) >= 116;
  let mine;
  let notes;
  let held;
  try {
    [mine, { mine: notes }, held] = await Promise.all([api.myPositions(), hasNotes ? api.myRoleNotes() : { mine: [] }, Number(config.schemaVersion) >= 150 ? api.handOverList(auth.user.id) : null]);
  } catch (err) {
    card.hidden = false;
    againIn(card, () => rolesCard(el, config, rerender));
    card.innerHTML = `<h2>Your roles</h2>${loadError(err, 'your roles')}`;
    return;
  }
  const positions = mine?.positions || [];
  const had = notes.filter((n) => !n.holds);
  if (!positions.length && !had.length && !held?.n) return;
  card.hidden = false;
  const leads = positions.filter((p) => p.sub).length;
  const count = (p) => notes.find((n) => n.role === p.role && n.sub === p.sub)?.others || 0;
  card.innerHTML = `<h2>${positions.length || had.length ? 'Your roles' : 'What you still hold'}</h2>
    ${positions.length ? `<p class="muted small">${hasNotes ? 'Keep notes for whoever has your role after you, any time of the year. ' : ''}Handing a role over moves it to your successor right away. You don't keep it. Everything else about your account stays the same.</p>` : ''}
    ${positions.map((p, i) => { const next = mine.people.find((x) => x.id === p.to)?.name; const n = count(p); return `<div class="ns-row"><strong>${esc(p.label)}</strong><span class="muted small">${[
      n && `${n} note${n === 1 ? '' : 's'} from before you`, next && `Goes to ${esc(next)} when the season changes`].filter(Boolean).join(' · ')}</span>
      <div>${hasNotes ? `<a class="btn btn-sm" href="${notesHref(p.role, p.sub)}" aria-label="Notes for ${esc(p.label)}">Notes</a>` : ''}
        <button type="button" class="btn btn-sm" data-give="${i}" aria-haspopup="listbox" aria-label="Hand over ${esc(p.label)}">Hand over…</button></div></div>`; }).join('')}
    ${had.map((n) => `<div class="ns-row" data-had><strong>${esc(n.label)}</strong><span class="muted small">Not your role any more${n.until ? `. You can finish your notes until ${fmtDate(n.until)}` : ''}</span>
      <div><a class="btn btn-sm" href="${notesHref(n.role, n.sub)}">${n.until ? (n.written ? 'Finish your notes' : 'Leave notes') : 'Read your notes'}</a></div></div>`).join('')}
    ${held?.n ? `<div class="ns-row"><strong>${positions.length || had.length ? 'What you still hold' : many(held.n)}</strong><span class="muted small">${positions.length || had.length ? `${many(held.n)}: ` : ''}${esc(whatKinds(held))}</span>
      <div><button type="button" class="btn btn-sm" data-hand-over aria-label="Hand over what you still hold">Hand over…</button></div></div>` : ''}
    <div id="roles-errors"></div>`;
  card.querySelector('[data-hand-over]')?.addEventListener('click', async () => {
    if (await handOver(auth.user.id, '', { again: rerender })) await rerender();
  });
  card.querySelectorAll('[data-give]').forEach((b) => b.addEventListener('click', async () => {
    const p = positions[b.dataset.give];
    const to = await openPicker(b, { label: `Who becomes ${p.label}?`, value: '', search: true, placeholder: 'Type a name', width: 260, options: mine.people.map((x) => ({ value: x.id, label: x.name })) });
    if (!to) return;
    const name = mine.people.find((x) => x.id === to).name;
    if (!(await ask({ title: `Make ${name} ${p.label} now?`, ok: 'Hand over the role', danger: true,
      text: `You stop being ${p.label} right away${p.sub && leads > 1 ? ", and you're taken out of that subsystem. You keep the others" : ''}. Only ${name} or an Admin can give it back.${hasNotes ? '\n\nNext you can leave them notes, if you like.' : ''}` }))) return;
    b.disabled = true;
    try {
      await api.handOverRoleNow(p.role, p.sub, to);
      await auth.refresh();
      setFlash(`${name} is now ${p.label}. They'll see it in their Inbox.`);
      if (hasNotes) location.hash = `${notesHref(p.role, p.sub)}&handed=1`;
      else await rerender();
    } catch (err) {
      card.querySelector('#roles-errors').innerHTML = errorBox(err);
      b.disabled = false;
    }
  }));
}

export async function renderAccount(el, { config, params, rerender }) {
  const role = params?.query?.get('notes');   // #/account?notes=treasurer: that role's notes (116)
  if (role && Number(config.schemaVersion) >= 116) return renderRoleNotes(el, { role, handed: params.query.has('handed'), rerender });
  const user = auth.user;
  const notify = config.notifications || {};
  // 052: a UF address stops working soon after graduation, so alumni (and former members) are asked to switch.
  const schoolEmail = SCHOOL_EMAIL.test(user.email || '');
  const leaving = schoolEmail && (auth.isFormer || auth.signedUpAsAlum || ['alum', 'pending'].includes(await api.myAlumStatus(user.id)));
  const workbench = myEvents(config).some((e) => e.key === 'project_update') && Number(config.schemaVersion) >= 51;
  const pmPrefs = workbench ? (await pm.prefs().catch(() => [])).find((p) => p.user_id === user.id) || { notify: {}, hours_per_week: null } : null;
  el.innerHTML = `
    ${takeFlash()}
    <div class="page-header"><div><h1>My account</h1></div>
      <button type="button" class="btn btn-sm" id="sign-out">Sign out</button></div>
    <div class="account-page">
      <section class="card">
        <h2>Profile</h2>
        <form id="profile-form" novalidate>
          <div class="field"><label for="a-name">Full name</label>
            <input id="a-name" data-typing="~account-name" name="full_name" type="text" value="${esc(user.full_name)}" autocomplete="name"></div>
          <dl class="meta-grid compact">
            <div><dt>Email</dt><dd>${esc(user.email)}</dd></div>
            <div><dt>Role</dt><dd>${esc(auth.roleLabel)}</dd></div>
          </dl>
          <div id="profile-errors"></div>
          <button type="submit" class="btn btn-primary" hidden>Save profile</button>
        </form>
      </section>
      <section class="card" id="org-card"><h2>Division &amp; subsystems</h2><p class="muted small" role="status">Loading…</p></section>
      <section class="card" id="email">
        <h2>Email address</h2>
        ${schoolEmail && leaving ? `<div class="alert alert-warning"><strong>Switch to a personal email.</strong> UF turns off
          ${esc(user.email)} soon after you graduate. After that you couldn't sign in or reset your password, and
          messages from the team wouldn't reach you.</div>` : ''}
        <form id="email-form" novalidate>
          <div class="field"><label for="a-email">New email address</label>
            <input id="a-email" data-typing="~account-email" name="email" type="email" autocomplete="email" placeholder="you@example.com">
            <div class="hint">${schoolEmail && !leaving
              ? 'Graduating soon? Switch to a personal address before your UF one is turned off, so you keep your account as an alum.'
              : 'We send a link to the new address. Your email changes once you click it.'}</div></div>
          <div id="email-errors"></div>
          <button type="submit" class="btn${schoolEmail && leaving ? ' btn-primary' : ''}">Change email</button>
        </form>
      </section>
      <section class="card" data-spot="notify-table">
        <h2>Notifications</h2>
        <p class="muted small">${notify.enabled
          ? `Email and Teams messages go to <strong>${esc(user.email)}</strong>. Untick anything you don't want; changes save right away.`
          : 'Email and Teams messages are turned off for the whole team right now. Your choices here apply once they are turned on.'}</p>
        <div id="push-devices" data-spot="push" hidden></div>
        <div id="notify-table"></div>
        <div id="notify-errors"></div>
        <p class="muted small" id="notify-saved" hidden>Saved.</p>
      </section>
      ${pmPrefs ? `<section class="card">
        <h2>Hours for the team</h2>
        <form id="hours-form" novalidate><div class="field" style="max-width:260px"><label for="pf-hours">Hours a week you have (optional)</label>
          <input id="pf-hours" data-typing="~account-hours" name="hours" type="number" min="0" max="168" step="1" value="${esc(pmPrefs.hours_per_week ?? '')}">
          <div class="hint">Only used in Workbench, to show when someone has more planned than they have time for.</div></div>
          <div id="hours-errors"></div>
          <button type="submit" class="btn">Save hours</button></form>
      </section>` : ''}
      ${Number(config.schemaVersion) >= 130 && mayUseAi() ? `<section class="card">
        <h2>Your AI</h2>
        <p class="muted">Connect the AI you already use, like ChatGPT, Claude or Gemini, so you can ask it about your work on one.solar. It never sees or does more than you can.</p>
        <a class="btn" href="#/account/ai">Open Your AI</a>
      </section>` : ''}
      <section class="card">
        <h2>Change password</h2>
        ${passwordForm('Update password')}
      </section>
      <section class="card" id="roles-card" hidden></section>
    </div>`;

  if (Number(config.schemaVersion) >= 109) rolesCard(el, config, rerender);   // fills in after loading
  const name = el.querySelector('#a-name');   // Save is there once the name is another one
  name.addEventListener('input', () => (name.form.querySelector('[type="submit"]').hidden = !name.value.trim() || name.value.trim() === (user.full_name || '').trim()));
  accountOrgSection(el, config);   // 056: your division & subsystems (fills in after loading)
  el.querySelector('#email-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = e.target.email.value.trim().toLowerCase();
    const errors = el.querySelector('#email-errors');
    errors.innerHTML = '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return (errors.innerHTML = errorBox(new Error('Enter a valid email address.')));
    if (email === (user.email || '').toLowerCase()) return (errors.innerHTML = errorBox(new Error('That\'s already your email address.')));
    const button = e.target.querySelector('button');
    button.disabled = true;
    try {
      const changed = await auth.changeEmail(email);
      typed('~account-email');
      setFlash(changed ? `Your email is now ${email}.`
        : `Almost done: we sent a link to ${email}. Click it to finish the change. (If you also get one at your old address, click that one too.)`);
      await rerender();
    } catch (err) {
      errors.innerHTML = errorBox(/already been registered|already registered/i.test(err.message)
        ? new Error('Another one.solar account already uses that email address.') : err);
      button.disabled = false;
    }
  });

  el.querySelector('#profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sent = e.target.full_name.value;
    try {
      await api.updateMyProfile(sent.trim());
      saved('~account-name', sent);
      await auth.refresh();
      setFlash('Profile saved.');
      await rerender();
    } catch (err) {
      el.querySelector('#profile-errors').innerHTML = errorBox(err);
    }
  });

  // ---- Notifications: an overall switch per channel, then one row per event ----
  // Push (189) once an Admin turned it on for the team; an Admin sees it before that, to try it.
  const push = notify.push && !auth.isGuest && !auth.isFormer && (notify.enabled && notify.push.on || auth.can('site.admin'));
  const CHANNELS = [['email', 'Email', 'notify_email'], ['teams', 'Teams', 'notify_teams'], push && ['push', 'Push', 'notify_push']].filter(Boolean);
  const WAYS = push ? 'Email, Teams and push' : 'Email and Teams';
  const choices = structuredClone(user.notify_events || {});
  const events = myEvents(config);
  const teamOn = (ev, ch) => {
    const e = events.find((x) => x.key === ev);
    return e?.onByDefault?.includes(ch) ? notify.events?.[ev]?.[ch] !== false : notify.events?.[ev]?.[ch] === true;
  };
  const mineOn = (ev, ch) => choices[ev]?.[ch] !== false;
  const wb = structuredClone(pmPrefs?.notify || {});
  const wbOn = (kind, where) => (where === 'inapp' ? wb[kind]?.inapp !== false : wb[kind]?.email ?? WORKBENCH.find(([k]) => k === kind)[2]);

  /** One row per kind: in the Inbox (its Updates), and one choice for email and Teams together, sent by the channels ticked above it. */
  const workbenchRows = () => {
    const none = !CHANNELS.some(([ch, , col]) => teamOn('project_update', ch) && mineOn('project_update', ch) && user[col] !== false);
    return WORKBENCH.map(([k, label]) => `<tr class="notify-sub"><td>${esc(label)}</td>
      <td class="center"><input type="checkbox" data-wb="${k}" data-where="inapp" aria-label="Inbox: ${esc(label)}" ${wbOn(k, 'inapp') ? 'checked' : ''}></td>
      <td class="center" colspan="${CHANNELS.length}"><input type="checkbox" data-wb="${k}" data-where="email" aria-label="${WAYS}: ${esc(label)}" ${wbOn(k, 'email') ? 'checked' : ''}
        ${none ? `disabled title="Workbench messages are off for ${WAYS.toLowerCase().replace('teams', 'Teams')}"` : ''}></td></tr>`).join('');
  };
  const drawNotify = () => {
    const box = (checked, attrs, disabled, title = '') =>
      `<input type="checkbox" ${attrs} ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} ${title ? `title="${esc(title)}"` : ''}>`;
    el.querySelector('#notify-table').innerHTML = `
      <div class="table-wrap flat"><table class="table events-table">
        <thead><tr><th></th><th class="center">Inbox</th>${CHANNELS.map(([, label]) => `<th class="center">${label}</th>`).join('')}</tr></thead>
        <tbody>
          <tr class="notify-all"><td><strong>All messages</strong><div class="muted small">Turn a channel off completely</div></td><td></td>
            ${CHANNELS.map(([ch, label, col]) => `<td class="center">${box(user[col] !== false, `data-all="${ch}" aria-label="All ${label}"`, false)}</td>`).join('')}</tr>
          ${events
            .map(
              (ev, i) => `${ev.app !== events[i - 1]?.app ? `<tr class="group-row notify-app"><th colspan="${CHANNELS.length + 2}" scope="rowgroup">${esc(ev.app)}</th></tr>` : ''}<tr><td>${esc(ev.mine)}${INBOX_CHOICE[ev.key] ? `<div class="muted small">Inbox: ${esc(INBOX_CHOICE[ev.key])}</div>` : ''}</td><td class="center muted small">${ALWAYS_IN_INBOX.includes(ev.key) ? 'Always'
                : ev.key in INBOX_CHOICE ? box(mineOn(ev.key, 'inbox'), `data-ev="${ev.key}" data-ch="inbox" aria-label="Inbox: ${esc(ev.mine)}"`, false) : ev.key === 'project_update' ? '' : '—'}</td>
                ${CHANNELS.map(([ch, label, col]) => {
                  const off = !teamOn(ev.key, ch);
                  return `<td class="center">${
                    off ? `<span class="muted small" title="Your leads turned ${label} off for this message">—</span>`
                      : box(mineOn(ev.key, ch), `data-ev="${ev.key}" data-ch="${ch}" aria-label="${esc(label)}: ${esc(ev.mine)}"`, user[col] === false)
                  }</td>`;
                }).join('')}</tr>${ev.key === 'project_update' && pmPrefs ? workbenchRows() : ''}`
            )
            .join('')}
        </tbody>
      </table></div>
      <p class="muted small">"Always": it's in your Inbox until it's done. — means that message isn't sent that way (your leads choose in Admin → Notifications). You're never told about your own changes, and bulk edits don't send email.</p>`;
  };

  const saveNow = async (fn) => {
    try {
      await fn();
      el.querySelector('#notify-errors').innerHTML = '';
      el.querySelector('#notify-saved').hidden = false;
    } catch (err) {
      el.querySelector('#notify-errors').innerHTML = errorBox(err);
    }
  };
  el.querySelector('#notify-table').addEventListener('change', async (e) => {
    const t = e.target;
    if (t.dataset.all === 'push') {
      await saveNow(async () => {
        await api.updateMyPush(t.checked);
        user.notify_push = t.checked;
      });
      drawNotify();
    } else if (t.dataset.all) {
      const email = el.querySelector('[data-all="email"]').checked;
      const teams = el.querySelector('[data-all="teams"]').checked;
      await saveNow(async () => {
        await api.updateMyNotificationPrefs(email, teams);
        Object.assign(user, { notify_email: email, notify_teams: teams });
      });
      drawNotify();
    } else if (t.dataset.wb) {
      const { wb: kind, where } = t.dataset;
      wb[kind] = { ...(wb[kind] || {}), [where]: t.checked };
      await saveNow(() => pm.savePrefs({ notify: wb }));
    } else if (t.dataset.ev) {
      const { ev, ch } = t.dataset;
      choices[ev] = { ...(choices[ev] || {}), [ch]: t.checked };
      if (t.checked) delete choices[ev][ch]; // on is the default; only "off" is stored
      if (!Object.keys(choices[ev]).length) delete choices[ev];
      await saveNow(async () => {
        await api.updateMyNotificationEvents(choices);
        user.notify_events = structuredClone(choices);
      });
      if (ev === 'project_update') drawNotify();   // its rows can only be ticked while a channel is on
    }
  });
  drawNotify();
  if (push) pushCard(el.querySelector('#push-devices'), notify);
  el.querySelector('#hours-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = e.target.hours.value;
    try {
      if (v !== '' && !(Number(v) >= 0 && Number(v) <= 168)) throw new Error('Enter 0 to 168 hours, or leave it empty.');
      await pm.savePrefs({ hours_per_week: v === '' ? null : Number(v) });
      saved('~account-hours', v);
      setFlash('Hours saved.');
      await rerender();
    } catch (err) {
      el.querySelector('#hours-errors').innerHTML = errorBox(err);
    }
  });

  bindPasswordForm(el, async () => {
    setFlash('Password updated.');
    await rerender();
  });

  el.querySelector('#sign-out').addEventListener('click', async () => { if (await maySignOut()) await auth.signOut(); });
}

/** "Phones and computers": this device first, with what it needs to get push notifications here, then the others (189). */
async function pushCard(box, notify) {
  box.hidden = false;
  const say = (text) => { box.querySelector('[role="status"]').textContent = text; };
  const draw = async () => {
    let s;
    try { s = await pushHere(); } catch (err) {
      againIn(box, draw);
      box.innerHTML = `<h3>Push notifications</h3>${loadError(err, 'your phones and computers')}`;
      return;
    }
    const d = device(), One = thisOne(d).replace('t', 'T');
    const row = (name, line, button = '') => `<li><div><strong>${esc(name)}</strong><div class="muted small">${line}</div></div>${button}</li>`;
    const here = s.here ? row(One, `${esc(s.here.name)}, since ${fmtDate(s.here.since)}${s.blocked ? `. ${esc(unblock(d))}` : ''}`, '<button type="button" class="btn" data-push-off>Turn off</button>')
      : s.blocked ? row(One, esc(unblock(d)))
        : s.needs === 'browser' ? row(One, 'This browser can\'t show push notifications. Chrome, Edge, Firefox and Safari can.')
          : s.needs ? '' : row(One, esc(deviceName(d)), '<button type="button" class="btn btn-primary" data-push-on>Turn on</button>');
    const how = howTo(d);
    box.innerHTML = `<h3>Push notifications</h3>
      ${notify.enabled && notify.push.on ? '' : '<p class="muted small">Only Admins see this until push notifications are turned on for the team (<a href="../admin/#/admin/notifications">Admin, Notifications</a>). You can turn it on here and send yourself a test there.</p>'}
      ${s.needs === 'app' ? `<p>On an ${d.ipad ? 'iPad' : 'iPhone'} they only work from the app on your Home Screen${d.old ? ', with iOS 16.4 or newer' : ''}:</p>${stepsHtml(how)}${how.way === 'steps' ? '<p class="muted small">Then come back here in the app and turn them on.</p>' : ''}` : ''}
      <ul class="push-list">${here}${s.devices.filter((x) => !x.here).map((x) => row(x.name, `since ${fmtDate(x.since)}`, `<button type="button" class="btn" data-push-remove="${esc(x.id)}" aria-label="Remove ${esc(x.name)}">Remove</button>`)).join('')}</ul>
      ${s.needs !== 'app' && canInstall() ? '<button type="button" class="btn" data-get-app>Get the app</button>' : ''}
      <p class="muted small" role="status"></p>`;
  };
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.getApp !== undefined) return installApp();
    b.disabled = true;
    try {
      let said = '';
      if (b.dataset.pushOn !== undefined) said = await turnOnHere() === 'on' ? 'On. Below you choose what you get.' : 'Your browser was told no, so nothing changed.';
      else if (b.dataset.pushOff !== undefined) { await turnOffHere(); said = 'Off on this one.'; }
      else if (b.dataset.pushRemove) { await api.removePushDevice(b.dataset.pushRemove); said = 'Removed.'; }
      else return;
      await draw();
      say(said);
    } catch (err) {
      b.disabled = false;
      say(err.message);
    }
  });
  await draw();
}

/** Landing page after clicking a password-reset email link. */
export async function renderResetPassword(el) {
  el.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card card">
        <h1>Choose a new password</h1>
        ${passwordForm('Save new password')}
      </div>
    </div>`;
  bindPasswordForm(el, () => {
    setFlash('Password updated. You are signed in.');
    location.hash = `#${homePath()}`;
  });
}
