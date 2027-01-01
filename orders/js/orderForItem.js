/**
 * "Order a part" on a work item: what the New request form starts with (#/new?item=BAT-12, and &part=<its id in Inventory> for one of them).
 * With parts linked that the item is short of, they are filled in; without any, there is a blank line. Everything can be changed before it's
 * sent, and sending it links the order to the item (views/requestForm.js). tests/orderForItem.test.mjs.
 */

const round = (n) => Math.round(n * 1e6) / 1e6;   // 0.1 + 0.2 of a meter

/**
 * 061: a part's stock for one item: { need, used, still, others, free, short }. need: null when it doesn't say how many; still: less what was
 * used for it (122); others: reserved for other open items; free: what is left after those; short: how many are missing (0: enough).
 */
export function partNeeds(item, ref, { available = 0, reserved = 0, used = 0 } = {}) {
  const need = ref.qty === null || ref.qty === undefined ? null : Number(ref.qty);
  const still = need === null ? null : Math.max(0, round(need - used));
  const others = round(reserved - (item.category !== 'done' && !item.archived_at ? still || 0 : 0));
  const free = round(available - others);
  return { need, used, still, others, free, short: still && item.category !== 'done' ? Math.max(0, round(still - free)) : 0 };
}

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const shelf = ({ others, free }, available) => {
  const left = Math.max(0, free);
  return others > 0 && available > 0 ? `${left || 'none'} of the ${available} on the shelf ${left === 1 ? 'is' : 'are'} free` : `${left || 'none'} ${left === 1 || !left ? 'is' : 'are'} on the shelf`;
};

/**
 * The answers to start with: { title, subsystem, needed_by, justification, items: [{ item_name, vendor, … }], more: [parts from another supplier] }.
 * parts: [{ id, name, known (Inventory could be read), available, needs: partNeeds(), suppliers: its rows, unit_cost, mpn }]. only: one part's id.
 */
export function itemRequest({ item, parts = [], subsystem = '', today, only = '', oneVendor = true }) {
  // what it is short of; also one that doesn't say how many, when there is none
  const wanted = parts.filter((p) => (only ? p.id === only : p.needs.short > 0 || (p.needs.need === null ? p.known && p.available <= 0 : !p.known && p.needs.still > 0)));
  const lines = wanted.map((p) => {
    const from = (p.suppliers || []).find((s) => s.preferred) || (p.suppliers || [])[0];
    const pack = Number(from?.pack_qty) > 0 ? Number(from.pack_qty) : 1;
    const n = p.needs.short || (p.known ? 0 : p.needs.still || 0);
    const price = from?.last_price ?? (p.unit_cost === null || p.unit_cost === undefined ? null : round(p.unit_cost * pack));
    return { part: p, fields: { item_name: p.name, vendor: from?.supplier || '', product_link: from?.url || '', part_number: from?.supplier_pn || p.mpn || '',
      quantity: n ? String(Math.ceil(round(n / pack))) : '', unit_price: price === null ? '' : String(price), notes: pack > 1 ? from.pack_label || `Pack of ${pack}` : '' } };
  });
  const vendor = lines[0]?.fields.vendor || '';
  const now = oneVendor ? lines.filter((l) => !l.fields.vendor || !vendor || same(l.fields.vendor, vendor)) : lines;
  const why = now.filter((l) => l.part.needs.still).map(({ part: p }) => ({ name: p.name, text: `${p.needs.still}`, rest: p.known ? `, and ${shelf(p.needs, p.available)}` : '' }));
  const said = why.length === 1 ? ` It needs ${why[0].text}${now.length > 1 ? ` of ${why[0].name}` : ''}${why[0].rest}.` : why.length ? ` It needs ${why.map((w) => `${w.text} × ${w.name}`).join(', ')}.` : '';
  return {
    title: (now.length === 1 ? now[0].part.name : now.length ? `Parts for ${item.title}` : '').slice(0, 200),
    subsystem, needed_by: item.due_date && item.due_date >= today ? item.due_date : '',
    justification: `For ${item.title}.${said}`,
    items: now.map((l) => l.fields),
    more: lines.filter((l) => !now.includes(l)).map((l) => ({ id: l.part.id, name: l.part.name })),
  };
}

/** The item and what the form starts with, read as this person; null when they can't see the item. */
export async function orderForItem(key, { only = '', today, oneVendor }) {
  const [{ pm }, { inv }, { api }] = await Promise.all([import('./projects/api.js'), import('./inventory/api.js'), import('./api.js')]);
  const item = await pm.itemByKey(String(key).toUpperCase());
  if (!item) return null;
  const soft = (promise, or) => promise.catch((err) => (console.error(err), or));   // the form works without any of these
  const refs = await soft(pm.partRefs(item.id), []);
  const ids = refs.map((r) => r.ref_id);
  const [stock, reserved, used, org, project, suppliers] = await Promise.all([
    soft(pm.inventoryByIds(ids), []), soft(pm.inventoryReserved(ids), {}), ids.length ? soft(pm.partsUsed(item.id), {}) : {},
    soft(api.orgTree(), { subsystems: [] }), item.subsystem_id ? null : soft(pm.projectSubsystem(item.project_id), ''),
    soft(Promise.all(ids.map((id) => inv.supplierParts(id))), []),
  ]);
  const parts = refs.map((ref, i) => {
    const o = stock.find((s) => s.id === ref.ref_id);
    const available = Number(o?.available) || 0;
    return { id: ref.ref_id, name: o?.name || String(ref.label || '').split(' · ').slice(1).join(' · ') || ref.label, known: !!o, available, unit_cost: o?.unit_cost, mpn: o?.mpn, suppliers: suppliers[i] || [],
      needs: partNeeds(item, ref, { available, reserved: Number(reserved[ref.ref_id]?.total) || 0, used: Number(used[ref.ref_id]) || 0 }) };
  });
  const subsystem = org.subsystems.find((s) => s.id === (item.subsystem_id || project))?.name || '';
  return { item, ...itemRequest({ item, parts, subsystem, today, only, oneVendor }) };
}
