/**
 * Someone who left the team never blocks an approval (117): new and already waiting requests, "any of" and "all of" rules,
 * a rule with nobody left, and nothing approved without a person. The Inbox counts what each person can decide now.
 *
 *   node tests/approvalLeavers.test.mjs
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
const one = async (q, p = []) => (await db.query(q, p)).rows[0];
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0]}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('Ada Admin', ['admin']);
const ce = await person('Casey Chief', ['member', 'ce']);
const ce2 = await person('Cara Second', ['member', 'ce']);
const ce3 = await person('Cole Third', ['member', 'ce']);
const uma = await person('Uma Named', ['member']);
const mel = await person('Mel Member', ['member']);
const guest = await person('Gus Guest', ['guest']);
const treasurer = await person('Tia Treasurer', ['member', 'treasurer']);

const rule = (people, needAll = false, type = 'people') => as(admin, () => db.query(`select update_settings('workflow', $1)`,
  [{ rules: [{ name: 'Named', when: {}, then: { type, people, needAll } }] }]));
const items = JSON.stringify([{ item_name: 'Bolt', vendor: 'McMaster', quantity: 1, unit_price: 5, product_link: 'https://x.test', part_number: '1' }]);
const submit = async (title, who = mel) => {
  const number = await by(who, 'save_request', null, { title, requester: 'Mel', subsystem: 'Electrical', priority: '', needed_by: '2027-03-01', justification: 'x' }, items, 'submit');
  return one(`select * from requests where request_number = $1`, [number]);
};
const status = async (r) => (await one(`select status from requests where id = $1`, [r.id])).status;
const approve = (who, r) => by(who, 'review_request', r.id, 'approve', '');
const leave = (who) => by(admin, 'deactivate_person', who, 'graduated');
const back = (who, ...roles) => db.query(`delete from profile_roles where user_id = $1`, [who]).then(async () => { for (const x of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [who, x]); });
const mine = async (who) => Object.entries(await by(who, 'requests_waiting')).filter(([, s]) => s.mine).map(([id]) => id);
const inbox = async (who) => (await by(who, 'my_inbox')).filter((x) => x.app === 'orders' && !/to order/.test(x.title)).map((x) => x.title);
const clear = () => db.exec(`update requests set status = 'Rejected' where status = 'Submitted'`);

await test('"all of": a waiting request goes on without the person who left, once someone still here approves', async () => {
  await rule([ce, ce2], true);
  const r = await submit('Waiting');
  await approve(ce2, r).catch((e) => assert.fail(e.message));
  assert.equal(await status(r), 'Submitted');
  await back(ce2, 'member', 'ce');
  const other = await submit('Not decided yet');
  await leave(ce2);
  assert.equal(await status(r), 'Submitted', 'leaving decides nothing');
  await approve(ce, r);
  assert.equal(await status(r), 'Approved');
  await approve(ce, other);
  assert.equal(await status(other), 'Approved');
  await back(ce2, 'member', 'ce');
});

await test('"all of": everyone else had approved already: it stays Submitted, waits on them, and one more Approve finishes it', async () => {
  await rule([ce, ce2], true);
  const r = await submit('Half approved');
  await approve(ce, r);
  assert.deepEqual(await mine(ce), [], 'done their part');
  assert.deepEqual(await mine(ce2), [r.id]);
  await leave(ce2);
  assert.equal(await status(r), 'Submitted');
  assert.deepEqual(await mine(ce), [r.id]);
  assert.deepEqual(await inbox(ce), ['1 request to approve']);
  await assert.rejects(approve(ce3, r), /Only Casey Chief can review/);
  await approve(ce, r);
  assert.equal(await status(r), 'Approved');
  await back(ce2, 'member', 'ce');
});

await test('nobody named is left: any Chief Engineer decides, a member still can\'t; new requests too', async () => {
  await rule([ce, ce2], true);
  const old = await submit('Before they left');
  await back(ce, 'alumni');
  await back(ce2, 'alumni');
  const fresh = await submit('After they left');
  assert.deepEqual((await by(admin, 'requests_waiting'))[old.id], { anyone: true, people: [], left: [ce, ce2], missing: [], mine: true, can: [admin, ce3] });
  for (const r of [old, fresh]) {
    await assert.rejects(approve(mel, r), /request\.review/);
    await assert.rejects(approve(ce, r), /request\.review/, 'the person who left can\'t either');
    assert.equal(await status(r), 'Submitted');
    await approve(ce3, r);
    assert.equal(await status(r), 'Approved');
  }
  await back(ce, 'member', 'ce');
  await back(ce2, 'member', 'ce');
});

await test('"approve automatically" is the only rule that approves by itself: a people rule with nobody left waits', async () => {
  await rule([ce2], true);
  await back(ce2, 'alumni');
  assert.equal(await status(await submit('Still needs a person')), 'Submitted');
  await back(ce2, 'member', 'ce');
  await clear();
});

await test('someone who comes back counts again; a Guest named by a rule doesn\'t', async () => {
  await rule([ce, ce2, guest], true);
  const r = await submit('Back again');
  assert.deepEqual((await by(ce, 'requests_waiting'))[r.id].people, [ce, ce2]);
  await back(ce2, 'alumni');
  await back(ce2, 'member', 'ce');
  await approve(ce, r);
  assert.equal(await status(r), 'Submitted');
  assert.deepEqual((await by(ce, 'requests_waiting'))[r.id].missing, [ce2]);
  await clear();
});

await test('unchanged: an Admin alone doesn\'t complete "all of them", but decides "any one of them"; rejecting works', async () => {
  await rule([ce, ce2], true);
  const all = await submit('All of');
  await approve(admin, all);
  assert.equal(await status(all), 'Submitted');
  assert.deepEqual((await by(ce, 'requests_waiting'))[all.id].missing, [ce, ce2]);
  await by(admin, 'review_request', all.id, 'reject', 'No budget');
  assert.equal(await status(all), 'Rejected');
  await rule([ce, ce2]);
  const any = await submit('Any of');
  await approve(admin, any);
  assert.equal(await status(any), 'Approved');
});

await test('Inbox: only what each person can decide, also for someone named who isn\'t a Chief Engineer', async () => {
  await rule([uma, ce]);
  const r = await submit('Named Uma');
  assert.deepEqual(await inbox(uma), ['Named Uma']);
  const row = (await by(uma, 'my_inbox')).find((x) => x.app === 'orders');
  assert.equal(row.href, `orders/#/requests/${r.request_number}`);
  assert.deepEqual(await inbox(ce), ['1 request to approve']);
  assert.deepEqual(await inbox(ce2), [], 'someone else\'s to decide');
  assert.deepEqual(await inbox(admin), []);
  await rule([treasurer]);
  await submit('Named Tia');
  assert.deepEqual(await inbox(treasurer), ['1 request to approve'], 'can open the Queue');
  await approve(uma, r);
  assert.equal(await status(r), 'Approved');
  assert.deepEqual(await inbox(uma), []);
  await db.query(`update requests set status = 'Rejected' where id = $1`, [r.id]);
  await clear();
  await as(admin, () => db.query(`select update_settings('workflow', $1)`, [{ rules: [] }]));
  await submit('No rule');
  assert.deepEqual(await inbox(ce2), ['1 request to approve']);
  assert.deepEqual(await inbox(uma), []);
});

const setRules = (rules) => as(admin, () => db.query(`select update_settings('workflow', $1)`, [{ rules }]));
const people = (name, ids, more = {}) => ({ name, when: {}, ...more, then: { type: 'people', people: ids } });
const roles = async (who) => (await one(`select roles_of($1) as r`, [who])).r;

await test('only an Admin takes a named approver off the team: a Chief Engineer can\'t clear the way for their own request', async () => {
  await clear();
  const no = /Only an Admin can do this: Uma Named approves orders under the rule "Named"/;
  // the first rule names an ordinary member; a later one names the requester
  await setRules([people('Named', [uma]), people('Later', [ce, ce2])]);
  const r = await submit('My own', ce);
  await assert.rejects(approve(ce, r), /Only Uma Named can review/);
  await assert.rejects(by(ce, 'deactivate_person', uma, 'x'), no);
  await assert.rejects(by(ce, 'graduate_person', uma, 'x'), no);
  await assert.rejects(by(ce, 'remove_person', uma, 'x'), /Only an Admin can delete an account/);
  await assert.rejects(by(ce, 'set_user_roles', uma, ['alumni']), /use Deactivate/);
  await assert.rejects(by(treasurer, 'deactivate_person', uma, 'x'), /does not allow|Only an Admin/);
  // taking every role away leaves a Member, who still counts
  await by(ce, 'set_user_roles', uma, []);
  assert.deepEqual(await roles(uma), ['member']);
  await assert.rejects(approve(ce, r), /Only Uma Named can review/);
  await by(ce, 'set_request_owner', r.id, mel);
  await assert.rejects(approve(ce, r), /Only Uma Named can review/);
  assert.equal(await status(r), 'Submitted');
  assert.deepEqual(await by(ce, 'approver_leaving_problems'), { [uma]: 'Only an Admin can do this: Uma Named approves orders under the rule "Named".',
    [ce]: 'Only an Admin can do this: Casey Chief approves orders under the rule "Later".', [ce2]: 'Only an Admin can do this: Cara Second approves orders under the rule "Later".' });
  assert.deepEqual([await by(admin, 'approver_leaving_problems'), await by(mel, 'approver_leaving_problems')], [{}, {}]);
});

await test('also while a waiting request names them, after the rule is gone; not for a rule that\'s off, or once it\'s decided', async () => {
  await setRules([people('Named', [uma], { disabled: true })]);
  const [{ request_number: number }] = (await db.query(`select request_number from requests where status = 'Submitted'`)).rows;
  await assert.rejects(by(ce, 'deactivate_person', uma, 'x'), new RegExp(`Uma Named is named to approve ${number}, which is still waiting`));
  await clear();
  await by(ce, 'deactivate_person', uma, 'x');
  assert.deepEqual(await roles(uma), ['alumni']);
  await by(ce, 'reactivate_person', uma, []);
});

await test('an Admin can, and the request goes on; people no rule names are as before', async () => {
  await rule([uma]);
  const r = await submit('Admin decides');
  await by(ce, 'deactivate_person', mel, 'left');
  await by(ce, 'reactivate_person', mel, []);
  await by(admin, 'deactivate_person', uma, 'left');
  await approve(ce2, r);
  assert.equal(await status(r), 'Approved');
  await back(uma, 'member');
});

await test('new season: nobody else\'s answer takes a named approver off the team, also when an Admin starts it', async () => {
  const { s: season } = await one(`select season_planned() s`);
  const plan = async (who) => Object.fromEntries((await by(who, 'season_plan')).people.map((p) => [p.id, p]));
  const row = (who, answer, from) => db.query(`insert into season_answers (season, user_id, answer, by_name, by_user) values ($1, $2, $3, 'x', $4)
    on conflict (season, user_id) do update set answer = excluded.answer, by_user = excluded.by_user`, [season, who, answer, from]);
  /** Everything put back afterwards. */
  const trial = async (fn) => { await db.exec('begin'); try { await fn(); } finally { await db.exec('rollback'); } };
  const start = (who) => by(who, 'start_planned_season', season);
  await clear();
  await rule([uma]);
  const r = await submit('Own request', ce);
  for (const who of [ce, treasurer]) for (const a of ['graduating', 'leaving'])
    await assert.rejects(by(who, 'answer_season', a, uma), /Only an Admin can do this: Uma Named approves orders under the rule "Named"/);
  await by(ce, 'answer_season', 'back', uma);
  await by(ce, 'answer_season', 'leaving', mel);   // nobody a rule names: as before

  // the answer was there first, and then a rule (or a waiting request) named them
  await setRules([]);
  await clear();
  await by(ce, 'answer_season', 'leaving', uma);
  assert.equal((await plan(admin))[uma].leave_problem, '');
  await rule([uma]);
  const own = await submit('Own again', ce);
  for (const who of [admin, ce]) assert.match((await plan(who))[uma].leave_problem, /^Uma Named approves orders under the rule "Named"\. They, or an Admin, have to answer again/);
  for (const who of [admin, ce]) await trial(async () => {
    const { failed } = await start(who);
    assert.match(failed.join('\n'), /Uma Named \(leaving\): Uma Named approves orders under the rule "Named"/);
    assert.match((await by(who, 'finish_season_people')).join('\n'), /Uma Named \(leaving\)/);
    assert.deepEqual([await roles(uma), await roles(mel)], [['member'], ['alumni']]);
    assert.deepEqual((await by(ce, 'requests_waiting'))[own.id].people, [uma], 'still theirs to decide');
  });
  await trial(async () => {   // the rule is gone, the waiting request still names them
    await setRules([]);
    assert.match((await plan(admin))[uma].leave_problem, new RegExp(`is named to approve ${own.request_number}`));
    assert.match((await start(admin)).failed.join('\n'), /is named to approve/);
  });

  // their own answer, or an Admin's: an Admin carries it out, a Chief Engineer can't
  for (const from of [uma, admin]) {
    await row(uma, 'leaving', from);
    assert.equal((await plan(admin))[uma].leave_problem, '');
    assert.match((await plan(ce))[uma].leave_problem, /^Only an Admin can do this: Uma Named approves/);
    await trial(async () => {
      assert.match((await start(ce)).failed.join('\n'), /Uma Named \(leaving\): Only an Admin can do this/);
      assert.deepEqual(await roles(uma), ['member']);
      assert.deepEqual(await by(admin, 'finish_season_people'), []);
      assert.deepEqual(await roles(uma), ['alumni']);
    });
    await trial(async () => {
      assert.deepEqual((await start(admin)).failed, []);
      assert.deepEqual(await roles(uma), ['alumni']);
    });
  }
  await row(uma, 'leaving', null);   // it isn't known who said so
  assert.match((await plan(admin))[uma].leave_problem, /have to answer again/);
  await by(admin, 'answer_season', 'leaving', uma);   // an Admin stands behind it
  assert.equal((await plan(admin))[uma].leave_problem, '');
  await db.query('delete from season_answers');
  await clear();
});

