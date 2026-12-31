/**
 * Stop watching one or several Workbench items, and Undo. Watching is each person's own: this only ever changes what the person
 * themself watches, one item at a time through pm_watch (the same call as Watch on the item). No page here: tests/stopWatching.test.mjs.
 *   part(ids): what I am on these items now: { watch: Set of ids, help: Set of ids } (help: I'm a collaborator)
 *   set(id, on): pm_watch
 */
const AT_ONCE = 5;
const list = (failed, keyOf) => `${failed.slice(0, 3).map((f) => `${keyOf(f.id)} (${f.error})`).join('; ')}${failed.length > 3 ? '…' : ''}`;
const count = (n) => `${n} item${n === 1 ? '' : 's'}`;

/** Every id, a few at a time; one that fails doesn't stop the rest. */
async function each(ids, on, { set, words }) {
  const done = new Set(), failed = [], left = [...ids];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let id = left.shift(); id; id = left.shift()) await set(id, on).then(() => done.add(id), (err) => failed.push({ id, error: words(err), lost: !err?.code }));
  }));
  return { done, failed };
}
/** A lost connection can lose the answer to something that did happen: look again before calling it a failure. */
async function look(result, on, part) {
  const lost = result.failed.filter((f) => f.lost).map((f) => f.id);
  const now = lost.length ? await part(lost).catch(() => null) : null;
  if (now) for (const id of lost) if (now.watch.has(id) === on) result.done.add(id);
  return { done: result.done, failed: result.failed.filter((f) => !result.done.has(f.id)) };
}

/**
 * Stops watching those of `items` I watch right now (the page may be old). → { stopped: [item], failed: [{ id, error }], not: how many weren't
 * watched, theirs: how many of the stopped ones I still get messages about, because I own them or help with them }
 */
export async function stopWatching(items, { me, part, set, words = (e) => e.message }) {
  const mine = await part(items.map((i) => i.id));
  const watched = items.filter((i) => mine.watch.has(i.id));
  const { done, failed } = await look(await each(watched.map((i) => i.id), false, { set, words }), false, part);
  const stopped = watched.filter((i) => done.has(i.id));
  return { stopped, failed, not: items.length - watched.length, theirs: stopped.filter((i) => i.owner_id === me || mine.help.has(i.id)).length };
}
/** Undo: watch the ones that were stopped again, and no others. */
export async function watchAgain(items, { part, set, words = (e) => e.message }) {
  const { done, failed } = await look(await each(items.map((i) => i.id), true, { set, words }), true, part);
  return { again: items.filter((i) => done.has(i.id)), failed };
}

/** What the notice says: never more than what happened. */
export function saysStopped({ stopped, failed, not, theirs }, items) {
  const n = stopped.length, keyOf = (id) => items.find((i) => i.id === id)?.key || 'an item';
  return [n === 1 ? `You stopped watching "${stopped[0].title}".` : n ? `You stopped watching ${count(n)}.` : failed.length ? '' : `You weren't watching ${items.length === 1 ? 'it' : 'any of them'} any more.`,
    theirs && (n === 1 ? 'You still get messages about it, because you own it or help with it.' : `You still get messages about ${theirs === n ? 'them' : `${theirs} of them`}, because you own or help with ${theirs === 1 ? 'it' : 'them'}.`),
    n > 0 && not > 0 && `${not === 1 ? '1 other wasn\'t' : `${not} others weren't`} watched.`,
    failed.length && `${count(failed.length)} couldn't be changed: ${list(failed, keyOf)}.`].filter(Boolean).join(' ');
}
export function saysAgain({ again, failed }, items) {
  const n = again.length, keyOf = (id) => items.find((i) => i.id === id)?.key || 'an item';
  return [n === 1 ? `You're watching "${again[0].title}" again.` : n ? `You're watching ${count(n)} again.` : '',
    failed.length && `Couldn't watch ${count(failed.length)} again: ${list(failed, keyOf)}.`].filter(Boolean).join(' ');
}
