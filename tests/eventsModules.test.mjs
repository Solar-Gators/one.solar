/**
 * Events (064): the pure helpers (orders/js/events/core.js) and the attendance stats (stats.js).
 *
 *   node tests/eventsModules.test.mjs
 */
import assert from 'node:assert/strict';
import { phase, semesterOf, semestersIn, inviteText, standing, toCsv, answerText, toLocalInput, fromLocalInput, checkinLink } from '../orders/js/events/core.js';
import { peopleStats, eventStats, groupStats, byMonth, countedEvents, personHistory, eventsTable, pct } from '../orders/js/events/stats.js';
import { kindCounts } from '../orders/js/events/stats.js';
import { slotCount, minuteLabel, zonedToUtc, utcToZoned, normalizeMarks, setSlot, heat, windowAnswer, bestTimes, datesBetween, weekdaysFor } from '../orders/js/events/slots.js';
import { roleFill, shiftFill, fillLabel, ruleDates, ruleShiftCount, ruleText, peopleFor, suggest, peopleLoad } from '../orders/js/events/shifts.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}

console.log('Events modules (064)');
const now = new Date('2026-11-20T12:00:00Z');

test('phase: upcoming, now, over, cancelled (no end time: six hours)', () => {
  assert.equal(phase({ starts_at: '2026-11-21T00:00:00Z' }, now), 'upcoming');
  assert.equal(phase({ starts_at: '2026-11-20T08:00:00Z' }, now), 'now');
  assert.equal(phase({ starts_at: '2026-11-20T05:00:00Z' }, now), 'over');
  assert.equal(phase({ starts_at: '2026-11-20T05:00:00Z', ends_at: '2026-11-20T13:00:00Z' }, now), 'now');
  assert.equal(phase({ starts_at: '2026-11-21T00:00:00Z', cancelled_at: 'x' }, now), 'cancelled');
});

test('semesters: Spring (Jan–Apr), Summer (May–Jul), Fall (Aug–Dec), newest first', () => {
  assert.equal(semesterOf('2027-02-01T15:00:00'), 'Spring 2027');
  assert.equal(semesterOf('2027-06-01T15:00:00'), 'Summer 2027');
  assert.equal(semesterOf('2026-09-01T15:00:00'), 'Fall 2026');
  assert.deepEqual(semestersIn([{ starts_at: '2026-09-01T15:00:00' }, { starts_at: '2027-02-01T15:00:00' }, { starts_at: '2026-10-01T15:00:00' }]), ['Spring 2027', 'Fall 2026']);
});

test('who\'s invited, in words', () => {
  const names = { division: { d1: 'Electrical' }, subsystem: new Map([['s1', 'Battery']]), role: { ce: 'Chief Engineers' }, person: { p1: 'Mia', p2: 'Max' } };
  assert.equal(inviteText({ all: true }, names), 'Everyone on the team');
  assert.equal(inviteText({ divisions: ['d1'] }, names), 'Electrical');
  assert.equal(inviteText({ divisions: ['d1'], subsystems: ['s1'], roles: ['ce'], people: ['p1', 'p2'] }, names), 'Electrical, Battery, Chief Engineers, Mia and Max');
  assert.equal(inviteText({ people: ['p1', 'p2', 'p3'] }, names), '3 people');
  assert.equal(inviteText({ link: true }, names), 'Anyone on the team with the link');
  assert.equal(inviteText({ link: true, joined: ['p1', 'p2'] }, names), 'Anyone on the team with the link (2 joined)');
  assert.equal(inviteText({ divisions: ['d1'], joined: ['p1'] }, names), 'Electrical and 1 who joined by link');
});

test('standing: came, late, excused (also "can\'t make it", unless turned off), missed, still invited', () => {
  const past = { starts_at: '2026-11-01T18:00:00Z' };
  const future = { starts_at: '2026-12-01T18:00:00Z' };
  assert.equal(standing(past, { invited: true, att: { late: false } }, { now }), 'came');
  assert.equal(standing(past, { invited: false, att: { late: true } }, { now }), 'late');
  assert.equal(standing(past, { invited: true, excused: true }, { now }), 'excused');
  assert.equal(standing(past, { invited: true, rsvp: { answer: 'no' } }, { now }), 'excused');
  assert.equal(standing(past, { invited: true, rsvp: { answer: 'no' } }, { now, noIsExcused: false }), 'missed');
  assert.equal(standing(past, { invited: true }, { now }), 'missed');
  assert.equal(standing(future, { invited: true }, { now }), 'invited');
  assert.equal(standing(past, {}, { now }), '');
});

