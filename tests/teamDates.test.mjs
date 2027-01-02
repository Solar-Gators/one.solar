/**
 * Team dates (201), run as real users: who may see, add, change and finish one, by every way to read them; whose Inbox it reaches; a role that
 * changes hands or that nobody has; a position on the E-board (200), which has every date; the one message when it is late, looked at again before it goes; and a new season, there and back.
 *
 *   node tests/teamDates.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { one, all, by } = t;
/** As the database itself: nobody is signed in. */
const sql = async (q, p = []) => { await t.db.query(`select set_config('request.jwt.claim.sub', '', false)`); return (await t.db.query(q, p)).rows; };
const { test, done } = tests('Team dates (201)');

const waitingAtFirst = (await one('select count(*)::int as n from notification_outbox')).n;
const ada = await t.person('Ada Admin', ['admin']);
const elle = await t.person('Elle Board', ['member', 'eboard']);
const ivy = await t.person('Ivy Inventory', ['member', 'inventory_manager']);
// An officer of another role. Like the Inventory manager's, it isn't part of the E-board: most are (200), and those have every date.
await sql(`insert into roles (key, label, sort) values ('safety', 'Safety Officer', 60)`);
await sql(`insert into role_permissions (role, permission) values ('safety', 'dates.own')`);
const bea = await t.person('Bea Safety', ['member', 'safety']);
const cam = await t.person('Cam Chief', ['member', 'ce']);
const tia = await t.person('Tia Treasurer', ['member', 'treasurer']);
const lee = await t.person('Lee Lead', ['member', 'subsystem_lead']);
const mel = await t.person('Mel Member', ['member']);
const gus = await t.person('Gus Guest', ['guest']);
const pat = await t.person('Pat Past', ['alumni']);
const everyone = { ada, elle, cam, tia, ivy, bea, lee, mel, gus, pat };
const team = ['ada', 'elle', 'cam', 'tia', 'ivy', 'bea', 'lee', 'mel'];

const day = async (d) => (await one('select (os_today() + $1::int)::text as d', [d])).d;
const save = (who, fields, id = null) => by(who, 'ev_save_team_date', id, fields);
const row = (id) => one('select name, role, day::text, done_at is not null as done, to_check, shown, late_told::text from ev_team_dates where id = $1', [id]);
/** Who of everyone gets true from this. */
const who = async (ask) => { const out = []; for (const [name, uid] of Object.entries(everyone)) if (await ask(uid)) out.push(name); return out; };
const lines = async (uid, kind = /^team_date/) => (await by(uid, 'my_inbox')).filter((r) => kind.test(r.kind));
const told = (title, kind) => who(async (uid) => (await lines(uid, kind)).some((r) => r.title === title));
const roles = (uid, list) => by(ada, 'set_user_roles', uid, list);
/** While nobody is on the E-board. (It can't be given by hand any more, so Elle's is put back by the database.) */
const away = async (fn) => {
  for (const u of [elle, cam, tia]) await roles(u, ['member']);
  await fn();
  await sql(`insert into profile_roles (user_id, role) values ($1, 'eboard')`, [elle]);
  await roles(cam, ['member', 'ce']);
  await roles(tia, ['member', 'treasurer']);
};
const late = (at = '2030-01-01 12:00-05') => sql(`select evx_late_dates((os_today()::text || ' ' || split_part($1, ' ', 2))::timestamptz) as n`, [at]);
const mails = () => all(`select id, recipient_id, channel, status, error, payload from notification_outbox where event = 'event_date_late' order by id`);
const mailOn = (extra = {}) => sql(`update app_settings set value = value || $1 where key = 'notifications'`, [{ enabled: true, events: { event_date_late: extra } }]);

await test('the update sends nothing and starts with an empty list', async () => {
  await mailOn({ email: true, teams: true });
  await sql('select ev_run_scheduled(true)');
  assert.equal((await one('select count(*)::int as n from notification_outbox')).n, waitingAtFirst);
  assert.equal((await one('select count(*)::int as n from ev_team_dates')).n, 0);
  assert.deepEqual(await told('anything'), []);
});

