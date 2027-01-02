/**
 * "Accept" finishes work in review and accepts it in one press (pm_accept_done), and Undo takes both back (pm_undo_move). Nobody may
 * do more with it than with pm_transition and pm_accept one after the other. Every call is its own transaction here, as it is live:
 * Undo knows an acceptance made in the same press by its moment.
 *
 *   node tests/acceptDone.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').slice(0, 14).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function by(uid, fn, ...args) {
  await db.exec('begin');
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || '']);
    await db.exec(uid ? 'set local role authenticated' : 'set local role anon');
    const r = (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r;
    await db.exec('commit');
    return r;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}
const refused = (why, promise) => assert.rejects(promise, why);
let n = 0;
async function person(name, role = 'member') {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.toLowerCase()}${n}@ufl.edu`, { full_name: `${name} Tester` }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, role]);
  return id;
}
const ada = await person('Ada', 'admin');
const lea = await person('Lea');        // leads the Space
const lou = await person('Lou');        // may approve there too
const mel = await person('Mel');        // does the work
const sam = await person('Sam');        // works there, and watches
const sue = await person('Sue', 'subsystem_lead');
const cee = await person('Cee', 'ce');
const tre = await person('Tre', 'treasurer');
const gus = await person('Gus', 'guest');
const alu = await person('Alu', 'alumni').catch(() => null);

const S = (await by(ada, 'pm_save_project', null, { key: 'EXA', name: 'Example Space', lead_id: lea })).id;
const roles = await all(`select id, caps from pm_roles where project_id = $1 order by sort`, [S]);
const worker = roles.find((r) => r.caps.includes('transition') && !r.caps.includes('approve')).id, leads = roles.find((r) => r.caps.includes('approve')).id;
for (const [who, role] of [[mel, worker], [sam, worker], [lou, leads]]) await db.query(`insert into pm_members (project_id, user_id, role_id) values ($1, $2, $3)`, [S, who, role]);
const type = await one(`select id, workflow_id from pm_types where project_id = $1 and name = 'Task'`, [S]);
const statusId = async (name) => (await one(`select id from pm_statuses where workflow_id = $1 and name = $2`, [type.workflow_id, name])).id;
const [todo, doing, review, done] = [await statusId('To Do'), await statusId('In Progress'), await statusId('In Review'), await statusId('Done')];
const moveTo = async (to, from = review) => (await one(`select id from pm_transitions where workflow_id = $1 and to_status = $2 and (from_status = $3 or from_status is null) order by from_status nulls last limit 1`, [type.workflow_id, to, from])).id;
const finish = await moveTo(done);

const row = (id) => one(`select i.*, s.name as step from pm_items i join pm_statuses s on s.id = i.status_id where i.id = $1`, [id]);
const kinds = async (id) => (await all(`select kind, summary from pm_events where item_id = $1 order by id`, [id]));
const told = async (uid, id) => (await all(`select kind, title, read_at from pm_notifications where user_id = $1 and item_id = $2 order by id`, [uid, id]));
const clear = () => db.exec('delete from pm_notifications; delete from notification_outbox');
/** An item in review, Mel's unless said otherwise, with nothing told yet. */
async function inReview(extra = {}) {
  const id = (await by(lea, 'pm_create_item', randomUUID(), { project_id: S, type_id: type.id, title: 'Vent path drawing', owner_id: mel, ...extra })).id;
  await by(lea, 'pm_transition', id, await moveTo(doing, todo), {});
  await by(lea, 'pm_transition', id, await moveTo(review, doing), {});
  await db.query('update pm_items set progress = 60 where id = $1', [id]);
  await clear();
  return id;
}
const accept = (uid, id, p = {}) => by(uid, 'pm_accept_done', id, finish, p);

