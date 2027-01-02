/**
 * Approval rules and budgets (Admin → Workflow), shared by the pages that show
 * who needs to approve and how much budget is left. The database enforces the
 * same rules (migration 010); this module only explains them.
 */
import { auth } from './auth.js';
import { STATUS } from './ui.js';
import { limit } from '../../shared/limits.js';

export const RULE_TYPES = [
  { key: 'any', label: 'Any Chief Engineer', hint: 'Anyone with "Approve requests".' },
  { key: 'people', label: 'Specific people', hint: 'Only the people you pick (Admins can step in).' },
  { key: 'auto', label: 'Approve automatically', hint: 'Skips review. Budgets that block still apply.' },
];

/** Notification events (grouped by the app they're about), who gets them, and the placeholders their templates can use. */
export const EVENTS = [
  { key: 'submitted', label: 'Submitted', who: 'Whoever needs to approve it' },
  { key: 'approved', label: 'Approved', who: 'The requester' },
  { key: 'ready_to_order', label: 'Ready to order', who: 'Everyone with "Order & receive"' },
  { key: 'changes_requested', label: 'Changes requested', who: 'The requester' },
  { key: 'rejected', label: 'Rejected', who: 'The requester' },
  { key: 'cancelled', label: 'Cancelled', who: 'The requester (says why). When the requester cancelled it: whoever approved it, and everyone with "Order & receive"' },
  { key: 'ordered', label: 'Ordered', who: 'The requester' },
  { key: 'received', label: 'Received', who: 'The requester' },
  { key: 'purchase_step', label: 'Purchasing step changed', who: 'The requester and watchers, when the Treasurer moves an approved request to another step (e.g. "Request sent"). Only if Finances → ⋯ → Edit purchase steps… shows steps to requesters' },
  { key: 'items_changed', label: 'Items changed', who: 'The requester, when the Treasurer changes the items on an approved / ordered request' },
  { key: 'request_update', label: 'Watched request changed', who: 'People watching the request (not the requester)' },
  { key: 'sponsor_update', app: 'Sponsors', label: 'Sponsor card updated', who: 'People watching the card (Sponsors board)' },
  { key: 'project_update', app: 'Workbench', label: 'Space updates', who: "Whoever is given an item, mentioned, asked to approve or reminded of a deadline, plus (if they chose it in My account) people on an item that changes. Workbench's own inbox always works" },
  { key: 'eval_update', app: 'Solar Evals', label: 'Evaluation updates', who: 'The CE when a member submits a self-eval; the member when their meeting is scheduled and when their eval is shared' },
  { key: 'event_invite', app: 'Events', label: 'Event invitations', emailOn: true, schema: 64,
    who: 'The people invited to an event, when its host ticks "Message the people invited" while saving it' },
  { key: 'event_reminder', app: 'Events', label: 'Event reminders', schema: 153,
    who: 'The people invited to an event who have not said they cannot come, an hour before it, when its host ticked "Remind people an hour before"' },
  { key: 'event_schedule', app: 'Events', label: 'Shifts', emailOn: true, schema: 75,
    who: 'People asked on a shift schedule when it opens, people put on, moved off or offered a shift, reminded a day before or next on a waitlist, and the organizers when someone signs up for approval or cannot make it' },
  { key: 'event_poll', app: 'Events', label: 'Availability polls', emailOn: true, withPush: true,
    who: 'People asked when they are free (when the poll opens, and a day before it closes), and everyone who was asked once a time is picked' },
  { key: 'event_date_late', app: 'Events', label: 'Late team dates', emailOn: true, schema: 200,
    who: 'Whoever has the role of a team date, once, the day after it was due and nobody marked it done. When nobody has the role: the E-board and the Admins' },
  { key: 'sgaa_message', app: 'Alumni', label: 'Message from an alum', emailOnly: true, emailOnlyWhy: 'Email only: replies go to the alum', schema: 52,
    who: 'The contact an alum (or teammate) writes to on the Alumni page. Replying answers the alum directly. Every message is also kept on the Alumni page (Messages)' },
  { key: 'sgaa_joined', app: 'Alumni', label: 'Alum let in', emailOnly: true, emailOnlyWhy: 'Email only: alumni aren\'t in the team\'s Teams', noPush: true, schema: 198,
    who: 'Someone who asked to join the Alumni page, when they are approved' },
];
/**
 * Push notifications (189): each kind's title and text until an Admin writes others, and the only {words} it can use: a push may show on
 * a locked screen. The database leaves everything else out (push_kinds, the same list: tests/push.test.mjs).
 */
