/**
 * Migration 101: counts for the filters above a List, my_inbox (waiting on you) and my_updates (what changed), and Space
 * updates (who reads them, who posts them). Run as real users against PGlite with every migration.
 *
 *   node tests/inboxUpdates.test.mjs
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
async function rejects(promise, pattern, code) {
  try {
    await promise;
  } catch (err) {
    if (pattern) assert.match(`${err.message} ${err.detail || ''}`, pattern);
    if (code) assert.equal(err.code, code);
    return err;
  }
  throw new Error(`expected an error matching ${pattern}`);
}
const call = async (fn, ...args) =>
  (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

let n = 0;
async function person(email, name, roles = ['member']) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('u-admin@ufl.edu', 'Ada Admin', ['admin']);
const mia = await person('u-mia@ufl.edu', 'Mia Member');
const sam = await person('u-sam@ufl.edu', 'Sam Ortiz');
const gone = await person('u-gone@ufl.edu', 'Gil Gone');
const out = await person('u-out@ufl.edu', 'Otto Outside');
const guest = await person('u-guest@ufl.edu', 'Gus Guest', ['guest']);

const open = await by(admin, 'pm_save_project', null, { key: 'opn', name: 'Open space' });
const hidden = await by(admin, 'pm_save_project', null, { key: 'hid', name: 'Hidden space' });
await db.query(`update pm_projects set visibility = 'private' where id = $1`, [hidden.id]);
await db.query(`update pm_projects set visibility = 'team' where id = $1`, [open.id]);
const role = async (key) => (await one(`select id from pm_roles where project_id = $1 and key = $2`, [open.id, key])).id;
for (const p of [mia, sam, gone]) await by(admin, 'pm_set_member', open.id, p, await role('contributor'));
const type = async (p) => (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [p])).id;
const item = async (project, title, set = {}) => {
  const it = await by(admin, 'pm_create_item', randomUUID(), { project_id: project.id, type_id: await type(project.id), title });
  for (const [k, v] of Object.entries(set)) await db.query(`update pm_items set ${k} = $1 where id = $2`, [v, it.id]);
  return it;
};
const day = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const OPEN = { f: 'category', op: 'ne', v: 'done' };
const FILTERS = { open: OPEN, overdue: { all: [OPEN, { f: 'overdue' }] }, blocked: { all: [OPEN, { f: 'blocked' }] }, noowner: { all: [OPEN, { f: 'unassigned' }] }, due: { all: [OPEN, { f: 'due', op: 'within', v: 7 }] } };

console.log('Counts, Inbox and Space updates (101)');

await item(open, 'Late', { due_date: day(-3), owner_id: mia });
await item(open, 'Stuck', { blocked: true, owner_id: mia });
await item(open, 'Nobody', { owner_id: null });
await item(open, 'Left behind', { owner_id: gone, due_date: day(3) });
await item(open, 'Archived', { owner_id: null, due_date: day(-3), archived_at: new Date().toISOString() });
await item(hidden, 'Secret late', { due_date: day(-3), owner_id: null });
await db.query(`delete from profile_roles where user_id = $1`, [gone]);

await test('counts match what the List finds; an owner who left counts as no owner; archived and hidden work is left out', async () => {
  const c = await by(mia, 'pm_counts', open.id, FILTERS);
  assert.deepEqual(c, { open: 4, overdue: 1, blocked: 1, noowner: 2, due: 1 });
  for (const [k, filter] of Object.entries(FILTERS)) {
    assert.equal((await by(mia, 'pm_search', { project: open.id, filter })).total, c[k], k);
  }
  assert.equal((await by(mia, 'pm_counts', null, FILTERS)).overdue, 1, 'every Space I can see');
  assert.equal((await by(admin, 'pm_counts', null, FILTERS)).overdue, 2);
  assert.equal((await by(mia, 'pm_counts', hidden.id, FILTERS)).open, 0);
  const g = (await by(mia, 'pm_rollup')).groups.filter((x) => x.project_id === open.id);
  assert.equal(g.reduce((s, x) => s + Number(x.unassigned), 0), 2, 'the Summary says the same');
  await rejects(by(guest, 'pm_counts', null, FILTERS));
});

await test('Updates say who did it and which thing it is about (167): only of records I can open, and never of a timed reminder', async () => {
  await db.query('delete from pm_notifications');
  const it = await one(`select i.id, i.key, i.title, i.due_date::text due, s.name status from pm_items i join pm_statuses s on s.id = i.status_id where i.title = 'Late'`);
  await db.query(`insert into pm_notifications (user_id, project_id, item_id, kind, title, body, actor_name) values ($1, $2, $3, 'comment', 'New comment: Late', 'Hi', 'Sam Ortiz'), ($1, $2, $3, 'due', 'Overdue: Late', '', 'one.solar')`, [mia, open.id, it.id]);
  const things = async (who) => (await by(who, 'my_updates')).items.map((x) => [x.kind, x.thing]).sort();
  const thing = { name: 'Late', id: it.key, due: it.due, status: it.status };
  assert.deepEqual(await things(mia), [['comment', { who: 'Sam Ortiz', ...thing }], ['due', thing]]);
  assert.deepEqual(await things(sam), [], 'only my own notices');
  await db.query('update pm_notifications set item_id = (select id from pm_items where project_id = $1 limit 1)', [hidden.id]);
  assert.ok((await things(mia)).every(([, t]) => !t.name && !t.id && !t.due && !t.status), 'nothing about an item I can\'t open');
  await db.query('delete from pm_notifications');
});

await test('Updates: notices and mentions together, newest first; reading marks only mine; they stay in the list', async () => {
  await db.query(`delete from pm_notifications`);
  const it = await one(`select id, key from pm_items where title = 'Late'`);
  await db.query(`insert into pm_notifications (user_id, project_id, item_id, kind, title, body, created_at) values
    ($1, $3, $4, 'comment', 'Sam commented', 'Hi', now() - interval '2 hours'), ($2, $3, $4, 'comment', 'For Sam', '', now())`, [mia, sam, open.id, it.id]);
  const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
  const req = (await one(`insert into requests (request_number, title, status, season, requester, created_by) values ('SG27-970', 'Tips', 'Submitted', $1, 'Mia', $2) returning id`, [season, mia])).id;
  await by(sam, 'os_add_comment', 'request', req, '**Please** check, @Mia Member');
  let u = await by(mia, 'my_updates');
  assert.equal(u.unread, 2);
  assert.deepEqual(u.items.map((x) => [x.app, x.title, x.note, x.href, x.unread]), [
    ['orders', 'Sam Ortiz mentioned you on SG27-970', 'Please check, @Mia Member', 'orders/#/requests/SG27-970', true],
    ['projects', 'Sam commented', 'Hi', `projects/#/projects/item/${it.key}`, true]]);
  await by(mia, 'my_updates_read', [u.items[0].id]);
  u = await by(mia, 'my_updates');
  assert.deepEqual([u.unread, u.items.map((x) => x.unread)], [1, [false, true]]);
  await by(sam, 'my_updates_read', [u.items[1].id]);
  assert.equal((await by(mia, 'my_updates')).unread, 1, 'someone else can\'t mark mine');
  await by(mia, 'my_updates_read', null);
  assert.equal((await by(mia, 'my_updates')).unread, 0);
  assert.equal((await by(sam, 'my_updates')).unread, 1, 'mark all is only mine');
  assert.ok(!(await by(mia, 'my_inbox')).some((x) => ['mention', 'notifications'].includes(x.kind)), 'not in Waiting on you');
  await db.query(`update requests set status = 'Draft' where id = $1`, [req]);
  await db.query(`update requests set created_by = $2 where id = $1`, [req, out]);
  assert.ok(!(await by(mia, 'my_updates')).items.some((x) => x.app === 'orders'), 'a record I can\'t open any more leaves no trace');
});

await test('105: many items given in one go are one line that lists them; reading it reads them all', async () => {
  await db.query(`delete from pm_notifications`);
  const ids = [];
  for (const t of ['Bracket', 'Duct', 'Mount', 'Panel']) ids.push((await item(open, t)).id);
  await by(admin, 'pm_bulk_update', ids, { owner_id: mia });
  await by(sam, 'pm_bulk_update', [ids[0]], { owner_id: sam });
  await by(sam, 'pm_bulk_update', [ids[0]], { owner_id: mia });
  let u = await by(mia, 'my_updates');
  const many = u.items.find((x) => x.list);
  assert.equal(many.title, 'Ada Admin gave you 3 items', 'the one given again has its own newer line');
  assert.deepEqual(many.list.map((x) => x.title.split(' · ')[1]), ['Duct', 'Mount', 'Panel']);
  assert.match(many.list[0].href, /^projects\/#\/projects\/item\/OPN-/);
  assert.equal(u.items.filter((x) => x.kind === 'assigned').length, 2);
  await by(mia, 'my_updates_read', [many.id]);
  u = await by(mia, 'my_updates');
  assert.equal(u.items.find((x) => x.list).unread, false);
  assert.equal((await one(`select count(*)::int n from pm_notifications where user_id = $1 and kind = 'assigned' and read_at is null`, [mia])).n, 1);
});

const shared = async (who) => (await by(who, 'my_updates')).items.filter((x) => x.app === 'evals');
await test('105: an eval shared with me is an update, only for me, and goes away if it\'s taken back', async () => {
  const [{ id }] = (await db.query(`insert into evals (kind, status, rubric, evaluator_id, subject_id, member_name, semester) values ('ce', 'final', '{"pages": []}', $1, $2, 'Mia Member', 'Fall 2026') returning id`, [admin, mia])).rows;
  assert.equal((await shared(mia)).length, 0);
  await by(admin, 'eval_set_status', id, 'shared');
  const [n] = await shared(mia);
  assert.deepEqual([n.title, n.href, n.unread], ['You can read your Fall 2026 evaluation', `evals/#/evals/${id}`, true]);
  assert.match(n.note, /from Ada Admin/);
  assert.equal((await shared(sam)).length + (await shared(admin)).length, 0);
  await by(mia, 'my_updates_read', [n.id]);
  assert.equal((await shared(mia))[0].unread, false);
  await by(admin, 'eval_set_status', id, 'final');
  assert.equal((await shared(mia)).length, 0);
});

await test('105: a cancelled event tells who was still expected, not whoever cancelled it; putting it back on takes that away', async () => {
  const off = async (who) => (await by(who, 'my_updates')).items.filter((x) => x.kind === 'cancelled').map((x) => x.title);
  const event = async (title, when) => {
    const { id } = await one(`insert into ev_events (title, starts_at, invite, host_id, created_by) values ($1, now() + $2::interval, '{}', $3, $3) returning id`, [title, when, admin]);
    for (const p of [admin, mia, sam]) await db.query(`insert into ev_invitees (event_id, user_id) values ($1, $2) on conflict do nothing`, [id, p]);
    return id;
  };
  const id = await event('Track day', '3 days');
  await db.query(`insert into ev_rsvps (event_id, user_id, answer) values ($1, $2, 'no')`, [id, sam]);
  const cancel = (e, yes) => as(admin, () => db.query(`select ev_save_event($1, $2)`, [e, { cancelled: yes, cancel_note: 'Rain' }]));
  await cancel(id, true);
  assert.deepEqual([await off(mia), await off(sam), await off(admin)], [['Cancelled: Track day'], [], []]);
  assert.match((await by(mia, 'my_updates')).items.find((x) => x.kind === 'cancelled').note, /Rain/);
  await cancel(id, false);
  assert.deepEqual(await off(mia), []);
  const past = await event('Last week', '-7 days');
  await db.query(`update ev_events set cancelled_at = now() where id = $1`, [past]);
  assert.deepEqual(await off(mia), [], 'nothing to say about one that already happened');
  await rejects(as(mia, () => db.query(`insert into os_notices (user_id, kind, ref_id) values ($1, 'eval_shared', $2)`, [mia, id])), /permission denied/);
});

await test('Waiting on you: approvals, for people who can decide them, not the one who asked', async () => {
  const it = await one(`select id, key, title from pm_items where title = 'Stuck'`);
  const tr = await one(`select id from pm_transitions where project_id = $1 limit 1`, [open.id]);
  await db.query(`insert into pm_approvals (item_id, project_id, transition_id, requested_by) values ($1, $2, $3, $4)`, [it.id, open.id, tr.id, mia]);
  const got = async (u) => (await by(u, 'my_inbox')).filter((x) => x.kind === 'approval').map((x) => [x.title, x.note, x.urgent]);
  assert.deepEqual(await got(admin), [[`${it.key} · Stuck`, 'Mia Member asked for approval', true]]);
  assert.deepEqual(await got(mia), []);
  assert.deepEqual(await got(sam), [], 'a contributor can\'t approve');
});

await test('Space updates: managers post, everyone who sees the Space reads, older ones stay, nobody edits the table', async () => {
  await rejects(by(mia, 'pm_post_space_update', open.id, 'on_track', 'Going well'), /Only whoever runs this Space/);
  await rejects(by(guest, 'pm_post_space_update', open.id, 'on_track', 'x'));
  await rejects(by(admin, 'pm_post_space_update', open.id, 'fine', 'x'), /Pick On track/);
  await rejects(by(admin, 'pm_post_space_update', open.id, 'at_risk', '  '), /Write a line/);
  await by(admin, 'pm_post_space_update', open.id, 'on_track', 'Going well');
  await db.query(`update pm_space_updates set created_at = now() - interval '3 days'`);
  await by(admin, 'pm_post_space_update', open.id, 'at_risk', 'Waiting on a **fuse**');
  await by(admin, 'pm_post_space_update', hidden.id, 'off_track', 'Secret');
  const latest = await by(mia, 'pm_latest_updates');
  assert.deepEqual(Object.keys(latest), [open.id]);
  assert.deepEqual([latest[open.id].health, latest[open.id].author_name], ['at_risk', 'Ada Admin']);
  const rows = (u) => as(u, () => db.query(`select health from pm_space_updates order by created_at`)).then((r) => r.rows.map((x) => x.health));
  assert.deepEqual(await rows(out), ['on_track', 'at_risk']);
  assert.deepEqual(await rows(guest), []);
  await rejects(as(admin, () => db.query(`insert into pm_space_updates (project_id, health, body) values ($1, 'on_track', 'x')`, [open.id])), /permission denied/);
  await rejects(as(admin, () => db.query(`delete from pm_space_updates`)), /permission denied/);
  await by(admin, 'pm_set_member', open.id, sam, await role('project_admin').catch(async () => (await one(`select id from pm_roles where project_id = $1 and 'configure' = any(caps) limit 1`, [open.id])).id));
  await by(sam, 'pm_post_space_update', open.id, 'on_track', 'Fuse arrived');
  await db.query(`update pm_projects set archived_at = now() where id = $1`, [open.id]);
  await rejects(by(admin, 'pm_post_space_update', open.id, 'on_track', 'x'), /archived/);
});

console.log(`${passed} passed`);
await db.close();
