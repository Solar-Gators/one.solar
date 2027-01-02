/**
 * Events → All events: every event I can see (leads with "See attendance": all of them; hosts: theirs). Upcoming ones as a
 * calendar: this week, next week, later, with my answer (or the buttons to give it) and who's coming for whoever sees the answers.
 * Past ones as a table, with who came.
 */
import { esc, fmtDate, takeFlash } from '../../ui.js';
import { listBar, bindListBar, rememberedFilters, setListCount } from '../../listBar.js';
import { ev } from '../../events/api.js';
import { auth } from '../../auth.js';
import { phase, whenText } from '../../events/core.js';
import { eventStats, answersOf } from '../../events/stats.js';
import { face } from '../../../../shared/look.js';
import { loadBase, needsDatabase, header, eventHref, phaseChip, personName, remember, newEventAction, seesAll, runs, share, dayKey } from './kit.js';
import { eventRow, eventTile, eventFacts, kindFact, whenChip, ANSWERS, answersBar } from './row.js';
import { appTitle } from '../../../../shared/icons.js';
import { rsvpButtons, bindRsvp, SAID } from './home.js';

const TABS = [['events', 'Events'], ['polls', 'Find a time'], ['schedules', 'Shift schedules']];
const tabsNav = (tab) => `<nav class="page-tabs" aria-label="Show">${TABS.map(([k, l]) => `<a href="#/events/all${k === 'events' ? '' : `?tab=${k}`}" class="${tab === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;

/** Monday to Sunday, on the reader's clock: 0 this week (or begun before it), 1 next week, 2 later. */
function weekOf(e, now) {
  const day = (iso) => Date.parse(`${dayKey(iso)}T00:00:00Z`);
  const monday = day(now) - ((now.getDay() + 6) % 7) * 864e5;
  return Math.min(2, Math.max(0, Math.floor((day(e.starts_at) - monday) / (7 * 864e5))));
}
const WEEKS = ['This week', 'Next week', 'Later'];

