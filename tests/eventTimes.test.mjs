/**
 * Shifts keep their Florida clock times over both clock changes (migration 137): repeats, one-off shifts in a copied
 * schedule, and edits that aren't about the time. 2027: the clocks go forward on March 14 and back on November 7.
 *
 *   node tests/eventTimes.test.mjs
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

console.log('Shift times over the clock changes (137)');
const db = await freshDb();
async function person(n, email, name, role) {
  const id = `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, role]);
  return id;
}
const lead = await person(1, 'lead@ufl.edu', 'Lee Lead', 'subsystem_lead');
const mia = await person(2, 'mia@ufl.edu', 'Mia Member', 'member');
await db.query(`insert into app_settings (key, value) values ('notifications', '{"enabled": true, "events": {}}')
  on conflict (key) do update set value = excluded.value`);
async function by(uid, fn, ...args) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r; } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const clock = (col) => `to_char(${col} at time zone 'America/New_York', 'MM-DD HH24:MI')`;
/** ["03-13 22:00 → 03-14 06:00 (7)"]: clock times, and the hours really worked. */
const times = async (where, id) => (await db.query(`select ${clock('starts_at')} || ' → ' || ${clock('ends_at')} || ' (' ||
  round(extract(epoch from ends_at - starts_at) / 3600, 2)::float8 || ')' as t from ev_events where ${where} = $1 order by starts_at, ends_at`, [id])).rows.map((r) => r.t);
const schedule = (title) => by(lead, 'ev_save_schedule', null, { title, invite: { all: true } });
const weekly = (from, until, start, length_min, more = {}) => ({ freq: 'weekly', every: 1, days: [6], from, until, start, length_min, ...more });
const messages = async () => (await db.query(`select payload ->> 'what' as w from notification_outbox where event = 'event_schedule' order by id`)).rows.map((r) => r.w);

const s = await schedule('Night testing');
let spring;
await test('a weekly 10 PM to 6 AM ends at 6 AM on the night the clocks go forward, and on the one they go back', async () => {
  spring = (await by(lead, 'ev_save_series', null, { schedule_id: s.id, rule: weekly('2027-03-06', '2027-03-20', '22:00', 480) }, null)).series;
  assert.deepEqual(await times('series_id', spring.id), ['03-06 22:00 → 03-07 06:00 (8)', '03-13 22:00 → 03-14 06:00 (7)', '03-20 22:00 → 03-21 06:00 (8)']);
  const fall = (await by(lead, 'ev_save_series', null, { schedule_id: s.id, rule: weekly('2027-10-30', '2027-11-13', '22:00', 480) }, null)).series;
  assert.deepEqual(await times('series_id', fall.id), ['10-30 22:00 → 10-31 06:00 (8)', '11-06 22:00 → 11-07 06:00 (9)', '11-13 22:00 → 11-14 06:00 (8)']);
});

await test('ends at midnight, 24 hours, and whole days', async () => {
  const one = async (...a) => times('series_id', (await by(lead, 'ev_save_series', null, { schedule_id: s.id, rule: weekly(...a) }, null)).series.id);
  assert.deepEqual(await one('2027-03-13', '2027-03-13', '21:00', 180), ['03-13 21:00 → 03-14 00:00 (3)']);
  assert.deepEqual(await one('2027-11-06', '2027-11-06', '18:00', 1440), ['11-06 18:00 → 11-07 18:00 (25)']);
  assert.deepEqual(await one('2027-03-14', '2027-03-14', '00:00', 1440, { days: [0] }), ['03-14 00:00 → 03-15 00:00 (23)']);
});

await test('a night split into pieces has no gap and no overlap; a piece in the skipped hour isn\'t made', async () => {
  const split = async (day) => times('series_id', (await by(lead, 'ev_save_series', null, { schedule_id: s.id, rule: weekly(day, day, '00:00', 240, { days: [0], split_min: 60 }) }, null)).series.id);
  assert.deepEqual(await split('2027-03-14'), ['03-14 00:00 → 03-14 01:00 (1)', '03-14 01:00 → 03-14 03:00 (1)', '03-14 03:00 → 03-14 04:00 (1)']);
  assert.deepEqual(await split('2027-11-07'), ['11-07 00:00 → 11-07 01:00 (1)', '11-07 01:00 → 11-07 02:00 (2)', '11-07 02:00 → 11-07 03:00 (1)', '11-07 03:00 → 11-07 04:00 (1)']);
});

