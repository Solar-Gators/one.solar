/**
 * "Only their own" (147): who may change an item, log a contact with a sponsor, comment on an evaluation or put an event back,
 * and who may not, whoever the record belongs to.
 *
 *   node tests/onlyTheirOwn.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
/** Each test runs inside a transaction that is taken back, so it starts from the same team. */
async function test(name, fn) {
  await db.exec('begin');
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 8).join('\n    ')}`);
    process.exitCode = 1;
  }
  await db.exec('rollback');
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function as(uid, fn) {
  await db.exec('savepoint s');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } catch (err) {
    await db.exec('rollback to savepoint s');
    throw err;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r);
const refused = (uid, why, fn, ...args) => assert.rejects(by(uid, fn, ...args), why, `${fn} is refused`);
let n = 0;
async function person(name, ...roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}${n}@ufl.edu`, { full_name: `${name} Tester` }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of ['member', ...roles]) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
await db.query(`insert into roles (key, label) values ('looker', 'Looks at sponsors')`);
await db.query(`insert into role_permissions (role, permission) values ('looker', 'sponsors.view')`);
const ada = await person('Ada', 'admin');
const mia = await person('Mia');
const otto = await person('Otto');
const liv = await person('Liv', 'looker');
const cora = await person('Cora', 'coordinator');

await db.exec('begin');
// A Space where the team may add items and comment, and change only their own; Otto may change every item there.
const space = (await by(ada, 'pm_save_project', null, { key: 'AERO', name: 'Aero' })).id;
const adds = (await one(`insert into pm_roles (project_id, key, name, caps) values ($1, 'adds', 'Adds', '{view,create,comment}') returning id`, [space])).id;
const edits = (await one(`insert into pm_roles (project_id, key, name, caps) values ($1, 'edits', 'Edits', '{view,create,comment,edit}') returning id`, [space])).id;
await db.query(`update pm_projects set visibility = 'team', team_role_id = $2 where id = $1`, [space, adds]);
await db.query(`insert into pm_members (project_id, user_id, role_id) values ($1, $2, $3)`, [space, otto, edits]);
const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space])).id;
await db.exec('commit');
async function item(owner, reporter) {
  const id = (await by(ada, 'pm_create_item', randomUUID(), { project_id: space, type_id: type, title: 'Nose cone' })).id;
  await db.query(`update pm_items set owner_id = $2, reporter_id = $3 where id = $1`, [id, owner, reporter]);
  await db.query(`insert into pm_comments (item_id, project_id, author_id, body) values ($1, $2, $3, 'Hi')`, [id, space, ada]);
  return id;
}
/** Every way to change an item that asks "may they edit it?". */
const WAYS = {
  'its title': (id) => ['pm_update_item', id, null, { title: 'Changed' }],
  'its checklist': (id) => ['pm_save_checklist', id, JSON.stringify([{ text: 'Sand it' }])],
  'who else watches it': (id) => ['os_watch', 'item', id, otto, true],
  'a pinned comment': async (id) => ['pm_pin_comment', (await one(`select id from pm_comments where item_id = $1`, [id])).id, true],
};

await test('someone who may only add items can\'t change one that isn\'t theirs, whoever it belongs to or nobody', async () => {
  for (const [who, owner, reporter] of [['nobody', null, null], ['nobody, added by someone else', null, ada], ['someone, added by nobody', ada, null], ['someone else', ada, ada]]) {
    const id = await item(owner, reporter);
    for (const [what, way] of Object.entries(WAYS)) {
      await assert.rejects(by(mia, ...(await way(id))), /Only people who work in this Space|Only people who can change/, `${what}, of ${who}`);
    }
    assert.equal(await by(mia, 'attachment_access', 'item', id, true).catch(() => false), false, `files, of ${who}`);
    assert.equal((await one(`select title from pm_items where id = $1`, [id])).title, 'Nose cone');
  }
});

await test('people who may change an item still can: its owner, who added it, who helps on it, "Edit items", and an Admin', async () => {
  const cases = [['its owner', mia, await item(mia, null)], ['who added it', mia, await item(null, mia)], ['"Edit items"', otto, await item(null, null)], ['an Admin', ada, await item(null, null)]];
  const helps = await item(null, null);
  await db.query(`insert into pm_people (item_id, user_id, kind, project_id) values ($1, $2, 'collab', $3)`, [helps, mia, space]);
  cases.push(['who helps on it', mia, helps]);
  for (const [who, uid, id] of cases) {
    for (const [what, way] of Object.entries(WAYS)) await by(uid, ...(await way(id))).catch((err) => assert.fail(`${who}, ${what}: ${err.message}`));
    assert.equal((await one(`select title from pm_items where id = $1`, [id])).title, 'Changed', who);
  }
});

await test('a sponsor nobody leads: only the Business Coordinator logs a contact; its lead still can', async () => {
  const card = async (owner) => (await one(`insert into sponsor_cards (name, stage, season, owner_id) values ('Acme', 'to_contact', current_season(), $1) returning id`, [owner])).id;
  const free = await card(null);
  await refused(liv, /Only whoever is reaching out/, 'log_sponsor_contact', free, null, 'Hi');
  await refused(liv, /Only whoever is reaching out/, 'log_sponsor_contact', await card(cora), null, 'Hi');
  await by(cora, 'log_sponsor_contact', free, null, 'Hi');
  await by(liv, 'log_sponsor_contact', await card(liv), null, 'Hi');
});

await test('an evaluation with no account behind its member: nobody else comments on it; the member still can on theirs', async () => {
  const ev = async (member, subject) => (await one(`insert into evals (kind, status, member_id, subject_id, evaluator_id, member_name, rubric) values ('ce', 'shared', $1, $2, $3, 'X', '{}') returning id`, [member, subject, ada])).id;
  for (const [m, s] of [[null, null], [otto, null], [null, otto]]) await refused(mia, /only comment on an eval that has been shared/, 'eval_member_comment', await ev(m, s), 'Hi');
  await by(mia, 'eval_member_comment', await ev(mia, mia), 'Thanks');
});

await test('a deleted event whose deleter\'s account is gone: only someone who sees every event puts it back', async () => {
  const gone = async (uid) => {
    const event = (await one(`insert into ev_events (title, starts_at, host_id) values ('Shop day', now() + interval '1 day', $1) returning id`, [ada])).id;
    await by(ada, 'ev_delete_event', event);
    return Number((await one(`update deleted_records set deleted_by = $2 where record_id = $1 returning id`, [event, uid])).id);
  };
  await refused(mia, /Only whoever deleted it/, 'restore_deleted_record', await gone(null));
  await refused(mia, /Only whoever deleted it/, 'restore_deleted_record', await gone(otto));
  await by(ada, 'restore_deleted_record', await gone(null));
  await by(mia, 'restore_deleted_record', await gone(mia));
});

console.log(`\n${passed} passed`);
await db.close();
