/**
 * Accept several new people (156, shared/accept-several.js): the same functions as for one person, one after another, against
 * the whole database. Who can't be ticked, who may place whom, and what is said when some of it doesn't work.
 *
 *   node tests/acceptSeveral.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { tickable, tickHTML, placeOptions, barHTML, acceptSeveral, acceptedWords } from '../shared/accept-several.js';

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
const rows = async (q, p = []) => (await db.query(q, p)).rows;
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
/** What the pages call, signed in as this person. */
const client = (uid) => {
  const answer = (work) => as(uid, work).then((data) => ({ data, error: null }), (error) => ({ data: null, error }));
  const args = { accept_member: ['p_user'], set_person_org: ['p_user', 'p_items'], waiting_people: [], waiting_removed_before: [] };
  return {
    rpc: (fn, p) => answer(() => rows(`select * from ${fn}(${args[fn].map((_, i) => `$${i + 1}`).join(', ')})`, args[fn].map((k) => (k === 'p_items' ? JSON.stringify(p[k]) : p[k])))),
    from: () => ({ select: () => ({ eq: (_, id) => answer(() => rows(`select division_id, subsystem_id, main from person_org where user_id = $1`, [id])) }) }),
  };
};
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`, email = `${name.toLowerCase()}@ufl.edu`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3, now())`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return { id, full_name: name, email };
}
const admin = await person('Ada', ['admin']), chief = await person('Cam', ['ce']), member = await person('Mia', ['member']);
await db.query(`delete from role_permissions where role = 'ce' and permission = 'users.manage'`);   // only their own division then
const [{ id: elec }] = await rows(`insert into org_divisions (name) values ('Zeta Electrical') returning id`);
const [{ id: mech }] = await rows(`insert into org_divisions (name) values ('Zeta Mechanical') returning id`);
const sub = async (d, name) => (await rows(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [d, name]))[0].id;
const pack = await sub(elec, 'Pack'), aero = await sub(mech, 'Aero');
await db.query(`insert into person_org (user_id, division_id, main) values ($1, $2, true)`, [chief.id, elec]);
const [a, b, c, late, again, cleared] = [await person('Ann', ['guest']), await person('Bob', ['guest']), await person('Col', ['guest']),
  await person('Lou', ['guest']), await person('Rex', ['guest']), await person('Cleo', ['guest'])];
await db.query(`update auth.users set email_confirmed_at = null where id = $1`, [late.id]);
await db.query(`insert into removed_people (email, full_name, roles, kind, note, removed_at, removed_by_name) values ('REX@ufl.edu', 'Rex', '{member}', 'removed', 'a private note', now() - interval '1 day', 'Ada')`);
await db.query(`insert into removed_people (email, full_name, roles, kind, note, removed_at, removed_by_name, cleared_at) values ('cleo@ufl.edu', 'Cleo', '{member}', 'removed', '', now() - interval '1 day', 'Ada', now())`);
const isMember = async (p) => (await rows(`select is_member($1) m`, [p.id]))[0].m;
const placesOf = async (p) => (await rows(`select s.name, o.main from person_org o left join org_subsystems s on s.id = o.subsystem_id where o.user_id = $1 order by s.name`, [p.id])).map((x) => `${x.name}${x.main ? ' *' : ''}`);

console.log('Accept several new people (156)');

await test('who can be ticked: not without a confirmed email, not somebody removed before unless they were let back in', async () => {
  for (const who of [admin, chief]) {
    const can = await tickable(client(who.id));
    assert.deepEqual([a, b, c, late, again, cleared].map((p) => can.get(p.id)), [true, true, true, 'unconfirmed', 'removed', true]);
  }
  assert.match(tickHTML(late, 'unconfirmed', false), /disabled/);
  assert.match(tickHTML(again, 'removed', false), /disabled/);
  assert.doesNotMatch(tickHTML(a, true, false), /disabled|checked/);
});

