/**
 * What we promised each sponsor (migration 111), run as real users against PGlite: who may change them, whose Inbox they
 * reach, and that they survive a new season and Recently deleted.
 *
 *   node tests/sponsorPromises.test.mjs
 */
import assert from 'node:assert/strict';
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
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('pr-admin@ufl.edu', 'Ada Admin', ['admin']);
const coord = await person('pr-coord@ufl.edu', 'Cora Coordinator', ['member', 'coordinator']);
const treasurer = await person('pr-tres@ufl.edu', 'Tia Treasurer', ['member', 'treasurer']);   // sees Sponsors, can't edit
const member = await person('pr-member@ufl.edu', 'Mia Member', ['member']);
const guest = await person('pr-guest@ufl.edu', 'Gus Guest', ['guest']);

const newCard = async (name, season = '2025-2026') => (await rows(`insert into sponsor_cards (name, stage, season) values ($1, 'received', $2) returning id`, [name, season]))[0].id;
const day = async (d) => (await rows(`select ((now() at time zone 'America/New_York')::date + $1::int)::text as d`, [d]))[0].d;
const add = (card, fields) => by(coord, 'save_sponsor_promise', null, card, fields);
const list = (card) => rows(`select what, done_at is not null as done, done_by, done_by_name, owner_id from sponsor_promises where card_id = $1 and removed_at is null order by what`, [card]);
const inbox = async (uid) => (await by(uid, 'my_inbox')).filter((r) => r.kind === 'promise');
const ford = await newCard('Ford');

await test('people who edit Sponsors add, change, tick off and remove; everyone else is refused by the database', async () => {
  const id = await add(ford, { what: '  Logo on \n the car ', due_on: '2026-03-01', owner_id: treasurer });
  await by(coord, 'save_sponsor_promise', id, null, { owner_id: '' });
  for (const uid of [treasurer, member, guest, null]) {
    await assert.rejects(by(uid, 'save_sponsor_promise', null, ford, { what: 'x' }), /does not allow|permission denied/);
    await assert.rejects(by(uid, 'save_sponsor_promise', id, null, { done: true }), /does not allow|permission denied/);
    await assert.rejects(by(uid, 'remove_sponsor_promise', id, true), /does not allow|permission denied/);
    await assert.rejects(as(uid, () => db.query(`update sponsor_promises set what = 'x'`)), /permission denied/);
  }
  await by(coord, 'save_sponsor_promise', id, null, { owner_id: treasurer });
  assert.equal((await list(ford))[0].what, 'Logo on the car');
  await by(coord, 'save_sponsor_promise', id, null, { done: true });
  await by(admin, 'save_sponsor_promise', id, null, { done: true, what: 'Logo on the hood' });
  const [p] = await list(ford);
  assert.deepEqual([p.what, p.done, p.done_by_name, p.owner_id], ['Logo on the hood', true, 'Cora Coordinator', treasurer], 'the first tick keeps its name, other fields stay');
  await by(coord, 'save_sponsor_promise', id, null, { done: false });
  assert.deepEqual([(await list(ford))[0].done, (await list(ford))[0].done_by_name], [false, '']);
  await by(coord, 'remove_sponsor_promise', id, true);
});

await test('only people who can see Sponsors can read them, and a removed one is hidden until Undo', async () => {
  const id = await add(ford, { what: 'Two posts' });
  const seen = (uid) => as(uid, async () => (await db.query('select what from sponsor_promises')).rows.map((r) => r.what));
  assert.deepEqual(await seen(treasurer), ['Two posts']);
  assert.deepEqual(await seen(member), []);
  assert.deepEqual(await seen(guest), []);
  await by(coord, 'save_sponsor_promise', id, null, { done: true });
  await by(coord, 'remove_sponsor_promise', id, true);
  assert.deepEqual(await seen(treasurer), []);
  await assert.rejects(by(coord, 'save_sponsor_promise', id, null, { what: 'x' }), /removed by someone else/);
  await by(admin, 'remove_sponsor_promise', id, false);
  assert.equal((await list(ford))[0].done_by_name, 'Cora Coordinator', 'Undo keeps who ticked it');
});

await test('the person named ticks their own off and back on with only "see Sponsors", and can change nothing else', async () => {
  const denied = /does not allow|permission denied/;
  const mine = await add(ford, { what: 'Shop visit', owner_id: treasurer });
  const theirs = await add(ford, { what: 'Race week post', owner_id: coord });
  await by(treasurer, 'save_sponsor_promise', mine, null, { done: true });
  assert.equal((await list(ford)).find((p) => p.what === 'Shop visit').done_by_name, 'Tia Treasurer');
  await by(treasurer, 'save_sponsor_promise', mine, null, { done: false });
  await assert.rejects(by(treasurer, 'save_sponsor_promise', theirs, null, { done: true }), denied);
  for (const more of [{ what: 'x' }, { due_on: '' }, { owner_id: '' }]) await assert.rejects(by(treasurer, 'save_sponsor_promise', mine, null, { done: true, ...more }), denied);
  await assert.rejects(by(treasurer, 'save_sponsor_promise', null, ford, { done: true }), denied);
  await assert.rejects(by(treasurer, 'remove_sponsor_promise', mine, true), denied);
  await db.query(`update sponsor_promises set owner_id = $1 where id = $2`, [member, mine]);   // named, but can't see Sponsors
  await assert.rejects(by(member, 'save_sponsor_promise', mine, null, { done: true }), denied);
  assert.equal((await list(ford)).find((p) => p.what === 'Shop visit').done, false);
  for (const id of [mine, theirs]) await by(coord, 'remove_sponsor_promise', id, true);
});

