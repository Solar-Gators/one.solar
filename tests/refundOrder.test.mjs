/**
 * A refund knows its order (144): refunded and then cancelled gives the money back once, in the budget, on Finances and for an AI,
 * also for refunds that only have the order's number in their text, and in a season that ended.
 *
 *   node tests/refundOrder.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';
import { ledgerLines, budgetTable } from '../orders/js/ledger.js';
import * as ledger from '../orders/js/ledger.js';
import * as sums from '../orders/js/seasonMath.js';
import * as ui from '../orders/js/ui.js';

const { seasonNumbers, endedSeason } = sums;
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
const mel = await person('Mel Member', ['member']);
await db.query(`insert into roles (key, label) values ('buyer', 'Buyer')`);
await db.query(`insert into role_permissions (role, permission) values ('buyer', 'request.order')`);
const bea = await person('Bea Buyer', ['member', 'buyer']);   // orders, but doesn't see Finances
const SEASON = await call('current_season');
const NEXT = SEASON.split('-').map((y) => Number(y) + 1).join('-');
await db.query(`update app_settings set value = value || $1 where key = 'workflow'`, [{ budgets: { field: 'budget_line', amounts: { Shell: '1000', Motor: '500' } } }]);
await by(admin, 'ai_save_team', JSON.stringify({ on: true, ceiling: 'admin', apps_off: [] }));
await by(tia, 'ai_connect', 'client-x', 'An AI', 'read');

let k = 0;
async function order(price, more = {}) {
  const number = more.number || `RF-${++k}`;
  const { id } = await one(`insert into requests (request_number, title, status, season, requester, created_by, data) values ($1, 'Foam', $2, $3, 'Mel', $4, $5) returning id`,
    [number, more.status || 'Ordered', more.season || SEASON, mel, { budget_line: more.line || 'Shell' }]);
  for (const [i, p] of [].concat(price).entries()) await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price, vendor) values ($1, $2, $3, 1, $4, 'V')`, [id, i, `Part ${i + 1}`, p]);
  await db.query(`insert into order_information (request_id, order_date, department_order_number) values ($1, os_today(), '1')`, [id]);
  return { id, number };
}
/** As the page saves it. link: false is a refund from before 144 (or from a page still open from then). */
const refund = (o, amount, { link = true, text = `Refund: ${o.number} Foam`, line = 'Shell', season = SEASON } = {}) => by(tia, 'save_purchase', null,
  { season, description: text, amount: `-${amount}`, category: line, purchased_on: `${SEASON.slice(0, 4)}-10-01`, dept_status: 'received', ...(link ? { refund_of: o.id } : {}) });

/** What Finances shows, from the rows as the page reads them. */
async function rows(season = SEASON) {
  const of = new Map((await by(tia, 'finance_refunds')).map((x) => [x.id, x]));
  const purchases = (await all(`select * from finance_purchases order by created_at`)).map((p) => (of.has(p.id) ? { ...p, refund: of.get(p.id) } : p));
  const requests = await all(`select r.*, request_total(r.id) as total from requests r where season = $1`, [season]);
  return { season, purchases, requests, field: 'budget_line' };
}
async function spent(category = 'Shell') {
  const page = budgetTable(ledgerLines(await rows()), { Shell: 1000, Motor: 500 }).rows.find((r) => r.category === category)?.spent || 0;
  const used = Number((await by(tia, 'budget_use', null)).find((b) => b.value === category)?.used || 0);
  const said = (await as(tia, () => call('ai_run', 'spending', JSON.stringify({ category })), 'client-x')).data.spent;
  assert.deepEqual([used, Number(said)], [page, page], 'the budget, an AI and Finances agree');
  return page;
}

console.log('A refund knows its order (144)');

await test('cancelling a refunded order takes off only what was not refunded yet, and putting it back counts both again', async () => {
  const o = await order(66.67);
  assert.equal(await spent(), 66.67);
  const id = await refund(o, 66.67);
  assert.equal((await one(`select refund_of from finance_purchases where id = $1`, [id])).refund_of, o.id);
  assert.equal(await spent(), 0);
  await by(tia, 'cancel_request', o.id, 'gone');
  assert.equal(await spent(), 0);
  const p = await order(210);
  await refund(p, 50);
  await refund(p, 10);
  assert.equal(await spent(), 150);
  await by(tia, 'cancel_request', p.id, 'gone');
  assert.equal(await spent(), 0);
  await by(tia, 'restore_request', p.id);
  assert.equal(await spent(), 150);
  await by(tia, 'cancel_request', p.id, 'gone');
});

