/**
 * Something new is saved once, however often it has to be sent (migration 145). The page gives each new purchase, comment
 * or note an id the first time it's sent and sends the same id again if no answer came; the database answers the second
 * time with what the first one did. An id belongs to one window or box: a window opened later gets its own, so it can
 * never change what an earlier one saved. A comment box's id is kept with the person's drafts (shared/drafts.js), so it's
 * still there after a reload, and goes once the save is answered.
 *
 *   const r = await saveOnce(id, 'item_comment', { … }, () => the call an older database has);
 *   r.again  it was already saved by an earlier try       r.same  and that try sent exactly this
 */
import { supabase } from './supabase.js';
import { keepDraft, readDraft, dropDraft, draftOwner } from '../../shared/drafts.js';
import { FIRST_TRY_TEXT, isNoAnswer } from './messages.js';

const ids = new Map();   // this page's
const name = (key) => `once:${key}`;
const mine = (key) => `${draftOwner()}:${key}`;

/**
 * The id for what's in the box called `key` (its data-typing name): the one an unanswered try used, or a new one. After a
 * reload the old one counts only if the words came back with it.
 */
function onceId(key) {
  const id = ids.get(mine(key)) || (readDraft(key) && readDraft(name(key))?.value) || crypto.randomUUID();
  ids.set(mine(key), id);
  keepDraft(name(key), id);
  return id;
}
/** Answered, or the box was emptied: what's written next is a new one. */
function onceDone(key) {
  ids.delete(mine(key));
  dropDraft(name(key));
}
/** A page shows its box: without words kept from before it's an empty, new one. */
export const onceOpen = (key) => readDraft(key) || onceDone(key);
globalThis.document?.addEventListener('input', (e) => {
  const key = e.target.dataset?.once || e.target.dataset?.typing;
  if (key && !key.startsWith('~') && !e.target.value.trim()) onceDone(key);
});

const missing = (e) => e?.code === 'PGRST202' || e?.code === '42883';

export async function saveOnce(id, what, p, older) {
  const { data, error } = await supabase.rpc('os_save_once', { p_once: id, p_what: what, p });
  if (missing(error)) return { result: await older(), again: false, same: true };
  if (error) throw Object.assign(new Error(error.message || 'Something went wrong.'), { code: error.code || '', details: [], conflict: error.code === 'OS409', safeToRetry: isNoAnswer(error) });
  return data;
}

/** For a comment or a note: true once it's posted. If an earlier try posted other words, those stay as they are: it says so. */
export async function postOnce(key, what, p, older) {
  const r = await saveOnce(onceId(key), what, p, older);
  onceDone(key);   // if an earlier try posted other words, what's in the box now is a new one
  if (r.same) return true;
  throw Object.assign(new Error(FIRST_TRY_TEXT), { firstTry: true, details: [] });
}
