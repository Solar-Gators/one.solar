/**
 * @mentions anywhere in a Workbench item (migration 093): description, "Done means", text fields and every comment.
 * Only the people newly mentioned are told, only if they can see the item, and never the person who wrote it.
 *
 *   node tests/workbenchMentions.test.mjs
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
const all = async (sql, params = []) => (await db.query(sql, params)).rows;

let n = 0;
async function person(email, name, roles = ['member']) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const ana = await person('wm-ana@ufl.edu', 'Ana Li');
const anaB = await person('wm-ana2@ufl.edu', 'Ana');
const ben = await person('wm-ben@ufl.edu', 'Ben Ortiz');
const cam = await person('wm-cam@ufl.edu', 'Cam Diaz');
const outsider = await person('wm-out@ufl.edu', 'Oscar Out');
const guest = await person('wm-guest@ufl.edu', 'Gus Guest', ['guest']);

const div = (await one(`insert into org_divisions (name) values ('Mechanical') returning id`)).id;
const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Chassis') returning id`, [div])).id;
const space = await one(`select * from pm_projects where subsystem_id = $1`, [sub]);
for (const u of [ana, anaB, ben, cam]) await db.query(`insert into person_org (user_id, division_id, subsystem_id) values ($1, $2, $3)`, [u, div, sub]);
await db.query(`update pm_projects set visibility = 'private' where id = $1`, [space.id]);   // Oscar can't see it
const task = (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [space.id])).id;

const told = (uid, itemId) => all(`select kind, body from pm_notifications where user_id = $1 and item_id = $2 order by id`, [uid, itemId]);
const clear = () => db.query(`delete from pm_notifications`);
const make = (title, extra = {}) => by(ana, 'pm_create_item', randomUUID(), { project_id: space.id, type_id: task, title, ...extra });
const update = async (uid, id, patch) => {
  const v = (await one(`select version from pm_items where id = $1`, [id])).version;
  return by(uid, 'pm_update_item', id, v, patch);
};

console.log('Workbench mentions (093)');

await test('a mention in a new item\'s description tells that person, not the writer, not someone who can\'t see it', async () => {
  const it = await make('Front bulkhead', { description: 'Needs a check from @Ben Ortiz and @Oscar Out. Written by @Ana Li.' });
  const b = await told(ben, it.id);
  assert.equal(b.length, 1);
  assert.equal(b[0].kind, 'mentioned');
  assert.match(b[0].body, /mentioned you in the description of CHAS/);
  assert.equal((await told(outsider, it.id)).length, 0, 'Oscar can\'t see the Space');
  assert.equal((await told(ana, it.id)).length, 0, 'not your own mention');
});

await test('changing the description tells only the people it adds; saving it again tells nobody', async () => {
  await clear();
  const it = await make('Roll hoop', { description: 'Owner: @Ben Ortiz' });
  await clear();
  await update(ana, it.id, { description: 'Owner: @Ben Ortiz. Welds: @Cam Diaz' });
  assert.equal((await told(ben, it.id)).length, 0);
  assert.equal((await told(cam, it.id)).length, 1);
  await clear();
  await update(ana, it.id, { description: 'Owner: @Ben Ortiz. Welds: @Cam Diaz.' });
  assert.equal((await told(cam, it.id)).length, 0);
});

await test('"Done means" and a long-text field count too', async () => {
  await clear();
  const it = await make('Seat mount');
  await update(ana, it.id, { acceptance: 'Signed off by @cam diaz' });
  const c = await told(cam, it.id);
  assert.equal(c.length, 1, 'case doesn\'t matter');
  assert.match(c[0].body, /what done means for/);
  await db.query(`insert into pm_fields (project_id, key, name, type) values ($1, 'notes', 'Notes', 'longtext')`, [space.id]);
  await clear();
  await update(ana, it.id, { custom: { notes: 'Ask @Ben Ortiz about bolts' } });
  assert.equal((await one(`select custom ->> 'notes' as v from pm_items where id = $1`, [it.id])).v, 'Ask @Ben Ortiz about bolts');
  const b = await told(ben, it.id);
  assert.equal(b.length, 1);
  assert.match(b[0].body, /a field on/);
});

await test('"@Ana Li" isn\'t also "@Ana"; an email address isn\'t a mention', async () => {
  await clear();
  const it = await by(ben, 'pm_create_item', randomUUID(), { project_id: space.id, type_id: task, title: 'Pedals', description: 'With @Ana Li. Mail x@Ana.com' });
  assert.equal((await told(ana, it.id)).length, 1);
  assert.equal((await told(anaB, it.id)).length, 0);
  await update(ben, it.id, { description: 'With @Ana Li and @Ana.' });
  assert.equal((await told(anaB, it.id)).length, 1);
});

await test('comments: the box, the comment asked for when moving, and an edit that adds someone', async () => {
  await clear();
  const it = await make('Steering column');
  // the page didn't find the name (passed none): the database does
  await by(ana, 'pm_comment', it.id, 'Thoughts, @Ben Ortiz?', []);
  assert.deepEqual((await told(ben, it.id)).map((x) => x.kind), ['mentioned']);
  // the page found it: told once, not twice
  await clear();
  await by(ana, 'pm_comment', it.id, 'Again, @Ben Ortiz', [ben]);
  assert.deepEqual((await told(ben, it.id)).map((x) => x.kind), ['mentioned']);
  const c = await one(`select id, mentions from pm_comments where item_id = $1 order by created_at desc limit 1`, [it.id]);
  assert.deepEqual(c.mentions, [ben]);
  // a comment written straight into the table by a move (author set, no mentions passed)
  await clear();
  await db.query(`insert into pm_comments (item_id, project_id, author_id, body) values ($1, $2, $3, 'Moving on, @Cam Diaz')`, [it.id, space.id, ana]);
  assert.equal((await told(cam, it.id)).length, 1);
  // editing a comment to add someone tells only them
  await clear();
  await by(ana, 'pm_edit_comment', c.id, 'Again, @Ben Ortiz and @Cam Diaz');
  assert.equal((await told(ben, it.id)).length, 0);
  assert.equal((await told(cam, it.id)).length, 1);
  assert.deepEqual((await one(`select mentions from pm_comments where id = $1`, [c.id])).mentions.sort(), [ben, cam].sort());
});

await test('a guest is never told, and the helpers can\'t be called directly', async () => {
  await clear();
  const it = await make('Floor pan', { description: 'cc @Gus Guest' });
  assert.equal((await told(guest, it.id)).length, 0);
  await assert.rejects(by(ana, 'pmx_mentioned', 'hi @Ben Ortiz'), /permission denied/);
});

console.log(`\n${passed} passed`);
