/** The sums behind Finances → Budget and Funding (financeMath.js), and dated payments into a funding source (104).   node tests/financeFlow.test.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { budgetTree, seasonGone, seasonOn, setSeasonStart, moneyIn, moneyDue, monthsOf, seasonMonths, moneyFlow } from '../orders/js/financeMath.js';
import { budgetTable } from '../orders/js/ledger.js';
import { freshDb } from './support/supabase-stub.mjs';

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
const S = '2026-2027';
const TODAY = '2026-12-24';
const line = (date, amount, status = 'received') => ({ date, amount, status });

await test('budget as a tree for the charts: adds up to the table\'s total, a group without its own budget counts its sub-budgets', () => {
  const amounts = { Aero: '900', Cells: '300', BMS: '200', Molds: '100' };
  const table = budgetTable([{ category: 'BMS', amount: 50, status: 'received' }], amounts, [], { Cells: 'Battery', BMS: 'Battery', Molds: 'Aero', Resin: 'Molds' });
  const tree = budgetTree(table.rows);
  assert.deepEqual(tree.map((r) => [r.category, r.share, r.spent, r.kids.map((k) => k.category)]), [['Aero', 900, 0, ['Molds']], ['Battery', 500, 50, ['Cells', 'BMS']]]);
  assert.deepEqual(tree[0].kids[0].kids.map((k) => k.category), ['Resin']);
  assert.equal(tree.reduce((t, r) => t + r.share, 0), table.total.budget);
});

await test('the whole season: every budget next to everything expected, never less than what is spent or approved, and what that leaves', () => {
  const amounts = { Aero: '900', Battery: '500', Cells: '300', Tools: '100' };
  const table = budgetTable([{ category: 'Cells', amount: 120, status: 'received' }, { category: 'Tools', amount: 150, status: 'received' }, { category: 'Aero', amount: 1000, status: 'approved', upcoming: true }], amounts, [], { Cells: 'Battery' });
  const f = [{ id: 'a', name: 'University', kind: 'Department', expected: 2000, received: 500 }];
  const flow = moneyFlow({ funds: f, table, plan: true });
  const by = Object.fromEntries(flow.outs.map((x) => [x.key, [x.amount, x.next]]));
  assert.deepEqual([by.Battery, by.Tools], [[120, 380], [150, 0]]);
  assert.equal(by.Aero[0] + by.Aero[1] >= 900, true);
  const planned = flow.outs.reduce((s, x) => s + x.amount + (x.next || 0), 0);
  assert.equal(flow.leftDue, 2000 - planned);
  assert.equal(moneyFlow({ funds: [{ ...f[0], expected: 1000 }], table, plan: true }).gap, planned - 1000);
  assert.equal(moneyFlow({ funds: f, table }).planned, undefined, 'so far is as it was');
});

await test('the whole season with refunds, money approved without a budget, parts over their group, and nothing on one side', () => {
  const paid = (category, amount, status = 'received') => ({ category, amount, status });
  const plan = (lines, amounts, parents = {}, funds = [{ id: 'a', name: 'University', kind: 'Department', expected: 2000, received: 500 }]) => moneyFlow({ funds, table: budgetTable(lines, amounts, [], parents), plan: true });
  const out = (flow, key) => flow.outs.find((x) => x.key === key);
  const end = (flow) => Math.round((flow.leftDue - flow.gap) * 100) / 100;
  // more back than bought: the budget is still there to spend, and what came back with it
  assert.equal(end(plan([paid('Aero', -50)], { Aero: '900' })), 1100);
  // approved, no budget
  const loose = plan([paid('Food', 30, 'approved'), paid('Tape', -20)], { Aero: '900' });
  assert.deepEqual([out(loose, 'Food').amount, out(loose, 'Food').next, out(loose, 'Food').past, end(loose)], [0, 30, 0, 1090]);
  // approved past its budget
  assert.deepEqual((({ amount, next, past }) => [amount, next, past])(out(plan([paid('Aero', 100), paid('Aero', 1000, 'approved')], { Aero: '900' }), 'Aero')), [100, 1000, 200]);
  // a group with a budget keeps to it, whatever its parts add up to; one without is its parts, and one part doesn't use another's
  const own = out(plan([paid('Cells', 450)], { Battery: '500', Cells: '300', BMS: '400' }, { Cells: 'Battery', BMS: 'Battery' }), 'Battery');
  assert.deepEqual([own.amount, own.next, own.past, own.kids.map((k) => k.past)], [450, 50, 0, [0, 150]]);
  assert.ok(own.kids.reduce((t, k) => t + k.amount + k.next, 0) * own.squeeze <= 500.01);
  const parts = out(plan([paid('Cells', 500)], { Cells: '300', BMS: '200' }, { Cells: 'Battery', BMS: 'Battery' }), 'Battery');
  assert.deepEqual([parts.amount, parts.next, parts.budget, parts.past], [500, 200, 500, 200]);
  // last season's shortfall is paid from this one
  assert.equal(end(plan([], { Aero: '900' }, {}, [{ id: 'a', name: 'University', expected: 2000, received: 500 }, { id: 'b', name: 'Left over', expected: -100, received: -100 }])), 1000);
  const [broke, empty] = [plan([], { Aero: '900' }, {}, []), plan([], {}, {}, [])];
  assert.deepEqual([broke.gap, broke.ins.length, broke.total], [900, 0, 900]);
  assert.equal(empty.total, 0);
});

await test('no category looks like money in (green) or over budget (red), and only the owner\'s yellow and orange come near a warning, in light and dark', () => {
  const css = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const [kit, own] = [css('../shared/onesolar.css'), css('../orders/css/styles.css')];
  for (let n = 0; n <= 6; n += 1) assert.ok(own.includes(`--pie-${n}: var(--tone-${n});`), `the pictures use tone ${n}`);
  /** The hex values a name has: light, then dark. */
  const both = (text, name) => [...text.matchAll(new RegExp(`--${name}: (#[0-9a-f]{6});`, 'g'))].map((m) => m[1]);
  const lab = (hex) => {   // OKLab, where equal steps look equally far apart
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const [l, m, s] = [0.4122 * r + 0.5363 * g + 0.0514 * b, 0.2119 * r + 0.6807 * g + 0.1074 * b, 0.0883 * r + 0.2817 * g + 0.63 * b].map(Math.cbrt);
    return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
  };
  for (const [i, mode] of ['light', 'dark'].entries()) {
    const status = ['green', 'red', 'amber'].map((n) => [n, both(kit, n)[i]]);
    for (const n of [1, 2, 3, 4, 5, 6].flatMap((t) => [t, `${t}b`, `${t}c`])) {
      const pie = Number(n) ? both(kit, `tone-${n}`) : both(own, `pie-${n}`);
      assert.equal(pie.length, 2, `--pie-${n} has a light and a dark value`);
      for (const [name, hex] of status) {
        const [a, b] = [lab(pie[i]), lab(hex)];
        const far = 100 * Math.hypot(...a.map((v, k) => v - b[k]));
        if (n === 5 && name === 'red') { assert.ok(far > 9, `orange ${pie[i]} is too close to red (${mode}): ${far.toFixed(1)} apart`); continue; }   // UF orange is the owner's choice (2026-12-29); its shades go lighter and browner
        if (name === 'amber' && [1, 5].includes(parseInt(n, 10))) continue;
        assert.ok(far > 13.5, `--pie-${n} ${pie[i]} is too close to ${name} ${hex} (${mode}): ${far.toFixed(1)} apart`);
      }
    }
  }
});