const ORDER_WORDS = ['title', 'requester', 'request_number'];
export const PUSH_TEXTS = {
  submitted: { title: 'Needs your approval: {title}', body: 'Asked by {requester}', words: ORDER_WORDS },
  approved: { title: 'Approved: {title}', body: '', words: ORDER_WORDS },
  ready_to_order: { title: 'Ready to order: {title}', body: 'Asked by {requester}', words: ORDER_WORDS },
  changes_requested: { title: 'Changes requested: {title}', body: 'Open it to see what to change.', words: ORDER_WORDS },
  rejected: { title: 'Rejected: {title}', body: 'Open it to see why.', words: ORDER_WORDS },
  cancelled: { title: 'Cancelled: {title}', body: 'Open it to see why.', words: ORDER_WORDS },
  ordered: { title: 'Ordered: {title}', body: '', words: ORDER_WORDS },
  received: { title: 'Arrived: {title}', body: '', words: ORDER_WORDS },
  purchase_step: { title: '{step}: {title}', body: '', words: [...ORDER_WORDS, 'step'] },
  items_changed: { title: 'Items changed: {title}', body: 'Open it to see what changed.', words: ORDER_WORDS },
  request_update: { title: '{status}: {title}', body: 'You watch this request.', words: [...ORDER_WORDS, 'status'] },
  sponsor_update: { title: '{sponsor}', body: '{what}', words: ['sponsor', 'what'] },
  project_update: { title: '{what}', body: '{key}', words: ['what', 'key'] },
  eval_update: { title: 'You have an update', body: '', words: [] },
  event_invite: { title: '{what}', body: '{when}', words: ['what', 'when', 'where'] },
  event_reminder: { title: '{event} at {time}', body: '{where}', words: ['event', 'when', 'time', 'where'] },
  event_schedule: { title: '{what}', body: '{when}', words: ['what', 'when', 'where'] },
  event_poll: { title: '{what}', body: '{when}', words: ['what', 'when', 'where'] },
  event_date_late: { title: '{what}', body: '{when}', words: ['what', 'when'] },
  sgaa_message: { title: 'New message on the Alumni page', body: 'From {from_kind}', words: ['from_kind'] },
};
export const PLACEHOLDERS = [
  ['request_number', 'e.g. SG26-014'],
  ['title', 'Request title'],
  ['requester', 'Who asked for it'],
  ['first_name', "Recipient's first name"],
  ['total', 'Total with shipping'],
  ['vendor', 'Vendor'],
  ['approver', 'Who approved / reviewed'],
  ['comment', "Reviewer's comment, or why it was cancelled"],
  ['ticket', 'Order / ticket number'],
  ['where', 'Received: where it is, or where it was picked up'],
  ['received_by', 'Received: who marked it'],
  ['status', 'New status'],
  ['changes', 'Items changed: what changed, one per line'],
  ['step', 'Purchasing step changed: the new step, e.g. Request sent'],
  ['rule', 'Approval rule used'],
  ['link', 'Link to the request (or sponsor card)'],
  ['sponsor', 'Sponsors board: the sponsor\'s name'],
  ['stage', 'Sponsors board: the card\'s stage'],
  ['what', 'Sponsors board / Solar Evals: what happened, e.g. "moved from In talks to Committed"'],
  ['actor', 'Sponsors board / Solar Evals: who did it'],
  ['details', 'Solar Evals: the full sentence, e.g. "Elle CE scheduled your eval meeting for …"'],
  ['member', 'Solar Evals: the member being evaluated'],
  ['semester', 'Solar Evals: the semester'],
  ['from_name', 'Alumni: who wrote the message'],
  ['from_kind', 'Alumni: "an alum" or "the team"'],
  ['need', 'Alumni: the need it\'s about (if any)'],
];

export const workflowSettings = (config) => ({
  rules: Array.isArray(config.workflow?.rules) ? config.workflow.rules : [],
  // Budgets follow Subsystem until the Treasurer picks another dropdown (or none) on Finances.
  budgets: { field: 'subsystem', amounts: {}, block: false, ...(config.workflow?.budgets || {}) },
});

/**
 * Where a Submitted request stands:
 *   { type, rule, people, left, needAll, approvedBy: [ids], waitingOn: [ids] | null (= any CE), finish }
 * 117: people counts only those still on the team (`left`: named, but gone); with nobody left it's any CE.
 * can: who can approve when it's any CE (empty before 117).
 * finish: everyone who had to approve has, so one of them approving again finishes it.
 */
