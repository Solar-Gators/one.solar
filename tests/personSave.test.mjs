/**
 * People → Edit (146, person_save): someone's roles and subsystems in one save, under the same rules as set_user_roles and
 * set_person_org, for an Admin, Chief Engineer, Subsystem Lead, Member and Guest; all or nothing.
 *
 *   node tests/personSave.test.mjs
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
const div = async (name) => (await one(`insert into org_divisions (name) values ($1) returning id`, [name])).id;
const sub = async (d, name) => (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [d, name])).id;
const [mech, elec] = [await div('Mechanical'), await div('Electrical')];
const [chassis, aero, bms] = [await sub(mech, 'Chassis'), await sub(mech, 'Aero'), await sub(elec, 'BMS')];

const save = (by, who, roles, items) => as(by, () => db.query('select person_save($1, $2, $3)', [who, roles, items && JSON.stringify(items)]));
const at = (s, main = true, leads) => ({ subsystem_id: s, main, ...(leads == null ? {} : { leads }) });
const roles = async (u) => (await db.query(`select role from profile_roles where user_id = $1 order by 1`, [u])).rows.map((r) => r.role);
const places = async (u) => (await db.query(`select s.name || case when o.leads then ' (lead)' else '' end x from person_org o join org_subsystems s on s.id = o.subsystem_id where user_id = $1 order by 1`, [u])).rows.map((r) => r.x);

await test('an Admin saves roles and subsystems together: the lead gets the role and the place', async () => {
  await save(admin, mo, [LEAD], [at(chassis, true, true), at(aero, false, false)]);
  assert.ok((await roles(mo)).includes(LEAD));
  assert.deepEqual(await places(mo), ['Aero', 'Chassis (lead)']);
  assert.equal((await one(`select leads_by_name n from person_org where user_id = $1 and leads`, [mo])).n, 'Ada Admin');
});

await test('a part left empty is not touched', async () => {
  const before = await roles(mo);
  await save(admin, mo, null, [at(aero)]);
  assert.deepEqual(await roles(mo), before);
  const where = await places(mo);
  await save(admin, mo, [], null);
  assert.ok(!(await roles(mo)).includes(LEAD));
  assert.deepEqual((await places(mo)).map((x) => x.replace(' (lead)', '')), where.map((x) => x.replace(' (lead)', '')));
});

await test('all or nothing: when the subsystems are refused, the roles stay as they were', async () => {
  const [r, p] = [await roles(mia), await places(mia)];
  await rejects(save(admin, mia, [LEAD], [at('00000000-0000-0000-0000-00000000dead')]), /doesn't exist any more/);
  assert.deepEqual([await roles(mia), await places(mia)], [r, p]);
});

await test('a Chief Engineer: may place people, never gives Admin, never changes an Admin or their own roles', async () => {
  await save(ce, mia, null, [at(aero)]);
  assert.deepEqual(await places(mia), ['Aero']);
  await rejects(save(ce, mia, ['admin'], null), /Admin/);
  await rejects(save(ce, admin, [], null), /Admin/);
  await rejects(save(ce, ce, ['ce', 'treasurer'], null), /Admin/);
  assert.deepEqual(await roles(mia), ['member']);
});

await test('someone who may only change their own division\'s people: no roles, no other division', async () => {
  await db.query(`insert into roles (key, label) values ('div_head', 'Division head') on conflict do nothing`);
  await db.query(`insert into role_permissions (role, permission) values ('div_head', 'people.subsystems') on conflict do nothing`);
  const dee = await person('Dee Division', ['member', 'div_head']);
  await db.query(`insert into person_org (user_id, division_id, main) values ($1, $2, true)`, [dee, mech]);
  await save(dee, mia, null, [at(chassis)]);
  assert.deepEqual(await places(mia), ['Chassis']);
  await rejects(save(dee, mia, null, [at(chassis), at(bms, false)]), /division/i);
  await rejects(save(dee, mia, ['treasurer'], null), /.+/);
  assert.deepEqual([await roles(mia), await places(mia)], [['member'], ['Chassis']]);
});

await test('a Subsystem Lead, a Member and a Guest can change nobody; a member still sets their own subsystem, not their role', async () => {
  for (const who of [lea, mo, gus]) {
    await rejects(save(who, mia, null, [at(bms)]), /.+/);
    await rejects(save(who, mia, ['treasurer'], null), /.+/);
    await rejects(save(who, who, ['admin'], null), /.+/);
  }
  assert.deepEqual([await roles(mia), await places(mia)], [['member'], ['Chassis']]);
  await save(mo, mo, null, [at(bms)]);
  assert.deepEqual(await places(mo), ['BMS']);
  await rejects(save(gus, gus, null, [at(bms)]), /accepted/);
  await rejects(as(null, () => db.query('select person_save($1, null, $2)', [mia, '[]'])), /permission denied/);
});

console.log(`\n${passed} passed`);
