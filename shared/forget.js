/**
 * What this browser remembers about a person's own use of the site, cleared when they sign out and when somebody else
 * signs in: the next person on a shared computer starts with none of it. (What they were typing: drafts.js.)
 *
 *   forgetPerson()   "Sign out" was pressed
 *   browserOf(uid)   this person is signed in now (person-lock.js calls it for every app)
 *
 * A new list of records someone opened, kept in localStorage? Add its name here.
 */
import { forgetDrafts } from './drafts.js';

const LISTS = [
  'onesolar:recent',    // recent.js: Today's "Recently visited"
  'pm.recentItems',     // the Workbench's search box
  'onesolar:apps',      // app-switcher.js: the apps the home screen last showed them
  'onesolar:trips',     // trip-open.js: the competitions that are open
  'onesolar:logos',     // logos.js: the names and logos they may see; the pictures are LOGO below
];
const LOGO = 'onesolar:logo:';
const PERSON = 'onesolar:person';   // whose lists these are

const clear = (...names) => {
  try {
    for (const n of [...names, ...Object.keys(localStorage).filter((k) => k.startsWith(LOGO))]) localStorage.removeItem(n);
  } catch { /* storage blocked: nothing was kept */ }
};

export function forgetPerson() {
  forgetDrafts();
  clear(...LISTS, PERSON);
}

export function browserOf(uid) {
  if (!uid) return;
  try {
    if (localStorage.getItem(PERSON) === uid) return;
    clear(...LISTS);   // somebody else's, or nobody knows whose
    localStorage.setItem(PERSON, uid);
  } catch { /* storage blocked */ }
}
