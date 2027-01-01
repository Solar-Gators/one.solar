/**
 * Event invitations, shifts and polls on Teams (187): off until an Admin ticks it, each person's own choice, the same people
 * and the same checks as by email, the card, and how sixty at once go out.
 *
 *   node tests/eventsOnTeams.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { render, emailHtml, emailText, teamsCard } from '../supabase/functions/send-notifications/index.ts';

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

console.log('Event invitations, shifts and polls on Teams (187)');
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
const kai = await person(4, 'Kai Member', 'member');
const guest = await person(5, 'Gus Guest', 'guest');
const former = await person(6, 'Fern Former', 'alumni');
const admin = await person(7, 'Ada Admin', 'admin');
const out = await person(8, 'Ola Outside', 'member');   // on the team, never invited

async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(`set role ${uid ? 'authenticated' : 'anon'}`);
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const from = (min) => new Date(Date.now() + min * 60000).toISOString();
const team = (events, enabled = true) => db.query(`insert into app_settings (key, value) values ('notifications', $1) on conflict (key) do update set value = excluded.value`, [{ enabled, events }]);
const ON = { event_invite: { email: true, teams: true }, event_schedule: { email: true, teams: true }, event_poll: { email: true, teams: true } };
const NAMES = { [lead]: 'Lee', [mia]: 'Mia', [max]: 'Max', [kai]: 'Kai', [admin]: 'Ada', [out]: 'Ola' };
/** What is waiting, as "Mia teams", and then it's gone. */
const taken = async () => (await db.query('delete from notification_outbox returning *')).rows.sort((a, b) => a.id - b.id);
const told = async () => (await taken()).map((m) => `${NAMES[m.recipient_id]} ${m.channel}`).sort();
const claim = async () => (await db.query('select * from claim_notifications(1)')).rows[0];
const invite = (p = {}) => by(lead, 'ev_save_event', null, { title: 'Pack day', starts_at: from(3000), ends_at: from(3120), location: 'NEB 100', invite: { people: [mia, max] }, notify: true, ...p });
/** Every way these messages come about, once. Returns what each one sent. */
async function everything() {
  const sent = {};
  const e = await invite();
  sent.invited = await told();
  await by(lead, 'ev_save_event', e.id, { location: 'Shop', tell_moved: true });
  sent.moved = await told();
  await by(lead, 'ev_ask_again', e.id);
  sent.asked = await told();
  await by(lead, 'ev_save_event', e.id, { cancelled: true });
  sent.cancelled = await told();
  await by(lead, 'ev_save_event', e.id, { cancelled: false });
  sent.back = await told();
  await by(lead, 'ev_save_repeat', { title: 'Weekly', invite: { people: [mia, max] }, notify: true }, [{ starts_at: from(3000) }, { starts_at: from(13000) }]);
  sent.repeat = await told();
  await by(lead, 'ev_save_poll', null, { title: 'When?', invite: { people: [mia, max] }, dates: [from(3000).slice(0, 10)], day_start: 960, day_end: 1200, length_min: 60, notify: true });
  sent.poll = await told();
  const s = await by(lead, 'ev_save_schedule', null, { title: 'Shop shifts', invite: { people: [mia, max] }, mode: 'self' });
  const shift = await by(lead, 'ev_save_shift', null, { schedule_id: s.id, label: 'Layup', starts_at: from(1200), ends_at: from(1260), roles: [{ name: 'Helper', min: 1, max: 5 }] });
  await by(lead, 'ev_publish_schedule', s.id, 'published', true);
  sent.schedule = await told();
  const role = (await db.query('select id from ev_shift_roles where event_id = $1', [shift.id])).rows[0].id;
  await by(lead, 'ev_assign', role, mia, false);
  sent.shift = await told();
  await db.query('select ev_run_scheduled(true)');
  sent.tomorrow = await told();
  return sent;
}
const BOTH = ['Max email', 'Max teams', 'Mia email', 'Mia teams'];

await test('off by default: everything goes by email as before, nothing to Teams, whatever the settings had', async () => {
  for (const events of [{}, { event_invite: { email: true }, event_schedule: { email: true } }, { event_invite: { email: true, teams: false }, event_schedule: { email: true, teams: false } }]) {
    await team(events);
    for (const [what, who] of Object.entries(await everything())) assert.deepEqual(who, ['shift', 'tomorrow'].includes(what) ? ['Mia email'] : ['Max email', 'Mia email'], what);
  }
  const mine = await by(mia, 'aix_account_settings', {});
  for (const k of ['event_invite', 'event_schedule', 'event_poll']) assert.deepEqual([mine.messages.find((m) => m.message === k).email, mine.messages.find((m) => m.message === k).teams], [true, 'off for the team'], k);
});

