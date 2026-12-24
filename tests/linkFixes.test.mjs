/**
 * Links between apps (migration 099): private records stay private when linked, drafts are private, dead orders and
 * archived work stop nagging, and a renamed subsystem keeps its orders. Run as real users against PGlite.
 *
 *   node tests/linkFixes.test.mjs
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
const admin = await person('lf-admin@ufl.edu', 'Ada Admin', ['admin']);
const member = await person('lf-member@ufl.edu', 'Mia Member');
const other = await person('lf-other@ufl.edu', 'Omar Other');
const ce = await person('lf-ce@ufl.edu', 'Cy Engineer', ['member', 'ce']);
const treasurer = await person('lf-tres@ufl.edu', 'Tia Treasurer', ['member', 'treasurer']);
const coord = await person('lf-coord@ufl.edu', 'Cory Coordinator', ['member', 'eboard', 'coordinator']);
const guest = await person('lf-guest@ufl.edu', 'Gus Guest', []);
const all = (uid, sql, params = []) => as(uid, async () => (await db.query(sql, params)).rows);

const space = await by(admin, 'pm_save_project', null, { key: 'opn', name: 'Open' });
const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id])).id;
const contributor = (await one(`select id from pm_roles where project_id = $1 and key = 'contributor'`, [space.id])).id;
for (const p of [member, other, coord]) await by(admin, 'pm_set_member', space.id, p, contributor);
const make = (uid, p) => by(uid, 'pm_create_item', randomUUID(), { project_id: space.id, type_id: type, ...p });
const task = await make(member, { title: 'Busbar design' });
const season = (await one(`select current_season() s`)).s;
const request = async (no, status, owner, extra = {}) => (await one(`insert into requests (request_number, created_by, requester, title, status, season, subsystem)
  values ($1, $2, 'x', $3, $4, $5, $6) returning id`, [no, owner, extra.title || `Title of ${no}`, status, season, extra.subsystem || ''])).id;

console.log('Link fixes (099)');

await test('a linked sponsor: name and note only for people who can open Sponsors; others learn that something is linked', async () => {
  const card = (await one(`insert into sponsor_cards (name, stage, season) values ('Acme Secret Corp', 'contacted', $1) returning id`, [season])).id;
  const ref = await by(coord, 'pm_add_ref', task.id, 'sponsor', card, 'They are donating cells');
  assert.equal(ref.label, 'Acme Secret Corp');
  assert.equal((await all(coord, `select label from pm_refs where id = $1`, [ref.id])).length, 1);
  assert.deepEqual(await all(other, `select * from pm_refs where item_id = $1`, [task.id]), []);
  assert.deepEqual(await by(other, 'pm_hidden_refs', task.id), [{ id: ref.id, kind: 'sponsor' }]);
  assert.deepEqual(await by(coord, 'pm_hidden_refs', task.id), []);
  const log = JSON.stringify(await all(other, `select * from pm_events where item_id = $1`, [task.id]));
  assert.doesNotMatch(log, /Acme|donating/);
  assert.match(log, /Linked the sponsor/);
  await by(coord, 'pm_remove_ref', ref.id);
  assert.doesNotMatch(JSON.stringify(await all(other, `select * from pm_events where item_id = $1`, [task.id])), /Acme/);
});

await test('a private event and an item in a private Space keep their names too', async () => {
  const ev = (await one(`insert into ev_events (title, starts_at, ends_at, created_by, host_id) values ('Private discipline meeting', now() + interval '2 days', now() + interval '3 days', $1, $1) returning id`, [admin])).id;
  const hidden = await by(admin, 'pm_save_project', null, { key: 'hid', name: 'Hidden', visibility: 'private' });
  const t = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [hidden.id])).id;
  const secret = await by(admin, 'pm_create_item', randomUUID(), { project_id: hidden.id, type_id: t, title: 'Secret part' });
  await by(admin, 'pm_add_ref', task.id, 'event', ev, 'private note');
  await by(admin, 'pm_add_ref', task.id, 'item', secret.id, '');
  assert.deepEqual(await all(other, `select * from pm_refs where item_id = $1`, [task.id]), []);
  assert.deepEqual((await by(other, 'pm_hidden_refs', task.id)).map((x) => x.kind).sort(), ['event', 'item']);
  assert.doesNotMatch(JSON.stringify(await all(other, `select * from pm_events where item_id = $1`, [task.id])), /discipline|Secret part|private note/);
  assert.equal((await all(admin, `select 1 from pm_refs where item_id = $1`, [task.id])).length, 2);
});

await test('someone who can\'t see the Space learns nothing from pm_hidden_refs', async () => {
  assert.deepEqual(await by(guest, 'pm_hidden_refs', task.id), []);
  await rejects(as(null, () => call('pm_hidden_refs', task.id)), /permission denied/);
  await rejects(as(member, () => call('pmx_ref_name', 'order', 'x')), /permission denied/);
});

await test('older history that holds a title: only its author reads it, orders and parts aside', async () => {
  const t = await make(member, { title: 'Old history' });
  for (const s of ['Linked the sponsor Old Secret Inc', 'Removed the link to Old Secret Inc', 'Linked the order SG27-1 · Cells', 'Linked the inventory item NI-1 · Strip'])
    await db.query(`insert into pm_events (project_id, item_id, actor_id, actor_name, kind, summary, data) values ($1, $2, $3, 'Cory', 'link', $4, '{}')`, [space.id, t.id, coord, s]);
  const read = async (uid) => (await all(uid, `select summary from pm_events where item_id = $1 and kind = 'link' order by id`, [t.id])).map((r) => r.summary);
  assert.deepEqual(await read(other), ['Linked the order SG27-1 · Cells', 'Linked the inventory item NI-1 · Strip']);
  assert.equal((await read(coord)).length, 4);
});

await test('a draft: its requester, approvers and the Treasurer see it, with its lines and history; nobody else does', async () => {
  const id = await request('SG27-801', 'Draft', member, { title: 'Surprise gift' });
  await db.query(`insert into request_items (request_id, position, item_name) values ($1, 1, 'Gift card')`, [id]);
  await db.query(`insert into request_events (request_id, kind, actor_name) values ($1, 'withdrawn', 'Mia')`, [id]);
  const rows = async (uid) => [(await all(uid, `select 1 from requests where id = $1`, [id])).length, (await all(uid, `select 1 from request_items where request_id = $1`, [id])).length,
    (await all(uid, `select 1 from request_events where request_id = $1`, [id])).length];
  for (const p of [member, ce, treasurer, admin]) assert.deepEqual(await rows(p), [1, 1, 1]);
  for (const p of [other, guest]) assert.deepEqual(await rows(p), [0, 0, 0]);
  assert.deepEqual(await by(other, 'search_everything', 'surprise gift'), []);
  assert.equal((await by(member, 'search_everything', 'surprise gift')).length, 1);
  assert.deepEqual(await by(other, 'os_link_search', 'order', 'SG27-801'), []);
  assert.deepEqual(await by(other, 'os_link_describe', 'order', [id]), []);
  assert.equal(await by(other, 'attachment_access', 'request', id, false), false);
  assert.equal(await by(member, 'attachment_access', 'request', id, true), true);
  assert.equal(await by(other, 'attachment_access', 'request', id, true), false);
  await rejects(by(other, 'os_watch_info', 'request', id), /no longer exists/);
  await rejects(by(other, 'set_request_watch', id, other, true), /no longer exists/);
  await rejects(by(other, 'pm_add_ref', task.id, 'order', id, ''), /doesn't exist/);
  assert.deepEqual(await by(other, 'inventory_order_lines', id, false), []);
});

await test('submitting shows a request to the team, withdrawing takes it back', async () => {
  const id = await request('SG27-802', 'Submitted', member);
  const seen = async () => (await all(other, `select 1 from requests where id = $1`, [id])).length;
  assert.equal(await seen(), 1);
  assert.equal(await by(other, 'attachment_access', 'request', id, false), true);
  await by(member, 'withdraw_request', id);
  assert.equal(await seen(), 0);
});

await test('late orders: a cancelled or rejected one is neither listed, nor announced, nor "not here yet"; an unplaced one still is', async () => {
  const t = await make(member, { title: 'Layup', start_date: '2020-01-01', due_date: '2020-01-02', owner_id: member });
  const ids = {};
  for (const [i, s] of ['Approved', 'Cancelled', 'Rejected', 'Draft'].entries()) {
    ids[s] = await request(`SG27-81${i}`, s, member);
    await by(member, 'pm_add_ref', t.id, 'order', ids[s], '');
  }
  const warn = await by(other, 'pm_order_warnings', space.id);
  assert.deepEqual(warn.map((w) => [w.number, w.request_title]).sort(), [['SG27-810', 'Title of SG27-810'], ['SG27-813', '']], 'a draft is named by its number only');
  await db.query(`select pmx_order_alerts()`);
  // (unread notices about one item are combined, so look at which orders were announced)
  const told = (await db.query(`select r.request_number n from pm_order_alerts a join requests r on r.id = a.ref_id where a.item_id = $1 order by 1`, [t.id])).rows.map((r) => r.n);
  assert.deepEqual(told, ['SG27-810', 'SG27-813']);
  for (const s of ['Cancelled', 'Rejected']) assert.equal((await by(other, 'os_link_describe', 'order', [ids[s]]))[0].detail, null);
  assert.equal((await by(other, 'os_link_describe', 'order', [ids.Approved]))[0].detail, 'not here yet');
});

await test('the Inbox leaves out archived work and work in an archived Space', async () => {
  const mine = async () => (await by(member, 'my_inbox')).filter((x) => x.kind === 'item').map((x) => x.title.split(' · ')[1]).sort();
  const gone = await make(member, { title: 'Archived job', due_date: '2020-01-01', owner_id: member });
  const sp = await by(admin, 'pm_save_project', null, { key: 'old', name: 'Old' });
  const t = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [sp.id])).id;
  await by(admin, 'pm_create_item', randomUUID(), { project_id: sp.id, type_id: t, title: 'In an old Space', due_date: '2020-01-01', owner_id: member });
  assert.deepEqual(await mine(), ['Archived job', 'In an old Space', 'Layup']);
  await db.query(`update pm_items set archived_at = now() where id = $1`, [gone.id]);
  await db.query(`update pm_projects set archived_at = now() where id = $1`, [sp.id]);
  assert.deepEqual(await mine(), ['Layup']);
});

await test('renaming a subsystem keeps its orders with its Space, and the old name on the form still finds it', async () => {
  const div = (await one(`insert into org_divisions (name) values ('LF Electrical') returning id`)).id;
  const add = async (name, d = div) => (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [d, name])).id;
  const spaceOf = async (sub) => (await one(`select id from pm_projects where subsystem_id = $1`, [sub])).id;
  const early = await request('SG27-820', 'Ordered', other, { subsystem: 'LF Battery' });   // before the subsystem exists
  const sub = await add('LF Battery');
  const sp = await spaceOf(sub);
  const count = async (id) => (await by(member, 'pm_subsystem_spend', id)).count;
  await request('SG27-821', 'Ordered', member, { subsystem: ' lf battery ' });
  assert.equal(await count(sp), 2);
  await db.query(`update org_subsystems set name = 'LF Energy Storage' where id = $1`, [sub]);
  assert.equal(await count(sp), 2);
  await request('SG27-822', 'Ordered', member, { subsystem: 'LF Battery' });
  await request('SG27-823', 'Ordered', member, { subsystem: 'LF Energy Storage' });
  assert.equal(await count(sp), 4);
  // the name goes to a new subsystem: what was ordered with a known subsystem stays, new requests go to the new one
  const reused = await add('LF Battery');
  await request('SG27-824', 'Ordered', member, { subsystem: 'LF Battery' });
  assert.equal((await one(`select subsystem_id from requests where request_number = 'SG27-821'`)).subsystem_id, sub);
  assert.equal((await one(`select subsystem_id from requests where request_number = 'SG27-824'`)).subsystem_id, reused);
  // choosing another subsystem moves it
  await db.query(`update requests set subsystem = 'LF Energy Storage' where request_number = 'SG27-824'`);
  assert.equal((await one(`select subsystem_id from requests where request_number = 'SG27-824'`)).subsystem_id, sub);
  assert.ok(early);
});

await test('two subsystems with one name: a request counts once, for the requester\'s own', async () => {
  const mk = async (d) => (await one(`insert into org_subsystems (division_id, name) values ((select id from org_divisions where name = $1), 'LF Twin') returning id`, [d])).id;
  await db.query(`insert into org_divisions (name) values ('LF Mechanical')`);
  await mk('LF Electrical');
  const b = await mk('LF Mechanical');
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, (select id from org_divisions where name = 'LF Mechanical'), $2, true)`, [other, b]);
  await request('SG27-830', 'Ordered', other, { subsystem: 'LF Twin' });
  assert.equal((await one(`select subsystem_id from requests where request_number = 'SG27-830'`)).subsystem_id, b);
});

console.log(`\n${passed} link fix tests passed`);
