/**
 * Events → "What we agreed": decisions and work of a meeting. A host types a line, picks who and by when, and presses Enter: work is a
 * Workbench item at once (by the rules of its Space), a decision stays on the event. Under it, what is still open from the last meeting of
 * the same series. Whoever can see the event reads it; with nothing in it, only its hosts see the card, from two hours before the start.
 */
import { esc } from '../../ui.js';
import { ev } from '../../events/api.js';
import { pm } from '../../projects/api.js';
import { newId } from '../../projects/core.js';
import { face, kindTile } from '../../../../shared/look.js';
import { loadBase as loadWork, loadConfig, can, refused } from '../projects/kit.js';
import { createItemDialog } from '../projects/newItem.js';
import { openPicker, pickDate, notePerson } from '../projects/pick.js';
import { attempt, formDialog, personName, toast } from './kit.js';
import { dayRow, workRow } from './dayRows.js';

/** What's being written, by event: checking someone in draws the page again, and mustn't lose it. */
const drafts = new Map();
const LAST_SPACE = 'pm.qa.project';   // the Space something was added to last, as "+ Add an item" in Workbench remembers it
const lastSpace = () => { try { return localStorage.getItem(LAST_SPACE) || ''; } catch { return ''; } };
const dayWords = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const meetingDay = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

