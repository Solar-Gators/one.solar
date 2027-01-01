/**
 * Inventory made simple (orders/js/inventory/simple.js): what − takes, what counts as low, when something runs out,
 * and which catalog item an ordered line is.
 *
 *   node tests/inventorySimple.test.mjs
 */
import assert from 'node:assert/strict';
import { isChemical, soundsLikeChemical, guessUnit, plainQty, takeFrom, putInto, oneLess, forecast, roughly, level, matchLine, unitsPer, datedLot, typedAddress, typedBefore, batchDate, batchWords, batchesToSay, placeCode, orderedThatFit } from '../orders/js/inventory/simple.js';
import { PRESETS, presetsLeft, presetNamed } from '../orders/js/inventory/presets.js';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { console.error(`  ✗ ${name}\n    ${err.message}`); process.exitCode = 1; }
}
const TODAY = '2027-02-01';
const item = (o = {}) => ({ id: 'i', name: 'Thing', unit: 'ea', available: 5, on_order: 0, reorder_point: null, default_location_id: null, status: 'active', ...o });

test('chemicals: by category first, by name when there is no category', () => {
  for (const c of ['Adhesives & Epoxies', 'Fillers & Fairing Compounds', 'Hardeners & Catalysts', 'Lubricants & Fluids', 'Primers & Coatings',
    'Release Agents & Mold Polish', 'Solvents, Cleaners & Acids', 'Finishing Coats', 'Gelcoat', 'Resins & Hardeners', 'Silicone Rubber (Mold Making)', 'Chemicals']) {
    assert.ok(isChemical(item(), c), c);
  }
  assert.ok(!isChemical(item({ name: 'White rag box' }), 'Supplies'));
  assert.ok(!isChemical(item({ name: 'Epoxy mixing cups' }), 'Supplies'), 'its category wins over its name');
  assert.ok(isChemical(item({ hazardous: true }), 'Supplies'));
  assert.ok(soundsLikeChemical('Isopropyl alcohol 99%') && soundsLikeChemical('WD-40 spray') && !soundsLikeChemical('M3x8 socket head cap screw'));
});

test('one tap finishes an open container first', () => {
  assert.equal(oneLess(item({ available: 8.5 })), 0.5);
  assert.equal(oneLess(item({ available: 8 })), 1);
  assert.equal(oneLess(item({ available: 0.33 })), 0.33);
  assert.equal(oneLess(item({ available: 2.5, unit: 'm' })), 1);
});

test('− takes the soonest expiry, never an expired or set-aside lot', () => {
  const lots = new Map([['old', { id: 'old', expires_on: '2027-01-01', condition: 'good' }], ['soon', { id: 'soon', expires_on: '2027-03-01', condition: 'good' }], ['late', { id: 'late', expires_on: '2028-01-01', condition: 'good' }]]);
  const s = (id, lot_id, o = {}) => ({ id, item_id: 'i', location_id: 'A', lot_id, status: 'available', qty: 1, ...o });
  const got = takeFrom(item(), [s(1, 'late'), s(2, 'old'), s(3, 'soon'), s(4, 'soon', { status: 'quarantine' }), s(5, 'late', { qty: 0 }), s(6, null, { item_id: 'other' })], lots, TODAY);
  assert.deepEqual(got.map((x) => x.id), [3, 1]);
});

test('+ goes to its usual place, or where it is or was, or asks', () => {
  const st = [{ item_id: 'i', location_id: 'A', status: 'available', qty: 1 }, { item_id: 'i', location_id: 'B', status: 'available', qty: 4 }];
  assert.equal(putInto(item({ default_location_id: 'Z' }), st), 'Z');
  assert.equal(putInto(item(), st), 'B');
  assert.equal(putInto(item(), [{ ...st[0], qty: 0 }]), 'A');
  assert.equal(putInto(item(), []), null);
});

test('running out: needs three uses over two weeks; put-backs and undone uses count off', () => {
  const use = (occurred_on, qty = -1, o = {}) => ({ kind: 'consume', qty, occurred_on, ...o });
  assert.equal(forecast(item(), [], TODAY), null);
  assert.equal(forecast(item(), [use('2027-01-04'), use('2027-01-10')], TODAY), null, 'two uses');
  assert.equal(forecast(item(), [use('2027-01-29'), use('2027-01-30'), use('2027-01-31')], TODAY), null, 'three days');
  const four = [use('2027-01-04'), use('2027-01-11'), use('2027-01-18'), use('2027-01-25')];   // 4 in 28 days
  assert.deepEqual(forecast(item({ available: 5 }), four, TODAY), { perWeek: 1, days: 35 });
  assert.equal(forecast(item(), [...four, { kind: 'consume', qty: 1, occurred_on: '2027-01-25', reversal: true }, { kind: 'return', qty: 1, occurred_on: '2027-01-26' }], TODAY).days, 70);
  assert.equal(forecast(item(), [{ kind: 'receive', qty: 50, occurred_on: '2027-01-01' }], TODAY), null);
  assert.deepEqual([0.5, 1, 5, 21, 90].map(roughly), ['less than a day', 'about 1 day', 'about 5 days', 'about 3 weeks', 'about 3 months']);
});

