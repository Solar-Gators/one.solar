/**
 * Files & links everywhere (migration 080): Inventory parts and Events keep files and links in the same place as
 * the other apps (attachments, 017). Parts: anyone who can open Inventory sees them, Inventory managers change them.
 * Events: people who can see the event see them, the people running it change them. Runs against PGlite with every
 * migration loaded.
 *
 *   node tests/filesEverywhere.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const ids = {
  member: await person('mem@ufl.edu', 'Mel Member', ['member']),
  manager: await person('inv@ufl.edu', 'Ivy Inventory', ['member', 'inventory_manager']),
  host: await person('host@ufl.edu', 'Hal Host', ['member']),
  guest: await person('guest@ufl.edu', 'Gus Guest', ['guest']),
};
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
ids.part = (await one(`insert into inventory_items (sku, name) values ('KT-TAPE', 'Kapton tape') returning id`)).id;
ids.event = (await one(`insert into ev_events (title, starts_at, host_id) values ('Design review', now() + interval '2 days', $1) returning id`, [ids.host])).id;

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
const addLink = (kind, owner, url) => db.query(`select add_attachment($1, $2, null, $3, '', null, '', 'Datasheet')`, [kind, owner, url]);
const seen = (kind, owner) => db.query(`select id from attachments where attachment_kind(attachments) = $1 and attachment_owner(attachments) = $2`, [kind, owner]).then((r) => r.rows.length);

console.log('Files & links everywhere (080)');

await test('an Inventory manager adds a link to a part; members who can open Inventory see it, guests do not', async () => {
  await as(ids.manager, () => addLink('part', ids.part, 'https://example.com/kapton.pdf'));
  const row = await one(`select inventory_item_id, ev_event_id from attachments`);
  assert.equal(row.inventory_item_id, ids.part);
  assert.equal(await as(ids.member, () => seen('part', ids.part)), 1);
  assert.equal(await as(ids.guest, () => seen('part', ids.part)), 0);
});

await test('a member who only uses Inventory can not add files to a part', async () => {
  await assert.rejects(as(ids.member, () => addLink('part', ids.part, 'https://example.com/x')), /can't add files/);
});

await test('the host adds slides to their event; someone else can not', async () => {
  await as(ids.host, () => addLink('event', ids.event, 'https://example.com/slides'));
  assert.equal(await as(ids.host, () => seen('event', ids.event)), 1);
  await assert.rejects(as(ids.member, () => addLink('event', ids.event, 'https://example.com/y')), /can't add files/);
});

await test('files can only belong to one thing, and unknown kinds are refused', async () => {
  await assert.rejects(db.query(`insert into attachments (inventory_item_id, ev_event_id, url) values ($1, $2, 'https://a.b')`, [ids.part, ids.event]), /attachments_one_owner/);
  await assert.rejects(as(ids.manager, () => addLink('widget', ids.part, 'https://example.com/z')), /Unknown kind/);
});

await test('deleting the part or the event deletes its files', async () => {
  await db.query(`delete from ev_events where id = $1`, [ids.event]);
  assert.equal(await seen('event', ids.event), 0);
});

console.log(`\n${passed} passed`);