await test("a refund from before, with only the order's number in its text, is recognised; anything unclear is left alone", async () => {
  const o = await order(100, { number: 'SG27-005' });
  const other = await order(40, { number: 'SG27-006' });
  await refund(o, 30, { link: false });
  assert.equal(await spent(), 110);
  await by(tia, 'cancel_request', o.id, 'gone');
  assert.equal(await spent(), 40);
  // a number it had before
  await db.query(`update requests set former_numbers = '{SG26-900}' where id = $1`, [o.id]);
  const old = await refund(o, 5, { link: false, text: 'refund for sg26-900, damaged' });
  assert.equal(await spent(), 40);
  const dashed = await order(70, { number: 'SG-27-005' });   // a prefix with a dash in it
  await refund(dashed, 70, { link: false });
  await by(tia, 'cancel_request', dashed.id, 'gone');
  assert.equal(await spent(), 40);
  // two orders, none, part of a longer number, or not a refund: it keeps counting
  const loose = [await refund(o, 1, { link: false, text: 'Refund for SG27-005 and SG27-006' }), await refund(o, 2, { link: false, text: 'Refund: foam' }), await refund(o, 4, { link: false, text: 'Refund: SG27-0051' })];
  assert.equal(await spent(), 33);
  const bill = await by(tia, 'save_purchase', null, { season: SEASON, description: 'Extra shipping for SG27-005', amount: '7', category: 'Shell', dept_status: 'paid' });
  assert.equal(await spent(), 40);
  await db.query(`delete from finance_purchases where id = any($1)`, [[...loose, bill, old]]);
  await db.query(`delete from requests where id = $1`, [other.id]);
});

await test("an order deleted later: a refund that only has its number in the text stops counting too", async () => {
  const start = await spent();
  const o = await order(100, { number: 'SG27-040' });
  await refund(o, 100, { link: false });
  await by(tia, 'cancel_request', o.id, 'gone');
  assert.equal(await spent(), start);
  await by(tia, 'purge_request', o.id, 'A duplicate');
  assert.equal(await spent(), start);
  const p = await order(80, { number: 'SG27-041' });   // deleted without being cancelled first, and found by a number it had
  await db.query(`update requests set former_numbers = '{SG26-041}' where id = $1`, [p.id]);
  await refund(p, 30, { link: false, text: 'Refund: SG26-041 Foam' });
  assert.equal(await spent(), start + 50);
  await by(tia, 'purge_request', p.id, 'A duplicate');
  assert.equal(await spent(), start);
  // an order there is now goes before a deleted one with the same number
  const again = await order(20, { number: 'SG27-040' });
  assert.equal(await spent(), start + 20 - 100);
  await db.query(`delete from requests where id = $1`, [again.id]);
  assert.ok((await by(tia, 'finance_refunds')).filter((x) => /SG27-04/.test(x.number)).every((x) => x.status === 'gone'));
  await db.query(`delete from finance_purchases where description ~ 'SG2[67]-04'`);
  await db.query(`delete from deleted_requests`);
});

await test("the order's title names another order: the number right after \"Refund: \" is the one", async () => {
  const start = await spent();
  const [o, other] = [await order(100, { number: 'SG27-050' }), await order(15, { number: 'SG27-051' })];
  await refund(o, 100, { link: false, text: 'Refund: SG27-050 Again, instead of SG27-051' });
  await by(tia, 'cancel_request', o.id, 'gone');
  assert.equal(await spent(), start + 15);
  // a purchase of its own that names an order isn't that order: the page wrote no number after "Refund: "
  await refund(o, 3, { link: false, text: 'Refund: glue for SG27-050' });
  assert.equal(await spent(), start + 12);
  await db.query(`delete from requests where id = any($1)`, [[o.id, other.id]]);
  await db.query(`delete from finance_purchases where description ~ 'SG27-05'`);
});

await test('a minus line that only mentions an order is not its refund; one that says it is a refund is', async () => {
  const start = await spent();
  const o = await order(90, { number: 'SG27-060' });
  await refund(o, 10, { link: false, text: 'Moved from Motor, see SG27-060' });
  await refund(o, 5, { link: false, text: 'SG27-060 credit' });
  await by(tia, 'cancel_request', o.id, 'gone');
  assert.equal(await spent(), start - 15, 'both keep counting');
  await refund(o, 20, { link: false, text: 'Refund for SG27-060' });
  assert.equal(await spent(), start - 15);
  await db.query(`delete from requests where id = $1`, [o.id]);
  await db.query(`delete from finance_purchases where description ~ 'SG27-06'`);
});