await test('leaving by yourself is never what this refuses; nor is a change made in the SQL editor', async () => {
  await rule([uma, ce]);
  await assert.rejects(by(ce, 'deactivate_person', ce, ''), /yourself|your own/);   // as before 117
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uma]);   // any later way to leave, as the person
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'alumni')`, [uma]);
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  assert.deepEqual(await roles(uma), ['alumni']);
  await back(uma, 'member');
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'alumni')`, [uma]);
  await back(uma, 'member');
});

await test('there is always someone: one Admin and no Chief Engineer, their own request; also if no role may approve', async () => {
  await rule([uma]);
  const r = await submit('Small team', admin);
  await back(uma, 'alumni');
  for (const x of [ce, ce2, ce3]) await back(x, 'member');
  assert.deepEqual((await by(mel, 'requests_waiting'))[r.id].can, [admin]);
  assert.deepEqual(await inbox(admin), ['1 request to approve']);
  await approve(admin, r);
  assert.equal(await status(r), 'Approved');
  const kept = (await db.query(`delete from role_permissions where permission = 'request.review' returning role`)).rows;
  await rule([], false, 'any');
  const none = await submit('No role may approve');
  assert.deepEqual((await by(mel, 'requests_waiting'))[none.id].can, [admin]);
  assert.deepEqual(await mine(admin), [none.id]);
  await assert.rejects(approve(ce, none), /request\.review/);
  await approve(admin, none);
  assert.equal(await status(none), 'Approved');
  for (const { role } of kept) await db.query(`insert into role_permissions (role, permission) values ($1, 'request.review')`, [role]);
  for (const x of [ce, ce2, ce3]) await back(x, 'member', 'ce');
  await back(uma, 'member');
});

