/**
 * An item's checklist, changed one step at a time (tick this one, add this one), without waiting for the answer. No page and no
 * database in here (item.js draws, api.js calls); tested by tests/checklistSaver.test.mjs.
 *
 * What the page shows is the list the database last sent (`base`) with the changes that aren't saved yet on top (`queue`).
 * Changes are sent one after the other, in the order they were made, so answers can't arrive in the wrong order. There is one
 * saver per item (checklistOf), so changes still on their way survive the page being drawn again or left.
 */
import { newId } from './core.js';

const RETRY_MS = 5000;
/** The answer never came (no connection): the change may still be saved later. Anything else is a refusal. */
const unreachable = (err) => /failed to fetch|networkerror|load failed|network request failed/i.test(String(err?.message || err || ''));

/** The list with one change made to it. */
export function applyStep(list, c) {
  if (c.kind === 'add') return list.some((s) => s.id === c.id) ? list : [...list, { id: c.id, text: c.text, done: false }];
  if (c.kind === 'tick') return list.map((s) => (s.id === c.id ? { ...s, done: c.done } : s));
  return list.filter((s) => s.id !== c.id);
}

/**
 * send(change) → the whole list after it. What it tells people: refused(err, change), waiting() (no connection, still trying)
 * and gone(change) (ticked a step somebody else removed).
 */
export function checklistSaver(send, { refused, waiting, gone, wait = (fn) => setTimeout(fn, RETRY_MS) } = {}) {
  const queue = [];
  const pages = new Set();
  let base = [];
  let sending = false;
  let saves = 0;
  let told = false;   // that there's no connection: once, until something is saved again
  const saver = {
    steps: () => queue.reduce(applyStep, base),
    unsaved: () => queue.length > 0,
    /** Before reading the item from the database: what take() needs to know whether that reading is older than a save. */
    mark: () => saves,
    take(list, mark) { if (mark === saves) base = list; },
    /** draw() after every change, until it returns false (its page is gone). */
    watch: (draw) => pages.add(draw),
    add: (text) => change({ kind: 'add', id: newId(), text }),
    tick: (id, done) => change({ kind: 'tick', id, done }),
    remove: (id) => change({ kind: 'remove', id }),
  };
  const draw = () => pages.forEach((page) => page() === false && pages.delete(page));
  function change(c) {
    queue.push(c);
    draw();
    return work();
  }
  async function work() {
    if (sending) return;
    sending = true;
    try { await sendAll(); } finally { sending = false; }
  }
  async function sendAll() {
    while (queue.length) {
      const c = queue[0];
      try {
        const now = await send(c);
        queue.shift();
        saves++;
        told = false;
        base = now;
        if (c.kind === 'tick' && !now.some((s) => s.id === c.id)) gone?.(c);
      } catch (err) {
        if (unreachable(err)) {   // keep it, and everything after it, and try again
          if (!told) waiting?.();
          told = true;
          wait(() => work());
          return;
        }
        queue.shift();
        // what was done to a step that couldn't be added goes with it
        if (c.kind === 'add') for (let i = queue.length - 1; i >= 0; i--) if (queue[i].id === c.id) queue.splice(i, 1);
        refused?.(err, c);
      }
      draw();
    }
  }
  return saver;
}

const savers = new Map();
/** The saver of this item, the same one each time its page is drawn. */
export function checklistOf(itemId, make) {
  if (!savers.has(itemId)) savers.set(itemId, make());
  return savers.get(itemId);
}
/** Is any checklist still being saved? (asked before the tab closes) */
export const checklistsUnsaved = () => [...savers.values()].some((s) => s.unsaved());
