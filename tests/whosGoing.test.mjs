/**
 * Who else is going (166): people invited to an event see the names of the others who answered Going, and nothing else.
 *
 *   node tests/whosGoing.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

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

console.log('Who else is going (166)');
const db = await freshDb();
let n = 0;
async function person(name, role) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
  await role_(id, role);
  return id;
}
async function role_(id, role) {
  await db.query('delete from profile_roles where user_id = $1', [id]);
  await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, role]);
}
const [lee, mia, max, zoe, kai, out, guest] = [await person('Lee Lead', 'subsystem_lead'), await person('Mia Member', 'member'), await person('Max Member', 'member'),
  await person('Zoe Member', 'member'), await person('Kai Member', 'member'), await person('Ola Outside', 'member'), await person('Gus Guest', 'guest')];
async function as(uid, fn, more = {}) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid || '', JSON.stringify({ sub: uid, ...more })]);
  await db.exec(`set role ${uid ? 'authenticated' : 'anon'}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const going = (uid, id = event) => by(uid, 'ev_going', id);
const soon = (h) => new Date(Date.now() + h * 36e5).toISOString();
const make = async (more = {}) => (await by(lee, 'ev_save_event', null, { title: 'Workday', starts_at: soon(48), ends_at: soon(50), ask_rsvp: true, invite: { people: [mia, max, zoe, kai] }, ...more })).id;

let event = await make();
await by(max, 'ev_rsvp', event, 'yes', 'Bringing the drill');
await by(zoe, 'ev_rsvp', event, 'maybe', 'Exam that week');
await by(kai, 'ev_rsvp', event, 'no', 'Away');

await test('an invited person sees the names of the others who said Going: no maybe, no can\'t, no reasons, no ids', async () => {
  assert.deepEqual(await going(mia), ['Max Member']);
  assert.deepEqual(await going(zoe), ['Max Member'], 'whatever they answered themselves');
  assert.deepEqual(await going(max), [], 'their own name isn\'t among the others');
  await by(mia, 'ev_rsvp', event, 'yes', '');
  assert.deepEqual(await going(zoe), ['Max Member', 'Mia Member']);
  await by(mia, 'ev_rsvp', event, 'maybe', '');
  assert.deepEqual(await going(zoe), ['Max Member'], 'gone as soon as the answer changes');
});
await test('the answers themselves stay closed: an invited person still reads only their own', async () => {
  const rows = await as(mia, async () => (await db.query('select user_id from ev_rsvps where event_id = $1', [event])).rows);
  assert.deepEqual(rows.map((r) => r.user_id), [mia]);
  assert.deepEqual(await as(mia, async () => (await db.query('select user_id from ev_invitees where event_id = $1', [event])).rows.map((r) => r.user_id)), [mia]);
});
await test('nobody else: not invited, a guest, a signed-out visitor, an AI, someone who only checked in', async () => {
  for (const id of [out, guest]) assert.deepEqual(await going(id), []);
  await assert.rejects(going(null), /permission denied/);
  assert.deepEqual(await as(mia, async () => (await db.query('select ev_going($1) as r', [event])).rows[0].r, { client_id: 'some-ai' }), []);
  await db.query(`insert into ev_attendance (event_id, user_id, how) values ($1, $2, 'host')`, [event, out]);
  assert.equal(await by(out, 'ev_sees', event), true, 'they can open the event');
  assert.deepEqual(await going(out), [], 'but see no names');
  await db.query('delete from ev_attendance where event_id = $1', [event]);
});
await test('only while on its list: whoever hasn\'t answered leaves it with the invitation; whoever has stays on it, as before (064)', async () => {
  await by(mia, 'ev_rsvp', event, null, '');
  assert.deepEqual(await going(mia), ['Max Member']);
  await by(lee, 'ev_save_event', event, { invite: { people: [zoe, kai] } });
  assert.deepEqual(await going(mia), [], 'not invited any more');
  assert.deepEqual(await going(zoe), ['Max Member']);
  await db.query('delete from ev_invitees where event_id = $1 and user_id = $2', [event, max]);
  assert.deepEqual([await going(max), await going(zoe)], [[], []], 'off the list: sees nobody, and isn\'t shown');
  await by(lee, 'ev_save_event', event, { invite: { people: [mia, max, zoe, kai] } });
  await by(mia, 'ev_rsvp', event, 'maybe', '');
});
await test('left out: someone excused, and someone who left the team', async () => {
  await by(lee, 'ev_set_excused', event, max, true, 'Sick');
  assert.deepEqual(await going(mia), []);
  await by(lee, 'ev_set_excused', event, max, false, '');
  await role_(max, 'alumni');
  assert.deepEqual(await going(mia), []);
  assert.deepEqual(await going(max), [], 'a former member sees nobody');
  await role_(max, 'member');
});
await test('the event\'s link alone shows nothing; joining by it puts them on the list, as before', async () => {
  const open = await make({ title: 'Open house', invite: { people: [mia], link: true } });
  await by(mia, 'ev_rsvp', open, 'yes', '');
  const { token } = await by(lee, 'ev_invite_link', 'event', open, false).then((t) => (typeof t === 'string' ? { token: t } : t));
  assert.deepEqual(await going(out, open), []);
  await by(out, 'ev_join_link', token);
  assert.deepEqual(await going(out, open), ['Mia Member']);
});
await test('nothing once it is over or cancelled, or when it asks for no answers', async () => {
  await db.query('alter table ev_events disable trigger user');
  const [{ starts_at, ends_at }] = (await db.query('select starts_at, ends_at from ev_events where id = $1', [event])).rows;
  await db.query(`update ev_events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = $1`, [event]);
  assert.deepEqual(await going(mia), []);
  await db.query('update ev_events set starts_at = $2, ends_at = $3 where id = $1', [event, starts_at, ends_at]);
  assert.deepEqual(await going(mia), ['Max Member']);
  await db.query('update ev_events set ask_rsvp = false where id = $1', [event]);
  assert.deepEqual(await going(mia), []);
  await db.query('update ev_events set ask_rsvp = true, cancelled_at = now() where id = $1', [event]);
  assert.deepEqual(await going(mia), []);
});
await test('Home says the same names for each event of your week (167), and nobody sees more there than on the event itself', async () => {
  await db.query('update ev_events set cancelled_at = null, ask_rsvp = true where id = $1', [event]);
  const week = async (uid, more) => ((await as(uid, async () => (await db.query('select my_today() as r')).rows[0].r, more))?.coming || []).filter((e) => e.href.endsWith(event)).map((e) => [e.asks, e.others]);
  assert.deepEqual(await week(mia), [[true, ['Max Member']]]);
  assert.deepEqual(await week(max), [[true, []]], 'their own name isn\'t among the others');
  assert.deepEqual(await week(mia, { client_id: 'some-ai' }), [[true, []]], 'an AI gets no names');
  for (const id of [out, guest]) assert.deepEqual(await week(id), [], 'not invited: not even the event');
  await role_(mia, 'alumni');
  assert.deepEqual((await week(mia)).flatMap((e) => e[1]), [], 'a former member sees nobody');
  await role_(mia, 'member');
  await db.query('update ev_events set ask_rsvp = false where id = $1', [event]);
  assert.deepEqual(await week(mia), [[false, []]], 'it asks for no answers');
  await db.query('update ev_events set ask_rsvp = true where id = $1', [event]);
  await assert.rejects(week(null), /permission denied/);
});
await test('whoever runs it reads the answers as before', async () => {
  const rows = await as(lee, async () => (await db.query('select user_id from ev_rsvps where event_id = $1', [event])).rows);
  assert.equal(rows.length, 4);
});

console.log(`${passed} passed`);