export async function renderEventList(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const tab = ctx.params.query?.get('tab') || 'events';
  if (tab === 'polls' || tab === 'schedules') return renderOthers(el, tab);
  const [b, allEvents, invitees, rsvps, attendance] = await Promise.all([loadBase(), ev.events(), ev.invitees(), ev.rsvps(), ev.attendance()]);
  const events = allEvents.filter((e) => (e.kind || 'event') === 'event');
  // each event's own rows, found once: a season has thousands
  const byEvent = (rows) => rows.reduce((m, r) => (m.get(r.event_id)?.push(r) || m.set(r.event_id, [r]), m), new Map());
  const of = { invitees: byEvent(invitees), rsvps: byEvent(rsvps), attendance: byEvent(attendance) };
  const rowsOf = (e) => ({ invitees: of.invitees.get(e.id) || [], rsvps: of.rsvps.get(e.id) || [], attendance: of.attendance.get(e.id) || [] });
  const me = auth.user?.id;
  /** My answer, or Going, Maybe and Can't while it's asked of me: what My schedule asks too. */
  const myPart = (e) => {
    const { invitees: inv, rsvps: said, attendance: came } = rowsOf(e);
    const mine = inv.find((i) => i.user_id === me);
    if (!mine || mine.excused || !e.ask_rsvp || e.cancelled_at || came.some((a) => a.user_id === me) || e.host_id === me || (e.cohosts || []).includes(me)) return '';
    const answer = said.find((r) => r.user_id === me)?.answer;
    return answer ? `<span class="muted ev-said" data-said="${esc(answer)}">${answer === 'yes' ? '✓ ' : ''}${SAID[answer]}</span>` : rsvpButtons(e, null);
  };
  const seesAnswers = (e) => seesAll() || runs(e);   // anyone else has only their own rows, which would read "1 invited"
  const filters = [{ key: 'category', label: 'Category', all: 'Every category', options: b.categories.filter((c) => !c.archived_at).map((c) => [c.id, c.name]) }];
  const values = rememberedFilters('events', filters);
  const state = { when: remember.get('listWhen', 'upcoming'), q: '' };
  const seg = `<div class="pm-seg" role="group" aria-label="When">${[['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'Everything']]
    .map(([k, l]) => `<button type="button" data-when="${k}" class="${state.when === k ? 'is-on' : ''}" aria-pressed="${state.when === k}">${l}</button>`).join('')}</div>`;

  el.innerHTML = `${takeFlash()}${newEventAction()}${header(appTitle('events', 'All events'))}
    ${tabsNav('events')}
    ${listBar({ placeholder: 'Find an event…', filters, values, quick: seg })}
    <div data-list></div>`;

  /** One still to come. The bar is only for whoever sees the answers. */
  const line = (e) => {
    const rows = rowsOf(e), a = answersOf(e, rows.invitees, rows.rsvps);
    const says = !seesAnswers(e) || e.cancelled_at ? '' : e.ask_rsvp && rows.invitees.length
      ? `<div class="ev-row-says">${answersBar(a)}<p>${ANSWERS.map(([k, words]) => `<span${k === 'yes' ? ' class="is-main"' : ''}><b>${a[k].length}</b> ${words}</span>`).join('')}</p></div>`
      : `<div class="ev-row-says"><p><span><b>${rows.invitees.length}</b> invited</span></p></div>`;
    return eventRow({ tile: eventTile(e), title: e.title, href: eventHref(e.id), facts: eventFacts(b, e, { startOnly: true }),
      actions: `${myPart(e)}${whenChip(e)}${says}${e.host_id ? face(personName(b, e.host_id), { size: 'lg' }) : ''}`, attrs: `data-event="${esc(e.id)}"` });
  };
  const calendar = (list, now) => WEEKS.map((words, w) => {
    const those = list.filter((e) => weekOf(e, now) === w);
    return those.length ? `<h2 class="ev-week">${words}</h2><section class="card"><ul class="ev-rows">${those.map(line).join('')}</ul></section>` : '';
  }).join('');
  const table = (list) => `<section class="card"><div class="table-wrap"><table class="table stack-mobile request-cards ev-all" data-fit><thead><tr>
      <th>When</th><th>Event</th><th>Category</th><th>Host</th><th>Came</th></tr></thead><tbody>
      ${list.map((e) => {
        const over = phase(e) === 'over' && seesAnswers(e);
        const s = over ? eventStats({ events: [e], ...rowsOf(e), org: [], divisions: [], subsystems: [] }, e) : null;
        return `<tr data-href="${eventHref(e.id)}"><td data-label="When">${esc(whenText(e, { year: true }))}</td>
          <td data-label="Event" class="cell-primary"><a href="${eventHref(e.id)}">${esc(e.title)}</a> ${phase(e) === 'over' && !e.checkin_open ? '' : phaseChip(e)}${e.location ? `<div class="muted small">${esc(e.location)}</div>` : ''}</td>
          <td data-label="Category">${kindFact(b, e)}</td><td data-label="Host">${esc(e.host_id ? personName(b, e.host_id) : '')}</td>
          <td data-label="Came">${s ? share(s.cameInvited, s.invited, s.turnout) : ''}</td></tr>`;
      }).join('')}</tbody></table></div></section>`;

  const draw = () => {
    const now = new Date();
    const list = events.filter((e) => {
      const p = phase(e, now);
      if (state.when === 'upcoming' && !(p === 'upcoming' || p === 'now' || (p === 'cancelled' && new Date(e.starts_at) > now))) return false;
      if (state.when === 'past' && (p === 'upcoming' || p === 'now' || (p === 'cancelled' && new Date(e.starts_at) > now))) return false;
      if (values.category && e.category_id !== values.category) return false;
      return !state.q || e.title.toLowerCase().includes(state.q);
    });
    setListCount(el, list.length, events.length, 'events');
    list.sort((a, z) => (state.when === 'upcoming' ? (a.starts_at < z.starts_at ? -1 : 1) : (a.starts_at < z.starts_at ? 1 : -1)));
    el.querySelector('[data-list]').innerHTML = !list.length ? `<section class="card"><p class="empty">${state.when === 'upcoming' ? 'Nothing coming up.' : 'No events here.'}</p></section>`
      : state.when === 'upcoming' ? calendar(list, now) : table(list);
    bindRsvp(el.querySelector('[data-list]'), () => null, async () => {
      of.rsvps = byEvent(await ev.rsvps());
      draw();
    });
  };
  el.addEventListener('click', (x) => {
    const w = x.target.closest('[data-when]');
    if (w) {
      state.when = w.dataset.when;
      remember.set('listWhen', state.when);
      el.querySelectorAll('[data-when]').forEach((y) => {
        y.classList.toggle('is-on', y === w);
        y.setAttribute('aria-pressed', String(y === w));
      });
      return draw();
    }
    const row = x.target.closest('tr[data-href]');
    if (row && !x.target.closest('a, button')) location.hash = row.dataset.href;
  });
  el.querySelector('[data-list-q]').addEventListener('input', (x) => ((state.q = x.target.value.trim().toLowerCase()), draw()));
  bindListBar(el, { id: 'events', filters, values, onChange: draw });
  draw();
}

