/**
 * The same money, wherever Finances shows it: the Purchases list and its groups, each category's page, the Budget tab and
 * Funding's months all come to the same totals. Refunds, site requests, subcategories, purchases without a category or a
 * date, cancelled ones, last season, and a season with nothing in it.
 *
 *   node tests/financeAgree.test.mjs
 */
import assert from 'node:assert/strict';
import { ledgerLines, budgetTable, moneyOf, linesIn, findCategory, splitCategory, groupOf, GROUPS, nextStep, stepForAll, needsReceipt, fundingTotals, NO_CATEGORY } from '../orders/js/ledger.js';
import { budgetTree, seasonMonths, moneyIn, moneyDue, fundingSays, monthsOf } from '../orders/js/financeMath.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const cents = (n) => Math.round(n * 100) / 100;
const add = (list, f) => cents(list.reduce((t, x) => t + f(x), 0));

const own = (id, season, amount, category, dept_status, purchased_on, more = {}) => ({ id, season, amount, category, dept_status, purchased_on, description: id, ...more });
const NOW = '2026-2027';
const LAST = '2025-2026';
const purchases = [
  own('tent', NOW, '389.00', 'Operations', 'to_submit', '2026-12-21'),
  own('bearings', NOW, '236.90', 'Mechanical', 'sent', '2026-12-15'),
  own('shocks', NOW, '2480.00', 'suspension ', 'ordered', '2026-12-03'),      // another spelling
  own('tube', NOW, '742.15', 'Suspension', 'received', '2026-10-21'),
  own('refund', NOW, '-120.10', 'Suspension', 'received', '2026-11-02'),
  own('springs', NOW, '64.33', 'Springs', 'paid', '2026-09-09'),                // two levels down, no budget of its own
  own('mystery', NOW, '45.45', '', 'received', null),                          // no category, no date
  own('no cost', NOW, null, 'Mechanical', 'to_submit', '2026-12-20'),
  own('gone', NOW, '999.99', 'Mechanical', 'cancelled', '2026-12-01'),
  own('moved', NOW, null, 'Suspension', 'sent', null, { request_id: 'r2' }),   // the Treasurer counts r2 there
  own('old', LAST, '1450.00', 'Mechanical', 'paid', '2026-02-02'),
  own('old refund', LAST, '-50.00', 'Suspension', 'paid', '2026-03-02'),
];
const ask = (id, status, total, subsystem, more = {}) => ({ id, request_number: id, title: id, status, total, subsystem, season: NOW, created_at: '2026-12-10T12:00:00Z', ...more });
const requests = [
  ask('r1', 'Approved', 100.1, 'Mechanical'), ask('r2', 'Approved', 55.55, 'Operations'), ask('r3', 'Ordered', 310.4, 'Mechanical', { order: { order_date: '2026-11-11' } }),
  ask('r4', 'Received', 12.12, 'Suspension', { order: { order_date: '2026-10-10' } }), ask('r5', 'Cancelled', 500, 'Mechanical'), ask('r6', 'Submitted', 700, 'Mechanical'),
];
const amounts = { Mechanical: '6000', Suspension: '3000', Operations: '300', Aero: '3500' };
const parents = { Suspension: 'Mechanical', Springs: 'Suspension' };
const seasonOf = (season) => {
  const lines = ledgerLines({ requests: requests.filter((r) => r.season === season), purchases, field: 'subsystem', season });
  return { season, lines, table: budgetTable(lines, amounts, [], parents) };
};
const files = () => 0;

/** Everything that has to match, for a season. */
function agrees({ season, lines, table }) {
  const all = moneyOf(lines);
  const { total } = table;
  assert.deepEqual([all.spent, all.pipeline], [total.spent, total.pipeline], 'Purchases = the budget table');
  assert.equal(cents(total.budget - total.spent - total.pipeline), total.left);
  // the groups on Purchases: each purchase in one of them, and their sums make the total
  const groups = GROUPS.map(([k]) => moneyOf(lines.filter((l) => groupOf(l, files(l)) === k)));
  assert.equal(add(groups, (g) => g.total), all.total, 'the groups add up');
  assert.equal(GROUPS.reduce((t, [k]) => t + lines.filter((l) => groupOf(l, 0) === k).length, 0), lines.length);
  // the pie: its top level, and what the ring says
  const tree = budgetTree(table.rows);
  assert.equal(add(tree, (r) => r.spent), total.spent, 'the pie of what is spent');
  assert.equal(add(tree, (r) => r.pipeline), total.pipeline);
  assert.equal(add(tree, (r) => r.share), total.budget, 'the pie of the budget');
  // every category's own page: its purchases are its numbers, and its parts are the whole
  for (const r of table.rows) {
    const page = moneyOf(linesIn(lines, table.rows, r.category));
    assert.deepEqual([page.spent, page.pipeline], [r.spent, r.pipeline], `the page of ${r.category}`);
    if (r.budget !== null) assert.equal(cents(r.budget - page.total), r.left, `${r.category}: what's left`);
    const { kids, rest } = splitCategory(table.rows, r.category);
    if (!kids.length) continue;
    assert.equal(cents(add(kids, (k) => k.spent) + rest.spent), r.spent, `${r.category}: its parts, spent`);
    assert.equal(cents(add(kids, (k) => k.pipeline) + rest.pipeline), r.pipeline, `${r.category}: its parts, approved`);
    if (r.budget !== null) {
      assert.equal(cents(add(kids, (k) => k.budget || 0) + rest.budget), r.budget, `${r.category}: its parts, budget`);
      assert.equal(cents(add(kids, (k) => k.left || 0) + rest.left), r.left, `${r.category}: its parts, left`);
      assert.equal(cents(rest.budget - rest.spent - rest.pipeline - rest.unbudgeted), rest.left, `${r.category}: the rest`);
    }
  }
  // Funding: what went out, month by month, is what's spent
  const { months, none } = seasonMonths({ season, lines, ins: [], today: '2026-12-27' });
  assert.equal(cents(add(months, (m) => m.out) + none.out), total.spent, "Funding's months");
  return { all, total };
}

