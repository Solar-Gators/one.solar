/**
 * The same number everywhere (143): one order's cost to the cent, the money that came in, its old number, what's reserved and
 * what's to receive are the same in the pages, the database and what a connected AI is told.
 *
 *   node tests/sameNumbers.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import * as ledger from '../orders/js/ledger.js';
import { isInKind } from '../orders/js/sponsorMeans.js';
import * as core from '../orders/js/inventory/core.js';
import { seasonNumbers, endedSeason, countedCards, seasonFunding } from '../orders/js/seasonMath.js';
import { round2, itemTotal } from '../orders/js/ui.js';

process.env.TZ = 'America/New_York';
const db = await freshDb();
await db.exec(`set timezone to 'UTC'`);   // as the live database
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
const ai = (uid, tool, args = {}) => as(uid, () => call('ai_run', tool, JSON.stringify(args)), 'client-x');
const told = async (...a) => {
  const r = await ai(...a);
  assert.equal(r.error, undefined, r.error);
  return r.data;
};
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
const wes = await person('Wes Watcher', ['member']);
const gus = await person('Gus Guest', ['guest']);
// sees Finances, not the Sponsors board
await db.query(`insert into roles (key, label) values ('books', 'Books')`);
await db.query(`insert into role_permissions (role, permission) values ('books', 'finances.view')`);
const bo = await person('Bo Books', ['member', 'books']);
const season = await call('current_season');
await db.query(`update app_settings set value = value || $1 where key = 'workflow'`, [{ budgets: { field: 'budget_line', amounts: { Shell: '1000' } } }]);
const connect = async () => {
  for (const u of [tia, mel, bo]) await by(u, 'ai_connect', 'client-x', 'An AI', 'read');
};
const team = (off = []) => by(admin, 'ai_save_team', JSON.stringify({ on: true, ceiling: 'admin', apps_off: off }));
await team();
await connect();
let k = 0;
/** A request as the database ends up with it; items: [[name, quantity, price, shipping]]. */
async function request(status, items, more = {}) {
  const number = more.number || `N-${++k}`;
  const { id } = await one(`insert into requests (request_number, title, status, season, requester, created_by, subsystem, data) values ($1, $2, $3, $4, 'Mel', $5, 'Aero', '{"budget_line": "Shell"}') returning id`,
    [number, more.title || number, status, season, mel]);
  const lines = [];
  for (const [i, x] of items.entries()) {
    lines.push((await one(`insert into request_items (request_id, position, item_name, quantity, unit_price, shipping_cost, vendor) values ($1, $2, $3, $4, $5, $6, 'V') returning id`, [id, i, ...x.concat(Array(4 - x.length).fill(null))])).id);
  }
  if (['Ordered', 'Received', 'Cancelled'].includes(status)) await db.query(`insert into order_information (request_id, order_date, department_order_number) values ($1, os_today(), '1')`, [id]);
  return { id, number, lines };
}
const page = (items) => round2(items.reduce((t, [, quantity, unit_price, shipping]) => t + itemTotal({ quantity, unit_price }) + (shipping || 0), 0));

console.log('The same number everywhere (143)');

await test('a line costs the same to the cent on the pages and in the database, half cents included', async () => {
  const pairs = [[45, 0.0125], [7, 0.995], [1, 15.005], [1, 1.005], [3, 0.335], [1, 0], [2.5, 0.01], [1000, 0.0145]];
  for (let i = 0; i < 400; i++) pairs.push([(i * 7) % 113 + 1, ((i * 7919) % 100000) / 10000]);
  const rows = await all(`select (x ->> 0)::numeric q, (x ->> 1)::numeric p, order_line_total((x ->> 0)::numeric, (x ->> 1)::numeric)::text t from jsonb_array_elements($1) x`, [JSON.stringify(pairs)]);
  for (const r of rows) assert.equal(Number(r.t), itemTotal({ quantity: r.q, unit_price: r.p }), `${r.q} × ${r.p}`);
  assert.equal(await call('order_line_total', null, null) * 1, 0);
});

await test('an order costs the same on its page, in the budget, in the approval check and for an AI', async () => {
  const items = [['Resistor', 45, 0.0125, 6.67], ['Rivet', 7, 0.995], ['Tape', 1, 15.005]];
  const { id, number } = await request('Ordered', items);
  const want = page(items);
  assert.equal(Number(await call('request_total', id)), want);
  assert.equal((await told(tia, 'get_order', { id: number })).total, want);
  assert.equal((await told(tia, 'list_orders', { q: number })).orders.find((o) => o.number === number).total, want);
  const spent = await told(tia, 'spending', { by: 'category' });
  const used = (await by(tia, 'budget_use', null)).find((b) => b.value === 'Shell').used;
  assert.equal(spent.spent, want);
  assert.equal(Number(used), want);
});