await test('how much of the season has gone: August to July, 0 to 1', () => {
  assert.equal(seasonGone(S, '2026-08-01'), 0);
  assert.equal(seasonGone(S, '2030-01-01'), 1);
  assert.ok(Math.abs(seasonGone(S, TODAY) - 145 / 365) < 1e-9);
  assert.equal(seasonGone('Blaze', TODAY), null);
});

const card = (amount, paid, received_on = null, inKind = false) => ({ amount, paid, received_on, inKind });
const funds = [
  { id: 'a', name: 'University', kind: 'University allocation', expected: 20000, received: 9000, received_on: '2026-09-02', expected_on: '2026-10-01', sponsorIn: 1000, sponsorCards: [card(1000, true, '2026-11-05'), card(500, false)] },
  { id: 'b', name: 'College', kind: 'Department', expected: 5000, received: null, expected_on: '2027-02-01' },
  { id: 'k', name: 'Parts', kind: 'In-kind (parts or services)', expected: 900, received: 500 },
];
const payments = [{ fund_id: 'a', amount: '4000', received_on: '2026-10-10' }];
const ins = moneyIn({ funds, payments, board: [card(700, true), card(400, false), card(300, true, null, true)] });
const due = moneyDue(funds, 400, TODAY);
await test('money in, a line per payment: the total is still each source\'s received; never donated parts', () => {
  assert.deepEqual(ins.map((x) => [x.source, x.amount, x.date]), [['University', 4000, '2026-10-10'], ['University', 5000, '2026-09-02'], ['University', 1000, '2026-11-05'], ['Sponsors board', 700, null]]);
});
await test('money still to come, late or not', () => {
  assert.deepEqual(due.map((x) => [x.source, x.amount, x.late]), [['University', 10000, true], ['College', 5000, false], ['Sponsors board', 400, false]]);
});
await test('a season by month: August to July, what has no date kept apart, dates outside it in the first or last month', () => {
  assert.deepEqual([monthsOf(S)[0], monthsOf(S)[4], monthsOf(S)[5], monthsOf(S)[11], monthsOf('Blaze').length], ['2026-08', '2026-12', '2027-01', '2027-07', 0]);
  const { months, none } = seasonMonths({ season: S, ins, due, today: TODAY, lines: [line('2026-07-20', 100), line('2026-10-03', 6000), line('', 50), line('2026-10-04', 999, 'to_submit')] });
  const at = (k) => months.find((m) => m.key === k);
  assert.deepEqual([at('2026-08').out, at('2026-10').in, at('2026-10').out, at('2026-10').used, at('2026-10').cash], [100, 4000, 6000, 6100, 2900]);
  assert.deepEqual([at('2027-02').inAhead, at('2027-02').used, at('2026-12').cash], [5000, null, 3900]);
  assert.deepEqual(none, { in: 700, out: 50 });
});

