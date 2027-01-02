/**
 * A page that is open for someone is cleared when that person signs out, here or in another tab ("You signed out"), and when
 * someone else signs in in another tab. (The sign-in is shared by every tab, so its next save would count as the second person's.)
 *
 *   pageFor(uid)          the page now shows this person's things (null: nobody's, it was drawn signed out)
 *   stillFor(uid)         may the page go on with this person signed in (none: nobody is)? If not, it locks itself.
 *   personFetch           the Supabase clients' fetch: never sends the first person's page with the second one's sign-in
 *   signedOutElsewhere(fn)  for a public page: what to do instead of "You signed out" when its person signed out in another tab
 *   beforeCleared(fn)     the last moment to keep something. What it returns is said on the screen
 *   leaveNow()            "Sign out" was pressed on this page (sign-out.js). False on a public page: it goes on by itself
 *   dropSignIn()          this browser's sign-in goes (sign-out.js), and the other tabs hear it
 *   signingInHere(fn)     a sign-in made on this very page, which then draws itself again for whoever it is
 */
import { SUPABASE_URL } from './config.js';
import { browserOf } from './forget.js';
import { SIGNED_OUT, signedOutAt } from './drafts.js';
import { sawAnswer } from './groups-due.js';

// Where the sign-in is kept: Supabase's own name for it, and the practice copy's (tools/fake-supabase.js).
const KEYS = [`sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`, 'sg-orders-fake-session'];

const opened = Date.now();
let person = null;
let known = false;    // has the page said yet whose it is?
let since = Date.now();   // since when this page is theirs
let locked = false;
let leaving = false;      // Sign out was pressed here: the server is still being told, in their name
let instead = null;
let write = null;         // the browser's own setItem, once the page is locked
let last = null;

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
  if (uid !== person) since = known ? Date.now() : opened;
  known = true;
  person = uid || null;
  if (!locked && !gone()) browserOf(person);   // (gone: they signed out while this page was loading)
}
export function stillFor(uid) {
  if (!locked && person && uid && uid !== person) lock();
  if (!uid) gone();
  return !locked;
}

/** Its helpers too (KEY-user, KEY-code-verifier). */
export function dropSignIn() {
  try { for (const k of Object.keys(localStorage)) if (KEYS.some((key) => k.startsWith(key))) localStorage.removeItem(k); } catch { /* storage blocked: nothing was kept */ }
}

export const signedOutElsewhere = (then) => { instead = then; };
export const beforeCleared = (fn) => { last = fn; };
export function leaveNow() {
  leaving = true;
  if (!instead && !locked) lock(true);
  return !instead;
}
/** The sign-out itself still has something to write on the locked page. */
export function stillWriting(fn) {
  const proto = write && globalThis.Storage.prototype, off = proto?.setItem;
  if (proto) proto.setItem = write;
  try { return fn(); } finally { if (proto) proto.setItem = off; }
}
const kept = () => KEYS.map((key) => personKept(localStorage.getItem(key))).filter(Boolean);
const onPurpose = () => signedOutAt() >= since;   // otherwise the sign-in just ran out, and what they typed stays on the screen
/** Nobody is signed in any more, because this page's person signed out: clear it. */
function gone() {
  try { if (!locked && !instead && person && onPurpose() && !kept().length) lock(true); } catch { /* storage blocked: there's no shared sign-in */ }
  return locked;
}

export async function signingInHere(signIn) {
  const was = person;
  known = true;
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
  if (theirs && !(leaving && theirs === person) && !stillFor(theirs)) throw new Error('Someone else signed in on this browser, so this wasn\'t sent. Reload the page.');
  const answer = await fetch(input, init);
  if (answer.ok) sawAnswer(typeof input === 'object' ? input.url || String(input) : input);   // did it change your groups in the side menu?
  return answer;
}

/** `out`: they signed out. Otherwise someone else signed in. */
function lock(out = false) {
  locked = true;
  let also = '';
  try { also = (out && last?.()) || ''; } catch { /* then there is nothing to say */ }
  if (out) try { sessionStorage.clear(); } catch { /* storage blocked */ }
  if (globalThis.Storage) {   // what the old page still had planned isn't kept either
    write ??= globalThis.Storage.prototype.setItem;
    globalThis.Storage.prototype.setItem = () => {};
  }
  // No "Leave without saving?" from the page underneath: it isn't this person's to save.
  addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), { capture: true });
  // Scripts of the old page that look for something that's gone now aren't faults to report.
  for (const type of ['error', 'unhandledrejection']) addEventListener(type, (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, { capture: true });
  const box = document.createElement('main');
  box.className = 'os-lock';
  box.innerHTML = out ? `<div class="os-lock-card" role="alertdialog" aria-labelledby="os-lock-h">
    <h1 id="os-lock-h">You signed out</h1><p></p>
    <a class="btn btn-primary">Sign in</a></div>` : `<div class="os-lock-card" role="alertdialog" aria-labelledby="os-lock-h" aria-describedby="os-lock-p">
    <h1 id="os-lock-h">Someone else signed in</h1>
    <p id="os-lock-p">This page was open for another person, so it was cleared. Anything they hadn't saved was not saved under the new account.</p>
    <button type="button" class="btn btn-primary">Reload the page</button></div>`;
  const go = box.querySelector('.btn');
  if (out) {
    // …and back to this page. (signInUrl() in onesolar.js; that file needs a whole page, and this one is in every test.)
    go.href = `${new URL('../sign-in/', import.meta.url).pathname}?next=${encodeURIComponent(location.pathname + location.hash)}`;
    box.querySelector('p').textContent = also;
  } else go.onclick = () => location.reload();
  document.documentElement.classList.add('os-locked');   // hides what a script of the old page still adds, until it's taken out below
  document.title = 'one.solar';
  document.body.replaceChildren(box);
  if (globalThis.MutationObserver) new globalThis.MutationObserver(() => { for (const el of [...document.body.childNodes]) if (el !== box) el.remove(); }).observe(document.body, { childList: true });
  go.focus();
}

/** The tab was asleep, or came back with the Back button: did somebody else sign in meanwhile? */
function look() {
  try {
    // (On a developer's computer both can be there; the page uses one of them, and that one holds its person.)
    const here = kept();
    if (here.length && !here.includes(person)) stillFor(here[0]);
    if (!here.length && person) instead && onPurpose() ? instead() : gone();
  } catch { /* storage blocked: then there's no shared sign-in either */ }
}

globalThis.addEventListener?.('storage', (e) => {
  if (locked) return;
  // "Sign out" was pressed in another tab. Its server may still be slow to answer; this page doesn't wait for that.
  if (e.key === SIGNED_OUT && person && !instead && onPurpose()) lock(true);
  if (!KEYS.includes(e.key)) return;
  const now = personKept(e.newValue);
  if (now) stillFor(now);
  else if (instead) person && instead();
  else gone();
});
globalThis.addEventListener?.('pageshow', (e) => e.persisted && (locked ? location.reload() : look()));   // (locked: they may have signed in again since)
globalThis.document?.addEventListener?.('visibilitychange', () => document.visibilityState === 'visible' && look());
