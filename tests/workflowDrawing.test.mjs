/** Settings → Statuses as a drawing: what adding, moving and removing steps and arrows does, and that nothing is drawn over a step. */
import assert from 'node:assert/strict';
import { STARTS, NODE, startFrom, modeOf, tidy, layout, addStep, removeStep, placeStep, nudge, connect, repoint, rename, arrowBetween, problems, lostBy, startCustom, dropAt, hasRules } from '../orders/js/projects/flow.js';

let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } };
const names = (m) => m.statuses.map((s) => s.name);
const id = (m, name) => m.statuses.find((s) => s.name === name).id;
const pairs = (m) => m.transitions.map((t) => `${t.from_status ? m.statuses.find((s) => s.id === t.from_status).name : '*'}>${m.statuses.find((s) => s.id === t.to_status).name}`).sort();
const between = (m, a, z) => arrowBetween(m, id(m, a), id(m, z));

test('every start is a workflow with no dead ends, in the way of moving it says', () => {
  for (const s of STARTS) {
    const m = startFrom(s.key);
    assert.equal(modeOf(m), s.mode, s.key);
    assert.deepEqual(problems(m), { lost: [], stuck: [] });
  }
  assert.ok(between(startFrom('checked'), 'In Review', 'Done').no_self_approval);
});

test('a new step goes into the line, and the approval before Done stays before Done', () => {
  for (const mode of ['steps', 'custom']) {
    const m = startFrom('checked');
    const s = addStep(m, 'doing', mode, 'Test fit');
    tidy(m, mode);
    assert.deepEqual(names(m), ['To Do', 'In Progress', 'In Review', 'Test fit', 'Done']);
    assert.equal(between(m, 'Test fit', 'Done').name, 'Approve');
    assert.ok(between(m, 'Test fit', 'Done').require_approval);
    assert.ok(between(m, 'In Review', 'Test fit') && between(m, 'Test fit', 'In Review'));
    assert.ok(!between(m, 'In Review', 'Done'));
    removeStep(m, s.id);
    tidy(m, mode);
    assert.ok(between(m, 'In Review', 'Done').require_approval, 'taking it out again closes the line');
    assert.deepEqual(problems(m), { lost: [], stuck: [] });
  }
});

test('steps can be added first and last, and never get the same name', () => {
  const m = startFrom('empty');
  addStep(m, 'doing', 'custom'); addStep(m, 'doing', 'custom'); addStep(m, 'done', 'custom'); addStep(m, 'todo', 'custom');
  assert.deepEqual(names(m), ['To Do', 'New step 4', 'New step', 'New step 2', 'Done', 'New step 3']);
  assert.deepEqual(problems(m).lost, []);
});

test('an arrow is drawn once; its end moves with its rules, and a plain name follows', () => {
  const m = startFrom('request');
  const n = m.transitions.length;
  const t = connect(m, id(m, 'Reviewing'), id(m, 'Done'));
  assert.equal(t.name, 'Move to Done');
  assert.equal(connect(m, id(m, 'Reviewing'), id(m, 'Done')), t);
  assert.equal(connect(m, id(m, 'Done'), id(m, 'Done')), null);
  assert.equal(m.transitions.length, n + 1);
  t.require_comment = true;
  assert.ok(repoint(m, t, { to: id(m, 'Ready to pickup') }));
  assert.deepEqual([t.name, t.require_comment], ['Move to Ready to pickup', true]);
  assert.equal(repoint(m, t, { to: id(m, 'In Progress') }), false, 'there is one there already');
  assert.equal(repoint(m, t, { to: id(m, 'Reviewing') }), false, 'not to itself');
  const own = between(m, 'In Progress', 'Ready to pickup');
  assert.ok(repoint(m, own, { to: id(m, 'Done') }));
  assert.equal(own.name, 'Ready to pick up', 'a name someone wrote stays');
  assert.ok(repoint(m, t, { from: null }));
  assert.equal(t.from_status, null);
});

test('renaming a step renames the buttons named after it, not the others', () => {
  const m = startFrom('checked');
  rename(m, m.statuses[1], 'Making');
  assert.equal(between(m, 'To Do', 'Making').name, 'Move to Making');
  assert.equal(between(m, 'In Review', 'Making').name, 'Ask for changes');
  const grid = { statuses: m.statuses, transitions: [{ id: 'x', name: 'To Do → In Review', from_status: m.statuses[0].id, to_status: m.statuses[2].id }] };
  rename(grid, m.statuses[2], 'Checking'); rename(grid, m.statuses[0], 'New');
  assert.equal(grid.transitions[0].name, 'New → Checking');
});