test('CSV: quotes what needs it and defuses formulas; answers as text', () => {
  assert.equal(toCsv([['Name', 'Note'], ['Mia, M', 'said "hi"'], ['=1+1', '-3']]), 'Name,Note\r\n"Mia, M","said ""hi"""\r\n\'=1+1,-3');
  assert.equal(answerText({ type: 'check' }, true), 'Yes');
  assert.equal(answerText({ type: 'check' }, false), 'No');
  assert.equal(answerText({ type: 'number' }, 3), '3');
  assert.equal(answerText({ type: 'text' }, null), '');
});

test('local date-time inputs round-trip; the check-in link carries the event and code', () => {
  const iso = '2026-11-24T23:00:00.000Z';
  assert.equal(fromLocalInput(toLocalInput(iso)), iso);
  assert.equal(checkinLink('https://x.org/one.solar/events/', 'e1', 'AB12CD'), 'https://x.org/one.solar/events/#/events/checkin/e1?c=AB12CD');
});

// A small team: Mia and Max in Electrical (Mia in Battery), Zoe in Mechanical, Nia nowhere.
const data = {
  divisions: [{ id: 'elec', name: 'Electrical' }, { id: 'mech', name: 'Mechanical' }],
  subsystems: [{ id: 'bat', name: 'Battery', division_id: 'elec' }],
  people: [{ id: 'mia', full_name: 'Mia', roles: ['member'] }, { id: 'max', full_name: 'Max', roles: ['member'] },
    { id: 'zoe', full_name: 'Zoe', roles: ['ce'] }, { id: 'nia', full_name: 'Nia', roles: ['member'] }],
  org: [{ user_id: 'mia', division_id: 'elec', subsystem_id: 'bat' }, { user_id: 'max', division_id: 'elec', subsystem_id: null },
    { user_id: 'zoe', division_id: 'mech', subsystem_id: null }],
  events: [
    { id: 'th', category_id: 'town', starts_at: '2026-10-01T18:00:00Z' },
    { id: 'td', category_id: 'test', starts_at: '2026-11-01T14:00:00Z' },
    { id: 'old', category_id: 'town', starts_at: '2026-03-01T18:00:00Z' },
    { id: 'cx', category_id: 'town', starts_at: '2026-11-05T18:00:00Z', cancelled_at: 'x' },
    { id: 'next', category_id: 'town', starts_at: '2026-12-01T18:00:00Z' },
  ],
  invitees: [
    ...['mia', 'max', 'zoe', 'nia'].map((u) => ({ event_id: 'th', user_id: u })),
    { event_id: 'td', user_id: 'mia' }, { event_id: 'td', user_id: 'max', excused: true },
    { event_id: 'old', user_id: 'mia' }, { event_id: 'cx', user_id: 'mia' }, { event_id: 'next', user_id: 'mia' },
  ],
  rsvps: [{ event_id: 'th', user_id: 'nia', answer: 'no' }, { event_id: 'th', user_id: 'mia', answer: 'yes' }],
  attendance: [
    { event_id: 'th', user_id: 'mia', late: false }, { event_id: 'th', user_id: 'zoe', late: true },
    { event_id: 'td', user_id: 'mia', late: false }, { event_id: 'td', user_id: 'zoe', late: false, walk_in: true },
  ],
};

test('counted events: started, not cancelled, in the filters', () => {
  assert.deepEqual(countedEvents(data, { now }).map((e) => e.id), ['old', 'th', 'td']);
  assert.deepEqual(countedEvents(data, { now, semester: 'Fall 2026' }).map((e) => e.id), ['th', 'td']);
  assert.deepEqual(countedEvents(data, { now, categories: ['test'] }).map((e) => e.id), ['td']);
  assert.deepEqual(countedEvents(data, { now, from: '2026-10-15', to: '2026-12-31' }).map((e) => e.id), ['td']);
});

test('people: came, walk-ins, late, excused, missed and the rate (excused don\'t count against it)', () => {
  const rows = Object.fromEntries(peopleStats(data, { now, semester: 'Fall 2026' }).map((r) => [r.person.id, r]));
  assert.deepEqual([rows.mia.invited, rows.mia.came, rows.mia.missed, pct(rows.mia.rate)], [2, 2, 0, '100%']);
  assert.deepEqual([rows.max.invited, rows.max.came, rows.max.excused, rows.max.missed, pct(rows.max.rate)], [2, 0, 1, 1, '0%']);
  assert.deepEqual([rows.zoe.invited, rows.zoe.came, rows.zoe.walkIns, rows.zoe.late, pct(rows.zoe.rate)], [1, 2, 1, 1, '100%']);
  assert.deepEqual([rows.nia.excused, pct(rows.nia.rate)], [1, '—']);
  assert.equal(rows.mia.lastCame, '2026-11-01T14:00:00Z');
  assert.deepEqual(rows.mia.byCategory, { town: 1, test: 1 });
  assert.equal(peopleStats(data, { now, semester: 'Fall 2026', noIsExcused: false }).find((r) => r.person.id === 'nia').missed, 1);
});