await test('times already saved an hour off are left alone by a change of label, roles or last day; nobody is told or asked again', async () => {
  // As 075 saved it: 7 AM instead of 6 AM.
  await db.query(`update ev_events set ends_at = ends_at + interval '1 hour' where series_id = $1 and series_date = '2027-03-13'`, [spring.id]);
  await by(lead, 'ev_publish_schedule', s.id, 'published', false);
  const place = (await db.query(`select r.id from ev_shift_roles r join ev_events e on e.id = r.event_id where e.series_id = $1 and e.series_date = '2027-03-13'`, [spring.id])).rows[0].id;
  await by(mia, 'ev_sign_up', place, '');
  const before = await times('series_id', spring.id);
  assert.equal(before[1], '03-13 22:00 → 03-14 07:00 (8)');
  await by(lead, 'ev_save_series', spring.id, { rule: { ...spring.rule, until: '2027-03-27' }, label: 'Charging' }, null);
  assert.deepEqual(await times('series_id', spring.id), [...before, '03-27 22:00 → 03-28 06:00 (8)']);
  // "Only from": the later ones move to their own repeat, at the times they have.
  const later = await by(lead, 'ev_save_series', spring.id, { rule: { ...spring.rule, until: '2027-03-27' }, label: 'Battery' }, '2027-03-13');
  assert.deepEqual(await times('series_id', spring.id), before.slice(0, 1));
  assert.equal((await times('series_id', later.series.id))[0], before[1]);
  assert.equal((await messages()).filter((w) => /^Shift moved/.test(w)).length, 0);
  assert.equal((await db.query(`select status from ev_commitments where user_id = $1`, [mia])).rows[0].status, 'confirmed');
  spring = later.series;
});

await test('changing the repeat\'s time does set it right, and the person on it is told once', async () => {
  await by(lead, 'ev_save_series', spring.id, { rule: { ...spring.rule, start: '21:00', length_min: 480 } }, null);
  assert.deepEqual(await times('series_id', spring.id), ['03-13 21:00 → 03-14 05:00 (7)', '03-20 21:00 → 03-21 05:00 (8)', '03-27 21:00 → 03-28 05:00 (8)']);
  assert.equal((await messages()).filter((w) => /^Shift moved/.test(w)).length, 1);
});

await test('one shift: changing its label or notes without a time leaves both moments as they were', async () => {
  // 11 PM to the second 1:30 AM of that night.
  const x = await by(lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: '2027-11-07T03:00:00Z', ends_at: '2027-11-07T06:30:00Z' });
  const y = await by(lead, 'ev_save_shift', x.id, { label: 'Molds', notes: 'Bring gloves' });
  assert.deepEqual([y.starts_at, y.ends_at, y.shift_label], [x.starts_at, x.ends_at, 'Molds']);
});

await test('a copied schedule: one-off shifts keep their clock times into and out of summer time', async () => {
  const w = await schedule('Layup');
  await by(lead, 'ev_save_shift', null, { schedule_id: w.id, starts_at: '2027-01-08T02:00:00Z', ends_at: '2027-01-08T05:00:00Z' });    // Jan 7, 9 PM to midnight
  await by(lead, 'ev_save_shift', null, { schedule_id: w.id, starts_at: '2027-01-10T03:00:00Z', ends_at: '2027-01-10T11:00:00Z' });    // Jan 9, 10 PM to 6 AM
  const to = async (day) => times('schedule_id', (await by(lead, 'ev_copy_schedule', w.id, day, `Copy ${day}`, false)).id);
  assert.deepEqual(await to('2027-10-29'), ['10-29 21:00 → 10-30 00:00 (3)', '10-31 22:00 → 11-01 06:00 (8)']);
  assert.deepEqual(await to('2027-03-11'), ['03-11 21:00 → 03-12 00:00 (3)', '03-13 22:00 → 03-14 06:00 (7)']);
  assert.deepEqual(await to('2027-11-04'), ['11-04 21:00 → 11-05 00:00 (3)', '11-06 22:00 → 11-07 06:00 (9)']);
});

await test('a copied shift that lands in the skipped hour keeps its length', async () => {
  const w = await schedule('Early');
  await by(lead, 'ev_save_shift', null, { schedule_id: w.id, starts_at: '2027-02-07T07:00:00Z', ends_at: '2027-02-07T08:00:00Z' });    // 2 AM to 3 AM
  const c = await by(lead, 'ev_copy_schedule', w.id, '2027-03-14', 'Early copy', false);
  assert.deepEqual(await times('schedule_id', c.id), ['03-14 03:00 → 03-14 04:00 (1)']);
});

await test('the clock helper and the repeat maker can\'t be called by accounts', async () => {
  await assert.rejects(by(lead, 'evx_clock', '2027-03-14 02:30', 'America/New_York'), /permission denied/);
  await assert.rejects(by(lead, 'evx_generate_series', spring.id, null, null), /permission denied/);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
