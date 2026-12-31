/**
 * Stop watching several Workbench items, and Undo (orders/js/projects/stopWatching.js): the rules, and against the database, that it
 * only ever changes the person's own watching.
 *
 *   node tests/stopWatching.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { stopWatching, watchAgain, saysStopped, saysAgain } from '../orders/js/projects/stopWatching.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').slice(0, 6).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const refuse = (message, code = 'P0001') => Object.assign(new Error(message), { code });
/** A made-up server: what I watch and help with; `on` may refuse a call (before) or lose its answer (after). */
function server(watch, { help = [], before = () => {}, after = () => {} } = {}) {
  const w = new Set(watch), calls = [];
  return { w, calls, me: 'me',
    part: async (ids) => ({ watch: new Set(ids.filter((i) => w.has(i))), help: new Set(ids.filter((i) => help.includes(i))) }),
    set: async (id, on) => {
      calls.push([id, on]);
      before(id, on);
      on ? w.add(id) : w.delete(id);
      after(id, on);
    } };
}
const item = (n, more = {}) => ({ id: `i${n}`, key: `BAT-${n}`, title: `Part ${n}`, owner_id: 'other', ...more });
const some = (n) => Array.from({ length: n }, (_, k) => item(k + 1));
const ids = (list) => list.map((i) => i.id).sort();

console.log('Stop watching');

await test('only the ones watched right now; Undo brings back those, and not the others', async () => {
  const items = some(4), s = server(['i1', 'i2', 'i3', 'i9']);
  const r = await stopWatching(items, s);
  assert.deepEqual([ids(r.stopped), r.not, r.theirs, [...s.w]], [['i1', 'i2', 'i3'], 1, 0, ['i9']]);
  assert.equal(saysStopped(r, items), 'You stopped watching 3 items. 1 other wasn\'t watched.');
  const back = await watchAgain(r.stopped, s);
  assert.deepEqual([...s.w].sort(), ['i1', 'i2', 'i3', 'i9'], 'i4 stays unwatched');
  assert.equal(saysAgain(back, r.stopped), 'You\'re watching 3 items again.');
});

await test('says so only when some of the stopped ones are theirs', async () => {
  const one = [item(1, { owner_id: 'me' })];
  assert.equal(saysStopped(await stopWatching(one, server(['i1'])), one), 'You stopped watching "Part 1". You still get messages about it, because you own it or help with it.');
  const items = [item(1, { owner_id: 'me' }), item(2), item(3), item(4, { owner_id: 'me' })];
  const r = await stopWatching(items, server(['i1', 'i2', 'i3'], { help: ['i2'] }));
  assert.equal(r.theirs, 2, 'an own item that wasn\'t watched isn\'t counted');
  assert.match(saysStopped(r, items), /^You stopped watching 3 items\. You still get messages about 2 of them, because you own or help with them\./);
  const alone = some(2);
  assert.equal(saysStopped(await stopWatching(alone, server(['i1', 'i2'])), alone), 'You stopped watching 2 items.');
});

