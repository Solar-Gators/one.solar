/**
 * Undo after Approve and Mark as Ordered, for who just did it. The database decides (undo_request_step): only while nobody was told and nothing
 * else happened to the request. How long is a setting (Admin → Notifications); the messages about it wait that long.
 */
import { supabase } from './supabase.js';
import { deliver, unwrap } from './api.js';
import { toast } from '../../shared/toast.js';
import { drawPage } from './tryAgain.js';
import { unsaved } from './leaveGuard.js';

/** How long Undo is offered, in seconds. 0: not at all. */
export function undoSeconds(config) {
  if (Number(config.schemaVersion) < 202) return 0;
  const n = config.notifications?.undoSeconds;
  return n === undefined || !/^\d{1,4}$/.test(String(n)) ? 10 : Math.min(60, Number(n));
}

/** What a yes to this request of their AI approved or ordered, while it can be undone: [{ id, number }]. */
export const undoable = async (id) => unwrap(await supabase.rpc('my_request_undos', { p_ai: id }));

/**
 * Call it right before the change; then give what it returns to setFlash() or toast(). It works out how much time is left when the message shows.
 * done: [{ id, number }], may be filled in later. draw(): the page again.
 */
export function undoOf(done, config, draw) {
  const seconds = undoSeconds(config), from = location.hash;
  const end = Date.now() + (seconds + 3) * 1000;   // the database waits a little longer, so a click in the last moment still counts
  return () => {
    // their messages wait until then: ask the sender again (with the page closed its own clock does it)
    if (seconds && done.length) setTimeout(deliver, (seconds + 6) * 1000);   // from now: several take a while, and the last one waits longest
    const left = Math.min(seconds * 1000, end - Date.now());
    return seconds && done.length && left > 1000 ? { undo: () => undoSteps(done, draw, from), undoFor: left } : {};
  };
}

const AGAIN = { Submitted: 'waits for approval again', Approved: 'is still to be ordered' };
async function undoSteps(done, draw, from) {
  const back = new Map(), failed = [];
  for (const r of done) {
    try {
      const to = unwrap(await supabase.rpc('undo_request_step', { p_id: r.id }));
      back.set(to, [...(back.get(to) || []), r.number]);
    } catch (err) {
      failed.push(done.length > 1 ? `${r.number}: ${err.message}` : err.message);
    }
  }
  // The message stays when they go on to another page: that one is drawn again, unless something typed there would be lost.
  if (document.querySelector('.peek-page')) await draw();   // beside a list: the panel, and the list behind it
  else if (location.hash === from || !unsaved()) await drawPage();
  const words = [...back].map(([to, numbers]) => `${numbers.sort().join(', ')} ${numbers.length > 1 ? AGAIN[to]?.replace('waits', 'wait').replace('is ', 'are ') : AGAIN[to]}.`);
  toast([words.length && `Undone: ${words.join(' ')}`, ...failed].filter(Boolean).join(' '), failed.length ? 'bad' : 'ok');
}
