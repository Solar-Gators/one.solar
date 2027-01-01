/** Money through an AI: what counts already changes only with the person's yes, a refund is never more than what is left, and a season that ended says what the page says (migration 176).   node tests/aiMoneySafe.test.mjs */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { countsIn, ledgerLines, refundOf, setLedgerSettings } from '../orders/js/ledger.js';
import { seasonNumbers, endedSeason } from '../orders/js/seasonMath.js';

const t = await aiTeam();
const { test, done } = tests('Money stays right, through an AI');
const J = JSON.stringify;
const mel = await t.person('Mel Member', ['member']);
const mel2 = await t.person('Mel Member', ['member']);
const cam = await t.person('Cam Chief', ['ce', 'member']);
const tia = await t.person('Tia Treasurer', ['treasurer', 'coordinator', 'member']);
const setting = (key, patch) => t.db.query(`insert into app_settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = app_settings.value || excluded.value`, [key, J(patch)]);
const season = (await t.one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
const y = Number(season.slice(0, 4));
const next = `${y + 1}-${y + 2}`;
const today = (await t.one('select os_day(now())::text d')).d;
await setting('workflow', { budgets: { field: 'budget_line', amounts: { Battery: '100', Cells: '40', Travel: '50', Old: '5' }, parents: { Cells: 'Battery' }, order: ['Battery', 'Cells', 'Travel', 'Old'], rev: 0 } });
const FORM = { requester: 'Mel Member', title: 'Copper bars', subsystem: 'Battery', priority: 'Normal', needed_by: '2027-02-01', justification: 'For the pack' };
const idOf = async (n) => (await t.one('select id from requests where request_number = $1', [n])).id;
async function order(title, price, how = 'Ordered') {
  const n = await t.by(mel, 'save_request', null, J({ ...FORM, title }), J([{ item_name: 'Bar', vendor: 'McMaster', quantity: '2', unit_price: price }]), 'submit');
  if (how === 'Submitted') return n;
  await t.by(cam, 'review_request', await idOf(n), 'approve', '');
  if (how !== 'Approved') await t.by(tia, 'mark_ordered', await idOf(n), today, 'T-1', '');
  return n;
}
/** Prepared and confirmed. That each field is on the page is proved in aiMoney and aiOrders, so it isn't tried again here. */
const asks = async (name, f, who = tia) => { const a = await t.as(who, () => t.call('ai_run', 'do', J({ name, fields: f })), 'client-ai'); await t.db.query('delete from ai_log'); assert.equal(a.error, undefined, `${name}: ${a.error}`); };
const yes = async (name, f, who = tia) => { await asks(name, f, who); return t.confirm(who); };
const buy = async (f) => (await t.does(tia, 'finances_add_purchase', f)).id;
const one = (id) => t.look(tia, 'finances_purchase', { purchase: id });
const totals = async (s = season) => { const x = await t.look(tia, 'finances_season', { season: s }); return { in: x.came_in, gifts: x.donated_parts, spent: x.spent, waiting: x.approved_not_ordered, expected: x.expected, budgets: Object.fromEntries((x.budgets ?? []).map((b) => [b.category, Number(b.budget)])) }; };

const ford = (await t.does(tia, 'sponsors_save', { name: 'Ford', amount: 700 })).id;
await yes('sponsors_money_received', { sponsor: ford, amount: 700 });
const parts = (await t.does(tia, 'sponsors_save', { name: 'Parts Co', amount: 80, kind: 'Donation' })).id;
await yes('sponsors_money_received', { sponsor: parts, amount: 80 });
const grant = (await t.does(tia, 'finances_save_source', { name: 'Grant', expected: 500 })).id;
await yes('finances_money_in', { source: grant, amount: 200, on: `${y}-11-01` });
const motor = await buy({ description: 'Motor', amount: 300, category: 'Battery' });
await yes('finances_purchase_done', { purchase: motor, step: 'Paid', version: (await one(motor)).version });
await yes('finances_refund', { purchase: motor, amount: 20 });
const back = (await t.one('select id from finance_purchases where amount < 0')).id;
const later = await buy({ description: 'Later', amount: 40 });
const bars = await order('Bars', '10');
const waits = await order('Waits', '7', 'Approved');
await yes('finances_competition', { name: 'FSGP', category: 'Travel', limit_without_approval: 500, from: `${y}-12-01`, to: `${y + 1}-07-20`, kinds: [{ name: 'Food' }] });
const lunch = (await t.does(mel, 'orders_bought_add', { what: 'Lunch', amount: 20 })).order;

await test('every "do" on something that counts already leaves the totals alone, or is refused', async () => {
  const ver = async (n) => (await t.look(tia, 'orders_fields', { order: n }));
  const p = async (id, f) => ({ id, version: (await one(id)).version, ...f });
  const s = async (id, f) => ({ sponsor: id, version: (await t.look(tia, 'sponsors_open', { sponsor: id })).version, ...f });
  const src = async (f) => ({ source: grant, version: (await t.look(tia, 'finances_funding', { source: grant })).sources[0].version, ...f });
  const tries = {
    orders_change_draft: async () => [{ order: bars, version: (await ver(bars)).version, items: [{ line: 1, unit_price: 99 }] }, { order: waits, version: (await ver(waits)).version, items: [{ line: 1, unit_price: 99 }] }],
    orders_submit: async () => [{ order: bars, version: (await ver(bars)).version }, { order: waits, version: (await ver(waits)).version }], orders_withdraw: async () => [{ order: bars }, { order: waits }],
    orders_answer: async () => [{ order: bars, version: (await ver(bars)).version, answer: 'Two do it' }, { order: waits, version: (await ver(waits)).version, answer: 'Two do it' }],
    orders_arrived: async () => [{ order: bars, note: 'Shelf 1' }, { order: bars, undo: true }],
    orders_fix_wording: async () => [{ order: bars, version: (await ver(bars)).version, title: 'Copper bars' }, { order: bars, version: (await ver(bars)).version, items: [{ line: 1, unit_price: 1 }] }],
    orders_step: async () => [{ order: bars, version: (await ver(bars)).treasurer.version, step: 'To submit' }, { order: waits, version: (await ver(waits)).treasurer.version, step: 'Paid' }, { order: waits, version: (await ver(waits)).treasurer.version, step: 'Ordered' }, { order: bars, version: (await ver(bars)).treasurer.version, note: 'x' }],
    orders_budget_line: async () => [{ order: bars, line: 'Travel' }, { order: bars, line: '' }],
    orders_add_link: async () => [{ order: bars, link: 'https://example.org/a' }], orders_watcher: async () => [{ order: bars, person: 'Cam Chief', on: true }],
    finances_change_purchase: async () => [await p(motor, { amount: 9000 }), await p(motor, { step: 'To submit' }), await p(motor, { step: 'Cancelled' }), await p(motor, { category: 'Travel', notes: 'x', vendor: 'V' }), await p(back, { amount: 1 }), await p(back, { step: 'To submit' }), await p(back, { step: 'Cancelled' }), await p(back, { description: 'x' }),
      await p(later, { step: 'Ordered' }), await p(later, { step: 'Received' }), { id: bars, version: (await ver(bars)).treasurer.version, step: 'To submit' }, { id: waits, version: (await ver(waits)).treasurer.version, step: 'Ordered' }, { id: bars, version: (await ver(bars)).treasurer.version, amount: 1 }],
    finances_save_source: async () => [await src({ notes: 'x' }), await src({ kind: 'In-kind (parts or services)' }), await src({ name: 'The grant' }), { name: 'Another' }],
    finances_add_link: async () => [{ purchase: motor, link: 'https://example.org/a' }], finances_category_note: async () => [{ category: 'Battery', note: 'x', version: (await t.look(tia, 'finances_settings')).version }],
    finances_season_note: async () => [{ add: 'x' }], finances_competition_close: async () => [{ competition: 'FSGP', closed: true }, { competition: 'FSGP', closed: false }],
    sponsors_contact: async () => [{ sponsor: ford, note: 'Called' }], sponsors_note: async () => [{ sponsor: ford, text: 'x' }], sponsors_claim: async () => [{ sponsor: ford, on: true }, { sponsor: ford, on: false }],
    sponsors_thanked: async () => [{ sponsor: ford }, { sponsor: ford, undo: true }],
    sponsors_save: async () => [await s(ford, { amount: 50000 }), await s(ford, { stage: 'Prospect' }), await s(ford, { season: next }), await s(ford, { season: `${y - 1}-${y}` }), await s(ford, { kind: 'In-kind (parts or services)' }), await s(ford, { stage: 'Thanked' }), await s(ford, { priority: 1, category: 'Cars', contact_name: 'Hank' }), { name: 'New Co', amount: 5 }],
    sponsors_promise: async () => [{ sponsor: ford, what: 'Logo' }], sponsors_add_link: async () => [{ sponsor: ford, link: 'https://example.org/a' }], sponsors_watcher: async () => [{ sponsor: ford, person: 'Cam Chief', on: true }],
  };
  const MAKER = ['orders_change_draft', 'orders_submit', 'orders_withdraw', 'orders_fix_wording', 'orders_answer'];
  const adds = ['finances_add_purchase', 'orders_bought_add'];   // something new that the person says they bought: it can be taken off again
  const all = (await t.all(`select name from ai_abilities where kind = 'do' and app in ('orders', 'finances', 'sponsors') and name ~ '^(orders|finances|sponsors)_' order by name`)).map((x) => x.name);
  assert.deepEqual(all.filter((n) => !tries[n] && !adds.includes(n)), [], 'a new "do" needs a try here');
  const start = await totals();
  assert.deepEqual(start, { in: 980, gifts: 0, spent: 320, waiting: 54, expected: 1280, budgets: { Battery: 100, Cells: 40, Travel: 50, Old: 5 } });
  let went = 0;
  for (const name of all.filter((n) => tries[n])) {
    for (const f of await tries[name]()) {
      // something before it changed the record: read it again, as an AI would
      if ('version' in f) f.version = (await tries[name]()).find((x) => J({ ...x, version: 0 }) === J({ ...f, version: 0 }))?.version ?? f.version;
      const who = MAKER.includes(name) || f.order === lunch ? mel : tia;   // the one the page would let
      const r = await t.use(who, name, f);
      if (!r.error) went++;
      else assert.doesNotMatch(r.error, /changed since/, `${name} ${J(f)}: refused for another reason`);
      assert.deepEqual(await totals(), start, `${name} ${J(f)} → ${J(r).slice(0, 200)}`);
    }
  }
  // what nobody spent or got yet may change at once, and only that is different
  await t.does(tia, 'finances_save_source', await src({ expected: 510 }));
  assert.deepEqual(await totals(), { ...start, expected: 1290 });
  await t.does(tia, 'finances_change_purchase', await p(later, { amount: 41 }));
  assert.deepEqual(await totals(), { ...start, expected: 1290, waiting: 55 });
  assert.ok(went >= 20, `${went} went through: the rest was refused`);
});

await test('what counts is changed with a yes, and the page for the yes shows old and new', async () => {
  await t.refused(/finances_change_many/, tia, 'finances_change_purchase', { id: motor, version: (await one(motor)).version, amount: 310 });
  await asks('finances_change_many', { purchases: [{ id: motor, version: (await one(motor)).version, amount: 310 }] });
  assert.match(J((await t.waiting(tia))[0].facts), /\$300\.00 → \$310\.00/);
  await t.confirm(tia);
  assert.equal((await totals()).spent, 330);
  const v = (await t.look(tia, 'sponsors_open', { sponsor: ford })).version;
  await t.refused(/sponsors_change_received/, tia, 'sponsors_save', { sponsor: ford, version: v, amount: 750 });
  await asks('sponsors_change_received', { sponsor: ford, version: v, amount: 750 });
  assert.match(J((await t.waiting(tia))[0].facts), /"\$700\.00","\$750\.00"/);
  await t.confirm(tia);
  assert.equal((await totals()).in, 1030);
  await yes('finances_source_kind', { source: grant, kind: 'In-kind (parts or services)' });
  assert.deepEqual([(await totals()).in, (await totals()).gifts], [830, 200]);
  await yes('finances_source_kind', { source: grant, kind: 'Grant' });
  const x = (await t.look(mel, 'orders_competition')).i_bought[0];
  await yes('orders_bought_change', { order: lunch, version: x.version, amount: 25 }, mel);
  assert.equal((await totals()).spent, 335);
  await yes('orders_bought_change', { order: lunch, version: (await t.look(mel, 'orders_competition')).i_bought[0].version, amount: 20 }, mel);
  await t.refused(/year ahead/, tia, 'finances_add_purchase', { description: 'Far', amount: 1, on: '2099-01-01' });
  await t.refused(/year ahead/, tia, 'finances_money_in', { source: grant, amount: 1, on: '2099-01-01' });
  const lv = (await one(later)).version;
  await t.refused(/twice/, tia, 'finances_change_many', { purchases: [1, 2].map((amount) => ({ id: later, version: lv, amount })) });
});

await test('refunds: counted by the purchase, whatever it is called; by the name only when it is the only one', async () => {
  const tape = await buy({ description: 'Tape', amount: 30, step: 'Ordered' });
  await yes('finances_refund', { purchase: tape, amount: 30 });
  await t.does(tia, 'finances_change_purchase', { id: tape, version: (await one(tape)).version, description: 'Tape, wide' });
  assert.equal((await t.one('select count(*)::int c from finance_purchases where refund_of_purchase = $1 and description = $2', [tape, 'Refund: Tape, wide'])).c, 1);
  await t.refused(/At most \$0\.00/, tia, 'finances_refund', { purchase: tape, amount: 1 });
  const glue = await buy({ description: 'Glue', amount: 10, step: 'Ordered' });
  const other = await buy({ description: 'Glue', amount: 10, step: 'Ordered', another: true });
  await yes('finances_refund', { purchase: glue, amount: 10 });
  await t.refused(/At most/, tia, 'finances_refund', { purchase: glue, amount: 1 });
  assert.equal((await one(other)).can_still_come_back, 10);
  // recorded on the page: only its name says what it was for
  await t.by(tia, 'save_purchase', null, J({ description: 'Refund: Glue', amount: '-4', dept_status: 'received' }));
  await t.refused(/More than one purchase/, tia, 'finances_refund', { purchase: other, amount: 1 });
  // recorded on the page from now on: it says which purchase, so two of one name are told apart, here and there
  const nails = [];
  for (const another of [false, true]) nails.push(await buy({ description: 'Nails', amount: 9, step: 'Ordered', ...(another ? { another } : {}) }));
  const lines = async () => ledgerLines({ purchases: await t.all('select * from finance_purchases'), season });
  const line = (await lines()).find((l) => l.purchaseId === nails[1]);
  await t.by(tia, 'os_save_once', '00000000-0000-4000-8000-0000000000aa', 'purchase', J({ fields: { season, description: 'Refund: Nails', amount: '-5', dept_status: 'received', ...refundOf(line) } }));
  assert.deepEqual([(await one(nails[0])).can_still_come_back, (await one(nails[1])).can_still_come_back], [9, 4]);
  assert.deepEqual((await lines()).filter((l) => nails.includes(l.purchaseId)).map((l) => l.refunded).sort(), [0, 5]);
  const rope = await buy({ description: 'Rope', amount: 10, step: 'Ordered' });
  await t.by(tia, 'save_purchase', null, J({ description: 'Refund: Rope', amount: '-4', dept_status: 'received' }));
  await t.refused(/At most \$6\.00/, tia, 'finances_refund', { purchase: rope, amount: 7 });
  await t.does(tia, 'finances_change_purchase', { id: rope, version: (await one(rope)).version, description: 'Cord' });
  assert.equal((await one(rope)).can_still_come_back, 6);
  // and the page still finds them, and doesn't take them for a refund of an order that is gone
  assert.ok((await t.by(tia, 'finance_refunds')).length === 0);
});

await test('names, limits and what a deleted category takes along', async () => {
  await t.refused(/More than one person/, tia, 'finances_competition_paid_back', { competition: 'FSGP', person: 'Mel Member' });
  assert.ok((await t.look(tia, 'finances_competitions')).competitions[0].people[0].person_id === mel, 'which one it is');
  await t.refused(/twice/, tia, 'finances_competition', { name: 'Two', category: 'Travel', limit_without_approval: 0, from: today, to: today, kinds: [{ name: 'Gas' }, { name: 'gas' }] });
  await t.refused(/too long/, tia, 'finances_competition', { name: 'N'.repeat(81), category: 'Travel', limit_without_approval: 0, from: today, to: today });
  await t.refused(/too long/, tia, 'finances_add_purchase', { description: 'x', amount: 1, vendor: 'V'.repeat(121) });
  await t.db.query(`update requests set data = data || '{"budget_line": "Old"}' where request_number = $1`, [await order('Not approved yet', '3', 'Submitted')]);
  await t.refused(/1 orders that wait/, tia, 'finances_budget_rename', { category: 'Old', delete: true });
  await asks('finances_budget_rename', { category: 'Old', delete: true, to: 'Travel' });
  assert.match(J((await t.waiting(tia))[0].facts), /waiting for approval","1 → Travel/);
});

await test('a step without the note, a note nobody overwrites unseen, and Orders left out', async () => {
  await t.db.query(`insert into roles (key, label, sort) values ('buyer', 'Buyer', 50)`);
  await t.db.query(`insert into role_permissions (role, permission) values ('buyer', 'request.order')`);
  const ory = await t.person('Ory Order', ['buyer', 'member']);
  const line = async (who, n) => (await t.look(who, 'orders_fields', { order: n })).treasurer;
  await t.does(tia, 'orders_step', { order: waits, version: (await line(tia, waits)).version, note: 'The department is upset' });
  assert.equal((await line(tia, waits)).note, 'The department is upset');
  const l = await line(ory, waits);
  assert.match(l.note, /only for people who see Finances/);
  await t.refused(/only for people who see Finances/, ory, 'orders_step', { order: waits, version: l.version, note: 'mine' });
  await t.does(ory, 'orders_step', { order: waits, version: l.version, step: 'Request sent' });
  await t.refused(/changed since/, ory, 'orders_step', { order: waits, version: l.version, step: 'To submit' });
  assert.deepEqual([(await line(tia, waits)).note, (await line(tia, waits)).step], ['The department is upset', 'Request sent']);
  assert.equal((await line(tia, bars)).step, 'Ordered');
  const all = await t.look(tia, 'finances_purchases', { limit: 50 });
  await t.team(['orders']);
  const some = await t.look(tia, 'finances_purchases', { limit: 50 });
  await t.team();
  assert.ok(!J(some.purchases).includes(bars) && some.left_out.orders === 3);
  assert.equal(Math.round((some.all_of_them.spent + some.left_out.spent) * 100), Math.round(all.all_of_them.spent * 100));
});

await test('a season that ended: the same as the page, also after names, sponsors and orders changed', async () => {
  const gone = await order('Deleted later', '100');
  await t.does(tia, 'finances_season_note', { add: 'Good year' });
  const sentBack = await order('Sent back, deleted later', '50');
  await yes('finances_refund', { order: sentBack, amount: 30 });
  const before = await totals();
  for (const step of [1, 2]) await t.by(t.admin, 'save_season_step', next, step, J(step === 1 ? {} : { approved: 'keep', ordered: 'leave', drafts: 'leave', submitted: 'leave', one: {}, purchases: {}, funds: {} }), true);
  await t.by(t.admin, 'start_planned_season', next);
  async function page() {
    const past = await t.by(tia, 'finished_season', season);
    assert.ok(past.kept, 'it was kept');
    const requests = await t.all(`select r.*, r.created_at::text as created_at, r.paid_back_on::text as paid_back_on, (select coalesce(sum(order_line_total(i.quantity, i.unit_price) + coalesce(i.shipping_cost, 0)), 0) from request_items i where i.request_id = r.id) as total,
        (select jsonb_build_object('order_date', o.order_date, 'department_order_number', o.department_order_number) from order_information o where o.request_id = r.id) as "order" from requests r where r.season = $1`, [season]);
    const refunds = new Map((await t.by(tia, 'finance_refunds')).map((x) => [x.id, x]));
    const purchases = (await t.all('select p.*, p.purchased_on::text as purchased_on from finance_purchases p')).map((p) => ({ ...p, ...(refunds.has(p.id) ? { refund: refunds.get(p.id) } : {}) }));
    const funds = await t.all('select f.*, f.expected_on::text as expected_on, f.received_on::text as received_on from finance_funds f where season = $1 order by position', [season]);
    const stages = (await t.one(`select value from app_settings where key = 'sponsors'`)).value.stages;
    const then = endedSeason(past, { season, requests, purchases, funds, stages, budgets: {} });
    const s = seasonNumbers(then);
    const sum = (k) => Math.round(s.lines.filter((l) => countsIn(l) === k).reduce((n, l) => n + Number(l.amount || 0), 0) * 100) / 100;
    setLedgerSettings(then.ledger);
    const out = { in: s.funding.received, gifts: s.funding.inKind, spent: sum('spent'), waiting: sum('pipeline'), lines: s.lines, expected: s.funding.expected, budgets: Object.fromEntries(Object.entries(then.budgets.amounts).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])) };
    return out;
  }
  const same = async (label) => {
    const p = await page(); const a = await totals(season);
    assert.deepEqual(a, { in: p.in, gifts: p.gifts, spent: p.spent, waiting: p.waiting, expected: p.expected, budgets: p.budgets }, label);
    const mine = await t.as(tia, () => t.all('select num, description, amount::float8 as amount, category, status, place, refunded::float8 as refunded from ai_ledger($1)', [season]));
    const key = (l) => `${l.num ?? l.number ?? ''}|${l.description}|${Number(l.amount)}|${l.category}|${l.status}|${Number(l.refunded || 0)}`;
    assert.deepEqual(mine.map(key).sort(), p.lines.map(key).sort(), label);
    const months = await t.look(tia, 'finances_months', { season });
    const sum = (k) => Math.round([...months.months, months.without_a_date ?? {}].reduce((n, m) => n + Number(m[k] || 0), 0) * 100) / 100;
    assert.deepEqual([sum('came_in'), sum('went_out')], [p.in, p.spent], label);
    assert.equal((await t.look(tia, 'finances_purchases', { season })).all_of_them.spent, p.spent, label);
    const f = (await t.look(tia, 'finances_funding', { season })).totals;
    assert.deepEqual([f.received, f.expected], [p.in, p.expected], label);
  };
  await same('just ended');
  assert.deepEqual(await totals(season), before);
  await t.refused(/has ended/, tia, 'sponsors_save', { sponsor: ford, version: (await t.look(tia, 'sponsors_open', { sponsor: ford })).version, amount: 9000 });
  await t.refused(/has ended/, tia, 'orders_cancel', { order: bars, note: 'x' });
  await t.refused(/has ended/, mel, 'orders_bought_remove', { order: lunch });
  await t.db.query('update sponsor_cards set amount = 9000 where id = $1', [ford]);
  for (const n of [gone, sentBack]) {
    await t.refused(/has ended, so it can't be deleted/, tia, 'orders_delete', { order: n, note: 'A double' });   // 192
    await t.db.query('delete from requests where request_number = $1', [n]);   // one deleted before 192: the season still counts it
  }
  await yes('sponsors_delete', { sponsor: parts });
  await yes('finances_steps', { version: (await t.look(tia, 'finances_settings')).version, step: 'Paid', name: 'All paid' });
  await setting('sponsors', { stages: (await t.one(`select value from app_settings where key = 'sponsors'`)).value.stages.map((x) => (x.kind === 'received' ? { ...x, label: 'Money is in' } : x)) });
  await same('changed since');
  assert.deepEqual(await totals(season), before);
  assert.ok((await t.look(tia, 'finances_purchases', { season, step: 'Paid', limit: 50 })).purchases.length, 'the steps it had then');
  await yes('finances_refund', { purchase: motor, amount: 290 });
  await t.refused(/At most \$0\.00/, tia, 'finances_refund', { purchase: motor, amount: 1 });
  await t.refused(/no budget category/, tia, 'finances_late_money', { season, kind: 'bill', amount: 5, on: today, description: 'Fuel', category: 'Nope' });
  await yes('finances_late_money', { season, kind: 'bill', amount: 5, on: today, description: 'Fuel', category: 'travel' });
  assert.equal((await t.one(`select category from finance_purchases where description = 'Fuel'`)).category, 'Travel');
  await same('late money');
});

await test('every ability here, and every page before a yes, first asks whether the person is on the team', async () => {
  const all = (await t.db.query(`select proname as name, prosrc as body from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^aix_(orders|finances|sponsors|inventory)_'`)).rows;
  assert.ok(all.length >= 116, `${all.length} found`);
  assert.deepEqual(all.filter((f) => !/\bbegin\s+perform ai_team_only\(\);/.test(f.body)).map((f) => f.name), []);
});

done();
await t.db.close();
