/**
 * Requests that aren't finished, counted the same way wherever they're shown: Today's "Open requests" and the Requests list it
 * opens ("All open"), and the Queue's two lists.
 */
export const FINISHED = ['Received', 'Rejected', 'Cancelled'];

/**
 * Today's numbers, from this season's unfinished requests ([{ status }], what this person may see) and my_today's counts, which are
 * over every season: `earlier` is what's still on its way from the seasons before.
 */
export function openCounts(rows, counts = {}) {
  const n = (...s) => rows.filter((r) => s.includes(r.status)).length;
  return { open: rows.length, toApprove: n('Submitted'), toOrder: n('Approved'), ordered: n('Ordered'),
    earlier: Math.max(0, (counts.open_requests || 0) - n('Submitted', 'Approved', 'Ordered')) };
}

/** "17 from earlier seasons", or '' when there are none: these stay in the Queue, but Finances and Requests show one season. */
export const fromEarlier = (n) => (n > 0 ? n === 1 ? '1 from an earlier season' : `${n} from earlier seasons` : '');

const waitsForDelivery = (r) => r.kind === 'queue' && r.href === 'orders/#/treasurer' && /Awaiting delivery$/.test(r.note || '');
/** Where a line of "Waiting on you" goes: the Queue has two lists on one page, so what waits for delivery opens at that one. */
export const whereTo = (r) => (waitsForDelivery(r) ? `${r.href}?show=delivery` : r.href);
/** Its title or note in the words of the pages: the database says "awaiting delivery", the list is called "On the way". */
export const lineWords = (text) => String(text ?? '').replace(/^(\d+ orders?) awaiting delivery$/, '$1 on the way').replace(/Awaiting delivery$/, 'On the way');
/** The same line's note, saying how many of them are older. ordered: this season's (null: not known). */
export const noteOf = (r, ordered = null) => [lineWords(r.note), waitsForDelivery(r) && ordered !== null ? fromEarlier(r.count - ordered) : ''].filter(Boolean).join(' · ');
