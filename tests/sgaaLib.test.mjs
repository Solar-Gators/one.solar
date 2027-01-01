/**
 * SGAA page helpers (sgaa/lib.js): safe formatting, money, dates, events.
 *
 *   node tests/sgaaLib.test.mjs
 */
import assert from 'node:assert/strict';
import { esc, formatText, money, ago, splitEvents, spotsLeft, toLocalInput, fromLocalInput, isSchoolEmail, joinProblems, linkedinHref, initials, directoryMatch, PROFILE_FIELDS, VISIBILITY } from '../sgaa/lib.js';
import { ideaHtml, helpAction, endText, arrivedText, flagsIn, nameRule, takeOut, startFrom } from '../sgaa/idea.js';
import { HEADING, heroHtml, countsHtml, needCard, thanksRow } from '../sgaa/home.js';
import { teamToday } from '../shared/look.js';
import { isSafeNext } from '../shared/safe-next.js';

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

console.log('SGAA helpers');

test('formatText: paragraphs, bullets, headings, bold, italic and https links', () => {
  const html = formatText('## Why\nWe need **cells** and *help*.\nSecond line\n\n- one\n- two\n\nSee [our site](https://ufsolargators.org).');
  assert.equal(html, '<h3>Why</h3><p>We need <strong>cells</strong> and <em>help</em>.<br>Second line</p><ul><li>one</li><li>two</li></ul>'
    + '<p>See <a href="https://ufsolargators.org" target="_blank" rel="noopener noreferrer">our site</a>.</p>');
});

test('formatText lets no HTML or script links through', () => {
  const html = formatText('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](http://plain.example) "quotes"');
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('href="javascript'));
  assert.ok(!html.includes('href="http://'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('&quot;quotes&quot;'));
  assert.equal(formatText(''), '');
  assert.equal(formatText(null), '');
});

