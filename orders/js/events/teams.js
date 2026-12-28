/**
 * Events → the Teams link of an event or shift (153): which addresses count, when "Join on Teams" is a big button, and
 * the words around it. Pure: no DOM, no database (tests/teamsMeetings.test.mjs).
 *
 * The database checks the address too (evx_is_teams_link): change both together.
 */
import { endOf } from './core.js';

export const TEAMS_SINCE = 153;   // the database update that added it
const EARLY = 15 * 60000;         // the button comes this long before the start

const MEET = /^https:\/\/(teams\.microsoft\.com|teams\.cloud\.microsoft|teams\.live\.com)\/meet\/[a-z0-9]+(\?[a-z0-9%=&._~-]*)?$/i;
const JOIN = /^https:\/\/(teams\.microsoft\.com|teams\.cloud\.microsoft)\/l\/meetup-join\/19(:|%3a)[a-z0-9%@._~-]+\/[0-9]+(\?[a-z0-9%=&:@._~-]*)?$/i;

/** Is this the address of a Teams meeting, on Microsoft's own sites? */
export const isTeamsLink = (s) => typeof s === 'string' && s.length <= 1000 && (MEET.test(s) || JOIN.test(s));

/** The event's link, or '' (none, or one that shouldn't be there). */
export const teamsLinkOf = (e) => (isTeamsLink(e?.teams_link) ? e.teams_link : '');

/** 'button' from 15 minutes before the start until the end, 'link' before that, '' without a link, after it, or when it's cancelled. */
export function joinState(e, now = new Date()) {
  if (!teamsLinkOf(e) || e.cancelled_at || endOf(e) < now) return '';
  return new Date(e.starts_at) - now <= EARLY ? 'button' : 'link';
}

/** Milliseconds until the words or the button change next (the minutes count down), or null when nothing will change. */
export function joinChangesIn(e, now = new Date()) {
  const state = joinState(e, now);
  if (!state) return null;
  const at = +now;
  if (state === 'link') return new Date(e.starts_at) - EARLY - at;
  const left = new Date(e.starts_at) - at;
  return Math.max(1000, left > 0 ? left % 60000 || 60000 : endOf(e) - at + 1000);
}

/** "Starts in 5 minutes", "Happening now". */
export function startsText(e, now = new Date()) {
  const min = Math.ceil((new Date(e.starts_at) - now) / 60000);
  return min <= 0 ? 'Happening now' : `Starts in ${min} minute${min === 1 ? '' : 's'}`;
}

/** The place and Teams, in words: "NEB 100, or on Teams". */
export const placeText = (e) => (!teamsLinkOf(e) || e.cancelled_at ? e.location || '' : e.location ? `${e.location}, or on Teams` : 'On Teams');