await test('an imported order that waits for approval (142) counts the same everywhere, and as spent only once it is ordered', async () => {
  const ced = await person('Ced Chief', ['member', 'treasurer', 'ce']);
  await db.query(`insert into role_permissions (role, permission) select 'ce', x from unnest(array['seasons.manage', 'finances.view', 'request.review']) x on conflict do nothing`);
  const items = [['Resistor', 45, 0.0125, 6.67], ['Tape', 1, 15.005]];
  const want = page(items);
  // a rule that starts at exactly what the page says it costs
  const before = (await one(`select value from app_settings where key = 'workflow'`)).value;
  await db.query(`update app_settings set value = value || $1 where key = 'workflow'`, [{ rules: [{ id: 'r', name: 'Costly', when: { minTotal: String(want) }, then: { type: 'people', people: [tia], needAll: false } }] }]);
  const used = async () => { const b = (await by(tia, 'budget_use', null)).find((x) => x.value === 'Shell'); return [Number(b.used), Number(b.pending)]; };
  const [u0, p0] = await used();
  const sheet = [{ title: 'From the sheet', status: 'Ordered', approver: 'Someone', ticket: '77', date: '2026-10-01', subsystem: 'Aero', data: { budget_line: 'Shell' }, items: items.map(([item_name, quantity, unit_price, shipping_cost]) => ({ item_name, quantity: String(quantity), unit_price: String(unit_price), shipping_cost: shipping_cost ? String(shipping_cost) : '' })) }];
  assert.equal(await by(ced, 'import_requests_once', JSON.stringify(sheet), 'Orders.xlsx', false), 1);
  const r = await one(`select id, status, approval_plan, request_number n from requests where title = 'From the sheet'`);
  assert.deepEqual([r.status, r.approval_plan.type], ['Submitted', 'people'], 'the rule sees the same total as the page');
  assert.equal(Number(await call('request_total', r.id)), want);
  assert.equal((await told(tia, 'get_order', { id: r.n })).total, want);
  assert.deepEqual((await used()).map(round2), [u0, round2(p0 + want)]);
  assert.equal(ledger.ledgerLines({ requests: [{ id: r.id, status: r.status, total: want }] }).length, 0, 'not on Finances while it waits');
  await db.query(`update requests set status = 'Ordered' where id = $1`, [r.id]);
  assert.deepEqual((await used()).map(round2), [round2(u0 + want), p0]);
  await db.query(`delete from requests where id = $1`, [r.id]);
  await db.query(`update app_settings set value = $1 where key = 'workflow'`, [before]);
});

await test('sending a request again without changing it says no new total', async () => {
  const items = [['Resistor', 45, 0.0125]];
  const { id } = await request('Submitted', items);
  const snap = { items: [{ item_name: 'Resistor', quantity: '45', unit_price: '0.0125', shipping_cost: null }] };
  await db.query(`insert into request_events (request_id, kind, actor_id, actor_name, snapshot, created_at) values ($1, 'submitted', $2, 'Mel', $3, now() - interval '2 hours'), ($1, 'resubmitted', $2, 'Mel', $3, now())`, [id, mel, snap]);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [tia]);   // a helper of the approval check, so not called by a page
  const said = (await one(`select request_changes_since($1, now() - interval '1 hour') r`, [id])).r;
  assert.ok(!said.some((x) => /^Total/.test(x)), said.join());
});

