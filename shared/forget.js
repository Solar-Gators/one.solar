/**
 * What this browser remembers about a person's own use of the site, cleared when they sign out and when somebody else
 * signs in: the next person on a shared computer starts with none of it. (What they were typing: drafts.js.)
 *
 *   maySignOut()     first: asks when purchases on this device aren't sent yet ("I bought something", 172). false: they stay
 *   forgetPerson()   "Sign out" was pressed (sign-out.js calls it). Await it: what's in the browser's database goes too
 *   browserOf(uid)   this person is signed in now (person-lock.js calls it for every app)
 *
 * A new list of records someone opened, kept in localStorage? Add its name here.
 */
import { forgetDrafts } from './drafts.js';
import { clearBought } from './bought-store.js';
import { UNSENT, allNotSent } from './trip-open.js';

const LISTS = [
  'onesolar:recent',    // recent.js: Today's "Recently visited"
  'pm.recentItems',     // the Workbench's search box
  'onesolar:apps',      // app-switcher.js: the apps the home screen last showed them
  'onesolar:trips',     // trip-open.js: the competitions that are open
  'onesolar:groups',    // my-groups.js: their own groups in the side menu
  UNSENT,               // trip-open.js: how many purchases aren't sent yet; they are in bought-store.js
  'onesolar-push-shown',    // push.js: "Get a reminder on this phone?" was shown here
  'onesolar-push-wanted',   // push.js: they pressed Turn on before it could be
  'onesolar:logos',     // logos.js: the names and logos they may see; the pictures are LOGO below
];
const LOGO = 'onesolar:logo:';
const PERSON = 'onesolar:person';   // whose lists these are

const clear = (...names) => {
  try {
    for (const n of [...names, ...Object.keys(localStorage).filter((k) => k.startsWith(LOGO))]) localStorage.removeItem(n);
  } catch { /* storage blocked: nothing was kept */ }
};

export async function maySignOut() {
  const n = allNotSent();
  if (!n) return true;
  const { ask } = await import('./ask.js');
  return ask({ title: n === 1 ? 'Sign out? 1 purchase isn\'t sent yet' : `Sign out? ${n} purchases aren't sent yet`,
    text: n === 1 ? 'It\'s only on this device. If you sign out it\'s lost.' : 'They\'re only on this device. If you sign out they\'re lost.', ok: 'Sign out', cancel: 'Stay signed in', stay: true });
}
export function forgetPerson() {
  forgetDrafts();
  const push = notMineAnyMore();
  clear(...LISTS, PERSON);
  return Promise.all([clearBought(), push]);
}
/** Push notifications (189) stop on this browser. push.js is only fetched where they were on. */
const notMineAnyMore = async () => { try { if (localStorage.getItem('onesolar-push')) await (await import('./push.js')).forgetPush(); } catch { /* the device goes by itself once a message can't reach it */ } };
/** May something of this person's still be written down here? Not once they signed out or somebody else is here. */
export const isHere = (uid) => { try { return localStorage.getItem(PERSON) === uid; } catch { return false; } };

export function browserOf(uid) {
  if (!uid) return;
  try {
    if (localStorage.getItem(PERSON) === uid) return;
    clear(...LISTS);   // somebody else's, or nobody knows whose
    clearBought();
    localStorage.setItem(PERSON, uid);
  } catch { /* storage blocked */ }
}
