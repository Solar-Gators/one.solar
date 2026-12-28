/**
 * "Mark as received" (large on phones), on every ordered request, wherever Orders lists them: Home, Requests and the Queue. For
 * people who can put stock away it opens the one-window arrival (inventory/arrive.js), which adds everything to
 * Inventory and marks the request Received. The person who asked for it can mark it received too, on its own page.
 */
import { auth } from '../auth.js';
import { STATUS, LATE_DELIVERY_DAYS, esc, fmtDate, setFlash, statusBadge, stepTag, selfApprovedTag } from '../ui.js';
import { arriveDialog, arrivedMessage } from './inventory/arrive.js';

/** 050: can this person put an order into Inventory? */
export const canAddToInventory = (config) => Number(config.schemaVersion) >= 50 && (auth.can('inventory.receive') || auth.can('inventory.manage'));
const canMark = (r, config) => r.status === STATUS.ORDERED && (canAddToInventory(config) || auth.can('request.order') || r.created_by === auth.user.id);

/** Laptops say "Received" so the row stays one line; phones have room for all of it. */
const MARK = '<span class="rcv-long">Mark as received</span><span class="rcv-short">Received</span>';
const button = (r, config, text = MARK) => (canAddToInventory(config)
  ? `<button type="button" class="btn btn-sm btn-received" data-received="${esc(r.id)}" data-number="${esc(r.request_number)}" aria-label="Mark ${esc(r.request_number)} as received">${text}</button>`
  : `<a class="btn btn-sm btn-received" href="#/requests/${esc(r.request_number)}" aria-label="Mark ${esc(r.request_number)} as received">${text}</a>`);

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
 * A list grouped by status: the heading already says it, so the Status column keeps only what the heading doesn't (the
 * purchasing step, "Self-approved", the button on ordered requests) and goes away when there's nothing left.
 * Phones have no headings above the columns, so they keep the status itself.
 */
export function statusSaidAbove(columns, rows, config) {
  if (!columns.some((c) => c.key === 'status')) return withReceive(columns, rows, config);
  const receive = rows.some((r) => canMark(r, config));
  const more = (r) => stepTag(r) + selfApprovedTag(r);
  const steps = rows.some(more);
  return columns.map((c) => (c.key !== 'status' ? c : {
    ...c,
    label: steps ? 'Step' : receive ? 'Arrived?' : c.label,
    className: `${c.className || ''} said-above${receive ? ' col-receive' : ''}${steps || receive ? '' : ' is-bare'}`,
    cell: (r) => `<span class="said-status">${statusBadge(r.status)}</span>${more(r)}${canMark(r, config) ? button(r, config) : ''}`,
  }));
}

/** "16 days ago", red once it's later than a delivery should be. */
function orderedAgo(r) {
  if (!r.order?.order_date) return '—';
  const days = Math.round((Date.now() - new Date(`${String(r.order.order_date).slice(0, 10)}T12:00:00`)) / 86400000);
  const text = days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`;
  return `<span class="${days > LATE_DELIVERY_DAYS ? 'late-text' : ''}" title="Ordered ${esc(fmtDate(r.order.order_date))}">${text}</span>`;
}

const SHOWN = 3;
/** Home: what's on its way, oldest first, three at a time, each with its button. */
export function onTheWaySection(rows, config) {
  const mine = rows.filter((r) => canMark(r, config)).sort((a, b) => String(a.order?.order_date || '').localeCompare(String(b.order?.order_date || '')));
  if (!mine.length) return '';
  const vendors = (r) => [...new Set((r.items || []).map((i) => i.vendor).filter(Boolean))].join(', ');
  return `<section class="home-block on-the-way"><h2>Waiting to arrive <span class="muted">${mine.length}</span></h2>
    <div class="table-wrap"><table class="table home-table">
      <thead><tr><th>Request</th><th>Vendor</th><th>Ordered</th><th><span class="sr-only">Arrived</span></th></tr></thead>
      <tbody>${mine.map((r, i) => `<tr${i >= SHOWN ? ' hidden data-later' : ''}><td class="home-title"><a href="#/requests/${esc(r.request_number)}" title="${esc(r.request_number)}">${esc(r.title || 'Untitled request')}</a></td>
        <td class="home-vendor">${esc(vendors(r) || '—')}</td><td>${orderedAgo(r)}</td><td class="home-act">${button(r, config, 'Received')}</td></tr>`).join('')}</tbody></table></div>
    ${mine.length > SHOWN ? `<button type="button" class="link-btn" data-show-all>Show all ${mine.length}</button>` : ''}</section>`;
}

/** Make the buttons inside `el` work. */
export function bindReceive(el, rerender) {
  el.addEventListener('click', async (e) => {
    const all = e.target.closest('[data-show-all]');
    if (all) {
      all.closest('section').querySelectorAll('[data-later]').forEach((tr) => (tr.hidden = false));
      return all.remove();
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
