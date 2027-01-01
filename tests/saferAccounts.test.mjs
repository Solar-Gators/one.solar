/**
 * Safer accounts (migration 142): deleting an account keeps the name on the work, names, private work on the alumni page,
 * orders imported from a spreadsheet, personal details that go after a year, links on orders, and signed-out errors.
 *
 *   node tests/saferAccounts.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';
import { seasonNumbers } from '../orders/js/seasonMath.js';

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
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
  await db.exec('rollback');
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
/** As a person (null: signed out). A refusal doesn't end the transaction around it. */
async function as(uid, fn) {
  await db.exec('savepoint s');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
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
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const refused = (uid, why, fn, ...args) => assert.rejects(by(uid, fn, ...args), why);

let n = 0;
async function person(name, roles, email = `${name.toLowerCase().replace(/\W+/g, '.')}${n + 1}@ufl.edu`) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3, now())`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const ROLES = (await all(`select key from roles where key not in ('member', 'guest', 'alumni')`)).map((r) => r.key);
await db.query(`insert into roles (key, label) values ('planner', 'Planner')`);
await db.query(`insert into role_permissions (role, permission) values ('planner', 'events.create')`);
const admin = await person('Ada Admin', ['member', 'admin']);
const lead = await person('Liam Lead', ['member', 'planner']);
const dante = await person('Dante Diaz', ['member']);
const felix = await person('Felix Member', ['member']);
const coord = await person('Leila Coordinator', ['member', 'coordinator']);
const gus = await person('Gus Guest', ['guest']);
const jonah = await person('Jonah Former', ['alumni']);
const everyRole = [];
for (const r of ROLES) everyRole.push([r, await person(`Every ${r}`, ['member', r])]);
for (let i = 0; i < 60; i++) await person(`Team ${i}`, ['member']);
await db.query(`insert into role_permissions (role, permission) values ('coordinator', 'sgaa.edit') on conflict do nothing`);

// ---- 2. deleting an account -----------------------------------------------------------------------------------------
console.log('Deleting an account');
async function item(over = {}) {
  const space = await by(admin, 'pm_save_project', null, { key: `S${++n}`, name: over.space || 'Aero' });
  const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id])).id;
  const it = await by(admin, 'pm_create_item', randomUUID(), { project_id: space.id, type_id: type, title: 'Nose cone', description: 'Secret shape' });
  return { space, it };
}

await test('someone with Workbench history can be deleted: work, comments and history keep their words and name', async () => {
  const { it, space } = await item();
  await db.query(`insert into pm_members (project_id, user_id, role_id) select $1, $2, id from pm_roles where project_id = $1 order by sort limit 1`, [space.id, dante]);
  await by(dante, 'pm_comment', it.id, 'Cut it on Friday', []);
  await db.query(`update pm_items set owner_id = $1 where id = $2`, [dante, it.id]);
  const history = await all(`select id, actor_name, summary, data from pm_events where actor_id = $1 order by id`, [dante]);
  assert.ok(history.length > 0);
  await by(admin, 'deactivate_person', dante, 'Left');
  await refused(coord, /./, 'remove_person', dante, 'x');
  await by(admin, 'remove_person', dante, 'Asked to be removed');
  await db.exec('set constraints all immediate');
  const left = await one(`select full_name, email, deleted_at is not null as gone from profiles where id = $1`, [dante]);
  assert.deepEqual(left, { full_name: 'Dante Diaz', email: `deleted:${dante}`, gone: true });
  assert.equal(await one(`select 1 from auth.users where id = $1`, [dante]), undefined);
  assert.deepEqual(await all(`select id, actor_name, summary, data from pm_events where id = any($1) order by id`, [history.map((h) => h.id)]), history);
  assert.equal((await one(`select author_id from pm_comments where body = 'Cut it on Friday'`)).author_id, dante);
  assert.equal((await one(`select owner_id from pm_items where id = $1`, [it.id])).owner_id, dante);
});

/** Every table's rows, as text. */
async function everything() {
  const out = {};
  for (const { t } of await all(`select relname t from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`)) {
    out[t] = (await all(`select to_jsonb(x)::text r from public."${t}" x order by 1`)).map((x) => x.r);
  }
  return out;
}
const ONLY_THEIRS = ['ai_connections', 'ai_log', 'ai_requests', 'gw_editors', 'gw_requests', 'inventory_prefs', 'notification_outbox', 'os_mentions', 'os_notices', 'os_saved_once', 'pm_access_requests', 'pm_last_moves', 'pm_members', 'pm_notifications',
  'pm_prefs', 'pm_views', 'push_devices', 'request_watchers', 'season_people', 'sgaa_alumni', 'sgaa_contacts', 'sponsor_watchers', 'vault_prefs'];

await test('someone who used everything is deleted: every table that points at a person, before and after', async () => {
  const links = await all(`select conrelid::regclass::text t, a.attname c from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.contype = 'f' and k.confrelid = 'public.profiles'::regclass and k.connamespace = 'public'::regnamespace`);
  assert.equal((await one(`select count(*)::int n from pg_constraint where contype = 'f' and confrelid = 'auth.users'::regclass`)).n, 0, 'nothing hangs on the login itself');
  const tables = [...new Set(links.map((l) => l.t))];
  assert.ok(tables.length > 80, `${tables.length} tables`);
  // One row in each, with this person in every place a person goes. (Its other values don't matter, so what checks them is off.)
  await by(admin, 'deactivate_person', dante, 'Left');
  await db.exec(`set session_replication_role = replica`);
  for (const t of tables.filter((x) => x !== 'profile_roles')) {
    for (const { c } of await all(`select conname c from pg_constraint where conrelid = $1::regclass and contype = 'c'`, [t])) await db.exec(`alter table ${t} drop constraint "${c}"`);
    const cols = await all(`select a.attname c, format_type(a.atttypid, null) ty, a.attnotnull nn, a.attidentity <> '' or a.attgenerated <> '' auto, a.atthasdef d
      from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped`, [t]);
    const people = links.filter((l) => l.t === t).map((l) => l.c);
    const set = cols.filter((x) => !x.auto && (people.includes(x.c) || (x.nn && !x.d))).map((x) => [x.c, people.includes(x.c) ? `'${dante}'`
      : x.ty === 'uuid' ? 'gen_random_uuid()' : /\[\]$/.test(x.ty) ? `'{}'` : /^json/.test(x.ty) ? `'{}'` : /^(timestamp|date)/.test(x.ty) ? 'now()'
        : /^(int|big|small|num|double|real)/.test(x.ty) ? '7' : x.ty === 'boolean' ? 'false' : /^time/.test(x.ty) ? `'09:00'` : `'x'`]);
    await db.exec(`insert into ${t} (${set.map(([c]) => `"${c}"`).join(', ')}) values (${set.map(([, v]) => v).join(', ')})`);
  }
  await db.exec(`set session_replication_role = origin`);
  await db.query(`update pm_views set sharing = 'private', name = 'Mine' where owner_id = $1`, [dante]);
  await db.query(`insert into eval_assignments (type_id, subject_kind, subject_value, evaluator_kind, evaluator_value) values ('member', 'role', 'member', 'person', $1)`, [dante]);
  await db.exec(`set session_replication_role = replica; update pm_people set kind = 'watch'; set session_replication_role = origin`);
  await db.query(`insert into pm_views (owner_id, kind, name, sharing) values ($1, 'board', 'Everyone''s', 'team')`, [dante]);

  await db.exec(`alter table sgaa_offers drop constraint sgaa_offers_need_id_fkey`);   // its made-up row is about no need

  const before = await everything();
  await by(admin, 'remove_person', dante, '');
  await db.exec('set constraints all immediate');
  const after = await everything();
  const changed = Object.keys(before).filter((t) => JSON.stringify(before[t]) !== JSON.stringify(after[t]));
  assert.deepEqual(changed, [...ONLY_THEIRS, 'eval_assignments', 'pm_people', 'profiles', 'removed_people', 'role_changes', 'sgaa_offers'].sort());   // (163: the line stays, without their address)
  assert.equal((await one(`select email from sgaa_offers`)).email, '');
  for (const t of ONLY_THEIRS.filter((x) => x !== 'pm_views')) {
    assert.deepEqual(after[t], before[t].filter((r) => !r.includes(dante)), `${t}: only their own rows go`);
  }
  assert.equal(after.profiles.length, before.profiles.length);
  assert.equal(after.removed_people.length, before.removed_people.length + 1);
  assert.equal(after.role_changes.length, before.role_changes.length + 1);
  assert.deepEqual((await all(`select name, owner_id from pm_views`)), [{ name: 'Everyone\'s', owner_id: admin }]);
});

await test('shared boards go to someone who may manage them already; private ones go', async () => {
  const { space } = await item();
  const role = async (cap) => (await one(`select id from pm_roles where project_id = $1 and ('boards' = any(caps)) = $2 order by sort limit 1`, [space.id, cap])).id;
  for (const [who, cap] of [[dante, true], [felix, false], [lead, true]]) await db.query(`insert into pm_members (project_id, user_id, role_id) values ($1, $2, $3)`, [space.id, who, await role(cap)]);
  const view = (name, sharing, more = {}) => by(dante, 'pm_save_view', null, { kind: 'board', name, sharing, project_id: space.id, config: {}, ...more });
  await view('For the Space', 'project');
  await view('For the team', 'team');
  await view('For two', 'people', { shared_with: [felix, lead] });
  await view('For nobody', 'people', { shared_with: [] });
  await view('Mine', 'private');
  await by(admin, 'deactivate_person', dante, '');
  await by(admin, 'remove_person', dante, '');
  const owners = Object.fromEntries((await all(`select name, owner_id from pm_views`)).map((v) => [v.name, v.owner_id]));
  assert.deepEqual(Object.keys(owners).sort(), ['For the Space', 'For the team', 'For two']);
  assert.ok([felix, lead].includes(owners['For two']), 'one of the people who could see it');
  for (const v of ['For the Space', 'For the team']) {
    assert.ok((await one(`select 'boards' = any(pmx_caps_for($1, $2)) ok`, [space.id, owners[v]])).ok);
    assert.notEqual(owners[v], felix);
  }
});

await test('"who evaluates whom" falls back to the general rule when the person it names is deleted', async () => {
  await db.query(`insert into eval_assignments (type_id, subject_kind, subject_value, evaluator_kind, evaluator_value) values
    ('member', 'role', 'planner', 'person', $1), ('member', 'person', $2, 'person', $3), ('member', 'person', $3, 'person', $1)`, [coord, lead, dante]);
  const who = async () => (await one(`select eval_assigned_evaluators('member', $1) w`, [lead])).w;
  assert.deepEqual(await who(), [dante]);
  await by(admin, 'deactivate_person', dante, '');
  await by(admin, 'remove_person', dante, '');
  assert.deepEqual(await who(), [coord]);
  assert.equal((await one(`select count(*)::int n from eval_assignments`)).n, 1);
});

await test('a deleted person is nobody to choose: not for an approval rule, an eval rule or a name in an import', async () => {
  const name = (await one(`select full_name n from profiles where id = $1`, [dante])).n;
  await db.query(`insert into app_settings (key, value) values ('workflow', $1) on conflict (key) do update set value = excluded.value`,
    [JSON.stringify({ rules: [{ name: 'All', when: [], then: { type: 'people', people: [dante] } }] })]);
  const plan = async () => (await one(`select compute_approval_plan(gen_random_uuid()) p`)).p;
  assert.deepEqual([(await plan()).type, (await plan()).people], ['people', [dante]]);
  assert.equal((await one(`select profile_for_name($1) p`, [name])).p, dante);
  await by(admin, 'deactivate_person', dante, '');
  await by(admin, 'remove_person', dante, '');
  assert.deepEqual([(await plan()).type, (await plan()).people], ['any', []]);
  assert.equal((await one(`select profile_for_name($1) p`, [name])).p, null);
  await assert.rejects(by(admin, 'eval_assign', { type_id: 'member', subject_kind: 'person', subject_value: lead, evaluator_kind: 'person', evaluator_value: dante }), /no longer exists/);
});

await test('a deleted account stays as it is, frees the name, and a guest who never joined goes completely', async () => {
  await by(admin, 'remove_person', jonah, '');
  for (const [fn, ...args] of [['reactivate_person', jonah, ['member']], ['sgaa_set_alum', jonah, true]]) await refused(admin, /./, fn, ...args);
  await refused(jonah, /deleted/, 'update_my_profile', 'Ada Boss');   // a page still open with the old sign-in
  assert.equal((await one(`select is_member($1) m`, [jonah])).m, false);
  await assert.rejects(by(admin, 'remove_person', jonah, ''), /already deleted/);
  await by(gus, 'update_my_profile', 'Jonah Former');
  const back = await person('Jonah Former', ['member'], 'jonah.former@ufl.edu');
  assert.notEqual(back, jonah);
  await by(admin, 'decline_guest', gus, '');
  assert.equal(await one(`select 1 from profiles where id = $1`, [gus]), undefined);
  // deleted in Supabase itself while on the team: out, with the name kept
  await db.query(`delete from auth.users where id = $1`, [felix]);
  assert.deepEqual((await one(`select full_name, roles_of(id) r, deleted_at is not null gone from profiles where id = $1`, [felix])), { full_name: 'Felix Member', r: ['alumni'], gone: true });
});

await test('the history still can\'t be changed: not the name, not the words, not the link of somebody who is here', async () => {
  await item();
  const { id } = await one(`select id from pm_events where actor_id = $1 limit 1`, [admin]);
  for (const change of [`actor_id = null`, `summary = 'x'`, `actor_id = '${felix}'`, `actor_id = null, summary = 'x'`]) {
    await db.exec('savepoint t');
    await assert.rejects(db.query(`update pm_events set ${change} where id = $1`, [id]), /permanent/, change);
    await db.exec('rollback to savepoint t');
  }
  await db.exec('savepoint t');
  await assert.rejects(db.query(`delete from pm_events where id = $1`, [id]), /permanent/);
  await db.exec('rollback to savepoint t');
  await assert.rejects(as(admin, () => db.query(`update pm_events set actor_id = null where id = $1`, [id])), /permission denied/);
});

// ---- 3. names -------------------------------------------------------------------------------------------------------
console.log('Names');
const nameOf = async (id) => (await one(`select full_name from profiles where id = $1`, [id])).full_name;

await test('nobody can take a teammate\'s name, whatever their role, nor one that only looks the same', async () => {
  for (const who of [dante, gus, jonah, lead, coord, ...everyRole.filter(([r]) => r !== 'x').map(([, id]) => id)]) {
    for (const name of ['Ada Admin', ' ada   ADMIN ', 'Ada\u200b Admin', 'Ada\u00a0Admin', 'Ada\tAdmin']) await refused(who, /already has that name/, 'update_my_profile', name);
  }
  await refused(admin, /already has that name/, 'update_my_profile', 'Dante Diaz');
  await refused(dante, /already has that name/, 'update_my_profile', 'Jonah Former');
  await refused(null, /./, 'update_my_profile', 'Ada Admin');
});

await test('a guest can\'t keep a member from using their own name', async () => {
  await by(gus, 'update_my_profile', 'Felix M. Member');
  await by(felix, 'update_my_profile', 'Felix M. Member');
  assert.equal(await nameOf(felix), 'Felix M. Member');
});

await test('two people who already share a name keep it, and can fix its capitals', async () => {
  const twin = await person('Dante Diaz', ['member']);
  await by(twin, 'update_my_profile', 'Dante Diaz');
  await by(twin, 'update_my_profile', 'DANTE Diaz');
  await by(twin, 'update_my_profile', 'Dante R. Diaz');
  await refused(twin, /already has that name/, 'update_my_profile', 'Dante Diaz');
});

await test('80 letters at most, also at sign-up; a change is in the role history; five a day', async () => {
  await refused(dante, /80 letters/, 'update_my_profile', 'x'.repeat(81));
  await refused(gus, /80 letters/, 'update_my_profile', 'x'.repeat(3_000_000));
  await refused(dante, /required/, 'update_my_profile', ' \u200b ');
  assert.equal((await nameOf(await person('y'.repeat(5000), ['guest'], 'long@ufl.edu'))).length, 80);
  for (let i = 1; i <= 5; i++) await by(dante, 'update_my_profile', `Dante ${'abcdef'[i]}`);
  await refused(dante, /several times today/, 'update_my_profile', 'Dante Z');
  const log = await all(`select note, old_roles, new_roles from role_changes where target_id = $1 and via = 'rename' order by id`, [dante]);
  assert.equal(log.length, 5);
  assert.equal(log[0].note, '"Dante Diaz" is now "Dante b"');
  assert.deepEqual(log[0].old_roles, log[0].new_roles);
});

// ---- 4. the alumni page ---------------------------------------------------------------------------------------------
console.log('Private work on the alumni page');
await test('a private Space\'s work isn\'t shared by someone who can\'t see it, and starts as a draft for those who can', async () => {
  const { space, it } = await item({ space: 'Sponsor talks' });
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [space.id]);
  await db.query(`delete from role_permissions where role = 'coordinator' and permission = 'projects.manage'`);
  await refused(coord, /can't see it/, 'sgaa_share_from_projects', null, it.id, true);
  await refused(coord, /can't see it/, 'sgaa_share_from_projects', space.id, null, true);
  // someone who can only look, with "Edit the alumni hub"
  await db.query(`insert into pm_members (project_id, user_id, role_id) select $1, $2, id from pm_roles where project_id = $1 and not ('edit' = any(caps)) order by sort desc limit 1`, [space.id, coord]);
  await refused(coord, /private Space/, 'sgaa_share_from_projects', null, it.id, true);
  const id = await by(admin, 'sgaa_share_from_projects', null, it.id, true);
  assert.equal((await one(`select status from sgaa_needs where id = $1`, [id])).status, 'draft');
  assert.ok(!JSON.stringify(await by(null, 'sgaa_hub')).includes('Nose cone'));
  await db.query(`update sgaa_needs set status = 'open', published_at = now() where id = $1`, [id]);
  const need = (await by(null, 'sgaa_hub')).needs.find((x) => x.id === id);
  assert.deepEqual([need.title, need.project], ['Nose cone', undefined], 'published on purpose, without the Space\'s name');
  await by(coord, 'sgaa_share_from_projects', null, it.id, false);   // taking it off stays possible
  assert.ok(!JSON.stringify(await by(null, 'sgaa_hub')).includes('Nose cone'));
});

await test('a waiting entry from a private Space is published only by someone who can open that Space', async () => {
  const { space, it } = await item({ space: 'Hidden plans' });
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [space.id]);
  await db.query(`delete from role_permissions where role = 'coordinator' and permission = 'projects.manage'`);
  const id = await by(admin, 'sgaa_share_from_projects', null, it.id, true);
  for (const status of ['open', 'met']) await refused(coord, /private Space you can't open/, 'sgaa_save_need', id, { status });
  await by(coord, 'sgaa_save_need', id, { status: 'draft', summary: 'Better words' });   // the wording is theirs to help with
  await by(admin, 'sgaa_save_need', id, { status: 'open' });
  assert.ok(JSON.stringify(await by(null, 'sgaa_hub')).includes('Better words'));
  await by(coord, 'sgaa_save_need', id, { status: 'open', summary: 'Edited later' });   // public already: editing it is as before
  // moved into the private Space after it was proposed from an open one
  const open = await item({ space: 'Open plans' });
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [open.space.id]);
  const moved = await by(admin, 'sgaa_share_from_projects', null, open.it.id, true);
  await db.query(`update sgaa_needs set status = 'draft' where id = $1`, [moved]);
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update pm_items set project_id = $1 where id = $2`, [space.id, open.it.id]);
  await db.exec(`set session_replication_role = origin`);
  await refused(coord, /private Space you can't open/, 'sgaa_save_need', moved, { status: 'open' });
  // an entry that has nothing to do with the Workbench
  assert.ok(await by(coord, 'sgaa_save_need', null, { title: 'Carbon cloth', status: 'open' }));
});

