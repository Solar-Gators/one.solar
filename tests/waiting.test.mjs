/**
 * "Waiting on you" (shared/waiting.js): what each line of my_inbox() says, the group it is in and what comes first, the same on Today
 * and in the Inbox. Without a database: a small stand-in answers the reads.
 *
 *   node tests/waiting.test.mjs
 */
import assert from 'node:assert/strict';
import { teamToday } from '../shared/look.js';
import { requestWay } from '../shared/open-requests.js';
import * as w from '../shared/waiting.js';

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

const day = (n) => new Date(Date.parse(`${teamToday()}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const line = (app, kind, title, note, href, more = {}) => ({ app, kind, title, note, href, count: null, due: null, urgent: false, ...more });
const item = (key, title, due) => line('projects', 'item', `${key} · ${title}`, 'Workbench · due', `projects/#/projects/item/${key}`, { due: day(due), urgent: due < 0 });
/** A database that answers with these rows, filtered by eq, neq, in and is; reads counts what was asked. */
function db(tables, { rpcs = {}, broken = [] } = {}) {
  const reads = [];
  return {
    reads,
    rpc: async (fn) => { reads.push(fn); return { data: rpcs[fn] ?? null, error: broken.includes(fn) ? { message: 'x' } : null }; },
    from(table) {
      reads.push(table);
      let rows = tables[table] || [];
      const q = { select: () => q, order: () => q, limit: () => q, eq: (c, v) => ((rows = rows.filter((r) => r[c] === v)), q), neq: (c, v) => ((rows = rows.filter((r) => r[c] !== v)), q),
        in: (c, v) => ((rows = rows.filter((r) => v.includes(r[c]))), q), is: (c, v) => ((rows = rows.filter((r) => (r[c] ?? null) === v)), q),
        then: (ok, bad) => Promise.resolve(broken.includes(table) ? { data: null, error: { message: 'x' } } : { data: rows, error: null }).then(ok, bad) };
      return q;
    },
  };
}
const mine = (id, key, more = {}) => ({ id, key, owner_id: 'me', category: 'todo', type_id: 'task', ...more });
const theirs = (id, title, more = {}) => ({ id, title, owner_id: 'sam', category: 'todo', ...more });
const move = (more = {}) => ({ status: 'To Do', blocked: false, blocked_reason: '', waits_on: null, ...more });
const read = (base, inbox, moves = {}, more = {}) => w.waitingRows(base, 'me', inbox, w.readNear(base, 'me'), { moves: async () => new Map(Object.entries(moves)), ...more });

console.log('Waiting on you');
await test('the order: late and holding someone up, late, your answers (who waits first), then what is coming up; what is blocked is last in its group and never the first', async () => {
  const base = db({ pm_items: [mine('1', 'A-1'), mine('2', 'A-2'), mine('3', 'A-3'), mine('4', 'A-4'), mine('5', 'A-5'), theirs('9', 'Fan mount')],
    pm_types: [{ id: 'task', name: 'Task', level: 1 }], pm_deps: [{ from_item: '2', to_item: '9' }] });
  const inbox = [item('A-1', 'Older', -9), item('A-2', 'Holds Sam up', -1), item('A-3', 'Stuck', -20), item('A-4', 'Next week', 6), item('A-5', 'Tomorrow', 1),
    line('events', 'rsvp', 'Are you coming? Meeting', 'Events · Tue', 'events/#/events/e/1', { due: day(2) }), line('orders', 'queue', '3 requests to approve', 'Orders › Queue › To approve', 'orders/#/approvals', { count: 3 }),
    line('orders', 'queue', '2 orders awaiting delivery', 'Orders › Queue › Awaiting delivery', 'orders/#/treasurer', { count: 2 })];
  const { rows } = await read(base, inbox, { 'A-3': move({ blocked: true, blocked_reason: 'the connectors' }), 'A-1': move(), 'A-2': move(), 'A-4': move(), 'A-5': move() });
  assert.deepEqual(rows.map((r) => [r.group, r.title]), [['late', 'Holds Sam up'], ['late', 'Older'], ['late', 'Stuck'], ['answer', '3 requests to approve'], ['answer', 'Are you coming? Meeting'],
    ['soon', 'Tomorrow'], ['soon', 'Next week'], ['soon', '2 orders on the way']]);
  assert.equal(w.nextUp(rows).title, 'Holds Sam up');
  assert.equal(w.nextUp(rows.filter((r) => r.title === 'Stuck')), null, 'blocked: nothing to start on');
  assert.equal(w.nextUp(rows.filter((r) => /on the way/.test(r.title))), null, 'waiting for a delivery is not something to start');
  assert.equal(rows[2].line, 'Waiting on: the connectors');
  assert.match(rows.at(-1).href, /show=delivery$/);
});

await test('who is held up: only other people\'s unfinished work counts; one, two and more are said in words', async () => {
  const base = db({ pm_items: [mine('1', 'A-1'), theirs('a', 'Box'), theirs('b', 'Fan'), theirs('c', 'Lid'), theirs('d', 'Done one', { category: 'done' }), theirs('e', 'Put away', { archived_at: 'x' }),
    theirs('f', 'Nobody\'s', { owner_id: null }), theirs('g', 'My own', { owner_id: 'me' })], pm_deps: 'abcdefg'.split('').map((to) => ({ from_item: '1', to_item: to })) });
  const [r] = (await read(base, [item('A-1', 'Drawing', 1)], { 'A-1': move() })).rows;
  assert.deepEqual(r.holding, ['Box', 'Fan', 'Lid']);
  assert.equal(r.line, '3 others wait for it');
  assert.equal(w.heldWords(r), "Three others can't go on until it's done: Box, Fan and 1 more.");
  assert.equal(w.heldWords({ holding: ['Box', 'Fan'] }), "Two others can't go on until it's done: Box and Fan.");
  assert.equal(w.heldWords({ holding: ['Box'] }), "Box can't go on until it's done.");
});

await test('a project or a milestone is never what to start on', async () => {
  const base = db({ pm_items: [mine('1', 'A-1', { type_id: 'proj' }), mine('2', 'A-2', { type_id: 'mile' }), mine('3', 'A-3')], pm_types: [{ id: 'proj', name: 'Project', level: 0 }, { id: 'mile', name: 'Milestone', level: 1, is_milestone: true }, { id: 'task', name: 'Task', level: 1 }] });
  const { rows } = await read(base, [item('A-1', 'Pack', -3), item('A-2', 'First drive', -2), item('A-3', 'Weld', 3)]);
  assert.equal(w.nextUp(rows).title, 'Weld');
  assert.deepEqual(rows.map((r) => r.tile), ['group', 'milestone', 'task']);
});

await test('my requests: sent back says who and what, its date is when it is needed, and neither it nor a draft is ever late', async () => {
  const q = (n, status, needed, more = {}) => ({ id: n, request_number: n, title: n, status, needed_by: needed, created_by: 'me', requester: 'Mel Example', request_items: [], approvals: [], ...more });
  const base = db({ requests: [q('S-1', 'Changes Requested', day(3), { approvals: [{ decision: 'approve', approver: 'Old Yes', created_at: '1' }, { decision: 'request_changes', approver: 'Lee Example', comment: 'The link is for 6 mm.', created_at: '2' }] }),
    q('S-2', 'Changes Requested', day(-4)), q('S-3', 'Draft', day(-4)), q('S-4', 'Received', day(-9))] });
  const back = (n) => line('orders', 'request', n, `${n} · sent back: make the changes and resubmit`, `orders/#/requests/${n}`, { due: day(-8), urgent: true });
  const { rows, requests } = await read(base, [back('S-1'), back('S-2'), line('orders', 'request', 'S-3', 'S-3 · draft: not submitted yet', 'orders/#/requests/S-3', { due: day(-8) })]);
  const by = Object.fromEntries(rows.map((r) => [r.title, r]));
  assert.deepEqual([by['S-1'].group, by['S-1'].due, by['S-1'].line], ['answer', day(3), 'Lee sent it back: The link is for 6 mm.']);
  assert.deepEqual([by['S-2'].group, by['S-2'].due], ['answer', null]);
  assert.deepEqual([by['S-3'].group, by['S-3'].due, by['S-3'].line], ['soon', null, 'Draft: not sent yet']);
  assert.deepEqual(requests.map((r) => r.request_number), ['S-1', 'S-2', 'S-3'], 'finished ones are left out');
});

await test('a request that only I can approve comes with its details, and names nobody the database did not', async () => {
  const base = db({ requests: [{ id: 'r', request_number: 'S-9', status: 'Submitted', needed_by: day(1), created_by: 'sam', requester: 'Sam Example', request_items: [], approvals: [] }] }, { rpcs: { requests_waiting: { r: { mine: true, anyone: false, people: ['me'], missing: [] } } } });
  const [r] = (await read(base, [line('orders', 'request', 'Fuses', 'S-9 · needs your approval', 'orders/#/requests/S-9', { due: day(1) })])).rows;
  assert.deepEqual([r.group, r.holds, r.line, r.request.way.text], ['answer', true, 'Sam Example asks for your approval', 'You decide']);
});

await test('when the reads around it fail, every line is still there, in order, with the database\'s words', async () => {
  const base = db({}, { broken: ['pm_items', 'requests', 'pm_deps', 'pm_types', 'profiles', 'requests_waiting'] });
  const { rows, requests } = await read(base, [item('A-1', 'Drawing', 2), line('evals', 'eval', 'Finish your self-evaluation', 'Solar Evals · Fall 2026 · draft', 'evals/#/evals/1', { due: day(-30) }), item('A-2', 'Older', -2)]);
  assert.deepEqual(rows.map((r) => r.title), ['Older', 'Drawing', 'Finish your self-evaluation']);
  assert.equal(rows[2].line, 'Fall 2026 · draft');
  assert.equal(rows[2].due, null, 'the day it was last changed is not a due date');
  assert.equal(requests, null);
});

await test('no read for each line: ten items take as many reads as one', async () => {
  const many = (n) => { const base = db({ pm_items: [...Array.from({ length: n }, (_, i) => mine(`${i}`, `A-${i}`)), theirs('x', 'Box')], pm_deps: Array.from({ length: n }, (_, i) => ({ from_item: `${i}`, to_item: 'x' })) });
    return read(base, Array.from({ length: n }, (_, i) => item(`A-${i}`, `T${i}`, i)), {}, { steps: true }).then(() => base.reads.length); };
  assert.equal(await many(10), await many(1));
});

await test('how far a request is and who has it, for every status', () => {
  const items = [{ vendor: 'Mouser' }, { vendor: 'Mouser' }];
  const say = (status, more = {}, opts = {}) => { const x = requestWay({ status, created_by: 'me', requester: 'Mel Example', request_items: items, ...more }, { me: 'me', ...opts }); return `${x.done}/${x.of} ${x.text}`; };
  const names = new Map([['lee', 'Lee Example']]);
  assert.deepEqual([say('Draft'), say('Changes Requested'), say('Changes Requested', { created_by: 'sam', requester: 'Sam Example' }), say('Submitted'),
    say('Submitted', {}, { standing: { anyone: true, can: ['lee'], people: [], missing: [] }, names }), say('Submitted', { approval_plan: { needAll: true } }, { standing: { anyone: false, people: ['a', 'b', 'c'], missing: ['a', 'b'] } }),
    say('Submitted', {}, { standing: { anyone: false, people: ['a', 'b'], missing: [] } }), say('Submitted', {}, { standing: { mine: true } }), say('Approved'), say('Ordered'), say('Ordered', { request_items: [{ vendor: 'A' }, { vendor: 'B' }] }),
    say('Ordered', { request_items: [{ arrived_on: 'x' }, {}] }), say('Submitted', { already_paid: true })],
  ['0/4 Not sent yet', '0/4 Back with you', '0/4 Back with Sam', '1/4 A Chief Engineer approves it', '1/4 Lee is approving it', '1/4 2 people approve it', '1/4 One of 2 people approves it', '1/4 You decide', '2/4 The Treasurer buys it',
    '3/4 On the way from Mouser', '3/4 On the way', '3/4 1 of 2 here', '1/3 A Chief Engineer approves it']);
  assert.equal(requestWay({ status: 'Rejected' }).stopped, true);
  assert.match(w.wayHtml({ done: 0, of: 4, text: '<b>', icon: 'cart' }), /&#60;b&#62;/);
});

console.log(`${passed} passed`);
