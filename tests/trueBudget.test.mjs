/**
 * How much of a budget is used is one number for everyone (111): the Treasurer's own purchases count for members too,
 * who still can't read those purchases, and it's the same sum as the approval check.
 *
 *   node tests/trueBudget.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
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
/** A new account is a Guest; `roles` are added to that. */
async function person(name, roles = []) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0]}@ufl.edu`, { full_name: name }]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2) on conflict do nothing`, [id, r]);
  return id;
}
await person('Ada Admin', ['admin']);
const ce = await person('Casey Chief', ['member', 'ce']);
const treasurer = await person('Tia Treasurer', ['member', 'treasurer']);
const member = await person('Mel Member', ['member']);
const guest = await person('Gus Guest');

const { season } = await one(`select value ->> 'season' as season from app_settings where key = 'general'`);
await by(treasurer, 'set_budgets', { field: 'budget_line', block: true, amounts: { Electrical: '1000', Cells: '300', Travel: '500' }, parents: { Cells: 'Electrical' } });
let k = 0;
/** A request whose total is 2 × price + 1. */
const request = async (line, price, status, s = season) => {
  const { id } = await one(`insert into requests (request_number, title, status, season, requester, created_by, data)
    values ($1, 'Parts', $2, $3, 'Mel', $4, jsonb_build_object('budget_line', $5::text)) returning id`, [`T-${++k}`, status, s, member, line]);
  await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price, shipping_cost) values ($1, 1, 'Part', 2, $2, 1)`, [id, price]);
  return id;
};
const purchase = (category, amount, status = 'received', s = season, requestId = null) => db.query(
  `insert into finance_purchases (season, description, amount, category, dept_status, request_id) values ($1, 'Secret supplier', $2, $3, $4, $5)`, [s, amount, category, status, requestId]);
const use = async (uid, except = null) => Object.fromEntries((await by(uid, 'budget_use', except)).map((b) => [b.value, b]));

await request('Electrical', 50, 'Approved');               // 101
await request('Cells', 20, 'Ordered');                     // 41
const waiting = await request('Cells', 10, 'Submitted');   // 21
await request('Cells', 400, 'Draft');
await request('Cells', 400, 'Rejected');
await request('Cells', 400, 'Cancelled');
await request('Cells', 400, 'Approved', '2019-2020');
await purchase('cells ', 200);
await purchase('Travel', 444.44);
await purchase('Travel', 900, 'cancelled');
await purchase('Travel', 900, 'received', '2019-2020');
await purchase('Snacks', 12);

await test('purchases the Treasurer entered count, categories under a budget included, the same for every member', async () => {
  const want = {
    Electrical: { value: 'Electrical', amount: 1000, used: 342, pending: 21 },
    Cells: { value: 'Cells', amount: 300, used: 241, pending: 21 },
    Travel: { value: 'Travel', amount: 500, used: 444.44, pending: 0 },
  };
  for (const who of [member, ce, treasurer]) assert.deepEqual(await use(who), want);
});

await test('a member still can\'t read a purchase, and gets nothing but the totals of categories with a budget', async () => {
  assert.equal((await as(member, () => db.query('select * from finance_purchases'))).rows.length, 0);
  const all = await by(member, 'budget_use', null);
  for (const b of all) assert.deepEqual(Object.keys(b).sort(), ['amount', 'pending', 'used', 'value']);
  assert.doesNotMatch(JSON.stringify(all), /Secret|Snacks/);
  await assert.rejects(by(member, 'budget_counted', 'budget_line', season, null), /permission denied/);
});

await test('guests and signed-out visitors get nothing', async () => {
  await assert.rejects(by(guest, 'budget_use', null), /Only team members/);
  await assert.rejects(by(null, 'budget_use', null), /permission denied/);
});

await test('the request being edited is left out', async () => {
  assert.equal((await use(member, waiting)).Cells.pending, 0);
});

await test('a category the Treasurer chose for a request moves it, as in the approval check', async () => {
  const id = await request('Travel', 5, 'Approved');   // 11
  assert.equal((await use(member)).Travel.used, 455.44);
  await purchase('Cells', 0, 'received', season, id);
  const now = await use(member);
  assert.equal(now.Travel.used, 444.44);
  assert.equal(now.Cells.used, 252);
});

await test('the approval check adds up the same number', async () => {
  const id = await request('Cells', 30, 'Submitted');   // 61, and 252 + 61 > 300
  const { p } = await one('select budget_problem($1) as p', [id]);
  assert.ok(p.includes(`Cells over its budget: $${(await use(member)).Cells.used.toFixed(2)} used + $61.00`), p);
});

await test('more than 1,000 purchases: none is left out', async () => {
  const before = (await use(member)).Travel.used;
  await db.query(`insert into finance_purchases (season, description, amount, category, dept_status)
    select $1, 'Small', 0.01, 'Travel', 'received' from generate_series(1, 1500)`, [season]);
  for (const who of [member, treasurer]) assert.equal((await use(who)).Travel.used, Math.round((before + 15) * 100) / 100);
});

await test('no budgets set: an empty list', async () => {
  await db.query(`update app_settings set value = value || '{"budgets": {"field": "", "amounts": {}}}' where key = 'workflow'`);
  assert.deepEqual(await by(member, 'budget_use', null), []);
});

console.log(`${passed} passed`);
process.exit(process.exitCode || 0);
