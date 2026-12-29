/**
 * Events → New event / Edit event / Duplicate. Who's invited (everyone, divisions, subsystems, positions or
 * people), the host and co-hosts, RSVP / walk-in / late options, and the sign-in questions (with saved sets).
 */
import { auth } from '../../auth.js';
import { esc, setFlash, errorBox, askText } from '../../ui.js';
import { ev } from '../../events/api.js';
import { phase, whenText, isOver, hasMoved, stillExpected, peopleWords, EASIER_SINCE, endAfter, toLocalInput, fromLocalInput, newQuestionId } from '../../events/core.js';
import { keepDraft, readDraft, dropDraft } from '../../../../shared/drafts.js';
import { daysLater, teamDay, weeklyTimes, REPEAT_MAX } from '../../events/slots.js';
import { guardLeaving, releaseGuard } from '../../leaveGuard.js';
import { loadBase, needsDatabase, header, mayCreate, runs, eventHref, dayText, invalidate, toast, attempt } from './kit.js';
import { inviteMode, linkHint, bindInviteMode } from './pickers.js';
import { peoplePicker, bindPeoplePicker, personSelect, bindPersonSelects } from './people.js';
import { teamsField, bindTeamsField } from './join.js';
import { TEAMS_SINCE } from '../../events/teams.js';
import { lessonsInForm } from './lessons.js';

const TYPES = [['text', 'Text'], ['check', 'Yes / no (tick box)'], ['select', 'Pick one'], ['number', 'Number']];
const opt = (v, label, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
const check = (name, v, label, on, extra = '') => `<label class="pm-check"><input type="checkbox" name="${name}" value="${esc(v)}" ${on ? 'checked' : ''} ${extra}> ${esc(label)}</label>`;

export { peoplePicker, bindPeoplePicker } from './people.js';

/** One sign-in question's row. */
const questionRow = (q) => `<li class="ev-q" data-q="${esc(q.id || newQuestionId())}">
  <input type="text" class="ev-q-label" maxlength="200" placeholder="Question, e.g. What did you work on?" value="${esc(q.label || '')}" aria-label="Question">
  <select class="ev-q-type" aria-label="Kind of answer">${TYPES.map(([v, l]) => opt(v, l, (q.type || 'text') === v)).join('')}</select>
  <label class="pm-check"><input type="checkbox" class="ev-q-req" ${q.required ? 'checked' : ''}> Required</label>
  <button type="button" class="btn btn-ghost btn-sm" data-q-up title="Move up" aria-label="Move up">↑</button>
  <button type="button" class="btn btn-ghost btn-sm" data-q-remove title="Remove" aria-label="Remove question">✕</button>
  <input type="text" class="ev-q-options" placeholder="Choices, separated by commas" value="${esc((q.options || []).join(', '))}" aria-label="Choices" ${(q.type || 'text') === 'select' ? '' : 'hidden'}>
</li>`;
export const questionsEditor = (questions = []) => `<ol class="ev-questions" data-questions>${questions.map(questionRow).join('')}</ol>
  <button type="button" class="btn btn-sm" data-q-add>+ Add a question</button>`;
export function bindQuestions(root, changed = () => {}) {
  const list = root.querySelector('[data-questions]');
  root.querySelector('[data-q-add]').addEventListener('click', () => {
    list.insertAdjacentHTML('beforeend', questionRow({}));
    list.lastElementChild.querySelector('.ev-q-label').focus();
    changed();
  });
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.ev-q');
    if (e.target.closest('[data-q-remove]')) row.remove();
    if (e.target.closest('[data-q-up]') && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
    changed();
  });
  list.addEventListener('change', (e) => {
    if (e.target.matches('.ev-q-type')) e.target.closest('.ev-q').querySelector('.ev-q-options').hidden = e.target.value !== 'select';
  });
}
export const readQuestions = (root) => [...root.querySelectorAll('.ev-q')].map((r) => ({
  id: r.dataset.q, label: r.querySelector('.ev-q-label').value.trim(), type: r.querySelector('.ev-q-type').value,
  required: r.querySelector('.ev-q-req').checked, options: r.querySelector('.ev-q-options').value.split(',').map((s) => s.trim()).filter(Boolean),
})).filter((q) => q.label);

