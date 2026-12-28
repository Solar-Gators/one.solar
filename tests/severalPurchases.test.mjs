/**
 * Several purchases changed at once on Finances (137): the same checks as changing one, all of them or none, an Undo that puts
 * everything back, and one receipt for several. Runs against PGlite with every migration loaded.
 *
 *   node tests/severalPurchases.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
const ids = {};
let n = 0;
async function person(key, roles) {
  ids[key] = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [ids[key], `${key}@ufl.edu`, { full_name: `The ${key}` }]);
  await db.query(`delete from profile_roles where user_id = $1`, [ids[key]]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [ids[key], r]);
}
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
async function as(who, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who ? ids[who] : '']);
  await db.exec(who ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const save = async (who, changes) => as(who, async () => (await one(`select save_purchases($1) r`, [JSON.stringify(changes)])).r);
const row = (id) => one(`select dept_status, category, division_id, subsystem_id, amount, updated_at from finance_purchases where id = $1`, [id]);

await person('member', ['member']);
await person('lead', ['member', 'ce']);
await person('treasurer', ['member', 'treasurer']);
await person('second', ['member', 'treasurer']);
await person('guest', []);
const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
const buy = (description, amount) => as('treasurer', async () => (await one(`select save_purchase(null, $1) id`, [{ season, description, amount, category: 'Old' }])).id);
const [a, b, c] = [await buy('Tent', '389.00'), await buy('Connectors', '154.20'), await buy('Heat shrink', '31.75')];
const ask = async (num, status) => (await one(`insert into requests (request_number, title, status, season, requester, subsystem, created_by) values ($1, 't', $2, $3, 'The member', 'Powertrain', $4) returning id`, [num, status, season, ids.member])).id;
const [approved, ordered] = [await ask('SG27-901', 'Approved'), await ask('SG27-902', 'Ordered')];
const sent = (list) => list.map((id) => ({ id, fields: { dept_status: 'sent' } }));

console.log('Several purchases at once (137)');

await test('the Treasurer marks several sent, a site request included, and Undo puts each one back', async () => {
  const out = await save('treasurer', [...sent([a, b]), { request_id: approved, fields: { dept_status: 'sent' } }]);
  assert.deepEqual(out.map((x) => x.id).slice(0, 2), [a, b]);
  for (const x of out) assert.equal((await row(x.id)).dept_status, 'sent');
  const back = await save('treasurer', out.map((x) => ({ id: x.id, fields: { dept_status: 'to_submit' }, expected: x.updated_at })));
  assert.equal(back.length, 3);
  for (const x of back) assert.equal((await row(x.id)).dept_status, 'to_submit');
  assert.equal((await row(a)).amount, '389.00', 'nothing else changed');
  ids.line = out[2].id;
});

await test('members, leads, guests and signed-out people are refused, and nothing changes', async () => {
  const before = await row(a);
  for (const who of ['member', 'lead', 'guest', null]) {
    await assert.rejects(save(who, sent([a])), /does not allow|permission denied/, who || 'signed out');
    await assert.rejects(save(who, [{ request_id: approved, line: 'Cells' }]), /does not allow|permission denied/);
    await assert.rejects(as(who, () => db.query(`select add_receipt_to_several($1, $2, 'r.pdf', 10, 'application/pdf')`, [JSON.stringify([{ kind: 'purchase', id: a }, { kind: 'purchase', id: b }]), `purchase/${a}/x-r.pdf`])), /can't add files|permission denied/);
  }
  assert.deepEqual(await row(a), before);
});

await test('one that is refused takes back all of them, and is named', async () => {
  await assert.rejects(save('treasurer', [...sent([a, b]), { request_id: ordered, fields: { dept_status: 'received' } }]), /SG27-902: Mark the request Ordered or Received from its own page/);
  assert.equal((await row(a)).dept_status, 'to_submit');
  await assert.rejects(save('treasurer', [...sent([a]), { id: b, fields: { dept_status: 'nonsense' } }]), /Connectors: Unknown status/);
  assert.equal((await row(a)).dept_status, 'to_submit');
  await assert.rejects(save('treasurer', [...sent([a]), { id: '11111111-1111-1111-1111-111111111111', fields: { dept_status: 'sent' } }]), /deleted by someone else/);
  assert.equal((await row(a)).dept_status, 'to_submit');
});

await test('nothing picked, too many, or no purchase named: refused, and no empty purchase is added', async () => {
  const count = async () => (await one(`select count(*)::int n from finance_purchases`)).n;
  const was = await count();
  await assert.rejects(save('treasurer', []), /at least one/);
  await assert.rejects(save('treasurer', { id: a }), /at least one/);
  await assert.rejects(save('treasurer', [{ fields: { amount: '5' } }]), /at least one/);
  await assert.rejects(save('treasurer', Array.from({ length: 201 }, () => sent([a])[0])), /at most 200/);
  assert.equal(await count(), was);
});

await test("someone else's newer change to one of them stops all of them", async () => {
  const seen = (await row(b)).updated_at;
  await new Promise((r) => setTimeout(r, 20));
  await as('second', () => db.query(`select save_purchase($1, $2)`, [b, { category: 'Theirs' }]));
  const err = await save('treasurer', [{ id: a, fields: { category: 'Mine' } }, { id: b, fields: { category: 'Mine' }, expected: seen }]).then(() => null, (e) => e);
  assert.match(err.message, /Connectors: The second changed this purchase/);
  assert.equal(err.code, 'OS409');
  assert.equal((await row(a)).category, 'Old');
  assert.equal((await row(b)).category, 'Theirs');
  // a request's line that someone added meanwhile isn't written over either
  await assert.rejects(save('treasurer', [{ request_id: approved, fields: { dept_status: 'dept_approved' } }]), /SG27-901: Someone else changed it/);
});

await test("a request's category is its Budget line: kept in its History, checked against the budget, and undone", async () => {
  await db.query(`update app_settings set value = jsonb_set(value, '{budgets,amounts}', '{"Cells": "2000", "Powertrain": "5000"}') where key = 'workflow'`);
  const line = async () => (await one(`select data ->> 'budget_line' b from requests where id = $1`, [approved])).b;
  const was = await line();
  await assert.rejects(save('treasurer', [{ id: a, fields: { category: 'Nope' } }, { request_id: approved, line: 'Nope', was }]), /SG27-901: Pick one of the budget categories/);
  assert.equal((await row(a)).category, 'Old');
  await save('treasurer', [{ id: a, fields: { category: 'Cells' } }, { request_id: approved, line: 'Cells', was }]);
  assert.equal(await line(), 'Cells');
  assert.equal((await one(`select count(*)::int n from request_events where request_id = $1 and kind = 'budget_line'`, [approved])).n, 1);
  await assert.rejects(save('treasurer', [{ request_id: approved, line: 'Powertrain', was: 'Something else' }]), /Someone else changed its category/);
  await save('treasurer', [{ id: a, fields: { category: 'Old' } }, { request_id: approved, line: 'Powertrain', was: 'Cells' }]);
  assert.equal(await line(), 'Powertrain');
  assert.equal((await row(a)).category, 'Old');
});

await test('one receipt for several: listed on each, kept until the last one takes it off', async () => {
  const path = `purchase/${a}/x-receipt.pdf`;
  const owners = [{ kind: 'purchase', id: a }, { kind: 'purchase', id: c }, { kind: 'request', id: ordered }];
  const add = (list, p = path) => as('treasurer', async () => (await one(`select add_receipt_to_several($1, $2, 'receipt.pdf', 10, 'application/pdf') r`, [JSON.stringify(list), p])).r);
  await assert.rejects(add([...owners, { kind: 'purchase', id: '11111111-1111-1111-1111-111111111111' }]), /foreign key/);
  await assert.rejects(add([...owners, { kind: 'sponsor', id: a }]), /Unknown kind/);
  await assert.rejects(add(owners, `purchase/${b}/x-receipt.pdf`), /wrong place/);
  await assert.rejects(add([]), /Pick the purchases/);
  assert.equal((await one(`select count(*)::int n from attachments`)).n, 0, 'none of those left anything behind');
  const got = await add(owners);
  assert.equal(got.length, 3);
  const listed = await as('member', async () => (await db.query(`select request_id from attachments`)).rows);
  assert.deepEqual(listed, [{ request_id: ordered }], 'a member sees it on their own request only');
  const takeOff = (who, list) => as(who, async () => (await one(`select take_off_receipts($1) r`, [list])).r);
  await assert.rejects(takeOff('member', got), /can't remove/);
  assert.equal(await takeOff('treasurer', got.slice(0, 1)), null, 'the others still use the file');
  assert.equal(await takeOff('treasurer', got.slice(1)), path);
  assert.equal((await one(`select count(*)::int n from attachments`)).n, 0);
});

console.log(`\n${passed} passed`);
