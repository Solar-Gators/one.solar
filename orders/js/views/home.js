/**
 * Home (#/home): the landing page and the site's default page. Also opened by
 * clicking the logo or "Orders" in the header.
 * What's waiting for your approval first (with what each would leave in its budget), what's on its way, anything else
 * that needs you, your latest requests, and how ordering works.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { STATUS, esc, fmtDate, fmtMoney, statusBadge, stepTag, takeFlash, introText, helpOpen, softReads } from '../ui.js';
import { budgetFor, seesBudgets, waitingOnMe, workflowSettings } from '../workflow.js';
import { shippingPerRequest } from '../formFields.js';
import { sponsorFollowUps } from './sponsors.js';
import { onTheWaySection, bindReceive } from './receiveButtons.js';

export async function renderHome(el, { config, rerender }) {
  const me = auth.user.id;
  const reviews = auth.can('request.review');
  const orders = auth.can('request.order');
  const load = softReads();
  const [mine, recent, submitted, toOrder, onTheWay, followUps] = await Promise.all([
    load(api.listMyUnfinished(me), [], 'your drafts and changes to make'),
    load(api.listMyRecent(me, 5), null, 'your latest requests'),
    api.listRequests(STATUS.SUBMITTED), // for everyone: an approval rule can name anyone
    reviews || orders ? api.countByStatus(STATUS.APPROVED) : 0,
    api.listRequests([STATUS.ORDERED]),
    load(sponsorFollowUps(config), [], 'sponsor follow-ups'),
  ]);

  // What approving each would leave in its budget, or only by how much it goes over (125: without "See finances").
  const approve = submitted.filter(waitingOnMe);
  const lead = reviews || orders; // only they have the Queue
  const waiting = submitted.length - approve.length;
  const SHOW = 5;
  const listed = lead ? approve.slice(0, SHOW) : approve;
  const budgets = listed.length && workflowSettings(config).budgets.field
    ? await load(seesBudgets() ? api.budgetUse() : api.budgetOver(listed.map((r) => r.id)), null, 'the budgets') : [];
  const after = (r) => {
    if (!budgets) return '<span class="muted">Couldn\'t check</span>';
    if (!seesBudgets()) {
      const o = budgets.find((x) => x.id === r.id);
      return o ? `<span class="chip-tone tone-red" title="${esc(o.name)}">${fmtMoney(o.over)} over</span>` : '<span class="muted">Not over</span>';
    }
    const b = budgetFor(config, r, budgets);
    if (!b) return '<span class="muted">No budget set</span>';
    const left = b.amount - b.used - r.total;
    return left < 0 ? `<span class="chip-tone tone-red" title="${esc(b.value)}">${fmtMoney(-left)} over</span>` : `<span title="${esc(b.value)}">${fmtMoney(left)} left</span>`;
  };
  const approvals = approve.length ? `<section class="home-block home-approve"><h2>Needs your approval <span class="muted">${approve.length}</span></h2>
    <div class="table-wrap"><table class="table home-table">
      <thead><tr><th>Request</th><th>Subsystem</th><th class="num">Total</th><th>${seesBudgets() ? 'Budget after' : 'Budget'}</th><th><span class="sr-only">Review</span></th></tr></thead>
      <tbody>${listed.map((r) => `<tr><td class="home-title"><a href="#/requests/${esc(r.request_number)}" title="${esc(r.request_number)}">${esc(r.title || 'Untitled request')}</a></td>
        <td class="home-vendor">${esc(r.subsystem || '—')}</td><td class="num">${fmtMoney(r.total)}</td><td>${after(r)}</td>
        <td class="home-act"><a class="btn btn-sm" href="#/requests/${esc(r.request_number)}" aria-label="Review ${esc(r.request_number)}">Review</a></td></tr>`).join('')}</tbody></table></div>
    ${lead && approve.length > SHOW ? `<a href="#/approvals">See all ${approve.length}</a>` : ''}</section>` : '';

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  // What needs you: your own requests first, then the queues your role works.
  const tasks = [
    ...[...mine]
      .sort((a, b) => (a.status === b.status ? 0 : a.status === STATUS.CHANGES_REQUESTED ? -1 : 1))
      .map((r) => ({
        href: `#/requests/${r.request_number}`,
        title: r.title || 'Untitled request',
        note: r.status === STATUS.CHANGES_REQUESTED
          ? `${r.latest_approval?.approver || 'A reviewer'} asked for changes`
          : 'Draft: not submitted yet',
        badge: statusBadge(r.status),
      })),
    ...(reviews && waiting ? [{ href: '#/approvals', title: `${plural(waiting, 'request')} waiting for someone else's approval`, note: 'Queue › To approve', count: waiting }] : []),
    ...(orders && toOrder ? [{ href: '#/treasurer', title: `${plural(toOrder, 'approved request')} to order`, note: 'Queue › To order', count: toOrder }] : []),
    ...followUps.map((c) => ({ href: `#/sponsors/${c.id}`, title: `Follow up with ${c.name}`, note: `Sponsors · due ${fmtDate(c.follow_up)}` })),
  ];

  const steps = [
    ['Make a request', `Say what you need and why, with one row per item${config.oneVendorPerRequest !== false ? ' from a single vendor' : ''}.${
      shippingPerRequest(config) ? ' Enter shipping once for the whole order.' : ''} A long parts list? Import it from Excel instead of typing it.`],
    ['It gets approved', 'A Chief Engineer approves it, or sends it back with a note so you can fix it and resubmit.'],
    ['The Treasurer orders it', 'Approved requests are ordered through the department. You can see the ticket number on the request.'],
    ['It arrives', "The request is marked Received when it's delivered. Everything stays searchable in Requests and the Archive."],
  ];

  el.innerHTML = `
    ${takeFlash()}
    <div class="page-header home-head">
      <div><h1>Orders</h1>
        <p class="subtitle">${esc(config.season)} season · ${introText('home', 'Request parts for the team and follow them through approval, ordering and delivery.')}</p></div>
      <div class="card-actions"><a class="btn" href="#/requests">All requests</a><a class="btn" href="#/new" data-main="New request" data-main-without="orders/#/new">+ New request</a></div>
    </div>
    ${load.note()}
    ${approvals}
    ${onTheWaySection(onTheWay, config)}
    <div class="home-grid">
      <div class="home-main">
        ${tasks.length || !approve.length ? `<section class="card">
          <h2>${approve.length ? 'Also waiting on you' : 'Needs your attention'}</h2>
          ${
            tasks.length
              ? `<ul class="task-list">${tasks
                  .map(
                    (t) => `<li><a href="${esc(t.href)}">
                      ${t.count ? `<span class="task-count">${t.count}</span>` : ''}
                      <span class="task-text"><strong>${esc(t.title)}</strong><span class="muted small">${esc(t.note)}</span></span>
                      ${t.badge || '<span class="task-go" aria-hidden="true">→</span>'}
                    </a></li>`
                  )
                  .join('')}</ul>`
              : load.missed.length ? '<p class="muted">Some of this couldn\'t be loaded.</p>' : '<p class="muted all-clear">You\'re all caught up. Nothing is waiting on you.</p>'
          }
        </section>` : ''}

        <section class="card">
          <div class="card-head"><h2>Your latest requests</h2>${recent?.length ? '<a class="small" href="#/requests">See all</a>' : ''}</div>
          ${
            !recent ? '<p class="muted">These couldn\'t be loaded.</p>' : recent.length
              ? `<ul class="recent-list">${recent
                  .map(
                    (r) => `<li><a href="#/requests/${esc(r.request_number)}">
                      <span class="recent-title"><strong>${esc(r.title || 'Untitled request')}</strong>
                        <span class="muted small">${esc(r.request_number)} · ${fmtDate(r.created_at)} · ${fmtMoney(r.total)}</span></span>
                      <span class="nowrap">${statusBadge(r.status)}${stepTag(r)}</span>
                    </a></li>`
                  )
                  .join('')}</ul>`
              : `<p class="muted">You haven't made a request yet.</p><a class="btn" href="#/new">Start your first request</a>`
          }
        </section>
      </div>

      ${(() => {
        // The steps stay folded under their heading; open it to read them.
        const body = `<ol class="steps">${steps.map(([t, d]) => `<li><strong>${esc(t)}</strong><span>${esc(d)}</span></li>`).join('')}</ol>
          <p class="muted small">Questions? Read the <a href="../help/">Help page</a>. You can come back here any time by clicking the logo.</p>`;
        return `<section class="card home-steps is-folded"><details data-help="orders-home-steps"${helpOpen('orders-home-steps') ? ' open' : ''}><summary><h2>How ordering works</h2></summary>${body}</details></section>`;
      })()}
    </div>`;
  bindReceive(el, rerender);
}
