/**
 * Did this page open from an email link (a new password, confirm your email)? Those belong on the sign-in page, which
 * reads them and says so when one has expired (orders/js/emailLink.js). Supabase sends people to the home screen when it
 * doesn't know the page a link asks for, so the home screen passes them on.
 */
export function fromEmailLink({ search, hash }) {
  const query = new URLSearchParams(search), after = new URLSearchParams(hash.replace(/^#\/?/, ''));   // some errors come back as #error=…
  return ['code', 'token_hash', 'error', 'error_description'].some((k) => query.has(k)) || ['error', 'error_description'].some((k) => after.has(k));
}
