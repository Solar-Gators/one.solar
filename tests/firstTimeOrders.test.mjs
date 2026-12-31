/**
 * What first-time users tripped on, in Orders and Inventory (179): cancelling your own request while it isn't ordered, and answering
 * a question so that the request goes back to whoever asked.
 *
 *   node tests/firstTimeOrders.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { test, done } = tests('First-time users: Orders and Inventory');
const mel = await t.person('Mel Member', ['member']);
const oli = await t.person('Oli Other', ['member']);
const cam = await t.person('Cam Chief', ['ce', 'member']);
const cora = await t.person('Cora Chief', ['ce', 'member']);
const tia = await t.person('Tia Treasurer', ['treasurer', 'member']);
const J = JSON.stringify;
const setting = (key, patch) => t.db.query(`insert into app_settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = app_settings.value || excluded.value`, [key, J(patch)]);
await setting('workflow', { budgets: { field: 'budget_line', amounts: { Battery: '100' }, parents: {}, order: ['Battery'], rev: 0 } });
// the budget line is a field that people fill in
const form = (await t.one(`select value as v from app_settings where key = 'form'`)).v;
await setting('form', { requestFields: form.requestFields.map((f) => (f.key === 'budget_line' ? { ...f, hidden: false } : f)) });
await setting('notifications', { enabled: true, events: Object.fromEntries(['submitted', 'cancelled', 'ready_to_order', 'changes_requested'].map((k) => [k, { email: true }])) });

const FORM = { requester: 'Mel Member', title: 'Copper bars', subsystem: 'Battery', priority: 'Normal', needed_by: '2027-02-01', justification: 'For the pack', data: { budget_line: 'Battery' } };
const order = async (who = mel, extra = {}) => {
  const n = await t.by(who, 'save_request', null, J({ ...FORM, ...extra }), J([{ item_name: 'Copper bar', vendor: 'McMaster', quantity: '2', unit_price: '10.50', shipping_cost: '4', notes: 'soft' }]), 'submit');
  return t.one('select id, request_number as n from requests where request_number = $1', [n]);
};
const approved = async () => { const r = await order(); await t.by(cam, 'review_request', r.id, 'approve', ''); return r; };
const status = async (r) => (await t.one('select status from requests where id = $1', [r.id])).status;
const used = async () => Number((await t.by(tia, 'budget_use', null)).find((b) => b.value === 'Battery').used);
const asked = async (r) => (await t.one(`select id from approvals where request_id = $1 and decision = 'request_changes' order by created_at desc limit 1`, [r.id]))?.id || null;
const answer = async (who, r, words, question) => t.by(who, 'answer_request', r.id, words, question || (await asked(r)));
const mailed = async (r, event) => (await t.all('select p.full_name as who from notification_outbox o join profiles p on p.id = o.recipient_id where request_id = $1 and event = $2 order by 1', [r.id, event])).map((x) => x.who);
const news = async (who, r) => (await t.by(who, 'my_updates')).items.filter((i) => (i.href || '').includes(r.n));

await test('your own request can be cancelled once it is approved: a reason, the approver and the Treasurer hear it, the budget is free again', async () => {
  const before = await used(), r = await approved();
  assert.equal(await used(), before + 25);
  await assert.rejects(t.by(mel, 'cancel_request', r.id, ' '), /Say why it's cancelled, so the Treasurer knows/);
  await t.by(mel, 'cancel_request', r.id, 'Found two in the shop');
  assert.equal(await status(r), 'Cancelled');
  assert.equal(await used(), before);
  assert.deepEqual(await mailed(r, 'cancelled'), ['Cam Chief', 'Tia Treasurer']);
  for (const who of [cam, tia]) assert.match(J(await news(who, r)), /Found two in the shop/);
  assert.deepEqual([(await news(mel, r)).length, (await news(cora, r)).length], [0, 0], 'nobody else, and not whoever did it');
  await assert.rejects(t.by(mel, 'restore_request', r.id), /does not allow/, 'putting it back stays the Treasurer\'s');
  assert.equal(await t.by(tia, 'restore_request', r.id), 'Approved');
});

await test('not after it is ordered, not somebody else\'s, not before it is approved, and not once they left the team', async () => {
  const r = await approved();
  await assert.rejects(t.by(oli, 'cancel_request', r.id, 'x'), /does not allow/);
  await assert.rejects(t.by(cam, 'cancel_request', r.id, 'x'), /does not allow/);
  await assert.rejects(t.by(oli, 'cancel_facts', r.id), /does not allow/);
  assert.deepEqual((await t.by(mel, 'cancel_facts', r.id)).here, []);
  await t.by(tia, 'mark_ordered', r.id, '2027-01-05', '77', '');
  await assert.rejects(t.by(mel, 'cancel_request', r.id, 'x'), /"Ordered", not Approved, so it's too late/);
  await assert.rejects(t.by(mel, 'cancel_facts', r.id), /does not allow/);
  await t.by(tia, 'cancel_request', r.id, 'Out of stock');
  assert.equal(await status(r), 'Cancelled', 'the Treasurer still can');
  assert.ok(!(await mailed(r, 'cancelled')).includes('Cam Chief'), 'and then only whoever asked for it hears it, as before');
  const s = await order();
  await assert.rejects(t.by(mel, 'cancel_request', s.id, 'x'), /not Approved/);
  const u = await order(oli);
  await t.by(cam, 'review_request', u.id, 'approve', '');
  await t.db.query(`delete from profile_roles where user_id = $1`, [oli]);
  await t.db.query(`insert into profile_roles (user_id, role) values ($1, 'alumni')`, [oli]);
  await assert.rejects(t.by(oli, 'cancel_request', u.id, 'x'));
  assert.equal(await status(u), 'Approved');
  const p = await approved();
  await t.db.query('update requests set already_paid = true, paid_on = $2, paid_by = $3 where id = $1', [p.id, '2027-01-01', mel]);
  await assert.rejects(t.by(mel, 'cancel_request', p.id, 'x'), /does not allow/, 'nor what they paid for already');
});

await test('once the Treasurer sent it to the department, whoever asked for it can\'t cancel it: the page and the database say whom to ask', async () => {
  const late = /^It's already with the department\. To stop it, ask Tia Treasurer, the Treasurer\.$/;
  const to = (r, dept_status) => t.by(tia, 'save_purchase', null, J({ request_id: r.id, dept_status, notes: 'private' }));
  const r = await approved();
  assert.equal((await t.by(mel, 'cancel_facts', r.id)).too_late, null);
  await to(r, 'to_submit');   // a line in Finances, still at the step where they all start, whatever it is called
  await setting('ledger', { steps: [['quoted', 'Quote asked'], ['to_submit', 'On my desk'], ['sent', 'Request sent'], ['dept_approved', 'Dept approved'], ['ordered', 'Ordered'], ['received', 'Received'], ['paid', 'Paid'], ['cancelled', 'Cancelled']].map(([key, label]) => ({ key, label })) });
  assert.equal((await t.by(mel, 'cancel_facts', r.id)).too_late, null);
  for (const step of ['sent', 'dept_approved', 'quoted']) {
    await to(r, step);
    const facts = await t.by(mel, 'cancel_facts', r.id);
    assert.match(facts.too_late, late);
    assert.doesNotMatch(J(facts), /sent|approved|Quote|private/i, 'the step itself isn\'t said');
    await assert.rejects(t.by(mel, 'cancel_request', r.id, 'x'), (err) => late.test(err.message) && err.code === 'OS409');
    await t.refused(/already with the department/, mel, 'orders_cancel', { order: r.n, note: 'x' });
  }
  assert.equal((await t.by(tia, 'cancel_facts', r.id)).too_late, null, 'the Treasurer keeps what they had');
  await to(r, 'to_submit');
  await t.by(mel, 'cancel_request', r.id, 'x');
  assert.equal(await status(r), 'Cancelled');
  const r2 = await approved();
  await to(r2, 'sent');
  await t.by(tia, 'cancel_request', r2.id, 'x');
  assert.equal(await status(r2), 'Cancelled');
  await setting('ledger', { steps: [] });
});

await test('nor one of an earlier season, nor one with a refund recorded; the Treasurer can', async () => {
  const old = await approved(), back = await approved();
  await t.db.query(`update requests set season = '2020-2021' where id = $1`, [old.id]);
  await t.by(tia, 'save_purchase', null, J({ description: `Refund: ${back.n} Copper bars`, amount: '-5', dept_status: 'received', refund_of: back.id }));
  for (const [r, why] of [[old, /It's from 2020-2021\. To stop it, ask Tia/], [back, /can't be cancelled here any more\. To stop it, ask Tia/]]) {
    const facts = await t.by(mel, 'cancel_facts', r.id);
    assert.match(facts.too_late, why);
    assert.equal(facts.refunded, null);
    await assert.rejects(t.by(mel, 'cancel_request', r.id, 'x'), why);
    await t.refused(/./, mel, 'orders_cancel', { order: r.n, note: 'x' });
    await t.by(tia, 'cancel_request', r.id, 'x');
    assert.equal(await status(r), 'Cancelled');
  }
});

await test('the message about it says whose it is by the person, not by the name they typed', async () => {
  const yours = async (r) => (await t.all(`select p.full_name as who, payload -> 'yours' as yours from notification_outbox o join profiles p on p.id = o.recipient_id where request_id = $1 and event = 'cancelled' order by 1`, [r.id])).map((x) => [x.who, x.yours]);
  const r = await order(mel, { requester: 'The battery team' });
  await t.by(cam, 'review_request', r.id, 'approve', '');
  await t.by(mel, 'cancel_request', r.id, 'x');
  assert.deepEqual(await yours(r), [['Cam Chief', false], ['Tia Treasurer', false]]);
  const o = await order(mel, { requester: 'Tia Treasurer' });
  await t.by(cam, 'review_request', o.id, 'approve', '');
  await t.by(tia, 'cancel_request', o.id, 'x');
  assert.deepEqual(await yours(o), [['Mel Member', true]]);
});

await test('an answer sends the request back as it was, and whoever asked finds it', async () => {
  const r = await order();
  const was = await t.one('select title, subsystem, priority, needed_by, justification, data from requests where id = $1', [r.id]);
  const items = () => t.all('select item_name, vendor, quantity, unit_price, shipping_cost, notes from request_items where request_id = $1 order by position', [r.id]);
  const lines = await items();
  await assert.rejects(answer(mel, r, 'Hello'), /nobody waits for an answer/);
  await t.by(cora, 'review_request', r.id, 'request_changes', 'Why two?');
  for (const [who, words, why] of [[oli, 'x', /./], [cora, 'x', /Only the person who made/], [mel, '  ', /Write your answer/]]) await assert.rejects(answer(who, r, words), why);
  assert.equal(await answer(mel, r, 'One for each side.'), r.n);
  assert.equal(await status(r), 'Submitted');
  assert.deepEqual(await t.one('select title, subsystem, priority, needed_by, justification, data from requests where id = $1', [r.id]), was);
  assert.deepEqual(await items(), lines);
  const last = await t.one('select kind, note, changes from request_events where request_id = $1 order by id desc limit 1', [r.id]);
  assert.deepEqual([last.kind, last.note, last.changes], ['resubmitted', 'One for each side.', []]);
  assert.match(J(await news(cora, r)), /One for each side/);
  assert.equal((await news(cam, r)).length, 0, 'only whoever asked');
  // deleted, it is gone from the History too
  await t.by(mel, 'os_delete_comment', (await t.one('select id from os_comments where ref_id = $1', [r.id])).id);
  assert.equal((await t.one(`select note from request_events where request_id = $1 and kind = 'resubmitted'`, [r.id])).note, '');
});

await test('answering keeps the lines, their links to Inventory, and answers to questions that the form no longer has', async () => {
  const r = await order();
  const [line] = await t.all('select id from request_items where request_id = $1', [r.id]);
  const part = (await t.one(`insert into inventory_items (sku, name, unit) values ('P1', 'Copper bar', 'ea') returning id`)).id;
  await t.db.query('insert into inventory_order_links (request_item_id, item_id, units_per) values ($1, $2, 4)', [line.id, part]);
  await t.db.query(`update requests set data = data || '{"gone":"kept"}' where id = $1`, [r.id]);
  await t.db.query(`update request_items set data = '{"gone_too":"kept"}' where request_id = $1`, [r.id]);
  await t.by(cam, 'review_request', r.id, 'request_changes', 'Why two?');
  const all = async () => [await t.one('select data, title, needed_by, former_numbers from requests where id = $1', [r.id]), await t.all('select * from request_items where request_id = $1', [r.id]),
    await t.all('select * from inventory_order_links where request_item_id = $1', [line.id])];
  const was = await all();
  assert.equal(was[2].length, 1);
  const messages = (await mailed(r, 'submitted')).length;
  await answer(mel, r, 'One for each side.');
  assert.deepEqual(await all(), was);
  assert.equal(await status(r), 'Submitted');
  assert.equal((await mailed(r, 'submitted')).length, messages * 2, 'told once, not twice');
  const events = await t.all(`select changes from request_events where request_id = $1 and kind = 'resubmitted'`, [r.id]);
  assert.deepEqual(events, [{ changes: [] }]);
});

await test('an answer to a question that isn\'t the newest one is refused, and nothing is written', async () => {
  const r = await order();
  await t.by(cam, 'review_request', r.id, 'request_changes', 'Why two?');
  const first = await asked(r);
  await answer(mel, r, 'One for each side.');   // in another tab
  await t.by(cora, 'review_request', r.id, 'request_changes', 'Which alloy?');
  await assert.rejects(answer(mel, r, 'One for each side.', first), (err) => err.message === "There's a new question. Read it first." && err.code === 'OS409');
  await assert.rejects(t.by(mel, 'answer_request', r.id, 'x', null), /There's a new question/);
  assert.equal(await status(r), 'Changes Requested');
  assert.equal((await t.one('select count(*)::int c from os_comments where ref_id = $1', [r.id])).c, 1);
  await answer(mel, r, '110');
  assert.equal(await status(r), 'Submitted');
});

await test('one of an earlier season moves to this season with its answer, and the new number comes back', async () => {
  const r = await order();
  const season = (await t.one('select current_season() s')).s;
  await t.by(cam, 'review_request', r.id, 'request_changes', 'Still needed?');
  await t.db.query(`update requests set season = '2020-2021' where id = $1`, [r.id]);
  const n = await answer(mel, r, 'Yes');
  assert.notEqual(n, r.n);
  assert.deepEqual(await t.one('select request_number as n, season, former_numbers as had, status from requests where id = $1', [r.id]), { n, season, had: [r.n], status: 'Submitted' });
  assert.deepEqual((await t.one(`select changes from request_events where request_id = $1 and kind = 'resubmitted'`, [r.id])).changes, [`Was ${r.n} in 2020-2021`]);
  assert.notEqual((await order()).n, n);
});

await test('when it can\'t be sent, the answer isn\'t left standing there alone', async () => {
  const r = await order();
  await t.by(cam, 'review_request', r.id, 'request_changes', 'Why?');
  await t.db.query(`update requests set justification = '' where id = $1`, [r.id]);
  await assert.rejects(answer(mel, r, 'Because'), /Please fix the following/);
  assert.equal(await status(r), 'Changes Requested');
  assert.equal((await t.one('select count(*)::int c from os_comments where ref_id = $1', [r.id])).c, 0);
});

await test('their AI can answer, and prepare cancelling their own; not for somebody else', async () => {
  const r = await order();
  await t.by(cam, 'review_request', r.id, 'request_changes', 'Why two?');
  const { version } = await t.look(mel, 'orders_fields', { order: r.n });
  await t.refused(/changed since you read it/, mel, 'orders_answer', { order: r.n, version: 'x', answer: 'For both sides' });
  await t.refused(/./, oli, 'orders_answer', { order: r.n, version, answer: 'x' });
  const said = await t.does(mel, 'orders_answer', { order: r.n, version, answer: 'For both sides' });
  assert.match(said.done, /sent in again/);
  await t.by(cam, 'review_request', r.id, 'approve', '');
  const other = await approved();
  await t.refused(/./, oli, 'orders_cancel', { order: r.n, note: 'x' });
  await t.does(mel, 'orders_cancel', { order: r.n, note: 'Not needed' }, { other: { order: other.n } });
  assert.equal(await status(r), 'Approved', 'nothing before the yes');
  await t.confirm(mel);
  assert.equal(await status(r), 'Cancelled');
  await t.by(tia, 'mark_ordered', other.id, '2027-01-05', '78', '');
  await t.refused(/./, mel, 'orders_cancel', { order: other.n, note: 'x' });
});

await test('a draft made from Inventory by an AI names its person\'s subsystem, when the form has it', async () => {
  const of = (who) => t.by(who, 'my_form_subsystem');
  assert.equal(await of(mel), '');
  const s = await t.one(`with d as (insert into org_divisions (name, sort) values ('Powertrain', 1) returning id) insert into org_subsystems (division_id, name, sort) select id, 'Motor', 1 from d returning id, division_id, name`);
  await t.db.query('insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true)', [mel, s.division_id, s.id]);
  await setting('form', { subsystems: ['Battery'] });
  assert.equal(await of(mel), '');
  await setting('form', { subsystems: ['Battery', s.name.toUpperCase()] });
  assert.equal(await of(mel), s.name.toUpperCase());
});
await done();