await test('who may not accept people is told nothing, and when it can\'t be read nobody can be ticked', async () => {
  assert.equal(await tickable(client(member.id)), null);
  assert.equal(await tickable(client(a.id)), null);
  assert.equal(await tickable({ rpc: async (fn) => (fn === 'waiting_people' ? { data: [], error: null } : { data: null, error: { message: 'no such function' } }) }), null);
  assert.equal(await tickable({ rpc: async () => { throw new Error('offline'); } }), null);
  assert.equal((await as(chief.id, () => rows(`select * from removed_people`))).length, 0);   // who, when and why stay with people managers
});

await test('the choices: only the divisions this person may change, no archived ones, and "No subsystem yet" first', () => {
  const divs = [{ id: 1, name: 'E' }, { id: 2, name: 'M' }, { id: 3, name: 'Old', archived_at: 'x' }];
  const subs = [{ id: 'p', division_id: 1, name: 'Pack' }, { id: 'q', division_id: 1, name: 'Gone', archived_at: 'x' }, { id: 'r', division_id: 2, name: 'Aero' }, { id: 's', division_id: 3, name: 'Old one' }];
  const names = (scope) => placeOptions(divs, subs, scope).map((o) => o.label);
  assert.deepEqual(names('all'), ['No subsystem yet', 'Pack', 'Aero']);
  assert.deepEqual(names(new Set([1])), ['No subsystem yet', 'Pack']);
  assert.match(barHTML({ people: [], place: null, mayPlace: false }), /data-accept-all disabled>Accept</);
  assert.match(barHTML({ people: [a, b], place: null, mayPlace: true }), />Accept 2</);
});

await test('a Chief Engineer accepts two into their division; the database names whoever it refuses, and the rest go on', async () => {
  const steps = [], place = { value: pack, label: 'Pack' };
  const done = await acceptSeveral(client(chief.id), [a, late, b], place, (i) => steps.push(i));
  assert.deepEqual(steps, [1, 2, 3]);
  assert.deepEqual([await isMember(a), await isMember(late), await isMember(b)], [true, false, true]);
  assert.deepEqual([await placesOf(a), await placesOf(b), await placesOf(late)], [['Pack *'], ['Pack *'], []]);
  const { said, problems } = acceptedWords(done, place);
  assert.equal(said, 'Ann and Bob are on the team now. They\'re all in Pack.');
  assert.match(problems[0], /^Lou wasn't accepted: They haven't confirmed their email address yet/);
});

await test('somewhere they may not place: accepted all the same, and said', async () => {
  const place = { value: aero, label: 'Aero' };
  const done = await acceptSeveral(client(chief.id), [c], place);
  assert.equal(await isMember(c), true);
  assert.deepEqual(await placesOf(c), []);
  const { said, problems } = acceptedWords(done, place);
  assert.equal(said, 'Col is on the team now.');
  assert.match(problems[0], /^Col is on the team, but not in Aero yet: You can only change subsystems in your own divisions/);
});

await test('a place they were given meanwhile stays; without a subsystem nobody is placed', async () => {
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true)`, [cleared.id, mech, aero]);
  await acceptSeveral(client(admin.id), [cleared], { value: pack, label: 'Pack' });
  assert.deepEqual(await placesOf(cleared), ['Aero *', 'Pack']);
  const dora = await person('Dora', ['guest']);
  assert.equal(acceptedWords(await acceptSeveral(client(admin.id), [dora], null), null).said, 'Dora is on the team now.');
  assert.deepEqual(await placesOf(dora), []);
});

await test('somebody who may not accept people accepts nobody', async () => {
  const eli = await person('Eli', ['guest']);
  const done = await acceptSeveral(client(member.id), [eli], null);
  assert.equal(done.accepted.length, 0);
  assert.equal(await isMember(eli), false);
});

console.log(`\n${passed} passed`);
