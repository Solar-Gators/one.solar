/**
 * Someone who left the team never blocks an approval (111): new and already waiting requests, "any of" and "all of" rules,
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
  assert.deepEqual((await by(admin, 'requests_waiting'))[old.id], { rule: 'Named', needAll: true, anyone: true, people: [], left: [ce, ce2], not_by: [mel], missing: [], mine: true });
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

await test('nobody can clear the way for their own request: deactivate the named member, approve alone, bring them back', async () => {
  await clear();
  await rule([uma]);
  const r = await submit('My own', ce);
  await assert.rejects(approve(ce, r), /Only Uma Named can review/);
  await by(ce, 'deactivate_person', uma, 'x');
  await assert.rejects(approve(ce, r), /you asked for it yourself/);
  assert.deepEqual([await mine(ce), await inbox(ce)], [[], []], 'not counted as theirs to decide');
  assert.ok((await mine(ce2)).includes(r.id));
  // giving the request to somebody else first doesn't help: they are the one who submitted it
  await by(ce, 'set_request_owner', r.id, mel);
  await assert.rejects(approve(ce, r), /you asked for it yourself/);
  // nor does deactivating first and submitting after
  const after = await submit('Submitted after', ce);
  await assert.rejects(approve(ce, after), /you asked for it yourself/);
  assert.equal(await status(after), 'Submitted');
  await by(ce, 'reactivate_person', uma, []);
  await assert.rejects(approve(ce, after), /Only Uma Named can review/, 'back on the team, back in the rule');
  // an Admin's own request is no different; somebody else can approve it
  await back(uma, 'alumni');
  const own = await submit('Admin asks', admin);
  await assert.rejects(approve(admin, own), /you asked for it yourself/);
  await approve(ce2, own);
  assert.equal(await status(own), 'Approved');
  await approve(ce3, r);
  assert.equal(await status(r), 'Approved');
  await back(uma, 'member');
  await clear();
});

await test('unchanged: with no rule, or named themselves, a Chief Engineer can still approve their own request', async () => {
  await rule([ce]);
  const named = await submit('Named myself', ce);
  await approve(ce, named);
  assert.equal(await status(named), 'Approved');
  await as(admin, () => db.query(`select update_settings('workflow', $1)`, [{ rules: [] }]));
  const none = await submit('No rule, mine', ce);
  await approve(ce, none);
  assert.equal(await status(none), 'Approved');
});

await test('the first rule has nobody left: a later rule that fits and names people decides, never an automatic one', async () => {
  const set = (rules) => as(admin, () => db.query(`select update_settings('workflow', $1)`, [{ rules }]));
  const gone = { name: 'Gone', when: {}, then: { type: 'people', people: [uma] } };
  const both = { name: 'Both', when: {}, then: { type: 'people', people: [ce, ce2], needAll: true } };
  const auto = { name: 'Auto', when: {}, then: { type: 'auto' } };
  await set([gone, auto, both]);
  const waiting = await submit('Waiting already');
  assert.deepEqual((await by(ce, 'requests_waiting'))[waiting.id].people, [uma], 'the first rule, while somebody is left');
  await back(uma, 'alumni');
  const fresh = await submit('New');
  for (const r of [waiting, fresh]) {
    const now = (await by(ce, 'requests_waiting'))[r.id];
    assert.deepEqual([now.rule, now.needAll, now.people], ['Both', true, [ce, ce2]]);
    await assert.rejects(approve(ce3, r), /Only Casey Chief, Cara Second can review|Only Cara Second, Casey Chief can review/);
    await approve(ce, r);
    assert.equal(await status(r), 'Submitted', 'one of two');
    await approve(ce2, r);
    assert.equal(await status(r), 'Approved');
  }
  await set([gone, { ...both, when: { minTotal: '1000' } }, auto]);
  const alone = await submit('No later rule with people');
  assert.equal(await status(alone), 'Submitted', 'not approved by itself');
  await approve(ce3, alone);
  assert.equal(await status(alone), 'Approved');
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
