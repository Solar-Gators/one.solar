/**
 * "Add to calendar" (orders/js/events/ics.js): the calendar file and the Google link. The file is read back by a small
 * strict reader written from the standard (RFC 5545), not with the code that wrote it.
 *
 *   node tests/eventCalendar.test.mjs
 */
import assert from 'node:assert/strict';
import { calendarFile, calendarSpan, escapeText, foldLine, googleLink } from '../orders/js/events/ics.js';
import { zonedToUtc, utcToZoned, shiftTimes } from '../orders/js/events/slots.js';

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

/** Reads a calendar file: checks lines, unfolds, and gives each entry's properties. */
function read(text) {
  assert.ok(text.endsWith('\r\n'), 'ends with a line break');
  assert.ok(!text.replace(/\r\n/g, '').match(/[\r\n]/), 'only CRLF line breaks');
  for (const l of text.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75, `at most 75 bytes: ${l}`);
  const lines = text.replace(/\r\n[ \t]/g, '').split('\r\n').slice(0, -1);
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.equal(lines.at(-1), 'END:VCALENDAR');
  const events = [];
  const head = {};
  let cur = null;
  for (const l of lines.slice(1, -1)) {
    if (l === 'BEGIN:VEVENT') { assert.equal(cur, null); cur = {}; continue; }
    if (l === 'END:VEVENT') { events.push(cur); cur = null; continue; }
    const m = l.match(/^([A-Z-]+(?:;[A-Z]+=[A-Z-]+)*):(.*)$/);
    assert.ok(m, `a proper line: ${l}`);
    const to = cur || head;
    assert.ok(!(m[1] in to), `${m[1]} once`);
    to[m[1]] = m[2];
  }
  assert.equal(cur, null);
  return { head, events };
}
const unescape = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => (/n/i.test(c) ? '\n' : c));
const at = (day, minutes) => new Date(zonedToUtc(day, minutes)).toISOString();   // team time
const NOW = new Date('2026-12-24T15:00:00.123Z');
const base = { id: '11111111-2222-3333-4444-555555555555', title: 'Testing day', starts_at: at('2026-11-24', 18 * 60), ends_at: at('2026-11-24', 20 * 60),
  location: 'Shop', updated_at: '2026-11-01T10:00:00Z', url: 'https://one.ufsolargators.org/events/#/events/e/11111111-2222-3333-4444-555555555555' };
const one = (e = {}) => read(calendarFile([{ ...base, ...e }], NOW)).events[0];

console.log('Add to calendar');

test('one event: everything a calendar requires, and the way back', () => {
  const { head, events } = read(calendarFile([base], NOW));
  assert.equal(head.VERSION, '2.0');
  assert.ok(head.PRODID);
  assert.equal(events.length, 1);
  const e = events[0];
  assert.equal(e.DTSTART, '20261124T230000Z');   // 6 PM Eastern, winter time
  assert.equal(e.DTEND, '20261125T010000Z');
  assert.equal(e.DTSTAMP, '20261224T150000Z');
  assert.equal(e.SUMMARY, 'Testing day');
  assert.equal(e.LOCATION, 'Shop');
  assert.equal(e.URL, base.url);
  assert.ok(unescape(e.DESCRIPTION).includes(base.url));
  assert.ok(unescape(e.DESCRIPTION).includes('this doesn\'t change'));
  assert.equal(e.STATUS, 'CONFIRMED');
  assert.equal(one({ tentative: true }).STATUS, 'TENTATIVE');
});

test('6 PM stays 6 PM on both sides of each clock change', () => {
  assert.equal(one({ starts_at: at('2027-03-13', 1080), ends_at: at('2027-03-13', 1140) }).DTSTART, '20270313T230000Z');
  assert.equal(one({ starts_at: at('2027-03-14', 1080), ends_at: at('2027-03-14', 1140) }).DTSTART, '20270314T220000Z');
  assert.equal(one({ starts_at: at('2026-10-31', 1080), ends_at: at('2026-10-31', 1140) }).DTSTART, '20261031T220000Z');
  assert.equal(one({ starts_at: at('2026-11-01', 1080), ends_at: at('2026-11-01', 1140) }).DTSTART, '20261101T230000Z');
});

test('across the clock change at night, the real length is kept', () => {
  const e = one({ starts_at: at('2026-10-31', 23 * 60), ends_at: at('2026-11-01', 3 * 60) });
  assert.deepEqual([e.DTSTART, e.DTEND], ['20261101T030000Z', '20261101T080000Z']);   // five hours, not four
});

