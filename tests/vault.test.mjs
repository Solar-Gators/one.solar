/**
 * PLM Vault (migration 129): it starts empty; leads and above set up projects, folders and file links; everyone on the team
 * reads. Runs against PGlite with every migration loaded.
 *
 *   node tests/vault.test.mjs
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
  }
}
const call = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('v-admin@ufl.edu', 'Ada Admin', ['admin']);
const lead = await person('v-lead@ufl.edu', 'Lia Lead', ['subsystem_lead']);
const other = await person('v-other@ufl.edu', 'Oli Other', ['subsystem_lead']);
const ce = await person('v-ce@ufl.edu', 'Cy Engineer', ['ce']);
const mem = await person('v-mem@ufl.edu', 'Mel Member', ['member']);
const guest = await person('v-guest@ufl.edu', 'Gus Guest', ['guest']);
const div = async (name) => (await one(`insert into org_divisions (name) values ($1) returning id`, [name])).id;
const sub = async (d, name) => (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [d, name])).id;
const mech = await div('V Mechanical'), elec = await div('V Electrical');
const pack = await sub(mech, 'V Pack'), seat = await sub(mech, 'V Seat'), motor = await sub(elec, 'V Motor');
const org = (u, d, s, leads) => db.query(`insert into person_org (user_id, division_id, subsystem_id, leads) values ($1, $2, $3, $4)`, [u, d, s, leads]);
await org(lead, mech, pack, true);
await org(other, mech, seat, true);
await org(other, mech, pack, false);   // in Pack, but doesn't lead it
await org(ce, mech, null, false);
await org(mem, mech, pack, false);
const refused = (p, re = /Only this subsystem/) => assert.rejects(p, re);
const project = (uid, s, name, folders = [], copy = null, phases = []) => by(uid, 'vault_add_project', s, null, name, folders, JSON.stringify(phases), copy);
const node = (id) => one(`select * from vault_nodes where id = $1`, [id]);
const names = async (parent) => (await db.query(`select name from vault_nodes where parent_id = $1 and archived_at is null order by sort`, [parent])).rows.map((r) => r.name);

// For now only Admins get in, whatever else a person may do.
const everyone = { lead, 'another lead': other, 'a Chief Engineer': ce, 'a member': mem, 'a guest': guest };
await test('for now only Admins get in: nobody else reads or changes anything', async () => {
  const own = await project(admin, pack, 'Only for Admins', ['MCAD']);
  await by(admin, 'vault_set_model', null, `${crypto.randomUUID()}.glb`, 'Car', 10);
  await by(admin, 'vault_save_view', '{}');
  await db.query(`insert into vault_prefs (user_id) values ($1)`, [mem]);
  const tables = ['vault_nodes', 'vault_models', 'vault_parts', 'vault_prefs'];
  for (const [who, uid] of Object.entries(everyone)) {
    await refused(by(uid, 'vault_home'), /only open to Admins/);
    await refused(by(uid, 'vault_save_view', '{}'), /only open to Admins/);
    await refused(project(uid, pack, 'Mine'));
    await refused(by(uid, 'vault_add_folders', own, ['Mine']));
    await refused(by(uid, 'vault_link_part', null, 'x', own, null), /only open to Admins|Only/);
    for (const t of tables) assert.equal((await as(uid, () => db.query(`select 1 from ${t}`))).rows.length, 0, `${who} reads ${t}`);
  }
  assert.ok((await by(admin, 'vault_home')).admin);
  assert.ok((await as(admin, () => db.query('select 1 from vault_nodes'))).rows.length > 0);
  for (const t of tables) await db.exec(`delete from ${t}`);
});
// The rest is how it works once it's open to the team: that change is only this one function.
await db.exec(`create or replace function public.vaultx_in() returns boolean language sql stable security definer set search_path = public, pg_temp as $$ select is_member() $$`);

await test('no new projects in an archived subsystem', async () => {
  await db.query(`update org_subsystems set archived_at = now() where id = $1`, [motor]);
  await assert.rejects(project(admin, motor, 'Late'), /archived/);
  await db.query(`update org_subsystems set archived_at = null where id = $1`, [motor]);
});

let p;
await test('it starts empty, and the page says which subsystems a person can change', async () => {
  assert.equal((await one(`select count(*)::int n from vault_nodes`)).n, 0);
  const can = async (u) => (await by(u, 'vault_home')).subsystems.filter((s) => s.edit && s.name.startsWith('V ')).map((s) => s.name).sort();
  assert.deepEqual(await can(lead), ['V Pack']);
  assert.deepEqual(await can(other), ['V Seat']);
  assert.deepEqual(await can(ce), ['V Pack', 'V Seat']);
  assert.deepEqual(await can(mem), []);
  assert.deepEqual(await can(admin), ['V Motor', 'V Pack', 'V Seat']);
});
await test('leads and above make projects; members, other leads and other divisions are refused', async () => {
  p = await project(lead, pack, ' Pack  V2 ', ['MCAD', 'MBOM'], null, [{ id: 'a', name: 'PDR' }, { id: 'b', name: 'CDR' }]);
  assert.equal((await node(p)).name, 'Pack V2');
  assert.equal((await node(p)).phase, 'a');
  assert.deepEqual(await names(p), ['MCAD', 'MBOM']);
  await refused(project(mem, pack, 'x'));
  await refused(project(other, pack, 'x'));
  await refused(project(ce, motor, 'x'));
  await project(ce, seat, 'Seat 1');
  await project(admin, motor, 'Motor 1');
});
await test('guests and signed-out people see nothing and can do nothing', async () => {
  await assert.rejects(by(guest, 'vault_home'), /only open to Admins/);
  assert.equal((await as(guest, () => db.query(`select * from vault_nodes`))).rows.length, 0);
  await assert.rejects(by(null, 'vault_home'), /permission denied/);
  await assert.rejects(by(guest, 'vault_save_view', '{}'), /only open to Admins/);
});
await test('nobody writes to the tables directly, and helpers can\'t be called', async () => {
  await assert.rejects(as(admin, () => db.query(`update vault_nodes set name = 'x'`)), /permission denied/);
  await assert.rejects(as(admin, () => db.query(`insert into vault_prefs (user_id) values ('${admin}')`)), /permission denied/);
  await assert.rejects(by(lead, 'vaultx_get', p), /permission denied/);
});
let file, mcad;
await test('a file needs a web link or a PDM path, and a member can read it but not add or change one', async () => {
  mcad = (await one(`select id from vault_nodes where parent_id = $1 and name = 'MCAD'`, [p])).id;
  await assert.rejects(by(lead, 'vault_add_file', mcad, 'x', JSON.stringify({ link: 'javascript:alert(1)' })), /https/);
  await assert.rejects(by(lead, 'vault_add_file', mcad, 'x', JSON.stringify({})), /link or a PDM path/);
  await assert.rejects(by(lead, 'vault_add_file', mcad, 'x', JSON.stringify({ path: 'C:\\a', state: 'Done' })), /states/);
  file = await by(lead, 'vault_add_file', mcad, 'Top.SLDPRT', JSON.stringify({ path: 'C:\\SolarGators\\Top.SLDPRT', rev: 'A', state: 'Working' }));
  await refused(by(mem, 'vault_add_file', mcad, 'y', JSON.stringify({ path: 'C:\\a' })));
  await refused(by(mem, 'vault_change', file, 1, 'z', null));
  assert.equal((await as(mem, () => db.query(`select * from vault_nodes where id = '${file}'`))).rows[0].rev, 'A');
});
await test('two things in one folder can\'t share a name, whatever the capitals', async () => {
  await assert.rejects(by(lead, 'vault_add_folders', p, ['mcad']), /already something called/);
  await assert.rejects(project(lead, pack, 'pack v2'), /already something called/);
  await assert.rejects(by(lead, 'vault_add_folders', p, ['New', 'new']), /already something called/);
  assert.deepEqual(await names(p), ['MCAD', 'MBOM']);
});
await test('a change made on an old copy of the page is refused, and renaming keeps a file\'s details', async () => {
  await by(lead, 'vault_change', file, 1, 'Top cover.SLDPRT', null);
  assert.equal((await node(file)).path, 'C:\\SolarGators\\Top.SLDPRT');
  await assert.rejects(by(lead, 'vault_change', file, 1, 'Lid', null), /Someone else changed/);
});
await test('phases are the project\'s own; the one it\'s in stays unless it was taken out', async () => {
  const v = (await node(p)).version;
  await by(lead, 'vault_set_phases', p, v, JSON.stringify([{ id: 'b', name: 'Critical review' }, { id: 'c', name: 'Build' }]), 'c');
  assert.equal((await node(p)).phase, 'c');
  await by(lead, 'vault_set_phases', p, v + 1, JSON.stringify([{ id: 'b', name: 'CDR' }]), 'c');
  assert.equal((await node(p)).phase, 'b');
  await refused(by(mem, 'vault_set_phases', p, v + 2, '[]', ''));
  await assert.rejects(by(lead, 'vault_set_phases', mcad, 1, '[]', ''), /Only a project/);
});
await test('order: up and down, and nothing happens at the ends', async () => {
  const [, m] = (await db.query(`select id from vault_nodes where parent_id = $1 order by sort`, [p])).rows;
  await by(lead, 'vault_shift', m.id, true);
  assert.deepEqual(await names(p), ['MBOM', 'MCAD']);
  await by(lead, 'vault_shift', m.id, true);
  assert.deepEqual(await names(p), ['MBOM', 'MCAD']);
});
await test('moving: never into itself, and only between places the person can change', async () => {
  const [sub1] = await by(lead, 'vault_add_folders', mcad, ['Module']);
  await assert.rejects(by(lead, 'vault_move', mcad, sub1), /inside itself/);
  await by(lead, 'vault_move', file, sub1);
  assert.equal((await node(file)).parent_id, sub1);
  const seat1 = (await one(`select id from vault_nodes where name = 'Seat 1'`)).id;
  await refused(by(lead, 'vault_move', sub1, seat1));
  await by(ce, 'vault_move', sub1, seat1);
  assert.equal((await node(file)).subsystem_id, seat, 'what is inside goes along');
  await refused(by(lead, 'vault_change', file, 3, 'x', null));
  await by(ce, 'vault_move', sub1, mcad);
});
await test('copying a project brings its folders and phases, never its files', async () => {
  const c = await project(ce, seat, 'Seat 2', [], p);
  assert.deepEqual(await names(c), ['MBOM', 'MCAD']);
  const m = (await one(`select id from vault_nodes where parent_id = $1 and name = 'MCAD'`, [c])).id;
  assert.deepEqual(await names(m), ['Module']);
  assert.equal((await one(`select count(*)::int n from vault_nodes where kind = 'file' and subsystem_id = $1`, [seat])).n, 0);
  assert.equal((await node(c)).phases[0].name, 'CDR');
});
await test('removing keeps everything, and it can be put back in order', async () => {
  const module = (await one(`select id from vault_nodes where parent_id = $1 and name = 'Module'`, [mcad])).id;
  await refused(by(mem, 'vault_remove', mcad));
  await by(lead, 'vault_remove', module);
  await by(lead, 'vault_remove', mcad);
  await assert.rejects(by(lead, 'vault_add_folders', module, ['x']), /was removed/);
  await assert.rejects(by(lead, 'vault_put_back', module), /Put that back first/);
  const [again] = await by(lead, 'vault_add_folders', p, ['MCAD']);
  await assert.rejects(by(lead, 'vault_put_back', mcad), /already something called/);
  await by(lead, 'vault_remove', again);
  await by(lead, 'vault_put_back', mcad);
  await by(lead, 'vault_put_back', module);
  assert.equal((await node(file)).archived_at, null);
});
await test('a person\'s view is their own', async () => {
  await by(mem, 'vault_save_view', JSON.stringify({ as: 'icons' }));
  assert.equal((await by(mem, 'vault_home')).prefs.as, 'icons');
  assert.deepEqual((await by(lead, 'vault_home')).prefs, {});
  assert.equal((await as(lead, () => db.query(`select * from vault_prefs`))).rows.length, 0);
});
await test('the 3D model: only an Admin sets it, and the newest one shows', async () => {
  const path = (c) => `00000000-0000-4000-8000-00000000000${c}.glb`;
  for (const u of [lead, ce, mem]) await assert.rejects(by(u, 'vault_set_model', null, path(1), 'car.glb', 5), /Only an Admin/);
  await assert.rejects(by(admin, 'vault_set_model', null, '../x.glb', 'car.glb', 5), /model file/);
  await by(admin, 'vault_set_model', null, path(1), 'old.glb', 5);
  await by(admin, 'vault_set_model', null, path(2), 'new.glb', 5);
  assert.deepEqual((await by(mem, 'vault_home')).models.map((m) => m.name), ['new.glb']);
});
await test('a part opens a place only when a person who can change that place says so', async () => {
  const seat1 = (await one(`select id from vault_nodes where name = 'Seat 1'`)).id;
  await refused(by(mem, 'vault_link_part', null, 'Battery', p, null));
  await refused(by(lead, 'vault_link_part', null, 'Seat', seat1, null));
  await refused(by(lead, 'vault_link_part', null, 'Seat', null, seat));
  await by(lead, 'vault_link_part', null, 'Battery', p, null);
  await assert.rejects(by(lead, 'vault_link_part', null, 'Battery', file, null), /project or a folder/);
  await refused(by(other, 'vault_link_part', null, 'Battery', seat1, null));   // not theirs to take over
  await refused(by(other, 'vault_link_part', null, 'Battery', null, null));
  const of = async () => (await by(mem, 'vault_home')).parts;
  assert.deepEqual((await of()).map((x) => [x.part, x.node, x.sub]), [['Battery', p, pack]]);
  await by(lead, 'vault_link_part', null, 'Battery', null, pack);
  assert.deepEqual((await of()).map((x) => [x.node, x.sub]), [[null, pack]]);
  await refused(by(mem, 'vault_split_part', null, 'Battery', true));
  await refused(by(other, 'vault_split_part', null, 'Battery', true));
  await assert.rejects(by(lead, 'vault_split_part', null, 'Seat', true), /Choose what it opens first/);
  await by(lead, 'vault_split_part', null, 'Battery', true);
  assert.equal((await of())[0].split, true);
  await by(lead, 'vault_link_part', null, 'Battery', null, null);
  assert.deepEqual(await of(), []);
});
await test('a lead who steps down can\'t change it any more', async () => {
  await db.query(`delete from profile_roles where user_id = $1`, [lead]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'member') on conflict do nothing`, [lead]);
  await refused(by(lead, 'vault_remove', p));
});
console.log(`${passed} passed`);
