/**
 * Team dates (201) without the page: what the kinds are called, which rows a quick button shows, the months they are listed in, and the first
 * list to start from. views/events/dates.js draws them; tests/eventsModules.test.mjs tests this.
 */
import { daysTo } from '../../../shared/look.js';

/** The Workbench's kinds of dates; the last two are only made there. */
export const KINDS = { deadline: 'Deadline', review: 'Design review', competition: 'Competition', milestone: 'Milestone', break: 'Break', season: 'Season start' };
export const OWN_KINDS = ['deadline', 'review', 'competition', 'milestone'];

const open = (d) => !d.done_on;
/** The quick buttons: [key, words, which dates]. */
export const QUICK = [['mine', 'Mine', (d) => d.mine && open(d)], ['nobody', 'Nobody has it', (d) => !d.people.length && open(d)], ['no-day', 'No day yet', (d) => !d.day && open(d)], ['done', 'Done', (d) => !open(d)]];

const month = (day) => new Date(`${day.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
/** [[“November 2026”, rows], …], the ones without a day last. workbench: its team dates, only in the whole list. */
export function byMonth({ dates, workbench = [] }, show = '') {
  const pick = QUICK.find(([k]) => k === show)?.[2] || open;
  const rows = [...dates.filter(pick), ...(show ? [] : workbench.map((w) => ({ ...w, workbench: true })))]
    .sort((a, b) => (a.day || '9').localeCompare(b.day || '9') || a.name.localeCompare(b.name));
  const out = new Map();
  for (const r of rows) {
    const key = r.day ? month(r.day) : 'No day yet';
    out.set(key, [...(out.get(key) || []), r]);
  }
  return [...out];
}

/** What is said at the end of a row: done, late, or near enough to be in the Inbox. null: nothing. */
export function near(d, today) {
  if (d.done_on) return 'done';
  const n = daysTo(d.day, today);
  return n === null || d.workbench ? null : n < 0 ? 'late' : n <= d.remind_days ? 'soon' : null;
}

/** What most years have. The first day of that month, the next time it comes round; the role when the team has it. */
const FIRST = [['Elections', 3, ['eboard']], ['Team photo', 4, ['coordinator', 'eboard']]];
export function firstList(roles, today) {
  const [y, m] = today.split('-').map(Number);
  return FIRST.map(([name, at, who]) => ({ name, role: who.find((k) => roles.some((r) => r.key === k)) || roles[0]?.key || '', day: `${at <= m ? y + 1 : y}-${String(at).padStart(2, '0')}-01` })).sort((a, b) => a.day.localeCompare(b.day));
}
