/**
 * Watching, the same everywhere (migration 081): os_watch_info / os_watch in front of the request, sponsor card and
 * Workbench item watchers. Anyone who can see a record watches it for themselves; adding or removing other people
 * follows each app's rule. Runs against PGlite with every migration loaded.
 *
 *   node tests/watch.test.mjs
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
const admin = await person('w-admin@ufl.edu', 'Ada Admin', ['admin']);
const member = await person('w-mem@ufl.edu', 'Mel Member', ['member']);
const other = await person('w-oth@ufl.edu', 'Oli Other', ['member']);
const coord = await person('w-coord@ufl.edu', 'Cory Coordinator', ['member', 'coordinator']);
const guest = await person('w-guest@ufl.edu', 'Gus Guest', ['guest']);

const season = (await one(`select value ->> 'season' as s from app_settings where key = 'general'`)).s;
const request = (await one(`insert into requests (request_number, title, status, season, requester, created_by) values ('SG27-950', 'Wheel bearings', 'Submitted', $1, 'Mel', $2) returning id`, [season, member])).id;
const card = (await one(`insert into sponsor_cards (name, stage, season) values ('Acme Volts', 'prospect', $1) returning id`, [season])).id;
const project = await by(admin, 'pm_save_project', null, { key: 'wch', name: 'Watching', visibility: 'private' });
await by(admin, 'pm_set_member', project.id, member, (await one(`select id from pm_roles where project_id = $1 and key = 'contributor'`, [project.id])).id);
const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [project.id])).id;
const item = (await by(member, 'pm_create_item', randomUUID(), { project_id: project.id, type_id: type, title: 'Busbar design' })).id;
const ids = (info) => info.watchers.map((w) => w.id);

console.log('Watching, the same everywhere (081)');

await test('a request: anyone watches it themselves; the requester adds someone else; another member can not', async () => {
  await by(other, 'os_watch', 'request', request, null, true);
  const info = await by(other, 'os_watch_info', 'request', request);
  assert.deepEqual(ids(info), [other]);
  assert.equal(info.me, true);
  assert.equal(info.can_manage, false);
  assert.equal(info.watchers[0].name, 'Oli Other');
  await by(member, 'os_watch', 'request', request, coord, true);
  assert.equal((await by(member, 'os_watch_info', 'request', request)).can_manage, true);
  await assert.rejects(by(other, 'os_watch', 'request', request, coord, false), /Only the requester or a lead/);
  await by(other, 'os_watch', 'request', request, other, false);
  assert.deepEqual(ids(await by(member, 'os_watch_info', 'request', request)), [coord]);
});

await test('a sponsor card: people who see the board watch it; adding others needs Edit sponsors', async () => {
  await assert.rejects(by(member, 'os_watch_info', 'sponsor', card), /sponsors.view/);
  await by(coord, 'os_watch', 'sponsor', card, null, true);
  const info = await by(coord, 'os_watch_info', 'sponsor', card);
  assert.deepEqual(ids(info), [coord]);
  assert.equal(info.can_manage, true);
  await assert.rejects(by(coord, 'os_watch', 'sponsor', card, member, true), /can't see the Sponsors board/);
});

await test('a Workbench item: people who can change it add others who can see the Space; not people outside it', async () => {
  await by(member, 'os_watch', 'item', item, null, true);
  assert.equal((await by(member, 'os_watch_info', 'item', item)).me, true);
  assert.equal((await by(member, 'os_watch_info', 'item', item)).can_manage, true);
  await assert.rejects(by(member, 'os_watch', 'item', item, other, true), /can't see this Space/);
  await assert.rejects(by(other, 'os_watch_info', 'item', item), /doesn't exist/);
  await by(member, 'os_watch', 'item', item, admin, true);
  assert.deepEqual(new Set(ids(await by(admin, 'os_watch_info', 'item', item))), new Set([member, admin]));
  const kinds = (await db.query(`select kind from pm_people where item_id = $1 and user_id = $2`, [item, admin])).rows.map((r) => r.kind);
  assert.deepEqual(kinds, ['watch']);
  await by(member, 'os_watch', 'item', item, admin, false);
  assert.deepEqual(ids(await by(member, 'os_watch_info', 'item', item)), [member]);
});

await test('guests and unknown kinds are refused', async () => {
  await assert.rejects(by(guest, 'os_watch', 'request', request, null, true), /Sign in first/);
  await assert.rejects(by(member, 'os_watch_info', 'widget', request), /Unknown kind/);
});

console.log(`\n${passed} passed`);
