/**
 * Keeping an item up to date in one press (migration 151): Start and Done, an item that starts by itself, and Undo. None of it may
 * go around the workflow: roles, conditions, needed fields, comments, approvals, and the builders of a making Space (148).
 *
 *   node tests/easyUpdates.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
/** Each test runs inside a transaction that is taken back, so it starts from the same Space. */
async function test(name, fn) {
  await db.exec('begin');
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 8).join('\n    ')}`);
    process.exitCode = 1;
  }
  await db.exec('rollback');
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function as(uid, fn) {
  await db.exec('savepoint s');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } catch (err) {
    await db.exec('rollback to savepoint s');
    throw err;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r);
const refused = (why, promise) => assert.rejects(promise, why);
let n = 0;
async function person(name, ...roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.toLowerCase()}${n}@ufl.edu`, { full_name: `${name} Tester` }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles.length ? roles : ['member']) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const ada = await person('Ada', 'member', 'admin');
const lea = await person('Lea');      // leads the Space
const mel = await person('Mel');      // does the work
const sam = await person('Sam');      // on the team, not the owner
const vic = await person('Vic');      // sees nothing of the private Space
const gus = await person('Gus', 'guest');

await db.exec('begin');
const S = (await by(ada, 'pm_save_project', null, { key: 'EXA', name: 'Example Space', lead_id: lea })).id;
await db.exec('commit');
const roles = await all(`select id, key, name, caps from pm_roles where project_id = $1 order by sort`, [S]);
const worker = roles.find((r) => r.caps.includes('transition') && !r.caps.includes('approve'));
const leads = roles.find((r) => r.caps.includes('approve'));
for (const who of [mel, sam]) await db.query(`insert into pm_members (project_id, user_id, role_id) values ($1, $2, $3)`, [S, who, worker.id]);
const type = (await one(`select t.id, t.workflow_id from pm_types t join pm_workflows w on w.id = t.workflow_id where t.project_id = $1 and t.name = 'Task'`, [S]));
const statusId = async (name) => (await one(`select id from pm_statuses where workflow_id = $1 and name = $2`, [type.workflow_id, name])).id;
const [todo, doing, review, done] = [await statusId('To Do'), await statusId('In Progress'), await statusId('In Review'), await statusId('Done')];

const make = async (uid = mel, extra = {}) => (await by(lea, 'pm_create_item', randomUUID(), { project_id: S, type_id: type.id, title: 'Vent path drawing', owner_id: uid, ...extra })).id;
const row = (id) => one(`select i.*, s.name as step from pm_items i join pm_statuses s on s.id = i.status_id where i.id = $1`, [id]);
const lines = async (id) => (await all(`select summary, data from pm_events where item_id = $1 and kind = 'status' order by id`, [id]));
const why = async (id) => (await one(`select summary from pm_events where item_id = $1 and kind = 'started' order by id desc`, [id])).summary;
const moves = async (uid, ...ids) => by(uid, 'pm_easy_moves', ids, null);
/** Every move into a status asks for this from now on (the test's transaction takes it back). */
const ask = (to, set) => db.exec(`update pm_transitions set ${set} where workflow_id = '${type.workflow_id}' and to_status = '${to}'`);

