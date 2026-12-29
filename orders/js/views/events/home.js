/**
 * Events → My schedule: one place for what's on my plate.
 *   Needs you: availability polls to answer, shifts to confirm, shifts offered to me.
 *   Check in now; Coming up (events I'm invited to, with RSVP, and my shifts, with clashes flagged);
 *   Open sign-ups (published schedules I'm asked on, plus shifts up for grabs); what I'm running
 *   (events, polls, schedules); and my attendance (events and shifts counted apart).
 */
import { auth } from '../../auth.js';
import { esc, fmtDate, askText, takeFlash, softReads } from '../../ui.js';
import { ev } from '../../events/api.js';
import { phase, whenText, standing, semesterOf } from '../../events/core.js';
import { HOLDING, STATUS_WORDS, STATUS_TONES } from '../../events/shifts.js';
import { loadBase, needsDatabase, header, eventHref, pollHref, scheduleHref, categoryChip, phaseChip, standingChip, inviteWords, attempt,
  organizes, tone, dayText, spanText, personName, newEventAction } from './kit.js';
import { pollOpen } from './poll.js';
import { joinButton } from './join.js';
import { teamsLinkOf } from '../../events/teams.js';
import { addToCalendar, calendarItem } from './calendar.js';

const RSVP = [['yes', 'Going'], ['maybe', 'Maybe'], ['no', 'Can\'t make it']];

/** Going / Maybe / Can't make it, with mine pressed. */
export function rsvpButtons(e, mine) {
  return `<div class="ev-rsvp" role="group" aria-label="Are you going to ${esc(e.title)}?">${RSVP.map(([k, label]) =>
    `<button type="button" class="btn btn-sm${mine?.answer === k ? ' is-on' : ''}" data-rsvp="${k}" data-id="${esc(e.id)}" aria-pressed="${mine?.answer === k}">${label}</button>`).join('')}
    ${mine?.answer === 'no' && mine.note ? `<span class="muted small">(${esc(mine.note)})</span>` : ''}</div>`;
}
/** Wire the RSVP buttons: "Can't make it" asks why (optional). */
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
    if (await attempt(() => ev.rsvp(id, answer, note || ''), answer === 'yes' ? 'See you there' : 'Thanks for letting them know')) after();
  }));
}

/** " · NEB 100 or Teams" */
const where = (e) => [e.location, !e.cancelled_at && teamsLinkOf(e) ? 'Teams' : ''].filter(Boolean).join(' or ').replace(/^(?=.)/, ' · ');
const joinClass = (e) => (joinButton(e) ? ' is-joinable' : '');

