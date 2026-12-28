/**
 * A finished season is kept as it was (138). A made-up year is started, undone and started again; categories are renamed and
 * deleted, people moved and removed, money comes late: the kept season's numbers stay what they were on the day it ended.
 * And who may read it, and that nobody can change it from outside.
 *
 *   node tests/pastSeasons.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { seasonNumbers, unfinished, compareSeasons, endedSeason, sameDay } from '../orders/js/seasonMath.js';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack || err.message).split('\n').slice(0, 12).join('\n    ')}`);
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
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.replace(' ', '.')}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('Ada Admin', ['admin', 'member', 'treasurer']);
const chief = await person('Casey Chief', ['member', 'ce']);
const theo = await person('Theo Treasurer', ['member', 'treasurer']);
const mel = await person('Mel Member', ['member']);
await db.query(`insert into roles (key, label) values ('subsystem_lead', 'Subsystem Lead') on conflict do nothing`);
const lee = await person('Lee Lead', ['member', (await one(`select eval_seed_key('subsystem_lead') k`)).k]);
const gus = await person('Gus Guest', ['guest']);
const fay = await person('Fay Former', ['alumni']);
const FIRST = (await one(`select current_season() s`)).s;
const SECOND = FIRST.split('-').map((y) => Number(y) + 1).join('-');
const [Y1] = FIRST.split('-').map(Number);

const div = (await one(`insert into org_divisions (name) values ('Mechanical PS') returning id`)).id;
const chassis = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Chassis PS') returning id`, [div])).id;
const wheels = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Wheels PS') returning id`, [div])).id;
await db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, true), ($4, $2, $3, true, false)`, [lee, div, chassis, mel]);

const BUDGETS = { field: 'budget_line', defaultFrom: 'subsystem', block: false, order: ['Mechanical', 'Shell', 'Travel'], parents: { Springs: 'Mechanical' }, amounts: { Mechanical: '5000', Springs: '1200', Shell: '3000', Travel: '2500.50' } };
await db.query(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`, [JSON.stringify(BUDGETS)]);
await db.query(`update app_settings set value = value || $1::jsonb where key = 'sponsors'`, [JSON.stringify({ stages: [{ key: 'contacted', label: 'Contacted', kind: 'open' }, { key: 'committed', label: 'Committed', kind: 'open' }, { key: 'received', label: 'Received', kind: 'received' }] })]);
const buy = async (description, amount, category, dept_status, purchased_on, subsystem_id = null) => (await one(`insert into finance_purchases (season, description, amount, category, dept_status, purchased_on, subsystem_id) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
  [FIRST, description, amount, category, dept_status, purchased_on, subsystem_id])).id;
const P = {
  tube: await buy('Tube', '742.15', 'Mechanical', 'received', `${Y1}-10-21`, chassis), springs: await buy('Springs', '480.20', 'Springs', 'paid', `${Y1}-11-02`), back: await buy('Refund', '-20.10', 'Springs', 'received', `${Y1}-11-20`),
  cloth: await buy('Cloth', '1260', 'Shell', 'received', `${Y1}-11-05`), foam: await buy('Foam blocks', '410', 'Shell', 'dept_approved', `${Y1}-12-12`), tent: await buy('Pit tent', '389', 'Travel', 'to_submit', null),
  wire: await buy('Wire', '31.75', '', 'sent', null),
};
const request = async (no, st, line, price, qty = 1) => {
  const id = (await one(`insert into requests (request_number, title, status, season, requester, created_by, subsystem, data) values ($1, $1, $2, $3, 'Mel', $4, 'Mechanical PS', $5) returning id`, [no, st, FIRST, mel, { budget_line: line }])).id;
  await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price, shipping_cost, vendor) values ($1, 0, 'thing', $2, $3, 4.99, 'McMaster')`, [id, qty, price]);
  return id;
};
const R = { bolts: await request('PS-1', 'Received', 'Mechanical', 3.333, 7), plate: await request('PS-2', 'Ordered', 'shell', 120), glue: await request('PS-3', 'Approved', 'Shell', 60), no: await request('PS-4', 'Cancelled', 'Shell', 900), draft: await request('PS-5', 'Draft', 'Shell', 11) };
await by(theo, 'save_purchase', null, { request_id: R.plate, category: 'Travel' });   // the Treasurer counts it elsewhere
const fund = async (name, kind, expected, received = null, on = null) => (await one(`insert into finance_funds (season, name, kind, expected, received, expected_on) values ($1,$2,$3,$4,$5,$6) returning id`, [FIRST, name, kind, expected, received, on])).id;
const F = { sg: await fund('Student Government', 'University allocation', 9000, 9000), ece: await fund('ECE', 'Department', 5400, null, `${Y1}-12-01`), gone: await fund('Old promise', 'Donations', 700, 100), steel: await fund('Steel', 'In-kind (parts or services)', 900, 900) };
await by(theo, 'add_fund_payment', F.ece, '3000', `${Y1}-10-05`, 'First part');
const card = async (name, stage, amount, fund_id = null, kind = 'Sponsorship') => (await one(`insert into sponsor_cards (name, stage, season, kind, amount, fund_id) values ($1,$2,$3,$4,$5,$6) returning id`, [name, stage, FIRST, kind, amount, fund_id])).id;
const C = { ford: await card('Ford', 'received', 1500), bolt: await card('Bolt Co', 'committed', 600), wash: await card('Washers', 'received', 250, F.gone), contact: await card('Contacted', 'contacted', 9999) };
await by(theo, 'save_finance_season', FIRST, { notes: 'Ask ECE about the rest' });

const REQUESTS = `select r.*, (select coalesce(sum(round(x.quantity * x.unit_price, 2) + coalesce(x.shipping_cost, 0)), 0) from request_items x where x.request_id = r.id) total from requests r where season = $1`;
/** What Finances shows about a season, from the rows as they are now. */
async function live(season) {
  const cards = await all(`select * from sponsor_cards where season = $1`, [season]);
  const settings = Object.fromEntries((await all(`select key, value from app_settings`)).map((r) => [r.key, r.value]));
  const filed = season === (await one(`select current_season() s`)).s ? settings.workflow.budgets : (await one(`select budgets from season_budgets where season = $1`, [season]))?.budgets;
  return seasonNumbers({ season, requests: await all(REQUESTS, [season]), purchases: await all(`select * from finance_purchases`), funds: await all(`select * from finance_funds where season = $1 order by position, id`, [season]), cards, stages: settings.sponsors.stages, budgets: filed || {}, ledger: settings.ledger });
}
const kept = async (uid = theo) => (await by(uid, 'finished_season', FIRST));
const asKept = (k) => seasonNumbers({ season: FIRST, ...k, });
/** The numbers people see: what everything adds up to, and each category's. */
const shown = (x) => ({ total: x.table.total, received: x.funding.received, expected: x.funding.expected, inKind: x.funding.inKind, left: x.funding.onHand,
  rows: Object.fromEntries(x.table.rows.map((r) => [r.category, [r.budget, r.spent, r.pipeline, r.left, r.parent]])), order: x.table.rows.map((r) => r.category), bought: x.bought, sources: x.funds.map((f) => [f.name, Number(f.expected), Number(f.received || 0), f.sponsorIn]).sort() });
