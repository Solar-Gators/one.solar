/**
 * SharePoint index (migrations 087, 088; 089 opens reading to members): sharepoint_sync_record only works with the sync key, writes only
 * well-formed metadata, and the index is readable by members, not guests. Runs against PGlite with every migration loaded.
 *
 *   node tests/sharepointIndex.test.mjs
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
const record = (key, event) => as(null, async () =>
  (await db.query(`select public.sharepoint_sync_record($1, $2) as r`, [key, event])).rows[0].r);
let n = 0;
async function person(email, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: email }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('sp-admin@ufl.edu', ['admin']);
const member = await person('sp-mem@ufl.edu', ['member']);
const guest = await person('sp-guest@ufl.edu', ['guest']);

const KEY = 'k'.repeat(20) + 'test-sync-key-0123456789';
const hash = createHash('sha256').update(KEY).digest('hex');

await test('nothing works before a key is set', async () => {
  await assert.rejects(record(KEY, { test: true }), /Not allowed/);
});

await db.query(`insert into public.sharepoint_sync_keys (key_hash) values ($1)`, [hash]);

await test('a wrong key is refused', async () => {
  await assert.rejects(record('x'.repeat(40), { test: true }), /Not allowed/);
  await assert.rejects(record(null, { test: true }), /Not allowed/);
});

await test('a test event checks the key and writes nothing', async () => {
  assert.equal(await record(KEY, { test: true }), 'test ok');
  assert.equal((await db.query(`select count(*)::int as c from sharepoint_files`)).rows[0].c, 0);
});

await test('a change is recorded, and again counts up', async () => {
  const ev = { library: 'Documents', id: '123', ext: 'PDF', folder: false, modified: '2026-12-02T15:04:00Z', change: 'created' };
  assert.equal(await record(KEY, ev), 'ok');
  assert.equal(await record(KEY, { ...ev, change: 'changed' }), 'ok');
  const row = (await db.query(`select * from sharepoint_files`)).rows[0];
  assert.equal(row.item_id, '123');
  assert.equal(row.ext, 'pdf');
  assert.equal(row.changes, 2);
  assert.equal(row.last_change, 'changed');
});

await test('names, paths and odd values are refused', async () => {
  await assert.rejects(record(KEY, { id: '../secret plans.docx' }), /Bad event/);
  await assert.rejects(record(KEY, { id: '5', ext: 'docx; drop' }), /Bad event/);
  await assert.rejects(record(KEY, { id: '5', change: 'renamed' }), /Bad event/);
  await assert.rejects(record(KEY, { id: '5', modified: 'not a date' }), /Bad event/);
  await assert.rejects(record(KEY, []), /Bad event/);
});

await test('088: name, folder and link are kept; a deletion keeps them', async () => {
  const ev = { id: '200', ext: 'docx', name: 'Design review.docx', folder_path: 'Shared Documents/Electrical',
    link: 'https://uflorida.sharepoint.com/teams/SolarGators/Shared%20Documents/Electrical/Design%20review.docx', change: 'created' };
  assert.equal(await record(KEY, ev), 'ok');
  assert.equal(await record(KEY, { id: '200', change: 'deleted' }), 'ok');
  const row = (await db.query(`select * from sharepoint_files where item_id = '200'`)).rows[0];
  assert.equal(row.name, 'Design review.docx');
  assert.equal(row.folder_path, 'Shared Documents/Electrical');
  assert.match(row.link, /^https:\/\/uflorida\.sharepoint\.com\//);
  assert.equal(row.ext, 'docx');
  assert.equal(row.last_change, 'deleted');
  await db.query(`delete from sharepoint_files where item_id = '200'`);
});

await test('088: links elsewhere and odd names are refused', async () => {
  await assert.rejects(record(KEY, { id: '201', link: 'https://evil.example.com/x' }), /Bad event/);
  await assert.rejects(record(KEY, { id: '201', link: 'https://uflorida.sharepoint.com/a b' }), /Bad event/);
  await assert.rejects(record(KEY, { id: '201', name: 'a/b.txt' }), /Bad event/);
  await assert.rejects(record(KEY, { id: '201', name: 'x'.repeat(300) }), /Bad event/);
});

await test('nobody reads the key table; members (not guests) read the index (089)', async () => {
  await assert.rejects(as(admin, () => db.query(`select * from sharepoint_sync_keys`)), /permission denied/);
  await assert.rejects(as(null, () => db.query(`select * from sharepoint_files`)), /permission denied/);
  assert.equal((await as(guest, () => db.query(`select * from sharepoint_files`))).rows.length, 0);
  assert.equal((await as(member, () => db.query(`select * from sharepoint_files`))).rows.length, 1);
  assert.equal((await as(admin, () => db.query(`select * from sharepoint_files`))).rows.length, 1);
});

await test('signed-in people cannot write the index directly', async () => {
  await assert.rejects(as(admin, () => db.query(`insert into sharepoint_files (library, item_id) values ('Documents', '9')`)), /permission denied/);
});

console.log(`${passed} passed`);
