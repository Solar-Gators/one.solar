/**
 * Events → one event. Everyone invited sees what, when, where and who's hosting, answers the RSVP and checks in.
 * Its hosts (and leads with "See attendance") also get the numbers and the attendance list: pick the columns
 * (sign-in answers too), filter, sort, save the view, download it (CSV or Excel). Hosts check people in by hand,
 * undo a check-in, mark late or excused, and run check-in (the QR screen). Every change is in the log.
 */
import { auth } from '../../auth.js';
import { noteVisit } from '../../../../shared/recent.js';
import { renderAttachments } from '../../attachments.js';
import { activityFeed } from '../../activity.js';
import { esc, fmtDateTime, renderRichText, takeFlash, setFlash, askText } from '../../ui.js';
import { face, kindTile } from '../../../../shared/look.js';
import { icon } from '../../../../shared/icons.js';
import { ask } from '../../../../shared/ask.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { ev } from '../../events/api.js';
import { phase, checkInFrom, checkInTime, whenText, standing, answerText, toCsv, peopleWords, EASIER_SINCE, STANDING_LABELS } from '../../events/core.js';
import { eventStats, answersOf, pct } from '../../events/stats.js';
import { teamDay } from '../../events/slots.js';
import { loadBase, needsDatabase, mayCreate, seesAll, runs, eventHref, standingChip, inviteWords, personName,
  placeOf, attempt, oneByOne, toast, formDialog, remember, downloadFile, downloadXlsx, safeName, invalidate, scheduleHref } from './kit.js';
import { rsvpButtons, bindRsvp } from './home.js';
import { offerPush } from '../../../../shared/push.js';
import { linkBox, bindLinkBox } from './linkbox.js';
import { eventTile, eventFacts, memberFacts, whenChip, fact, ANSWERS, answersBar } from './row.js';
import { lessonCard } from './lessons.js';
import { hasDay, wants } from './dayRows.js';
import { againIn, TRY_AGAIN } from '../../tryAgain.js';
import { placeHtml, bindJoin } from './join.js';
import { addToCalendar, calendarItem } from './calendar.js';
import { peoplePicker, bindPeoplePicker } from './people.js';
import { relatedPanel } from '../../related.js';
import '../../textPictures.js';   // pictures in its texts

const RSVP_WORDS = { yes: 'Going', maybe: 'Maybe', no: 'Can\'t' };
/** The attendance list's columns; sign-in questions are added as q:<id>. */
const BASE_COLUMNS = [
  ['name', 'Name'], ['place', 'Division / subsystem'], ['position', 'Role'], ['status', 'Status'], ['rsvp', 'RSVP'], ['rsvp_note', 'RSVP note'],
  ['time', 'Checked in at'], ['how', 'How'], ['walk_in', 'Walk-in'], ['excused_note', 'Excused because'], ['email', 'Email'],
];
const DEFAULT_COLUMNS = ['name', 'place', 'status', 'rsvp', 'time'];
const FILTERS = [['all', 'Everyone'], ['here', 'Came'], ['late', 'Late'], ['not', 'Not here'], ['excused', 'Excused'], ['walkin', 'Walk-ins']];
const LOG_WORDS = {
  created: 'created the event', edited: 'edited the event', joined_link: 'joined by the invite link', link_reset: 'made a new invite link', cancelled: 'cancelled the event', uncancelled: 'brought the event back',
  checkin_opened: 'opened check-in', checkin_closed: 'closed check-in', checked_in: 'checked in', check_in_undone: 'undid the check-in of',
  check_in_restored: 'put back the check-in of', excused: 'excused', unexcused: 'took back the excuse of', marked_late: 'marked late:', marked_on_time: 'marked on time:',
  decided: 'wrote down a decision', decision_changed: 'changed a decision', decision_removed: 'removed a decision',
  lesson: 'wrote what to do differently next time', lesson_cleared: 'cleared what to do differently next time',
};

/** Log lines about a number of people instead of one. */
const COUNTED = { told_moved: (n) => `told ${peopleWords(n)} it moved`, asked_again: (n) => `reminded ${peopleWords(n)} to answer` };

/** The database says who else is going (166). */
const GOING_SINCE = 166;
/** This many faces, then "+23". */
const FACES = 12;
/** First names; two people with the same one also get the first letter of their last name. */
function shortNames(names) {
  const first = names.map((n) => n.trim().split(/\s+/)[0]);
  return names.map((n, i) => (first.filter((x) => x === first[i]).length > 1 && n.trim().includes(' ') ? `${first[i]} ${n.trim().split(/\s+/).at(-1)[0]}.` : first[i]));
}
/** "Battery is invited.", "Battery and Solar Array are invited." */
const invitedWords = (text) => `${text} ${/ and |^\d+ (people|who)/.test(text) ? 'are' : 'is'} invited.`;
/**
 * For someone invited: who said they're going (the names of the others, 166), and a place for me: my face once I'm going, "You?"
 * while I could still be. Then who is invited and from when you're late, in one quiet line.
 */
function goingCard(b, e, names, { answer, excused }) {
  const mine = answer === 'yes' && !excused;
  const n = names.length + (mine ? 1 : 0);
  const short = shortNames(names);
  const late = e.late_after_min;
  return `<section class="card ev-going" data-going><h2>${n ? `${n} going` : 'Nobody has said they\'re going yet'}</h2>
    <ul>${names.map((name, i) => `<li${i >= FACES ? ' hidden' : ''} title="${esc(name)}">${face(name, { size: 'lg', alone: false })}<span aria-hidden="true">${esc(short[i])}</span><span class="sr-only">${esc(name)}</span></li>`).join('')}${
      names.length > FACES ? `<li><button type="button" data-more-going aria-label="Show ${names.length - FACES} more">+${names.length - FACES}</button></li>` : ''}${
      mine ? `<li data-you>${face(personName(b, auth.user?.id), { size: 'lg', alone: false })}<span>You</span></li>` : answer !== 'no' && !excused ? '<li data-you><span class="ev-you">You?</span></li>' : ''}</ul>
    <p class="ev-going-rules">${icon('people', 15)}<span>${esc(invitedWords(inviteWords(b, e)))} Everyone invited can see who's going.${
      late === null || late === undefined ? '' : ` You count as late ${late ? `${late} minute${late === 1 ? '' : 's'} after it starts` : 'once it has started'}.`}</span></p></section>`;
}
/** "Nadia Nakamura is hosting", "Nadia Nakamura and Leo Lund are hosting", with the first one's face. */
function hostLine(b, ids, more = ['', '']) {
  const names = ids.map((id) => personName(b, id));
  if (!names.length) return '';
  return `<p class="ev-coming-host">${face(names[0], { alone: false })}<span>${esc(names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])} ${names.length > 1 ? `are hosting${more[1]}` : `is hosting${more[0]}`}</span></p>`;
}
const SAID = { yes: 'You\'re going', maybe: 'You said maybe', no: 'You can\'t make it' };
/**
 * The one thing someone invited does here: say if they're coming; once check-in is open, check in. Highlighted while it waits for
 * them, and a plain card with their answer after that. notes: what the host wrote, to read before answering. hosts: said here for whoever doesn't see them at the top.
 */
