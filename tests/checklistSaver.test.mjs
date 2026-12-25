/**
 * The Workbench checklist on the page (orders/js/projects/checklist.js): quick ticks and steps are all kept, whatever the
 * answers do: slow, in the wrong order, refused, or never arriving; and what someone else did shows up.
 *
 *   node tests/checklistSaver.test.mjs
 */
import assert from 'node:assert/strict';
import { checklistSaver, applyStep, checklistOf, checklistsUnsaved } from '../orders/js/projects/checklist.js';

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
const four = () => ['a', 'b', 'c', 'd'].map((id) => ({ id, text: id.toUpperCase(), done: false }));
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const shown = (s) => s.steps().map((c) => c.text + (c.done ? '✓' : '')).join(' ');
/** A database: each call takes the next of `waits` ms; `trouble(change)` may give an error to answer with instead. */
function database(waits = [], trouble = () => null) {
  const db = { list: four(), calls: [], open: 0, most: 0 };
  db.send = async (c) => {
    db.calls.push(c);
    db.most = Math.max(db.most, ++db.open);
    await later(waits.shift() ?? 1);
    db.open--;
    const err = trouble(c);
    if (err) throw new Error(err);
    db.list = applyStep(db.list, c);
    return db.list.map((s) => ({ ...s }));
  };
  return db;
}
const start = (db, on = {}) => {
  const s = checklistSaver(db.send, on);
  s.take(db.list, s.mark());
  return s;
};
const settled = async (s) => { for (let i = 0; i < 400 && s.unsaved(); i++) await later(5); };

console.log('Checklist, one step at a time');

await test('four quick ticks: shown at once, one call at a time, all saved, with the first answer the slowest', async () => {
  const db = database([60, 20, 5, 1]);
  const s = start(db);
  const seen = [];
  s.watch(() => { seen.push(shown(s)); });
  for (const id of ['a', 'b', 'c', 'd']) s.tick(id, true);
  assert.equal(shown(s), 'A✓ B✓ C✓ D✓');
  await settled(s);
  assert.deepEqual(db.list.map((c) => c.done), [true, true, true, true]);
  assert.equal(db.most, 1);
  assert.equal(db.calls.length, 4);
  assert.ok(seen.slice(4).every((x) => x === 'A✓ B✓ C✓ D✓'), `no tick flickers off while the answers come in: ${seen}`);
});

await test('steps added one after another keep their order, and one can be ticked before it is saved', async () => {
  const db = database([30, 1, 10, 1]);
  const s = start(db);
  s.add('Cut foam');
  s.add('Sand edges');
  s.tick(s.steps()[4].id, true);
  s.add('Paint');
  await settled(s);
  assert.deepEqual(db.list.slice(4).map((c) => [c.text, c.done]), [['Cut foam', true], ['Sand edges', false], ['Paint', false]]);
});

await test('a tick taken away again ends up off', async () => {
  const db = database([30, 1, 1]);
  const s = start(db);
  s.tick('a', true);
  s.tick('a', false);
  await settled(s);
  assert.equal(db.list[0].done, false);
  assert.equal(shown(s), 'A B C D');
});

await test('what someone else changed meanwhile is kept, and shows after the next answer', async () => {
  const db = database([10]);
  const s = start(db);
  s.tick('a', true);
  db.list = applyStep(applyStep(db.list, { kind: 'tick', id: 'b', done: true }), { kind: 'add', id: 'z', text: 'Theirs' });
  await settled(s);
  assert.equal(shown(s), 'A✓ B✓ C D Theirs');
});

await test('ticking a step someone else removed: it goes away, and the person is told', async () => {
  const db = database();
  const gone = [];
  const s = start(db, { gone: (c) => gone.push(c.id) });
  db.list = db.list.slice(1);
  s.tick('a', true);
  await settled(s);
  assert.deepEqual(gone, ['a']);
  assert.equal(shown(s), 'B C D');
});

await test('a refused change is taken back and said; the others are still saved', async () => {
  const db = database([], (c) => (c.id === 'b' || c.text === 'One too many' ? 'Not allowed.' : null));
  const refused = [];
  const s = start(db, { refused: (err, c) => refused.push([err.message, c.text || c.id]) });
  s.tick('a', true);
  s.tick('b', true);
  s.add('One too many');
  s.tick(s.steps()[4].id, true);   // …a tick on the step that is refused goes with it
  s.tick('c', true);
  await settled(s);
  assert.deepEqual(refused, [['Not allowed.', 'b'], ['Not allowed.', 'One too many']]);
  assert.equal(shown(s), 'A✓ B C✓ D');
  assert.deepEqual(db.list.map((c) => c.done), [true, false, true, false]);
});

await test('no connection: everything is kept and sent again in order, and it says so once', async () => {
  let down = true;
  const db = database([], () => (down ? 'TypeError: Failed to fetch' : null));
  let told = 0;
  const again = [];
  const s = start(db, { waiting: () => told++, wait: (fn) => again.push(fn) });
  s.tick('a', true);
  s.add('Paint');
  await later(20);
  s.tick('b', true);   // tries again at once, still nothing
  await later(20);
  assert.equal(told, 1);
  assert.equal(s.unsaved(), true);
  assert.equal(shown(s), 'A✓ B✓ C D Paint');
  assert.ok(db.list.every((c) => !c.done));
  down = false;
  again.at(-1)();
  await settled(s);
  assert.equal(db.list.map((c) => c.text + (c.done ? '✓' : '')).join(' '), 'A✓ B✓ C D Paint');
});

await test("the page drawn again from an older reading doesn't bring back what was changed since", async () => {
  const db = database();
  const s = start(db);
  const mark = s.mark();
  const old = db.list;
  s.tick('a', true);
  await settled(s);
  s.take(old, mark);
  assert.equal(shown(s), 'A✓ B C D');
  s.take(old, s.mark());   // a reading from after it is taken as it is
  assert.equal(shown(s), 'A B C D');
});

await test('a page that is gone is no longer drawn; the item keeps one saver', async () => {
  const db = database();
  const s = checklistOf('item-1', () => start(db));
  assert.equal(checklistOf('item-1', () => assert.fail('made twice')), s);
  let draws = 0;
  s.watch(() => { draws++; return false; });
  s.tick('a', true);
  assert.equal(checklistsUnsaved(), true);
  await settled(s);
  assert.equal(draws, 1);
  assert.equal(checklistsUnsaved(), false);
});

console.log(`\n${passed} passed`);