await test('the owner ticks a step: the item starts, says why, and Undo puts it back', async () => {
  const id = await make();
  const r = await by(mel, 'pm_start_by_itself', id, 'step');
  assert.equal(r.category, 'doing');
  assert.equal((await row(id)).step, 'In Progress');
  assert.ok((await row(id)).actual_start);
  assert.match((await lines(id)).at(-1).summary, /"To Do" → "In Progress"/);
  assert.match(await why(id), /because the owner ticked a step/);
  await by(mel, 'pm_undo_move', id);
  const back = await row(id);
  assert.deepEqual([back.step, back.actual_start, back.category], ['To Do', null, 'todo']);
  assert.match((await lines(id)).at(-1).summary, /back to "To Do"/);
  assert.equal(await by(mel, 'pm_start_by_itself', id, 'step'), null, 'they said no: it doesn\'t happen again');
  await refused(/can't be undone/, by(mel, 'pm_undo_move', id));
});

await test('a file counts too; nothing else is a reason', async () => {
  const id = await make();
  assert.equal((await by(mel, 'pm_start_by_itself', id, 'file')).category, 'doing');
  assert.match(await why(id), /because the owner added a file/);
  await refused(/Unknown reason/, by(mel, 'pm_start_by_itself', await make(), 'comment'));
});

await test('only the owner\'s own work starts it, and only an item that hasn\'t started', async () => {
  const id = await make();
  assert.equal(await by(lea, 'pm_start_by_itself', id, 'step'), null);
  assert.equal(await by(sam, 'pm_start_by_itself', id, 'step'), null);
  assert.equal(await by(mel, 'pm_start_by_itself', await make(null), 'step'), null, 'nobody owns it');
  await by(mel, 'pm_quick_move', id, 'done', {});
  assert.equal(await by(mel, 'pm_start_by_itself', id, 'step'), null, 'never back from Done');
  assert.equal((await row(id)).step, 'Done');
});

await test('a move that needs a field, a comment or an approval never happens by itself', async () => {
  const id = await make();
  for (const set of ['require_comment = true', `require_comment = false, require_approval = true`, `require_approval = false, require_fields = '{due_date}'`]) {
    await ask(doing, set);
    assert.equal(await by(mel, 'pm_start_by_itself', id, 'step'), null, set);
    assert.equal((await row(id)).step, 'To Do', set);
    assert.equal((await all(`select 1 from pm_approvals`)).length, 0);
  }
  await db.query(`update pm_items set due_date = '2027-02-01' where id = $1`, [id]);
  assert.equal((await by(mel, 'pm_start_by_itself', id, 'step')).category, 'doing', 'the field is filled in now');
});

await test('nor one their role or the move\'s conditions rule out, and it never picks a later status instead', async () => {
  const id = await make();
  const lead = leads.id;
  await ask(doing, `role_ids = array['${lead}'::uuid]`);
  assert.equal(await by(mel, 'pm_start_by_itself', id, 'step'), null);
  assert.equal((await moves(mel, id))[0].start, null);
  await refused(/can't go there/, by(mel, 'pm_quick_move', id, 'doing', {}));
  await ask(doing, `role_ids = '{}', conditions = '{"f":"priority","op":"eq","v":"urgent"}'`);
  assert.equal(await by(mel, 'pm_start_by_itself', id, 'step'), null);
  assert.equal((await row(id)).step, 'To Do');
});

await test('Start and Done in one press; Undo brings back the progress too', async () => {
  const id = await make();
  let [m] = await moves(mel, id);
  assert.deepEqual([m.status, m.start.to, m.done?.to, m.edit, m.process], ['To Do', 'In Progress', 'Done', true, false]);
  await db.query(`update pm_items set progress = 40 where id = $1`, [id]);
  assert.equal((await by(mel, 'pm_quick_move', id, 'doing', {})).category, 'doing');
  [m] = await moves(mel, id);
  assert.equal(m.start, null, 'already started');
  await by(mel, 'pm_quick_move', id, 'done', {});
  assert.deepEqual([(await row(id)).step, (await row(id)).progress], ['Done', 100]);
  await by(mel, 'pm_undo_move', id);
  const back = await row(id);
  assert.deepEqual([back.step, back.progress, back.completed_at], ['In Progress', 40, null]);
  assert.equal((await by(mel, 'pm_quick_move', id, 'doing', {})).id, id, 'pressed twice: nothing more happens');
});

await test('Undo is only for whoever made the move, and only while nothing moved it since', async () => {
  const id = await make();
  await by(mel, 'pm_quick_move', id, 'doing', {});
  await refused(/can't be undone/, by(lea, 'pm_undo_move', id));
  const tr = await one(`select id from pm_transitions where workflow_id = $1 and to_status = $2 and (from_status = $3 or from_status is null) limit 1`, [type.workflow_id, review, doing]);
  await by(lea, 'pm_transition', id, tr.id, {});
  await refused(/has changed since/, by(mel, 'pm_undo_move', id));
  assert.equal((await row(id)).step, 'In Review');
});

await test('Undo takes back what the move told people, if they haven\'t read it', async () => {
  const id = await make();
  const next = await make(sam, { title: 'Busbar drawing' });
  await db.query(`insert into pm_deps (from_item, to_item, from_project, to_project) values ($1, $2, $3, $3)`, [id, next, S]);
  await db.query(`delete from pm_notifications`);
  await by(mel, 'pm_quick_move', id, 'done', {});
  assert.ok((await all(`select 1 from pm_notifications where user_id = $1 and kind = 'dependency'`, [sam])).length);
  await by(mel, 'pm_undo_move', id);
  assert.equal((await all(`select 1 from pm_notifications where item_id = any($1)`, [[id, next]])).length, 0);
});

await test('one press still asks: a comment, an approval, a field', async () => {
  const id = await make();
  await ask(done, 'require_comment = true');
  assert.equal((await moves(mel, id))[0].done.comment, true);
  await refused(/needs: a comment/, by(mel, 'pm_quick_move', id, 'done', {}));
  await by(mel, 'pm_quick_move', id, 'done', { comment: 'Checked on the car.' });
  assert.equal((await one(`select body from pm_comments where item_id = $1`, [id])).body, 'Checked on the car.');
  const other = await make();
  await ask(done, `require_comment = false, require_approval = true`);
  assert.equal((await moves(mel, other))[0].done.approval, true);
  const r = await by(mel, 'pm_quick_move', other, 'done', {});
  assert.equal(r.pending, true);
  assert.equal((await row(other)).step, 'To Do', 'it waits for the approval');
  await refused(/can't be undone/, by(mel, 'pm_undo_move', other));
  await ask(doing, `require_fields = '{due_date}'`);
  assert.equal((await moves(mel, other))[0].start.fields.length, 1);
});

await test('a private Space\'s items aren\'t named, moved or undone by people outside it; guests can\'t ask at all', async () => {
  const id = await make();
  const next = await make(sam);
  await db.query(`insert into pm_deps (from_item, to_item, from_project, to_project) values ($1, $2, $3, $3)`, [id, next, S]);
  assert.equal((await moves(sam, next))[0].waits_on, 'Vent path drawing');
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [S]);
  assert.deepEqual(await moves(vic, id, next), []);
  for (const [fn, ...args] of [['pm_quick_move', id, 'doing', {}], ['pm_start_by_itself', id, 'step'], ['pm_undo_move', id]]) await refused(/doesn't exist, or you can't see it/, by(vic, fn, ...args));
  await refused(/accepted into the team/, moves(gus, id));
  await refused(/permission denied/, moves(null, id));
});

await test('Build requests are left to their builders', async () => {
  const tpl = (await one(`select id from pm_templates where name = 'Build (3D prints)'`)).id;
  const M = (await by(ada, 'pm_save_project', null, { key: 'MAKE', name: 'Build', template_id: tpl })).id;
  await by(ada, 'pm_save_project', M, { lead_id: lea });
  const print = (await one(`select id from pm_types where project_id = $1 and name = '3D print'`, [M])).id;
  await by(lea, 'pm_set_builder', print, sam, true);
  const id = (await by(mel, 'pm_create_item', randomUUID(), { project_id: M, type_id: print, title: 'Sensor bracket', due_date: '2027-02-01', custom: { how_many: 4, material: 'Not sure' } })).id;
  for (const owner of [mel, sam]) {
    await db.query(`update pm_items set owner_id = $2 where id = $1`, [id, owner]);
    const was = (await row(id)).step;
    const [m] = await moves(owner, id);
    assert.deepEqual([m.process, m.start, m.done], [true, null, null]);
    assert.equal(await by(owner, 'pm_start_by_itself', id, 'step'), null);
    await refused(/can't go there|can't do this/, by(owner, 'pm_quick_move', id, 'doing', {}));
    assert.equal((await row(id)).step, was);
  }
});

console.log(`\n${passed} passed`);