function comingCard(b, e, { myInvite, myRsvp, hosts, light, notes }) {
  const said = e.ask_rsvp && myRsvp?.answer, asks = e.ask_rsvp && !said && !myInvite.excused;
  const title = e.checkin_open ? 'Check-in is open' : myInvite.excused ? 'You\'re excused' : said ? SAID[said] : 'Are you coming?';
  const waits = light && (e.checkin_open || asks);
  return `<section class="card ev-coming ev-info${waits ? ' os-next" data-next' : '"'} data-coming-card>
    <div class="ev-coming-main"><h2>${title}</h2>
      ${myInvite.excused ? `<p class="muted">${e.checkin_open ? 'You\'re excused. ' : ''}${esc(myInvite.excused_note || 'You don\'t have to come.')}</p>` : ''}
      ${notes}
      ${hostLine(b, hosts, asks ? [' and plans with your answer', ' and plan with your answer'] : undefined)}</div>
    <div class="ev-coming-do">${e.checkin_open ? `<a class="btn btn-primary" href="#/events/checkin/${esc(e.id)}" data-check-in="${esc(e.id)}">I'm here: check in</a>` : ''}
      ${e.ask_rsvp ? rsvpButtons(e, myRsvp, { tick: icon('check', 16) }) : ''}</div></section>`;
}

/** From this long before the start the page is about check-in; before that, about who's coming. */
const CHECKIN_FROM = 2 * 36e5;
const isEarly = (e) => phase(e) === 'upcoming' && !e.checkin_open && new Date(e.starts_at) - Date.now() > CHECKIN_FROM;

/** "Blake, Kofi and you", "Ada, Blake, Kofi and 9 more": first names, me last. */
function whoWords(b, ids, me) {
  const names = ids.filter((id) => id !== me).map((id) => personName(b, id).split(/\s+/)[0]).sort((x, y) => x.localeCompare(y));
  const say = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3 + (ids.includes(me) ? 1 : 0)} more`] : [...names, ...(ids.includes(me) ? ['you'] : [])];
  return say.length > 1 ? `${say.slice(0, -1).join(', ')} and ${say.at(-1)}` : say.join('');
}
/** Before check-in, for whoever sees the answers: who hasn't said, everyone's answer as one bar with their faces, and my own. */
function answersCard(b, e, { answers, myInvite, myRsvp, host, ctx }) {
  const me = auth.user?.id;
  const n = answers.none.length;
  const button = remindButton(e, answers.none.map((uid) => ({ uid })), host, ctx);
  const all = ANSWERS.reduce((sum, [k]) => sum + answers[k].length, 0);
  const title = n ? `${n} ${n === 1 ? 'hasn\'t' : 'haven\'t'} answered` : all ? 'Everyone has answered' : 'Nobody is invited yet';
  const faces = (ids) => `${ids.map((id) => personName(b, id)).sort((x, y) => x.localeCompare(y)).slice(0, FACES).map((name) => face(name)).join('')}${ids.length > FACES ? `<span class="muted small">+${ids.length - FACES}</span>` : ''}`;
  return `<section class="card ev-answers${button.includes('data-remind>') ? ' os-next" data-next' : '"'} data-answers>
    <div class="ev-ask-head">${kindTile('people', { name: '' }).replace('tone-gray', 'tone-blue')}<h2>${title}</h2>${n ? `<span class="muted ev-answers-who">${esc(whoWords(b, answers.none, me))}</span>` : ''}${button ? `<span class="ev-answers-do">${button}</span>` : ''}</div>
    ${all ? `${answersBar(answers)}<div class="ev-says">${ANSWERS.map(([k, words, look]) => `<div><p><i class="ev-key is-${look}" aria-hidden="true"></i><span><b>${answers[k].length}</b> ${words}</span></p>
      <div class="ev-faces">${answers[k].length ? faces(answers[k]) : '<span class="muted small">Nobody</span>'}</div></div>`).join('')}</div>` : ''}
    ${answers.excused.length ? `<p class="muted small ev-answers-more">${answers.excused.length} excused</p>` : ''}
    ${myInvite && !myInvite.excused ? `<div class="ev-answers-mine"><span class="muted">Your own answer</span>${rsvpButtons(e, myRsvp)}</div>` : ''}</section>`;
}

