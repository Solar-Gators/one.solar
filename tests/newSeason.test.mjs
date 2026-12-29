/**
 * New season page (107): who may see and change the plan, what Start carries out, and that Undo puts all of it back.
 *
 *   node tests/newSeason.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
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
await db.query(`insert into roles (key, label) values ('subsystem_lead', 'Subsystem Lead') on conflict do nothing`);
const LEAD = (await one(`select eval_seed_key('subsystem_lead') k`)).k;
await db.query(`insert into role_permissions (role, permission) values ($1, 'projects.view') on conflict do nothing`, [LEAD]);
const admin = await person('Ada Admin', ['admin', 'member']);
const ce = await person('Casey Chief', ['member', 'ce']);
const theo = await person('Theo Treasurer', ['member', 'treasurer']);
const kira = await person('Kira Next', ['member']);
const nadia = await person('Nadia Lead', ['member', LEAD]);
const zara = await person('Zara Newlead', ['member']);
const mel = await person('Mel Member', ['member']);
const gus = await person('Gus Guest', ['guest']);
const fay = await person('Fay Former', ['alumni']);
const FIRST = (await one(`select current_season() s`)).s;
const SECOND = FIRST.split('-').map((y) => Number(y) + 1).join('-');

const div = (await one(`insert into org_divisions (name) values ('Electrical NS') returning id`)).id;
const battery = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Battery NS') returning id`, [div])).id;
await db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, true)`, [nadia, div, battery]);
let space = (await one(`select id from pm_projects where subsystem_id = $1`, [battery]))?.id;
if (!space) { await by(admin, 'pm_save_project', null, { name: 'Battery NS', key: 'BNS', subsystem_id: battery, division_id: div }); space = (await one(`select id from pm_projects where key = 'BNS'`)).id; }
await db.query(`update pm_projects set lead_id = $1 where id = $2`, [nadia, space]);
const type = (await one(`select id from pm_types where project_id = $1 and not is_milestone order by level desc limit 1`, [space])).id;
const status = async (c) => (await one(`select id from pm_statuses where project_id = $1 and category = $2 limit 1`, [space, c])).id;
let seq = 500;
const item = async (title, owner, start, due, cat = 'todo') => (await one(`insert into pm_items (project_id, type_id, title, status_id, category, owner_id, start_date, due_date, seq, key)
  values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`, [space, type, title, await status(cat), cat, owner, start, due, ++seq, `BNS-${seq}`])).id;
const late = await item('Late', nadia, '2025-01-01', '2025-02-01');
const future = await item('Future', nadia, '2025-01-01', '2099-02-01');
const finished = await item('Finished', nadia, '2025-01-01', '2025-02-01', 'done');
const request = async (no, st, who = mel) => {
  const id = (await one(`insert into requests (request_number, title, status, season, requester, created_by, subsystem) values ($1, $1, $2, $3, 'Mel', $4, 'Electrical') returning id`, [no, st, FIRST, who])).id;
  await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price) values ($1, 0, 'thing', 1, 10)`, [id]);
  return id;
};
const R = { a: await request('NS-1', 'Approved'), b: await request('NS-2', 'Approved'), c: await request('NS-3', 'Approved'), d: await request('NS-4', 'Draft'),
  e: await request('NS-5', 'Draft'), s: await request('NS-6', 'Submitted'), o: await request('NS-7', 'Ordered') };
await db.query(`insert into order_information (request_id, order_date) values ($1, current_date) on conflict do nothing`, [R.o]);
await db.query(`insert into request_watchers (request_id, user_id) values ($1, $2) on conflict do nothing`, [R.a, theo]);

/** Everything Undo has to bring back, as one string. */
const snapshot = async () => JSON.stringify({
  general: (await one(`select value v from app_settings where key = 'general'`)).v,
  requests: await all(`select id, request_number, season, status, former_numbers from requests order by id`),
  lines: await all(`select request_id, item_name, quantity, unit_price from request_items order by request_id, position`),
  watchers: await all(`select request_id, user_id from request_watchers order by 1, 2`),
  roles: await all(`select user_id, role from profile_roles order by 1, 2`),
  places: await all(`select user_id, subsystem_id, main, leads from person_org order by 1, 2`),
  spaces: await all(`select id, lead_id from pm_projects order by id`),
  items: await all(`select id, owner_id, start_date::text, due_date::text, archived_at is null as open from pm_items order by id`),
});
const plan = (uid) => by(uid, 'season_plan');

