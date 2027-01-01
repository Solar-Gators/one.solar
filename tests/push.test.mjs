/**
 * Push notifications (189): on for the team, off for everybody until they turn them on, each kind and its words, each person's choices, devices, addresses,
 * the checks right before sending, several requests as one message, dead devices, and old and new sender with old and new database.
 *
 *   node tests/push.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';
import { pushAddress, pushLocked, pushMessage, pushSigned, newPushKeys, sendPush, sendPushes } from '../supabase/functions/send-notifications/index.ts';

let passed = 0;
let ready = null;   // before each test: nothing queued, no devices, everybody in their role
async function test(name, fn) {
  try {
    await ready?.();
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').slice(0, 9).join('\n    ')}`);
    process.exitCode = 1;
  }
}

console.log('Push notifications');
const db = await freshDb();
async function person(n, name, role) {
  const id = `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, role]);
  return id;
}
const lead = await person(1, 'Lee Lead', 'subsystem_lead');
const mia = await person(2, 'Mia Member', 'member');
const max = await person(3, 'Max Member', 'member');
const chief = await person(4, 'Cleo Chief', 'ce');
const guest = await person(5, 'Gus Guest', 'guest');
const admin = await person(7, 'Ada Admin', 'admin');
const NAMES = { [lead]: 'Lee', [mia]: 'Mia', [max]: 'Max', [chief]: 'Cleo', [admin]: 'Ada' };

async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(`set role ${uid ? 'authenticated' : 'anon'}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const one = async (sql, ...args) => (await db.query(sql, args)).rows[0];
const from = (min) => new Date(Date.now() + min * 60000).toISOString();
const KINDS = (await db.query('select event from push_kinds() where event <> \'test\'')).rows.map((r) => r.event);
const same = (await db.query("select event, title, body, words from push_kinds() where event <> 'test'")).rows;
const all = (on) => Object.fromEntries(KINDS.map((k) => [k, { email: false, teams: false, push: on }]));
const team = (push = true, events = all(true), more = {}) => db.query(`insert into app_settings (key, value) values ('notifications', $1) on conflict (key) do update set value = excluded.value`, [{ enabled: true, approvalDelayMinutes: 0, push: { on: push }, events, ...more }]);
const KEY = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const at = (x) => `https://fcm.googleapis.com/fcm/send/${x}`;
const device = (uid, x, name = 'Edge on Windows') => by(uid, 'push_add_device', at(x), KEY, AUTH, name);
const waiting = async () => (await db.query(`delete from notification_outbox returning *`)).rows.sort((a, b) => a.id - b.id);
const claim = async () => (await one('select claim_push() as r')).r;
/** Everything that's due, as the devices would show it. */
async function shown() {
  const out = [];
  for (let p; (p = await claim());) { const m = pushMessage(p); out.push(`${NAMES[p.to]}: ${m.title}${m.body ? ` / ${m.body}` : ''}`); await db.query('select finish_push($1, true)', [p.id]); }
  return out.sort();
}
const clean = async () => { await db.exec('delete from notification_outbox; delete from push_devices'); };
ready = async () => {
  await clean();
  for (const u of [mia, max]) await db.query(`insert into profile_roles (user_id, role) select $1, 'member' where not exists (select 1 from profile_roles where user_id = $1 and role = 'member')`, [u]);
  await db.query(`delete from profile_roles where user_id in ($1, $2) and role <> 'member'`, [mia, max]);
};
const request = async (uid, title) => {
  const n = await by(uid, 'save_request', null, JSON.stringify({ requester: 'Mia Member', subsystem: 'Battery', title, justification: 'secret reason', priority: 'Normal', needed_by: '2027-12-01', data: { budget_line: 'Battery' }, season: '2026-27' }),
    JSON.stringify([{ item_name: 'Foam', vendor: 'Amazon', quantity: '1', unit_price: '123.45' }]), 'submit');
  return one('select * from requests where request_number = $1', n);
};

await test('right after the update: on, with requests to approve, event reminders and shifts ticked and nothing else; nobody gets any yet', async () => {
  const v = (await one(`select value from app_settings where key = 'notifications'`)).value;
  assert.deepEqual(v.push, { on: true });
  assert.deepEqual(Object.keys(v.events).filter((k) => v.events[k].push).sort(), ['event_reminder', 'event_schedule', 'submitted']);
  assert.equal((await one(`select count(*)::int as n from profiles where not notify_push or push_asked`)).n, 0);
});

await test('on from the start: a member sees it at once and can turn it on; messages switched off keep push off; an Admin turns it off', async () => {
  const was = (await one(`select value from app_settings where key = 'notifications'`)).value;   // as the update left it
  const set = (v) => db.query(`update app_settings set value = $1 where key = 'notifications'`, [v]);
  const state = async () => { const s = await by(mia, 'push_state', ''); return [s.on, s.may, s.devices.length]; };
  await set({ ...was, enabled: false });
  assert.deepEqual(await state(), [false, false, 0]);
  await set({ ...was, enabled: true });
  assert.deepEqual(await state(), [true, true, 0]);
  const tell = () => db.query(`select push_to($1, 'event_schedule', '{"what": "Shift moved: Desk"}')`, [[mia]]);
  await tell();
  assert.equal((await waiting()).length, 0, 'no device, no message');
  await device(mia, 'm1');
  await tell();
  assert.deepEqual(await shown(), ['Mia: Shift moved: Desk']);
  await tell();
  await as(admin, () => db.query(`select update_settings('notifications', $1)`, [{ ...was, enabled: true, push: { on: false } }]));
  assert.deepEqual([await state(), await shown()], [[false, false, 0], []]);
  assert.match((await waiting()).at(-1).error, /turned off for the team/);
});

