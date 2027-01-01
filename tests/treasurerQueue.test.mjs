/**
 * What an approved order waits for, and the Treasurer's number in the menu, on Home and in the Inbox (shared/open-requests.js): what they can do now,
 * by the steps as they are set up in Finances. Without a database: a small stand-in answers the reads, as the database's rights would.
 *
 *   node tests/treasurerQueue.test.mjs
 */
import assert from 'node:assert/strict';
import { buyWords, toBuy, waitsFor } from '../shared/open-requests.js';
import { queueOf, rights } from '../orders/js/queue.js';
import { GROUPS, STANDARD_STEPS, groupOf, ledgerLines, nextStep, setLedgerSettings, stepForAll } from '../orders/js/ledger.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 14).join('\n    ')}`);
    process.exitCode = 1;
  } finally {
    setLedgerSettings({});
  }
}

const own = (key, label, counts = 'pipeline', more = {}) => ({ key, label, counts, ...more });
/** The standard steps with changes: hide(keys), and steps of the Treasurer's own put before another. */
const steps = ({ hide = [], put = [] } = {}) => {
  const list = STANDARD_STEPS.map(({ key, label }) => ({ key, label, hidden: hide.includes(key) }));
  for (const [step, before] of put) list.splice(list.findIndex((s) => s.key === before), 0, step);
  return { steps: list };
};
const line = (status, more = {}) => ({ kind: 'request', status, pay: '', ...more });
/** Like the database: finances says whether this person may read the purchases at all. */
function db({ requests = [], purchases = [], ledger, finances = true, season = '2026-2027', broken = '' }) {
  const tables = { requests, finance_purchases: finances ? purchases : [], app_settings: [{ key: 'general', value: { season } }, ...(ledger ? [{ key: 'ledger', value: ledger }] : [])] };
  return { from(table) {
    let rows = tables[table];
    const q = { select: () => q, eq: (c, v) => ((rows = rows.filter((r) => r[c] === v)), q), in: (c, v) => ((rows = rows.filter((r) => v.includes(r[c]))), q),
      then: (ok, bad) => Promise.resolve(broken === table ? { data: null, error: new Error('no answer') } : { data: rows, error: null }).then(ok, bad) };
    return q;
  } };
}
const approved = (...ids) => ids.map((id) => ({ id, status: 'Approved' }));
const at = (request_id, dept_status, more = {}) => ({ request_id, dept_status, season: '2026-2027', ...more });

