/** The next follow-up: 'week', 'two' (weeks) or 'month' after a day (YYYY-MM-DD). A month after Jan 31 is the last day of February. */
export function followDate(key, from) {
  const d = new Date(`${from}T12:00:00Z`);
  if (key === 'month') {
    const day = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() + 1, 1);
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  } else d.setUTCDate(d.getUTCDate() + (key === 'week' ? 7 : 14));
  return d.toISOString().slice(0, 10);
}