test('changing how items move: rules that would go are named, and "My own" starts from step by step', () => {
  const m = startFrom('checked');
  assert.deepEqual(lostBy(m, 'free').map((t) => t.name).sort(), ['Approve', 'Ask for changes']);
  assert.deepEqual(lostBy(m, 'steps'), []);
  const free = startFrom('simple');
  free.transitions[2].require_approval = true;
  startCustom(free, 'free');
  assert.deepEqual(pairs(free), ['*>Done', 'Done>In Progress', 'In Progress>Done', 'In Progress>To Do', 'To Do>In Progress']);
  assert.ok(hasRules(arrowBetween(free, null, id(free, 'Done'))));
});

test('moving a step: by dropping it, or one place with the arrow keys', () => {
  const m = startFrom('request');
  const l = layout(m);
  const mid = (name) => l.pos[id(m, name)] + NODE.w / 2;
  assert.deepEqual(dropAt(m, l, id(m, 'Ready to pickup'), mid('Reviewing') - 5), { category: 'doing', n: 1 });
  assert.deepEqual(dropAt(m, l, id(m, 'Reviewing'), mid('Done') + 90), { category: 'done', n: 4 });
  assert.deepEqual(dropAt(m, l, id(m, 'Done'), 0), { category: 'todo', n: 0 });
  placeStep(m, id(m, 'Ready to pickup'), 'doing', 1);
  assert.deepEqual(names(m), ['Requested', 'Ready to pickup', 'Reviewing', 'In Progress', 'Done']);
  const first = m.statuses[1];
  nudge(m, first.id, -1);
  assert.equal(first.category, 'todo');
  nudge(m, first.id, -1);
  assert.equal(m.statuses[0], first);
  assert.equal(nudge(m, first.id, -1), false);
});

test('problems: steps nothing leads to, and steps nothing leaves', () => {
  const m = startFrom('request');
  m.transitions = m.transitions.filter((t) => t !== between(m, 'Requested', 'Reviewing'));
  assert.ok(problems(m).lost.some((s) => s.name === 'Reviewing'));
  assert.deepEqual(problems(m).stuck.map((s) => s.name), ['Requested']);
});

/** The straight pieces of an arrow, without its rounded corners. */
const pieces = (d) => {
  const out = []; let x = 0, y = 0;
  for (const [, c, rest] of d.matchAll(/([MVHQ])([^MVHQ]*)/g)) {
    const n = rest.trim().split(/\s+/).map(Number), [px, py] = [x, y];
    if (c === 'M') [x, y] = n; else if (c === 'H') [x] = n; else if (c === 'V') [y] = n; else [, , x, y] = n;
    if (c === 'H' || c === 'V') out.push([Math.min(px, x), Math.min(py, y), Math.max(px, x), Math.max(py, y)]);
  }
  return out;
};
test('the drawing: no arrow through a step, none on top of another, and all inside', () => {
  const full = startFrom('request');
  for (const a of full.statuses) for (const z of full.statuses) connect(full, a.id, z.id);
  full.transitions.push({ ...full.transitions[0], id: 'twice' });
  full.transitions.push({ id: 'any', name: 'Any', from_status: null, to_status: full.statuses[0].id });
  for (const m of [...STARTS.map((s) => startFrom(s.key)), full]) {
    const l = layout(m);
    const flat = [];
    for (const { d, t } of l.arrows) {
      for (const [x1, y1, x2, y2] of pieces(d)) {
        for (const x of Object.values(l.pos)) assert.ok(x2 <= x || x1 >= x + NODE.w || y2 <= l.base || y1 >= l.base + l.h, `${t.name} runs through a step`);
        assert.ok(x1 >= 0 && x2 <= l.width && y1 >= 28 && y2 <= l.height - 38, `${t.name} leaves the drawing`);
        if (y1 === y2) { assert.ok(!flat.some(([a, y, z]) => y === y1 && a < x2 && x1 < z), `${t.name} lies on another arrow`); flat.push([x1, y1, x2]); }
      }
    }
  }
  assert.equal(layout(full).arrows.length, 21);
  assert.equal(layout(startFrom('simple'), { arrows: false }).arrows.length, 0);
});

console.log(`${passed} passed`);