let fee;
await test('who may add one: the E-board and Admins for every role, an officer for their own, nobody else', async () => {
  const f = { name: 'Race fee', role: 'inventory_manager', day: await day(10), how: 'With the team card' };
  for (const name of ['bea', 'lee', 'mel', 'gus', 'pat']) await assert.rejects(save(everyone[name], f), /only for people on the team|role you have/, name);
  await assert.rejects(save(lee, { ...f, role: 'subsystem_lead' }), /role you have/, 'a lead is not an officer');
  await assert.rejects(save(null, f), /permission denied/);
  await assert.rejects(save(ivy, { ...f, role: 'safety' }), /role you have/);
  for (const role of ['member', 'guest', 'alumni', 'wizard', '']) await assert.rejects(save(elle, { ...f, role }), /role/, role);
  for (const [bad, why] of [[{ name: ' ' }, /what it is/], [{ day: 'soon' }, /look like/], [{ remind_days: 181 }, /0 to 180/], [{ remind_days: 'x' }, /0 to 180/], [{ kind: 'party' }, /no kind/], [{ how: 'x'.repeat(2001) }, /too long/]]) await assert.rejects(save(elle, { ...f, ...bad }), why);
  fee = await save(ivy, f);
  const made = await save(ada, { ...f, name: 'For the E-board', role: 'eboard', day: null });
  await by(elle, 'ev_delete_team_date', made);
  assert.equal((await row(fee)).shown, false, 'nobody else sees it until somebody says so');
  assert.deepEqual((await by(elle, 'ev_team_dates')).roles.filter((r) => ['member', 'guest', 'alumni'].includes(r.key)), []);
  assert.deepEqual((await by(ivy, 'ev_team_dates')).roles.map((r) => r.key), ['inventory_manager']);
});

await test('a Chief Engineer and a Treasurer are on the E-board: they see, add, change, finish and delete every date', async () => {
  for (const uid of [cam, tia]) {
    assert.equal((await one(`select user_has_permission($1, 'dates.manage') as r`, [uid])).r, true);
    const id = await save(uid, { name: 'Van rental', role: 'safety', day: await day(60) });
    assert.ok((await by(uid, 'ev_team_dates')).dates.some((d) => d.id === fee), 'also one of a role that is not theirs');
    await save(uid, { how: 'Ask for the big one' }, id);
    await by(uid, 'ev_team_date_done', id, true);
    await by(uid, 'ev_delete_team_date', id);
    assert.equal(await row(id), undefined);
    await save(uid, { how: 'With the team card' }, fee);
  }
  for (const uid of [lee, mel]) {
    assert.equal((await one(`select user_has_permission($1, 'dates.manage') as r`, [uid])).r, false);
    assert.deepEqual((await by(uid, 'ev_team_dates')).dates, [], 'nothing hidden for a lead and a member');
  }
});

const sees = async (uid) => {
  const ways = [(await t.as(uid, () => all('select id from ev_team_dates'))).some((r) => r.id === fee), (await by(uid, 'ev_team_dates').catch(() => ({ dates: [] }))).dates.some((d) => d.id === fee)];
  assert.equal(new Set(ways).size, 1, 'the table and the page agree');
  return ways[0];
};
await test('who sees it: E-board, Admins and who has the role, in the table, the page, the search, the AI, the calendars and Today', async () => {
  assert.deepEqual(await who(sees), ['ada', 'elle', 'cam', 'tia', 'ivy']);
  for (const name of ['bea', 'lee', 'mel', 'gus', 'pat']) {
    const uid = everyone[name];
    const said = [];
    for (const [fn, ...args] of [['search_everything', 'Race fee', 5], ['os_link_search', 'event', 'Race fee'], ['my_today'], ['my_inbox'], ['my_updates'], ['os_recently_deleted'], ['ev_team_dates', fee]]) said.push(JSON.stringify(await by(uid, fn, ...args).catch(() => null)));
    for (const table of ['pm_key_dates', 'ev_events', 'pm_calendar_events', 'ev_team_date_years']) said.push(JSON.stringify(await t.as(uid, () => all(`select * from ${table}`)).catch(() => null)));
    assert.doesNotMatch(said.join(), /Race fee/, name);
  }
  for (const uid of [bea, mel]) {
    assert.doesNotMatch(JSON.stringify([await t.look(uid, 'events_team_dates', {}), await t.look(uid, 'workbench_calendar', {}), (await t.tool(uid, 'search', { q: 'Race fee' })).data]), /treasurer|With the team card/i);
    await t.refused(/no team date/, uid, 'events_date_done', { id: fee });
  }
  // nobody writes past the functions
  await assert.rejects(t.as(ada, () => all(`update ev_team_dates set shown = true returning id`)), /permission denied/);
  for (const fn of ['evx_date_people', 'evx_late_dates']) await assert.rejects(by(ada, fn, null), /permission denied/, fn);
});

