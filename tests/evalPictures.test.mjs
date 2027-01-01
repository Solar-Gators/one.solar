/**
 * Solar Evals at a glance (evals/pictures.js): your own self-eval's card, an evaluator's queue, and your own scores as a picture.
 * What each says, and above all what it can't say. On the page: tests/e2e/evalPictures.spec.mjs.
 *
 *   node tests/evalPictures.test.mjs
 */
import assert from 'node:assert/strict';
import { answered, letterFrom, letterHTML, letterTitle, queueOf, queueHTML, scoresHTML, scoresOf, selfCard, writingTopHTML } from '../evals/pictures.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 14).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const now = new Date('2026-12-29T17:00:00Z').getTime();
const text = (html) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const MEMBER = { meeting: true, comments: true, subject: 'shared' };
const steps = (html) => [...html.matchAll(/os-step is-(\w+).*?os-step-name">(.*?)</g)].map((m) => `${m[2]}:${m[1]}`);

console.log('Your own self-eval');
const qs = [1, 2, 3, 4, 5].map((n) => ({ id: `q${n}`, text: `Question ${n}`, hint: n === 5 ? 'Optional' : '' }));
const draft = { id: 'S1', status: 'draft', semester: 'Fall 2026' };
const sent = { id: 'S1', status: 'final', semester: 'Fall 2026', finalized_at: '2026-12-03T17:00:00Z' };

test('answers are counted without the optional questions, and spaces are no answer', () => {
  assert.deepEqual(answered({ rubric: { questions: qs }, answers: { q1: 'Yes', q2: '  ', q5: 'More' } }), { done: 1, of: 4 });
  assert.deepEqual(answered({ rubric: { questions: [qs[4]] }, answers: {} }), { done: 0, of: 1 });
  assert.equal(answered({ rubric: { pages: [] } }), null);
});
test('a draft: how much is left, one orange button, the four steps', () => {
  const h = selfCard({ self: draft, wrote: { rubric: { questions: qs }, answers: { q1: 'a', q2: 'b' } }, evaluator: 'Avery Abbott', type: MEMBER, now });
  assert.match(text(h), /2\/4 Finish your self-eval 2 questions left\. It saves as you type\. Only you can see it until you submit Continue/);
  assert.deepEqual(steps(h), ['You write:now', 'Avery writes:next', 'You meet:next', 'Shared with you:next']);
  assert.match(text(h), /your Chief Engineer/);
  assert.equal(h.match(/btn-primary/g).length, 1);
  assert.doesNotMatch(selfCard({ self: draft, evaluator: 'Avery', type: MEMBER, first: false, now }), /btn-primary|os-next"/);
});
test('a kind without a meeting, or one its person never reads, leaves that step out', () => {
  assert.deepEqual(steps(selfCard({ self: draft, evaluator: 'Avery', type: { ...MEMBER, meeting: false }, now })).length, 3);
  assert.deepEqual(steps(selfCard({ self: draft, type: { meeting: false, subject: 'never' }, now })), ['You write:now', 'Your Chief Engineer writes:next']);
  assert.deepEqual(steps(selfCard({ self: draft, evaluator: 'Avery', type: { ...MEMBER, subject: 'final' }, now })), ['You write:now', 'Avery writes:next', 'You read it:next', 'You meet:next']);
});
test('sent in: nothing to do, nothing orange, and nothing about how far the evaluation is', () => {
  const h = selfCard({ self: sent, evaluator: 'Avery Abbott', type: MEMBER, now });
  assert.match(text(h), /You sent in your self-eval Sent Dec 3\. Nothing for you to do now\./);
  assert.deepEqual(steps(h), ['You write:past', 'Avery writes:now', 'You meet:next', 'Shared with you:next']);
  assert.doesNotMatch(h, /btn-primary|start(ed)?\b|written|finished/i);
  // even if a caller hands over more of the row than it should, the card reads none of it
  assert.equal(selfCard({ self: { ...sent, ce_status: 'final', ce_eval_id: 'C1' }, evaluator: 'Avery Abbott', type: MEMBER, ce: { status: 'draft' }, now }), h);
});
test('a meeting they were told about, and an eval they may read', () => {
  const meet = selfCard({ self: { ...sent, meeting_at: '2027-01-05T21:00:00Z', meeting_place: 'Lab <1>' }, evaluator: 'Avery', type: MEMBER, now });
  assert.match(text(meet), /You meet Tue, Jan 5, 4:00 PM, Lab &#60;1&#62;\./);
  assert.ok(steps(meet).includes('You meet:now'));
  const ready = selfCard({ self: sent, ready: 'C1', evaluator: 'Avery', type: MEMBER, now });
  assert.match(ready, /href="#\/evals\/C1">Read it/);
  assert.match(text(ready), /Avery&#39;s eval of you is ready Read it, then add your side\./);
  assert.match(ready, /is-finished/);
});

console.log("An evaluator's queue");
const S = { meeting: true, visibility: { eval: { subject: 'shared' } } };
const box = (n, more = {}) => ({ self_id: `s${n}`, member_id: `m${n}`, member_name: `Person ${n}`, semester: 'Fall 2026', division: 'Electrical', subsystem: 'Battery', submitted_at: `2026-11-${10 + n}T17:00:00Z`, ce_eval_id: null, ce_status: null, type_id: 'member', ...more });
const ev = (n, status, more = {}) => ({ id: `c${n}`, kind: 'ce', evaluator_id: 'me', member_name: `Person ${n}`, semester: 'Fall 2026', status, ...more });
const inbox = [box(1), box(2, { ce_eval_id: 'c2', ce_status: 'draft' }), box(3, { ce_eval_id: 'c3', ce_status: 'final' }),
  box(4, { ce_eval_id: 'c4', ce_status: 'final', meeting_at: '2026-12-01T17:00:00Z' }), box(5, { ce_eval_id: 'c5', ce_status: 'shared' }),
  box(6, { ce_eval_id: 'c6', ce_status: 'final', meeting_at: '2027-01-08T17:00:00Z', submitted_at: '2026-10-01T17:00:00Z' }), box(7, { semester: 'Spring 2026' })];
const evals = [ev(2, 'draft'), ev(3, 'final'), ev(4, 'final', { meeting_at: '2026-12-01T17:00:00Z' }), ev(5, 'shared'), ev(6, 'final', { meeting_at: '2027-01-08T17:00:00Z' }),
  ev(8, 'shared', { evaluator_id: 'somebody else' }), { ...ev(9, 'final'), kind: 'self' }];
const queue = queueOf({ inbox, evals, me: 'me', settings: () => S, now });

test('each one has its next step, the longest wait first, a meeting still to come last, and older semesters apart', () => {
  assert.equal(queue.semester, 'Fall 2026');
  assert.deepEqual(queue.now.map((r) => [r.name, r.step]), [['Person 1', 'start'], ['Person 2', 'go'], ['Person 3', 'meet'], ['Person 4', 'share'], ['Person 5', ''], ['Person 6', 'wait']]);
  assert.deepEqual(queue.old.map((r) => r.name), ['Person 7']);
  assert.equal(queue.now[3].words, 'Met Dec 1, not shared yet');
});
test('an eval its person never reads is done once it is finished and they met', () => {
  const never = { meeting: true, visibility: { eval: { subject: 'never' } } };
  const q = queueOf({ inbox: inbox.slice(2, 4), evals: evals.slice(1, 3), me: 'me', settings: () => never, now });
  assert.deepEqual(q.now.map((r) => r.step), ['meet', '']);
});
test('the bar counts everyone, only the first button is orange, and no score is in it', () => {
  const h = queueHTML(queue, { missing: 2 });
  assert.match(text(h), /Fall 2026: 1 of 8 shared 1 shared 3 written 1 started 1 not started 2 not sent in/);
  assert.match(text(h), /Waiting on you 4 Longest wait first/);
  assert.match(text(h), /1 from Spring 2026 was never shared\. Show it/);
  assert.equal(h.match(/btn-primary/g).length, 1);
  assert.doesNotMatch(h, /is-late|rating|Person 7/);
  assert.match(queueHTML(queue, { showOld: true }), /Person 7/);
});
test('when all is shared there is a full bar and nothing to press', () => {
  const h = queueHTML(queueOf({ inbox: [inbox[4]], evals: [evals[3]], me: 'me', settings: () => S, now }));
  assert.match(text(h), /^Fall 2026: 1 of 1 shared 1 shared$/);
  assert.doesNotMatch(h, /os-next|btn/);
});

console.log('Your scores as a picture');
const scale = ['Unsatisfactory', 'Below', 'Meets', 'Exceeds', 'Exceptional'];
const form = (names, sc = scale) => ({ scale: sc, pages: [{ criteria: names.map((name, i) => ({ id: `k${i}`, name })) }] });
const fall = { semester: 'Fall 2026', rubric: form(['Communication', 'Reliability', 'Learning', 'Initiative', 'Other', '']), ratings: { k0: 4, k1: 5, k2: 3, k3: 2, k4: 'NO', k5: 3 } };
const spring = { semester: 'Spring 2026', rubric: form(['Communication', 'Reliability', 'Attendance', 'Initiative']), ratings: { k0: 4, k1: 4, k2: 1, k3: 3 } };

test('same, up, down, and no earlier score where the question changed', () => {
  assert.deepEqual(scoresOf(fall, spring).map((r) => `${r.name} ${r.was} ${r.words}`), ['Communication 4 same as spring', 'Reliability 4 up from 4', 'Learning null no score in spring', 'Initiative 3 down from 3']);
  assert.ok(scoresOf(fall, { ...spring, rubric: form(['Communication', 'Reliability'], ['Low', 'Fair', 'Good', 'Great', 'Best']) }).every((r) => r.was === null), 'another scale is not compared');
  assert.match(scoresOf(fall, { ...spring, semester: 'Fall 2025' })[0].words, /^same as fall 2025$/);
});
test('without an earlier one there are no open dots and no words; a screen reader hears each score', () => {
  const h = scoresHTML(fall);
  assert.doesNotMatch(h, /<em|ev-legend|spring/);
  assert.match(text(h), /Communication : 4 of 5, Exceeds/);
  assert.equal(scoresHTML({ ...fall, ratings: {} }), '');
});
test('no average, no rank, nobody else, and nothing red', () => {
  assert.doesNotMatch(scoresHTML(fall, spring), /average|mean|rank|team|late|danger|red\b/i);
});

console.log('An opened evaluation as a letter');
test('the title fits the reader, the season and the type', () => {
  const kofi = { name: 'Kofi Kessler', semester: 'Fall 2026', type: 'Member eval', role: 'Member' };
  assert.equal(letterTitle({ ...kofi, own: true }), 'How your fall went, Kofi');
  assert.equal(letterTitle(kofi), "How Kofi's fall went");
  assert.equal(letterTitle({ ...kofi, own: true, self: true }), 'How your fall went, in your own words');
  assert.equal(letterTitle({ ...kofi, self: true }), "How Kofi's fall went, in their own words");
  assert.equal(letterTitle({ ...kofi, semester: 'Spring 2027', type: 'E-board eval', role: 'E-board member', own: true }), 'How your spring as an E-board member went, Kofi');
  assert.equal(letterTitle({ ...kofi, type: 'Subsystem lead eval', role: 'Subsystem lead' }), "How Kofi's fall as a subsystem lead went");
  assert.equal(letterTitle({ ...kofi, type: 'Driver tryout', role: 'Driver', own: true }), 'Your Driver tryout, Kofi');
  assert.equal(letterTitle({ ...kofi, type: 'Driver tryout' }), "Kofi's Driver tryout");
  // no season, no name, an address for a name
  assert.equal(letterTitle({ ...kofi, semester: '2026-27', own: true }), 'How it went, Kofi');
  assert.equal(letterTitle({ ...kofi, semester: '', name: '' }), 'How it went for them');
  assert.equal(letterTitle({ ...kofi, name: 'kk@example.com' }), 'How their fall went');
  assert.equal(letterTitle({ ...kofi, name: 'kk@example.com', own: true }), 'How your fall went');
});
test('who wrote it and when', () => {
  const avery = { semester: 'Fall 2026', writer: 'Avery Abbott', label: 'CE' };
  assert.equal(letterFrom({ ...avery, own: true }), 'Fall 2026, from Avery Abbott, your Chief Engineer');
  assert.equal(letterFrom(avery), 'Fall 2026, from Avery Abbott, their Chief Engineer');
  assert.equal(letterFrom({ ...avery, mine: true }), 'Fall 2026, from you');
  assert.equal(letterFrom({ ...avery, writer: '', own: true }), 'Fall 2026, from a former member');
  assert.equal(letterFrom({ ...avery, semester: '' }), 'From Avery Abbott, their Chief Engineer');
  assert.equal(letterFrom({ ...avery, type: 'E-board eval', label: 'Evaluator', own: true }), 'E-board eval, Fall 2026, from Avery Abbott, your evaluator');
  const self = { semester: 'Fall 2026', writer: 'Kofi Kessler', label: 'CE', self: true };
  assert.equal(letterFrom({ ...self, mine: true, to: 'Avery Abbott' }), 'Fall 2026, from you to Avery Abbott, your Chief Engineer');
  assert.equal(letterFrom({ ...self, to: 'Avery Abbott' }), 'Fall 2026, from Kofi Kessler to Avery Abbott, their Chief Engineer');
  assert.equal(letterFrom({ ...self, mine: true }), 'Fall 2026, from you. Chief Engineer not picked yet');
});
test('what people typed stays text', () => {
  const h = letterHTML({ title: letterTitle({ name: '<b>x', semester: 'Fall 2026', type: 'Member eval' }), from: letterFrom({ writer: '<i>', semester: '<u>' }) });
  assert.doesNotMatch(h, /<b>x|<i>|<u>/);
  assert.doesNotMatch(writingTopHTML({ title: '<b>x', crumb: '"<i>', line: '<u>' }), /<b>x|<i>|<u>|""/);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
