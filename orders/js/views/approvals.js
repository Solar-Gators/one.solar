/**
 * Chief Engineer queue: every Submitted request, split into what's waiting on you and what's waiting on someone else
 * (Admin → Workflow rules). The one that is late, or needed soonest, is the highlighted card; the others are rows that say what
 * is bought, from whom, and who asked. "Review" opens the request beside the list; approving is done there, with the items and
 * the budget in view. "Show as a table" has the columns from Admin → Orders → Lists, layout & Excel; the sort is the same in both.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { STATUS, esc, fmtMoney, neededChip, requestTable, sortRows, bindRowLinks, bindSorting, takeFlash, introText, pageTabs } from '../ui.js';
import { listColumns, listSort } from '../listColumns.js';
import { rememberedSort } from './listSortState.js';
import { waitingOnMe } from '../workflow.js';
import { bindPeek, bindPeekLinks } from '../peek.js';
import { team, whatIs, waited, whereNow } from '../journey.js';
import { row, rows, requestCard, mostUrgent, money, date, person, act, openButton, whatFrom, viewOf, viewBar, bindView } from '../requestRows.js';
import { appTitle } from '../../../shared/icons.js';
import { offerPush } from '../../../shared/push.js';

export async function renderApprovals(el, { config, rerender }) {
  const [all, who] = await Promise.all([api.listRequests(STATUS.SUBMITTED), team()]);
  const sum = (list) => fmtMoney(list.reduce((s, r) => s + r.total, 0));
  const mine = all.filter(waitingOnMe);
  const others = all.filter((r) => !waitingOnMe(r));
  const columns = listColumns('approvals', config);
  const sort = rememberedSort('approvals', listSort('approvals', config), columns);
  const view = viewOf('approvals');
  const count = mine.length ? `${mine.length} waiting on you, ${sum(mine)} together` : all.length ? `${all.length} waiting on someone else, ${sum(all)} together` : '';

  el.innerHTML = `
    ${takeFlash()}
    <div class="page-header">
      <div>
        <h1>${appTitle('orders', 'To approve')}</h1>
        ${introText('approvals', '') ? `<p class="page-intro">${introText('approvals', '')}</p>` : ''}
        ${count ? `<p class="subtitle">${count}</p>` : ''}
      </div>
    </div>
    ${pageTabs('queue', 'approvals')}
    ${auth.can('request.review') || mine.length ? '' : '<div class="alert alert-info">View only — only a <strong>Chief Engineer</strong> can approve, reject, or request changes.</div>'}
    ${all.length > 1 ? `<div class="oj-head">${mine.length && others.length ? '<h2>Waiting on you</h2>' : ''}${viewBar('approvals', view, { columns, sort })}</div>` : ''}
    <div id="queue"></div>
    ${mine.length && others.length ? '<h2 class="section-title">Waiting on someone else</h2><div id="queue-others"></div>' : ''}`;

  // One list when everything (or nothing) is yours; two when it's split.
  const split = mine.length && others.length;
  const lists = [[el.querySelector('#queue'), split ? mine : all]];
  if (split) lists.push([el.querySelector('#queue-others'), others]);
  const queueRow = (r) => {
    const yours = waitingOnMe(r);
    return row(r, {
      line: `${whatFrom(r)}${yours ? '' : ` · ${esc(whereNow(r, who).text)}`}`,
      cells: [person(r), date(neededChip(r)), money(r), act(openButton(r, yours ? 'Review' : 'Open'))],
    });
  };
  const listHtml = (list) => {
    if (!list.length) return '<div class="empty">No requests are waiting for approval.</div>';
    const first = mostUrgent(list.filter(waitingOnMe));
    const rest = sortRows(list, columns, sort).filter((r) => r !== first);
    return `${first ? requestCard(first, {
      why: 'Start here', chip: neededChip(first), actions: openButton(first, 'Review', { primary: true }),
      facts: [esc(whatIs(first)), `${person(first)} <span class="muted">${waited(first)}</span>`],
    }) : ''}${rest.length ? rows(rest.map(queueRow), 'approve', first ? 'Also waiting on you' : 'Waiting for approval') : ''}`;
  };
  const draw = () => lists.forEach(([box, list]) => (box.innerHTML = view === 'table' ? requestTable(list, columns, 'No requests are waiting for approval.', sort) : listHtml(list)));
  for (const [box] of lists) bindSorting(box, sort, columns, draw); // one sort for both lists
  bindSorting(el.querySelector('.oj-bar') || el, sort, columns, draw);
  bindView(el, rerender);
  // a click opens the request beside the queue, to approve it and go on to the next (↓)
  for (const [box] of lists) {
    bindPeek(box, { ctx: { config, rerender, live: true } });
    bindPeekLinks(box, { ctx: { config, rerender, live: true } });
  }
  draw();
  bindRowLinks(el);
  if (mine.length) offerPush(() => el.querySelector('.page-header'), { team: config.notifications, event: 'submitted', what: 'Get requests to approve on', onOpen: true });
}