export function approvalState(request) {
  const plan = request.approval_plan || { type: 'any' };
  const since = plan.submitted_at || '';
  const approvedBy = [
    ...new Set(
      (request.approvals || []).filter((a) => a.decision === 'approve' && a.approver_id && (!since || a.created_at >= since)).map((a) => a.approver_id)
    ),
  ];
  const now = request.standing; // api.js; missing before 117
  const type = now?.anyone ? 'any' : plan.type || 'any';
  const people = type === 'people' ? now?.people || plan.people || [] : [];
  const missing = plan.needAll ? now?.missing || people.filter((p) => !approvedBy.includes(p)) : [];
  return {
    type,
    rule: plan.rule || '',
    people,
    left: now?.left || [],
    needAll: type === 'people' && !!plan.needAll,
    approvedBy,
    waitingOn: type === 'people' ? (missing.length ? missing : people) : null,
    finish: type === 'people' && !!plan.needAll && !missing.length,
    can: now?.can || [],
  };
}

/** Can the signed-in person approve / reject this request? (The database checks too.) */
export function canReview(request) {
  const s = approvalState(request);
  if (s.type === 'people') return s.people.includes(auth.user?.id) || auth.can('workflow.edit');
  return s.can.includes(auth.user?.id) || auth.can('request.review');
}

/** Is this Submitted request waiting on the signed-in person? */
export function waitingOnMe(request) {
  if (request.status !== STATUS.SUBMITTED) return false;
  const s = approvalState(request);
  if (s.type === 'people') return s.waitingOn.includes(auth.user?.id);
  return s.can.includes(auth.user?.id) || auth.can('request.review');
}

/** A request's answer to a field: built-in at the top level, custom in `data`. */
const answer = (r, key) => String(r?.[key] ?? r?.data?.[key] ?? '').trim();

/** How much of a budget can be used before it's worth a warning: 0.8, unless Budget settings say otherwise. */
export const near = () => limit('budget_near') / 100;

/**
 * 125, 136: budgets, and whether a request goes over one, are only for people who can see Finances. The database doesn't
 * tell anyone else.
 */
export const seesBudgets = () => auth.can('finances.view') || auth.can('finances.edit');

/** The database's totals per budget (api.budgetUse), with what's left and whether it's over or nearly used up. */
export const budgetRows = (rows) => (rows || []).map((r) => {
  const [amount, used, pending] = [Number(r.amount), Number(r.used), Number(r.pending)];
  return { value: r.value, amount, used, pending, remaining: amount - used, over: used > amount, near: used <= amount && used >= amount * near() };
});

/** Are any budgets set (so it's worth asking how much is used)? */
export const hasBudgets = (config) => {
  const { field, amounts, hidden } = workflowSettings(config).budgets;
  if (hidden) return !!field && Object.keys(amounts || {}).length > 0;   // 125: which ones have a budget isn't said
  return !!field && Object.values(amounts || {}).some((a) => a !== '' && Number.isFinite(Number(a)));
};

/** 058: budgets.parents as lower-cased { child: parent } (empty before 058). */
const budgetParents = (config) => (Number(config?.schemaVersion) >= 58
  ? Object.fromEntries(Object.entries(workflowSettings(config).budgets.parents || {}).map(([c, p]) => [c.trim().toLowerCase(), String(p).trim().toLowerCase()]))
  : {});
/**
 * The budget row this request counts against, or null: its own category's, else the nearest one above it
 * with a budget (058). If a budget further up is the one it would go over, that one is returned instead
 * (`over` set), so approvers see the budget that matters.
 */
export function budgetFor(config, request, summary) {
  const { field } = workflowSettings(config).budgets;
  if (!field) return null;
  if (request.season && config.season && request.season !== config.season) return null;   // 097: these are this season's budgets
  const tree = budgetParents(config);
  const chain = [];
  for (let v = answer(request, field).trim().toLowerCase(), n = 0; v && n < 50 && !chain.includes(v); v = tree[v], n++) chain.push(v);
  const rows = chain.map((v) => summary.find((b) => b.value.trim().toLowerCase() === v)).filter(Boolean);
  const extra = (b) => b.used + (request.status === STATUS.SUBMITTED ? request.total || 0 : 0) > b.amount;
  return rows.find(extra) || rows[0] || null;
}