await test('a renamed or changed category: both sides still cancel out', async () => {
  const o = await order(80, { line: 'Motor' });
  await refund(o, 20, { line: 'Shell' });   // the refund was moved to another category
  assert.deepEqual([await spent('Motor'), await spent('Shell')], [80, -20]);
  await by(tia, 'cancel_request', o.id, 'gone');
  assert.deepEqual([await spent('Motor'), await spent('Shell')], [0, 0]);
});

await test('a deleted order: its refund stops counting with it, and the line stays', async () => {
  const o = await order(60);
  const id = await refund(o, 25);
  assert.equal(await spent(), 35);
  await db.query(`delete from requests where id = $1`, [o.id]);
  assert.equal(await spent(), 0);
  assert.ok(await one(`select 1 from finance_purchases where id = $1`, [id]));
});

await test('who may see it: the cancel box tells the amounts only to people who see Finances', async () => {
  const o = await order([100, 50, 25]);
  await refund(o, 40);
  await db.query(`update request_items set arrived_on = os_today() where request_id = $1 and position < 2`, [o.id]);
  assert.deepEqual(await by(tia, 'cancel_facts', o.id), { total: 175, refunded: 40, here: ['Part 1', 'Part 2'], too_late: null });
  assert.equal((await by(bea, 'cancel_facts', o.id)).refunded, null);
  await assert.rejects(by(mel, 'cancel_facts', o.id), /does not allow/);
  assert.deepEqual(await by(mel, 'finance_refunds'), []);
  assert.deepEqual(await by(bea, 'finance_refunds'), []);
  await assert.rejects(as(null, () => call('finance_refunds')), /permission denied/);
  await assert.rejects(as(tia, () => all(`select * from refund_orders()`)), /permission denied/);
  await assert.rejects(by(mel, 'save_purchase', null, { season: SEASON, description: 'x', refund_of: o.id }), /does not allow/);
  await assert.rejects(by(tia, 'save_purchase', null, { season: SEASON, description: 'x', refund_of: mel }), /not found/);
  await by(tia, 'cancel_request', o.id, 'gone');
});

await test('what the cancel box says', () => {
  const says = (f) => ui.cancelNotes(f);
  assert.deepEqual(says(null), []);
  assert.deepEqual(says({ total: 10, refunded: 0, here: [] }), []);
  assert.deepEqual(says({ total: 10, refunded: null, here: [] }), []);
  assert.match(says({ total: 210, refunded: 50, here: [] })[0], /\$50\.00 of its \$210\.00 was refunded already, so cancelling takes the other \$160\.00/);
  assert.match(says({ total: 210, refunded: 210, here: [] })[0], /changes nothing/);
  assert.match(says({ total: 66.67, refunded: 100, here: [] })[0], /\$100\.00 was refunded already, \$33\.33 more than the \$66\.67 it cost\. Cancelling stops counting that \$33\.33 too\./);
  assert.match(says({ total: 1, refunded: 0, here: ['Nut'] })[0], /Already here: "Nut"\..*its cost/);
  assert.match(says({ total: 1, refunded: null, here: ['A', 'B', 'C', 'D', 'E'] })[0], /"A", "B", "C" and 2 more\..*Edit items/);
});

await test('a season that ended: only a refund of a cancelled order moves, nothing else', async () => {
  await db.exec(`delete from finance_purchases; delete from requests`);
  const kept = await order(300);
  await refund(kept, 20);
  const before = await order(90);          // refunded and cancelled before the season ended
  await refund(before, 90, { link: false });
  await by(tia, 'cancel_request', before.id, 'gone');
  const late = await order(210);           // still on its way when it ended
  const shape = (r) => { const s = seasonNumbers(r); return { spent: s.table.total.spent, days: s.lines.map((l) => [l.key, l.date, l.amount]) }; };
  await by(admin, 'save_season_step', NEXT, 2, { orders: { finish: 'stay', drafts: 'leave' } }, true);
  await by(admin, 'start_planned_season', NEXT);
  await by(tia, 'record_late_money', SEASON, 'refund', { description: `${late.number}, sent back`, amount: '50', on: `${NEXT.slice(0, 4)}-09-01`, category: 'Shell' }, false);
  await by(tia, 'cancel_request', late.id, 'gone');
  const past = await by(tia, 'finished_season', SEASON);
  const now = await rows();
  const without = { ...now, purchases: now.purchases.map(({ refund: _, ...p }) => p) };   // as it was added up before
  const see = (r) => shape(endedSeason(past, { ...r, funds: [], stages: [], budgets: { field: 'budget_line' } }));
  const [is, was] = [see(now), see(without)];
  assert.equal(was.spent, 300 - 20 - 90 - 50, 'the fault: both given back twice');
  assert.equal(is.spent, 280);
  assert.deepEqual(is.days, was.days, 'every line keeps its day and its amount');
  // "when it ended": the order still on its way counted then, the cancelled one and its refund didn't
  assert.equal(shape({ season: SEASON, ...sums.keptThen(past.kept, now.purchases) }).spent, 490);
  assert.equal(shape({ season: SEASON, ...sums.keptThen(past.kept, without.purchases) }).spent, 400);
  const same = { ...now, purchases: now.purchases.filter((p) => p.refund?.status !== 'Cancelled') };
  const plain = { ...same, purchases: same.purchases.map(({ refund: _, ...p }) => p) };
  assert.deepEqual(see(same), see(plain), 'without such a refund nothing moves');
});

