/**
 * One browser, two people: when someone else signs in in another tab, a page that's still open for the first person is
 * cleared and locked. (The sign-in is shared by every tab, so its next save would count as the second person's.)
 *
 *   pageFor(uid)          the page now shows this person's things (null: nobody's, it was drawn signed out)
 *   stillFor(uid)         may the page go on with this person signed in? If not, it locks itself.
 *   personFetch           the Supabase clients' fetch: never sends the first person's page with the second one's sign-in
 *   signedOutElsewhere(fn)  the page's person signed out in another tab
 *   dropSignIn()          this browser's sign-in goes (sign-out.js), and the other tabs hear it
 *   signingInHere(fn)     a sign-in made on this very page, which then draws itself again for whoever it is
 */
import { SUPABASE_URL } from './config.js';
import { browserOf } from './forget.js';
import { signedOutOnPurpose } from './drafts.js';
import { sawAnswer } from './groups-due.js';

// Where the sign-in is kept: Supabase's own name for it, and the practice copy's (tools/fake-supabase.js).
const KEYS = [`sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`, 'sg-orders-fake-session'];

let person = null;
let locked = false;

/** The person in a sign-in token, or null for anything else (the site's public key). */
export function personIn(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part)).sub || null;
  } catch {
    return null;
  }
}

function personKept(text) {
  try {
    const s = JSON.parse(text);
    return s?.user?.id || personIn(s?.access_token);
  } catch {
    return null;
  }
}

export const isLocked = () => locked;
export function pageFor(uid) {
  person = uid || null;
  if (!locked) browserOf(person);
}
export function stillFor(uid) {
  if (!locked && person && uid && uid !== person) lock();
  return !locked;
}

/** Its helpers too (KEY-user, KEY-code-verifier). */
export function dropSignIn() {
  try { for (const k of Object.keys(localStorage)) if (KEYS.some((key) => k.startsWith(key))) localStorage.removeItem(k); } catch { /* storage blocked: nothing was kept */ }
}

export function signedOutElsewhere(then) {
  globalThis.addEventListener?.('storage', (e) => KEYS.includes(e.key) && !personKept(e.newValue) && person && !locked && then());
}

export async function signingInHere(signIn) {
  const was = person;
  person = null;
  let done = false;
  try {
    const answer = await signIn();
    done = !answer?.error;   // Supabase answers { error } for a wrong password or a used link
    return answer;
  } finally {
    if (!done) person ??= was;
  }
}

export async function personFetch(input, init) {
  const headers = new Headers(init?.headers ?? (typeof input === 'object' ? input.headers : undefined));
  const theirs = personIn((headers.get('Authorization') || '').replace(/^Bearer /i, ''));
  if (theirs && !stillFor(theirs)) throw new Error('Someone else signed in on this browser, so this wasn\'t sent. Reload the page.');
  const answer = await fetch(input, init);
  if (answer.ok) sawAnswer(typeof input === 'object' ? input.url || String(input) : input);   // did it change your groups in the side menu?
  return answer;
}

function lock() {
  locked = true;
  // No "Leave without saving?" from the page underneath: it isn't this person's to save.
  addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), { capture: true });
  // Scripts of the old page that look for something that's gone now aren't faults to report.
  for (const type of ['error', 'unhandledrejection']) addEventListener(type, (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, { capture: true });
  const box = document.createElement('main');
  box.className = 'os-lock';
  box.innerHTML = `<div class="os-lock-card" role="alertdialog" aria-labelledby="os-lock-h" aria-describedby="os-lock-p">
    <h1 id="os-lock-h">Someone else signed in</h1>
    <p id="os-lock-p">This page was open for another person, so it was cleared. Anything they hadn't saved was not saved under the new account.</p>
    <button type="button" class="btn btn-primary">Reload the page</button></div>`;
  box.querySelector('button').onclick = () => location.reload();
  document.documentElement.classList.add('os-locked');   // hides what a script of the old page still adds
  document.title = 'one.solar';
  document.body.replaceChildren(box);
  box.querySelector('button').focus();
}

/** The tab was asleep, or came back with the Back button: did somebody else sign in meanwhile? */
function look() {
  try {
    // (On a developer's computer both can be there; the page uses one of them, and that one holds its person.)
    const kept = KEYS.map((key) => personKept(localStorage.getItem(key))).filter(Boolean);
    if (kept.length && !kept.includes(person)) stillFor(kept[0]);
    return kept.length > 0;
  } catch { return true; /* storage blocked: then there's no shared sign-in either */ }
}

globalThis.addEventListener?.('storage', (e) => KEYS.includes(e.key) && stillFor(personKept(e.newValue)));
// (Back to a page whose person signed out meanwhile: it starts again, as nobody's.)
globalThis.addEventListener?.('pageshow', (e) => e.persisted && !look() && person && signedOutOnPurpose() && location.reload());
globalThis.document?.addEventListener?.('visibilitychange', () => document.visibilityState === 'visible' && look());
