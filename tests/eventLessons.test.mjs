/**
 * "What should we do differently next time?" (121): who may write and read it, when, two hosts at once, and which past
 * answers a new event shows. Against PGlite with every migration loaded.
 *
 *   node tests/eventLessons.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { seriesKey, lessonsFor } from '../orders/js/events/lessons.js';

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
const db = await freshDb();
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
async function as(uid, fn, role = 'authenticated') {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec(`set role ${role}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const save = (uid, id, text, was = '') => by(uid, 'ev_save_lesson', id, text, was);
const reads = (uid, id) => as(uid, async () => (await db.query('select lesson from ev_events where id = $1', [id])).rows[0]?.lesson);
const hours = (h) => new Date(Date.now() + h * 3600e3).toISOString();

const [admin, host, cohost, lead, ce, invited, outsider, guest, alum, former] = [await person('Ada', ['admin']), await person('Hal', ['subsystem_lead']),
  await person('Cody', ['member']), await person('Lee', ['subsystem_lead']), await person('Cara', ['ce']), await person('Mia', ['member']), await person('Oz', ['member']),
  await person('Gus', ['guest']), await person('Al', ['alumni']), await person('Fay', [])];
const event = async (p = {}) => (await by(host, 'ev_save_event', null, { title: 'Test day', starts_at: hours(-5), ends_at: hours(-1), invite: { people: [invited] }, cohosts: [cohost], ...p })).id;

console.log('What to do differently next time (121)');

const past = await event();
// Made after it was over, so nobody was put on its list: put Mia there, as if she'd been invited in time.
await db.query('insert into ev_invitees (event_id, user_id) values ($1, $2) on conflict do nothing', [past, invited]);
await test('the host, a co-host and an Admin write it; everyone else is refused, invited or not', async () => {
  assert.equal((await save(host, past, ' Bring a cord ')).lesson, 'Bring a cord');
  assert.equal((await save(cohost, past, 'Bring two cords', 'Bring a cord')).lesson_by_name, 'Cody');
  assert.equal((await save(admin, past, 'Bring a cord', 'Bring two cords')).lesson_by_name, 'Ada');
  for (const who of [lead, ce, invited, outsider, guest, alum, former]) {
    await assert.rejects(save(who, past, 'x', 'Bring a cord'), (e) => e.code === '42501');
  }
  await assert.rejects(as('', () => db.query('select ev_save_lesson($1, $2, $3)', [past, 'x', '']), 'anon'), /permission denied/);
  await assert.rejects(as(host, () => db.query('update ev_events set lesson = $2 where id = $1', [past, 'x'])), /permission denied/);
});

await test('who can see the event can read it, and nobody else', async () => {
  for (const who of [host, cohost, admin, lead, ce, invited]) assert.equal(await reads(who, past), 'Bring a cord');
  for (const who of [outsider, guest, alum, former]) assert.equal(await reads(who, past), undefined);
  await assert.rejects(as('', () => db.query('select lesson from ev_events'), 'anon'), /permission denied/);
});

await test('only once the event is over; no end time counts as six hours; not cancelled ones, not shifts', async () => {
  await assert.rejects(save(host, await event({ ends_at: hours(1) }), 'x'), /once the event is over/);
  await assert.rejects(save(host, await event({ starts_at: hours(24), ends_at: '' }), 'x'), /once the event is over/);
  await assert.rejects(save(host, await event({ ends_at: '' }), 'x'), /once the event is over/);
  assert.equal((await save(host, await event({ starts_at: hours(-7), ends_at: '' }), 'x')).lesson, 'x');
  const off = await event();
  await by(host, 'ev_save_event', off, { cancelled: true });
  await assert.rejects(save(host, off, 'x'), /cancelled/);
  const shift = await event();
  await db.query(`with s as (insert into ev_schedules (title, invite, mode, status, host_id) values ('Shop', '{"all":true}', 'self', 'published', $2) returning id)
    update ev_events set kind = 'shift', schedule_id = (select id from s) where id = $1`, [shift, host]);
  await assert.rejects(save(host, shift, 'x'), /shift/);
  await assert.rejects(save(host, '00000000-0000-0000-0000-00000000dead', 'x'), /doesn't exist/);
});

await test('two hosts at once: the second is told, not written over; saving the same thing twice is fine', async () => {
  const id = await event();
  await save(host, id, 'Mine');
  await assert.rejects(save(cohost, id, 'Theirs', ''), (e) => e.code === 'OS409' && /Hal changed this/.test(e.message));
  assert.equal(await reads(host, id), 'Mine');
  await save(host, id, 'Mine', '');
  const log = (await db.query(`select action from ev_log where event_id = $1 and action like 'lesson%'`, [id])).rows;
  assert.equal(log.length, 1);
});

await test('clearing it leaves nothing behind; too long is refused', async () => {
  const id = await event();
  await save(host, id, 'Oops');
  assert.deepEqual(await save(host, id, '  ', 'Oops'), { lesson: null, lesson_by_name: null, lesson_at: null });
  await assert.rejects(save(host, id, 'x'.repeat(2001)), /too long/);
});

await test('editing the event keeps it; a copy starts without one', async () => {
  await by(host, 'ev_save_event', past, { title: 'Test day', lesson: 'sneaky' });
  assert.equal(await reads(host, past), 'Bring a cord');
  assert.equal(await reads(host, await event({ lesson: 'sneaky' })), null);
});

await test('a deleted event comes back with it; one deleted before this update still comes back', async () => {
  const restore = async () => by(host, 'restore_deleted_record', Number((await db.query('select max(id) id from deleted_records')).rows[0].id));
  await by(host, 'ev_delete_event', past);
  await restore();
  assert.equal(await reads(host, past), 'Bring a cord');
  const old = await event();
  await by(host, 'ev_delete_event', old);
  // As it was saved before the columns existed.
  await db.query(`update deleted_records set children = replace(replace(replace(children::text, '"lesson": null, ', ''), '"lesson_at": null, ', ''), '"lesson_by_name": null, ', '')::jsonb,
    snapshot = snapshot - 'lesson' - 'lesson_at' - 'lesson_by_name' where record_id = $1`, [old]);
  assert.equal((await db.query(`select children::text like '%lesson%' has from deleted_records where record_id = $1`, [old])).rows[0].has, false);
  await restore();
  assert.equal(await reads(host, old), null);
});

await test('the same event held again: numbers, dates and punctuation in the title don\'t count', () => {
  for (const t of ['Test day', 'TEST DAY 3', 'Test day #4 (Nov 21)', 'Test day: 12/4/2026']) assert.equal(seriesKey(t), 'test day', t);
  assert.notEqual(seriesKey('Workday'), seriesKey('Test day'));
  assert.equal(seriesKey('March for the car'), 'march for the car');   // a month's name only next to a number
  assert.equal(seriesKey('Día de prueba 2'), 'día de prueba');
  assert.equal(seriesKey('2026'), '');
});

await test('which answers show: the same event first, newest first, then its category; three at most; nothing when there are none', () => {
  const r = (id, title, category_id, starts_at, lesson = 'x') => ({ id, title, category_id, starts_at, lesson });
  const rows = [r('a', 'Test day 1', 'test', '2026-01-01'), r('b', 'Town hall', 'hall', '2026-09-01'), r('c', 'Test day 2', 'test', '2026-02-01'),
    r('d', 'Track practice', 'test', '2026-08-01'), r('e', 'Track walk', 'test', '2026-07-01'), r('f', 'Test day 3', null, '2026-03-01', null)];
  const ids = (e, o) => lessonsFor(e, rows, o).map((x) => x.id);
  assert.deepEqual(ids({ title: 'Test day 4', category_id: 'test' }), ['c', 'a', 'd']);
  assert.deepEqual(ids({ title: 'Test day 4', category_id: '' }), ['c', 'a']);
  assert.deepEqual(ids({ title: 'Something new', category_id: 'test' }), ['d', 'e', 'c']);
  assert.deepEqual(ids({ title: '', category_id: '' }), []);
  assert.deepEqual(ids({ title: 'Test day 4', category_id: 'test' }, { except: 'c' }), ['a', 'd', 'e']);
  assert.deepEqual(lessonsFor({ title: '2026', category_id: null }, [r('z', '2025', null, '2025-01-01')]), []);
});

console.log(`\n${passed} passed`);
