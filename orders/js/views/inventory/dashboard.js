/**
 * Inventory → Overview: what needs attention (low stock, deliveries to receive, lots expiring, counts due), the
 * quick ways in (scan a label, find an item), and what happened lately.
 */
import { esc, fmtMoney, takeFlash, moreMenu } from '../../ui.js';
import { needsReorder, suggestedOrder, lotLabel } from '../../inventory/core.js';
import { loadBase, header, needsDatabase, stateChip, qty, itemHref, can } from './kit.js';
import { loadHistory, historyList, bindUndo } from './history.js';
import { confirmRestock } from './restock.js';

const tile = (label, value, note, href, bad = false) => `<a class="fin-tile inv-tile ${bad ? 'is-bad' : ''}" href="${href}">
  <span class="fin-tile-label">${esc(label)}</span><strong>${value}</strong>${note ? `<span class="muted small">${esc(note)}</span>` : ''}</a>`;

export async function renderInvDashboard(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const b = await loadBase({ fresh: true });
  const items = b.items.filter((i) => i.status !== 'archived');
  const low = items.filter(needsReorder);
  const covered = items.filter((i) => i.reorder_point !== null && Number(i.available) <= Number(i.reorder_point) && !needsReorder(i));
  const value = items.reduce((s, i) => s + (Number(i.on_hand) || 0) * (Number(i.unit_cost) || 0), 0);
  const due = items.filter((i) => i.count_due && Number(i.on_hand) > 0);
  const lots = b.overview.lots || [];
  const history = await loadHistory({}, 15);

  el.innerHTML = `${takeFlash()}<div data-made></div>${header('Overview', `${items.length} item${items.length === 1 ? '' : 's'} · about ${fmtMoney(value)} on the shelves`,
    can.receive() ? `<a class="btn" href="#/inventory/receive">Receive</a>${moreMenu(['<a href="#/inventory/scan">Scan a label</a>'])}` : '<a class="btn" href="#/inventory/scan">Scan a label</a>')}
    <form class="inv-find" data-find role="search">
      <input type="search" name="q" placeholder="Find an item…" title="Search by name, code or part number" aria-label="Find an item by name, code or part number" autocomplete="off">
      <button class="btn" type="submit">Find</button>
    </form>
    <div class="fin-tiles">
      ${tile('Low or out', low.length, covered.length ? `${covered.length} more already ordered` : 'at or under their reorder point', '#/inventory/items?state=low', low.length > 0)}
      ${tile('Deliveries to receive', b.overview.waitingLines || 0, 'ordered lines not put away yet', can.receive() ? '#/inventory/receive' : '#/inventory/items')}
      ${tile('Batches to check', lots.length, 'expired, expiring or not good', '#/inventory/items?state=lots', lots.some((l) => l.problem))}
      ${tile('Due for a count', due.length, 'by their count class', '#/inventory/counts')}
    </div>

    <section class="card">
      <div class="card-head"><h2>Needs reordering</h2>${low.length ? '<button type="button" class="btn btn-sm" data-restock>Start an Orders request</button>' : ''}</div>
      ${low.length ? `<p class="muted small">Only stock that's ordered counts as coming; requests not ordered yet are shown but don't cover the gap.</p>
      <div class="table-wrap"><table class="table stack-mobile request-cards inv-low" data-fit><thead><tr><th><label class="inv-all"><input type="checkbox" data-all aria-label="Select all" checked> <span aria-hidden="true">Select all</span></label></th><th>Item</th><th class="num">Available</th><th class="num">Reorder at</th><th class="num">On order</th><th class="num">Suggested</th><th>State</th></tr></thead><tbody>
        ${low.map((i) => `<tr><td class="inv-pick" data-label=""><input type="checkbox" data-pick="${esc(i.id)}" checked aria-label="Include ${esc(i.name)}"></td>
          <td class="cell-primary" data-label="Item"><a href="${itemHref(i.id)}">${esc(i.name)}</a> <span class="muted small">${esc(i.sku)}</span></td>
          <td class="num" data-label="Available">${esc(qty(i.available, i))}</td><td class="num" data-label="Reorder at">${esc(qty(i.reorder_point, i))}</td>
          <td class="num" data-label="On order">${esc(qty(i.on_order, i))}${Number(i.requested) ? `<div class="muted small">${esc(qty(i.requested, i))} requested, not ordered</div>` : ''}</td>
          <td class="num" data-label="Suggested">${esc(qty(suggestedOrder(i), i))}</td><td data-label="State">${stateChip(i)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">Nothing is below its reorder point.</p>'}
    </section>

    ${lots.length ? `<section class="card"><div class="card-head"><h2>Batches to check</h2></div><ul class="plain-list inv-lot-alerts">
      ${lots.map((l) => {
        const item = b.itemById.get(l.item_id);
        return `<li><a href="${itemHref(l.item_id)}">${esc(item?.name || 'Item')}</a> · lot ${esc(l.lot || lotLabel(l))} · ${esc(qty(l.qty, item))}
          <span class="chip chip-tone tone-${l.problem ? 'red' : 'amber'}">${esc(l.problem || `expires ${l.expires_on || l.retest_on}`)}</span></li>`;
      }).join('')}</ul></section>` : ''}

    <section class="card">
      <div class="card-head"><h2>Recently</h2><a class="btn btn-sm btn-ghost" href="#/inventory/activity">All activity</a></div>
      <div data-history>${historyList(history.groups, b, { showItem: true, empty: 'Nothing yet. Add items, then receive stock into them.' })}</div>
    </section>`;

  el.querySelector('[data-find]').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = e.target.q.value.trim();
    location.hash = `#/inventory/items${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  });
  el.querySelector('[data-all]')?.addEventListener('change', (e) => el.querySelectorAll('[data-pick]').forEach((c) => (c.checked = e.target.checked)));
  el.querySelector('[data-restock]')?.addEventListener('click', async () => {
    const picked = low.filter((i) => el.querySelector(`[data-pick="${CSS.escape(i.id)}"]`)?.checked);
    const html = await confirmRestock(picked);
    if (html) el.querySelector('[data-made]').innerHTML = html;
  });
  bindUndo(el, ctx.rerender);
}
