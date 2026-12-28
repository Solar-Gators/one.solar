/**
 * A Teams link on events and shifts, and the reminder an hour before (149): which addresses count (the page, the database
 * and the sender agree), who may add one and who can read it, when the Join button shows, and who is reminded.
 *
 *   node tests/teamsMeetings.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { isTeamsLink, joinState, joinChangesIn, startsText, placeText } from '../orders/js/events/teams.js';
import { calendarFile, googleLink } from '../orders/js/events/ics.js';
import { render, emailHtml, emailText, teamsCard, teamsLink } from '../supabase/functions/send-notifications/index.ts';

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

console.log('Teams links and reminders (149)');
const LINK = 'https://teams.microsoft.com/meet/20000000000001?p=Example';   // made up
const GOOD = [LINK, 'https://teams.microsoft.com/meet/20000000000001', 'https://TEAMS.microsoft.com/meet/20000000000001?p=Example', 'https://teams.live.com/meet/9000000000001?p=Example',
  'https://teams.cloud.microsoft/meet/20000000000001?p=Example',
  'https://teams.microsoft.com/l/meetup-join/19%3ameeting_Example%40thread.v2/0?context=%7b%22Tid%22%3a%2200000000%22%2c%22Oid%22%3a%2200000000%22%7d',
  'https://teams.microsoft.com/l/meetup-join/19:meeting_Example@thread.v2/1700000000000?context=%7b%7d'];
const BAD = ['http://teams.microsoft.com/meet/20000000000001', 'https://teams.microsoft.com.example.com/meet/1', 'https://example.com/teams.microsoft.com/meet/1',
  'https://teams.microsoft.com@example.com/meet/1', 'https://teams-microsoft.com/meet/1', 'https://teams.microsoft.com:444/meet/1', 'https://teamsXmicrosoft.com/meet/1',
  'https://teams.microsoft.com/', 'https://teams.microsoft.com/l/channel/19%3aExample/General', 'https://teams.microsoft.com/dl/launcher/launcher.html?url=https%3a%2f%2fexample.com',
  'https://teams.microsoft.com/meet/../l/chat', 'https://teams.microsoft.com/meet/1"onclick="x', 'https://teams.microsoft.com/meet/1?p=<b>', `${LINK}\nhttps://example.com`, `see ${LINK}`,
  'https://zoom.us/j/1', 'javascript:alert(1)', 'https://teams.live.com/l/meetup-join/19%3ameeting_Example%40thread.v2/0', `https://teams.microsoft.com/meet/1?p=${'x'.repeat(1000)}`];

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
const max = await person(3, 'max@ufl.edu', 'Max Member', 'member');
const kai = await person(4, 'kai@ufl.edu', 'Kai Member', 'member');
const guest = await person(5, 'guest@ufl.edu', 'Gus Guest', 'guest');
const former = await person(6, 'former@ufl.edu', 'Fern Former', 'alumni');
const admin = await person(7, 'admin@ufl.edu', 'Ada Admin', 'admin');
await db.exec(`insert into roles (key, label) values ('siteonly', 'Site keeper'); insert into role_permissions (role, permission) values ('siteonly', 'site.admin')`);
const keeper = await person(8, 'keeper@ufl.edu', 'Kit Keeper', 'siteonly');
await db.query(`insert into app_settings (key, value) values ('notifications', '{"enabled": true, "events": {}}')
  on conflict (key) do update set value = excluded.value`);

async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(`set role ${uid ? 'authenticated' : 'anon'}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const rejects = (p, re) => assert.rejects(p, (e) => (assert.match(e.message, re), true));
const from = (min) => new Date(Date.now() + min * 60000).toISOString();
const event = (p = {}, uid = lead) => by(uid, 'ev_save_event', null, { title: 'Battery weekly', starts_at: from(40), ends_at: from(100), location: 'NEB 100', invite: { people: [mia, max] }, ...p });
const linkFor = async (uid, id) => (await as(uid, () => db.query('select teams_link from ev_events where id = $1', [id]))).rows[0]?.teams_link;
const remind = async (now = null) => (await db.query(`select evx_remind_hour(coalesce($1::timestamptz, now())) n`, [now])).rows[0].n;
const told = async (id) => (await db.query(`select p.full_name || ' ' || channel as t from notification_outbox o join profiles p on p.id = o.recipient_id
  where o.event = 'event_reminder' and o.payload ->> 'event_id' = $1 order by o.id`, [id])).rows.map((r) => r.t);
const claim = async () => (await db.query('select * from claim_notifications(100)')).rows;
const clear = () => db.exec('delete from notification_outbox');

await test('only Microsoft\'s own meeting addresses: the page, the database and the sender agree', async () => {
  for (const [list, ok] of [[GOOD, true], [BAD, false]]) {
    for (const x of list) {
      assert.equal(isTeamsLink(x), ok, `page: ${x}`);
      assert.equal(!!teamsLink(x), ok, `sender: ${x}`);
      assert.equal((await db.query('select evx_is_teams_link($1) r', [x])).rows[0].r, ok, `database: ${x}`);
    }
  }
});

let e;
await test('a host adds, changes and takes away the link; anything else is refused, also straight in the table', async () => {
  e = await event({ teams_link: `  ${LINK} ` });
  assert.equal(e.teams_link, LINK);
  for (const x of BAD.filter((b) => b !== `see ${LINK}`)) await rejects(by(lead, 'ev_save_event', e.id, { teams_link: x }), /isn't a Teams meeting/);
  assert.equal(await linkFor(lead, e.id), LINK);
  assert.equal((await by(lead, 'ev_save_event', e.id, { title: 'Battery weekly' })).teams_link, LINK, 'a page from before this update leaves it alone');
  assert.equal((await by(lead, 'ev_save_event', e.id, { teams_link: '' })).teams_link, '');
  await rejects(db.query(`update ev_events set teams_link = 'https://example.com' where id = $1`, [e.id]), /ev_events_teams_link_check/);
  await by(lead, 'ev_save_event', e.id, { teams_link: LINK });
});

await test('only people who can see the event see its link', async () => {
  assert.equal(await linkFor(mia, e.id), LINK);
  assert.equal(await linkFor(admin, e.id), LINK);
  for (const [who, uid] of [['not invited', kai], ['guest', guest], ['former member', former], ['runs the site only', keeper]]) assert.equal(await linkFor(uid, e.id), undefined, who);
  await assert.rejects(linkFor(null, e.id).then((x) => { if (x === undefined) throw new Error('no rows'); }));
});

await test('members, guests, former members and signed-out visitors can\'t add one', async () => {
  for (const uid of [mia, kai, guest, former, null]) await assert.rejects(by(uid, 'ev_save_event', e.id, { teams_link: LINK, remind_hour: true }));
  for (const uid of [mia, guest, former, null]) await assert.rejects(event({ teams_link: LINK }, uid));
  for (const uid of [mia, admin, null]) {
    await rejects(as(uid, () => db.query(`update ev_events set teams_link = '' where id = $1`, [e.id])), /permission denied/);
    await rejects(as(uid, () => db.query('select * from ev_reminders')), /permission denied/);
    await rejects(by(uid, 'evx_remind_hour', from(0)), /permission denied/);
  }
});

await test('the Join button: from 15 minutes before to the end, a plain link before, nothing after or when cancelled', () => {
  const x = { starts_at: '2027-01-13T23:00:00Z', ends_at: '2027-01-14T00:00:00Z', teams_link: LINK, location: 'NEB 100' };
  const at = (t) => new Date(`2027-01-${t}Z`);
  assert.deepEqual(['10T12:00:00', '13T22:44:59', '13T22:45:00', '13T23:30:00', '14T00:00:00', '14T00:00:01'].map((t) => joinState(x, at(t))), ['link', 'link', 'button', 'button', 'button', '']);
  assert.equal(joinState({ ...x, cancelled_at: 'x' }, at('13T23:00:00')), '');
  assert.equal(joinState({ ...x, teams_link: 'https://example.com' }, at('13T23:00:00')), '');
  assert.equal(startsText(x, at('13T22:55:00')), 'Starts in 5 minutes');
  assert.equal(startsText(x, at('13T22:59:30')), 'Starts in 1 minute');
  assert.equal(startsText(x, at('13T23:00:00')), 'Happening now');
  assert.equal(joinChangesIn(x, at('13T22:40:00')), 300000);
  assert.equal(joinChangesIn(x, at('14T01:00:00')), null);
  assert.equal(placeText(x), 'NEB 100, or on Teams');
  assert.equal(placeText({ ...x, location: '' }), 'On Teams');
  assert.equal(placeText({ location: 'NEB 100' }), 'NEB 100');
});

await test('the calendar file has the link; the Google address doesn\'t', () => {
  const x = { id: 'a', title: 'Weekly', starts_at: '2027-01-13T23:00:00Z', ends_at: '2027-01-14T00:00:00Z', location: 'NEB 100', teams: LINK };
  const file = calendarFile([x]).replace(/\r\n /g, '');
  assert.ok(file.includes(`DESCRIPTION:Join on Teams: ${LINK}`));
  assert.ok(file.includes('LOCATION:NEB 100'));
  assert.ok(!decodeURIComponent(googleLink(x)).includes('/meet/'));
  assert.ok(!calendarFile([{ ...x, teams: '' }]).includes('Teams'));
});

await test('no reminder unless the host ticks it', async () => {
  assert.equal(e.remind_hour, false);
  assert.equal(await remind(), 0);
  assert.deepEqual(await told(e.id), []);
});

await test('one reminder each, to those invited who haven\'t said no, the ways they chose', async () => {
  await by(lead, 'ev_save_event', e.id, { remind_hour: true, invite: { people: [mia, max, kai, lead, admin] } });
  await by(kai, 'ev_rsvp', e.id, 'no', '');
  await by(lead, 'ev_set_excused', e.id, admin, true, '');
  await db.query(`update profiles set notify_teams = false where id = $1`, [mia]);
  await db.query(`update profiles set notify_events = '{"event_reminder": {"email": false}}' where id = $1`, [max]);
  await by(mia, 'ev_sync');   // whoever opens Events sets them off, and gets their own
  await remind();
  assert.deepEqual((await told(e.id)).sort(), ['Lee Lead email', 'Lee Lead teams', 'Max Member teams', 'Mia Member email']);
  await by(kai, 'ev_rsvp', e.id, 'yes', '');   // can come after all
  await remind();
  assert.deepEqual((await told(e.id)).slice(4), ['Kai Member email', 'Kai Member teams']);
});

await test('the message has the Join link; the log of messages doesn\'t', async () => {
  const log = await as(keeper, () => db.query(`select payload::text t from notification_outbox`));
  assert.ok(log.rows.length && log.rows.every((r) => !r.t.includes('/meet/')));
  const rows = (await claim()).filter((r) => r.event === 'event_reminder');
  assert.equal(rows.length, 6);
  const m = render(rows[0], { siteUrl: 'https://example.org/one.solar/orders/' });
  assert.match(m.subject, /^Starting soon: Battery weekly$/);
  assert.match(m.lines[0], /starts \w{3} \w{3} \d+, \d+:\d\d [AP]M at NEB 100, or on Teams\.$/);
  assert.equal(m.join, LINK);
  assert.ok(emailHtml(m).includes(`href="${LINK}"`) && emailText(m).includes(`Join on Teams: ${LINK}`));
  assert.deepEqual(teamsCard(m).actions.map((a) => a.title), ['Join on Teams', 'Open in Events']);
  assert.equal(render({ event: 'event_reminder', payload: { ...rows[0].payload, join_link: 'https://example.com' } }, {}).join, undefined);
  assert.ok((await db.query(`select payload::text t from notification_outbox`)).rows.every((r) => !r.t.includes('/meet/')), 'nor after it went out');
  await clear();
});

await test('nothing for an event that is cancelled, moved or deleted, also when the message was waiting already', async () => {
  for (const [why, change, says] of [['cancelled', { cancelled: true }, /cancelled/], ['moved', { starts_at: from(3000), ends_at: from(3060) }, /moved/],
    ['ticked off', { remind_hour: false }, /turned the reminder off/], ['not invited any more', { invite: { people: [kai] } }, /aren't invited/]]) {
    const x = await event({ remind_hour: true, invite: { people: [mia] } });
    await remind();
    assert.equal((await told(x.id)).length, 1, why);
    await by(lead, 'ev_save_event', x.id, change);
    assert.deepEqual((await claim()).filter((r) => r.event === 'event_reminder'), [], why);
    assert.match((await db.query(`select error from notification_outbox where event = 'event_reminder' and status = 'cancelled'`)).rows[0].error, says);
    await clear();
  }
  const x = await event({ remind_hour: true });
  await by(lead, 'ev_save_event', x.id, { cancelled: true });
  await clear();
  await remind();
  assert.deepEqual(await told(x.id), []);
  const y = await event({ remind_hour: true, invite: { people: [mia] } });
  await remind();
  await by(lead, 'ev_delete_event', y.id);
  assert.deepEqual((await claim()).filter((r) => r.payload.event_id === y.id), []);
  await clear();
});

await test('an event moved to later gets its reminder at the new time, once', async () => {
  const x = await event({ remind_hour: true, invite: { people: [mia] } });
  await remind();
  await claim();
  await by(lead, 'ev_save_event', x.id, { starts_at: from(300), ends_at: from(360) });
  await remind();
  assert.equal((await told(x.id)).length, 1, 'not yet');
  for (let i = 0; i < 3; i++) await remind(from(245));
  assert.equal((await told(x.id)).length, 2);
  await clear();
});

await test('an hour is an hour over both clock changes, and the message says the Florida time', async () => {
  // 3:30 AM on March 14 is one hour after 1:30 AM; on November 7 the first 1:30 AM is one hour before the second.
  for (const [start, early, due, says] of [['2027-03-14T07:30:00Z', '2027-03-14T06:29:00Z', '2027-03-14T06:30:00Z', 'Sun Mar 14, 3:30 AM'],
    ['2027-11-07T06:30:00Z', '2027-11-07T05:29:00Z', '2027-11-07T05:30:00Z', 'Sun Nov 7, 1:30 AM']]) {
    const x = await event({ remind_hour: true, invite: { people: [mia] }, starts_at: start, ends_at: '' });
    await remind(early);
    assert.equal((await told(x.id)).length, 0);
    await remind(due);
    assert.equal((await told(x.id)).length, 1);
    assert.match((await db.query(`select payload ->> 'details' d from notification_outbox where payload ->> 'event_id' = $1`, [x.id])).rows[0].d, new RegExp(says));
    await remind(start);
    assert.equal((await told(x.id)).length, 1, 'nor once it started');
  }
  await clear();
});

await test('off for the team, off for a person, or notifications off: not sent', async () => {
  for (const set of [`{"enabled": false}`, `{"enabled": true, "events": {"event_reminder": {"email": false, "teams": false}}}`]) {
    await db.query(`update app_settings set value = $1 where key = 'notifications'`, [set]);
    const x = await event({ remind_hour: true });
    await remind();
    assert.deepEqual(await told(x.id), []);
  }
  await db.query(`update app_settings set value = '{"enabled": true, "events": {}}' where key = 'notifications'`);
});

await test('a shift has a link too, and the reminder the day before carries it to everyone on it', async () => {
  const s = await by(lead, 'ev_save_schedule', null, { title: 'Night watch', invite: { all: true } });
  await by(lead, 'ev_publish_schedule', s.id, 'published', false);
  await rejects(by(lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: from(1200), ends_at: from(1300), teams_link: 'https://example.com' }), /isn't a Teams meeting/);
  const x = await by(lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: from(1200), ends_at: from(1300), location: 'Shop', teams_link: LINK });
  assert.equal(x.teams_link, LINK);
  await rejects(by(mia, 'ev_save_shift', x.id, { teams_link: '' }), /./);
  assert.equal((await by(lead, 'ev_save_shift', x.id, { notes: 'Bring gloves' })).teams_link, LINK);
  const role = (await db.query('select id from ev_shift_roles where event_id = $1', [x.id])).rows[0].id;
  await by(mia, 'ev_sign_up', role, '');
  await clear();
  await db.query('update ev_schedule_state set last_run = null');
  await by(mia, 'ev_sync');   // Mia is the one who opened Events
  const [row] = (await claim()).filter((r) => r.recipient_id === mia);
  assert.match(row.payload.details, /at Shop, or on Teams\. Can't make it\?/);
  assert.equal(render(row, {}).join, LINK);
});

await test('putting a deleted event back brings its link and its tick', async () => {
  const x = await event({ teams_link: LINK, remind_hour: true });
  await by(lead, 'ev_delete_event', x.id);
  const rec = (await db.query(`select id from deleted_records where record_id = $1`, [x.id])).rows[0].id;
  await by(lead, 'restore_deleted_record', rec);
  const back = (await db.query('select teams_link, remind_hour from ev_events where id = $1', [x.id])).rows[0];
  assert.deepEqual(back, { teams_link: LINK, remind_hour: true });
});

console.log(`\n${passed} passed`);
await db.close();
