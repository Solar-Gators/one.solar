/**
 * Events → shift schedules (075).
 *   New / settings: what it's for, who's asked, organizers, how people get on shifts, and the rules.
 *   A schedule's page: organizers get Coverage (every shift with filled / needed per role, gaps first, assign /
 *   move / remove, approve sign-ups, suggestions), Sign-up sheet (what members see), People (shifts and hours
 *   each), and Log. Members get the sign-up sheet: sign up, join the waitlist, cancel, give a shift away, take
 *   one that's offered.
 * Each shift is an event underneath: "Open" goes to its page (attendance, check-in screen, log).
 */
import { auth } from '../../auth.js';
import { esc, setFlash, errorBox, takeFlash, fmtDateTime, askText, renderRichText, todayISO } from '../../ui.js';
import { quickButton } from '../../viewBar.js';
import { ask } from '../../../../shared/ask.js';
import { ev } from '../../events/api.js';
import { toLocalInput, fromLocalInput, peopleWords } from '../../events/core.js';
import { utcToZoned, shiftTimes, minuteLabel, FREE, MAYBE } from '../../events/slots.js';
import { HOLDING, ACTIVE, STATUS_WORDS, STATUS_TONES, MODE_WORDS, shiftFill, FILL_TONES, fillLabel, ruleShiftCount, ruleText, peopleFor,
  suggest, peopleLoad, hoursOf } from '../../events/shifts.js';
import { guardLeaving, releaseGuard } from '../../leaveGuard.js';
import { keptForm } from './kept.js';
import { loadBase, needsDatabase, header, mayCreate, organizes, scheduleHref, eventHref, pollHref, personName, placeOf, attempt, oneByOne, toast, formDialog,
  tone, dayText, spanText, dayKey, categoryChip, remember } from './kit.js';
import { inviteFields, bindInvite, readInvite, pickedPeople, rolesEditor, bindRoles, readRoles } from './pickers.js';
import { questionsEditor, bindQuestions, readQuestions } from './form.js';
import { peoplePicker, bindPeoplePicker, personSelect, bindPersonSelects } from './people.js';
import { askAvailability, pollOpen } from './poll.js';
import { linkBox, bindLinkBox } from './linkbox.js';
import { figures } from '../../../../shared/look.js';
import { offerPush } from '../../../../shared/push.js';
import { teamsField, bindTeamsField } from './join.js';
import { TEAMS_SINCE } from '../../events/teams.js';
import { addToCalendar, calendarItem } from './calendar.js';
import '../../textPictures.js';   // pictures in its texts

const opt = (v, label, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
const TZ = 'America/New_York';
const LOG_WORDS = {
  schedule_created: 'made the schedule', schedule_edited: 'changed the settings', schedule_published: 'published it', schedule_closed: 'closed sign-up',
  schedule_draft: 'made it a draft again', schedule_copied: 'copied it', series_added: 'added repeating shifts', series_edited: 'changed repeating shifts',
  series_deleted: 'removed repeating shifts', shift_added: 'added a shift', shift_edited: 'changed a shift', shift_cancelled: 'cancelled a shift',
  shift_uncancelled: 'brought back a shift', shift_deleted: 'deleted a shift', roles_changed: 'changed a shift\'s roles', signed_up: 'signed up:',
  cancelled_own: 'cancelled their shift:', removed: 'took off', assigned: 'assigned', suggested: 'added suggestions', proposals_published: 'sent out the suggestions',
  confirmed: 'confirmed:', declined: 'said they can\'t make it:', signup_approved: 'approved the sign-up of', signup_declined: 'turned down the sign-up of',
  moved: 'moved', waitlist_promoted: 'gave a waitlist place to', swap_offered: 'offered their shift', swap_taken: 'took a shift:', swap_declined: 'turned down a swap:',
  joined_link: 'joined by the invite link', link_reset: 'made a new invite link',
  poll_created: 'asked for availability', poll_closed: 'closed the availability poll', poll_reopened: 'reopened the availability poll', poll_edited: 'changed the availability poll',
};

// ---- settings (new or existing) ---------------------------------------------------------------------------
export async function renderScheduleForm(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const editing = ctx.params.id;
  const [b, source, events, templates] = await Promise.all([loadBase(), editing ? ev.schedule(editing) : null, ev.events().catch(() => []),
    ev.schedules().then((x) => x.filter((s) => s.is_template)).catch(() => [])]);
  if (editing && !source) {
    el.innerHTML = '<section class="card no-access"><h1>Schedule not found</h1><a class="btn" href="#/events">My schedule</a></section>';
    return;
  }
  if (editing ? !organizes(source) : !mayCreate()) {
    el.innerHTML = `<section class="card no-access"><h1>You can't ${editing ? 'change this schedule' : 'make shift schedules'}</h1>
      <p>${editing ? 'Only its organizers or an Admin can.' : 'Your role needs "Create events". Leads and up have it; ask an Admin.'}</p><a class="btn" href="#/events">My schedule</a></section>`;
    return;
  }
  const kept = keptForm('schedule', source);
  const s = { ...(source || { title: '', notes: '', invite: { all: true }, mode: 'self', approve_signups: false, confirm_assignments: true, waitlist: true,
    allow_swaps: true, no_double_booking: false, cancel_cutoff_h: 24, questions: [], host_id: auth.user?.id, cohosts: [] }), ...kept.value };
  const mine = events.filter((e) => e.kind === 'event' && (e.host_id === auth.user?.id || (e.cohosts || []).includes(auth.user?.id) || auth.hasRole('admin'))
    && new Date(e.ends_at || e.starts_at) > new Date(Date.now() - 864e5));
  const cats = b.categories.filter((c) => !c.archived_at || c.id === s.category_id);

  el.innerHTML = `${header(editing ? `Settings: ${esc(source.title)}` : 'New shift schedule', editing ? '' : 'Shifts people sign up for or are given: shop days, testing, outreach, driving, anything that needs people at set times. You add the shifts next.')}
    ${!editing && templates.length ? `<section class="card"><div class="card-head"><h2>Start from a template</h2></div>
      <div class="row-fields"><select data-template aria-label="Template">${opt('', 'Pick a template…', true)}${templates.map((t) => opt(t.id, t.title, false)).join('')}</select>
      <label>First day <input type="date" data-template-start value="${todayISO()}"></label><button type="button" class="btn btn-sm" data-use-template>Use it</button></div>
      <p class="hint">Copies its settings and shifts (moved to start on that day). Nobody is put on them.</p></section>` : ''}
    <form class="card ev-form" novalidate>
      <div class="pm-dialog-error" aria-live="polite"></div>
      ${kept.note}
      <fieldset><legend>What</legend><div class="form-grid">
        <div class="field span-4"><label for="sc-title">Title</label><input id="sc-title" name="title" maxlength="120" required value="${esc(s.title)}" placeholder="e.g. Car 6 manufacturing, winter"></div>
        <div class="field span-2"><label for="sc-cat">Category</label><select id="sc-cat" name="category">${opt('', 'None', !s.category_id)}${cats.map((c) => opt(c.id, c.name, c.id === s.category_id)).join('')}</select></div>
        <div class="field span-2"><label for="sc-loc">Where <span class="muted">(each shift can change it)</span></label><input id="sc-loc" name="location" maxlength="200" value="${esc(s.location || '')}" placeholder="e.g. The shop"></div>
        <div class="field span-4"><label for="sc-notes">Notes <span class="muted">(what to wear, what to bring…)</span></label><textarea id="sc-notes" data-rich data-pictures="text" name="notes" rows="3" maxlength="5000">${esc(s.notes || '')}</textarea></div>
        ${mine.length || s.event_id ? `<div class="field span-4"><label for="sc-event">Part of an event <span class="muted">(optional)</span></label><select id="sc-event" name="event_id">${opt('', 'No', !s.event_id)}${mine.map((e) => opt(e.id, e.title, e.id === s.event_id)).join('')}</select></div>` : ''}
      </div></fieldset>
      <fieldset><legend>Who's asked</legend>${inviteFields(b, s.invite)}</fieldset>
      <fieldset><legend>How people get on shifts</legend>
        <div class="ev-modes">${Object.entries(MODE_WORDS).map(([k, l]) => `<label class="pm-check"><input type="radio" name="mode" value="${k}" ${s.mode === k ? 'checked' : ''}> <strong>${esc(l)}</strong>
          <span class="muted small">${{ self: 'Members pick their own shifts; full roles get a waitlist.', assign: 'You put people on shifts; they confirm.', poll_assign: 'People say which shifts they can do; you assign from that.', poll_suggest: 'People say which shifts they can do; one.solar suggests a fair schedule for you to check and send out.' }[k]}</span></label>`).join('')}</div>
      </fieldset>
      <fieldset><legend>Rules</legend>
        <label class="pm-check"><input type="checkbox" name="approve_signups" ${s.approve_signups ? 'checked' : ''}> I approve sign-ups</label>
        <label class="pm-check"><input type="checkbox" name="confirm_assignments" ${s.confirm_assignments ? 'checked' : ''}> People I put on a shift confirm it</label>
        <label class="pm-check"><input type="checkbox" name="waitlist" ${s.waitlist ? 'checked' : ''}> Waitlist when a role is full (the first in line gets a place that opens)</label>
        <label class="pm-check"><input type="checkbox" name="allow_swaps" ${s.allow_swaps ? 'checked' : ''}> People can give their shift to someone else</label>
        <label class="pm-check"><input type="checkbox" name="no_double_booking" ${s.no_double_booking ? 'checked' : ''}> Nobody holds two shifts at the same time here</label>
        <div class="form-grid">
          <div class="field span-2"><label for="sc-open">Sign-up opens <span class="muted">(empty: when published)</span></label><input id="sc-open" name="opens" type="datetime-local" value="${esc(toLocalInput(s.signup_opens_at))}"></div>
          <div class="field span-2"><label for="sc-close">Sign-up closes <span class="muted">(optional)</span></label><input id="sc-close" name="closes" type="datetime-local" value="${esc(toLocalInput(s.signup_closes_at))}"></div>
          <div class="field span-2"><label for="sc-cut">Cancel up to <span class="muted">(hours before; then ask an organizer)</span></label><input id="sc-cut" name="cutoff" type="number" min="0" max="336" value="${esc(s.cancel_cutoff_h ?? 0)}"></div>
          <div class="field span-1"><label for="sc-min">At least <span class="muted">(shifts each)</span></label><input id="sc-min" name="per_min" type="number" min="0" max="200" value="${esc(s.per_member_min ?? '')}" placeholder="—"></div>
          <div class="field span-1"><label for="sc-max">At most</label><input id="sc-max" name="per_max" type="number" min="1" max="200" value="${esc(s.per_member_max ?? '')}" placeholder="—"></div>
          <div class="field span-2"><label for="sc-late">Count as late after <span class="muted">(minutes)</span></label><input id="sc-late" name="late" type="number" min="0" max="600" value="${esc(s.late_after_min ?? '')}" placeholder="never"></div>
        </div>
      </fieldset>
      <fieldset><legend>Organizers</legend><div class="form-grid">
        <div class="field span-2"><label for="sc-host">Organizer</label>${personSelect(b, 'host', s.host_id, { id: 'sc-host', placeholder: 'Pick the organizer' })}</div>
        <div class="field span-4"><span class="label">Co-organizers <span class="muted">(they run it too, and every shift's check-in)</span></span>${peoplePicker(b, 'cohost', s.cohosts || [], { label: 'Add a co-organizer' })}</div>
      </div></fieldset>
      <fieldset><legend>Sign-in questions <span class="muted">(asked at each shift's check-in)</span></legend>${questionsEditor(s.questions || [])}</fieldset>
      <div class="form-actions">
        <a class="btn btn-ghost" href="${editing ? scheduleHref(editing) : '#/events'}">Cancel</a>
        <button type="submit" class="btn btn-primary" data-submit>${editing ? 'Save changes' : 'Make it (as a draft)'}</button>
      </div>
    </form>`;

  const form = el.querySelector('form');
  bindInvite(form, 'inv', b);
  bindPeoplePicker(form, b);
  bindPersonSelects(form, b);
  let dirty = !!kept.draft;
  const changed = () => {
    dirty = true;
    kept.keep(typed());
  };
  bindQuestions(form, changed);
  guardLeaving(el, () => dirty, { kept: true });
  kept.bind(form, ctx);
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  el.querySelector('[data-use-template]')?.addEventListener('click', async () => {
    const tpl = el.querySelector('[data-template]').value;
    if (!tpl) return toast('Pick a template first.', 'bad');
    const made = await attempt(() => ev.copySchedule(tpl, el.querySelector('[data-template-start]').value || todayISO(), form.elements.title.value.trim() || null, false));
    if (!made) return;
    releaseGuard();
    kept.drop();
    setFlash('Made from the template. Check the shifts, then publish.');
    location.hash = scheduleHref(made.id);
  });
  /** The form as it's saved. */
  function typed() {
    const f = form.elements;
    return {
      title: f.title.value.trim(), category_id: f.category.value, location: f.location.value.trim(), notes: f.notes.value, event_id: f.event_id?.value ?? s.event_id ?? '',
      invite: readInvite(form), mode: f.mode.value, approve_signups: f.approve_signups.checked, confirm_assignments: f.confirm_assignments.checked,
      waitlist: f.waitlist.checked, allow_swaps: f.allow_swaps.checked, no_double_booking: f.no_double_booking.checked,
      signup_opens_at: fromLocalInput(f.opens.value), signup_closes_at: fromLocalInput(f.closes.value), cancel_cutoff_h: f.cutoff.value || '0',
      per_member_min: f.per_min.value, per_member_max: f.per_max.value, late_after_min: f.late.value, host_id: f.host.value,
      cohosts: pickedPeople(form, 'cohost'), questions: readQuestions(form),
    };
  }
  form.addEventListener('submit', async (x) => {
    x.preventDefault();
    const btn = form.querySelector('[data-submit]');
    const err = form.querySelector('.pm-dialog-error');
    if (!form.checkValidity()) return form.reportValidity();
    const p = typed();
    btn.disabled = true;
    err.innerHTML = '';
    try {
      const saved = await ev.saveSchedule(editing || null, p);
      releaseGuard();
      kept.drop();
      setFlash(editing ? 'Saved.' : `Made "${saved.title}". Add its shifts, then publish it.`);
      location.hash = scheduleHref(saved.id);
    } catch (e2) {
      btn.disabled = false;
      err.innerHTML = errorBox(e2);
      err.scrollIntoView({ block: 'center' });
    }
  });
}

// ---- dialogs ------------------------------------------------------------------------------------------------
const timeOptions = (sel, from = 0, to = 1410, step = 15) => {
  let h = '';
  if (sel < from || sel > to || (sel - from) % step) h += opt(sel, minuteLabel(sel), true);   // a time that isn't on the list stays as it is
  for (let m = from; m <= to; m += step) h += opt(m, minuteLabel(m), m === sel);
  return h;
};
const LENGTHS = [30, 60, 90, 120, 150, 180, 240, 300, 360, 480, 600, 720];
const lenWords = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);

