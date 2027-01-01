/** What a person's AI can do in Finances and Sponsors (migration 176), and never more than they can.   node tests/aiMoney.test.mjs */
import assert from 'node:assert/strict';
import { stageMeans } from '../orders/js/sponsorMeans.js';
import { aiTeam, tests } from './support/ai-team.mjs';
import { ledgerLines, countsIn, fundAmounts, setLedgerSettings } from '../orders/js/ledger.js';
import { seasonNumbers } from '../orders/js/seasonMath.js';
import { moneyIn, monthsOf, seasonMonths, setSeasonStart } from '../orders/js/financeMath.js';

process.env.TZ = 'America/New_York';   // the page's days are Gainesville's, also on a machine set to UTC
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
  await t.db.query(`update finance_purchases set dept = 'M' where id = $1`, [tape]);   // who placed the order, from before 192
  await t.does(tia, 'finances_change_purchase', { id: tape, version: (await one(tape)).version, notes: 'For the pack, twice' });
  assert.equal((await t.one('select dept from finance_purchases where id = $1', [tape])).dept, 'M', 'an older note stays');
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
  assert.equal((await one(tape)).notes, 'For the pack, twice');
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
  // the season started on another day than August 1: the same months, this season and the one before (192)
  for (const day of [`${y}-06-15`, `${y}-09-20`, `${y + 1}-09-01`, '']) {
    await t.db.query(`update app_settings set value = value || jsonb_build_object('seasonStarted', $1::text) where key = 'general'`, [day]);
    setSeasonStart(season, day);
    for (const s of [`${y - 1}-${y}`, season, `${y + 1}-${y + 2}`]) assert.deepEqual((await t.as(tia, () => t.all(`select month from ai_months($1) where month <> ''`, [s]))).map((x) => x.month), monthsOf(s), `${s} from ${day}`);
  }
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