export async function renderEvent(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const id = ctx.params.id;
  const tab = ctx.params.parts[1] || '';
  const [b, e] = await Promise.all([loadBase(), ev.event(id)]);
  if (e) noteVisit({ id: 'Event', title: e.title, href: `events/#/events/e/${id}`, app: 'events' });
  if (!e) {
    el.innerHTML = '<section class="card no-access"><h1>Event not found</h1><p>It may have been deleted, or you aren\'t invited to it.</p><a class="btn" href="#/events">My schedule</a></section>';
    return;
  }
  const me = auth.user?.id;
  const host = runs(e);
  const lead = host || seesAll();
  // whoever sees every answer doesn't need the short list; the page opens without it when it can't be read
  const asksGoing = !lead && e.kind !== 'shift' && e.ask_rsvp && Number(ctx.config.schemaVersion) >= GOING_SINCE && ['upcoming', 'now'].includes(phase(e));
  const hasWork = hasDay(b) && e.kind !== 'shift';
  const [invitees, rsvps, attendance, log, going, day] = await Promise.all([ev.invitees(id), ev.rsvps(id), ev.attendance(id), lead && tab === 'log' ? ev.log(id) : [],
    asksGoing ? ev.going(id).catch(() => null) : null, hasWork ? ev.work(id).catch((err) => (console.error(err), null)) : null]);
  const myInvite = invitees.find((i) => i.user_id === me);
  const myRsvp = rsvps.find((r) => r.user_id === me) || null;
  const myAtt = attendance.find((a) => a.user_id === me);
  const p = phase(e);
  const early = isEarly(e);
  const ready = checkInTime(e, { anyoneIn: attendance.length > 0 });   // the check-in things show; before that they're in "⋯"
  const answers = lead && early && e.ask_rsvp ? answersOf(e, invitees, rsvps) : null;

  const shift = e.kind === 'shift';
  const code = (cls) => (e.cancelled_at ? '' : e.checkin_open ? `<a class="btn ${cls || 'btn-primary'}" href="${eventHref(id, 'screen')}" data-screen>Check-in screen</a>`
    : `<button type="button" class="btn ${cls || (early || p === 'over' ? '' : 'btn-primary')}" data-open-screen title="Opens check-in and shows the code">${icon('people', 16)} Check-in code</button>`);
  const edit = (cls) => (shift ? `<a class="btn ${cls}" href="${scheduleHref(e.schedule_id)}">Its schedule</a>` : `<a class="btn ${cls}" href="${eventHref(id, 'edit')}">Edit</a>`);
  const again = (cls, words) => (!shift && mayCreate() ? `<a class="btn ${cls}" href="#/events/new?copy=${esc(id)}">${words}</a>` : '');
  // in front: change it until its day, check-in on the day, and once it's over, plan the next one. The rest is in "⋯".
  const first = p === 'over' ? (shift ? 'edit' : mayCreate() ? 'again' : 'code') : ready ? 'code' : 'edit';
  const actions = host ? `${{ edit: () => edit(''), code: () => code(''), again: () => again('btn-primary', 'Plan it again') }[first]()}
      <details class="ev-more"><summary class="btn btn-ghost" aria-label="More">⋯</summary><div class="ev-more-pop">
        ${first === 'edit' ? '' : edit('btn-ghost')}${first === 'code' ? '' : code('btn-ghost')}${first === 'again' ? '' : again('btn-ghost', 'Duplicate')}
        ${e.invite?.link ? '' : '<button type="button" class="btn btn-ghost" data-copy-link title="Only people who can already see the event can open it">Copy link</button>'}
        ${!e.cancelled_at ? `<button type="button" class="btn btn-ghost" data-checkin-toggle>${e.checkin_open ? 'Close check-in' : 'Open check-in (no screen)'}</button>` : ''}
        <button type="button" class="btn btn-ghost" data-cancel-event>${e.cancelled_at ? 'Bring it back' : shift ? 'Cancel this shift' : 'Cancel the event'}</button>
        ${shift ? '' : '<button type="button" class="btn btn-ghost text-danger" data-delete-event>Delete</button>'}</div></details>` : '';

  const myBlock = answers ? '' : !myInvite && !myAtt ? (lead ? '' : '<p class="muted">You aren\'t invited to this event.</p>')
    : myAtt ? `<p class="ev-mine" data-me-in>✓ You checked in ${esc(fmtDateTime(myAtt.checked_in_at))}${myAtt.late ? ' (late)' : ''}.</p>`
    : p !== 'over' || !myInvite ? ''
    : `${e.checkin_open ? `<p><a class="btn btn-primary" href="#/events/checkin/${esc(id)}" data-check-in="${esc(id)}">I'm here: check in</a></p>` : ''}
       ${myInvite.excused ? `<p class="muted">You're excused${myInvite.excused_note ? `: ${esc(myInvite.excused_note)}` : ''}.</p>` : ''}
       <p>${standingChip(standing(e, { invited: true, excused: myInvite.excused, rsvp: myRsvp }))}</p>`;

  const hosts = [e.host_id, ...(e.cohosts || [])].filter(Boolean);
  const notes = e.notes ? `<div class="ev-notes rt-text">${renderRichText(e.notes, { pictures: 'text' })}</div>` : '';
  const coming = !answers && myInvite && !myAtt && ['upcoming', 'now'].includes(p) && (e.ask_rsvp || e.checkin_open || myInvite.excused)
    ? comingCard(b, e, { myInvite, myRsvp, hosts: lead ? [] : hosts, light: !lead, notes }) : '';
  const whoGoes = going && myInvite ? goingCard(b, e, going, { answer: myRsvp?.answer, excused: myInvite.excused || (!!myAtt && myRsvp?.answer !== 'yes') }) : '';
  const others = hosts.filter((x) => x !== me).map((x) => esc(personName(b, x))).join(', ');
  const hosting = hosts.includes(me) ? `You're hosting${others ? ` with ${others}` : ''}` : others && `Hosted by ${others}`;
  const farOff = Math.abs(new Date(e.starts_at) - Date.now()) > 300 * 864e5;   // the day alone could be another year's
  const invited = esc(inviteWords(b, e));
  const about = [`${shift ? 'On it' : 'Invited'}: ${shift ? peopleWords(invitees.length) : invited}${lead && !shift && !/^\d+ people$/.test(invited) ? ` (${invitees.length})` : ''}`,
    e.late_after_min !== null && e.late_after_min !== undefined ? `late after ${e.late_after_min} min` : ''].filter(Boolean).join(' · ');
  const place = placeHtml(e) && `<span data-join-place>${placeHtml(e)}</span>`;
  const ahead = ['upcoming', 'now'].includes(p);
  el.innerHTML = `${takeFlash()}<div class="page-header ev-head ev-head-event${lead ? '' : ' is-member'}">${eventTile(e, 'lg')}
    <div class="ev-facts"><h1>${esc(e.title)}</h1>
      <div class="ev-row-facts">${whenChip(e)}${farOff ? fact('events', String(new Date(e.starts_at).getFullYear())) : ''}${lead ? eventFacts(b, e, { place }) : memberFacts(b, e, place)}
        ${hosting && (lead || !coming) ? `<span class="ev-fact">${face(personName(b, hosts[0]), { alone: false })}<span>${hosting}</span></span>` : ''}</div>
      ${whoGoes && !shift ? '' : `<div class="ev-row-facts ev-about"><span>${about}</span>${shift ? `<a href="${scheduleHref(e.schedule_id, 'sheet')}">Sign-up sheet</a>` : ''}
        ${lead && ahead ? '<button type="button" class="link-btn" data-calendar>Add to calendar</button>' : ''}</div>`}</div>
    ${actions || (!lead && ahead) ? `<div class="card-actions">${actions || '<button type="button" class="btn" data-calendar>Add to calendar</button>'}</div>` : ''}</div>
    ${e.cancelled_at ? `<div class="alert alert-error" role="status"><strong>Cancelled.</strong> ${esc(e.cancel_note || '')}</div>` : ''}
    ${host && e.checkin_open && p === 'over' ? '<div class="alert alert-info" role="status" data-left-open>This event is over and check-in is still open. <button type="button" class="link-btn" data-close-checkin>Close it</button></div>' : ''}
    <div data-join-panel></div>
    ${answers ? answersCard(b, e, { answers, myInvite, myRsvp, host, ctx }) : ''}
    ${coming}${whoGoes}
    ${(notes && !coming) || myBlock.trim() ? `<section class="card ev-info">
      ${coming ? '' : notes}
      ${myBlock}
    </section>` : ''}
    <div data-event-day></div>
    <div data-event-lesson></div>
    ${host && !shift && e.invite?.link && !e.cancelled_at && p !== 'over' ? linkBox('event', id) : ''}
    ${lead ? `<nav class="page-tabs" aria-label="This event"><a href="${eventHref(id)}" class="${tab !== 'log' ? 'active' : ''}">Attendance</a><a href="${eventHref(id, 'log')}" class="${tab === 'log' ? 'active' : ''}">Log</a></nav>
      <div data-lead></div>` : ''}
    <div data-event-files></div>
    <div class="ev-related" data-projects-card></div>
    <div class="card" data-event-comments${coming.includes(' data-next') ? ' data-white' : ''}></div>`;

  bindRsvp(el, () => myRsvp, async (answer) => {
    await ctx.rerender();
    if (answer === 'yes') offerPush(() => document.querySelector('[data-coming-card]'), { team: ctx.config.notifications, event: 'event_reminder' });
  });
  el.querySelector('[data-more-going]')?.addEventListener('click', (x) => {
    const hidden = el.querySelectorAll('[data-going] li[hidden]');
    hidden.forEach((li) => (li.hidden = false));
    hidden[0].tabIndex = -1;
    hidden[0].focus();
    x.currentTarget.closest('li').remove();
  });
  el.querySelector('[data-answers] [data-remind]')?.addEventListener('click', () => remind(answers.none.map((uid) => ({ uid })), { e, ctx }));
  bindLinkBox(el);
  bindJoin(el, e);
  lessonCard(el.querySelector('[data-event-lesson]'), e, ctx.config);
  el.querySelector('[data-calendar]')?.addEventListener('click', () => addToCalendar([calendarItem(e, { tentative: myRsvp?.answer === 'maybe' })]));
  // 080: slides, sign-up sheets, photos (the shared files & links of every app); the people running it add them
  renderAttachments(el.querySelector('[data-event-files]'), { kind: 'event', ownerId: e.id, framed: true, canEdit: host,
    hint: 'Add slides, a sign-up sheet or photos' }).catch(() => {});
  if (hasWork) dayCards(el.querySelector('[data-event-day]'), { b, e, day, host, early, invitees });
  relatedPanel(el.querySelector('[data-projects-card]'), { kind: 'event', refId: e.id, skip: [...(day?.work || []), ...(day?.jobs || [])].map((i) => i.id) });   // the shared Related panel
  // 082: comments, with @mentions (the shared Activity feed), for everyone who can see the event
  activityFeed(el.querySelector('[data-event-comments]'), { kind: 'event', id: e.id, title: 'Comments' });
  if (host) bindHostActions(el, e, ctx);
  if (!lead) return;
  const box = el.querySelector('[data-lead]');
  if (host && !ready) whenReady(box, e, ctx);
  if (tab === 'log') return void (box.innerHTML = logHtml(b, log));
  attendanceSection(box, { b, e, invitees, rsvps, attendance, host, early, ready, ctx });
}

