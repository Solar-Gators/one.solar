/** A part's page: its last 30 days (orders/js/inventory/pace.js). Run: node tests/inventoryPace.test.mjs */
import assert from 'node:assert/strict';
import { pace, ticks, inDays, dayBefore } from '../orders/js/inventory/pace.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const today = '2026-12-29';
const use = (qty, day, sub = 'Battery Pack', more = {}) => ({ kind: 'consume', qty: -qty, occurred_on: day, location_id: 'a', status: 'available', subsystem_name: sub, division_id: 'd', ...more });
const uses = [use(24, '2026-12-28'), use(40, '2026-12-26', 'Structures'), use(30, '2026-12-17', 'Suspension'), use(36, '2026-12-11'), use(20, '2026-12-06', 'Cockpit')];

test('the line goes down to what there is, and says when it reaches the amount to keep', () => {
  const p = pace({ have: 190, keep: 100, moves: uses, today });
  assert.equal(p.points.length, 31);
  assert.deepEqual([p.points[0], p.points.at(-1)], [{ day: '2026-11-29', n: 340 }, { day: today, n: 190 }]);
  assert.equal(p.points.find((x) => x.day === '2026-12-10').n, 320);
  assert.equal(p.points.find((x) => x.day === '2026-12-11').n, 284);
  assert.deepEqual([p.used, p.to, p.days], [150, 100, 18]);
  assert.deepEqual(p.by.map((g) => [g.name, g.n]), [['Battery Pack', 60], ['Structures', 40], ['Suspension', 30], ['Cockpit', 20]]);
});
test('no sentence with fewer than three uses, for a new part, or with nothing left', () => {
  assert.equal(pace({ have: 190, keep: 100, moves: uses.slice(0, 2), today }).days, null);
  assert.equal(pace({ have: 190, keep: 100, moves: uses.slice(0, 3), today, made: '2026-12-20' }).days, null);
  assert.equal(pace({ have: 190, keep: 100, moves: uses, today, made: '2026-12-29' }).days, 13);   // in use before it was listed
  assert.equal(pace({ have: 0, keep: 100, moves: uses, today }).days, null);
});
test('without an amount to keep, or already under it: when it runs out', () => {
  assert.deepEqual([pace({ have: 50, moves: uses, today })].map((p) => [p.to, p.days]), [[0, 10]]);
  assert.deepEqual([pace({ have: 50, keep: 100, moves: uses, today })].map((p) => [p.to, p.days]), [[0, 10]]);
});
test('put back and undone don\'t count as used; older ones and what is set aside don\'t either', () => {
  const p = pace({ have: 100, today, moves: [use(10, '2026-12-20'), { ...use(-4, '2026-12-21'), kind: 'return' }, use(5, '2026-12-22'), use(-5, '2026-12-22', 'Battery Pack', { reversal: true }), use(9, '2026-11-01')] });
  assert.deepEqual([p.used, p.by.length, p.days], [6, 1, null]);
  assert.equal(p.points[0].n, 106);
  assert.equal(pace({ have: 5, today, moves: [use(-3, '2026-12-22', '', { status: 'quarantine', kind: 'quarantine' })] }).moved, false);
});
test('used straight from a delivery counts as used, but never was on the shelf', () => {
  const p = pace({ have: 5, today, moves: [use(3, '2026-12-22', '', { kind: 'direct_use', location_id: null, status: null, division_id: null })] });
  assert.deepEqual([p.moved, p.used, p.by[0].name], [false, 3, 'General shop']);
});
test('round numbers beside the chart, none on the dashed line', () => {
  assert.deepEqual(ticks(340, 100), [0, 200, 300]);
  assert.deepEqual(ticks(3), [0, 1, 2, 3]);
  assert.deepEqual(ticks(0), [0]);
  assert.deepEqual(['', 0, 1, 18, 90].slice(1).map(inDays), ['less than a day', 'about 1 day', 'about 18 days', 'about 3 months']);
  assert.equal(dayBefore(today), '2026-11-29');
});
console.log(`\n${n} passed`);