/** Prepared again with a clean list, so each field is proved on its page (tests/support/ai-team.mjs). */
const shown = async (who, name, f, more) => { await t.db.query('delete from ai_requests'); return t.does(who, name, f, more); };
await test('every field of what is prepared in Finances is on the page for the yes', async () => {
  const div = (await t.one(`insert into org_divisions (name) values ('Q Division') returning id`)).id;
  for (const n of ['Battery Box', 'Electrical two']) await t.db.query('insert into org_subsystems (name, division_id) values ($1, $2)', [n, div]);
  const v = async (id) => (await one(id)).version;
  const rope = (await buy({ description: 'Rope', amount: 12 })).id, cord = (await buy({ description: 'Cord', amount: 13 })).id;
  await shown(tia, 'finances_change_many', { purchases: [{ id: rope, version: await v(rope), on: '2026-12-01', step: 'Request sent', vendor: 'Uline', for_whom: 'Battery Box', category: 'Travel', description: 'Rope, long', order_number: 'T-5', notes: 'n', amount: 14 }] },
    { other: { 'purchases.0.id': cord, 'purchases.0.step': 'Dept approved', 'purchases.0.for_whom': 'Electrical two', 'purchases.0.category': 'Battery' }, with: { 'purchases.0.id': { 'purchases.0.version': await v(cord) } } });
  await shown(tia, 'finances_purchase_done', { purchase: rope, step: 'Received', version: await v(rope) }, { other: { purchase: cord, step: 'Paid' }, with: { purchase: { version: await v(cord) } } });
  await shown(tia, 'finances_delete', { purchase: rope }, { other: { purchase: cord } });
  const srcs = [];
  for (const name of ['Bake sale', 'Raffle']) srcs.push((await t.does(tia, 'finances_save_source', { name, kind: 'Fundraiser', expected: 50 })).id);
  await shown(tia, 'finances_delete', { source: 'Bake sale' }, { other: { source: 'Raffle' } });
  await shown(tia, 'finances_money_in', { source: 'Bake sale', amount: 5, on: '2026-12-01', note: 'Cash box' }, { other: { source: 'Raffle' } });
  const pays = [];
  for (const [i, id] of srcs.entries()) { await t.by(tia, 'add_fund_payment', id, String(5 + i), '2026-12-01', ''); pays.push((await t.one('select id from finance_payments where fund_id = $1', [id])).id); }
  await shown(tia, 'finances_money_in_remove', { id: pays[0] }, { other: { id: pays[1] } });
  await shown(tia, 'finances_source_kind', { source: 'Bake sale', kind: 'grant' }, { other: { source: 'Raffle', kind: 'In-kind (parts or services)' } });
  await t.refused(/one of: University allocation, Donations.*Other/, tia, 'finances_source_kind', { source: 'Bake sale', kind: 'zzz' });
  for (const id of [rope, cord]) await yes('finances_purchase_done', { purchase: id, step: 'Paid', version: await v(id) });
  await shown(tia, 'finances_refund', { purchase: rope, amount: 3, on: '2026-12-02', note: 'Half' }, { other: { purchase: cord } });
  const [a, b] = [await order({ title: 'One' }), await order({ title: 'Two' })];
  for (const n of [a, b]) await receive(n);
  await shown(tia, 'finances_refund', { order: a, amount: 3 }, { other: { order: b } });
  for (const [name, amount] of [['Glass', 20], ['Wheels', 30]]) await yes('finances_budget', { category: name, amount, new: true });
  await shown(tia, 'finances_budget_move', { from: 'Travel', to: 'Battery', amount: 1.005, note: 'x' }, { other: { from: 'Glass', to: 'Wheels' } });
  assert.match(J((await t.waiting(tia))[0].facts.rows), /\$1\.01/);
  await shown(tia, 'finances_budget_rename', { category: 'Glass', to: 'Windows' }, { other: { category: 'Wheels' } });
  await shown(tia, 'finances_budget_rename', { category: 'Glass', to: 'Travel', delete: true }, { other: { to: 'Wheels' } });
  const cv = async (name) => (await t.look(tia, 'finances_competitions')).competitions.find((c) => c.name === name);
  const cup = await cv('Undo Cup');
  await yes('finances_competition', { name: 'Other Cup', category: 'Travel', limit_without_approval: 5, from: '2027-04-01', to: '2027-04-03' });
  await shown(tia, 'finances_competition', { competition: 'Undo Cup', version: cup.version, name: 'Cup', from: '2027-03-02', to: '2027-03-04', category: 'Wheels', limit_without_approval: 21, kinds: [{ name: 'Gas', category: 'Glass' }] },
    { other: { competition: 'Other Cup', category: 'Battery', 'kinds.0.category': 'Wheels' }, with: { competition: { version: (await cv('Other Cup')).version } } });
  await shown(tia, 'finances_competition_delete', { competition: 'Undo Cup' }, { other: { competition: 'Other Cup' } });
  // two people who bought something at two competitions
  await t.db.query("update finance_trips set starts_on = '2026-12-01', closed_at = null where name in ('Undo Cup', 'Other Cup')");
  for (const who of [mel, oli]) for (const cupName of ['Undo Cup', 'Other Cup']) {
    const o = await t.does(who, 'orders_bought_add', { competition: cupName, what: `Snack ${cupName}`, amount: who === mel ? 3 : 4, paid_on: '2026-12-05' });
    await t.db.query(`insert into attachments (request_id, path, file_name, mime) values ($1, $2, 'x.pdf', 'application/pdf')`, [await idOf(o.order), `r/${o.order}.pdf`]);
  }
  await shown(tia, 'finances_competition_paid_back', { competition: 'Undo Cup', person: 'Mel Member', on: '2026-12-20' }, { other: { competition: 'Other Cup', person: 'Oli Other' } });
  await t.confirm(tia);
  await shown(tia, 'finances_competition_paid_back', { competition: 'Undo Cup', person: 'Mel Member', undo: true });
  const set = async () => (await t.look(tia, 'finances_settings')).version;
  await shown(tia, 'finances_steps', { version: await set(), step: 'Request sent', name: 'Sent off' }, { other: { step: 'Dept approved' } });
  await shown(tia, 'finances_steps', { version: await set(), step: 'Request sent', hidden: true });
  await yes('finances_steps', { version: await set(), add: 'Not used', after: 'Request sent' });
  await shown(tia, 'finances_steps', { version: await set(), step: 'Not used', remove: true });
  await shown(tia, 'finances_steps', { version: await set(), add: 'On a card', after: 'Request sent', counts_as: 'spent' }, { other: { after: 'Paid' } });
  await shown(tia, 'finances_steps', { version: await set(), who_sees_steps_in_orders: 'team' });
  const last = `${y - 1}-${y}`, older = `${y - 2}-${y - 1}`;
  await t.db.query(`insert into sponsor_cards (name, season, stage) values ('Oldest', $1, 'lost')`, [older]);
  await shown(tia, 'finances_late_money', { season: last, kind: 'bill', amount: 5.005, on: `${y}-10-01`, description: 'Fuel', vendor: 'Shell', category: 'Travel', note: 'x' }, { other: { category: 'Wheels', season: older, kind: 'refund' } });
  await shown(tia, 'finances_late_money', { season: last, kind: 'came_in', amount: 5, on: `${y}-10-01`, source: 'ECE', carry: true });
  for (const f of [{ season: last, amount: 5 }, { season: last, amount: 6 }, { season: older, amount: 7 }]) await yes('finances_late_money', { kind: 'bill', on: `${y}-10-01`, description: `Bill ${f.amount}`, ...f });
  const late = async (s) => (await t.look(tia, 'finances_season', { season: s })).came_late;
  const [l1, l2] = await late(last);
  await shown(tia, 'finances_late_money_remove', { season: last, id: l1.id }, { other: { id: l2.id, season: older }, with: { season: { id: (await late(older))[0].id } } });
  await t.db.query(`insert into season_budgets (season, budgets) values ($1, '{"amounts": {"Paint": "15"}}') on conflict (season) do update set budgets = excluded.budgets`, [last]);
  await shown(tia, 'finances_budget_start', { from: 'last_season' });
  assert.match(J((await t.waiting(tia))[0].facts.items), /Paint: \$15\.00/);
  await t.confirm(tia);
  assert.equal(Number(await amount('Paint')), 15);
  await yes('finances_budget_start', { from: 'divisions' });
  assert.ok((await t.by(tia, 'ai_budget_names')).includes('Battery Box'));
  for (const link of ['https://example.org/a', 'https://example.org/b']) await t.does(tia, 'finances_add_link', { purchase: rope, link });
  const files = (await one(rope)).files;
  await shown(tia, 'finances_remove_link', { id: files[0].id }, { other: { id: files[1].id } });
  await t.db.query('delete from ai_requests');
});

