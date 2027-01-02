/**
 * How long the department has had something (197): an order since the day it was sent, what somebody paid for themself since its receipt was handed in.
 * Who may say so, what is refused, that no total changes, and what the Queue shows. What an AI may do is in aiOrders.test.mjs.
 *
 *   node tests/withDepartment.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { useLimits } from '../shared/limits.js';
import { ledgerLines, nextStep, setLedgerSettings } from '../orders/js/ledger.js';
import { lateThere, queueOf, reminderText, waiting } from '../orders/js/queue.js';

process.env.TZ = 'America/New_York';   // GitHub's computers are on UTC: in the evening that is already tomorrow
const t = await aiTeam();
const { db, one, all, by } = t;
const { test, done } = tests('With the department (197)');
const J = JSON.stringify;
await db.query(`insert into roles (key, label) values ('buyer', 'Buyer'), ('lead', 'Lead') on conflict do nothing`);
await db.query(`insert into role_permissions (role, permission) values ('buyer', 'request.order') on conflict do nothing`);
const ada = await t.person('Ada Admin', ['member', 'admin']);
const tia = await t.person('Tia Treasurer', ['member', 'treasurer']);
const cam = await t.person('Cam Chief', ['member', 'ce']);
const lee = await t.person('Lee Lead', ['member', 'lead']);
const bea = await t.person('Bea Buyer', ['member', 'buyer']);
const mel = await t.person('Mel Member', ['member']);
const gus = await t.person('Gus Guest', ['guest']);
const gia = await t.person('Gia Gone', ['alumni']);
const day = async (n) => (await one(`select to_char(os_today() + $1::int, 'YYYY-MM-DD') as d`, [n])).d;
const TODAY = await day(0), PAID = await day(-9), SEASON = (await one('select current_season() as s')).s;
const ITEM = { item_name: 'Bolts', vendor: 'Shop', quantity: '1', unit_price: '20' };

async function order(more = {}) {
  const r = { title: 'Bolts', requester: 'Mel Member', subsystem: 'Aero', priority: 'Normal', needed_by: await day(20), justification: 'For the car', ...more };
  let n = await by(mel, 'save_request', null, J(r), J([ITEM]), 'draft');
  const { id } = await one('select id from requests where request_number = $1', [n]);
  if (r.already_paid) await by(mel, 'add_attachment', 'request', id, `request/${id}/slip.jpg`, null, 'slip.jpg', 9, 'image/jpeg', '');
  await by(mel, 'save_request', id, J(r), J([ITEM]), 'submit');
  await by(cam, 'review_request', id, 'approve', '');
  return { id, n };
}
const paidFor = () => order({ already_paid: true, paid_on: PAID, needed_by: '', priority: '' });
const step = (uid, id, dept_status) => by(uid, 'save_purchase', null, J({ request_id: id, dept_status }));
const sent = async (id) => (await one(`select to_char(sent_on, 'YYYY-MM-DD') as d from finance_purchases where request_id = $1`, [id]))?.d ?? null;
const handed = async (id) => (await one(`select to_char(handed_in_on, 'YYYY-MM-DD') as d from requests where id = $1`, [id])).d;
const history = async (id) => (await all(`select kind from request_events where request_id = $1 and kind like 'handed%' order by id`, [id])).map((e) => e.kind);
async function lines() {
  const q = (sql, p) => db.query(sql, p).then((r) => r.rows.map((x) => JSON.parse(J(x))));
  const day10 = (o) => { for (const k of ['sent_on', 'handed_in_on', 'paid_on', 'paid_back_on']) if (o[k]) o[k] = o[k].slice(0, 10); return o; };
  const purchases = (await q('select to_jsonb(p) as p from finance_purchases p order by created_at')).map((x) => day10(x.p));
  const requests = (await q(`select to_jsonb(r) || jsonb_build_object('total', request_total(r.id), 'vendors', jsonb_build_array('Shop')) as r from requests r`)).map((x) => day10(x.r));
  return { purchases, requests, season: SEASON };
}
const MAY = { sees: true, own: true };

await test('sending an order writes the day, once, whoever sends it; a correction keeps it; earlier ones are not guessed', async () => {
  const a = await order();
  assert.equal(await sent(a.id), null);
  await step(bea, a.id, 'sent');
  assert.equal(await sent(a.id), TODAY);
  await db.query(`update finance_purchases set sent_on = os_today() - 12 where request_id = $1`, [a.id]);
  await step(tia, a.id, 'to_submit');
  await step(tia, a.id, 'sent');
  assert.equal(await sent(a.id), await day(-12), 'put back by mistake');
  await step(tia, a.id, 'dept_approved');
  await step(tia, a.id, 'sent');
  assert.equal(await sent(a.id), await day(-12), 'it never left the department');
  await step(tia, a.id, 'to_submit');
  await db.query(`alter table finance_purchases disable trigger user`);
  await db.query(`update finance_purchases set updated_at = now() - interval '3 days' where request_id = $1`, [a.id]);
  await db.query(`alter table finance_purchases enable trigger user`);
  await step(tia, a.id, 'sent');
  assert.equal(await sent(a.id), TODAY, 'sent back by the department and sent again');
  await assert.rejects(step(mel, a.id, 'to_submit'), /allow/);
});

await test('only who edits Finances says that receipts were handed in', async () => {
  const a = await paidFor();
  for (const who of [mel, lee, cam, bea, gus, gia]) {
    await assert.rejects(by(who, 'mark_handed_in', [a.id], null), /allow/i);
    await assert.rejects(by(who, 'undo_handed_in', [a.id]), /allow/i);
  }
  await assert.rejects(by(null, 'mark_handed_in', [a.id], null), /permission denied/);
  assert.equal(await handed(a.id), null);
  for (const who of [tia, ada]) {
    await by(who, 'mark_handed_in', [a.id], await day(-2));
    assert.equal(await handed(a.id), await day(-2));
    await by(who, 'undo_handed_in', [a.id]);
    assert.equal(await handed(a.id), null);
  }
  assert.deepEqual(await history(a.id), [], 'a slip taken back at once leaves nothing in History');
});

await test('several at once are all or none, and what can\'t be handed in is refused in plain words', async () => {
  const [a, b, plain] = [await paidFor(), await paidFor(), await order()];
  const no = async (ids, on, says) => { await assert.rejects(by(tia, 'mark_handed_in', ids, on), says); assert.deepEqual([await handed(a.id), await handed(b.id)], [null, null]); };
  await no([a.id, plain.id], null, /Nobody paid/);
  await no([a.id, b.id], await day(1), /future/);
  await no([a.id, b.id], await day(-10), /before that/);
  await no([a.id, '00000000-0000-0000-0000-0000000000ff'], null, /not found/);
  await no([], null, /at least one/);
  await by(tia, 'mark_handed_in', [a.id, b.id], null);
  assert.deepEqual([await handed(a.id), await handed(b.id), await history(a.id)], [TODAY, TODAY, ['handed_in']]);
  await assert.rejects(by(tia, 'mark_handed_in', [a.id], null), /already/);
  await db.query(`update request_events set created_at = now() - interval '1 day' where request_id = $1`, [a.id]);
  await by(tia, 'undo_handed_in', [a.id]);
  assert.deepEqual(await history(a.id), ['handed_in', 'handed_in_undone']);
});

await test('paid back works as before, handed in or not, and no total changes', async () => {
  const [a, b] = [await paidFor(), await paidFor()];
  const spent = async () => J(await by(tia, 'budget_use', null));
  const was = await spent();
  await by(tia, 'mark_handed_in', [a.id], null);
  assert.equal(await spent(), was);
  await by(tia, 'mark_paid_back', a.id, TODAY, 20);
  await by(tia, 'mark_paid_back', b.id, TODAY, 20);
  assert.equal(await spent(), was);
  assert.deepEqual([await handed(a.id), await handed(b.id)], [TODAY, null]);
  await assert.rejects(by(tia, 'undo_handed_in', [a.id]), /paid back/);
  await assert.rejects(by(tia, 'mark_handed_in', [b.id], null), /paid back already/);
});

await test('the Queue: the clock runs since then, late after the Treasurer\'s days, and nothing is said without a day', async () => {
  setLedgerSettings({});
  useLimits({});
  const [old, fresh, unknown, owed, given] = [await order(), await order(), await order(), await paidFor(), await paidFor()];
  for (const o of [old, fresh, unknown]) await step(tia, o.id, 'sent');
  await db.query(`update finance_purchases set sent_on = os_today() - 12 where request_id = $1`, [old.id]);
  await db.query(`update finance_purchases set sent_on = os_today() - 7 where request_id = $1`, [fresh.id]);
  await db.query(`update finance_purchases set sent_on = null where request_id = $1`, [unknown.id]);
  await by(tia, 'mark_handed_in', [given.id], await day(-8));
  const q = queueOf({ ...(await lines()), may: MAY, today: TODAY });
  const of = (o) => q.find((x) => x.r.id === o.id);
  assert.deepEqual([old, fresh, unknown, given].map((o) => [of(o).days, lateThere(of(o).l, TODAY)]), [[12, true], [7, false], [null, false], [8, true]]);
  assert.deepEqual([of(old).group, of(owed).group], ['dept', 'owed']);
  assert.deepEqual([nextStep(of(owed).l).key, nextStep(of(given).l).key], ['handed_in', 'paid_back']);
  useLimits({ dept_late: 12 });
  assert.equal(lateThere(of(old).l, TODAY), false);
  useLimits({});
  const text = reminderText([of(fresh).l, of(old).l]);
  assert.ok(text.indexOf(old.n) < text.indexOf(fresh.n) && /more than 7 days/.test(text) && /\$20\.00/.test(text), text);
  assert.match(reminderText([of(old).l], 'Hi {list}'), new RegExp(`^Hi - ${old.n}`));
  // before 197 a line has neither day: the next step is the one there was
  const l = ledgerLines({ season: SEASON, purchases: [], requests: (await lines()).requests.filter((r) => r.id === owed.id).map(({ handed_in_on, ...r }) => r) })[0];
  assert.equal(nextStep(l).key, 'paid_back');
  assert.equal(waiting(l, TODAY).days >= 0, true);
});

await test('the days are the Treasurer\'s to set, and so are the words of the reminder', async () => {
  const set = (uid, v) => by(uid, 'update_settings', 'limits', v);
  for (const who of [mel, lee, cam, bea, gus, gia]) await assert.rejects(set(who, { dept_late: 10 }), /allow/);
  await set(tia, { dept_late: 10 });
  assert.equal(await by(mel, 'team_limit', 'dept_late'), 10);
  await assert.rejects(set(tia, { dept_late: 0 }), /from 1 to 180/);
  await set(tia, {});
  const { value } = (await one(`select value from app_settings where key = 'ledger'`)) || { value: {} };
  await by(tia, 'update_settings', 'ledger', { ...value, reminder: 'Hello {list}' });
  await assert.rejects(by(tia, 'update_settings', 'ledger', { ...value, reminder: 'x'.repeat(2001) }), /./);
  await assert.rejects(by(mel, 'update_settings', 'ledger', { ...value, reminder: 'x' }), /allow/);
});

await test('the person who paid reads that the department has it', async () => {
  const a = await paidFor();
  assert.equal((await t.good(mel, 'get_order', { id: a.n })).receipt_handed_in, undefined);
  await by(tia, 'mark_handed_in', [a.id], null);
  assert.equal((await t.good(mel, 'get_order', { id: a.n })).receipt_handed_in, TODAY);
});

await test('a competition purchase: another amount, another card or deleting it takes the day away; other words keep it', async () => {
  const trip = await by(tia, 'save_trip', null, J({ name: 'Race', starts_on: TODAY, ends_on: await day(5), category: 'Competition', free_limit: '500', kinds: [{ name: 'Parts' }] }));
  const p = { amount: '50', what: 'Bolts', kind: 'Parts', shop: 'Shop', team_card: false };
  const bought = async () => {
    const { id } = await by(mel, 'trip_add', crypto.randomUUID(), trip, J(p));
    await by(mel, 'trip_add_receipt', id, `request/${id}/slip.jpg`, 'slip.jpg', 9, 'image/jpeg');
    await by(tia, 'mark_handed_in', [id], null);
    return id;
  };
  const change = (id, more) => by(mel, 'trip_change', id, J({ ...p, ...more }), null);
  const a = await bought();
  await change(a, { what: 'Longer bolts', shop: 'Another shop' });
  assert.equal(await handed(a), TODAY);
  await change(a, { what: 'Longer bolts', amount: '40' });
  assert.equal(await handed(a), null, 'the department has a receipt of another amount');
  const b = await bought();
  await change(b, { team_card: true });
  assert.equal(await handed(b), null);
  await change(b, { team_card: false });
  assert.equal(await handed(b), null, 'nor does it come back');
  const c = await bought();
  await by(mel, 'trip_remove', c);
  assert.equal(await handed(c), null);
  await by(mel, 'trip_put_back', c);
  assert.equal(await handed(c), null);
});

done();
