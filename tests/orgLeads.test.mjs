/**
 * Choosing who leads a subsystem on Admin → Divisions & subsystems (146, org_choose_leads): the same rules as giving the
 * role and setting someone's subsystems, for an Admin, Chief Engineer, Subsystem Lead, Member and Guest; all or nothing.
 *
 *   node tests/orgLeads.test.mjs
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
async function rejects(promise, pattern) {
  try { await promise; } catch (err) { return assert.match(`${err.message} ${err.detail || ''}`, pattern); }
  throw new Error(`expected an error matching ${pattern}`);
}
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `p${n}@ufl.edu`, { full_name: name }]);
  await db.query('delete from profile_roles where user_id = $1', [id]);
  for (const r of roles) await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, r]);
  return id;
}
const LEAD = (await one(`select eval_seed_key('subsystem_lead') k`)).k;
const admin = await person('Ada Admin', ['admin']);
const ce = await person('Cleo Chief', ['ce']);
const lea = await person('Lea Lead', ['member', LEAD]);
const mo = await person('Mo Member', ['member']);
const mia = await person('Mia Member', ['member']);
const gus = await person('Gus Guest', ['guest']);
const div = (await one(`insert into org_divisions (name) values ('Mechanical') returning id`)).id;
const [chassis, aero] = [(await one(`insert into org_subsystems (division_id, name) values ($1, 'Chassis') returning id`, [div])).id,
  (await one(`insert into org_subsystems (division_id, name) values ($1, 'Aero') returning id`, [div])).id];
const place = (u, s, leads = false) => db.query('insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, not exists (select 1 from person_org where user_id = $1), $4)', [u, div, s, leads]);
await place(lea, chassis, true);
await place(mo, aero);
await db.query(`insert into role_permissions (role, permission) values ($1, 'evals.view') on conflict do nothing`, [LEAD]);

const choose = (by, s, who) => as(by, () => db.query('select org_choose_leads($1, $2)', [s, who]));
const leads = async (u) => (await db.query('select s.name from person_org o join org_subsystems s on s.id = o.subsystem_id where o.user_id = $1 and o.leads order by 1', [u])).rows.map((r) => r.name).join();
const has = async (u) => !!(await one('select 1 from profile_roles where user_id = $1 and role = $2', [u, LEAD]));

console.log('Choosing a subsystem\'s lead (146)');

await test('an Admin picks someone from another subsystem: they get the role and the place, and lead only what was picked', async () => {
  await choose(admin, chassis, [mo]);
  assert.deepEqual([await leads(mo), await has(mo), await leads(lea), await has(lea)], ['Chassis', true, '', true]);
  assert.equal((await one('select main from person_org where user_id = $1 and subsystem_id = $2', [mo, aero])).main, true, 'their main subsystem stays');
  assert.ok(await one('select 1 from person_org where user_id = $1 and subsystem_id = $2', [lea, chassis]), 'the earlier lead stays in it');
});
await test('two leads, then nobody; what they lead elsewhere stays', async () => {
  await choose(admin, aero, [mo]);
  await choose(admin, chassis, [mo, lea]);
  assert.deepEqual([await leads(mo), await leads(lea)], ['Aero,Chassis', 'Chassis']);
  await choose(admin, chassis, []);
  assert.deepEqual([await leads(mo), await leads(lea)], ['Aero', '']);
});
await test('a Chief Engineer: only when they may give the role, and never themselves', async () => {
  const problem = (await as(ce, () => one('select role_change_problem($1) p', [LEAD]))).p;
  if (problem) await rejects(choose(ce, chassis, [mia]), /./);
  await db.query(`insert into role_permissions (role, permission) select 'ce', permission from role_permissions where role = $1 on conflict do nothing`, [LEAD]);
  assert.equal((await as(ce, () => one('select role_change_problem($1) p', [LEAD]))).p, '');
  await choose(ce, chassis, [mia]);
  assert.deepEqual([await leads(mia), await has(mia)], ['Chassis', true]);
  await rejects(choose(ce, aero, [ce]), /your own roles|yourself/);
  await db.query(`delete from role_permissions where role in ('ce', 'eboard') and permission = 'evals.view'`);
  await rejects(choose(ce, aero, [mia]), /./);
  assert.equal(await leads(mia), 'Chassis');
});
await test('a Subsystem Lead, a Member, a Guest and someone signed out: refused, nothing changes', async () => {
  for (const u of [lea, mo, mia, gus, null]) await rejects(choose(u, aero, [u || mo]), /not allow|denied|signed in/i);
  assert.equal(await leads(mo), 'Aero');
});
await test('all or nothing: a Guest among them stops the lot', async () => {
  await rejects(choose(admin, chassis, [lea, gus]), /Accept them/);
  assert.deepEqual([await leads(lea), await leads(mia), await has(gus)], ['', 'Chassis', false]);
});

console.log(`\n${passed} passed`);
await db.close();
