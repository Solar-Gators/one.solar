/**
 * What someone is still writing, kept so an expired sign-in (or a reload) doesn't lose it: they sign in again in the
 * same tab and it's back in its box (orders/js/keepTyping.js fills the boxes).
 *
 * Solar Evals keeps its unsaved answers here too (evals/index.html), and once.js the id of a save that wasn't answered.
 *
 * Shared lab computers: it's kept in this browser tab only (sessionStorage: closing the tab clears it), under the
 * person who wrote it, for at most 12 hours. It goes when it's saved or thrown away, when that person signs out
 * themselves (in any tab), and when anyone else signs in. Only the words in the box are kept, never a sign-in.
 * The 3D car's file goes by the same rule (car-file.js).
 */
import { dropCarFile, carFileOf } from './car-file.js';

const PREFIX = 'onesolar:draft:';
export const SIGNED_OUT = 'onesolar:signed-out-at';   // when someone last pressed "Sign out" in this browser (for its other tabs)
const HOURS = 12;

let owner = null;   // whose words these are; stays after their sign-in expires, while the page is still open
let since = 0;
let shownTo = null;   // who the page on screen was drawn for

export const signedOutAt = () => Number(localStorage.getItem(SIGNED_OUT)) || 0;
const names = () => Object.keys(sessionStorage).filter((k) => k.startsWith(PREFIX));
const parse = (name) => {
  try { return JSON.parse(sessionStorage.getItem(name)); } catch { return null; }
};
const nameOf = (key) => `${PREFIX}${owner}:${key}`;

/** Remove other people's, old ones, and any from before the last "Sign out". */
function sweep() {
  try {
    const out = signedOutAt();
    for (const n of names()) {
      const d = parse(n);
      if (!n.startsWith(`${PREFIX}${owner}:`) || !d || d.at <= out || Date.now() - d.at > HOURS * 36e5) sessionStorage.removeItem(n);
    }
  } catch { /* storage blocked: nothing was kept */ }
}

/** Someone is signed in: only their own drafts stay. */
export function draftsFor(uid) {
  owner = uid;
  since = Date.now();
  sweep();
  carFileOf(uid);
}

export const draftOwner = () => owner;
/** The page on screen was drawn for this person. */
export const pageShownTo = (uid) => (shownTo = uid);
/** Is the page on screen still the signed-in person's? Someone else may have signed in since it was drawn. */
export const samePerson = () => shownTo === null || shownTo === owner;

/** Keep `value` under `key`. `was`: what was saved when they started. False if this browser can't keep it, or they're not signed in here any more. */
export function keepDraft(key, value, was = null) {
  if (!owner || !samePerson() || signedOutOnPurpose()) return false;
  try {
    sessionStorage.setItem(nameOf(key), JSON.stringify({ at: Date.now(), page: location.hash, value, was }));
    return true;
  } catch {
    return false;
  }
}

/** { value, was } kept under `key`, or null. */
export function readDraft(key) {
  try {
    sweep();
    return owner ? parse(nameOf(key)) : null;
  } catch {
    return null;
  }
}

export function dropDraft(key) {
  try { sessionStorage.removeItem(nameOf(key)); } catch { /* nothing was kept */ }
}

/** "Leave without saving" on this page. */
export function dropDraftsOf(page) {
  try {
    for (const n of names()) if (parse(n)?.page === page) sessionStorage.removeItem(n);
  } catch { /* nothing was kept */ }
}

/** Can this browser keep drafts at all? */
export function draftsWork() {
  const ok = keepDraft('?', '');
  dropDraft('?');
  return ok;
}

/** Someone pressed "Sign out": forget everything here, and tell this browser's other tabs. */
export function forgetDrafts() {
  try { localStorage.setItem(SIGNED_OUT, String(Date.now())); } catch { /* storage blocked */ }
  sweep();
  dropCarFile();
}

/** Did someone press "Sign out" (here or in another tab)? If not, the sign-in just ended by itself. */
export function signedOutOnPurpose() {
  try { return signedOutAt() >= since; } catch { return false; }
}

globalThis.addEventListener?.('storage', (e) => e.key === SIGNED_OUT && sweep());