test('people filters: division, subsystem, position', () => {
  assert.deepEqual(peopleStats(data, { now, division: 'elec' }).map((r) => r.person.id), ['mia', 'max']);
  assert.deepEqual(peopleStats(data, { now, subsystem: 'bat' }).map((r) => r.person.id), ['mia']);
  assert.deepEqual(peopleStats(data, { now, role: 'ce' }).map((r) => r.person.id), ['zoe']);
  const none = groupStats(data, { now }).find((g) => !g.id)?.people || 0;
  assert.equal(peopleStats(data, { now, division: 'none' }).length, none);   // "Not in a division" opens exactly them
  const months = byMonth(data, { now, semester: 'Fall 2026' });
  assert.deepEqual(months.map((m) => [m.month, m.from, m.to]), [...new Set(countedEvents(data, { now, semester: 'Fall 2026' }).map((e) => e.starts_at.slice(0, 7)))].map((m) => [m, `${m}-01`, `${m}-${m.endsWith('10') || m.endsWith('12') ? 31 : 30}`]));
});

test('one event: invited, RSVPs, came, walk-ins, turnout, by division and subsystem', () => {
  const s = eventStats(data, data.events[1], { now });
  assert.deepEqual([s.invited, s.came, s.cameInvited, s.walkIns, s.excused, s.missed, pct(s.turnout)], [2, 2, 1, 1, 1, 0, '50%']);
  const th = eventStats(data, data.events[0], { now });
  assert.deepEqual([th.invited, th.yes, th.no, th.noAnswer, th.late], [4, 1, 1, 2, 1]);
  const elec = th.groups.find((g) => g.kind === 'division' && g.id === 'elec');
  assert.deepEqual([elec.invited, elec.came], [2, 1]);
  assert.deepEqual(th.groups.map((g) => g.name), ['Electrical', 'Mechanical', 'No division', 'Battery']);
  assert.deepEqual(eventsTable(data, { now }).map((r) => r.event.id), ['td', 'th', 'old']);
});

test('groups: average rate and how many are above or below the threshold', () => {
  const g = Object.fromEntries(groupStats(data, { now, semester: 'Fall 2026' }, 'division', 0.5).map((x) => [x.id, x]));
  assert.deepEqual([g.elec.people, pct(g.elec.avgRate), g.elec.above, g.elec.below], [2, '50%', 1, 1]);
  assert.deepEqual([g.mech.people, g.mech.above], [1, 1]);
  assert.equal(g[''].name, 'Not in a division');
  const s = groupStats(data, { now }, 'subsystem', 0.9);
  assert.deepEqual(s.map((x) => x.name), ['Battery', 'Not in a subsystem']);
});

test('a person\'s history: every event they were invited to or came to, newest first', () => {
  assert.deepEqual(personHistory(data, 'mia', { now }).map((h) => [h.event.id, h.standing]),
    [['next', 'invited'], ['cx', 'cancelled'], ['td', 'came'], ['th', 'came'], ['old', 'missed']]);
});

// ---- 075: find a time and shift schedules --------------------------------------------------------------------
console.log('Scheduling modules (075)');

test('stats count events by default; shifts only when asked', () => {
  const e = { kind: 'event' }; const sh = { kind: 'shift' }; const old = {};
  assert.deepEqual([kindCounts(e), kindCounts(sh), kindCounts(old)], [true, false, true]);
  assert.deepEqual([kindCounts(e, 'shifts'), kindCounts(sh, 'shifts'), kindCounts(sh, 'both'), kindCounts(e, 'both')], [false, true, true, true]);
  const data = { events: [{ id: 'a', kind: 'event', starts_at: '2026-11-01T18:00:00Z' }, { id: 'b', kind: 'shift', starts_at: '2026-11-02T18:00:00Z' }] };
  assert.deepEqual(countedEvents(data, { now }).map((x) => x.id), ['a']);
  assert.deepEqual(countedEvents(data, { now, kinds: 'both' }).map((x) => x.id), ['a', 'b']);
});

