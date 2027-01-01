/**
 * Where a request is on its way, for the picture of it: the steps on its own page, the thin track in a row, who has it
 * now, and what happens next. Sent → Approved → Ordered → Here; one that somebody paid for themself ends at "Paid back".
 * No page code: requestRows.js and the views draw it. docs/orders.md → "Lists".
 */
import { api } from './api.js';
import { auth } from './auth.js';
import { STATUS, esc, isPaidAlready, stepTag } from './ui.js';
import { approvalState, waitingOnMe, workflowSettings } from './workflow.js';
import { isVisible } from './formFields.js';
import { dateWords, daysTo, face } from '../../shared/look.js';
import { limit } from '../../shared/limits.js';
import { icon } from '../../shared/icons.js';

// ---- Who --------------------------------------------------------------------------------------------------------

const KEEP = 5 * 60_000;
let kept = null;   // { of, at, promise }
/**
 * The team's names, and who places the orders: { people, names: { id: name }, buyer }. One read for every page, asked again
 * after five minutes, or now (fresh). When it can't be read the pages say the role instead of a name, so this never fails.
 * reviewers: who approves requests by their role. buyer: the one person whose role orders things, or '' when it's nobody or several. (An Admin can do
 * both, but isn't who to ask.)
 */
export function team({ fresh = false } = {}) {
  const of = auth.user?.id;
  if (fresh || !kept || kept.of !== of || Date.now() - kept.at > KEEP) {
    const promise = api.listProfiles().then((people) => {
      const buys = auth.rolesWith('request.order').filter((r) => r !== 'admin');
      const buyers = people.filter((p) => p.roles.some((r) => buys.includes(r)));
      const reviews = auth.rolesWith('request.review').filter((r) => r !== 'admin');
      const reviewers = people.filter((p) => p.roles.some((r) => reviews.includes(r))).map((p) => p.id);
      return { people, reviewers, names: Object.fromEntries(people.map((p) => [p.id, p.full_name || p.email])), buyer: buyers.length === 1 ? buyers[0].full_name || '' : '' };
    }).catch((err) => { console.error(err); kept = null; return NOBODY; });
    kept = { of, at: Date.now(), promise };
  }
  return kept.promise;
}
export const NOBODY = { people: [], reviewers: [], names: {}, buyer: '' };

export const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

/**
 * What somebody who paid themself reads until the money is back: who to ask, and that it takes a while. The same words everywhere.
 * handed: the department has all of it already (196). start: as a sentence of its own ("Camila Castellano, the Treasurer, gets…"), else to go on with. done: nothing is left for them to do.
 */
export function paidBackWords(who = NOBODY, { start = false, done = false, handed = false } = {}) {
  const name = firstName(who.buyer);
  return `${handed ? `${start ? 'The' : 'the'} department pays you back.` : `${who.buyer ? `${who.buyer}, the Treasurer,` : start ? 'The Treasurer' : 'the Treasurer'} gets the department to pay you back. The department takes a while.`}${
    done ? ' You have nothing else to do.' : ''} Questions? Ask ${name || 'the Treasurer'}.`;
}

/** Who decides about it: { name } when that's one person, else { role }: "A Chief Engineer", "3 people". */
export function approver(r, who = NOBODY) {
  const s = approvalState(r);
  const asked = (who.reviewers || []).filter((id) => s.can.includes(id));
  const ids = s.type === 'people' ? s.waitingOn : asked.length ? asked : s.can;
  if (ids.length === 1 && who.names[ids[0]]) return { name: who.names[ids[0]] };
  return { role: s.type === 'people' && ids.length > 1 ? (s.needAll ? `${ids.length} people` : `One of ${ids.length} people`) : 'A Chief Engineer' };
}

/** Who all of these wait for: "Lee is approving these", or the role when that isn't one person. { text, name } */
export function approversOf(list, who = NOBODY) {
  const names = [...new Set(list.map((r) => approver(r, who).name || ''))];
  return names.length === 1 && names[0] ? { name: names[0], text: `${firstName(names[0])} is approving these` } : { text: 'Chief Engineers approve these' };
}

