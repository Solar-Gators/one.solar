/**
 * "Order a part" on a work item (orders/js/orderForItem.js): what the New request form starts with, with parts linked and without.
 *
 *   node tests/orderForItem.test.mjs
 */
import assert from 'node:assert/strict';
import { itemRequest, partNeeds } from '../orders/js/orderForItem.js';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 14).join('\n    ')}`); process.exitCode = 1; }
}
const item = { key: 'BAT-10', title: 'Weld modules 5 to 8', category: 'todo', due_date: '2026-11-28' };
const today = '2026-11-10';
const part = (id, name, { qty = 6, available = 2, reserved = qty || 0, used = 0, known = true, ...more } = {}) => ({ id, name, known, available, needs: partNeeds(item, { qty }, { available, reserved, used }), suppliers: [], ...more });
const strip = part('p1', 'Nickel strip', { unit_cost: 27.95, mpn: 'NS-02', suppliers: [{ supplier: 'Shop A', supplier_pn: '', url: '', pack_qty: 1, last_price: null, preferred: false }] });

console.log('Order a part for a work item');
test('what is missing: less what was used, and what is reserved for other items', () => {
  const n = (ref, stock, more = {}) => partNeeds({ ...item, ...more }, ref, stock).short;
  assert.equal(n({ qty: 6 }, { available: 2, reserved: 6 }), 4);
  assert.equal(n({ qty: 6 }, { available: 10, reserved: 16 }), 6);
  assert.equal(n({ qty: 6 }, { available: 2, reserved: 2, used: 4 }), 0);
  assert.equal(n({ qty: null }, { available: 0 }), 0);
  assert.equal(n({ qty: 0.3 }, { available: 0.1, reserved: 0.3 }), 0.2);
  assert.equal(n({ qty: 6 }, { available: 2 }, { category: 'done' }), 0);
});
test('the part it is short of is filled in, as drawn', () => {
  const f = itemRequest({ item, parts: [strip], subsystem: 'Battery Pack', today, only: 'p1' });
  assert.deepEqual([f.title, f.subsystem, f.needed_by, f.justification], ['Nickel strip', 'Battery Pack', '2026-11-28', 'For Weld modules 5 to 8. It needs 6, and 2 are on the shelf.']);
  assert.deepEqual(f.items, [{ item_name: 'Nickel strip', vendor: 'Shop A', product_link: '', part_number: 'NS-02', quantity: '4', unit_price: '27.95', notes: '' }]);
});
test('no part linked, or enough of them: a blank line, for the same item', () => {
  for (const parts of [[], [part('p2', 'Tape', { available: 9 })]]) {
    const f = itemRequest({ item, parts, subsystem: 'Battery Pack', today });
    assert.deepEqual([f.title, f.items, f.subsystem, f.needed_by, f.justification], ['', [], 'Battery Pack', '2026-11-28', 'For Weld modules 5 to 8.']);
  }
  assert.equal(itemRequest({ item: { ...item, due_date: '2026-11-01' }, today }).needed_by, '', 'a day that is over is not filled in');
});
test('several: the same supplier in one request, the others one click away', () => {
  const shop = (supplier) => ({ suppliers: [{ supplier, preferred: true }] });
  const parts = [part('a', 'Strip', shop('Shop A')), part('b', 'Wire', shop('shop a')), part('c', 'Tape'), part('d', 'Fuse', shop('Shop B'))];
  const f = itemRequest({ item, parts, today });
  assert.deepEqual([f.title, f.items.map((i) => i.item_name), f.more], ['Parts for Weld modules 5 to 8', ['Strip', 'Wire', 'Tape'], [{ id: 'd', name: 'Fuse' }]]);
  assert.equal(itemRequest({ item, parts, today, oneVendor: false }).items.length, 4);
});
test('sold in packs: enough packs, and the price of one', () => {
  const f = itemRequest({ item, today, parts: [part('a', 'Nut', { qty: 120, available: 0, unit_cost: 0.1, suppliers: [{ supplier: 'Shop A', pack_qty: 50, pack_label: 'Bag of 50' }] })] });
  assert.deepEqual([f.items[0].quantity, f.items[0].unit_price, f.items[0].notes], ['3', '5', 'Bag of 50']);
});
test('a part whose stock can\'t be read says nothing about the shelf', () => {
  const f = itemRequest({ item, today, parts: [part('a', 'Nut', { known: false, available: 0 })], only: 'a' });
  assert.deepEqual([f.justification, f.items[0].quantity], ['For Weld modules 5 to 8. It needs 6.', '6']);
});
console.log(`\n${passed} passed`);
