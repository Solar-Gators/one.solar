/** Requests that aren't finished: how far one is (Today and the Inbox), and which of the Queue's two lists a line opens. */
export const FINISHED = ['Received', 'Rejected', 'Cancelled'];

/** "17 from earlier seasons", or '' when there are none: these stay in the Queue, but Finances and Requests show one season. */
export const fromEarlier = (n) => (n > 0 ? n === 1 ? '1 from an earlier season' : `${n} from earlier seasons` : '');

const waitsForDelivery = (r) => r.kind === 'queue' && r.href === 'orders/#/treasurer' && /Awaiting delivery$/.test(r.note || '');
/** Where a line of "Waiting on you" goes: the Queue has two lists on one page, so what waits for delivery opens at that one. */
export const whereTo = (r) => (waitsForDelivery(r) ? `${r.href}?show=delivery` : r.href);
/** Its title or note in the words of the pages: the database says "awaiting delivery", the list is called "On the way". */
export const lineWords = (text) => String(text ?? '').replace(/^(\d+ orders?) awaiting delivery$/, '$1 on the way').replace(/Awaiting delivery$/, 'On the way');
/** The purchasing steps before an order is bought, in the Treasurer's order, with their own ones (settings "ledger": orders/js/ledger.js): [{ key, hidden }]. */
const BEFORE = ['to_submit', 'sent', 'dept_approved'], BOUGHT = ['ordered', 'received', 'paid', 'cancelled'];
function stepsBefore(ledger) {
  const all = (Array.isArray(ledger?.steps) ? ledger.steps : []).filter((s) => BEFORE.includes(s.key) || (!BOUGHT.includes(s.key) && s.counts !== 'spent'));
  return [...all, ...BEFORE.filter((key) => !all.some((s) => s.key === key)).map((key) => ({ key }))];
}
/**
 * What an approved order waits for, by the step it is at: 'ready' (no step is left: place the order), 'to_submit' (not sent yet: also at a step of
 * the Treasurer's own before "Request sent") or 'dept' (the department has it). The Treasurer can go on with the first two. One rule for the
 * Queue's lists, Finances and every number (toBuy).
 */
export function waitsFor(step, ledger) {
  const all = stepsBefore(ledger), place = (key) => all.findIndex((s) => s.key === key);
  const at = place(step) < 0 ? place('to_submit') : place(step);
  if (!all.slice(at + 1).some((s) => !s.hidden)) return 'ready';
  return all[at].key !== 'dept_approved' && (all[at].key === 'to_submit' || at < place('sent')) ? 'to_submit' : 'dept';
}
/**
 * The Treasurer's count: { buy: what they can do now, sent: with the department, other: some aren't requests }. Approved requests from every season
 * and, for who changes Finances (own), this season's purchases added there. People to pay back aren't in it. Who may not see Finances gets all
 * of them as to buy.
 */
export async function toBuy(db, { own = false } = {}) {
  const read = async (query) => { const { data, error } = await query; if (error) throw error; return data || []; };
  const [approved, saved] = await Promise.all([read(db.from('requests').select('id').eq('status', 'Approved')), read(db.from('app_settings').select('key, value').in('key', ['ledger', 'general']))]);
  const setting = (key) => saved.find((s) => s.key === key)?.value;
  const ledger = setting('ledger');
  if (!approved.length && !own) return { buy: 0, sent: 0, other: false };
  const lines = await read(db.from('finance_purchases').select('request_id, dept_status, season').in('dept_status', stepsBefore(ledger).map((s) => s.key)));
  const step = new Map(lines.filter((l) => l.request_id).map((l) => [l.request_id, l.dept_status]));
  const added = own ? lines.filter((l) => !l.request_id && l.season === setting('general')?.season) : [];
  const all = [...approved.map((r) => (step.has(r.id) ? waitsFor(step.get(r.id), ledger) : 'to_submit')), ...added.map((l) => waitsFor(l.dept_status, ledger))];
  const sent = all.filter((x) => x === 'dept').length;
  return { buy: all.length - sent, sent, other: added.length > 0 };
}
/** "6 requests to order, 1 already sent"; what is 0 is left out. */
export const buyWords = ({ buy, sent, other = false }) => {
  const of = (n) => `${n} ${other ? 'purchase' : 'request'}${n === 1 ? '' : 's'}`;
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

