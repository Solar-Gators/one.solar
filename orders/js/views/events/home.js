/**
 * Events → My schedule: one place for what's on my plate.
 *   Check in now; the next three weeks (weeks.js); then one card with every question that waits for me (am I coming, when am I free, shifts to confirm, shifts
 *   offered to me), gone when it's all answered; then what I answered, and my shifts, with clashes flagged;
 *   Open sign-ups (published schedules I'm asked on, plus shifts up for grabs); what I'm running
 *   (events, polls, schedules); and how many of this semester's I came to (the list is folded away).
 */
import { auth } from '../../auth.js';
import { esc, fmtDate, askText, takeFlash, softReads, moreMenu } from '../../ui.js';
import { ev } from '../../events/api.js';
import { appTitle, icon } from '../../../../shared/icons.js';
import { kindTile, ring } from '../../../../shared/look.js';
import { pointAt } from '../../../../shared/point-card.js';
import { phase, standing, semesterOf } from '../../events/core.js';
import { HOLDING, STATUS_WORDS, STATUS_TONES } from '../../events/shifts.js';
import { loadBase, needsDatabase, header, eventHref, pollHref, scheduleHref, categoryChip, standingChip, inviteWords, attempt,
  organizes, tone, dayText, spanText, personName, newEventAction } from './kit.js';
import { eventRow, eventTile, eventFacts, whenChip, fact } from './row.js';
import { pollOpen } from './poll.js';
import { joinButton } from './join.js';
import { weeksCard } from './weeks.js';
import { offerPush } from '../../../../shared/push.js';
import { addToCalendar, calendarItem } from './calendar.js';

const RSVP = [['yes', 'Going'], ['maybe', 'Maybe'], ['no', 'Can\'t']];

/** Going / Maybe / Can't, with mine pressed. */
export function rsvpButtons(e, mine, { tick = '' } = {}) {
  return `<div class="ev-rsvp" role="group" aria-label="Are you going to ${esc(e.title)}?">${RSVP.map(([k, label]) =>
    `<button type="button" class="btn btn-sm${mine?.answer === k ? ' is-on' : ''}" data-rsvp="${k}" data-id="${esc(e.id)}" aria-pressed="${mine?.answer === k}">${k === 'yes' ? tick : ''}${label}</button>`).join('')}
    ${mine?.answer === 'no' && mine.note ? `<span class="muted small">(${esc(mine.note)})</span>` : ''}</div>`;
}
export const SAID = { yes: 'You\'re going', maybe: 'You said maybe', no: 'You can\'t make it' };
/** Wire the RSVP buttons: "Can't" asks why (optional). */
export function bindRsvp(el, mineOf, after) {
  el.querySelectorAll('[data-rsvp]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.id;
    const answer = b.dataset.rsvp;
    const mine = mineOf(id);
    let note = '';
    if (mine?.answer === answer && answer !== 'no') {
      if (await attempt(() => ev.rsvp(id, null), 'Answer taken back')) after();
      return;
    }
    if (answer === 'no') {
      note = await askText({ title: 'Can\'t make it', label: 'Why? (optional, shown to the hosts)', required: false, ok: 'Send', value: mine?.note || '' });
      if (note === null) return;
    }
    if (await attempt(() => ev.rsvp(id, answer, note || ''), answer === 'yes' ? 'See you there' : 'Thanks for letting them know')) after(answer);
  }));
}

const joinClass = (e) => (joinButton(e) ? ' is-joinable' : '');
const cancelledNote = (e) => (e.cancelled_at && e.cancel_note ? `<p class="muted small">${esc(e.cancel_note)}</p>` : '');

/** One event. actions: what can be done about it, as HTML. */
const eventLine = (b, e, { actions = '', more = '' } = {}) => eventRow({ tile: eventTile(e), title: e.title, href: eventHref(e.id), facts: `${eventFacts(b, e)}${whenChip(e)}`,
  more: `${more}${cancelledNote(e)}`, actions: `${joinButton(e)}${actions}`, cls: joinClass(e), attrs: `data-event="${esc(e.id)}"` });
