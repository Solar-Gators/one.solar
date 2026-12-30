/**
 * What an event looks like in a list and at the top of its page: its day as a page of a calendar, its name, and the facts (what
 * kind, what time, where) with an icon each. No "Upcoming": only today, tomorrow and the days just after are said, in amber.
 */
import { icon } from '../../../../shared/icons.js';
import { bar, calendarTile, dateChip, dateWords } from '../../../../shared/look.js';
import { esc } from '../../ui.js';
import { phase, whenText } from '../../events/core.js';
import { placeText } from '../../events/teams.js';
import { dayKey, timeText, phaseChip } from './kit.js';

/** A kind of event has a name the team chose; its icon goes by that. */
const ICONS = [[/test|drive|race/i, 'flask'], [/work|build|shop/i, 'wrench'], [/outreach|visit|recruit|tabling|fair/i, 'speaker'], [/hall|meeting|social/i, 'people']];
export const kindIcon = (name) => ICONS.find(([re]) => re.test(name))?.[1] || 'events';

export const fact = (ico, html) => `<span class="ev-fact">${icon(ico, 15)}<span>${html}</span></span>`;
/** "🔧 Workday", or nothing without a kind. */
export function kindFact(b, e) {
  const name = b.categoryById.get(e.category_id)?.name;
  return name ? fact(kindIcon(name), esc(name)) : '';
}
/** "10:00 AM – 2:00 PM": the day is on the tile. */
export const hoursText = (e) => whenText(e).split(' · ').slice(1).join(' · ');
/** The day on the reader's own clock, like the times beside it. */
export const eventTile = (e, size = 'md') => calendarTile(dayKey(e.starts_at), { size });
/** Today, tomorrow and up to three days off, in amber; it's on now, over or cancelled; '' otherwise. */
export function whenChip(e) {
  if (phase(e) !== 'upcoming') return phaseChip(e);
  const day = dayKey(e.starts_at), on = { today: dayKey(new Date()) };
  return `${dateWords(day, on).tone === 'soon' ? dateChip(day, { ...on, what: 'On' }) : ''}${phaseChip(e)}`;
}
/** What someone invited reads at the top of the page: when, where, what kind. */
export const memberFacts = (b, e, place) => `${fact('clock', esc(hoursText(e).replace(' – ', ' to ')))}${place ? fact('place', place) : ''}${e.kind === 'shift' ? fact('people', 'Shift') : kindFact(b, e)}`;
/** startOnly: when it begins, without the end. */
export const eventFacts = (b, e, { place = esc(placeText(e)), startOnly = false } = {}) => `${e.kind === 'shift' ? fact('people', 'Shift') : kindFact(b, e)}${fact('clock', esc(startOnly ? timeText(e.starts_at) : hoursText(e)))}${place ? fact('place', place) : ''}`;

/** The answers in the order they're drawn: [which, in words, how the bar draws it]. */
export const ANSWERS = [['yes', 'going', 'main'], ['maybe', 'maybe', 'soft'], ['no', 'can\'t', 'rest'], ['none', 'no answer', 'wait']];
/** answersOf() as one bar. */
export const answersBar = (a) => bar(ANSWERS.map(([k, name, look]) => ({ n: a[k].length, name, look })), { name: 'Answers' });

/** One line of a list. tile, facts, more (under the facts) and actions (at the end; under it on a phone) are HTML. */
export const eventRow = ({ tile, title, href, facts, more = '', actions = '', cls = '', attrs = '' }) => `<li class="ev-row${cls}"${attrs ? ` ${attrs}` : ''}>
  ${tile}<div class="ev-row-main"><h3><a href="${href}">${esc(title)}</a></h3><p class="ev-row-facts">${facts}</p>${more}</div>${actions ? `<div class="ev-row-do">${actions}</div>` : ''}</li>`;