const poll = { dates: ['2026-12-01', '2026-12-02'], day_start: 9 * 60, day_end: 12 * 60, slot_min: 30, length_min: 60 };
test('slots: count, labels, and answers brought in line with the poll', () => {
  assert.equal(slotCount(poll), 6);
  assert.deepEqual([minuteLabel(9 * 60), minuteLabel(13 * 60 + 30), minuteLabel(12 * 60, { short: true }), minuteLabel(1440)], ['9:00 am', '1:30 pm', '12 pm', 'midnight']);
  assert.deepEqual(normalizeMarks(poll, { '2026-12-01': '11', '2027-01-01': '111111' }), { '2026-12-01': '110000', '2026-12-02': '000000' });
  assert.equal(setSlot('000000', 2, '2'), '002000');
});

test('time zone: 6 pm Eastern is 23:00 UTC in winter and 22:00 UTC in summer, and back', () => {
  assert.equal(new Date(zonedToUtc('2026-12-01', 18 * 60)).toISOString(), '2026-12-01T23:00:00.000Z');
  assert.equal(new Date(zonedToUtc('2026-07-01', 18 * 60)).toISOString(), '2026-07-01T22:00:00.000Z');
  assert.deepEqual(utcToZoned(Date.parse('2026-12-01T23:00:00Z')), { date: '2026-12-01', minutes: 18 * 60 });
  assert.deepEqual(utcToZoned(Date.parse('2026-03-09T01:30:00Z')), { date: '2026-03-08', minutes: 21 * 60 + 30 });
});

test('heat counts free and maybe; a window is yes, maybe or no', () => {
  const rows = [{ marks: { '2026-12-01': '112000' } }, { marks: { '2026-12-01': '110000' } }];
  const h = heat(poll, rows)['2026-12-01'];
  assert.deepEqual(h.slice(0, 3), [{ free: 2, maybe: 0 }, { free: 2, maybe: 0 }, { free: 0, maybe: 1 }]);
  assert.equal(windowAnswer(rows[0].marks, '2026-12-01', 0, 2), 'yes');
  assert.equal(windowAnswer(rows[0].marks, '2026-12-01', 1, 2), 'maybe');
  assert.equal(windowAnswer(rows[1].marks, '2026-12-01', 1, 2), 'no');
});

test('best times: must-attend first, then most free, then maybe; no overlapping picks on a day', () => {
  const rows = [
    { user_id: 'a', marks: { '2026-12-01': '111100', '2026-12-02': '001100' } },
    { user_id: 'b', marks: { '2026-12-01': '111100', '2026-12-02': '001100' } },
    { user_id: 'lead', marks: { '2026-12-01': '000000', '2026-12-02': '002200' } },
  ];
  const best = bestTimes(poll, rows, { limit: 3 });
  assert.deepEqual(best.map((w) => [w.date, w.startMin, w.yes.length]), [['2026-12-02', 600, 2], ['2026-12-01', 540, 2], ['2026-12-01', 600, 2]]);
  const withLead = bestTimes(poll, rows, { required: ['lead'], limit: 1 })[0];
  assert.deepEqual([withLead.date, withLead.startMin, withLead.missing, withLead.maybe], ['2026-12-02', 600, [], ['lead']]);
  assert.deepEqual(bestTimes(poll, [{ user_id: 'a', marks: {} }]), []);
});

