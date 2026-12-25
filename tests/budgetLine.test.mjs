/**
 * Budget line (migration 079) and the budget fixes in 095: every request says which budget category its money comes from. Existing requests keep
 * the category they counted against (their Subsystem answer, or the Treasurer's pick on Finances); new ones start
 * from their Subsystem; only the Treasurer changes it after submitting, and it's kept in the request's History;
 * renaming / deleting a category carries the requests along. Runs against PGlite with every migration loaded.
 *
 *   node tests/budgetLine.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { budgetTable } from '../orders/js/ledger.js';

const ids = {};
let n = 0;
async function person(db, email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}

// Before 079: budgets follow Subsystem, with a tree; one approved request the Treasurer moved on Finances.
const db = await freshDb({
  before: async (d, file) => {
    // Before 095: someone saved a budget, so defaultFrom was lost, and a request was approved with no budget line.
    if (file.startsWith('095_')) {
      await d.query(`update app_settings set value = value #- '{budgets,defaultFrom}' where key = 'workflow'`);
      ids.blank = (await d.query(`insert into requests (title, status, season, requester, subsystem, created_by)
        select 'no line', 'Approved', value ->> 'season', 'Mel', 'Competition', $1 from app_settings where key = 'general' returning id, data ->> 'budget_line' b`, [ids.member])).rows[0];
      ids.outbox = (await d.query(`select count(*)::int n from notification_outbox`)).rows[0].n;
      return;
    }
    if (!file.startsWith('079_')) return;
    ids.member = await person(d, 'mem@ufl.edu', 'Mel Member', ['member']);
    ids.treasurer = await person(d, 'tres@ufl.edu', 'Tia Treasurer', ['member', 'treasurer']);
    await d.query(`update app_settings set value = jsonb_set(value, '{budgets}', $1) where key = 'workflow'`, [{
      field: 'subsystem', block: false,
      amounts: { Powertrain: '5000', 'Battery Pack': '3000', Cells: '2000', Competition: '4000', 'Track fee': '1500' },
      parents: { 'Battery Pack': 'Powertrain', Cells: 'Battery Pack', 'Track fee': 'Competition' },
      order: ['Powertrain', 'Competition'],
    }]);
    const season = (await d.query(`select value ->> 'season' s from app_settings where key = 'general'`)).rows[0].s;
    const add = async (num, status, subsystem) => (await d.query(
      `insert into requests (request_number, title, status, season, requester, subsystem, created_by) values ($1, 't', $2, $3, 'Mel', $4, $5) returning id`,
      [num, status, season, subsystem, ids.member])).rows[0].id;
    ids.plain = await add('SG27-501', 'Submitted', 'Powertrain');
    ids.moved = await add('SG27-502', 'Approved', 'Powertrain');
    await d.query(`insert into finance_purchases (request_id, season, category) values ($1, $2, 'Cells')`, [ids.moved, season]);
  },
});

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const line = async (id) => (await one(`select data ->> 'budget_line' b from requests where id = $1`, [id])).b;

console.log('Budget line (079)');

await test('the form gets a Budget line field after Subsystem, and budgets follow it', async () => {
  const form = await one(`select value -> 'requestFields' f from app_settings where key = 'form'`);
  const keys = form.f.map((f) => f.key);
  assert.equal(keys[keys.indexOf('subsystem') + 1], 'budget_line');
  const f = form.f.find((x) => x.key === 'budget_line');
  assert.equal(f.type, 'budget');
  assert.notEqual(f.hidden, true);
  const b = await one(`select value -> 'budgets' b from app_settings where key = 'workflow'`);
  assert.equal(b.b.field, 'budget_line');
  assert.equal(b.b.defaultFrom, 'subsystem');
});

await test('existing requests keep the category they counted against (the Finances pick moves onto the request)', async () => {
  assert.equal(await line(ids.plain), 'Powertrain');
  assert.equal(await line(ids.moved), 'Cells');
  assert.equal((await one(`select category from finance_purchases where request_id = $1`, [ids.moved])).category, '');
  assert.equal((await one(`select request_category($1, 'budget_line') c`, [ids.moved])).c, 'Cells');
});

await test('a new request left empty starts from its Subsystem; one that picks keeps its pick', async () => {
  const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
  const a = (await one(`insert into requests (title, status, season, requester, subsystem, created_by) values ('a', 'Draft', $1, 'Mel', 'Competition', $2) returning id`, [season, ids.member])).id;
  assert.equal(await line(a), 'Competition');
  const b = (await one(`insert into requests (title, status, season, requester, subsystem, data, created_by) values ('b', 'Draft', $1, 'Mel', 'Competition', $2, $3) returning id`,
    [season, { budget_line: 'Track fee' }, ids.member])).id;
  assert.equal(await line(b), 'Track fee');
});

await test('the requester picks it on the form (save_request keeps it)', async () => {
  // a Subsystem the form offers (the site's list), with a Budget line under Powertrain
  const sub = (await one(`select coalesce(value -> 'subsystems' ->> 0, '') s from app_settings where key = 'general'`)).s;
  const num = await as(ids.member, async () => (await one(`select save_request(null, $1, $2, 'draft') r`, [
    { title: 'Cells for module 4', requester: 'Mel Member', subsystem: sub, priority: '', needed_by: '', justification: 'x', data: { budget_line: 'Cells' } },
    [{ item_name: 'Cell', vendor: 'V', quantity: 1, unit_price: 5, data: {} }],
  ])).r);
  assert.equal((await one(`select data ->> 'budget_line' b from requests where request_number = $1`, [num])).b, 'Cells');
});

await test('only the Treasurer changes it, to a real category, and it is kept in the History', async () => {
  await assert.rejects(as(ids.member, () => one(`select set_request_budget_line($1, 'Cells')`, [ids.plain])), /Only the Treasurer/);
  await assert.rejects(as(ids.treasurer, () => one(`select set_request_budget_line($1, 'Snacks')`, [ids.plain])), /Pick one of the budget categories/);
  const r = await as(ids.treasurer, () => one(`select set_request_budget_line($1, 'battery pack', 'Module rebuild') r`, [ids.plain]));
  assert.equal(r.r, 'Battery Pack');   // the category's own spelling
  assert.equal(await line(ids.plain), 'Battery Pack');
  const e = await one(`select kind, changes, note, actor_name from request_events where request_id = $1 order by id desc limit 1`, [ids.plain]);
  assert.deepEqual([e.kind, e.changes, e.note, e.actor_name], ['budget_line', ['Powertrain', 'Battery Pack'], 'Module rebuild', 'Tia Treasurer']);
  // Cleared: back to where it starts (the Subsystem)
  const back = await as(ids.treasurer, () => one(`select set_request_budget_line($1, '') r`, [ids.plain]));
  assert.equal(back.r, 'Powertrain');
});

await test('renaming a category renames it on requests; deleting one moves them to the category above', async () => {
  await as(ids.treasurer, () => one(`select rename_category('Cells', 'Cell modules')`));
  assert.equal(await line(ids.moved), 'Cell modules');
  await db.query(`update app_settings set value = jsonb_set(value, '{budgets,parents}', '{"Battery Pack":"Powertrain","Cell modules":"Battery Pack","Track fee":"Competition"}') where key = 'workflow'`);
  await as(ids.treasurer, () => one(`select budget_rename_parents('Cell modules', '', true)`));
  assert.equal(await line(ids.moved), 'Battery Pack');
});

// ---- 095 -------------------------------------------------------------------------------------------------
const budgets = async () => (await one(`select value -> 'budgets' b from app_settings where key = 'workflow'`)).b;
const save = (b) => as(ids.treasurer, () => one(`select set_budgets($1)`, [b]));
const move = (from, to, amount) => as(ids.treasurer, () => one(`select move_budget($1, $2, $3)`, [from, to, amount]));
const total = (b) => budgetTable([], b.amounts, b.order, b.parents).total.budget;

await test('095 puts the starting field back, and fills in requests saved without a budget line, quietly', async () => {
  assert.equal(ids.blank.b, null);   // the bug: it was saved with none
  assert.equal(await line(ids.blank.id), 'Competition');
  assert.equal((await one(`select count(*)::int n from notification_outbox`)).n, ids.outbox);
});

await test('saving budgets keeps the starting field, so new requests still get a line and are checked', async () => {
  const b = await budgets();
  delete b.defaultFrom;   // what the page sends back has always been without it
  await save({ ...b, block: true, amounts: { ...b.amounts, Competition: '4100' } });
  assert.equal((await budgets()).defaultFrom, 'subsystem');
  await save({ ...(await budgets()), field: 'subsystem' });   // another dropdown and back
  await save({ ...(await budgets()), field: 'budget_line' });
  assert.equal((await budgets()).defaultFrom, 'subsystem');
  const r = await one(`insert into requests (title, status, season, requester, subsystem, created_by)
    select 'big', 'Submitted', value ->> 'season', 'Mel', 'Competition', $1 from app_settings where key = 'general' returning id`, [ids.member]);
  assert.equal(await line(r.id), 'Competition');
  await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price) values ($1, 0, 'x', 1, 9999)`, [r.id]);
  assert.match((await one(`select budget_problem($1) p`, [r.id])).p, /^This would put Competition \$5,899\.00 over budget\.$/);
  await db.query(`delete from requests where id = $1`, [r.id]);
});

await test('an older page can\'t save over newer budgets; approval rules and renames are fine', async () => {
  const opened = await budgets();   // two people open the page
  await save({ ...opened, amounts: { ...opened.amounts, Competition: '4200' } });
  await assert.rejects(save({ ...opened, amounts: { ...opened.amounts, Powertrain: '6000' } }), (e) => e.code === 'OS409' && /changed after this page was opened/.test(e.message));
  assert.equal((await budgets()).amounts.Competition, '4200');
  const before = (await budgets()).rev;
  await move('Powertrain', 'Competition', 100);
  assert.equal((await budgets()).rev, before + 1);
  const value = (await one(`select value v from app_settings where key = 'workflow'`)).v;
  await db.query(`update app_settings set value = $1 where key = 'workflow'`, [{ ...value, rules: [] }]);
  assert.equal((await budgets()).rev, before + 1);   // the budgets didn't change
  await as(ids.treasurer, () => one(`select rename_category('Track fee', 'Track fees')`));
  assert.equal((await budgets()).rev, before + 2);
});

await test('moving money keeps the total: across the tree, down, up, and to a new category', async () => {
  const tree = { field: 'budget_line', block: false, order: [], parents: { Motor: 'Electrical', BMS: 'Electrical', Brakes: 'Mechanical', Cells: 'BMS' } };
  const start = async (amounts, block = false) => save({ ...tree, block, amounts });
  const amounts = { Electrical: '3000', Motor: '1000', BMS: '1500', Mechanical: '2000', Brakes: '900', Operations: '1500' };
  const after = async (from, to, x) => { await start(amounts, true); await move(from, to, x); const b = await budgets(); assert.equal(total(b), 6500, `${from} → ${to}`); return b.amounts; };
  let a = await after('Motor', 'Operations', 300);
  assert.deepEqual([a.Electrical, a.Motor, a.Operations], ['2700.00', '700.00', '1800.00']);
  a = await after('Motor', 'Brakes', 300);
  assert.deepEqual([a.Electrical, a.Mechanical, a.Brakes], ['2700.00', '2300.00', '1200.00']);
  a = await after('Motor', 'BMS', 300);   // the same parent: nothing above changes
  assert.deepEqual([a.Electrical, a.Motor, a.BMS], ['3000', '700.00', '1800.00']);
  a = await after('Electrical', 'Motor', 100);   // hands out what isn't given out yet
  assert.deepEqual([a.Electrical, a.Motor], ['3000', '1100.00']);
  a = await after('Motor', 'Electrical', 100);   // gives it back
  assert.deepEqual([a.Electrical, a.Motor], ['3000', '900.00']);
  await after('Motor', 'Trailer', 50);
  await start(amounts);
  await assert.rejects(move('Electrical', 'Motor', 600), /only has \$500\.00 that isn't already given/);
  // A category with no budget of its own counts what's under it.
  await start({ Motor: '400', BMS: '600', Operations: '500' });
  await move('Operations', 'Electrical', 100);
  assert.equal((await budgets()).amounts.Electrical, '1100.00');
  await start({ Motor: '400', BMS: '600', Operations: '500' });
  await move('Motor', 'Electrical', 100);
  assert.equal(total(await budgets()), 1500);
  await start({ Electrical: '100', Motor: '400', Operations: '500' });   // more given out than there is
  await assert.rejects(move('Motor', 'Operations', 300), /"Electrical" is above "Motor" and only has \$100\.00/);
});

await test('moving money keeps the total, whatever the tree (300 made-up moves)', async () => {
  let seed = 7;
  const rnd = (k) => ((seed = (seed * 16807) % 2147483647) % k);
  let moved = 0;
  for (let i = 0; i < 300; i++) {
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const parents = {};
    names.forEach((c, k) => { if (k && rnd(4)) parents[c] = names[rnd(k)]; });
    const amounts = Object.fromEntries(names.filter(() => rnd(3)).map((c) => [c, String(100 + rnd(900))]));
    await db.query(`update app_settings set value = jsonb_set(value, '{budgets}', $1) where key = 'workflow'`, [{ field: 'budget_line', block: false, order: [], amounts, parents }]);
    const was = total(await budgets());
    try {
      await move(names[rnd(7)], names[rnd(7)], 1 + rnd(150));
      moved++;
    } catch (err) {
      assert.match(err.message, /no budget to move from|only has|two different/);
    }
    assert.equal(total(await budgets()), was, JSON.stringify({ parents, amounts }));
  }
  assert.ok(moved > 100, `only ${moved} moved`);
});

console.log(`\n${passed} passed`);