test('esc escapes the five HTML characters', () => {
  assert.equal(esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(esc(undefined), '');
});

test('money: whole dollars without cents, cents when there are some, blank when unknown', () => {
  assert.equal(money(4800), '$4,800');
  assert.equal(money('12.5'), '$12.50');
  assert.equal(money(null), '');
  assert.equal(money(''), '');
  assert.equal(money('lots'), '');
  assert.equal(money(0), '$0');
});

test('ago: today, yesterday, days, then a date', () => {
  const now = Date.parse('2026-11-17T12:00:00Z');
  assert.equal(ago('2026-11-17T08:00:00Z', now), 'today');
  assert.equal(ago('2026-11-16T08:00:00Z', now), 'yesterday');
  assert.equal(ago('2026-11-10T08:00:00Z', now), '7 days ago');
  assert.match(ago('2026-08-01T08:00:00Z', now), /Aug 1, 2026/);
});

test('events split into upcoming (soonest first) and past (latest first); an event in progress is upcoming', () => {
  const now = Date.parse('2026-11-17T12:00:00Z');
  const ev = [
    { id: 'past', startsAt: '2026-10-01T18:00:00Z' },
    { id: 'later', startsAt: '2026-12-20T18:00:00Z' },
    { id: 'now', startsAt: '2026-11-17T10:00:00Z', endsAt: '2026-11-17T14:00:00Z' },
    { id: 'older', startsAt: '2026-09-01T18:00:00Z' },
  ];
  const { upcoming, past } = splitEvents(ev, now);
  assert.deepEqual(upcoming.map((e) => e.id), ['now', 'later']);
  assert.deepEqual(past.map((e) => e.id), ['past', 'older']);
});

test('spots left: blank without a limit, never below zero', () => {
  assert.equal(spotsLeft({ capacity: null, going: 3 }), '');
  assert.equal(spotsLeft({ capacity: 10, going: 3 }), 7);
  assert.equal(spotsLeft({ capacity: 2, going: 5 }), 0);
});

test('163: what usually shouldn\'t be public is pointed out, with the word and why', () => {
  const names = nameRule(['Robin Example', 'Sam Li', 'lead@example.org', '']);
  const of = (text) => flagsIn({ body: text }, names).map((f) => f.word);
  assert.deepEqual(of('It costs $1,250.50 or 300 dollars.'), ['$1,250.50', '300 dollars']);
  assert.deepEqual(of('Call (352) 555-0101 or write to someone@example.org.'), ['someone@example.org', '(352) 555-0101']);
  assert.deepEqual(of('See https://example.org/a?b=1 and hinge_v3.step'), ['https://example.org/a?b=1', 'hinge_v3.step']);
  assert.deepEqual(of('Robin Example drew it, Sam cut it.'), ['Robin Example', 'Sam']);
  assert.deepEqual(of('The same example, robin-blue, weighs 40% less in 8 s.'), []);
  assert.equal(nameRule([]), null);
});

test('163: a draft starts from the item\'s clean sentences, and says which it left out', () => {
  const s = startFrom('The hinge folds flat in eight seconds. Robin has the drawing.\nIt weighs half as much. It is $90 a pair.', nameRule(['Robin Example']));
  assert.equal(s.summary, 'The hinge folds flat in eight seconds.');
  assert.equal(s.body, 'It weighs half as much.');
  assert.deepEqual(s.left, ['Robin has the drawing.', 'It is $90 a pair.']);
  assert.deepEqual(startFrom('- One\n- Call 352-555-0101\nIt works.\n- Two', null), { summary: 'It works.', body: '- One\n- Two', left: ['- Call 352-555-0101'] });
  assert.deepEqual(startFrom('It folds. [picture: Robin at the bench]\n[picture]', null), { summary: 'It folds.', body: '', left: [] });
  assert.deepEqual(startFrom('', null), { summary: '', body: '', left: [] });
  assert.equal(takeOut('One. Two $5. Three.', '$5'), 'One. Three.');
});

test('163: the idea page: escaped, a thank-you only when an alum helped, and nothing at zero', () => {
  const n = { title: '<b>Hinge</b>', summary: 'Folds flat', why: 'Lighter', missing: 'One bar', cost: 400, neededBy: '2027-03-01', status: 'open', kind: 'parts', arrivedMoney: 0, arrivedOther: 0 };
  const html = ideaHtml(n, { action: helpAction(n, { href: '#/offer/1' }) });
  assert.ok(!html.includes('<b>Hinge') && html.includes('&lt;b&gt;Hinge'));
  assert.ok(html.includes('About $400') && html.includes('by Mar 1, 2027') && html.includes('No account needed') && !html.includes('Arrived so far'));
  assert.equal(arrivedText({ cost: 400, arrivedMoney: 150, arrivedOther: 1 }), '$150 of about $400 and 1 other thing');
  assert.equal(endText({ status: 'open', outcome: 'helped' }), '');
  assert.match(endText({ status: 'met', outcome: 'helped' }), /Thank you/);
  assert.equal(endText({ status: 'met', outcome: 'bought' }), 'Sorted: the team bought it');
  assert.equal(endText({ status: 'met', outcome: '' }), 'Sorted');
});

test('datetime-local round trip', () => {
  const iso = new Date(2026, 10, 27, 18, 30).toISOString();
  assert.equal(toLocalInput(iso), '2026-11-27T18:30');
  assert.equal(fromLocalInput('2026-11-27T18:30'), iso);
  assert.equal(toLocalInput(null), '');
  assert.equal(fromLocalInput(''), '');
});

test('UF addresses (which UF turns off after graduation) are spotted, others aren\'t', () => {
  for (const e of ['gator@ufl.edu', 'A.B@UFL.EDU', 'x@eng.ufl.edu', ' x@ufl.edu ']) assert.ok(isSchoolEmail(e), e);
  for (const e of ['x@gmail.com', 'x@ufl.edu.evil.com', 'x@notufl.edu', '', null]) assert.ok(!isSchoolEmail(e), String(e));
});

test('the join form asks for a graduation year (and, signing up, a name, an email and a password)', () => {
  const now = new Date(2026, 10, 17);
  assert.deepEqual(joinProblems({ gradYear: '2019' }, { now }), []);
  assert.deepEqual(joinProblems({ gradYear: '' }, { now }), ['What year did you graduate (or leave the team)?']);
  assert.deepEqual(joinProblems({ gradYear: '19' }, { now }), ['Graduation year has to be a year, like 2024.']);
  assert.deepEqual(joinProblems({ gradYear: '2028' }, { now }), ['Graduation year has to be a year, like 2024.']);
  assert.deepEqual(joinProblems({ gradYear: '2027' }, { now }), []); // graduating this coming year
  assert.equal(joinProblems({ gradYear: '2019' }, { signUp: true, now }).length, 3);
  assert.deepEqual(joinProblems({ fullName: 'A', email: 'a@gmail.com', password: '12345678', gradYear: '2019' }, { signUp: true, now }), []);
  // A UF address is allowed (they're asked to switch later), not refused.
  assert.deepEqual(joinProblems({ fullName: 'A', email: 'a@ufl.edu', password: '12345678', gradYear: '2019' }, { signUp: true, now }), []);
});

test('after signing in, only pages on this site (with an app page after #) are gone back to', () => {
  for (const ok of ['/', '/sgaa/', '/one.solar/sgaa/', '/sgaa/#/join', '/sgaa/#/contact?to=1f2e&need=9a', '/sgaa/#/events']) assert.ok(isSafeNext(ok), ok);
  for (const bad of ['//evil.example', 'https://evil.example/', '/\\evil.example', 'javascript:alert(1)', '/sgaa/#/x"onload', '/a b', '', null, '/sgaa/?x=1']) {
    assert.ok(!isSafeNext(bad), String(bad));
  }
});

test('directory search: every word has to match somewhere on the card', () => {
  const p = { full_name: 'Sam Senior', grad_year: 2019, employer: 'Tesla', city: 'Austin, TX', team_roles: 'Battery lead', major: '', bio: '' };
  assert.ok(directoryMatch(p, ''));
  assert.ok(directoryMatch(p, 'tesla austin'));
  assert.ok(directoryMatch(p, '2019 BATTERY'));
  assert.ok(directoryMatch(p, 'sam'));
  assert.ok(!directoryMatch(p, 'tesla denver'));
  assert.ok(!directoryMatch({ full_name: 'A', grad_year: null }, 'null'));
});

test('directory: initials, safe LinkedIn links, and every card field has a privacy setting', () => {
  assert.equal(initials('Jane Q. Doe'), 'JD');
  assert.equal(initials('cher'), 'C');
  assert.equal(initials(''), '?');
  assert.equal(linkedinHref('https://www.linkedin.com/in/sam'), 'https://www.linkedin.com/in/sam');
  assert.equal(linkedinHref('https://linkedin.com/in/sam'), 'https://linkedin.com/in/sam');
  for (const bad of ['javascript:alert(1)', 'http://linkedin.com/in/x', 'https://linkedin.com.evil.example/', 'https://evil.example/linkedin.com/', '']) {
    assert.equal(linkedinHref(bad), '', bad);
  }
  const keys = PROFILE_FIELDS.map((f) => f.key);
  assert.deepEqual([...keys, 'email'].sort(), ['bio', 'city', 'email', 'employer', 'job_title', 'linkedin', 'major', 'mentor_topics', 'team_roles']);
  assert.deepEqual(Object.keys(VISIBILITY), ['all', 'team', 'hidden']);
});

const day = (n) => new Date(Date.parse(teamToday()) + n * 864e5).toISOString().slice(0, 10);
const NEED = { id: 'n1', title: '<b>Holders</b>', summary: 'For the <i>battery</i>', missing: 'A shop', kind: 'parts', subsystem: 'Bat"tery', urgency: 'normal', cost: 640, quantity: '240 pieces', neededBy: day(30), status: 'open', outcome: '' };

test('home: the car, the team\'s own line or the short one, and one orange button', () => {
  const filledIn = 'Solar Gators alumni keep the team on the road. Here\'s what the team is working on, what it needs, and how you can help.';
  for (const intro of ['', filledIn]) assert.ok(heroHtml({ intro }, { needs: 2 }).includes('<p>What the team is working on, what it needs, and how you can help.</p>'));
  const own = heroHtml({ title: 'A & B', intro: '<script>' }, { needs: 0, join: true });
  assert.ok(own.includes('&lt;script&gt;') && own.includes('A &amp; B') && own.includes('Join as an alum'));
  assert.ok(own.includes('href="#/help">How to help') && !own.includes('See what we need'));   // nothing needed: no way to an empty page
  assert.equal(own.split('btn-primary').length, 2);
  assert.ok(!heroHtml({}, { needs: 1 }).includes('Join as an alum'));
  const line = (heading) => heroHtml({ heading }, {}).match(/<h1>(.*?)<\/h1>/)[1].replace('&#39;', "'");
  assert.deepEqual([line(undefined), line('  '), line('Race <b>ready</b>')], [HEADING, HEADING, 'Race &lt;b&gt;ready&lt;/b&gt;']);   // empty: the standard one
});

test('home: the counts leave out what there is none of', () => {
  assert.equal(countsHtml({}), '');
  const html = countsHtml({ needs: 1, updates: [{ title: 'Old, pinned', at: '2020-01-01T12:00:00Z' }, { title: 'New <one>', at: new Date().toISOString() }] });
  assert.ok(html.includes('</strong> thing we need') && html.includes('New &lt;one&gt;</strong> today') && !html.includes('Old, pinned') && !html.includes('sorted'));
});

test('a need\'s card: what it is, how much, by when, and a button that says how to help', () => {
  const html = needCard(NEED);
  assert.ok(html.includes('Parts for Bat&quot;tery') && html.includes('&lt;b&gt;Holders') && html.includes('$640') && html.includes('240 pieces') && !html.includes('<img'));
  for (const [kind, words, as] of [['parts', 'I can make or send this', '?as=part'], ['money', 'I can give', '?as=money'], ['expertise', 'I know someone', '?as=intro'], ['other', 'I can help', '']]) {
    assert.ok(needCard({ ...NEED, kind }).includes(`href="#/offer/n1${as}" aria-label="${words}: `), kind);
  }
  const photo = needCard(NEED, 'https://x.example/a.jpg');
  assert.ok(photo.includes('<img') && !photo.includes('os-tile'));
  assert.ok(needCard({ ...NEED, urgency: 'high' }).includes('Urgent') && !html.includes('class="tag'));
  assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);
});

test('a need\'s date: amber from 3 days before, never "late"', () => {
  for (const [n, soon] of [[30, false], [4, false], [3, true], [0, true], [-5, false]]) {
    const html = needCard({ ...NEED, neededBy: day(n) });
    assert.equal(html.includes('is-soon'), soon, String(n));
    assert.ok(html.includes('<span>by ') && !/late|Today|In \d/.test(html), String(n));
  }
  assert.ok(!needCard({ ...NEED, neededBy: null }).includes('os-date'));
});

test('sorted needs: green only when an alum helped', () => {
  const helped = thanksRow({ ...NEED, status: 'met', outcome: 'helped', metNote: 'Two came.' });
  assert.ok(helped.includes('is-helped') && helped.includes('Two came.') && !helped.includes('I can'));
  assert.ok(thanksRow({ ...NEED, status: 'met', outcome: 'helped', metNote: '' }).includes('For the &lt;i&gt;battery'));
  const bought = thanksRow({ ...NEED, status: 'met', outcome: 'bought' });
  assert.ok(!bought.includes('is-helped') && bought.includes('the team bought it'));
});

console.log(`\n${passed} passed`);
