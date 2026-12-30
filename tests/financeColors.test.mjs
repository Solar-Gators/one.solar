/** The colors of Finances' categories (orders/js/financeColors.js): divisions have theirs, and a category keeps its own everywhere.   node tests/financeColors.test.mjs */
import assert from 'node:assert/strict';
import { categoryColors } from '../orders/js/financeColors.js';
import { budgetTable, NO_CATEGORY } from '../orders/js/ledger.js';
import { moneyFlow } from '../orders/js/financeMath.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const divisions = [{ id: 'id-e', name: 'Electrical', color: '#f5c400' }, { id: 'id-a', name: 'Aerostructures', color: '#0021a5' }, { id: 'id-v', name: 'Vehicle Dynamics', color: '#fa4616' }, { id: 'id-n', name: 'Business', color: null }];
const org = { subsystems: [{ name: 'Battery', division_id: 'id-e' }, { name: 'Solar Array', division_id: 'id-e' }, { name: 'Suspension', division_id: 'id-v' }, { name: 'Brakes', division_id: 'id-v' }, { name: 'Steering', division_id: 'id-v' }, { name: 'Wheels', division_id: 'id-v' }, { name: 'Outreach', division_id: 'id-n' }] };
const table = (amounts, { parents = {}, spent = {} } = {}) => budgetTable(Object.entries(spent).map(([category, amount]) => ({ category, amount, status: 'received' })), amounts, [], parents).rows;
const tones = (amounts, more = {}, rows = null) => Object.fromEntries(categoryColors({ budgets: { amounts, parents: more.parents }, org, divisions, ...more })(rows || table(amounts, more)).map((r) => [r.category, r.tone]));

await test('a division has its color, and nothing else beside it does: not even its own subsystems', () => {
  assert.deepEqual(tones({ Travel: '900', Electrical: '500', Battery: '400', Food: '300' }), { Electrical: 1, Travel: 2, Battery: 3, Food: 4 });
  assert.equal(tones({ Travel: '900', ' vehicle dynamics': '1' })[' vehicle dynamics'], 5, 'spaces and capitals make no difference');
});
await test('a division written a little differently is still that division, this season and in an earlier one', () => {
  assert.deepEqual(tones({ Extraneous: '900', 'Aero-Structures': '500', 'vehicle  dynamics': '400', Electricals: '300' }), { Extraneous: 2, 'Aero-Structures': 4, 'vehicle  dynamics': 5, Electricals: 1 });
  // earlier, Extraneous was the biggest and the division was written another way
  const then = tones({ Extraneous: '9', 'Aero-Structures': '5' }, {}, table({ Extraneous: '9000', 'Aero Structures': '20', Travel: '10' }));
  assert.equal(then['Aero Structures'], 4);
  assert.ok(![0, 4].includes(then.Extraneous) && ![0, 4, then.Extraneous].includes(then.Travel));
  const renamed = tones({ Extraneous: '9', 'Aero-Structures': '5' }, { nowCalled: (n) => (n === 'Aero' ? 'Aero-Structures' : n) }, table({ Aero: '20', Extraneous: '1' }));
  assert.equal(renamed.Aero, 4, 'and one that had another name then');
  assert.equal(tones({ 'Aero parts': '5' })['Aero parts'], 1, 'only a name that is the same, not one that starts the same');
});
await test('subsystems have shades of their division\'s color when it isn\'t a category; the fourth has another color', () => {
  const t = tones({ Suspension: '900', Brakes: '800', Steering: '700', Wheels: '600', 'Solar Arrays': '500', Travel: '400' });
  assert.deepEqual([t.Suspension, t.Brakes, t.Steering, t['Solar Arrays']], [5, '5b', '5c', 1]);
  assert.deepEqual([t.Wheels, t.Travel], [2, 3]);
  assert.equal(tones({ Outreach: '5' }).Outreach, 1, 'a division without a color says nothing');
});
await test('six have a color, the biggest first; a division always has its own; "No category" never has one', () => {
  const amounts = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((n, i) => [n, String(900 - i * 100)]));
  const plainOnes = tones(amounts);
  assert.deepEqual(Object.keys(amounts).map((n) => plainOnes[n]), [1, 2, 3, 4, 5, 6, 0, 0]);
  const t = tones({ ...amounts, Electrical: '10' });
  assert.deepEqual([t.A, t.E, t.F, t.Electrical], [2, 6, 0, 1]);
  assert.equal(tones({ A: '10' }, {}, table({ A: '10' }, { spent: { '': 50 } }))[NO_CATEGORY] || 0, 0);
});
await test('another season: the same category has the same color, whatever its budget was and whatever it was called', () => {
  const now = { Travel: '900', Food: '800', Tools: '700' };
  const then = table({ Tools: '5000', Trips: '20', Paint: '6000', Food: '1' });
  assert.deepEqual(tones(now, { nowCalled: (n) => (n === 'Trips' ? 'Travel' : n) }, then), { Tools: 3, Trips: 1, Paint: 4, Food: 2 });
  // a division that was a category then keeps its color, so what has that tone now gets another one there
  const old = tones(now, {}, table({ Electrical: '10', Travel: '900', Food: '800' }));
  assert.deepEqual([old.Electrical, old.Food], [1, 2]);
  assert.ok(old.Travel && ![1, 2].includes(old.Travel));
});
await test('what is under a category has its color, a division there its own, and the cash flow says the same', () => {
  const parents = { Motor: 'Car', 'Vehicle Dynamics': 'Car' };
  const amounts = { Car: '900', Motor: '100', 'Vehicle Dynamics': '200', Travel: '50' };
  const rows = categoryColors({ budgets: { amounts, parents }, org, divisions })(table(amounts, { parents }));
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.category, r.tone])), { Car: 1, Motor: 1, 'Vehicle Dynamics': 5, Travel: 2 });
  const flow = moneyFlow({ funds: [], table: { rows, total: {} }, plan: true });
  assert.deepEqual(flow.outs.map((x) => [x.key, x.tone, x.kids.map((k) => k.tone)]), [['Car', 1, [5, 1]], ['Travel', 2, []]]);
});
await test('without the divisions, or when they can\'t be read, the biggest six', () => {
  assert.deepEqual(categoryColors({ budgets: { amounts: { A: '2', B: '1' } } })(table({ A: '2', B: '1' })).map((r) => r.tone), [1, 2]);
});

console.log(process.exitCode ? 'Some tests failed.' : `  ${passed} passed`);
