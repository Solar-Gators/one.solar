/**
 * Several everyday changes in one go, what an AI changed, and the same new thing sent twice (185).   node tests/aiMany.test.mjs
 * What a page shows of it is in tests/e2e/ai.spec.mjs.
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { updateRows } from '../orders/js/updateRows.js';

const t = await aiTeam();
const { db, one, all, by, admin } = t;
const { test, done } = tests('Many at once, and what an AI changed (185)');
const J = JSON.stringify;

const div = (await one(`insert into org_divisions (name) values ('M Electrical') returning id`)).id;
const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'M Pack') returning id`, [div])).id;
const mel = await t.person('Mel Member', ['member'], { places: [{ div, sub }] });
const lea = await t.person('Lea Leads', ['member', 'subsystem_lead'], { places: [{ div, sub, leads: true }] });
const rea = await t.person('Rea Reads', ['member'], { level: 'read' });
const bea = await t.person('Bea Business', ['coordinator', 'member']);
const tia = await t.person('Tia Treasurer', ['treasurer', 'member']);
const sam = await t.person('Sam Second', ['member'], { places: [{ div, sub }] });
const pack = await one(`update pm_projects set name = 'Pack space', visibility = 'team' where subsystem_id = $1 returning *`, [sub]);
await by(admin, 'pm_set_member', pack.id, lea, (await one(`select id from pm_roles where project_id = $1 and key = 'manager'`, [pack.id])).id);
await by(admin, 'pm_set_member', pack.id, mel, (await one(`select id from pm_roles where project_id = $1 and key = 'manager'`, [pack.id])).id);
await by(admin, 'pm_set_member', pack.id, sam, (await one(`select id from pm_roles where project_id = $1 and key = 'manager'`, [pack.id])).id);
const hidden = await by(admin, 'pm_save_project', null, { key: 'MH', name: 'Hidden space' });
await db.query(`update pm_projects set visibility = 'private' where id = $1`, [hidden.id]);
const typeOf = async (p) => (await one('select id from pm_types where project_id = $1 and level = 1 and archived_at is null order by sort limit 1', [p])).id;
const make = async (title, more = {}, p = pack.id) => by(admin, 'pm_create_item', null, { project_id: p, type_id: await typeOf(p), title, ...more });
const row = (key) => one('select * from pm_items where key = $1', [key]);
const secret = await make('Secret plan', {}, hidden.id);
const items = [];
for (let i = 1; i <= 25; i++) items.push((await make(`Job ${i}`, { owner_id: mel })).key);

const list = (uid, name, entries, more = {}) => t.tool(uid, 'do', { name, list: entries, ...more });
/** A list's answer, or a failure in words. */
const many = async (...a) => { const r = await list(...a); assert.ok(r.data, J(r)); return r.data; };
/** As t.tool, but the log stays: for the limits and what is written down. */
const keeps = (uid, name, args) => t.as(uid, () => t.call('ai_run', name, J(args)), 'client-ai');
const changes = (uid, fields) => t.by(uid, 'ai_log_recent').then((r) => r.changes);

await test('21 entries: 19 done, 2 refused by number and in plain words, and it says what was there before', async () => {
  const entries = items.slice(0, 21).map((id) => ({ id, changes: { priority: 'high' } }));
  entries[4] = { id: 'MP-999', changes: { priority: 'high' } };
  entries[8] = { id: secret.key, changes: { priority: 'high' } };
  const r = await many(mel, 'workbench_change_item', entries);
  assert.match(r.says, /^19 of 21 done\./);
  assert.deepEqual(r.refused.map((x) => x.n), ['5', '9']);
  assert.ok(r.refused.every((x) => /There is no item/.test(x.why)), J(r.refused));
  assert.equal(r.did.length, 19);
  assert.deepEqual([r.did[0].n, r.did[0].was], [1, { priority: 'medium' }]);
  assert.equal((await one(`select count(*)::int c from pm_items where priority = 'high' and key = any($1)`, [items])).c, 19);
  assert.equal((await row(secret.key)).priority, 'medium');
});

