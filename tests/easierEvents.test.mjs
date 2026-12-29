/**
 * Easier events (158): telling people an event moved, reminding who hasn't answered (once a day), checking in afterwards, and the
 * same event on several dates. What each sends, to whom, and who is refused; pages from before 158 send nothing new.
 *
 *   node tests/easierEvents.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { hasMoved, stillExpected, peopleWords } from '../orders/js/events/core.js';
import { weeklyTimes, REPEAT_MAX } from '../orders/js/events/slots.js';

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

console.log('Easier events (158)');
const db = await freshDb();
let n = 0;
async function person(name, role) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, role]);
  return id;
}
const lead = await person('Lee Lead', 'subsystem_lead');
const other = await person('Ola Lead', 'subsystem_lead');
const mia = await person('Mia Member', 'member');
const max = await person('Max Member', 'member');
const zoe = await person('Zoe Member', 'member');
const kai = await person('Kai Member', 'member');
const guest = await person('Gus Guest', 'guest');
await db.query(`insert into app_settings (key, value) values ('notifications', '{"enabled": true, "events": {}}') on conflict (key) do update set value = excluded.value`);
await db.query(`update profiles set notify_events = '{"event_invite": {"email": false}}' where id = $1`, [kai]);   // Kai takes no invitation emails

async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
async function rejects(promise, pattern, code) {
  try { await promise; } catch (err) {
    assert.match(err.message, pattern);
    if (code) assert.equal(err.code, code);
    return;
  }
  throw new Error(`expected an error matching ${pattern}`);
}
const at = (hours, now = Date.now()) => new Date(now + hours * 36e5).toISOString();
const same = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());
const mail = async () => (await db.query(`delete from notification_outbox returning recipient_id, event, payload`)).rows;
const news = async (uid, kind) => (await by(uid, 'my_updates')).items.filter((x) => x.kind === kind);
const save = (p, id = null, who = lead) => by(who, 'ev_save_event', id, p);
const everyone = [mia, max, zoe, kai, lead];

// ---- 1. it moved
await test('an event that moved: one Inbox line and one email for everyone still expected; not the excused, who can\'t come, or whoever moved it', async () => {
  const e = await save({ title: 'Testing day', location: 'Shop', starts_at: at(72), ends_at: at(74), invite: { people: everyone } });
  await by(max, 'ev_rsvp', e.id, 'no', '');
  await by(mia, 'ev_rsvp', e.id, 'yes', '');
  await by(lead, 'ev_set_excused', e.id, zoe, true, '');
  await mail();
  const saved = await save({ starts_at: at(96), ends_at: at(98), location: 'NEB 100', tell_moved: true }, e.id);
  assert.equal(saved.told, 2, 'Mia and Kai');
  const sent = await mail();
  assert.deepEqual(sent.map((m) => [m.recipient_id, m.event]), [[mia, 'event_invite']], 'Kai takes no invitation emails');
  assert.match(sent[0].payload.what, /^Moved: Testing day$/);
  assert.match(sent[0].payload.details, /Lee Lead moved Testing day\. It's now .* at NEB 100\. It was .* at Shop\./);
  for (const who of [mia, kai]) {
    const [line, ...more] = await news(who, 'moved');
    assert.equal(more.length, 0);
    assert.deepEqual([line.title, line.href, line.unread], ['Moved: Testing day', `events/#/events/e/${e.id}`, true]);
    assert.match(line.note, /^Now .* at NEB 100\. It was .* at Shop\.$/);
  }
  for (const who of [max, zoe, lead]) assert.equal((await news(who, 'moved')).length, 0);
  assert.equal((await db.query(`select details ->> 'n' n from ev_log where event_id = $1 and action = 'told_moved'`, [e.id])).rows[0].n, '2');

  // moved again before it was read: still one line, from the time they knew
  await save({ location: 'NEB 200', tell_moved: true }, e.id);
  const lines = await news(mia, 'moved');
  assert.equal(lines.length, 1);
  assert.match(lines[0].note, /at NEB 200\. It was .* at Shop\.$/);
  assert.equal((await mail()).length, 1, 'one email per save');
  // cancelled: only the cancellation is left
  await save({ cancelled: true }, e.id);
  assert.equal((await news(mia, 'moved')).length, 0);
  assert.equal((await news(mia, 'cancelled')).length, 1);
});

await test('nothing is sent when the box is unticked, when nothing moved, for a past event, or by a page from before 158', async () => {
  const e = await save({ title: 'Quiet', starts_at: at(72), invite: { people: everyone } });
  const past = await save({ title: 'Past', starts_at: at(-200), invite: { people: everyone } });
  await db.query('insert into ev_invitees (event_id, user_id) values ($1, $2)', [past.id, mia]);
  await mail();
  assert.equal((await save({ starts_at: at(80), tell_moved: false }, e.id)).told, undefined);
  assert.equal((await save({ starts_at: at(81) }, e.id)).told, undefined);
  assert.equal((await save({ title: 'Quiet one', notes: 'Bring gloves', tell_moved: true }, e.id)).told, 0);
  assert.equal((await save({ starts_at: at(-190), tell_moved: true }, past.id)).told, 0);
  assert.equal((await save({ starts_at: at(-190), tell_moved: true }, e.id)).told, 0, 'moved into the past');
  assert.equal((await mail()).length, 0);
  assert.equal((await news(mia, 'moved')).length, 0);
});

await test('someone invited by the same save gets the invitation, not "it moved"', async () => {
  const e = await save({ title: 'Both', starts_at: at(72), invite: { people: [mia] } });
  await mail();
  assert.equal((await save({ starts_at: at(75), invite: { people: [mia, max] }, notify: true, tell_moved: true }, e.id)).told, 1);
  same((await mail()).map((m) => `${m.recipient_id} ${m.payload.what}`), [`${mia} Moved: Both`, `${max} You're invited: Both`]);
  await rejects(save({ starts_at: at(76), tell_moved: true }, e.id, other), /host/i);
  await rejects(save({ starts_at: at(76), tell_moved: true }, e.id, mia), /host/i);
});

await test('an email that stopped being true isn\'t sent: moved again, or answered', async () => {
  const e = await save({ title: 'Stale', starts_at: at(72), invite: { people: [mia, max] } });
  await mail();
  await save({ starts_at: at(80), tell_moved: true }, e.id);
  await by(lead, 'ev_ask_again', e.id);
  const out = await mail();
  const why = async (m) => (await db.query(`select notification_outdated('event_invite', null, $1) r`, [m.payload])).rows[0].r;
  for (const m of out) assert.equal(await why(m), '');
  await save({ starts_at: at(90) }, e.id);
  await by(mia, 'ev_rsvp', e.id, 'maybe', '');
  for (const m of out) {
    const reason = await why(m);
    if (m.payload.what.startsWith('Moved')) assert.match(reason, /moved again/);
    else assert.equal(reason, m.recipient_id === mia ? 'They have answered.' : '');
  }
});

// ---- 2. who hasn't answered
await test('reminding: only who hasn\'t answered, once a day for each event, by who runs it', async () => {
  const e = await save({ title: 'Town hall', starts_at: at(72), invite: { people: everyone } });
  await by(mia, 'ev_rsvp', e.id, 'yes', '');
  await by(lead, 'ev_set_excused', e.id, zoe, true, '');
  await mail();
  await rejects(by(other, 'ev_ask_again', e.id), /host/i);   // sees every list, but doesn't run this event
  await rejects(by(mia, 'ev_ask_again', e.id), /host/i);
  await rejects(by(guest, 'ev_ask_again', e.id), /./);
  assert.equal(await by(lead, 'ev_ask_again', e.id), 2, 'Max and Kai; not Lee, who presses it');
  const sent = await mail();
  assert.deepEqual(sent.map((m) => m.recipient_id), [max]);
  assert.match(sent[0].payload.what, /^Are you coming\? Town hall$/);
  assert.equal((await news(kai, 'asked')).length, 1);
  assert.equal((await news(mia, 'asked')).length, 0);
  await rejects(by(lead, 'ev_ask_again', e.id), /already reminded today/, 'OS409');
  assert.equal((await mail()).length, 0);
  await by(kai, 'ev_rsvp', e.id, 'maybe', '');
  assert.equal((await news(kai, 'asked')).length, 0, 'answered: the line goes');
  await db.query(`update ev_events set rsvp_asked_at = now() - interval '1 day' where id = $1`, [e.id]);
  assert.equal(await by(lead, 'ev_ask_again', e.id), 1);
  await by(max, 'ev_rsvp', e.id, 'no', '');
  await db.query(`update ev_events set rsvp_asked_at = null where id = $1`, [e.id]);
  await rejects(by(lead, 'ev_ask_again', e.id), /Everyone has answered/);
  assert.equal((await db.query(`select rsvp_asked_at a from ev_events where id = $1`, [e.id])).rows[0].a, null, 'nobody reminded: today isn\'t used up');
});

await test('no reminders for an event that started, was cancelled, or doesn\'t ask', async () => {
  const make = async (p) => (await save({ title: 'No', starts_at: at(5), invite: { people: [mia] }, ...p })).id;
  await rejects(by(lead, 'ev_ask_again', await make({ starts_at: at(-1) })), /already started/);
  await rejects(by(lead, 'ev_ask_again', await make({ ask_rsvp: false })), /doesn't ask/);
  const off = await make({});
  await save({ cancelled: true }, off);
  await rejects(by(lead, 'ev_ask_again', off), /cancelled/);
});

// ---- 3. checked in afterwards
await test('checked in by hand after the event: on time or late as said, at the start time; without an answer, as before', async () => {
  const start = at(-20);
  const e = await save({ title: 'Paper list', starts_at: at(1), late_after_min: '10', invite: { people: [mia, max, zoe] } });
  await db.query('update ev_events set starts_at = $2 where id = $1', [e.id, start]);
  const on = await by(lead, 'ev_host_check_in', e.id, mia, false, {});
  const late = await by(lead, 'ev_host_check_in', e.id, max, true, {});
  const old = await by(lead, 'ev_host_check_in', e.id, zoe, null, {});
  assert.deepEqual([on.late, late.late, old.late], [false, true, true]);
  for (const a of [on, late]) assert.equal(new Date(a.checked_in_at).getTime(), new Date(start).getTime());
  assert.ok(Date.now() - new Date(old.checked_in_at) < 60000);
  const now = await save({ title: 'Going on', starts_at: at(-0.5), late_after_min: '10', invite: { people: [mia] } });
  assert.ok(Date.now() - new Date((await by(lead, 'ev_host_check_in', now.id, mia, false, {})).checked_in_at) < 60000, 'not over yet: the real time');
});

// ---- 4. every week
await test('every week: ordinary events, one invitation with the dates, all or none, at most 26', async () => {
  const now = Date.now();   // one moment for all: two hours is exactly two hours
  const times = [3, 1, 2].map((w) => ({ starts_at: at(168 * w, now), ends_at: at(168 * w + 2, now) }));
  const p = { title: 'Workday', location: 'Shop', invite: { people: everyone }, late_after_min: '5', notify: true };
  await mail();
  const made = await by(lead, 'ev_save_repeat', p, JSON.stringify(times));
  assert.equal(made.length, 3);
  assert.deepEqual(made.map((m) => new Date(m.starts_at).toISOString()), times.map((t) => t.starts_at).sort());
  const rows = (await db.query(`select * from ev_events where title = 'Workday' order by starts_at`)).rows;
  assert.ok(rows.every((r) => r.location === 'Shop' && r.late_after_min === 5 && r.host_id === lead && r.kind === 'event' && r.ends_at - r.starts_at === 72e5));
  assert.equal((await db.query(`select count(*)::int c from ev_invitees where event_id = any($1)`, [made.map((m) => m.id)])).rows[0].c, 15);
  const sent = await mail();
  same(sent.map((m) => m.recipient_id), [mia, max, zoe]);
  assert.match(sent[0].payload.what, /Workday \(3 dates\)/);
  assert.equal(sent[0].payload.details.match(/\d:\d\d [AP]M/g).length, 3);
  await save({ location: 'Lot 5' }, made[0].id);
  assert.equal((await db.query(`select count(*)::int c from ev_events where title = 'Workday' and location = 'Shop'`)).rows[0].c, 2, 'each on its own');

  const count = async () => (await db.query('select count(*)::int c from ev_events')).rows[0].c;
  const before = await count();
  const many = (k) => JSON.stringify(Array.from({ length: k }, (_, i) => ({ starts_at: at(24 * (i + 1)) })));
  await rejects(by(lead, 'ev_save_repeat', p, many(27)), /At most 26/);
  await rejects(by(lead, 'ev_save_repeat', p, '[]'), /at least one/);
  await rejects(by(lead, 'ev_save_repeat', p, JSON.stringify([times[0], times[0]])), /own start/);
  await rejects(by(lead, 'ev_save_repeat', p, JSON.stringify([{ starts_at: at(1) }, { starts_at: at(30), ends_at: at(29) }])), /./);
  await rejects(by(mia, 'ev_save_repeat', p, JSON.stringify(times)), /Create events/);
  assert.equal(await count(), before, 'nothing half made');
  assert.equal((await mail()).length, 0);
  assert.equal((await by(lead, 'ev_save_repeat', { ...p, notify: false }, many(26))).length, REPEAT_MAX);
  assert.equal((await mail()).length, 0);
});

await test('with notifications off for the team, nothing is emailed; the Inbox still tells', async () => {
  await db.query(`update app_settings set value = '{"enabled": false}' where key = 'notifications'`);
  const e = await save({ title: 'No mail', starts_at: at(72), invite: { people: [mia] } });
  await save({ starts_at: at(73), tell_moved: true }, e.id);
  await by(lead, 'ev_ask_again', e.id);
  assert.equal((await mail()).length, 0);
  assert.equal((await news(mia, 'asked')).filter((x) => x.title.includes('No mail')).length, 1);
});

await test('the helpers can\'t be called by anyone', async () => {
  for (const who of [mia, lead]) await rejects(by(who, 'evx_invite_mail', [mia], 'x', 'x', 'events/', {}), /permission denied/, '42501');
});

// ---- the pages' own sums
await test('every week keeps the clock time over a clock change, stops at the last day, and at 26', async () => {
  const w = weeklyTimes({ starts_at: '2026-10-24T14:00:00Z', ends_at: '2026-10-24T18:00:00Z' }, '2026-11-07');
  assert.deepEqual(w, [
    { day: '2026-10-24', starts_at: '2026-10-24T14:00:00.000Z', ends_at: '2026-10-24T18:00:00.000Z' },
    { day: '2026-10-31', starts_at: '2026-10-31T14:00:00.000Z', ends_at: '2026-10-31T18:00:00.000Z' },
    { day: '2026-11-07', starts_at: '2026-11-07T15:00:00.000Z', ends_at: '2026-11-07T19:00:00.000Z' }]);
  assert.equal(weeklyTimes({ starts_at: '2026-10-24T14:00:00Z' }, '2030-01-01').length, REPEAT_MAX);
  assert.deepEqual(weeklyTimes({ starts_at: '' }, '2030-01-01'), []);
  assert.deepEqual(weeklyTimes({ starts_at: '2026-10-24T14:00:00Z' }, ''), []);
});
await test('moved, and who hears it', () => {
  const e = { starts_at: '2026-10-24T14:00:00+00:00', ends_at: null, location: 'Shop' };
  assert.equal(hasMoved(e, { starts_at: '2026-10-24T14:00:00.000Z', ends_at: '', location: ' Shop' }), false);
  assert.ok(hasMoved(e, { ...e, ends_at: '2026-10-24T15:00:00Z' }) && hasMoved(e, { ...e, location: '' }) && hasMoved(e, { ...e, starts_at: '2026-10-25T14:00:00Z' }));
  assert.deepEqual(stillExpected([{ user_id: 'a' }, { user_id: 'b', excused: true }, { user_id: 'c' }, { user_id: 'd' }], [{ user_id: 'c', answer: 'no' }], 'd'), ['a']);
  assert.deepEqual([peopleWords(1), peopleWords(2)], ['1 person', '2 people']);
});

console.log(`\n${passed} passed`);
