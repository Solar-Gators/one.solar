/**
 * SharePoint channels (migration 089): files know their channel and SharePoint id, channels are guessed to
 * subsystems/divisions and fixed by a site.admin, hidden channels are hidden from members, batches and the
 * "seen" backfill.
 *
 *   node tests/sharepointChannels.test.mjs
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
let n = 0;
async function person(email, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: email }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('ch-admin@ufl.edu', ['admin']);
const member = await person('ch-mem@ufl.edu', ['member']);

const KEY = 'k'.repeat(20) + 'test-sync-key-0123456789';
await db.query(`insert into public.sharepoint_sync_keys (key_hash) values ($1)`, [createHash('sha256').update(KEY).digest('hex')]);
const record = (event) => as(null, async () =>
  (await db.query(`select public.sharepoint_sync_record($1, $2) as r`, [KEY, event])).rows[0].r);
const many = (events, key = KEY) => as(null, async () =>
  (await db.query(`select public.sharepoint_sync_record_many($1, $2::jsonb) as r`, [key, JSON.stringify(events)])).rows[0].r);
const row = async (id) => (await db.query(`select * from sharepoint_files where item_id = $1`, [id])).rows[0];
const channel = async (f) => (await db.query(`select * from sharepoint_channels where folder = $1`, [f])).rows[0];

const mech = (await db.query(`insert into org_divisions (name) values ('Mechanical') returning id`)).rows[0].id;
const elec = (await db.query(`insert into org_divisions (name) values ('Electrical') returning id`)).rows[0].id;
const pack = (await db.query(`insert into org_subsystems (division_id, name) values ($1, 'Battery Pack') returning id`, [elec])).rows[0].id;

const LINK = 'https://uflorida.sharepoint.com/teams/SolarGators/Shared%20Documents/1E%20-%20Battery%20Pack/BOM.xlsx?d=wbbce13fa21264aa9b011f0ac1bc5bfbd';

await test('a file knows its channel and SharePoint id', async () => {
  await record({ id: '1', ext: 'xlsx', name: 'BOM.xlsx', folder_path: 'Shared Documents/1E - Battery Pack/CAD/', link: LINK, change: 'created' });
  const r = await row('1');
  assert.equal(r.channel, '1E - Battery Pack');
  assert.equal(r.uid, 'bbce13fa-2126-4aa9-b011-f0ac1bc5bfbd');
});

await test('the uid also comes from a sourcedoc link', async () => {
  const v = (await db.query(`select sharepoint_uid_of('https://uflorida.sharepoint.com/x/Doc.aspx?sourcedoc=%7B9D907D2A-7BD8-4B55-9BCD-EE0E26B2CC9A%7D&file=a.docx') as u`)).rows[0].u;
  assert.equal(v, '9d907d2a-7bd8-4b55-9bcd-ee0e26b2cc9a');
});

await test('a top-level folder is its own channel; a top-level file has none', async () => {
  await record({ id: '2', name: '2 - Electrical General', folder_path: 'Shared Documents/', folder: 'true' });
  await record({ id: '3', ext: 'pdf', name: 'Readme.pdf', folder_path: 'Shared Documents/' });
  assert.equal((await row('2')).channel, '2 - Electrical General');
  assert.equal((await row('3')).channel, null);
});

await test('a new channel is guessed from its name', async () => {
  const c = await channel('1E - Battery Pack');
  assert.equal(c.subsystem_id, pack);
  assert.equal(c.division_id, elec);
  assert.equal(c.guessed, true);
  assert.equal((await channel('2 - Electrical General')).division_id, elec);
  await record({ id: '4', name: 'x.txt', ext: 'txt', folder_path: 'Shared Documents/Me and My Pals/' });
  const pals = await channel('Me and My Pals');
  assert.equal(pals.division_id, null);
  assert.equal(pals.subsystem_id, null);
});

await test('only a site.admin sets a channel; the subsystem decides the division', async () => {
  const set = (uid, folder, div, sub, hidden) => as(uid, () =>
    db.query(`select sharepoint_channel_set('Documents', $1, $2, $3, $4)`, [folder, div, sub, hidden]));
  await assert.rejects(set(member, 'Me and My Pals', null, null, true), /Only a site admin/);
  await set(admin, '2 - Electrical General', mech, pack, false);
  const c = await channel('2 - Electrical General');
  assert.equal(c.division_id, elec);
  assert.equal(c.guessed, false);
  await assert.rejects(set(admin, 'Nope', null, null, false), /hasn't been seen/);
  await set(admin, 'Me and My Pals', null, null, true);
});

await test('members do not see files in hidden channels; site.admin does', async () => {
  const ids = async (uid) => (await as(uid, () => db.query(`select item_id from sharepoint_files order by item_id`))).rows.map((r) => r.item_id);
  assert.deepEqual(await ids(member), ['1', '2', '3']);
  assert.deepEqual(await ids(admin), ['1', '2', '3', '4']);
  assert.equal((await as(member, () => db.query(`select * from sharepoint_channels`))).rows.length, 3);
  await assert.rejects(as(admin, () => db.query(`update sharepoint_channels set hidden = false`)), /permission denied/);
});

await test('a batch records the good ones and skips the bad ones', async () => {
  assert.equal(await many([{ id: '10', ext: 'pdf', change: 'created' }, { id: '../x' }, { id: '11', change: 'deleted' }]), 2);
  assert.equal((await row('11')).last_change, 'deleted');
  await assert.rejects(many([{ id: '12' }], 'x'.repeat(40)), /Not allowed/);
  await assert.rejects(many({ id: '12' }), /Bad event/);
  await assert.rejects(many(Array.from({ length: 501 }, (_, i) => ({ id: String(1000 + i) }))), /Bad event/);
});

await test('the "seen" backfill updates where a file is without counting it or undoing a change', async () => {
  assert.equal(await many([{ id: '20', ext: 'docx', name: 'Old.docx', folder_path: 'Shared Documents/1E - Battery Pack/', change: 'seen' }]), 1);
  let r = await row('20');
  assert.equal(r.last_change, 'seen');
  assert.equal(r.changes, 0);
  await many([{ id: '11', name: 'Gone.pdf', change: 'seen' }]);
  r = await row('11');
  assert.equal(r.last_change, 'deleted');
  assert.equal(r.name, 'Gone.pdf');
  await many([{ id: '1', name: 'BOM v2.xlsx', folder_path: 'Shared Documents/1C - Suspension/', change: 'seen' }]);
  r = await row('1');
  assert.equal(r.name, 'BOM v2.xlsx');
  assert.equal(r.channel, '1C - Suspension');
  assert.equal(r.last_change, 'created');
  assert.equal(r.changes, 1);
});

await test('the internal helpers are not callable from the API', async () => {
  await assert.rejects(as(admin, () => db.query(`select sharepoint_record_one('{"id":"9"}'::jsonb)`)), /permission denied/);
  await assert.rejects(as(null, () => db.query(`select sharepoint_note_channel('Documents', 'x')`)), /permission denied/);
});

console.log(`${passed} passed`);