/** box: where it goes. day: ev.work(). writes: a host, once it's about to start. invited: who is on the list, offered first. */
export async function agreedCard(box, { b, e, day, writes, invited }) {
  const some = (d) => d.decisions.length || d.work.length || d.last;
  if (!writes && !some(day)) return;
  const draft = drafts.get(e.id) || { kind: 'work', text: '', who: '', due: '', space: '' };
  const w = writes ? await loadWork().catch((err) => (console.error(err), null)) : null;
  const spaces = w ? w.projects.filter((p) => !p.archived_at && can(w, p.id, 'create')) : [];
  const own = spaces.find((p) => p.id === day.space);
  if (!spaces.length) draft.kind = 'decision';
  const spaceNow = () => own || spaces.find((p) => p.id === (draft.space || lastSpace())) || (spaces.length === 1 ? spaces[0] : null);
  const keep = () => (draft.text || draft.who || draft.due ? drafts.set(e.id, draft) : drafts.delete(e.id));

  const pickButton = (name, label, value, empty) => `<button type="button" class="ev-select ev-agree-${name}" data-agree-${name} aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(value ? `${label}: ${value}` : label)}">${
    name === 'who' && value ? face(value, { alone: false }) : ''}<span class="ev-select-text${value ? '' : ' is-empty'}">${esc(value && name === 'who' ? value.split(/\s+/)[0] : value || empty)}</span></button>`;
  const line = () => `<form class="ev-agree" novalidate data-agree>
      ${spaces.length ? `<span class="segmented" role="group" aria-label="What is it?">${[['work', 'Work'], ['decision', 'Decision']].map(([k, l]) => `<button type="button" data-agree-kind="${k}" aria-pressed="${draft.kind === k}">${l}</button>`).join('')}</span>` : ''}
      <input type="text" data-agree-text maxlength="${draft.kind === 'work' ? 200 : 300}" value="${esc(draft.text)}" placeholder="${spaces.length ? 'What did you agree?' : 'What did you decide?'}" aria-label="What did you agree?" autocomplete="off" enterkeyhint="done">
      ${draft.kind === 'work' ? `${pickButton('who', 'Who', draft.who && personName(b, draft.who), 'Who?')}${pickButton('due', 'By when', draft.due && dayWords(draft.due), 'By when?')}${
        own ? '' : pickButton('space', 'Space', spaceNow()?.name, 'Space?')}` : ''}
      <button type="submit" class="btn">Add</button></form>`;
  const decisionRow = (d) => dayRow({ tile: kindTile('flag', { name: '' }), small: 'Decision', attrs: `data-decision="${esc(d.id)}"`,
    title: writes ? `<button type="button" data-decision-edit aria-haspopup="listbox" title="Change or remove it">${esc(d.text)}</button>` : `<b>${esc(d.text)}</b>` });

  const draw = (focus = '') => {
    const list = [...day.work.map((i) => workRow(b, i)), ...day.decisions.map(decisionRow)].join('');
    box.innerHTML = `<section class="card ev-daywork" data-agreed><h2>What we agreed</h2>
      ${list ? `<ul class="ev-day-list">${list}</ul>` : ''}${writes ? line() : ''}
      ${day.last ? `<h3>Still open from ${esc(meetingDay(day.last.starts_at))}</h3><ul class="ev-day-list" data-still-open>${day.last.work.map((i) => workRow(b, i)).join('')}</ul>` : ''}</section>`;
    if (focus) box.querySelector(focus)?.focus({ preventScroll: true });
  };
  const again = async (focus) => {
    const now = await ev.work(e.id).catch((err) => (refused(err), null));
    if (now) day = now;
    if (!box.isConnected) return;
    if (!writes && !some(day)) return void (box.innerHTML = '');
    draw(focus);
  };
  const undo = (fn, says) => ({ undo: async () => { if (await attempt(fn, says)) again(); } });
  const added = (said, more) => {
    Object.assign(draft, { text: '', who: '', due: '' });
    keep();
    toast(said, 'ok', more);
    return again('[data-agree-text]');
  };

  async function addWork(project) {
    const cfg = await loadConfig(w, project.id);
    const types = cfg.types.filter((t) => !t.archived_at).sort((x, y) => x.level - y.level || x.sort - y.sort);
    const type = types.find((t) => t.level === 1) || types[0];   // the kind "+ Add an item" picks
    if (!type) throw new Error('This Space has no kinds of work yet. Add one in its Settings.');
    const p = { project_id: project.id, type_id: type.id, title: draft.text.trim(), owner_id: draft.who || null, due_date: draft.due || null };
    try {
      return await pm.agreeWork(newId(), e.id, p);
    } catch (err) {
      if (!err.needs?.length) throw err;
      // this kind of work asks for more: the full form, with what was typed, and then it goes on the list
      const made = await createItemDialog(w, cfg, p);
      if (made?.id) await ev.eventWork(e.id, made.id, 'agreed');
      return made?.id ? made : null;
    }
  }

  draw();
  if (!writes) return;
  box.oninput = (x) => { if (x.target.matches('[data-agree-text]')) (draft.text = x.target.value, keep()); };
  box.onsubmit = async (x) => {
    x.preventDefault();
    const form = x.target, text = draft.text.trim();
    if (!text) return form.querySelector('[data-agree-text]').focus();
    if (form.classList.contains('is-saving')) return;
    const project = spaceNow();
    if (draft.kind === 'work' && !project) return form.querySelector('[data-agree-space]')?.click();
    const wait = (on) => (form.classList.toggle('is-saving', on), form.querySelectorAll('input, button').forEach((c) => (c.disabled = on)));
    wait(true);
    try {
      if (draft.kind === 'decision') {
        const d = await ev.saveDecision(null, e.id, text);
        return await added('Decision added', undo(() => ev.deleteDecision(d.id), 'Decision removed'));
      }
      const made = await addWork(project);
      if (made) return await added(`Added ${made.key}: ${made.title}`, undo(() => pm.archiveItem(made.id, true), `${made.key} removed (archived).`));
    } catch (err) {
      refused(err);
    }
    wait(false);
    form.querySelector('[data-agree-text]')?.focus();
  };
  box.onclick = async (x) => {
    const kind = x.target.closest('[data-agree-kind]')?.dataset.agreeKind;
    if (kind) return (draft.kind = kind, draw('[data-agree-text]'));
    const who = x.target.closest('[data-agree-who]');
    if (who) {
      const project = spaceNow();
      const people = project && !can(w, project.id, 'assign') ? b.people.filter((p) => p.id === b.me) : b.people;   // where they may only give work to themselves
      const here = new Set(invited);
      const options = people.map((p) => ({ value: p.id, label: p.full_name || p.email, html: `${face(p.full_name || p.email, { alone: false })} ${esc(p.full_name || p.email)}`, group: here.has(p.id) ? 'Invited' : 'Everyone' }))
        .sort((a, z) => (a.group === z.group ? a.label.localeCompare(z.label) : a.group === 'Invited' ? -1 : 1));
      const v = await openPicker(who, { label: 'Who', value: draft.who, search: true, placeholder: 'Type a name', width: 280, options: [...(draft.who ? [{ value: '', label: 'Nobody yet' }] : []), ...options] });
      if (v === undefined) return;
      notePerson(v);
      return (draft.who = v, keep(), draw('[data-agree-due]'));
    }
    const due = x.target.closest('[data-agree-due]');
    if (due) {
      const v = await pickDate(due, draft.due, { label: 'By when' });
      if (v !== undefined) (draft.due = v, keep(), draw('[data-agree] [type=submit]'));
      return;
    }
    const space = x.target.closest('[data-agree-space]');
    if (space) {
      const v = await openPicker(space, { label: 'Space', value: spaceNow()?.id, search: true, placeholder: 'Find a Space', options: spaces.map((p) => ({ value: p.id, label: p.name, hint: p.key })) });
      if (!v) return;
      try { localStorage.setItem(LAST_SPACE, v); } catch { /* not remembered: fine */ }
      if (draft.who !== b.me && !can(w, v, 'assign')) draft.who = '';
      return (draft.space = v, keep(), draw('[data-agree-text]'));
    }
    const change = x.target.closest('[data-decision-edit]');
    if (!change) return;
    const d = day.decisions.find((y) => y.id === change.closest('[data-decision]').dataset.decision);
    const todo = await openPicker(change, { label: 'This decision', search: false, width: 200, options: [{ value: 'edit', label: 'Change the words' }, { value: 'remove', label: 'Remove' }] });
    if (todo === 'remove' && await attempt(() => ev.deleteDecision(d.id))) {
      toast('Decision removed', 'ok', undo(() => ev.saveDecision(null, e.id, d.text), 'Put back'));
      again();
    }
    if (todo === 'edit' && await formDialog({ title: 'Change the decision', body: `<div class="field"><label for="ev-decision">Decision</label><input id="ev-decision" name="text" type="text" required maxlength="300" value="${esc(d.text)}"></div>`,
      onSubmit: (f) => ev.saveDecision(d.id, e.id, f.elements.text.value) })) again();
  };
}