await test('every field of what is prepared in Sponsors is on the page for the yes', async () => {
  for (const name of ['Bus pass', 'Car wash']) await t.does(tia, 'finances_save_source', { name });
  const add = async (f) => (await t.does(bea, 'sponsors_save', { stage: 'Contacted', ...f })).id;
  const v = async (id) => (await t.look(bea, 'sponsors_open', { sponsor: id })).version;
  const acme = await add({ name: 'Acme', amount: 10, tags: ['red'] }), bolt = await add({ name: 'Boltco', amount: 20, tags: ['blue'] });
  const board = async (f, more) => shown(bea, 'sponsors_settings', f, more);
  await yes('sponsors_settings', { add: 'Money landed', after: 'Received', means: 'money_received' }, bea);
  await shown(bea, 'sponsors_money_received', { sponsor: acme, amount: 10.005, on: '2026-12-03', source: 'Bus pass', stage: 'Money landed' }, { other: { sponsor: bolt, source: 'Car wash', stage: 'Received' } });
  assert.match(J((await t.waiting(bea))[0].facts), /\$10\.01/);
  await shown(bea, 'sponsors_tag', { tag: 'red', to: 'green' }, { other: { tag: 'blue' } });
  await shown(bea, 'sponsors_delete', { sponsor: acme }, { other: { sponsor: bolt } });
  const next = `${y + 1}-${y + 2}`;
  await shown(bea, 'sponsors_again', { ids: [acme], season: next, car: 'Car 9' }, { other: { ids: [bolt] } });
  await shown(bea, 'sponsors_again', { ids: [acme], season: next, keep_amount_and_lead: true });
  await t.refused(/too far ahead/, bea, 'sponsors_again', { ids: [acme], season: '2090-2091' });
  await t.refused(/isn't a season/, bea, 'sponsors_save', { sponsor: acme, version: await v(acme), season: '2090-2095' });
  await shown(bea, 'sponsors_same', { sponsor: acme, same: true, as: bolt }, { other: { sponsor: 'Altium', as: 'Altium' } });
  await t.confirm(bea);
  await shown(bea, 'sponsors_same', { sponsor: acme, same: false });
  for (const id of [acme, bolt]) await yes('sponsors_money_received', { sponsor: id, amount: 10 }, bea);
  await shown(bea, 'sponsors_change_received', { sponsor: acme, version: await v(acme), amount: 12.345, season: next, kind: 'Donation', stage: 'Contacted' }, { other: { sponsor: bolt, kind: 'Grant', stage: 'In talks', season }, with: { sponsor: { version: await v(bolt) } } });
  for (const link of ['https://example.org/a', 'https://example.org/b']) await t.does(bea, 'sponsors_add_link', { sponsor: acme, link });
  const files = (await t.look(bea, 'sponsors_open', { sponsor: acme })).files;
  await shown(bea, 'sponsors_remove_link', { id: files[0].id }, { other: { id: files[1].id } });
  await board({ add: 'Signed', after: 'In talks', means: 'done' }, { other: { after: 'Contacted' } });
  await board({ stage: 'In talks', name: 'Talking', means: 'asking' }, { other: { stage: 'Contacted' } });
  await board({ stage: 'In talks', remove: true });
  await board({ kinds: ['Sponsorship', 'Donation', 'Prize'] }, { other: { kinds: ['Sponsorship'] } });
  await board({ parts: ['Donation'] }, { other: { parts: ['Sponsorship'] } });
  await t.db.query('delete from ai_requests');
});

await test('an AI renames a stage and its meaning stays; it can say what one means and which types are parts', async () => {
  const sponsorBoard = async () => (await t.one(`select value from app_settings where key = 'sponsors'`)).value;
  const stageNow = async (key) => (await sponsorBoard()).stages.find((s) => s.key === key);
  await t.does(bea, 'sponsors_settings', { stage: 'In talks', name: 'Calls' }, { other: { stage: 'Contacted' } });
  await t.confirm(bea);
  assert.deepEqual([(await stageNow('talks')).label, stageMeans(await stageNow('talks'))], ['Calls', 'talks']);
  await t.does(bea, 'sponsors_settings', { stage: 'Calls', means: 'promised' }, { other: { stage: 'Contacted' } });
  await t.confirm(bea);
  assert.deepEqual([(await stageNow('talks')).kind, stageMeans(await stageNow('talks'))], ['open', 'promised']);
  await t.does(bea, 'sponsors_settings', { parts: ['Grant'] }, { other: { parts: ['Donation'] } });
  await t.confirm(bea);
  assert.equal((await sponsorBoard()).gifts.Discount ?? false, false);
  assert.equal((await sponsorBoard()).gifts['Grant'], true);
  await t.refused(/are some of the kinds/, bea, 'sponsors_settings', { parts: ['Nonsense'] });
});

await test('a cancelled refund is put back only while the sum stays within the cost', async () => {
  const v = async (id) => (await one(id)).version;
  const m = (await buy({ description: 'Motor', amount: 300, step: 'Ordered' })).id;
  await yes('finances_refund', { purchase: m, amount: 20 });
  const back = (await t.one(`select id from finance_purchases where description = 'Refund: Motor'`)).id;
  await yes('finances_purchase_done', { purchase: back, step: 'Cancelled', version: await v(back) });
  await yes('finances_refund', { purchase: m, amount: 290 });
  await t.refused(/would have come back for something that cost \$300/, tia, 'finances_purchase_done', { purchase: back, step: 'Received', version: await v(back) });
  await t.refused(/would have come back/, tia, 'finances_change_many', { purchases: [{ id: back, version: await v(back), step: 'Received' }] });
  await t.refused(/would have come back/, tia, 'finances_change_purchase', { id: back, version: await v(back), step: 'To submit' });
  await t.does(tia, 'finances_change_many', { purchases: [{ id: m, version: await v(m), description: 'Motor, big' }] });
  assert.match(J((await t.waiting(tia))[0].facts.items), /Renamed with it: Refund: Motor → Refund: Motor, big/);
  await t.db.query('delete from ai_requests');
  assert.match((await t.does(tia, 'finances_change_purchase', { id: m, version: await v(m), description: 'Motor, big' })).done, /2 refunds were renamed too/);
});

done();
await t.db.close();