/** One of my shifts. */
const shiftLine = (b, x, s, { actions = '', more = '', attrs = '' } = {}) => eventRow({ tile: eventTile(x), title: `${s?.title || x.title}${x.shift_label ? ` · ${x.shift_label}` : ''}`,
  href: s ? scheduleHref(s.id, 'sheet') : eventHref(x.id), facts: `${eventFacts(b, x)}${whenChip(x)}`, more: `${more}${cancelledNote(x)}`, actions: `${joinButton(x)}${actions}`,
  cls: ` ev-row-shift${joinClass(x)}`, attrs: attrs || `data-event="${esc(x.id)}"` });
/** What I answered, and the way to change it; without an answer, the way to give one. */
const answeredHtml = (e, mine) => `<span class="ev-answer">${mine ? `<span class="chip-tone tone-gray" data-answer="${esc(mine.answer)}">${esc(RSVP.find(([k]) => k === mine.answer)?.[1] || '')}</span>` : ''}
  <button type="button" class="link-btn" data-change aria-label="${mine ? 'Change your answer for' : 'Answer for'} ${esc(e.title)}">${mine ? 'Change' : 'Answer'}</button></span>
  <div data-choices hidden>${rsvpButtons(e, mine)}</div>`;

/** This many questions, then a button for the rest. */
const FIRST = 6;
/** Every past event as a small square, oldest first. An excused one doesn't count, so it isn't among them. */
const SQUARES = { came: ['check', 'came'], late: ['clock', 'late'], missed: ['', 'missed'] };
const square = (k) => `<i class="ev-square is-${k}">${SQUARES[k][0] ? icon(SQUARES[k][0], 14) : ''}</i>`;
const seasonHtml = ({ sem, list, came, late, excused, shifts, shiftsCame }) => {
  const kinds = Object.keys(SQUARES).filter((k) => list.some((x) => x.s === k));
  const words = `You came to ${came} of ${list.length} events${late ? `, ${late} of them late` : ''}`;
  return `${list.length ? ring(came, list.length, { size: 68, inside: true, what: 'events' }) : ''}<div class="ev-season-main"><h2>Your ${esc(sem.split(' ')[0].toLowerCase())} events</h2>
    ${list.length ? `<div class="ev-squares" role="group" aria-label="${esc(words)}">${list.map(({ e, s }) => `<span role="img" tabindex="0" aria-label="${esc(e.title)}, ${SQUARES[s][1]}"${pointAt([e.title, dayText(e.starts_at)])}>${square(s)}</span>`).join('')}</div>` : ''}
    <p class="ev-legend">${kinds.map((k) => `<span>${square(k)}${SQUARES[k][1]}</span>`).join('')}${excused ? `<span>excused from ${excused}</span>` : ''}${
    shifts ? `<span>shifts: checked in to ${shiftsCame} of ${shifts}</span>` : ''}</p></div>`;
};

