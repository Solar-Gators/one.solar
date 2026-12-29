/**
 * "Find a time" polls (075): the slot grid, the heatmap and the best times. Pure: no DOM, no database
 * (tests/eventsModules.test.mjs).
 *
 * A poll's grid is dates × slots in the team's time zone (poll.tz, Eastern): each day runs from day_start to
 * day_end (minutes after midnight) in slot_min steps. A person's answer is one string per date, one character
 * per slot: '0' not free, '1' free, '2' maybe (if needed).
 */

export const TEAM_TZ = 'America/New_York';
export const NOT = '0';
export const FREE = '1';
export const MAYBE = '2';

export const slotCount = (p) => Math.max(0, Math.floor((p.day_end - p.day_start) / p.slot_min));
/** Minutes after midnight of slot i. */
export const slotMinute = (p, i) => p.day_start + i * p.slot_min;

/** "4:00 pm" (or "4 pm" when short) for minutes after midnight. */
export function minuteLabel(m, { short = false } = {}) {
  const h = Math.floor(m / 60) % 24;
  const mm = m % 60;
  const ap = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (m === 1440) return 'midnight';
  if (short && mm === 0) return `${h12} ${ap}`;
  return `${h12}:${String(mm).padStart(2, '0')} ${ap}`;
}
/** "Mon", "Dec 7" for an ISO date (read as a calendar day, not a time). */
export function dayParts(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  return {
    weekday: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  };
}

/** How far a time zone is ahead of UTC at an instant, in minutes. */
export function tzOffset(tz, ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return Math.round((asUtc - ms) / 60000);
}
/** The instant (ms) of a wall-clock time (ISO date + minutes after midnight) in a time zone. Daylight saving included: a
 *  time that comes twice in November is the first one, and one that's skipped in March is an hour later (evx_clock does the same). */
export function zonedToUtc(iso, minutes, tz = TEAM_TZ) {
  const [y, m, d] = iso.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  const before = tzOffset(tz, wall - 864e5);
  const after = tzOffset(tz, wall + 864e5);
  const t = wall - before * 60000;
  if (tzOffset(tz, t) === before) return t;
  const u = wall - after * 60000;
  return tzOffset(tz, u) === after ? u : t;
}
/** ISO date and minutes after midnight, in a time zone, for an instant. */
export function utcToZoned(ms, tz = TEAM_TZ) {
  const shifted = ms + tzOffset(tz, ms) * 60000;
  const d = new Date(shifted);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
const DAY_FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: TEAM_TZ });   // kept: making one for every event is slow
/** The day it is in Florida at a moment, as "2026-12-31" (9 PM on the 31st is already January 1 in the database's own time). */
export const teamDay = (at) => DAY_FORMAT.format(new Date(at));
const plusDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** The same clock time so many days later ("6:30 PM next Wednesday"), as an ISO time. Not n × 24 hours: the clocks may change in between. */
export function daysLater(at, n, tz = TEAM_TZ) {
  const w = utcToZoned(Date.parse(at), tz);
  return new Date(zonedToUtc(plusDays(w.date, n), w.minutes, tz)).toISOString();
}
/** At most this many events made at once (ev_save_repeat, 158, has the same number). */
export const REPEAT_MAX = 26;
/** The same event every week, up to and including the day `until`: [{ day, starts_at, ends_at }], the first one first. */
export function weeklyTimes({ starts_at, ends_at }, until) {
  const out = [];
  for (let i = 0; starts_at && until && out.length < REPEAT_MAX; i++) {
    const at = daysLater(starts_at, 7 * i);
    if (teamDay(at) > until) break;
    out.push({ day: teamDay(at), starts_at: at, ends_at: ends_at ? daysLater(ends_at, 7 * i) : '' });
  }
  return out;
}
/**
 * When a shift is, from a day and two clock times (minutes after midnight; 1440: midnight at its end): { starts_at, ends_at }.
 * An end at or before the start is on the next day. was: the shift being changed. A time that reads the same as before
 * stays the very same moment, even the second 1:30 AM of a November night.
 */
export function shiftTimes(date, start, end, tz = TEAM_TZ, was = null) {
  const moment = (day, minutes, old) => {
    const w = old ? utcToZoned(Date.parse(old), tz) : null;
    return w && w.date === day && w.minutes === minutes ? old : new Date(zonedToUtc(day, minutes, tz)).toISOString();
  };
  const last = end % 1440;
  return { starts_at: moment(date, start, was?.starts_at), ends_at: moment(end > start && end < 1440 ? date : plusDays(date, 1), last, was?.ends_at) };
}
/** This browser's time zone, if it isn't the team's. */
export function otherZone(tz = TEAM_TZ) {
  try {
    const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!mine || mine === tz) return '';
    return tzOffset(mine, Date.now()) === tzOffset(tz, Date.now()) ? '' : mine;
  } catch { return ''; }
}