await test('messages: nobody who left is asked to approve', async () => {
  await rule([ce, ce2]);
  await back(ce2, 'alumni');
  const { a } = await one(`select plan_approvers(jsonb_build_object('type', 'people', 'people', jsonb_build_array($1::text, $2::text))) a`, [ce, ce2]);
  assert.deepEqual(a, [ce]);
  const none = await one(`select plan_approvers(jsonb_build_object('type', 'people', 'people', jsonb_build_array($1::text))) a`, [ce2]);
  assert.deepEqual([...none.a].sort(), (await one(`select users_with_permission('request.review') a`)).a.sort());
  await back(ce2, 'member', 'ce');
});

await test('who may read it: members; nothing for a Guest or a former member; refused signed out; the helper isn\'t callable', async () => {
  await submit('To read');
  assert.equal(Object.keys(await by(mel, 'requests_waiting')).length > 0, true);
  assert.deepEqual(await by(guest, 'requests_waiting'), {});
  await back(ce2, 'alumni');
  assert.deepEqual(await by(ce2, 'requests_waiting'), {});
  await assert.rejects(by(null, 'requests_waiting'), /permission denied/);
  await assert.rejects(by(admin, 'approval_standing', null, {}), /permission denied/);
});

console.log(`\n${passed} passed`);
