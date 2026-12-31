/**
 * "Mark as received" (large on phones), on every ordered request, wherever Orders lists them: Home, Requests and the Queue. For
 * people who can put stock away it opens the one-window arrival (inventory/arrive.js), which adds everything to
 * Inventory and marks the request Received. The person who asked for it can mark it received too, on its own page.
 */
import { auth } from '../auth.js';
import { STATUS, esc, setFlash, statusBadge, stepTag, selfApprovedTag } from '../ui.js';
import { arriveDialog, arrivedMessage } from './inventory/arrive.js';

/** 050: can this person put an order into Inventory? */
export const canAddToInventory = (config) => Number(config.schemaVersion) >= 50 && (auth.can('inventory.receive') || auth.can('inventory.manage'));
export const canMark = (r, config) => r.status === STATUS.ORDERED && (canAddToInventory(config) || auth.can('request.order') || r.created_by === auth.user.id);

/** Laptops say "Received" so the row stays one line; phones have room for all of it. */
const MARK = '<span class="rcv-long">Mark as received</span><span class="rcv-short">Received</span>';
const button = (r, config, text = MARK) => (canAddToInventory(config)
  ? `<button type="button" class="btn btn-sm btn-received" data-received="${esc(r.id)}" data-number="${esc(r.request_number)}" aria-label="Mark ${esc(r.request_number)} as received">${text}</button>`
  : `<a class="btn btn-sm btn-received" href="#/requests/${esc(r.request_number)}" aria-label="Mark ${esc(r.request_number)} as received">${text}</a>`);

/** On a request drawn as a row (requestRows.js). */
export const receivedButton = (r, config) => button(r, config, 'Received');

/** A list's columns plus the button, right after the request's name (only when something shown is on order). */
export function withReceive(columns, rows, config) {
  if (!rows.some((r) => canMark(r, config))) return columns;
  // Deliveries already have an Arrived column ("1 of 3"): the button goes in it instead of beside it.
  if (columns.some((c) => c.key === 'arrived')) return columns.map((c) => (c.key !== 'arrived' ? c : {
    ...c, className: `${c.className || ''} col-receive`,
    cell: (r) => (canMark(r, config) ? `${button(r, config)}${r.items.some((i) => i.arrived_on) ? ` ${c.cell(r)}` : ''}` : c.cell(r)),
  }));
  const at = columns.findIndex((c) => c.primary) + 1 || 1;
  const col = { key: 'receive', label: 'Arrived?', className: 'col-receive', cell: (r) => (canMark(r, config) ? button(r, config) : '') };
  return [...columns.slice(0, at), col, ...columns.slice(at)];
}

/**
 * A list grouped by status: the heading already says it, so the Status column is only there for the button on ordered requests.
 * What the heading doesn't say (the purchasing step, "Self-approved") stands beside the title of the few requests that have it.
 * Phones have no headings above the columns, so they keep the status itself.
 */
export function statusSaidAbove(columns, rows, config) {
  if (!columns.some((c) => c.key === 'status')) return withReceive(columns, rows, config);
  const receive = rows.some((r) => canMark(r, config));
  const more = (r) => stepTag(r) + selfApprovedTag(r);
  return columns.map((c) => (c.key === 'title' ? { ...c, cell: (r) => c.cell(r, more(r) && `<span class="said-beside">${more(r)}</span>`) } : c.key !== 'status' ? c : {
    ...c,
    label: receive ? 'Arrived?' : c.label,
    className: `${c.className || ''} said-above${receive ? ' col-receive' : ' is-bare'}`,
    cell: (r) => `<span class="said-status">${statusBadge(r.status)}${more(r)}</span>${canMark(r, config) ? button(r, config) : ''}`,
  }));
}

/** Make the buttons inside `el` work. */
export function bindReceive(el, rerender) {
  el.addEventListener('click', async (e) => {
    const all = e.target.closest('[data-show-all]');
    if (all) {
      const later = [...all.closest('section').querySelectorAll('[data-later]')];
      later.forEach((x) => (x.hidden = false));
      all.remove();
      return later[0]?.querySelector('a')?.focus();   // on to the first one that was hidden
    }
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