export async function renderEventForm(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const editing = ctx.params.id;
  const copyOf = ctx.params.query.get('copy');
  // From a "Find a time" poll's best time: its title, who's asked and the picked time (075).
  const fromPoll = !editing && !copyOf ? ctx.params.query.get('poll') : null;
  const [b, templates, source, poll] = await Promise.all([loadBase(), ev.templates().catch(() => []), editing || copyOf ? ev.event(editing || copyOf) : null,
    fromPoll ? ev.poll(fromPoll).catch(() => null) : null]);
  if ((editing || copyOf) && !source) {
    el.innerHTML = '<section class="card no-access"><h1>Event not found</h1><p>It may have been deleted, or you aren\'t invited to it.</p><a class="btn" href="#/events">My schedule</a></section>';
    return;
  }
  if (editing ? !runs(source) : !mayCreate()) {
    el.innerHTML = `<section class="card no-access"><h1>You can't ${editing ? 'edit this event' : 'create events'}</h1>
      <p>${editing ? 'Only its host, its co-hosts or an Admin can.' : 'Your role needs "Create events". Leads and up have it; ask an Admin.'}</p><a class="btn" href="#/events">My schedule</a></section>`;
    return;
  }
  // Duplicate: the same event a week later.
  const week = (iso) => (iso ? daysLater(iso, 7) : '');
  const e = source ? { ...source, ...(copyOf ? { title: source.title, starts_at: week(source.starts_at), ends_at: week(source.ends_at), host_id: auth.user?.id, cohosts: source.cohosts } : {}) }
    : { title: '', invite: { all: true }, ask_rsvp: true, allow_walkins: true, questions: [], host_id: auth.user?.id, cohosts: [] };
  // People who joined the poll by its link come along to the event (as named people).
  const carried = poll?.invite?.joined || [];
  if (poll) Object.assign(e, { title: poll.title, notes: poll.notes || '',
    invite: poll.invite ? { ...poll.invite, joined: undefined, people: [...new Set([...(poll.invite.people || []), ...carried])] } : { all: true }, cohosts: poll.cohosts || [],
    starts_at: ctx.params.query.get('start') || '', ends_at: ctx.params.query.get('end') || '' });
  // Filled in before, when the sign-in expired or the page was reloaded (kept in this tab only: shared/drafts.js)
  const draftKey = `event:${location.hash}`;
  const draft = readDraft(draftKey);
  if (draft) Object.assign(e, draft.value);
  const theirs = draft && draft.was !== (source?.updated_at || null);
  const inv = e.invite || {};
  const mode = inviteMode(inv);
  const cats = b.categories.filter((c) => !c.archived_at || c.id === e.category_id);
  const divs = b.divisions.filter((d) => !d.archived_at);
  const teams = Number(ctx.config.schemaVersion) >= TEAMS_SINCE;
  const easier = Number(ctx.config.schemaVersion) >= EASIER_SINCE;
  const repeats = easier && !editing && !poll;
  // Who hears that it moved (157): everyone still expected.
  let expected = 0;
  if (easier && editing && ['upcoming', 'now'].includes(phase(source))) {
    const [invitees, rsvps] = await Promise.all([ev.invitees(editing), ev.rsvps(editing)]);
    const team = new Set(b.people.map((x) => x.id));
    expected = stillExpected(invitees, rsvps, auth.user?.id).filter((x) => team.has(x)).length;
  }

  el.innerHTML = `${header(editing ? `Edit ${esc(source.title)}` : copyOf ? `Duplicate ${esc(source.title)}` : 'New event',
    copyOf ? 'Same set-up, a week later. Change anything before saving.' : poll ? `From the poll "${esc(poll.title)}": the time you picked and the same people. Saving it closes the poll and tells them.` : '')}
    <form class="card ev-form" novalidate>
      <div class="pm-dialog-error" aria-live="polite"></div>
      ${draft ? `<div class="alert alert-info" role="status" data-draft>What you filled in before is back, not saved yet.${theirs ? ' Someone changed this event since, and saving yours replaces that.' : ''}
        <button type="button" class="link-btn" data-draft-drop>Throw it away</button></div>` : ''}
      <div data-lessons></div>
      <fieldset><legend>What and when</legend>
      <div class="form-grid">
        <div class="field span-4"><label for="ev-title">Title</label><input id="ev-title" name="title" maxlength="120" required value="${esc(e.title)}" placeholder="e.g. Fall town hall"></div>
        <div class="field span-2"><label for="ev-cat">Category</label><select id="ev-cat" name="category">${opt('', 'None', !e.category_id)}${cats.map((c) => opt(c.id, c.name, c.id === e.category_id)).join('')}</select></div>
        <div class="field span-2"><label for="ev-loc">Where</label><input id="ev-loc" name="location" maxlength="200" value="${esc(e.location || '')}" placeholder="e.g. NEB 100"></div>
        <div class="field span-2"><label for="ev-start">Starts</label><input id="ev-start" name="starts" type="datetime-local" required value="${esc(toLocalInput(e.starts_at))}"></div>
        <div class="field span-2"><label for="ev-end">Ends <span class="muted">(optional)</span></label><input id="ev-end" name="ends" type="datetime-local" value="${esc(toLocalInput(e.ends_at))}"><p class="hint" data-end-note aria-live="polite"></p></div>
        ${repeats ? `<div class="field span-2"><label for="ev-repeat">Repeat</label><select id="ev-repeat" name="repeat">${opt('', 'Doesn\'t repeat', !e.repeat)}${opt('week', 'Every week', !!e.repeat)}</select></div>
        <div class="field span-2" data-repeat hidden><label for="ev-until">Until</label><input id="ev-until" name="until" type="date" value="${esc(e.repeat?.until || '')}"></div>
        <div class="field span-4" data-repeat hidden><span class="label" id="ev-dates-label">Dates <span class="muted">(untick the ones to skip)</span></span>
          <div class="ev-dates" data-dates role="group" aria-labelledby="ev-dates-label"></div>
          <p class="hint">Each date is its own event: changing one later doesn't change the others. If you email the people invited, they get one email with all the dates. At most ${REPEAT_MAX} dates.</p></div>` : ''}
        ${expected ? `<label class="pm-check ev-tell span-4" data-tell hidden><input type="checkbox" name="tell_moved" ${draft?.value.tell_moved === false ? '' : 'checked'}>
          <span><strong>Tell the ${peopleWords(expected)} invited</strong><br><span class="muted small">It was ${esc(whenText(source))}${source.location ? ` at ${esc(source.location)}` : ''}. They get a line in their Inbox, and one email if they take invitation emails.</span></span></label>` : ''}
        ${teams ? teamsField(e.teams_link, { id: 'ev-teams' }) : ''}
        <div class="field span-4"><label for="ev-notes">Notes <span class="muted">(what to bring, the agenda…)</span></label><textarea id="ev-notes" data-rich name="notes" rows="3" maxlength="5000">${esc(e.notes || '')}</textarea></div>
      </div></fieldset>

      <fieldset><legend>Who's invited</legend>
        <div class="ev-invite-mode">
          <label class="pm-check"><input type="radio" name="mode" value="all" ${mode === 'all' ? 'checked' : ''}> Everyone on the team</label>
          <label class="pm-check"><input type="radio" name="mode" value="link" ${mode === 'link' ? 'checked' : ''}> Anyone on the team with the link</label>
          <label class="pm-check"><input type="radio" name="mode" value="some" ${mode === 'some' ? 'checked' : ''}> Choose divisions, subsystems, roles or people</label>
        </div>
        ${linkHint(mode, inv)}
        <div class="ev-invite-some" ${mode === 'some' ? '' : 'hidden'}>
          ${divs.length ? `<div class="field"><span class="label">Divisions and subsystems <span class="muted">(everyone in them)</span></span>
            <div class="ev-org">${divs.map((d) => `<div class="ev-org-div">${check('division', d.id, d.name, (inv.divisions || []).includes(d.id))}
              <div class="ev-org-subs">${b.subsystems.filter((s) => s.division_id === d.id && !s.archived_at).map((s) => check('subsystem', s.id, s.name, (inv.subsystems || []).includes(s.id))).join('')}</div></div>`).join('')}</div></div>`
            : '<p class="hint">No divisions yet (Admin → Divisions &amp; subsystems).</p>'}
          <div class="field"><span class="label">Roles</span><div class="pm-checks">${b.positions.map((r) => check('role', r.key, r.label, (inv.roles || []).includes(r.key))).join('')}</div></div>
          <div class="field"><span class="label">People</span>${peoplePicker(b, 'person', inv.people || [])}</div>
        </div>
        <label class="pm-check"><input type="checkbox" name="notify" ${draft?.value.notify ? 'checked' : ''}> Email the people invited${editing ? ' (only those newly invited by this change)' : ''}</label>
        <p class="hint">Invitations always show in their Events. The email needs notifications on (Admin → Notifications → Event invitations).</p>
      </fieldset>

      <fieldset><legend>Hosts</legend>
      <div class="form-grid">
        <div class="field span-2"><label for="ev-host">Host</label>${personSelect(b, 'host', e.host_id, { id: 'ev-host', placeholder: 'Pick the host' })}</div>
        <div class="field span-4"><span class="label">Co-hosts <span class="muted">(they can edit it and run check-in too)</span></span>${peoplePicker(b, 'cohost', e.cohosts || [], { label: 'Add a co-host' })}</div>
      </div></fieldset>

      <fieldset><legend>Options</legend>
        <label class="pm-check"><input type="checkbox" name="ask_rsvp" ${e.ask_rsvp ? 'checked' : ''}> Ask people if they're coming (RSVP)</label>
        <label class="pm-check"><input type="checkbox" name="walkins" ${e.allow_walkins ? 'checked' : ''}> Members who weren't invited may check in (shown as walk-ins)</label>
        ${teams ? `<label class="pm-check"><input type="checkbox" name="remind_hour" ${e.remind_hour ? 'checked' : ''}> Remind people an hour before</label>
        <p class="hint ev-remind-hint">By email or Teams, as each of them chose, to everyone invited who hasn't said they can't come.</p>` : ''}
        <div class="field ev-late"><label for="ev-late">Count as late after</label>
          <input id="ev-late" name="late" type="number" min="0" max="600" step="1" value="${e.late_after_min ?? ''}" placeholder="never"> <span class="muted">minutes from the start</span></div>
      </fieldset>

      <fieldset><legend>Sign-in questions</legend>
        <p class="hint">Asked when someone checks in. Leave empty to just tap "I'm here".</p>
        ${templates.length ? `<div class="field ev-template"><label for="ev-tpl">Add a saved set</label><select id="ev-tpl">${opt('', 'Pick a set…', true)}${templates.map((t) => opt(t.id, `${t.name} (${t.questions.length})`, false)).join('')}</select></div>` : ''}
        ${questionsEditor(e.questions || [])}
        ${mayCreate() ? '<button type="button" class="btn btn-ghost btn-sm" data-save-set>Save these questions as a set</button>' : ''}
      </fieldset>

      <div class="form-actions">
        <a class="btn btn-ghost" href="${editing ? eventHref(editing) : '#/events'}">Cancel</a>
        <button type="submit" class="btn btn-primary" data-submit>${editing ? 'Save changes' : 'Create event'}</button>
      </div>
    </form>`;

  const form = el.querySelector('form');
  if (!editing || phase(source) === 'upcoming') lessonsInForm(form.querySelector('[data-lessons]'), form, { except: editing, config: ctx.config });
  bindPeoplePicker(form, b);
  bindPersonSelects(form, b);
  let dirty = !!draft;
  const changed = () => {
    dirty = true;
    look();
    keepDraft(draftKey, { ...typed(), ...(repeats ? { repeat: form.elements.repeat.value ? { until: form.elements.until.value, skip: [...skipped] } : null } : {}) }, source?.updated_at || null);
  };
  // What depends on the day and time: telling people it moved, and the dates of a weekly event (157).
  const skipped = new Set(e.repeat?.skip || []);
  let dates = [];
  let saving = false;
  function look() {
    const f = form.elements;
    const go = form.querySelector('[data-submit]');
    const now = typed();
    const tell = form.querySelector('[data-tell]');
    if (tell) {
      tell.hidden = !now.starts_at || !hasMoved(source, now) || isOver(now);
      go.textContent = !tell.hidden && f.tell_moved.checked ? 'Save and tell them' : 'Save changes';
    }
    if (!repeats) return;
    const weekly = !!f.repeat.value;
    form.querySelectorAll('[data-repeat]').forEach((x) => (x.hidden = !weekly));
    if (weekly && !f.until.value && now.starts_at) f.until.value = teamDay(daysLater(now.starts_at, 49));
    dates = weekly ? weeklyTimes(now, f.until.value) : [];
    const box = form.querySelector('[data-dates]');
    const html = dates.map((d) => `<label class="pm-check"><input type="checkbox" data-day="${d.day}" ${skipped.has(d.day) ? '' : 'checked'}> ${esc(dayText(d.starts_at))}</label>`).join('')
      || `<p class="muted">${now.starts_at ? 'Pick a last day after the start.' : 'Pick when it starts first.'}</p>`;
    const shown = `${!!now.starts_at} ${dates.map((d) => d.day)}`;   // the same days: left alone, so the tick keeps the keyboard's place
    if (box.dataset.shown !== shown) ((box.innerHTML = html), (box.dataset.shown = shown));
    dates = dates.filter((d) => !skipped.has(d.day));
    go.textContent = !weekly || dates.length === 1 ? 'Create event' : `Create ${dates.length} events`;
    go.disabled = saving || (weekly && !dates.length);
  }
  form.querySelector('[data-dates]')?.addEventListener('change', (x) => skipped[x.target.checked ? 'delete' : 'add'](x.target.dataset.day));
  // The end follows the start: moved by as much, or an hour later on a new event. Not after someone cleared it.
  const [starts, ends] = [form.elements.starts, form.elements.ends];
  let was = starts.value, auto = !editing && !copyOf && !poll && !draft && !ends.value;
  starts.addEventListener('input', () => {
    const next = endAfter(was, starts.value, ends.value, auto);
    if (starts.value) was = starts.value;
    if (next === ends.value) return;
    form.querySelector('[data-end-note]').textContent = ends.value ? 'The end moved with it. You can still change it.' : 'An hour later. Change it, or clear it if there\'s no end.';
    ends.value = next;
  });
  ends.addEventListener('input', () => {
    auto = false;
    form.querySelector('[data-end-note]').textContent = '';
  });
  guardLeaving(el, () => dirty, { kept: true });
  bindQuestions(form, changed);
  const teamsWrong = bindTeamsField(form);
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  form.querySelector('[data-draft-drop]')?.addEventListener('click', () => {
    dropDraft(draftKey);
    releaseGuard();
    ctx.rerender();
  });
  bindInviteMode(form, 'mode');
  form.querySelector('#ev-tpl')?.addEventListener('change', (x) => {
    const t = templates.find((y) => y.id === x.target.value);
    if (!t) return;
    const list = form.querySelector('[data-questions]');
    list.insertAdjacentHTML('beforeend', t.questions.map((q) => questionRow({ ...q, id: newQuestionId() })).join(''));
    x.target.value = '';
    changed();
    toast(`Added ${t.questions.length} question${t.questions.length === 1 ? '' : 's'} from "${t.name}"`);
  });
  form.querySelector('[data-save-set]')?.addEventListener('click', async () => {
    const questions = readQuestions(form);
    if (!questions.length) return toast('Add a question first.', 'bad');
    const name = await askText({ title: 'Save as a set', label: 'Name', placeholder: 'e.g. Testing day sign-in', ok: 'Save' });
    if (name) await attempt(() => ev.saveTemplate(null, { name, questions }), `Saved "${name}"`);
  });

  const picked = (name) => [...form.querySelectorAll(`[name=${name}]:checked`)].map((i) => i.value);
  /** The form as it's saved. */
  function typed() {
    const f = form.elements;
    // A time that wasn't touched stays the very same moment (1:30 AM comes twice when the clocks go back).
    const time = (v, was) => (editing && was && v === toLocalInput(was) ? was : fromLocalInput(v));
    return {
      title: f.title.value.trim(), category_id: f.category.value, location: f.location.value.trim(), notes: f.notes.value,
      starts_at: time(f.starts.value, e.starts_at), ends_at: time(f.ends.value, e.ends_at),
      invite: f.mode.value === 'all' ? { all: true } : f.mode.value === 'link' ? { link: true, ...(carried.length ? { people: carried } : {}) } : { divisions: picked('division'), subsystems: picked('subsystem'), roles: picked('role'), people: picked('person') },
      host_id: f.host.value, cohosts: picked('cohost'),
      ask_rsvp: f.ask_rsvp.checked, allow_walkins: f.walkins.checked, late_after_min: f.late.value === '' ? '' : String(Math.round(Number(f.late.value))),
      questions: readQuestions(form), notify: f.notify.checked,
      ...(expected && !form.querySelector('[data-tell]').hidden ? { tell_moved: f.tell_moved.checked } : {}),
      ...(teams ? { teams_link: f.teams_link.value.trim(), remind_hour: f.remind_hour.checked } : {}),
    };
  }
  look();
  form.addEventListener('submit', async (x) => {
    x.preventDefault();
    const btn = form.querySelector('[data-submit]');
    const err = form.querySelector('.pm-dialog-error');
    if (teamsWrong()) return;   // it says so under the box
    if (!form.checkValidity()) return form.reportValidity();
    const f = form.elements;
    if (f.ends.value && f.ends.value < f.starts.value) {
      err.innerHTML = errorBox(new Error('The end is before the start.'));
      return;
    }
    look();
    const p = typed();
    if (repeats && form.elements.repeat.value && !dates.length) return;
    btn.disabled = saving = true;
    err.innerHTML = '';
    try {
      const many = dates.length > 1 ? await ev.saveRepeat(p, dates) : null;
      const saved = many ? { ...many[0], title: p.title } : await ev.save(editing || null, dates.length ? { ...p, ...dates[0] } : p);
      invalidate();
      releaseGuard();
      dropDraft(draftKey);
      const pollOpen = poll && await ev.decidePoll(poll.id, saved.id).then(() => false, (e3) => (console.error(e3), true));
      setFlash((many ? `Created ${many.length} events called "${saved.title}".` : editing ? `Saved.${saved.told ? ` ${peopleWords(saved.told)} ${saved.told === 1 ? 'was' : 'were'} told it moved.` : ''}` : `Created "${saved.title}".`) + (pollOpen ? ' Its poll couldn\'t be closed: close it from the poll\'s page.' : ''));
      location.hash = many ? '#/events/all' : eventHref(saved.id);
    } catch (e2) {
      btn.disabled = saving = false;
      err.innerHTML = errorBox(e2);
      err.scrollIntoView({ block: 'center' });
    }
  });
}