await test('a Space made private later: its name is gone from the page, also as the title of an entry for the whole Space', async () => {
  const { space, it } = await item({ space: 'Secret Array' });
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space.id]);
  const [whole, one1] = [await by(admin, 'sgaa_share_from_projects', space.id, null, true), await by(admin, 'sgaa_share_from_projects', null, it.id, true)];
  for (const id of [whole, one1]) await by(admin, 'sgaa_save_need', id, { status: 'open' });   // 163: sharing makes a draft
  const seen = async () => [JSON.stringify(await by(null, 'sgaa_hub')), JSON.stringify(await as(lead, () => all(`select * from sgaa_needs where status in ('open', 'met')`)))];
  for (const page of await seen()) assert.ok(page.includes('Secret Array'));
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [space.id]);
  for (const page of await seen()) assert.ok(!page.includes('Secret Array') && page.includes(one1) && !page.includes(whole));
  assert.equal((await one(`select status from sgaa_needs where id = $1`, [whole])).status, 'draft');
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space.id]);
  assert.equal((await one(`select status from sgaa_needs where id = $1`, [whole])).status, 'draft', 'nothing is published by itself');
});

await test('open Spaces work as before', async () => {
  const { it, space } = await item({ space: 'Aero open' });
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space.id]);
  await db.query(`insert into role_permissions (role, permission) values ('coordinator', 'projects.view') on conflict do nothing`);
  const id = await by(coord, 'sgaa_share_from_projects', null, it.id, true);
  await by(coord, 'sgaa_save_need', id, { status: 'open' });
  const out = (await by(null, 'sgaa_hub')).needs.find((x) => x.id === id);
  assert.ok(out && !JSON.stringify(out).includes('Aero open'), 'public, and 163: not even an open Space is named');
  await refused(dante, /can't share this/, 'sgaa_share_from_projects', space.id, null, true);
  await refused(null, /signed in|permission denied/, 'sgaa_share_from_projects', null, it.id, false);
});

