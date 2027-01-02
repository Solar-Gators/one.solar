/**
 * An email or a Teams message that waited (a new try, Retry, or Teams' twenty in five minutes) is asked whether it's still true, the
 * same as a push (190): Workbench, sponsors, evaluations and what a poll decided. A first email goes out at once, as always.
 *
 *   node tests/mailStillTrue.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await db.exec('delete from notification_outbox');
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').slice(0, 9).join('\n    ')}`);
    process.exitCode = 1;
  }
}

console.log('Emails and Teams messages: still true?');
const one = async (sql, ...args) => (await db.query(sql, args)).rows[0];
const q = (sql, ...args) => () => db.query(sql, args);
async function person(n, name, role) {
  const id = `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
  await db.query('delete from profile_roles where user_id = $1', [id]);
  await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, role]);
  return id;
}
const mia = await person(1, 'Mia Member', 'member');
const max = await person(2, 'Max Member', 'member');
const chief = await person(3, 'Cleo Chief', 'ce');
const admin = await person(4, 'Ada Admin', 'admin');
const both = { email: true, teams: true, push: false };
await db.query(`insert into app_settings (key, value) values ('notifications', $1) on conflict (key) do update set value = excluded.value`,
  [{ enabled: true, approvalDelayMinutes: 0, events: { project_update: both, sponsor_update: both, eval_update: both, event_poll: both } }]);

/** Queue it (one email, one Teams message), let the first try fail, change something, and see what the new try does. */
async function then(queue, change, why) {
  await db.exec('delete from notification_outbox');
  await queue();
  await db.exec(`update notification_outbox set attempts = 1, send_after = now()`);
  if (change) await change();
  const doubts = (await db.query('select notification_doubt(o) as d from notification_outbox o')).rows.map((r) => r.d);
  const out = (await db.query('select * from claim_notifications(25)')).rows;
  const rows = (await db.query('select channel, status, error from notification_outbox order by channel')).rows;
  assert.deepEqual(rows.map((r) => r.channel), ['email', 'teams']);
  if (!why) { assert.equal(out.length, 2, rows.map((r) => r.error).join()); assert.deepEqual(doubts, ['', '']); return out; }
  assert.deepEqual(out.map((m) => m.channel), [], `${why}`);
  for (const r of rows) { assert.equal(r.status, 'cancelled'); assert.match(r.error, /^Not sent again: /); assert.match(r.error, why); }
  for (const d of doubts) assert.match(d, why, 'Retry says so first');
  return out;
}

const space = (await as(admin, 'pm_save_project', null, JSON.stringify({ key: 'MAIL', name: 'Mail' }))).id;
await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space]);
const type = (await one('select id from pm_types where project_id = $1 and level = 1 and archived_at is null order by sort limit 1', space)).id;
const make = async (title) => {
  const { id } = await as(admin, 'pm_create_item', null, JSON.stringify({ project_id: space, type_id: type, title }));
  await db.query('update pm_items set owner_id = $2 where id = $1', [id, mia]);
  return id;
};
async function as(uid, fn, ...args) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r; } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const prefs = (notify) => q(`insert into pm_prefs (user_id, notify) values ($1, $2) on conflict (user_id) do update set notify = excluded.notify`, mia, notify);

