/**
 * "You have unsaved changes" — for the request form and the Admin editors.
 * A page registers itself with guardLeaving(el, isDirty); the router checks
 * unsaved() and asks askLeave() before switching pages. Closing or reloading the
 * tab asks the browser's own question (browsers allow no other there). The guard
 * ends when the page is replaced. `kept`: everything typed on the page is in shared/drafts.js, so if the sign-in
 * expires the page can go to sign-in without asking; it's back afterwards (main.js).
 */
import { ask } from '../../shared/ask.js';
import { draftsWork } from '../../shared/drafts.js';

let current = null; // { el, isDirty, kept }

const active = () => (current && document.body.contains(current.el) ? current : null);

/** Ask before leaving `el`'s page while isDirty() is true. */
export function guardLeaving(el, isDirty, { kept = false } = {}) {
  current = { el, isDirty, kept };
}

/** Stop asking (e.g. right after saving, before navigating away). */
export function releaseGuard() {
  current = null;
}

/** Is there something on this page that leaving would lose? */
export function unsaved() {
  if (active()?.isDirty()) return true;
  current = null;
  return false;
}

/** Unsaved, but it will still be there after signing in again. */
export const unsavedKept = () => !!active()?.kept && draftsWork();

/** Ask whether to leave without saving. `until` (an AbortSignal) takes the question away. */
export const askLeave = (until) => ask({ title: 'Leave this page without saving?', text: 'You have unsaved changes.', ok: 'Leave without saving', cancel: 'Stay', danger: true, until });

window.addEventListener('beforeunload', (e) => {
  if (active()?.isDirty()) {
    e.preventDefault();
    e.returnValue = '';
  }
});
