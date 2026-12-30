/** Count a shelf: what there is to count and what is done (orders/js/inventory/shelfCount.js). Run: node tests/shelfCount.test.mjs */
import assert from 'node:assert/strict';
import { countLists, nameAndSize, stepped } from '../orders/js/inventory/shelfCount.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const now = Date.parse('2026-12-29T12:00:00Z');
const presets = [
  { name: 'Filler (with hardener) (7 lb)', place: 'Yellow Cabinet', category: 'Fillers', unit: 'ea', notes: 'x', last: 2 },
  { name: 'Resin (8.1 lb)', place: 'Yellow Cabinet', category: 'Resins', unit: 'ea', notes: '', last: 'almost none' },
  { name: 'Rags', place: 'Rest of Shop', category: 'Supplies', unit: 'box', notes: '', last: 7 }];
const item = (id, name, more = {}) => ({ id, name, unit: 'ea', status: 'active', default_location_id: 'y', category_id: null, unit_cost: null, count_class: 'C', ...more });
const lists = (more) => countLists({ presets, items: [], stock: [], locations: [], now, ...more });

test('before anything is counted: last time\'s list by place, with last time\'s number', () => {
  const l = lists();
  assert.deepEqual(l.map((p) => [p.name, p.id, p.lines.length]), [['Yellow Cabinet', null, 2], ['Rest of Shop', null, 1]]);
  assert.deepEqual([l[0].lines[0].name, l[0].lines[0].size, l[0].lines[0].last, l[0].lines[1].last], ['Filler (with hardener)', '7 lb', 2, 'almost none']);
});
test('what was added is done, also after the page is opened again, and keeps its place in the list', () => {
  const l = lists({ items: [item('r', 'resin 8.1 lb', { category_id: 'c' })], counted: { r: '2026-12-20T00:00:00Z' }, categories: [{ id: 'c', name: 'Resins' }],
    locations: [{ id: 'y', name: 'Yellow cabinet' }], stock: [{ item_id: 'r', location_id: 'y', status: 'available', qty: 0.25 }] });
  assert.deepEqual(l[0].lines.map((x) => [x.name, x.done, x.qty]), [['Filler (with hardener)', false, null], ['resin 8.1 lb', true, 0.25]]);
  assert.equal(l[0].id, 'y');
});
test('a month later the shelf can be counted again; a line counted since then is done', () => {
  const more = { presets: [], items: [item('a', 'Tape'), item('b', 'Glue')], locations: [{ id: 'y', name: 'Y' }], stock: [{ item_id: 'a', location_id: 'y', status: 'available', qty: 3 }] };
  assert.deepEqual(lists({ ...more, counted: { 'a@y': '2026-12-28T00:00:00Z', 'b@y': '2026-10-01T00:00:00Z' } })[0].lines.map((x) => [x.name, x.last, x.done]), [['Tape', 3, true], ['Glue', 0, false]]);
});
test('the number of something expensive is hidden, and every number when counts are blind', () => {
  const more = { presets: [], locations: [{ id: 'y', name: 'Y' }], items: [item('a', 'Motor', { unit_cost: '900' }), item('b', 'Cells', { count_class: 'A' }), item('c', 'Tape', { unit_cost: 4 })] };
  assert.deepEqual(lists(more)[0].lines.map((x) => x.hidden), [true, true, false]);
  assert.deepEqual(lists({ ...more, blind: true })[0].lines.map((x) => x.hidden), [true, true, true]);
});
test('something in two places is counted in each; set aside, archived things and removed places aren\'t', () => {
  const l = lists({ presets: [], items: [item('a', 'Tape'), item('z', 'Old', { status: 'archived' })], locations: [{ id: 'y', name: 'Y' }, { id: 'w', name: 'W' }, { id: 'x', name: 'X', archived_at: 'x' }],
    stock: [{ item_id: 'a', location_id: 'w', status: 'available', qty: 1 }, { item_id: 'a', location_id: 'w', status: 'quarantine', qty: 5 }] });
  assert.deepEqual(l.map((p) => [p.name, p.lines.map((x) => x.last)]), [['Y', [0]], ['W', [1]]]);
});
test('a counted one keeps its spot among last time\'s list', () => {
  const two = [{ ...presets[0], name: 'B' }, { ...presets[0], name: 'A' }];
  assert.deepEqual(lists({ presets: two, items: [item('b', 'B', { category_id: 'c' })], categories: [{ id: 'c', name: 'Fillers' }], locations: [{ id: 'y', name: 'Yellow Cabinet' }], counted: { b: '2026-12-28T00:00:00Z' } })[0].lines.map((x) => [x.name, x.done]), [['B', true], ['A', false]]);
});
test('names and steps', () => {
  assert.deepEqual([nameAndSize('Spackle'), nameAndSize('Tacky tape (rolls)')], [['Spackle', ''], ['Tacky tape (rolls)', '']]);
  assert.deepEqual([stepped('', 8, -1), stepped('', 8.5, -1), stepped('9', 8, 1), stepped('', 'almost none', 1), stepped('0', 1, -1), stepped('', undefined, 1)], [7, 8, 10, 1, 0, 1]);
});
console.log(`\n${n} passed`);
