/**
 * Undo after Approve and after Mark as Ordered: only whoever did it, for a few seconds, and only while nothing happened to the request since. The
 * messages about it (email, Teams, push and the line in the Inbox) wait that long and never go out if it was undone. Everything goes back as it was.
 *
 *   node tests/undoSteps.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one, all } = t;
/** As this person; what the test does itself after that is nobody's. */
const nobody = (fn) => async (...args) => { try { return await fn(...args); } finally { await db.query(`select set_config('request.jwt.claim.sub', '', false)`); } };
const by = nobody(t.by), good = nobody(t.good), confirm = nobody(t.confirm);
const { test, done } = tests('Undo after Approve and Mark as Ordered');
const J = JSON.stringify;
const ada = await t.person('Ada Admin', ['member', 'admin']);
const tia = await t.person('Tia Treasurer', ['member', 'treasurer']);
const tom = await t.person('Tom Treasurer', ['member', 'treasurer']);
const cam = await t.person('Cam Chief', ['member', 'ce']);
const cora = await t.person('Cora Chief', ['member', 'ce']);
const lee = await t.person('Lee Lead', ['member', 'subsystem_lead']);
const mel = await t.person('Mel Member', ['member']);
const will = await t.person('Will Watcher', ['member']);
const gus = await t.person('Gus Guest', ['guest']);
const gia = await t.person('Gia Gone', ['alumni']);
const both = { email: true, teams: true, push: true };
const events = Object.fromEntries(['submitted', 'approved', 'ready_to_order', 'ordered', 'request_update', 'cancelled', 'changes_requested'].map((k) => [k, both]));
const setUp = (more = {}) => db.query(`insert into app_settings (key, value) values ('notifications', $1) on conflict (key) do update set value = excluded.value`, [{ enabled: true, approvalDelayMinutes: 0, push: { on: true }, events, ...more }]);
await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
await setUp();
await by(mel, 'push_add_device', 'https://fcm.googleapis.com/fcm/send/mel', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', 'Edge');

const day = async (n) => (await one(`select to_char(os_today() + $1::int, 'YYYY-MM-DD') as d`, [n])).d;
async function order(more = {}) {
  const r = { title: 'Bolts', requester: 'Mel Member', subsystem: 'Aero', priority: 'Normal', needed_by: await day(20), justification: 'For the car', ...more };
  const items = J([{ item_name: 'Bolts', vendor: 'Shop', quantity: '2', unit_price: '20', shipping_cost: '5' }]);
  const n = await by(mel, 'save_request', null, J(r), items, 'draft');
  const { id } = await one('select id from requests where request_number = $1', [n]);
  if (r.already_paid) await by(mel, 'add_attachment', 'request', id, `request/${id}/slip.jpg`, null, 'slip.jpg', 9, 'image/jpeg', '');
  await by(mel, 'save_request', id, J(r), items, 'submit');
  await db.query('insert into request_watchers (request_id, user_id, added_by) values ($1, $2, $2)', [id, will]);
  return { id, n };
}
const status = async (id) => (await one('select status from requests where id = $1', [id])).status;
const approve = (who, id, note = '') => by(who, 'review_request', id, 'approve', note);
const ordered = (who, id, number = 'T-1') => by(who, 'mark_ordered', id, null, number, 'Two boxes');
const undo = (who, id) => by(who, 'undo_request_step', id);
/** The time passes. */
async function later(seconds = 16) {
  await db.query(`update request_undos set until = until - make_interval(secs => $1), done_at = done_at - make_interval(secs => $1)`, [seconds]);
  await db.query(`update notification_outbox set send_after = send_after - make_interval(secs => $1), due_at = due_at - make_interval(secs => $1), created_at = created_at - make_interval(secs => $1)`, [seconds]);
  await db.query(`update os_notices set created_at = created_at - make_interval(secs => $1)`, [seconds]);
  await db.query(`update request_events set created_at = created_at - make_interval(secs => $1)`, [seconds]);
}
/** What the senders of email, Teams and push would take now. */
async function out() {
  const mail = (await all('select event, channel, recipient_id from claim_notifications(50)')).map((m) => `${m.event} ${m.channel} ${m.recipient_id === mel ? 'Mel' : m.recipient_id === will ? 'Will' : 'other'}`);
  for (let p; (p = (await one('select claim_push() as r')).r);) { mail.push(`${p.event} push`); await db.query('select finish_push($1, true)', [p.id]); }
  return mail.sort();
}
const about = (list, event) => list.filter((m) => m.startsWith(event));
const inbox = async (who) => (await by(who, 'my_updates')).items.filter((x) => /orders\/#\/requests/.test(x.href)).map((x) => x.title);
const empty = async () => { await db.exec(`delete from notification_outbox; delete from os_notices`); };
/** Everything about the request and the money, except the moment it was last saved. */
const picture = async (id) => J([
  await one(`select to_jsonb(r) - 'updated_at' - 'updated_by' as x from requests r where id = $1`, [id]),
  ...await Promise.all(['request_items', 'order_information', 'approvals', 'request_events', 'finance_purchases', 'cost_changes', 'request_watchers'].map((name) => all(`select to_jsonb(x) as x from ${name} x where request_id = $1 order by to_jsonb(x)::text`, [id]))),
  await all('select to_jsonb(n) as x from os_notices n order by id'),
  await all(`select * from budget_counted('subsystem', current_season(), null) order by 1`),
  await by(tia, 'orders_to_do'),
]);

await test('Approve: nobody is told while it can be undone, and then everybody who always was', async () => {
  await empty();
  const a = await order();
  await out();
  await approve(cam, a.id);
  assert.equal(await status(a.id), 'Approved');
  assert.deepEqual(about(await out(), 'approved'), [], 'nothing goes early');
  assert.deepEqual(await inbox(mel), []);
  assert.equal((await by(mel, 'my_updates')).unread, 0);
  await by(mel, 'my_updates_read', null);   // "mark all read" doesn't swallow the line that is still coming
  await later();   // with every page closed
  const sent = await out();
  assert.deepEqual(about(sent, 'approved'), ['approved email Mel', 'approved push', 'approved teams Mel']);
  assert.deepEqual(about(sent, 'request_update'), ['request_update email Will', 'request_update teams Will']);
  assert.ok(about(sent, 'ready_to_order').length >= 4);
  assert.match((await inbox(mel))[0], /was approved/);
  assert.equal((await by(mel, 'my_updates')).unread, 1);
  await assert.rejects(undo(cam, a.id), /too late/);
  assert.equal(await status(a.id), 'Approved');
});

await test('Undo of Approve: all as it was, and the messages never go out', async () => {
  await empty();
  const a = await order();
  await out();
  const before = await picture(a.id);
  await approve(cam, a.id, 'Fine');
  assert.notEqual(await picture(a.id), before);
  assert.equal(await undo(cam, a.id), 'Submitted');
  assert.equal(await picture(a.id), before);
  await later(600);
  assert.deepEqual(await out(), []);
  assert.deepEqual(await inbox(mel), []);
  await assert.rejects(undo(cam, a.id), /nothing to undo/);
  await approve(cora, a.id);   // and it can be decided again, by anybody who may
  assert.equal(await status(a.id), 'Approved');
  assert.equal((await one('select count(*)::int as n from approvals where request_id = $1', [a.id])).n, 1);
});

await test('only the person who approved can undo it', async () => {
  const a = await order();
  await approve(cam, a.id);
  for (const who of [cora, ada, tia, lee, mel]) await assert.rejects(undo(who, a.id), /Only the person who did this/);
  for (const who of [gus, gia]) await assert.rejects(undo(who, a.id), /Only the team/);
  await assert.rejects(undo(null, a.id), /permission denied/);
  await assert.rejects(t.as(cam, () => db.query('select * from request_undos')), /permission denied/);
  assert.equal(await status(a.id), 'Approved');
  const b = await order();
  await assert.rejects(undo(cam, b.id), /nothing to undo/, 'not approved at all');
});

await test('not once anything happened to the request', async () => {
  const then = {
    ordered: (id) => ordered(tia, id),
    cancelled: (id) => by(tia, 'cancel_request', id, 'Found some'),
    'items changed': (id) => by(tia, 'edit_request_items', id, J([{ item_name: 'Nuts', vendor: 'Shop', quantity: '1', unit_price: '3' }]), 'Out of stock'),
    'costs changed': async (id) => by(tia, 'update_item_costs', id, J([{ id: (await one('select id from request_items where request_id = $1', [id])).id, unit_price: '21' }]), ''),
    'wording fixed': (id) => by(mel, 'fix_request_wording', id, J({ title: 'Bolts, short' }), '[]'),
    'sent to the department': (id) => by(tia, 'save_purchase', null, J({ request_id: id, dept_status: 'sent' })),
    'a note in Finances': (id) => by(tia, 'save_purchase', null, J({ request_id: id, notes: 'Quote 5' })),
  };
  for (const [what, fn] of Object.entries(then)) {
    const a = await order();
    await approve(cam, a.id);
    await fn(a.id);
    const now = await picture(a.id);
    await assert.rejects(undo(cam, a.id), /changed since|Only the person who did this/, what);
    assert.equal(await picture(a.id), now, what);
  }
  // money that came back for it, and a competition that was closed: the same
  const SEASON = (await one('select current_season() as s')).s;
  for (const [what, line] of Object.entries({ 'a refund': { refund_of: true }, 'a refund that only names it': {} })) {
    const a = await order();
    await approve(cam, a.id);
    await ordered(tia, a.id);
    await by(tia, 'save_purchase', null, J({ season: SEASON, description: `Refund: ${a.n}`, amount: '-4', purchased_on: await day(0), dept_status: 'received', ...(line.refund_of ? { refund_of: a.id } : {}) }));
    await assert.rejects(undo(tia, a.id), /changed since/, what);
    assert.equal(await status(a.id), 'Ordered', what);
  }
  const trip = (await one(`insert into finance_trips (season, name, starts_on, ends_on, category) values ($1, 'Track week', os_today(), os_today() + 3, 'Aero') returning id`, [SEASON])).id;
  const d = await order();
  await db.query('update requests set trip_id = $2 where id = $1', [d.id, trip]);
  await approve(cam, d.id);
  await by(tia, 'close_trip', trip, true);
  await assert.rejects(undo(cam, d.id), /changed since/, 'the competition was closed');
  assert.equal(await status(d.id), 'Approved');

  const c = await order();   // a comment changes nothing about it
  await approve(cam, c.id);
  await db.query(`insert into os_comments (kind, ref_id, author_id, author_name, body) values ('request', $1, $2, 'Mel', 'Thanks')`, [c.id, mel]);
  assert.equal(await undo(cam, c.id), 'Submitted');
});

await test('the sender has one of the messages already: nothing is undone', async () => {
  const a = await order();
  await approve(cam, a.id);
  await db.query(`update notification_outbox set status = 'sending' where id = (select min(id) from notification_outbox where request_id = $1 and event = 'approved')`, [a.id]);
  const now = await picture(a.id);
  await assert.rejects(undo(cam, a.id), /too late/);
  assert.equal(await picture(a.id), now);
});

await test('"needs your approval" still reaches the others if it was dropped meanwhile', async () => {
  await empty();
  const a = await order();
  const had = (await one(`select count(*)::int as n from notification_outbox where request_id = $1 and event = 'submitted'`, [a.id])).n;
  assert.ok(had > 0);
  await approve(cam, a.id);
  assert.deepEqual(about(await out(), 'submitted'), [], 'it was approved, so they needn\'t');
  await undo(cam, a.id);
  assert.equal(about(await out(), 'submitted').length, had);
  // not to somebody who left the team in between
  await empty();
  const b = await order();
  await approve(cam, b.id);
  await out();
  await t.setRoles(cora, ['alumni']);
  await undo(cam, b.id);
  await out();
  const to = await all(`select distinct recipient_id from notification_outbox where request_id = $1 and event = 'submitted' and status in ('sending', 'sent')`, [b.id]);
  await t.setRoles(cora, ['ce']);
  assert.ok(to.length > 0 && !to.some((m) => m.recipient_id === cora));
});

await test('ordered and undone: what was dropped while it was ordered still goes out, and nothing goes twice', async () => {
  await empty();
  await db.query('delete from push_devices where user_id = $1', [tom]);
  await by(tom, 'push_add_device', 'https://fcm.googleapis.com/fcm/send/tom', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', 'Edge');
  const a = await order();
  await out();
  await approve(cam, a.id);
  await later(12);
  await ordered(tia, a.id);   // the approval's messages are due while this one can still be undone
  await later(4);
  const first = await out();
  assert.ok(!first.includes('ready_to_order push'), 'it is ordered, so there is nothing to order');
  await undo(tia, a.id);
  const then = await out();
  assert.ok(then.includes('ready_to_order push'), 'it is to be ordered again');
  assert.deepEqual(about(then, 'ordered'), []);
  await later(600);
  assert.deepEqual(await out(), []);
  const twice = await all(`select event, channel, recipient_id, device_id from notification_outbox where request_id = $1 and status = 'sent' group by 1, 2, 3, 4 having count(*) > 1`, [a.id]);
  assert.deepEqual(twice, []);
  // only what the sender dropped comes back, not what somebody called off
  const b = await order();
  await out();
  await approve(cam, b.id);
  await later(12);
  await ordered(tia, b.id);
  await db.query(`update notification_outbox set status = 'cancelled', error = 'Called off.' where request_id = $1 and event = 'ready_to_order'`, [b.id]);
  await undo(tia, b.id);
  await later(600);
  assert.deepEqual(about(await out(), 'ready_to_order'), []);
  await db.query('delete from push_devices where user_id = $1', [tom]);
});

await test('who may no longer approve it can\'t undo an approval either', async () => {
  const a = await order();
  await approve(cora, a.id);
  await t.setRoles(cora, ['member']);
  await assert.rejects(undo(cora, a.id), /does not allow/);
  assert.equal(await status(a.id), 'Approved');
  await t.setRoles(cora, ['ce']);
  assert.equal(await undo(cora, a.id), 'Submitted');
  // the rule names who approves, and no longer her
  await approve(cora, a.id);
  await db.query(`update requests set approval_plan = jsonb_build_object('type', 'people', 'people', jsonb_build_array($2::text), 'submitted_at', now()) where id = $1`, [a.id, cam]);
  await db.query('update request_undos set print = request_undo_print(request_id) where request_id = $1', [a.id]);
  await assert.rejects(undo(cora, a.id), /Only Cam Chief can review/);
});

await test('when everybody has to approve, the first yes can be undone too', async () => {
  const a = await order();
  await db.query(`update requests set approval_plan = jsonb_build_object('type', 'people', 'needAll', true, 'people', jsonb_build_array($2::text, $3::text), 'submitted_at', now()) where id = $1`, [a.id, cam, cora]);
  const before = await picture(a.id);
  await approve(cam, a.id);
  assert.equal(await status(a.id), 'Submitted');
  assert.equal(await undo(cam, a.id), 'Submitted');
  assert.equal(await picture(a.id), before);
  await approve(cam, a.id);
  await approve(cora, a.id);
  await assert.rejects(undo(cam, a.id), /Only the person who did this/);
  await undo(cora, a.id);
  assert.equal(await status(a.id), 'Submitted');
  assert.equal((await one('select count(*)::int as n from approvals where request_id = $1', [a.id])).n, 1);
});

await test('something paid for already goes back to waiting, and nobody is owed for it', async () => {
  await empty();
  const a = await order({ already_paid: true, paid_on: await day(-3), needed_by: '', priority: '' });
  const before = await picture(a.id);
  await approve(cam, a.id);
  assert.equal(await status(a.id), 'Received');
  assert.equal(await undo(cam, a.id), 'Submitted');
  assert.equal(await picture(a.id), before);
  await approve(cam, a.id);
  await by(tia, 'mark_paid_back', a.id, null, null);
  await assert.rejects(undo(cam, a.id), /changed since/);
});

await test('Mark as Ordered: the message waits; undone, its number, day, note, history and news are as before', async () => {
  await empty();
  const a = await order();
  await approve(cam, a.id);
  await by(tia, 'save_purchase', null, J({ request_id: a.id, dept_status: 'dept_approved', notes: 'Quote 5' }));
  await later();
  await out();
  const before = await picture(a.id), news = await inbox(mel);
  await ordered(tia, a.id);
  assert.deepEqual(about(await out(), 'ordered'), []);
  assert.deepEqual(await inbox(mel), [], 'the old line is no longer true, the new one waits');
  for (const who of [tom, ada, cam, mel]) await assert.rejects(undo(who, a.id), /Only the person who did this/);
  assert.equal(await undo(tia, a.id), 'Approved');
  assert.equal(await picture(a.id), before);
  assert.deepEqual(await inbox(mel), news);
  await later(600);
  assert.deepEqual(await out(), []);
  await ordered(tia, a.id, 'T-2');
  await later();
  assert.deepEqual(about(await out(), 'ordered'), ['ordered email Mel', 'ordered push', 'ordered teams Mel']);
  assert.match((await inbox(mel))[0], /was ordered/);
  await assert.rejects(undo(tia, a.id), /too late/);
  assert.equal((await one('select department_order_number as n from order_information where request_id = $1', [a.id])).n, 'T-2');
});

await test('ordered, and something happened since: it stays', async () => {
  for (const [what, fn] of Object.entries({
    received: (id) => by(tia, 'mark_received', id, null, 'In the shop'),
    'one item here': async (id) => by(tia, 'set_items_arrived', id, [(await one('select id from request_items where request_id = $1', [id])).id], true, null, ''),
    cancelled: (id) => by(tia, 'cancel_request', id, 'Sold out'),
  })) {
    const a = await order();
    await approve(cam, a.id);
    await ordered(tia, a.id);
    await fn(a.id);
    await assert.rejects(undo(tia, a.id), /changed since/, what);
  }
  const b = await order();   // who may no longer order can't undo it either
  await approve(cam, b.id);
  await ordered(tom, b.id);
  await t.setRoles(tom, ['member']);
  await assert.rejects(undo(tom, b.id), /does not allow/);
  await t.setRoles(tom, ['treasurer']);
});

await test('prepared by their AI and confirmed on the website: the same wait, and the same Undo', async () => {
  await empty();
  const a = await order();
  await out();
  const before = await picture(a.id);
  await good(cam, 'request_order_decision', { order: a.n, decision: 'approve' });
  assert.equal(await picture(a.id), before, 'preparing it changes nothing');
  assert.equal((await one('select count(*)::int as n from request_undos where request_id = $1', [a.id])).n, 0);
  await confirm(cam);
  const said = async (who) => (await one(`select id from ai_requests where user_id = $1 and state = 'done' order by decided_at desc limit 1`, [who])).id;
  const mine = async (who, yes) => t.as(who, async () => (await db.query('select number from my_request_undos($1)', [yes])).rows.map((x) => x.number));
  const yes = await said(cam);
  assert.deepEqual([await mine(cam, yes), await mine(cora, yes), await mine(gus, yes)], [[a.n], [], []]);
  assert.equal(await status(a.id), 'Approved');
  assert.deepEqual(about(await out(), 'approved'), []);
  assert.deepEqual(await inbox(mel), []);
  assert.equal(await undo(cam, a.id), 'Submitted');
  assert.equal(await picture(a.id), before, 'also without "Prepared by their AI" in its history');

  await approve(cam, a.id);
  const b = await order();
  await approve(cam, b.id);
  await later();
  await out();
  await good(tia, 'do', { name: 'orders_mark_ordered', fields: { orders: [a.n, b.n], number: 'T-9', on: await day(0), note: 'By phone' } }, { other: { orders: [b.n] } });
  await confirm(tia);
  assert.deepEqual(await mine(tia, await said(tia)), [a.n, b.n].sort(), 'both can be undone from one message');
  assert.deepEqual(about(await out(), 'ordered'), []);
  assert.equal(await undo(tia, a.id), 'Approved');
  await later();
  assert.equal(about(await out(), 'ordered').length, 3, 'only about the other one');

  // a yes to something else offers no Undo of what was approved by hand just before
  const c = await order(), d = await order();
  await approve(cam, c.id);
  await good(cam, 'request_order_decision', { order: d.n, decision: 'send_back', note: 'Which size?' });
  await confirm(cam);
  assert.equal(await status(d.id), 'Changes Requested');
  assert.deepEqual(await mine(cam, await said(cam)), []);
  await empty();
});

await test('how long is a setting; 0: no Undo, and the messages go at once', async () => {
  await setUp({ undoSeconds: 30 });
  let a = await order();
  await approve(cam, a.id);
  await later(30);
  assert.deepEqual(about(await out(), 'approved'), []);
  await later(6);
  assert.equal(about(await out(), 'approved').length, 3);
  await setUp({ undoSeconds: 0 });
  a = await order();
  await approve(cam, a.id);
  assert.equal(about(await out(), 'approved').length, 3);
  await assert.rejects(undo(cam, a.id), /nothing to undo/);
  await setUp({ undoSeconds: 'x' });
  assert.equal((await one('select request_undo_seconds() as n')).n, 10);
  await setUp();
});

await test('sending back and rejecting are told at once, as before', async () => {
  const a = await order();
  await out();
  await by(cam, 'review_request', a.id, 'request_changes', 'Which size?');
  assert.equal(about(await out(), 'changes_requested').length, 2 + 1);
  await assert.rejects(undo(cam, a.id), /nothing to undo/);
});

await db.close();
done();