// ---- 5. signed-out errors -------------------------------------------------------------------------------------------
console.log('Signed-out errors');
const err = (who, message, kind = 'error') => by(who, 'log_client_error', { kind, message });
const errors = (where) => one(`select count(*)::int n, coalesce(sum(count), 0)::int times from client_errors where ${where}`);

await test('a flood is counted, doesn\'t hide a known error or a problem report, and never stops signed-in ones', async () => {
  await err(null, 'Sign-in failed: known');
  for (let i = 0; i < 60; i++) await err(null, `junk ${i}`);
  await err(null, 'Sign-in failed: known');
  await err(null, 'I can\'t sign in', 'report');
  await err(felix, 'Mine');
  assert.equal((await errors(`message like 'junk%'`)).n, 29);
  assert.deepEqual(await errors(`message like 'More signed-out%'`), { n: 1, times: 31 });
  assert.equal((await errors(`message = 'Sign-in failed: known'`)).times, 2);
  assert.equal((await errors(`message in ('I can''t sign in', 'Mine')`)).n, 2);
});

await test('at most 2,000 are kept, repeated ones longest, and old ones go by themselves', async () => {
  await db.exec(`insert into client_errors (kind, message, at, last_at, count) select 'error', 'old junk ' || i, now() - interval '2 days', now() - interval '2 days', 1 from generate_series(1, 2500) i`);
  await db.exec(`insert into client_errors (kind, message, at, last_at, count) values ('error', 'keeps coming back', now() - interval '9 days', now() - interval '9 days', 7), ('error', 'ancient', now() - interval '99 days', now() - interval '99 days', 7)`);
  await db.query(`insert into client_errors (user_id, kind, message, at, last_at) values ($1, 'error', 'signed in, ancient', now() - interval '99 days', now() - interval '99 days')`, [felix]);
  await err(null, 'new one');
  assert.equal((await errors('user_id is null')).n, 1999, '2,000, and then the one older than 90 days');
  assert.equal((await errors(`message in ('new one', 'keeps coming back')`)).n, 2);
  assert.equal((await errors(`message = 'ancient'`)).n, 0);
});

