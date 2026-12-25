/**
 * Budgets per season (097): changing the season files the old budgets and starts the new one without amounts; copying
 * last season's never changes what's set; old requests are checked against their own season; renames reach filed seasons.
 *
 *   node tests/seasonBudgets.test.mjs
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
const call = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const member = await person('mel@ufl.edu', 'Mel Member', ['member']);
const treasurer = await person('tia@ufl.edu', 'Tia Treasurer', ['member', 'treasurer']);
const live = async () => (await one(`select value -> 'budgets' b from app_settings where key = 'workflow'`)).b;
const kept = async (s) => (await one(`select budgets b from season_budgets where season = $1`, [s]))?.b;
const season = (s) => db.query(`update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [s]);
const first = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
const NEXT = '2031-2032';
await by(treasurer, 'set_budgets', { field: 'subsystem', block: true, order: ['Electrical', 'BMS', 'Aero'], parents: { BMS: 'Electrical' }, amounts: { Electrical: '1000', BMS: '400', Aero: '100' } });
const request = async (no, sub, total, s) => {
  const id = (await one(`insert into requests (request_number, title, status, season, requester, subsystem) values ($1, $1, 'Submitted', $2, 'x', $3) returning id`, [no, s, sub])).id;
  await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price) values ($1, 1, 'thing', 1, $2)`, [id, total]);
  return id;
};
const old = await request('SG27-971', 'Aero', 150, first);

await test('a new season: last season\'s budgets are filed; the categories stay, without amounts', async () => {
  await season(NEXT);
  assert.deepEqual((await kept(first)).amounts, { Electrical: '1000', BMS: '400', Aero: '100' });
  const b = await live();
  assert.deepEqual(b.amounts, {});
  assert.deepEqual(b.parents, { BMS: 'Electrical' });
  assert.deepEqual(b.order, ['Electrical', 'BMS', 'Aero']);
  assert.equal(b.field, 'subsystem');
  assert.equal(b.block, true);
});

await test('a request from last season is checked against last season\'s budget; one from this season against this one\'s', async () => {
  assert.match(await call('budget_problem', old), /^This would put Aero \$50\.00 over budget\.$/);
  const now = await request('SG32-001', 'Aero', 150, NEXT);
  assert.equal(await call('budget_problem', now), null);   // nothing set yet
  const b = await live();
  await by(treasurer, 'set_budgets', { ...b, amounts: { Aero: '120' } });
  assert.match(await call('budget_problem', now), /^This would put Aero \$30\.00 over budget\.$/);
  const unknown = await request('SG20-001', 'Aero', 9999, '2019-2020');   // no budgets were kept for it
  assert.equal(await call('budget_problem', unknown), null);
});

await test('copying last season\'s fills only what has no amount; the Treasurer only', async () => {
  await as(member, () => assert.rejects(call('copy_season_budgets', first), /Only the Treasurer/));
  await as(treasurer, () => assert.rejects(call('copy_season_budgets', '1999-2000'), /No budgets were kept for 1999-2000/));
  assert.equal(await by(treasurer, 'copy_season_budgets', first), 2);
  assert.deepEqual((await live()).amounts, { Aero: '120', Electrical: '1000', BMS: '400' });
  assert.equal(await by(treasurer, 'copy_season_budgets', first), 0);
});

await test('renaming, combining and deleting a category carry into the filed season', async () => {
  await by(treasurer, 'rename_category', 'Aero', 'Aerodynamics', false);
  assert.equal((await kept(first)).amounts.Aerodynamics, '100.00');
  assert.ok((await kept(first)).order.includes('Aerodynamics'));
  // BMS deleted into Electrical, which already includes it: Electrical stays 1000
  await by(treasurer, 'rename_category', 'BMS', 'Electrical', true);
  const k = await kept(first);
  assert.deepEqual(k.amounts, { Electrical: '1000.00', Aerodynamics: '100.00' });
  assert.deepEqual(k.parents, {});
  // two separate ones combined add up
  await by(treasurer, 'rename_category', 'Aerodynamics', 'Electrical', false);
  assert.deepEqual((await kept(first)).amounts, { Electrical: '1100.00' });
});

await test('going back to the earlier season brings its budgets back, and keeps the other\'s', async () => {
  const now = (await live()).amounts;
  await season(first);
  assert.deepEqual((await live()).amounts, { Electrical: '1100.00' });
  assert.deepEqual((await kept(NEXT)).amounts, now);
  assert.equal(await kept(first), undefined);
  await season(NEXT);
  assert.deepEqual((await live()).amounts, now);
});

await test('a Space shows all its subsystem\'s orders this season, linked or not; nothing to someone who can\'t see the Space', async () => {
  const div = (await one(`insert into org_divisions (name) values ('Structures') returning id`)).id;
  const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Suspension') returning id`, [div])).id;
  const space = (await one(`select id from pm_projects where subsystem_id = $1`, [sub])).id;
  assert.equal((await by(member, 'pm_subsystem_spend', space)).count, 0);
  const add = async (no, total, status, s = NEXT, name = 'suspension ') => db.query(`update requests set status = $2 where id = $1`, [await request(no, name, total, s), status]);
  await add('SG32-101', 100, 'Ordered');
  await add('SG32-102', 25, 'Received');
  await add('SG32-103', 40, 'Approved');
  await add('SG32-104', 7, 'Submitted');
  await add('SG32-105', 999, 'Draft');
  await add('SG32-106', 999, 'Cancelled');
  await add('SG27-107', 999, 'Ordered', first);
  await add('SG32-108', 999, 'Ordered', NEXT, 'Brakes');
  const x = await by(member, 'pm_subsystem_spend', space);
  assert.deepEqual([x.name, x.season, x.count, x.spent, x.committed, x.waiting].map((v) => (typeof v === 'string' ? v : Number(v))), ['Suspension', NEXT, 4, 125, 40, 7]);
  const guest = await person('gus@ufl.edu', 'Gus Guest', []);
  assert.equal(await by(guest, 'pm_subsystem_spend', space), null);
});

await test('members can\'t read filed budgets; nobody writes them directly', async () => {
  assert.equal((await as(member, () => one(`select count(*)::int n from season_budgets`))).n, 0);
  assert.ok((await as(treasurer, () => one(`select count(*)::int n from season_budgets`))).n > 0);
  await as(treasurer, () => assert.rejects(db.query(`delete from season_budgets`), /permission denied/));
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
