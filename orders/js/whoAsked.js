/**
 * Whether the person signed out, or somebody else signed in, since a page began reading. A read that fails because of that
 * is nobody's problem: the page is on its way out. (auth.js says who is signed in; softReads() in ui.js asks.)
 */
let person = null;
let turn = 0;   // goes up at every change, so the same person signing out and in again counts too
let askNow = null;
const ANSWER_MS = 3000;

/** auth.js: this person is signed in on this page now (null: nobody). */
export function personIs(uid) {
  if ((uid || null) === person) return;
  person = uid || null;
  turn++;
}
/** auth.js: how to ask for the sign-in itself: the person's id, null for nobody, undefined when it couldn't be checked. */
export const askWith = (fn) => { askNow = fn; };

export const whoAsks = () => ({ person, turn });

/**
 * True only if we know they left. Signing out takes the sign-in away a moment before the page hears of it, so a failure in
 * that moment asks for the sign-in itself. No answer (a dropped connection) isn't signing out: the failure stays visible.
 */
export async function leftSince(asked) {
  if (asked.turn !== turn) return true;
  if (!asked.person || !askNow) return false;
  let timer;
  const now = await Promise.race([Promise.resolve().then(askNow).catch(() => undefined), new Promise((ok) => { timer = setTimeout(ok, ANSWER_MS); })]);
  clearTimeout(timer);
  return asked.turn !== turn || (now !== undefined && now !== asked.person);
}