await test('only people who start seasons see or change the plan; signed out, guests and former members see nothing', async () => {
  for (const who of [mel, nadia, gus, fay, null]) {
    await assert.rejects(plan(who), /does not allow|permission denied/);
    await assert.rejects(by(who, 'save_season_step', SECOND, 1, {}, true), /does not allow|permission denied/);
    await assert.rejects(by(who, 'start_planned_season', SECOND), /does not allow|permission denied/);
    await assert.rejects(by(who, 'finish_season_people'), /does not allow|permission denied/);
  }
  const p = await plan(ce);
  assert.equal(p.season, SECOND);
  assert.equal(p.started, null);
  assert.deepEqual(p.requests.map((r) => r.number).sort(), ['NS-1', 'NS-2', 'NS-3', 'NS-4', 'NS-5', 'NS-6', 'NS-7']);
  assert.deepEqual(p.people.map((x) => x.name).includes('Gus Guest'), false);
});

await test('people answer for themselves; nobody else reads it but them and the people who start seasons', async () => {
  await by(mel, 'answer_season', 'back', null);
  await by(theo, 'answer_season', 'graduating', null);
  await assert.rejects(by(mel, 'answer_season', 'leaving', theo), /does not allow/);
  await assert.rejects(by(gus, 'answer_season', 'back', null), /Only people on the team/);
  await assert.rejects(by(mel, 'answer_season', 'maybe', null), /coming back, graduating or leaving/);
  await by(ce, 'answer_season', 'graduating', nadia);
  const seen = (who) => as(who, async () => (await db.query('select user_id from season_answers')).rows.length);
  assert.equal(await seen(mel), 1);
  assert.equal(await seen(ce), 3);
  assert.equal(await seen(fay), 0);
  await assert.rejects(seen(null), /permission denied/);
  for (const t of ['season_answers', 'season_plans']) await assert.rejects(as(ce, () => db.query(`update ${t} set season = 'x'`)), /permission denied/);
  await assert.rejects(as(ce, () => db.query('select * from season_applied')), /permission denied/);
});

await test('a Space\'s own lead decides about its unfinished work; another member can\'t', async () => {
  await assert.rejects(by(mel, 'decide_season_work', space, 'carry'), /Only whoever runs|can't see it|can't open/);
  assert.deepEqual((await by(nadia, 'season_questions')).spaces, []);   // not asked yet
  await by(ce, 'save_season_step', SECOND, 4, null, null);
  await by(ce, 'save_season_step', SECOND, 4, {}, null);
  assert.deepEqual((await by(nadia, 'season_questions')).spaces.map((s) => [s.name, s.open, s.late, s.choice]), [['Battery NS', 2, 1, null]]);
  await by(nadia, 'decide_season_work', space, 'carry');
  assert.equal((await plan(ce)).choices.work[space].by, 'Nadia Lead');
  assert.deepEqual((await one('select due_date::text d from pm_items where id = $1', [late])).d, '2025-02-01');   // nothing yet
});

await test('only someone who orders can choose to cancel approved requests', async () => {
  await assert.rejects(by(ce, 'save_season_step', SECOND, 2, { approved: 'cancel' }, true), /Only the Treasurer/);
  await assert.rejects(by(ce, 'save_season_step', SECOND, 2, { approved: 'leave', one: { [R.b]: 'cancel' } }, true), /Only the Treasurer/);
  await by(theo, 'save_season_step', SECOND, 2, { approved: 'move', submitted: 'move', drafts: 'move', ordered: 'ask', one: { [R.b]: 'cancel', [R.c]: 'keep', [R.e]: 'delete' } }, true);
  assert.equal((await plan(ce)).done['2'].by, 'Theo Treasurer');
});

