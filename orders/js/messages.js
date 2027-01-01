/**
 * Plain-language messages (U-2): what a database or network error means for the person, and which
 * permission (and which roles) a page needs. No page code, so tests can load it in Node.
 */
import { shownMessage } from '../../shared/shown-words.js';

const RAW_PERMISSION = /permission denied for (table|relation|function|schema|sequence)|violates row-level security|row-level security policy/i;
const OFFLINE = /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet_disconnected/i;
// A file of the site itself didn't arrive (Chrome, Firefox, Safari), or doesn't fit the ones already open (an update went live in between).
const CODE = /dynamically imported module|importing a module script failed|does not provide an export named|importing binding name|ambiguous indirect export|doesn't provide an export/i;
const EXPIRED = /jwt expired|invalid jwt|refresh token|session (has )?expired|not authenticated/i;

// No answer came. It may have arrived all the same, so never say it wasn't saved.
export const OFFLINE_TEXT = "one.solar didn't answer. If you were saving something, it may or may not be saved: check your connection, then look before you try again.";
/** The same for a save that can be sent again safely (once.js, a new request): the database never does it twice. */
export const RETRY_TEXT = "one.solar didn't answer, so we can't tell if this was saved. Check your connection and press the button again: it won't be saved twice.";
export const FIRST_TRY_TEXT = "Your first try was saved after all. What's in the box now is different and isn't saved yet: send it too, or clear the box.";
export const PERMISSION_TEXT = "Your role doesn't allow that. If you need to do it, ask an Admin or your Chief Engineer for a role that can.";
export const EXPIRED_TEXT = 'Your sign-in expired, so this wasn\'t saved. Sign in again in another tab, then come back here and save it again.';

export const CODE_TEXT = "Part of this page didn't load. Check your connection, then reload the page.";
export const isCodeError = (err) => CODE.test(String(err?.message ?? ''));
/** The connection went away, before or after the save arrived: there's no way to tell which. */
export const isNoAnswer = (err) => !isCodeError(err) && !err?.code && OFFLINE.test(String(err?.message ?? ''));

/**
 * The message to show for an error. Messages the database wrote for people (our RPCs' "Only an Admin can…",
 * a conflict's "X changed Y at 3:42 PM…") are kept as they are; raw Postgres and network errors are reworded.
 */
export function friendlyMessage(err) {
  const message = shownMessage(typeof err === 'string' ? err : err?.message ?? '').trim()
    .replace(/Admin (?:→|->) Users/g, 'People');   // older database messages name a page that is People now
  const code = err?.code || '';
  if (code === 'OS409') return message; // already says who changed what, and to reload (045)
  if (isCodeError(err)) return CODE_TEXT;
  if (OFFLINE.test(message) || (err?.name === 'TypeError' && /fetch/i.test(message))) return err?.safeToRetry ? RETRY_TEXT : OFFLINE_TEXT;
  if (code === 'PGRST301' || code === 'PGRST303' || EXPIRED.test(message)) return EXPIRED_TEXT;
  if (RAW_PERMISSION.test(message) || (code === '42501' && !message)) return PERMISSION_TEXT;
  return message || 'Something went wrong. Try again, and use Report a problem if it keeps happening.';
}

/** The same for something that was read, not saved: nobody has to wonder whether it was saved. what: 'this page'. */
export function loadMessage(err, what) {
  const said = friendlyMessage(err);
  if ([OFFLINE_TEXT, RETRY_TEXT].includes(said)) return `Couldn't load ${what}. Check your connection.`;
  if (said === EXPIRED_TEXT) return `Your sign-in expired, so one.solar couldn't load ${what}. Sign in again in another tab, then try again.`;
  // the database's own words for a person stay as they are; the ones of its machinery say what they are about first
  return err?.code && !['P0001', '42501', 'P0002'].includes(err.code) && said !== PERMISSION_TEXT ? `Couldn't load ${what}: ${said}` : said;
}

/** '“Approve requests” or “Mark as ordered”' from permission keys. */
export function permissionNames(keys, permissions) {
  const label = (k) => `“${permissions.find((p) => p.key === k)?.label || k}”`;
  const names = [...new Set(keys)].map(label);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0] || '';
}

/** The roles (labels) that hold any of `keys`, Guests and former members never included. */
export function rolesWith(keys, rolePermissions, roles) {
  const holders = new Set(rolePermissions.filter((rp) => keys.includes(rp.permission)).map((rp) => rp.role));
  return roles.filter((r) => holders.has(r.key) && r.key !== 'guest' && r.key !== 'alumni').map((r) => r.label);
}

/** Who can give somebody a role, for "ask …": 'a Chief Engineer or an Admin', from Roles & permissions. */
export function whoGivesRoles(rolePermissions = [], roles = []) {
  const names = rolesWith(['users.manage'], rolePermissions, roles).map((n) => `${/^[aeiou]/i.test(n) ? 'an' : 'a'} ${n}`);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0] || 'an Admin';
}

/** 'This page needs “Approve requests”. People with it: Chief Engineer, Admin.' */
export function needsText(keys, { permissions = [], rolePermissions = [], roles = [] } = {}) {
  const what = permissionNames(keys, permissions);
  const who = rolesWith(keys, rolePermissions, roles);
  return `This page needs ${what}.${who.length ? ` People with it: ${who.join(', ')}.` : ' No role has it right now; an Admin can add it under Admin → Roles & permissions.'}`;
}