/** Add shifts (one, or repeating ones) or change repeating ones. A single one also takes notes and a Teams link. Gives { added } when they're new. */
async function seriesDialog(b, lists, s, series = null, keyBreaks = []) {
  const r = series?.rule || { freq: 'weekly', every: 1, days: [2, 4], from: todayISO(), until: '', start: '18:00', length_min: 180, split_min: null };
  const [hh, mm] = String(r.start || '18:00').split(':').map(Number);
  const startMin = hh * 60 + mm;
  const once = (freq) => !series && freq === 'once';   // one day: from when to when, instead of how long
  let teamsWrong = () => '';
  return formDialog({
    title: series ? 'Change repeating shifts' : 'Add shifts', wide: true, submit: series ? 'Save' : 'Add shifts',
    body: `<div class="ev-series-form">
      <div class="field"><span class="label">Repeat</span><div class="pm-seg" role="group" aria-label="Repeat">${[['once', 'Once'], ['daily', 'Daily'], ['weekly', 'Weekly']].map(([k, l]) =>
        `<button type="button" data-freq="${k}" class="${(r.freq || 'once') === k ? 'is-on' : ''}" aria-pressed="${(r.freq || 'once') === k}">${l}</button>`).join('')}</div>
        <div data-weekly class="pm-checks" ${r.freq === 'weekly' ? '' : 'hidden'}>${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) =>
          `<label class="pm-check"><input type="checkbox" name="day" value="${i}" ${(r.days || []).includes(i) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
        <label data-every ${r.freq === 'once' ? 'hidden' : ''}>Every <select name="every">${[1, 2, 3, 4].map((k) => opt(k, k === 1 ? (r.freq === 'daily' ? 'day' : 'week') : `${k} ${r.freq === 'daily' ? 'days' : 'weeks'}`, (r.every || 1) === k)).join('')}</select></label></div>
      <div class="row-fields"><label><span data-from-label>${r.freq === 'once' ? 'Day' : 'From'}</span> <input type="date" name="from" required value="${esc(r.from || todayISO())}"></label>
        <label data-until ${r.freq === 'once' ? 'hidden' : ''}>until <input type="date" name="until" value="${esc(r.until || '')}"></label></div>
      <div class="row-fields"><label>Starts <select name="start">${timeOptions(startMin)}</select></label>
        <label data-to hidden>to <select name="end">${timeOptions(21 * 60, 15, 1440)}</select></label>
        <label data-for>for <select name="shift_length">${LENGTHS.map((m) => opt(m, lenWords(m), m === (r.length_min || 180))).join('')}</select></label>
        <label>split into <select name="split">${opt('', 'one shift', !r.split_min)}${[60, 90, 120, 180, 240].map((m) => opt(m, `${lenWords(m)} shifts`, m === r.split_min)).join('')}</select></label></div>
      <p class="hint">Times are Eastern (the team's time); 6 pm stays 6 pm when the clocks change.</p>
      <div class="form-grid"><div class="field span-2"><label for="sr-label">Label <span class="muted">(optional)</span></label><input id="sr-label" name="label" maxlength="80" value="${esc(series?.label || '')}" placeholder="e.g. Layup"></div>
        <div class="field span-2"><label for="sr-loc">Where <span class="muted">(empty: the schedule's)</span></label><input id="sr-loc" name="location" maxlength="200" value="${esc(series?.location || '')}"></div></div>
      ${series ? '' : `<div class="form-grid" data-one hidden>${teamsToo ? teamsField('', { id: 'sr-teams' }) : ''}
        <div class="field span-4"><label for="sr-notes">Notes</label><textarea id="sr-notes" data-rich data-pictures="text" name="notes" rows="2" maxlength="5000"></textarea></div></div>`}
      ${rolesEditor(b, lists, series?.roles || [{ name: 'Anyone', min: 1, max: null }])}
      ${keyBreaks.length && !series ? `<label class="pm-check"><input type="checkbox" name="skip_breaks" checked> Skip the team's breaks (${keyBreaks.map((k) => esc(k.name)).join(', ')})</label>` : ''}
      ${series ? `<div class="field"><span class="label">Change</span><label class="pm-check"><input type="radio" name="scope" value="all" checked> All its shifts still to come</label>
        <label class="pm-check"><input type="radio" name="scope" value="from"> Only from <input type="date" name="scope_from" value="${todayISO()}" aria-label="From"> on</label>
        <p class="hint">Shifts you changed one at a time are left alone. People on a shift that moves are asked to confirm again.</p></div>` : ''}
      <p class="ev-preview" data-preview aria-live="polite"></p></div>`,
    onOpen: (f) => {
      let freq = r.freq || 'once';
      bindRoles(f, b, lists);
      teamsWrong = bindTeamsField(f, 'shift');
      const minutes = () => {
        const [from, to] = [Number(f.elements.start.value), Number(f.elements.end.value)];
        return once(freq) ? (to > from ? to - from : to - from + 1440) : Number(f.elements.shift_length.value);
      };
      const read = () => ({
        freq, every: Number(f.elements.every.value), days: [...f.querySelectorAll('[name=day]:checked')].map((x) => Number(x.value)),
        from: f.elements.from.value, until: freq === 'once' ? f.elements.from.value : f.elements.until.value,
        start: `${String(Math.floor(f.elements.start.value / 60)).padStart(2, '0')}:${String(f.elements.start.value % 60).padStart(2, '0')}`,
        length_min: minutes(), split_min: f.elements.split.value ? Number(f.elements.split.value) : null,
      });
      const preview = () => {
        const rule = read();
        if (!series) f.querySelector('[data-one]').hidden = !(once(freq) && !rule.split_min);
        const skip = f.elements.skip_breaks?.checked ? breakDays(keyBreaks) : (series?.skip_dates || []);
        const n = rule.from && (freq === 'once' || rule.until) ? ruleShiftCount(rule, skip) : 0;
        f.querySelector('[data-preview]').textContent = n ? `${ruleText(rule)}: ${n} shift${n === 1 ? '' : 's'}${n > 200 ? ' (too many: at most 200)' : ''}.` : freq !== 'once' && rule.from && !rule.until ? 'Say until which date they repeat.' : 'Pick the days.';
      };
      f.querySelectorAll('[data-freq]').forEach((x) => x.addEventListener('click', () => {
        freq = x.dataset.freq;
        f.querySelectorAll('[data-freq]').forEach((y) => { y.classList.toggle('is-on', y === x); y.setAttribute('aria-pressed', String(y === x)); });
        f.querySelector('[data-weekly]').hidden = freq !== 'weekly';
        f.querySelector('[data-every]').hidden = freq === 'once';
        f.querySelector('[data-until]').hidden = freq === 'once';
        f.querySelector('[data-to]').hidden = !once(freq);
        f.querySelector('[data-for]').hidden = once(freq);
        f.querySelector('[data-from-label]').textContent = freq === 'once' ? 'Day' : 'From';
        preview();
      }));
      f.addEventListener('input', preview);
      f.addEventListener('change', preview);
      f._read = read;
      preview();
    },
    onSubmit: async (f) => {
      const rule = f._read();
      const roles = readRoles(f);
      if (!roles.length) throw new Error('Give each shift at least one role.');
      if (once(rule.freq) && !rule.split_min) {
        const wrong = teamsWrong();
        if (wrong) throw new Error(wrong);
        const e = f.elements;
        await ev.saveShift(null, { ...oneShift(rule.from, Number(e.start.value), Number(e.end.value)), schedule_id: s.id, roles, label: e.label.value.trim(),
          location: e.location.value.trim() || s.location || '', notes: e.notes.value, ...(e.teams_link ? { teams_link: e.teams_link.value.trim() } : {}) });
        return { added: 1 };
      }
      const p = { rule, roles, label: f.elements.label.value.trim(), location: f.elements.location.value.trim() };
      if (!series) {
        p.schedule_id = s.id;
        if (f.elements.skip_breaks?.checked) p.skip_dates = breakDays(keyBreaks);
      }
      const from = series && f.querySelector('[name=scope]:checked')?.value === 'from' ? f.elements.scope_from.value : null;
      return ev.saveSeries(series?.id || null, p, from);
    },
  });
}
const breakDays = (breaks) => breaks.flatMap((k) => {
  const out = [];
  for (let t = Date.parse(`${k.day}T00:00:00Z`); t <= Date.parse(`${k.end_day || k.day}T00:00:00Z`) && out.length < 120; t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
});

/** The team's breaks still to come, to skip. */
const breaksToCome = async () => {
  try {
    const { supabase } = await import('../../supabase.js');
    const { data: rows } = await supabase.from('pm_key_dates').select('day, end_day, name, kind').eq('kind', 'break').gte('day', todayISO()).order('day');
    return rows || [];
  } catch { return []; }
};

let teamsToo = false;   // the database can keep a shift's Teams link (153)
/** When one shift is, team time. */
function oneShift(date, from, to, was = null) {
  const at = shiftTimes(date, from, to, TZ, was);
  if (Date.parse(at.ends_at) <= Date.parse(at.starts_at)) throw new Error('The clocks go forward that night, so 2 AM to 3 AM doesn\'t exist. Pick a later end.');
  return at;
}
/** Change one shift (team time). */
function shiftDialog(s, shift) {
  let teamsWrong = () => '';
  const at = utcToZoned(Date.parse(shift.starts_at), TZ);
  const end = utcToZoned(Date.parse(shift.ends_at), TZ);
  const endMin = end.minutes || 1440;   // midnight is the end of the day here, the last choice
  return formDialog({
    title: 'Change this shift', submit: 'Save',
    body: `<div class="row-fields"><label>Day <input type="date" name="date" required value="${esc(at.date)}"></label>
        <label>from <select name="start">${timeOptions(at.minutes)}</select></label><label>to <select name="end">${timeOptions(endMin, 15, 1440)}</select></label></div>
      <p class="hint">Eastern time.${shift.series_id ? ' Changing the time or label means the repeat won\'t change this shift any more.' : ''} People on it are told; if the time moves they confirm again.</p>
      <div class="form-grid"><div class="field span-2"><label for="sh-label">Label <span class="muted">(optional)</span></label><input id="sh-label" name="label" maxlength="80" value="${esc(shift.shift_label || '')}" placeholder="e.g. Molds"></div>
      <div class="field span-2"><label for="sh-loc">Where</label><input id="sh-loc" name="location" maxlength="200" value="${esc(shift.location ?? s.location ?? '')}"></div>
      ${teamsToo ? teamsField(shift.teams_link, { id: 'sh-teams' }) : ''}
      <div class="field span-4"><label for="sh-notes">Notes</label><textarea id="sh-notes" data-rich data-pictures="text" name="notes" rows="2" maxlength="5000">${esc(shift.notes || '')}</textarea></div></div>`,
    onOpen: (f) => {
      teamsWrong = bindTeamsField(f, 'shift');
    },
    onSubmit: (f) => {
      const e = f.elements;
      const wrong = teamsWrong();
      if (wrong) throw new Error(wrong);
      const p = { label: e.label.value.trim(), location: e.location.value.trim(), notes: e.notes.value, ...(e.teams_link ? { teams_link: e.teams_link.value.trim() } : {}) };
      // Only a time that was changed is sent, so changing a label or a note never moves a shift.
      if (e.date.value !== at.date || Number(e.start.value) !== at.minutes || Number(e.end.value) !== endMin) {
        Object.assign(p, oneShift(e.date.value, Number(e.start.value), Number(e.end.value), shift));
      }
      return ev.saveShift(shift.id, p);
    },
  });
}
function rolesDialog(b, lists, shift, roles) {
  return formDialog({
    title: `Roles: ${esc(dayText(shift.starts_at))} ${esc(spanText(shift))}`, wide: true,
    body: rolesEditor(b, lists, roles.map((r) => ({ id: r.id, name: r.name, min: r.min_people, max: r.max_people, eligible: r.eligible }))),
    onOpen: (f) => bindRoles(f, b, lists),
    onSubmit: (f) => ev.saveRoles(shift.id, readRoles(f)),
  });
}

/** Pick someone for a role: people free for it first (from the availability poll), then the others; not eligible ones can't be picked. */
function assignDialog(data, shift, role, { proposed = false } = {}) {
  const { b, team, asked, commitments, poll, answers, shifts } = data;
  const elig = peopleFor(role.eligible, team);
  const onIt = new Set(commitments.filter((c) => c.event_id === shift.id && ACTIVE.includes(c.status) && c.status !== 'waitlisted').map((c) => c.user_id));
  const load = new Map(peopleLoad(shifts, commitments, asked).map((x) => [x.user_id, x]));
  const clash = (p) => commitments.some((c) => c.user_id === p && HOLDING.includes(c.status) && c.event_id !== shift.id
    && shifts.some((x) => x.id === c.event_id && !x.cancelled_at && new Date(x.starts_at) < new Date(shift.ends_at) && new Date(shift.starts_at) < new Date(x.ends_at)));
  const ans = (p) => answers?.[p]?.[shift.id];
  const groups = [[], [], []];   // free / no answer / can't or not eligible
  for (const p of asked) {
    if (onIt.has(p)) continue;
    const a = ans(p);
    const okElig = !elig || elig.has(p);
    const g = !okElig || a === '0' ? 2 : a === FREE || a === MAYBE ? 0 : 1;
    groups[g].push(p);
  }
  const held = commitments.filter((c) => c.role_id === role.id && (['requested', 'pending', 'confirmed'].includes(c.status) || (proposed && c.status === 'proposed'))).length;
  const left = role.max_people ? Math.max(0, role.max_people - held) : Infinity;
  const verb = proposed ? 'Suggest' : 'Assign';
  const row = (p, disabled, why) => `<label class="ev-pick${disabled ? ' is-off' : ''}" data-name="${esc(personName(b, p).toLowerCase())}">
    <input type="checkbox" name="who" value="${esc(p)}" ${disabled ? 'disabled data-off' : ''}> <span><strong>${esc(personName(b, p))}</strong>
    <span class="muted small">${[why, `${load.get(p)?.hours || 0} h so far`, clash(p) ? '⚠ on another shift then' : ''].filter(Boolean).join(' · ')}</span></span></label>`;
  const sortH = (a, z) => (load.get(a)?.hours || 0) - (load.get(z)?.hours || 0) || personName(b, a).localeCompare(personName(b, z));
  return formDialog({
    title: `${proposed ? 'Suggest someone for' : 'Assign'} ${esc(role.name)} · ${esc(dayText(shift.starts_at))} ${esc(spanText(shift))}`, submit: verb,
    body: `${left === Infinity ? '' : `<p class="muted" data-left>${left ? `${left} ${left === 1 ? 'place' : 'places'} left` : 'No places left'}</p>`}<input type="search" class="ev-pick-find" placeholder="Find a person…" aria-label="Find a person">
      <div class="ev-pick-list">
        ${poll ? `<p class="ev-pick-group">Free${groups[0].length ? '' : ': nobody yet'}</p>${groups[0].sort(sortH).map((p) => row(p, false, ans(p) === MAYBE ? 'maybe' : 'free')).join('')}` : ''}
        <p class="ev-pick-group">${poll ? 'No answer' : 'People asked'}</p>${groups[1].sort(sortH).map((p) => row(p, false, '')).join('') || '<p class="muted small">Nobody.</p>'}
        ${groups[2].length ? `<p class="ev-pick-group">Can't, or not eligible</p>${groups[2].sort(sortH).map((p) => row(p, !(!elig || elig.has(p)), !elig || elig.has(p) ? 'said they can\'t' : `not eligible for ${role.name}`)).join('')}` : ''}
      </div>
      ${data.s.status === 'published' && !proposed ? `<p class="hint">${data.s.confirm_assignments ? 'They\'re asked to confirm.' : 'They\'re told.'}</p>` : ''}`,
    onOpen: (f) => {
      f.querySelector('.ev-pick-find').addEventListener('input', (e) => {
        const q = e.target.value.trim().toLowerCase();
        f.querySelectorAll('.ev-pick').forEach((l) => (l.hidden = !!q && !l.dataset.name.includes(q)));
      });
      const count = () => {
        const n = f.querySelectorAll('[name=who]:checked').length;
        f.querySelector('[data-submit]').textContent = n > 1 ? `${verb} ${n}` : verb;
        f.querySelectorAll('[name=who]:not([data-off])').forEach((x) => (x.disabled = !x.checked && n >= left));   // no more than there are places
      };
      f.addEventListener('change', count);
      count();
    },
    onSubmit: async (f) => {
      const who = [...f.querySelectorAll('[name=who]:checked')].map((x) => x.value);
      if (!who.length) throw new Error(left ? 'Pick someone.' : 'Every place in this role is taken.');
      const { done, failed, said } = await oneByOne(who, (p) => ev.assign(role.id, p, proposed), (p) => personName(b, p));
      if (!done.length) throw new Error(failed.length === 1 ? failed[0].why : said);
      const also = done.filter((d) => d.result?.conflicts?.length).map((d) => `${personName(b, d.x)} is also on ${d.result.conflicts.map((c) => c.title).join(', ')} then`);
      const words = `${proposed ? 'Suggested' : 'Assigned'} ${done.length === 1 ? personName(b, done[0].x) : peopleWords(done.length)}.`;
      if (failed.length || also.length || done.length > 1) toast([words, said, also.length ? `Heads up: ${also.join('; ')}.` : ''].filter(Boolean).join(' '), failed.length ? 'bad' : 'ok');
      return true;
    },
  });
}

// ---- the schedule's page ---------------------------------------------------------------------------------------
async function loadSchedule(id) {
  const me = auth.user?.id;
  const [b, s] = await Promise.all([loadBase(), ev.schedule(id)]);
  if (!s) return { b, s: null };
  const runs = organizes(s);
  const [shifts, series, commitments, swaps, lists, listMembers, poll, invitees] = await Promise.all([
    ev.shifts(id), ev.series(id), ev.commitments(id), ev.swaps().catch(() => []), ev.lists().catch(() => []), ev.listMembers().catch(() => []),
    ev.pollOfSchedule(id).catch(() => null), runs ? ev.scheduleInvitees(id) : [],
  ]);
  const roles = await ev.roles(shifts.map((x) => x.id));
  const results = poll && runs ? await ev.pollResults(poll.id).catch(() => null) : null;
  const answers = Object.fromEntries((results?.rows || []).filter((r) => r.user_id).map((r) => [r.user_id, r.marks]));
  const team = { people: b.people.map((p) => ({ id: p.id, roles: p.roles })), org: b.org, listMembers };
  return { b, s, me, runs, shifts, series, commitments, swaps: swaps.filter((w) => w.schedule_id === id), lists, listMembers, poll, results, answers, team,
    asked: invitees.map((i) => i.user_id), roles };
}

export async function renderSchedule(el, ctx) {
  teamsToo = Number(ctx.config.schemaVersion) >= TEAMS_SINCE;
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const id = ctx.params.id;
  const data = await loadSchedule(id);
  const { b, s, runs } = data;
  if (!s) {
    el.innerHTML = '<section class="card no-access"><h1>Schedule not found</h1><p>It may have been deleted, or you aren\'t asked on it.</p><a class="btn" href="#/events">My schedule</a></section>';
    return;
  }
  const tab = ctx.params.parts[1] || (runs ? 'coverage' : 'sheet');
  const stateChip = s.is_template ? tone('purple', 'Template') : tone({ draft: 'gray', published: 'green', closed: 'amber' }[s.status], { draft: 'Draft', published: 'Published', closed: 'Sign-up closed' }[s.status]);
  // One orange button: publishing a draft that has shifts, or what waits on the Coverage tab, comes before adding more.
  const publish = s.status === 'draft' && !s.is_template;
  const waits = (publish && data.shifts.length) || (tab === 'coverage' && data.commitments.some((c) => ['requested', 'proposed'].includes(c.status)));
  const actions = runs ? `${publish ? `<button type="button" class="btn${data.shifts.length ? ' btn-primary' : ''}" data-publish>Publish</button>` : ''}
      <button type="button" class="btn${waits ? '' : ' btn-primary'}" data-add-series>+ Add shifts</button>
      <details class="ev-more"><summary class="btn btn-ghost" aria-label="More">⋯</summary><div class="ev-more-pop">
        <a class="btn btn-ghost" href="${scheduleHref(id, 'settings')}">Settings</a>
        ${s.status === 'published' ? '<button type="button" class="btn btn-ghost" data-close>Close sign-up</button>' : ''}${s.status === 'closed' ? '<button type="button" class="btn btn-ghost" data-reopen>Reopen sign-up</button>' : ''}
        <button type="button" class="btn btn-ghost" data-copy>Copy to new dates</button>
        <button type="button" class="btn btn-ghost" data-template>Save as a template</button>
        <button type="button" class="btn btn-ghost text-danger" data-delete>Delete</button></div></details>` : '';
  const tabs = runs ? [['coverage', 'Coverage'], ['sheet', 'Sign-up sheet'], ['people', 'People'], ['log', 'Log']] : [];
  el.innerHTML = `${takeFlash()}${header(esc(s.title), `${categoryChip(b, s.category_id)} ${stateChip} <span>${esc(MODE_WORDS[s.mode])}${s.signup_closes_at ? ` · sign-up closes ${esc(fmtDateTime(s.signup_closes_at))}` : ''} · organized by ${esc(personName(b, s.host_id))}</span>`, actions)}
    ${s.status === 'draft' && runs && !s.is_template ? '<div class="alert alert-info" role="status">A draft: only organizers can see it. Add the shifts, then <strong>Publish</strong> so the people asked can see them.</div>' : ''}
    ${runs && s.invite?.link && !s.is_template && s.status !== 'closed' ? linkBox('schedule', id, s.status === 'draft' ? 'The link works once the schedule is published.' : '') : ''}
    ${s.notes ? `<section class="card ev-notes-card rt-text">${renderRichText(s.notes, { pictures: 'text' })}</section>` : ''}
    ${tabs.length ? `<nav class="page-tabs" aria-label="This schedule">${tabs.map(([k, l]) => `<a href="${scheduleHref(id, k === 'coverage' ? '' : k)}" class="${tab === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` : ''}
    <div data-body></div>`;
  const body = el.querySelector('[data-body]');
  if (tab === 'people' && runs) peopleTab(body, data);
  else if (tab === 'log' && runs) await logTab(body, data);
  else if (tab === 'coverage' && runs) coverageTab(body, data, ctx);
  else sheetTab(body, data, ctx);
  if (runs) {
    bindTop(el, data, ctx, tab);
    bindLinkBox(el);
  }
}

function bindTop(el, { b, s, lists }, ctx, tab) {
  el.querySelector('[data-add-series]').addEventListener('click', async () => {
    const r = await seriesDialog(b, lists, s, null, await breaksToCome());
    if (!r) return;
    toast(`Added ${r.added} shift${r.added === 1 ? '' : 's'}`);
    if (tab === 'coverage') ctx.rerender();
    else location.hash = scheduleHref(s.id);   // where they're seen
  });
  const publish = async () => {
    const ok = await formDialog({ title: `Publish ${esc(s.title)}?`, submit: 'Publish',
      body: `<p>The people asked can see its shifts${s.mode === 'self' ? ' and sign up' : ''}.</p><label class="pm-check"><input type="checkbox" name="notify" checked> Message them</label>`,
      onSubmit: (f) => ev.publishSchedule(s.id, 'published', f.elements.notify.checked) });
    if (ok) ctx.rerender();
  };
  el.querySelector('[data-publish]')?.addEventListener('click', publish);
  el.querySelector('[data-close]')?.addEventListener('click', async () => (await attempt(() => ev.publishSchedule(s.id, 'closed'), 'Sign-up closed')) && ctx.rerender());
  el.querySelector('[data-reopen]')?.addEventListener('click', async () => (await attempt(() => ev.publishSchedule(s.id, 'published'), 'Sign-up reopened')) && ctx.rerender());
  const copy = (template) => formDialog({
    title: template ? 'Save as a template' : 'Copy to new dates',
    body: `<div class="field"><label for="cp-title">Title</label><input id="cp-title" name="title" maxlength="120" required value="${esc(template ? `${s.title} (template)` : s.title)}"></div>
      <div class="field"><label for="cp-start">First day</label><input id="cp-start" name="start" type="date" required value="${todayISO()}"></div>
      <p class="hint">Copies the settings, repeating shifts and one-off shifts (with their roles), moved to start that day. Nobody is put on them.${template ? ' A template is offered when someone makes a new schedule.' : ''}</p>`,
    submit: template ? 'Save template' : 'Copy',
    onSubmit: (f) => ev.copySchedule(s.id, f.elements.start.value, f.elements.title.value.trim(), template),
  });
  el.querySelector('[data-copy]')?.addEventListener('click', async () => {
    const made = await copy(false);
    if (made && made.id) location.hash = scheduleHref(made.id);
  });
  el.querySelector('[data-template]')?.addEventListener('click', async () => (await copy(true)) && toast('Saved as a template'));
  el.querySelector('[data-delete]')?.addEventListener('click', async () => {
    const ok = await formDialog({ title: `Delete ${esc(s.title)}?`, danger: true, submit: 'Delete it',
      body: '<p>The schedule, its shifts and everyone\'s places are deleted for good. If people already checked in to its shifts, close it instead.</p>',
      onSubmit: () => ev.removeSchedule(s.id) });
    if (!ok) return;
    setFlash(`Deleted "${s.title}".`);
    location.hash = '#/events/all?tab=schedules';
  });
}

/** Days with their shifts, filtered. */
function grouped(shifts, keep) {
  const days = new Map();
  for (const x of shifts.filter(keep)) {
    const k = dayKey(x.starts_at);
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(x);
  }
  return [...days.entries()];
}
/** How full a role is: "0 of 2, at least 1"; "0 of 2" when it needs both, "3, at least 1" without a most. */
const filledWords = (held, min, max) => `${held}${max ? ` of ${max}` : ''}${min && min !== max ? `, at least ${min}` : ''}`;
const nameChip = (b, c, extra = '') => `<span class="ev-person is-${esc(c.status)}" data-c="${esc(c.id)}" title="${esc(STATUS_WORDS[c.status])}"${extra}>${esc(personName(b, c.user_id))}${c.status === 'pending' ? ' <span class="muted">(not confirmed)</span>' : c.status === 'requested' ? ' <span class="muted">(asks)</span>' : c.status === 'proposed' ? ' <span class="muted">(suggested)</span>' : ''}</span>`;

function coverageTab(box, data, ctx) {
  const { b, s, shifts, series, commitments, roles, poll, results } = data;
  const now = new Date();
  const fillOf = (x) => shiftFill(roles.filter((r) => r.event_id === x.id), commitments.filter((c) => c.event_id === x.id && ACTIVE.includes(c.status)), x);
  const upcoming = shifts.filter((x) => new Date(x.ends_at) > now);
  const fills = new Map(shifts.map((x) => [x.id, fillOf(x)]));
  const live = upcoming.filter((x) => !x.cancelled_at);
  const needN = live.filter((x) => fills.get(x.id).state === 'empty').length;
  const underN = live.filter((x) => fills.get(x.id).state === 'under').length;
  const pendingN = commitments.filter((c) => c.status === 'pending').length;
  const requests = commitments.filter((c) => c.status === 'requested');
  const proposals = commitments.filter((c) => c.status === 'proposed');
  const show = remember.get('coverage', 'gaps');
  const weekEnd = new Date(now.getTime() + 7 * 864e5);
  const keep = (x) => (show === 'past' ? new Date(x.ends_at) <= now
    : new Date(x.ends_at) > now && (show === 'all' || (show === 'week' ? new Date(x.starts_at) < weekEnd : ['empty', 'under'].includes(fills.get(x.id).state) || x.cancelled_at === undefined)));
  const list = grouped(show === 'past' ? [...shifts].reverse() : shifts, (x) => (show === 'gaps' ? new Date(x.ends_at) > now && !x.cancelled_at && ['empty', 'under'].includes(fills.get(x.id).state) : keep(x)));
  const usesPoll = s.mode === 'poll_assign' || s.mode === 'poll_suggest';
  box.innerHTML = `<section class="card ev-cov-top">
      <div class="ev-cov-stats">${tone(needN ? 'red' : 'gray', `${needN} need people`)} ${tone(underN ? 'amber' : 'gray', `${underN} below minimum`)} ${tone('gray', `${pendingN} waiting to confirm`)}
        ${requests.length ? tone('amber', `${requests.length} sign-up${requests.length === 1 ? '' : 's'} to approve`) : ''} ${proposals.length ? tone('orange', `${proposals.length} suggested (only you see them)`) : ''}</div>
      <div class="ev-cov-tools">${usesPoll || poll ? (poll ? `<a class="btn btn-sm" href="${pollHref(poll.id)}">Availability: ${results?.answered ?? 0} of ${results?.invited ?? 0} answered${pollOpen(poll) ? '' : ' (closed)'}</a>` : '<button type="button" class="btn btn-sm" data-ask>Ask which shifts people can do</button>') : ''}
        ${s.mode === 'poll_suggest' || proposals.length ? '<button type="button" class="btn btn-sm" data-suggest>Suggest</button>' : ''}
        ${proposals.length ? `<button type="button" class="btn btn-sm btn-primary" data-send-proposals>Send out ${proposals.length} suggestion${proposals.length === 1 ? '' : 's'}</button><button type="button" class="btn btn-sm btn-ghost" data-clear-proposals>Clear suggestions</button>` : ''}
      </div>
      ${series.length ? `<ul class="ev-series-list">${series.map((r) => `<li data-series="${esc(r.id)}"><span>↻ ${esc(ruleText(r.rule))}${r.label ? ` · ${esc(r.label)}` : ''}</span>
        <span class="muted small">${(r.roles || []).map((x) => `${esc(x.name)} ${x.min ?? 0}${x.max ? `–${x.max}` : '+'}`).join(', ')}</span>
        <span><button type="button" class="btn btn-ghost btn-sm" data-edit-series>Change</button><button type="button" class="btn btn-ghost btn-sm" data-remove-series>Remove</button></span></li>`).join('')}</ul>` : ''}
    </section>
    ${requests.length ? `<section class="card"><div class="card-head"><h2>Sign-ups to approve</h2>${requests.length > 1 ? `<button type="button" class="btn btn-sm btn-primary" data-approve-all>Approve all ${requests.length}</button>` : ''}</div><ul class="ev-plain">${requests.map((c) => {
      const x = shifts.find((y) => y.id === c.event_id);
      const r = roles.find((y) => y.id === c.role_id);
      return `<li data-c="${esc(c.id)}"><strong>${esc(personName(b, c.user_id))}</strong> · ${esc(dayText(x.starts_at))} ${esc(spanText(x))} · ${esc(r?.name || '')}${c.note ? ` · “${esc(c.note)}”` : ''}
        <button type="button" class="btn btn-sm" data-approve>Approve</button><button type="button" class="btn btn-sm" data-turn-down>Turn down</button></li>`;
    }).join('')}</ul></section>` : ''}
    <div class="pm-seg ev-cov-show" role="group" aria-label="Show">${[['gaps', 'Gaps first'], ['week', 'Next 7 days'], ['all', 'All to come'], ['past', 'Past']].map(([k, l]) =>
      `<button type="button" data-show="${k}" class="${show === k ? 'is-on' : ''}" aria-pressed="${show === k}">${l}</button>`).join('')}</div>
    <section class="card ev-cov">${list.length ? list.map(([k, xs]) => `<h3 class="ev-day">${esc(dayText(xs[0].starts_at))}</h3>${xs.map((x) => {
      const f = fills.get(x.id);
      const shiftRoles = roles.filter((r) => r.event_id === x.id);
      return `<div class="ev-shift${x.cancelled_at ? ' is-cancelled' : ''}" data-shift="${esc(x.id)}">
        <div class="ev-shift-time">${esc(spanText(x))}${x.series_id && !x.detached ? ' <span class="muted" title="Repeats">↻</span>' : ''}</div>
        <div class="ev-shift-body"><div>${x.shift_label ? `<strong>${esc(x.shift_label)}</strong>` : ''}${x.location ? ` <span class="muted">${esc(x.location)}</span>` : ''}${x.cancelled_at ? ` ${tone('red', 'Cancelled')}` : ''}</div>
          ${shiftRoles.map((r) => {
            const rf = f.roles.find((y) => y.role.id === r.id) || { held: 0, min: r.min_people, max: r.max_people, state: 'empty' };
            const cs = commitments.filter((c) => c.role_id === r.id && ACTIVE.includes(c.status));
            const pct = rf.max ? Math.min(100, (rf.held / rf.max) * 100) : rf.min ? Math.min(100, (rf.held / rf.min) * 100) : 100;
            return `<div class="ev-role-line" data-role="${esc(r.id)}"><span class="ev-role-label">${esc(r.name)}</span>
              <span class="ev-bar is-${rf.state}" aria-hidden="true"><i style="width:${pct}%"></i></span>
              <span class="muted small">${filledWords(rf.held, rf.min, rf.max)}</span>
              <span class="ev-people">${cs.filter((c) => c.status !== 'waitlisted').map((c) => nameChip(b, c)).join('')}
                ${!x.cancelled_at && new Date(x.starts_at) > now ? `<button type="button" class="ev-person is-add" data-assign>+ ${s.mode === 'poll_suggest' && s.status === 'draft' ? 'suggest' : 'assign'}</button>` : ''}</span>
              ${cs.some((c) => c.status === 'waitlisted') ? `<span class="muted small">waitlist: ${cs.filter((c) => c.status === 'waitlisted').sort((a, z) => a.waitlist_pos - z.waitlist_pos).map((c) => esc(personName(b, c.user_id))).join(', ')}</span>` : ''}
            </div>`;
          }).join('')}</div>
        <div class="ev-shift-end">${tone(FILL_TONES[f.state], fillLabel(f))}
          <details class="ev-more"><summary class="btn btn-ghost btn-sm" aria-label="Shift options">⋯</summary><div class="ev-more-pop">
            <a class="btn btn-ghost" href="${eventHref(x.id)}">Open (attendance, check-in)</a>
            ${!x.cancelled_at ? '<button type="button" class="btn btn-ghost" data-edit-shift>Change time or label</button><button type="button" class="btn btn-ghost" data-edit-roles>Roles</button>' : ''}
            <button type="button" class="btn btn-ghost" data-cancel-shift>${x.cancelled_at ? 'Bring it back' : 'Cancel this shift'}</button>
            <button type="button" class="btn btn-ghost text-danger" data-delete-shift>Delete</button></div></details></div>
      </div>`;
    }).join('')}`).join('') : `<p class="empty">${show === 'gaps' ? (shifts.length ? 'No gaps: every shift still to come has its minimum.' : 'No shifts yet. Add them with + Add shifts.') : 'No shifts here.'}</p>`}</section>`;

  const reload = () => ctx.rerender();
  box.querySelectorAll('[data-show]').forEach((x) => x.addEventListener('click', () => {
    remember.set('coverage', x.dataset.show);
    reload();
  }));
  box.querySelector('[data-ask]')?.addEventListener('click', async () => {
    const p = await askAvailability(s);
    if (p) reload();
  });
  box.querySelector('[data-suggest]')?.addEventListener('click', async () => {
    if (!data.poll) return toast('Ask which shifts people can do first (the suggestions use their answers).', 'bad');
    const { rows, unfilled } = suggest({ shifts, roles, commitments, people: data.asked, availability: data.answers, team: data.team,
      schedule: { per_member_min: s.per_member_min, per_member_max: s.per_member_max, no_double_booking: s.no_double_booking } });
    if (!rows.length) return toast(unfilled.length ? 'Nobody who said they\'re free is left for the open places.' : 'Every shift already has its minimum.');
    const n = await attempt(() => ev.propose(s.id, rows.map((r) => ({ role_id: r.role_id, user_id: r.user_id }))));
    if (n) {
      toast(`${n} suggestion${n === 1 ? '' : 's'} added (only you see them)${unfilled.length ? `; ${unfilled.reduce((t, u) => t + u.short, 0)} place(s) have nobody free` : ''}. Check them, then send them out.`);
      reload();
    }
  });
  box.querySelector('[data-send-proposals]')?.addEventListener('click', async () => {
    if (s.status !== 'published') return toast('Publish the schedule first, so people can see their shifts.', 'bad');
    const n = await attempt(() => ev.publishProposals(s.id));
    if (n !== undefined) {
      toast(`Sent out ${n} shift${n === 1 ? '' : 's'}`);
      reload();
    }
  });
  box.querySelector('[data-clear-proposals]')?.addEventListener('click', async () => (await attempt(() => ev.clearProposals(s.id), 'Suggestions cleared')) !== undefined && reload());

  box.addEventListener('click', async (e) => {
    const seriesRow = e.target.closest('[data-series]');
    if (seriesRow) {
      const r = series.find((x) => x.id === seriesRow.dataset.series);
      if (e.target.closest('[data-edit-series]') && (await seriesDialog(b, data.lists, s, r))) reload();
      if (e.target.closest('[data-remove-series]')) {
        const ok = await formDialog({ title: 'Remove these repeating shifts?', danger: true, submit: 'Remove them',
          body: `<p>${esc(ruleText(r.rule))}. Its shifts still to come that nobody is on are deleted; ones with people on them are cancelled, and those people are told. Past shifts stay.</p>`,
          onSubmit: () => ev.removeSeries(r.id) });
        if (ok) reload();
      }
      return;
    }
    const all = e.target.closest('[data-approve-all]');
    if (all) {
      const n = requests.length;
      if (!await ask({ title: `Approve all ${n} sign-ups?`, ok: `Approve ${n}`, text: 'Each of them gets their place and is told.' })) return;
      all.disabled = true;
      const { done, failed, said } = await oneByOne(requests, (c) => ev.decideSignup(c.id, true), (c) => personName(b, c.user_id), (i) => { all.textContent = `Approving ${i} of ${n}…`; });
      reload();
      return void toast([`Approved ${done.length} ${done.length === 1 ? 'sign-up' : 'sign-ups'}.`, said].filter(Boolean).join(' '), failed.length ? 'bad' : 'ok');
    }
    const li = e.target.closest('li[data-c]');
    if (li && e.target.closest('[data-approve]') && (await attempt(() => ev.decideSignup(li.dataset.c, true), 'Approved'))) return reload();
    if (li && e.target.closest('[data-turn-down]') && (await attempt(() => ev.decideSignup(li.dataset.c, false), 'Turned down'))) return reload();
    const shiftEl = e.target.closest('[data-shift]');
    if (!shiftEl) return;
    const x = shifts.find((y) => y.id === shiftEl.dataset.shift);
    const roleEl = e.target.closest('[data-role]');
    const role = roleEl && roles.find((r) => r.id === roleEl.dataset.role);
    if (e.target.closest('[data-assign]')) {
      if (await assignDialog(data, x, role, { proposed: s.status === 'draft' && s.mode === 'poll_suggest' })) reload();
      return;
    }
    const chip = e.target.closest('.ev-person[data-c]');
    if (chip) return personMenu(data, commitments.find((c) => c.id === chip.dataset.c), reload);
    if (e.target.closest('[data-edit-shift]') && (await shiftDialog(s, x))) return reload();
    if (e.target.closest('[data-edit-roles]') && (await rolesDialog(b, data.lists, x, roles.filter((r) => r.event_id === x.id)))) return reload();
    if (e.target.closest('[data-cancel-shift]')) {
      if (x.cancelled_at) return (await attempt(() => ev.saveShift(x.id, { cancelled: false }), 'It\'s back on')) && reload();
      const why = await askText({ title: 'Cancel this shift?', label: 'Why (the people on it are told; optional)', required: false, ok: 'Cancel the shift', cancel: 'Keep it', danger: true });
      if (why !== null && (await attempt(() => ev.saveShift(x.id, { cancelled: true, cancel_note: why }), 'Cancelled'))) reload();
    }
    if (e.target.closest('[data-delete-shift]')) {
      const ok = await formDialog({ title: 'Delete this shift?', danger: true, submit: 'Delete it',
        body: `<p>${esc(dayText(x.starts_at))} ${esc(spanText(x))}. Only a shift nobody is on can be deleted${x.series_id ? '; the repeat won\'t make it again' : ''}.</p>`,
        onSubmit: () => ev.removeShift(x.id) });
      if (ok) reload();
    }
  });
}

/** What an organizer can do with someone on a shift. */
async function personMenu(data, c, reload) {
  const { b, shifts, roles, s } = data;
  const x = shifts.find((y) => y.id === c.event_id);
  const others = roles.filter((r) => {
    const sh = shifts.find((y) => y.id === r.event_id);
    return sh && !sh.cancelled_at && new Date(sh.starts_at) > new Date() && r.id !== c.role_id;
  });
  const choice = await formDialog({
    title: `${esc(personName(b, c.user_id))} · ${esc(dayText(x.starts_at))} ${esc(spanText(x))}`, submit: 'Do it',
    body: `<p>${tone(STATUS_TONES[c.status], STATUS_WORDS[c.status])} ${c.source === 'swap' ? '<span class="muted small">(took it in a swap)</span>' : ''}${c.note ? ` · “${esc(c.note)}”` : ''}</p>
      ${c.status === 'requested' ? '<label class="pm-check"><input type="radio" name="act" value="approve" checked> Approve the sign-up</label><label class="pm-check"><input type="radio" name="act" value="decline"> Turn it down</label>' : ''}
      <label class="pm-check"><input type="radio" name="act" value="move" ${c.status === 'requested' ? '' : 'checked'}> Move to
        <select name="to" aria-label="Move to">${others.map((r) => {
          const sh = shifts.find((y) => y.id === r.event_id);
          return opt(r.id, `${dayText(sh.starts_at)} ${spanText(sh)}${sh.shift_label ? ` ${sh.shift_label}` : ''} · ${r.name}`, false);
        }).join('')}</select></label>
      <label class="pm-check"><input type="radio" name="act" value="remove"> ${c.status === 'proposed' ? 'Drop the suggestion' : 'Take them off'}</label>
      <input type="text" name="why" maxlength="300" placeholder="Why (told to them; optional)" aria-label="Why">`,
    onSubmit: (f) => {
      const act = f.querySelector('[name=act]:checked')?.value;
      if (act === 'approve') return ev.decideSignup(c.id, true);
      if (act === 'decline') return ev.decideSignup(c.id, false);
      if (act === 'move') {
        if (!f.elements.to.value) throw new Error('There\'s no other shift to move them to.');
        return ev.move(c.id, f.elements.to.value);
      }
      return ev.cancelCommitment(c.id, f.elements.why.value.trim());
    },
  });
  if (choice) reload();
  void s;
}

// ---- the sign-up sheet (members; organizers see it too) --------------------------------------------------------
function sheetTab(box, data, ctx) {
  const { b, s, me, shifts, roles, commitments, swaps, runs, poll } = data;
  const now = new Date();
  const mineAll = commitments.filter((c) => c.user_id === me && ACTIVE.includes(c.status) && c.status !== 'proposed');
  const minesOn = new Map(mineAll.map((c) => [c.event_id, c]));
  const holding = mineAll.filter((c) => HOLDING.includes(c.status)).length;
  const forCalendar = shifts.filter((x) => !x.cancelled_at && new Date(x.ends_at) > now && HOLDING.includes(minesOn.get(x.id)?.status))
    .map((x) => calendarItem(x, { tentative: minesOn.get(x.id).status !== 'confirmed' }));
  const onlyOpen = remember.get('sheetOpen', false);
  const onlyMine = remember.get('sheetMine', false);
  const canSign = s.status === 'published' && s.mode === 'self' && (!s.signup_opens_at || new Date(s.signup_opens_at) <= now) && (!s.signup_closes_at || new Date(s.signup_closes_at) > now);
  const openSwaps = swaps.filter((w) => w.status === 'offered' && w.from_user !== me && (!w.to_user || w.to_user === me));
  const list = grouped(shifts, (x) => new Date(x.ends_at) > now && (!onlyMine || minesOn.has(x.id))
    && (!onlyOpen || (!x.cancelled_at && roles.filter((r) => r.event_id === x.id).some((r) => r.max_people === null || commitments.filter((c) => c.role_id === r.id && HOLDING.includes(c.status)).length < r.max_people))));
  const rule = s.mode === 'self' ? (canSign ? '' : s.status !== 'published' ? 'Not open for sign-up yet.' : s.signup_opens_at && new Date(s.signup_opens_at) > now ? `Sign-up opens ${fmtDateTime(s.signup_opens_at)}.` : 'Sign-up is closed. Ask the organizers.')
    : 'The organizers give out these shifts.';
  box.innerHTML = `${poll && pollOpen(poll) && !runs ? `<div class="alert alert-info"><strong>Which shifts can you do?</strong> <a href="${pollHref(poll.id)}">Answer the organizers' question</a>: it helps them plan.</div>` : ''}
    ${openSwaps.length ? `<section class="card ev-swaps"><h2>Shifts up for grabs</h2><ul class="ev-plain">${openSwaps.map((w) => {
      const x = shifts.find((y) => y.id === w.event_id);
      return x ? `<li data-swap="${esc(w.id)}"><strong>${esc(dayText(x.starts_at))} ${esc(spanText(x))}</strong>${x.shift_label ? ` · ${esc(x.shift_label)}` : ''} · from ${esc(personName(b, w.from_user))}${w.note ? `: “${esc(w.note)}”` : ''}
        <button type="button" class="btn btn-sm" data-take>Take it</button>${w.to_user === me ? '<button type="button" class="btn btn-sm" data-no-swap>No thanks</button>' : ''}</li>` : '';
    }).join('')}</ul></section>` : ''}
    <section class="card">
      <div class="card-head"><h2>${runs ? 'What members see' : 'Shifts'}</h2>
        <div class="ev-chips">${quickButton('Only ones with room', { on: onlyOpen, attrs: 'data-only-open' })}
        ${quickButton('Only mine', { on: onlyMine, attrs: 'data-only-mine' })}
        ${forCalendar.length ? '<button type="button" class="btn btn-sm" data-calendar>Add my shifts to my calendar</button>' : ''}</div></div>
      <p class="hint">${[rule, s.per_member_min ? `Asked: at least ${s.per_member_min} shift${s.per_member_min === 1 ? '' : 's'} each (you have ${holding}).` : '',
        s.per_member_max ? `At most ${s.per_member_max} each.` : '', s.cancel_cutoff_h ? `Cancel up to ${s.cancel_cutoff_h} h before; after that, ask the organizers${s.allow_swaps ? ' or give it to someone' : ''}.` : ''].filter(Boolean).map(esc).join(' ')}</p>
      ${list.length ? `<div class="ev-days">${list.map(([, xs]) => `<div><h3 class="ev-day">${esc(dayText(xs[0].starts_at))}</h3><div class="ev-sheet">${xs.map((x) => {
        const mineHere = minesOn.get(x.id);
        const myRole = mineHere && roles.find((r) => r.id === mineHere.role_id);
        const f = shiftFill(roles.filter((r) => r.event_id === x.id), commitments.filter((c) => c.event_id === x.id && ACTIVE.includes(c.status) && c.status !== 'proposed'), x);
        const myOffer = mineHere && swaps.find((w) => w.commitment_id === mineHere.id && w.status === 'offered');
        return `<article class="ev-sheet-card${mineHere ? ' is-mine' : ''}${x.cancelled_at ? ' is-cancelled' : ''}" data-shift="${esc(x.id)}">
          <div class="ev-sheet-top"><strong>${esc(spanText(x))}${x.shift_label ? ` · ${esc(x.shift_label)}` : ''}</strong>${tone(FILL_TONES[f.state], fillLabel(f))}</div>
          ${x.location ? `<div class="muted small">${esc(x.location)}</div>` : ''}
          ${roles.filter((r) => r.event_id === x.id).map((r) => {
            const held = commitments.filter((c) => c.role_id === r.id && HOLDING.includes(c.status));
            const wl = commitments.filter((c) => c.role_id === r.id && c.status === 'waitlisted').length;
            const full = r.max_people !== null && held.length >= r.max_people;
            const who = held.map((c) => personName(b, c.user_id).split(' ')[0]);
            return `<div class="ev-sheet-role" data-role="${esc(r.id)}"><span><strong>${esc(r.name)}</strong> <span class="muted small">${filledWords(held.length, r.min_people, r.max_people)}${wl ? ` · ${wl} waiting` : ''}</span>
              ${who.length ? `<span class="muted small">· ${esc(who.join(', '))}</span>` : ''}</span>
              ${!mineHere && canSign && !x.cancelled_at ? `<button type="button" class="btn btn-sm" data-sign-up>${full ? (s.waitlist ? 'Join waitlist' : 'Full') : 'Sign up'}</button>` : ''}</div>`;
          }).join('')}
          ${mineHere ? `<div class="ev-sheet-mine">${tone(STATUS_TONES[mineHere.status], `You: ${STATUS_WORDS[mineHere.status]}${mineHere.status === 'waitlisted' ? ` #${mineHere.waitlist_pos}` : ''}`)} ${myRole ? `<span class="muted small">${esc(myRole.name)}</span>` : ''}
            ${mineHere.status === 'pending' ? `<button type="button" class="btn btn-sm" data-confirm="${esc(mineHere.id)}">Confirm</button><button type="button" class="btn btn-sm" data-cant="${esc(mineHere.id)}">Can't</button>` : ''}
            ${['confirmed', 'requested', 'waitlisted'].includes(mineHere.status) && !myOffer ? `<button type="button" class="btn btn-sm" data-cancel-mine="${esc(mineHere.id)}">${mineHere.status === 'waitlisted' ? 'Leave the waitlist' : 'Cancel'}</button>` : ''}
            ${s.allow_swaps && ['confirmed', 'pending'].includes(mineHere.status) ? (myOffer ? `<button type="button" class="btn btn-sm" data-withdraw="${esc(myOffer.id)}">Take back the offer</button>
                <p class="ev-offered"><strong>Offered${myOffer.to_user ? ` to ${esc(personName(b, myOffer.to_user))}` : ' to anyone'}.</strong> You're still on it until ${myOffer.to_user ? 'they take' : 'someone takes'} it.${
                  mineHere.status === 'confirmed' ? ` Can't come at all? <button type="button" class="link-btn" data-cancel-mine="${esc(mineHere.id)}">Cancel my shift</button>` : ''}</p>`
              : `<button type="button" class="btn btn-sm" data-give="${esc(mineHere.id)}">Give it to someone</button>`) : ''}</div>` : ''}
        </article>`;
      }).join('')}</div></div>`).join('')}</div>` : '<p class="empty">No shifts here.</p>'}
    </section>`;

  const reload = () => ctx.rerender();
  box.querySelector('[data-only-open]').addEventListener('click', () => (remember.set('sheetOpen', !onlyOpen), reload()));
  box.querySelector('[data-only-mine]').addEventListener('click', () => (remember.set('sheetMine', !onlyMine), reload()));
  box.querySelector('[data-calendar]')?.addEventListener('click', () => addToCalendar(forCalendar));
  box.addEventListener('click', async (e) => {
    const roleEl = e.target.closest('[data-role]');
    if (e.target.closest('[data-sign-up]') && roleEl) {
      const btn = e.target.closest('[data-sign-up]');
      btn.disabled = true;   // a double click signs up once
      const r = await attempt(() => ev.signUp(roleEl.dataset.role, ''));
      if (!r) return (btn.disabled = false);
      const st = r.commitment?.status;
      toast(st === 'waitlisted' ? `You're on the waitlist (#${r.commitment.waitlist_pos}). You'll get the place if one opens.` : st === 'requested' ? 'Signed up: the organizers approve it.' : 'You\'re on it');
      if (r.conflicts?.length) toast(`Heads up: you're also on ${r.conflicts.map((c) => c.title).join(', ')} then.`, 'bad');
      await reload();
      return offerPush(() => document.querySelector('.page-header'), { team: ctx.config.notifications, event: 'event_schedule', what: 'Hear when this shift changes on' });
    }
    const id = (k) => e.target.closest(`[data-${k}]`)?.dataset[k.replace(/-(\w)/g, (_, c) => c.toUpperCase())];
    if (id('confirm') && (await attempt(() => ev.answerAssignment(id('confirm'), true), 'Confirmed'))) return reload();
    if (id('cant')) {
      const note = await askText({ title: 'Can\'t make it', label: 'Why? (optional, shown to the organizers)', required: false, ok: 'Send' });
      if (note !== null && (await attempt(() => ev.answerAssignment(id('cant'), false, note), 'The organizers know'))) reload();
      return;
    }
    if (id('cancel-mine')) {
      const waits = commitments.find((c) => c.id === id('cancel-mine'))?.status === 'waitlisted';
      const ok = await formDialog({ ...(waits ? { title: 'Leave the waitlist?', cancel: 'Stay on it', submit: 'Leave the waitlist', body: '<p>Somebody behind you moves up.</p>' }
        : { title: 'Cancel your shift?', cancel: 'Keep my shift', submit: 'Cancel my shift', body: '<p>Your place goes to the next person on the waitlist, if there is one.</p>' }), danger: true,
        onSubmit: () => ev.cancelCommitment(id('cancel-mine'), '') });
      if (ok) reload();
      return;
    }
    if (id('give')) {
      const ok = await formDialog({ title: 'Give your shift to someone', submit: 'Offer it',
        body: `<label class="pm-check"><input type="radio" name="to" value="" checked> Anyone who can take it (it shows as "up for grabs")</label>
          <label class="pm-check"><input type="radio" name="to" value="pick"> Someone in particular: <select name="who" aria-label="Who">${b.people.filter((p) => p.id !== me).map((p) => opt(p.id, p.full_name || p.email, false)).join('')}</select></label>
          <input type="text" name="note" maxlength="300" placeholder="A note (optional)" aria-label="Note">
          <p class="hint">You stay on it until someone takes it.</p>`,
        onSubmit: (f) => ev.offerSwap(id('give'), f.querySelector('[name=to]:checked').value === 'pick' ? f.elements.who.value : null, f.elements.note.value.trim()) });
      if (ok) toast('Offered. You\'re still on it until someone takes it.'), reload();
      return;
    }
    if (id('withdraw') && (await attempt(() => ev.withdrawSwap(id('withdraw')), 'Offer taken back'))) return reload();
    const sw = e.target.closest('[data-swap]');
    if (sw && e.target.closest('[data-take]') && (await attempt(() => ev.answerSwap(sw.dataset.swap, true), 'It\'s yours'))) return reload();
    if (sw && e.target.closest('[data-no-swap]') && (await attempt(() => ev.answerSwap(sw.dataset.swap, false), 'Told them'))) return reload();
  });
}

function peopleTab(box, data) {
  const { b, s, shifts, commitments, asked, results } = data;
  const load = peopleLoad(shifts, commitments, asked, s);
  const answered = new Set((results?.rows || []).map((r) => r.user_id));
  load.sort((a, z) => a.shifts - z.shifts || personName(b, a.user_id).localeCompare(personName(b, z.user_id)));
  const totalH = load.reduce((t, x) => t + x.hours, 0);
  box.innerHTML = `<section class="card">${figures([{ label: 'People asked', value: asked.length }, { label: 'Hours given out', value: Math.round(totalH * 10) / 10 }, s.per_member_min && { label: 'Shifts each, at least', value: s.per_member_min }], { small: true })}
    <p class="hint">Fewest shifts first.</p>
    <div class="table-wrap"><table class="table stack-mobile request-cards" data-fit><thead><tr><th>Name</th><th>Division / subsystem</th><th class="num">Shifts</th><th class="num">Hours</th><th class="num">To confirm</th>${data.poll ? '<th>Availability</th>' : ''}<th></th></tr></thead>
    <tbody>${load.map((x) => `<tr><td data-label="Name" class="cell-primary">${esc(personName(b, x.user_id))}</td><td data-label="Division / subsystem">${esc(placeOf(b, x.user_id))}</td>
      <td data-label="Shifts" class="num">${x.shifts}</td><td data-label="Hours" class="num">${x.hours}</td><td data-label="To confirm" class="num">${x.pending || ''}</td>
      ${data.poll ? `<td data-label="Availability">${answered.has(x.user_id) ? tone('green', 'Answered') : tone('gray', 'Not yet')}</td>` : ''}
      <td data-label="">${x.under ? tone('amber', 'Below the minimum') : ''}</td></tr>`).join('')}</tbody></table></div></section>`;
  void hoursOf;
}

async function logTab(box, data) {
  const { b, s } = data;
  const log = await ev.logFor('schedule', s.id);
  box.innerHTML = log.length ? `<section class="card"><ol class="ev-log">${log.map((l) => {
    const who = l.user_id ? esc(personName(b, l.user_id)) : '';
    const what = l.details?.role ? ` (${esc(l.details.role)})` : '';
    const when = l.details?.starts_at ? ` · ${esc(fmtDateTime(l.details.starts_at))}` : '';
    const note = l.details?.note ? `: ${esc(l.details.note)}` : '';
    return `<li><time datetime="${esc(l.at)}">${esc(fmtDateTime(l.at))}</time> <strong>${esc(l.actor_name || 'one.solar')}</strong> ${esc(LOG_WORDS[l.action] || l.action)} ${who}${what}${when}${note}</li>`;
  }).join('')}</ol></section>` : '<section class="card"><p class="empty">Nothing yet.</p></section>';
}