// ---- links on an order ----------------------------------------------------------------------------------------------
console.log('Links on an order');
const ITEM = { item_name: 'Bolt', vendor: 'V', product_link: 'https://a.b', part_number: '1', quantity: '1', unit_price: '1', shipping_cost: '0', notes: 'n' };
const draft = (who, r = {}, items = [ITEM]) => by(who, 'save_request', null, { title: 'Bolts', data: {}, ...r }, JSON.stringify(items), 'draft');

await test('a link that runs code is refused for everyone, also in an import; anything else is as before, at any size', async () => {
  for (const who of [dante, admin, ...everyRole.map(([, id]) => id)]) {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'vbscript:x']) await assert.rejects(draft(who, {}, [{ ...ITEM, product_link: bad }]), /web address/);
  }
  await refused(admin, /web address/, 'import_requests', JSON.stringify([{ title: 'x', date: '2026-09-08', items: [{ ...ITEM, product_link: 'javascript:1' }] }]));
  for (const fine of ['amazon.com/bolts', 'N/A', '', 'http://a.b', 'Home Depot: aisle 5']) await draft(dante, {}, [{ ...ITEM, product_link: fine }]);
  await draft(dante, { justification: 'y'.repeat(20000) }, Array(250).fill({ ...ITEM, notes: 'z'.repeat(9000) }));
});

await test('an order that has such a link already can still move on', async () => {
  const number = await draft(dante);
  await db.exec(`set session_replication_role = replica; update request_items set product_link = 'javascript:1'; set session_replication_role = origin`);
  await db.query(`update requests set status = 'Received' where request_number = $1`, [number]);
  await db.exec(`update request_items set arrived_on = current_date, notes = notes, product_link = product_link`);
});

