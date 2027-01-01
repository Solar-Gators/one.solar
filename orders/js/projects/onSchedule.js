/**
 * Dashboards → "On schedule?": one answer for the car and one for each Space, from the open milestones.
 *   Behind   a milestone's date has passed and it isn't reached
 *   At risk  the next milestone is within three weeks and work in that Space is overdue or blocked, or the people who
 *            run it posted "At risk" or "Off track", and that update isn't missing yet (limits.js)
 *   On track otherwise. A Space with no milestones can't be judged, and says so.
 */
import { limit } from '../../../shared/limits.js';

const SOON_DAYS = 21;
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
export const ANSWER = { behind: ['Behind', 'red'], risk: ['At risk', 'amber'], none: ['No milestones', 'gray'], ok: ['On track', 'green'] };
const ORDER = Object.keys(ANSWER);

/** rows: [{ space, items (open), milestones (open), update }] → { answer, late: [{ m, space, days }], rows: [...with answer, why, next, late] } */
export function onSchedule(rows, today, health = {}) {
  const judged = rows.map((r) => {
    const byDate = r.milestones.filter((m) => m.due_date).sort((a, z) => a.due_date.localeCompare(z.due_date));
    const late = byDate.filter((m) => m.due_date < today).map((m) => ({ m, space: r.space, days: days(m.due_date, today) }));
    const next = byDate.find((m) => m.due_date >= today) || null;
    const overdue = r.items.filter((i) => i.due_date && i.due_date < today).length;
    const blocked = r.items.filter((i) => i.blocked).length;
    const posted = r.update && Date.parse(today) - Date.parse(r.update.created_at) < limit('update_missing') * 864e5 && r.update.health !== 'on_track' ? r.update : null;
    let answer = 'ok';
    let why = next ? `Next milestone in ${days(today, next.due_date)} days` : '';
    if (late.length) [answer, why] = ['behind', `${late.length} milestone${late.length === 1 ? '' : 's'} past ${late.length === 1 ? 'its' : 'their'} date, by ${late.length === 1 ? '' : 'up to '}${late[0].days} day${late[0].days === 1 ? '' : 's'}`];
    else if (posted) [answer, why] = ['risk', `Its last update says "${health[posted.health]}"`];
    else if (next && days(today, next.due_date) <= SOON_DAYS && (overdue || blocked)) {
      [answer, why] = ['risk', `Next milestone in ${days(today, next.due_date)} days, with ${[overdue && `${overdue} overdue`, blocked && `${blocked} blocked`].filter(Boolean).join(' and ')}`];
    } else if (!byDate.length) [answer, why] = ['none', 'Add a milestone with a date to see if it\'s on schedule'];
    return { ...r, answer, why, next, late, overdue, blocked };
  }).sort((a, z) => ORDER.indexOf(a.answer) - ORDER.indexOf(z.answer) || (z.late[0]?.days || 0) - (a.late[0]?.days || 0) || a.space.name.localeCompare(z.space.name));
  const has = (k) => judged.some((r) => r.answer === k);
  return { answer: has('behind') ? 'behind' : has('risk') ? 'risk' : has('ok') ? 'ok' : 'none', late: judged.flatMap((r) => r.late).sort((a, z) => z.days - a.days), rows: judged };
}
