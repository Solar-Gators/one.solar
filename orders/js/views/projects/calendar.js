/**
 * Projects → Calendar: due dates, milestones and project events by month, by week, or as an agenda. "Month" starts as five weeks
 * from this one; the arrows go to real months, Today comes back. What is late from before is one line on top. "Show scheduled
 * work" adds start dates and the days between.
 * Every entry opens its item. Someone who may edit an item can change its due date by dragging it to another
 * day (or with "Change date" in the agenda); that is an ordinary edit, checked like any other. Open items with no
 * due date yet are behind "No date yet" (V6): a list to drag onto a day from, or "Pick a date".
 */
import { esc, fmtDate, softReads } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { occurrences, toDay, toISO, todayISO } from '../../projects/schedule.js';
import { quickOf, quickFilter, quickCounts, quickBar, bindQuick, quickWords } from './quickFilters.js';
import { filterSheet } from '../../../../shared/filter-sheet.js';
import { quickButton } from '../../viewBar.js';
import { workBar, bindFilterBar, filterOf, can, formDialog, attempt, toast, itemHref, typeBadge, statusChip, avatar, personName, projectHref, spaceField, spaceLink } from './kit.js';
import { face, kindTile } from '../../../../shared/look.js';
import { icon } from '../../../../shared/icons.js';

// Month, week or agenda: the last one used on this device. A phone starts on the agenda: a month's squares can't hold words there.
const MODE = 'pm.calMode';
const lastMode = () => {
  let m = '';
  try {
    m = localStorage.getItem(MODE);
  } catch { /* no memory */ }
  return ['month', 'week', 'agenda'].includes(m) ? m : matchMedia('(max-width: 760px)').matches ? 'agenda' : 'month';
};
const states = new Map();
const stateOf = (key) => states.get(key) || states.set(key, { f: { q: '', owner: '', category: '', priority: '', type: '', more: null }, mode: lastMode(), at: todayISO(), month: '', work: false }).get(key);
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKS = 5;   // from this week on
const noon = (iso) => new Date(`${iso}T12:00:00Z`);
const sunday = (iso) => toDay(iso) - noon(iso).getUTCDay();
const monthDay = (iso) => noon(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthOn = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };

export async function renderCalendar(el, scope) {
  const { b, project } = scope;
  const st = stateOf(project?.id || '');
  const today = todayISO();
  const { on: quick } = quickOf(scope);
  const month = st.mode === 'month' ? st.month : '';   // a real month, or '': the weeks from this one
  const ahead = st.mode === 'month' && !month;
  let from;
  let to;
  if (st.mode === 'month') {
    from = sunday(month ? `${month}-01` : today);
    to = month ? sunday(toISO(toDay(`${monthOn(month, 1)}-01`) - 1)) + 6 : from + WEEKS * 7 - 1;
  } else if (st.mode === 'week') {
    from = sunday(st.at);
    to = from + 6;
  } else if (quick.includes('late')) {   // what's late is behind today
    to = toDay(today) - 1;
    from = to - 365;
  } else {
    from = toDay(st.at);
    to = from + 59;
  }
  const [fromISO, toISO_] = [toISO(from), toISO(to)];
  const user = [filterOf(st.f), ...quickFilter(quick, scope)].filter(Boolean);
  const counting = quickCounts(scope);
  const inRange = (f) => ({ all: [{ f, op: 'gte', v: fromISO }, { f, op: 'lte', v: toISO_ }] });
  const side = st.mode !== 'agenda';   // V6: open items with no due date, for the month and week
  // late from before these weeks: one line that opens them in the List, so only while the List can show the same ones
  const owner = quick.join() === 'mine' && !st.f.owner ? 'me' : st.f.owner;
  const told = ahead && (!quick.length || (quick.join() === 'mine' && owner === 'me')) && !st.f.q && !st.f.category && !st.f.priority && !st.f.type && !st.f.more;
  const load = softReads();
  const [{ items }, events, keyDates, undated, before] = await Promise.all([
    pm.searchAll({ project: project?.id, cars: scope.only, q: st.f.q, sort: 'due',
      filter: { all: [...user, { any: [inRange('due'), ...(st.work ? [inRange('start'), { all: [{ f: 'start', op: 'lte', v: toISO_ }, { f: 'due', op: 'gte', v: fromISO }] }] : [])] }] } }, 2000),
    pm.calendarEvents(scope.projectIds),
    load(pm.keyDates(), [], "the team's dates"),   // 061: the team's dates
    side ? load(pm.searchAll({ project: project?.id, cars: scope.only, q: st.f.q,   // in backlog order
      filter: { all: [...user, { f: 'due', op: 'empty' }, { f: 'category', op: 'ne', v: 'done' }] } }, 500).then((r) => r.items), [], 'items with no due date') : [],
    told ? load(pm.search({ project: project?.id, cars: scope.only, sort: 'due', limit: 1,
      filter: { all: [filterOf({ ...st.f, owner, category: 'open' }), { f: 'due', op: 'lt', v: fromISO }] } }), null, 'what is late from before') : null,
  ]);
  const byId = new Map([...items, ...undated].map((i) => [i.id, i]));
  const isMs = (i) => !!scope.cfgOf(i)?.typeById.get(i.type_id)?.is_milestone;
  const mayMove = (i) => i.category !== 'done' && (can(b, i.project_id, 'edit') || can(b, i.project_id, 'plan') || i.owner_id === b.me);

  // what falls on each day
  const days = new Map();
  const put = (iso, entry) => (days.get(iso) || days.set(iso, []).get(iso)).push(entry);
  for (const i of items) {
    if (i.due_date && i.due_date >= fromISO && i.due_date <= toISO_) put(i.due_date, { kind: isMs(i) ? 'ms' : 'due', item: i });
    if (st.work && i.start_date && i.start_date !== i.due_date && i.start_date >= fromISO && i.start_date <= toISO_ && !isMs(i)) put(i.start_date, { kind: 'start', item: i });
    if (st.work && i.start_date && i.due_date) {
      for (let d = Math.max(from, toDay(i.start_date) + 1); d <= Math.min(to, toDay(i.due_date) - 1); d++) put(toISO(d), { kind: 'work', item: i });
    }
  }
  for (const ev of events) {
    for (const o of occurrences(ev, fromISO, toISO_)) {
      for (let d = Math.max(from, toDay(o.start)); d <= Math.min(to, toDay(o.end)); d++) put(toISO(d), { kind: 'event', event: ev });
    }
  }
  for (const k of keyDates) {
    for (let d = Math.max(from, toDay(k.day)); d <= Math.min(to, toDay(k.end_day || k.day)); d++) put(toISO(d), { kind: 'team', key: k });
  }
  const order = { team: -1, ms: 0, event: 1, due: 2, start: 3, work: 4 };
  // whose it is: their face, "?" while nobody has it, a check once it's finished
  const mark = (i) => (i.category === 'done' ? `<span class="pm-cal-mark is-done" role="img" aria-label="Finished">${icon('check', 12)}</span>`
    : i.owner_id ? face(personName(b, i.owner_id), { size: 'sm' }) : '<span class="pm-cal-mark is-none" role="img" aria-label="No owner" title="Nobody has it">?</span>');
  const entry = (i, { flag = false, words = '', drag = false, cls = '', say = 'due' } = {}) => `<a class="pm-cal-item${cls}" href="${itemHref(i.key)}" data-card="${esc(i.id)}"${drag ? ' draggable="true"' : ''} title="${esc(`${i.key} ${i.title} (${say})`)}">${mark(i)}
    <span class="pm-cal-words">${flag ? `${icon('flag', 12)}<span class="sr-only">Milestone:</span> ` : ''}${words}${esc(i.title)}</span></a>`;
  const chip = (e) => {
    if (e.kind === 'team') return `<span class="pm-cal-item is-team" title="${esc(`Team date: ${e.key.name}${e.key.note ? ` · ${e.key.note}` : ''}`)}"><span class="pm-cal-mark is-team" aria-hidden="true">${icon('sponsors', 12)}</span><span class="pm-cal-words">${esc(e.key.name)}</span></span>`;
    if (e.kind === 'event') return `<button type="button" class="pm-cal-item is-event" data-event="${esc(e.event.id)}" title="${esc(e.event.notes || e.event.title)}"><span class="pm-cal-mark is-event" aria-hidden="true">${icon('events', 12)}</span><span class="pm-cal-words">${esc(e.event.title)}</span></button>`;
    const i = e.item;
    const plan = e.kind === 'start' || e.kind === 'work';
    return entry(i, { flag: e.kind === 'ms', words: e.kind === 'start' ? 'Starts: ' : '', drag: !plan && mayMove(i), say: { start: 'starts', work: 'in progress' }[e.kind] || 'due',
      cls: i.category === 'done' ? ' is-done' : plan ? ' is-plan' : i.due_date < today ? ' is-late' : '' });
  };
  const cell = (d) => {
    const iso = toISO(d);
    const list = (days.get(iso) || []).sort((x, y) => order[x.kind] - order[y.kind]);
    const date = noon(iso);
    const number = st.mode === 'week' ? `${DOW[date.getUTCDay()]} ${date.getUTCDate()}` : d === from || date.getUTCDate() === 1 ? monthDay(iso) : date.getUTCDate();
    return `<div class="pm-cal-day${iso === today ? ' is-today' : ''}${(month && iso.slice(0, 7) !== month) || (ahead && iso < today) ? ' is-other' : ''}" data-drop="${iso}">
      <div class="pm-cal-num">${number}</div>${list.slice(0, st.mode === 'week' ? 40 : 4).map(chip).join('')}
      ${st.mode === 'month' && list.length > 4 ? `<button type="button" class="pm-cal-more" data-goto="${iso}">+${list.length - 4} more</button>` : ''}</div>`;
  };
  let body;
  if (st.mode === 'agenda') {
    const dates = [...days.keys()].sort();
    body = dates.length ? `<div class="pm-agenda">${dates.map((iso) => `<section><h3 class="${iso === today ? 'is-today' : ''}">${esc(new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }))}</h3>
      <ul class="pm-mini">${days.get(iso).sort((x, y) => order[x.kind] - order[y.kind]).filter((e) => e.kind !== 'work').map((e) => (e.kind === 'team' ? `<li>${kindTile('milestone', { size: 'sm', name: 'Team date' })} <strong>${esc(e.key.name)}</strong> <span class="muted">Team date${e.key.note ? ` · ${esc(e.key.note)}` : ''}</span></li>`
        : e.kind === 'event'
        ? `<li>${kindTile('event', { size: 'sm' })} <strong>${esc(e.event.title)}</strong> ${project ? '' : spaceLink(b, b.projectById.get(e.event.project_id), { small: true })}${e.event.notes ? ` <span class="muted">${esc(e.event.notes)}</span>` : ''}</li>`
        : `<li>${typeBadge(scope.cfgOf(e.item)?.typeById.get(e.item.type_id))} <a href="${itemHref(e.item.key)}">${esc(e.item.title)}</a>
            <span class="chip">${e.kind === 'start' ? 'Starts' : e.kind === 'ms' ? 'Milestone' : 'Due'}</span> ${statusChip(scope.cfgOf(e.item)?.statusById.get(e.item.status_id))} ${avatar(b, e.item.owner_id)}
            ${e.kind !== 'start' && mayMove(e.item) ? `<button type="button" class="btn btn-sm btn-ghost" data-redate="${esc(e.item.id)}">Change date</button>` : ''}</li>`)).join('')}</ul></section>`).join('')}</div>`
      : `<div class="empty"><p><strong>${quick.includes('late') ? 'Nothing is late.' : 'Nothing in these 60 days.'}</strong></p></div>`;
  } else {
    const weeks = (to - from + 1) / 7;
    body = `<div class="pm-cal is-${st.mode}"><div class="pm-cal-dow">${DOW.map((d) => `<span>${d}</span>`).join('')}</div>
      ${Array.from({ length: weeks }, (_, w) => `<div class="pm-cal-week">${Array.from({ length: 7 }, (_, d) => cell(from + w * 7 + d)).join('')}</div>`).join('')}</div>`;
    // V6: what has no date yet, to drag onto a day (or "Pick a date")
    const shown = st.allUndated ? undated : undated.slice(0, 30);
    if (st.sideOpen && undated.length) body = `<div class="pm-cal-wrap">${body}<section class="pm-cal-side" id="pm-cal-undated" aria-label="No date yet">
      <p class="hint">Drag one onto a day to make it due then.</p>
      <ul class="pm-cal-undated">${shown.map((i) => `<li>${entry(i, { drag: mayMove(i), say: 'no due date' })}
        ${mayMove(i) ? `<button type="button" class="btn btn-sm btn-ghost" data-redate="${esc(i.id)}">Pick a date</button>` : ''}</li>`).join('')}</ul>
      ${undated.length > shown.length ? `<button type="button" class="pm-cal-more" data-all-undated>Show all ${undated.length}</button>` : ''}</section></div>`;
  }
  const title = st.mode === 'month' ? noon(`${month || today.slice(0, 7)}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : st.mode === 'agenda' && quick.includes('late') ? 'Everything late' : `${fmtDate(fromISO)} – ${fmtDate(toISO_)}`;
  const listHref = project ? projectHref(project.key, 'list') : '#/projects/list';
  const lateLine = before?.total ? `<div class="pm-cal-late">${icon('clock', 17)}<strong>${before.total} from before this week ${before.total === 1 ? 'is' : 'are'} still open</strong>
      <span>${before.total === 1 ? 'It' : 'The oldest'} was due ${esc(before.items[0].due_date.slice(0, 4) === today.slice(0, 4) ? monthDay(before.items[0].due_date) : fmtDate(before.items[0].due_date))}</span>
      <a class="btn btn-sm" href="${listHref}?${new URLSearchParams({ before: fromISO, ...(owner ? { owner } : {}) })}">Show ${before.total === 1 ? 'it' : 'them'}</a></div>` : '';
  // a quick button counts everything; say so when some of it is on other days
  const counts = await counting;
  const inDays = (d) => d && d >= fromISO && d <= toISO_;
  const here = new Set([...items.filter((i) => i.category !== 'done' && (inDays(i.due_date) || (st.work && inDays(i.start_date)))), ...(st.sideOpen ? undated : [])].map((i) => i.id)).size;
  const more = quick.length === 1 ? Math.max(0, (counts[quick[0]] || 0) - here) : 0;
  const planIn = scope.projectIds.filter((id) => can(b, id, 'plan'));

  el.innerHTML = `${load.note()}${workBar(b, st.f, { key: 'calendar', types: scope.types, quickHtml: quickBar(scope, quick, counts, side && undated.length ? quickButton('No date yet', { n: undated.length >= 500 ? '500+' : undated.length, on: !!st.sideOpen, attrs: 'data-no-date', title: 'Open items without a due date' }) : ''), last: [st.work && 'scheduled work'],
      look: `<label class="pm-check" title="Also show when items start, and every day between their start and due date"><input type="checkbox" data-work ${st.work ? 'checked' : ''}> Show scheduled work</label>` })}
    ${more ? `<p class="muted small">${more} more ${esc(quickWords(scope, quick))} ${more === 1 ? 'isn\'t' : 'aren\'t'} on these days. <a href="${listHref}">See them all in the List</a></p>` : ''}${planIn.length ? '<button type="button" class="btn btn-sm" data-new-event data-main-also="Event in a Space">New event</button>' : ''}
    ${lateLine}
    ${body}
    <p class="hint">Drag an item to another day to change when it's due (or use Agenda, then "Change date").</p>`;

  // the month and its arrows stand beside the page's name
  scope.head.innerHTML = `<div class="pm-cal-nav"><button type="button" class="btn btn-sm" data-step="-1" aria-label="Earlier">←</button><button type="button" class="btn btn-sm" data-step="0">Today</button><button type="button" class="btn btn-sm" data-step="1" aria-label="Later">→</button>
    <strong class="pm-cal-title">${esc(title)}</strong>
    <span role="tablist" class="pm-seg">${[['month', 'Month'], ['week', 'Week'], ['agenda', 'Agenda']].map(([k, l]) => `<button type="button" role="tab" data-mode="${k}" aria-selected="${st.mode === k}">${l}</button>`).join('')}</span></div>`;
  const again = () => scope.rerender();
  bindQuick(el, scope, quick);
  filterSheet(el.querySelector('.pm-tbar'), { key: 'pm-calendar', done: 'Show the calendar', n: [st.f.owner, st.f.category, st.f.type, st.f.priority, st.f.more].filter(Boolean).length,
    clear: () => el.querySelector('.pm-tbar [data-clear-filters]')?.click() });
  bindFilterBar(el, b, st.f, again, { fields: scope.fields, statuses: scope.statuses, layouts: scope.layouts });
  const redate = async (id, iso) => {
    const i = byId.get(id);
    if (!i || i.due_date === iso) return;
    // keep its length: the start moves with the deadline (an item with no due date yet only gets one)
    const shift = i.due_date ? toDay(iso) - toDay(i.due_date) : 0;
    const patch = { due_date: iso, ...(i.start_date && i.due_date ? { start_date: toISO(toDay(i.start_date) + shift) } : {}) };
    if (await attempt(() => pm.updateItem(id, null, patch), `${i.key} is now due ${fmtDate(iso)}.`)) again();
  };
  el.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('[data-card][draggable="true"]');
    if (c) e.dataTransfer.setData('text/plain', c.dataset.card);
  });
  el.addEventListener('dragover', (e) => e.target.closest?.('[data-drop]') && e.preventDefault());
  el.addEventListener('drop', (e) => {
    const zone = e.target.closest?.('[data-drop]');
    const id = e.dataTransfer.getData('text/plain');
    if (zone && id) (e.preventDefault(), redate(id, zone.dataset.drop));
  });
  el.addEventListener('change', (e) => e.target.matches('[data-work]') && ((st.work = e.target.checked), again()));
  const press = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    if (d.mode) {
      if (d.mode === 'month' && st.mode !== 'month') {   // the same days, if they are further away
        const first = sunday(today);
        st.month = toDay(st.at) >= first && toDay(st.at) < first + WEEKS * 7 ? '' : st.at.slice(0, 7);
      } else if (st.mode === 'month') st.at = st.month && st.month !== today.slice(0, 7) ? `${st.month}-01` : today;
      st.mode = d.mode;
      try {
        localStorage.setItem(MODE, d.mode);
      } catch { /* it just isn't remembered */ }
      again();
    }
    else if (d.goto) ((st.at = d.goto), (st.mode = 'week'), again());
    else if (d.noDate !== undefined) ((st.sideOpen = !st.sideOpen), again());
    else if (d.allUndated !== undefined) ((st.allUndated = true), again());
    else if (d.step !== undefined) {
      const n = Number(d.step);
      if (!n) (st.at = today, st.month = '');
      else if (st.mode === 'month') st.month = st.month ? monthOn(st.month, n) : monthOn(today.slice(0, 7), n < 0 ? 0 : 1);   // back: all of this month
      else st.at = toISO(toDay(st.at) + n * (st.mode === 'week' ? 7 : 60));
      again();
    } else if (d.redate) {
      const i = byId.get(d.redate);
      const res = await formDialog({ title: `Due date of ${esc(i.key)}`, submit: 'Save',
        body: `<p class="muted">${esc(i.title)}</p><div class="field"><label for="rd-date">Due</label><input id="rd-date" name="date" type="date" required value="${esc(i.due_date || '')}"></div>
          ${i.start_date && i.due_date ? '<p class="hint">Its start date moves by the same number of days.</p>' : ''}`,
        onSubmit: (f) => f.elements.date.value });
      if (res) redate(i.id, res);
    } else if (d.newEvent !== undefined || d.event) {
      const ev = events.find((x) => x.id === d.event);
      if (ev && !can(b, ev.project_id, 'plan')) return toast(`${ev.title}${ev.notes ? `: ${ev.notes}` : ''}`);
      const res = await formDialog({ title: ev ? 'Edit event' : 'New event', submit: 'Save',
        body: `${ev || planIn.length === 1 ? '' : `<div class="field">${spaceField(b, planIn.map((id) => b.projectById.get(id)), { id: 'ev-project' })}</div>`}
          <div class="field"><label for="ev-title">What</label><input id="ev-title" name="title" type="text" maxlength="120" required value="${esc(ev?.title || '')}" placeholder="Design review day"></div>
          <div class="form-grid"><div class="field span-2"><label for="ev-start">From</label><input id="ev-start" name="start" type="date" required value="${esc(ev?.starts_on || st.at)}"></div>
            <div class="field span-2"><label for="ev-end">To (optional)</label><input id="ev-end" name="end" type="date" value="${esc(ev?.ends_on || '')}"></div>
            <div class="field span-2"><label for="ev-repeat">Repeats</label><select id="ev-repeat" name="repeat">${[['none', 'No'], ['weekly', 'Every week'], ['biweekly', 'Every two weeks'], ['monthly', 'Every month']].map(([k, l]) => `<option value="${k}" ${ev?.repeat === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
            <div class="field span-2"><label for="ev-until">Until (optional)</label><input id="ev-until" name="until" type="date" value="${esc(ev?.repeat_until || '')}"></div></div>
          <div class="field"><label for="ev-notes">Notes</label><textarea id="ev-notes" name="notes" rows="2">${esc(ev?.notes || '')}</textarea></div>
          ${ev ? '<label class="pm-check"><input type="checkbox" name="delete"> Delete this event</label>' : ''}`,
        onSubmit: (f) => pm.saveEvent(ev?.project_id || f.elements.project?.value || planIn[0], ev?.id || null, f.elements.delete?.checked ? null
          : { title: f.elements.title.value.trim(), starts_on: f.elements.start.value, ends_on: f.elements.end.value, repeat: f.elements.repeat.value, repeat_until: f.elements.until.value, notes: f.elements.notes.value }).then((r) => r ?? true) });
      if (res) again();
    }
  };
  el.addEventListener('click', press);
  scope.head.onclick = press;
}