/** The page left open until the event's day: check-in comes onto it by itself, but not under someone who is typing. */
function whenReady(box, e, ctx) {
  const left = checkInFrom(e) - Date.now();
  if (left > 2 * 864e5) return;   // nobody leaves it open that long
  setTimeout(() => {
    if (!box.isConnected) return;
    if (!document.activeElement?.matches('input, textarea, select, [contenteditable="true"]') && !document.querySelector('dialog[open]')) ctx.rerender();
    else whenReady(box, e, ctx);
  }, Math.max(left, 3e4));
}

/** Jobs for this day and What we agreed: read with the page. When they didn't come, it says so. */
async function dayCards(box, { b, e, day, host, early, invitees }) {
  if (!day) {
    againIn(box, async () => { const now = await ev.work(e.id).catch(() => null); if (now) dayCards(box, { b, e, day: now, host, early, invitees }); });
    return void (box.innerHTML = `<section class="card"><p class="muted small" role="alert">The work of this event couldn't be loaded. ${TRY_AGAIN}</p></section>`);
  }
  box.innerHTML = '<div data-jobs-box></div><div data-agreed-box></div>';
  const [{ jobsCard }, { agreedCard }] = await Promise.all([import('./jobs.js'), import('./agreed.js')]);
  jobsCard(box.querySelector('[data-jobs-box]'), { b, e, day, writes: host && ['upcoming', 'now'].includes(phase(e)) && wants(b, e, 'jobs') });
  await agreedCard(box.querySelector('[data-agreed-box]'), { b, e, day, invited: invitees.map((i) => i.user_id), writes: host && !e.cancelled_at && !early && wants(b, e, 'agreed') });
}

function bindHostActions(el, e, ctx) {
  el.querySelector('[data-open-screen]')?.addEventListener('click', async (x) => {
    const btn = x.currentTarget;
    // Hours before it starts it's more likely a look at the screen than the real thing.
    if (new Date(e.starts_at) - Date.now() > CHECKIN_FROM && !await ask({ title: 'Open check-in now?', text: `It starts ${whenText(e)}. People can check in as soon as it's open.`, ok: 'Open check-in' })) return;
    btn.disabled = true;
    if (await attempt(() => ev.setCheckin(e.id, true))) location.hash = eventHref(e.id, 'screen');
    else btn.disabled = false;
  });
  // The plain address: it lets nobody in who isn't invited. (Events with an invite link have their own box.)
  el.querySelector('[data-copy-link]')?.addEventListener('click', async () => {
    const url = `${appUrl('events/')}${eventHref(e.id)}`;
    el.querySelector('.ev-more').open = false;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return void navigator.share({ title: e.title, url }).catch(() => {});   // closed without sharing: fine
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied. Only people who can already see the event can open it.');
    } catch {
      askText({ title: 'Copy this link', label: 'Only people who can already see the event can open it', value: url, readonly: true, ok: 'Close' });
    }
  });
  el.querySelector('[data-close-checkin]')?.addEventListener('click', async () => {
    if (await attempt(() => ev.setCheckin(e.id, false), 'Check-in closed')) ctx.rerender();
  });
  el.querySelector('[data-checkin-toggle]')?.addEventListener('click', async () => {
    if (await attempt(() => ev.setCheckin(e.id, !e.checkin_open), e.checkin_open ? 'Check-in closed' : 'Check-in is open')) ctx.rerender();
  });
  el.querySelector('[data-cancel-event]').addEventListener('click', async () => {
    const save = (x) => (e.kind === 'shift' ? ev.saveShift(e.id, x) : ev.save(e.id, x));
    if (e.cancelled_at) {
      if (await attempt(() => save({ cancelled: false }), 'It\'s back on')) ctx.rerender();
      return;
    }
    const note = await askText({ title: 'Cancel this event?', label: 'Why (shown to everyone invited; optional)', required: false, ok: 'Cancel the event', cancel: 'Keep it', danger: true });
    if (note === null) return;
    if (await attempt(() => save({ cancelled: true, cancel_note: note }), 'Cancelled')) ctx.rerender();
  });
  el.querySelector('[data-delete-event]')?.addEventListener('click', async () => {
    const ok = await formDialog({ title: `Delete ${esc(e.title)}?`, danger: true, submit: 'Delete it',
      body: '<p>The event, its invitations, RSVPs, check-ins and log are deleted. You can put it back from Recently deleted (in the sidebar) for 90 days. To keep its attendance where everyone sees it, cancel it instead.</p>',
      onSubmit: () => ev.remove(e.id) });
    if (!ok) return;
    invalidate();
    setFlash(`Deleted "${e.title}".`);
    location.hash = '#/events';
  });
}

