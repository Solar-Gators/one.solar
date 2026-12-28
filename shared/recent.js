/**
 * one.solar: the records you opened lately, in every app (Today's "Recently visited"). Kept in this browser only
 * (localStorage "onesolar:recent"), newest first, at most 12; opening one again moves it to the top. Signing out clears it
 * (forget.js).
 *
 *   import { noteVisit, recentVisits } from '../shared/recent.js';
 *   noteVisit({ id: 'SG27-104', title: 'Battery spot welder tips', href: 'orders/#/requests/SG27-104', app: 'orders' });
 *
 * href is a path from the site root, like my_inbox's.
 */
import { isLocked } from './person-lock.js';

const KEY = 'onesolar:recent';
const MAX = 12;

export function recentVisits() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((v) => v && typeof v.href === 'string' && typeof v.title === 'string') : [];
  } catch {
    return [];
  }
}

export function noteVisit({ id = '', title = '', href, app = '' }) {
  if (!href || !title || isLocked()) return;
  try {
    const list = recentVisits().filter((v) => v.href !== href);
    localStorage.setItem(KEY, JSON.stringify([{ id: String(id).slice(0, 40), title: String(title).slice(0, 120), href, app, at: Date.now() }, ...list].slice(0, MAX)));
  } catch { /* private window: fine */ }
}
