/**
 * Events (064): the pure helpers (orders/js/events/core.js) and the attendance stats (stats.js).
 *
 *   node tests/eventsModules.test.mjs
 */
import assert from 'node:assert/strict';
import { categoryPicture, EVENT_PICTURES } from '../orders/js/events/pictures.js';
import { ICONS } from '../shared/icons.js';
import { phase, checkInFrom, checkInTime, semesterOf, semestersIn, inviteText, standing, endAfter, toCsv, answerText, toLocalInput, fromLocalInput, checkinLink, invitedPeople, ledSubsystems } from '../orders/js/events/core.js';
import { peopleStats, eventStats, groupStats, byMonth, countedEvents, personHistory, eventsTable, bigEvents, pct } from '../orders/js/events/stats.js';
import { byMonth as datesByMonth, firstList, near } from '../orders/js/events/dates.js';
import { threeWeeks } from '../orders/js/events/weeks.js';
import { kindCounts, answersOf } from '../orders/js/events/stats.js';
import { slotCount, minuteLabel, zonedToUtc, utcToZoned, daysLater, shiftTimes, normalizeMarks, setSlot, heat, windowAnswer, bestTimes, datesBetween, weekdaysFor } from '../orders/js/events/slots.js';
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

test('threeWeeks: this week from its Monday; empty is no calendar; long ones on each day, late nights on one', () => {
  const at = (y, m, d, h = 10) => new Date(y, m - 1, d, h).toISOString();
  const it = (title, a, z) => ({ title, e: { starts_at: a, ends_at: z } });
  const tue = new Date(2026, 11, 29, 19);
  const on = (list, when = tue) => Object.fromEntries((threeWeeks(list, when) || []).flatMap((w) => w.days).filter((d) => d.items.length).map((d) => [d.key, d.items.map((x) => x.title).join('+')]));
  assert.equal(threeWeeks([], tue), null);
  assert.equal(threeWeeks([it('far', at(2027, 1, 18), at(2027, 1, 18, 12))], tue), null);
  const weeks = threeWeeks([it('a', at(2026, 12, 30), at(2026, 12, 30, 12)), it('b', at(2026, 12, 30, 14), null), it('c', at(2027, 1, 17), at(2027, 1, 17, 12))], tue);
  assert.deepEqual(weeks.map((w) => w.label), ['This week', 'Next week', 'Jan 11 to 17']);
  assert.deepEqual(weeks.map((w) => w.days.length), [7, 7, 7]);
  assert.deepEqual([weeks[0].days[0].key, weeks[0].days[0].past, weeks[0].days[1].today, weeks[2].days[6].key], ['2026-12-28', true, true, '2027-01-17']);
  assert.deepEqual(weeks.flatMap((w) => w.days).filter((d) => d.near).map((d) => d.key), ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04']);
  assert.equal(weeks[0].days[2].items.length, 2);
  assert.deepEqual(on([it('trip', at(2027, 1, 8, 15), at(2027, 1, 10, 12))]), { '2027-01-08': 'trip', '2027-01-09': 'trip', '2027-01-10': 'trip' });
  assert.deepEqual(on([it('night', at(2027, 1, 8, 20), at(2027, 1, 9, 2)), it('no end', at(2027, 1, 8, 21), null)]), { '2027-01-08': 'night+no end' });
  assert.deepEqual(on([it('since Monday', at(2026, 12, 28), at(2026, 12, 30, 12))]), { '2026-12-29': 'since Monday', '2026-12-30': 'since Monday' });
  assert.deepEqual(on([it('still on', at(2026, 12, 28, 20), at(2026, 12, 29, 2))], new Date(2026, 11, 29, 1)), { '2026-12-29': 'still on' });
  // a Sunday is the last day of its week; two months in one label; the clocks change on Mar 14, 2027
  assert.equal(threeWeeks([it('x', at(2027, 1, 3, 12), null)], new Date(2027, 0, 3, 9))[0].days[6].today, true);
  assert.equal(threeWeeks([it('x', at(2027, 1, 14), null)], new Date(2027, 0, 14, 9))[2].label, 'Jan 25 to 31');
  assert.equal(threeWeeks([it('x', at(2027, 1, 20), null)], new Date(2027, 0, 20, 9))[2].label, 'Feb 1 to 7');
  assert.equal(threeWeeks([it('x', at(2027, 1, 12), null)], new Date(2027, 0, 12, 9))[2].label, 'Jan 25 to 31');
  assert.equal(new Set(threeWeeks([it('x', at(2027, 3, 10), null)], new Date(2027, 2, 9, 9)).flatMap((w) => w.days.map((d) => d.key))).size, 21);
});

test('check-in is on an event\'s page from its day, from the evening before when it starts just after midnight, and earlier once somebody is let in', () => {
  const at = (starts_at, now, more = {}, anyoneIn = false) => checkInTime({ starts_at, ...more }, { now: new Date(now), anyoneIn });
  const evening = '2026-11-13T00:00:00Z';   // Thu Nov 12, 7 PM in Florida
  assert.equal(at(evening, '2026-11-12T04:59:00Z'), false);   // 11:59 PM on the 11th
  assert.equal(at(evening, '2026-11-12T05:00:00Z'), true);    // midnight
  assert.equal(at(evening, '2026-11-20T12:00:00Z'), true);    // over: still there
  const late = '2026-11-14T05:30:00Z';      // Sat Nov 14, 12:30 AM
  assert.equal(at(late, '2026-11-13T23:29:00Z'), false);      // 6:29 PM on Friday
  assert.equal(at(late, '2026-11-13T23:30:00Z'), true);       // six hours before
  assert.equal(at(evening, '2026-11-10T12:00:00Z', { checkin_open: true }), true);
  assert.equal(at(evening, '2026-11-10T12:00:00Z', {}, true), true);
  // the night the clocks go back (Nov 1, 2026) and forward (Mar 14, 2027)
  assert.equal(new Date(checkInFrom({ starts_at: '2026-11-01T23:00:00Z' })).toISOString(), '2026-11-01T04:00:00.000Z');
  assert.equal(new Date(checkInFrom({ starts_at: '2027-03-14T22:00:00Z' })).toISOString(), '2027-03-14T05:00:00.000Z');
});

test('the picture of a category: the one chosen, else one that fits its name', () => {
  const by = (name, icon = '') => categoryPicture({ name, icon });
  assert.deepEqual(['Testing day', 'Workday', 'Outreach', 'Town hall', 'Other'].map((n) => by(n)), ['flask', 'wrench', 'speaker', 'people', 'events']);
  assert.equal(by('Testing day', 'wheel'), 'wheel');
  assert.equal(by('Workday', 'gone'), 'wrench');
  assert.equal(categoryPicture(undefined), 'events');
  for (const [k] of EVENT_PICTURES) assert.ok(ICONS[k], `no icon ${k}`);
});

test('invitedPeople counts each person once, and ledSubsystems offers what somebody leads', () => {
  const people = [['a', 'subsystem_lead'], ['b', 'member'], ['c', 'ce'], ['d', 'member']].map(([id, r]) => ({ id, roles: [r] }));
  const org = [{ user_id: 'a', division_id: 'V', subsystem_id: 'chassis', leads: true }, { user_id: 'a', division_id: 'V', subsystem_id: 'brakes', main: true, leads: true }, { user_id: 'a', division_id: 'E', subsystem_id: 'motor', leads: true },
    { user_id: 'b', division_id: 'V', subsystem_id: 'chassis' }, { user_id: 'b', division_id: 'V', subsystem_id: 'brakes' }, { user_id: 'c', division_id: 'V', subsystem_id: null }, { user_id: 'gone', division_id: 'V', subsystem_id: 'chassis' }];
  const team = { people, org, subsystems: [['chassis', 'Chassis'], ['brakes', 'Brakes'], ['motor', 'Motor']].map(([id, name]) => ({ id, name })) };
  const reach = (invite) => invitedPeople(invite, team).join('');
  assert.deepEqual([reach({ all: true }), reach({ divisions: ['V'] }), reach({ subsystems: ['chassis', 'brakes'] }), reach({ subsystems: ['chassis'], roles: ['ce'], people: ['b', 'd', 'gone'] }), reach({ link: true, joined: ['d'] }), reach({}), reach(null)], ['abcd', 'abc', 'ab', 'abcd', 'd', '', '']);
  assert.deepEqual(ledSubsystems('a', team), [{ id: 'brakes', name: 'Brakes', n: 2 }, { id: 'chassis', name: 'Chassis', n: 2 }], 'the main one first; not one where they are alone');
  assert.deepEqual(ledSubsystems('b', team), []);
  assert.deepEqual(ledSubsystems('a', { ...team, subsystems: [{ id: 'chassis', name: 'Chassis', archived_at: 'x' }] }), []);
});

test('endAfter: the end moves with the start; an hour later on a new event; left alone when there is none', () => {
  assert.equal(endAfter('2027-01-07T18:00', '2027-01-08T19:30', '2027-01-07T20:00'), '2027-01-08T21:30');
  assert.equal(endAfter('2027-01-07T22:00', '2027-01-07T23:30', '2027-01-08T01:00'), '2027-01-08T02:30');
  assert.equal(endAfter('2027-03-13T18:00', '2027-03-14T18:00', '2027-03-13T20:00'), '2027-03-14T20:00');   // over the clock change: the same clock times
  assert.equal(endAfter('', '2027-01-07T23:30', '', true), '2027-01-08T00:30');
  assert.equal(endAfter('2027-01-07T18:00', '2027-01-08T18:00', ''), '');
  assert.equal(endAfter('', '2027-01-08T18:00', '2027-01-08T19:00', true), '2027-01-08T19:00');
  assert.equal(endAfter('2027-01-07T18:00', '', '2027-01-07T20:00'), '2027-01-07T20:00');   // half typed
});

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

test('the bigger events in order: how many of the people invited came; small ones, running ones and walk-ins are left out', () => {
  const rows = (f, least) => bigEvents(data, { now, ...f }, least).map((r) => [r.event.id, r.came, r.invited]);
  assert.deepEqual(rows({}, 4), [['th', 2, 4]]);
  assert.deepEqual(rows({}, 1), [['old', 0, 1], ['th', 2, 4], ['td', 1, 2]]);   // Zoe walked in to td
  assert.deepEqual(rows({ division: 'elec' }, 4), [['th', 1, 2]]);   // big by its whole list, counted for Electrical
  assert.equal(bigEvents(data, { now }, 4)[0].rate, 0.5);
  const running = { ...data, events: [{ id: 'th', starts_at: '2026-10-01T18:00:00Z', ends_at: '2099-01-01T00:00:00Z' }] };
  assert.deepEqual(bigEvents(running, { now }, 1), []);
  assert.deepEqual(rows({}), []);   // nothing here has 20
  const zoe = peopleStats(data, { now }).find((r) => r.person.id === 'zoe');
  assert.deepEqual([zoe.late, zoe.lateInvited, zoe.cameInvited, zoe.walkIns], [1, 1, 1, 1]);
});

test('From and To are Florida days: 9 PM on the last day counts on that day, in summer and winter', () => {
  const at = (id, starts_at) => ({ id, starts_at });
  const late = { events: [at('sep30', '2026-10-01T01:00:00+00:00'), at('oct1', '2026-10-01T04:00:00+00:00'), at('oct31', '2026-11-01T01:00:00+00:00'),
    at('nov30', '2026-12-01T02:00:00+00:00')], people: data.people, invitees: ['sep30', 'oct1', 'oct31', 'nov30'].map((event_id) => ({ event_id, user_id: 'mia' })) };
  const then = new Date('2026-12-20T12:00:00Z');
  const ids = (from, to) => countedEvents(late, { now: then, from, to }).map((e) => e.id);
  assert.deepEqual(ids('2026-10-01', '2026-10-31'), ['oct1', 'oct31']);
  assert.deepEqual(ids('2026-11-30', '2026-11-30'), ['nov30']);
  assert.deepEqual(ids('', '2026-09-30'), ['sep30']);
  assert.deepEqual(personHistory(late, 'mia', { now: then, from: '2026-10-01', to: '2026-10-31' }).map((x) => x.event.id), ['oct31', 'oct1']);
  assert.deepEqual(byMonth(late, { now: then }).map((m) => m.month), ['2026-09', '2026-10', '2026-11']);   // each in its own month on the chart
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

const wall = (t) => { const w = utcToZoned(Date.parse(t)); return `${w.date} ${minuteLabel(w.minutes)}`; };
const hours = (t) => (Date.parse(t.ends_at) - Date.parse(t.starts_at)) / 36e5;
test('shift times: an overnight one ends at the same clock time in March and November, with the hours it really has', () => {
  for (const [day, next, real] of [['2027-03-06', '2027-03-07', 8], ['2027-03-13', '2027-03-14', 7], ['2027-11-06', '2027-11-07', 9]]) {
    const t = shiftTimes(day, 22 * 60, 6 * 60);
    assert.equal(wall(t.starts_at), `${day} 10:00 pm`);
    assert.equal(wall(t.ends_at), `${next} 6:00 am`);
    assert.equal(hours(t), real);
  }
});
test('shift times: midnight at the end, 24 hours, and an end the next morning', () => {
  assert.equal(shiftTimes('2027-01-22', 21 * 60, 1440).ends_at, '2027-01-23T05:00:00.000Z');
  assert.equal(shiftTimes('2027-01-22', 21 * 60, 0).ends_at, '2027-01-23T05:00:00.000Z');
  assert.equal(wall(shiftTimes('2027-03-13', 18 * 60, 18 * 60).ends_at), '2027-03-14 6:00 pm');
  assert.equal(hours(shiftTimes('2027-03-14', 0, 1440)), 23);   // the whole short day
  assert.equal(hours(shiftTimes('2027-11-07', 0, 1440)), 25);
  assert.equal(hours(shiftTimes('2027-05-01', 0, 1440)), 24);
});
test('shift times: a time that reads the same stays the very same moment, the second 1:30 AM too', () => {
  const was = { starts_at: '2027-11-07T03:00:00+00:00', ends_at: '2027-11-07T06:30:00+00:00' };   // 11 PM to the second 1:30 AM
  assert.deepEqual(shiftTimes('2027-11-06', 23 * 60, 90, undefined, was), was);
  const earlier = shiftTimes('2027-11-06', 22 * 60, 90, undefined, was);
  assert.equal(earlier.ends_at, was.ends_at);
  assert.equal(earlier.starts_at, '2027-11-07T02:00:00.000Z');
});
test('clock times on the change itself: twice in November is the first one, skipped in March is an hour later (as in a browser)', () => {
  const iso = (d, m) => new Date(zonedToUtc(d, m)).toISOString();
  assert.equal(iso('2027-11-07', 90), '2027-11-07T05:30:00.000Z');
  assert.equal(iso('2027-03-14', 150), '2027-03-14T07:30:00.000Z');   // 3:30 AM
  assert.equal(iso('2027-03-14', 90), '2027-03-14T06:30:00.000Z');
  assert.equal(iso('2027-03-14', 180), '2027-03-14T07:00:00.000Z');
  assert.equal(iso('2027-11-07', 120), '2027-11-07T07:00:00.000Z');
});
test('a week later is the same clock time, over both changes', () => {
  assert.equal(wall(daysLater('2027-03-10T23:30:00+00:00', 7)), '2027-03-17 6:30 pm');
  assert.equal(wall(daysLater('2027-11-03T22:30:00+00:00', 7)), '2027-11-10 6:30 pm');
  assert.equal(wall(daysLater('2027-11-05T04:00:00+00:00', 7)), '2027-11-12 12:00 am');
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

test('who said what: only people on the list, and someone excused is only that', () => {
  const inv = (user_id, more = {}) => ({ event_id: 'e', user_id, ...more });
  const said = (user_id, answer, event_id = 'e') => ({ event_id, user_id, answer });
  assert.deepEqual(answersOf({ id: 'e' }, [inv('a'), inv('b'), inv('c'), inv('d'), inv('x', { excused: true }), { event_id: 'other', user_id: 'z' }],
    [said('a', 'yes'), said('b', 'maybe'), said('c', 'no'), said('x', 'yes'), said('d', 'yes', 'other'), said('gone', 'yes')]),
  { yes: ['a'], maybe: ['b'], no: ['c'], none: ['d'], excused: ['x'] });
});

test('team dates: by month, no day last, and each quick button shows its own', () => {
  const d = (name, day, more = {}) => ({ id: name, name, day, people: [{ id: 'a' }], mine: false, done_on: null, remind_days: 14, ...more });
  const data = { dates: [d('Vote', null), d('Photo', '2027-04-01', { mine: true }), d('Fee', '2026-11-24', { people: [] }), d('Form', '2026-10-01', { done_on: '2026-09-20', mine: true })], workbench: [d('Race', '2027-04-20')] };
  const names = (show) => datesByMonth(data, show).map(([m, list]) => [m, ...list.map((x) => x.name)]);
  assert.deepEqual(names(''), [['November 2026', 'Fee'], ['April 2027', 'Photo', 'Race'], ['No day yet', 'Vote']]);
  assert.deepEqual([names('mine'), names('nobody'), names('no-day'), names('done')], [[['April 2027', 'Photo']], [['November 2026', 'Fee']], [['No day yet', 'Vote']], [['October 2026', 'Form']]]);
  assert.deepEqual(['2026-11-09', '2026-11-10', '2026-11-24', '2026-11-25', null].map((day) => near(d('x', day), '2026-11-10')), ['late', 'soon', 'soon', null, null]);
  assert.deepEqual([near(d('x', '2026-11-01', { done_on: '2026-10-30' }), '2026-11-10'), near(d('x', '2026-11-01', { workbench: true }), '2026-11-10')], ['done', null]);
});

test('a day is counted and named the same across a clock change and a leap year', () => {
  const at = (day, today) => near({ day, remind_days: 14 }, today);
  for (const [day, first, before] of [['2027-03-15', '2027-03-01', '2027-02-28'], ['2027-11-08', '2027-10-25', '2027-10-24'], ['2028-03-01', '2028-02-16', '2028-02-15'], ['2028-01-01', '2027-12-18', '2027-12-17']]) {
    assert.deepEqual([at(day, before), at(day, first), at(day, day)], [null, 'soon', 'soon'], day);
  }
  const months = datesByMonth({ dates: ['2028-01-01', '2028-02-29', '2028-03-01', '2028-12-31'].map((day) => ({ name: day, day, people: [] })) }).map(([m]) => m);
  assert.deepEqual(months, ['January 2028', 'February 2028', 'March 2028', 'December 2028']);
  assert.deepEqual(firstList([{ key: 'eboard' }], '2028-02-29').map((x) => x.day), ['2028-03-01', '2028-04-01']);
});

test('the first list is only the team photo in April and the elections in March, the next time they come', () => {
  const roles = [{ key: 'eboard' }, { key: 'coordinator' }];
  assert.deepEqual(firstList(roles, '2026-11-10'), [{ name: 'Elections', role: 'eboard', day: '2027-03-01' }, { name: 'Team photo', role: 'coordinator', day: '2027-04-01' }]);
  assert.deepEqual(firstList([{ key: 'admin' }], '2027-03-20').map((x) => [x.name, x.role, x.day]), [['Team photo', 'admin', '2027-04-01'], ['Elections', 'admin', '2028-03-01']]);
});

console.log(`\n${passed} passed`);
