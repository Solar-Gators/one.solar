/**
 * Safer accounts (migration 134): one person can't use up the day's team email, an account with Workbench history can be
 * deleted, names, private work on the alumni page, signed-out errors, and what an order holds.
 *
 *   node tests/saferAccounts.test.mjs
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

// ---- 1. the day's email -------------------------------------------------------------------------------------------
console.log('Email');
const on = () => db.exec(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
const invite = (who, i) => by(who, 'ev_save_event', null, { title: `Meeting ${i}`, starts_at: new Date(Date.now() + 864e5 * (i + 1)).toISOString(), invite: { all: true }, notify: true });
const box = async (where = 'true') => (await one(`select count(*)::int n from notification_outbox where ${where}`)).n;

await test('inviting the whole team goes out, also a few times a day; one person never passes 300', async () => {
  await on();
  await invite(lead, 0);
  const team = await box();
  assert.ok(team >= 65, `${team} people asked`);
  for (let i = 1; i < 3; i++) await invite(lead, i);
  assert.equal(await box('held'), 0, 'three meetings for everyone: nothing held back');
  for (let i = 3; i < 12; i++) await invite(lead, i);
  assert.equal(await box('not held'), 300);
  assert.equal((await one(`select count(*)::int n from ev_events`)).n, 12, 'the events are all saved');
  assert.equal((await one(`select count(distinct event_id)::int n from ev_invitees`)).n, 12, 'and everybody is invited on the site');
  assert.ok(await box('held') <= 300, 'and the log doesn\'t fill up');
  assert.match((await one(`select error from notification_outbox where held limit 1`)).error, /Liam Lead had already caused 300/);
});

await test('other people\'s messages still go out, the sender never takes a held one, and Admins hear about it', async () => {
  await on();
  for (let i = 0; i < 6; i++) await invite(lead, i);
  const before = await box('not held');
  await invite(admin, 20);
  assert.ok(await box('not held') > before + 60);
  const claimed = await all(`select * from claim_notifications(2000)`);
  assert.ok(claimed.length > 300 && claimed.every((m) => !m.held));
  assert.match(JSON.stringify(await by(admin, 'my_site_inbox')), /could not be sent/);
  assert.deepEqual(await by(lead, 'my_site_inbox'), []);
  const r = await by(admin, 'retry_failed_notifications', false);
  assert.equal(r.retried, 0, '"Retry all failed" leaves them out');
  const { id } = await one(`select id from notification_outbox where held limit 1`);
  await refused(admin, /held back/, 'retry_notification', id);
  await by(admin, 'retry_notification_anyway', id);
  assert.equal((await one(`select status from notification_outbox where id = $1`, [id])).status, 'pending', 'an Admin can still send one');
});

await test('Admins have no limit, and neither has the site itself', async () => {
  await on();
  for (let i = 0; i < 6; i++) await invite(admin, i);
  assert.ok(await box() > 390);
  await db.query(`insert into notification_outbox (event, email, channel, payload) select 'approved', 'x@ufl.edu', 'teams', '{}' from generate_series(1, 400)`);
  assert.equal(await box('held'), 0);
});

await test('the limit is a day\'s: tomorrow the person can send again', async () => {
  await on();
  for (let i = 0; i < 6; i++) await invite(lead, i);
  assert.ok(await box('held') > 0);
  await db.exec(`update notification_outbox set created_at = created_at - interval '25 hours'`);
  const held = await box('held');
  await invite(lead, 9);
  assert.equal(await box('held'), held);
});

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
  assert.equal(await one(`select 1 from profiles where id = $1`, [dante]), undefined);
  assert.deepEqual(await all(`select id, actor_name, summary, data from pm_events where id = any($1) order by id`, [history.map((h) => h.id)]), history);
  assert.equal((await one(`select count(*)::int n from pm_comments where body = 'Cut it on Friday'`)).n, 1);
  assert.equal((await one(`select owner_id from pm_items where id = $1`, [it.id])).owner_id, null);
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
  assert.deepEqual([need.title, need.project], ['Nose cone', null], 'published on purpose, without the Space\'s name');
  await by(coord, 'sgaa_share_from_projects', null, it.id, false);   // taking it off stays possible
  assert.ok(!JSON.stringify(await by(null, 'sgaa_hub')).includes('Nose cone'));
});

await test('open Spaces work as before', async () => {
  const { it, space } = await item({ space: 'Aero open' });
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space.id]);
  await db.query(`insert into role_permissions (role, permission) values ('coordinator', 'projects.view') on conflict do nothing`);
  const id = await by(coord, 'sgaa_share_from_projects', null, it.id, true);
  assert.equal((await by(null, 'sgaa_hub')).needs.find((x) => x.id === id).project, 'Aero open');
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

// ---- 6. orders ------------------------------------------------------------------------------------------------------
console.log('What an order holds');
const ITEM = { item_name: 'Bolt', vendor: 'V', product_link: 'https://a.b', part_number: '1', quantity: '1', unit_price: '1', shipping_cost: '0', notes: 'n' };
const draft = (who, r = {}, items = [ITEM]) => by(who, 'save_request', null, { title: 'Bolts', data: {}, ...r }, JSON.stringify(items), 'draft');

await test('too much text, too many items and links that run code are refused for everyone', async () => {
  for (const who of [dante, admin, ...everyRole.map(([, id]) => id)]) {
    await assert.rejects(draft(who, { title: 'x'.repeat(201) }), /200 letters/);
    await assert.rejects(draft(who, { justification: 'x'.repeat(5001) }), /5,000 letters/);
    await assert.rejects(draft(who, {}, [{ ...ITEM, notes: 'x'.repeat(5001) }]), /too much text/);
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x']) await assert.rejects(draft(who, {}, [{ ...ITEM, product_link: bad }]), /web address/);
  }
  await assert.rejects(draft(dante, {}, Array(201).fill(ITEM)), /200 items/);
  await draft(dante, { title: 'x'.repeat(200), justification: 'y'.repeat(5000) }, Array(200).fill(ITEM));
  for (const fine of ['amazon.com/bolts', 'N/A', '', 'http://a.b', 'Home Depot: aisle 5']) await draft(dante, {}, [{ ...ITEM, product_link: fine }]);
});

await test('50 open drafts each; sending or deleting one makes room', async () => {
  let last;
  for (let i = 0; i < 50; i++) last = await draft(dante);
  await assert.rejects(draft(dante), /50 drafts/);
  await draft(felix);
  const { id } = await one(`select id from requests where request_number = $1`, [last]);
  await by(dante, 'save_request', id, { title: 'Still editable', data: {} }, JSON.stringify([ITEM]), 'draft');
  await db.query(`update requests set status = 'Submitted' where id = $1`, [id]);
  await draft(dante);
});

await test('an older order over a limit can still move on', async () => {
  const number = await draft(dante);
  await db.exec(`alter table requests disable trigger request_limits; alter table request_items disable trigger request_item_limits`);
  await db.query(`update requests set title = repeat('x', 400), justification = repeat('y', 9000) where request_number = $1`, [number]);
  await db.query(`update request_items set notes = repeat('z', 9000), product_link = 'javascript:1' where request_id = (select id from requests where request_number = $1)`, [number]);
  await db.exec(`alter table requests enable trigger request_limits; alter table request_items enable trigger request_item_limits`);
  await db.query(`update requests set status = 'Received', title = title, justification = justification where request_number = $1`, [number]);
  await db.query(`update request_items set arrived_on = current_date, notes = notes, product_link = product_link where request_id = (select id from requests where request_number = $1)`, [number]);
});

await test('nobody can call the new helpers', async () => {
  for (const who of [null, dante, admin]) {
    await assert.rejects(as(who, () => db.query(`select clean_person_name('x')`)), /permission denied/);
    await assert.rejects(as(who, () => db.query(`update notification_outbox set held = false`)), /permission denied/);
  }
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