test('Good, Low and Out; what is already coming is not ordered again', () => {
  assert.equal(level(item({ available: 0 })).label, 'Out');
  assert.equal(level(item({ available: 2, reorder_point: 2 })).key, 'low');
  assert.equal(level(item({ available: 3, reorder_point: 2 })).key, 'ok');
  assert.equal(level(item({ available: 3 }), { days: 10 }).key, 'low');
  assert.deepEqual(level(item({ available: 1 })), { key: 'ok', label: 'Last one', coming: false });
  assert.equal(level(item({ available: 0, on_order: 4, reorder_point: 2 })).coming, true);
  assert.equal(level(item({ available: 0, on_order: 1, reorder_point: 2 })).coming, false, 'not enough ordered');
});

test('an ordered line: its link, one part-number match, or exactly the same name; never a near miss', () => {
  const items = [item({ id: 'a', name: 'Acetone (1 gal)' }), item({ id: 'b', name: 'PL 3X (10 oz)' }), item({ id: 'c', name: 'PL 3X (28 oz)' }), item({ id: 'd', name: 'Old', status: 'archived' })];
  assert.equal(matchLine({ item_name: 'x', link: { item_id: 'c' } }, items), 'c');
  assert.equal(matchLine({ item_name: 'x', suggest: [{ item_id: 'b' }] }, items), 'b');
  assert.equal(matchLine({ item_name: 'x', suggest: [{ item_id: 'b' }, { item_id: 'c' }] }, items), null);
  assert.equal(matchLine({ item_name: 'acetone, 1 GAL' }, items), 'a');
  assert.equal(matchLine({ item_name: 'PL 3X' }, items), null);
  assert.equal(matchLine({ item_name: 'Old' }, items), null);
  assert.equal(matchLine({ item_name: '' }, items), null);
});

test('what is on order is found by its name in any form and order, else by the title of its request', () => {
  const l = (request_number, title, item_name, more = {}) => ({ request_number, title, item_name, status: 'Ordered', part_number: '', vendor: 'V', ...more });
  const lines = [l('S1', 'Cell spacers', '3D printed cell spacer'), l('S1', 'Cell spacers', 'Kapton tape'), l('S2', 'Fan mount', 'M4 inserts', { part_number: '94180A' }), l('S2', 'Fan mount', 'PETG'), l('S3', 'Cell spacers', 'Old', { status: 'Received' })];
  const loose = [{ request_number: 'S4', title: 'Brake order', vendor: 'V', lines: ['Batteries'] }];
  const find = (q) => orderedThatFit(q, { lines, loose }).map((x) => [x.number, x.name, x.title].filter(Boolean).join('|'));
  for (const q of ['cell spacers', 'spacers cell', 'Spacer', 'printed spacers', 'cell spac']) assert.deepEqual(find(q), ['S1|3D printed cell spacer'], q);
  assert.deepEqual(find('fan mounts'), ['S2|M4 inserts|Fan mount', 'S2|PETG|Fan mount']);
  assert.deepEqual(find('mount petg'), ['S2|PETG|Fan mount']);
  assert.deepEqual(find('94180'), ['S2|M4 inserts']);
  assert.deepEqual(find('battery'), ['S4|Batteries']);
  assert.deepEqual(find('brakes'), ['S4|Batteries|Brake order']);
  for (const q of ['', '  ', 'old', 'cell banana', '-']) assert.deepEqual(find(q), [], q);
  assert.deepEqual(orderedThatFit('x', {}), []);
});

test('packs: the line\'s own link, else the pack size saved with the part number, else one for one', () => {
  const suggest = [{ item_id: 'a', pack_qty: 100 }, { item_id: 'b', pack_qty: 12 }];
  assert.equal(unitsPer({ suggest }, 'a'), 100);
  assert.equal(unitsPer({ suggest }, 'b'), 12);
  assert.equal(unitsPer({ suggest }, 'c'), 1);
  assert.equal(unitsPer({ link: { item_id: 'a', units_per: 50 } }, 'a'), 50);
  assert.equal(unitsPer({ link: { item_id: 'a', units_per: 50 } }, 'c'), 1);
  assert.equal(unitsPer({}, 'a'), 1);
});

