/**
 * One item's last 30 days (its page): how many there were each day, who used how much, and when it is down to the amount to
 * keep. Pure functions, tested in Node (tests/inventoryPace.test.mjs).
 */
const DAY = 864e5;
export const PACE_DAYS = 30;
export const dayBefore = (today, n = PACE_DAYS) => new Date(Date.parse(`${today}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);
const ago = (day, today) => Math.round((Date.parse(today) - Date.parse(day)) / DAY);
const tidy = (n) => Math.round(n * 1e4) / 1e4;
const USED = ['consume', 'return', 'direct_use'];

/**
 * have: how many can be taken now · keep: the amount to keep (null: none) · moves: its movements since dayBefore(today) · made: the
 * day it was added (or its first movement here, when that's earlier). Gives { points: [{ day, n }] from the first of the 30 days to today, moved (did it change at all), used, by:
 * [{ name, division, n }] most first, to and days: "down to `to` in `days` days", null with fewer than three uses }.
 */
export function pace({ have, keep = null, moves, today, made = '' }) {
  const recent = moves.filter((m) => ago(m.occurred_on, today) < PACE_DAYS);
  const stock = recent.filter((m) => m.location_id && m.status === 'available');
  const points = [];
  for (let d = PACE_DAYS; d >= 0; d--) {
    const later = stock.reduce((t, m) => t + (ago(m.occurred_on, today) < d ? Number(m.qty) : 0), 0);
    points.push({ day: dayBefore(today, d), n: Math.max(0, tidy(have - later)) });
  }
  const uses = recent.filter((m) => USED.includes(m.kind));
  const groups = new Map();
  for (const m of uses) {
    const name = m.subsystem_name || m.division_name || 'General shop';
    const g = groups.get(name) || { name, division: m.division_id || '', n: 0 };
    g.n = tidy(g.n - Number(m.qty));
    groups.set(name, g);
  }
  const by = [...groups.values()].filter((g) => g.n > 0).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const used = tidy(by.reduce((t, g) => t + g.n, 0));
  const times = uses.reduce((t, m) => t + (m.kind === 'return' ? 0 : m.reversal ? -1 : 1), 0);
  // a part added last week has had less than 30 days to be used in; under two weeks says nothing yet
  const since = made && recent.reduce((d, m) => (m.occurred_on < d ? m.occurred_on : d), made);
  const span = Math.min(PACE_DAYS, since ? ago(since, today) : PACE_DAYS);
  const to = keep > 0 && have > keep ? Number(keep) : 0;
  const days = times >= 3 && used > 0 && have > 0 && span >= 14 ? Math.floor((have - to) / (used / span)) : null;
  return { points, moved: stock.length > 0, used, by, to, days };
}

/** The numbers beside the chart: 0 and two to four round ones, none of them on top of the line at `keep`. */
export function ticks(top, keep = null) {
  if (!(top > 0)) return [0];
  const size = 10 ** Math.floor(Math.log10(top / 3));
  const step = [1, 2, 5, 10].map((k) => k * size).find((s) => top / s <= 4);
  const list = [];
  for (let n = 0; n <= top + 1e-9; n += step) list.push(tidy(n));
  return list.filter((n) => n === 0 || !(keep > 0) || Math.abs(n - keep) > top * 0.09);
}

/** "about 18 days", "about 3 months" */
export const inDays = (n) => (n < 1 ? 'less than a day' : n < 60 ? `about ${n} day${n === 1 ? '' : 's'}` : `about ${Math.round(n / 30)} months`);
