/**
 * Events → "Jobs for this day": the work its host picks for a workday. Everybody invited sees it on the event; after checking in, people
 * without work of their own are offered what nobody has yet (or, when nothing was picked, free jobs of their own subsystem).
 */
import { esc } from '../../ui.js';
import { ev } from '../../events/api.js';
import { pm } from '../../projects/api.js';
import { face } from '../../../../shared/look.js';
import { icon } from '../../../../shared/icons.js';
import { loadBase as loadWork, can, refused } from '../projects/kit.js';
import { openPicker } from '../projects/pick.js';
import { attempt, oneByOne, personName, toast } from './kit.js';
import { auth } from '../../auth.js';
import { dayRow, dueOf, itemTile, itemTitle } from './dayRows.js';

/** The card on the event. writes: a host, while it isn't over. */
export function jobsCard(box, { b, e, day, writes }) {
  if (!writes && !day.jobs.length) return;
  const row = (i) => dayRow({ tile: itemTile(i), title: itemTitle(i), small: i.owner_id ? `${personName(b, i.owner_id)} · ${i.status}` : i.category === 'done' ? i.status : 'Nobody has it yet', attrs: `data-job="${esc(i.id)}"`,
    end: `${dueOf(i)}${writes && i.may_edit ? `<button type="button" class="btn btn-ghost btn-sm ev-day-off" data-job-off aria-label="Take off: ${esc(i.title)}" title="Take it off the list">${icon('cross', 16)}</button>` : ''}` });
  const draw = () => (box.innerHTML = `<section class="card ev-daywork" data-jobs><h2>Jobs for this day</h2>
    ${day.jobs.length ? `<ul class="ev-day-list">${day.jobs.map(row).join('')}</ul>` : ''}
    ${writes ? '<button type="button" class="ev-day-add" data-job-add aria-haspopup="listbox" aria-expanded="false">Add a job: type its name</button>' : ''}</section>`);
  const again = async () => {
    const now = await ev.work(e.id).catch((err) => (refused(err), null));
    if (now) day = now;
    if (!box.isConnected) return;
    draw();
    box.querySelector('[data-job-add]')?.focus({ preventScroll: true });
  };
  draw();
  if (!writes) return;
  box.onclick = async (x) => {
    const off = x.target.closest('[data-job-off]');
    if (off) {
      const i = day.jobs.find((j) => j.id === off.closest('[data-job]').dataset.job);
      off.disabled = true;
      if (!await attempt(() => ev.eventWork(e.id, i.id, ''))) return void (off.disabled = false);
      toast(`"${i.title}" is off the list.`, 'ok', { undo: async () => { if (await attempt(() => ev.eventWork(e.id, i.id, 'job'), 'Put back.')) again(); } });
      return again();
    }
    const add = x.target.closest('[data-job-add]');
    if (!add || add.disabled) return;
    add.disabled = true;
    const options = await attempt(() => toPick(b, e, day));
    add.disabled = false;
    if (!options || !add.isConnected) return;
    if (!options.length) return toast('There is no open work that you can change.');
    const picked = await openPicker(add, { label: 'Jobs', options, multi: [], search: true, placeholder: 'Type its name', width: Math.min(560, Math.max(280, add.offsetWidth)) });
    if (!picked?.length) return;
    const { failed, said } = await oneByOne(picked, (id) => ev.eventWork(e.id, id, 'job'), (id) => options.find((o) => o.value === id)?.label || '');
    if (failed.length) toast(said, 'bad');
    again();
  };
}

/** Open work this person may change: what nobody has first, the invited groups' own before the rest, then by date. */
async function toPick(b, e, day) {
  const w = await loadWork();
  const spaces = w.projects.filter((p) => !p.archived_at && can(w, p.id, 'view') && (can(w, p.id, 'edit') || can(w, p.id, 'create')));
  if (!spaces.length) return [];
  const { items } = await pm.search({ limit: 500, sort: 'due', filter: { all: [{ f: 'category', op: 'ne', v: 'done' }, { f: 'project', op: 'in', v: spaces.map((p) => p.id).slice(0, 200) }] } });
  const headings = new Set((await pm.typesOf([...new Set(items.map((i) => i.type_id))])).filter((t) => t.level === 0 || t.is_milestone).map((t) => t.id));   // a project or a milestone is nothing to do in a day
  const there = new Set([...day.jobs, ...day.work].map((i) => i.id));
  const near = (i) => {
    const p = w.projectById.get(i.project_id);
    return [i.subsystem_id, p?.subsystem_id].some((s) => s && e.invite?.subsystems?.includes(s)) || [i.division_id, p?.division_id].some((d) => d && e.invite?.divisions?.includes(d));
  };
  return items.filter((i) => !there.has(i.id) && !headings.has(i.type_id) && (can(w, i.project_id, 'edit') || [i.owner_id, i.reporter_id].includes(w.me)))
    .map((i, n) => ({ n, near: near(i), free: !i.owner_id, value: i.id, label: i.title, hint: [i.owner_id ? personName(b, i.owner_id) : '', w.projectById.get(i.project_id)?.name].filter(Boolean).join(' · '), group: i.owner_id ? 'Somebody has it' : 'Nobody has it' }))
    .sort((x, y) => y.free - x.free || y.near - x.near || x.n - y.n);
}

/** Under the green tick, for somebody with no work of their own. Already checked in: nothing here can undo or delay that. */
export async function offerJobs(tick, eventId) {
  const jobs = await ev.freeJobs(eventId);
  if (!jobs.length || !tick.isConnected) return;
  const mine = new Set();
  const card = document.createElement('section');
  card.className = 'card ev-phone ev-work ev-daywork';
  card.setAttribute('aria-labelledby', 'ev-jobs-title');
  const draw = () => (card.innerHTML = `<h2 id="ev-jobs-title">Jobs for today</h2>
    <ul class="ev-day-list">${jobs.map((i) => dayRow({ tile: itemTile(i), title: itemTitle(i), small: i.where, attrs: `data-job="${esc(i.id)}"`,
      end: mine.has(i.id) ? `<span class="ev-day-who">${face(auth.displayName || '', { alone: false })}<b>Yours</b></span>` : `<button type="button" class="btn" data-take aria-label="I'll take it: ${esc(i.title)}">I'll take it</button>` })).join('')}</ul>
    <div class="ev-work-foot"><span></span><button type="button" class="link-btn" data-not-now>${mine.size ? 'Close' : 'Not now'}</button></div>`);
  draw();
  tick.after(card);
  card.onclick = async (x) => {
    if (x.target.closest('[data-not-now]')) return card.remove();
    const btn = x.target.closest('[data-take]');
    if (!btn) return;
    const i = jobs.find((j) => j.id === btn.closest('[data-job]').dataset.job);
    btn.disabled = true;
    const now = await attempt(() => pm.updateItem(i.id, i.version, { owner_id: auth.user.id }));
    if (!now) {   // somebody was faster: show what's left
      const left = await ev.freeJobs(eventId).catch(() => null);
      if (left) jobs.splice(0, jobs.length, ...jobs.filter((j) => mine.has(j.id)), ...left.filter((j) => !mine.has(j.id)));
      return jobs.length ? draw() : card.remove();
    }
    mine.add(i.id);
    draw();
    toast(`"${i.title}" is yours.`, 'ok', { undo: async () => {
      const back = await attempt(() => pm.updateItem(i.id, null, { owner_id: null }), 'Handed back. Nobody has it now.');
      if (back) (mine.delete(i.id), i.version = back.version ?? null, draw());
    } });
  };
}