console.log("The Treasurer's queue");
await test('the standard steps: to submit, then the department, then ready to order', () => {
  assert.deepEqual(['to_submit', 'sent', 'dept_approved'].map((s) => waitsFor(s)), ['to_submit', 'dept', 'ready']);
  assert.equal(waitsFor(undefined), 'to_submit', 'no line in Finances yet');
  assert.equal(waitsFor('a step that was removed'), 'to_submit');
});
await test('the steps as they are set up decide, not their names', () => {
  const quote = own('x1', 'Quote asked'), signed = own('x2', 'Dean signed');
  const more = steps({ put: [[quote, 'sent'], [signed, 'ordered']] });
  assert.deepEqual(['to_submit', 'x1', 'sent', 'dept_approved', 'x2'].map((s) => waitsFor(s, more)), ['to_submit', 'to_submit', 'dept', 'dept', 'ready']);
  const short = steps({ hide: ['dept_approved'] });
  assert.deepEqual(['to_submit', 'sent', 'dept_approved'].map((s) => waitsFor(s, short)), ['to_submit', 'ready', 'ready']);
  const none = steps({ hide: ['sent', 'dept_approved'] });
  assert.equal(waitsFor('to_submit', none), 'ready', 'no step with the department: order it');
  const bought = steps({ put: [[own('x3', 'Invoiced', 'spent'), 'ordered']] });
  assert.equal(waitsFor('dept_approved', bought), 'ready', 'a step that counts as bought is not one before it');
});
await test('ready to order is exactly where the next step is "ordered", and each line is in one list', () => {
  for (const ledger of [{}, steps({ put: [[own('x1', 'Quote asked'), 'sent'], [own('x2', 'Dean signed'), 'ordered']] }), steps({ hide: ['sent'] }), steps({ hide: ['dept_approved'] }), steps({ hide: ['to_submit', 'sent', 'dept_approved'] }),
    steps({ put: [[own('x1', 'Quote asked', 'pipeline', { hidden: true }), 'ordered']] })]) {
    setLedgerSettings(ledger);
    for (const key of ['to_submit', 'sent', 'dept_approved', ...(ledger.steps || []).filter((s) => s.key.startsWith('x')).map((s) => s.key)]) {
      const l = line(key);
      assert.equal(groupOf(l) === 'ready', nextStep(l).key === 'ordered', `${key} with ${JSON.stringify(ledger.steps?.map((s) => s.key + (s.hidden ? ' hidden' : '')))}`);
      assert.equal(GROUPS.filter(([k]) => k === groupOf(l)).length, 1);
    }
  }
});
await test('one button for the next step; a request is ordered on the request itself, a purchase of our own here; "mark all" only when all need the same', () => {
  const says = (l) => { const n = nextStep(l); return n && [n.label, n.onRequest]; };
  assert.deepEqual(says(line('to_submit')), ['Mark sent', false]);
  assert.deepEqual(says(line('sent')), ['Mark approved', false]);
  assert.deepEqual(says(line('dept_approved')), ['Mark ordered', true]);
  assert.deepEqual(says(line('dept_approved', { kind: 'own' })), ['Mark ordered', false]);
  assert.deepEqual(says(line('received', { pay: 'owed' })), ['Mark paid back', false]);
  assert.equal(stepForAll([line('to_submit'), line('to_submit', { kind: 'own' })]).label, 'Mark sent');
  assert.equal(stepForAll([line('to_submit'), line('sent')]), null);
});
await test('the number is what the Treasurer can do now: to submit and approved by the department, not what is with it, and not who is owed money', async () => {
  const requests = [...approved('a', 'b', 'c', 'd', 'e'), { id: 'paid', status: 'Received', already_paid: true }, { id: 'f', status: 'Ordered' }];
  const purchases = [at('b', 'to_submit'), at('c', 'sent'), at('d', 'dept_approved'), at('e', 'sent'), at('f', 'dept_approved'), at('paid', 'received')];
  const n = await toBuy(db({ requests, purchases }));
  assert.deepEqual(n, { buy: 3, sent: 2, other: false });
  assert.equal(buyWords(n), '3 requests to order, 2 already sent');
});
await test('the number is the lists of the Queue: the same lines, the same rule', async () => {
  const ledger = steps({ put: [[own('x1', 'Quote asked'), 'sent'], [own('x2', 'Dean signed'), 'ordered']] });
  const keys = ['to_submit', 'x1', 'sent', 'dept_approved', 'x2'], requests = keys.map((k) => ({ id: k, status: 'Approved', total: 1 }));
  const purchases = [...keys.map((k) => at(k, k, { id: `p${k}` })), { id: 'o1', request_id: null, dept_status: 'to_submit', season: '2026-2027' }, { id: 'o2', request_id: null, dept_status: 'sent', season: '2026-2027' }];
  setLedgerSettings(ledger);
  const list = ledgerLines({ requests, purchases }).map(groupOf);
  const n = await toBuy(db({ requests, purchases, ledger }), { own: true });
  assert.equal(n.buy, list.filter((g) => ['ready', 'to_submit'].includes(g)).length);
  assert.equal(n.sent, list.filter((g) => g === 'dept').length);
});
await test('purchases added in Finances count for who changes Finances: this season\'s, until they are bought', async () => {
  const purchases = [at('a', 'sent'), at(null, 'to_submit'), at(null, 'dept_approved'), at(null, 'sent'), at(null, 'ordered'), at(null, 'to_submit', { season: '2025-2026' })];
  const base = { requests: approved('a'), purchases };
  const n = await toBuy(db(base), { own: true });
  assert.deepEqual(n, { buy: 2, sent: 2, other: true });
  assert.equal(buyWords(n), '2 purchases to order, 2 already sent');
  assert.deepEqual(await toBuy(db(base)), { buy: 0, sent: 1, other: false }, 'who only orders or only looks at Finances: requests');
  assert.deepEqual(await toBuy(db({ purchases }), { own: true }), { buy: 2, sent: 1, other: true }, 'also with no request at all');
});
await test('who orders but may not see Finances: every approved request is to order, and nothing about its step or the purchases is said', async () => {
  const purchases = [at('a', 'sent'), at('b', 'dept_approved'), at(null, 'to_submit')];
  assert.deepEqual(await toBuy(db({ requests: approved('a', 'b', 'c'), purchases, finances: false })), { buy: 3, sent: 0, other: false });
  assert.deepEqual(await toBuy(db({ requests: [], finances: false })), { buy: 0, sent: 0, other: false });
});
await test('a read that fails is not a number of 0', async () => {
  for (const broken of ['requests', 'finance_purchases', 'app_settings']) await assert.rejects(toBuy(db({ requests: approved('a'), broken })), /no answer/);
});
await test('the words: one, several, and what is 0 left out', () => {
  assert.deepEqual([{ buy: 1, sent: 0 }, { buy: 0, sent: 1 }, { buy: 0, sent: 0 }, { buy: 1, sent: 0, other: true }].map(buyWords), ['1 request to order', '1 request already sent', '', '1 purchase to order']);
});