test('More details: what was typed in the short form goes along, and nothing that is empty', () => {
  const typed = { name: 'Brake fluid & more', qty: '3', unit: 'can', place: '', expires: '2028-01-01', chem: true, other: 'x' };
  const to = typedAddress(typed);
  assert.match(to, /^#\/inventory\/items\/new\/details\?/);
  assert.deepEqual(typedBefore(new URLSearchParams(to.split('?')[1])), { name: 'Brake fluid & more', qty: '3', unit: 'can', expires: '2028-01-01', chem: '1' });
  assert.equal(typedAddress({ name: ' ' }), '#/inventory/items/new/details');
});

test('batches to check: not again what the row of the item says; another date, a test or damage still is', () => {
  const lot = (lot_id, item_id, more) => ({ lot_id, item_id, condition: 'good', expires_on: null, retest_on: null, ...more });
  const lots = [lot(1, 'low', { expires_on: '2027-02-03' }), lot(2, 'low', { expires_on: '2027-02-10' }), lot(3, 'low', { expires_on: '2027-02-03', condition: 'damaged' }),
    lot(4, 'low', { expires_on: '2027-02-03', retest_on: '2027-02-01' }), lot(5, 'fine', { expires_on: '2027-02-03' })];
  const said = (id) => ({ low: '2027-02-03' })[id];
  assert.deepEqual(batchesToSay(lots, said).map((l) => l.lot_id), [2, 3, 4, 5]);
  assert.deepEqual(batchesToSay(lots.slice(0, 1), said), []);
  assert.deepEqual([...lots.slice(1, 4), lot(6, 'x', { expires_on: '2027-01-02' }), lot(7, 'x', { retest_on: '2027-01-02' })].map((l) => batchWords(l, '2027-01-10', (d) => d)),
    ['expire 2027-02-10', 'marked damaged', 'to test again by 2027-02-01', 'expired 2027-01-02', 'due for a test since 2027-01-02']);
  assert.deepEqual([batchDate(lots[0]), batchDate(lots[3])], [['2027-02-03', 'expires'], ['2027-02-01', 'test']]);
});

test('words, units, lots and place codes', () => {
  assert.deepEqual([plainQty(3, 'bottle'), plainQty(1, 'can'), plainQty(8.5, 'ea'), plainQty(0.33, 'ea'), plainQty(2, 'box')], ['3 bottles', '1 can', '8.5', '0.33', '2 boxes']);
  assert.deepEqual(['WD-40 spray', 'Acetone', 'Thermal paste tube', 'Bracket'].map(guessUnit), ['can', 'bottle', 'tube', 'ea']);
  assert.deepEqual(datedLot(TODAY, '2028-01-01'), { lot_code: 'In 2027-02-01, exp 2028-01-01', expires_on: '2028-01-01' });
  assert.equal(datedLot(TODAY, '').lot_code, 'In 2027-02-01');
  assert.equal(placeCode('Yellow Chemical Cabinet'), 'YELLOW-CHEMICAL-CABINET');
  assert.match(placeCode('The very long name of a shelf in the back'), /^[A-Z0-9][A-Z0-9._-]{0,23}$/);
});

test('the ready-made items: complete, no repeats, and only what is not in inventory yet', () => {
  assert.equal(PRESETS.length, 46);
  assert.equal(new Set(PRESETS.map((p) => p.name.toLowerCase())).size, 46);
  for (const p of PRESETS) {
    assert.ok(p.name.length <= 120 && p.place && p.category && ['ea', 'can', 'roll', 'box'].includes(p.unit), p.name);
    assert.match(placeCode(p.place), /^[A-Z0-9][A-Z0-9._-]{0,23}$/);
    assert.equal(isChemical(item({ name: p.name, hazardous: p.chemical }), p.category), p.category !== 'Supplies', p.name);
  }
  const left = presetsLeft([item({ name: 'spackle' }), item({ name: 'WD-40 spray (12 oz)' })]);
  assert.equal(left.length, 44);
  assert.equal(presetNamed('wd-40 SPRAY (12 oz)').category, 'Lubricants & Fluids');
  assert.equal(presetNamed('nothing like it'), null);
});

console.log(`${passed} checks passed`);