/** A saved answer brought in line with the poll (missing days filled with '0', other days dropped). */
export function normalizeMarks(p, marks = {}) {
  const n = slotCount(p);
  return Object.fromEntries(p.dates.map((d) => {
    const s = String(marks?.[d] || '');
    return [d, s.length === n ? s : (s + NOT.repeat(n)).slice(0, n)];
  }));
}
export const setSlot = (s, i, v) => s.slice(0, i) + v + s.slice(i + 1);

/** For each date and slot: how many are free, how many maybe. rows: [{ marks }]. */
export function heat(p, rows) {
  const n = slotCount(p);
  const out = {};
  for (const d of p.dates) {
    out[d] = Array.from({ length: n }, () => ({ free: 0, maybe: 0 }));
    for (const r of rows) {
      const s = r.marks?.[d] || '';
      for (let i = 0; i < n; i++) {
        if (s[i] === FREE) out[d][i].free++;
        else if (s[i] === MAYBE) out[d][i].maybe++;
      }
    }
  }
  return out;
}

/** One person over a window of slots: 'yes' (free all of it), 'maybe' (free or maybe), or 'no'. */
export function windowAnswer(marks, date, start, len) {
  const s = marks?.[date] || '';
  let any2 = false;
  for (let i = start; i < start + len; i++) {
    if (s[i] === MAYBE) any2 = true;
    else if (s[i] !== FREE) return 'no';
  }
  return any2 ? 'maybe' : 'yes';
}

/**
 * The best windows of the meeting's length: must-attend people who can't make it first (fewest), then the most
 * free, then the most maybe, then earliest. Windows that overlap a better one on the same day are left out.
 * rows: [{ user_id?, marks }]; required: ids. Returns [{ date, start, len, startMin, endMin, yes, maybe, no, missing }].
 */
export function bestTimes(p, rows, { required = [], limit = 5 } = {}) {
  const n = slotCount(p);
  const len = Math.max(1, Math.ceil((p.length_min || p.slot_min) / p.slot_min));
  const req = new Set(required);
  const all = [];
  for (const d of p.dates) {
    for (let s = 0; s + len <= n; s++) {
      const w = { date: d, start: s, len, startMin: slotMinute(p, s), endMin: slotMinute(p, s + len), yes: [], maybe: [], no: [], missing: [] };
      for (const r of rows) {
        const a = windowAnswer(r.marks, d, s, len);
        w[a].push(r.user_id ?? null);
        if (a === 'no' && r.user_id && req.has(r.user_id)) w.missing.push(r.user_id);
      }
      // A required person who hasn't answered counts as missing too.
      for (const id of req) if (!rows.some((r) => r.user_id === id)) w.missing.push(id);
      all.push(w);
    }
  }
  all.sort((a, z) => a.missing.length - z.missing.length || z.yes.length - a.yes.length || z.maybe.length - a.maybe.length
    || (a.date < z.date ? -1 : a.date > z.date ? 1 : a.start - z.start));
  const picked = [];
  for (const w of all) {
    if (picked.length >= limit) break;
    if (!w.yes.length && !w.maybe.length) continue;
    if (picked.some((x) => x.date === w.date && x.start < w.start + w.len && w.start < x.start + x.len)) continue;
    picked.push(w);
  }
  return picked;
}

/** The dates from a run: every day from a to b (ISO), at most 31. */
export function datesBetween(a, b) {
  const out = [];
  let t = Date.parse(`${a}T00:00:00Z`);
  const end = Date.parse(`${b}T00:00:00Z`);
  while (t <= end && out.length < 31) {
    out.push(new Date(t).toISOString().slice(0, 10));
    t += 864e5;
  }
  return out;
}
/** Given weekdays (0 = Sunday) for the next N weeks from a date. */
export function weekdaysFor(fromIso, days, weeks) {
  const out = [];
  let t = Date.parse(`${fromIso}T00:00:00Z`);
  const end = t + weeks * 7 * 864e5;
  while (t < end && out.length < 31) {
    if (days.includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
    t += 864e5;
  }
  return out;
}