/**
 * What the approval rules (Admin → Workflow) say about a request that isn't sent yet: the first rule that fits, as the database
 * does it when it's sent (compute_approval_plan): { approval_plan, standing }, for approver() above. type 'auto': nobody has to.
 */
export function planFor(config, request, total, who = NOBODY) {
  const number = (v) => (/^\d*\.?\d+$/.test(String(v ?? '')) ? Number(v) : null);
  const fits = (w) => !w || typeof w !== 'object' || !((number(w.minTotal) !== null && total < number(w.minTotal)) || (number(w.maxTotal) !== null && total >= number(w.maxTotal))
    || (w.field && !isVisible({ showIf: w }, request)));
  const then = workflowSettings(config).rules.find((x) => x.disabled !== true && fits(x.when))?.then || {};
  const people = then.type === 'people' ? (then.people || []).filter((id) => !who.people.length || who.names[id]) : [];
  const type = then.type === 'auto' ? 'auto' : people.length ? 'people' : 'any';
  return { approvals: [], approval_plan: { type, people, needAll: type === 'people' && then.needAll === true }, standing: { anyone: type === 'any', people, can: type === 'any' ? who.reviewers : [] } };
}

/** The items in a few words: "4 × Hall current sensor and 1 more item". '' without a named item. */
export function whatIs(r) {
  const [first, ...rest] = r.items.filter((i) => i.item_name);
  if (!first) return '';
  const n = Number(first.quantity);
  return `${n > 1 ? `${n} × ` : ''}${first.item_name}${rest.length ? ` and ${rest.length} more item${rest.length === 1 ? '' : 's'}` : ''}`;
}

// ---- When -------------------------------------------------------------------------------------------------------

