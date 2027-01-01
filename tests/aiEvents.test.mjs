/**
 * Events through a person's AI: who may see and do what, what is only prepared, and that sums made in the database say what the pages say.
 *
 *   node tests/aiEvents.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { peopleStats, eventsTable, groupStats, byMonth } from '../orders/js/events/stats.js';
import { bestTimes, weeklyTimes } from '../orders/js/events/slots.js';
import { suggest } from '../orders/js/events/shifts.js';
import { EVENT_PICTURES } from '../orders/js/events/pictures.js';

const t = await aiTeam();
const { db, one, all } = t;
const { test, done } = tests('Events, through an AI');
await db.exec(`insert into org_divisions (name, sort) values ('Zeta', 91), ('Yota', 92); insert into org_subsystems (division_id, name) select id, name || ' ' || x from org_divisions, unnest('{One,Two}'::text[]) x where name in ('Zeta', 'Yota')`);
const places = await all(`select s.id as sub, s.name, s.division_id as div, d.name as division from org_subsystems s join org_divisions d on d.id = s.division_id where d.name in ('Zeta', 'Yota') order by d.sort, s.sort, s.name`);
const [p1, p2] = [places[0], places.find((p) => p.div !== places[0].div)];
const lee = await t.person('Lee Lead', ['subsystem_lead', 'member'], { places: [p1] });
const mel = await t.person('Mel Member', ['member'], { places: [p1] });
const max = await t.person('Max Member', ['member'], { places: [p2] });
const zoe = await t.person('Zoe Member', ['member'], { places: [p1] });
const out = await t.person('Ola Outside', ['member']);
await db.query(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
const mails = async () => Number((await one('select count(*) from notification_outbox')).count);
const local = (days, time) => new Date(Date.now() + days * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) + (time ? ` ${time}` : '');
const people = ['Mel Member', 'Max Member', 'Zoe Member'];

let id;
await test('an event is made and changed as the person, without telling anyone; the version keeps others\' changes', async () => {
  await t.refused(/Create events/, mel, 'events_save', { title: 'Workday', start: local(3, '18:00'), invite: { people } });
  await t.refused(/who is invited/, lee, 'events_save', { title: 'Workday', start: local(3, '18:00') });
  await t.refused(/end is before the start/, lee, 'events_save', { title: 'Workday', start: local(3, '18:00'), end: local(3, '17:00'), invite: { people } });
  await t.refused(/like 2027-03-31 18:00/, lee, 'events_save', { title: 'Workday', start: 'tomorrow', invite: { people } });
  const before = await mails();
  id = (await t.does(lee, 'events_save', { title: 'Workday', start: local(3, '18:00'), end: local(3, '20:00'), place: 'Shop', invite: { people }, questions: [{ question: 'Your size?', answer: 'choice', choices: ['S', 'M'] }] })).id;
  const mine = await t.look(lee, 'events_open', { event: 'Workday' });
  assert.deepEqual([mine.id, mine.place, mine.sign_in_questions[0].answer, mine.answers.invited], [id, 'Shop', 'choice', 3]);
  await t.refused(/send the "version"/, lee, 'events_save', { event: id, place: 'Garage' });
  const r = await t.does(lee, 'events_save', { event: id, place: 'Garage', start: local(4, '18:00'), version: mine.version });
  assert.equal(r.was.Place, 'Shop');
  assert.match(r.done, /Nobody was told that it moved/);
  const e = await one('select starts_at, ends_at, location from ev_events where id = $1', [id]);
  assert.equal(new Date(e.ends_at) - new Date(e.starts_at), 2 * 36e5, 'the end moves along, as on the form');
  await t.refused(/changed since you read it/, lee, 'events_save', { event: id, place: 'Shop', version: mine.version });
  await t.refused(/host, its co-hosts or an Admin/, mel, 'events_save', { event: id, place: 'Mine', version: (await t.look(lee, 'events_open', { event: id })).version });
  assert.equal(await mails(), before);
});

await test('who else is going: the names the page shows somebody invited, never a reason or a maybe, and nothing to others', async () => {
  await t.by(max, 'ev_rsvp', id, 'yes', 'Bringing the drill');
  await t.by(zoe, 'ev_rsvp', id, 'maybe', 'Exam');
  const seen = await t.look(mel, 'events_open', { event: id });
  assert.deepEqual(seen.others_going, ['Max Member']);
  assert.doesNotMatch(JSON.stringify(seen), /Exam|drill|version/);
  await t.refused(/no event/, out, 'events_open', { event: id });
  assert.deepEqual(await t.by(out, 'ai_going', id), [], 'called directly by somebody not invited');
  await t.refused(/Only the event's hosts/, mel, 'events_attendance', { event: id });
  const all3 = await t.look(lee, 'events_attendance', { event: id });
  assert.equal(all3.people.find((x) => x.person === 'Zoe Member').reason, 'Exam');
  assert.deepEqual((await t.look(lee, 'events_attendance', { event: id, show: 'no_answer' })).people.map((x) => x.person), ['Mel Member']);
  assert.equal((await t.look(mel, 'events_find', {})).total, 1);
  assert.equal((await t.look(out, 'events_find', {})).total, 0);
});

await test('emails, cancelling, reminders, weekly events, links and deleting only happen on the person\'s yes', async () => {
  await t.refused(/nobody would be told/, lee, 'events_save_and_tell', { event: id, notes: 'x' });
  const before = await mails();
  await t.does(lee, 'events_save_and_tell', { event: id, start: local(5, '17:00') });
  assert.equal(await mails(), before);
  const [w] = await t.waiting(lee);
  assert.deepEqual(w.facts.items.map((x) => x.replace(' (it moved)', '')).sort(), ['Max Member', 'Mel Member', 'Zoe Member']);
  assert.match(w.facts.rows.find((x) => x[0] === 'Starts')[2], /17:00/, 'now, and after');
  await t.confirm(lee);
  assert.ok(await mails() > before);
  await t.does(lee, 'events_remind', { event: 'Workday' });
  assert.deepEqual((await t.waiting(lee))[0].facts.items, ['Mel Member']);
  await t.by(mel, 'ev_rsvp', id, 'yes', '');
  await assert.rejects(t.confirm(lee), /changed after your AI asked/, 'somebody answered meanwhile');
  await t.by(lee, 'ai_request_decide', (await t.waiting(lee))[0].id, false);
  await t.refused(/host/, mel, 'events_cancel', { event: id });
  await t.does(lee, 'events_cancel', { event: id, reason: 'Rain' });
  assert.equal((await one('select cancelled_at from ev_events where id = $1', [id])).cancelled_at, null);
  await t.confirm(lee);
  assert.equal((await one('select cancel_note from ev_events where id = $1', [id])).cancel_note, 'Rain');
  await t.does(lee, 'events_cancel', { event: id, bring_back: true });
  await t.confirm(lee);
  await t.refused(/no invite link/, lee, 'events_link', { id, action: 'off' });
  await t.does(lee, 'events_link', { id });
  await t.confirm(lee);
  await t.refused(/on already/, lee, 'events_link', { id });
  assert.equal((await one('select invite from ev_events where id = $1', [id])).invite.link, true);
  const { token } = await one('select token from ev_links where event_id = $1', [id]);
  assert.doesNotMatch(JSON.stringify(await t.look(lee, 'events_open', { event: id })), new RegExp(token));
  assert.match((await t.does(out, 'events_join', { link: `https://one.ufsolargators.org/events/#/events/join/${token}` })).done, /Joined/);
  await t.refused(/is in the past/, lee, 'events_repeat', { title: 'Weekly', start: local(-2, '18:00'), invite: { people }, until: local(24) });
  await t.does(lee, 'events_repeat', { title: 'Weekly', start: local(2, '18:00'), end: local(2, '19:00'), invite: { people }, until: local(24), skip: [local(9)] });
  assert.equal((await t.waiting(lee))[0].facts.items.length, 3);
  await t.confirm(lee);
  assert.equal((await all(`select 1 from ev_events where title = 'Weekly'`)).length, 3);
  const [first] = await all(`select id from ev_events where title = 'Weekly' order by starts_at`);
  await t.refused(/More than one event/, lee, 'events_delete', { kind: 'event', id: 'Weekly' });
  await t.does(lee, 'events_delete', { kind: 'event', id: first.id });
  await t.confirm(lee);
  assert.equal((await all(`select 1 from ev_events where title = 'Weekly'`)).length, 2);
});

await test('weekly dates are the page\'s own, also around the clock change', async () => {
  for (const [s, n, until] of [['2027-02-24T23:30:00Z', '2027-02-25T01:00:00Z', '2027-04-20'], ['2026-10-18T05:30:00Z', '2026-10-18T06:30:00Z', '2026-12-01'], ['2027-02-21T07:30:00Z', null, '2027-04-01'], ['2027-01-01T23:00:00Z', null, '2028-06-01']]) {
    const mine = (await one('select aix_ev_weekly($1, $2, $3) as r', [s, n, until])).r.map((x) => [x.day, +new Date(x.starts_at), x.ends_at ? +new Date(x.ends_at) : 0]);
    assert.deepEqual(mine, weeklyTimes({ starts_at: s, ends_at: n || '' }, until).map((x) => [x.day, +new Date(x.starts_at), x.ends_at ? +new Date(x.ends_at) : 0]));
  }
});

await test('at the event: hosts mark people, others can\'t; the lesson never overwrites somebody\'s words', async () => {
  await t.refused(/host/, mel, 'events_check_in', { event: id, action: 'came', people: ['me'] });
  await t.refused(/more than two hours/, lee, 'events_check_in', { event: id, action: 'open' });
  assert.match((await t.does(lee, 'events_check_in', { event: id, action: 'came', people: ['Mel Member', 'Max Member'] })).done, /Mel Member, Max Member/);
  assert.match(JSON.stringify(await t.does(lee, 'events_check_in', { event: id, action: 'came_late', people: ['Mel Member', 'Zoe Member'] })), /not_changed.*Mel Member/);
  await t.does(lee, 'events_check_in', { event: id, action: 'undo', people: ['Mel Member'] });
  await t.does(lee, 'events_excuse_rest', { event: id, reason: 'Storm' });
  assert.deepEqual((await t.waiting(lee))[0].facts.items, ['Mel Member', 'Ola Outside']);
  await t.confirm(lee);
  await db.query(`update ev_events set starts_at = now() - interval '5 hours', ends_at = now() - interval '3 hours' where id = $1`, [id]);
  await t.refused(/host/, mel, 'events_next_time', { event: id, text: 'x' });
  await t.does(lee, 'events_next_time', { event: id, text: 'More drills' });
  await t.refused(/written there already: "More drills"/, lee, 'events_next_time', { event: id, text: 'Less' });
  await t.does(lee, 'events_next_time', { event: id, text: 'More drills and tape', was: 'More drills' });
  assert.equal((await t.look(mel, 'events_find', { past: true })).events[0].do_differently, 'More drills and tape');
  assert.match(JSON.stringify(await t.look(lee, 'events_log', { id })), /lesson/);
  await t.refused(/no log/, mel, 'events_log', { id });
});

await test('attendance rates are the page\'s own sums, and somebody without the right gets only their own', async () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const cats = [(await one(`insert into ev_categories (name) values ('Zz') returning id`)).id, null];
  const everyone = [lee, mel, max, zoe, out];
  for (let i = 0; i < 40; i++) {
    const e = (await one(`insert into ev_events (title, starts_at, ends_at, invite, category_id, cancelled_at, host_id) values ($1, now() - $2 * interval '1 hour', case when $3 then now() - $2 * interval '1 hour' + interval '2 hours' end, '{"all": true}', $4, case when $5 then now() end, $6) returning id`,
      [`E${i}`, 1 + rnd(4000), rnd(3) > 0, cats[rnd(2)], rnd(9) === 0, lee])).id;
    for (const u of everyone) {
      const invited = rnd(5) > 0;
      if (invited) await db.query('insert into ev_invitees (event_id, user_id, excused) values ($1, $2, $3)', [e, u, rnd(8) === 0]);
      if (rnd(3) > 0) await db.query('insert into ev_rsvps (event_id, user_id, answer) values ($1, $2, $3)', [e, u, ['yes', 'maybe', 'no'][rnd(3)]]);
      if (rnd(2)) await db.query(`insert into ev_attendance (event_id, user_id, how, late, walk_in) values ($1, $2, 'host', $3, $4)`, [e, u, rnd(4) === 0, !invited]);
    }
  }
  const rows = async (x) => JSON.parse(JSON.stringify(await all(`select * from ${x}`)));
  const roles = await all('select user_id, role from profile_roles');
  const data = { events: await rows('ev_events'), invitees: await rows('ev_invitees'), rsvps: await rows('ev_rsvps'), attendance: await rows('ev_attendance'), org: await rows('person_org'), divisions: await rows('org_divisions'), subsystems: await rows('org_subsystems'),
    people: (await rows('profiles')).map((p) => ({ ...p, roles: roles.filter((r) => r.user_id === p.id).map((r) => r.role) })) };
  const pct = (r) => (r === null || r === undefined ? null : Math.round(r * 100));
  for (const [f, g] of [[{}, {}], [{ category: 'Zz' }, { categories: [cats[0]] }], [{ from: local(-60), to: local(-10) }, { from: local(-60), to: local(-10) }], [{ division: p1.division }, { division: p1.div }]]) {
    const mine = (await t.look(lee, 'events_rates', { by: 'person', limit: 50, ...f })).rates;
    const page = peopleStats(data, g);
    assert.equal(mine.length, page.length);
    for (const p of page) {
      const m = mine.find((x) => x.person === p.person.full_name);
      assert.deepEqual([m.rate, m.invited, m.came, m.late, m.walk_ins, m.excused, m.missed], [pct(p.rate), p.invited, p.came, p.late, p.walkIns, p.excused, p.missed], p.person.full_name);
    }
    if (f.division) continue;
    const ev = (await t.look(lee, 'events_rates', { by: 'event', limit: 50, ...f })).rates;
    const table = eventsTable(data, g);
    assert.equal(ev.length, table.length);
    for (const e of table) { const m = ev.find((x) => x.id === e.event.id); assert.deepEqual([m.invited, m.going, m.came, m.late, m.excused, m.missed, m.rate], [e.invited, e.yes, e.came, e.late, e.excused, e.missed, pct(e.turnout)]); }
    for (const by of ['division', 'subsystem']) {
      const m = (await t.look(lee, 'events_rates', { by, limit: 50, ...f })).rates;
      assert.deepEqual(m.map((x) => [x.group, x.people, x.rate ?? null]).sort(), groupStats(data, g, by).map((x) => [x.name, x.people, pct(x.avgRate)]).sort());
    }
  }
  const months = byMonth(data, {}).flatMap((m) => [...m.rates].map(([d, r]) => `${m.month} ${data.divisions.find((x) => x.id === d).name} ${pct(r)}`)).sort();
  const got = (await t.look(lee, 'events_rates', { by: 'month', limit: 50 })).rates.map((x) => `${x.month} ${x.group} ${x.rate}`).sort();
  assert.deepEqual(got, months);
  const own = await t.look(mel, 'events_rates', { by: 'division' });
  assert.deepEqual([own.total, own.rates[0].person], [1, 'Mel Member']);
  await t.refused(/only see their own/, mel, 'events_rates', { person: 'Max Member' });
});

await test('find a time: hours in words, whole steps only, and the page\'s own best times', async () => {
  const days = [local(8), local(9)];
  await t.refused(/whole number of 30-minute steps/, lee, 'events_save_poll', { title: 'Review', days, from: '16:10', to: '20:00', ask: { people } });
  await t.refused(/At most 31|too many/, lee, 'events_save_poll', { title: 'Review', days: Array.from({ length: 32 }, (_, i) => local(i + 1)), ask: { people } });
  const poll = (await t.does(lee, 'events_save_poll', { title: 'Review', days, from: '16:00', to: '20:00', ask: { people }, must_come: ['Max Member'] })).id;
  await t.refused(/isn't in this poll/, mel, 'events_answer_poll', { poll, times: [{ day: local(20), from: '16:00', to: '17:00' }] });
  await t.does(mel, 'events_answer_poll', { poll: 'Review', times: [{ day: days[0], from: '16:00', to: '18:00' }, { day: days[1], from: '17:15', to: '19:00', maybe: true }] });
  assert.equal((await one('select marks from ev_availability where user_id = $1', [mel])).marks[days[1]], '00022200', 'a step counts when all of it was said');
  await t.does(max, 'events_answer_poll', { poll, times: [{ day: days[0], from: '17:00', to: '19:30' }], note: 'After class' });
  const again = await t.does(mel, 'events_answer_poll', { poll, times: [{ day: days[0], from: '16:30', to: '19:00' }] });
  assert.deepEqual(again.was.times[0], { day: days[0], free: ['16:00-18:00'] });
  await t.refused(/no poll/, out, 'events_polls', { poll });
  const seen = await t.look(mel, 'events_polls', { poll });
  assert.doesNotMatch(JSON.stringify(seen), /Max|After class|version|waiting_for/, 'names only when the poll shows them');
  assert.equal(seen.best_times[0].free, 2);
  const host = await t.look(lee, 'events_polls', { poll });
  assert.deepEqual([host.waiting_for, host.best_times[0].from, host.best_times[0].who_is_free.length], [['Zoe Member'], '17:00', 2]);
  const p = JSON.parse(JSON.stringify(await one('select * from ev_polls where id = $1', [poll])));
  p.dates = days;
  let seed = 3;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 25; i++) {
    const rows = [mel, max, zoe, out].slice(0, 1 + rnd(4)).map((user_id) => ({ user_id, marks: Object.fromEntries(days.map((d) => [d, Array.from({ length: 8 }, () => '0112'[rnd(4)]).join('')])) }));
    const required = [[], [max], [zoe, out]][rnd(3)];
    p.length_min = [30, 45, 60, 90][rnd(4)];
    await db.query('update ev_polls set length_min = $1 where id = $2', [p.length_min, poll]);
    const mine = (await one('select aix_ev_best(p, $1, $2) as r from ev_polls p where id = $3', [JSON.stringify(rows), required, poll])).r;
    assert.deepEqual(mine.map((x) => [x.date, x.start, x.yes, x.maybe, x.missing.length]), bestTimes(p, rows, { required }).map((x) => [x.date, x.start, x.yes.length, x.maybe.length, x.missing.length]), `try ${i}`);
  }
  await db.query('update ev_polls set length_min = 60 where id = $1', [poll]);
  await t.does(lee, 'events_email_poll', { poll, ask: { people: [...people, 'Ola Outside'] } });
  assert.deepEqual((await t.waiting(lee))[0].facts.items, ['Ola Outside']);
  await t.confirm(lee);
  await t.refused(/Create events/, mel, 'events_pick_time', { poll, start: `${days[0]} 17:00` });
  await t.does(lee, 'events_pick_time', { poll, start: `${days[0]} 17:00` });
  await t.confirm(lee);
  assert.equal((await all(`select 1 from ev_events where title = 'Review'`)).length, 1);
  await t.refused(/closed/, zoe, 'events_answer_poll', { poll, times: [] });
});

let sch;
await test('shifts: a draft, signing up, swapping, and telling people only on a yes', async () => {
  await t.refused(/Create events/, mel, 'events_save_schedule', { title: 'Car wash', ask: { everyone: true } });
  sch = (await t.does(lee, 'events_save_schedule', { title: 'Car wash', ask: { people }, how: 'sign_up' })).id;
  const s1 = (await t.does(lee, 'events_save_shift', { schedule: 'Car wash', start: local(6, '10:00'), end: local(6, '12:00'), roles: [{ role: 'Washer', at_least: 1, most: 1 }] })).id;
  assert.match((await t.does(lee, 'events_save_shift', { schedule: sch, start: local(7, '10:00'), end: local(7, '14:00'), repeat: { every: 'daily', until: local(8), split_minutes: 120 } })).done, /Added 4 shifts/);
  assert.equal((await t.look(mel, 'events_shifts', { })).total, 0, 'a draft is the organizers\'');
  await t.refused(/no shift schedule/, mel, 'events_publish', { schedule: sch, what: 'publish' });
  await t.does(lee, 'events_publish', { schedule: sch, what: 'publish', email: true });
  assert.equal((await t.look(mel, 'events_shifts', { })).total, 0);
  await t.confirm(lee);
  assert.equal((await t.look(mel, 'events_shifts', { open_only: true })).total, 5);
  await t.does(mel, 'events_shift_answer', { shift: s1, action: 'sign_up' });
  assert.match((await t.does(max, 'events_shift_answer', { shift: s1, action: 'sign_up' })).done, /waitlist/);
  await t.does(max, 'events_shift_answer', { shift: s1, action: 'cancel' });
  await t.does(mel, 'events_shift_answer', { shift: s1, action: 'offer', person: 'Max Member' });
  await t.refused(/Nobody offers/, zoe, 'events_shift_answer', { shift: s1, action: 'take' });
  await t.does(max, 'events_shift_answer', { shift: s1, action: 'take' });
  assert.deepEqual((await t.look(max, 'events_shifts', { mine: true })).shifts[0].roles[0].on_it, ['Max Member']);
  await t.refused(/isn't on that shift/, mel, 'events_shift_answer', { shift: s1, action: 'cancel' });
  await t.refused(/Use events_change_shift/, lee, 'events_save_shift', { shift: s1, start: local(6, '11:00') });
  await t.does(lee, 'events_change_shift', { shift: s1, action: 'move', start: local(6, '11:00') });
  assert.deepEqual((await t.waiting(lee))[0].facts.items, ['Max Member']);
  await t.confirm(lee);
  await t.does(max, 'events_shift_answer', { shift: s1, action: 'confirm' });
  await t.does(lee, 'events_assign', { shift: s1, person: 'Max Member', action: 'take_off' });
  await t.does(lee, 'events_assign', { shift: s1, person: 'Zoe Member', action: 'put' });
  await t.refused(/Only/, mel, 'events_assign', { shift: s1, person: 'me', action: 'put' });
  const copy = await t.does(lee, 'events_copy_schedule', { schedule: sch, first_day: local(20), title: 'Car wash 2' });
  assert.match(copy.done, /draft/);
  await t.does(lee, 'events_delete', { kind: 'schedule', id: copy.id });
  await t.confirm(lee);
});

await test('suggested shifts: the page\'s own choice, only for the organizers', async () => {
  await t.refused(/Ask which shifts/, lee, 'events_suggest_shifts', { schedule: sch });
  const poll = await t.by(lee, 'ev_save_poll', null, JSON.stringify({ title: 'Car wash', grid: 'shifts', schedule_id: sch }));
  const shifts = JSON.parse(JSON.stringify(await all(`select * from ev_events where schedule_id = $1 order by starts_at`, [sch])));
  await t.does(mel, 'events_answer_poll', { poll: poll.id, times: shifts.map((s) => ({ shift: s.id, maybe: true })) });
  await db.query('update ev_schedules set per_member_max = 3, per_member_min = 2 where id = $1', [sch]);
  let seed = 11;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const org = JSON.parse(JSON.stringify(await all('select * from person_org')));
  for (let i = 0; i < 15; i++) {
    for (const u of [mel, max, zoe]) await db.query(`insert into ev_availability (poll_id, user_id, marks) values ($1, $2, $3) on conflict (poll_id, user_id) do update set marks = excluded.marks`, [poll.id, u, JSON.stringify(Object.fromEntries(shifts.map((s) => [s.id, '0112'[rnd(4)]])))]);
    await db.query(`update ev_shift_roles r set min_people = 1 + (abs(hashtext(r.id::text || $2)) % 2), max_people = null, eligible = case when abs(hashtext(r.id::text || $2)) % 5 = 0 then $3::jsonb end from ev_events e where e.id = r.event_id and e.schedule_id = $1`, [sch, String(i), JSON.stringify({ divisions: [p1.div] })]);
    const rows = async (q) => JSON.parse(JSON.stringify(await all(q, [sch])));
    const s = await one('select * from ev_schedules where id = $1', [sch]);
    const page = suggest({ shifts, roles: await rows('select r.* from ev_shift_roles r join ev_events e on e.id = r.event_id where e.schedule_id = $1 order by r.id'), commitments: await rows('select * from ev_commitments where schedule_id = $1'), people: [mel, max, zoe],
      availability: Object.fromEntries((await all('select user_id, marks from ev_availability where poll_id = $1', [poll.id])).map((x) => [x.user_id, x.marks])), team: { people: [], org }, schedule: s });
    const mine = (await one('select aix_ev_suggest($1) as r', [sch])).r;
    const flat = (x) => x.map((r) => `${r.role_id} ${r.user_id || r.short}`).sort();
    assert.deepEqual(flat(mine.rows), flat(page.rows), `try ${i}`);
    assert.deepEqual(flat(mine.unfilled), flat(page.unfilled));
  }
  await t.refused(/organizers/, mel, 'events_suggest_shifts', { schedule: sch });
  assert.match((await t.does(lee, 'events_suggest_shifts', { schedule: sch })).done, /suggestions added/);
  const seen = await t.look(mel, 'events_shifts', { schedule: sch });
  assert.doesNotMatch(JSON.stringify(seen), /suggested/);
  await t.does(lee, 'events_publish', { schedule: sch, what: 'suggestions' });
  await t.confirm(lee);
  assert.equal((await all(`select 1 from ev_commitments where schedule_id = $1 and status = 'proposed'`, [sch])).length, 0);
});

await test('categories, lists and question sets are saved by who makes events', async () => {
  await t.refused(/can't do that/, mel, 'events_save_setup', { kind: 'category', name: 'Socials' });
  await t.does(lee, 'events_save_setup', { kind: 'category', name: 'Socials', color: 'pink' });
  await t.refused(/one of/, lee, 'events_save_setup', { kind: 'category', name: 'Socials', color: 'red' });
  await t.does(lee, 'events_save_setup', { kind: 'category', name: 'Socials', picture: 'gift' });
  await t.refused(/one of/, lee, 'events_save_setup', { kind: 'category', name: 'Socials', picture: 'skull' });
  const offered = (await one("select takes #> '{props,picture,enum}' e from ai_abilities where name = 'events_save_setup'")).e;
  assert.deepEqual(offered, ['auto', ...EVENT_PICTURES.map(([k]) => k)], 'an AI can choose what the page offers');
  await t.does(lee, 'events_save_setup', { kind: 'people_list', name: 'Drivers', people: ['Mel Member'] });
  const again = await t.does(lee, 'events_save_setup', { kind: 'people_list', name: 'Drivers', people: ['Mel Member', 'Max Member'] });
  assert.deepEqual(again.was.people, ['Mel Member']);
  await t.does(lee, 'events_save_setup', { kind: 'question_set', name: 'Sizes', questions: [{ question: 'Size?', answer: 'text' }] });
  const seen = await t.look(mel, 'events_setup');
  assert.equal(seen.categories.find((c) => c.name === 'Socials').color, 'pink');
  assert.equal(seen.categories.find((c) => c.name === 'Socials').picture, 'gift');
  const back = await t.does(lee, 'events_save_setup', { kind: 'category', name: 'Socials', picture: 'auto' });
  assert.equal(back.was.picture, 'gift');
  assert.equal((await one("select icon from ev_categories where name = 'Socials'")).icon, '');
  assert.deepEqual(seen.question_sets, [], 'as on the page: only for who makes events');
});
await test('a reminder that would go out right away needs a yes', async () => {
  const soon = new Date(Date.now() + 30 * 6e4).toLocaleString('sv-SE', { timeZone: 'America/New_York' }).slice(0, 16);
  const before = await mails();
  await t.refused(/within the hour.*events_save_and_tell/, lee, 'events_save', { title: 'Now', start: soon, invite: { people }, remind_hour_before: true });
  const now = (await t.does(lee, 'events_save', { title: 'Now', start: soon, invite: { people } })).id;
  const version = async (e) => (await t.look(lee, 'events_open', { event: e })).version;
  await t.refused(/within the hour/, lee, 'events_save', { event: now, version: await version(now), remind_hour_before: true });
  await t.does(lee, 'events_save', { event: now, version: await version(now), place: 'Shop' });
  const later = (await t.does(lee, 'events_save', { title: 'Later', start: local(3, '10:00'), invite: { people }, remind_hour_before: true })).id;
  await t.refused(/within the hour/, lee, 'events_save', { event: later, version: await version(later), start: soon });
  await db.query('select evx_remind_hour()');
  assert.equal(await mails(), before, 'nobody got an email without a yes');
  await t.does(lee, 'events_save_and_tell', { event: now, remind_hour_before: true });
  assert.match((await t.waiting(lee))[0].facts.warning, /reminder by email in the next minutes/);
  await t.confirm(lee);
  await db.query('select evx_remind_hour()');
  assert.ok(await mails() > before);
  await t.does(lee, 'events_repeat', { title: 'Weekly soon', start: soon, invite: { people }, until: local(10), remind_hour_before: true });
  assert.match((await t.waiting(lee))[0].facts.warning, /reminder by email/);
  await t.by(lee, 'ai_request_decide', (await t.waiting(lee))[0].id, false);
});

await test('every field somebody says yes to is on the page', async () => {
  const no = async () => t.by(lee, 'ai_request_decide', (await t.waiting(lee))[0].id, false);
  const ev = async (title, days = 9) => (await t.does(lee, 'events_save', { title, start: local(days, '18:00'), invite: { people } })).id;
  const [a, b] = [await ev('Alpha'), await ev('Beta')];
  const role = (await one("select label from roles where key = 'treasurer'")).label;
  const all1 = { title: 'Big one', start: local(9, '18:00'), end: local(9, '20:00'), place: 'Shop', notes: 'Bring gloves', category: 'Socials', invite: { everyone: false, people, divisions: [p2.division], subsystems: [p1.name], positions: [role] }, host: 'Mel Member', cohosts: ['Max Member'],
    ask_coming: true, walk_ins: true, remind_hour_before: true, late_after_minutes: 10, teams_link: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc1%40thread.v2/0?context=%7b%7d', questions: [{ question: 'Size?', answer: 'choice', needed: true, choices: ['S', 'M'] }], note: 'Because' };
  await t.does(lee, 'events_save_setup', { kind: 'category', name: 'Talks', color: 'teal' });
  const others = { category: 'Talks', 'invite.divisions.0': p1.division, 'invite.subsystems.0': p2.name, 'invite.positions.0': 'Chief Engineer', 'invite.people.0': 'Ola Outside', teams_link: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc2%40thread.v2/0?context=%7b%7d' };
  await t.does(lee, 'events_save_and_tell', all1, { other: others });
  await no();
  await t.does(lee, 'events_save_and_tell', { event: a, start: local(10, '18:00') }, { other: { event: b } });
  await no();
  const { remind_hour_before, ...rest } = all1;
  await t.does(lee, 'events_repeat', { ...rest, remind_hour_before, until: local(24), skip: [local(16)], email: true }, { other: { ...others, 'skip.0': local(23) } });
  await no();
  await t.does(lee, 'events_cancel', { event: a, reason: 'Rain', note: 'x' }, { other: { event: b } });
  await no();
  await t.does(lee, 'events_remind', { event: a, note: 'x' }, { other: { event: b } });
  await no();
  await t.does(lee, 'events_excuse_rest', { event: a, reason: 'Storm', note: 'x' }, { other: { event: b } });
  await no();
  await t.does(lee, 'events_delete', { kind: 'event', id: a, note: 'x' }, { other: { id: b } });
  await no();
  await t.does(lee, 'events_link', { kind: 'event', id: a, action: 'on', note: 'x' }, { other: { id: b } });
  await no();
  const polls = [];
  for (const title of ['Poll one', 'Poll two']) polls.push((await t.does(lee, 'events_save_poll', { title, days: [local(12), local(13)], from: '16:00', to: '20:00', ask: { people } })).id);
  const { cohosts, note, notes } = all1;
  await t.does(lee, 'events_email_poll', { title: 'Ask', notes, ask: { ...all1.invite }, days: [local(12), local(13)], from: '16:00', to: '20:00', step_minutes: 30, meeting_minutes: 60, must_come: ['Max Member'], cohosts, maybe_allowed: true, show_names: true, answer_by: local(11, '20:00'), note },
    { other: { 'ask.divisions.0': p1.division, 'ask.subsystems.0': p2.name, 'ask.positions.0': 'Chief Engineer', 'ask.people.0': 'Ola Outside', from: '17:00', to: '21:00', step_minutes: 60, meeting_minutes: 90 } });
  await no();
  await t.does(lee, 'events_email_poll', { poll: polls[0], ask: { people: [...people, 'Ola Outside'] } }, { other: { poll: polls[1] } });
  await no();
  await t.does(lee, 'events_pick_time', { poll: polls[0], start: `${local(12)} 17:00`, minutes: 90, title: 'Meeting', place: 'Shop', note }, { other: { poll: polls[1], start: `${local(12)} 18:00` } });
  await no();
  const scheds = [], shifts = [];
  for (const title of ['Sched one', 'Sched two']) { const s = (await t.does(lee, 'events_save_schedule', { title, ask: { people }, how: 'sign_up' })).id; scheds.push(s); shifts.push((await t.does(lee, 'events_save_shift', { schedule: s, start: local(6, '10:00'), end: local(6, '12:00') })).id); }
  await t.does(lee, 'events_publish', { schedule: scheds[0], what: 'publish', email: true, note }, { other: { schedule: scheds[1] } });
  await no();
  await t.does(lee, 'events_change_shift', { shift: shifts[0], action: 'move', start: local(6, '11:00'), end: local(6, '13:00'), note }, { other: { shift: shifts[1] } });
  await no();
  await t.does(lee, 'events_change_shift', { shift: shifts[0], action: 'cancel', reason: 'Late truck' });
  await no();
});
await test('removing a decision waits for the host\'s yes, with all its words on the page; changing it doesn\'t', async () => {
  const id = (await one(`insert into ev_events (title, starts_at, ends_at, invite, host_id) values ('Pack meeting', now(), now() + interval '1 hour', '{"all": true}', $1) returning id`, [lee])).id;
  const [d, other] = [await t.by(lee, 'ev_save_decision', null, id, 'We use M6 bolts'), await t.by(lee, 'ev_save_decision', null, id, 'Another')];
  const left = async () => (await one('select count(*)::int c from ev_decisions where id = $1', [d.id])).c;
  await t.does(lee, 'events_decision', { decision: d.id, text: 'We use M6 bolts everywhere' });
  await t.refused(/people who run this event|no such decision/, mel, 'events_delete_decision', { decision: d.id });
  await t.does(lee, 'events_delete_decision', { decision: d.id }, { other: { decision: other.id } });
  assert.equal(await left(), 1);
  assert.match(JSON.stringify((await t.waiting(lee))[0]), /We use M6 bolts everywhere/);
  await t.confirm(lee);
  assert.equal(await left(), 0);
});

await db.close();
done();
