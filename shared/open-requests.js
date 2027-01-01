/** Requests that aren't finished: how far one is (Today and the Inbox), and which of the Queue's two lists a line opens. */
export const FINISHED = ['Received', 'Rejected', 'Cancelled'];

/** "17 from earlier seasons", or '' when there are none: these stay in the Queue, but Finances and Requests show one season. */
export const fromEarlier = (n) => (n > 0 ? n === 1 ? '1 from an earlier season' : `${n} from earlier seasons` : '');

const waitsForDelivery = (r) => r.kind === 'queue' && r.href === 'orders/#/treasurer' && /Awaiting delivery$/.test(r.note || '');
/** Where a line of "Waiting on you" goes: the Queue has two lists on one page, so what waits for delivery opens at that one. */
export const whereTo = (r) => (waitsForDelivery(r) ? `${r.href}?show=delivery` : r.href);
/** Its title or note in the words of the pages: the database says "awaiting delivery", the list is called "On the way". */
export const lineWords = (text) => String(text ?? '').replace(/^(\d+ orders?) awaiting delivery$/, '$1 on the way').replace(/Awaiting delivery$/, 'On the way');
/**
 * The Treasurer's count: approved requests, { buy: not bought yet, sent: with the department already }, from every season. Sent is what their
 * line in Finances says: at "Request sent" or a step after it. Who may not see Finances gets all of them as to buy.
 */
export async function toBuy(db) {
  const read = async (query) => { const { data, error } = await query; if (error) throw error; return data || []; };
  const [approved, saved] = await Promise.all([read(db.from('requests').select('id').eq('status', 'Approved')), read(db.from('app_settings').select('value').eq('key', 'ledger'))]);
  if (!approved.length) return { buy: 0, sent: 0 };
  const lines = await read(db.from('finance_purchases').select('request_id, dept_status').in('dept_status', sentSteps(saved[0]?.value)));
  const sent = new Set(lines.map((l) => l.request_id));
  const n = approved.filter((r) => sent.has(r.id)).length;
  return { buy: approved.length - n, sent: n };
}
/** The steps after "To submit" that aren't bought yet, with the Treasurer's own ones (settings "ledger": orders/js/ledger.js). */
export function sentSteps(ledger) {
  const steps = (Array.isArray(ledger?.steps) ? ledger.steps : []).filter((s) => ['sent', 'dept_approved'].includes(s.key) || (s.counts === 'pipeline' && s.key !== 'to_submit')).map((s) => s.key);
  return [...new Set([...steps.slice(Math.max(steps.indexOf('sent'), 0)), 'sent', 'dept_approved'])];
}
/** "6 requests to order, 1 already sent"; what is 0 is left out. */
export const buyWords = ({ buy, sent }) => {
  const of = (n) => `${n} request${n === 1 ? '' : 's'}`;
  return [buy && `${of(buy)} to order`, sent && `${buy ? sent : of(sent)} already sent`].filter(Boolean).join(', ');
};
/** The line of my_inbox() with that count. */
export const isToBuy = (r) => r.kind === 'queue' && r.href === 'orders/#/treasurer' && !waitsForDelivery(r);

const named = (name) => String(name || '').trim().split(/\s+/)[0] || '';
/**
 * How far an unfinished request is and who has it now: { done, of, back, text, and one of name, mine, vendor, icon }: done of `of` steps
 * are behind it (sent, approved, ordered, here; one that somebody paid for themself: sent, approved, paid back). r: with its items.
 * standing: requests_waiting()'s answer for it; names: Map(id → name) of who decides, when that is one person; me: my id.
 */
export function requestWay(r, { standing = null, names = new Map(), me = '' } = {}) {
  const of = r.already_paid ? 3 : 4;
  const items = r.request_items || [];
  const mine = r.created_by === me;
  if (r.status === 'Draft') return { done: 0, of, text: 'Not sent yet', icon: 'pencil' };
  if (r.status === 'Changes Requested') return { done: 0, of, back: true, text: mine ? 'Back with you' : `Back with ${named(r.requester) || 'the person who asked'}`, mine, name: mine ? '' : r.requester, icon: 'pencil' };
  if (r.status === 'Submitted') {
    if (standing?.mine) return { done: 1, of, text: 'You decide', mine: true, icon: 'shield' };
    const ids = (standing?.anyone ? standing.can : standing?.missing?.length ? standing.missing : standing?.people) || [];
    const name = ids.length === 1 ? names.get(ids[0]) || '' : '';
    if (name) return { done: 1, of, text: `${named(name)} is approving it`, name };
    const several = standing && !standing.anyone && ids.length > 1;
    return { done: 1, of, text: several ? (r.approval_plan?.needAll ? `${ids.length} people approve it` : `One of ${ids.length} people approves it`) : 'A Chief Engineer approves it', icon: 'shield' };
  }
  if (r.status === 'Approved') return { done: 2, of, text: 'The Treasurer buys it', icon: 'cart' };
  if (r.status === 'Ordered') {
    const here = items.filter((i) => i.arrived_on).length;
    const vendors = [...new Set(items.map((i) => String(i.vendor || '').trim()).filter(Boolean))];
    if (here) return { done: 3, of, text: `${here} of ${items.length} here`, icon: 'orders' };
    return { done: 3, of, text: vendors.length === 1 ? `On the way from ${vendors[0]}` : 'On the way', vendor: vendors.length === 1 ? vendors[0] : '', icon: 'orders' };
  }
  return { done: { Received: r.already_paid ? 2 : 4, Rejected: 1 }[r.status] ?? 2, of, stopped: ['Rejected', 'Cancelled'].includes(r.status), text: r.status, icon: r.status === 'Received' ? 'check' : 'stop' };
}

