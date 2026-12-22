/**
 * "Mark as received", big and on every ordered request, wherever Orders lists them: Home, Requests and the Queue. For
 * people who can put stock away it opens the one-window arrival (inventory/arrive.js), which adds everything to
 * Inventory and marks the request Received. The person who asked for it can mark it received too, on its own page.
 */
import { auth } from '../auth.js';
import { STATUS, esc, fmtDate, setFlash } from '../ui.js';
import { arriveDialog, arrivedMessage } from './inventory/arrive.js';

/** 050: can this person put an order into Inventory? */
export const canAddToInventory = (config) => Number(config.schemaVersion) >= 50 && (auth.can('inventory.receive') || auth.can('inventory.manage'));
const canMark = (r, config) => r.status === STATUS.ORDERED && (canAddToInventory(config) || auth.can('request.order') || r.created_by === auth.user.id);

const button = (r, config) => (canAddToInventory(config)
  ? `<button type="button" class="btn btn-primary btn-received" data-received="${esc(r.id)}" data-number="${esc(r.request_number)}">Mark as received</button>`
  : `<a class="btn btn-primary btn-received" href="#/requests/${esc(r.request_number)}">Mark as received</a>`);

/** A list's columns plus the button, right after the request's name (only when something shown is on order). */
export function withReceive(columns, rows, config) {
  if (!rows.some((r) => canMark(r, config))) return columns;
  const at = columns.findIndex((c) => c.primary) + 1 || 1;
  const col = { key: 'receive', label: 'Arrived?', className: 'col-receive', cell: (r) => (canMark(r, config) ? button(r, config) : '') };
  return [...columns.slice(0, at), col, ...columns.slice(at)];
}

/** Home: everything on its way, oldest first, each with the button. */
export function onTheWaySection(rows, config) {
  const mine = rows.filter((r) => canMark(r, config)).sort((a, b) => String(a.order?.order_date || '').localeCompare(String(b.order?.order_date || '')));
  if (!mine.length) return '';
  return `<section class="card on-the-way"><h2>Waiting to arrive</h2><p class="muted small">Here already? Mark it received and it goes into inventory.</p>
    <ul>${mine.map((r) => `<li><a href="#/requests/${esc(r.request_number)}"><strong>${esc(r.title || 'Untitled request')}</strong>
      <span class="muted small">${esc(r.request_number)}${r.order?.order_date ? ` · ordered ${esc(fmtDate(r.order.order_date))}` : ''} · ${r.items.length} item${r.items.length === 1 ? '' : 's'}</span></a>${button(r, config)}</li>`).join('')}</ul></section>`;
}

/** Make the buttons inside `el` work. */
export function bindReceive(el, rerender) {
  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-received]');
    if (!btn) return;
    e.stopPropagation();   // not "open this row"
    btn.disabled = true;
    try {
      const done = await arriveDialog({ id: btn.dataset.received, request_number: btn.dataset.number });
      if (!done) return;
      setFlash(arrivedMessage(btn.dataset.number, done));
      await rerender();
    } catch (err) {
      setFlash(err.message, 'error');
      await rerender();
    } finally {
      btn.disabled = false;
    }
  }, true);
}