test('dates: a run of days (at most 31) and given weekdays', () => {
  assert.deepEqual(datesBetween('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(datesBetween('2026-01-01', '2026-12-31').length, 31);
  assert.deepEqual(weekdaysFor('2026-11-30', [2, 4], 2), ['2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10']);
});

test('roles: empty, under, ok, full; a shift takes its worst role', () => {
  const r = { id: 'r', min_people: 2, max_people: 3 };
  const c = (status) => ({ role_id: 'r', status });
  assert.equal(roleFill(r, []).state, 'empty');
  assert.equal(roleFill(r, [c('confirmed')]).state, 'under');
  assert.equal(roleFill(r, [c('confirmed'), c('pending')]).state, 'ok');
  assert.equal(roleFill(r, [c('confirmed'), c('pending'), c('requested'), c('waitlisted')]).state, 'full');
  assert.equal(roleFill(r, [c('proposed'), c('declined')]).held, 0);
  const f = shiftFill([r, { id: 'q', min_people: 1, max_people: null }], [c('confirmed'), c('confirmed')]);
  assert.deepEqual([f.state, f.need, fillLabel(f)], ['empty', 1, 'Needs 1']);
  assert.equal(shiftFill([r], [], { cancelled_at: 'x' }).state, 'cancelled');
});

test('repeats: weekly days, every other week, daily, skips, splits (same as the database)', () => {
  const tt = { freq: 'weekly', every: 1, days: [2, 4], from: '2026-12-01', until: '2026-12-17', start: '18:00', length_min: 180 };
  assert.deepEqual(ruleDates(tt), ['2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10', '2026-12-15', '2026-12-17']);
  assert.deepEqual(ruleDates({ ...tt, every: 2 }), ['2026-12-01', '2026-12-03', '2026-12-15', '2026-12-17']);
  assert.deepEqual(ruleDates(tt, ['2026-12-08']).length, 5);
  assert.deepEqual(ruleDates({ freq: 'daily', every: 3, from: '2026-12-01', until: '2026-12-10' }), ['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10']);
  assert.deepEqual(ruleDates({ freq: 'once', from: '2026-12-05' }), ['2026-12-05']);
  assert.equal(ruleShiftCount({ ...tt, split_min: 60 }), 18);
  assert.equal(ruleText(tt), 'Tue & Thu, 6:00 pm–9:00 pm, Dec 1 – Dec 17');
});

const team = { people: [{ id: 'a', roles: ['member'] }, { id: 'b', roles: ['subsystem_lead'] }, { id: 'c', roles: ['member'] }],
  org: [{ user_id: 'a', division_id: 'mech', subsystem_id: 'aero' }], listMembers: [{ list_id: 'mach', user_id: 'c' }] };
test('eligibility: anyone, a division, a position, a list', () => {
  assert.equal(peopleFor(null, team), null);
  assert.deepEqual([...peopleFor({ divisions: ['mech'] }, team)], ['a']);
  assert.deepEqual([...peopleFor({ roles: ['subsystem_lead'] }, team)], ['b']);
  assert.deepEqual([...peopleFor({ lists: ['mach'] }, team)], ['c']);
});

test('suggest: only free and eligible people, hardest shift first, fair spread, never double-booked; same answer every time', () => {
  const later = new Date('2026-11-25T00:00:00Z');
  const shifts = [{ id: 's1', starts_at: '2026-12-01T23:00:00Z', ends_at: '2026-12-02T02:00:00Z' },
    { id: 's2', starts_at: '2026-12-01T23:30:00Z', ends_at: '2026-12-02T01:00:00Z' },
    { id: 's3', starts_at: '2026-12-03T23:00:00Z', ends_at: '2026-12-04T02:00:00Z' }];
  const roles = [{ id: 'r1', event_id: 's1', min_people: 1, max_people: 2 }, { id: 'r2', event_id: 's2', min_people: 1, max_people: 1, eligible: { lists: ['mach'] } },
    { id: 'r3', event_id: 's3', min_people: 2, max_people: 2 }];
  const availability = { a: { s1: '1', s2: '1', s3: '1' }, b: { s1: '2', s3: '1' }, c: { s1: '1', s2: '1', s3: '0' } };
  const input = { shifts, roles, commitments: [], people: ['a', 'b', 'c'], availability, team, schedule: { no_double_booking: true }, now: later };
  const { rows, unfilled } = suggest(input);
  const got = rows.map((r) => `${r.role_id}:${r.user_id}`);
  assert.ok(got.includes('r2:c'), 'only c (a machinist) can take r2');
  assert.ok(!got.includes('r1:c'), 'c is on s2, which overlaps s1');
  assert.deepEqual(got.filter((x) => x.startsWith('r3')).sort(), ['r3:a', 'r3:b']);
  assert.deepEqual(unfilled, []);
  assert.deepEqual(suggest(input).rows, rows);
  const none = suggest({ ...input, availability: {} });
  assert.deepEqual([none.rows.length, none.unfilled.length], [0, 3]);
});

test('load: shifts and hours each, and who is under the minimum', () => {
  const shifts = [{ id: 's1', starts_at: '2026-12-01T23:00:00Z', ends_at: '2026-12-02T02:00:00Z' }, { id: 'x', starts_at: '2026-12-02T23:00:00Z', ends_at: '2026-12-03T00:00:00Z', cancelled_at: 'y' }];
  const load = peopleLoad(shifts, [{ event_id: 's1', user_id: 'a', status: 'pending' }, { event_id: 'x', user_id: 'a', status: 'confirmed' }, { event_id: 's1', user_id: 'b', status: 'declined' }], ['a', 'b'], { per_member_min: 1 });
  assert.deepEqual(load, [{ user_id: 'a', shifts: 1, hours: 3, pending: 1, under: false }, { user_id: 'b', shifts: 0, hours: 0, pending: 0, under: true }]);
});


console.log(`\n${passed} passed`);