await test('shown to everyone: the whole team sees it, guests and alumni don\'t, and seeing is not changing', async () => {
  await save(ivy, { shown: true }, fee);
  assert.deepEqual(await who(sees), team);
  for (const uid of [mel, lee, bea]) {
    await assert.rejects(save(uid, { name: 'Mine now' }, fee), /Only whoever has this role/);
    await assert.rejects(by(uid, 'ev_team_date_done', fee, true), /Only whoever has this role/);
    await assert.rejects(by(uid, 'ev_delete_team_date', fee), /Only whoever has this role/);
  }
  assert.deepEqual(await told('Race fee'), ['ivy'], 'the reminder is still only theirs');
  await save(elle, { shown: false }, fee);
  for (const uid of [mel, lee]) for (const [fn, ...args] of [['ev_save_team_date', fee, { name: 'x' }], ['ev_team_date_done', fee, true], ['ev_delete_team_date', fee]]) await assert.rejects(by(uid, fn, ...args), /isn't there any more/, 'it isn\'t said that it exists');
});

await test('a role can\'t be given a date by someone without it, and nobody\'s change is written over', async () => {
  await assert.rejects(save(ivy, { role: 'safety' }, fee), /role you have/);
  const { seen } = (await by(ivy, 'ev_team_dates', fee)).dates[0];
  await save(elle, { how: 'Keep the receipt' }, fee);
  await assert.rejects(save(ivy, { how: 'Old words', seen }, fee), /Someone else changed/);
  assert.equal((await by(ivy, 'ev_team_dates', fee)).dates[0].how, 'Keep the receipt');
});

await test('the Inbox: from 14 days before, or as many as it says; done ends it for everyone with the role; undo brings it back', async () => {
  const ty = await t.person('Ty Second', ['member', 'inventory_manager']);
  await save(ivy, { day: await day(15) }, fee);
  assert.deepEqual(await told('Race fee'), []);
  await save(ivy, { remind_days: 20 }, fee);
  const [r] = await lines(ivy);
  assert.deepEqual([r.app, r.kind, r.title, r.due, r.href, r.date.how], ['events', 'team_date', 'Race fee', await day(15), `events/#/events/dates/${fee}`, 'Keep the receipt']);
  assert.equal((await lines(ty)).length, 1);
  await by(ty, 'ev_team_date_done', fee, true);
  await by(ivy, 'ev_team_date_done', fee, true);   // twice is fine
  assert.deepEqual([(await lines(ivy)).length, (await lines(ty)).length], [0, 0]);
  assert.equal((await by(elle, 'ev_team_dates', fee)).dates[0].done_by, 'Ty Second');
  await by(ivy, 'ev_team_date_done', fee, false);
  assert.equal((await lines(ivy)).length, 1);
  await by(ty, 'ev_team_date_done', fee, true);
  await save(ivy, { day: await day(12) }, fee);
  assert.equal((await row(fee)).done, false, 'a new day is a new time to do it');
  await roles(ty, ['member']);
});

