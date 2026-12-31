/**
 * Events → "Find a time" (075). The New poll form (days, hours, steps, meeting length, who's asked, who must
 * attend, deadline), and a poll's page: paint your free times (and "maybe, if needed") on the left, everyone's
 * times as a heatmap on the right, the best windows for the meeting's length, and "Make it an event".
 * A shift poll (a schedule asking "which of these shifts can you do?") shows a list of shifts instead of a grid.
 */
import { auth } from '../../auth.js';
import { esc, setFlash, errorBox, takeFlash, fmtDateTime, renderRichText, todayISO } from '../../ui.js';
import { ev } from '../../events/api.js';
import { toLocalInput, fromLocalInput, whenText } from '../../events/core.js';
import {
  slotCount, slotMinute, minuteLabel, dayParts, zonedToUtc, otherZone, normalizeMarks, setSlot, heat, bestTimes,
  datesBetween, weekdaysFor, FREE, MAYBE, NOT, TEAM_TZ,
} from '../../events/slots.js';
import { guardLeaving, releaseGuard } from '../../leaveGuard.js';
import { keptForm } from './kept.js';
import { loadBase, needsDatabase, header, mayCreate, organizes, pollHref, scheduleHref, eventHref, personName, attempt,
  toast, formDialog, tone, dayText, spanText } from './kit.js';
import { inviteFields, bindInvite, readInvite, pickedPeople, startInvite, reachText } from './pickers.js';
import { linkBox, bindLinkBox } from './linkbox.js';
import { peoplePicker, bindPeoplePicker } from './people.js';
import '../../textPictures.js';   // pictures in its texts

