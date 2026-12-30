/**
 * "Your week" on Home (hub/week.js): which days have an event or something due, and which events are answered there.
 *
 *   node tests/week.test.mjs
 */
import assert from 'node:assert/strict';
import { eventId, hereToo, weekHTML, weekOf } from '../hub/week.js';

const at = { today: '2026-12-29', now: new Date('2026-12-29T19:00:00Z') };
const ev = (id, starts_at, more = {}) => ({ kind: 'event', title: id, starts_at, location: 'Shop', going: null, asks: true, others: [], href: `events/#/events/e/${id}`, ...more });
const due = (d, more = {}) => ({ app: 'projects', kind: 'item', title: 'Weld', href: 'projects/#/projects/item/A-1', due: d, ...more });

// a late evening in Florida is already the next day in UTC: it stays on its own day
const week = weekOf([ev('a', '2026-12-31T03:00:00Z', { others: ['Lee Lead', 'Cole Watts', 'Sue Spring', 'Tess Volt'] }), ev('b', '2027-01-01T22:00:00Z', { going: 'yes', others: ['Lee Lead'] }), ev('c', '2027-01-08T15:00:00Z', { asks: false }), ev('d', '2026-12-29T18:00:00Z')],
  [due('2026-12-30'), due('2026-12-30'), due('2026-12-20'), due('2027-01-04', { did: 'done' }), { app: 'events', kind: 'rsvp', href: 'events/#/events/e/a', due: '2026-12-30' }], at);
assert.deepEqual(week.days.map((x) => [x.d.getUTCDate(), x.events, x.due]), [[29, 1, 0], [30, 1, 2], [31, 0, 0], [1, 1, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]]);
assert.deepEqual(week.events.map((e) => [e.id, e.ask]), [['a', true], ['b', false], ['c', false], ['d', false]], 'answered, not asking, already started: no buttons');
assert.equal(week.toAnswer, 1);
const rsvp = (id, kind = 'rsvp') => ({ kind, href: `events/#/events/e/${id}` });
assert.deepEqual([hereToo(rsvp('a'), week), hereToo(rsvp('z'), week), hereToo(rsvp('d'), week), hereToo(rsvp('a', 'approve'), week)], [true, false, false, false], 'only what can be answered in the week leaves the list');
assert.equal(hereToo(rsvp('a'), weekOf([ev('a', '2026-12-31T03:00:00Z', { asks: undefined })], [], at)), false, 'a database from before 167: the line stays');
assert.equal(eventId({ href: 'events/#/events/s/1' }), '');

const html = weekHTML(week);
assert.equal((html.match(/data-coming/g) || []).length, 2);
assert.match(html, /Tomorrow 10 PM, Shop/);
assert.match(html, /\+1 going/);
assert.match(html, /and you/);
assert.match(html, /You&#39;re going/);
assert.match(html, /Wednesday, December 30: 1 event, 2 things due/);
assert.equal(weekHTML(weekOf([], [due('2026-12-20')], at)), '', 'nothing in two weeks, nothing due: no card');
assert.match(weekHTML(weekOf([], [due('2026-12-30')], at)), /Something of yours is due/);
assert.doesNotMatch(weekHTML(weekOf([ev('<img>', '2026-12-30T20:00:00Z', { others: ['<b>'] })], [], at)), /<img>|<b><\/|title="<b>/);
console.log('  ✓ your week: days, answers, who is going, and nothing to show');
console.log('\n1 passed');