const refused = (p, why = /./) => assert.rejects(p, (e) => (why.test(e.message) ? true : assert.fail(e.message)));

let ended;   // the numbers on the day it ended

await test('step 2: purchases and money that are not finished are asked about, by the Treasurer only', async () => {
  const open = unfinished(await live(FIRST));
  assert.deepEqual(open.purchases.map((l) => l.description).sort(), ['Foam blocks', 'Pit tent', 'Wire']);
  assert.deepEqual(open.funds.map((f) => [f.name, f.toCome]).sort(), [['ECE', 2400], ['Old promise', 350]]);
  const money = { purchases: { [P.foam]: 'drop', [P.tent]: 'move', [P.wire]: 'leave' }, funds: { [F.gone]: 'gone', [F.ece]: 'leave' } };
  const plan = { approved: 'keep', ordered: 'leave', drafts: 'move', submitted: 'leave', one: {} };
  await refused(by(chief, 'save_season_step', SECOND, 2, { ...plan, ...money }, true), /Only the Treasurer/);
  await by(admin, 'save_season_step', SECOND, 2, { ...plan, ...money }, true);
  await by(chief, 'save_season_step', SECOND, 2, { ...plan, drafts: 'leave' }, true);   // a page that doesn't show them keeps them
  const saved = (await one(`select choices from season_plans where season = $1`, [SECOND])).choices.orders;
  assert.deepEqual([saved.purchases, saved.funds, saved.drafts], [money.purchases, money.funds, 'leave']);
  await by(admin, 'save_season_step', SECOND, 2, { ...plan, ...money }, true);
});