await test('it needs words, one line, a sponsor, and someone who can see Sponsors', async () => {
  await assert.rejects(add(ford, { what: '  ' }), /Write what you promised/);
  await assert.rejects(add(ford, { what: 'x'.repeat(201) }), /one line/);
  await assert.rejects(add(guest, { what: 'x' }), /not found/);
  await assert.rejects(add(ford, { what: 'x', owner_id: member }), /can see Sponsors/);
});

await test('Inbox: late and due within a week go to the person named, otherwise to whoever runs Sponsors', async () => {
  const card = await newCard('Hexcel');
  await add(card, { what: 'Late, Tia', due_on: await day(-1), owner_id: treasurer });
  const soon = await add(card, { what: 'Soon, nobody', due_on: await day(7) });
  await add(card, { what: 'Later', due_on: await day(8) });
  await add(card, { what: 'No date' });
  const t = await inbox(treasurer);
  assert.deepEqual(t.map((r) => [r.title, r.urgent, r.href]), [['Promised to Hexcel: Late, Tia', true, `sponsors/#/sponsors/${card}`]]);
  const c = await inbox(coord);
  assert.deepEqual(c.map((r) => [r.title, r.urgent]), [['Promised to Hexcel: Soon, nobody', false]]);
  assert.match(c[0].note, /nobody is on it/);
  assert.deepEqual(await inbox(admin), [], 'an Admin is not told while there is a Business Coordinator');
  assert.deepEqual(await inbox(member), []);

  // the person named stops seeing Sponsors: it doesn't get lost
  await db.query(`delete from profile_roles where user_id = $1 and role = 'treasurer'`, [treasurer]);
  assert.deepEqual(await inbox(treasurer), []);
  assert.equal((await inbox(coord)).length, 2);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'treasurer')`, [treasurer]);

  // nobody is coordinator: whoever can edit is told
  await db.query(`delete from profile_roles where user_id = $1 and role = 'coordinator'`, [coord]);
  assert.equal((await inbox(admin)).length, 1);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'coordinator')`, [coord]);

  await by(coord, 'save_sponsor_promise', soon, null, { done: true });
  assert.deepEqual(await inbox(coord), [], 'done: gone from the Inbox');
});

await test('late promises sort in with the follow-ups, most urgent first', async () => {
  const card = await newCard('Sorted');
  await db.query(`update sponsor_cards set stage = 'contacted', owner_id = $1, follow_up = $2 where id = $3`, [coord, await day(-2), card]);
  await add(card, { what: 'older', due_on: await day(-3) });
  await add(card, { what: 'newer', due_on: await day(-1) });
  const mine = (await by(coord, 'my_inbox')).filter((r) => r.app === 'sponsors').map((r) => r.title);
  assert.deepEqual(mine, ['Promised to Sorted: older', 'Follow up with Sorted', 'Promised to Sorted: newer']);
});

await test('the next season: unfinished promises come along once, finished ones stay', async () => {
  for (const how of ['renew', 'again']) {
    const old = await newCard(`Bosch ${how}`);
    const done = await add(old, { what: 'Done one' });
    await by(coord, 'save_sponsor_promise', done, null, { done: true });
    await add(old, { what: 'Open one', due_on: '2026-09-01', owner_id: treasurer });
    await by(coord, 'remove_sponsor_promise', await add(old, { what: 'Removed one' }), true);
    if (how === 'renew') await by(coord, 'renew_sponsor_card', old, '2026-2027');
    else assert.equal(await by(coord, 'ask_sponsors_again', [old], '2026-2027', 'Blaze'), 1);
    const [{ id: fresh }] = await rows(`select id from sponsor_cards where renewed_from = $1`, [old]);
    assert.deepEqual((await list(fresh)).map((p) => [p.what, p.owner_id]), [['Open one', treasurer]], how);
    assert.deepEqual((await list(old)).map((p) => p.what), ['Done one'], how);
    const [note] = await rows(`select body from sponsor_activity where card_id = $1 and body like '%moved to%'`, [old]);
    assert.equal(note.body, '1 unfinished promise moved to the 2026-2027 card.');
  }
  await assert.rejects(by(treasurer, 'renew_sponsor_card', ford, '2026-2027'), /does not allow/);
  await assert.rejects(by(treasurer, 'ask_sponsors_again', [ford], '2026-2027', ''), /does not allow/);
});

await test('deleting a sponsor and putting it back keeps its promises, with who did what', async () => {
  const card = await newCard('Molicel');
  await by(coord, 'save_sponsor_promise', await add(card, { what: 'A' }), null, { done: true });
  await add(card, { what: 'B', owner_id: treasurer, due_on: await day(-1) });
  const before = await list(card);
  await by(coord, 'delete_sponsor_card', card);
  assert.equal((await list(card)).length, 0);
  assert.ok(!(await inbox(treasurer)).some((r) => /Molicel/.test(r.title)));
  const [{ id }] = await rows(`select id from deleted_records where record_id = $1`, [card]);
  await assert.rejects(by(treasurer, 'restore_deleted_record', id), /does not allow/);
  await by(coord, 'restore_deleted_record', id);
  assert.deepEqual(await list(card), before);
});

await db.close();
console.log(`\n${passed} passed`);