await test('handed over, the dates go with the role; with nobody in it, the E-board (every position on it) and the Admins are asked', async () => {
  const nia = await t.person('Nia Next', ['member']);
  await by(ivy, 'hand_over_role_now', 'inventory_manager', null, nia);
  assert.deepEqual([(await lines(ivy)).length, (await lines(nia)).length, await sees(ivy)], [0, 1, false]);
  assert.deepEqual(await told('Race fee'), []);
  await roles(nia, ['member']);
  assert.deepEqual(await told('Race fee', /^team_date_nobody$/), ['ada', 'elle', 'cam', 'tia']);
  assert.equal((await lines(elle))[0].note, 'Events · Nobody is Inventory manager');
  await away(async () => assert.deepEqual(await told('Race fee'), ['ada']));
  await roles(ivy, ['member', 'inventory_manager']);
  assert.deepEqual(await told('Race fee'), ['ivy']);
  // a role that is deleted
  const key = await by(ada, 'create_role', 'Photo Lead');
  const photo = await save(elle, { name: 'Team photo', role: (await one(`select key from roles where label = 'Photo Lead'`)).key, day: await day(1) });
  await by(ada, 'delete_role', (await one(`select key from roles where label = 'Photo Lead'`)).key).catch(() => sql(`delete from roles where label = 'Photo Lead'`));
  assert.ok(key !== undefined);
  assert.deepEqual([(await row(photo)).role, await told('Team photo')], [null, ['ada', 'elle', 'cam', 'tia']]);
  assert.equal((await lines(ada)).find((r) => r.title === 'Team photo').note, 'Events · Nobody has this');
  await by(elle, 'ev_delete_team_date', photo);
});

// ---- late ------------------------------------------------------------------------------------------------------------------
/** As time passes: the day goes by without anybody changing anything. */
const passes = async (id, d) => sql('update ev_team_dates set day = os_today() + $2::int, late_told = null where id = $1', [id, d]);
const clear = () => sql('delete from notification_outbox');

await test('late: one message, to whoever has the role, from 9 in the morning, and never twice for the same day', async () => {
  await clear();
  await passes(fee, 0);
  await late();
  assert.deepEqual(await mails(), [], 'on the day itself it isn\'t late');
  await passes(fee, -1);
  await late('2030-01-01 08:30-05');
  assert.deepEqual(await mails(), []);
  await late();
  await late();
  await sql('select ev_run_scheduled(true)');
  const sent = await mails();
  assert.deepEqual(sent.map((m) => [m.recipient_id, m.channel]), [[ivy, 'email'], [ivy, 'teams']]);
  assert.match(sent[0].payload.details, /^"Race fee" was due \w{3}, \w{3} \d+\. Mark it done once it is\.$/);
  assert.equal((await lines(ivy))[0].due, await day(-1), 'and it stays in the Inbox');
});

await test('nobody hears of it when it was typed in late, is more than a week old, or is turned off', async () => {
  await clear();
  const old = await save(ivy, { name: 'Long over', role: 'inventory_manager', day: await day(-3) });
  await late();
  assert.deepEqual(await mails(), [], 'who types a day that is over knows it');
  await passes(old, -9);
  await late();
  assert.deepEqual(await mails(), []);
  await by(elle, 'ev_delete_team_date', old);
  await by(ivy, 'update_my_notification_events', { event_date_late: { email: false } });
  await passes(fee, -1);
  await late();
  assert.deepEqual((await mails()).map((m) => m.channel), ['teams']);
  await by(ivy, 'update_my_notification_events', {});
  await clear();
  await mailOn({ email: false });
  await passes(fee, -1);
  await late();
  assert.deepEqual(await mails(), [], 'the team turned it off');
  await mailOn({});
  await late();
  assert.deepEqual(await mails(), [], 'turned on again: nothing is sent for what went by');
  await passes(fee, -2);
  await late();
  assert.deepEqual((await mails()).map((m) => m.channel), ['email'], 'by email unless it is turned off; Teams once an Admin ticks it');
});

await test('nobody has the role: the message goes to the E-board and the Admins', async () => {
  await clear();
  await roles(ivy, ['member']);
  await passes(fee, -1);
  await late();
  const admins = (await all(`select user_id from profile_roles where role = 'admin'`)).map((r) => r.user_id);   // the made-up team has one of its own
  assert.deepEqual((await mails()).map((m) => m.recipient_id).sort(), [...admins, elle, cam, tia].sort());
  assert.match((await mails())[0].payload.details, /Nobody is Inventory manager right now/);
  await roles(ivy, ['member', 'inventory_manager']);
});