await test('what was refunded so far: every refund of the order counts, linked or only in the text, not a cancelled one; and what is left', () => {
  const order = { id: 'o1', request_number: 'SG27-300', title: 'Foam', status: 'Ordered', season: SEASON, total: 108.6 };
  const back = (id, amount, more = {}) => ({ id, season: SEASON, description: 'Refund: SG27-300 Foam', amount: `-${amount}`, dept_status: 'received', refund: { request_id: 'o1', number: 'SG27-300', status: 'Ordered' }, ...more });
  const line = (...purchases) => ledgerLines({ requests: [order], purchases, season: SEASON }).find((l) => l.kind === 'request');
  assert.equal(line().refunded, 0);
  assert.equal(line(back('a', '60.00')).refunded, 60);
  assert.equal(line(back('a', '60.10'), back('b', '0.20', { season: NEXT })).refunded, 60.3, 'one recorded in the next season too');
  assert.equal(line(back('a', 60), back('b', 5, { dept_status: 'cancelled' })).refunded, 60);
  assert.equal(line(back('a', 60, { refund: { request_id: 'other', number: 'SG27-301', status: 'Ordered' } })).refunded, 0);

  // a purchase that isn't a request: its refund only has its name
  const own = (id, description, amount) => ({ id, season: SEASON, description, amount, dept_status: 'received' });
  const cells = (...more) => ledgerLines({ purchases: [own('c', 'Cells', 850), ...more], season: SEASON }).find((l) => l.purchaseId === 'c');
  assert.equal(cells(own('r', 'Refund: Cells', -50)).refunded, 50);
  assert.equal(cells(own('r', 'Refund: Cells and tape', -50)).refunded, 0);
  assert.equal(cells(own('r', 'Refund: Cells', -50), own('d', 'Cells', 90)).refunded, 0, 'two with that name: no telling which');

  assert.equal(ledger.refundLeft(line(back('a', '60.00'))), 48.6);
  assert.equal(ledger.refundLeft(line(back('a', '60.00'), back('b', '60.00'))), 0);
  // late money of a season that ended has the order's number in what was typed: the same limit, when it names one order
  const both = ledgerLines({ requests: [order, { ...order, id: 'o2', request_number: 'SG27-30' }], purchases: [back('a', '60.00')], season: SEASON });
  assert.equal(ledger.orderIn(both, 'sg27-300, sent back')?.request.id, 'o1');
  assert.equal(ledger.orderIn(both, 'SG27-300 and SG27-30'), null);
  assert.equal(ledger.orderIn(both, 'Tape'), null);
  assert.equal(ui.tooMuchBack(both[0], 48.6), '');
  assert.equal(ui.tooMuchBack(both[0], 50), "That's more than the $48.60 that's left. It cost $108.60, and $60.00 was refunded already.");
  assert.equal(ui.tooMuchBack(both[1], 109), "That's more than the $108.60 it cost.");
  assert.equal(ui.tooMuchBack({ amount: 10, refunded: 12 }, 1), 'All of the $10.00 it cost was refunded already.');
  const says = (l) => ui.refundedSoFar(l);
  assert.equal(says(line()), '');
  assert.equal(says(line(back('a', 60))), '$60.00 of $108.60');
  assert.equal(says(line(back('a', 60), back('b', 48.6))), '$108.60, all of it');
  assert.equal(says(line(back('a', 60), back('b', 60))), '$120.00, $11.40 more than it cost');
});

await test('no saved row is changed by the migration, and it can run on rows that are there', () => {
  const sql = readFileSync(new URL('../supabase/migrations/144_refunds_of_orders.sql', import.meta.url), 'utf8').replace(/as \$(function)?\$[\s\S]*?\$(function)?\$;?/gi, '');
  assert.doesNotMatch(sql, /^\s*(update|delete|insert)\s/im);
});

console.log(`\n${passed} passed`);
await db.close();