await test('the update takes the settings as they are: parts missing or odd, messages off, and turns nothing else on', async () => {
  const sql = readFileSync(new URL('../supabase/migrations/189_push_notifications.sql', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const block = sql.slice(sql.indexOf('do $$\ndeclare v jsonb'), sql.indexOf('-- ---- words')).trim();
  assert.match(block, /^do \$\$[^]*end \$\$;$/);
  const sends = async () => (await db.query(`select k, c, evx_sends(k, c) as on from unnest('{event_invite,event_reminder,event_schedule}'::text[]) k, unnest('{email,teams}'::text[]) c order by 1, 2`)).rows;
  const ON = { push: true };
  for (const [before, events] of [
    [{}, { submitted: ON, event_reminder: ON, event_schedule: ON }],
    [{ enabled: true }, { submitted: ON, event_reminder: ON, event_schedule: ON }],
    [{ enabled: true, events: null, templates: null }, { submitted: ON, event_reminder: ON, event_schedule: ON }],
    [{ enabled: false, events: { submitted: null, approved: { email: true, teams: false } } }, { submitted: ON, event_reminder: ON, event_schedule: ON, approved: { email: true, teams: false } }],
    [{ enabled: true, events: { submitted: { email: false, teams: true }, event_schedule: { email: false } } },
      { submitted: { email: false, teams: true, push: true }, event_reminder: ON, event_schedule: { email: false, push: true }, event_poll: { email: false } }],
  ]) {
    await db.query(`update app_settings set value = $1, updated_at = '2026-01-01', updated_by = $2 where key = 'notifications'`, [before, admin]);
    const sent = await sends();
    await db.exec(block);
    const now = (await one(`select value from app_settings where key = 'notifications'`)).value;
    assert.deepEqual([now.enabled, now.push, now.events], [before.enabled, { on: true }, events], JSON.stringify(before));
    assert.deepEqual(await sends(), sent, 'email and Teams as before');
    await assert.rejects(by(admin, 'update_settings_checked', 'notifications', JSON.stringify(before), '2026-01-01'), /changed/i, 'an Admin page opened before the update');
    assert.equal((await one('select push_on() as r')).r, before.enabled === true);
    await db.query(`update app_settings set value = jsonb_set(value, '{push,on}', 'false') where key = 'notifications'`);
    await db.exec(block);
    assert.equal((await one(`select value from app_settings where key = 'notifications'`)).value.push.on, false, 'a second run leaves an Admin\'s choice');
  }
  await db.query(`delete from app_settings where key = 'notifications'`);
  await db.exec(block);
  assert.equal((await one('select push_on() as r')).r, false);
});

await test('off for the team: nobody is offered it or can add a device, but an Admin can try it', async () => {
  await team(false);
  assert.deepEqual([(await by(mia, 'push_state', '')).may, (await by(mia, 'push_state', '')).on], [false, false]);
  await assert.rejects(device(mia, 'm1'), /aren't turned on for the team yet/);
  assert.equal((await by(admin, 'push_state', '')).may, true);
  await assert.rejects(by(admin, 'queue_test_notification', 'push'), /Turn on push notifications on this phone or computer first/);
  await device(admin, 'a1');
  await by(admin, 'queue_test_notification', 'push');
  assert.deepEqual(await shown(), ['Ada: It works / Push notifications from one.solar look like this.']);
  await db.query(`select push_to($1, 'eval_update', '{}')`, [[admin]]);
  assert.equal((await waiting()).filter((m) => m.event !== 'test').length, 0, 'and nothing real goes out');
  await team(false, all(true), { enabled: false });
  assert.equal((await one('select push_on() as r')).r, false);
  await clean();
});

await test('devices: only your own, ten at most, only push services we know, and an address never comes back out', async () => {
  await team();
  const id = await device(mia, 'm1', 'iPhone<script>"');
  const s = await by(mia, 'push_state', at('m1'));
  assert.deepEqual(s.devices.map((d) => [d.id, d.name, d.here]), [[id, 'iPhonescript', true]]);
  assert.doesNotMatch(JSON.stringify(s), /fcm|BCVx|BTBZ|private/);
  assert.equal(await device(mia, 'm1'), id, 'the same browser again is the same device');
  for (const t of ['push_devices', 'push_keys']) for (const who of [mia, admin]) await assert.rejects(as(who, () => db.query(`select * from ${t}`)), /permission denied/);
  for (const f of [`push_sender_keys()`, `claim_push()`, `finish_push(1, true)`, `push_to('{}', 'test', '{}')`]) await assert.rejects(as(admin, () => db.query(`select ${f}`)), /permission denied/, f);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evil.example/fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x',
    'https://a@fcm.googleapis.com/x', 'https://fcm.googleapis.com@evil.example/x', 'https://push.apple.com.evil/x', 'https://db.internal/x', 'https://x.notify.windows.com.evil/x', 'ftp://fcm.googleapis.com/x', '']) {
    await assert.rejects(by(mia, 'push_add_device', bad, KEY, AUTH, ''), /push service one.solar doesn't know/, bad);
    assert.equal(pushAddress(bad), null, bad);
  }
  for (const good of ['https://web.push.apple.com/QAbc-1_2', 'https://fcm.googleapis.com/fcm/send/a:APA91b', 'https://updates.push.services.mozilla.com/wpush/v2/gAA', 'https://wns2-bl2p.notify.windows.com/w/?token=BQYAAA%3d%3d']) {
    assert.equal((await one('select push_address_ok($1) as r', good)).r, true, good);
    assert.ok(pushAddress(good), good);
  }
  await assert.rejects(by(mia, 'push_add_device', at('q'), 'short', AUTH, ''), /incomplete/);
  for (let i = 2; i <= 10; i++) await device(mia, `m${i}`);
  await assert.rejects(device(mia, 'm11'), /ten devices already/);
  await by(max, 'push_remove_device', id, '');
  await by(max, 'push_remove_device', null, at('m1'));
  assert.equal((await one('select count(*)::int as n from push_devices')).n, 10, 'nobody removes another person\'s');
  await by(mia, 'push_remove_device', id, '');
  await by(mia, 'push_remove_device', null, at('m2'));
  assert.equal((await one('select count(*)::int as n from push_devices')).n, 8);
  await assert.rejects(device(guest, 'g1'), /only for people on the team/);
  await assert.rejects(by(null, 'push_state', ''), /permission denied/);
  await clean();
});

await test('a device where nobody opened one.solar for 60 days gets nothing more, and can be turned on again', async () => {
  await team();
  await device(mia, 'quiet');
  const other = await device(mia, 'used');
  const silent = (x, days) => db.query(`update push_devices set seen_at = now() - make_interval(days => $2) where endpoint = $1`, [at(x), days]);
  await silent('quiet', 59);
  await device(mia, 'quiet');   // what the site does once a day when it's opened there (shared/push.js)
  await silent('used', 59);
  await db.query(`select push_to($1, 'eval_update', '{}')`, [[mia]]);
  assert.equal((await shown()).length, 2, '59 days is still fine');
  await silent('quiet', 61);
  await db.query(`select push_to($1, 'eval_update', '{}')`, [[mia]]);
  assert.equal((await shown()).length, 1);
  assert.match((await one(`select error from notification_outbox where status = 'cancelled'`)).error, /turned off on that device/);
  const s = await by(mia, 'push_state', at('quiet'));
  assert.deepEqual(s.devices.map((d) => [d.id, d.here]), [[other, false]]);
  await device(mia, 'quiet');   // "Turn on" in My account
  assert.equal((await by(mia, 'push_state', at('quiet'))).devices.length, 2);
  await clean();
});

await test('a shared computer: what waited for the person before isn\'t shown to the next one', async () => {
  await device(mia, 'pc');
  await db.query(`select push_to($1, 'eval_update', '{}')`, [[mia]]);
  await device(max, 'pc');
  assert.equal(await claim(), null);
  assert.deepEqual((await waiting()).map((m) => [m.status, m.error]), [['cancelled', 'Not sent: Push notifications were turned off on that device.']]);
  assert.deepEqual([(await by(mia, 'push_state', at('pc'))).devices.length, (await by(max, 'push_state', at('pc'))).devices.length], [0, 1]);
  await clean();
});

await test('leaving the team takes the devices away; a role that only changes doesn\'t', async () => {
  await device(mia, 'm1');
  await device(max, 'x1');
  await db.exec('begin');
  await db.query('delete from profile_roles where user_id = $1', [max]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'subsystem_lead')`, [max]);
  await db.exec('commit');
  await db.query(`update profile_roles set role = 'guest' where user_id = $1`, [mia]);
  assert.deepEqual((await db.query('select user_id from push_devices')).rows.map((r) => NAMES[r.user_id]), ['Max']);
  await by(admin, 'deactivate_person', max, null);
  assert.equal((await one('select count(*)::int as n from push_devices')).n, 0);
  await clean();
});

await test('no kind can carry more than its own words, whatever it is given', async () => {
  await device(mia, 'm1');
  const poison = { title: 'Seat foam', requester: 'Owen Okafor', request_number: 'SG26-014', status: 'Ordered', step: 'Request sent', sponsor: 'Acme', what: 'News', key: 'BAT-1', from_kind: 'an alum', event: 'Pack day', when: 'Thu', time: '10 AM', where: 'Shop',
    total: 'SECRET', amount: 'SECRET', comment: 'SECRET', details: 'SECRET', changes: 'SECRET', member: 'SECRET', actor: 'SECRET', approver: 'SECRET', vendor: 'SECRET', rule: 'SECRET', need: 'SECRET', from_name: 'SECRET', received_by: 'SECRET' };
  for (const k of KINDS) await db.query('select push_to($1, $2, $3)', [[mia], k, poison]);
  const rows = await waiting();
  assert.deepEqual(rows.map((r) => r.event).sort(), [...KINDS].sort());
  for (const r of rows) assert.doesNotMatch(JSON.stringify(r.payload), /SECRET/, r.event);
  assert.deepEqual(Object.keys(rows.find((r) => r.event === 'eval_update').payload).sort(), ['device', 'recipient_id']);
  await clean();
});

// ---- the real ways messages come about --------------------------------------------------------------------------------
const invite = (p = {}) => by(lead, 'ev_save_event', null, { title: 'Pack day', starts_at: '2027-11-12T21:00:00Z', ends_at: '2027-11-12T23:00:00Z', location: 'Shop', invite: { people: [mia] }, notify: true, ...p });

await test('events: invitations, moves, reminders, shifts and polls say what, when and nothing else', async () => {
  await device(mia, 'm1');
  await device(mia, 'm2', 'iPhone');
  const e = await invite();
  assert.deepEqual(await shown(), Array(2).fill("Mia: You're invited: Pack day / Fri, Nov 12, 4 PM to 6 PM"), 'once on each device');
  await by(mia, 'push_remove_device', null, at('m2'));
  await by(lead, 'ev_save_event', e.id, { starts_at: '2027-11-14T19:00:00Z', ends_at: '2027-11-14T21:00:00Z', tell_moved: true });
  assert.deepEqual(await shown(), ['Mia: Moved: Pack day / Sun, Nov 14, 2 PM to 4 PM']);
  await by(lead, 'ev_save_event', e.id, { cancelled: true });
  assert.deepEqual(await shown(), ['Mia: Cancelled: Pack day / Sun, Nov 14, 2 PM to 4 PM']);
  const soon = await invite({ title: 'Battery workday 3', starts_at: from(50), ends_at: from(110), remind_hour: true, notify: false });
  await db.query('select evx_remind_hour()');
  const p = await claim();
  assert.match(pushMessage(p).title, /^Battery workday 3 at \d+(:\d\d)? [AP]M$/);
  assert.deepEqual([pushMessage(p).body, p.urgent, p.path], ['Shop', true, `events/#/events/e/${soon.id}`]);
  assert.ok(p.ttl > 2400 && p.ttl <= 3000, 'not delivered any more once it has started');
  await clean();
  await device(mia, 'm1');
  const s = await by(lead, 'ev_save_schedule', null, { title: 'Shop shifts', invite: { people: [mia] }, mode: 'self' });
  const shift = await by(lead, 'ev_save_shift', null, { schedule_id: s.id, label: 'Shop desk', starts_at: '2027-11-12T21:00:00Z', ends_at: '2027-11-12T23:00:00Z', roles: [{ name: 'Helper', min: 1, max: 5 }] });
  await by(lead, 'ev_publish_schedule', s.id, 'published', true);
  assert.deepEqual(await shown(), ['Mia: Shifts: Shop shifts']);
  const role = (await one('select id from ev_shift_roles where event_id = $1', shift.id)).id;
  const c = await by(lead, 'ev_assign', role, mia, false);
  assert.match((await shown())[0], /^Mia: (You're on a shift|Confirm your shift): .*Shop desk.* \/ Fri, Nov 12, 4 PM to 6 PM$/);
  await db.query(`update ev_events set starts_at = '2027-11-14T19:00:00Z', ends_at = '2027-11-14T21:00:00Z' where id = $1`, [shift.id]);
  await db.query('select evx_shift_changed($1, true, false)', [shift.id]);
  assert.match((await shown())[0], /^Mia: Shift moved: .*Shop desk.* \/ Now Sun, Nov 14, 2 PM to 4 PM\. Can you still make it\?$/);
  await db.query('update ev_events set cancelled_at = now() where id = $1', [shift.id]);
  await db.query(`select evx_shift_changed($1, false, true, 'my private reason')`, [shift.id]);
  assert.match((await shown())[0], /^Mia: Shift cancelled: .*Shop desk.* \/ It was Sun, Nov 14, 2 PM to 4 PM\.$/);
  assert.doesNotMatch(JSON.stringify(await waiting()), /private reason/);
  await by(lead, 'ev_save_poll', null, { title: 'Design review', invite: { people: [mia] }, dates: ['2027-11-12'], day_start: 960, day_end: 1200, length_min: 60, notify: true });
  assert.deepEqual(await shown(), ['Mia: When are you free? Design review']);
  await clean();
  void c;
});

await test('shifts and polls are two choices now: one without the other, for the team and for a person, each way', async () => {
  const poll = () => by(lead, 'ev_save_poll', null, { title: 'When?', invite: { people: [mia] }, dates: ['2027-11-12'], day_start: 960, day_end: 1200, length_min: 60, notify: true });
  await device(mia, 'm1');
  await team(true, { ...all(false), event_schedule: { email: true, teams: true, push: true }, event_poll: { email: false, teams: false, push: false } });
  await poll();
  assert.deepEqual(await waiting(), []);
  await team(true, { event_poll: { teams: true, push: true }, event_schedule: { email: false } });
  await poll();
  assert.deepEqual((await waiting()).map((m) => [m.event, m.channel]), [['event_poll', 'email'], ['event_poll', 'teams'], ['event_poll', 'push']]);
  await by(mia, 'update_my_notification_events', { event_poll: { push: false, teams: false } });
  await poll();
  assert.deepEqual((await waiting()).map((m) => m.channel), ['email']);
  await by(mia, 'update_my_notification_events', {});
  await clean();
});

await test('a person turns push off altogether, or one kind; also when it waited already. Email and Teams stay', async () => {
  await device(mia, 'm1');
  await team(true, { event_invite: { email: true, teams: true, push: true } });
  await invite();
  await by(mia, 'update_my_push', false);
  assert.deepEqual(await shown(), []);
  await waiting();
  await invite();
  assert.deepEqual((await waiting()).map((m) => m.channel), ['email', 'teams']);
  await by(mia, 'update_my_push', true);
  assert.equal((await by(mia, 'push_state', '')).mine, true);
  await team(false, { event_invite: { email: true, teams: true, push: true } });
  await invite();
  assert.deepEqual((await waiting()).map((m) => m.channel), ['email', 'teams']);
  await clean();
});

await test('requests: to approve, and several at once as one; no amount, reason or comment', async () => {
  await team();
  await device(chief, 'c1');
  await device(mia, 'm1');
  const a = await request(mia, 'Seat foam');
  assert.deepEqual(await shown(), ['Cleo: Needs your approval: Seat foam / Asked by Mia Member']);
  assert.doesNotMatch(JSON.stringify(await waiting()), /123|secret reason|Amazon/);
  const b = await request(mia, 'Mounting parts'), c = await request(mia, 'Second DC-DC converter');
  await db.query(`select enqueue_notification('submitted', $1, $2)`, [a.id, [chief]]);
  const p = await claim();
  const m = pushMessage(p);
  assert.deepEqual([m.title, m.body, m.path], ['3 requests need your approval', 'Mounting parts, Second DC-DC converter, Seat foam', 'orders/#/requests?status=Submitted']);
  assert.equal(await claim(), null);
  await db.query(`select finish_push($1, false, 'busy')`, [p.id]);
  let rows = (await db.query(`select status, attempts, error, send_after > now() + interval '4 minutes' as later from notification_outbox order by id`)).rows;
  assert.deepEqual(rows, Array(3).fill({ status: 'pending', attempts: 1, error: 'busy', later: true }), 'all three wait for the next try');
  // one was answered meanwhile: it isn't counted any more
  await db.query(`update requests set status = 'Approved' where id = $1`, [b.id]);
  await db.query('update notification_outbox set send_after = now()');
  const again = await claim();
  assert.equal(pushMessage(again).title, '2 requests need your approval');
  await db.query('select finish_push($1, true)', [again.id]);
  rows = (await db.query('select status, count(*)::int as n from notification_outbox where event = \'submitted\' group by status order by status')).rows;
  assert.deepEqual(rows, [{ status: 'cancelled', n: 1 }, { status: 'sent', n: 2 }]);
  await clean();
  await device(chief, 'c1');
  await db.query(`select enqueue_notification('submitted', $1, $2)`, [c.id, [chief]]);
  await db.query(`update requests set status = 'Changes Requested' where id = $1`, [c.id]);
  assert.deepEqual(await shown(), [], 'nothing to approve any more');
  await clean();
});

await test('sponsors, Workbench and evaluations: no note, no comment, nothing about an evaluation; and only while they may see it', async () => {
  await device(admin, 'a1');
  const card = (await one(`insert into sponsor_cards (name, stage, season) values ('Acme', 'prospect', '2026-27') returning id`)).id;
  await db.query(`insert into sponsor_watchers (card_id, user_id) values ($1, $2)`, [card, admin]);
  await db.query(`select notify_sponsor_watchers($1, 'new note: they pay 5,000 dollars')`, [card]);
  await db.query(`select notify_sponsor_watchers($1, 'contacted them: on the phone')`, [card]);
  await db.query(`select notify_sponsor_watchers($1, 'moved from In talks to Committed')`, [card]);
  assert.deepEqual(await shown(), ['Ada: Acme / Moved from In talks to Committed', 'Ada: Acme / New note', 'Ada: Acme / Somebody contacted them']);
  assert.doesNotMatch(JSON.stringify(await waiting()), /5,000|on the phone/);
  await device(mia, 'm1');
  await db.query(`select push_to($1, 'sponsor_update', '{"sponsor": "Acme", "what": "New note"}')`, [[mia]]);
  const sees = (await one(`select user_has_permission($1, 'sponsors.view') or user_has_permission($1, 'sponsors.edit') as r`, mia)).r;
  assert.equal((await shown()).length, sees ? 1 : 0);
  await waiting();
  await db.query(`select push_to($1, 'project_update', $2)`, [[mia], { what: 'Assigned to you: X', key: 'BAT-1', item_id: '00000000-0000-0000-0000-00000000dead' }]);
  assert.deepEqual(await shown(), []);
  assert.match((await waiting())[0].error, /can't see that item/);
  await db.query(`select push_to($1, 'eval_update', '{"what": "Your evaluation is ready", "details": "bad", "app_path": "evals/#/evals"}')`, [[mia]]);
  assert.deepEqual(await shown(), ['Mia: You have an update']);
  await clean();
});

await test('an Admin\'s own words are used; what the words can\'t say stays out', async () => {
  await team(true, all(true), { pushTexts: { submitted: { title: 'Look at {title} {total}', body: '' }, eval_update: { title: '  ', body: 'Open one.solar' } } });
  await device(chief, 'c1');
  await request(mia, 'Cable');
  await db.query(`select push_to($1, 'eval_update', '{}')`, [[chief]]);
  assert.deepEqual(await shown(), ['Cleo: Look at Cable {total}', 'Cleo: You have an update / Open one.solar']);
  await team();
  await clean();
});

await test('the log and Retry, like Teams: tries, "may have arrived", a day late, a dead device', async () => {
  await device(admin, 'a1');
  const send = async () => { await by(admin, 'queue_test_notification', 'push'); return claim(); };
  let p = await send();
  await db.query(`select finish_push($1, false, 'line went quiet', false, true)`, [p.id]);
  let row = await one('select * from notification_outbox where id = $1', p.id);
  assert.deepEqual([row.status, row.maybe_arrived, row.channel, row.payload.device], ['failed', true, 'push', 'Edge on Windows']);
  await assert.rejects(by(admin, 'retry_notification', p.id), /may have arrived already/);
  await by(admin, 'retry_notification_anyway', p.id);
  p = await claim();
  assert.equal(p.id, Number(row.id));
  await db.query(`select finish_push($1, false, '', true)`, [p.id]);
  assert.deepEqual((await one('select status, error from notification_outbox where id = $1', p.id)), { status: 'cancelled', error: 'Not sent: that device can\'t be reached any more, so it was removed.' });
  assert.equal((await one('select count(*)::int as n from push_devices')).n, 0);
  await device(admin, 'a2');
  await by(admin, 'queue_test_notification', 'push');
  await db.query(`update notification_outbox set due_at = now() - interval '2 days' where status = 'pending'`);
  assert.equal(await claim(), null);
  assert.match((await one(`select error from notification_outbox where status = 'failed'`)).error, /more than a day/);
  await clean();
});

await test('the Teams limit doesn\'t hold a push back, and email and Teams never get one (the sender from before this update)', async () => {
  await device(mia, 'm1');
  await team(true, { event_invite: { email: true, teams: true, push: true } });
  await db.query(`insert into notification_outbox (event, recipient_id, email, channel, status, claimed_at) select 'event_invite', $1, 'x', 'teams', 'sent', now() from generate_series(1, 20)`, [mia]);
  await invite();
  const old = [];
  for (let r; (r = (await db.query('select * from claim_notifications(1)')).rows[0]);) old.push(r.channel);
  assert.deepEqual(old, ['email']);
  assert.equal((await shown()).length, 1);
  await clean();
});

await test('asked once: "No thanks" is kept, and adding a device counts as an answer', async () => {
  await team();
  assert.equal((await by(mia, 'push_state', '')).asked, true, 'she added one above');
  await db.exec('update profiles set push_asked = false');
  assert.equal((await by(max, 'push_state', '')).asked, false);
  await by(max, 'push_no_thanks');
  assert.equal((await by(max, 'push_state', '')).asked, true);
});

await test('an AI: the same choices and words, never a device', async () => {
  await team();
  await device(mia, 'm1');
  let mine = await by(mia, 'aix_account_settings', {});
  assert.deepEqual([mine.all_push, mine.messages.find((m) => m.message === 'event_poll').push], [true, true]);
  await by(mia, 'aix_account_messages', { all_push: false, changes: [{ message: 'event_poll', where: 'push', on: false }] });
  mine = await by(mia, 'aix_account_settings', {});
  assert.deepEqual([mine.all_push, mine.messages.find((m) => m.message === 'event_poll').push], [false, false]);
  await by(mia, 'aix_account_messages', { all_push: true, changes: [{ message: 'event_poll', where: 'push', on: true }] });
  await db.query(`select set_config('request.jwt.claims', '{"client_id": "x"}', false)`);
  await assert.rejects(device(mia, 'm3'), /Only the person can do this/);
  assert.equal((await by(mia, 'push_state', '')).may, false);
  await by(mia, 'push_remove_device', null, at('m1'));
  await db.query(`select set_config('request.jwt.claims', '', false)`);
  assert.equal((await by(mia, 'push_state', '')).devices.length, 1);
  await assert.rejects(by(admin, 'aix_admin_message_shows', { message: 'submitted', push_text: 'It costs {total}' }), /can't say \{total\}/);
  const v = await by(admin, 'aix_admin_message_shows', { message: 'submitted', push_title: 'To approve: {title}', by_push: false });
  assert.deepEqual(v.print.then.pushTexts.submitted, { title: 'To approve: {title}', body: 'Asked by {requester}' });
  assert.equal(v.print.then.events.submitted.push, false);
  await clean();
});

// ---- the sender -------------------------------------------------------------------------------------------------------
const dec = (s) => Uint8Array.from(Buffer.from(s, 'base64url'));
await test('the text is locked as the standard says (the example in RFC 8291)', async () => {
  const pub = dec('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const xy = { x: Buffer.from(pub.slice(1, 33)).toString('base64url'), y: Buffer.from(pub.slice(33)).toString('base64url') };
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = { publicKey: await crypto.subtle.importKey('raw', pub, curve, true, []), privateKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', ...xy, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, curve, false, ['deriveBits']) };
  const out = await pushLocked('When I grow up, I want to be a watermelon', { p256dh: KEY, auth: AUTH }, { pair, salt: dec('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(Buffer.from(out).toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

await test('signed for that push service only, for 12 hours, and the private half isn\'t in it', async () => {
  const keys = await newPushKeys();
  const auth = await pushSigned(new URL(at('x')), keys, 'https://one.example');
  const [, t, k] = auth.match(/^vapid t=([^,]+), k=(.+)$/);
  const [h, c, sig] = t.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://fcm.googleapis.com');
  assert.ok(JSON.parse(Buffer.from(c, 'base64url')).exp - Date.now() / 1000 <= 12 * 3600);
  const pub = await crypto.subtle.importKey('raw', dec(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, dec(sig), new TextEncoder().encode(`${h}.${c}`)));
  assert.ok(!auth.includes(keys.private.d));
});

const P = { id: 1, event: 'submitted', title: 'Needs your approval: {title}', body: 'Asked by {requester}', values: { title: 'Foam', requester: '' }, path: 'orders/', tag: 't', to: mia, at: from(0), ttl: 60, urgent: false, device: { endpoint: at('SECRET'), p256dh: KEY, auth: AUTH } };
await test('a strange address is never called; gone, busy and broken are told apart, without the device\'s address', async () => {
  const keys = await newPushKeys();
  const answers = (status, text = '') => async (url, init) => { answers.last = [url, init]; return new Response(status === 201 ? null : text, { status }); };
  assert.equal(await sendPush({ ...P, device: { ...P.device, endpoint: 'https://169.254.169.254/latest' } }, keys, 'https://x', () => assert.fail('called')), 'gone');
  assert.equal(await sendPush(P, keys, 'https://x', answers(201)), 'sent');
  const [, init] = answers.last;
  assert.deepEqual([init.redirect, init.headers.TTL, init.headers.Urgency, init.headers['Content-Encoding']], ['manual', '60', 'normal', 'aes128gcm']);
  assert.ok(!Buffer.from(init.body).toString('latin1').includes('Foam'));
  for (const s of [404, 410]) assert.equal(await sendPush(P, keys, 'https://x', answers(s)), 'gone');
  for (const s of [302, 403, 429, 500]) await assert.rejects(sendPush(P, keys, 'https://x', async () => ({ ok: false, status: s, text: async () => `see ${at('SECRET')}` })), (e) => e.refused && e.message.includes(String(s)) && !e.message.includes('SECRET'));
  assert.deepEqual(pushMessage(P).body, '', 'a line with only empty words is left out');
});

await test('a whole run: the key is made once, the message arrives, a dead device goes; an old database changes nothing', async () => {
  await clean();
  await team();
  const rest = async (path, init) => {
    const fn = path.replace('rpc/', ''), args = JSON.parse(init.body);
    const names = Object.keys(args);
    return (await one(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`, ...Object.values(args))).r;
  };
  const run = async (fetchFn) => { const r = { sent: 0, teams: 0, failed: 0, errors: [] }; await sendPushes(rest, {}, r, Date.now() + 5000, fetchFn); return r; };
  assert.deepEqual(await run(), { sent: 0, teams: 0, failed: 0, errors: [], push: 0 });
  const key = (await one('select public_key from push_keys')).public_key;
  await device(mia, 'm1');
  await device(max, 'dead');
  assert.equal((await by(mia, 'push_state', '')).key, key);
  await db.query(`select push_to($1, 'eval_update', '{}')`, [[mia, max]]);
  const r = await run(async (url) => new Response(null, { status: url.endsWith('dead') ? 410 : 201 }));
  assert.deepEqual([r.sent, r.push, r.failed], [1, 1, 0]);
  assert.equal((await one('select public_key from push_keys')).public_key, key);
  assert.deepEqual((await db.query('select user_id from push_devices')).rows.map((x) => NAMES[x.user_id]), ['Mia']);
  const old = { sent: 0, teams: 0, failed: 0, errors: [] };
  await sendPushes(async (p) => { throw new Error(`${p}: 404 {"code":"PGRST202"}`); }, {}, old, Date.now() + 5000, () => assert.fail('called'));
  assert.deepEqual(old, { sent: 0, teams: 0, failed: 0, errors: [] });
  await clean();
});

await test('the website and the database have the same kinds, texts and words', async () => {
  // only the lists: the rest of workflow.js needs a browser
  const src = readFileSync(new URL('../orders/js/workflow.js', import.meta.url), 'utf8');
  const lists = src.slice(src.indexOf('export const EVENTS'), src.indexOf('export const PLACEHOLDERS')).replaceAll('export const', 'const');
  const { EVENTS, PUSH_TEXTS } = new Function(`${lists}; return { EVENTS, PUSH_TEXTS };`)();
  const sorted = (list) => [...list].sort();
  assert.deepEqual(sorted(Object.keys(PUSH_TEXTS)), sorted(KINDS));
  assert.deepEqual(sorted(EVENTS.filter((e) => !e.noPush).map((e) => e.key)), sorted(KINDS), 'every kind of message has a push box');
  assert.deepEqual(EVENTS.filter((e) => e.noPush).map((e) => e.key), ['sgaa_joined'], 'only the one to somebody who isn\'t on the team');
  for (const k of same) assert.deepEqual({ ...PUSH_TEXTS[k.event], words: sorted(PUSH_TEXTS[k.event].words) }, { title: k.title, body: k.body, words: sorted(k.words) }, k.event);
});

await test('what stopped being true while it waited isn\'t sent: decided events, Workbench, sponsors, evaluations', async () => {
  await team();
  await device(mia, 'm1');
  await device(max, 'x1');
  /** Queue it, change something, and see what happens to it. */
  const then = async (queue, change, why) => {
    await queue();
    if (change) await change();
    const out = await shown(), rows = await waiting();
    if (!why) return out;
    assert.deepEqual(out, [], `${why}`);
    assert.ok(rows.length && rows.every((r) => why.test(r.error)), `${why}: ${rows.map((r) => r.error)}`);
  };
  const q = (sql, ...args) => () => db.query(sql, args);
  // "It's decided"
  const ev = async () => (await one(`insert into ev_events (title, starts_at, ends_at, created_by) values ('Pack day', now() + interval '3 days', now() + interval '3 days 2 hours', $1) returning id`, admin)).id;
  const decided = (id) => q(`select evx_notify($1, 'It''s decided: Pack day', 'x', $2)`, [mia], `events/#/events/e/${id}`);
  let id = await ev();
  assert.equal((await then(decided(id))).length, 1);
  await then(decided(id), q(`update ev_events set cancelled_at = now() where id = $1`, id), /event was cancelled/);
  id = await ev();
  await then(decided(id), q(`update ev_events set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = $1`, id), /event was moved/);
  await then(decided(id), q(`delete from ev_events where id = $1`, id), /event was deleted/);
  // Workbench
  const space = (await by(admin, 'pm_save_project', null, JSON.stringify({ key: 'PUSHY', name: 'Pushy' }))).id;
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space]);
  const type = (await one('select id from pm_types where project_id = $1 and level = 1 and archived_at is null order by sort limit 1', space)).id;
  const item = (await by(admin, 'pm_create_item', null, JSON.stringify({ project_id: space, type_id: type, title: 'Seat bracket' }))).id;
  await db.query('update pm_items set owner_id = $2 where id = $1', [item, mia]);
  await waiting();
  const status = (await db.query('select s.name from pm_statuses s join pm_items i on i.status_id = s.id where i.id = $1', [item])).rows;
  const tell = (kind, title, who = mia) => q(`select pmx_notify($1, $2, $3, $4, 'x')`, [who], kind, item, title);
  assert.deepEqual(await then(tell('assigned', 'Assigned to you: Seat bracket')), ['Mia: Assigned to you: Seat bracket / PUSHY-1']);
  await then(tell('assigned', 'Assigned to you: Seat bracket'), q(`update pm_items set owner_id = $2 where id = $1`, item, max), /given to someone else/);
  await db.query(`update pm_items set owner_id = $2, due_date = os_today() where id = $1`, [item, mia]);
  await waiting();
  await then(tell('due', 'Due today: Seat bracket'), q(`update pm_items set due_date = os_today() + 9 where id = $1`, item), /isn't due/);
  await then(tell('review', 'Needs your approval: Seat bracket'), null, /decided already/);
  await then(tell('mentioned', 'You were mentioned: Seat bracket'), q(`insert into pm_prefs (user_id, notify) values ($1, '{"mentioned": {"email": false}}') on conflict (user_id) do update set notify = excluded.notify`, mia), /turned this kind/);
  await db.query(`update pm_prefs set notify = '{"status": {"email": true}}' where user_id = $1`, [mia]);
  assert.equal((await then(tell('status', `"${status[0].name}": Seat bracket`))).length, 1);
  await then(tell('status', '"Gone": Seat bracket'), null, /another status/);
  await then(tell('status', `"${status[0].name}": Seat bracket`), q(`update pm_prefs set notify = '{}' where user_id = $1`, mia), /turned this kind/);
  // several an AI made in one go are one message: every item in it is asked, and it goes while one of them may
  const other = (await by(admin, 'pm_create_item', null, JSON.stringify({ project_id: space, type_id: type, title: 'Roll bar' }))).id;
  await waiting();
  const both = () => db.exec(`do $t$ begin perform set_config('request.jwt.claims', '{"sub": "${admin}", "role": "authenticated", "client_id": "x"}', true);
    perform pmx_notify(array['${mia}'::uuid], 'mentioned', '${item}', 'You were mentioned: Seat bracket', ''); perform pmx_notify(array['${mia}'::uuid], 'mentioned', '${other}', 'You were mentioned: Roll bar', ''); perform ai_many_tell(); end $t$`);
  await db.query(`update pm_prefs set notify = '{}' where user_id = $1`, [mia]);
  const merged = await then(both);
  assert.equal(merged.length, 1);
  assert.match(merged[0], /2 changes in Workbench/);
  assert.equal((await then(both, q('update pm_items set archived_at = now() where id = $1', item))).length, 1, 'the other one is still there');
  await then(both, q('update pm_items set archived_at = now() where id = $1', other), /archived/);
  await db.query('update pm_items set archived_at = null where id in ($1, $2)', [item, other]);
  await then(both, q(`update pm_projects set visibility = 'private' where id = $1`, space), /can't see that item/);
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space]);
  // a Space only some people may open: no title on a locked screen, whatever the Admin's words are, also when it was closed meanwhile
  await db.query(`insert into pm_members (project_id, user_id, role_id) select $1, $2, id from pm_roles where project_id = $1 order by sort limit 1`, [space, mia]);
  await team(true, all(true), { pushTexts: { project_update: { title: '{key}: {what}', body: '{what}' } } });
  const secret = await then(tell('assigned', 'Assigned to you: Seat bracket'), q(`update pm_projects set visibility = 'private' where id = $1`, space));
  assert.deepEqual(secret, ['Mia: You have an update in Workbench']);
  await tell('assigned', 'Assigned to you: Seat bracket')();
  await db.query('update notification_outbox set send_after = now()');
  assert.doesNotMatch(JSON.stringify({ ...(await claim()), path: '' }), /Seat|PUSHY/);
  await waiting();
  await team();
  await then(tell('assigned', 'Assigned to you: Seat bracket'), q(`update pm_items set archived_at = now() where id = $1`, item), /archived/);
  // sponsors
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'ce')`, [max]);
  const card = async () => { const c = (await one(`insert into sponsor_cards (name, stage, season) values ('Acme', 'prospect', '2026-27') returning id`)).id; await db.query('insert into sponsor_watchers (card_id, user_id) values ($1, $2)', [c, max]); return c; };
  let c = await card();
  const news = () => db.query(`select notify_sponsor_watchers($1, 'new note: x')`, [c]);
  assert.equal((await then(news)).length, 1);
  await then(news, q('delete from sponsor_watchers where card_id = $1', c), /don't watch/);
  c = await card();
  await then(news, q('delete from sponsor_cards where id = $1', c), /sponsor was deleted/);
  // evaluations
  const e = (await one(`insert into evals (kind, status, rubric, evaluator_id, subject_id, member_id, member_name, semester, type_settings, meeting_at) values ('ce', 'shared', '{"pages": []}', $1, $2, $2, 'Mia', 'Fall',
    jsonb_set(eval_default_settings(), '{notify}', '{"shared": true, "finished": true, "meeting": true, "input": true}'), now() + interval '2 days') returning id`, chief, mia)).id;
  const out = (kind, who = mia) => q('select notify_eval($1, $2, $3)', e, kind, [who]);
  for (const kind of ['shared', 'finished', 'meeting']) assert.deepEqual(await then(out(kind)), ['Mia: You have an update'], kind);
  await then(out('input', max), null, /asked for input/);
  await then(out('meeting'), q(`update evals set meeting_at = meeting_at + interval '1 day' where id = $1`, e), /meeting was moved/);
  await then(out('shared'), q(`update evals set status = 'final' where id = $1`, e), /isn't out/);
  await then(out('finished'), q(`update evals set status = 'draft' where id = $1`, e), /isn't out/);
  await then(out('meeting'), q('delete from evals where id = $1', e), /deleted/);
  await clean();
});

console.log(`${passed} passed`);
