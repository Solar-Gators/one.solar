/**
 * Parts used for a Workbench item (migration 115): taking stock out for an item lowers what it still needs, Undo and
 * "put back" restore it, and the permissions stay those of taking stock. Run as real users against PGlite.
 *
 *   node tests/useParts.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
async function rejects(promise, pattern, code) {
  try {
    await promise;
  } catch (err) {
    if (pattern) assert.match(`${err.message} ${err.detail || ''}`, pattern);
    if (code) assert.equal(err.code, code);
    return err;
  }
  throw new Error(`expected an error matching ${pattern}`);
}
const call = async (fn, ...args) =>
  (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

let n = 0;
async function person(email, name, roles = ['member']) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('up-admin@ufl.edu', 'Ada Admin', ['admin']);
const member = await person('up-member@ufl.edu', 'Mia Member');
const viewer = await person('up-viewer@ufl.edu', 'Vic Viewer');
const guest = await person('up-guest@ufl.edu', 'Gus Guest', []);

const div = await by(admin, 'org_save_division', null, 'UP Electrical', null);
const sub = await by(admin, 'org_save_subsystem', null, div, 'UP Battery', null);
const space = await by(admin, 'pm_save_project', null, { key: 'upx', name: 'Pack', subsystem_id: sub });
const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id])).id;
const contributor = (await one(`select id from pm_roles where project_id = $1 and key = 'contributor'`, [space.id])).id;
await by(admin, 'pm_set_member', space.id, member, contributor);
const make = (uid, title, project_id = space.id, type_id = type) => by(uid, 'pm_create_item', randomUUID(), { project_id, type_id, title });
const task = await make(member, 'Weld the strips');
const unit = (await one(`select code from inventory_units where dimension = 'count' order by sort limit 1`))?.code || (await one(`select code from inventory_units limit 1`)).code;
const part = async (name, qty) => {
  const id = await by(admin, 'inventory_save_item', null, { name, unit });
  for (const l of [cabA, cabB]) await by(admin, 'inventory_receive', randomUUID(), { item_id: id, location_id: l, qty });
  return id;
};
const cabA = await by(admin, 'inventory_save_location', null, { code: 'UP-A', name: 'A', kind: 'cabinet' });
const cabB = await by(admin, 'inventory_save_location', null, { code: 'UP-B', name: 'B', kind: 'cabinet' });
const strip = await part('Nickel strip', 15);
const ref = await by(member, 'pm_add_ref', task.id, 'inventory', strip, '');
await by(member, 'pm_set_ref_qty', ref.id, 10);

const use = (uid, qty, extra = {}, op = randomUUID()) => by(uid, 'inventory_consume', op, { item_id: strip, location_id: cabA, qty, work_item_id: task.id, ...extra });
const reserved = async (id = strip, uid = member) => (await by(uid, 'inventory_reserved', [id]))[id];
const used = async (id = strip, uid = member) => Number((await by(uid, 'pm_parts_used', task.id))[id] || 0);
const inStock = async (id = strip) => Number((await one(`select sum(qty) q from inventory_stock where item_id = $1`, [id])).q);
const history = async () => (await db.query(`select summary from pm_events where item_id = $1 order by id`, [task.id])).rows.map((r) => r.summary);

console.log('Parts used for work items (115)');

let first;
await test('using some lowers what is reserved; using the rest ends the reservation', async () => {
  assert.equal(Number((await reserved()).total), 10);
  first = await use(member, 4);
  assert.equal(await inStock(), 26);
  const r = await reserved();
  assert.deepEqual([r.total, r.items[0].qty, r.items[0].need, r.items[0].used].map(Number), [6, 6, 10, 4]);
  assert.equal(r.items[0].item, task.id);
  await use(member, 6);
  assert.equal(await reserved(), undefined);
  assert.equal(await used(), 10);
  assert.equal(await inStock(), 20);
  assert.ok((await history()).some((h) => /^Used 4 of the inventory item /.test(h)), 'the item says so in its history');
});

await test('it counts for the item\'s subsystem, and the stock history names the item but not its title', async () => {
  const m = await one(`select use_for, subsystem_name, project from inventory_movements where op_id = $1`, [first.op]);
  assert.deepEqual(m, { use_for: 'subsystem', subsystem_name: 'UP Battery', project: task.key });
  assert.equal((await one(`select count(*)::int c from inventory_prefs where user_id = $1`, [member])).c, 0, 'their usual answer isn\'t changed');
});

await test('undo puts the stock and the need back, once', async () => {
  await by(member, 'inventory_reverse', randomUUID(), first.op, 'Undo (from the work item)');
  assert.equal(Number((await reserved()).total), 4);
  assert.equal(await used(), 6);
  assert.equal(await inStock(), 24);
  assert.match((await history()).at(-1), /^Undid using the inventory item /);
  await rejects(by(member, 'inventory_reverse', randomUUID(), first.op, 'again'), /already undone/);
});

await test('put back against that use counts too, and undoing the put-back takes it off again', async () => {
  const u = await use(member, 4);
  assert.equal(await used(), 10);
  const back = await by(member, 'inventory_return', randomUUID(), { item_id: strip, location_id: cabA, qty: 3, returns_op: u.op });
  assert.equal(await used(), 7);
  await by(member, 'inventory_reverse', randomUUID(), back.op, 'not after all');
  assert.equal(await used(), 10);
});

await test('the same tap sent twice takes it once', async () => {
  const before = await inStock();
  const op = randomUUID();
  const events = (await history()).length;
  assert.equal((await use(member, 1, {}, op)).replay, false);
  assert.equal((await use(member, 1, {}, op)).replay, true);
  assert.equal(await inStock(), before - 1);
  assert.equal((await history()).length, events + 1);
});

await test('never below zero, and a refused use leaves nothing behind', async () => {
  const before = [await inStock(), await used(), (await history()).length];
  await rejects(use(member, 500), /in stock at UP-A/, 'OS422');
  assert.deepEqual([await inStock(), await used(), (await history()).length], before);
});

await test('taking stock needs "Use parts" as before; a guest is refused and sees nothing', async () => {
  await rejects(use(guest, 1), null, '42501');
  assert.deepEqual(await by(guest, 'pm_parts_used', task.id), {});
  await db.query(`delete from role_permissions where role = 'member' and permission = 'inventory.use'`);
  await rejects(use(member, 1), null, '42501');
  await db.query(`insert into role_permissions (role, permission) values ('member', 'inventory.use')`);
});

await test('someone who can see the item can use its parts, but not add a part to it', async () => {
  const glue = await part('Glue', 5);
  await use(viewer, 1);
  await rejects(use(viewer, 1, { item_id: glue }), /can't add it/, '42501');
  assert.equal(await inStock(glue), 10);
  await use(member, 2, { item_id: glue });   // may edit the item: the part is linked to it
  const link = await one(`select qty, label from pm_refs where item_id = $1 and ref_id = $2`, [task.id, glue]);
  assert.equal(link.qty, null);
  assert.match(link.label, /Glue/);
  assert.equal(await used(glue), 2);
  assert.equal(await reserved(glue), undefined, 'nothing was said to be needed, so nothing is reserved');
});

await test('a private Space: nobody outside can use for its items, and the stock history doesn\'t name them', async () => {
  const hid = await by(admin, 'pm_save_project', null, { key: 'uph', name: 'Hidden', visibility: 'private' });
  const hType = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [hid.id])).id;
  const secret = await make(admin, 'Secret', hid.id, hType);
  await rejects(use(member, 1, { work_item_id: secret.id }), /can't see it/, '42501');
  const out = await use(admin, 1, { work_item_id: secret.id, project: 'shop day' });
  const m = await one(`select use_for, project from inventory_movements where op_id = $1`, [out.op]);
  assert.deepEqual(m, { use_for: 'general', project: 'shop day' });
  await by(admin, 'pm_set_ref_qty', (await one(`select id from pm_refs where item_id = $1`, [secret.id])).id, 5);
  const row = (await reserved(strip, member)).items.find((i) => i.project === 'A private project');
  assert.deepEqual([row.item, row.key, Number(row.qty)], [null, null, 4]);
  assert.deepEqual(await by(member, 'pm_parts_used', secret.id), {});
  const uses = (uid) => as(uid, async () => (await db.query(`select work_item_id from inventory_work_uses where op_id = $1`, [out.op])).rows.length);
  assert.deepEqual([await uses(member), await uses(guest), await uses(admin)], [0, 0, 1], 'nor does anything else say which item it was');
  const op = await as(member, async () => (await db.query(`select * from inventory_ops where id = $1`, [out.op])).rows[0]);
  assert.ok(op && !JSON.stringify(op).includes(secret.id));
});

await test('two people with the same item open: the second is told the new number, and nothing is taken', async () => {
  const job = await make(member, 'Shared job');
  const r = await by(member, 'pm_add_ref', job.id, 'inventory', strip, '');
  await by(member, 'pm_set_ref_qty', r.id, 5);
  const take = (uid, qty, still, op) => use(uid, qty, { work_item_id: job.id, location_id: cabB, still }, op);
  const first = randomUUID();
  await take(member, 3, 5, first);
  assert.equal((await take(member, 3, 5, first)).replay, true, 'the same tap again is still an answer, not a refusal');
  const before = await inStock();
  let err = await rejects(take(admin, 5, 5), /needs 2 .* now.*Nothing was taken out/, 'OS409');
  assert.equal(err.detail, '2');
  assert.equal(await inStock(), before);
  await take(admin, 2, 2);
  err = await rejects(take(member, 2, 2), /doesn't need more of these now: 5 of 5 are used/, 'OS409');
  assert.equal(err.detail, '0');
  await take(member, 1, 0);   // more than planned, knowingly
  await by(member, 'pm_set_ref_qty', r.id, null);
  err = await rejects(take(member, 1, 0), /doesn't say how many/, 'OS409');
  await take(member, 1, null);
  assert.equal(Number((await by(member, 'pm_parts_used', job.id))[strip]), 7);
});

await test('an item in an archived Space is refused', async () => {
  const gone = await by(admin, 'pm_save_project', null, { key: 'upg', name: 'Gone' });
  const gType = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [gone.id])).id;
  const left = await make(admin, 'Left over', gone.id, gType);
  await by(admin, 'pm_save_project', gone.id, { archived: true });
  await rejects(use(admin, 1, { work_item_id: left.id }), /archived Space/);
});

await test('an archived item is refused; stock taken without a work item works as before', async () => {
  const old = await make(member, 'Old');
  await by(admin, 'pm_archive_item', old.id, true);
  await rejects(use(member, 1, { work_item_id: old.id }), /archived/);
  const before = await used();
  await use(member, 1, { work_item_id: null, use_for: 'general', project: 'jig' });
  assert.equal(await used(), before);
  assert.equal((await one(`select project from inventory_prefs where user_id = $1`, [member])).project, 'jig');
  await rejects(use(member, 1, { work_item_id: null }), /Say what it's for/);
});

console.log(`\n${passed} parts used tests passed`);
