/**
 * One press on an item: Start, Done, Stuck and Undo, the same on Today (hub/home.js) and after checking in to an event
 * (workingOn.js). The database says what each person may do (pm_easy_moves, 149) and makes the move by the workflow's own rules;
 * a move that needs a comment, an approval or a field asks here first. rpc(name, arguments) resolves with the answer or throws.
 */
import { ask, askText } from '../../shared/ask.js';

const offline = (err) => /failed to fetch|networkerror|load failed|network request failed/i.test(String(err?.message || err || ''));
/** What to tell someone when it wasn't saved. */
export const notSaved = (err) => (offline(err) ? 'Not saved: one.solar couldn\'t be reached. Check your connection and try again.' : err?.message || 'Not saved. Try again.');

/** What can be done with these items: Map(key → { id, key, title, status, category, start, done, edit, process, … }). */
export async function easyMoves(rpc, { ids = null, keys = null }) {
  const rows = await rpc('pm_easy_moves', { p_ids: ids, p_keys: keys });
  return new Map((Array.isArray(rows) ? rows : []).map((m) => [m.key, m]));
}

/**
 * Start ('doing') or finish ('done') an item. Resolves { item } when it moved, { pending: true } when it was sent for approval,
 * { open: true } when they chose to fill in what's missing on the item's page, null when they changed their mind.
 */
export async function press(rpc, m, to) {
  const need = to === 'doing' ? m.start : m.done;
  if (need.fields.length) {
    const go = await ask({ title: `"${need.to}" needs more first`, text: `Fill in ${need.fields.join(', ')} on the item's page, then move it.`, ok: 'Open the item' });
    return go ? { open: true } : null;
  }
  let comment = '';
  if (need.comment) {
    comment = await askText({ title: `${m.title}: ${need.to}`, label: 'Comment', hint: `This Space asks for a comment on this move.${need.approval ? ' Someone also has to approve it.' : ''}`, ok: need.approval ? 'Ask for approval' : 'Move it', multiline: true });
    if (comment === null) return null;
  } else if (need.approval && !(await ask({ title: `Ask for approval to move it to "${need.to}"?`, text: `${m.title} moves when someone approves.`, ok: 'Ask for approval' }))) return null;
  const r = await rpc('pm_quick_move', { p_item: m.id, p_to: to, p: { comment } });
  return r?.pending ? { pending: true } : { item: r };
}

/** Say what an item is waiting on. Resolves with the words, or null. */
export async function stuck(rpc, m) {
  const why = await askText({ title: `${m.title} can't go on`, label: 'What is it waiting on?', placeholder: 'e.g. the connectors, until Friday', value: m.blocked_reason || '', ok: 'Save' });
  if (why === null) return null;
  await rpc('pm_update_item', { p_id: m.id, p_version: null, p: { blocked: true, blocked_reason: why } });
  return why;
}
export const unstick = (rpc, m) => rpc('pm_update_item', { p_id: m.id, p_version: null, p: { blocked: !!m.blocked, blocked_reason: m.blocked_reason || '' } });
export const undoMove = (rpc, m) => rpc('pm_undo_move', { p_item: m.id });
