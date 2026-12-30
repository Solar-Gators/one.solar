/**
 * Making one of last time's items (inventory/presets.js) real, with its name, category, place and notes. "Count a shelf"
 * (firstCount.js) lists them.
 */
import { inv } from '../../inventory/api.js';
import { can, invalidate } from './kit.js';

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** The category with this name, made if it isn't there yet (inventory managers). One at a time, so it's made once. */
const finding = new Map();
function once(key, fn) {
  if (!finding.has(key)) finding.set(key, fn().finally(() => finding.delete(key)));
  return finding.get(key);
}
export async function categoryNamed(b, name) {
  const known = () => b.categories.find((c) => !c.archived_at && same(c.name, name));
  if (known()) return known().id;
  if (!can.manage()) return null;
  return once(`category ${name}`, async () => {
    const id = await inv.saveCategory(null, name, null);
    b.categories.push({ id, name, parent_id: null, archived_at: null });
    return id;
  });
}

/** Make a ready-made item and put `qty` of it on its shelf (0: it's listed as out). `state` keeps a retry from making it twice. */
export async function addPreset(b, p, qty, place, state) {
  state.id ||= await inv.saveItem(null, { name: p.name, unit: p.unit, decimals: 2, category_id: await categoryNamed(b, p.category), hazardous: p.chemical,
    default_location_id: place, manufacturer: p.brand, description: p.notes });
  if (qty > 0) await inv.receive(state.op, { item_id: state.id, location_id: place, qty, source: 'Counted in the shop' });
  invalidate();
}