await test('each entry is checked at the door: fields, kinds, dates. The good ones are still done', async () => {
  const r = await many(mel, 'workbench_change_item', [{ id: items[0], changes: { nonsense: 1 } }, { id: items[0], changes: { due: '2030-02-31' } }, { id: items[0], changes: { hours: 1e12 } }, { changes: {} }, { id: items[0], changes: { hours: 3 } }]);
  assert.match(r.says, /^1 of 5 done/);
  assert.match(r.refused[0].why, /"nonsense" isn't something this takes/);
  assert.ok(r.takes.id, 'and what it takes, once');
  assert.equal(Number((await row(items[0])).estimate_hours), 3);
  assert.equal((await many(mel, 'record_watch', J([0, 1].map((n) => ({ kind: 'item', record: items[n], on: true }))))).did.length, 2, 'a list sent as text works too');
});

await test('refused as a whole: over 25, none, not marked, one that needs a yes, both ways at once, Read only, an app left out', async () => {
  const w = { kind: 'item', record: items[0], on: true };
  assert.match((await list(mel, 'record_watch', Array(26).fill(w))).error, /at most 25/);
  assert.match((await list(mel, 'record_watch', [])).error, /empty/);
  assert.match((await list(mel, 'workbench_archive', [{ item: items[0] }])).error, /one at a time/);
  assert.match((await list(admin, 'workbench_archive_many', [{ ids: [items[0]] }])).error, /its own yes/);
  assert.match((await t.tool(mel, 'do', { name: 'record_watch', fields: w, list: [w] })).error, /not both/);
  assert.match((await list(rea, 'record_watch', [w])).error, /isn't allowed|level/);
  assert.match((await t.tool(mel, 'look_up', { name: 'watching', list: [{}] })).error, /isn't something/);
  await t.team(['projects']);
  assert.match((await list(mel, 'workbench_change_item', [{ id: items[0], changes: { priority: 'low' } }])).error, /left this app out/);
  await t.team();
  assert.equal((await row(items[0])).priority, 'high');
});

await test('only abilities that change something by themselves can be marked', async () => {
  await assert.rejects(db.query(`update ai_abilities set many = '{}' where kind = 'prepare'`));
  const marked = (await all('select name from ai_abilities where many is not null order by name')).map((x) => x.name);
  assert.deepEqual(marked, ['events_save_shift', 'inventory_move', 'inventory_put_back', 'inventory_save_lot', 'inventory_save_part', 'inventory_take', 'orders_budget_line', 'record_watch', 'sponsors_contact', 'workbench_change_item', 'workbench_link_items', 'workbench_link_record'],
    'one more here: did the owner say yes to it?');
});

await test('nothing passes an approval in a list: not by a move, not by asking, not by a rule it sets off', async () => {
  const space = await by(admin, 'pm_save_project', null, { key: 'mgat', name: 'Gated' });
  const type = await one(`select id, workflow_id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id]);
  const [a, b, c, d] = await Promise.all(['A', 'B', 'C', 'D'].map((x) => make(x, {}, space.id)));
  const [gate, plain] = await all(`select distinct on (t.to_status) t.to_status, t.id, s.name from pm_transitions t join pm_statuses s on s.id = t.to_status where t.workflow_id = $1 and t.to_status <> $2 and (t.from_status = $2 or t.from_status is null)`, [type.workflow_id, a.status_id]);
  await db.query(`update pm_transitions set require_approval = (to_status = $2), no_self_approval = false where workflow_id = $1`, [type.workflow_id, gate.to_status]);
  let r = await many(admin, 'workbench_change_item', [{ id: a.key, changes: { state: plain.name } }, { id: b.key, changes: { state: gate.name } }, { id: c.key, changes: { state: gate.name, ask_approval: true } }]);
  assert.deepEqual(r.did.map((x) => x.n), [1]);
  assert.match(r.refused.find((x) => x.n === '2').why, /needs an approval/);
  assert.match(r.refused.find((x) => x.n === '3').why, /isn't for a list/);
  assert.equal((await one('select count(*)::int c from pm_approvals where project_id = $1', [space.id])).c, 0);
  // a rule of the Space that moves on past the approval whenever an item with the word "go" changes: only those entries are undone
  await by(admin, 'pm_save_automation', space.id, null, { name: 'jump', trigger: 'updated', actions: [{ type: 'set_status', status: gate.to_status }] });
  await db.query(`update pm_automations set enabled = true where project_id = $1`, [space.id]);
  const was = (await one('select status_id, title from pm_items where key = $1', [c.key]));
  r = await many(admin, 'workbench_change_item', [{ id: items[1], changes: { hours: 2 } }, { id: c.key, changes: { title: 'Jumps' } }, { id: items[2], changes: { hours: 2 } }, { id: d.key, changes: { title: 'Jumps too' } }]);
  assert.deepEqual(r.did.map((x) => x.n), [1, 3]);
  assert.match(r.refused[0].why, /moves work past an approval/);
  assert.equal(r.refused[0].n, '2, 4');
  assert.deepEqual(await one('select status_id, title from pm_items where key = $1', [c.key]), was);
  // an approval somebody waits for isn't dropped
  await db.query('delete from pm_automations where project_id = $1', [space.id]);
  await db.query(`insert into pm_approvals (item_id, project_id, transition_id, requested_by, payload) values ($1, $2, $3, $4, '{}')`, [d.id, space.id, gate.id, mel]);
  r = await many(admin, 'workbench_change_item', [{ id: d.key, changes: { state: plain.name } }, { id: b.key, changes: { title: 'B2' } }]);
  assert.match(r.refused[0].why, /waiting for an approval/);
  assert.equal((await one('select status from pm_approvals where item_id = $1', [d.id])).status, 'pending');
});

await test('entries count towards 60 in a minute and 1,000 in a day', async () => {
  await db.query('delete from ai_log');
  const e = items.slice(0, 25).map((record) => ({ kind: 'item', record, on: true }));
  assert.equal((await keeps(mel, 'do', { name: 'record_watch', list: e })).data.did.length, 25);
  assert.equal((await keeps(mel, 'do', { name: 'record_watch', list: e })).data.did.length, 25);
  const r = await keeps(mel, 'do', { name: 'record_watch', list: e });
  assert.match(r.error, /Each entry counts.*room for 7 now/);
  assert.equal((await keeps(mel, 'do', { name: 'record_watch', list: e.slice(0, 6) })).data.did.length, 6);
  assert.match((await keeps(mel, 'whoami', {})).error, /60 at most/);
  await db.query(`update ai_log set at = at - interval '2 minutes'`);
  await db.query(`insert into ai_log (user_id, client_id, tool, at) select $1, 'client-ai', 'whoami', now() - interval '1 hour' from generate_series(1, 930)`, [mel]);
  assert.match((await keeps(mel, 'do', { name: 'record_watch', list: e })).error, /1,000 in a day/);
  await db.query('delete from ai_log');
});

await test('the log has a line for each entry with the number only, and only its own person sees it', async () => {
  await db.query('delete from ai_log');
  await keeps(mel, 'do', { name: 'workbench_change_item', list: [{ id: items[3], changes: { title: 'Very secret words', due: '2030-01-02' } }, { id: 'NO-1', changes: { hours: 1 } }, { id: items[4], changes: { hours: 1 } }] });
  await keeps(mel, 'update_item', { id: items[5], changes: { hours: 1 } });
  await keeps(mel, 'comment', { kind: 'item', id: items[5], text: 'Whispered words' });
  await keeps(mel, 'get_item', { id: items[6] });
  const log = await all('select * from ai_log order by id');
  assert.deepEqual(log.filter((x) => x.batch && x.batch !== x.id).map((x) => [x.ok, x.about]), [[true, [`item ${items[3]}`]], [false, []], [true, [`item ${items[4]}`]]]);
  assert.ok(!/secret words|Whispered|2030/i.test(J(log)));
  assert.ok(!J(log).includes(items[6]), 'what it only looked at isn\'t kept');
  const mine = await t.by(mel, 'ai_log_recent');
  assert.equal(mine.changes.length, 3);
  const of = mine.changes.find((x) => x.times === 3);
  assert.deepEqual([of.refused, of.about.map((x) => x.number), of.about[0].link], [1, [items[3], items[4]], `projects/#/projects/item/${items[3]}`]);
  assert.deepEqual(mine.looked.map((x) => x.tool), ['get_item']);
  for (const who of [admin, sam, lea]) assert.ok(!J(await t.by(who, 'ai_log_recent')).includes(items[3]), 'nobody else, also not an Admin');
  await assert.rejects(t.as(admin, () => db.query('select about from ai_log')), /permission denied/);
  await assert.rejects(t.as(admin, () => db.query('select * from ai_made')), /permission denied/);
  // as an ability
  const r = (await keeps(mel, 'look_up', { name: 'my_ai_changes' })).data;
  assert.equal(r.total, 3);
  assert.ok(J(r.changes).includes(items[3]));
  assert.deepEqual((await keeps(admin, 'look_up', { name: 'my_ai_changes' })).data.changes, []);
  assert.equal((await keeps(mel, 'look_up', { name: 'my_ai_changes', fields: { to: '2020-01-01' } })).data.total, 0);
  await t.team(['projects']);
  assert.deepEqual((await keeps(mel, 'look_up', { name: 'my_ai_changes' })).data.changes, [], 'an app left out is left out here too');
  await t.team();
});

await test('every ability that changes something says which record, or is on the list of those that have none', async () => {
  const NONE = ['account_messages', 'account_save', 'admin_solve_problem', 'admin_test_message', 'alumni_offer_arrived', 'alumni_offer_card', 'alumni_rsvp', 'alumni_save_card', 'alumni_save_draft', 'evals_comment', 'evals_input_note', 'evals_save_questions', 'evals_save_self', 'evals_start', 'evals_write',
    'events_date_done', 'events_join', 'events_save_date', 'events_save_setup', 'finances_category_note', 'finances_competition_close', 'finances_save_source', 'finances_season_note', 'gatorwire_add_connector', 'gatorwire_add_wires', 'gatorwire_ask_access', 'gatorwire_name_version', 'gatorwire_pins', 'gatorwire_remove_wires', 'gatorwire_rename',
    'gatorwire_rename_car', 'gatorwire_restore', 'gatorwire_set', 'inbox_mark_read', 'inventory_count', 'inventory_count_start', 'inventory_save_category', 'inventory_save_place', 'people_my_subsystems', 'people_save_role_notes', 'record_put_back', 'report_problem', 'scope_save', 'scope_undo', 'season_answer',
    'workbench_comment_change', 'workbench_pin', 'workbench_team_date', 'workbench_view'];
  const rows = await all(`select name, about, takes from ai_abilities where kind = 'do' order by name`);
  assert.deepEqual(rows.filter((x) => !x.about).map((x) => x.name), NONE);
  for (const { name, about, takes } of rows) for (const part of about.split(/;\s*/).filter(Boolean)) {
    const [kind, field] = part.split(' ');
    if (field !== '-') assert.ok(takes.props[field], `${name}: ${field}`);
    if (kind.startsWith('*')) assert.ok(takes.props[kind.slice(1)], `${name}: ${kind}`);
  }
});

await test('technical errors stay hidden, entry by entry', async () => {
  await db.exec(`create or replace function public.zz_boom() returns trigger language plpgsql as $f$ begin if new.title = 'Boom' then perform 1 / 0; end if; return new; end $f$; create trigger zz_boom before update on pm_items for each row execute function zz_boom()`);
  const r = await many(mel, 'workbench_change_item', [{ id: items[7], changes: { title: 'Boom' } }, { id: items[8], changes: { title: 'Fine' } }]);
  assert.equal(r.refused[0].why, 'That didn\'t work. Nothing was changed.');
  assert.ok(!/division|zero/.test(J(r)));
  assert.equal((await row(items[8])).title, 'Fine');
  await db.exec('drop trigger zz_boom on pm_items');
});

await test('20 items given to one person: one line in their Inbox and no email', async () => {
  await db.query('delete from pm_notifications');
  await db.query(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
  await db.query('delete from notification_outbox');
  const r = await many(lea, 'workbench_change_item', items.slice(0, 20).map((id) => ({ id, changes: { assignee: 'Sam Second' } })));
  assert.equal(r.did.length, 20, J(r.refused));
  const got = (await t.by(sam, 'my_updates')).items;
  assert.equal(got.length, 1);
  assert.match(got[0].title, /gave you 20 items/);
  assert.equal((await all('select 1 from notification_outbox')).length, 0);
  // moved to done: whoever watches hears it once as well
  await db.query('delete from pm_notifications');
  for (const id of items.slice(0, 5)) await t.does(mel, 'record_watch', { kind: 'item', record: id, on: true });
  const d = await many(sam, 'workbench_change_item', items.slice(0, 5).map((id) => ({ id, changes: { state: 'done' } })));
  assert.equal(d.did.length, 5, J(d.refused));
  assert.equal((await t.by(mel, 'my_updates')).items.length, 1, J((await t.by(mel, 'my_updates')).items.map((x) => x.title)));
});

await test('sponsors: one message to a watcher for the list, and what was there before', async () => {
  const ids = [];
  for (const name of ['Acme M', 'Bolt M', 'Cell M']) ids.push(await by(admin, 'save_sponsor_card', null, { name }));
  for (const id of ids) await by(admin, 'set_sponsor_watch', id, admin, true);
  await db.query('delete from notification_outbox');
  const r = await many(bea, 'sponsors_contact', ['Acme M', 'Bolt M', 'Cell M'].map((sponsor) => ({ sponsor, note: `Mailed ${sponsor}` })));
  assert.equal(r.did.length, 3, J(r.refused));
  assert.equal(r.did[0].was.last_contacted, 'never');
  const out = await all(`select payload from notification_outbox where recipient_id = $1 and channel = 'email'`, [admin]);
  assert.equal(out.length, 1);
  assert.equal(out[0].payload.sponsor, '3 sponsors');
  assert.match(out[0].payload.what, /Acme M, Bolt M, Cell M/);
  const log = await t.by(bea, 'ai_log_recent');
  assert.ok(log.changes[0].about.every((x) => x.kind === 'sponsor' && !x.number && x.link) && !/Acme/.test(J(log.changes)), 'no name in the log');
});

await test('the same new thing twice within minutes is asked about; "again" makes it once more', async () => {
  const a = { space: pack.key, title: 'Twice', items: undefined };
  const first = await t.good(mel, 'create_item', a);
  const second = await t.tool(mel, 'create_item', a);
  assert.match(second.error, new RegExp(`The same was made just now \\(${first.key}\\).*"again": true`));
  await db.query(`update ai_made set at = at - interval '130 seconds'`);
  assert.match((await t.tool(mel, 'create_item', a)).error, /2 minutes ago/);
  assert.notEqual((await t.good(mel, 'create_item', { ...a, again: true })).key, first.key);
  await t.good(sam, 'create_item', a);   // somebody else's is theirs
  const set = { space: pack.key, items: [{ title: 'One' }, { title: 'Two' }] };
  await t.does(mel, 'workbench_create_items', set);
  await t.refused(/The same was made just now/, mel, 'workbench_create_items', set);
  assert.equal((await one(`select count(*)::int c from pm_items where title in ('One', 'Two')`)).c, 2);
  assert.ok((await t.tool(mel, 'do', { name: 'workbench_create_items', fields: set, again: true })).data);
  await db.query(`update ai_made set at = at - interval '11 minutes'`);
  await t.does(mel, 'workbench_create_items', set);
  assert.ok((await all('select at from ai_made where at < now() - interval \'10 minutes\'')).length === 0, 'older ones are gone');
  assert.ok(!/Twice|One/.test(J(await all('select * from ai_made'))), 'and no words are kept');
  // in a list: only what was made already is refused
  const note = { sponsor: 'Acme M', note: 'Called' };
  const r = await many(bea, 'sponsors_contact', [note, note, { ...note, note: 'Called back' }]);
  assert.deepEqual([r.did.map((x) => x.n), r.refused], [[1, 3], [{ n: '2', why: 'Made in this list already.' }]]);
  assert.match(r.says, /"again": true/);
  assert.equal((await many(bea, 'sponsors_contact', [note, note], { again: true })).did.length, 2);
});

await test('not for what goes back and forth, or for taking one twice', async () => {
  const w = (on) => ({ kind: 'item', record: items[9], on });
  await t.does(mel, 'record_watch', w(false));
  const r = await many(mel, 'record_watch', [w(true), w(false), w(true)]);
  assert.deepEqual(r.did.map((x) => x.was), ['not watching', 'watching', 'not watching']);
  assert.ok(await one('select 1 from pm_people p join pm_items i on i.id = p.item_id where i.key = $1 and p.user_id = $2 and p.kind = \'watch\'', [items[9], mel]));
  const [bolt, tape] = [await by(admin, 'inventory_save_item', null, { name: 'M bolt' }), await by(admin, 'inventory_save_item', null, { name: 'M tape' })];
  const [shelf, box] = [await by(admin, 'inventory_save_location', null, { name: 'M shelf', code: 'MSH' }), await by(admin, 'inventory_save_location', null, { name: 'M box', code: 'MBX' })];
  for (const part of [bolt, tape]) await t.does(admin, 'inventory_add_stock', { part, quantity: 10, place: 'M shelf' });
  const take = { part: 'M bolt', quantity: 1, for_whom: 'M Pack' };
  const k = await many(mel, 'inventory_take', [take, take, { part: 'M tape', quantity: 50, for_whom: 'M Pack' }]);
  assert.deepEqual([k.did.map((x) => [x.was, x.left]), k.refused.length], [[[10, 9], [9, 8]], 1], J(k));
  const b = await many(mel, 'inventory_put_back', [{ taken: k.did[0].undo, quantity: 1, place: 'M shelf' }]);
  assert.deepEqual([b.was, b.left], [8, 9], J(b));
  const m = await many(admin, 'inventory_move', [{ part: 'M bolt', to: 'M box' }, { part: 'M tape', to: 'M box', quantity: 4 }]);
  assert.deepEqual(m.did.map((x) => x.was), ['M shelf', 'M shelf'], J(m));
  void [shelf, box];
  const log = (await t.by(admin, 'ai_log_recent')).changes[0];
  assert.deepEqual(log.about.map((x) => x.kind), ['part', 'part']);
});

await test('dependencies, links, shifts, budget lines: each says what was there', async () => {
  const d = await many(lea, 'workbench_link_items', [{ item: items[10], waits_for: items[11] }, { item: items[11], waits_for: items[10] }, { item: items[10], waits_for: items[11], days: 2 }, { item: items[10], waits_for: items[11], remove: true }]);
  assert.deepEqual(d.did.map((x) => x.was), ['not waiting', { kind: 'FS', days: 0 }, { kind: 'FS', days: 2 }], J(d));
  assert.match(d.refused[0].why, /loop/);
  const l = await many(lea, 'workbench_link_record', [{ item: items[12], kind: 'item', record: items[13] }, { item: items[12], kind: 'part', record: 'M bolt', quantity: 3 }, { item: items[12], kind: 'part', record: 'M bolt', remove: true }]);
  assert.deepEqual(l.did.map((x) => x.was), ['not linked', 'not linked', { linked: true, quantity: 3 }], J(l));
  const plan = await t.does(lea, 'events_save_schedule', { title: 'M plan', how: 'give_out', ask: { everyone: true } });
  const s = await many(lea, 'events_save_shift', [9, 13].map((h) => ({ schedule: plan.id, label: `At ${h}`, start: `2030-05-04 ${String(h).padStart(2, '0')}:00`, end: `2030-05-04 ${h + 3}:00` })));
  assert.equal(s.did.length, 2, J(s));
  const row = { schedule: plan.id, start: '2030-06-01 09:00', end: '2030-06-01 12:00' };
  const series = (await list(lea, 'events_save_shift', [{ ...row, repeat: { every: 'daily', until: '2030-06-20' } }, { ...row, label: 'One' }])).data;
  assert.deepEqual([series.did.length, series.refused[0].n], [1, '1'], 'one entry is one shift, never a series');
  assert.equal((await one(`select count(*)::int c from ev_events where schedule_id = $1 and starts_at > '2030-05-20'`, [plan.id])).c, 1);
  await db.query(`delete from ev_events where schedule_id = $1 and starts_at > '2030-05-20'`, [plan.id]);
  const c = await many(lea, 'events_save_shift', [{ shift: s.did[0].id, place: 'Shop', roles: [{ role: 'Driver', at_least: 1 }] }]);
  assert.equal(c.was.roles[0].role, 'Anyone', J(c));
  assert.equal((await one(`select count(*)::int c from ev_events where schedule_id = $1`, [plan.id])).c, 2);
  await db.query(`insert into app_settings (key, value) values ('workflow', $1::jsonb) on conflict (key) do update set value = app_settings.value || excluded.value`, [J({ budgets: { field: 'budget_line', amounts: { Battery: '100', Cells: '40' }, order: ['Battery', 'Cells'], rev: 0 } })]);
  const form = { requester: 'Mel Member', subsystem: 'Battery', priority: 'Normal', needed_by: '2031-02-01', justification: 'For the pack' };
  const orders = [];
  for (const title of ['Bars', 'Tape']) orders.push(await by(mel, 'save_request', null, J({ ...form, title }), J([{ item_name: 'Bar', vendor: 'McMaster', quantity: '2', unit_price: '10' }]), 'submit'));
  const o = await many(tia, 'orders_budget_line', [{ order: orders[0], line: 'Cells' }, { order: orders[1], line: 'Nothing like it' }, { order: orders[0], line: 'Battery' }]);
  assert.deepEqual([o.did.map((x) => x.was), o.refused.length], [['no budget line', 'Cells'], 1], J(o));
  assert.match((await list(mel, 'orders_budget_line', [{ order: orders[0], line: 'Cells' }])).error, /can't do that/);
});

/** The Inbox of one person: title, what is in the line, unread. */
const inboxOf = async (uid) => { const v = await t.by(uid, 'my_updates'); assert.equal(v.unread, v.items.filter((x) => x.unread).length, 'the count is of what is shown'); return v.items; };

await test('one line for a list: counted and named when it is shown; later news, an undo or a deleted item leaves the others', async () => {
  const mk = async (name, n) => { const out = []; for (let k = 0; k < n; k++) out.push((await make(`${name} ${k}`, { owner_id: mel })).key); return out; };
  const start = (l) => many(lea, 'workbench_change_item', l.map((id) => ({ id, changes: { state: 'start' } })));
  const four = await mk('Kept', 4);
  await db.query('delete from pm_notifications');
  await start(four);
  let got = await inboxOf(mel);
  assert.deepEqual([got.length, got[0].title, got[0].list.length], [1, '4 items were moved', 4], J(got));
  assert.ok(four.every((k, n) => got[0].list[n].title.startsWith(`${k} · `) && got[0].list[n].href.endsWith(k)), J(got));
  // later news about one: a line of its own, and the four stay
  await t.does(lea, 'workbench_change_item', { id: four[1], changes: { state: 'In Review' } });
  got = await inboxOf(mel);
  assert.deepEqual(got.map((x) => x.list?.length ?? 1).sort(), [1, 4], J(got));
  // undone, deleted, and in the end one: then it is a line about that item
  await t.does(lea, 'workbench_undo_move', { item: four[0] });
  await db.query('delete from pm_items where key = $1', [four[3]]);
  got = await inboxOf(mel);
  assert.ok(got.some((x) => x.title === '2 items were moved') && !J(got).includes(four[3]), J(got));
  await db.query('delete from pm_items where key = $1', [four[1]]);
  got = await inboxOf(mel);
  assert.deepEqual([got.length, got[0].list, got[0].href], [1, null, `projects/#/projects/item/${four[2]}`], J(got));
  // read as one
  const three = await mk('Read', 3);
  await db.query('delete from pm_notifications');
  await start(three);
  await t.by(mel, 'my_updates_read', [(await inboxOf(mel))[0].id]);
  assert.equal((await t.by(mel, 'my_updates')).unread, 0);
  // marked read after its first item went while the page was open: the page sends every row it shows, an AI the line's id
  for (const [n, gone] of [[0, 'deleted'], [1, 'undone']]) for (const how of ['page', 'ai']) {
    const some = await mk(`Open ${n}${how}`, 3);
    await db.query('delete from pm_notifications');
    await start(some);
    const line = (await inboxOf(mel))[0];
    assert.equal(line.ids.length, 3);
    if (gone === 'deleted') await db.query('delete from pm_items where key = $1', [some[0]]); else await t.does(lea, 'workbench_undo_move', { item: some[0] });
    if (how === 'page') await t.by(mel, 'my_updates_read', updateRows([line])[0].ids); else await t.does(mel, 'inbox_mark_read', { ids: [line.id] });
    assert.equal((await t.by(mel, 'my_updates')).unread, 0, `${gone}, ${how}`);
  }
  // what a page sends for things given to somebody (one line since 105) works the same
  await db.query('delete from pm_notifications');
  const given = await mk('Given', 3);
  await db.query('update pm_notifications set created_at = (select max(created_at) from pm_notifications)');
  const line = (await inboxOf(mel))[0];
  assert.equal(line.ids?.length, 3, J(line));
  await db.query('delete from pm_items where key = $1', [given[0]]);
  await t.by(mel, 'my_updates_read', updateRows([line])[0].ids);
  assert.equal((await t.by(mel, 'my_updates')).unread, 0);
  // the other kinds
  await db.query('delete from pm_notifications');
  const [a, b] = [await row(items[20]), await row(items[21])];
  for (const [kind, title] of [['dependency', 'News about 2 of your items'], ['automation', '2 messages from a Space\'s rules']]) {
    await db.exec(`do $t$ begin perform set_config('request.jwt.claims', '{"sub": "${lea}", "role": "authenticated", "client_id": "client-ai"}', true); perform set_config('request.jwt.claim.sub', '${lea}', true);
      perform pmx_notify(array['${mel}'::uuid], '${kind}', '${a.id}', 'First', ''); perform pmx_notify(array['${mel}'::uuid], '${kind}', '${b.id}', 'Second', ''); perform ai_many_tell(); end $t$`);
    await db.exec(`do $t$ begin perform set_config('request.jwt.claims', '{"sub": "${lea}", "role": "authenticated"}', true); perform set_config('request.jwt.claim.sub', '${lea}', true); perform pmx_notify(array['${mel}'::uuid], '${kind}', '${a.id}', 'Later', ''); end $t$`);
    got = (await inboxOf(mel)).filter((x) => x.kind === kind);
    assert.deepEqual(got.map((x) => x.title).sort(), [title, 'Later'].sort(), J(got));
    assert.deepEqual(got.find((x) => x.list).list.map((x) => x.title), [`${a.key} · First`, `${b.key} · Second`]);
  }
});

await test('the Inbox shows only items the person can open now, on the site and through their AI', async () => {
  const keys = [];
  for (let n = 0; n < 3; n++) { keys.push((await make(`Plan ${n}`)).key); await t.does(bea, 'record_watch', { kind: 'item', record: keys[n], on: true }); }
  await db.query('delete from pm_notifications');
  await many(lea, 'workbench_change_item', keys.map((id) => ({ id, changes: { state: 'start' } })));
  await t.does(lea, 'workbench_change_item', { id: keys[0], changes: { state: 'In Review' } });
  assert.equal((await inboxOf(bea)).length, 2);
  const none = async (why) => { assert.deepEqual(await inboxOf(bea), [], why); const said = await t.good(bea, 'look_up', { name: 'inbox_updates' }); assert.ok(!/Plan|MP-/.test(J(said)) && !said.unread, J(said)); };
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [pack.id]);
  await db.query('delete from pm_people where user_id = $1', [bea]);
  await none('the Space is private now');
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [pack.id]);
  assert.equal((await inboxOf(bea)).length, 2, 'nothing was thrown away');
  // newer ones they can't open don't push the others out
  await db.query(`insert into pm_notifications (user_id, item_id, kind, title) select $1, $2, 'comment', 'Hidden' from generate_series(1, 1100)`, [bea, secret.id]);
  assert.equal((await inboxOf(bea)).length, 2);
  await db.query(`delete from pm_notifications where title = 'Hidden'`);
  // one of the three went to a Space they can't see
  await db.query('update pm_items set project_id = $1, type_id = $2 where key = $3', [hidden.id, await typeOf(hidden.id), keys[0]]).catch(async () => db.query('delete from pm_items where key = $1', [keys[0]]));
  const left = await inboxOf(bea);
  assert.deepEqual([left.length, left[0].title], [1, '2 items were moved'], J(left));
  assert.ok(!J(left).includes(keys[0]));
  await db.query('delete from pm_items where key = any($1)', [keys]);
  await none('and none left is no line');
  // a line without an item, from before, stays
  await db.query(`insert into pm_notifications (user_id, project_id, kind, title) values ($1, $2, 'status', '4 items were moved')`, [bea, pack.id]);
  assert.equal((await inboxOf(bea))[0].title, '4 items were moved');
  await db.query('delete from pm_notifications');
});

await test('mentions in a list: one line in the Inbox and no email', async () => {
  await db.query('delete from pm_notifications');
  await db.query('delete from notification_outbox');
  const keys = [];
  for (let n = 0; n < 3; n++) keys.push((await make(`Asked ${n}`)).key);
  const r = await many(lea, 'workbench_change_item', keys.map((id) => ({ id, changes: { done_means: '@Sam Second agrees' } })));
  assert.ok(r.did.every((x) => /^Updated MP-\d+\.$/.test(x.done)), J(r));
  const got = await inboxOf(sam);
  assert.deepEqual([got.length, got[0].title, got[0].list.map((x) => x.title)], [1, 'Lea Leads mentioned you on 3 items', keys.map((k, n) => `${k} · Asked ${n}`)], J(got));
  assert.equal((await all('select 1 from notification_outbox')).length, 0);
});

await test('a list of one is a change like any other: the answer, the email, an approval; a longer one says "in their Inbox"', async () => {
  await db.query(`update app_settings set value = value || jsonb_build_object('enabled', true, 'events', coalesce(value -> 'events', '{}') || '{"project_update": {"email": true}}') where key = 'notifications'`);
  const keys = [];
  for (let n = 0; n < 4; n++) keys.push((await make(`Alone ${n}`)).key);
  await db.query('delete from notification_outbox');
  const give = (id) => ({ id, changes: { assignee: 'Sam Second' } });
  const mails = async () => (await one('select count(*)::int c from notification_outbox where recipient_id = $1', [sam])).c;
  const single = await t.does(lea, 'workbench_change_item', give(keys[0]));
  assert.equal(await mails(), 1);
  const alone = (await list(lea, 'workbench_change_item', [give(keys[1])])).data;
  assert.equal(await mails(), 2, 'the same email');
  assert.deepEqual({ ...alone, key: '', done: alone.done.replace(keys[1], '') }, { ...single, key: '', done: single.done.replace(keys[0], '') });
  assert.match(single.done, /Sam Second was told\.$/);
  const two = await many(lea, 'workbench_change_item', [give(keys[2]), give(keys[3])]);
  assert.ok(two.did.every((x) => /was told in their Inbox\.$/.test(x.done)), J(two));
  assert.equal(await mails(), 2, 'no email for a list');
});

await test('a list that is too heavy is refused before anything happens', async () => {
  const steps = (n) => Array.from({ length: n }, (_, i) => `step ${i}`);
  const before = await one('select count(*)::int c from pm_checklist');
  for (const l of [items.map((id) => ({ id, changes: { add_steps: steps(3) } })), items.slice(0, 2).map((id) => ({ id, changes: { add_steps: steps(31) } })), items.slice(0, 4).map((id) => ({ id, changes: { done_means: 'x'.repeat(16000) } }))]) {
    const r = await list(mel, 'workbench_change_item', l);
    assert.match(r.error ?? J(r), /too much for one list, so nothing was changed.*smaller parts/);
  }
  assert.deepEqual(await one('select count(*)::int c from pm_checklist'), before);
  assert.equal((await many(mel, 'workbench_change_item', items.map((id) => ({ id, changes: { add_steps: steps(2) } })))).did.length, 25, 'fifty steps are fine');
  assert.ok((await list(mel, 'workbench_change_item', [{ id: items[0], changes: { add_steps: steps(50) } }])).data, 'one item is as before');
});

await test('older than 180 days isn\'t shown, whether it was cleaned up or not', async () => {
  await db.query('delete from ai_log');
  await db.query(`insert into ai_log (user_id, client_id, tool, level, ok, about, at) select $1, 'client-ai', x.tool, x.level, true, x.about, now() - x.age::interval from (values
    ('update_item', 'act', '{item MP-1}'::text[], '181 days'), ('update_item', 'act', '{item MP-2}', '179 days'), ('search', 'read', '{}', '181 days'), ('search', 'read', '{}', '179 days')) x(tool, level, about, age)`, [sam]);
  const seen = await t.by(sam, 'ai_log_recent');
  assert.deepEqual([seen.changes.length, seen.looked.length, seen.mine.length], [1, 1, 2], J(seen));
  assert.equal(seen.changes[0].about[0].number, 'MP-2');
  assert.equal((await t.by(sam, 'ai_my_changes', {})).length, 1);
  await db.query('insert into ai_made (user_id, what, at) values ($1, \'old\', now() - interval \'11 minutes\')', [sam]);
  await t.good(mel, 'whoami', {});
  assert.equal((await one('select count(*)::int c from ai_made where what = \'old\'')).c, 0, 'the mark of a new thing goes at anybody\'s next call');
});

await test('"abilities" says which take a list', async () => {
  const find = async (q) => (await t.good(mel, 'abilities', { q })).abilities[0];
  assert.match((await find('record_watch')).list, /25/);
  assert.equal((await find('workbench_archive')).list, undefined);
  assert.equal((await t.good(mel, 'abilities', { q: 'what did my ai change yesterday' })).abilities.some((x) => x.name === 'my_ai_changes'), true);
});

await test('the website can\'t get in through these functions', async () => {
  await assert.rejects(t.by(mel, 'ai_many_begin', 1, '{}', false), /Only from a list/);
  assert.equal((await t.by(mel, 'ai_begin', 'do', J({ name: 'record_watch', list: [{}] }))).code, 'not_connected');
  await db.query('delete from ai_log');
  assert.match((await keeps(mel, 'do', { name: 'record_watch', list: 'null' })).error, /"list"/);
  assert.deepEqual((await all('select code, ok from ai_log')), [{ code: 'bad_args', ok: false }], 'refused, written down and counted');
});

await db.close();
done();
