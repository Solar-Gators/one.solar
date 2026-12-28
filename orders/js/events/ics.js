/**
 * Events → a calendar file (.ics, RFC 5545) and a Google Calendar link, made in the page. Pure: no DOM, no database
 * (tests/eventCalendar.test.mjs).
 *
 * An item is { id, title, starts_at, ends_at, location, updated_at, url, teams, tentative }: only what a calendar needs. An
 * event's notes stay in one.solar, because people's calendars are often shared, and notes get out of date.
 *
 * Times are written as moments (UTC), which every calendar shows in its owner's time zone, so nothing can go wrong when
 * the clocks change. Shifts that repeat are saved in the database one by one, so each is its own entry: no repeat rule.
 */
import { TEAM_TZ, utcToZoned } from './slots.js';

const DAY = 864e5;
const DOMAIN = 'one.ufsolargators.org';   // fixed: the same event keeps the same id wherever the page is opened
const NO_END_MIN = 60;                    // how long an event without an end time is put in for

const compact = (isoDate) => isoDate.replace(/-/g, '');
const nextDay = (isoDate) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
/** 20261124T230000Z */
export const utcStamp = (at) => `${new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;

/** Text as a calendar file wants it: \ ; , and line breaks escaped, other control characters dropped. */
export const escapeText = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
  .replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');

/** A line of at most 75 bytes; what's left goes on the next lines, after a space. Never cuts a character in half. */
export function foldLine(line) {
  const size = (ch) => new TextEncoder().encode(ch).length;
  let out = '';
  let used = 0;
  for (const ch of line) {   // by character, not by half of an emoji
    if (used + size(ch) > 75) {
      out += '\r\n ';
      used = 1;
    }
    out += ch;
    used += size(ch);
  }
  return out;
}

/**
 * When it is, for a calendar: { allDay, start, end }. Whole days (midnight to midnight, or to 11:59 PM, team time) are
 * dates, and the end is the day after the last one, as calendars expect. Anything else is two moments.
 */
export function calendarSpan(e) {
  const start = Date.parse(e.starts_at);
  const given = e.ends_at ? Date.parse(e.ends_at) : NaN;
  if (!(given > start)) return { allDay: false, start: utcStamp(start), end: utcStamp(start + NO_END_MIN * 60000), guessed: true };
  const s = utcToZoned(start, TEAM_TZ);
  const f = utcToZoned(given, TEAM_TZ);
  if (s.minutes === 0 && (f.minutes === 0 || f.minutes === 1439)) {
    return { allDay: true, start: compact(s.date), end: compact(f.minutes === 0 ? f.date : nextDay(f.date)) };
  }
  return { allDay: false, start: utcStamp(start), end: utcStamp(given) };
}

/** What the calendar entry says: where the real one is, and that this is a copy. */
export const calendarNote = (e, { teams = true } = {}) => [
  teams && e.teams ? `Join on Teams: ${e.teams}` : '',
  e.url ? `See it in one.solar: ${e.url}` : '',
  'This is a copy. If the time or place changes in one.solar, this doesn\'t change.',
  calendarSpan(e).guessed ? 'It has no end time in one.solar, so it\'s in for one hour.' : '',
].filter(Boolean).join('\n');

/** The version number calendars compare: seconds since 2026 of the last change, so a later copy wins. */
const sequence = (e) => Math.max(0, Math.floor((Date.parse(e.updated_at || 0) - Date.UTC(2026, 0, 1)) / 1000)) || 0;

function entry(e, now) {
  const at = calendarSpan(e);
  const time = (name, v) => (at.allDay ? `${name};VALUE=DATE:${v}` : `${name}:${v}`);
  return [
    'BEGIN:VEVENT',
    `UID:event-${e.id}@${DOMAIN}`,   // the same every time, so adding it again updates it
    `SEQUENCE:${sequence(e)}`,
    `DTSTAMP:${utcStamp(now)}`,
    time('DTSTART', at.start),
    time('DTEND', at.end),
    `SUMMARY:${escapeText(e.title)}`,
    e.location ? `LOCATION:${escapeText(e.location)}` : '',
    `DESCRIPTION:${escapeText(calendarNote(e))}`,
    e.url ? `URL:${e.url}` : '',
    `STATUS:${e.tentative ? 'TENTATIVE' : 'CONFIRMED'}`,
    'END:VEVENT',
  ].filter(Boolean);
}

/** The whole file, one entry per event or shift. */
export const calendarFile = (items, now = new Date()) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Solar Gators//one.solar//EN',
  'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...items.flatMap((e) => entry(e, now)), 'END:VCALENDAR'].map((l) => `${foldLine(l)}\r\n`).join('');

/** Google Calendar's "new event" page, filled in, without the Teams link: this puts it all in an address. The person saves it there; a second time makes a second copy. */
export function googleLink(e) {
  const at = calendarSpan(e);
  const q = { action: 'TEMPLATE', text: e.title, dates: `${at.start}/${at.end}`, details: calendarNote(e, { teams: false }), ...(e.location ? { location: e.location } : {}) };
  return `https://calendar.google.com/calendar/render?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}