const PEOPLE = {
  treasurer: ['finances.view', 'finances.edit', 'request.order', 'request.review'],
  'orders, no Finances': ['request.order'],
  'orders, looks at Finances': ['request.order', 'finances.view'],
  'approves, changes Finances': ['request.review', 'finances.edit'],
  'approves, looks at Finances': ['request.review', 'finances.view'],
  'approves only': ['request.review'],
};
const of = (who, schema = 193) => rights((p) => PEOPLE[who].includes(p), schema);
await test('who sees steps and money owed, and who has which button', () => {
  const yes = (who) => Object.entries(of(who)).filter(([, v]) => v).map(([k]) => k).sort().join(' ');
  assert.equal(yes('treasurer'), 'notes orders own pays sees steps');
  assert.equal(yes('orders, no Finances'), 'orders');
  assert.equal(yes('orders, looks at Finances'), 'notes orders sees steps');
  assert.equal(yes('approves, changes Finances'), 'own pays sees steps');
  assert.equal(yes('approves, looks at Finances'), 'sees');
  assert.equal(yes('approves only'), '');
  assert.equal(of('treasurer', 148).pays, false, 'before the database knows paying back');
});
await test('the page: owed money and steps only for who sees Finances, purchases added there only for who changes them', () => {
  const r = (id, status, more = {}) => ({ id, status, request_number: `SG27-${id}`, title: id, total: 10, vendors: ['Shop'], season: '2026-2027', created_at: '2026-11-01T15:00:00Z', ...more });
  const requests = [r('new', 'Approved'), r('sent', 'Approved'), r('ok', 'Approved', { season: '2025-2026' }), r('way', 'Ordered'), r('mine', 'Received', { already_paid: true, paid_by_name: 'Member A' }),
    r('part', 'Received', { already_paid: true }), r('card', 'Received', { already_paid: true, team_card: true }), r('done', 'Received', { already_paid: true, paid_back_on: '2026-11-02' }), r('here', 'Received')];
  const extra = (id, dept_status, more = {}) => ({ id, request_id: null, dept_status, season: '2026-2027', description: id, amount: 5, ...more });
  const purchases = [{ id: 'l1', ...at('sent', 'sent') }, { id: 'l2', ...at('ok', 'dept_approved') }, extra('glue', 'to_submit'), extra('tape', 'ordered'), extra('rope', 'received'), extra('old', 'to_submit', { season: '2025-2026' }),
    extra('refund', 'received', { amount: -4, refund: { request_id: 'part', number: 'SG27-part', status: 'Received' } })];
  const page = (who, got = purchases) => {
    const out = {};
    for (const x of queueOf({ requests, purchases: of(who).sees ? got : null, season: '2026-2027', may: of(who), today: '2026-11-09' })) (out[x.group] ||= []).push(x.r.title);
    return out;
  };
  assert.deepEqual(page('treasurer'), { to_submit: ['new', 'glue'], dept: ['sent'], ready: ['ok'], way: ['way', 'tape'], owed: ['mine', 'part'] });
  assert.deepEqual(page('approves, changes Finances'), page('treasurer'));
  for (const who of ['orders, looks at Finances', 'approves, looks at Finances']) assert.deepEqual(page(who), { to_submit: ['new'], dept: ['sent'], ready: ['ok'], way: ['way'], owed: ['mine', 'part'] }, who);
  for (const who of ['orders, no Finances', 'approves only']) assert.deepEqual(page(who), { ready: ['new', 'sent', 'ok'], way: ['way'] }, who);
  assert.deepEqual(page('treasurer', null), { ready: ['new', 'sent', 'ok'], way: ['way'] }, 'the purchases could not be read: no step is made up');
  const owed = queueOf({ requests, purchases, season: '2026-2027', may: of('treasurer'), today: '2026-11-09' }).filter((x) => x.group === 'owed').map((x) => x.l.owed);
  assert.deepEqual(owed, [10, 6], 'less what the shop gave back');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