await test('a failure in the middle: the rest goes on, the notice says how many, and Undo takes only what happened', async () => {
  const items = some(30);
  const s = server(ids(items), { before: (id) => { if (id === 'i7') throw refuse('That item doesn\'t exist.'); } });
  const r = await stopWatching(items, s);
  assert.equal(r.stopped.length, 29);
  assert.equal(saysStopped(r, items), 'You stopped watching 29 items. 1 item couldn\'t be changed: BAT-7 (That item doesn\'t exist.).');
  s.calls.length = 0;
  await watchAgain(r.stopped, s);
  assert.ok(!s.calls.some(([id]) => id === 'i7') && s.calls.length === 29);
  const none = await stopWatching(items, server(ids(items), { before: () => { throw refuse('No.'); } }));
  assert.match(saysStopped(none, items), /^30 items couldn't be changed: .*…\.$/);
});

await test('a lost answer: what did happen counts, what didn\'t doesn\'t', async () => {
  const items = some(3), lost = () => new TypeError('Failed to fetch');
  const s = server(ids(items), { before: (id) => { if (id === 'i1') throw lost(); }, after: (id) => { if (id === 'i2') throw lost(); } });
  const r = await stopWatching(items, s);
  assert.deepEqual([ids(r.stopped), r.failed.map((f) => f.id)], [['i2', 'i3'], ['i1']]);
});

await test('gone from the list meanwhile: nothing is asked, and it says so', async () => {
  const s = server([]);
  assert.equal(saysStopped(await stopWatching([item(1)], s), [item(1)]), 'You weren\'t watching it any more.');
  assert.deepEqual(s.calls, []);
  await assert.rejects(stopWatching([item(1)], { ...s, part: async () => { throw new Error('offline'); } }), /offline/, 'no look, no change');
});

const db = await freshDb();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const all = async (sql, p = []) => (await db.query(sql, p)).rows;
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally { await db.exec('reset role'); }
}
await test('in the database: my own rows only, also without the right to change the items; one in a Space hidden since is left out', async () => {
  const person = async (n, roles) => {
    const id = `00000000-0000-0000-0000-00000000000${n}`;
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `sw-${n}@ufl.edu`, { full_name: `Person ${n}` }]);
    await db.query(`delete from profile_roles where user_id = $1`, [id]);
    for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
    return id;
  };
  const admin = await person(1, ['admin']), mel = await person(2, ['member']), sam = await person(3, ['member']);
  const div = (await one(`insert into org_divisions (name) values ('Electrical') returning id`)).id;
  const space = async (name) => (await one(`select p.* from pm_projects p join (select $1::uuid id) s on s.id = p.subsystem_id`, [(await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [div, name])).id]));
  const [open, hidden] = [await space('Battery'), await space('Secret')];
  const make = async (p, n) => (await one(`insert into pm_items (project_id, type_id, status_id, category, seq, key, title)
    select $1::uuid, t.id, s.id, s.category, $2::int, $3, 'Part ' || $2::int from (select id, workflow_id from pm_types where project_id = $1 and level = 1 order by sort limit 1) t
    join lateral (select id, category from pm_statuses where workflow_id = t.workflow_id order by sort limit 1) s on true returning id, key, title, owner_id`, [p.id, n, `${p.key}-${n}`]));
  const items = [await make(open, 1), await make(open, 2), await make(open, 3), await make(hidden, 1)];
  for (const i of items) for (const u of [mel, sam]) await as(u, () => db.query('select pm_watch($1, true)', [i.id]));
  await as(mel, () => db.query('select pm_watch($1, false)', [items[1].id]));
  await assert.rejects(as(mel, () => db.query(`select pm_update_item($1, null, '{"priority": "high"}')`, [items[0].id])), /Only|can't|role/i, 'Mel may not change them');
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [hidden.id]);
  const by = { me: mel,
    part: (list) => as(mel, async () => {
      const found = await all(`select item_id, kind from pm_people where user_id = $1 and item_id = any($2)`, [mel, list]);
      return { watch: new Set(found.filter((r) => r.kind === 'watch').map((r) => r.item_id)), help: new Set() };
    }),
    set: null };
  let turn = Promise.resolve();   // one database connection: one call after the other
  by.set = (id, on) => (turn = turn.catch(() => {}).then(() => as(mel, () => db.query('select pm_watch($1, $2)', [id, on]))));
  const watching = async (u) => (await all(`select i.key from pm_people w join pm_items i on i.id = w.item_id where w.user_id = $1 and w.kind = 'watch' order by i.key`, [u])).map((r) => r.key);
  const was = [await watching(mel), await watching(sam)];
  const r = await stopWatching(items, by);
  assert.deepEqual(r.stopped.map((i) => i.key), [items[0].key, items[2].key]);
  assert.deepEqual(await watching(mel), [items[3].key]);
  assert.deepEqual(await watching(sam), was[1], 'nobody else\'s');
  await watchAgain(r.stopped, by);
  assert.deepEqual(await watching(mel), was[0]);
  assert.ok(admin);
});
await db.close();

console.log(`\n${passed} passed`);