await test("money that came in: an AI is told what Finances shows, with the sponsors' part where that person sees it", async () => {
  const stages = [{ key: 'new', label: 'New', kind: 'open' }, { key: 'committed', label: 'Committed', kind: 'open' }, { key: 'received', label: 'Received', kind: 'received' }, { key: 'thanked', label: 'Thanked', kind: 'done' }];
  await db.query(`update app_settings set value = value || $1 where key = 'sponsors'`, [JSON.stringify({ stages })]);
  const fund = async (name, kind, expected, received, position) => (await one(`insert into finance_funds (season, name, kind, expected, received, position) values ($1, $2, $3, $4, $5, $6) returning id`, [season, name, kind, expected, received, position])).id;
  const uni = await fund('University', 'University allocation', 3000, 2000, 0);
  await fund('Alumni', 'Donations', null, null, 1);
  const gifts = await fund('Parts', 'In-kind (parts or services)', 100, null, 2);
  const card = (name, stage, amount, fund_id = null, kind = 'Sponsorship') => db.query(`insert into sponsor_cards (name, stage, season, amount, fund_id, kind) values ($1, $2, $3, $4, $5, $6)`, [name, stage, season, amount, fund_id, kind]);
  await card('A', 'received', 500, uni);
  await card('B', 'committed', 900, uni);
  await card('C', 'new', 7000, uni);
  await card('D', 'thanked', 250);
  await card('E', 'received', 60, uni, 'Discount');
  await card('F', 'received', 80, gifts, 'In-kind (parts or services)');
  await card('G', 'received', 90, null, 'Donated goods');
  const cards = await all(`select * from sponsor_cards where season = $1`, [season]);
  const funds = await all(`select * from finance_funds where season = $1 order by position`, [season]);
  const sponsors = { cards: countedCards(cards, stages) };
  const total = seasonFunding(funds, sponsors);
  const money = (rows) => rows.filter((f) => !isInKind(f.kind)).reduce((t, f) => ({ expected: t.expected + (f.expected || 0), received: t.received + (f.received || 0) }), { expected: 0, received: 0 });
  const rows = (await told(tia, 'budget_summary')).funding;
  assert.deepEqual(rows.map((f) => [f.name, f.expected, f.received]), [['University', 3400, 2500], ['Alumni', null, null], ['Parts', 100, 80], ['Sponsors board', 250, 250]]);
  assert.deepEqual(money(rows), { expected: total.expected, received: total.received });
  // the Excel sheet's rows: the same amounts, an empty cell where nobody filled one in, and they add up to its total
  const sheet = funds.map((f) => ({ kind: f.kind, ...ledger.fundAmounts(f, null) }));
  assert.deepEqual(sheet.map((f) => [f.expected, f.received]), [[3400, 2500], [null, null], [100, 80]]);
  assert.equal(money(sheet).received + sponsors.received, total.received);
  // someone who can't open the Sponsors board: the sources alone, as on their Finances page
  assert.deepEqual((await told(bo, 'budget_summary')).funding.map((f) => f.received), [2000, null, null]);
  await team(['sponsors']);
  const without = await told(tia, 'budget_summary');
  assert.deepEqual(without.funding.map((f) => f.received), [2000, null, null]);
  assert.match(without.left_out, /sponsors gave/);
  await team();
  assert.ok((await ai(mel, 'budget_summary')).error, 'a member is still refused');
  assert.deepEqual(await by(mel, 'ai_funding', season, true), [], 'and gets nothing from the helper');
});

await test('an order that moved to a new season is found by the number it had', async () => {
  const { id, number } = await request('Approved', [['Nose cone', 1, 90]], { number: 'NEW-7', title: 'Nose' });
  await db.query(`update requests set former_numbers = '{OLD-7}' where id = $1`, [id]);
  assert.equal((await told(tia, 'get_order', { id: 'old-7' })).number, number);
  assert.deepEqual((await by(mel, 'search_everything', 'old-7', 5)).filter((x) => x.kind === 'request').map((x) => x.id), [number]);
  assert.equal((await told(tia, 'search', { q: 'OLD-7' })).results[0].id, number);
  // the number an order has now wins over one another had
  const now = await request('Approved', [['Other', 1, 1]], { number: 'OLD-7' });
  assert.equal((await told(tia, 'get_order', { id: 'OLD-7' })).number, now.number);
  // someone else's draft isn't found by it either
  const draft = await request('Draft', [['Secret', 1, 1]]);
  await db.query(`update requests set former_numbers = '{OLD-9}' where id = $1`, [draft.id]);
  assert.match((await ai(bo, 'get_order', { id: 'OLD-9' })).error || 'found', /no order/);
  assert.deepEqual((await by(bo, 'search_everything', 'OLD-9', 5)).filter((x) => x.kind === 'request'), []);
  assert.deepEqual((await by(gus, 'search_everything', 'OLD-7', 5)).filter((x) => x.kind === 'request'), []);
});

const loc = await by(admin, 'inventory_save_location', null, { name: 'Cabinet', code: 'C1', kind: 'cabinet' });
const bolt = await by(admin, 'inventory_save_item', null, { name: 'M5 bolt', unit: 'ea', decimals: 0, mpn: 'BOLT-M5', default_location_id: loc });
const op = () => crypto.randomUUID();

await test('reserved on a new request is what is still needed, the same as Inventory says', async () => {
  const space = await by(admin, 'pm_save_project', null, { key: 'num', name: 'Numbers' });
  const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id])).id;
  const item = await by(admin, 'pm_create_item', null, { project_id: space.id, type_id: type, title: 'Fit bolts' });
  await by(admin, 'pm_add_ref', item.id, 'inventory', bolt, '');
  await by(admin, 'pm_set_ref_qty', (await one(`select id from pm_refs where item_id = $1`, [item.id])).id, 120);
  await by(admin, 'inventory_adjust', op(), { item_id: bolt, location_id: loc, set_to: 300, reason: 'counted' });
  const said = async () => (await by(admin, 'request_hints', JSON.stringify([{ part: 'BOLT-M5' }]), '', null)).lines[0].shelf.reserved;
  const have = async () => (await by(admin, 'inventory_reserved', [bolt]))[bolt]?.total ?? 0;
  assert.deepEqual([await said(), await have()], [120, 120]);
  await by(admin, 'inventory_consume', op(), { item_id: bolt, location_id: loc, qty: 100, work_item_id: item.id });
  assert.deepEqual([await said(), await have()], [20, 20]);
  await by(admin, 'inventory_consume', op(), { item_id: bolt, location_id: loc, qty: 50, work_item_id: item.id });
  assert.deepEqual([await said(), await have()], [0, 0], 'more used than asked for');
});

