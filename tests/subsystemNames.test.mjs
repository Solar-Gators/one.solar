/**
 * Renaming a subsystem (150): Orders follows a Chief Engineer's rename, also where a rule or a budget line has the name, and
 * nothing else of Orders' settings opens up for them; the Workbench Space follows unless it has a name of its own.
 *
 *   node tests/subsystemNames.test.mjs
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
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 14).join('\n    ')}`);
    process.exitCode = 1;
  }
}
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
const rpc = (by, fn, args) => as(by, async () => (await db.query(`select ${fn}(${Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`, Object.values(args))).rows[0].r);
const rejects = (p, re) => assert.rejects(p, (e) => (assert.match(e.message, re), true));
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `p${n}@ufl.edu`, { full_name: name }]);
  await db.query('delete from profile_roles where user_id = $1', [id]);
  for (const r of roles) await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, r]);
  return id;
}
const admin = await person('Ada Admin', ['admin']);
const chief = await person('Cam Chief', ['ce']);
const mo = await person('Mo Member', ['member']);
const lead = await person('Lea Lead', ['member', (await one(`select eval_seed_key('subsystem_lead') k`)).k]);
const kit = await person('Kit Keeper', ['member', 'inventory_manager']);
const gus = await person('Gus Guest', ['guest']);
const fern = await person('Fern Former', ['alumni']);
const setting = async (k) => (await one('select value v from app_settings where key = $1', [k]))?.v;
const put = (k, v) => db.query('update app_settings set value = $2 where key = $1', [k, v]);

const div = (await one(`insert into org_divisions (name, sort) values ('Powertrain', 10) returning id`)).id;
const sub = async (name) => (await one('insert into org_subsystems (division_id, name) values ($1, $2) returning id', [div, name])).id;
const battery = await sub('Battery');
const motor = await sub('Motor');
await put('form', { ...(await setting('form')), subsystems: ['Battery', 'Motor', 'Other'] });
await put('workflow', { ...(await setting('workflow')), rules: [{ id: 'r1', name: 'HV', when: { field: 'subsystem', op: 'equals', value: 'Battery', minTotal: '100' }, then: { type: 'any' } }],
  budgets: { field: 'budget_line', defaultFrom: 'subsystem', amounts: { Battery: '500.00' }, order: ['Battery'] } });
await rpc(mo, 'save_request', { p_id: null, p_request: { title: 'Bolts', requester: 'Mo', subsystem: 'Battery', priority: 'Normal', needed_by: '2027-01-10', justification: 'x', data: {} },
  p_items: JSON.stringify([{ item_name: 'Bolt', vendor: 'A', quantity: 1, unit_price: 5, product_link: 'https://example.com', part_number: '1' }]), p_action: 'draft' });
const rename = (by, id, name) => rpc(by, 'org_save_subsystem', { p_id: id, p_division: div, p_name: name, p_sort: null });
const orders = async () => {
  const w = await setting('workflow');
  return { choices: (await setting('form')).subsystems, rule: w.rules[0].when.value, budgets: Object.keys(w.budgets.amounts), requests: (await db.query('select subsystem from requests')).rows.map((r) => r.subsystem) };
};
const all = (name) => ({ choices: [name, 'Motor', 'Other'], rule: name, budgets: [name], requests: [name] });
const space = (id) => one('select id, name, key, description, version from pm_projects where subsystem_id = $1 and archived_at is null', [id]);

console.log("A subsystem's new name (150)");

await test('a Chief Engineer without rights on approval rules renames: the choice, requests, rule and budget line follow', async () => {
  assert.equal((await as(chief, () => one(`select has_permission('workflow.edit') a, has_permission('request.order') b`))).a, false, 'the test means something');
  assert.deepEqual(await orders(), all('Battery'));
  await rename(chief, battery, 'HV Battery');
  assert.deepEqual(await orders(), all('HV Battery'));
  const w = await setting('workflow');
  assert.deepEqual([w.budgets.amounts, w.rules[0].when.minTotal, w.rules[0].then], [{ 'HV Battery': '500.00' }, '100', { type: 'any' }], 'only the name');
  await rename(chief, battery, 'Battery');
  assert.deepEqual(await orders(), all('Battery'));
});

await test('nothing else of Orders\' settings opens up for a Chief Engineer', async () => {
  const w = await setting('workflow');
  await assert.rejects(as(chief, () => db.query(`update app_settings set value = '{}' where key = 'workflow'`).then((r) => { if (!r.affectedRows) throw new Error('nothing changed'); })));
  await put('workflow', { ...w, budgets: { ...w.budgets, amounts: { ...w.budgets.amounts, Pack: '1.00' } } });
  await put('form', { ...(await setting('form')), subsystems: ['Battery', 'Motor', 'Pack', 'Other'] });
  await rejects(rpc(chief, 'orders_link_subsystem', { p_choice: 'Pack', p_subsystem: motor }), /approval rule or a budget/);
  await rejects(rename(chief, battery, 'Other'), /choice of its own in Orders/);
  assert.deepEqual((await setting('workflow')).budgets.amounts, { Battery: '500.00', Pack: '1.00' });
  await put('workflow', { ...w, budgets: { ...w.budgets, rev: (await setting('workflow')).budgets.rev } });
  await put('form', { ...(await setting('form')), subsystems: ['Battery', 'Motor', 'Other'] });
});

await test('an Inventory manager still renames only the team\'s list; members, leads, guests, former members and visitors can\'t rename', async () => {
  await rename(kit, battery, 'Kit Battery');
  assert.deepEqual(await orders(), all('Battery'));
  await rename(kit, battery, 'Battery');
  for (const u of [mo, lead, gus, fern, null]) await assert.rejects(rename(u, battery, 'Mine'));
  assert.equal((await one('select name from org_subsystems where id = $1', [battery])).name, 'Battery');
  for (const u of [admin, mo, null]) await rejects(as(u, () => db.query('select org_is_chief_engineer()')), /permission denied/);
});

await test('the Space follows, whoever renames, keeps its key, and says so in its history', async () => {
  const was = await space(battery);
  assert.equal(was.name, 'Battery');
  await rename(kit, battery, 'HV Battery');
  const now = await space(battery);
  assert.deepEqual([now.id, now.key, now.name, now.version], [was.id, was.key, 'HV Battery', was.version + 1]);
  assert.match(now.description, /^The HV Battery subsystem's Space \(Powertrain\)/);
  assert.match((await one('select summary from pm_events where project_id = $1 order by id desc limit 1', [now.id])).summary, /Renamed from "Battery" to "HV Battery", with its subsystem/);
  await rejects(rpc(admin, 'pm_save_project', { p_id: now.id, p: { name: 'Battery', version: was.version } }), /Someone else changed/);
  await rename(chief, battery, 'Battery');
  assert.deepEqual([(await space(battery)).name, (await space(battery)).description], [was.name, was.description]);
  assert.equal((await space(motor)).name, 'Motor', 'another one stays');
});

await test('a Space with a name of its own keeps it, and its own description, until it\'s called the same again', async () => {
  const s = await space(motor);
  await rpc(admin, 'pm_save_project', { p_id: s.id, p: { name: 'Drivetrain crew', description: 'Ours', version: s.version } });
  await rename(admin, motor, 'Motors');
  assert.deepEqual([(await space(motor)).name, (await space(motor)).description], ['Drivetrain crew', 'Ours']);
  await rpc(admin, 'pm_save_project', { p_id: s.id, p: { name: 'motors' } });
  await rename(admin, motor, 'Motor');
  assert.deepEqual([(await space(motor)).name, (await space(motor)).description], ['Motor', 'Ours']);
});

await test('an archived Space, and moving or sorting a subsystem, change nothing', async () => {
  const s = await space(motor);
  const other = (await one(`insert into org_divisions (name, sort) values ('Aero', 20) returning id`)).id;
  await rpc(admin, 'org_save_subsystem', { p_id: motor, p_division: other, p_name: 'Motor', p_sort: 5 });
  assert.equal((await space(motor)).version, s.version);
  await db.query('update pm_projects set archived_at = now() where id = $1', [s.id]);
  await rpc(admin, 'org_save_subsystem', { p_id: motor, p_division: other, p_name: 'Motor 2', p_sort: 5 });
  assert.equal((await one('select name from pm_projects where id = $1', [s.id])).name, 'Motor');
});

console.log(`\n${passed} passed`);
await db.close();
