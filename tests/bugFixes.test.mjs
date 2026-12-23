/**
 * 096: everyone on the team keeps Member's access whatever their roles; search finds people; an order whose items are
 * all in Inventory can be finished after "Undo received"; raising costs past a blocking budget needs a reason; a
 * funding source put back gets its sponsors back. Run as real users on PGlite with every migration loaded.
 *
 *   node tests/bugFixes.test.mjs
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
const call = async (fn, ...args) =>
  (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args.map((a) => (a && typeof a === 'object' && !Array.isArray(a) ? JSON.stringify(a) : a)))).rows[0].r;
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
await db.query(`insert into roles (key, label, sort) values ('vp_test', 'Vice President', 80)`);
const member = await person('mel@ufl.edu', 'Mel Member', ['member']);
const vp = await person('vera@ufl.edu', 'Vera Vice', ['vp_test']);        // given a role, "Member" taken away
const admin = await person('ada@ufl.edu', 'Ada Admin', ['admin']);
const treasurer = await person('tia@ufl.edu', 'Tia Treasurer', ['treasurer']);
const guest = await person('gus@ufl.edu', 'Gus Guest', []);
const former = await person('fay@ufl.edu', 'Fay Former', ['alumni']);
const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;

await test('any role on the team can do what Member can; guests and former members still can\'t do anything', async () => {
  const memberPerms = (await db.query(`select permission p from role_permissions where role = 'member' order by 1`)).rows.map((r) => r.p);
  assert.ok(memberPerms.includes('inventory.view') && memberPerms.includes('projects.view'));
  for (const p of memberPerms) {
    assert.equal(await by(vp, 'has_permission', p), true, `${p} for a Vice President`);
    assert.equal(await by(guest, 'has_permission', p), false, `${p} for a guest`);
    assert.equal(await by(former, 'has_permission', p), false, `${p} for a former member`);
    assert.equal(await call('user_has_permission', vp, p), true);
    assert.equal(await call('user_has_permission', guest, p), false);
    assert.equal(await call('pmx_has', vp, p), true);
    const who = await call('users_with_permission', p);
    assert.ok(who.includes(vp) && !who.includes(guest) && !who.includes(former));
  }
  // …and nothing more than Member can
  for (const p of ['users.manage', 'request.review', 'finances.edit', 'site.admin']) assert.equal(await by(vp, 'has_permission', p), false, p);
  // nobody's roles were changed
  assert.deepEqual((await db.query(`select role from profile_roles where user_id = $1`, [vp])).rows.map((r) => r.role), ['vp_test']);
});

await test('search finds people by any part of their name, for the team only; not guests or former members', async () => {
  const found = async (who, q) => (await by(who, 'search_everything', q, 5)).filter((r) => r.kind === 'person').map((r) => r.title);
  assert.deepEqual(await found(member, 'treas'), ['Tia Treasurer']);
  assert.deepEqual(await found(member, 'mel mem'), ['Mel Member']);
  assert.equal((await by(member, 'search_everything', 'vera', 5)).find((r) => r.kind === 'person').id, vp);
  assert.deepEqual(await found(member, 'gus'), []);
  assert.deepEqual(await found(member, 'fay'), []);
  assert.deepEqual(await found(guest, 'mel'), []);
  assert.deepEqual(await found(guest, 'gus'), []);
  assert.deepEqual(await found(member, 'ufl.edu'), []);   // the address's domain is everyone
});

const orderWith = async (number, items, extra = '') => {
  const r = await one(`insert into requests (request_number, title, status, season, requester, created_by, data) values ($1, $1, 'Approved', $2, 'Mel Member', $3, $4) returning id`, [number, season, member, extra || '{}']);
  for (const [i, it] of items.entries()) await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price) values ($1, $2, $3, $4, $5)`, [r.id, i + 1, it[0], it[1], it[2]]);
  return r.id;
};

await test('an order whose items are in Inventory is finished after "Undo received"; one still waiting isn\'t', async () => {
  const id = await orderWith('SG27-961', [['Spare fuses', 2, 3]]);
  await by(treasurer, 'mark_ordered', id, null, 'PO-9', '');
  const line = (await one(`select id from request_items where request_id = $1`, [id])).id;
  await as(admin, () => assert.rejects(call('inventory_finish_order', id), /hasn't been added to Inventory yet/));
  await by(admin, 'inventory_receive_order', '11111111-1111-1111-1111-111111111111', { line_id: line, qty: 2, destination: 'non_inventory' });
  assert.equal((await one(`select status from requests where id = $1`, [id])).status, 'Received');
  await by(treasurer, 'undo_received', id);
  assert.equal((await one(`select status from requests where id = $1`, [id])).status, 'Ordered');
  const receipts = (await one(`select count(*)::int n from inventory_receipts where request_item_id = $1`, [line])).n;
  await as(member, () => assert.rejects(call('inventory_finish_order', id), /can't do this/));
  await as(guest, () => assert.rejects(call('inventory_finish_order', id), /hasn't been accepted/));
  assert.equal(await by(admin, 'inventory_finish_order', id), 'Received');
  assert.equal((await one(`select status from requests where id = $1`, [id])).status, 'Received');
  assert.equal((await one(`select count(*)::int n from inventory_receipts where request_item_id = $1`, [line])).n, receipts, 'nothing is added twice');
  assert.equal(await by(admin, 'inventory_finish_order', id), 'Received');   // again: no harm
});

await test('raising costs past a blocking budget needs a reason; lowering them, or a budget that only warns, doesn\'t', async () => {
  const id = await orderWith('SG27-962', [['Cells', 10, 5]], { subsystem: 'Aero' });
  await db.query(`update requests set subsystem = 'Aero' where id = $1`, [id]);
  const item = (await one(`select id from request_items where request_id = $1`, [id])).id;
  const budget = (block) => db.query(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'subsystem', amounts: { Aero: '60' }, block })]);
  const price = (p, why) => by(treasurer, 'update_item_costs', id, JSON.stringify([{ id: item, unit_price: p }]), why);
  await budget(true);
  await price('6', '');                       // $60 of $60: fine
  await assert.rejects(price('7', ''), /This would put .*Say why under Reason/s);
  assert.equal(Number((await one(`select unit_price p from request_items where id = $1`, [item])).p), 6, 'nothing was saved');
  await price('7', 'Price went up at checkout');
  await price('6.5', '');                     // still over, but lower than it was
  await budget(false);
  await price('9', '');
});

await test('a funding source that\'s put back gets its sponsors back, except ones given another source since', async () => {
  const fund = async (name) => (await by(treasurer, 'save_fund', null, { season, name, expected: '500' }));
  const a = await fund('Name-a-Cell');
  const b = await fund('Corporate');
  const card = async (name) => (await one(`insert into sponsor_cards (name, stage, season, fund_id) values ($1, 'prospect', $2, $3) returning id`, [name, season, a])).id;
  const [ford, acme] = [await card('Ford'), await card('Acme')];
  await by(treasurer, 'delete_fund', a);
  assert.equal((await one(`select fund_id from sponsor_cards where id = $1`, [ford])).fund_id, null);
  await db.query(`update sponsor_cards set fund_id = $1 where id = $2`, [b, acme]);
  await by(treasurer, 'restore_deleted_record', (await one(`select id from deleted_records where record_id = $1`, [a])).id);
  assert.equal((await one(`select fund_id from sponsor_cards where id = $1`, [ford])).fund_id, a);
  assert.equal((await one(`select fund_id from sponsor_cards where id = $1`, [acme])).fund_id, b);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