/** mine: my RSVP (null: none yet); leave it out for no RSVP buttons. */
function eventCard(b, e, { mine = undefined, rec = null, actions = '', clash = '' } = {}) {
  return `<article class="ev-card${joinClass(e)}" data-event="${esc(e.id)}">
    <div class="ev-card-top">${categoryChip(b, e.category_id)} ${phaseChip(e)}</div>
    <h3><a href="${eventHref(e.id)}">${esc(e.title)}</a></h3>
    <p class="ev-when">${esc(whenText(e))}${esc(where(e))}</p>
    ${joinButton(e)}
    ${clash}
    ${rec ? `<p class="muted small">${standingChip(rec)}</p>` : ''}
    ${e.cancelled_at ? `<p class="muted small">Cancelled${e.cancel_note ? `: ${esc(e.cancel_note)}` : ''}</p>` : ''}
    ${!e.cancelled_at && e.ask_rsvp && mine !== undefined && phase(e) !== 'over' ? rsvpButtons(e, mine) : ''}
    ${actions}
  </article>`;
}
/** One of my shifts. */
function shiftCard(x, c, s, clash = '') {
  return `<article class="ev-card ev-card-shift${joinClass(x)}" data-event="${esc(x.id)}">
    <div class="ev-card-top">${tone('purple', 'Shift')} ${tone(STATUS_TONES[c.status], STATUS_WORDS[c.status])}</div>
    <h3><a href="${s ? scheduleHref(s.id, 'sheet') : eventHref(x.id)}">${esc(s?.title || x.title)}${x.shift_label ? ` · ${esc(x.shift_label)}` : ''}</a></h3>
    <p class="ev-when">${esc(dayText(x.starts_at))} ${esc(spanText(x))}${esc(where(x))}</p>
    ${joinButton(x)}
    ${clash}
    ${x.cancelled_at ? `<p class="muted small">Cancelled${x.cancel_note ? `: ${esc(x.cancel_note)}` : ''}</p>` : ''}
  </article>`;
}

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

  const needs = toAnswer.length + toConfirm.length + offeredMe.length;
  el.innerHTML = `${takeFlash()}${newEventAction()}${header('My schedule', 'Events you\'re invited to, your shifts, and anything waiting on you.',
    forCalendar.length ? '<button type="button" class="btn" data-calendar>Add to my calendar</button>' : '')}
    ${load.note()}
    ${needs ? `<section class="card ev-needs"><h2>Needs you <span class="ev-count">${needs}</span></h2><ul class="ev-plain">
      ${toAnswer.map((p) => `<li><span>${tone('blue', 'When are you free?')} <strong>${esc(p.title)}</strong>${p.deadline ? ` <span class="muted small">by ${esc(dayText(p.deadline))}</span>` : ''}</span>
        <a class="btn btn-sm" href="${pollHref(p.id)}">Answer</a></li>`).join('')}
      ${toConfirm.map((c) => {
        const x = shiftById.get(c.event_id);
        return `<li data-c="${esc(c.id)}"><span>${tone('amber', 'Confirm your shift')} <strong>${esc(schById.get(c.schedule_id)?.title || x.title)}</strong> ${esc(dayText(x.starts_at))} ${esc(spanText(x))}</span>
          <span><button type="button" class="btn btn-sm" data-confirm>Confirm</button><button type="button" class="btn btn-sm" data-cant>Can't</button></span></li>`;
      }).join('')}
      ${offeredMe.map((w) => {
        const x = shiftById.get(w.event_id);
        return `<li data-swap="${esc(w.id)}"><span>${tone('purple', 'Shift offered to you')} ${esc(personName(b, w.from_user))}: <strong>${esc(schById.get(w.schedule_id)?.title || x?.title || 'a shift')}</strong>
          ${x ? `${esc(dayText(x.starts_at))} ${esc(spanText(x))}` : ''}${w.note ? ` · “${esc(w.note)}”` : ''}</span>
          <span><button type="button" class="btn btn-sm" data-take>Take it</button><button type="button" class="btn btn-sm" data-no-swap>No thanks</button></span></li>`;
      }).join('')}</ul></section>` : ''}
    ${checkInNow.length ? `<section class="card ev-now"><h2>Check in now</h2>
      <div class="ev-grid">${checkInNow.map((e) => eventCard(b, e, { actions: `<a class="btn btn-primary" href="#/events/checkin/${esc(e.id)}" data-check-in="${esc(e.id)}">I'm here</a>` })).join('')}</div></section>` : ''}
    <section class="card"><div class="card-head"><h2>Coming up</h2></div>
      ${coming.length ? `<div class="ev-grid">${coming.map((m) => (m.e ? eventCard(b, m.e, { mine: rsvpOf.get(m.e.id) || null, clash: clashNote(m.e.id) })
        : shiftCard(m.x, m.c, schById.get(m.c.schedule_id), clashNote(m.x.id)))).join('')}</div>`
        : '<p class="empty">Nothing coming up. When you\'re invited to an event or put on a shift, it shows here.</p>'}</section>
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
      ${hosting.length ? `<div class="ev-grid">${hosting.map((e) => eventCard(b, e, { actions: `<p class="muted small">Invited: ${esc(inviteWords(b, e))}</p>
        <div class="form-actions"><a class="btn btn-sm" href="${eventHref(e.id)}">Open</a>${!e.cancelled_at ? `<a class="btn btn-sm" href="${eventHref(e.id, 'screen')}">Check-in screen</a>` : ''}</div>` })).join('')}</div>` : ''}</section>` : ''}
    <section class="card"><div class="card-head"><h2>My attendance</h2>
      ${thisSem.length ? `<p class="ev-summary" data-my-summary>${sem}: you came to <strong>${came}</strong> of ${thisSem.length - count('excused')} events${count('excused') ? ` (excused from ${count('excused')})` : ''}${count('late') ? `, ${count('late')} late` : ''}.</p>` : ''}
      ${pastShifts.length ? `<p class="ev-summary muted">Shifts this semester: checked in to ${shiftsCame} of ${pastShifts.length}.</p>` : ''}</div>
      ${past.length ? `<div class="table-wrap"><table class="table stack-mobile request-cards" data-fit><thead><tr><th>Date</th><th>Event</th><th>Category</th><th>You</th></tr></thead><tbody>
        ${past.map((e) => `<tr><td data-label="Date">${esc(fmtDate(e.starts_at))}</td><td data-label="Event" class="cell-primary"><a href="${eventHref(e.id)}">${esc(e.title)}</a></td>
          <td data-label="Category">${categoryChip(b, e.category_id)}</td><td data-label="You">${standingChip(standing(e, recOf(e))) || '<span class="muted">—</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">No past events yet.</p>'}</section>`;

  bindRsvp(el, (id) => rsvpOf.get(id), () => ctx.rerender());
  el.querySelectorAll('[data-close-checkin]').forEach((x) => x.addEventListener('click', async () => {
    if (await attempt(() => ev.setCheckin(x.dataset.closeCheckin, false), 'Check-in closed')) ctx.rerender();
  }));
  el.querySelector('[data-calendar]')?.addEventListener('click', () => addToCalendar(forCalendar));
  el.querySelector('.ev-needs')?.addEventListener('click', async (e) => {
    const li = e.target.closest('li');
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