function logHtml(b, log) {
  if (!log.length) return '<section class="card"><p class="empty">Nothing yet.</p></section>';
  return `<section class="card"><ol class="ev-log">${log.map((l) => {
    const who = l.user_id ? esc(personName(b, l.user_id)) : '';
    const extra = l.action === 'checked_in' ? ` ${l.details?.how === 'host' ? '(by hand)' : '(scanned the code)'}${l.details?.late ? ', late' : ''}${l.details?.walk_in ? ', walk-in' : ''}`
      : l.details?.note ? `: ${esc(l.details.note)}` : '';
    const sentence = COUNTED[l.action] ? `<strong>${esc(l.actor_name || 'Someone')}</strong> ${esc(COUNTED[l.action](Number(l.details?.n) || 0))}`
      : l.action === 'checked_in' && l.user_id === l.actor_id ? `<strong>${who}</strong> checked in${extra}`
      : `<strong>${esc(l.actor_name || 'Someone')}</strong> ${esc(LOG_WORDS[l.action] || l.action)} ${who}${extra}`;
    return `<li><time datetime="${esc(l.at)}">${esc(fmtDateTime(l.at))}</time> ${sentence}</li>`;
  }).join('')}</ol></section>`;
}

/** The numbers, the "check someone in" box and the list. */
let looking = {};   // on this event, while people are checked in: the filter, the name being looked for, and who is picked to check in
/** Checked in by hand after an event that counts people as late: the clock can't tell, so it's asked (158). */
const asksLate = (e) => phase(e) === 'over' && e.late_after_min !== null && e.late_after_min !== undefined;
const wereHtml = (late = false) => `<fieldset class="ev-were"><legend>This event is over. They were:</legend>
  <label class="pm-check"><input type="radio" name="were" value="ontime" ${late ? '' : 'checked'}> On time</label>
  <label class="pm-check"><input type="radio" name="were" value="late" ${late ? 'checked' : ''}> Late</label></fieldset>`;
/** What to save as late: during the event the database works it out (null). */
const wasLate = (e, form) => (phase(e) !== 'over' ? null : asksLate(e) && form?.elements.were.value === 'late');