export async function renderEventsHome(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const me = auth.user?.id;
  const load = softReads();
  const [b, all, mine, commitments, pollInv, answered, polls, schedules, mySch, swaps, conflicts] = await Promise.all([
    loadBase(), ev.events(), ev.mine(me), load(ev.myCommitments(me), [], 'your shifts'),
    load(ev.myPollInvites(me), [], 'polls'), load(ev.myAvailability(me), [], 'polls'), load(ev.polls(), [], 'polls'),
    load(ev.schedules(), [], 'schedules'), load(ev.mySchedules(me), [], 'schedules'), load(ev.swaps(), [], 'shift swaps'), load(ev.myConflicts(), [], 'clashes')]);
  const events = all.filter((e) => (e.kind || 'event') === 'event');
  const shiftById = new Map(all.filter((e) => e.kind === 'shift').map((e) => [e.id, e]));
  const schById = new Map(schedules.map((s) => [s.id, s]));
  const clashOf = new Map((conflicts || []).map((c) => [c.event_id, c.with]));
  const clashNote = (id) => {
    const w = clashOf.get(id);
    return w?.length ? `<p class="ev-clash" role="note">⚠ Same time as ${w.map((x) => esc(x.title)).join(', ')}</p>` : '';
  };

  const invited = new Map(mine.invitees.map((i) => [i.event_id, i]));
  const rsvpOf = new Map(mine.rsvps.map((r) => [r.event_id, r]));
  const attOf = new Map(mine.attendance.map((a) => [a.event_id, a]));
  const recOf = (e) => ({ invited: invited.has(e.id), excused: invited.get(e.id)?.excused, rsvp: rsvpOf.get(e.id), att: attOf.get(e.id) });
  const minePlus = events.filter((e) => invited.has(e.id) || attOf.has(e.id));

  const now = new Date();
  const hostsIt = (e) => e.host_id === me || (e.cohosts || []).includes(me);
  // Check-ins I can scan into (events and my shifts), not yet checked in.
  const checkInNow = all.filter((e) => (invited.has(e.id) || hostsIt(e)) && e.checkin_open && !e.cancelled_at && !attOf.has(e.id) && phase(e, now) !== 'over');

  // Needs you
  const answeredIds = new Set(answered.map((a) => a.poll_id));
  const toAnswer = polls.filter((p) => pollInv.some((i) => i.poll_id === p.id) && pollOpen(p) && !answeredIds.has(p.id));
  const toConfirm = commitments.filter((c) => c.status === 'pending' && shiftById.has(c.event_id) && new Date(shiftById.get(c.event_id).starts_at) > now);
  const offeredMe = swaps.filter((w) => w.status === 'offered' && w.to_user === me);

  // Coming up: events I'm invited to + my shifts, by time.
  const myShifts = commitments.filter((c) => HOLDING.includes(c.status) || c.status === 'waitlisted')
    .map((c) => ({ c, x: shiftById.get(c.event_id) })).filter(({ x }) => x && new Date(x.ends_at) > now);
  const coming = [
    ...minePlus.filter((e) => !hostsIt(e) && (['upcoming', 'now'].includes(phase(e, now)) || (e.cancelled_at && new Date(e.starts_at) > now))).map((e) => ({ at: e.starts_at, e })),
    ...myShifts.map((m) => ({ at: m.x.starts_at, ...m })),
  ].sort((a, z) => (a.at < z.at ? -1 : 1));

  // Open sign-ups: published self-sign-up schedules I'm asked on, still taking sign-ups; and shifts anyone can take.
  const asked = new Set(mySch.map((x) => x.schedule_id));
  const openSch = schedules.filter((s) => asked.has(s.id) && s.status === 'published' && !s.is_template && s.mode === 'self'
    && (!s.signup_opens_at || new Date(s.signup_opens_at) <= now) && (!s.signup_closes_at || new Date(s.signup_closes_at) > now));
  const grabs = swaps.filter((w) => w.status === 'offered' && !w.to_user && w.from_user !== me && asked.has(w.schedule_id));

  // Running: events I host, polls and schedules I organize.
  const hosting = events.filter((e) => hostsIt(e) && phase(e, now) !== 'over').sort((a, z) => (a.starts_at < z.starts_at ? -1 : 1));
  const leftOpen = events.filter((e) => hostsIt(e) && e.checkin_open && phase(e, now) === 'over');   // someone forgot to close check-in
  const runPolls = polls.filter((p) => organizes(p) && !p.schedule_id && (pollOpen(p) || !p.event_id));
  const runSch = schedules.filter((s) => organizes(s) && s.status !== 'closed' && !s.is_template);

  // What "Add to my calendar" offers: what I'm invited to (unless I said no) or host, and my shifts (not a waitlist place).
  const forCalendar = [
    ...events.filter((e) => (invited.has(e.id) || hostsIt(e)) && ['upcoming', 'now'].includes(phase(e, now)) && (hostsIt(e) || rsvpOf.get(e.id)?.answer !== 'no'))
      .map((e) => calendarItem(e, { tentative: rsvpOf.get(e.id)?.answer === 'maybe' })),
    ...myShifts.filter(({ c, x }) => HOLDING.includes(c.status) && !x.cancelled_at).map(({ c, x }) => calendarItem(x, { tentative: c.status !== 'confirmed' })),
  ].sort((a, z) => (a.starts_at < z.starts_at ? -1 : 1));

  // Attendance: events and shifts apart.
  const past = minePlus.filter((e) => phase(e, now) === 'over' || (e.cancelled_at && new Date(e.starts_at) <= now)).sort((a, z) => (a.starts_at < z.starts_at ? 1 : -1));
  const sem = semesterOf(now.toISOString());
  const thisSem = past.filter((e) => !e.cancelled_at && semesterOf(e.starts_at) === sem);
  const count = (s) => thisSem.filter((e) => standing(e, recOf(e)) === s).length;
  const came = count('came') + count('late');
  const pastShifts = commitments.filter((c) => HOLDING.includes(c.status)).map((c) => shiftById.get(c.event_id))
    .filter((x) => x && !x.cancelled_at && new Date(x.ends_at) <= now && semesterOf(x.starts_at) === sem);
  const shiftsCame = pastShifts.filter((x) => attOf.has(x.id)).length;

  // What waits for me, soonest first; an event I can check in to now is past the question.
  const here = new Set(checkInNow.map((e) => e.id));
  const unanswered = (m) => m.e && m.e.ask_rsvp && !m.e.cancelled_at && !here.has(m.e.id) && !rsvpOf.has(m.e.id) && !attOf.has(m.e.id) && !invited.get(m.e.id)?.excused;
  const pending = new Set(toConfirm.map((c) => c.id));
  const two = (yes, yesWords, no, noWords) => `<div class="ev-rsvp is-two"><button type="button" class="btn btn-sm" ${yes}>${yesWords}</button><button type="button" class="btn btn-sm" ${no}>${noWords}</button></div>`;
  const asks = [
    ...coming.filter(unanswered).map((m) => ({ at: m.at, html: eventLine(b, m.e, { actions: rsvpButtons(m.e, null), more: clashNote(m.e.id) }) })),
    ...toConfirm.map((c) => {
      const x = shiftById.get(c.event_id);
      return { at: x.starts_at, html: shiftLine(b, x, schById.get(c.schedule_id), { attrs: `data-c="${esc(c.id)}"`, more: `<p class="ev-ask-what">Confirm your shift</p>${clashNote(x.id)}`,
        actions: two('data-confirm', 'Confirm', 'data-cant', 'Can\'t make it') }) };
    }),
    ...offeredMe.map((w) => {
      const x = shiftById.get(w.event_id), s = schById.get(w.schedule_id);
      const line = { attrs: `data-swap="${esc(w.id)}"`, more: `<p class="ev-ask-what">${esc(personName(b, w.from_user))} offers you this shift${w.note ? `: “${esc(w.note)}”` : ''}</p>`,
        actions: two('data-take', 'Take it', 'data-no-swap', 'No thanks') };
      return { at: x?.starts_at || '', html: x ? shiftLine(b, x, s, line) : eventRow({ tile: kindTile('event', { size: 'lg', name: '' }), title: s?.title || 'A shift', href: scheduleHref(w.schedule_id, 'sheet'), facts: '', ...line }) };
    }),
    ...toAnswer.map((p) => ({ at: p.deadline || '9', html: eventRow({ tile: `<span class="ev-row-poll">${kindTile('poll', { size: 'lg', name: '' })}</span>`, title: p.title, href: pollHref(p.id), attrs: `data-poll="${esc(p.id)}"`,
      facts: `<span>When are you free?</span>${p.deadline ? fact('clock', `answer by ${esc(dayText(p.deadline))}`) : ''}`, actions: `<a class="btn btn-sm" href="${pollHref(p.id)}">Answer</a>` }) })),
  ].sort((a, z) => (a.at < z.at ? -1 : a.at > z.at ? 1 : 0));
  const comes = asks.length > toAnswer.length + offeredMe.length;   // at least one of them is "are you coming?"
  const rest = coming.filter((m) => !unanswered(m) && !(m.e && here.has(m.e.id)) && !(m.c && pending.has(m.c.id)));
  const allAnswered = rest.every((m) => m.e && rsvpOf.has(m.e.id));
  const season = thisSem.map((e) => ({ e, s: standing(e, recOf(e)) })).filter((x) => SQUARES[x.s]).reverse();
  // The next three weeks: what's on my plate, by my answer. Cancelled is left out (the list says so); a poll has no day yet.
  const answerLook = (e) => {
    if (hostsIt(e)) return ['going', 'you\'re hosting'];
    if (attOf.has(e.id)) return ['going', 'you checked in'];
    if (invited.get(e.id)?.excused) return ['no', 'you\'re excused'];
    const said = rsvpOf.get(e.id)?.answer;
    return { yes: ['going', 'you\'re going'], maybe: ['open', 'maybe'], no: ['no', 'you can\'t make it'] }[said] || (e.ask_rsvp ? ['ask', 'not answered yet'] : ['open', 'no answer needed']);
  };
  const SHIFT_LOOKS = { confirmed: ['going', 'confirmed'], pending: ['ask', 'waiting for you to confirm'], requested: ['open', 'waiting for approval'], waitlisted: ['open', 'on the waitlist'] };
  const inWeeks = [
    ...[...hosting, ...coming.filter((m) => m.e).map((m) => m.e)].map((e) => ({ e, title: e.title, href: eventHref(e.id), looks: answerLook(e) })),
    ...myShifts.map(({ c, x }) => ({ e: x, shift: c.schedule_id, looks: SHIFT_LOOKS[c.status] })),
    ...offeredMe.filter((w) => shiftById.has(w.event_id)).map((w) => ({ e: shiftById.get(w.event_id), shift: w.schedule_id, looks: ['ask', 'offered to you'] })),
  ].filter((m) => !m.e.cancelled_at).sort((a, z) => (a.e.starts_at < z.e.starts_at ? -1 : 1))
    .map(({ looks: [look, words], shift, ...m }) => ({ ...(shift ? { title: schById.get(shift)?.title || m.e.title, href: schById.has(shift) ? scheduleHref(shift, 'sheet') : eventHref(m.e.id) } : {}), ...m, look, words }));
  const weeks = weeksCard(b, inWeeks, now);
  el.innerHTML = `${takeFlash()}${newEventAction()}${header(appTitle('events', 'My schedule'), '',
    `<a class="btn" href="#/events/all">All events</a>${moreMenu([forCalendar.length && '<button type="button" data-calendar>Add to my calendar</button>'])}`)}
    ${load.note()}
    ${checkInNow.length ? `<section class="card ev-now os-next" data-next><h2>Check in now</h2>
      <ul class="ev-rows">${checkInNow.map((e) => eventLine(b, e, { actions: `<a class="btn btn-primary" href="#/events/checkin/${esc(e.id)}" data-check-in="${esc(e.id)}">I'm here</a>` })).join('')}</ul></section>` : ''}
    ${weeks.html}
    ${asks.length ? `<section class="card ev-needs${checkInNow.length ? '"' : ' os-next" data-next'}><div class="ev-ask-head">${kindTile('event', { name: '' })}<h2>${comes ? 'Are you coming?' : 'Waiting for your answer'} <span class="ev-count">${asks.length}</span></h2>
        <span class="muted small">The hosts plan with your answer</span></div>
      <ul class="ev-rows">${asks.slice(0, FIRST).map((x) => x.html).join('')}</ul>
      ${asks.length > FIRST ? `<details class="ev-more-asks"><summary>Show ${asks.length - FIRST} more</summary><ul class="ev-rows">${asks.slice(FIRST).map((x) => x.html).join('')}</ul></details>` : ''}</section>` : ''}
    ${rest.length ? `<section class="card" data-coming><h2>${allAnswered ? 'Answered' : 'Coming up'}</h2>
      <ul class="ev-rows">${rest.map((m) => {
        if (m.x) return shiftLine(b, m.x, schById.get(m.c.schedule_id), { more: clashNote(m.x.id), actions: m.x.cancelled_at ? '' : swaps.some((w) => w.commitment_id === m.c.id && w.status === 'offered') ? tone('amber', 'Offered, still yours') : tone(m.c.status === 'confirmed' ? 'gray' : STATUS_TONES[m.c.status], STATUS_WORDS[m.c.status]) });
        const { e } = m;
        return eventLine(b, e, { more: clashNote(e.id), actions: e.cancelled_at ? '' : attOf.has(e.id) || invited.get(e.id)?.excused ? standingChip(standing(e, recOf(e))) : e.ask_rsvp ? answeredHtml(e, rsvpOf.get(e.id)) : '' });
      }).join('')}</ul></section>`
      : asks.length || checkInNow.length ? '' : '<section class="card"><p class="empty">Nothing coming up. When you\'re invited to an event or put on a shift, it shows here.</p></section>'}
    ${openSch.length || grabs.length ? `<section class="card"><div class="card-head"><h2>Open sign-ups</h2></div><ul class="ev-plain">
      ${openSch.map((s) => `<li><span><strong>${esc(s.title)}</strong>${s.signup_closes_at ? ` <span class="muted small">closes ${esc(dayText(s.signup_closes_at))}</span>` : ''}
        ${s.per_member_min ? ` <span class="muted small">· asked: at least ${s.per_member_min} each</span>` : ''}</span><a class="btn btn-sm" href="${scheduleHref(s.id, 'sheet')}">Sign up</a></li>`).join('')}
      ${grabs.map((w) => {
        const x = shiftById.get(w.event_id);
        return `<li><span>${tone('purple', 'Up for grabs')} <strong>${esc(schById.get(w.schedule_id)?.title || '')}</strong> ${x ? `${esc(dayText(x.starts_at))} ${esc(spanText(x))}` : ''} · from ${esc(personName(b, w.from_user))}</span>
          <a class="btn btn-sm" href="${scheduleHref(w.schedule_id, 'sheet')}">See it</a></li>`;
      }).join('')}</ul></section>` : ''}
    ${hosting.length || runPolls.length || runSch.length || leftOpen.length ? `<section class="card"><div class="card-head"><h2>You're running</h2></div>
      ${leftOpen.length ? `<ul class="ev-plain">${leftOpen.map((e) => `<li><span>${tone('amber', 'Check-in still open')} <strong>${esc(e.title)}</strong> <span class="muted small">is over</span></span>
        <button type="button" class="btn btn-sm" data-close-checkin="${esc(e.id)}">Close it</button></li>`).join('')}</ul>` : ''}
      ${runSch.length || runPolls.length ? `<ul class="ev-plain">${runSch.map((s) => `<li><span>${tone(s.status === 'draft' ? 'gray' : 'green', s.status === 'draft' ? 'Draft schedule' : 'Schedule')} <strong>${esc(s.title)}</strong></span>
          <a class="btn btn-sm" href="${scheduleHref(s.id)}">Coverage</a></li>`).join('')}
        ${runPolls.map((p) => `<li><span>${tone('blue', pollOpen(p) ? 'Poll open' : 'Poll closed')} <strong>${esc(p.title)}</strong></span><a class="btn btn-sm" href="${pollHref(p.id)}">Results</a></li>`).join('')}</ul>` : ''}
      ${hosting.length ? `<ul class="ev-rows">${hosting.map((e) => eventLine(b, e, { more: `<p class="muted small">Invited: ${esc(inviteWords(b, e))}</p>`,
        actions: e.cancelled_at ? '' : `<a class="btn btn-sm" href="${eventHref(e.id, 'screen')}">Check-in screen</a>` })).join('')}</ul>` : ''}</section>` : ''}
    ${past.length || pastShifts.length ? `<section class="card ev-season" data-my-summary>
      ${season.length || pastShifts.length || count('excused') ? seasonHtml({ sem, list: season, came, late: count('late'), excused: count('excused'), shifts: pastShifts.length, shiftsCame }) : '<div class="ev-season-main"><h2>Past events</h2></div>'}
      ${past.length ? `<button type="button" class="btn" data-past aria-expanded="false" aria-controls="ev-past">Show the list</button>
      <div id="ev-past" hidden><div class="table-wrap"><table class="table stack-mobile request-cards" data-fit><thead><tr><th>Date</th><th>Event</th><th>Category</th><th>You</th></tr></thead><tbody>
        ${past.map((e) => `<tr><td data-label="Date">${esc(fmtDate(e.starts_at))}</td><td data-label="Event" class="cell-primary"><a href="${eventHref(e.id)}">${esc(e.title)}</a></td>
          <td data-label="Category">${categoryChip(b, e.category_id)}</td><td data-label="You">${standingChip(standing(e, recOf(e))) || '<span class="muted">—</span>'}</td></tr>`).join('')}
      </tbody></table></div></div>` : ''}</section>` : ''}`;

  weeks.bind(el);
  bindRsvp(el, (id) => rsvpOf.get(id), async (answer) => {
    await ctx.rerender();
    if (answer === 'yes') offerPush(() => document.querySelector('.page-header'), { team: ctx.config.notifications, event: 'event_reminder' });
  });
  el.querySelectorAll('[data-change]').forEach((x) => x.addEventListener('click', () => {
    const choices = x.closest('.ev-row').querySelector('[data-choices]');
    choices.hidden = false;
    x.parentElement.hidden = true;
    (choices.querySelector('[aria-pressed="true"]') || choices.querySelector('button')).focus();
  }));
  el.querySelector('[data-past]')?.addEventListener('click', (x) => {
    const list = el.querySelector('#ev-past');
    list.hidden = !list.hidden;
    x.currentTarget.setAttribute('aria-expanded', String(!list.hidden));
    x.currentTarget.textContent = list.hidden ? 'Show the list' : 'Hide the list';
  });
  el.querySelectorAll('[data-close-checkin]').forEach((x) => x.addEventListener('click', async () => {
    if (await attempt(() => ev.setCheckin(x.dataset.closeCheckin, false), 'Check-in closed')) ctx.rerender();
  }));
  el.querySelector('[data-calendar]')?.addEventListener('click', () => addToCalendar(forCalendar));
  el.querySelector('.ev-needs')?.addEventListener('click', async (e) => {
    const li = e.target.closest('.ev-row');
    if (!li) return;
    if (li.dataset.c && e.target.closest('[data-confirm]') && (await attempt(() => ev.answerAssignment(li.dataset.c, true), 'Confirmed'))) return ctx.rerender();
    if (li.dataset.c && e.target.closest('[data-cant]')) {
      const note = await askText({ title: 'Can\'t make it', label: 'Why? (optional, shown to the organizers)', required: false, ok: 'Send' });
      if (note !== null && (await attempt(() => ev.answerAssignment(li.dataset.c, false, note), 'The organizers know'))) ctx.rerender();
      return;
    }
    if (li.dataset.swap && e.target.closest('[data-take]') && (await attempt(() => ev.answerSwap(li.dataset.swap, true), 'It\'s yours'))) return ctx.rerender();
    if (li.dataset.swap && e.target.closest('[data-no-swap]') && (await attempt(() => ev.answerSwap(li.dataset.swap, false), 'Told them'))) ctx.rerender();
  });
}