await test('a season starts on its real first day, and the one before ends there; the money stays the same (192)', () => {
  const paid = [line('2026-06-20', 100), line('2026-08-02', 40)];
  const of = (day, season = S) => { setSeasonStart(S, day); return seasonMonths({ season, ins: [], lines: paid, today: '2026-09-15' }).months; };
  const out = (months) => months.filter((m) => m.out).map((m) => [m.key, m.out]);
  const standard = of('');
  assert.deepEqual(out(standard), [['2026-08', 140]], 'June is counted in August when the season starts on August 1');
  const early = of('2026-06-15');
  assert.deepEqual([early[0].key, early.length, out(early)], ['2026-06', 14, [['2026-06', 100], ['2026-08', 40]]]);
  assert.equal(of('2026-06-15', '2025-2026').at(-1).key, '2026-06');
  assert.equal(of('2026-05-01', '2025-2026').at(-1).key, '2026-04');
  assert.deepEqual(of('2026-09-10').map((m) => m.key), standard.map((m) => m.key), 'started late: August is still there');
  const late = (on) => { setSeasonStart(S, '2026-09-10'); return out(seasonMonths({ season: '2025-2026', ins: [], lines: [line(on, 70)], today: '2026-09-15' }).months); };
  assert.equal(of('2026-09-10', '2025-2026').at(-1).key, '2026-09', 'the season before runs until the day this one started');
  assert.deepEqual([late('2026-07-30'), late('2026-08-20'), late('2026-09-05')], [[['2026-07', 70]], [['2026-08', 70]], [['2026-09', 70]]], 'paid late is not July');
  assert.ok(seasonGone(S, '2026-09-09') === 0 && seasonGone(S, '2026-09-20') > 0);
  assert.deepEqual(['2026-09-09', '2026-09-10', '2027-07-31', '2027-08-01'].map(seasonOn), ['2025-2026', S, S, '2027-2028']);
  setSeasonStart(S, '2031-01-01');
  assert.equal(seasonOn('2026-08-01'), S, 'a day that is not in the season is left out');
  setSeasonStart('');
});

