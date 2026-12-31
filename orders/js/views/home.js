/**
 * Home (#/home): the landing page and the site's default page. Also opened by
 * clicking the logo or "Orders" in the header.
 * First the one thing that waits on you (a request that was sent back, with the words that say what to fix, or one to
 * approve), then what else does, what is moving with how far it is and who has it, and what arrived lately. Somebody
 * with nothing here yet sees what the page is for instead.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { STATUS, esc, fmtMoney, takeFlash, introText, helpOpen, softReads, neededChip } from '../ui.js';
import { budgetFor, seesBudgets, waitingOnMe, workflowSettings } from '../workflow.js';
import { sponsorFollowUps } from './sponsors.js';
import { canMark, receivedButton, bindReceive } from './receiveButtons.js';
import { daysOnTheWay, team, whereNow, whatIs, waited } from '../journey.js';
import { row, rows, requestCard, mostUrgent, money, date, person, wayCell, act, openButton, neededStill, whatFrom, yourTurn } from '../requestRows.js';
import { dateChip, emptyPage, firstUp, kindTile, stepPath } from '../../../shared/look.js';
import { appTitle } from '../../../shared/icons.js';
import { buyWords } from '../../../shared/open-requests.js';

const APPROVALS = 5, MOVING = 5, LATELY = 3;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The steps every request takes: on the first visit, and under "How ordering works". */
const howItGoes = () => `<div class="oj-how">${stepPath([
  { id: 'ask', name: 'You ask', subHtml: 'what, why, by when' },
  { id: 'approve', name: 'A Chief Engineer approves', subHtml: 'or asks for a fix' },
  { id: 'buy', name: 'The Treasurer buys', subHtml: 'through the department' },
  { id: 'here', name: 'It arrives', subHtml: 'you get a message' },
], '', { label: 'How ordering works' })}</div>`;