// ---- orders from a spreadsheet ----------------------------------------------------------------------------------------
console.log('Orders from a spreadsheet');
const SHEET = ['Submitted', 'Approved', 'Rejected', 'Ordered', 'Received'].map((status) => ({ title: `Sheet ${status}`, requester: 'Somebody Else', date: '2026-09-08', status,
  approver: status === 'Submitted' ? '' : 'Griffin', ticket: '6157', received_notes: 'In the office', items: [ITEM] }));
const brought = () => all(`select r.title, r.status, r.approval_plan ->> 'type' plan, (select string_agg(decision || ' ' || approver, ',') from approvals where request_id = r.id) said,
    (select count(*)::int from order_information where request_id = r.id) ordered, e.actor_name who, e.note, e.changes
  from requests r left join request_events e on e.request_id = r.id and e.kind = 'imported' where r.title like 'Sheet %' order by array_position(array['Submitted','Approved','Rejected','Ordered','Received'], substr(r.title, 7))`);
const bring = (who, sheet = SHEET) => by(who, 'import_requests_once', JSON.stringify(sheet), 'Orders.xlsx', false);

await test('an Admin brings them in as the sheet says; each says who imported it, and from what', async () => {
  await bring(admin);
  const got = await brought();
  assert.deepEqual(got.map((r) => [r.status, r.said, r.ordered]), [['Submitted', null, 0], ['Approved', 'approve Griffin', 0], ['Rejected', 'reject Griffin', 0], ['Ordered', 'approve Griffin', 1], ['Received', 'approve Griffin', 1]]);
  for (const r of got) assert.deepEqual([r.who, r.note, r.changes], ['Ada Admin', 'Orders.xlsx', []]);
});

await test('anyone else who may import: approved, ordered and received ones wait for approval, and keep what the sheet said', async () => {
  let could = 0;
  for (const [role, id] of [['member', dante], ['guest', gus], ...everyRole.filter(([r]) => r !== 'admin')]) {
    await db.exec('savepoint one');
    const may = !!(await one(`select user_has_permission($1, 'seasons.manage') ok`, [id])).ok;
    if (!may) await refused(id, /does not allow/, 'import_requests_once', JSON.stringify(SHEET), 'Orders.xlsx', false);
    else {
      could++;
      for (const fn of [() => bring(id), () => by(id, 'import_requests', JSON.stringify(SHEET))]) {   // the older function too
        await db.exec('savepoint two');
        await fn();
        const got = await brought();
        assert.deepEqual(got.map((r) => [r.status, r.said, r.ordered]), [['Submitted', null, 0], ['Submitted', null, 0], ['Rejected', 'reject Griffin', 0], ['Submitted', null, 0], ['Submitted', null, 0]], role);
        assert.deepEqual(got[4].changes, ['Status in the sheet: Received', 'Approved by: Griffin', 'Ticket number: 6157', 'Where it is: In the office']);
        assert.deepEqual([got[0].changes, got[1].changes[0], got[3].changes[0]], [[], 'Status in the sheet: Approved', 'Status in the sheet: Ordered']);
        assert.ok(got.every((r) => r.who), 'who imported it');
        await db.exec('rollback to savepoint two');
      }
    }
    await db.exec('rollback to savepoint one');
  }
  assert.ok(could >= 2, `${could} roles besides Admin may import`);
});