// ---- The database side (104) ----
const db = await freshDb();
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
let n = 0;
async function person(email, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: email }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const member = await person('mel@ufl.edu', ['member']);
const chief = await person('cam@ufl.edu', ['member', 'ce']);
const treasurer = await person('tia@ufl.edu', ['member', 'treasurer']);
const coordinator = await person('cory@ufl.edu', ['member', 'coordinator']);
const fund = await by(treasurer, 'save_fund', null, { name: 'University', season: S, expected: '20000', received: '5000', received_on: '2026-09-10' });
const total = async () => Number((await one(`select received r from finance_funds where id = $1`, [fund])).r);

await test('a payment adds to the source\'s total, and taking it off takes it off the total', async () => {
  const id = await by(treasurer, 'add_fund_payment', fund, '2500.50', '2026-11-02', 'Second half');
  assert.equal(await total(), 7500.5);
  assert.equal((await as(chief, () => db.query(`select amount from finance_payments`))).rows.length, 1);   // who sees Finances sees it
  await by(treasurer, 'delete_fund_payment', id);
  await by(treasurer, 'delete_fund_payment', id);   // twice: nothing more happens
  assert.equal(await total(), 5000);
});

await test('refused: bad amounts and dates, people who can\'t edit Finances, a total below the payments', async () => {
  for (const [a, d, why] of [['0', '2026-11-02', /more than \$0/], ['-5', '2026-11-02', /more than \$0/], ['abc', '2026-11-02', /more than \$0/], ['5', '', /Pick the day/]]) await assert.rejects(by(treasurer, 'add_fund_payment', fund, a, d, ''), why);
  for (const who of [member, chief, null]) await assert.rejects(by(who, 'add_fund_payment', fund, '5', '2026-11-02', ''), /allow|permission/);
  assert.equal((await as(member, () => db.query(`select 1 from finance_payments`))).rows.length, 0);
  await assert.rejects(as(treasurer, () => db.query(`insert into finance_payments (fund_id, amount, received_on) values ($1, 5, '2026-01-01')`, [fund])), /permission denied/);
  await by(treasurer, 'add_fund_payment', fund, '1000', '2026-11-02', '');
  await assert.rejects(by(treasurer, 'save_fund', fund, { received: '900' }), /add up to \$1,000\.00/);
  assert.equal(await total(), 6000);
  await by(treasurer, 'save_fund', fund, { received: '1000' });
  assert.equal(await total(), 1000);
});

await test('a deleted source comes back with its payments', async () => {
  await by(treasurer, 'delete_fund', fund);
  assert.equal(Number((await one(`select count(*) c from finance_payments`)).c), 0);
  await by(treasurer, 'restore_deleted_record', (await one(`select id from deleted_records where record_id = $1`, [fund])).id);
  assert.deepEqual((await one(`select count(*)::int c, sum(amount)::float s from finance_payments where fund_id = $1`, [fund])), { c: 1, s: 1000 });
  assert.equal(await total(), 1000);
});

await test('a sponsor card keeps the day its money came in; the rest of the card is as before', async () => {
  const id = await by(coordinator, 'save_sponsor_card', null, { name: 'Ford', season: S, amount: '2500', fund_id: fund, received_on: '2026-12-24' });
  assert.deepEqual(await one(`select amount::float a, fund_id f, received_on::text d from sponsor_cards where id = $1`, [id]), { a: 2500, f: fund, d: '2026-12-24' });
  await by(coordinator, 'save_sponsor_card', id, { amount: '2600' });
  assert.equal((await one(`select received_on::text d from sponsor_cards where id = $1`, [id])).d, '2026-12-24');
  await by(coordinator, 'save_sponsor_card', id, { received_on: '' });
  assert.equal((await one(`select received_on d from sponsor_cards where id = $1`, [id])).d, null);
  await assert.rejects(by(coordinator, 'save_sponsor_card', id, { received_on: 'soon' }), /Dates must look like/);
  await assert.rejects(by(member, 'save_sponsor_card', id, { received_on: '2026-12-24' }), /allow|permission/);
});

console.log(process.exitCode ? 'Some tests failed.' : `  ${passed} passed`);