export const day = (date) => dateWords(date, { done: true }).text;
/** Whole days since it was ordered, by the team's own day; null before that. */
export const daysOnTheWay = (r) => (r.order?.order_date && !r.already_paid ? Math.max(0, -daysTo(r.order.order_date)) : null);
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
/** "today", "yesterday", "9 days ago". */
export const ago = (n) => (n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`);
/** How long it has waited for a decision: "waiting 5 days", "sent today". */
export const waited = (r) => { const n = -daysTo(sentOn(r)); return n > 0 ? `waiting ${days(n)}` : 'sent today'; };
/** Later than a delivery should be. */
export const isSlow = (r) => r.status === STATUS.ORDERED && daysOnTheWay(r) > limit('delivery_late');

const lastEvent = (r, ...kinds) => [...(r.events || [])].reverse().find((e) => kinds.includes(e.kind));
export const sentOn = (r) => lastEvent(r, 'submitted', 'resubmitted')?.created_at || r.approval_plan?.submitted_at || r.created_at;
/** Sent again with an answer to what was asked (179): { asked, by, answer }, until somebody decides again. */
const answered = (r) => {
  const asked = r.latest_approval, back = lastEvent(r, 'resubmitted');
  return asked?.decision === 'request_changes' && back?.note && back.created_at >= asked.created_at ? { asked, by: back.actor_name, answer: back.note } : null;
};
const arrivedItems = (r) => r.items.filter((i) => i.arrived_on).length;

// ---- Who has it now ---------------------------------------------------------------------------------------------

/**
 * For a row: { done, of, back, stopped, text, name, icon }. done of `of` steps are behind it; back: it was sent back;
 * text: "Lee is approving it", "On the way, 5 days so far"; name: whose face goes with it, else an icon.
 */
export function whereNow(r, who = NOBODY) {
  const of = r.already_paid ? 3 : 4;
  const mine = r.created_by === auth.user?.id;
  const asker = firstName(r.requester);
  switch (r.status) {
    case STATUS.DRAFT: return { done: 0, of, text: r.trip_id ? 'No amount yet' : 'Not sent yet', icon: 'pencil' };
    case STATUS.CHANGES_REQUESTED: return { done: 0, of, back: true, text: mine ? 'Back with you' : asker ? `Back with ${asker}` : 'Back with the person who asked', name: mine ? '' : r.requester, icon: 'pencil' };
    case STATUS.SUBMITTED: {
      if (waitingOnMe(r)) return { done: 1, of, text: 'You decide', name: auth.displayName };
      const a = approver(r, who);
      return { done: 1, of, text: a.name ? `${firstName(a.name)} is approving it` : `${a.role} approve${/^\d/.test(a.role) ? '' : 's'} it`, name: a.name, icon: 'shield' };
    }
    case STATUS.APPROVED: return { done: 2, of, text: who.buyer ? `${firstName(who.buyer)} is buying it` : 'The Treasurer buys it', name: who.buyer, icon: 'cart' };
    case STATUS.ORDERED: {
      const n = daysOnTheWay(r), here = arrivedItems(r);
      return { done: 3, of, icon: 'orders', slow: isSlow(r), text: here ? `${here} of ${r.items.length} here` : n ? `On the way, ${days(n)} so far` : 'On the way' };
    }
    case STATUS.RECEIVED:
      if (r.team_card) return { done: 3, of, icon: 'check', text: 'Paid with the team card' };   // 172
      if (r.already_paid) return r.paid_back_on ? { done: 3, of, icon: 'check', text: `Paid back ${day(r.paid_back_on)}` } : { done: 2, of, icon: 'finances', text: r.handed_in_on ? `With the department since ${day(r.handed_in_on)}` : 'To be paid back' };
      return { done: 4, of, icon: 'check', text: r.order?.received_date ? `Here since ${day(r.order.received_date)}` : 'Here' };
    default: return { done: r.status === STATUS.REJECTED ? 1 : r.order && !r.already_paid ? 3 : 2, of, stopped: true, icon: 'stop', text: r.status };
  }
}

/** 196: for who sees its line in Finances: since when the department has it, amber once that is too long. r.sent: the day. */
const sentWords = (r) => {
  const step = stepTag(r).trim();
  return r.sent ? `${step}${sub([], `${step ? 'since' : 'sent'} ${day(r.sent)}`, -daysTo(r.sent) > limit('dept_late') ? 'is-late' : '')}` : '';
};
// ---- The steps on its own page ------------------------------------------------------------------------------------

const facesOf = (names) => [...new Set(names.filter(Boolean))].map((n) => face(n, { size: 'sm' })).join('');
const sub = (names, words, cls = '') => `${facesOf(names)}<span${cls ? ` class="${cls}"` : ''}>${esc(words)}</span>`;

/** The steps for stepPath(): { steps, now, back, stopped }. `r` comes with its events (api.getRequest). */
export function steps(r, who = NOBODY) {
  const s = approvalState(r);
  const since = r.approval_plan?.submitted_at || '';
  const said = r.approvals.filter((a) => a.decision === 'approve' && (!since || a.created_at >= since));
  const lastSaid = said[said.length - 1];
  const decision = r.latest_approval;
  const cancelled = r.status === STATUS.CANCELLED ? lastEvent(r, 'cancelled') : null;
  const by = (kind) => lastEvent(r, kind)?.actor_name;
  const ordered = !r.already_paid && !!r.order;

  const sent = { id: 'sent', name: 'Sent', category: 'todo', subHtml: r.status === STATUS.DRAFT ? '' : sub([r.requester], day(sentOn(r))) };
  const approved = { id: 'approved', name: 'Approved', subHtml: lastSaid ? sub(said.map((a) => a.approver), day(lastSaid.created_at)) : '' };
  const bought = { id: 'ordered', name: 'Ordered', subHtml: ordered ? sub([by('ordered')], day(r.order.order_date)) : '' };
  const here = { id: 'here', name: 'Arrived', category: 'done', subHtml: '' };
  const paidBack = { id: 'here', name: 'Paid back', category: 'done', subHtml: r.paid_back_on ? sub([], day(r.paid_back_on)) : '' };
  const there = { id: 'dept', name: 'With the department', subHtml: r.handed_in_on ? sub([], day(r.handed_in_on)) : '' };   // 196: its receipt was handed in
  const card = { id: 'here', name: 'Team card', category: 'done', subHtml: '' };   // 172: it owes nobody
  const end = r.team_card ? [card] : r.already_paid ? [paidBack] : [bought, here];
  const all = [sent, approved, ...end];

  switch (r.status) {
    case STATUS.DRAFT:
      return { steps: [{ ...sent, name: 'Draft' }, approved, ...end], now: 'sent' };
    case STATUS.CHANGES_REQUESTED:
      return { back: true, now: 'sent', steps: [{ ...sent, name: 'Sent back', fill: 0.5, subHtml: decision ? sub([decision.approver], day(decision.created_at)) : '' }, { ...approved, subHtml: '' }, ...end] };
    case STATUS.REJECTED:
      return { stopped: true, now: 'approved', steps: [sent, { ...approved, name: 'Rejected', stopped: true, subHtml: decision ? sub([decision.approver], day(decision.created_at)) : '' }] };
    case STATUS.CANCELLED:
      return { stopped: true, now: 'stop', steps: [sent, approved, ...(ordered ? [bought] : []),
        { id: 'stop', name: 'Cancelled', stopped: true, subHtml: cancelled ? sub([cancelled.actor_name], day(cancelled.created_at)) : '' }] };
    case STATUS.SUBMITTED: {
      if (s.needAll && s.people.length === 2) {   // both have to say yes: a step each, whoever did first
        const two = [...s.people].sort((a, b) => s.approvedBy.includes(b) - s.approvedBy.includes(a)).map((id) => {
          const yes = said.find((a) => a.approver_id === id), name = who.names[id] || '';
          return { id, name: yes ? 'Approved' : 'Approval', subHtml: yes ? sub([yes.approver], day(yes.created_at)) : id === auth.user?.id ? sub([], 'You') : name ? sub([name], firstName(name)) : '' };
        });
        const next = two.find((x) => x.name === 'Approval') || two[1];
        return { now: next.id, steps: [sent, ...two, ...end] };
      }
      const a = approver(r, who);
      const n = s.needAll ? `${s.approvedBy.length} of ${s.people.length} said yes` : a.name ? firstName(a.name) : /^A /.test(a.role) ? 'Chief Engineer' : a.role;
      if (waitingOnMe(r)) return { now: 'approved', steps: [sent, { ...approved, name: 'Approval', subHtml: sub([], s.needAll ? `You (${n})` : 'You') }, ...end] };
      return { now: 'approved', steps: [sent, { ...approved, name: 'Approval', subHtml: sub(s.needAll ? said.map((x) => x.approver) : [a.name], n) }, ...end] };
    }
    case STATUS.APPROVED:
      return { now: 'ordered', steps: [sent, approved, { ...bought, name: 'Buying', subHtml: sentWords(r) || stepTag(r).trim() || (who.buyer ? sub([who.buyer], firstName(who.buyer)) : sub([], 'Treasurer')) }, here] };
    case STATUS.ORDERED: {
      const n = daysOnTheWay(r), got = arrivedItems(r);
      return { now: 'here', steps: [sent, approved, bought, { ...here, name: got ? 'Partly here' : 'On the way', fill: 0.75,
        subHtml: `${got ? sub([], `${got} of ${r.items.length} items`) : ''}${n ? sub([], `${days(n)} so far`, isSlow(r) ? 'late-text' : '') : got ? '' : sub([], 'since today')}` }] };
    }
    default:   // Received
      if (isPaidAlready(r) && r.team_card) return { now: 'here', steps: [sent, approved, card] };
      if (isPaidAlready(r) && r.paid_back_on) return { now: 'here', steps: [sent, approved, ...(r.handed_in_on ? [there] : []), paidBack] };
      if (isPaidAlready(r) && r.handed_in_on) return { now: 'dept', steps: [sent, approved, { ...there, fill: 0.5, subHtml: sub([], `since ${day(r.handed_in_on)}`) }, paidBack] };
      if (isPaidAlready(r)) return { now: 'here', steps: [sent, approved, { ...paidBack, fill: 0.5, subHtml: sub([], 'not yet') }] };
      return { now: 'here', steps: [...all.slice(0, 3), { ...here, subHtml: r.order?.received_date ? sub([by('received')], day(r.order.received_date)) : '' }] };
  }
}

/**
 * The sentence under the steps: { html, icon, tone }, or null when nothing comes next (it's here, or paid back).
 * owed: what's still to be paid back, when the page knows it.
 */
export function nextWords(r, who = NOBODY, { owed = null } = {}) {
  const mine = r.created_by === auth.user?.id;
  const asker = esc(firstName(r.requester) || 'the person who asked');
  const next = (words, ico, tone = '') => ({ html: `<strong>Next:</strong> ${words}`, icon: icon(ico, 16), tone });
  const quote = (name, words) => `${name ? `<strong>${esc(name)}:</strong> ` : ''}${words ? `“${esc(words)}”` : ''}`;
  const pays = 'the department pays';
  switch (r.status) {
    case STATUS.DRAFT: if (r.trip_id) return next(`${mine ? 'say' : `${asker} says`} how much it was. Until then it isn't counted.`, 'pencil');
      return next(mine ? 'finish it and submit it. Until then nobody is asked to approve it.' : `${asker} finishes it and submits it.`, 'pencil');
    case STATUS.CHANGES_REQUESTED: {
      const a = r.latest_approval;
      return { tone: 'back', icon: icon('comment', 16), html: `${a?.decision === 'request_changes' ? `${quote(a.approver, a.comment)}<br>` : ''}<strong>Next:</strong> ${mine ? 'fix it and send it again.' : `${asker} fixes it and sends it again.`}` };
    }
    case STATUS.SUBMITTED: {
      const reply = answered(r);   // sent back with a question, and answered (179): both above what's next
      const before = reply ? `${quote(reply.asked.approver, reply.asked.comment)}<br>${quote(reply.by, reply.answer)}<br>` : '';
      const then = (words) => { const n = next(words, reply ? 'comment' : 'shield'); return { ...n, html: before + n.html }; };
      // it waits for me: "You" stands under the step, and the decision is right below. Only what was asked and answered is said here.
      if (waitingOnMe(r)) return reply ? { html: before.replace(/<br>$/, ''), icon: icon('comment', 16), tone: '' } : null;
      const a = approver(r, who);
      const s = approvalState(r);
      const people = a.name ? esc(firstName(a.name)) : a.role === 'A Chief Engineer' ? 'a Chief Engineer' : s.needAll ? `${s.waitingOn.length} people` : `one of ${s.waitingOn.length} people`;
      const many = s.needAll && s.waitingOn.length > 1;
      return then(`${people} ${many ? 'have to approve it' : 'approves it'}${many || s.needAll ? '' : ', or asks for a fix'}. ${r.team_card ? '' : r.already_paid ? `Then ${pays} ${mine ? 'you' : asker} back.` : 'Then the Treasurer buys it.'}`);
    }
    case STATUS.APPROVED: return next(`${who.buyer ? esc(firstName(who.buyer)) : 'the Treasurer'} buys it through the department.`, 'cart');
    case STATUS.ORDERED: return next(arrivedItems(r) ? 'the rest comes to the receiving room. Whoever picks it up marks it received.' : 'it comes to the receiving room. Whoever picks it up marks it received.', 'orders');
    case STATUS.RECEIVED:
      if (!r.already_paid || r.paid_back_on || r.team_card || owed === 0) return null;
      if (mine) return next(esc(r.trip?.receipt === false ? `add a photo of the receipt. Then ${paidBackWords(who)}` : paidBackWords(who, { done: true, handed: !!r.handed_in_on })), 'finances');
      return next(`${pays} ${asker} back. The Treasurer marks it here.`, 'finances');
    case STATUS.REJECTED: {
      const a = r.latest_approval;
      return a?.comment ? { tone: 'stopped', icon: icon('comment', 16), html: quote(a.approver, a.comment) } : null;
    }
    case STATUS.CANCELLED: {
      const e = lastEvent(r, 'cancelled');
      return e?.note ? { tone: 'stopped', icon: icon('comment', 16), html: quote(e.actor_name, e.note) } : null;
    }
    default: return null;
  }
}