/** early: before check-in the answers are the card above, and the numbers of who came would all be 0. ready: the day has come (checkInTime). */
function attendanceSection(box, { b, e, invitees, rsvps, attendance, host, early, ready, ctx }) {
  const s = eventStats({ events: [e], invitees, rsvps, attendance, org: b.org, divisions: b.divisions, subsystems: b.subsystems }, e);
  const questions = e.questions || [];
  const allColumns = [...BASE_COLUMNS, ...questions.map((q) => [`q:${q.id}`, q.label])];
  const known = new Set(allColumns.map(([k]) => k));
  const saved = remember.get('list', {});
  if (looking.id !== e.id) looking = { id: e.id };
  const mine = looking;
  const state = {
    columns: (saved.columns || DEFAULT_COLUMNS).filter((k) => known.has(k) || k.startsWith('q:')),
    showAnswers: saved.showAnswers !== false,
    filter: 'all', q: '', sort: saved.sort || 'name', dir: saved.dir || 'asc', ...mine.at,
  };
  const look = () => (mine.at = { filter: state.filter, q: state.q, typed: box.querySelector('[data-find]').value });
  const open = e.ask_rsvp && ['upcoming', 'now'].includes(phase(e));   // people can still answer
  const rsvpOf = new Map(rsvps.map((r) => [r.user_id, r]));
  const attOf = new Map(attendance.map((a) => [a.user_id, a]));
  const invOf = new Map(invitees.map((i) => [i.user_id, i]));
  const ids = [...new Set([...invitees.map((i) => i.user_id), ...attendance.map((a) => a.user_id)])];
  const positions = new Map(b.positions.map((r) => [r.key, r.label]));
  const rows = ids.map((uid) => {
    const person = b.personById.get(uid) || {};
    const inv = invOf.get(uid);
    const rsvp = rsvpOf.get(uid);
    const att = attOf.get(uid);
    const st = standing(e, { invited: !!inv, excused: inv?.excused, rsvp, att });
    const value = {
      name: person.full_name || person.email || 'Someone', place: placeOf(b, uid), email: person.email || '',
      position: (person.roles || []).map((r) => positions.get(r)).filter(Boolean).join(', '),
      status: STANDING_LABELS[st] || '', rsvp: rsvp ? RSVP_WORDS[rsvp.answer] : '', rsvp_note: rsvp?.note || '',
      time: att ? new Date(att.checked_in_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '',
      how: att ? (att.how === 'host' ? `By ${att.by_name || 'a host'}` : 'Scanned') : '', walk_in: att?.walk_in ? 'Yes' : '',
      // Excused by a host (their note), or said they can't make it (their reason).
      excused_note: st !== 'excused' ? '' : inv?.excused ? inv.excused_note || `Excused by ${inv.excused_by || 'a host'}` : rsvp?.note || 'Said they can\'t make it',
    };
    for (const q of questions) value[`q:${q.id}`] = answerText(q, att?.answers?.[q.id]);
    return { uid, st, inv, att, value, silent: !!inv && !inv.excused && !att && !rsvp, sortTime: att?.checked_in_at || '' };
  });

  const silent = rows.filter((r) => r.silent);
  const filters = open ? [FILTERS[0], ['silent', `No answer yet${silent.length ? ` ${silent.length}` : ''}`], ...FILTERS.slice(1)] : FILTERS;
  if (!filters.some(([k]) => k === state.filter)) state.filter = 'all';
  const free = b.people.filter((x) => !attOf.has(x.id));   // who can still be checked in by hand
  const acts = host || seesAll();   // a column of buttons, and "Excuse everyone"
  const tile = (n, label, extra = '') => `<div class="ev-tile${extra}"><strong>${n}</strong><span>${label}</span></div>`;
  const adds = phase(e) !== 'over' || mine.adds || !!mine.add?.length;   // once it's over the box is behind a link, and stays once opened
  const columnBoxes = `${allColumns.map(([k, l]) => `<label class="pm-check"><input type="checkbox" data-col="${esc(k)}" ${state.columns.includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}
          ${questions.length ? '<p class="hint">Sign-in questions are at the end.</p>' : ''}`;
  const savedViews = '<select data-view aria-label="Saved views"><option value="">Saved views…</option></select>';
  box.innerHTML = `${early ? '' : `<section class="ev-tiles" data-tiles>
      ${tile(s.invited, 'invited')}
      ${e.ask_rsvp ? tile(s.yes, 'said going') + (s.maybe ? tile(s.maybe, 'said maybe') : '') + (s.no ? tile(s.no, 'said can\'t') : '') : ''}
      ${tile(s.came, 'came', ' is-good')}${s.walkIns ? tile(s.walkIns, 'walk-ins') : ''}${s.late ? tile(s.late, 'late') : ''}
      ${tile(s.excused, 'excused')}${phase(e) === 'over' ? tile(s.missed, 'missed', s.missed ? ' is-bad' : '') : ''}
      ${tile(pct(s.turnout), 'turnout')}</section>`}
    ${host && ready && !e.cancelled_at ? `${adds ? '' : '<p class="ev-missing"><button type="button" class="link-btn" data-show-add>+ Somebody missing? Add them</button></p>'}<section class="card ev-add"${adds ? '' : ' hidden'}><form class="ev-add-form" data-add>
      <label for="ev-add-person">Check people in by hand</label>
      ${peoplePicker({ ...b, people: free }, 'person', mine.add, { id: 'ev-add-person' })}
      ${asksLate(e) ? wereHtml(mine.late) : ''}
      <button type="submit" class="btn" data-add-go>Check in</button></form></section>` : ''}
    <section class="card">
      <div class="ev-list-bar">
        <div class="pm-seg" role="group" aria-label="Show">${filters.map(([k, l]) => `<button type="button" data-filter="${k}" aria-pressed="${state.filter === k}" class="${state.filter === k ? 'is-on' : ''}">${l}</button>`).join('')}</div>
        <input type="search" data-find value="${esc(state.typed || '')}" placeholder="Find a name…" aria-label="Find a name">
        ${ready ? `<details class="ev-cols"><summary class="btn btn-sm">Columns</summary><div class="ev-cols-pop">${columnBoxes}</div></details>
        ${savedViews}
        ${acts ? '<button type="button" class="btn btn-sm" data-excuse-all hidden></button>' : ''}
        <button type="button" class="btn btn-sm" data-csv>CSV</button><button type="button" class="btn btn-sm" data-xlsx>Excel</button>`
    : `<details class="ev-more ev-list-more"><summary class="btn btn-sm" aria-label="More for this list">⋯</summary><div class="ev-more-pop ev-cols-pop">
          <details class="ev-cols"><summary class="btn btn-ghost">Columns</summary>${columnBoxes}</details>
          ${savedViews}
          <button type="button" class="btn btn-ghost" data-csv>Download (.csv)</button><button type="button" class="btn btn-ghost" data-xlsx>Download (.xlsx)</button>
          ${acts ? '<button type="button" class="btn btn-ghost" data-excuse-all hidden></button>' : ''}</div></details>`}
      </div>
      <div class="ev-silent" data-silent hidden><button type="button" class="btn btn-sm" data-copy-list="name">Copy names</button>
        <button type="button" class="btn btn-sm" data-copy-list="email">Copy emails</button>${early ? '' : remindButton(e, silent, host, ctx)}</div>
      <div data-table></div>
    </section>`;

  const matches = (r) => {
    const f = state.filter;
    if (f === 'silent' && !r.silent) return false;
    if (f === 'here' && !r.att) return false;
    if (f === 'late' && !r.att?.late) return false;
    if (f === 'not' && (r.att || r.st === 'excused')) return false;
    if (f === 'excused' && r.st !== 'excused') return false;
    if (f === 'walkin' && !r.att?.walk_in) return false;
    return !state.q || r.value.name.toLowerCase().includes(state.q);
  };
  const shown = () => {
    const list = rows.filter(matches);
    const k = state.sort;
    const by = k === 'time' ? (r) => r.sortTime : (r) => String(r.value[k] ?? '').toLowerCase();
    list.sort((a, z) => (by(a) < by(z) ? -1 : by(a) > by(z) ? 1 : a.value.name.localeCompare(z.value.name)) * (state.dir === 'asc' ? 1 : -1));
    return list;
  };
  const cols = () => state.columns.map((k) => allColumns.find(([x]) => x === k)).filter(Boolean);
  const keep = () => remember.set('list', { columns: state.columns, sort: state.sort, dir: state.dir });

  /** Of the people in the list now: those invited who haven't checked in and aren't excused yet. */
  const toExcuse = () => shown().filter((r) => r.inv && !r.att && !r.inv.excused);
  const draw = () => {
    const list = shown();
    const c = cols();
    const all = box.querySelector('[data-excuse-all]');
    if (all) {
      const n = toExcuse().length;
      all.hidden = !n || Number(ctx.config.schemaVersion) < 157;
      all.textContent = state.filter === 'all' && !state.q ? 'Excuse everyone' : `Excuse these ${n}`;
    }
    box.querySelector('[data-silent]').hidden = state.filter !== 'silent' || !rows.some((r) => r.silent);
    box.querySelector('[data-table]').innerHTML = list.length ? `<div class="table-wrap"><table class="table stack-mobile request-cards ev-table ev-sortable" data-fit><thead><tr>
      ${c.map(([k, l]) => `<th aria-sort="${state.sort === k ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="ev-sort" data-sort="${esc(k)}">${esc(l)}${state.sort === k ? (state.dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}
      ${acts ? '<th><span class="visually-hidden">Actions</span></th>' : ''}</tr></thead><tbody>
      ${list.map((r) => `<tr data-row="${esc(r.uid)}">${c.map(([k, l]) => `<td data-label="${esc(l)}"${k === 'name' ? ' class="cell-primary"' : ''}>${k === 'status' ? standingChip(r.st) || '<span class="muted">—</span>'
        : k === 'name' && seesAll() ? `<a href="#/events/stats/person/${esc(r.uid)}" class="ev-person">${esc(r.value.name)}</a>` : esc(r.value[k] || '')}</td>`).join('')}
        ${acts ? `<td class="ev-row-actions" data-label="">${rowActions(e, r, host, ready)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
      <p class="muted small" data-count>${list.length} of ${rows.length}</p>`
      : `<p class="empty">${rows.length ? (state.filter === 'silent' && !state.q ? 'Everyone has answered.' : 'Nobody matches.') : 'Nobody is invited yet.'}</p>`;
  };
  const views = () => remember.get('views', []);
  const drawViews = () => {
    const sel = box.querySelector('[data-view]');
    sel.innerHTML = `<option value="">Saved views…</option>${views().map((v, i) => `<option value="${i}">${esc(v.name)}</option>`).join('')}
      <option value="save">Save this view…</option>${views().length ? '<option value="delete">Delete a view…</option>' : ''}`;
  };
  const applyCols = () => box.querySelectorAll('[data-col]').forEach((x) => (x.checked = state.columns.includes(x.dataset.col)));
  const applyFilter = () => box.querySelectorAll('[data-filter]').forEach((x) => {
    x.classList.toggle('is-on', x.dataset.filter === state.filter);
    x.setAttribute('aria-pressed', String(x.dataset.filter === state.filter));
  });

  box.addEventListener('click', async (x) => {
    const f = x.target.closest('[data-filter]');
    if (f) {
      state.filter = f.dataset.filter;
      look();
      applyFilter();
      return draw();
    }
    const sorter = x.target.closest('[data-sort]');
    if (sorter) {
      const k = sorter.dataset.sort;
      state.dir = state.sort === k && state.dir === 'asc' ? 'desc' : 'asc';
      state.sort = k;
      keep();
      return draw();
    }
    if (x.target.closest('[data-excuse-all]')) return excuseAll(toExcuse(), rows, { e, ctx });
    const copy = x.target.closest('[data-copy-list]');
    if (copy) return copyList(shown().map((r) => r.value[copy.dataset.copyList]).filter(Boolean), copy.dataset.copyList);
    if (x.target.closest('[data-remind]')) return remind(silent, { e, ctx });
    const act = x.target.closest('[data-act]');
    if (act) await rowAction(act.dataset.act, act.closest('[data-row]').dataset.row, { b, e, rows, ctx });
  });
  box.querySelector('[data-find]').addEventListener('input', (x) => {
    state.q = x.target.value.trim().toLowerCase();
    look();
    draw();
  });
  box.querySelectorAll('[data-col]').forEach((x) => x.addEventListener('change', () => {
    const order = allColumns.map(([k]) => k);
    state.columns = order.filter((k) => (k === x.dataset.col ? x.checked : state.columns.includes(k)));
    if (!state.columns.length) state.columns = ['name'];
    keep();
    draw();
  }));
  box.querySelector('[data-view]').addEventListener('change', async (x) => {
    const v = x.target.value;
    x.target.value = '';
    if (v === 'save') {
      const name = await askText({ title: 'Save this view', label: 'Name', placeholder: 'e.g. Who came, with answers', ok: 'Save' });
      if (!name) return;
      remember.set('views', [...views().filter((w) => w.name !== name), { name, columns: state.columns, filter: state.filter, sort: state.sort, dir: state.dir }]);
      toast(`Saved "${name}" (in this browser)`);
      return drawViews();
    }
    if (v === 'delete') {
      const name = await askText({ title: 'Delete a view', label: `Which one? (${views().map((w) => w.name).join(', ')})`, ok: 'Delete view', danger: true });
      if (name) remember.set('views', views().filter((w) => w.name !== name));
      return drawViews();
    }
    const view = views()[Number(v)];
    if (!view) return;
    Object.assign(state, { columns: view.columns, filter: filters.some(([k]) => k === view.filter) ? view.filter : 'all', sort: view.sort || 'name', dir: view.dir || 'asc' });
    applyCols();
    applyFilter();
    look();
    keep();
    draw();
  });
  const table = () => [cols().map(([, l]) => l), ...shown().map((r) => cols().map(([k]) => r.value[k] ?? ''))];
  const name = `${safeName(e.title)}-${String(e.starts_at).slice(0, 10)}-attendance`;
  box.querySelector('[data-csv]').addEventListener('click', () => downloadFile(`${name}.csv`, toCsv(table())));
  box.querySelector('[data-xlsx]').addEventListener('click', () => attempt(() => {
    const [head, ...body] = table();
    return downloadXlsx(`${name}.xlsx`, e.title, head, body);
  }));
  const add = box.querySelector('[data-add]');
  box.querySelector('[data-show-add]')?.addEventListener('click', (x) => {
    mine.adds = true;
    x.currentTarget.parentElement.remove();
    add.parentElement.hidden = false;
    add.querySelector('button, input').focus();
  });
  if (add) {
    bindPeoplePicker(add, { ...b, people: free }, { hint: (x) => (invOf.has(x.id) ? '' : 'not invited') });
    const go = add.querySelector('[data-add-go]');
    const changed = () => {
      mine.add = [...add.querySelectorAll('[name=person]:checked')].map((i) => i.value);
      mine.late = add.elements.were?.value === 'late';
      go.textContent = mine.add.length ? `Check in ${mine.add.length}` : 'Check in';
      go.disabled = !mine.add.length;
      go.classList.toggle('btn-primary', !!mine.add.length);
    };
    changed();
    add.addEventListener('change', changed);
    add.addEventListener('submit', async (x) => {
      x.preventDefault();
      if (go.disabled) return;
      go.disabled = true;
      await checkInMany(mine.add, wasLate(e, add), { b, e, ctx, go, box, mine });
    });
  }
  drawViews();
  draw();
}

/** Hosts: check in (from the event's day) / undo / late / excuse. Leads who aren't hosting: excuse only. */
function rowActions(e, r, host, ready) {
  const btn = (act, label, title = '') => `<button type="button" class="btn btn-ghost btn-sm" data-act="${act}"${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;
  if (!host) return r.inv && !r.att ? btn(r.inv.excused ? 'unexcuse' : 'excuse', r.inv.excused ? 'Not excused' : 'Excuse') : '';
  if (r.att) return `${btn(r.att.late ? 'ontime' : 'late', r.att.late ? 'On time' : 'Late')}${btn('undo', 'Undo check-in')}`;
  return `${ready && !e.cancelled_at ? btn('in', 'Check in') : ''}${r.inv ? btn(r.inv.excused ? 'unexcuse' : 'excuse', r.inv.excused ? 'Not excused' : 'Excuse') : ''}`;
}

/** Everyone in the list at once, with one reason and one Undo (157). */
async function excuseAll(list, rows, { e, ctx }) {
  const people = list.length === 1 ? '1 person' : `${list.length} people`;
  const here = rows.filter((r) => r.att).length;
  const note = await askText({ title: `Excuse ${people}?`, label: 'Why (optional, the same for everyone)', placeholder: 'Rained out', required: false, ok: `Excuse ${people}`,
    text: `It won't count against their attendance, and they get no more reminders for it.${here ? ' Anyone who checked in keeps their check-in.' : ''}` });
  if (note === null) return;
  const done = await attempt(() => ev.excuseMany(e.id, list.map((r) => r.uid), true, note));
  if (!done) return;
  ctx.rerender();
  toast(`${done.length === 1 ? '1 person is' : `${done.length} people are`} excused`, 'ok', { undo: async () => {
    if (await attempt(() => ev.excuseMany(e.id, done, false), 'Nobody was excused after all')) ctx.rerender();
  } });
}

/** Names one per line; addresses the way an email's To box takes them. */
async function copyList(list, kind) {
  const text = list.join(kind === 'email' ? '; ' : '\n');
  const words = `${list.length} ${kind === 'email' ? (list.length === 1 ? 'email' : 'emails') : (list.length === 1 ? 'name' : 'names')}`;
  try {
    await navigator.clipboard.writeText(text);
    toast(`Copied ${words}`);
  } catch {
    askText({ title: `Copy ${words}`, label: 'Press Ctrl+C (or Cmd+C)', value: text, readonly: true, multiline: true, ok: 'Close' });
  }
}

/** "Remind 9 people…", for whoever runs the event, before it starts; once a day (158). Whoever presses it isn't reminded. */
const toRemind = (list) => list.filter((r) => r.uid !== auth.user?.id).length;
function remindButton(e, silent, host, ctx) {
  const n = toRemind(silent);
  if (!host || !n || e.kind === 'shift' || phase(e) !== 'upcoming' || Number(ctx.config.schemaVersion) < EASIER_SINCE) return '';
  if (e.rsvp_asked_at && teamDay(e.rsvp_asked_at) === teamDay(Date.now())) return '<span class="muted small" data-reminded>Reminded today. You can remind them again tomorrow.</span>';
  return `<button type="button" class="btn btn-sm btn-primary" data-remind>${icon('bell', 16)} Remind ${peopleWords(n)}</button>`;
}
async function remind(silent, { e, ctx }) {
  const n = toRemind(silent);
  if (!await ask({ title: `Remind ${peopleWords(n)}?`, ok: `Remind ${peopleWords(n)}`,
    text: 'Everyone who hasn\'t answered gets a line in their Inbox, and a message if they take invitations by email or Teams. You can do this once a day.' })) return;
  const sent = await attempt(() => ev.askAgain(e.id));
  if (!sent) return;
  ctx.rerender();
  toast(`Reminded ${peopleWords(sent)}`);
}

/** Check several people in, one after another. Whoever it didn't work for is named and stays picked; one Undo for the rest. */
async function checkInMany(ids, late, { b, e, ctx, go, box, mine }) {
  const r = await oneByOne(ids, (uid) => ev.hostCheckIn(e.id, uid, late), (uid) => personName(b, uid),
    (i, n) => { if (n > 1) go.textContent = `Checking in ${i} of ${n}…`; });
  const done = r.done.map((d) => d.x), { failed } = r;
  mine.add = failed.map((f) => f.x);
  const here = () => box.isConnected && ctx.rerender();
  const names = (list) => (list.length === 1 ? personName(b, list[0]) : peopleWords(list.length));
  here();
  const undo = async () => {
    const stuck = [];
    for (const uid of done) await ev.undoCheckIn(e.id, uid).catch(() => stuck.push(personName(b, uid)));
    ctx.rerender();
    toast(stuck.length ? `Still checked in: ${stuck.join(', ')}` : `Undid the check-in of ${names(done)}`, stuck.length ? 'bad' : 'ok');
  };
  toast([done.length ? `Checked in ${names(done)}.` : '', failed.length ? `Not checked in: ${failed.map((f) => `${personName(b, f.x)} (${f.why})`).join(', ')}` : ''].filter(Boolean).join(' '),
    failed.length ? 'bad' : 'ok', done.length ? { undo } : {});
}

async function rowAction(act, uid, { b, e, ctx }) {
  const who = personName(b, uid);
  if (act === 'in') {
    if (asksLate(e)) {
      const said = await formDialog({ title: `Check in ${esc(who)}`, body: wereHtml(), submit: 'Check in', onSubmit: async (form) => {
        await ev.hostCheckIn(e.id, uid, wasLate(e, form));
      } });
      if (!said) return;
      ctx.rerender();
      return void toast(`Checked in ${who}`);
    }
    if (await attempt(() => ev.hostCheckIn(e.id, uid, wasLate(e)), `Checked in ${who}`)) ctx.rerender();
  } else if (act === 'late' || act === 'ontime') {
    if (await attempt(() => ev.setLate(e.id, uid, act === 'late'), act === 'late' ? `${who}: late` : `${who}: on time`)) ctx.rerender();
  } else if (act === 'undo') {
    const was = await attempt(() => ev.undoCheckIn(e.id, uid));
    if (!was) return;
    ctx.rerender();
    toast(`Undid ${who}'s check-in`, 'ok', { undo: async () => {
      if (await attempt(() => ev.restoreCheckIn(e.id, uid, was), `${who} is checked in again`)) ctx.rerender();
    } });
  } else if (act === 'excuse') {
    const note = await askText({ title: `Excuse ${who}`, label: 'Why (optional)', required: false, ok: 'Excuse' });
    if (note === null) return;
    if (await attempt(() => ev.excuse(e.id, uid, true, note), `${who} is excused`)) ctx.rerender();
  } else if (act === 'unexcuse') {
    if (await attempt(() => ev.excuse(e.id, uid, false), `${who} isn't excused any more`)) ctx.rerender();
  }
}