const opt = (v, label, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];
const lengthWords = (m) => (m < 60 ? `${m} minutes` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} hour${m === 60 ? '' : 's'}`);
const timeOptions = (sel, from = 0, to = 1440) => {
  let h = '';
  for (let m = from; m <= to; m += 30) h += opt(m, minuteLabel(m), m === sel);
  return h;
};

/** "Open · 9 of 13 answered", "Closed", "Decided". */
export function pollState(p) {
  if (p.event_id) return ['Decided', 'green'];
  if (p.closed_at || (p.deadline && new Date(p.deadline) < new Date())) return ['Closed', 'gray'];
  return ['Open', 'blue'];
}
export const pollOpen = (p) => pollState(p)[0] === 'Open';

// ---- the form ------------------------------------------------------------------------------------------
/** A small calendar to pick dates: click a day, or drag across days. Two months, with ‹ › to move. */
function calendarHtml(start, picked) {
  const month = (y, m) => {
    const first = new Date(Date.UTC(y, m, 1));
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const lead = first.getUTCDay();
    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<span></span>';
    for (let d = 1; d <= days; d++) {
      const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const past = iso < todayISO();
      cells += `<button type="button" class="ev-cal-day${picked.has(iso) ? ' is-on' : ''}" data-day="${iso}" ${past ? 'disabled' : ''} aria-pressed="${picked.has(iso)}">${d}</button>`;
    }
    return `<div class="ev-cal-month"><div class="ev-cal-title">${first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</div>
      <div class="ev-cal-grid">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x) => `<b>${x}</b>`).join('')}${cells}</div></div>`;
  };
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth();
  return `<div class="ev-cal-nav"><button type="button" class="btn btn-ghost btn-sm" data-cal-prev aria-label="Earlier months">‹</button>
    <button type="button" class="btn btn-ghost btn-sm" data-cal-next aria-label="Later months">›</button></div>
    <div class="ev-cal-months">${month(y, m)}${month(m === 11 ? y + 1 : y, (m + 1) % 12)}</div>`;
}

export async function renderPollForm(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const editing = ctx.params.id;
  const [b, source] = await Promise.all([loadBase(), editing ? ev.poll(editing) : null]);
  if (editing && !source) {
    el.innerHTML = '<section class="card no-access"><h1>Poll not found</h1><p>It may have been deleted.</p><a class="btn" href="#/events">My schedule</a></section>';
    return;
  }
  if (editing ? !organizes(source) : !mayCreate()) {
    el.innerHTML = `<section class="card no-access"><h1>You can't ${editing ? 'edit this poll' : 'make polls'}</h1>
      <p>${editing ? 'Only its organizers or an Admin can.' : 'Your role needs "Create events". Leads and up have it; ask an Admin.'}</p><a class="btn" href="#/events">My schedule</a></section>`;
    return;
  }
  const answered = editing ? (await ev.pollResults(editing).catch(() => ({ answered: 0 }))).answered : 0;
  const kept = keptForm('poll', source);
  const p = { ...(source || { title: '', notes: '', dates: [], day_start: 960, day_end: 1260, slot_min: 30, length_min: 60, invite: startInvite(b),
    required: [], allow_maybe: true, names_visible: false, deadline: null, host_id: auth.user?.id, cohosts: [] }), ...kept.value };
  if (answered) Object.assign(p, { day_start: source.day_start, day_end: source.day_end, slot_min: source.slot_min });   // set since someone answered, whatever a draft says
  const picked = new Set(p.dates);
  let calStart = new Date(`${(p.dates[0] || todayISO()).slice(0, 7)}-01T00:00:00Z`);
  const lock = answered > 0;

  el.innerHTML = `${header(editing ? `Edit ${esc(source.title)}` : 'Find a time', 'Pick the days and hours to ask about. People paint when they\'re free.')}
    <form class="card ev-form ev-poll-form" novalidate>
      <div class="pm-dialog-error" aria-live="polite"></div>
      ${kept.note}
      <div class="form-grid">
        <div class="field span-4"><label for="pl-title">Title</label><input id="pl-title" name="title" maxlength="120" required value="${esc(p.title)}" placeholder="e.g. Electrical design review"></div>
      </div>
      <div class="ev-poll-when">
        <div class="field"><span class="label">Days</span>
          <div class="pm-seg" role="group" aria-label="How to pick days"><button type="button" class="is-on" data-days-mode="dates" aria-pressed="true">Pick dates</button><button type="button" data-days-mode="weekdays" aria-pressed="false">Weekdays</button></div>
          <div data-days-dates><div class="ev-cal" data-cal>${calendarHtml(calStart, picked)}</div>
            <p class="hint" data-days-count></p></div>
          <div data-days-weekdays hidden>
            <div class="pm-checks">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => `<label class="pm-check"><input type="checkbox" name="wd" value="${i}" ${i >= 1 && i <= 5 ? 'checked' : ''}> ${d}</label>`).join('')}</div>
            <div class="row-fields"><label>From <input type="date" name="wd_from" value="${todayISO()}"></label>
              <label>for <select name="wd_weeks">${[1, 2, 3, 4].map((w) => opt(w, `${w} week${w > 1 ? 's' : ''}`, w === 1)).join('')}</select></label>
              <button type="button" class="btn btn-sm" data-wd-apply>Use these days</button></div>
          </div>
        </div>
        <div class="field"><span class="label">Between</span>
          <div class="row-fields"><select name="day_start" aria-label="Earliest" ${lock ? 'disabled' : ''}>${timeOptions(p.day_start, 0, 1410)}</select> and
            <select name="day_end" aria-label="Latest" ${lock ? 'disabled' : ''}>${timeOptions(p.day_end, 30, 1440)}</select></div>
          <span class="label">Steps</span>
          <div class="pm-seg" role="group" aria-label="Steps">${[15, 30, 60].map((m) => `<button type="button" data-slot="${m}" class="${p.slot_min === m ? 'is-on' : ''}" aria-pressed="${p.slot_min === m}" ${lock ? 'disabled' : ''}>${m === 60 ? '1 hour' : `${m} min`}</button>`).join('')}</div>
          <p class="hint">Times are Eastern (the team's time).${lock ? ' People have answered, so the hours and steps are set; you can still add or take off days.' : ''}</p>
        </div>
        <div class="field"><label for="pl-len">Meeting length</label><select id="pl-len" name="length_min">${LENGTHS.map((m) => opt(m, lengthWords(m), m === p.length_min)).join('')}</select>
          <label for="pl-deadline">Answer by <span class="muted">(optional)</span></label><input id="pl-deadline" name="deadline" type="datetime-local" value="${esc(toLocalInput(p.deadline))}">
        </div>
      </div>
      <fieldset><legend>Who's asked</legend>${inviteFields(b, p.invite)}</fieldset>
      <fieldset><legend>Must attend <span class="muted">(optional)</span></legend>
        <p class="hint">A time one of them can't make is never ranked above one they can.</p>${peoplePicker(b, 'required', p.required, { label: 'Add someone who must attend' })}</fieldset>
      <fieldset><legend>Options</legend>
        <label class="pm-check"><input type="checkbox" name="allow_maybe" ${p.allow_maybe ? 'checked' : ''}> <span>Let people mark times as <em>maybe</em> (if needed)</span></label>
        <label class="pm-check"><input type="checkbox" name="names_visible" ${p.names_visible ? 'checked' : ''}> <span>Show everyone's names to the people asked <span class="muted">(otherwise they only see how many are free)</span></span></label>
        <label class="pm-check"><input type="checkbox" name="notify" ${kept.value?.notify ?? !editing ? 'checked' : ''}> Email the people asked${editing ? ' (only those newly asked)' : ''}</label>
        <div class="field"><span class="label">Co-organizers <span class="muted">(they can see names, edit and decide too)</span></span>${peoplePicker(b, 'cohost', p.cohosts || [], { label: 'Add a co-organizer' })}</div>
      </fieldset>
      <div class="form-actions">
        <a class="btn btn-ghost" href="${editing ? pollHref(editing) : '#/events'}">Cancel</a>
        <button type="submit" class="btn btn-primary" data-submit>${editing ? 'Save changes' : 'Send poll'}</button>
      </div>
    </form>`;

  const form = el.querySelector('form');
  bindInvite(form, 'inv', b);
  bindPeoplePicker(form, b);
  let slot = p.slot_min;
  let dirty = !!kept.draft;
  const changed = () => {
    dirty = true;
    reach();
    kept.keep(typed());
  };
  /** How many people the button asks, so that the whole team isn't asked by mistake. */
  function reach() {
    if (!editing) form.querySelector('[data-submit]').textContent = `Send poll${reachText(b, readInvite(form), 'to', pickedPeople(form, 'required'))}`;
  }
  reach();
  guardLeaving(el, () => dirty, { kept: true });
  kept.bind(form, ctx);
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  /** The form as it's saved. */
  function typed() {
    const f = form.elements;
    return {
      title: f.title.value.trim(), dates: [...picked].sort(), length_min: Number(f.length_min.value),
      invite: readInvite(form), required: pickedPeople(form, 'required'), cohosts: pickedPeople(form, 'cohost'),
      allow_maybe: f.allow_maybe.checked, names_visible: f.names_visible.checked, deadline: fromLocalInput(f.deadline.value), notify: f.notify.checked,
      ...(lock ? {} : { day_start: Number(f.day_start.value), day_end: Number(f.day_end.value), slot_min: slot }),
    };
  }
  const count = () => (form.querySelector('[data-days-count]').textContent = picked.size ? `${picked.size} day${picked.size === 1 ? '' : 's'} picked. Drag across days to pick a run.` : 'Click a day, or drag across several.');
  const drawCal = () => {
    form.querySelector('[data-cal]').innerHTML = calendarHtml(calStart, picked);
    count();
  };
  count();
  // Click or drag on the calendar: the first day pressed decides adding or taking off.
  const cal = form.querySelector('[data-cal]');
  let paint = null;
  const dayAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-day]:not([disabled])');
  const setDay = (btn) => {
    if (!btn || !cal.contains(btn)) return;
    if (paint && picked.size >= 31 && !picked.has(btn.dataset.day)) return toast('A poll can ask about 31 days at most.', 'bad');
    if (paint) picked.add(btn.dataset.day); else picked.delete(btn.dataset.day);
    btn.classList.toggle('is-on', picked.has(btn.dataset.day));
    btn.setAttribute('aria-pressed', String(picked.has(btn.dataset.day)));
    count();
    changed();
  };
  cal.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('[data-day]:not([disabled])');
    if (!btn) return;
    e.preventDefault();
    paint = !picked.has(btn.dataset.day);
    try { cal.setPointerCapture(e.pointerId); } catch { /* fine */ }
    setDay(btn);
  });
  cal.addEventListener('pointermove', (e) => paint !== null && setDay(dayAt(e)));
  const stop = () => (paint = null);
  cal.addEventListener('pointerup', stop);
  cal.addEventListener('pointercancel', stop);
  cal.addEventListener('keydown', (e) => {   // keyboard: Space / Enter on a day
    const btn = e.target.closest('[data-day]');
    if (btn && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      paint = !picked.has(btn.dataset.day);
      setDay(btn);
      paint = null;
    }
  });
  cal.addEventListener('click', (e) => {
    if (e.target.closest('[data-cal-prev]')) { calStart = new Date(Date.UTC(calStart.getUTCFullYear(), calStart.getUTCMonth() - 1, 1)); drawCal(); }
    if (e.target.closest('[data-cal-next]')) { calStart = new Date(Date.UTC(calStart.getUTCFullYear(), calStart.getUTCMonth() + 1, 1)); drawCal(); }
  });
  form.querySelectorAll('[data-days-mode]').forEach((btn) => btn.addEventListener('click', () => {
    form.querySelectorAll('[data-days-mode]').forEach((x) => { x.classList.toggle('is-on', x === btn); x.setAttribute('aria-pressed', String(x === btn)); });
    form.querySelector('[data-days-dates]').hidden = btn.dataset.daysMode !== 'dates';
    form.querySelector('[data-days-weekdays]').hidden = btn.dataset.daysMode !== 'weekdays';
  }));
  form.querySelector('[data-wd-apply]').addEventListener('click', () => {
    const days = [...form.querySelectorAll('[name=wd]:checked')].map((x) => Number(x.value));
    const list = weekdaysFor(form.elements.wd_from.value || todayISO(), days, Number(form.elements.wd_weeks.value));
    picked.clear();
    list.forEach((d) => picked.add(d));
    calStart = new Date(`${(list[0] || todayISO()).slice(0, 7)}-01T00:00:00Z`);
    drawCal();
    changed();
    form.querySelector('[data-days-mode="dates"]').click();
    toast(`Picked ${list.length} day${list.length === 1 ? '' : 's'}`);
  });
  form.querySelectorAll('[data-slot]').forEach((btn) => btn.addEventListener('click', () => {
    slot = Number(btn.dataset.slot);
    changed();
    form.querySelectorAll('[data-slot]').forEach((x) => { x.classList.toggle('is-on', x === btn); x.setAttribute('aria-pressed', String(x === btn)); });
  }));

  form.addEventListener('submit', async (x) => {
    x.preventDefault();
    const btn = form.querySelector('[data-submit]');
    const err = form.querySelector('.pm-dialog-error');
    if (!form.checkValidity()) return form.reportValidity();
    const f = form.elements;
    const start = Number(f.day_start.value);
    const end = Number(f.day_end.value);
    const fail = (m) => {
      err.innerHTML = errorBox(new Error(m));
      err.scrollIntoView({ block: 'center' });
    };
    if (!picked.size) return fail('Pick at least one day.');
    if (end <= start) return fail('The latest time has to be after the earliest.');
    if ((end - start) % slot) return fail(`With ${slot}-minute steps, the hours have to be a whole number of steps.`);
    if (Number(f.length_min.value) > end - start) return fail('The meeting is longer than the hours you\'re asking about.');
    const body = typed();
    btn.disabled = true;
    err.innerHTML = '';
    try {
      const saved = await ev.savePoll(editing || null, body);
      releaseGuard();
      kept.drop();
      setFlash(editing ? 'Saved.' : `Sent "${saved.title}".`);
      location.hash = pollHref(saved.id);
    } catch (e2) {
      btn.disabled = false;
      fail(e2.message);
    }
  });
}

// ---- the poll ------------------------------------------------------------------------------------------
/** The grid (mine or everyone's). cell(d, i) returns [class, title, text, style]. */
function gridHtml(p, id, cell, { label }) {
  const n = slotCount(p);
  const long = p.dates.length > 7;   // a week fits on a phone; more days slide, with their names
  const cols = `${long ? '52px' : 'minmax(40px, 52px)'} repeat(${p.dates.length}, minmax(${long ? '44px' : '0'}, 1fr))`;
  let h = `<div class="${long ? 'ev-grid-slide' : ''}"><div class="ev-grid-head" style="grid-template-columns:${cols}"><span></span>${p.dates.map((d) => {
    const x = dayParts(d);
    return `<span class="ev-grid-day">${x.weekday}<small>${x.date}</small></span>`;
  }).join('')}</div><div class="ev-grid" id="${id}" role="grid" aria-label="${esc(label)}" style="grid-template-columns:${cols}">`;
  for (let i = 0; i < n; i++) {
    const m = slotMinute(p, i);
    h += `<span class="ev-grid-time">${m % 60 === 0 ? minuteLabel(m, { short: true }) : ''}</span>`;
    p.dates.forEach((d, j) => {
      const [cls, title, text, style] = cell(d, i);
      h += `<span class="ev-slot ${cls}${m % 60 === 0 ? ' is-hour' : ''}"${style ? ` style="${style}"` : ''} role="gridcell" data-d="${j}" data-i="${i}" title="${esc(title)}" tabindex="-1">${text || ''}</span>`;
    });
  }
  return `${h}</div></div>`;
}

export async function renderPoll(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const id = ctx.params.id;
  const [b, p] = await Promise.all([loadBase(), ev.poll(id)]);
  if (!p) {
    el.innerHTML = '<section class="card no-access"><h1>Poll not found</h1><p>It may have been deleted, or you aren\'t asked.</p><a class="btn" href="#/events">My schedule</a></section>';
    return;
  }
  if (p.grid === 'shifts') return renderShiftPoll(el, ctx, b, p);
  const me = auth.user?.id;
  const runs = organizes(p);
  const [res, invitees, decided] = await Promise.all([ev.pollResults(id), ev.myPollInvites(me), p.event_id ? ev.event(p.event_id).catch(() => null) : null]);
  const asked = invitees.some((i) => i.poll_id === id);
  const open = pollOpen(p);
  const [state, stateTone] = pollState(p);
  const mineRow = res.rows.find((r) => r.mine);
  let mine = normalizeMarks(p, mineRow?.marks || {});
  let note = mineRow?.note || '';
  const other = otherZone(p.tz || TEAM_TZ);
  const n = slotCount(p);
  const names = res.names;
  const range = p.dates.length === 1 ? dayText(`${p.dates[0]}T12:00:00`) : `${dayText(`${p.dates[0]}T12:00:00`)} – ${dayText(`${p.dates[p.dates.length - 1]}T12:00:00`)}`;

  const actions = runs ? `<a class="btn" href="${pollHref(id, 'edit')}">Edit</a>
    ${!p.event_id ? `<button type="button" class="btn" data-open-toggle>${p.closed_at ? 'Reopen' : 'Close poll'}</button>` : ''}
    <button type="button" class="btn btn-ghost text-danger" data-delete>Delete</button>` : '';

  el.innerHTML = `${takeFlash()}${header(esc(p.title), `${tone(stateTone, state)} <span>${esc(range)} · ${esc(minuteLabel(p.day_start))} – ${esc(minuteLabel(p.day_end))} Eastern · ${esc(lengthWords(p.length_min))}${p.deadline ? ` · answer by ${esc(fmtDateTime(p.deadline))}` : ''} · asked by ${esc(personName(b, p.host_id))}</span>`, actions)}
    ${decided ? `<div class="alert alert-success" role="status"><strong>Decided:</strong> <a href="${eventHref(decided.id)}">${esc(decided.title)}</a>, ${esc(whenText(decided))}.</div>` : ''}
    ${runs && p.invite?.link && open ? linkBox('poll', id) : ''}
    ${p.notes ? `<section class="card rt-text">${renderRichText(p.notes, { pictures: 'text' })}</section>` : ''}
    ${other ? `<p class="hint ev-tz-note">These times are Eastern (the team's time). You're in ${esc(other.replace(/_/g, ' '))}: the times below are not your local times.</p>` : ''}
    <div class="ev-poll-switch pm-seg" role="group" aria-label="Show"><button type="button" class="is-on" data-show="mine" aria-pressed="true">Mine</button><button type="button" data-show="all" aria-pressed="false">Everyone</button></div>
    <div class="ev-poll-grids" data-showing="mine">
      <section class="card ev-poll-mine">
        <div class="card-head"><h2>Your times</h2>
          ${asked && open && p.allow_maybe ? `<div class="pm-seg" role="group" aria-label="Brush"><button type="button" class="is-on" data-brush="${FREE}" aria-pressed="true">Free</button><button type="button" data-brush="${MAYBE}" aria-pressed="false">Maybe</button></div>` : ''}</div>
        ${!asked ? '<p class="muted">You aren\'t asked in this poll.</p>'
          : !open ? `<p class="muted">${p.event_id ? 'It\'s decided.' : 'This poll is closed.'} Your answers are shown below.</p>${gridHtml(p, 'ev-mine', (d, i) => [mine[d][i] === FREE ? 'is-free' : mine[d][i] === MAYBE ? 'is-maybe' : '', '', ''], { label: 'Your times' })}`
          : `<p class="hint">Drag to paint the times you're free${p.allow_maybe ? ' (Maybe: if it has to be)' : ''}. Start on a painted slot to clear. Saved as you go. <span class="ev-saved" data-saved aria-live="polite"></span></p>
            ${gridHtml(p, 'ev-mine', (d, i) => [mine[d][i] === FREE ? 'is-free' : mine[d][i] === MAYBE ? 'is-maybe' : '', '', ''], { label: 'Your times' })}
            <div class="ev-poll-mine-foot"><input type="text" name="note" maxlength="300" value="${esc(note)}" placeholder="A note for the organizer (optional)" aria-label="Note"></div>`}
        <div class="ev-legend"><span><i class="is-free"></i> Free</span>${p.allow_maybe ? '<span><i class="is-maybe"></i> Maybe</span>' : ''}</div>
      </section>
      <section class="card ev-poll-all">
        <div class="card-head"><h2>Everyone <span class="muted small" data-answered>${res.answered} of ${res.invited} answered</span></h2>
          ${names ? `<div class="ev-chips" data-filters></div>` : ''}</div>
        <p class="hint">Darker = more people free. ${names ? 'Hover or tap a slot to see who.' : 'Hover or tap a slot to see how many.'}</p>
        <div data-heat></div>
        <div class="ev-legend" data-ramp></div>
      </section>
    </div>
    <div class="ev-poll-side">
      <section class="card"><h2>Best times for ${esc(lengthWords(p.length_min))}</h2><div data-best></div>
        <p class="hint">${p.required.length && names ? 'Ranked by: everyone who must attend, then how many are free, then maybe.' : 'Ranked by how many are free, then maybe.'}</p></section>
      <section class="card"><h2>Slot</h2><div class="ev-slot-detail" data-detail><p class="muted">Hover or tap a slot in "Everyone".</p></div></section>
      ${runs && res.waiting?.length ? `<section class="card"><h2>Not answered yet (${res.waiting.length})</h2><p>${res.waiting.map((u) => esc(personName(b, u))).join(', ')}</p>
        <p class="hint">They get a reminder a day before the deadline (if there is one), and it's in their "Waiting on you".</p></section>` : ''}
      ${runs && names ? `<section class="card"><h2>Notes</h2>${res.rows.filter((r) => r.note).map((r) => `<p><strong>${esc(personName(b, r.user_id))}:</strong> ${esc(r.note)}</p>`).join('') || '<p class="muted">None.</p>'}</section>` : ''}
    </div>`;

  // ---- everyone's times, filters, best times ----
  let filter = 'all';
  const rowsFor = () => {
    const others = res.rows.filter((r) => !r.mine).concat(asked ? [{ user_id: me, marks: mine, mine: true }] : []);
    if (!names || filter === 'all') return others;
    if (filter === 'required') return others.filter((r) => p.required.includes(r.user_id));
    const [k, v] = filter.split(':');
    return others.filter((r) => b.org.some((o) => o.user_id === r.user_id && (k === 'division' ? o.division_id === v : o.subsystem_id === v)));
  };
  if (names) {
    const ids = new Set(res.rows.map((r) => r.user_id).concat(asked ? [me] : []));
    const divs = [...new Set(b.org.filter((o) => ids.has(o.user_id)).map((o) => o.division_id))].filter((d) => b.names.division.get(d));
    const subs = [...new Set(b.org.filter((o) => ids.has(o.user_id) && o.subsystem_id).map((o) => o.subsystem_id))].filter((s) => b.names.subsystem.get(s));
    el.querySelector('[data-filters]').innerHTML = [['all', 'All'], ...(p.required.length ? [['required', 'Must attend']] : []),
      ...divs.map((d) => [`division:${d}`, b.names.division.get(d)]), ...subs.map((s) => [`subsystem:${s}`, b.names.subsystem.get(s)])]
      .map(([k, l]) => `<button type="button" class="ev-chip${k === 'all' ? ' is-on' : ''}" data-filter="${esc(k)}" aria-pressed="${k === 'all'}">${esc(l)}</button>`).join('');
  }
  const drawHeat = () => {
    const rows = rowsFor();
    const h = heat(p, rows);
    const max = Math.max(1, rows.length);
    el.querySelector('[data-heat]').innerHTML = gridHtml(p, 'ev-heat', (d, i) => {
      const c = h[d][i];
      const pct = Math.round((c.free / max) * 85 + (c.maybe / max) * 25);
      return ['is-heat', `${c.free} free${c.maybe ? `, ${c.maybe} maybe` : ''}`, c.free ? String(c.free) : '', `--heat:${Math.min(90, pct)}%`];
    }, { label: 'Everyone\'s times' });
    el.querySelector('[data-ramp]').innerHTML = `<span>0</span><span class="ev-ramp">${[0, 25, 50, 75, 90].map((x) => `<i style="--heat:${x}%"></i>`).join('')}</span><span>${rows.length} free</span>`;
    const best = bestTimes(p, rows, { required: names ? p.required : [], limit: 5 });
    el.querySelector('[data-best]').innerHTML = best.length ? `<ol class="ev-best">${best.map((w, k) => {
      const missingNames = w.missing.map((u) => personName(b, u).split(' ')[0]);
      return `<li class="ev-best-row"><div><strong>${esc(dayText(`${w.date}T12:00:00`))}, ${esc(minuteLabel(w.startMin))} – ${esc(minuteLabel(w.endMin))}</strong>
        <div class="muted small">${w.yes.length} of ${rows.length} free${w.maybe.length ? ` · ${w.maybe.length} maybe` : ''}
        ${missingNames.length ? ` · ${tone('amber', `without ${missingNames.join(', ')}`)}` : names && p.required.length ? ` · ${tone('green', 'everyone who must attend')}` : ''}</div></div>
        ${runs && !p.event_id ? `<a class="btn btn-sm${k === 0 ? ' btn-primary' : ''}" data-make href="#/events/new?poll=${esc(id)}&start=${encodeURIComponent(new Date(zonedToUtc(w.date, w.startMin, p.tz)).toISOString())}&end=${encodeURIComponent(new Date(zonedToUtc(w.date, w.endMin, p.tz)).toISOString())}">Make it an event</a>` : ''}</li>`;
    }).join('')}</ol>` : '<p class="muted">No answers yet.</p>';
    // The best window, outlined on the heatmap.
    if (best[0]) {
      const j = p.dates.indexOf(best[0].date);
      for (let i = best[0].start; i < best[0].start + best[0].len; i++) el.querySelector(`#ev-heat [data-d="${j}"][data-i="${i}"]`)?.classList.add('is-best');
    }
  };
  drawHeat();
  const detail = (cellEl) => {
    el.querySelectorAll('#ev-heat .is-hot').forEach((c) => c.classList.remove('is-hot'));
    cellEl.classList.add('is-hot');
    const d = p.dates[Number(cellEl.dataset.d)];
    const i = Number(cellEl.dataset.i);
    const rows = rowsFor();
    const yes = rows.filter((r) => r.marks?.[d]?.[i] === FREE);
    const may = rows.filter((r) => r.marks?.[d]?.[i] === MAYBE);
    const no = rows.filter((r) => ![FREE, MAYBE].includes(r.marks?.[d]?.[i]));
    const who = (list) => (names ? list.map((r) => esc(r.mine ? 'You' : personName(b, r.user_id)) + (p.required.includes(r.user_id) ? ' <span class="muted">(must attend)</span>' : '')).join(', ') : '') || '—';
    el.querySelector('[data-detail]').innerHTML = `<p><strong>${esc(dayText(`${d}T12:00:00`))}, ${esc(minuteLabel(slotMinute(p, i)))}</strong></p>
      <p><span class="ev-free">Free (${yes.length})</span> ${names ? who(yes) : ''}</p>
      ${p.allow_maybe ? `<p><span class="ev-maybe">Maybe (${may.length})</span> ${names ? who(may) : ''}</p>` : ''}
      <p><span class="muted">Not free (${no.length})</span> ${names ? who(no) : ''}</p>`;
  };
  el.addEventListener('pointerover', (e) => { const c = e.target.closest('#ev-heat .ev-slot'); if (c) detail(c); });
  el.addEventListener('click', (e) => {
    const c = e.target.closest('#ev-heat .ev-slot');
    if (c) detail(c);
    const f = e.target.closest('[data-filter]');
    if (f) {
      filter = f.dataset.filter;
      el.querySelectorAll('[data-filter]').forEach((x) => { x.classList.toggle('is-on', x === f); x.setAttribute('aria-pressed', String(x === f)); });
      drawHeat();
    }
    const s = e.target.closest('[data-show]');
    if (s) {
      el.querySelector('.ev-poll-grids').dataset.showing = s.dataset.show;
      el.querySelectorAll('[data-show]').forEach((x) => { x.classList.toggle('is-on', x === s); x.setAttribute('aria-pressed', String(x === s)); });
    }
  });

  // ---- painting my times ----
  const grid = el.querySelector('.ev-poll-mine #ev-mine');
  if (asked && open && grid) {
    let brush = FREE;
    let painting = null;
    let timer = null;
    const saved = el.querySelector('[data-saved]');
    const save = () => {
      clearTimeout(timer);
      saved.textContent = 'Saving…';
      timer = setTimeout(async () => {
        try {
          await ev.saveAvailability(id, mine, note);
          saved.textContent = 'Saved';
          el.querySelector('[data-answered]').textContent = `${res.answered + (mineRow ? 0 : 1)} of ${res.invited} answered`;
        } catch (err) {
          saved.textContent = '';
          toast(err.message, 'bad');
        }
      }, 600);
    };
    const paintCell = (c) => {
      const d = p.dates[Number(c.dataset.d)];
      const i = Number(c.dataset.i);
      if (mine[d][i] === painting) return;
      mine[d] = setSlot(mine[d], i, painting);
      c.classList.toggle('is-free', painting === FREE);
      c.classList.toggle('is-maybe', painting === MAYBE);
    };
    const cellAt = (e) => {
      const t = document.elementFromPoint(e.clientX, e.clientY);
      return t && t.classList?.contains('ev-slot') && grid.contains(t) ? t : null;
    };
    grid.addEventListener('pointerdown', (e) => {
      const c = e.target.closest('.ev-slot');
      if (!c) return;
      e.preventDefault();
      const d = p.dates[Number(c.dataset.d)];
      painting = mine[d][Number(c.dataset.i)] === brush ? NOT : brush;
      try { grid.setPointerCapture(e.pointerId); } catch { /* fine */ }
      paintCell(c);
    });
    grid.addEventListener('pointermove', (e) => {
      if (painting === null) return;
      const c = cellAt(e);
      if (c) paintCell(c);
    });
    const end = () => {
      if (painting === null) return;
      painting = null;
      drawHeat();
      save();
    };
    grid.addEventListener('pointerup', end);
    grid.addEventListener('pointercancel', end);
    // Keyboard: arrows move, Space paints with the brush.
    grid.querySelector('.ev-slot').tabIndex = 0;
    grid.addEventListener('keydown', (e) => {
      const c = e.target.closest('.ev-slot');
      if (!c) return;
      let d = Number(c.dataset.d);
      let i = Number(c.dataset.i);
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        painting = mine[p.dates[d]][i] === brush ? NOT : brush;
        paintCell(c);
        end();
        return;
      }
      const moves = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
      if (!moves[e.key]) return;
      e.preventDefault();
      d = Math.max(0, Math.min(p.dates.length - 1, d + moves[e.key][0]));
      i = Math.max(0, Math.min(n - 1, i + moves[e.key][1]));
      const next = grid.querySelector(`[data-d="${d}"][data-i="${i}"]`);
      c.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    });
    el.querySelectorAll('[data-brush]').forEach((x) => x.addEventListener('click', () => {
      brush = x.dataset.brush;
      el.querySelectorAll('[data-brush]').forEach((y) => { y.classList.toggle('is-on', y === x); y.setAttribute('aria-pressed', String(y === x)); });
    }));
    el.querySelector('[name=note]')?.addEventListener('change', (e) => {
      note = e.target.value.trim();
      save();
    });
  }

  // ---- organizer ----
  bindLinkBox(el);
  el.querySelector('[data-open-toggle]')?.addEventListener('click', async () => {
    if (await attempt(() => ev.setPollOpen(id, !!p.closed_at), p.closed_at ? 'Reopened' : 'Closed')) ctx.rerender();
  });
  el.querySelector('[data-delete]')?.addEventListener('click', async () => {
    const ok = await formDialog({ title: `Delete ${esc(p.title)}?`, danger: true, submit: 'Delete it',
      body: '<p>The poll and everyone\'s answers are deleted for good. An event made from it stays.</p>', onSubmit: () => ev.removePoll(id) });
    if (!ok) return;
    setFlash(`Deleted "${p.title}".`);
    location.hash = '#/events/all?tab=polls';
  });
}

