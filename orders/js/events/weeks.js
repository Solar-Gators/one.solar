/**
 * The next three weeks on My schedule: which day holds what. No DOM, no database: tested in tests/eventsModules.test.mjs.
 */
import { dayKey, endOf } from './core.js';

const WEEKS = 3;
/** Today and the six days after it: what a phone shows. */
const NEAR = 7;
/** Something that ends in the small hours belongs to the evening it began. */
const NIGHT = 6 * 3600e3;

/** "Jan 11 to 17", "Jan 25 to Feb 1" */
const rangeWords = (a, z) => {
  const month = (d) => d.toLocaleDateString('en-US', { month: 'short' });
  return `${month(a)} ${a.getDate()} to ${month(a) === month(z) ? '' : `${month(z)} `}${z.getDate()}`;
};

/**
 * This week from its Monday, and the two after it. items: [{ e: the event or shift, … }], in the order they are to stand in.
 * Returns [{ label, days: [{ date, key, today, past, near, items }] }], or null when nothing is in it.
 */
export function threeWeeks(items, now = new Date()) {
  const today = dayKey(now);
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const monday = d - ((now.getDay() + 6) % 7);
  // Counted by the calendar, not by 24 hours: a day is 23 or 25 hours long when the clocks change.
  const days = Array.from({ length: WEEKS * 7 }, (_, i) => {
    const date = new Date(y, m, monday + i), key = dayKey(date);
    return { date, key, today: key === today, past: key < today, near: key >= today && key < dayKey(new Date(y, m, d + NEAR)), items: [] };
  });
  for (const item of items) {
    const first = dayKey(item.e.starts_at);
    const late = dayKey(new Date(endOf(item.e) - NIGHT));
    // items are never over: one that is still going on stands on today, not in the days behind you.
    const last = [first, late, first < today ? today : ''].sort().pop();
    for (const day of days) if (!day.past && day.key >= first && day.key <= last) day.items.push(item);
  }
  if (!days.some((x) => x.items.length)) return null;
  return Array.from({ length: WEEKS }, (_, i) => {
    const week = days.slice(i * 7, i * 7 + 7);
    return { label: ['This week', 'Next week'][i] || rangeWords(week[0].date, week[6].date), days: week };
  });
}
