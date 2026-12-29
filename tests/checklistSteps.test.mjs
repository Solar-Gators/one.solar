/**
 * Migration 127: a Workbench checklist is changed one step at a time (pm_add_check, pm_tick_check, pm_remove_check), so two
 * people, or two quick ticks, don't undo each other. The same people may do it as with the whole list (pm_save_checklist),
 * which still works for pages opened before the update.
 *
 *   node tests/checklistSteps.test.mjs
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
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('c-admin@ufl.edu', 'Ada Admin', ['admin']);
const other = await person('c-oth@ufl.edu', 'Ozzy Other', ['member']);
const owner = await person('c-own@ufl.edu', 'Oli Owner', ['member']);
const collab = await person('c-col@ufl.edu', 'Coco Collab', ['member']);
const contrib = await person('c-con@ufl.edu', 'Connie Contributor', ['member']);
const viewer = await person('c-view@ufl.edu', 'Vic Viewer', ['member']);
const outsider = await person('c-out@ufl.edu', 'Otto Outside', ['member']);
const guest = await person('c-guest@ufl.edu', 'Gus Guest', ['guest']);

const project = await by(admin, 'pm_save_project', null, { key: 'chk', name: 'Checklists', visibility: 'private' });
const role = async (key) => (await one(`select id from pm_roles where project_id = $1 and key = $2`, [project.id, key])).id;
// "Helper" may make items but not edit other people's: the checklist only of an item they own, reported or help with
const helper = (await one(`insert into pm_roles (project_id, key, name, caps) values ($1, 'helper', 'Helper', '{view,create,comment}') returning id`, [project.id])).id;
await by(admin, 'pm_set_member', project.id, contrib, await role('contributor'));
for (const p of [owner, collab, other]) await by(admin, 'pm_set_member', project.id, p, helper);
await by(admin, 'pm_set_member', project.id, viewer, await role('viewer'));
const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [project.id])).id;
const newItem = async (checklist) => (await by(admin, 'pm_create_item', randomUUID(), { project_id: project.id, type_id: type, title: 'Battery pack', owner_id: owner, collaborators: [collab], checklist })).id;
const list = (item) => rows(`select id, text, done, sort, done_by, done_at from pm_checklist where item_id = $1 order by sort, id`, [item]);
const texts = async (item) => (await list(item)).map((c) => c.text + (c.done ? '✓' : '')).join(' ');

console.log('Checklist steps (127)');

await test('two people tick, add and remove on the same list, each from an older copy: nothing is undone', async () => {
  const item = await newItem(['A', 'B', 'C', 'D']);
  const [a, b, c, d] = await list(item);
  await by(admin, 'pm_tick_check', item, a.id, true);
  await by(owner, 'pm_tick_check', item, b.id, true);
  await by(admin, 'pm_add_check', item, randomUUID(), 'E');
  await by(owner, 'pm_add_check', item, randomUUID(), 'F');
  await by(admin, 'pm_remove_check', item, c.id);
  const now = await by(owner, 'pm_tick_check', item, d.id, true);
  assert.equal(await texts(item), 'A✓ B✓ D✓ E F');
  assert.deepEqual(now.map((s) => s.text + (s.done ? '✓' : '')).join(' '), 'A✓ B✓ D✓ E F', 'the answer is the whole list as it is now');
  assert.deepEqual(Object.keys(now[0]).sort(), ['done', 'id', 'text']);
  const saved = await list(item);
  assert.deepEqual([saved[0].done_by, saved[1].done_by], [admin, owner]);
});

await test('the old way, for comparison: two copies of the whole list undo each other', async () => {
  const item = await newItem(['A', 'B']);
  const copy = (await list(item)).map(({ id, text, done }) => ({ id, text, done }));
  const ticked = (i) => JSON.stringify(copy.map((c, k) => (k === i ? { ...c, done: true } : c)));
  await by(admin, 'pm_save_checklist', item, ticked(0));
  await by(owner, 'pm_save_checklist', item, ticked(1));
  assert.equal(await texts(item), 'A B✓');
});

await test('a page opened before the update can still save the whole list, also after steps were changed one by one', async () => {
  const item = await newItem(['A']);
  await by(admin, 'pm_add_check', item, randomUUID(), 'B');
  const copy = (await list(item)).map(({ id, text }) => ({ id, text, done: true }));
  await by(admin, 'pm_save_checklist', item, JSON.stringify([...copy, { text: 'C', done: false }]));
  assert.equal(await texts(item), 'A✓ B✓ C');
});

await test('ticking twice keeps who ticked it first; taking the tick away clears it', async () => {
  const item = await newItem(['A']);
  const [a] = await list(item);
  await by(owner, 'pm_tick_check', item, a.id, true);
  const first = (await list(item))[0];
  await by(admin, 'pm_tick_check', item, a.id, true);
  assert.deepEqual((await list(item))[0], first);
  await by(admin, 'pm_tick_check', item, a.id, false);
  const off = (await list(item))[0];
  assert.deepEqual([off.done, off.done_by, off.done_at], [false, null, null]);
});

await test('the same step sent twice (the first answer was lost) is there once', async () => {
  const item = await newItem([]);
  const id = randomUUID();
  await by(owner, 'pm_add_check', item, id, '  Cut foam  ');
  await by(owner, 'pm_add_check', item, id, '  Cut foam  ');
  assert.equal(await texts(item), 'Cut foam');
});

await test('a step someone removed: a tick or a second removal changes nothing', async () => {
  const item = await newItem(['A', 'B']);
  const [a] = await list(item);
  await by(owner, 'pm_remove_check', item, a.id);
  assert.deepEqual((await by(admin, 'pm_tick_check', item, a.id, true)).map((s) => s.text), ['B']);
  await by(admin, 'pm_remove_check', item, a.id);
  assert.equal(await texts(item), 'B');
});

await test("a step of another item can't be changed or taken through this one", async () => {
  const mine = await newItem(['Mine']);
  const another = await newItem(['Theirs']);
  const [t] = await list(another);
  await by(owner, 'pm_tick_check', mine, t.id, true);
  await by(owner, 'pm_remove_check', mine, t.id);
  await assert.rejects(by(owner, 'pm_add_check', mine, t.id, 'Copy'), /duplicate|exist/);
  assert.equal(await texts(another), 'Theirs');
});

await test('at most 100 steps, none empty, long ones cut at 300 letters', async () => {
  const item = await newItem(Array.from({ length: 99 }, (_, i) => `S${i}`));
  await assert.rejects(by(owner, 'pm_add_check', item, randomUUID(), '   '), /Write something/);
  await by(owner, 'pm_add_check', item, randomUUID(), 'x'.repeat(400));
  await assert.rejects(by(owner, 'pm_add_check', item, randomUUID(), 'One more'), /up to 100/);
  const all = await list(item);
  assert.equal(all.length, 100);
  assert.equal(all.at(-1).text.length, 300);
});

await test('the same people as before may change it, and nobody else', async () => {
  const item = await newItem(['A']);
  const [a] = await list(item);
  const whole = JSON.stringify([{ id: a.id, text: 'A', done: true }]);
  const tries = [['pm_add_check', item, randomUUID(), 'No'], ['pm_tick_check', item, a.id, true], ['pm_remove_check', item, a.id]];
  for (const who of [viewer, other, outsider, guest, null]) {
    await assert.rejects(by(who, 'pm_save_checklist', item, whole), undefined, 'refused the old way');
    for (const [fn, ...args] of tries) await assert.rejects(by(who, fn, ...args), /can't|Only people who work in this Space|permission denied|doesn't exist|accept|sign/i, `${fn} by ${who}`);
  }
  assert.equal(await texts(item), 'A');
  for (const who of [admin, contrib, owner, collab]) {
    await by(who, 'pm_save_checklist', item, JSON.stringify([{ id: a.id, text: 'A', done: false }]));
    await by(who, 'pm_tick_check', item, a.id, true);
    assert.equal((await list(item))[0].done_by, who);
  }
  await assert.rejects(by(owner, 'pm_tick_check', randomUUID(), a.id, true), /doesn't exist/);
  for (const inside of ['pmx_checklist_item', 'pmx_checklist_now']) await assert.rejects(by(admin, inside, item), /permission denied/);
});

await test('the item counts as changed, without a new version (so an open edit form can still be saved)', async () => {
  const item = await newItem(['A']);
  const [a] = await list(item);
  await db.query(`update pm_items set updated_at = '2020-01-01' where id = $1`, [item]);
  const before = await one(`select version from pm_items where id = $1`, [item]);
  await by(owner, 'pm_tick_check', item, a.id, true);
  const after = await one(`select version, updated_at > '2021-01-01' as fresh from pm_items where id = $1`, [item]);
  assert.deepEqual([after.version, after.fresh], [before.version, true]);
});

console.log(`\n${passed} passed`);