await test('ticked for the team: the same people, once by email and once on Teams; nobody else', async () => {
  await team(ON);
  for (const [what, who] of Object.entries(await everything())) assert.deepEqual(who, ['shift', 'tomorrow'].includes(what) ? ['Mia email', 'Mia teams'] : BOTH, what);
  // a guest and somebody who left, by name on the list
  await invite({ invite: { people: [mia, guest, former] } });
  assert.deepEqual(await told(), ['Mia email', 'Mia teams']);
  await invite({ notify: false });
  assert.deepEqual(await told(), [], 'the host didn\'t ask for it');
  await team(ON, false);
  await invite();
  assert.deepEqual(await told(), [], 'all messages are off');
});

await test('each way on its own: Teams without email, one kind without the other', async () => {
  await team({ event_invite: { email: false, teams: true }, event_schedule: { email: true } });
  const sent = await everything();
  for (const k of ['invited', 'moved', 'asked', 'cancelled', 'back', 'repeat']) assert.deepEqual(sent[k], ['Max teams', 'Mia teams'], k);
  for (const k of ['poll', 'schedule']) assert.deepEqual(sent[k], ['Max email', 'Mia email'], k);
});

await test('a person turns Teams off for one kind, or for everything; their email stays', async () => {
  await team(ON);
  await by(mia, 'update_my_notification_events', { event_invite: { teams: false } });
  await by(max, 'update_my_notification_prefs', true, false);
  const sent = await everything();
  assert.deepEqual(sent.invited, ['Max email', 'Mia email']);
  assert.deepEqual(sent.poll, ['Max email', 'Mia email', 'Mia teams']);
  await by(mia, 'update_my_notification_events', { event_invite: { email: false } });
  await invite();
  assert.deepEqual(await told(), ['Max email', 'Mia teams'], 'and the other way round');
  await by(mia, 'update_my_notification_events', {});
  await by(max, 'update_my_notification_prefs', true, true);
  const mine = await by(mia, 'aix_account_settings', {});
  for (const k of ['event_invite', 'event_schedule', 'event_poll']) assert.equal(mine.messages.find((m) => m.message === k).teams, true, k);
});

await test('excused: not told that it was cancelled; what stopped being true while it waited isn\'t sent to Teams', async () => {
  await team(ON);
  const e = await invite();
  await by(lead, 'ev_set_excused', e.id, max, true, 'Exam');
  await db.query(`delete from notification_outbox where channel = 'email'`);   // those went out at once
  await by(lead, 'ev_save_event', e.id, { cancelled: true });
  const now = [];
  for (let m; (m = await claim());) now.push(`${NAMES[m.recipient_id]} ${m.channel} ${m.payload.what}`);
  assert.deepEqual(now, ['Mia email Cancelled: Pack day', 'Mia teams Cancelled: Pack day']);
  assert.deepEqual((await taken()).filter((m) => m.status === 'cancelled').map((m) => m.error), Array(2).fill('Not sent: The event was cancelled.'));
  // moved twice: only the last
  const f = await invite();
  await taken();
  for (const h of [3200, 3300]) await by(lead, 'ev_save_event', f.id, { starts_at: from(h), ends_at: from(h + 60), tell_moved: true });
  const sent = [];
  for (let m; (m = await claim());) if (m.channel === 'teams') sent.push(m.recipient_id);
  assert.deepEqual(sent.sort(), [mia, max]);
  await taken();
  // tomorrow's shift that was cancelled, or has begun, before Teams took it
  for (const change of [`cancelled_at = now()`, `starts_at = now() - interval '1 minute'`]) {
    const s = await by(lead, 'ev_save_schedule', null, { title: 'Shop shifts', invite: { people: [mia] }, mode: 'self' });
    const shift = await by(lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: from(1200), ends_at: from(1260), roles: [{ name: 'Helper', min: 1, max: 5 }] });
    await by(lead, 'ev_publish_schedule', s.id, 'published', false);
    await by(lead, 'ev_assign', (await db.query('select id from ev_shift_roles where event_id = $1', [shift.id])).rows[0].id, mia, false);
    await taken();
    await db.query('select ev_run_scheduled(true)');
    assert.equal((await db.query(`select count(*)::int n from notification_outbox where payload ->> 'what' like 'Tomorrow: %'`)).rows[0].n, 2);
    await db.query(`update ev_events set ${change} where id = $1`, [shift.id]);
    const got = [];
    for (let m; (m = await claim());) got.push(m.channel);
    assert.deepEqual(got, ['email'], change);
    await taken();
  }
});