await test('the start keeps the season: every number the same as the day it ended, with the choices carried out', async () => {
  const before = await live(FIRST);
  await by(admin, 'start_planned_season', SECOND);
  assert.equal((await one(`select dept_status s from finance_purchases where id = $1`, [P.foam])).s, 'cancelled');
  assert.equal((await one(`select season s from finance_purchases where id = $1`, [P.tent])).s, SECOND);
  const k = (await kept()).kept;
  ended = shown(asKept(k));
  assert.deepEqual(ended, shown(await live(FIRST)), 'the copy and the rows say the same');
  assert.deepEqual([ended.total.spent, ended.received, ended.left], [before.table.total.spent, before.funding.received, before.funding.onHand], 'spent and received did not change');
  assert.equal(ended.expected, before.funding.expected - 350);
  assert.deepEqual(ended.rows.Shell.slice(0, 3), [3000, 1260, 64.99]);
  assert.deepEqual([k.notes, k.budgets.order, k.budgets.parents], ['Ask ECE about the rest', BUDGETS.order, BUDGETS.parents]);
  assert.equal(k.purchases.find((p) => p.id === P.tube).org_name, 'Chassis PS');
  assert.equal((await one(`select count(*)::int n from app_settings where key = 'workflow' and value -> 'budgets' -> 'amounts' <> '{}'`)).n, 0, 'the new season starts empty');
});

await test('undo takes the copy away and puts the choices back; the next start makes a fresh one', async () => {
  await by(admin, 'undo_new_season');
  assert.deepEqual([await one(`select count(*)::int n from season_kept`), await one(`select count(*)::int n from season_people`)], [{ n: 0 }, { n: 0 }]);
  assert.deepEqual(await one(`select dept_status s, season from finance_purchases where id = $1`, [P.foam]), { s: 'dept_approved', season: FIRST });
  assert.equal((await one(`select season s from finance_purchases where id = $1`, [P.tent])).s, FIRST);
  assert.equal(Number((await one(`select expected e from finance_funds where id = $1`, [F.gone])).e), 700);
  await by(theo, 'save_purchase', P.cloth, { amount: '1300' });   // the season goes on for a bit
  await by(admin, 'start_planned_season', SECOND);
  const now = shown(asKept((await kept()).kept));
  assert.equal(now.total.spent, Math.round((ended.total.spent + 40) * 100) / 100, 'the fresh copy has it');
  ended = now;
});

