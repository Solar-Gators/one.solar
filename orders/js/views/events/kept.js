/**
 * Events: what someone typed in a form, back after a reload or an expired sign-in (shared/drafts.js keeps it, in this browser tab
 * only). Used by the event, poll and schedule forms.
 */
import { keepDraft, readDraft, dropDraft } from '../../../../shared/drafts.js';
import { releaseGuard } from '../../leaveGuard.js';

/** kind: 'event' | 'poll' | 'schedule' (one draft for each page address). source: what's saved, or null for a new one. */
export function keptForm(kind, source) {
  const key = `${kind}:${location.hash}`;
  const was = source?.updated_at || null;
  const draft = readDraft(key);
  return {
    draft,
    value: draft?.value || null,
    /** The line at the top of the form. */
    note: draft ? `<div class="alert alert-info" role="status" data-draft>What you filled in before is back, not saved yet.${draft.was !== was ? ` Someone changed this ${kind} since, and saving yours replaces that.` : ''}
        <button type="button" class="link-btn" data-draft-drop>Throw it away</button></div>` : '',
    keep: (value) => keepDraft(key, value, was),
    drop: () => dropDraft(key),
    bind: (form, ctx) => form.querySelector('[data-draft-drop]')?.addEventListener('click', () => {
      dropDraft(key);
      releaseGuard();
      ctx.rerender();
    }),
  };
}
