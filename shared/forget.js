/**
 * What this browser remembers about a person's own use of the site, cleared when they sign out and when somebody else
 * signs in: the next person on a shared computer starts with none of it. (What they were typing: drafts.js.)
 *
 *   maySignOut()     first: asks when purchases on this device aren't sent yet ("I bought something", 172). false: they stay
 *   forgetPerson()   "Sign out" was pressed (sign-out.js calls it). Await it: what's in the browser's database goes too
 *   browserOf(uid)   this person is signed in now (person-lock.js calls it for every app)
 *
 *   dropWiring()     GatorWire's copies of the team's wiring
 *
 * Something new in localStorage that says anything about the team or its work? Add its name here. What stays: how the site
 * looks (theme, side menu, columns), and what a person hasn't saved or made themselves, put away under their own id.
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
  'onesolar:settings-access', 'onesolar:settings-lately',   // command-palette.js, spot.js: what they may change, and did lately
  'onesolar:inv-place', 'onesolar.finances.budgetClosed',
  'pm.recentProjects', 'pm.recentPeople', 'pm.qa.project', 'pm.listClosed',   // the Workbench's own lists of ids
  'sg-evals-last-type', 'sg-evals-last-track', 'sg-evals-self-track', 'sg-evals-self-type', 'sg-evals-asg-type', 'sg-evals-sum-type', 'sg-evals-setup-copy',
  'gatorwire:team', 'gatorwire:open',   // tools/gatorwire/team.js
  'onesolar:logos',     // logos.js: the names and logos they may see; the pictures are LOGO below
];
const BEGIN = ['onesolar:logo:', 'onesolar:list:', 'pm.gantt.', 'ev.'];   // logos.js; filters (listBar.js, Events), the timeline per Space
const THEIRS = /^onesolar:views:|^sg-evals-draft$/;   // views they saved, and a template they haven't: back when they are
const AWAY = 'onesolar:away:';
const PERSON = 'onesolar:person';   // whose lists these are

const clear = (...names) => {
  try {
    for (const n of [...names, ...Object.keys(localStorage).filter((k) => BEGIN.some((b) => k.startsWith(b)))]) localStorage.removeItem(n);
  } catch { /* storage blocked: nothing was kept */ }
};

function putAway() {
  try {
    const who = localStorage.getItem(PERSON), theirs = Object.keys(localStorage).filter((k) => THEIRS.test(k));
    if (who && theirs.length) localStorage.setItem(AWAY + who, JSON.stringify(Object.fromEntries(theirs.map((k) => [k, localStorage.getItem(k)]))));
    if (who) for (const k of theirs) localStorage.removeItem(k);
  } catch { /* no room: it stays where it was */ }
}
function bringBack(uid) {
  try {
    for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(AWAY + uid)) || {})) localStorage.setItem(k, v);
    localStorage.removeItem(AWAY + uid);
  } catch { /* nothing was put away */ }
}

const CARS = 'gatorwire:car:', KEEP_UNSENT_DAYS = 60;
/** Only changes that were never saved stay, under the id of who made them. `but`: the car that's open. */
export function dropWiring(but = '') {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(CARS) || key.endsWith(':draft') || key === but) continue;
      const unsent = localStorage.getItem(`${key}:draft`);
      if (unsent && Date.now() - (JSON.parse(localStorage.getItem(key))?.at || 0) <= KEEP_UNSENT_DAYS * 864e5) continue;
      localStorage.removeItem(key);
      localStorage.removeItem(`${key}:draft`);
    }
  } catch { /* storage blocked: nothing was kept */ }
}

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
  putAway();
  dropWiring();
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
    putAway();
    clear(...LISTS);   // somebody else's, or nobody knows whose
    dropWiring();
    clearBought();
    localStorage.setItem(PERSON, uid);
    bringBack(uid);
  } catch { /* storage blocked */ }
}
