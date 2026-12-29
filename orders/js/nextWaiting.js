/**
 * After a decision on a request: which one waits on this person next, in the order of their queue (Queue → To approve).
 * There is no "approve all": each request is opened and looked at.
 */
import { api } from './api.js';
import { STATUS, fmtMoney, sortRows } from './ui.js';
import { listColumns, listSort } from './listColumns.js';
import { rememberedSort } from './views/listSortState.js';
import { waitingOnMe } from './workflow.js';
import { openNext } from './peek.js';

/** What the notice needs for "Next: Brake pads, $84" and "3 left", or null when nothing else waits (or it can't be read). */
export async function nextWaiting(decided, config) {
  const rows = await api.listRequests(STATUS.SUBMITTED).catch(() => []);
  const mine = rows.filter((r) => r.id !== decided.id && waitingOnMe(r));
  if (!mine.length) return null;
  const columns = listColumns('approvals', config);
  const order = sortRows([...mine, decided], columns, rememberedSort('approvals', listSort('approvals', config), columns));
  const next = order[order.indexOf(decided) + 1] || order[0];   // the one after it; from the end of the queue, the first
  const href = `#/requests/${encodeURIComponent(next.request_number)}`;
  return {
    href,
    label: `Next: ${next.title || next.request_number}${next.total > 0 ? `, ${fmtMoney(next.total).replace(/\.00$/, '')}` : ''}`,
    after: `${mine.length} left`,
    open: () => openNext(href),   // beside the list when the last one was open there
  };
}
