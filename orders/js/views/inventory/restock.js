/**
 * Low stock → an Orders request. Inventory doesn't buy anything itself: it starts a draft request in Orders (one per
 * supplier, since a request has one vendor) filled in from the items' preferred supplier, and links each line to
 * its catalog item so receiving it later is one click. The requester checks the draft and submits it as usual.
 */
import { api } from '../../api.js';
import { auth } from '../../auth.js';
import { inv } from '../../inventory/api.js';
import { suggestedOrder } from '../../inventory/core.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { esc } from '../../ui.js';
import { formDialog, can } from './kit.js';

/** items: overview rows. `ids`: this window's own drafts, supplier → the id sent with it (045). Returns [{ supplier, number, href, lines }]. */
export async function startRestockRequests(items, ids = new Map()) {
  const parts = await inv.supplierParts();
  const groups = new Map();
  for (const item of items) {
    const mine = parts.filter((p) => p.item_id === item.id);
    const sp = mine.find((p) => p.preferred) || mine[0] || null;
    const supplier = sp?.supplier || '';
    if (!groups.has(supplier)) groups.set(supplier, []);
    const pack = Number(sp?.pack_qty) || 1;
    groups.get(supplier).push({ item, sp, pack, packs: Math.max(1, Math.ceil(suggestedOrder(item) / pack)) });
  }
  const subsystem = await inv.myFormSubsystem().catch((err) => (console.error(err), ''));   // as a new request starts with who's asking
  const made = [];
  for (const [supplier, lines] of groups) {
    const names = lines.map((l) => l.item.name);
    if (!ids.has(supplier)) ids.set(supplier, crypto.randomUUID());
    const number = await api.saveRequest(null, {
      action: 'draft',
      clientToken: ids.get(supplier),   // tried again in the same window after a lost connection it's the same draft
      request: {
        requester: auth.user?.full_name || '',
        subsystem,
        title: `Restock: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`.slice(0, 200),
        justification: `Low in Inventory: ${lines.map((l) => `${l.item.name} (${l.item.sku}) has ${l.item.available} ${l.item.unit} available${l.item.reorder_point === null ? '' : `, reorder point ${l.item.reorder_point}`}`).join('; ')}.`,
      },
      items: lines.map((l) => ({
        item_name: l.item.name,
        vendor: supplier,
        part_number: l.sp?.supplier_pn || l.item.mpn || '',
        product_link: l.sp?.url || '',
        quantity: l.packs,
        unit_price: l.sp?.last_price ?? '',
        notes: `${l.item.sku}${l.pack > 1 ? `, pack of ${l.pack} ${l.item.unit}` : ''}`,
      })),
    });
    // Link the new lines to their items (a draft that's edited later may lose this; receiving then suggests the match by part number).
    // Only those who receive parts may; for everybody else the match is made when it arrives, so there is nothing to tell them.
    const links = can.receive();
    const req = links && await api.getRequest(number).catch(() => null);
    let linked = 0;
    for (const [i, line] of (req?.items || []).entries()) {
      const l = lines[i];
      if (l) await inv.linkOrderLine(line.id, l.item.id, l.pack).then(() => linked++, (err) => console.error(err));
    }
    made.push({ supplier: supplier || 'No supplier yet', number, href: appUrl(`orders/#/requests/${encodeURIComponent(number)}/edit`), lines: lines.length, unlinked: links ? lines.length - linked : 0 });
  }
  return made;
}

/** Ask, make the drafts, and return a notice (HTML) with links to them; null if cancelled. */
export async function confirmRestock(picked) {
  if (!picked.length) return null;
  const ids = new Map();
  const made = await formDialog({
    title: 'Start an Orders request',
    body: `<p>This makes a <strong>draft</strong> request in Orders for ${picked.length === 1 ? `<strong>${esc(picked[0].name)}</strong>` : `${picked.length} items`} (one draft per supplier),
      filled in from each item's preferred supplier. Check it, then submit it for approval as usual. Nothing is bought until it's approved and ordered.</p>`,
    submit: 'Make the draft',
    onSubmit: () => startRestockRequests(picked, ids),
  });
  if (!made) return null;
  const unlinked = made.reduce((n, m) => n + m.unlinked, 0);
  return `<div class="alert alert-success" role="status">Draft request${made.length === 1 ? '' : 's'} made:
    ${made.map((m) => `<a href="${esc(m.href)}">${esc(m.number)}</a> (${esc(m.supplier)}, ${m.lines} item${m.lines === 1 ? '' : 's'})`).join(', ')}.
    Open ${made.length === 1 ? 'it' : 'each'}, add the day you need it by, and submit it.
    ${unlinked ? `${unlinked} of the items couldn't be linked to Inventory: pick the match when the order arrives.` : ''}</div>`;
}
