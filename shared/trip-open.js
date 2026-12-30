/**
 * Is a competition on? While the Treasurer has a trip open (172), "I bought something" is in + Create and, during the trip, on
 * Home. The answer is kept in this browser for ten minutes, so pages don't each ask for it.
 *
 *   keepTrips(ask)     the open trips, from here or from ask() → [{ id, name, starts_on, ends_on, kinds }]
 *   forgetTrips()      the Treasurer changed one: ask again
 *   notSent()          how many purchases are only on this device so far (tripOutbox.js)
 */
const KEY = 'onesolar:trips';
export const UNSENT = 'onesolar:bought-unsent';
const LASTS = 10 * 60 * 1000;

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { value ? localStorage.setItem(key, JSON.stringify(value)) : localStorage.removeItem(key); } catch { /* storage blocked: every page asks */ } };

/** What the last page knew: for showing it at once. */
export const tripsNow = () => read(KEY)?.list || [];
let asking = null;   // the frame and the page may both want to know
export async function keepTrips(ask, { fresh = false } = {}) {
  const had = read(KEY);
  if (!fresh && had && Date.now() - had.at < LASTS && had.at <= Date.now()) return had.list;
  try {
    const list = (await (asking ||= Promise.resolve(ask()).finally(() => { asking = null; }))) || [];
    write(KEY, { at: Date.now(), list });
    return list;
  } catch {
    return had?.list || [];
  }
}
export const forgetTrips = () => write(KEY, null);

/** A trip that's on today, and for three days after: that's when people still find a receipt in their pocket. */
export const onNow = (list, today) => list.find((t) => t.starts_on <= today && new Date(Date.parse(`${t.ends_on}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10) >= today) || null;

export const notSent = (uid) => (uid && read(UNSENT)?.[uid]) || 0;
/** Of whoever uses this browser: forget.js keeps no others. */
export const allNotSent = () => Object.values(read(UNSENT) || {}).reduce((t, n) => t + (Number(n) || 0), 0);
export const sayNotSent = (uid, n) => write(UNSENT, { ...read(UNSENT), [uid]: n || undefined });