await test('one press finishes and accepts; the history has both, the owner one message, who watches hears it is done', async () => {
  const id = await inReview();
  await by(sam, 'pm_watch', id, true);
  const r = await accept(lea, id, { version: (await row(id)).version });
  assert.deepEqual([r.category, !!r.accepted_at, r.accepted_by], ['done', true, lea]);
  const now = await row(id);
  assert.deepEqual([now.step, now.progress, now.accepted_by, !!now.completed_at], ['Done', 100, lea, true]);
  assert.deepEqual((await kinds(id)).slice(-2).map((e) => e.summary), ['"In Review" → "Done"', 'Reviewed and accepted']);
  assert.deepEqual((await told(mel, id)).map((m) => m.title), ['Accepted: Vent path drawing']);
  assert.deepEqual((await told(sam, id)).map((m) => m.title), ['"Done": Vent path drawing']);
});

await test('Undo takes both back, with what it told people and did not get read', async () => {
  const id = await inReview();
  await by(sam, 'pm_watch', id, true);
  await accept(lea, id);
  await by(lea, 'pm_undo_move', id);
  const now = await row(id);
  assert.deepEqual([now.step, now.category, now.progress, now.accepted_at, now.accepted_by, now.completed_at], ['In Review', 'doing', 60, null, null, null]);
  assert.deepEqual((await kinds(id)).slice(-2).map((e) => e.summary), ['Acceptance withdrawn', 'Undid it: back to "In Review"']);
  assert.deepEqual([await told(mel, id), await told(sam, id)], [[], []]);
  await refused(/can't be undone/, by(lea, 'pm_undo_move', id));
  await accept(lea, id);   // and it can be accepted again
  assert.ok((await row(id)).accepted_at);
});

await test('already read: the owner is told it was taken back', async () => {
  const id = await inReview();
  await accept(lea, id);
  await db.query('update pm_notifications set read_at = now() where user_id = $1 and item_id = $2', [mel, id]);
  await by(lea, 'pm_undo_move', id);
  assert.deepEqual((await told(mel, id)).map((m) => m.title), ['Accepted: Vent path drawing', 'Acceptance withdrawn: Vent path drawing']);
});

await test('email, Teams and push: one each, not sent after an Undo, and who got it hears that it was taken back', async () => {
  const on = { email: true, teams: true, push: true };
  await db.query(`insert into app_settings (key, value) values ('notifications', $1) on conflict (key) do update set value = excluded.value`, [{ enabled: true, approvalDelayMinutes: 0, push: { on: true }, events: { project_update: on } }]);
  await db.query(`update profiles set notify_email = true, notify_teams = true, notify_push = true where id = $1`, [mel]);
  await by(mel, 'push_add_device', 'https://fcm.googleapis.com/fcm/send/mel', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', 'Edge on Windows');
  await db.query(`insert into pm_prefs (user_id, notify) values ($1, '{"status": {"email": true}}') on conflict (user_id) do update set notify = excluded.notify`, [mel]);   // wants every status too
  const out = async (id) => (await all(`select channel, status, payload ->> 'kind' as kind, payload ->> 'what' as what from notification_outbox where recipient_id = $1 and payload ->> 'item_id' = $2 order by id`, [mel, id]));
  const id = await inReview();
  await accept(lea, id);
  assert.deepEqual((await out(id)).map((m) => `${m.channel} ${m.kind} ${m.status}`).sort(), ['email review pending', 'push review pending', 'teams review pending']);
  await by(lea, 'pm_undo_move', id);
  assert.deepEqual([...new Set((await out(id)).map((m) => m.status))], ['cancelled']);
  assert.deepEqual(await told(mel, id), []);
  // sent already, on any one of them
  for (const channel of ['email', 'teams', 'push']) {
    const sent = await inReview();
    await accept(lea, sent);
    await db.query(`update notification_outbox set status = 'sent', sent_at = now() where payload ->> 'item_id' = $1 and channel = $2`, [sent, channel]);
    await by(lea, 'pm_undo_move', sent);
    assert.deepEqual((await told(mel, sent)).map((m) => m.title), ['Acceptance withdrawn: Vent path drawing'], channel);
    const after = (await out(sent)).filter((m) => m.status === 'pending');
    assert.equal(after.length, 3, channel);
    assert.ok(after.every((m) => /Acceptance withdrawn/.test(m.what)), channel);
  }
  // finished in the ordinary way, the status still says so
  const plain = await inReview();
  await by(lea, 'pm_transition', plain, finish, {});
  assert.ok((await out(plain)).every((m) => m.kind === 'status') && (await out(plain)).length === 3);
  await db.exec(`delete from app_settings where key = 'notifications'; delete from pm_prefs; delete from notification_outbox`);
});

await test('who wants no message about reviews keeps the one that it is done', async () => {
  await db.query(`insert into pm_prefs (user_id, notify) values ($1, '{"review": {"inapp": false}}') on conflict (user_id) do update set notify = excluded.notify`, [mel]);
  const id = await inReview();
  await accept(lea, id);
  assert.deepEqual((await told(mel, id)).map((m) => m.kind), ['status']);
  await db.exec('delete from pm_prefs');
});

await test('an acceptance of its own stays: after the move, and from before it', async () => {
  const after = await inReview();
  await by(lea, 'pm_quick_move', after, 'done', {});
  await by(lou, 'pm_accept', after, true);
  await by(lea, 'pm_undo_move', after);
  assert.deepEqual([(await row(after)).step, (await row(after)).accepted_by], ['In Review', lou]);
  // the same person, accepted again by itself: that is another acceptance
  const again = await inReview();
  await accept(lea, again);
  await by(lea, 'pm_accept', again, false);
  await by(lea, 'pm_accept', again, true);
  await by(lea, 'pm_undo_move', again);
  assert.equal((await row(again)).accepted_by, lea);
  // accepted by Lou before; Lea's press finishes it and Lou's acceptance is the one that counts
  await clear();
  const r = await accept(lea, after);
  assert.deepEqual([r.category, r.accepted_by], ['done', lou]);
  await by(lea, 'pm_undo_move', after);
  assert.deepEqual([(await row(after)).step, (await row(after)).accepted_by], ['In Review', lou]);
});

await test('somebody else changed it in between: other fields stay changed, another step or no acceptance any more is respected', async () => {
  const named = await inReview();
  await accept(lea, named);
  await by(lou, 'pm_update_item', named, (await row(named)).version, { title: 'Vent path, second try' });
  await by(lea, 'pm_undo_move', named);
  assert.deepEqual([(await row(named)).title, (await row(named)).step, (await row(named)).accepted_at], ['Vent path, second try', 'In Review', null]);
  const moved = await inReview();
  await accept(lea, moved);
  await by(lou, 'pm_transition', moved, await moveTo(doing, done), {});
  await refused(/has changed since/, by(lea, 'pm_undo_move', moved));
  assert.equal((await row(moved)).step, 'In Progress');
  const taken = await inReview();
  await accept(lea, taken);
  await by(lou, 'pm_accept', taken, false);
  const lines = (await kinds(taken)).length;
  await by(lea, 'pm_undo_move', taken);
  assert.deepEqual([(await row(taken)).step, (await row(taken)).accepted_at, (await kinds(taken)).length], ['In Review', null, lines + 1], 'it isn\'t withdrawn twice');
  const other = await inReview();
  await accept(lea, other);
  await refused(/can't be undone/, by(lou, 'pm_undo_move', other));
});

await test('two leads at once: the first one counts, the second changes and tells nothing', async () => {
  const id = await inReview();
  const { version } = await row(id);
  await accept(lea, id, { version });
  const before = [await row(id), await kinds(id), await told(mel, id)];
  const r = await accept(lou, id, { version });
  assert.equal(r.accepted_by, lea);
  assert.deepEqual([await row(id), await kinds(id), await told(mel, id)], before);
  await by(lea, 'pm_undo_move', id);   // and the first one can still undo it
  assert.equal((await row(id)).step, 'In Review');
  // changed by somebody while it was open: nothing happens
  await by(lou, 'pm_update_item', id, (await row(id)).version, { title: 'Another title' });
  await refused(/changed by someone else/, accept(lea, id, { version }));
  assert.equal((await row(id)).step, 'In Review');
  // finished by somebody else in the meantime: what is left is to accept it
  await by(mel, 'pm_transition', id, finish, {});
  assert.equal((await accept(lea, id, { version })).accepted_by, lea);
});

await test('a page from before this: finishing and accepting one after the other', async () => {
  const id = await inReview();
  await by(lea, 'pm_transition', id, finish, { version: (await row(id)).version });
  assert.equal((await row(id)).accepted_at, null);
  await by(lea, 'pm_accept', id, true);
  assert.deepEqual((await kinds(id)).slice(-2).map((e) => e.summary), ['"In Review" → "Done"', 'Reviewed and accepted']);
  await refused(/can't be undone/, by(lea, 'pm_undo_move', id));
});

await test('only who may approve there: every role', async () => {
  const id = await inReview();
  for (const [name, who] of Object.entries({ mel, sam, sue, tre, gus, alu, nobody: null })) {
    if (who === null && name === 'alu') continue;
    const may = async (fn, ...args) => by(who, fn, ...args).then(() => true, () => false);
    assert.equal(await may('pm_accept_done', id, finish, {}), false, name);
    assert.equal((await row(id)).step, 'In Review', name);
  }
  // Chief Engineer, Admin, and both who run it: exactly who may accept what is done
  for (const who of [cee, ada, lou, lea]) {
    const plain = await inReview();
    await by(lea, 'pm_transition', plain, finish, {});
    const old = await by(who, 'pm_accept', plain, true).then(() => true, () => false);
    const now = await accept(who, await inReview()).then(() => true, () => false);
    assert.equal(now, old, String(who));
  }
});

await test('Undo needs the right to approve, also when it was lost since', async () => {
  const id = await inReview();
  await accept(lou, id);
  await db.query('update pm_members set role_id = $1 where user_id = $2', [worker, lou]);
  await refused(/Only whoever runs this Space/, by(lou, 'pm_undo_move', id));
  assert.ok((await row(id)).accepted_at);
  await db.query('update pm_members set role_id = $1 where user_id = $2', [leads, lou]);
});

await test('other workflows: an approval by somebody else, a comment, fields and roles are asked as ever', async () => {
  const set = (what) => db.exec(`update pm_transitions set ${what} where workflow_id = '${type.workflow_id}' and to_status = '${done}'`);
  await set('require_approval = true, no_self_approval = true');
  const own = await inReview({ owner_id: lea });
  const r = await accept(lea, own);
  assert.equal(r.pending, true);
  assert.deepEqual([(await row(own)).step, (await row(own)).accepted_at], ['In Review', null], 'nothing is accepted while it waits');
  await refused(/already waiting/, accept(lea, own));
  await refused(/can't be undone/, by(lea, 'pm_undo_move', own));
  const theirs = await inReview();
  assert.ok((await accept(lea, theirs)).accepted_at, 'who may approve it needs nobody else');
  await set('require_approval = false, no_self_approval = false, require_comment = true');
  const id = await inReview();
  await refused(/needs: a comment/, accept(lea, id));
  assert.ok((await accept(lea, id, { comment: 'Checked on the car.' })).accepted_at);
  await set(`require_comment = false, role_ids = array['${worker}'::uuid]`);
  const builders = await inReview();
  const as2 = async (call) => call.then(() => 'yes', (e) => e.message);
  const plain = await as2(by(lea, 'pm_transition', await inReview(), finish, {}));
  assert.equal(await as2(accept(lea, builders)), plain, 'the move\'s own roles');
  await set(`role_ids = '{}'`);
  await refused(/doesn't finish/, by(lea, 'pm_accept_done', await inReview(), await moveTo(doing, review), {}));
  await refused(/isn't part of|doesn't exist|doesn't finish/, by(lea, 'pm_accept_done', await inReview(), randomUUID(), {}));
});

await test('a rule that moves it on: it is not accepted; a rule that makes the next one of repeated work runs once', async () => {
  const rule = (actions) => by(ada, 'pm_save_automation', S, null, { name: 'After done', trigger: 'status', trigger_config: { to: done }, actions });
  const back = await rule([{ type: 'set_status', status: doing }]);
  const id = await inReview();
  const r = await accept(lea, id);
  assert.deepEqual([r.category, r.accepted_at, (await row(id)).step], ['doing', null, 'In Progress']);
  await refused(/has changed since/, by(lea, 'pm_undo_move', id));
  await by(ada, 'pm_delete_automation', back.id);
  await rule([{ type: 'create_item', type_id: type.id, title: 'Next week again' }]);
  const weekly = await inReview();
  await accept(lea, weekly);
  await accept(lou, weekly);
  assert.equal((await all(`select 1 from pm_items where title = 'Next week again'`)).length, 1);
  assert.ok((await row(weekly)).accepted_at);
  await by(lea, 'pm_undo_move', weekly);   // as after Done: what the rule made stays
  assert.equal((await all(`select 1 from pm_items where title = 'Next week again'`)).length, 1);
  await db.query('delete from pm_automations where project_id = $1', [S]);
});

await test('work with open sub-items, and what was waiting for it: as when it is only finished', async () => {
  const sub = (await one(`select id from pm_types where project_id = $1 and level = 2 order by sort limit 1`, [S])).id;
  const end = async (press) => {
    const top = await inReview(), under = (await by(lea, 'pm_create_item', randomUUID(), { project_id: S, type_id: sub, title: 'Under it', parent_id: top, owner_id: sam })).id;
    const next = (await by(lea, 'pm_create_item', randomUUID(), { project_id: S, type_id: type.id, title: 'After it', owner_id: sam })).id;
    await by(lea, 'pm_link', { from: top, to: next });
    await clear();
    const said = await press(top).then(() => 'yes', (e) => e.message.replace(/EXA-\d+/g, 'KEY'));
    return { top, next, seen: { said, top: (await row(top)).step, under: (await row(under)).step, told: (await told(sam, next)).map((m) => m.kind) } };
  };
  const old = await end((id) => by(lea, 'pm_transition', id, finish, {})), now = await end((id) => accept(lea, id));
  assert.deepEqual(now.seen, old.seen);
  assert.deepEqual([now.seen.said, now.seen.under, now.seen.told], ['yes', 'To Do', ['dependency']]);
  await by(lea, 'pm_undo_move', now.top);
  assert.equal((await told(sam, now.next)).length, 0, '"Ready to start" goes with it');
});

await test('archived, or not there: as ever', async () => {
  const id = await inReview();
  await by(lea, 'pm_archive_item', id, true);
  await refused(/archived/, accept(lea, id));
  await refused(/doesn't exist/, accept(lea, randomUUID()));
});

await test('read by whoever had it then: they hear that it was taken back, not its new owner', async () => {
  const id = await inReview();
  await accept(lea, id);
  await db.query('update pm_notifications set read_at = now() where user_id = $1 and item_id = $2', [mel, id]);
  await by(lou, 'pm_update_item', id, (await row(id)).version, { owner_id: sam });
  await by(lea, 'pm_undo_move', id);
  const back = async (who) => (await told(who, id)).filter((m) => /withdrawn/.test(m.title)).length;
  assert.deepEqual([await back(mel), await back(sam)], [1, 0]);
});

await test('"Ready to start" by email, Teams or push does not go out after an Undo, also of a move that accepted nothing', async () => {
  const on = { email: true, teams: true, push: false };
  await db.query(`insert into app_settings (key, value) values ('notifications', $1) on conflict (key) do update set value = excluded.value`, [{ enabled: true, approvalDelayMinutes: 0, events: { project_update: on } }]);
  await db.query(`update profiles set notify_email = true, notify_teams = true where id = $1`, [sam]);
  for (const press of [(id) => accept(lea, id), (id) => by(lea, 'pm_quick_move', id, 'done', {})]) {
    const top = await inReview(), next = (await by(lea, 'pm_create_item', randomUUID(), { project_id: S, type_id: type.id, title: 'After it', owner_id: sam })).id;
    await by(lea, 'pm_link', { from: top, to: next });
    await clear();
    await press(top);
    const out = async () => (await all(`select status from notification_outbox where recipient_id = $1 and payload ->> 'kind' = 'dependency' and payload ->> 'item_id' = $2`, [sam, next])).map((m) => m.status);
    assert.deepEqual(await out(), ['pending', 'pending']);
    await by(lea, 'pm_undo_move', top);
    assert.deepEqual(await out(), ['cancelled', 'cancelled']);
  }
  await db.exec(`delete from app_settings where key = 'notifications'; delete from notification_outbox`);
});

await test('a request for approval that the press settled waits again after an Undo, and can be approved', async () => {
  const set = (what) => db.exec(`update pm_transitions set ${what} where workflow_id = '${type.workflow_id}' and to_status = '${done}'`);
  await set('require_approval = true');
  const asked = (id) => all('select status, decided_at, note from pm_approvals where item_id = $1', [id]);
  const needs = async (id) => (await told(lou, id)).concat(await told(lea, id)).filter((m) => /^Needs your approval/.test(m.title)).length;
  const id = await inReview();
  assert.equal((await by(mel, 'pm_transition', id, finish, {})).pending, true);
  assert.ok(await needs(id) > 0);
  await accept(lea, id);
  assert.equal((await asked(id))[0].status, 'cancelled');
  await by(lea, 'pm_undo_move', id);
  assert.deepEqual(await asked(id), [{ status: 'pending', decided_at: null, note: '' }]);
  assert.ok(await needs(id) > 0);
  await by(lou, 'pm_decide_approval', (await one('select id from pm_approvals where item_id = $1', [id])).id, true, '');
  assert.equal((await row(id)).step, 'Done');
  // who asked may not move work there any more: the request stays off, nobody is asked to approve it, and they are told
  const lost = await inReview({ owner_id: lea });
  await by(sam, 'pm_transition', lost, finish, {});
  await accept(lou, lost);
  const viewer = (await one(`select id from pm_roles where project_id = $1 and key = 'viewer'`, [S])).id;
  await db.query('update pm_members set role_id = $1 where user_id = $2', [viewer, sam]);
  await by(lou, 'pm_undo_move', lost);
  assert.equal((await asked(lost))[0].status, 'cancelled');
  assert.equal(await needs(lost), 0);
  assert.deepEqual((await told(sam, lost)).map((m) => m.title), ['Your request no longer waits: Vent path drawing']);
  await db.query('update pm_members set role_id = $1 where user_id = $2', [worker, sam]);
  await set('require_approval = false');
});

await test('Undo is offered exactly when it works: not to whoever was second', async () => {
  const id = await inReview();
  assert.equal((await accept(lea, id)).can_undo, true);
  assert.ok(!(await accept(lou, id)).can_undo);
  await refused(/can't be undone/, by(lou, 'pm_undo_move', id));
  const plain = await inReview();
  await by(mel, 'pm_transition', plain, finish, {});
  assert.ok(!(await accept(lea, plain)).can_undo, 'finished by somebody else, only accepted');
  await refused(/can't be undone/, by(lea, 'pm_undo_move', plain));
});

console.log(`\n${passed} passed`);
