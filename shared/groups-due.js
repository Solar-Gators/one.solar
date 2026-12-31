/**
 * When the side menu asks again which groups are yours (my-groups.js): at most every 30 minutes for each person and browser, and
 * right after a sign-in or a change to somebody's groups, to a subsystem or to a Space made in this browser. person-lock.js sees
 * every request of every app go by, so no page has to say it changed something.
 *
 *   sawAnswer(address)    the database said yes to this; if it can change your groups, the copy counts as old now
 *   isDue(uid)            is it time to ask?
 *   whenDue(fn)           fn runs after such a change on this page
 */
export const KEY = 'onesolar:groups';
const HALF_HOUR = 30 * 60_000;
const CHANGES = /\/rpc\/(set_person_org|person_save|person_org_fill_from_evals|pm_save_project|org_(add_subsystems|archive_\w+|copy_from_evals|reorder|save_\w+|subsystem_icon))\b|\/token\?(.*&)?grant_type=(password|pkce)\b|\/auth\/v1\/verify\b/;

const fns = [];
export const whenDue = (fn) => fns.push(fn);

export const kept = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const keep = (copy) => { try { localStorage.setItem(KEY, JSON.stringify(copy)); } catch { /* storage blocked: every page asks */ } };

export function isDue(uid) {
  const had = kept(), ago = Date.now() - (had?.at || 0);
  return had?.who !== uid || ago < 0 || ago >= HALF_HOUR;   // (< 0: the computer's clock was set back)
}
export function sawAnswer(address) {
  if (!CHANGES.test(address)) return;
  const had = kept();
  if (had) keep({ ...had, at: 0 });   // still shown until the new answer is here
  fns.forEach((fn) => queueMicrotask(fn));   // apart from the request: a fault in the menu mustn't make a saved change look failed
}