await test('right before it goes, each way to send looks again: done, moved, deleted, or handed over since', async () => {
  await sql(`update app_settings set value = value || '{"push": {"on": true}}' where key = 'notifications'`);
  await mailOn({ email: true, teams: true, push: true });
  await sql(`update profiles set notify_push = true where id = $1`, [ivy]);
  const device = (await sql(`select column_name as c from information_schema.columns where table_name = 'push_devices' and is_nullable = 'NO' and column_default is null`)).map((r) => r.c);
  const give = { user_id: ivy, endpoint: 'https://push.example.test/1', p256dh: 'x', auth: 'x', name: 'Laptop' };
  const cols = [...new Set([...device, 'user_id'])];
  await sql(`insert into push_devices (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map((c) => give[c] ?? 'x'));
  const queue = async () => { await clear(); await passes(fee, -1); await late(); await sql(`update notification_outbox set send_after = now() - interval '1 minute'`); assert.deepEqual((await mails()).map((m) => m.channel).sort(), ['email', 'push', 'teams']); };
  const out = async () => {
    const pushes = [];
    for (const m of (await mails()).filter((x) => x.channel === 'push')) pushes.push((await one('select push_why_not(o) as r from notification_outbox o where id = $1', [m.id])).r);
    return [(await sql(`select channel from claim_notifications(10) where event = 'event_date_late'`)).map((r) => r.channel).sort(), pushes];
  };
  await queue();
  assert.deepEqual(await out(), [['email', 'teams'], ['']], 'still true: it goes');
  for (const [what, change, back, why] of [
    ['done', () => by(ivy, 'ev_team_date_done', fee, true), () => by(ivy, 'ev_team_date_done', fee, false), 'It was marked done.'],
    ['moved', async () => save(ivy, { day: await day(5) }, fee), () => {}, 'The date was moved.'],
    ['handed over', () => roles(ivy, ['member']), () => roles(ivy, ['member', 'inventory_manager']), 'Somebody else has that role now.'],
  ]) {
    await queue();
    await change();
    assert.deepEqual(await out(), [[], [why]], what);
    assert.ok((await mails()).filter((m) => m.channel !== 'push').every((m) => m.status === 'cancelled' && m.error === `Not sent: ${why}`), what);
    await back();
  }
  await queue();
  const was = await one('select to_jsonb(d) as j from ev_team_dates d where id = $1', [fee]);
  await by(elle, 'ev_delete_team_date', fee);
  assert.deepEqual(await out(), [[], ['The date was deleted.']]);
  await sql('insert into ev_team_dates select * from jsonb_populate_record(null::ev_team_dates, $1)', [was.j]);
  await sql('delete from push_devices');
});

// ---- a new season ------------------------------------------------------------------------------------------------------------
await test('a new season: what is done or over goes on by a year and is checked by the E-board; what is still to come stays', async () => {
  await clear();
  const season = (await one(`select value ->> 'season' as s from app_settings where key = 'general'`)).s;
  const next = `${Number(season.slice(0, 4)) + 1}-${Number(season.slice(0, 4)) + 2}`;
  await save(ivy, { day: await day(-40) }, fee);
  await by(ivy, 'ev_team_date_done', fee, true);
  const made = {};
  for (const [name, d, more] of [['Over', -5, {}], ['To come', 20, {}], ['Done early', 30, {}], ['Once', -5, { yearly: false }], ['No day', null, {}]]) made[name] = await save(elle, { name, role: 'eboard', day: d === null ? null : await day(d), ...more });
  for (const n of ['Done early', 'No day', 'Once']) await by(elle, 'ev_team_date_done', made[n], true);
  const before = await all('select id, day::text, done_at, done_by, to_check, late_told from ev_team_dates order by id');
  const year = async (d) => (await one(`select (os_today() + $1::int + interval '1 year')::date::text as d`, [d])).d;
  await sql(`insert into season_changes (from_season, to_season, started_by_name) values ($1, $2, 'Ada')`, [season, next]);
  await sql(`update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [next]);
  const now = async (id) => { const r = await row(id); return [r.day, r.done, r.to_check]; };
  assert.deepEqual(await now(fee), [await year(-40), false, true]);
  assert.deepEqual(await now(made.Over), [await year(-5), false, true]);
  assert.deepEqual(await now(made['Done early']), [await year(30), false, true]);
  assert.deepEqual(await now(made['To come']), [await day(20), false, false]);
  assert.deepEqual(await now(made.Once), [await day(-5), true, false]);
  assert.deepEqual(await now(made['No day']), [null, false, false]);
  assert.deepEqual(await told(`Check 3 team dates for ${next}`), ['elle', 'cam', 'tia'], 'the E-board');
  const { before: years } = (await by(ivy, 'ev_team_dates', fee)).dates[0];
  assert.deepEqual(years, [{ day: await day(-40), done_on: await day(0), by: 'Ivy Inventory' }]);
  assert.equal((await by(elle, 'ev_team_dates', made.Over)).dates[0].before[0].done_on, null, 'never marked done, and it says so');
  await late();
  assert.deepEqual(await mails(), [], 'starting a season sends nothing');
  // "That's right", and another day
  await save(elle, { day: await year(-40) }, fee);
  await save(elle, { day: await year(-3) }, made.Over);
  assert.deepEqual(await told(`Check 1 team date for ${next}`), ['elle', 'cam', 'tia']);
  await away(async () => assert.deepEqual(await told(`Check 1 team date for ${next}`), ['ada'], 'without an E-board, whoever may'));
  // taken back
  await sql(`update season_changes set undone_at = now() where to_season = $1`, [next]);
  await sql(`update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [season]);
  assert.deepEqual(await all('select id, day::text, done_at, done_by, to_check, late_told from ev_team_dates order by id'), before, 'as it was');
  assert.equal((await one('select count(*)::int as n from ev_team_date_years')).n, 0);
  for (const id of Object.values(made)) await by(elle, 'ev_delete_team_date', id);
});

await test('a year on is the same day and month, whatever the year, the clock or the time zone of the connection', async () => {
  await clear();
  const real = (await one(`select pg_get_functiondef('public.os_today()'::regprocedure) as def`)).def;
  const names = { mar: '03-01', feb: '02-29', dec: '12-31', jan: '01-01', spring: '03-14', autumn: '11-07' };   // the clock changes on the last two in 2027
  const has29 = (y) => new Date(Date.UTC(y, 1, 29)).getUTCMonth() === 1;
  const on = (md, y) => `${y}-${md === '02-29' && !has29(y) ? '02-28' : md}`;
  let n = 0;
  try {
    for (const zone of ['UTC', 'America/New_York', 'Pacific/Auckland']) for (const from of [2026, 2027, 2028, 2031]) for (const gap of [0, 1, 3]) {
      await sql(`select set_config('timezone', $1, false)`, [zone]);
      // today is the first of January after them, or one or three years later
      await sql(`create or replace function public.os_today() returns date language sql stable set search_path = public, pg_temp as $f$ select date '${from + gap}-12-31' + 1 $f$`);
      await sql('delete from ev_team_dates');
      for (const [name, md] of Object.entries(names)) await sql(`insert into ev_team_dates (name, kind, role, day) values ($1, 'deadline', 'eboard', $2::date)`, [name, on(md, from)]);
      await sql(`insert into season_changes (from_season, to_season, started_by_name) values ('2026-2027', '2027-2028', 'Ada')`);
      const got = Object.fromEntries((await all(`select name, day::text, rolled ->> 'day' as last from ev_team_dates`)).map((r) => [r.name, r]));
      for (const [name, md] of Object.entries(names)) {
        // moved from 29 to 28 February when it began in a year without one: it stays on the 28th
        const start = on(md, from), next = on(start.slice(5), from + gap + 1);
        assert.deepEqual([got[name].day, got[name].last], [next, start], `${start}, ${gap + 1} years on, ${zone}`);
        n++;
      }
    }
    assert.equal(n, 216);
  } finally {
    await sql(real);
    await sql(`select set_config('timezone', 'UTC', false)`);
    await sql('delete from ev_team_dates');
  }
});

await test('the first list comes in one go, or not at all', async () => {
  const n = async () => (await one('select count(*)::int as n from ev_team_dates')).n;
  const had = await n();
  await assert.rejects(by(elle, 'ev_start_team_dates', JSON.stringify([{ name: 'Elections', role: 'eboard' }, { name: 'Bad', role: 'member' }])), /needs a role/);
  assert.equal(await n(), had);
  assert.equal(await by(elle, 'ev_start_team_dates', JSON.stringify([{ name: 'Elections', role: 'eboard', day: await day(90) }, { name: 'Team photo', role: 'coordinator' }])), 2);
  await assert.rejects(by(mel, 'ev_start_team_dates', JSON.stringify([{ name: 'Elections', role: 'eboard' }])), /role you have/);
});

await done();
