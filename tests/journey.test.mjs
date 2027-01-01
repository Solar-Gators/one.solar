/**
 * The words and the steps for where a request is (orders/js/journey.js), in every state it can be in.
 *   node --test tests/journey.test.mjs
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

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

const storage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.assign(globalThis, { sessionStorage: storage, localStorage: storage, location: { search: '', hash: '#/x', origin: 'http://x', pathname: '/' } });
registerHooks({   // the pages' connection to the database: not needed for words
  resolve: (spec, ctx, next) => (/(^|\/)supabase\.js$/.test(spec) ? { url: 'data:text/javascript,export const supabase = null, isConfigured = true, siteUrl = () => "";', shortCircuit: true } : next(spec, ctx)),
});
const { steps, whereNow, nextWords, approver, whatIs, daysOnTheWay, firstName } = await import('../orders/js/journey.js');

const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const moment = (n) => new Date(Date.now() + n * 864e5).toISOString();
const base = { id: 'r1', request_number: 'SG27-1', requester: 'Mel Member', created_by: 'mel', created_at: moment(-9), items: [{ item_name: 'Hall sensor', quantity: 4 }, { item_name: 'Kit', quantity: 1 }], approvals: [], events: [], vendors: ['Digi-Key'], order: null, latest_approval: null };
const said = (approver, decision, comment = '', approver_id = approver) => ({ approver, approver_id, decision, comment, created_at: moment(-3) });
const make = (x) => { const r = { ...base, ...x }; r.latest_approval = r.approvals.at(-1) || null; return r; };
const WHO = { people: [], names: { lee: 'Lee Lead', kim: 'Kim Chief' }, buyer: 'Vic Chek' };
const names = (r, who = WHO) => steps(r, who).steps.map((s) => s.name);
const text = (html) => html.replace(/<[^>]*>/g, '');

await test('one approver is named, several are the role', () => {
  const one = make({ status: 'Submitted', standing: { anyone: true, can: ['lee'] } });
  assert.deepEqual(approver(one, WHO), { name: 'Lee Lead' });
  assert.equal(whereNow(one, WHO).text, 'Lee is approving it');
  const several = make({ status: 'Submitted', standing: { anyone: true, can: ['lee', 'kim'] } });
  assert.deepEqual(approver(several, WHO), { role: 'A Chief Engineer' });
  assert.equal(whereNow(several, WHO).text, 'A Chief Engineer approves it');
  assert.equal(whereNow(several, WHO).name, undefined);
  // the names couldn't be read: the role again, never "undefined"
  assert.equal(whereNow(one, undefined).text, 'A Chief Engineer approves it');
  assert.match(nextWords(one, undefined).html, /a Chief Engineer approves it, or asks for a fix\. Then the Treasurer buys it\./);
});

await test('two who both have to approve are two steps; who said yes comes first', () => {
  const plan = { type: 'people', needAll: true, people: ['kim', 'lee'], submitted_at: '2026-01-01T00:00:00Z' };
  const r = make({ status: 'Submitted', approval_plan: plan, approvals: [said('Lee Lead', 'approve', '', 'lee')] });
  const s = steps(r, WHO);
  assert.deepEqual(s.steps.map((x) => x.name), ['Sent', 'Approved', 'Approval', 'Ordered', 'Arrived']);
  assert.equal(s.now, 'kim');
  assert.equal(whereNow(r, WHO).text, 'Kim is approving it');
  const three = make({ status: 'Submitted', approval_plan: { ...plan, people: ['kim', 'lee', 'pat'] }, approvals: r.approvals });
  assert.deepEqual(names(three), ['Sent', 'Approval', 'Ordered', 'Arrived']);
  assert.match(steps(three, WHO).steps[1].subHtml, /1 of 3 said yes/);
  assert.match(nextWords(three, WHO).html, /2 people have to approve it/);
});

await test('on the way: how long, how much of it came, and slow after two weeks', () => {
  const r = make({ status: 'Ordered', order: { order_date: day(-5) }, approvals: [said('Lee Lead', 'approve')] });
  assert.equal(daysOnTheWay(r), 5);
  assert.deepEqual([whereNow(r).text, whereNow(r).done, whereNow(r).of, whereNow(r).slow], ['On the way, 5 days so far', 3, 4, false]);
  assert.equal(whereNow({ ...r, order: { order_date: day(0) } }).text, 'On the way');
  assert.equal(whereNow({ ...r, order: { order_date: day(-15) } }).slow, true);
  const part = { ...r, items: [{ ...r.items[0], arrived_on: day(-1) }, r.items[1]] };
  assert.equal(whereNow(part).text, '1 of 2 here');
  assert.deepEqual(names(part), ['Sent', 'Approved', 'Ordered', 'Partly here']);
  assert.match(nextWords(part).html, /the rest comes to the receiving room/);
});

await test('sent back, rejected and cancelled: where it stopped, and the words said about it', () => {
  const back = make({ status: 'Changes Requested', approvals: [said('Lee Lead', 'request_changes', 'Use <3 mm>')] });
  assert.equal(steps(back).back, true);
  assert.equal(whereNow(back).back, true);
  assert.equal(whereNow(back).text, 'Back with Mel');
  assert.match(nextWords(back).html, /Use &lt;3 mm&gt;/);
  assert.match(nextWords(back).html, /Mel fixes it and sends it again/);
  const no = make({ status: 'Rejected', approvals: [said('Lee Lead', 'reject', 'We have some')] });
  assert.deepEqual(names(no), ['Sent', 'Rejected']);
  assert.match(nextWords(no).html, /We have some/);
  const events = [{ kind: 'cancelled', actor_name: 'Vic Chek', note: 'Sold out', created_at: moment(-1) }];
  assert.deepEqual(names(make({ status: 'Cancelled', events, approvals: [said('Lee Lead', 'approve')] })), ['Sent', 'Approved', 'Cancelled']);
  const late = make({ status: 'Cancelled', events, order: { order_date: day(-4) }, approvals: [said('Lee Lead', 'approve')] });
  assert.deepEqual(names(late), ['Sent', 'Approved', 'Ordered', 'Cancelled']);
  assert.match(nextWords(late).html, /Sold out/);
});

await test('its receipt was handed in (197): the department has it since then, and there is nothing left to do', () => {
  const r = make({ status: 'Received', already_paid: true, approvals: [said('Lee Lead', 'approve')], order: { order_date: day(-5) }, handed_in_on: day(-2) });
  assert.deepEqual(names(r), ['Sent', 'Approved', 'With the department', 'Paid back']);
  assert.equal(steps(r).now, 'dept');
  assert.match(whereNow(r).text, /^With the department since /);
  assert.deepEqual(names({ ...r, paid_back_on: day(0) }), ['Sent', 'Approved', 'With the department', 'Paid back']);
});

await test('somebody paid for it themself: it ends at "Paid back" and is never on the way', () => {
  const r = make({ status: 'Received', already_paid: true, approvals: [said('Lee Lead', 'approve')], order: { order_date: day(-2) } });
  assert.deepEqual(names(r), ['Sent', 'Approved', 'Paid back']);
  assert.deepEqual([whereNow(r).text, whereNow(r).done, whereNow(r).of], ['To be paid back', 2, 3]);
  assert.match(nextWords(r).html, /pays Mel back/);
  assert.equal(nextWords(r, WHO, { owed: 0 }), null);   // the shop refunded all of it
  const done = { ...r, paid_back_on: day(-1) };
  assert.match(whereNow(done).text, /^Paid back /);
  assert.equal(nextWords(done), null);
  assert.deepEqual(names(make({ status: 'Submitted', already_paid: true })), ['Sent', 'Approval', 'Paid back']);
});

await test('the rest: what is bought, a draft, and what is here', () => {
  assert.equal(whatIs(base), '4 × Hall sensor and 1 more item');
  assert.equal(whatIs({ items: [{ item_name: 'Kit', quantity: 1 }] }), 'Kit');
  assert.equal(whatIs({ items: [{}] }), '');
  assert.equal(firstName('  Lee  Lead'), 'Lee');
  assert.equal(whereNow(make({ status: 'Draft' })).text, 'Not sent yet');
  assert.equal(whereNow(make({ status: 'Approved' }), WHO).text, 'Vic is buying it');
  assert.equal(whereNow(make({ status: 'Approved' })).text, 'The Treasurer buys it');
  const here = make({ status: 'Received', order: { order_date: day(-9), received_date: day(-2) } });
  assert.match(whereNow(here).text, /^Here since /);
  assert.equal(nextWords(here), null);
  assert.equal(text(steps(here).steps[3].name), 'Arrived');
});

console.log(`${passed} passed`);
