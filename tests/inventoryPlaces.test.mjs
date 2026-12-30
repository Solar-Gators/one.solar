/** The places drawn at the top of Inventory (orders/js/inventory/places.js). Run: node tests/inventoryPlaces.test.mjs */
import assert from 'node:assert/strict';
import { drawingOf, drawingSvg, placesOf } from '../orders/js/inventory/places.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const loc = (id, name, parent_id = null, kind = 'cabinet') => ({ id, name, code: id.toUpperCase(), parent_id, kind });
const at = (item_id, location_id, qty = 1) => ({ item_id, location_id, qty });
const items = (...ids) => ids.map((id) => ({ id }));
const show = (...a) => placesOf(...a).map((p) => `${p.name}: ${[...p.items].join(' ')}`);
const nowhere = () => null;

test('the name says what it looks like; a plain shelf when it doesn\'t', () => {
  const want = { 'Chemical cabinet': 'cabinet', 'Yellow Cabinet': 'cabinet', 'Fridge': 'cabinet', 'Battery cage': 'cage', 'Cabinet A': 'drawers', 'Cabinet 12': 'drawers', 'Screw drawers': 'drawers',
    'Safety shelf': 'shelf', 'Workbench': 'bench', 'Rest of Shop': 'bench', 'By the door': 'shelf', 'Adrawers': 'shelf', '': 'shelf' };
  for (const [name, drawing] of Object.entries(want)) assert.equal(drawingOf(name), drawing, name);
});
test('each drawing has one yellow box for low and one dashed box for out', () => {
  for (const d of ['cabinet', 'cage', 'drawers', 'shelf', 'bench']) {
    const count = (s, c) => s.split(`class="${c}"`).length - 1;
    assert.deepEqual([{}, { low: 3 }, { out: 2 }, { low: 1, out: 1 }].map((x) => { const s = drawingSvg(d, x); return [count(s, 'low'), count(s, 'out')]; }), [[0, 0], [1, 0], [0, 1], [1, 1]], d);
  }
});
test('a shelf in a cabinet counts as the cabinet, a room holds places, two places count twice, and what is used up is where it usually is', () => {
  const locations = [loc('a', 'Cabinet A', 'shop'), loc('a1', 'Shelf 1', 'a'), loc('b', 'Cage', 'shop'), loc('e', 'Empty one', 'shop'), loc('shop', 'Machine shop')];
  assert.deepEqual(show(items('x', 'y', 'z', 'w'), [at('x', 'a1'), at('y', 'a'), at('y', 'b'), at('z', 'a', 0)], locations, (i) => (i.id === 'z' ? 'b' : null)),
    ['Cabinet A: x y', 'Cage: y z', 'No place yet: w']);
});
test('one place that holds everything opens up to what is in it', () => {
  const locations = [loc('h', 'Solar house'), loc('a', 'A', 'h'), loc('b', 'B', 'h')];
  assert.deepEqual(show(items('x', 'y', 'z'), [at('x', 'a'), at('y', 'b'), at('z', 'h')], locations, nowhere), ['Solar house: z', 'A: x', 'B: y']);
});
test('nothing to choose between: no places, one place, or nothing in a place', () => {
  assert.deepEqual(show(items('x'), [], [], nowhere), []);
  assert.deepEqual(show(items('x'), [at('x', 'a')], [loc('a', 'A'), loc('b', 'B')], nowhere), []);
  assert.deepEqual(show(items('x', 'y'), [], [loc('a', 'A')], nowhere), []);
  assert.deepEqual(show(items('x', 'y'), [at('x', 'gone')], [loc('a', 'A')], () => 'gone'), [], 'a place that isn\'t there any more');
  assert.deepEqual(show(items('x', 'y'), [at('x', 'a')], [loc('a', 'A')], nowhere), ['A: x', 'No place yet: y']);
});
test('places inside each other in a circle don\'t hang the page', () => {
  assert.equal(show(items('x', 'y'), [at('x', 'a'), at('y', 'c')], [loc('a', 'A', 'b'), loc('b', 'B', 'a'), loc('c', 'C')], nowhere).length, 2);
});
console.log(`\n${n} passed`);