test('an overnight shift made in one.solar reads 10 PM to 6 AM in the calendar on both clock-change nights', () => {
  for (const day of ['2027-03-13', '2027-11-06']) {
    const span = calendarSpan(shiftTimes(day, 22 * 60, 6 * 60));
    const back = (s) => utcToZoned(Date.parse(s.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'))).minutes / 60;
    assert.deepEqual([back(span.start), back(span.end)], [22, 6]);
  }
  assert.deepEqual(calendarSpan(shiftTimes('2027-03-14', 0, 1440)), { allDay: true, start: '20270314', end: '20270315' });
});

test('whole days are dates, ending the day after; the days of a clock change too', () => {
  const day = (a, b, end) => one({ starts_at: at(a, 0), ends_at: at(b, end) });
  for (const [a, b, end, from, to] of [
    ['2026-11-24', '2026-11-25', 0, '20261124', '20261125'],
    ['2026-11-24', '2026-11-24', 1439, '20261124', '20261125'],
    ['2026-12-30', '2027-01-02', 1439, '20261230', '20270103'],   // several days, over New Year
    ['2026-11-01', '2026-11-02', 0, '20261101', '20261102'],      // 25 hours
    ['2027-03-14', '2027-03-15', 0, '20270314', '20270315'],      // 23 hours
    ['2028-02-28', '2028-02-28', 1439, '20280228', '20280229'],   // leap year
  ]) {
    const e = day(a, b, end);
    assert.deepEqual([e['DTSTART;VALUE=DATE'], e['DTEND;VALUE=DATE']], [from, to], a);
    assert.ok(!('DTSTART' in e));
  }
});

test('several days that aren\'t whole ones keep their times', () => {
  const e = one({ starts_at: at('2027-07-01', 8 * 60), ends_at: at('2027-07-04', 17 * 60) });
  assert.deepEqual([e.DTSTART, e.DTEND], ['20270701T120000Z', '20270704T210000Z']);
});

test('no end time: one hour, and the entry says so', () => {
  const e = one({ ends_at: null });
  assert.equal(e.DTEND, '20261125T000000Z');
  assert.match(unescape(e.DESCRIPTION), /no end time/);
  assert.doesNotMatch(unescape(one().DESCRIPTION), /no end time/);
  assert.equal(calendarSpan({ ...base, ends_at: base.starts_at }).guessed, true);   // an end that isn't after the start
});

test('the same id every time, and a later change counts as newer', () => {
  const a = one();
  const b = one({ title: 'Moved', starts_at: at('2026-11-30', 600), ends_at: at('2026-11-30', 660), updated_at: '2026-11-02T10:00:00Z' });
  assert.equal(a.UID, b.UID);
  assert.ok(Number(b.SEQUENCE) > Number(a.SEQUENCE));
  assert.ok(Number.isInteger(Number(b.SEQUENCE)) && Number(b.SEQUENCE) < 2 ** 31);
  assert.equal(one({ updated_at: null }).SEQUENCE, '0');
  assert.equal(one({ url: 'http://localhost:5445/x' }).UID, a.UID);
});

test('shifts that repeat: one entry each, each with its own id, 6 PM every week', () => {
  const days = ['2026-10-26', '2026-11-02', '2026-11-09'];
  const { events } = read(calendarFile(days.map((d, i) => ({ ...base, id: `shift-${i}`, starts_at: at(d, 1080), ends_at: at(d, 1200) })), NOW));
  assert.deepEqual(events.map((e) => e.DTSTART), ['20261026T220000Z', '20261102T230000Z', '20261109T230000Z']);
  assert.equal(new Set(events.map((e) => e.UID)).size, 3);
});

test('commas, semicolons, backslashes and line breaks survive, and can\'t add lines of their own', () => {
  const title = 'Cut, weld; C:\\new "stuff": 50%';
  assert.equal(unescape(one({ title }).SUMMARY), title);
  const { events } = read(calendarFile([{ ...base, title: 'A\r\nEND:VEVENT\nBEGIN:VEVENT\rX', location: 'NEB 100\nroom; 2' }], NOW));
  assert.equal(events.length, 1);
  assert.equal(unescape(events[0].SUMMARY), 'A\nEND:VEVENT\nBEGIN:VEVENT\nX');
  assert.equal(escapeText('a\u0000b\tc\u0007'), 'a b c ');
  assert.equal(escapeText(null), '');
});

test('long lines are folded at 75 bytes without cutting a letter or an emoji', () => {
  for (const title of ['x'.repeat(400), 'é'.repeat(200), '🚗☀️'.repeat(60), `${'a'.repeat(66)}🚗b`, 'x'.repeat(67), 'x'.repeat(68)]) {
    const text = calendarFile([{ ...base, title }], NOW);
    assert.ok(!text.includes('\uFFFD') && Buffer.from(text, 'utf8').toString('utf8') === text);
    assert.equal(read(text).events[0].SUMMARY, title);
  }
  assert.equal(foldLine('x'.repeat(75)), 'x'.repeat(75));
  assert.equal(foldLine('x'.repeat(76)), `${'x'.repeat(75)}\r\n x`);
});

test('notes and anything else on the event never leave: not in the file, not in the link', () => {
  const secret = { ...base, notes: 'door code 4412', cancel_note: 'door code 4412', invite: { people: ['4412'] }, host_id: '4412' };
  assert.ok(!calendarFile([secret], NOW).includes('4412'));
  assert.ok(!googleLink(secret).includes('4412'));
});

test('the Google link: title, time, place and address, safely encoded', () => {
  const u = new URL(googleLink({ ...base, title: 'Cut & weld #2 + 50%', location: 'NEB 100' }));
  assert.equal(u.origin, 'https://calendar.google.com');
  assert.deepEqual([...u.searchParams.keys()], ['action', 'text', 'dates', 'details', 'location']);
  assert.equal(u.searchParams.get('text'), 'Cut & weld #2 + 50%');
  assert.equal(u.searchParams.get('dates'), '20261124T230000Z/20261125T010000Z');
  assert.ok(u.searchParams.get('details').includes(base.url));
  const whole = new URL(googleLink({ ...base, starts_at: at('2026-11-24', 0), ends_at: at('2026-11-26', 0), location: '' }));
  assert.equal(whole.searchParams.get('dates'), '20261124/20261126');
  assert.equal(whole.searchParams.has('location'), false);
});

console.log(`${passed} passed`);
