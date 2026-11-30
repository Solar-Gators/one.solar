/**
 * Events invite links (migration 076): "Anyone on the team with the link" for events, polls and shift schedules.
 * Only organizers get the link; team members (not guests) who open it join; the browser can't say who joined;
 * a new link stops the old one; turning the link off keeps who joined. Against PGlite.
 *
 *   node tests/inviteLinks.test.mjs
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

let n = 0;
async function person(db, email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
async function as(db, uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (db, uid, fn, ...args) => as(db, uid, async () =>
  (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
async function rejects(promise, pattern, code) {
  try { await promise; } catch (err) {
    assert.match(err.message, pattern);
    if (code) assert.equal(err.code, code);
    return;
  }
  throw new Error(`expected an error matching ${pattern}`);
}

console.log('Events invite links (076)');

const db = await freshDb();
const lead = await person(db, 'lead@ufl.edu', 'Lee Lead', ['subsystem_lead']);
const mia = await person(db, 'mia@ufl.edu', 'Mia Member', ['member']);
const max = await person(db, 'max@ufl.edu', 'Max Member', ['member']);
const zoe = await person(db, 'zoe@ufl.edu', 'Zoe Member', ['member']);
const guest = await person(db, 'guest@ufl.edu', 'Gus Guest', ['guest']);
const mech = (await db.query(`insert into org_divisions (name) values ('Mechanical') returning id`)).rows[0].id;
await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, null, true)`, [zoe, mech]);

const day = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const at = (d, hh) => new Date(`${day(d)}T${hh}:00-05:00`).toISOString();
const invitees = async (table, col, id) => (await db.query(`select user_id from ${table} where ${col} = $1 order by user_id`, [id])).rows.map((r) => r.user_id);
const sees = (uid, id) => as(db, uid, async () => (await db.query(`select public.ev_sees($1) as r`, [id])).rows[0].r);

let event;
let token;
await test('an event for "anyone with the link" invites nobody until they open it', async () => {
  event = await by(db, lead, 'ev_save_event', null, { title: 'Recruiting mixer', starts_at: at(5, '18:00'), invite: { link: true }, notify: true });
  assert.deepEqual(event.invite, { link: true });
  assert.deepEqual(await invitees('ev_invitees', 'event_id', event.id), []);
  assert.equal(await sees(mia, event.id), false);
  await rejects(by(db, lead, 'ev_save_event', null, { title: 'x', starts_at: at(5, '18:00'), invite: {} }), /anyone with the link/);
});

await test('only its organizers get the link; the table holding it can\'t be read', async () => {
  await rejects(by(db, mia, 'ev_invite_link', 'event', event.id, false), /./, '42501');
  token = await by(db, lead, 'ev_invite_link', 'event', event.id, false);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(await by(db, lead, 'ev_invite_link', 'event', event.id, false), token, 'the same link every time');
  await rejects(as(db, mia, () => db.query('select * from ev_links')), /permission denied/);
});

await test('a team member who opens it joins (once); a guest can\'t', async () => {
  await rejects(by(db, guest, 'ev_join_link', token), /Only team members/, '42501');
  const r = await by(db, mia, 'ev_join_link', token);
  assert.deepEqual(r, { kind: 'event', id: event.id, title: 'Recruiting mixer', joined: true });
  assert.deepEqual(await invitees('ev_invitees', 'event_id', event.id), [mia]);
  assert.equal(await sees(mia, event.id), true);
  assert.equal((await by(db, mia, 'ev_join_link', token)).joined, false);
  await by(db, mia, 'ev_rsvp', event.id, 'yes', '');
  const log = (await db.query(`select action, user_id from ev_log where event_id = $1 and action = 'joined_link'`, [event.id])).rows;
  assert.deepEqual(log, [{ action: 'joined_link', user_id: mia }]);
  await rejects(by(db, mia, 'ev_join_link', 'not-a-real-link'), /doesn't work anymore/, 'P0002');
});

await test('saving keeps who joined, and the browser can\'t add anyone to "joined"', async () => {
  const saved = await by(db, lead, 'ev_save_event', event.id, { invite: { link: true, joined: [zoe, max] } });
  assert.deepEqual(saved.invite, { link: true, joined: [mia] });
  const fresh = await by(db, lead, 'ev_save_event', null, { title: 'Sneaky', starts_at: at(6, '18:00'), invite: { link: true, joined: [zoe] } });
  assert.deepEqual(fresh.invite, { link: true });
  // A division as well: its people are invited, and Mia stays.
  await by(db, lead, 'ev_save_event', event.id, { invite: { divisions: [mech] } });
  assert.deepEqual(await invitees('ev_invitees', 'event_id', event.id), [mia, zoe].sort());
});

await test('with the link off it stops working; people who joined stay', async () => {
  await rejects(by(db, max, 'ev_join_link', token), /turned this invite link off/, '42501');
  assert.equal(await sees(mia, event.id), true);
  await by(db, lead, 'ev_save_event', event.id, { invite: { link: true } });
});

await test('"New link": the old one stops working, the new one works', async () => {
  const fresh = await by(db, lead, 'ev_invite_link', 'event', event.id, true);
  assert.notEqual(fresh, token);
  await rejects(by(db, max, 'ev_join_link', token), /doesn't work anymore/);
  assert.equal((await by(db, max, 'ev_join_link', fresh)).joined, true);
  assert.deepEqual((await db.query(`select invite from ev_events where id = $1`, [event.id])).rows[0].invite, { link: true, joined: [mia, max] });
});

await test('not for cancelled events', async () => {
  const e = await by(db, lead, 'ev_save_event', null, { title: 'Called off', starts_at: at(7, '18:00'), invite: { link: true } });
  const t = await by(db, lead, 'ev_invite_link', 'event', e.id, false);
  await by(db, lead, 'ev_save_event', e.id, { cancelled: true });
  await rejects(by(db, mia, 'ev_join_link', t), /was cancelled/);
});

await test('a poll by link: whoever opens it is asked; closed polls refuse', async () => {
  const poll = await by(db, lead, 'ev_save_poll', null, { title: 'Design review', dates: [day(3)], day_start: 960, day_end: 1080, slot_min: 30, length_min: 60,
    invite: { link: true } });
  assert.deepEqual(await invitees('ev_poll_invitees', 'poll_id', poll.id), []);
  const t = await by(db, lead, 'ev_invite_link', 'poll', poll.id, false);
  assert.equal((await by(db, zoe, 'ev_join_link', t)).kind, 'poll');
  assert.deepEqual(await invitees('ev_poll_invitees', 'poll_id', poll.id), [zoe]);
  const edited = await by(db, lead, 'ev_save_poll', poll.id, { title: 'Design review 2', invite: { link: true } });
  assert.deepEqual(edited.invite, { link: true, joined: [zoe] });
  await by(db, lead, 'ev_set_poll_open', poll.id, false);
  await rejects(by(db, mia, 'ev_join_link', t), /is closed/);
});

await test('a schedule by link: not while it\'s a draft; once published, joiners can see its shifts', async () => {
  const s = await by(db, lead, 'ev_save_schedule', null, { title: 'Shop nights', invite: { link: true } });
  const shift = await by(db, lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: at(4, '18:00'), ends_at: at(4, '21:00') });
  const t = await by(db, lead, 'ev_invite_link', 'schedule', s.id, false);
  await rejects(by(db, mia, 'ev_join_link', t), /isn't published yet/);
  await by(db, lead, 'ev_publish_schedule', s.id, 'published', false);
  assert.equal(await sees(mia, shift.id), false);
  assert.equal((await by(db, mia, 'ev_join_link', t)).kind, 'schedule');
  assert.deepEqual(await invitees('ev_schedule_invitees', 'schedule_id', s.id), [mia]);
  assert.equal(await sees(mia, shift.id), true);
  const edited = await by(db, lead, 'ev_save_schedule', s.id, { title: 'Shop nights', invite: { link: true } });
  assert.deepEqual(edited.invite, { link: true, joined: [mia] });
});

await test('role eligibility never takes link or joined; the helpers aren\'t callable', async () => {
  assert.deepEqual((await db.query(`select evx_clean_invite('{"link": true, "joined": ["x"], "lists": ["l"]}', true) as r`)).rows[0].r, { lists: ['l'] });
  await rejects(by(db, mia, 'evx_keep_joined', { invite: {} }, {}), /permission denied/);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