await test('someone who starts seasons but can\'t manage people changes nobody\'s roles, and nobody gives themselves one', async () => {
  await db.query(`insert into roles (key, label) values ('season_only', 'Season helper')`);
  await db.query(`insert into role_permissions (role, permission) values ('season_only', 'seasons.manage')`);
  const sam = await person('Sam Season', ['member', 'season_only']);
  await db.exec('begin');
  await by(admin, 'save_season_step', SECOND, 3, JSON.stringify([{ role: LEAD, sub: battery, from: nadia, to: zara }]), true);
  const res = await by(sam, 'start_planned_season', SECOND);
  assert.match(res.failed.join('\n'), /Zara Newlead as Subsystem Lead: needs someone who can manage people/);
  assert.match(res.failed.join('\n'), /Theo Treasurer \(graduating\)/);
  await db.exec('rollback');
  await assert.rejects(by(sam, 'save_season_step', SECOND, 3, JSON.stringify([{ role: LEAD, sub: battery, from: nadia, to: zara }]), true), /needs someone who can manage people/);   // 115: already when it's picked
  await assert.rejects(by(ce, 'save_season_step', SECOND, 3, JSON.stringify([{ role: LEAD, sub: battery, from: nadia, to: ce }]), true), /can't change your own roles/);
  assert.deepEqual((await all(`select user_id from profile_roles where role = $1`, [LEAD])).map((r) => r.user_id), [nadia]);
  await db.query(`delete from profile_roles where user_id = $1`, [sam]);
});

await test('108: whoever has a role hands it over themselves; then a Chief Engineer\'s start is enough', async () => {
  await assert.rejects(by(mel, 'hand_over_role', 'treasurer', null, kira), /only hand over a role you have/);
  await assert.rejects(by(zara, 'hand_over_role', LEAD, battery, mel), /only hand over a role you have/);
  await assert.rejects(by(theo, 'hand_over_role', 'admin', null, kira), /only hand over a role you have/);
  await assert.rejects(by(theo, 'hand_over_role', 'treasurer', null, gus), /someone on the team/);
  for (const who of [gus, fay, null]) await assert.rejects(by(who, 'hand_over_role', 'treasurer', null, kira), /Only people on the team|permission denied/);
  await assert.rejects(as(theo, () => db.query(`insert into season_handovers (season, role, from_user, to_user) values ('x', 'treasurer', $1, $2)`, [theo, kira])), /permission denied/);
  await assert.rejects(by(theo, 'season_hand_over', SECOND, 'treasurer', null, kira), /permission denied/);
  await db.exec('begin');
  // whoever has the role decides, also after someone else picked
  await by(admin, 'save_season_step', SECOND, 3, JSON.stringify([{ role: 'treasurer', from: theo, to: mel }]), true);
  await by(theo, 'hand_over_role', 'treasurer', null, kira);
  await by(nadia, 'hand_over_role', LEAD, battery, zara);
  assert.deepEqual((await by(theo, 'my_positions')).positions.map((p) => [p.label, p.to]), [['Treasurer', kira]]);
  assert.deepEqual((await by(nadia, 'my_positions')).positions.map((p) => [p.label, p.to]), [['Battery NS lead', zara]]);
  assert.equal((await plan(ce)).handed.length, 2);
  const was = await snapshot();
  const { failed } = await by(ce, 'start_planned_season', SECOND);
  assert.ok(!failed.some((x) => / as /.test(x)), failed.join('\n'));
  const roles = async (u) => (await one('select roles_of($1) r', [u])).r;
  assert.deepEqual(await roles(kira), ['member', 'treasurer']);
  assert.ok(!(await roles(theo)).includes('treasurer'));   // handed over, not copied
  assert.ok((await roles(zara)).includes(LEAD));
  assert.match(await by(ce, 'season_undo_problem'), /roles you can't change yourself \(Kira Next, Theo Treasurer\)/);   // 115
  await by(admin, 'undo_new_season');
  assert.equal(await snapshot(), was);
  await db.exec('rollback');
});

await test('108: a hand-over counts only while they still have the role, and only for the person they picked', async () => {
  await db.exec('begin');
  await by(theo, 'hand_over_role', 'treasurer', null, kira);
  await by(admin, 'save_season_step', SECOND, 3, JSON.stringify([{ role: 'treasurer', from: theo, to: mel }]), true);
  assert.match((await by(ce, 'start_planned_season', SECOND)).failed.join('\n'), /Mel Member as Treasurer: Only an Admin/);
  await db.exec('rollback');
  await db.exec('begin');
  await by(theo, 'hand_over_role', 'treasurer', null, kira);
  await db.query(`delete from profile_roles where user_id = $1 and role = 'treasurer'`, [theo]);
  assert.match((await by(ce, 'start_planned_season', SECOND)).failed.join('\n'), /Kira Next as Treasurer: Only an Admin/);
  await db.exec('rollback');
  await db.exec('begin');   // step 3 saved by the Treasurer, then taken back
  await by(theo, 'save_season_step', SECOND, 3, JSON.stringify([{ role: 'treasurer', from: theo, to: kira }]), true);
  assert.equal((await plan(ce)).handed.length, 1);
  await by(theo, 'hand_over_role', 'treasurer', null, null);
  assert.deepEqual([(await plan(ce)).handed, (await plan(ce)).choices.leads], [[], []]);
  await db.exec('rollback');
});

const rolesNow = async (u) => (await one('select roles_of($1) r', [u])).r;

await test('109: any time of the year, whoever has a role gives it away at once and keeps no copy', async () => {
  const now = (who, ...a) => by(who, 'hand_over_role_now', ...a);
  // a refused call ends the transaction, so the refusals come first, outside one
  await assert.rejects(now(mel, 'treasurer', null, kira), /only hand over a role you have/);
  await assert.rejects(now(ce, 'treasurer', null, kira), /only hand over a role you have/);
  await assert.rejects(now(theo, 'admin', null, theo), /only hand over a role you have/);
  await assert.rejects(now(theo, 'member', null, kira), /only hand over a role you have/);
  await assert.rejects(now(zara, LEAD, battery, mel), /only hand over a role you have/);
  await assert.rejects(now(nadia, LEAD, null, mel), /only hand over a subsystem you lead/);
  for (const to of [gus, fay, theo, null]) await assert.rejects(now(theo, 'treasurer', null, to), /someone else on the team/);
  for (const who of [gus, fay, null]) await assert.rejects(now(who, 'treasurer', null, kira), /Only people on the team|permission denied/);
  await assert.rejects(by(nadia, 'leave_led_subsystem', theo, battery), /permission denied/);
  await assert.rejects(by(ce, 'undo_new_season_107'), /permission denied/);
  await db.exec('begin');
  await by(theo, 'hand_over_role', 'treasurer', null, mel);   // the pick for next season is out of date afterwards
  await now(theo, 'treasurer', null, kira);
  assert.deepEqual(await rolesNow(kira), ['member', 'treasurer']);
  assert.ok(!(await rolesNow(theo)).includes('treasurer') && (await rolesNow(theo)).includes('member'));
  assert.deepEqual([(await plan(ce)).handed, (await plan(ce)).choices.leads], [[], []]);
  const log = await all(`select target_id, via, note from role_changes order by id desc limit 2`);
  assert.deepEqual(log.map((r) => r.via), ['hand over', 'hand over']);
  assert.match(log[0].note, /^Handed over by /);
  await now(kira, 'treasurer', null, theo);   // and back
  assert.ok((await rolesNow(theo)).includes('treasurer'));
  await db.exec('rollback');
});

await test('109: a lead of two subsystems hands over one and keeps the other, now and when the season starts; Undo puts it back', async () => {
  await db.exec('begin');
  const other = (await one(`insert into org_subsystems (division_id, name) select division_id, 'Second one' from org_subsystems where id = $1 returning id`, [battery])).id;
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, leads) select $1, division_id, id, true from org_subsystems where id = $2`, [nadia, other]);
  await db.query('delete from season_answers where user_id = $1', [nadia]);   // not graduating in this one
  await db.exec('savepoint two');
  const subs = async (u) => (await all(`select subsystem_id s from person_org where user_id = $1`, [u])).map((r) => r.s);
  const check = async () => {
    assert.deepEqual(await subs(nadia), [other]);
    assert.equal((await one(`select main from person_org where user_id = $1`, [nadia])).main, true);
    assert.ok((await rolesNow(nadia)).includes(LEAD) && (await rolesNow(zara)).includes(LEAD));
    assert.ok((await subs(zara)).includes(battery));
  };
  await by(nadia, 'hand_over_role_now', LEAD, battery, zara);
  await check();
  await by(nadia, 'hand_over_role_now', LEAD, other, zara);   // the last one: now the role goes
  assert.ok(!(await rolesNow(nadia)).includes(LEAD));
  await db.exec('rollback to savepoint two');
  await by(nadia, 'hand_over_role', LEAD, battery, zara);
  const was = await snapshot();
  await by(ce, 'start_planned_season', SECOND);
  await check();
  await by(ce, 'undo_new_season');
  assert.equal(await snapshot(), was);
  await db.exec('rollback');
});

await test('109: after the season started, "finish" does not give a role back to someone who handed it on', async () => {
  await db.exec('begin');
  await by(theo, 'hand_over_role', 'treasurer', null, kira);
  await by(ce, 'start_planned_season', SECOND);
  await by(kira, 'hand_over_role_now', 'treasurer', null, mel);
  await by(admin, 'finish_season_people');
  assert.ok(!(await rolesNow(kira)).includes('treasurer') && (await rolesNow(mel)).includes('treasurer'));
  await db.exec('rollback');
});

const news = async (who) => (await by(who, 'my_updates')).items.filter((x) => x.kind === 'role').map((x) => [x.title, x.note.split('. ')[0], x.unread]);

await test('110: the successor is told in Updates who gave them the role; nobody else is, and handing it on unread clears it', async () => {
  await assert.rejects(by(mel, 'hand_over_role_now_109', 'treasurer', null, kira), /permission denied/);
  await db.exec('begin');
  await by(theo, 'hand_over_role_now', 'treasurer', null, kira);
  assert.deepEqual(await news(kira), [["You're now Treasurer", 'Theo Treasurer handed this over to you', true]]);
  for (const who of [theo, mel, admin]) assert.deepEqual(await news(who), []);
  await by(kira, 'hand_over_role_now', 'treasurer', null, mel);
  assert.deepEqual([(await news(kira)).length, (await news(mel)).length], [0, 1]);
  await by(mel, 'my_updates_read', null);
  assert.equal((await news(mel))[0][2], false);   // kept after reading
  await by(nadia, 'hand_over_role_now', LEAD, battery, zara);
  assert.equal((await news(zara))[0][0], "You're now Battery NS lead");
  await db.exec('rollback');
});

await test('110: the season start tells each new lead once, says who handed it over or gave it, and Undo takes it back', async () => {
  await db.exec('begin');
  await by(theo, 'hand_over_role', 'treasurer', null, kira);
  const picked = [{ role: LEAD, sub: battery, from: nadia, to: zara }, { role: 'ce', from: ce, to: ce }];
  await by(admin, 'save_season_step', SECOND, 3, JSON.stringify(picked), true);
  await by(admin, 'start_planned_season', SECOND);
  await by(admin, 'finish_season_people');   // nothing twice
  assert.deepEqual(await news(kira), [["You're now Treasurer", `Theo Treasurer handed this over to you for ${SECOND}`, true]]);
  assert.deepEqual(await news(zara), [["You're now Battery NS lead", `Ada Admin gave you this for ${SECOND}`, true]]);
  assert.deepEqual(await news(ce), []);   // kept what they had
  await by(admin, 'undo_new_season');
  assert.deepEqual([await news(kira), await news(zara)], [[], []]);
  await db.exec('rollback');
});

const leads = [{ role: 'treasurer', from: theo, to: kira }, { role: LEAD, sub: battery, from: nadia, to: zara }];
let before;
await test('a Chief Engineer starts it: orders and work are carried out; what only an Admin may do is listed, not done', async () => {
  await by(ce, 'save_season_step', SECOND, 1, { [theo]: kira, [nadia]: zara }, true);
  await assert.rejects(by(ce, 'save_season_step', SECOND, 3, JSON.stringify(leads), true), /can't pick Kira Next as Treasurer: Only an Admin/);   // 115
  await by(admin, 'save_season_step', SECOND, 3, JSON.stringify(leads), true);
  before = await snapshot();
  const res = await by(ce, 'start_planned_season', SECOND);
  assert.match(res.prefix, /^SG\d\d$/);
  const got = Object.fromEntries((await all('select id, request_number n, season s, status st from requests')).map((r) => [r.id, r]));
  assert.deepEqual([got[R.a].s, got[R.a].st, got[R.a].n], [SECOND, 'Approved', `${res.prefix}-001`]);
  assert.equal(got[R.b].st, 'Cancelled');
  assert.deepEqual([got[R.c].s, got[R.c].n], [FIRST, 'NS-3']);
  assert.equal(got[R.d].s, SECOND);
  assert.equal(got[R.e], undefined);
  assert.equal(got[R.s].s, SECOND);
  assert.deepEqual([got[R.o].s, got[R.o].st], [FIRST, 'Ordered']);
  const it = await one('select start_date, due_date, owner_id from pm_items where id = $1', [late]);
  assert.deepEqual([it.start_date, it.due_date], [null, null]);
  assert.equal((await one('select due_date::text d from pm_items where id = $1', [future])).d, '2099-02-01');
  assert.equal(res.failed.filter((x) => /Treasurer: Only an Admin|Theo Treasurer \(graduating\): Only an Admin/.test(x)).length, 2, res.failed.join('\n'));
  assert.deepEqual((await all(`select user_id from profile_roles where role = 'treasurer'`)).map((r) => r.user_id), [theo]);
});

await test('an Admin finishes the people: the new Treasurer and lead are in, graduates are alumni, their work moved', async () => {
  assert.deepEqual(await by(admin, 'finish_season_people'), []);
  const roles = async (u) => (await one('select roles_of($1) r', [u])).r;
  assert.deepEqual(await roles(kira), ['member', 'treasurer']);
  assert.deepEqual(await roles(theo), ['alumni']);
  assert.deepEqual(await roles(nadia), ['alumni']);
  assert.ok((await roles(zara)).includes(LEAD));
  assert.equal((await one('select lead_id l from pm_projects where id = $1', [space])).l, zara);
  assert.equal((await one('select owner_id o from pm_items where id = $1', [late])).o, zara);
  assert.equal((await one('select owner_id o from pm_items where id = $1', [finished])).o, nadia);   // done work keeps its name
  assert.deepEqual(await by(admin, 'finish_season_people'), []);   // again: nothing left, nothing changes
});

await test('after the start: the new Treasurer is asked to set up the money, and the requester whether it arrived', async () => {
  const kinds = async (u) => (await by(u, 'my_inbox')).map((x) => x.kind);
  assert.ok((await kinds(kira)).includes('season_money'));
  assert.ok(!(await kinds(ce)).includes('season_money'));
  assert.ok((await kinds(mel)).includes('season_orders'));
  assert.deepEqual((await by(mel, 'season_questions')).orders.map((o) => o.number), ['NS-7']);
  await by(kira, 'save_season_step', SECOND, 6, { budgets: 'copy' }, true);
  assert.ok(!(await kinds(kira)).includes('season_money'));
});

await test('the welcome: the subsystem, its lead and open work; nothing for guests and former members', async () => {
  const w = await by(zara, 'season_welcome');
  assert.deepEqual([w.season, w.places.map((p) => p.name), w.open], [SECOND, ['Battery NS'], 2]);
  assert.equal(await by(gus, 'season_welcome'), null);
  assert.equal(await by(fay, 'season_welcome'), null);
});

await test('a cleared-out draft is in Recently deleted for whoever made it, not for others', async () => {
  const labels = async (u) => (await by(u, 'os_recently_deleted')).filter((x) => x.what === 'Request').map((x) => x.label);
  assert.deepEqual(await labels(mel), ['NS-5 · NS-5']);
  assert.deepEqual(await labels(zara), []);
  const id = (await one(`select id from deleted_records where kind = 'request'`)).id;
  await assert.rejects(by(zara, 'restore_deleted_record', id), /Only the person whose request/);
  assert.equal((await one(`select count(*)::int c from season_changes where undone_at is null`)).c, 1);
});

await test('Undo puts every one of those back exactly', async () => {
  assert.match(await by(ce, 'season_undo_problem'), /Ask an Admin to undo it/);   // 115: it takes the Treasurer role back
  await assert.rejects(by(ce, 'undo_new_season'), /roles you can't change yourself/);
  assert.equal(await by(admin, 'season_undo_problem'), '');
  assert.equal(await by(admin, 'undo_new_season'), FIRST);
  assert.equal(await snapshot(), before);
  assert.equal((await plan(ce)).done['6'], undefined);   // the money is asked about again next time
  assert.equal((await plan(ce)).choices.orders.approved, 'move');   // the plan is kept, to start again
});

await test('starting again: once something moved is changed or something new is submitted, Undo says why it can\'t', async () => {
  await by(admin, 'start_planned_season', SECOND);
  const moved = await one('select id, request_number n from requests where id = $1', [R.s]);
  await by(ce, 'review_request', moved.id, 'approve', '');
  await assert.rejects(by(ce, 'undo_new_season'), /1 request was already submitted/);
});

await test('after the start a lead\'s decision happens right away, once', async () => {
  const extra = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Motor NS') returning id`, [div])).id;
  const id = (await one(`select id from pm_projects where subsystem_id = $1`, [extra]))?.id;
  if (!id) return;   // Spaces aren't made with the subsystem on this set-up
  const t = (await one(`select id from pm_types where project_id = $1 and not is_milestone order by level desc limit 1`, [id])).id;
  const s = (await one(`select id from pm_statuses where project_id = $1 and category = 'todo' limit 1`, [id])).id;
  const i = (await one(`insert into pm_items (project_id, type_id, title, status_id, category, seq, key) values ($1, $2, 'Old', $3, 'todo', 900, 'MNS-900') returning id`, [id, t, s])).id;
  await by(admin, 'decide_season_work', id, 'archive');
  assert.notEqual((await one('select archived_at a from pm_items where id = $1', [i])).a, null);
  await assert.rejects(by(admin, 'decide_season_work', id, 'carry'), /already done/);
});

console.log(`${passed} passed`);