/** A schedule's poll: "which of these shifts can you do?" as a list. */
async function renderShiftPoll(el, ctx, b, p) {
  const me = auth.user?.id;
  const runs = organizes(p);
  const [s, shifts, res, invites] = await Promise.all([ev.schedule(p.schedule_id), ev.shifts(p.schedule_id), ev.pollResults(p.id), ev.myPollInvites(me)]);
  const asked = invites.some((i) => i.poll_id === p.id);
  const open = pollOpen(p);
  const upcoming = shifts.filter((x) => !x.cancelled_at && new Date(x.starts_at) > new Date());
  const mineRow = res.rows.find((r) => r.mine);
  const mine = { ...(mineRow?.marks || {}) };
  const count = (sid, v) => res.rows.filter((r) => !r.mine && r.marks?.[sid] === v).length + (mine[sid] === v ? 1 : 0);
  const [state, stateTone] = pollState(p);
  el.innerHTML = `${takeFlash()}${header(`Which shifts can you do? ${esc(s?.title || p.title)}`, `${tone(stateTone, state)} <span>${res.answered} of ${res.invited} answered${p.deadline ? ` · answer by ${esc(fmtDateTime(p.deadline))}` : ''}</span>`,
    `${s ? `<a class="btn" href="${scheduleHref(s.id)}">Open the schedule</a>` : ''}${runs ? `<button type="button" class="btn" data-open-toggle>${p.closed_at ? 'Reopen' : 'Close'}</button>` : ''}`)}
    <section class="card">
      ${asked && open ? '<p class="hint">For each shift: Free, Maybe (if needed) or Can\'t. This isn\'t signing up: the organizers use it to plan, and you\'ll be asked to confirm any shift you\'re given.</p>' : ''}
      ${upcoming.length ? `<div class="ev-shiftpoll">${upcoming.map((x) => `<div class="ev-shiftpoll-row" data-sid="${esc(x.id)}">
        <div><strong>${esc(dayText(x.starts_at))}</strong> ${esc(spanText(x))}${x.shift_label ? ` · ${esc(x.shift_label)}` : ''}</div>
        ${asked && open ? `<div class="pm-seg" role="group" aria-label="Can you do it?">${[[FREE, 'Free'], ...(p.allow_maybe ? [[MAYBE, 'Maybe']] : []), [NOT, 'Can\'t']].map(([v, l]) =>
          `<button type="button" data-ans="${v}" class="${(mine[x.id] || '') === v ? 'is-on' : ''}" aria-pressed="${(mine[x.id] || '') === v}">${l}</button>`).join('')}</div>` : `<span>${tone(mine[x.id] === FREE ? 'green' : mine[x.id] === MAYBE ? 'amber' : 'gray', mine[x.id] === FREE ? 'Free' : mine[x.id] === MAYBE ? 'Maybe' : mine[x.id] === NOT ? 'Can\'t' : 'No answer')}</span>`}
        ${runs || res.names ? `<span class="muted small">${count(x.id, FREE)} free${p.allow_maybe ? ` · ${count(x.id, MAYBE)} maybe` : ''}</span>` : ''}
      </div>`).join('')}</div>` : '<p class="empty">No shifts still to come.</p>'}
      <p class="hint" data-saved aria-live="polite"></p>
    </section>`;
  el.querySelector('[data-open-toggle]')?.addEventListener('click', async () => {
    if (await attempt(() => ev.setPollOpen(p.id, !!p.closed_at), p.closed_at ? 'Reopened' : 'Closed')) ctx.rerender();
  });
  el.addEventListener('click', async (e) => {
    const b2 = e.target.closest('[data-ans]');
    if (!b2) return;
    const row = b2.closest('[data-sid]');
    mine[row.dataset.sid] = b2.dataset.ans;
    row.querySelectorAll('[data-ans]').forEach((x) => { x.classList.toggle('is-on', x === b2); x.setAttribute('aria-pressed', String(x === b2)); });
    const saved = el.querySelector('[data-saved]');
    saved.textContent = 'Saving…';
    try {
      // Only shifts that still exist (the poll checks).
      const keep = Object.fromEntries(Object.entries(mine).filter(([k]) => shifts.some((x) => x.id === k)));
      await ev.saveAvailability(p.id, keep, '');
      saved.textContent = 'Saved';
    } catch (err) {
      saved.textContent = '';
      toast(err.message, 'bad');
    }
  });
}

/** Start a shift poll for a schedule (or open the one it has). */
export async function askAvailability(s) {
  const existing = await ev.pollOfSchedule(s.id);
  if (existing) return existing;
  const result = await formDialog({
    title: 'Ask which shifts people can do',
    body: `<p>Everyone asked on <strong>${esc(s.title)}</strong> gets a list of its shifts still to come and answers Free, Maybe or Can't for each. It's not signing up: you'll use it to assign people (or to suggest a schedule).</p>
      <div class="field"><label for="sp-deadline">Answer by <span class="muted">(optional)</span></label><input id="sp-deadline" name="deadline" type="datetime-local"></div>
      <label class="pm-check"><input type="checkbox" name="notify" checked> Email them</label>`,
    submit: 'Ask them',
    onSubmit: (f) => ev.savePoll(null, { title: s.title, grid: 'shifts', schedule_id: s.id, deadline: fromLocalInput(f.elements.deadline.value), notify: f.elements.notify.checked }),
  });
  return result && result !== true ? result : null;
}
export { datesBetween };
