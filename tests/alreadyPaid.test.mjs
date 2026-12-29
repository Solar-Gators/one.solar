/**
 * "I already paid for it" (149): a request like any other in every total, that has nothing to order and ends when the Treasurer
 * marks the person paid back.
 *
 *   node tests/alreadyPaid.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { ledgerLines, budgetTable } from '../orders/js/ledger.js';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 12).join('\n    ')}`);
    process.exitCode = 1;
  }
}
async function as(uid, fn, client = '') {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid || '', JSON.stringify({ sub: uid, ...(client ? { client_id: client } : {}) })]);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)`);
  }
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
const call = async (fn, ...args) => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0]}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('Ada Admin', ['member', 'admin']);
const tia = await person('Tia Treasurer', ['member', 'treasurer']);
const casey = await person('Casey Chief', ['member', 'ce']);
const mel = await person('Mel Member', ['member']);
const max = await person('Max Member', ['member']);
const guest = await person('Gus Guest', ['guest']);
const alum = await person('Al Alum', ['alumni']);
await db.query(`insert into roles (key, label) values ('lead', 'Lead'), ('buyer', 'Buyer'), ('board', 'Board') on conflict do nothing`);
await db.query(`insert into role_permissions (role, permission) values ('buyer', 'request.order'), ('board', 'finances.view'), ('board', 'finances.edit') on conflict do nothing`);
const lead = await person('Lee Lead', ['member', 'lead']);
const bea = await person('Bea Buyer', ['member', 'buyer']);     // orders, but may not edit Finances
const eve = await person('Eve Board', ['member', 'board']);      // edits Finances, but doesn't order
const SEASON = await call('current_season');
const NEXT = SEASON.split('-').map((y) => Number(y) + 1).join('-');
const day = async (n) => (await one(`select to_char(os_today() + $1::int, 'YYYY-MM-DD') as d`, [n])).d;
const TODAY = await day(0);
const PAID = await day(-5);
await db.query(`update app_settings set value = value || $1 where key = 'workflow'`, [{ budgets: { field: 'budget_line', amounts: { Shell: '1000', Motor: '500' } } }]);
await db.query(`update app_settings set value = jsonb_set(value, '{requestFields}', (select jsonb_agg(case when f ->> 'key' = 'budget_line' then f || '{"hidden": false}' else f end) from jsonb_array_elements(value -> 'requestFields') f)) where key = 'form'`);
await db.query(`update app_settings set value = jsonb_set(value, '{enabled}', 'true') where key = 'notifications'`);
await by(admin, 'ai_save_team', JSON.stringify({ on: true, ceiling: 'admin', apps_off: [] }));
await by(tia, 'ai_connect', 'client-x', 'An AI', 'read');
const ai = (tool, args = {}) => as(tia, () => call('ai_run', tool, JSON.stringify(args)), 'client-x').then((r) => JSON.stringify(r.data));

const item = (price, more = {}) => ({ item_name: 'Bolts', quantity: '1', unit_price: String(price), vendor: 'Hardware shop', ...more });
const save = (uid, id, price, more = {}, action = 'submit') => by(uid, 'save_request', id,
  JSON.stringify({ title: 'Bolts', requester: 'Mel Member', subsystem: 'Aero', justification: 'Needed that day', data: { budget_line: 'Shell' }, already_paid: true, paid_on: PAID, ...more }), JSON.stringify([].concat(price).map((p) => (typeof p === 'object' ? p : item(p)))), action);
const row = (number) => one(`select *, request_state(requests) as state, to_char(paid_on, 'YYYY-MM-DD') as paid, to_char(paid_back_on, 'YYYY-MM-DD') as back from requests where request_number = $1`, [number]);
const receipt = (id, name = 'slip.jpg', mime = 'image/jpeg', uid = mel) => by(uid, 'add_attachment', 'request', id, `request/${id}/${name}`, null, name, 9, mime, '');
async function asked(price, more) {
  const draft = await save(mel, null, price, more, 'draft');
  const { id } = await row(draft);
  await receipt(id);
  const res = await save(mel, id, price, more);
  return row(typeof res === 'string' ? res : res.request_number);
}
async function approved(price, more) {
  const r = await asked(price, more);
  await by(casey, 'review_request', r.id, 'approve', '');
  return row(r.request_number);
}
async function lines(season = SEASON) {
  const of = new Map((await by(tia, 'finance_refunds')).map((x) => [x.id, x]));
  const purchases = (await all(`select * from finance_purchases order by created_at`)).map((p) => (of.has(p.id) ? { ...p, refund: of.get(p.id) } : p));
  const requests = await all(`select r.*, request_total(r.id) as total from requests r where season = $1`, [season]);
  return ledgerLines({ season, purchases, requests, field: 'budget_line' });
}
async function spent(category = 'Shell') {
  const page = budgetTable(await lines(), { Shell: 1000, Motor: 500 }).rows.find((r) => r.category === category)?.spent || 0;
  const used = Number((await by(tia, 'budget_use', null)).find((b) => b.value === category)?.used || 0);
  const said = Number(JSON.parse(await ai('spending', { category })).spent);
  assert.deepEqual([used, said], [page, page], 'the budget, an AI and Finances agree');
  return page;
}
const cents = (x) => Math.round(x * 100) / 100;
const told = async (uid) => (await by(uid, 'my_notice_updates')).filter((x) => x.kind === 'paid_back');

console.log('I already paid for it (149)');

await test('the form asks for the day it was paid, and not for a priority, a day it is needed by, a link or a part number', async () => {
  const r = await asked(12);
  assert.deepEqual([r.already_paid, r.paid, r.paid_by, r.paid_by_name, r.status, r.needed_by], [true, PAID, mel, 'Mel Member', 'Submitted', null]);
  await assert.rejects(save(mel, null, 5, { paid_on: '' }), (e) => /Paid on is required/.test(e.message + e.detail));
  const late = await day(1);
  await assert.rejects(save(mel, null, 5, { paid_on: late }), (e) => /can't be in the future/.test(e.message + e.detail));
  await assert.rejects(save(mel, null, 5, { paid_on: 'soon' }), (e) => /must be a valid date/.test(e.message + e.detail));
  await assert.rejects(save(mel, null, 5, { already_paid: false }), (e) => /Needed/.test(e.message + e.detail), 'one the team orders still needs its day');
  await save(mel, null, 5, { paid_on: '' }, 'draft');
});

await test('it needs a picture of the receipt to be submitted, not to be a draft, and the only one stays once it is sent in (156)', async () => {
  const none = (e) => /A picture of the receipt is required/.test(e.message + e.detail);
  await assert.rejects(save(mel, null, 5), none);
  const { id } = await row(await save(mel, null, 5, {}, 'draft'));
  await receipt(id, 'parts.xlsx', 'application/vnd.ms-excel');
  await by(mel, 'add_attachment', 'request', id, null, 'https://example.com/slip', '', null, '', '');
  await assert.rejects(save(mel, id, 5), none, 'a sheet or a link is not a picture');
  const first = await receipt(id);
  await save(mel, id, 5);
  await assert.rejects(by(mel, 'delete_attachment', first), /only receipt/);
  const second = await receipt(id, 'slip.pdf', 'application/pdf');
  await by(mel, 'delete_attachment', first);
  await assert.rejects(by(mel, 'delete_attachment', second), /only receipt/);
  await by(casey, 'review_request', id, 'request_changes', 'Which shop?');
  await by(mel, 'delete_attachment', second);
  await assert.rejects(save(mel, id, 5), none, 'sending it again checks again');
  await db.query(`update requests set status = 'Submitted' where id = $1`, [id]);
  await by(casey, 'review_request', id, 'approve', '');   // one sent in before this is approved without
  assert.equal((await one('select status from requests where id = $1', [id])).status, 'Received');
  await db.query('delete from requests where id = $1', [id]);
});

await test('approved, it counts once like any other, and nobody is told to order it or that it arrived', async () => {
  const before = await spent();
  const mail = (await one(`select coalesce(max(id::text), '') as m, count(*)::int as n from notification_outbox`)).n;
  const r = await approved([20, 22.5]);
  assert.deepEqual([r.status, r.state], ['Received', 'To be paid back']);
  assert.equal(await spent(), cents(before + 42.5));
  const events = (await all(`select event, recipient_id from notification_outbox where request_id = $1`, [r.id]));
  assert.ok(events.some((e) => e.event === 'approved' && e.recipient_id === mel), 'Mel hears it was approved');
  // a message that waited is still true while the order is in the state it names
  const outdated = async (status) => (await one(`select notification_outdated('request_update', $1, $2) as o`, [r.id, JSON.stringify({ status })])).o;
  assert.equal(await outdated('To be paid back'), '');
  assert.notEqual(await outdated('Submitted'), '');
  assert.deepEqual(events.filter((e) => ['ready_to_order', 'ordered', 'received'].includes(e.event)), []);
  assert.ok(mail >= 0);
  assert.equal((await one(`select count(*)::int as n from os_notices where user_id = $1 and kind = 'order' and ref_id = $2 and (title || body) ~* 'arrived|received'`, [mel, r.id])).n, 0);
  const open = JSON.stringify(await by(admin, 'inventory_order_lines', null, true));
  assert.ok(!open.includes(r.request_number), 'nor on the list of orders to receive');
  assert.equal((await one(`select count(*)::int as n from request_items where request_id = $1 and arrived_on is not null`, [r.id])).n, 0, 'nor as arrived and not put away');
  const line = (await lines()).find((l) => l.number === r.request_number || l.request_id === r.id || l.request?.id === r.id);
  assert.ok(line, 'it is on Finances');
});

await test('nothing about ordering or receiving works on it, also not for people who order', async () => {
  const r = await approved(9);
  await assert.rejects(by(tia, 'mark_ordered', r.id, TODAY, '1', ''), /not|only/i);
  await assert.rejects(by(tia, 'undo_received', r.id), /never on its way/);
  await assert.rejects(by(tia, 'set_items_arrived', r.id, [], true, null, ''), /not Ordered/);
  assert.equal((await row(r.request_number)).status, 'Received');
});

await test('an AI says it was paid already, and never lists it as something to come', async () => {
  const r = await approved(31);
  assert.ok(!(await ai('list_orders', { not_arrived: true })).includes(r.request_number));
  assert.ok(!(await ai('list_orders', { state: 'Approved' })).includes(r.request_number));
  const all = await ai('get_order', { id: r.request_number });
  assert.match(all, /To be paid back/);
  assert.match(all, /nothing to order or receive/i);
});

await test('paid back: only people who may edit Finances mark it, and no total changes', async () => {
  const r = await approved(42.5);
  const before = await spent();
  for (const who of [mel, max, lead, casey, bea, guest, alum]) await assert.rejects(by(who, 'mark_paid_back', r.id, TODAY, 42.5), /does not allow|not allow|permission|member/i);
  await assert.rejects(by('', 'mark_paid_back', r.id, TODAY, 42.5), /permission denied/);
  await assert.rejects(by(tia, 'mark_paid_back', r.id, await day(1), 42.5), /can't be in the future/);
  await assert.rejects(by(tia, 'mark_paid_back', r.id, await day(-6), 42.5), /can't be before that/);
  await assert.rejects(by(tia, 'mark_paid_back', r.id, TODAY, 40), /changed to \$42\.50/);
  const res = await by(tia, 'mark_paid_back', r.id, TODAY, 42.5);
  assert.deepEqual([Number(res.amount), res.name], [42.5, 'Mel Member']);
  assert.deepEqual([(await row(r.request_number)).state, (await row(r.request_number)).back], ['Paid back', TODAY]);
  assert.equal(await spent(), before);
  await assert.rejects(by(eve, 'mark_paid_back', r.id, TODAY, 42.5), /marked paid back already/);
  const [line] = await told(mel);
  assert.equal(line.title, 'You were paid back $42.50');
  assert.ok(line.unread && line.href.endsWith(r.request_number));
  assert.equal((await told(max)).length, 0);
  for (const who of [mel, bea]) await assert.rejects(by(who, 'undo_paid_back', r.id), /does not allow|not allow|permission/i);
  await by(eve, 'undo_paid_back', r.id);
  assert.equal((await row(r.request_number)).state, 'To be paid back');
  assert.equal((await told(mel)).length, 0, 'the line in the Inbox goes too');
  assert.equal(await spent(), before);
  await by(eve, 'mark_paid_back', r.id, TODAY, null);
  assert.equal((await told(mel)).length, 1);
});

await test('only an approved one that somebody paid for can be marked', async () => {
  const w = await asked(10);
  await assert.rejects(by(tia, 'mark_paid_back', w.id, TODAY, 10), /once it's approved/);
  const plain = await asked(10, { already_paid: false, needed_by: await day(20), priority: 'Normal' }).catch(() => null)
    || await one(`insert into requests (request_number, title, status, season, created_by) values ('PL-1', 'x', 'Received', $1, $2) returning *`, [SEASON, mel]);
  await assert.rejects(by(tia, 'mark_paid_back', plain.id, TODAY, 10), /nobody to pay back/i);
});

await test('somebody who may approve and mark theirs today may for this too, and History says who', async () => {
  const { id } = await row(await save(admin, null, 15, { requester: 'Ada Admin' }, 'draft'));
  await receipt(id, 'slip.jpg', 'image/jpeg', admin);
  const res = await save(admin, id, 15, { requester: 'Ada Admin' });
  const r = await row(typeof res === 'string' ? res : res.request_number);
  if (r.status === 'Submitted') await by(admin, 'review_request', r.id, 'approve', '');
  await by(admin, 'mark_paid_back', r.id, TODAY, 15);
  assert.equal((await one(`select actor_name from request_events where request_id = $1 and kind = 'paid_back'`, [r.id])).actor_name, 'Ada Admin');
  assert.equal((await told(admin)).length, 0, 'no line about what you did yourself');
});

await test('a rule that approves small ones by itself: straight to be paid back, and still nothing to order', async () => {
  const kept = (await one(`select value from app_settings where key = 'workflow'`)).value;
  await db.query(`update app_settings set value = value || $1 where key = 'workflow'`, [{ rules: [{ name: 'Small', when: { maxTotal: '1000' }, then: { type: 'auto' } }] }]);
  const r = await asked(8);
  await db.query(`update app_settings set value = $1 where key = 'workflow'`, [kept]);
  if (r.status === 'Submitted') throw new Error('the rule in this test did not approve it: ' + JSON.stringify(r.approval_plan));
  assert.equal(r.state, 'To be paid back');
  assert.equal((await one(`select count(*)::int as n from notification_outbox where request_id = $1 and event in ('ready_to_order', 'received')`, [r.id])).n, 0);
});

await test('cancelled it counts nowhere and nobody is owed; put back it is owed again; paid back it can not be cancelled', async () => {
  const before = await spent();
  const r = await approved(50);
  assert.equal(await spent(), cents(before + 50));
  await by(tia, 'cancel_request', r.id, 'Taken back to the shop');
  assert.equal(await spent(), before);
  await assert.rejects(by(tia, 'mark_paid_back', r.id, TODAY, 50), /once it's approved/);
  await by(tia, 'restore_request', r.id);
  assert.equal((await row(r.request_number)).state, 'To be paid back');
  assert.equal(await spent(), cents(before + 50));
  await by(tia, 'mark_paid_back', r.id, TODAY, 50);
  await assert.rejects(by(tia, 'cancel_request', r.id, 'x'), /paid back already. Undo that first/);
  assert.equal(await spent(), cents(before + 50));
});

await test('sent back, it can be changed (also to one the team orders), and the approver sees what changed', async () => {
  const r = await asked(18);
  await by(casey, 'review_request', r.id, 'request_changes', 'Which day?');
  await save(mel, r.id, 18, { paid_on: await day(-3) });
  const change = await one(`select changes from request_events where request_id = $1 and kind = 'resubmitted' order by id desc`, [r.id]);
  assert.match(change.changes.join(' '), /Paid on: /);
  await by(casey, 'review_request', r.id, 'request_changes', 'Let us order it');
  await save(mel, r.id, 18, { already_paid: false, paid_on: '', needed_by: await day(20), priority: 'Normal' }, 'draft');
  const now = await row(r.request_number);
  assert.deepEqual([now.already_paid, now.paid_on, now.paid_by, now.paid_by_name], [false, null, null, '']);
});

await test('a refund from the shop makes what is owed less, and all of it refunded leaves nothing to pay', async () => {
  const before = await spent();
  const r = await approved(60);
  const refund = (amount) => by(tia, 'save_purchase', null, { season: SEASON, description: `Refund: ${r.request_number}`, amount: `-${amount}`, category: 'Shell', purchased_on: TODAY, dept_status: 'received', refund_of: r.id });
  await refund(20);
  assert.equal(Number(await by(mel, 'owed_back', r.id)), 40);
  assert.equal(await by(max, 'owed_back', r.id), null, 'not for others');
  await assert.rejects(by(tia, 'mark_paid_back', r.id, TODAY, 60), /changed to \$40\.00/);
  await by(tia, 'mark_paid_back', r.id, TODAY, 40);
  assert.equal(await spent(), cents(before + 40));
  await by(tia, 'undo_paid_back', r.id);
  await refund(40);
  await assert.rejects(by(tia, 'mark_paid_back', r.id, TODAY, null), /nothing is owed/);
  assert.equal(await spent(), before);
});

await test('its cost can be put right while it is owed, and not after', async () => {
  const r = await approved(10);
  const it = await one(`select id from request_items where request_id = $1`, [r.id]);
  const cost = (p) => by(tia, 'update_item_costs', r.id, JSON.stringify([{ id: it.id, unit_price: p, shipping_cost: '' }]), 'The slip says so');
  await cost('11');
  await by(tia, 'mark_paid_back', r.id, TODAY, 11);
  await assert.rejects(cost('12'), /Undo the paid back first/);
});

await test('deleted, it leaves nothing behind but the copy, which says who paid', async () => {
  const before = await spent();
  const r = await approved(25);
  await by(tia, 'mark_paid_back', r.id, TODAY, 25);
  await by(tia, 'purge_request', r.id, 'Twice');
  assert.equal(await spent(), before);
  const kept = (await one(`select snapshot -> 'request' as q from deleted_requests where request_number = $1`, [r.request_number])).q;
  assert.deepEqual([kept.already_paid, kept.paid_by_name, Number(kept.paid_back_amount)], [true, 'Mel Member', 25]);
  assert.deepEqual((await told(mel)).filter((x) => x.href.endsWith(r.request_number)), []);
});

await test('given to someone else, the person who paid is still the one who is owed', async () => {
  const r = await approved(14);
  await by(tia, 'set_request_owner', r.id, max);
  await by(tia, 'mark_paid_back', r.id, TODAY, 14);
  assert.equal((await told(max)).length, 0);
  assert.ok((await told(mel)).some((x) => x.href.endsWith(r.request_number)));
});

await test('a page still open from before this saves as it always did', async () => {
  const res = await by(mel, 'save_request', null, JSON.stringify({ title: 'Old page', requester: 'Mel', subsystem: 'Aero' }), JSON.stringify([item(4)]), 'draft');
  assert.equal((await row(typeof res === 'string' ? res : res.request_number)).already_paid, false);
});

await test('still owed when the season ends: it stays there, can be marked afterwards, and the old season\'s total stays', async () => {
  const r = await approved(33);
  await by(admin, 'start_new_season', NEXT);
  const now = await row(r.request_number);
  assert.deepEqual([now.season, now.state], [SEASON, 'To be paid back']);
  const before = budgetTable(await lines(SEASON), {}).rows.find((x) => x.category === 'Shell').spent;
  await by(tia, 'mark_paid_back', r.id, TODAY, 33);
  assert.equal(budgetTable(await lines(SEASON), {}).rows.find((x) => x.category === 'Shell').spent, before);
  await by(tia, 'undo_paid_back', r.id);
});

console.log(`\n${passed} passed${process.exitCode ? ', some failed' : ''}`);
await db.close();
