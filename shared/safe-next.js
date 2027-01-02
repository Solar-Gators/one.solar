/**
 * Is `next` (from the sign-in page's ?next=) safe to go to after signing in? Only a path on this site ("/sgaa/"),
 * optionally with an app page after "#" ("/sgaa/#/contact?need=…&to=…"). Never another site ("//evil.example",
 * "https://…"). Its own file so tests can load it without a browser (tests/sgaaLib.test.mjs).
 */
export const isSafeNext = (next) => /^\/(?!\/)[\w.~/-]*(#\/?[\w.~/?=&%-]*)?$/.test(String(next || ''));

/** What the sign-in page says about where you go afterwards: '' when nobody sent you. home: Today's address; both from the site's root. */
export function afterSignIn(next, home) {
  const page = (a) => String(a).replace(/[?#].*$/, '').replace(/index\.html$/, '');
  return !next ? '' : page(next) === page(home) ? "You'll go to Today after signing in" : "You'll go back to where you were";
}