await test('the card: the event, who asks, day, time and place, and one button; the email says what it always said', async () => {
  await team(ON);
  const at = (d) => new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 16, d)).toISOString();
  const e = await invite({ starts_at: at(18), ends_at: at(20), invite: { people: [mia] } });
  const rows = await taken();
  const site = { siteUrl: 'https://example.test/orders/' };
  const [mail, teams] = ['email', 'teams'].map((c) => rows.find((m) => m.channel === c));
  const { card, ...rest } = teams.payload;
  assert.deepEqual(rest, mail.payload, 'the email\'s own row has nothing new');
  const day = new Date(at(18)).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric' });
  assert.deepEqual(card, { said: 'Lee Lead invited you. Let them know if you can make it.', day, time: '1:00 PM to 3:00 PM', place: 'NEB 100' });
  const c = teamsCard(render(teams, site));
  assert.deepEqual(c.body.filter((b) => b.type === 'TextBlock').map((b) => b.text), ['You\'re invited: Pack day', 'Hi Mia, Lee Lead invited you. Let them know if you can make it.']);
  assert.deepEqual(c.body.find((b) => b.type === 'FactSet').facts, [{ title: 'Day', value: day }, { title: 'Time', value: '1:00 PM to 3:00 PM' }, { title: 'Place', value: 'NEB 100' }]);
  assert.deepEqual(c.actions, [{ type: 'Action.OpenUrl', title: 'Open in Events', url: `https://example.test/events/#/events/e/${e.id}` }]);
  const m = render(mail, site);
  assert.match(emailText(m), /Lee Lead invited you to Pack day on \w+ Jan 16, 1:00 PM at NEB 100\. Let them know if you can make it\./);
  assert.ok(!/Day:|>Day</.test(emailText(m) + emailHtml(m)));
  // the database from before this: no card in the row, so the sentence has it all
  assert.deepEqual(teamsCard(render({ ...mail, channel: 'teams' }, site)).body.filter((b) => b.type === 'TextBlock').map((b) => b.text)[1], `Hi Mia, ${mail.payload.details}`);
  // the team's own words still count
  assert.match(JSON.stringify(teamsCard(render(teams, { ...site, templates: { event_invite: { subject: 'Come! {what}', body: '{details} Bring gloves.' } } }))), /Come! You're invited.*Bring gloves/);
  // no end, no place, over midnight
  await invite({ starts_at: at(18), ends_at: '', location: '', ask_rsvp: false, invite: { people: [mia] } });
  assert.deepEqual((await taken()).find((r) => r.channel === 'teams').payload.card, { said: 'Lee Lead invited you.', day, time: '1:00 PM' });
});

await test('sixty at once: Teams gets twenty every five minutes, the email and every other message don\'t wait for them', async () => {
  await team(ON);
  const many = [];
  for (let i = 0; i < 60; i++) many.push(await person(100 + i, `P${i} Person`, 'member'));
  await invite({ invite: { people: many } });
  await db.query(`insert into notification_outbox (event, recipient_id, email, channel, payload) values ('project_update', $1, 'mia@ufl.edu', 'teams', '{}')`, [mia]);
  const run = async () => { const got = []; for (let m; (m = await claim());) { got.push(m); await db.query('select finish_notification($1, true, $2)', [m.id, '']); } return got; };
  const later = () => db.query(`update notification_outbox set claimed_at = claimed_at - interval '5 minutes' where claimed_at is not null`);
  const first = await run();
  assert.equal(first.filter((m) => m.channel === 'email').length, 60);
  assert.equal(first.filter((m) => m.event === 'project_update').length, 1, 'somebody else\'s message doesn\'t queue behind them');
  assert.equal(first.filter((m) => m.event === 'event_invite' && m.channel === 'teams').length, 19, 'twenty with that one');
  assert.equal((await run()).length, 0, 'not before the five minutes are over');
  const all = first.filter((m) => m.event === 'event_invite' && m.channel === 'teams').map((m) => m.recipient_id);
  for (const n of [20, 20, 1, 0]) { await later(); const got = await run(); assert.equal(got.length, n); all.push(...got.map((m) => m.recipient_id)); }
  assert.deepEqual(all.sort(), [...many].sort(), 'each of them once');
  // a reminder goes before the invitations that wait
  await taken();
  await db.query(`insert into notification_outbox (event, recipient_id, email, channel, payload) select 'event_invite', $1, 'x@ufl.edu', 'teams', '{}' from generate_series(1, 3)`, [mia]);
  const soon = await by(lead, 'ev_save_event', null, { title: 'Soon', starts_at: from(40), invite: { people: [max] }, remind_hour: true });
  await db.query('select evx_remind_hour()');
  const next = await claim();
  assert.deepEqual([next.channel, next.event], ['email', 'event_reminder']);
  assert.equal((await claim()).event, 'event_reminder');
  assert.ok(soon.id);
});

console.log(`\n${passed} passed`);
