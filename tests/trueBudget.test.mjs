/**
 * Budget amounts are only for people who can see Finances (125). They get one true number, the Treasurer's own purchases
 * included, the same sum as the approval check. Everyone else is told only by how much a request would go over: the
 * database gives them the budget, what's used and what's left nowhere, however they ask.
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
const admin = await person('Ada Admin', ['admin']);
const ce = await person('Casey Chief', ['member', 'ce']);
const treasurer = await person('Tia Treasurer', ['member', 'treasurer']);
const member = await person('Mel Member', ['member']);
const guest = await person('Gus Guest');
const former = await person('Fay Former', ['alumni']);
const coordinator = await person('Cory Coordinator', ['member', 'coordinator']);
// people with a job around orders, but not Finances
await db.exec(`insert into roles (key, label, sort) values ('approver', 'Approver', 80), ('buyer', 'Buyer', 81), ('rules', 'Rules', 82);
  insert into role_permissions (role, permission) values ('approver', 'request.review'), ('buyer', 'request.order'), ('rules', 'workflow.edit')`);
const approver = await person('Abe Approver', ['member', 'approver']);
const buyer = await person('Bea Buyer', ['member', 'buyer']);
const rules = await person('Rue Rules', ['member', 'rules']);
const see = { admin, ce, treasurer, coordinator };
const dont = { member, approver, buyer, rules };
const hourPassed = () => db.query(`update schema_migrations set applied_at = now() - interval '61 minutes' where name like '%true_budget.sql'`);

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
await db.query(`select set_config('onesolar.season_fix', 'on', false)`);   // from before seasons were closed (138)
await request('Cells', 400, 'Approved', '2019-2020');
await db.query(`select set_config('onesolar.season_fix', '', false)`);
await purchase('cells ', 200);
await purchase('Travel', 444.44);
await purchase('Travel', 900, 'cancelled');
await db.query(`select set_config('onesolar.season_fix', 'on', false)`);   // from before seasons were closed (138)
await purchase('Travel', 900, 'received', '2019-2020');
await db.query(`select set_config('onesolar.season_fix', '', false)`);
await purchase('Snacks', 12);

await test('purchases the Treasurer entered count, categories under a budget included, the same for everyone who sees Finances', async () => {
  const want = {
    Electrical: { value: 'Electrical', amount: 1000, used: 342, pending: 21 },
    Cells: { value: 'Cells', amount: 300, used: 241, pending: 21 },
    Travel: { value: 'Travel', amount: 500, used: 444.44, pending: 0 },
  };
  for (const who of Object.values(see)) assert.deepEqual(await use(who), want);
});

await test('everyone else: refused, and still no purchase', async () => {
  for (const who of [...Object.values(dont), guest, former]) await assert.rejects(by(who, 'budget_use', null), /Only people who can see Finances/);
  await assert.rejects(by(null, 'budget_use', null), /permission denied/);
  for (const who of Object.values(dont)) assert.equal((await as(who, () => db.query('select * from finance_purchases'))).rows.length, 0);
  await assert.rejects(by(member, 'budget_counted', 'budget_line', season, null), /permission denied/);
  await assert.rejects(by(member, 'budget_over_by', 'Cells', 1, season, null, false), /permission denied/);
});

await test('nobody can ask whether something would go over (136)', async () => {
  for (const who of [...Object.values(see), ...Object.values(dont), guest, former]) {
    await assert.rejects(by(who, 'budget_over', [waiting]), /does not exist/);
    await assert.rejects(by(who, 'budget_over_if', 'Cells', 900, null), /does not exist/);
    await assert.rejects(by(who, 'budget_problem', waiting), /permission denied/);
  }
});

await test('the request being edited is left out', async () => {
  assert.equal((await use(treasurer, waiting)).Cells.pending, 0);
});

await test('a category the Treasurer chose for a request moves it, as in the approval check', async () => {
  const id = await request('Travel', 5, 'Approved');   // 11
  assert.equal((await use(ce)).Travel.used, 455.44);
  await purchase('Cells', 0, 'received', season, id);
  const now = await use(ce);
  assert.equal(now.Travel.used, 444.44);
  assert.equal(now.Cells.used, 252);
});

await test('messages about going over: by how much with Finances, without any amount to everyone else (136)', async () => {
  const id = await request('Cells', 30, 'Submitted');   // 61, and 252 + 61 > 300
  const says = 'This would put Cells $13.00 over budget.';
  assert.equal((await one('select budget_problem($1) as p', [id])).p, says);
  const message = (p) => p.then(() => 'no error', (e) => e.message);
  for (const [who, what] of [[ce, says], [approver, 'This goes over its budget.']]) {
    assert.equal(await message(by(who, 'review_request', id, 'approve', '')), `${what} To approve it anyway, add a note saying why.`);
  }
  await by(approver, 'review_request', id, 'approve', 'Needed for the race');
  assert.equal((await one(`select comment from approvals where request_id = $1`, [id])).comment, 'Approved over budget: Needed for the race');
  const item = await one('select id from request_items where request_id = $1', [id]);
  assert.equal(await message(by(buyer, 'update_item_costs', id, JSON.stringify([{ id: item.id, unit_price: '40' }]), '')), 'This goes over its budget. Say why under Reason to save it anyway.');
  await db.query(`update requests set status = 'Ordered' where id = $1`, [id]);
  const edited = await message(by(buyer, 'edit_request_items', id, JSON.stringify([{ id: item.id, item_name: 'Part', quantity: '2', unit_price: '90', shipping_cost: '1' }]), 'Dearer'));
  assert.match(edited, /needs approval again \(This goes over its budget\.\)/);
  assert.doesNotMatch(edited, /300|252/);
  await db.query('delete from requests where id = $1', [id]);
});

await test('an earlier season\'s request is checked against that season\'s budgets', async () => {
  await db.query(`insert into season_budgets (season, budgets) values ('2019-2020', '{"amounts": {"Cells": "87654.32"}, "parents": {}}')`);
  const id = await request('Cells', 50000, 'Submitted', '2019-2020');   // 100001, and 801 used
  assert.equal((await one('select budget_problem($1) as p', [id])).p, 'This would put Cells $13,147.68 over budget.');
  await db.query('delete from requests where id = $1', [id]);
});

await test('approval rules saved by someone who can\'t see the amounts leave the budgets as they were', async () => {
  await hourPassed();
  const row = (who, key) => as(who, async () => (await db.query('select value, updated_at from app_settings where key = $1', [key])).rows[0]);
  assert.equal(await row(rules, 'workflow'), undefined);
  const before = await row(treasurer, 'workflow');
  const open = await row(rules, 'workflow_open');
  assert.deepEqual(open.value.budgets.amounts, { Electrical: '', Cells: '', Travel: '' });
  assert.deepEqual({ ...open.value, budgets: null }, { ...before.value, budgets: null });
  assert.deepEqual([open.value.budgets.parents, open.value.budgets.field, open.value.budgets.block], [{ Cells: 'Electrical' }, 'budget_line', true]);
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  const save = (value, at) => by(rules, 'update_settings_checked', 'workflow', JSON.stringify(value), at);
  await save({ ...open.value, rules: [{ name: 'Anything', type: 'any' }] }, open.updated_at);
  const after = await row(treasurer, 'workflow');
  assert.deepEqual(after.value.budgets, before.value.budgets);
  assert.equal(after.value.rules.length, 1);
  assert.equal((await row(rules, 'workflow_open')).value.rules.length, 1);
  await by(treasurer, 'set_budgets', { ...after.value.budgets, amounts: { ...after.value.budgets.amounts, Tools: '40' } });
  assert.ok('Tools' in (await row(member, 'workflow_open')).value.budgets.amounts, 'a new category reaches everyone');
  await assert.rejects(save({ ...open.value, rules: [] }, '2020-01-01T00:00:00Z'), (e) => e.code === 'OS409');
  await assert.rejects(by(rules, 'update_settings', 'workflow_open', '{}'), /Unknown settings key/);
  assert.equal((await one(`select count(*)::int n from settings_history where key = 'workflow_open'`)).n, 0);
});

await test('nobody who can\'t see the amounts can blank or replace them, whatever they send', async () => {
  const now = async () => (await one(`select value from app_settings where key = 'workflow'`)).value;
  const before = await now();
  const { budgets, ...rest } = before;
  for (const value of [rest, { ...rest, budgets: { ...budgets, amounts: {} } }, { ...rest, budgets: { amounts: { Electrical: '1' }, block: false } }, { ...rest, budgets: 'gone' }, { ...rest, budgets: null }]) {
    await by(rules, 'update_settings', 'workflow', JSON.stringify(value));
    assert.deepEqual((await now()).budgets, budgets);
  }
  for (const who of [buyer, rules]) {
    await assert.rejects(by(who, 'set_budgets', JSON.stringify({ ...budgets, amounts: {} })), /Only the Treasurer can change budgets/);
    await assert.rejects(by(who, 'rename_category', 'Electrical', 'Travel', true), /Only the Treasurer can change budgets/);
  }
  assert.deepEqual((await now()).budgets, budgets);
  await db.query(`update app_settings set value = value - 'budgets' where key = 'workflow'`);   // none set yet: none appear
  await by(rules, 'update_settings', 'workflow', JSON.stringify(rest));
  assert.equal('budgets' in (await now()), false);
  await db.query(`update app_settings set value = $1 where key = 'workflow'`, [{ ...rest, budgets: Object.fromEntries(Object.entries(budgets).filter(([k]) => k !== 'rev')) }]);
});

await test('the amounts are nowhere: every table, and every function these people can call without arguments', async () => {
  const { value: { budgets } } = await one(`select value from app_settings where key = 'workflow'`);
  await by(treasurer, 'set_budgets', { ...budgets, amounts: { Electrical: '98765.43', Cells: '7654.21', Travel: '500' } });
  await by(treasurer, 'move_budget', 'Electrical', 'Travel', 4321.09, 'Hotel');
  const secret = /98765\.43|94444\.34|7654\.21|4321\.09|4821\.09|87654\.32/;
  const tables = (await db.query(`select table_name t from information_schema.tables where table_schema = 'public' order by 1`)).rows.map((x) => x.t);
  const functions = (await db.query(`select proname f from pg_proc where pronamespace = 'public'::regnamespace and pronargs - pronargdefaults = 0 and prorettype <> 'trigger'::regtype and provolatile <> 'v'
    and has_function_privilege('authenticated', oid, 'execute') order by 1`)).rows.map((x) => x.f);
  assert.ok(tables.length > 100 && functions.includes('my_inbox') && functions.includes('budget_use'));
  const found = async (who) => {
    const out = [];
    for (const [name, sql] of [...tables.map((t) => [t, `select to_jsonb(x) j from public.${t} x`]), ...functions.map((f) => [`${f}()`, `select to_jsonb(public.${f}()) j`]), ['search', `select search_everything('cells', 20) j`]]) {
      const text = await as(who, async () => JSON.stringify((await db.query(sql)).rows)).catch((e) => e.message);
      if (secret.test(text)) out.push(name);
    }
    return out;
  };
  for (const [name, who] of Object.entries({ ...dont, guest, former, 'signed out': null })) assert.deepEqual(await found(who), [], name);
  assert.deepEqual(await found(treasurer), ['app_settings', 'budget_moves', 'season_budgets', 'settings_history', 'ai_budgets()', 'budget_use()']);   // the search works
});

await test('changing budgets needs Finances too, since its messages say amounts', async () => {
  for (const who of [buyer, rules]) {
    await assert.rejects(by(who, 'move_budget', 'Electrical', 'Travel', 1e7, ''), /^error: Only the Treasurer can change budgets\.$/);
    await assert.rejects(by(who, 'copy_season_budgets', '2019-2020'), /^error: Only the Treasurer can change budgets\.$/);
  }
  await assert.rejects(by(treasurer, 'move_budget', 'Electrical', 'Travel', 1e7, ''), /only has \$94,444\.34/);
});

await test('for an hour after the update, pages from before it still get what they read; guests never do', async () => {
  const reads = (who) => as(who, async () => (await db.query(`select 1 from app_settings where key = 'workflow'`)).rows.length);
  await db.query(`update schema_migrations set applied_at = now() - interval '59 minutes' where name like '%true_budget.sql'`);
  assert.deepEqual([await reads(member), await reads(guest), await reads(former)], [1, 0, 0]);
  await hourPassed();
  assert.deepEqual([await reads(member), await reads(approver), await reads(treasurer)], [0, 0, 1]);
});

await test('more than 1,000 purchases: none is left out', async () => {
  const before = (await use(treasurer)).Travel.used;
  await db.query(`insert into finance_purchases (season, description, amount, category, dept_status)
    select $1, 'Small', 0.01, 'Travel', 'received' from generate_series(1, 1500)`, [season]);
  for (const who of [ce, treasurer]) assert.equal((await use(who)).Travel.used, Math.round((before + 15) * 100) / 100);
});

await test('no budgets set: an empty list', async () => {
  await db.query(`update app_settings set value = value || '{"budgets": {"field": "", "amounts": {}}}' where key = 'workflow'`);
  assert.deepEqual(await by(ce, 'budget_use', null), []);
});

console.log(`${passed} passed`);
process.exit(process.exitCode || 0);
