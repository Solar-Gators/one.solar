/**
 * "Sign out", for every app. Within about 3 seconds this browser is signed out, whatever the sign-in server does.
 *
 *   await signOut(sb)   sb: the Supabase client. Ask maySignOut() (forget.js) first. The page says "You signed out" at once
 *                       (person-lock.js); a public page goes on by itself. { quiet: true }: the page says something else
 *
 * Supabase's own sign-out keeps the person signed in when its server is down or doesn't answer. Here the server is told, but
 * the sign-in goes from this browser either way; nobody can use it from here any more. Only for a person who asked: a request
 * that fails never signs anyone out.
 */
import { forgetPerson } from './forget.js';
import { dropSignIn, leaveNow, pageFor, stillWriting } from './person-lock.js';

const TELL_MS = 2000, CLIENT_MS = 500;
const inTime = (p, ms) => Promise.race([p, new Promise((ok) => setTimeout(ok, ms))]);

export async function signOut(sb, { quiet = false } = {}) {
  // Once more: a page opened meanwhile still found the sign-in, and put things back. It hears now that they signed out.
  const gone = () => { dropSignIn(); return stillWriting(forgetPerson); };
  globalThis.addEventListener?.('pagehide', gone);   // the tab is closed while the server is being told
  const forgotten = forgetPerson();   // first: the other tabs read there that it's on purpose
  const cleared = !quiet && leaveNow();
  if (quiet) pageFor(null);
  // (On every device, as before: "global" is also what Supabase's own sign-out does.)
  const told = sb.auth.getSession().then(({ data }) => data?.session && sb.auth.admin?.signOut(data.session.access_token, 'global'));
  await inTime(Promise.allSettled([forgotten, told]), TELL_MS);
  gone();
  // Supabase's client hears it too, and tells the page and the other tabs. Nothing is asked of the server any more.
  const heard = await inTime(sb.auth.signOut({ scope: 'local' }).then(() => true, () => false), CLIENT_MS);
  globalThis.removeEventListener?.('pagehide', gone);
  if (heard || cleared) return;
  // The client is still waiting for the server: the page starts again, signed out.
  history.replaceState(null, '', location.pathname);
  location.reload();
  await new Promise(() => {});
}
