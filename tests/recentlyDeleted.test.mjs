/**
 * Recently deleted, everywhere (migration 083): deleting an event or a Workbench item keeps a copy with everything
 * that went with it; the right people put it back; os_recently_deleted lists what each person could put back,
 * from every app. Runs against PGlite with every migration loaded.
 *
 *   node tests/recentlyDeleted.test.mjs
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
const count = async (sql, params = []) => (await one(`select count(*)::int n from ${sql}`, params)).n;
let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('d-admin@ufl.edu', 'Ada Admin', ['admin']);
const host = await person('d-host@ufl.edu', 'Hal Host', ['member']);
const mel = await person('d-mel@ufl.edu', 'Mel Member', ['member']);
const leaver = await person('d-lee@ufl.edu', 'Lee Leaving', ['member']);
const goner = await person('d-gus@ufl.edu', 'Gus Gone', ['member']);

// an event with invitees, an answer, a comment and a link
const event = (await one(`insert into ev_events (title, starts_at, host_id) values ('Design review', now() + interval '2 days', $1) returning id`, [host])).id;
await db.query(`insert into ev_invitees (event_id, user_id) values ($1, $2), ($1, $3)`, [event, mel, leaver]);
await by(mel, 'ev_rsvp', event, 'yes', '');
await by(host, 'os_add_comment', 'event', event, 'Slides are up');
await by(host, 'add_attachment', 'event', event, null, 'https://example.com/slides', '', null, '', 'Slides');

// a Workbench item with one under it, a comment and a checklist
const project = await by(admin, 'pm_save_project', null, { key: 'del', name: 'Deleting' });
await by(admin, 'pm_set_member', project.id, mel, (await one(`select id from pm_roles where project_id = $1 and key = 'contributor'`, [project.id])).id);
const types = (await db.query(`select id, level from pm_types where project_id = $1 order by level, sort`, [project.id])).rows;
const top = await by(admin, 'pm_create_item', randomUUID(), { project_id: project.id, type_id: types[0].id, title: 'Battery pack', checklist: ['Cells in'] });
const under = await by(admin, 'pm_create_item', randomUUID(), { project_id: project.id, type_id: (types.find((t) => t.level > types[0].level) || types[0]).id, title: 'Busbar', parent_id: top.id });

console.log('Recently deleted, everywhere (083)');

await test('deleting an event keeps it, with its invitees, answers, comments and files; someone else can\'t see the copy', async () => {
  await by(host, 'ev_delete_event', event);
  assert.equal(await count(`ev_events where id = $1`, [event]), 0);
  const mine = await by(host, 'os_recently_deleted');
  assert.deepEqual(mine.map((x) => [x.app, x.what, x.label]), [['events', 'Event', 'Design review']]);
  assert.equal((await by(mel, 'os_recently_deleted')).length, 0);
});

await test('putting the event back brings everything back, as on an event that was never deleted', async () => {
  await db.query(`delete from auth.users where id = $1`, [leaver]);
  const id = Number((await by(host, 'os_recently_deleted'))[0].id);
  await assert.rejects(by(mel, 'restore_deleted_record', id), /whoever deleted it/);
  const out = await by(host, 'restore_deleted_record', id);
  assert.equal(out.path, `events/#/events/e/${event}`);
  assert.equal(await count(`ev_events where id = $1`, [event]), 1);
  assert.deepEqual((await db.query(`select user_id from ev_invitees where event_id = $1 order by user_id`, [event])).rows.map((r) => r.user_id), [mel, leaver]);   // 142: a deleted person's name stays
  assert.equal(await count(`ev_rsvps where event_id = $1`, [event]), 1);
  assert.equal(await count(`os_comments where kind = 'event' and ref_id = $1`, [event]), 1);
  assert.equal(await count(`attachments where ev_event_id = $1`, [event]), 1);
  assert.equal((await by(host, 'os_recently_deleted')).length, 0);
  await assert.rejects(by(host, 'restore_deleted_record', id), /already restored/);
});

await test('deleting a Workbench item keeps it and what\'s under it; only people who may delete there see the copy', async () => {
  const before = await count(`pm_checklist where item_id = $1`, [top.id]);
  assert.equal(before, 1);
  await db.query(`insert into pm_people (item_id, user_id, kind, project_id) values ($1, $2, 'watch', $4), ($1, $3, 'watch', $4), ($1, $2, 'collab', $4)`, [top.id, goner, mel, project.id]);
  await db.query(`insert into pm_notifications (user_id, item_id, kind, title) values ($1, $2, 'comment', 'x'), ($3, $2, 'comment', 'x')`, [goner, top.id, mel]);
  await by(admin, 'pm_delete_item', top.id, false);
  assert.equal(await count(`pm_items where id = any($1)`, [[top.id, under.id]]), 0);
  const list = await by(admin, 'os_recently_deleted');
  assert.equal(list[0].what, 'Work item');
  assert.match(list[0].label, /Battery pack \(and 1 under it\)$/);
  assert.equal((await by(mel, 'os_recently_deleted')).length, 0);   // contributors can't delete, so they don't see it
  await assert.rejects(by(mel, 'restore_deleted_record', Number(list[0].id)), /./);
});

await test('putting the item back brings both items, the checklist and the link between them', async () => {
  await db.query(`delete from auth.users where id = $1`, [goner]);
  const id = Number((await by(admin, 'os_recently_deleted'))[0].id);
  const out = await by(admin, 'restore_deleted_record', id);
  // 142: what a deleted person watched and was told isn't brought back; what they did for the item is
  assert.deepEqual((await db.query(`select user_id, kind from pm_people where item_id = $1 and user_id = any($2) order by kind`, [top.id, [goner, mel]])).rows, [{ user_id: goner, kind: 'collab' }, { user_id: mel, kind: 'watch' }]);
  assert.deepEqual((await db.query(`select user_id from pm_notifications where item_id = $1 and title = 'x'`, [top.id])).rows.map((r) => r.user_id), [mel]);
  assert.equal(out.path, `projects/#/projects/item/${top.key}`);
  assert.equal((await one(`select parent_id from pm_items where id = $1`, [under.id])).parent_id, top.id);
  assert.equal(await count(`pm_checklist where item_id = $1`, [top.id]), 1);
});

await test('a dry run keeps nothing; sponsors still come back the 047 way', async () => {
  await by(admin, 'pm_delete_item', top.id, true);
  assert.equal(await count(`deleted_records where kind = 'work_item' and restored_at is null`), 0);
  const card = (await one(`insert into sponsor_cards (name, stage, season) values ('Acme Volts', 'prospect', '2026-2027') returning id`)).id;
  await by(admin, 'delete_sponsor_card', card);
  const row = (await by(admin, 'os_recently_deleted')).find((x) => x.app === 'sponsors');
  assert.equal(row.label, 'Acme Volts');
  await by(admin, 'restore_deleted_record', Number(row.id));
  assert.equal(await count(`sponsor_cards where id = $1`, [card]), 1);
});

console.log(`\n${passed} passed`);