await test('no way around it: an approver on a waiting row counts for nothing, and a rule that approves by itself doesn\'t', async () => {
  await db.query(`insert into app_settings (key, value) values ('workflow', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify({ rules: [{ name: 'Small', when: [], then: { type: 'auto' } }] })]);
  const [, ce] = everyRole.find(([r]) => r === 'ce');
  await bring(ce, [{ ...SHEET[0], approver: 'Griffin' }]);
  const [r] = await brought();
  assert.deepEqual([r.status, r.plan, r.said, r.changes], ['Submitted', 'any', null, ['Status in the sheet: Submitted', 'Approved by: Griffin', 'Ticket number: 6157', 'Where it is: In the office']]);
});

await test('Finances and a finished season: waiting imports aren\'t money spent, asked for or compared, until somebody approves them', async () => {
  const [, ce] = everyRole.find(([r]) => r === 'ce');
  const season = (await one(`select current_season() s`)).s;
  const budgets = { field: 'subsystem', amounts: { Aero: 1000 }, order: ['Aero'], parents: {} };
  await db.query(`insert into app_settings (key, value) values ('workflow', $1) on conflict (key) do update set value = app_settings.value || excluded.value`, [JSON.stringify({ budgets, rules: [] })]);
  const sheet = SHEET.map((r) => ({ ...r, subsystem: 'Aero' }));
  const money = async (s = season) => {
    const kept = (await one(`select season_finances($1, $2) f`, [s, budgets])).f;
    const x = seasonNumbers({ season: s, requests: kept.requests, purchases: kept.purchases, budgets });
    const row = x.table.rows.find((r) => r.category === 'Aero') || {};
    return { orders: kept.requests.filter((r) => r.title.startsWith('Sheet')).map((r) => r.status).sort(), used: row.spent || 0, waiting: row.pipeline || 0 };
  };
  const nothing = await money();
  await bring(ce, sheet);
  assert.deepEqual(await money(), nothing, 'brought in by someone else: all waiting');
  assert.equal((await one(`select count(*)::int n from finance_purchases p join requests r on r.id = p.request_id where r.title like 'Sheet %'`)).n, 0);
  assert.ok((await all(`select season from requests where title like 'Sheet %'`)).every((r) => r.season === season));
  // approved here: it is money, once, as for any order
  const { id } = await one(`select id from requests where title = 'Sheet Received'`);
  await by(admin, 'review_request', id, 'approve', '');
  const after = await money();
  assert.deepEqual(after.orders, ['Approved']);
  assert.ok(after.used + after.waiting > nothing.used + nothing.waiting);
  // the season ends with the others still waiting: the kept copy has only the approved one
  const [y] = season.split('-').map(Number);
  await by(admin, 'start_new_season', `${y + 1}-${y + 2}`);
  assert.deepEqual(await money(season), after);
  await db.exec('set constraints all immediate');   // the copy is made when the change is saved
  const kept = (await one(`select finances -> 'requests' r from season_kept where season = $1`, [season])).r;
  assert.deepEqual(kept.filter((r) => r.title.startsWith('Sheet')).map((r) => r.status), ['Approved']);
  // a sheet brought in now belongs to the new season, whatever its dates say; the finished one stays
  await bring(ce, sheet.map((r) => ({ ...r, title: `${r.title} again` })));
  assert.ok((await all(`select season from requests where title like '% again'`)).every((r) => r.season === `${y + 1}-${y + 2}`));
  assert.deepEqual(await money(season), after);
});

// ---- personal details, one year ------------------------------------------------------------------------------------------
console.log('Personal details go after a year');
const MAY = new Set(['notification_outbox.email', 'notification_outbox.payload', 'notification_outbox.error', 'notification_outbox.details_cleared_at', 'removed_people.email', 'role_changes.target_email',
  'evals.member_email', 'eval_deletions.snapshot', 'sgaa_messages.from_email', 'client_errors.ua',   // 155
  'sgaa_offers.name', 'sgaa_offers.email', 'sgaa_offers.detail', 'sgaa_offers.note', 'sgaa_offers.answer']);   // 163
const expire = () => db.query(`select person_details_expire()`);
/** Every row of every table as { table: [row, …] }, to see exactly which values changed. */
async function rowsOfAll() {
  const out = {};
  for (const { t } of await all(`select relname t from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`)) {
    out[t] = (await all(`select ctid::text as at, to_jsonb(x) as r from public."${t}" x order by to_jsonb(x)::text`)).map((x) => x.r);
  }
  return out;
}

await test('just inside and just outside a year: the message log, removed people and the role history', async () => {
  const INSIDE = `now() - interval '1 year' + interval '1 minute'`, OUTSIDE = `now() - interval '1 year' - interval '1 minute'`;
  const at = async (who, when) => {
    await by(admin, 'deactivate_person', who, 'Left');
    await by(admin, 'remove_person', who, '');
    await db.query(`update removed_people set removed_at = ${when} where full_name = (select full_name from profiles where id = $1)`, [who]);
    await db.query(`update role_changes set changed_at = ${when} where target_id = $1`, [who]);
    await db.exec(`set session_replication_role = replica`);
    await db.query(`update profiles set deleted_at = ${when} where id = $1`, [who]);
    await db.exec(`set session_replication_role = origin`);
  };
  await at(dante, OUTSIDE);
  await at(felix, INSIDE);
  for (const [when, what] of [[OUTSIDE, 'old'], [INSIDE, 'new']]) for (const status of ['sent', 'failed', 'cancelled', 'pending'])
    await db.query(`insert into notification_outbox (created_at, event, recipient_id, email, channel, payload, status, error, due_at) values (${when}, 'test', $1, 'a@b.c', 'email', $2, $3, 'to a@b.c', ${when})`, [lead, { what }, status]);
  // Somebody still here, and a former member who isn't deleted, with a history of over a year: kept
  await db.query(`update role_changes set changed_at = now() - interval '3 years' where target_id = any($1)`, [[lead, jonah]]);
  await db.query(`insert into role_changes (changed_at, target_id, target_email, via) values (now() - interval '3 years', $1, 'liam@ufl.edu', 'x'), (now() - interval '3 years', $2, 'jonah@ufl.edu', 'x')`, [lead, jonah]);
  // Deleted before this update: no profile. By the last thing known about them.
  const [longGone, recent, removedLate] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [id, mail, last] of [[longGone, 'long@ufl.edu', OUTSIDE], [recent, 'recent@ufl.edu', INSIDE], [removedLate, 'late@ufl.edu', OUTSIDE]])
    await db.query(`insert into role_changes (changed_at, target_id, target_email, via) values (now() - interval '2 years', $1, $2, 'x'), (${last}, $1, $2, 'remove_person')`, [id, mail]);
  await db.query(`insert into removed_people (email, full_name, removed_at) values ('Late@ufl.edu', 'Late', ${INSIDE})`);

  await expire();
  assert.deepEqual(await all(`select distinct payload ->> 'what' w, email, error, details_cleared_at is null kept from notification_outbox where event = 'test' order by 2`), [{ w: null, email: '', error: '', kept: false }, { w: 'new', email: 'a@b.c', error: 'to a@b.c', kept: true }]);
  assert.equal((await one(`select count(*)::int n from notification_outbox where event = 'test'`)).n, 8, 'the lines themselves stay');
  const mails = async (id) => (await all(`select distinct target_email e from role_changes where target_id = $1`, [id])).map((r) => r.e !== '');
  assert.deepEqual([await mails(dante), await mails(longGone)], [[false], [false]], 'over a year');
  for (const [who, id] of Object.entries({ felix, lead, jonah, recent, removedLate })) assert.ok((await mails(id)).every(Boolean), `${who} is kept`);
  assert.deepEqual((await all(`select full_name n, email <> '' kept from removed_people order by 1`)).map((r) => [r.n, r.kept]), [['Dante Diaz', false], ['Felix Member', true], ['Late', true]]);
  // the names stay, and nothing can be sent without its text
  assert.equal((await one(`select full_name from profiles where id = $1`, [dante])).full_name, 'Dante Diaz');
  const { id } = await one(`select id from notification_outbox where status = 'failed' and details_cleared_at is not null`);
  await refused(admin, /over a year old/, 'retry_notification_anyway', id);
  await db.query(`select * from claim_notifications(50)`);
  assert.equal((await one(`select count(*)::int n from notification_outbox where details_cleared_at is not null and status in ('sending', 'pending')`)).n, 0, 'never sent');
});

await test('155: evals of deleted people, alumni page messages and error reports, just inside and just outside a year', async () => {
  const INSIDE = `now() - interval '1 year' + interval '1 minute'`, OUTSIDE = `now() - interval '1 year' - interval '1 minute'`;
  const makeEval = async (name, mail, over = {}) => {
    const row = { member_name: name, member_email: mail, evaluator_id: lead, kind: 'eval', member_comments: 'Thanks', ...over };
    const kind = over.kind ?? (await one(`select pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'evals'::regclass and conname = 'evals_kind_check'`)).d.match(/'(\w+)'/g).map((x) => x.slice(1, -1)).find((x) => x !== 'self');
    row.kind = kind;
    const keys = Object.keys(row);
    await db.query(`insert into evals (rubric, ${keys.join(', ')}) values ('[]', ${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
  };
  await db.exec(`set session_replication_role = replica`);
  await makeEval('dante', 'dante@ufl.edu', { subject_id: dante });
  await makeEval('dante self', 'dante@ufl.edu', { kind: 'self', evaluator_id: dante });
  await makeEval('felix', 'felix@ufl.edu', { member_id: felix });
  await makeEval('jonah', 'jonah@ufl.edu', { subject_id: jonah });     // a former member who isn't deleted can come back
  await makeEval('lead', 'liam@ufl.edu', { subject_id: lead });
  await makeEval('typed', 'typed@ufl.edu');                            // never had an account
  await makeEval('gone', 'gone@ufl.edu');                              // removed, without an account to go by
  await makeEval('late', 'late@ufl.edu');
  await makeEval('back', (await one(`select lower(email) e from profiles where id = $1`, [coord])).e);
  for (const [who, when] of [[dante, OUTSIDE], [felix, INSIDE]]) await db.query(`update profiles set deleted_at = ${when}, email = 'deleted:' || id where id = $1`, [who]);
  await db.exec(`insert into removed_people (email, full_name, removed_at) values ('Gone@ufl.edu', 'Gone', ${OUTSIDE}), ('late@ufl.edu', 'Late', ${OUTSIDE}), ('late@ufl.edu', 'Late', ${INSIDE})`);
  await db.query(`insert into removed_people (email, full_name, removed_at) select email, 'Back', ${OUTSIDE} from profiles where id = $1`, [coord]);
  await db.exec(`insert into eval_deletions (eval_id, kind, status, subject_name, evaluator_name, snapshot, deleted_by_name) select id, kind, status, member_name, '', to_jsonb(evals), '' from evals`);
  for (const [when, what] of [[OUTSIDE, 'old'], [INSIDE, 'new']]) {
    await db.query(`insert into sgaa_messages (from_id, from_name, from_email, to_name, subject, body, created_at) values ($1, 'Ana', 'ana@alum.example', 'Team', $2, 'Call ana@alum.example', ${when})`, [jonah, what]);
    await db.query(`insert into client_errors (message, kind, ua, at, last_at) values ($1, 'report', 'Browser 1', ${when}, now())`, [what]);
  }
  await db.query(`insert into sponsor_cards (name, stage, contact_name, contact_email) values ('Old sponsor', 'x', 'Pat', 'pat@sponsor.example')`);
  await db.exec(`update sponsor_cards set created_at = now() - interval '5 years', updated_at = now() - interval '5 years'`);
  await db.exec(`set session_replication_role = origin`);
  const { it } = await item();
  await by(lead, 'pm_comment', it.id, 'Ask dante@ufl.edu', []);
  await db.exec(`update pm_comments set created_at = now() - interval '5 years'`);
  await db.query(`insert into hand_overs (id, user_id, by_name, at, lines) values (gen_random_uuid(), $1, 'Ada', ${OUTSIDE}, '[]')`, [dante]);
  const updated = await all(`select member_name, updated_at, member_comments from evals order by 1`);

  const before = await rowsOfAll();
  await expire();
  const after = await rowsOfAll();
  assert.deepEqual(Object.keys(before).filter((t) => JSON.stringify(before[t]) !== JSON.stringify(after[t])),
    ['client_errors', 'eval_deletions', 'evals', 'removed_people', 'sgaa_messages'], 'comments on work, sponsors, hand-overs, orders and the rest stay');
  for (const t of Object.keys(before)) assert.equal(after[t].length, before[t].length, `${t}: no row goes`);
  const cleared = async (q) => (await all(q)).map((r) => r.n);
  assert.deepEqual(await cleared(`select member_name n from evals where member_email = '' order by 1`), ['dante', 'dante self', 'gone']);
  assert.deepEqual(await cleared(`select subject_name n from eval_deletions where snapshot ->> 'member_email' = '' order by 1`), ['dante', 'dante self', 'gone']);
  assert.deepEqual(await all(`select member_name, updated_at, member_comments from evals order by 1`), updated, 'the evals themselves stay as they were');
  assert.deepEqual(await all(`select subject n, from_name, from_email, body from sgaa_messages order by 1`), [
    { n: 'new', from_name: 'Ana', from_email: 'ana@alum.example', body: 'Call ana@alum.example' }, { n: 'old', from_name: 'Ana', from_email: '', body: 'Call ana@alum.example' }]);
  assert.deepEqual(await all(`select message n, ua from client_errors order by 1`), [{ n: 'new', ua: 'Browser 1' }, { n: 'old', ua: '' }]);
  assert.equal((await one(`select contact_email e from sponsor_cards where name = 'Old sponsor'`)).e, 'pat@sponsor.example');
  for (const who of [null, dante, lead, coord, admin]) await assert.rejects(as(who, () => db.query(`select person_email_expired(null, 'x', now())`)), /permission denied/);
});

await test('a deleted order\'s kept copy: only its old messages lose their address and text, and putting it back works', async () => {
  const number = await draft(dante, { title: 'Kept copy', justification: 'dante.diaz@ufl.edu asked for it' });
  const { id } = await one(`select id from requests where request_number = $1`, [number]);
  await db.query(`insert into request_events (request_id, kind, actor_name, note) values ($1, 'edited', 'Dante', 'dante.diaz@ufl.edu wrote this')`, [id]);
  await db.query(`insert into request_watchers (request_id, user_id) values ($1, $2), ($1, $3) on conflict do nothing`, [id, lead, jonah]);
  for (const [event, when, who] of [['old', '1 year 1 minute', lead], ['new', '364 days', lead], ['gone', '364 days', jonah]])
    await db.query(`insert into notification_outbox (created_at, event, request_id, recipient_id, email, channel, payload, status, error) values (now() - $1::interval, $2, $3, $4, 'a@b.c', 'email', '{"text": "Hello"}', 'sent', 'to a@b.c')`, [when, event, id, who]);
  const copy = (await one(`insert into deleted_records (kind, record_id, label, season, snapshot, children, deleted_at) select 'request', id, 'x', '', to_jsonb(r), jsonb_build_object('parts', os_capture('public.requests'::regclass, array[id])), now() - interval '3 years' from requests r where id = $1 returning id`, [id])).id;
  await db.query(`insert into deleted_records (kind, record_id, label, snapshot, children) values ('sponsor_card', gen_random_uuid(), 'other', '{}', '{}'), ('sponsor_card', gen_random_uuid(), 'other', '{}', '{"parts": {"t": "x"}}'), ('sponsor_card', gen_random_uuid(), 'other', '{}', '[]')`);
  await db.query(`delete from requests where id = $1`, [id]);
  await by(admin, 'deactivate_person', jonah, 'Left').catch(() => {});
  await by(admin, 'remove_person', jonah, '');

  const others = () => all(`select id, children from deleted_records where id <> $1 order by id`, [copy]);
  const [before, rest] = [await one(`select * from deleted_records where id = $1`, [copy]), await others()];
  await expire();
  const after = await one(`select * from deleted_records where id = $1`, [copy]);
  const want = structuredClone(before);
  const line = want.children.parts.find((x) => x.t === 'notification_outbox').rows.find((r) => r.event === 'old');
  Object.assign(line, { email: '', payload: {}, error: '', details_cleared_at: after.children.parts.find((x) => x.t === 'notification_outbox').rows.find((r) => r.event === 'old').details_cleared_at });
  assert.ok(line.details_cleared_at);
  assert.deepEqual(after, want, 'exactly those three values');
  assert.deepEqual(await others(), rest);
  await expire();
  assert.deepEqual(await one(`select * from deleted_records where id = $1`, [copy]), after, 'a second time changes nothing');

  await db.query(`select os_put_back(children -> 'parts') from deleted_records where id = $1`, [copy]);
  assert.equal((await one(`select justification from requests where id = $1`, [id])).justification, 'dante.diaz@ufl.edu asked for it');
  assert.deepEqual(await all(`select event, email, details_cleared_at is null kept from notification_outbox where request_id = $1 order by event`, [id]), [{ event: 'new', email: 'a@b.c', kept: true }, { event: 'old', email: '', kept: false }], 'and nothing for somebody whose account was deleted since');
  assert.deepEqual((await all(`select user_id from request_watchers where request_id = $1 and user_id = any($2)`, [id, [lead, jonah]])).map((r) => r.user_id), [lead]);
});

/** What an AI did is kept for 180 days, and the code that notices the same new thing twice for ten minutes (185). */
const KEPT_FOR_A_WHILE = new Set(['ai_log', 'ai_made']);
await test('nothing else is touched, however old: every table filled, everything ten years old, compared value by value', async () => {
  await by(admin, 'deactivate_person', dante, 'Left');
  await by(admin, 'remove_person', dante, '');
  await db.exec(`set session_replication_role = replica`);
  const tables = (await all(`select relname t from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`)).map((r) => r.t);
  let filled = 0;
  for (const t of tables) {
    for (const { c } of await all(`select conname c from pg_constraint where conrelid = $1::regclass and contype = 'c'`, [t])) await db.exec(`alter table "${t}" drop constraint "${c}"`);
    const cols = await all(`select a.attname c, format_type(a.atttypid, null) ty, a.attnotnull nn from pg_attribute a
      where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped and a.attidentity = '' and a.attgenerated = ''`, [t]);
    const value = (c, ty, nn) => (ty === 'uuid' ? `'${dante}'` : /\[\]$/.test(ty) ? `'{}'` : /^json/.test(ty) ? `'{"text": "dante.diaz@ufl.edu wrote this"}'` : /^timestamp/.test(ty) ? (/cleared|deleted_at/.test(c) && !nn ? 'null' : `now() - interval '10 years'`)
      : ty === 'date' ? `current_date - 3650` : /^(int|big|small|num|double|real)/.test(ty) ? '987' : ty === 'boolean' ? 'false' : /^time/.test(ty) ? `'09:00'` : ty === 'text' ? `'dante.diaz@ufl.edu wrote this'` : null);
    const set = cols.map((x) => [x.c, value(x.c, x.ty, x.nn)]).filter(([, v]) => v !== null);
    await db.exec('savepoint row');
    try { await db.exec(`insert into "${t}" (${set.map(([c]) => `"${c}"`).join(', ')}) values (${set.map(([, v]) => v).join(', ')})`); filled++; } catch { await db.exec('rollback to savepoint row'); }
    for (const { c } of cols.filter((x) => /^timestamp/.test(x.ty) && !/cleared/.test(x.c))) await db.exec(`update "${t}" set "${c}" = now() - interval '10 years' where "${c}" is not null`);
  }
  await db.exec(`update eval_deletions set snapshot = jsonb_build_object('member_id', '${dante}', 'member_email', 'dante.diaz@ufl.edu', 'member_comments', 'dante.diaz@ufl.edu wrote this')`);
  await db.exec(`set session_replication_role = origin`);
  assert.ok(filled > tables.length * 0.9, `${filled} of ${tables.length} tables filled`);
  const before = await rowsOfAll();
  await expire();
  const after = await rowsOfAll();
  const changed = new Set();
  for (const t of Object.keys(before)) {
    if (KEPT_FOR_A_WHILE.has(t)) { assert.deepEqual([before[t].length, after[t].length], [1, 0], `${t}: what is that old goes`); continue; }
    assert.equal(after[t].length, before[t].length, `${t}: no row goes`);
    const key = (r) => JSON.stringify(Object.entries(r).filter(([c]) => !MAY.has(`${t}.${c}`)));
    const [a, b] = [before[t], after[t]].map((list) => [...list].sort((x, y) => (key(x) < key(y) ? -1 : 1)));
    a.forEach((r, i) => Object.keys(r).forEach((c) => JSON.stringify(r[c]) !== JSON.stringify(b[i][c]) && changed.add(`${t}.${c}`)));
  }
  assert.deepEqual([...changed].sort(), [...MAY].sort());
  assert.deepEqual(after.eval_deletions.map((r) => r.snapshot), [{ member_id: dante, member_email: '', member_comments: 'dante.diaz@ufl.edu wrote this' }], 'only the address in the kept copy');
});

await test('it runs with the Workbench\'s timed work; nobody can call it, and a fault in it stops nothing', async () => {
  await db.exec(`insert into notification_outbox (created_at, event, email, channel, payload, status) values (now() - interval '2 years', 'test', 'a@b.c', 'email', '{}', 'sent')`);
  for (const who of [null, dante, admin]) await assert.rejects(as(who, () => db.query(`select person_details_expire()`)), /permission denied/);
  await db.exec(`update pm_schedule_state set last_run = null`);
  assert.equal((await by(dante, 'pm_run_scheduled')).ran, true);
  assert.equal((await one(`select count(*)::int n from notification_outbox where email = 'a@b.c'`)).n, 0);
  await db.exec(`update pm_schedule_state set last_run = null; alter table removed_people rename to removed_people_x`);
  assert.equal((await by(dante, 'pm_run_scheduled')).ran, true);
});

await test('nobody can call the new helpers', async () => {
  for (const who of [null, dante, admin]) await assert.rejects(as(who, () => db.query(`select clean_person_name('x')`)), /permission denied/);
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