await test('later changes leave it alone: categories renamed, combined and deleted, subsystems and steps renamed, people moved', async () => {
  await by(theo, 'set_budgets', { ...BUDGETS, rev: undefined }).catch(() => db.query(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`, [JSON.stringify(BUDGETS)]));
  await by(admin, 'rename_category', 'Shell', 'Aero', false);
  await by(admin, 'rename_category', 'Springs', 'Mechanical', true);
  await db.query(`update org_subsystems set name = 'Frame PS' where id = $1`, [chassis]);
  await db.query(`update person_org set subsystem_id = $1, leads = false where user_id = $2`, [wheels, lee]);
  await db.query(`update app_settings set value = value || '{"steps": [{"key": "received", "label": "Here", "counts": "spent"}]}' where key = 'ledger'`);
  assert.deepEqual(shown(asKept((await kept()).kept)), ended, 'the copy');
  assert.deepEqual(shown(await live(FIRST)), ended, 'and the rows, which Finances lists');
  assert.equal((await one(`select data ->> 'budget_line' l from requests where id = $1`, [R.glue])).l, 'Shell');
  assert.deepEqual((await all(`select from_name, to_name, season from category_renames order by id`))[0], { from_name: 'Shell', to_name: 'Aero', season: SECOND });
  await by(theo, 'copy_season_budgets', FIRST);   // last season's amounts, under the names from now
  const now = (await one(`select value -> 'budgets' b from app_settings where key = 'workflow'`)).b;
  assert.deepEqual([Number(now.amounts.Aero), now.amounts.Shell, now.amounts.Springs, Number(now.amounts.Mechanical)], [3000, undefined, undefined, 5000]);
  await db.query(`update pm_projects set subsystem_id = null where subsystem_id = $1`, [chassis]);
  await db.query(`delete from org_subsystems where id = $1`, [chassis]);
  assert.equal((await one(`select subsystem_id s from finance_purchases where id = $1`, [P.tube])).s, null, 'a subsystem can still be deleted');
  assert.equal((await kept()).kept.purchases.find((p) => p.id === P.tube).org_name, 'Chassis PS');
  assert.deepEqual(shown(await live(FIRST)), ended);
});

await test('who was who is kept: the subsystem and role from then; someone removed is gone from it', async () => {
  const team = await all(`select * from season_people where season = $1`, [FIRST]);
  assert.deepEqual(team.find((p) => p.user_id === lee).places, [{ division: 'Mechanical PS', subsystem: 'Chassis PS', leads: true, main: true }]);
  assert.ok(team.find((p) => p.user_id === theo).roles.some((r) => r.key === 'treasurer'));
  assert.ok(!team.some((p) => p.user_id === gus || p.user_id === fay), 'guests and alumni were not on the team');
  await db.query(`delete from auth.users where id = $1`, [lee]);
  assert.equal((await one(`select count(*)::int n from season_people where user_id = $1`, [lee])).n, 0);
});

await test('nothing in a finished season changes by accident', async () => {
  const no = /has ended/;
  await refused(by(theo, 'save_purchase', P.tube, { amount: '1' }), no);
  await refused(by(theo, 'save_purchase', P.tube, { season: SECOND }), no);
  await refused(by(theo, 'save_purchase', null, { season: FIRST, description: 'New', amount: '5' }), no);
  await refused(by(theo, 'delete_purchase', P.tube), no);
  await refused(by(theo, 'save_fund', F.sg, { received: '1' }), no);
  await refused(by(theo, 'delete_fund', F.ece), no);
  await refused(by(theo, 'add_fund_payment', F.ece, '10', `${Y1 + 1}-08-05`, ''), no);
  await refused(by(theo, 'save_finance_season', FIRST, { notes: '' }), no);
  await refused(by(theo, 'set_request_budget_line', R.glue, 'Travel', ''), no);
  await refused(by(theo, 'save_purchase', null, { request_id: R.bolts, category: 'Travel' }), no);
  await by(theo, 'save_purchase', null, { request_id: R.glue, dept_status: 'sent' });   // still on its way: its step can change
  assert.deepEqual(shown(await live(FIRST)), ended);
});

await test('late money and refunds count in that season, apart from the closing numbers, and can be added to what this one got', async () => {
  const left = async () => (await all(`select received::float r, expected::float e from finance_funds where season = $1 and name = $2`, [SECOND, `Left over from ${FIRST}`]))[0];
  await by(theo, 'record_late_money', FIRST, 'in', { fund: F.ece, amount: '$2,400', on: `${Y1 + 1}-09-09`, note: 'The rest' }, true);
  assert.deepEqual(await left(), { r: 2400, e: 2400 });
  await by(theo, 'record_late_money', FIRST, 'refund', { description: 'Cloth, sent back', amount: '250', on: `${Y1 + 1}-08-20`, category: 'Shell' }, true);
  await by(theo, 'record_late_money', FIRST, 'bill', { description: 'Late invoice', amount: '100.10', on: `${Y1 + 1}-08-21`, category: 'Travel' }, false);
  assert.deepEqual(await left(), { r: 2650, e: 2650 });
  await by(theo, 'record_late_money', FIRST, 'in', { source: 'A parent', amount: '50', on: `${Y1 + 1}-08-22` }, false);
  const now = await live(FIRST);
  assert.equal(now.funding.received, ended.received + 2450);
  assert.equal(now.table.total.spent, Math.round((ended.total.spent - 250 + 100.1) * 100) / 100);
  const k = await kept();
  assert.deepEqual(shown(asKept(k.kept)), ended, 'the closing numbers stay');
  assert.deepEqual(k.late.map((x) => [x.kind, x.what, x.amount, x.on, x.carried_to, x.by]), [['in', 'ECE', 2400, `${Y1 + 1}-09-09`, SECOND, 'Theo Treasurer'], ['refund', 'Cloth, sent back', 250, `${Y1 + 1}-08-20`, SECOND, 'Theo Treasurer'], ['bill', 'Late invoice', 100.1, `${Y1 + 1}-08-21`, null, 'Theo Treasurer'], ['in', 'A parent', 50, `${Y1 + 1}-08-22`, null, 'Theo Treasurer']]);
  // a mistake is taken back, here and in what this season got of it
  for (const uid of [chief, mel, null]) await refused(by(uid, 'take_back_late_money', k.late[1].id), /permission|not allow/i);
  await by(theo, 'take_back_late_money', k.late[1].id);
  assert.deepEqual(await left(), { r: 2400, e: 2400 });
  await by(theo, 'take_back_late_money', k.late[3].id);
  assert.equal(await one(`select id from finance_funds where name = 'A parent'`), undefined, 'the source made for it goes too');
  await refused(by(theo, 'take_back_late_money', k.late[3].id), /already/);
  await by(theo, 'take_back_late_money', k.late[0].id);
  assert.equal(await left(), undefined, 'nothing was carried over any more');
  await by(theo, 'take_back_late_money', k.late[2].id);
  assert.deepEqual(shown(await live(FIRST)), ended, 'all taken back: as it ended');
  for (const [kind, f, why] of [['in', { fund: F.ece, amount: '-5', on: `${Y1}-09-09` }, /more than/], ['in', { amount: '5', on: `${Y1}-09-09` }, /where it came from/], ['refund', { amount: '5', on: `${Y1}-09-09` }, /what it was for/], ['refund', { description: 'x', amount: '5', on: 'soon' }, /day/], ['gift', { amount: '5' }, /Pick what/]]) {
    await refused(by(theo, 'record_late_money', FIRST, kind, f, false), why);
  }
  await refused(by(theo, 'record_late_money', SECOND, 'in', { source: 'x', amount: '5', on: `${Y1 + 1}-09-09` }, false), /hasn't ended/);
  await refused(by(theo, 'save_purchase', P.tube, { amount: '1' }), /has ended/);   // the way in closes again
});

await test('who sees it: Finances people the money, the team who was who, nobody else; nobody writes it from outside', async () => {
  for (const uid of [admin, chief, theo]) assert.ok((await kept(uid)).kept, uid);
  for (const uid of [mel, gus, fay, null]) await refused(kept(uid), /Only people who can see Finances|permission denied/);
  for (const uid of [chief, mel, gus, fay, null]) {
    await refused(by(uid, 'record_late_money', FIRST, 'in', { source: 'x', amount: '5', on: `${Y1}-09-09` }, false), /permission|not allow|don't have/i);
  }
  for (const uid of [admin, theo, mel, null]) {
    for (const t of ['season_kept', 'season_people', 'season_late']) {
      await refused(as(uid, () => db.query(`select * from ${t}`)), /permission denied/);
      await refused(as(uid, () => db.query(`delete from ${t}`)), /permission denied/);
    }
    await refused(as(uid, () => db.query(`insert into category_renames (season, from_name, to_name) values ('x', 'a', 'b')`)), /permission denied/);
    for (const f of [`season_finances('${FIRST}', '{}')`, `season_cards('${FIRST}')`, `season_carry('${FIRST}', 5)`, `budgets_named_now('{}', '${FIRST}')`, `start_planned_season_107('${SECOND}')`, 'undo_new_season_128()', `set_request_budget_line_079('${R.glue}', 'x', '')`]) {
      await refused(as(uid, () => db.query(`select public.${f}`)), /permission denied/);
    }
  }
  assert.equal((await as(mel, () => db.query(`select * from category_renames`))).rows.length, 0);
  // a trick: the setting that lets the start through is read, but only the functions above can reach the tables
  await refused(as(mel, () => db.query(`select set_config('onesolar.season_fix', 'on', false); `).then(() => db.query(`update finance_purchases set amount = 1`))), /permission denied/);
  await db.query(`select set_config('onesolar.season_fix', '', false)`);
  // sponsors' money is for people who can open the Sponsors board, as it is this season
  await db.query(`delete from role_permissions where role = 'ce' and permission like 'sponsors.%'`);
  await db.query(`delete from role_permissions where role = 'member' and permission like 'sponsors.%'`);
  const c = await kept(chief);
  assert.deepEqual([c.kept.cards, c.cards], [[], []], 'nor what sponsors gave');
});

await test('a season that ended before this has no copy; it can be read, and only late money gets in', async () => {
  const old = `${Y1 - 1}-${Y1}`;
  await refused(by(theo, 'save_purchase', null, { season: old, description: 'Old', amount: '5' }), /has ended/);
  await by(theo, 'record_late_money', old, 'refund', { description: 'Old refund', amount: '5', on: `${Y1}-09-01` }, false);
  const k = await by(theo, 'finished_season', old);
  assert.deepEqual([k.kept, k.late.length], [null, 1]);
});

await test('Compare: the same day, renamed, combined, new and dropped categories, and both sides add up', async () => {
  const p = (season, category, amount, purchased_on, dept_status = 'received') => ({ id: `${season}${category}${amount}`, season, category, amount, purchased_on, dept_status, created_at: `${season.slice(0, 4)}-08-01` });
  const then = seasonNumbers({ season: '2026-2027', purchases: [p('2026-2027', 'Shell', 100, '2026-10-01'), p('2026-2027', 'Shell', 50, '2027-03-01'), p('2026-2027', 'Bolts', 10, null), p('2026-2027', 'Mechanical', 30, '2026-11-15'), p('2026-2027', 'Trips', 70, '2026-09-01'), p('2026-2027', 'Trips', 999, '2026-09-01', 'to_submit')],
    budgets: { amounts: { Shell: '500', Bolts: '20', Mechanical: '80', Trips: '90' } } });
  const now = seasonNumbers({ season: '2027-2028', purchases: [p('2027-2028', 'Aero', 25, '2027-10-10'), p('2027-2028', 'Solar', 5, '2027-10-10')], budgets: { amounts: { Aero: '600', Mechanical: '100', Solar: '9' } } });
  const renames = [{ id: 1, season: '2027-2028', from_name: 'shell', to_name: 'Aero' }, { id: 2, season: '2027-2028', from_name: 'Bolts', to_name: 'Mechanical' }, { id: 3, season: '2028-2029', from_name: 'Aero', to_name: 'Body' }];
  const c = compareSeasons({ now: { season: '2027-2028', ...now }, then: { season: '2026-2027', ...then }, renames, today: '2027-11-15' });
  const row = (n) => c.rows.find((r) => r.category === n);
  assert.equal(c.day, '2026-11-15');
  assert.deepEqual([row('Aero').now, row('Aero').then, row('Aero').was], [{ spent: 25, budget: 600 }, { byDay: 100, spent: 150, budget: 500 }, ['Shell']]);
  assert.deepEqual([row('Mechanical').then, row('Mechanical').was], [{ byDay: 30, spent: 40, budget: 100 }, ['Mechanical', 'Bolts']]);
  assert.deepEqual([row('Solar').isNew, row('Solar').then, row('Trips').gone, row('Trips').now], [true, null, true, null]);
  assert.deepEqual(c.total, { now: { spent: 30, budget: 709 }, then: { byDay: 200, spent: 260, budget: 690 } });
  assert.deepEqual(c.undated, { count: 1, amount: 10 });
  assert.equal(sameDay('2027-02-03', '2026-2027', '2024-2025'), '2025-02-03');
  assert.equal(compareSeasons({ now: { season: '2027-2028', ...now }, then: { season: '2026-2027', ...then }, renames, known: ['Trips'] }).rows.find((r) => r.category === 'Trips').gone, false, 'a category without a budget yet is still there');
});

await test('a finished season is shown under its own names, and an order that arrived or was deleted since still counts', async () => {
  const k = (await kept()).kept;
  const requests = (await all(REQUESTS, [FIRST])).filter((r) => r.id !== R.bolts).map((r) => ({ ...r, subsystem: 'Renamed since' }));
  const e = endedSeason({ kept: k, cards: [] }, { season: FIRST, requests, purchases: await all(`select * from finance_purchases`), funds: k.funds, stages: [], budgets: {} });
  assert.ok(e.requests.some((r) => r.id === R.bolts));
  assert.ok(e.requests.every((r) => r.subsystem === 'Mechanical PS'));
  assert.equal(e.orgNames.get(P.tube), 'Chassis PS');
  assert.equal(seasonNumbers(e).table.total.spent, seasonNumbers({ season: FIRST, ...k }).table.total.spent);
});

console.log(`\n${passed} passed`);
