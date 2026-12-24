/**
 * Inventory → Reports: the date ranges on offer. "This season" follows the team's season, like Finances, not the
 * calendar: from the day it was started (106), or August 1 when that wasn't recorded.
 */
const iso = (d) => d.toISOString().slice(0, 10);

export function PRESETS({ season = '', seasonStarted = '' } = {}, now = new Date()) {
  const y = Number(/^\d{4}(?=-\d{4}$)/.exec(season)?.[0]) || (now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1);
  const start = seasonStarted || `${y}-08-01`;
  return [
    ['Last 30 days', iso(new Date(now - 30 * 864e5)), iso(now)],
    ['This season', start, iso(now)],
    ['Last season', `${y - 1}-08-01`, iso(new Date(Date.parse(start) - 864e5))],
    ['All time', '', ''],
  ];
}
