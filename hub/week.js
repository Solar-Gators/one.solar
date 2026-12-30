/**
 * "Your week" on Home (hub/home.js): seven squares with a mark for an event and a ring for something of yours that is due, and under
 * them your events of the next two weeks with who is going and the answer. No reading or saving in here.
 *
 *   weekOf(coming, waiting)   coming: my_today().coming (167); waiting: the lines of "Waiting on you" → { days, events, toAnswer }
 *   weekHTML(week, { url })   the card's inside, '' with nothing in two weeks and nothing due: then the card is hidden
 *
 * An event that asks if you're coming is answered here, so home.js leaves its line out of "Waiting on you" (hereToo). The Inbox has it as before.
 */
import { daysTo, face, teamToday } from '../shared/look.js';
import { icon } from '../shared/icons.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const tz = { timeZone: 'America/New_York' };
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The id of the event a line is about, or ''. */
export const eventId = (r) => /\/e\/([^/?]+)/.exec(r.href || '')?.[1] || '';

/** It wants an answer that can be given here: not once it has started, and not while the database is older than 167. */
const asks = (r, now) => r.kind === 'event' && r.asks === true && !r.going && !r.said && new Date(r.starts_at) > now;

export function weekOf(coming = [], waiting = [], { today = teamToday(), now = new Date() } = {}) {
  const events = coming.map((r) => ({ ...r, id: eventId(r), ask: asks(r, now), in: daysTo(r.starts_at, today) }));
  const due = waiting.filter((r) => r.app !== 'events' && r.due && r.did !== 'done').map((r) => daysTo(r.due, today));
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.parse(`${today}T00:00:00Z`) + i * 864e5);
    return { d, today: i === 0, events: events.filter((e) => e.in === i && e.going !== 'no').length, due: due.filter((n) => n === i).length };
  });
  return { days, events, toAnswer: events.filter((e) => e.ask).length };
}
/** A line of "Waiting on you" that is answered in the week instead. */
export const hereToo = (r, week) => r.kind === 'rsvp' && week.events.some((e) => e.ask && e.id && e.id === eventId(r));

/** "Tomorrow 6 PM", "Fri 5 PM". The day of the month stands beside it. */
const when = (e) => {
  const d = new Date(e.starts_at);
  return `${['Today', 'Tomorrow'][e.in] || d.toLocaleDateString('en-US', { weekday: 'short', ...tz })} ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...tz }).replace(':00', '')}`;
};

const FACES = 3;
/** Who is going, as faces: "+2 going", "and you", "+2 and you". Nothing while nobody else is. */
function whoHTML(e) {
  const names = Array.isArray(e.others) ? e.others : [];
  if (!names.length) return '';
  const more = names.length - FACES, mine = e.going === 'yes';
  const said = `${names.slice(0, FACES).join(', ')}${more > 0 ? ` and ${more} more` : ''}${mine ? ' and you' : ''}: going`;
  return `<span class="week-who"><span class="week-faces" role="img" aria-label="${esc(said)}" title="${esc(names.join(', '))}">${names.slice(0, FACES).map((n) => face(n, { alone: false })).join('')}</span><span aria-hidden="true">${
    [more > 0 && `+${more}`, mine ? 'and you' : 'going'].filter(Boolean).join(' ')}</span></span>`;
}
const SAID = { yes: "You're going", maybe: 'Maybe', no: "You can't make it" };
const SHIFT = { yes: 'Your shift', pending: 'Your shift, not confirmed yet', requested: 'Waiting for approval', proposed: 'Offered to you' };
function answerHTML(e) {
  if (e.ask) return `<span class="week-do"><button type="button" class="btn btn-sm" data-coming="yes" aria-label="${esc(`I'm coming: ${e.title}`)}">I'm coming</button><button type="button" class="btn btn-sm" data-coming="no" aria-label="${esc(`Can't: ${e.title}`)}">Can't</button></span>`;
  const words = (e.kind === 'shift' ? SHIFT : SAID)[e.going];
  return words ? `<span class="week-said">${e.going === 'yes' ? icon('check', 15) : ''}${esc(words)}</span>` : '';
}

const square = (x) => `<li class="week-day${x.today ? ' is-today' : ''}"><span class="sr-only">${esc(`${x.d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })}${x.today ? ', today' : ''}: ${
  [x.events && plural(x.events, 'event'), x.due && `${plural(x.due, 'thing')} due`].filter(Boolean).join(', ') || 'nothing'}`)}</span>
  <span aria-hidden="true">${x.today ? 'Today' : esc(x.d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' }))}</span><b aria-hidden="true">${x.d.getUTCDate()}</b><i aria-hidden="true">${
  x.events ? `<span class="week-mark">${icon('events', 11)}</span>` : ''}${x.due ? '<span class="week-ring"></span>' : ''}</i></li>`;

export function weekHTML(week, { url = (h) => h } = {}) {
  const some = (k) => week.days.some((x) => x[k]);
  if (!week.events.length && !some('due')) return '';
  const month = (e, o) => esc(new Date(e.starts_at).toLocaleDateString('en-US', { ...o, ...tz }));
  return `<h2 class="today-card-head">Your week<a class="today-head-link" href="${esc(url('events/'))}">All events</a></h2>
    <ol class="week-days">${week.days.map(square).join('')}</ol>
    ${some('events') || some('due') ? `<p class="week-key" aria-hidden="true">${some('events') ? `<span><span class="week-mark">${icon('events', 11)}</span>Event</span>` : ''}${some('due') ? '<span><span class="week-ring"></span>Something of yours is due</span>' : ''}</p>` : ''}
    ${week.events.length ? `<ul class="week-events">${week.events.map((e) => {
    const more = `${whoHTML(e)}${answerHTML(e)}`;
    return `<li data-event="${esc(e.id)}"><a class="today-row" href="${esc(url(e.href || 'events/'))}">
      <span class="today-date" aria-hidden="true"><span>${month(e, { month: 'short' })}</span><b>${month(e, { day: 'numeric' })}</b></span>
      <span class="today-text" title="${esc([e.title, e.location].filter(Boolean).join(', '))}"><span class="today-title">${esc(e.title)}</span><span class="today-meta">${esc([when(e), e.location, e.kind === 'shift' && e.role].filter(Boolean).join(', '))}</span></span></a>${more ? `<div class="week-more">${more}</div>` : ''}</li>`;
  }).join('')}</ul>` : ''}`;
}
