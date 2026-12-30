/** What a person's AI can do in Finances and Sponsors (migration 174), and never more than they can.   node tests/aiMoney.test.mjs */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { ledgerLines, countsIn, fundAmounts, setLedgerSettings } from '../orders/js/ledger.js';
import { seasonNumbers } from '../orders/js/seasonMath.js';
import { moneyIn, seasonMonths } from '../orders/js/financeMath.js';

const t = await aiTeam();
const { test, done } = tests('Finances and Sponsors, through an AI');
const mel = await t.person('Mel Member', ['member']);
const oli = await t.person('Oli Other', ['member']);
const cam = await t.person('Cam Chief', ['ce', 'member']);
const tia = await t.person('Tia Treasurer', ['treasurer', 'member']);
const bea = await t.person('Bea Business', ['coordinator', 'member']);
const J = JSON.stringify;
const setting = (key, patch) => t.db.query(`insert into app_settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = app_settings.value || excluded.value`, [key, J(patch)]);
const season = (await t.one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
const y = Number(season.slice(0, 4));
await setting('workflow', { budgets: { field: 'budget_line', amounts: { Battery: '100', Cells: '40', Travel: '50' }, parents: { Cells: 'Battery' }, order: ['Battery', 'Cells', 'Travel'], rev: 0 } });
const FORM = { requester: 'Mel Member', title: 'Copper bars', subsystem: 'Battery', priority: 'Normal', needed_by: '2027-02-01', justification: 'For the pack' };
const idOf = async (n) => (await t.one('select id from requests where request_number = $1', [n])).id;
async function order(r = {}, price = '10') {
  const n = await t.by(mel, 'save_request', null, J({ ...FORM, ...r }), J([{ item_name: 'Bar', vendor: 'McMaster', quantity: '2', unit_price: price }]), 'submit');
  await t.by(cam, 'review_request', await idOf(n), 'approve', '');
  return n;
}
const receive = async (n) => { const id = await idOf(n); await t.by(tia, 'mark_ordered', id, '{}').catch(() => {}); await t.db.query(`update requests set status = 'Received' where id = $1`, [id]); };
const buy = (f) => t.does(tia, 'finances_add_purchase', f);
const one = (id) => t.look(tia, 'finances_purchase', { purchase: id });
const amount = async (c) => (await t.one(`select value #>> array['budgets', 'amounts', $1::text] a from app_settings where key = 'workflow'`, [c])).a;
const yes = async (name, f, who = tia) => { await t.does(who, name, f); return t.confirm(who); };

/** The rows the page loads, as its own functions take them. */
async function page() {
  const requests = await t.all(`select r.*, r.created_at::text as created_at, r.paid_back_on::text as paid_back_on, (select coalesce(sum(order_line_total(i.quantity, i.unit_price) + coalesce(i.shipping_cost, 0)), 0) from request_items i where i.request_id = r.id) as total,
      (select jsonb_build_object('order_date', o.order_date, 'department_order_number', o.department_order_number) from order_information o where o.request_id = r.id) as "order",
      (select jsonb_build_object('created_at', max(a.created_at)) from approvals a where a.request_id = r.id) as latest_approval from requests r`);
  const refunds = new Map((await t.by(tia, 'finance_refunds')).map((x) => [x.id, x]));
  const purchases = (await t.all('select p.*, p.purchased_on::text as purchased_on, p.amount::text as amount from finance_purchases p')).map((p) => ({ ...p, ...(refunds.has(p.id) ? { refund: refunds.get(p.id) } : {}) }));
  const funds = await t.all('select f.*, f.expected_on::text as expected_on, f.received_on::text as received_on from finance_funds f where season = $1 order by position', [season]);
  const cards = await t.all('select c.*, c.received_on::text as received_on from sponsor_cards c where season = $1', [season]);
  const set = Object.fromEntries((await t.all('select key, value from app_settings')).map((x) => [x.key, x.value]));
  setLedgerSettings(set.ledger);
  return { ...seasonNumbers({ season, requests, purchases, funds, cards, stages: set.sponsors?.stages, budgets: set.workflow.budgets, ledger: set.ledger }), payments: await t.all('select fund_id, amount, received_on::text as received_on from finance_payments') };
}

await test('Finances is only for who sees it, and changed only by who may', async () => {
  for (const x of ['finances_purchases', 'finances_funding', 'finances_months', 'finances_season', 'finances_competitions', 'finances_settings']) await t.refused(/Finances|role|see|Treasurer/i, mel, x);
  await t.refused(/./, mel, 'finances_add_purchase', { description: 'X', amount: 1 });
  await t.refused(/./, cam, 'finances_budget', { category: 'Battery', amount: 1000 });
  await t.team(['finances']);
  await t.refused(/./, tia, 'finances_purchases');
  await t.team();
});

let tape;
await test('a purchase is added, changed and deleted; nothing goes in twice or without an amount', async () => {
  tape = (await buy({ description: 'Tape', amount: 30, category: 'cells', vendor: 'Uline', on: `${y}-10-05` })).id;
  await t.refused(/there already/, tia, 'finances_add_purchase', { description: 'tape', amount: 30, on: `${y}-10-05` });
  await t.refused(/no budget category/, tia, 'finances_add_purchase', { description: 'Glue', amount: 3, category: 'Nope' });
  await t.refused(/website|finances_purchase_done/, tia, 'finances_add_purchase', { description: 'Glue', amount: 3, step: 'Received' });
  const p = await one(tape);
  assert.deepEqual([p.category, p.amount], ['Cells', 30]);
  const r = await t.does(tia, 'finances_change_purchase', { id: tape, version: p.version, notes: 'For the pack', step: 'Request sent' });
  assert.equal(r.was[0].notes, '');
  await t.refused(/changed since/, tia, 'finances_change_purchase', { id: tape, version: p.version, amount: 5 });
  await yes('finances_purchase_done', { purchase: tape, step: 'Received', version: (await one(tape)).version });
  assert.equal((await one(tape)).step, 'Received');
  const junk = (await buy({ description: 'Mistake', amount: 1 })).id;
  await yes('finances_delete', { purchase: junk });
  await t.refused(/no purchase/, tia, 'finances_purchase', { purchase: 'Mistake' });
});

let paid;
await test('several at once, orders too: all or none', async () => {
  const n = await order();
  paid = n;
  const [l] = (await t.look(tia, 'finances_purchases', { q: n })).purchases;
  const p = await one(tape);
  await t.refused(/changed since/, tia, 'finances_change_many', { purchases: [{ id: tape, version: p.version, notes: 'both' }, { id: n, version: 'x', category: 'Cells' }] });
  assert.equal((await one(tape)).notes, 'For the pack');
  await t.refused(/on the order/, tia, 'finances_change_purchase', { id: n, version: l.version, amount: 3 });
  await yes('finances_change_many', { purchases: [{ id: tape, version: p.version, notes: 'both' }, { id: n, version: l.version, category: 'Cells', notes: 'mine' }] });
  const [after] = (await t.look(tia, 'finances_purchases', { q: n })).purchases;
  assert.deepEqual([after.category, after.notes], ['Cells', 'mine']);
});

await test('a refund: never more than what is left, and it comes off what a member is owed', async () => {
  await yes('finances_refund', { purchase: tape, amount: 10 });
  assert.equal((await one(tape)).can_still_come_back, 20);
  await t.refused(/At most \$20/, tia, 'finances_refund', { purchase: tape, amount: 20.01 });
  const n = await order();
  await receive(n);
  await t.db.query('update requests set already_paid = true, paid_by = $2 where request_number = $1', [n, mel]);
  await yes('finances_refund', { order: n, amount: 5 });
  const [l] = (await t.look(tia, 'finances_purchases', { group: 'owed_to_people' })).purchases;
  assert.match(l.paid_by_a_member, /\$15/);
  await t.refused(/Nothing was spent/, tia, 'finances_refund', { order: paid, amount: 1 });
  await t.refused(/At most \$15/, tia, 'finances_refund', { order: n, amount: 16 });
});

let grant;
await test('funding: a source, a payment, taking it off, and the version', async () => {
  grant = (await t.does(tia, 'finances_save_source', { name: 'MAE', kind: 'Department', expected: 500, expected_on: `${y}-09-01` })).id;
  await t.refused(/already/, tia, 'finances_save_source', { name: 'mae' });
  let s = (await t.look(tia, 'finances_funding', { source: 'MAE' })).sources[0];
  await t.refused(/version/, tia, 'finances_save_source', { source: 'MAE', expected: 600 });
  await t.does(tia, 'finances_save_source', { source: 'MAE', version: s.version, expected: 600 });
  await yes('finances_money_in', { source: 'MAE', amount: 200, on: `${y}-10-10` });
  await yes('finances_money_in', { source: 'MAE', amount: 50, on: `${y}-11-10` });
  s = (await t.look(tia, 'finances_funding', { source: 'MAE' })).sources[0];
  assert.deepEqual([s.expected, s.received, s.payments.length], [600, 250, 2]);
  await yes('finances_money_in_remove', { id: s.payments[0].id });
  assert.equal((await t.look(tia, 'finances_funding')).totals.received, 200);
});

await test('budgets: set, move, nest, rename, combine and delete; the page\'s own limits hold', async () => {
  await yes('finances_budget', { category: 'Battery', amount: 300 });
  assert.equal(Number(await amount('Battery')), 300);
  await t.refused(/no budget category/, tia, 'finances_budget', { category: 'Solar', amount: 5 });
  await yes('finances_budget', { category: 'Solar', amount: 60, new: true, under: 'Battery' });
  await yes('finances_budget_move', { from: 'Travel', to: 'Cells', amount: 10, note: 'more cells' });
  assert.deepEqual([Number(await amount('Travel')), Number(await amount('Cells'))], [40, 50]);
  assert.match((await t.look(tia, 'finances_budget_moves')).moves[0].note, /more cells/);
  const v = (await t.look(tia, 'finances_settings')).version;
  await t.does(tia, 'finances_category_note', { category: 'Solar', note: 'cells and glass', version: v });
  await yes('finances_budget_rename', { category: 'Solar', to: 'Array' });
  assert.deepEqual((await t.look(tia, 'finances_settings')).category_notes, { Array: 'cells and glass' });
  assert.equal(Number(await amount('Array')), 60);
  await t.refused(/which category they go to/, tia, 'finances_budget_rename', { category: 'Cells', delete: true });
  await yes('finances_budget_rename', { category: 'Array', delete: true });
  assert.equal(await amount('Array'), null);
  await yes('finances_budget_rename', { category: 'Cells', to: 'Battery' });
  assert.equal((await one(tape)).category, 'Battery');
});

await test('a budget that somebody changed meanwhile is not overwritten', async () => {
  await t.does(tia, 'finances_budget', { category: 'Travel', amount: 70 });
  const b = (await t.one(`select value -> 'budgets' b from app_settings where key = 'workflow'`)).b;
  await t.by(tia, 'set_budgets', J({ ...b, amounts: { ...b.amounts, Travel: '45' } }));
  await assert.rejects(t.confirm(tia), /changed/i);
  assert.equal(Number(await amount('Travel')), 45);
  await t.by(tia, 'ai_request_dismiss', (await t.waiting(tia))[0].id).catch(() => {});
});

await test('competitions: opened, people paid back only for what has a receipt, undone, closed', async () => {
  await yes('finances_competition', { name: 'FSGP', from: '2020-01-01', to: '2027-06-01', category: 'Travel', limit_without_approval: 100, kinds: [{ name: 'Food' }] });
  const got = await t.does(mel, 'orders_bought_add', { what: 'Lunch', amount: 20, kind: 'Food' });
  let c = (await t.look(tia, 'finances_competitions')).competitions[0];
  assert.deepEqual([c.spent, c.people[0].person, c.people[0].receipt_missing_for], [20, 'Mel Member', 20]);
  await t.refused(/Receipts are missing/, tia, 'finances_competition_paid_back', { competition: 'FSGP', person: 'Mel Member' });
  const id = (await t.one(`select id from requests where trip_id = $1`, [c.id])).id;
  await t.db.query(`insert into attachments (request_id, path, file_name, mime) values ($1, 'r/x.pdf', 'x.pdf', 'application/pdf')`, [id]);
  await yes('finances_competition_paid_back', { competition: 'FSGP', person: 'Mel Member' });
  assert.ok((await t.one('select paid_back_on d from requests where id = $1', [id])).d, got.done);
  await yes('finances_competition_paid_back', { competition: 'FSGP', person: 'Mel Member', undo: true });
  assert.equal((await t.one('select paid_back_on d from requests where id = $1', [id])).d, null);
  await t.does(tia, 'finances_competition_close', { competition: 'FSGP', closed: true });
  c = (await t.look(tia, 'finances_competitions')).competitions[0];
  assert.equal(c.closed, true);
  await yes('finances_competition', { competition: 'FSGP', version: c.version, limit_without_approval: 150 });
  assert.equal((await t.look(tia, 'finances_competitions')).competitions[0].nobody_approves_up_to, 150);
  await t.refused(/Close it instead/, tia, 'finances_competition_delete', { competition: 'FSGP' });
});

await test('steps and season notes', async () => {
  let s = await t.look(tia, 'finances_settings');
  await yes('finances_steps', { version: s.version, add: 'Quote asked', after: 'Request sent' });
  s = await t.look(tia, 'finances_settings');
  assert.equal(s.steps[2].step, 'Quote asked');
  await t.does(tia, 'finances_season_note', { add: 'Paid late' });
  const n = await t.look(tia, 'finances_season');
  await t.does(tia, 'finances_season_note', { text: 'Paid very late', version: n.notes_version });
  await t.refused(/changed since/, tia, 'finances_season_note', { text: 'X', version: n.notes_version });
  assert.equal((await t.look(tia, 'finances_season')).notes, 'Paid very late');
});

await test('late money of a season that ended', async () => {
  const last = `${y - 1}-${y}`;
  await t.refused(/season that ended/, tia, 'finances_late_money', { season, kind: 'bill', amount: 5, on: `${y}-10-01`, description: 'Fuel' });
  await yes('finances_late_money', { season: last, kind: 'came_in', amount: 80, on: `${y}-10-01`, source: 'ECE' });
  let s = await t.look(tia, 'finances_season', { season: last });
  assert.deepEqual([s.came_in, s.left_over, s.came_late.length], [80, 80, 1]);
  await yes('finances_late_money_remove', { season: last, id: s.came_late[0].id });
  s = await t.look(tia, 'finances_season', { season: last });
  assert.equal(s.came_late.length, 0);
});

await test('every line, total and month is what the page works out', async () => {
  const card = (f) => t.by(bea, 'save_sponsor_card', null, J({ season, ...f }));
  const st = (await t.one(`select value -> 'stages' s from app_settings where key = 'sponsors'`)).s;
  const paidStage = st.find((x) => x.kind === 'received').key;
  const said = st.find((x) => (x.kind || 'open') === 'open' && /commit|pledge|promis/i.test(`${x.key} ${x.label}`))?.key;
  await card({ name: 'Ford', stage: paidStage, amount: '1000', kind: 'Cash', fund_id: grant, received_on: `${y}-12-01` });
  await card({ name: 'Altium', stage: paidStage, amount: '700', kind: 'In-kind' });
  await card({ name: 'Local shop', stage: paidStage, amount: '90', kind: 'Cash', received_on: `${y}-08-15` });
  if (said) await card({ name: 'Maybe', stage: said, amount: '300', kind: 'Cash' });
  await t.does(tia, 'finances_save_source', { name: 'Tools given', kind: 'In-kind', expected: 40 });
  await t.does(tia, 'finances_save_source', { name: 'Alumni', kind: 'Gift', expected: 900, expected_on: `${y + 1}-07-01` });
  await t.by(tia, 'save_purchase', null, J({ description: 'Way later', amount: '12', purchased_on: `${y + 3}-01-01` }));   // an AI may only go a year ahead
  await t.by(tia, 'save_purchase', null, J({ season, description: 'No date, no cost', dept_status: 'ordered' }));
  await t.by(tia, 'save_purchase', null, J({ season, description: 'Loose', amount: '9', dept_status: 'paid' }));
  const gone = await order({ title: 'Never came' }, '50');
  const row = (await t.look(tia, 'finances_purchases', { q: gone })).purchases[0];
  await t.does(tia, 'finances_change_purchase', { id: gone, version: row.version, step: 'Quote asked' });
  const off = await order({ title: 'Off' }, '7');
  await receive(off);
  await yes('finances_refund', { order: off, amount: 4 });
  await t.db.query(`update requests set status = 'Cancelled' where id = $1`, [await idOf(off)]);

  const p = await page();
  const mine = await t.as(tia, () => t.all('select l.*, l.day::text as day from ai_ledger($1) l', [season]));
  const key = (x) => x.join('|');
  const num = (v) => (v === null || v === undefined ? '' : Number(v).toFixed(2));
  assert.deepEqual(mine.map((l) => key([l.num || l.description, num(l.amount), num(l.refunded), l.pay, num(l.owed), l.category, l.status, l.counts, l.day || '', l.order_number])).sort(),
    p.lines.map((l) => key([l.number || l.description, num(l.amount), num(l.refunded), l.pay || '', num(l.owed || 0), l.category, l.status, countsIn(l), l.date, l.orderNumber])).sort());
  assert.ok(mine.length > 7 && mine.some((l) => l.status === 'cancelled') && mine.some((l) => l.status === 's_quote_asked'));
  const s = await t.look(tia, 'finances_season');
  assert.deepEqual([s.came_in, s.expected, s.donated_parts, s.spent, s.approved_not_ordered, s.left_over], [p.funding.received, p.funding.expected, p.funding.inKind, p.table.total.spent, p.table.total.pipeline, p.funding.onHand]);
  const f = await t.look(tia, 'finances_funding');
  for (const x of p.funds) assert.deepEqual([x.name, fundAmounts(x).expected, fundAmounts(x).received], ((g) => [g.name, g.expected, g.received])(f.sources.find((g) => g.id === x.id)));
  const ins = moneyIn({ funds: p.funds, payments: p.payments, board: p.sponsors.loose });
  const m = seasonMonths({ season, lines: p.lines, ins, today: `${y + 1}-07-31` });
  const got = await t.as(tia, () => t.all('select month, came_in, went_out from ai_months($1)', [season]));
  assert.deepEqual(got.map((x) => [x.month, Number(x.came_in), Number(x.went_out)]), [...m.months.map((x) => [x.key, x.in, x.out]), ['', m.none.in, m.none.out]]);
  await t.team(['sponsors']);
  assert.ok((await t.look(tia, 'finances_funding')).totals.received < p.funding.received, 'what sponsors gave is left out with Sponsors');
  await t.team();
});

let ford;
await test('sponsors: only for who sees the board, and found by any spelling', async () => {
  await t.refused(/./, mel, 'sponsors_list');
  const { normalizeName } = await import('../orders/js/sponsorGroups.js');
  for (const x of ['Pellucere Technologies, Inc.', 'Fusion Filaments', 'The Glass', 'Société Générale', 'A&B (USA) Co', 'Of The', 'Boss Mfg']) assert.equal((await t.one('select public.ai_sponsor_key($1) k', [x])).k, normalizeName(x));
  await t.refused(/on the board already: Ford/, bea, 'sponsors_save', { name: 'Ford, Inc.' });
  ford = (await t.look(bea, 'sponsors_open', { sponsor: 'Ford' })).id;
  await t.refused(/./, mel, 'sponsors_open', { sponsor: 'Ford' });
  await t.refused(/./, tia, 'sponsors_save', { name: 'Nope' });
});

await test('a sponsor is added, contacted, promised to, changed; money in only with the person\'s yes', async () => {
  const { id } = await t.does(bea, 'sponsors_save', { name: 'Uline', contact_email: 'a@b.co', contact_name: 'Ann', amount: 250 });
  await t.does(bea, 'sponsors_contact', { sponsor: 'Uline', note: 'Will think about it', follow_up: '2026-01-02' });
  let s = await t.look(bea, 'sponsors_open', { sponsor: id });
  assert.deepEqual([s.stage, s.contact.email, s.lead], ['Contacted', 'a@b.co', 'Bea Business']);
  assert.ok((await t.look(bea, 'sponsors_list', { follow_up_now: true })).sponsors.some((x) => x.name === 'Uline'));
  await t.refused(/sponsors_money_received/, bea, 'sponsors_save', { sponsor: id, version: s.version, stage: 'Received' });
  await t.does(bea, 'sponsors_save', { sponsor: id, version: s.version, tags: ['boxes', 'local'], priority: 2 });
  await t.refused(/changed since/, bea, 'sponsors_save', { sponsor: id, version: s.version, priority: 3 });
  const p = await t.does(bea, 'sponsors_promise', { sponsor: id, what: 'Logo on the car', by: '2026-02-01', who: 'Tia Treasurer' });
  assert.equal((await t.look(tia, 'sponsors_promises', { mine: true, late: true })).promises[0].what, 'Logo on the car');
  await t.refused(/./, tia, 'sponsors_promise', { id: p.id, what: 'Else' });
  await t.does(tia, 'sponsors_promise', { id: p.id, done: true });
  await t.does(bea, 'sponsors_promise', { id: p.id, off: true });
  await t.does(bea, 'sponsors_note', { sponsor: id, text: 'Nice people' });
  assert.match(J((await t.look(bea, 'sponsors_open', { sponsor: id })).history), /Nice people/);
  await t.refused(/amount/i, bea, 'sponsors_money_received', { sponsor: id });
  await t.does(bea, 'sponsors_money_received', { sponsor: id, amount: 300, on: `${y}-12-02` });
  assert.equal((await t.one('select stage from sponsor_cards where id = $1', [id])).stage, 'contacted');
  await t.confirm(bea);
  s = await t.look(bea, 'sponsors_open', { sponsor: id });
  assert.deepEqual([s.stage, s.amount, s.came_in_on], ['Received', 300, `${y}-12-02`]);
  const m = await t.look(bea, 'sponsors_money');
  assert.deepEqual([m.money_in, m.donated_parts_in, m.promised], [1390, 700, 300]);
  await yes('sponsors_tag', { tag: 'local', to: 'near' }, bea);
  assert.deepEqual((await t.look(bea, 'sponsors_open', { sponsor: id })).tags.sort(), ['boxes', 'near']);
  await yes('sponsors_delete', { sponsor: id }, bea);
  await t.by(bea, 'restore_deleted_record', (await t.one("select id from deleted_records where kind = 'sponsor_card' order by id desc limit 1")).id);
  assert.equal((await t.look(bea, 'sponsors_open', { sponsor: id })).name, 'Uline');
});

await test('past sponsors, the same ones under two names, claiming, and the board itself', async () => {
  const old = await t.by(bea, 'save_sponsor_card', null, J({ name: 'Tilton Engineering', season: `${y - 1}-${y}`, stage: 'received', amount: '50' }));
  const past = await t.look(bea, 'sponsors_past');
  assert.deepEqual(past.sponsors.map((x) => [x.name, x.gave]), [['Tilton Engineering', 50]]);
  await yes('sponsors_again', { ids: [old] }, bea);
  assert.equal((await t.look(bea, 'sponsors_past')).total, 0);
  await t.refused(/already/, tia, 'sponsors_claim', { sponsor: 'Uline', on: true });
  await t.does(tia, 'sponsors_claim', { sponsor: 'Tilton', on: true });
  await t.does(tia, 'sponsors_contact', { sponsor: 'Tilton', note: 'Called' });
  await yes('sponsors_same', { sponsor: 'Tilton', same: true, as: 'Uline' }, bea);
  assert.equal((await t.look(bea, 'sponsors_open', { sponsor: 'Uline' })).other_years.length, 2);
  await yes('sponsors_settings', { add: 'Contract sent', after: 'In talks' }, bea);
  assert.deepEqual((await t.look(bea, 'sponsors_list')).stages.slice(2, 4), ['In talks', 'Contract sent']);
  await yes('sponsors_settings', { stage: 'Contract sent', remove: true }, bea);
  await t.refused(/./, tia, 'sponsors_settings', { stage: 'In talks', name: 'X' });
  assert.equal((await t.one(`select value -> 'kinds' ->> 0 k from app_settings where key = 'sponsors'`)).k, 'Sponsorship');
});

await test('what is sent is shown before the yes, or refused: never left out without a word', async () => {
  await yes('finances_competition', { name: 'Undo Cup', category: 'Travel', limit_without_approval: 20, from: '2027-03-01', to: '2027-03-03' });
  await t.refused(/"on".*doesn't go with "undo"/, tia, 'finances_competition_paid_back', { competition: 'Undo Cup', person: 'Mel Member', undo: true, on: '2026-12-01' });
  await t.refused(/"vendor".*doesn't go with "came_in"/, tia, 'finances_late_money', { season: '2020-2021', kind: 'came_in', amount: 5, on: '2021-08-01', source: 'Alumni', vendor: 'Uline' });
  await t.refused(/"name".*doesn't go with/, tia, 'finances_steps', { version: (await t.look(tia, 'finances_settings')).version, add: 'Quote in', name: 'Other' });
  const made = [];
  for (const d of ['Tie wraps', 'Heat shrink']) { await t.does(tia, 'finances_add_purchase', { description: d, amount: 7, vendor: 'Uline' }); made.push((await t.one('select id from finance_purchases where description = $1', [d])).id); }
  const purchases = [];
  for (const id of made) purchases.push({ id, version: (await t.look(tia, 'finances_purchase', { purchase: id })).version, amount: 9, notes: 'Two bags' });
  await t.does(tia, 'finances_change_many', { purchases });
  const page = JSON.stringify((await t.waiting(tia))[0].facts);
  for (const w of ['Tie wraps', 'Heat shrink', '$7.00 → $9.00', 'Two bags']) assert.ok(page.includes(w), w);
  const costs = async () => (await t.all('select amount from finance_purchases where id = any($1)', [made])).map((x) => Number(x.amount));
  assert.deepEqual(await costs(), [7, 7]);
  await t.confirm(tia);
  assert.deepEqual(await costs(), [9, 9]);
});

done();
await t.db.close();