await test('deliveries to receive: the count is the list it opens, ticked as arrived or partly put away', async () => {
  const same = async () => {
    const list = (await by(admin, 'inventory_order_lines', null, false)).filter((l) => Number(l.outstanding) > 0);
    assert.equal((await by(admin, 'inventory_overview')).waitingLines, list.length);
    return list.length;
  };
  const before = await same();
  const o = await request('Ordered', [['Bolts, 100', 3, 8], ['Washers', 2, 4]]);
  assert.equal(await same(), before + 2);
  await by(admin, 'set_items_arrived', o.id, [o.lines[0]], true, null, '');
  assert.equal(await same(), before + 2, 'arrived, but still to put away');
  await by(admin, 'set_items_arrived', o.id, [o.lines[0]], false, null, '');
  await by(admin, 'inventory_link_order_line', o.lines[0], bolt, 100);
  await by(admin, 'inventory_receive_order', op(), { line_id: o.lines[0], qty: 1, destination: 'stock', location_id: loc });
  await by(admin, 'mark_received', o.id, null, 'office');
  assert.equal(await same(), before + 1, 'two packs of a received order are still to put away');
  // the shelf's "Arrived, but not in inventory yet" names both of them
  const lines = await all(`select id, item_name, quantity from request_items where request_id = $1 and arrived_on is not null and not arrived_via_inventory order by position`, [o.id]);
  const receipts = await all(`select request_item_id, qty_order, reversed_at from inventory_receipts where request_id = $1`, [o.id]);
  assert.deepEqual(core.notStored(lines, receipts).map((l) => l.item_name), ['Bolts, 100', 'Washers']);
  assert.deepEqual(core.notStored(lines, [{ request_item_id: lines[0].id, qty_order: '3' }]).map((l) => l.item_name), ['Washers']);
  assert.deepEqual(core.notStored(lines, [{ request_item_id: lines[0].id, qty_order: '3', reversed_at: 'x' }]).length, 2, 'an undone delivery is not in');
});

await test('putting a cancelled order back messages nobody; cancelling it still does', async () => {
  await db.query(`update app_settings set value = value || '{"enabled": true, "events": {"request_update": {"email": true}, "cancelled": {"email": true}, "ordered": {"email": true}}}' where key = 'notifications'`);
  const o = await request('Ordered', [['Tape', 1, 1]]);
  await db.query(`insert into request_watchers (request_id, user_id) values ($1, $2)`, [o.id, wes]);
  const sent = async () => (await all(`select event from notification_outbox where request_id = $1 and status = 'pending' order by event`, [o.id])).map((x) => x.event);
  await by(tia, 'cancel_request', o.id, 'gone');
  assert.deepEqual(await sent(), ['cancelled', 'request_update']);
  await db.query(`delete from notification_outbox`);
  await by(tia, 'restore_request', o.id);
  assert.deepEqual(await sent(), []);
  await by(tia, 'cancel_request', o.id, 'gone again');
  assert.deepEqual(await sent(), ['cancelled', 'request_update'], 'the quiet is over');
  await assert.rejects(by(mel, 'restore_request', o.id), /does not allow/);
});

await test('an approval at 10 pm in Florida is that day in Finances, and a season that ended keeps the days it showed', () => {
  const r = { id: '1', status: 'Approved', season: '2026-2027', total: 12, latest_approval: { created_at: '2026-11-01T02:00:00+00:00' } };
  assert.equal(ledger.ledgerLines({ requests: [r] })[0].date, '2026-10-31');
  assert.equal(ledger.ledgerLines({ requests: [{ ...r, order: { order_date: '2026-11-05' } }] })[0].date, '2026-11-05');
  assert.equal(ledger.ledgerLines({ requests: [{ ...r, latest_approval: null }] })[0].date, '');
  const past = { kept: { requests: [], purchases: [], cards: [], stages: [], budgets: {}, ledger: {} }, cards: [] };
  for (const p of [past, { kept: null, cards: [] }]) {
    const s = seasonNumbers(endedSeason(p, { season: '2026-2027', requests: [r], purchases: [], funds: [], stages: [], budgets: {} }));
    assert.equal(s.lines[0].date, '2026-11-01');
  }
});

console.log(`\n${passed} passed`);
await db.close();
