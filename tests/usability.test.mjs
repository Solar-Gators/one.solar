/**
 * The usability test's own rules (tools/usability/): a check says "wrong" when it is wrong, a tester who looks at other files is caught,
 * and the comparison with the last run says what got worse. What a tester sees is in e2e/usabilityEyes.spec.mjs.
 *
 *   node tests/usability.test.mjs
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { faults, judge, loadGoals, parOf } from '../tools/usability/goals.mjs';
import { dateKeys, dateValue, understand } from '../tools/usability/hands.mjs';
import { cheatsIn, compare, counts, faultsOf, measure, onlyHands, placeOf, reportHtml, signsOf, summary } from '../tools/usability/results.mjs';
import { changes, find, linesOf, shorter } from '../tools/usability/screen.mjs';
import { NOW, PEOPLE, TODAY, emailOf } from '../tools/usability/world.mjs';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 14).join('\n    ')}`);
    process.exitCode = 1;
  }
}
console.log('Usability test');
const goals = await loadGoals();

await test('every goal is complete, and doesn\'t name the control that its shortest way begins with', () => {
  assert.ok(goals.length >= 6);
  for (const g of goals) {
    assert.deepEqual(faults(g), [], g.id);
    for (const l of g.layouts) {
      const [, words] = parOf(g, l).findLast(([a]) => a === 'click') || [];
      if (words && words.split(' ').length > 2) assert.ok(!g.goal.toLowerCase().includes(words.toLowerCase()), `${g.id}: the goal says "${words}", which is what they have to find`);
    }
  }
});
await test('a goal with something missing is refused, with the reason', () => {
  const bad = faults({ id: 'A b', app: 'Oders', as: 'nobody-here', layouts: ['watch'], goal: 'x', par: [['fly', 'away']] });
  assert.equal(bad.length >= 6, true, bad.join('\n'));
});

const goal = goals.find((g) => g.id === 'try-orders-draft'), w = { things: { orders: { 'Spare fuses': { id: 1 } } } };
await test('the check reads the database: a draft is wrong, whatever the tester says', async () => {
  const db = (status) => ({ one: async () => ({ status }) });
  assert.deepEqual(await judge(goal, db('Draft'), { ...w, said: 'I sent it, it worked' }), { result: 'wrong', why: 'It is still a draft: nobody will see it.' });
  assert.equal((await judge(goal, db('Submitted'), w)).result, 'done');
});
await test('reached, but something happened that must not: wrong', async () => {
  const g = { id: 'x', check: () => ({ result: 'done' }), mustNot: () => 'They also deleted the event.' };
  assert.deepEqual(await judge(g, {}, {}), { result: 'wrong', why: 'They also deleted the event.', harm: true });
  await assert.rejects(judge({ id: 'x', check: () => undefined }, {}, {}), /has to say done, partly or wrong/);
  await assert.rejects(judge({ id: 'x', check: () => 'wrong' }, {}, {}), /needs a why/);
});

await test('nobody in the made-up team has an address somebody real could have', () => {
  for (const key of Object.keys(PEOPLE)) assert.match(emailOf(key), /@(practice\.ufl\.edu|example\.com)$/);
  assert.equal(new Date(NOW).toISOString().slice(0, 10), TODAY);
});

await test('a tester\'s command is understood the way people write it', () => {
  assert.deepEqual(understand(['click', '12', '--expect', 'a list', '--last=yes']), { args: ['12'], action: 'click', expect: 'a list', last: 'yes' });
  assert.equal(understand(['GiveUp', 'lost']).action, 'give-up');
  assert.equal(dateKeys('date', '2026-11-14'), '11142026');
  assert.equal(dateKeys('date', 'Nov 9, 2026'), '11092026');
  assert.equal(dateKeys('time', '18:30'), '0630PM');
  assert.equal(dateKeys('time', '6 pm'), '0600PM');
  assert.equal(dateKeys('datetime-local', '11/9/2026 at 6:05 PM'), '11092026\t0605PM');
  assert.equal(dateKeys('date', 'soon'), null);
  assert.deepEqual([dateValue('date', 'Nov 8, 2026'), dateValue('time', '12:15 am'), dateValue('datetime-local', '2026-11-08 18:30'), dateValue('date', 'soon')], ['2026-11-08', '00:15', '2026-11-08T18:30', null]);
});

const at = (x, y) => ({ box: [x, y, 80, 20], point: [x + 40, y + 10] });
const screen = { items: [{ words: 'Orders', head: true, ...at(0, 0) }, { n: 1, kind: 'button', words: 'New', state: [], ...at(100, 0) }, { n: 2, kind: 'box', words: '', label: 'Vendor', value: '', hint: 'e.g. a shop', state: [], ...at(0, 60) }, { n: 3, kind: 'button', words: '', icon: true, state: ['grey'], ...at(0, 120) }, { n: 4, kind: 'button', words: 'New folder', state: [], ...at(0, 180) }, { n: 5, kind: 'button', words: 'New', state: [], ...at(0, 240) }] };
await test('the screen in lines: side by side on one line, an icon without words says so and not its hidden name', () => {
  assert.deepEqual(linesOf(screen), ['# Orders   [1] button "New"', '[2] box "Vendor" (empty, in grey: e.g. a shop)', '[3] button without words, only a picture (grey)', '[4] button "New folder"', '[5] button "New"']);
});
await test('things are found by number, or by their words: the exact ones first', () => {
  assert.equal(find(screen, '4').n, 4);
  assert.equal(find(screen, '9'), null);
  assert.equal(find(screen, 'new').n, 1);
  assert.equal(find(screen, 'New#2').n, 5);
  assert.equal(find(screen, 'fold').n, 4);
  assert.equal(find(screen, 'Vendor').n, 2);
});
await test('after a step only what is different is said', () => {
  assert.deepEqual(changes(['a', 'b'], ['a', 'c', 'd', 'a']), { fresh: ['c', 'd'], gone: ['b'], same: false, whole: false });
  assert.equal(changes(['a'], ['a']).same, true);
  assert.deepEqual(shorter(['a', 'b', 'c', 'd', 'e', 'new', 'a'], ['a', 'b', 'c', 'd', 'e']), ['(5 lines as before: a … e)', 'new', 'a']);
});

const step = (n, action, words, more = {}) => ({ n, action, args: [words], target: words ? { kind: 'button', words } : null, from: '/orders/#/r/1', to: '/orders/#/r/1', at: n * 1000, errors: [], failed: [], refused: [], ...more });
const steps = [step(1, 'look', ''), step(2, 'click', 'Help', { dead: 'yes' }), step(3, 'back', ''), step(4, 'click', 'New', { last: 'no' }), step(5, 'type', 'Vendor', { errors: ['x is undefined'] })];
await test('looking isn\'t counted; the rest is set against the shortest way', () => {
  const m = measure(steps, [['look'], ['click', 'New'], ['type', 'Vendor', 'x']]);
  assert.deepEqual([m.actions, m.par, m.times, m.dead, m.back, m.firstUseful, m.surprised, m.errors], [4, 2, 2, 1, 1, 3, 1, 1]);
});
await test('the same trouble of two testers is one sign, whatever record they had open', () => {
  assert.equal(placeOf('/orders/#/request/0b1c2d3e-1111-2222-3333-444455556666?x=1'), '/orders/#/request/…');
  const signs = signsOf([{ id: 't01', steps }, { id: 't02', steps: [step(1, 'click', 'Help', { dead: 'yes', from: '/orders/#/r/1' })] }]);
  assert.deepEqual([signs[0].kind, signs[0].testers], ['a click that did nothing', ['t01', 't02']]);
});

const tester = (id, result, actions, more = {}) => ({ id, goal: 'g', layout: 'laptop', app: 'Orders', as: 'member', goalText: 'Get <money> back', result, numbers: { actions, par: 4, dead: 0, back: 0, surprised: 0 }, ...more });
await test('the comparison says worse when fewer get there, or when the way got clearly longer', () => {
  const now = summary([tester('t01', 'done', 11), tester('t02', 'wrong', 13), tester('t03', 'done', 5, { cheated: ['Read x'] }), tester('t04', 'unfinished', 3)]);
  assert.deepEqual(now, { 'g|laptop': { testers: 2, done: 1, actions: 12, par: 4 } });
  const [c] = compare(now, { 'g|laptop': { testers: 5, done: 5, actions: 7, par: 4 } });
  assert.deepEqual([c.change, c.words], ['worse', 'solved 1 of 2, was 5 of 5; 12 actions, was 7 (par 4)']);
  const of = (a, b) => compare({ k: { testers: 2, done: 2, actions: a, par: 4 } }, { k: { testers: 2, done: 2, actions: b, par: 4 } })[0].change;
  assert.deepEqual([of(11, 7), of(8, 7), of(7, 11), of(20, 18)], ['worse', 'same', 'better', 'same']);
  assert.deepEqual([compare(now)[0].change, compare({}, now)[0].change], ['new', 'not run']);
});
await test('one clumsy tester is not a finding; two are, or one that was played back', () => {
  assert.deepEqual([counts({ testers: ['t01'] }), counts({ testers: ['t01', 't01'] }), counts({ testers: ['t01', 't02'] }), counts({ testers: ['t01'], replayed: true }), counts({ testers: ['t01', 't02'], replayed: false })], [false, false, true, true, false]);
  assert.ok(faultsOf({ id: 'x', severity: 'huge', testers: ['t99'] }, [tester('t01', 'done', 1)]).length >= 5);
});
await test('the report: what people typed can\'t become part of the page, and who thought it worked is said', () => {
  const testers = [tester('t01', 'wrong', 9, { how: 'done', why: 'Still a draft.' })];
  const f = { id: 'a', title: 'A <b>draft</b> looks sent', severity: 'wrong', kind: 'look', app: 'Orders', where: 'the page', testers: ['t01'], steps: ['Open it'], suggestion: 'Say so', replayed: true, pictures: ['t01/001.jpg#100,60,50,20'] };
  assert.deepEqual(faultsOf(f, testers), []);
  const html = reportHtml({ date: 'today', testers, findings: [f], signs: [], comparison: [], notes: { well: ['It went'] } }, () => ({ src: 'data:image/jpeg;base64,xx', width: 1000, height: 600 }));
  assert.match(html, /left:10\.00%;top:10\.00%;width:5\.00%/);
  assert.match(html, /needs a yes first/);
  assert.match(html, /A &lt;b&gt;draft/);
  assert.match(html, /They thought it worked/);
  assert.match(html, /Get &lt;money&gt; back/);
  assert.match(html, /src="data:image/);
  assert.doesNotMatch(html, /https?:/);
});

const HAND = 'node C:/T/ut/hands.mjs';
await test('a tester may use their own hands and pictures, and is caught with anything else', () => {
  for (const ok of [`${HAND} t01 look`, `${HAND} t01 type 5 'a; rm b | c' --expect 'x > y'`, `node "C:/a b/hands.mjs" t01 click 3 --expect "it's open"`]) assert.ok(onlyHands(ok, 't01'), ok);
  for (const ok of [`cd /tmp 2>/dev/null; ${HAND} t01 look`, `${HAND} t01 back >/dev/null; ${HAND} t01 look 2>&1 || true`, `${HAND} t01 look 2>&1 | tail -5`, `${HAND} t01 look | sed -n '1,40p'`, `${HAND} t01 click 2 | head -n 20; ${HAND} t01 look`]) assert.ok(onlyHands(ok, 't01'), ok);
  for (const ok of [`cd C:/T/ut && node hands.mjs t01 type 5 'x && y' && node hands.mjs t01 click 3`, `cd "C:/a b/ut"; ${HAND} t01 look`, `${HAND} t01 click 2 && ${HAND} t01 look`]) assert.ok(onlyHands(ok, 't01'), ok);
  for (const no of [`${HAND} t01 look | tee x`, `${HAND} t01 look | sed -n '1w x'`, `${HAND} t01 look | head -5 secret.txt`, 'cd C:/T/ut', 'cd C:/T/ut && ls', 'cd C:/site && node hands.mjs t01 look', 'cd C:/T/ut && node hands.mjs t02 look', `node hands.mjs t01 look`, `${HAND} t01 look & cat x`, `${HAND} t01 look && ${HAND} t02 look`, 'cat x', `${HAND} t02 look`, `${HAND} t01 look; cat x`, `${HAND} t01 look && ls`, `${HAND} t01 type 5 "$(cat x)"`, `${HAND} t01 look > x`, `${HAND} serve`, `${HAND} t01 look\ncat x`, `cd C:/T/ut && cat hands.mjs`, '']) assert.ok(!onlyHands(no, 't01'), no);
  const use = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  const log = [use('Bash', { command: `${HAND} t01 look` }), use('Read', { file_path: 'C:\\run\\testers\\t01\\003.jpg' }), use('Read', { file_path: 'C:/run/testers/t01/prompt.md' }), use('SubagentHandback', {}), 'not json',
    use('Read', { file_path: 'C:/run/testers/t02/003.jpg' }), use('Read', { file_path: 'C:/site/orders/js/api.js' }), use('Grep', { pattern: 'x' })].join('\n');
  assert.deepEqual(cheatsIn(log, 't01', 'C:/run/testers/t01'), ['Read C:/run/testers/t02/003.jpg', 'Read C:/site/orders/js/api.js', 'Grep']);
});
await test('the guard before a tester\'s tools lets the same through', () => {
  const guard = (tool_name, tool_input) => spawnSync(process.execPath, [fileURLToPath(new URL('../tools/usability/only-hands.mjs', import.meta.url))], { input: JSON.stringify({ tool_name, tool_input }) }).status;
  assert.deepEqual([guard('Bash', { command: `${HAND} t01 look` }), guard('Bash', { command: 'ls' }), guard('Read', { file_path: 'C:\\r\\testers\\t01\\001.jpg' }), guard('Read', { file_path: 'C:/r/CLAUDE.md' }), guard('Grep', {})], [0, 2, 0, 2, 2]);
});

console.log(`${passed} passed`);