await test('Workbench: given to someone else, moved, decided, another status, turned off, archived, no longer theirs to see', async () => {
  const item = await make('Seat bracket');
  const tell = (kind, title) => q(`select pmx_notify($1, $2, $3, $4, 'x')`, [mia], kind, item, title);
  const status = (await one('select s.name from pm_statuses s join pm_items i on i.status_id = s.id where i.id = $1', item)).name;
  const sent = await then(tell('assigned', 'Assigned to you: Seat bracket'));
  assert.equal(sent[0].payload.what, 'MAIL-1: Assigned to you: Seat bracket', 'the message itself says what it always did');
  await then(tell('assigned', 'Assigned to you: Seat bracket'), q('update pm_items set owner_id = $2 where id = $1', item, max), /given to someone else/);
  await db.query('update pm_items set owner_id = $2, due_date = os_today() where id = $1', [item, mia]);
  await then(tell('due', 'Due today: Seat bracket'));
  await then(tell('due', 'Due today: Seat bracket'), q('update pm_items set due_date = os_today() + 9 where id = $1', item), /isn't due/);
  await then(tell('review', 'Needs your approval: Seat bracket'), null, /decided already/);
  await then(tell('mentioned', 'You were mentioned: Seat bracket'), prefs({ mentioned: { email: false } }), /turned this kind/);
  await prefs({ status: { email: true } })();
  await then(tell('status', `"${status}": Seat bracket`));
  await then(tell('status', '"Gone": Seat bracket'), null, /another status/);
  await prefs({})();
  await then(tell('mentioned', 'You were mentioned: Seat bracket'), q(`update pm_projects set visibility = 'private' where id = $1`, space), /can't see that item/);
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space]);
  await then(tell('mentioned', 'You were mentioned: Seat bracket'), q('update pm_items set archived_at = now() where id = $1', item), /archived/);
  await then(tell('mentioned', 'You were mentioned: Seat bracket'), q('delete from pm_items where id = $1', item), /can't see that item/);
});

await test('several changes an AI made in one go are one message: it goes while one of them is still true', async () => {
  const [a, b] = [await make('Roll bar'), await make('Foot rest')];
  const many = () => db.exec(`do $t$ begin perform set_config('request.jwt.claims', '{"sub": "${admin}", "role": "authenticated", "client_id": "x"}', true);
    perform pmx_notify(array['${mia}'::uuid], 'assigned', '${a}', 'Assigned to you: Roll bar', ''); perform pmx_notify(array['${mia}'::uuid], 'assigned', '${b}', 'Assigned to you: Foot rest', ''); perform ai_many_tell(); end $t$`);
  const sent = await then(many);
  assert.equal(sent[0].payload.what, '2 changes in Workbench');
  await then(many, q('update pm_items set owner_id = $2 where id = $1', a, max));
  await then(many, q('update pm_items set owner_id = $2 where id = $1', b, max), /given to someone else/);
});

await test('sponsors: not watching any more, not allowed any more, deleted', async () => {
  const card = async () => { const c = (await one(`insert into sponsor_cards (name, stage, season, kind) values ('Acme', 'prospect', '2026-27', 'company') returning id`)).id; await db.query('insert into sponsor_watchers (card_id, user_id) values ($1, $2)', [c, chief]); return c; };
  let c = await card();
  const news = () => db.query(`select notify_sponsor_watchers($1, 'new note: x')`, [c]);
  await then(news);
  await then(news, q('delete from sponsor_watchers where card_id = $1', c), /don't watch/);
  c = await card();
  await then(news, q(`update profile_roles set role = 'guest' where user_id = $1 and not auto`, chief), /can't see sponsors/);
  await db.query(`update profile_roles set role = 'ce' where user_id = $1 and not auto`, [chief]);
  await then(news, q('delete from sponsor_cards where id = $1', c), /sponsor was deleted/);
});

await test('evaluations: taken back, meeting moved, not asked any more, deleted; a self-eval\'s message still can\'t be asked', async () => {
  const e = (await one(`insert into evals (kind, status, rubric, evaluator_id, subject_id, member_id, member_name, semester, type_settings, meeting_at) values ('ce', 'shared', '{"pages": []}', $1, $2, $2, 'Mia', 'Fall',
    jsonb_set(eval_default_settings(), '{notify}', '{"shared": true, "finished": true, "meeting": true, "input": true}'), now() + interval '2 days') returning id`, chief, mia)).id;
  const out = (kind, who = mia) => q('select notify_eval($1, $2, $3)', e, kind, [who]);
  for (const kind of ['shared', 'finished', 'meeting']) await then(out(kind));
  await then(out('input', max), null, /asked for input/);
  await then(out('meeting'), q(`update evals set meeting_at = meeting_at + interval '1 day' where id = $1`, e), /meeting was moved/);
  await then(out('shared'), q(`update evals set status = 'final' where id = $1`, e), /isn't out/);
  await then(out('finished'), q(`update evals set status = 'draft' where id = $1`, e), /isn't out/);
  await then(out('meeting'), q('delete from evals where id = $1', e), /deleted/);
});

const event = async () => (await one(`insert into ev_events (title, starts_at, ends_at, created_by) values ('Pack day', now() + interval '3 days', now() + interval '3 days 2 hours', $1) returning id`, admin)).id;
const decided = (id) => q(`select evx_notify($1, 'It''s decided: Pack day', 'x', $2)`, [mia], `events/#/events/e/${id}`);
await test('"It\'s decided": the event was cancelled, moved or deleted', async () => {
  let id = await event();
  const sent = await then(decided(id));
  assert.ok(!('join_link' in sent[0].payload));
  await then(decided(id), q('update ev_events set cancelled_at = now() where id = $1', id), /event was cancelled/);
  id = await event();
  await then(decided(id), q(`update ev_events set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = $1`, id), /event was moved/);
  await then(decided(id), q('delete from ev_events where id = $1', id), /event was deleted/);
});

await test('a first email goes out at once, as always; on Teams, where it may have waited for its turn, it is asked', async () => {
  const id = await event();
  await decided(id)();
  await db.query('update ev_events set cancelled_at = now() where id = $1', [id]);
  assert.deepEqual((await db.query('select channel from claim_notifications(25)')).rows, [{ channel: 'email' }]);
  assert.match((await one(`select error from notification_outbox where channel = 'teams'`)).error, /^Not sent: The event was cancelled/);
});

await test('messages queued before this update don\'t say which item or kind: those still go out', async () => {
  await db.query(`insert into notification_outbox (event, recipient_id, email, channel, payload, attempts) select 'project_update', $1, 'mia@ufl.edu', c, '{"what": "MAIL-9: Assigned to you: Old", "app_path": "projects/#/projects/item/MAIL-9"}', 1 from unnest('{email,teams}'::text[]) c`, [mia]);
  await db.query(`insert into notification_outbox (event, recipient_id, email, channel, payload, attempts) values ('eval_update', $1, 'mia@ufl.edu', 'email', '{"what": "Mia''s self-eval is in", "app_path": "evals/#/evals"}', 1)`, [mia]);
  assert.equal((await db.query('select * from claim_notifications(25)')).rows.length, 3);
});

await test('nobody can ask it from a browser', async () => {
  for (const role of ['anon', 'authenticated']) assert.equal((await one(`select has_function_privilege($1, 'public.notification_untrue(public.notification_outbox)', 'execute') as r`, role)).r, false);
});

console.log(`${passed} passed`);