/** Find-a-time polls and shift schedules I can see, newest first. */
async function renderOthers(el, tab) {
  const mayMake = auth.can('events.create');
  const [b, rows] = await Promise.all([loadBase(), tab === 'polls' ? ev.polls() : ev.schedules()]);
  const now = new Date();
  const list = tab === 'polls' ? rows.filter((p) => !p.schedule_id) : rows;
  const pollState = (p) => (p.closed_at || (p.deadline && new Date(p.deadline) <= now) ? ['gray', p.event_id ? 'Decided' : 'Closed'] : ['green', 'Open']);
  const schState = (s) => (s.is_template ? ['purple', 'Template'] : { draft: ['gray', 'Draft'], published: ['green', 'Published'], closed: ['amber', 'Sign-up closed'] }[s.status]);
  const chip = ([t, l]) => `<span class="chip-tone tone-${t}">${esc(l)}</span>`;
  el.innerHTML = `${takeFlash()}${header(appTitle('events', tab === 'polls' ? 'Find a time' : 'Shift schedules'), tab === 'polls' ? 'Polls asking people when they\'re free.' : 'Shifts people sign up for or are given.')}
    ${tabsNav(tab)}
    <section class="card">${list.length ? `<div class="table-wrap"><table class="table stack-mobile request-cards" data-fit><thead><tr><th>${tab === 'polls' ? 'Poll' : 'Schedule'}</th><th>Organizer</th><th>Made</th><th>Status</th></tr></thead><tbody>
      ${list.map((x) => {
        const href = tab === 'polls' ? `#/events/poll/${encodeURIComponent(x.id)}` : `#/events/s/${encodeURIComponent(x.id)}`;
        return `<tr data-href="${href}"><td data-label="${tab === 'polls' ? 'Poll' : 'Schedule'}" class="cell-primary"><a href="${href}">${esc(x.title)}</a></td><td data-label="Organizer">${esc(x.host_id ? personName(b, x.host_id) : '')}</td>
          <td data-label="Made">${esc(fmtDate(x.created_at))}</td><td data-label="Status">${chip(tab === 'polls' ? pollState(x) : schState(x))}</td></tr>`;
      }).join('')}</tbody></table></div>` : `<p class="empty">${tab === 'polls' ? `No polls yet.${mayMake ? ' Make one with + New → Find a time.' : ''}` : `No shift schedules yet.${mayMake ? ' Make one with + New → Shift schedule.' : ''}`}</p>`}</section>`;
  el.addEventListener('click', (x) => {
    const row = x.target.closest('tr[data-href]');
    if (row && !x.target.closest('a, button')) location.hash = row.dataset.href;
  });
}
