/**
 * After a decision on a request: which one waits on this person next, in the order of their queue (Queue → To approve).
 * There is no "approve all": each request is opened and looked at.
 */
import { api } from './api.js';
import { auth } from './auth.js';
import { STATUS, fmtMoney, sortRows, todayISO } from './ui.js';
import { listColumns, listSort } from './listColumns.js';
import { rememberedSort } from './views/listSortState.js';
import { waitingOnMe } from './workflow.js';
import { openNext } from './peek.js';
import { BUYING, queueOf, rights } from './queue.js';
import { mostUrgent } from './requestRows.js';

/** What the notice needs for "Next: Brake pads, $84" and "3 left", or null when nothing else waits (or it can't be read). */
export async function nextWaiting(decided, config) {
  const rows = await api.listRequests(STATUS.SUBMITTED).catch(() => []);
  const mine = rows.filter((r) => r.id !== decided.id && waitingOnMe(r));
  if (!mine.length) return null;
  const columns = listColumns('approvals', config);
  const order = sortRows([...mine, decided], columns, rememberedSort('approvals', listSort('approvals', config), columns));
  const next = order[order.indexOf(decided) + 1] || order[0];   // the one after it; from the end of the queue, the first
  return linkTo(next, mine.length);
}

/** The same after "Mark as ordered": the next one to order, in the order of the Queue (shown to who orders). */
export async function nextToOrder(done, config) {
  const may = rights((p) => auth.can(p), Number(config.schemaVersion));
  const [requests, purchases] = await Promise.all([api.listRequests(STATUS.APPROVED), may.sees ? api.listPurchases() : null]).catch(() => [[]]);
  const queue = queueOf({ requests: requests.filter((r) => r.id !== done.id), purchases, season: config.season, may, today: todayISO() }).filter((x) => x.r.request_number && BUYING.includes(x.group));
  if (!queue.length) return null;
  const columns = listColumns('treasurerToOrder', config), sort = rememberedSort('treasurerToOrder', listSort('treasurerToOrder', config), columns);
  const first = BUYING.map((g) => queue.filter((x) => x.group === g).map((x) => x.r)).find((list) => list.length);
  return linkTo(queue.some((x) => x.group === 'ready') ? mostUrgent(first) : sortRows(first, columns, sort)[0], queue.length);
}

function linkTo(next, left) {
  const href = `#/requests/${encodeURIComponent(next.request_number)}`;
  return {
    href,
    label: `Next: ${next.title || next.request_number}${next.total > 0 ? `, ${fmtMoney(next.total).replace(/\.00$/, '')}` : ''}`,
    after: `${left} left`,
    open: () => openNext(href),   // beside the list when the last one was open there
  };
}