console.log('Finances: the same money everywhere');

test('this season: refunds, site requests, subcategories, no category, no date, cancelled', () => {
  const s = seasonOf(NOW);
  const { all, total } = agrees(s);
  // worked out by hand
  assert.equal(all.spent, cents(2480 + 742.15 - 120.1 + 64.33 + 45.45 + 310.4 + 12.12));
  assert.equal(all.pipeline, cents(389 + 236.9 + 100.1 + 55.55));
  assert.equal(all.onWay, cents(2480 + 310.4));
  assert.equal(all.count, 12, 'cancelled ones are not counted');
  assert.equal(total.budget, 9800, "Suspension's budget is part of Mechanical's");
  assert.equal(findCategory(s.table.rows, NO_CATEGORY).spent, 45.45);
  assert.equal(findCategory(s.table.rows, ' SUSPENSION').spent, cents(2480 + 742.15 - 120.1 + 64.33 + 12.12));
  assert.equal(findCategory(s.table.rows, 'Nope'), null);
  assert.equal(splitCategory(s.table.rows, 'Suspension').rest.unbudgeted, 64.33);
});

test('last season has its own numbers, a refund included', () => {
  const s = seasonOf(LAST);
  assert.equal(agrees(s).all.spent, 1400);
  assert.equal(moneyOf(linesIn(s.lines, seasonOf(NOW).table.rows, 'Mechanical')).spent, 1400, "shown on this season's page of Mechanical");
});

test('a season with nothing in it is all zeros, and only budgets', () => {
  const { all, total } = agrees({ season: '2027-2028', lines: [], table: budgetTable([], {}, [], {}) });
  assert.deepEqual([all.count, all.total, total.budget, total.left], [0, 0, 0, 0]);
  agrees({ season: '2027-2028', lines: [], table: budgetTable([], amounts, [], parents) });
});

test("Funding's headline: received, still to come, more out than in, short of the budget, and who is late", () => {
  const s = seasonOf(NOW);
  const funds = [{ id: 'a', name: 'Student Government', kind: 'University allocation', expected: 3000, received: 2000, expected_on: '2027-02-01' },
    { id: 'b', name: 'ECE department', kind: 'Department', expected: 5400, received: null, expected_on: '2026-12-01' }, { id: 'c', name: 'Steel', kind: 'In-kind (parts or services)', expected: 900, received: 900 }];
  const totals = fundingTotals(funds.filter((f) => f.id !== 'c'), 500, 250);
  const due = moneyDue(funds, 250, '2026-12-27');
  const says = fundingSays({ funding: totals, table: s.table, due, today: '2026-12-27' });
  assert.deepEqual([says.expected, says.received, says.toCome], [9150, 2500, 6650]);
  assert.equal(cents(says.received + says.toCome), says.expected);
  assert.equal(says.onHand, cents(2500 - s.table.total.spent));
  assert.equal(says.short, cents(9800 - 9150));
  assert.deepEqual(says.late, [{ source: 'ECE department', amount: 5400, days: 26 }]);
  const ins = moneyIn({ funds, payments: [], board: [{ amount: 500, paid: true, received_on: '2026-10-01' }] });
  const { months, none } = seasonMonths({ season: NOW, lines: s.lines, ins, due, today: '2026-12-27' });
  assert.equal(cents(add(months, (m) => m.in) + none.in), says.received, 'the months add up to what came in');
  assert.equal(months.length, monthsOf(NOW).length);
  // a season that's over: nothing is late (the page asks for it without a day)
  assert.deepEqual(fundingSays({ funding: totals, table: s.table, due: moneyDue(funds, 250, ''), today: '2026-12-27' }).late, []);
});

test('what each purchase needs next, and one step for several', () => {
  const { lines } = seasonOf(NOW);
  const get = (name) => lines.find((l) => l.description === name);
  const next = (name) => { const x = nextStep(get(name)); return x && [x.label, x.onRequest]; };
  assert.deepEqual(next('tent'), ['Mark sent', false]);
  assert.deepEqual(next('bearings'), ['Mark approved', false]);
  assert.deepEqual(next('shocks'), ['Mark received', false]);
  assert.deepEqual(next('r3'), ['Mark received', true]);
  assert.deepEqual([next('tube'), next('gone')], [null, null]);
  assert.equal(needsReceipt(get('tube'), 0), true);
  assert.equal(needsReceipt(get('refund'), 0), false, 'money back needs none');
  assert.equal(needsReceipt(get('tube'), 1), false);
  const some = stepForAll([get('shocks'), get('r3')]);
  assert.deepEqual([some.label, some.can.length, some.out.map((l) => l.number)], ['Mark received', 1, ['r3']]);
  assert.equal(stepForAll([get('tent'), get('shocks')]), null);
  assert.equal(stepForAll([get('r3')]), null);
});

console.log(`\n${passed} passed`);