export async function renderHome(el, { config, rerender }) {
  const me = auth.user.id;
  const reviews = auth.can('request.review');
  const orders = auth.can('request.order');
  const load = softReads();
  const [unfinished, lately, submitted, toOrder, onTheWay, followUps, who] = await Promise.all([
    load(api.listMyUnfinished(me), [], 'your drafts and changes to make'),
    load(api.listMyLately(me), [], 'your latest requests'),
    api.listRequests(STATUS.SUBMITTED), // for everyone: an approval rule can name anyone
    orders ? api.toBuy() : null,
    api.listRequests([STATUS.ORDERED]),
    load(sponsorFollowUps(config), [], 'sponsor follow-ups'),
    team(),
  ]);
  const mine = (r) => r.created_by === me;
  const soonest = firstUp((r) => ({ due: r.needed_by }));

  // ---- What waits on you: the ones that were sent back, then what you approve ----
  const { card: fixCard, rest: todo } = yourTurn(unfinished, { button: 'Fix and send again' });
  const approve = submitted.filter(waitingOnMe).sort(soonest);
  const lead = reviews || orders; // only they have the Queue
  const waiting = submitted.length - approve.length;

  // What approving each would leave in its budget, for people who see Finances (125).
  const listed = lead ? approve.slice(0, APPROVALS) : approve;
  const seesMoney = seesBudgets();
  const budgets = seesMoney && listed.length && workflowSettings(config).budgets.field ? await load(api.budgetUse(), null, 'the budgets') : [];
  const after = (r) => {
    if (!seesMoney) return '';
    if (!budgets) return '<span class="muted">Couldn\'t check the budget</span>';
    const b = budgetFor(config, r, budgets);
    if (!b) return '<span class="muted">No budget set</span>';
    const left = b.amount - b.used - r.total;
    return left < 0 ? `<span class="chip-tone tone-red">${fmtMoney(-left)} over</span> <span class="muted">in ${esc(b.value)}</span>` : `<span class="muted">${fmtMoney(left)} left in ${esc(b.value)} after it</span>`;
  };
  const first = fixCard ? null : mostUrgent(listed);
  const approveCard = first ? requestCard(first, {
    why: 'Waiting on you', chip: neededChip(first), actions: openButton(first, 'Review', { primary: true }),
    facts: [esc(whatIs(first)), `${person(first)} <span class="muted">${waited(first)}</span>`, after(first)],
  }) : '';
  const approvals = approve.length ? `<section class="home-block home-approve"><h2>Needs your approval <span class="muted">${approve.length}</span></h2>
    ${approveCard}${listed.length > (first ? 1 : 0) ? rows(listed.filter((r) => r !== first).map((r) => row(r, {
      line: [whatFrom(r), after(r)].filter(Boolean).join(' · '), cells: [person(r), date(neededChip(r)), money(r), act(openButton(r, 'Review'))],
    })), 'approve', 'Needs your approval') : ''}
    ${lead && approve.length > APPROVALS ? `<a href="#/approvals">See all ${approve.length}</a>` : ''}</section>` : '';

  const queues = [
    ...(reviews && waiting ? [['#/approvals', 'hourglass', `${plural(waiting, 'request')} waiting for someone else's approval`]] : []),
    ...(toOrder && buyWords(toOrder) ? [['#/treasurer', 'cart', buyWords(toOrder), toOrder.buy + toOrder.sent === 1 ? 'Approved request' : 'Approved requests']] : []),
    ...followUps.map((c) => [`#/sponsors/${c.id}`, 'sponsor', `Follow up with ${c.name}`, '', c.follow_up]),
  ];
  const also = todo.length || queues.length ? `<section class="home-block home-also"><h2>${fixCard || approve.length ? 'Also waiting' : 'Waiting on you'}</h2>
    ${todo.length ? rows(todo, 'todo', 'Yours to finish') : ''}
    ${queues.length ? `<ul class="task-list">${queues.map(([href, kind, title, note, due]) => `<li><a href="${esc(href)}">${kindTile(kind, { size: 'sm', name: '' })}
      <span class="task-text"><strong>${esc(title)}</strong>${note ? `<span class="muted small">${esc(note)}</span>` : ''}</span>${dateChip(due)}<span class="task-go" aria-hidden="true">→</span></a></li>`).join('')}</ul>` : ''}</section>` : '';

  // ---- What is moving: yours, and what you can mark as received ----
  const moving = [
    ...submitted.filter((r) => mine(r) && !waitingOnMe(r)),
    ...lately.filter((r) => r.status === STATUS.APPROVED || (r.status === STATUS.RECEIVED && r.already_paid && !r.paid_back_on)),
    ...onTheWay.filter((r) => mine(r) || canMark(r, config)),
  ].sort((a, b) => !mine(a) - !mine(b) || soonest(a, b) || (daysOnTheWay(b) || 0) - (daysOnTheWay(a) || 0));   // the same day: longest on the way first
  const movingRow = (r, i) => row(r, {
    line: esc([r.vendors.join(', '), mine(r) ? '' : r.requester].filter(Boolean).join(' · ')), hidden: i >= MOVING,
    cells: [wayCell(whereNow(r, who)), money(r), date(r.already_paid ? '' : neededStill(r)), act(canMark(r, config) ? receivedButton(r, config) : '')],
  });
  const done = lately.filter((r) => [STATUS.RECEIVED, STATUS.REJECTED, STATUS.CANCELLED].includes(r.status) && !moving.includes(r)).slice(0, LATELY);
  const allLink = '<a class="small" href="#/requests">All requests</a>';
  const isNew = !unfinished.length && !lately.length && !submitted.some(mine) && !onTheWay.some(mine) && !load.missed.length;
  const nothing = isNew && !approve.length && !queues.length && !moving.length;
  const newButton = '<a class="btn" href="#/new" data-main="New request" data-main-without="orders/#/new">+ New request</a>';

  el.innerHTML = `
    ${takeFlash()}
    <div class="page-header home-head">
      <div><h1>${appTitle('orders', 'Orders')}</h1>${introText('home', '') ? `<p class="subtitle">${introText('home', '')}</p>` : ''}</div>
      ${nothing ? '' : `<div class="card-actions">${newButton}</div>`}
    </div>
    ${load.note()}
    ${nothing ? emptyPage({ drawing: 'box', title: 'Need a part?', text: 'Ask for it here. You can watch it all the way to the shop.',
      actionHtml: '<a class="btn btn-primary" href="#/new">+ New request</a>', moreHtml: howItGoes() }) : `
    ${fixCard}
    ${approvals}
    ${also}
    ${moving.length ? `<section class="home-block on-the-way"><div class="oj-head"><h2>Moving along <span class="muted">${moving.length}</span></h2>${allLink}</div>
      ${rows(moving.map(movingRow), 'moving', 'Moving along')}
      ${moving.length > MOVING ? `<button type="button" class="link-btn" data-show-all>Show all ${moving.length}</button>` : ''}</section>` : ''}
    ${done.length ? `<section class="home-block home-lately"><div class="oj-head"><h2>${done.every((r) => r.status === STATUS.RECEIVED) ? 'Arrived lately' : 'Finished lately'}</h2>${moving.length ? '' : allLink}</div>
      ${rows(done.map((r) => row(r, { line: esc(r.vendors.join(', ')), cells: [wayCell(whereNow(r, who)), money(r), date(''), act(openButton(r, 'Again', { href: `#/requests/${r.request_number}/again` }))] })), 'moving', 'Finished lately')}</section>` : ''}
    <div class="home-foot home-steps"><details data-help="orders-home-steps"${helpOpen('orders-home-steps') ? ' open' : ''}><summary>How ordering works</summary>${howItGoes()}</details>${moving.length || done.length ? '' : allLink}</div>`}`;
  bindReceive(el, rerender);
}
