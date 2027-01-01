/**
 * An AI finds what it looks for (…_ai_finds.sql): "abilities" with the everyday tools and other words for a thing, "search" and
 * "team_files_find" with a second look, and nobody is offered or shown what isn't theirs.   node tests/aiFinds.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one, all, admin } = t;
const { test, done } = tests('An AI finds what it looks for');
const J = JSON.stringify;

const div = (await one(`insert into org_divisions (name) values ('F Electrical') returning id`)).id;
const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'F Pack') returning id`, [div])).id;
const mel = await t.person('Mel Member', ['member'], { places: [{ div, sub }] });
const lea = await t.person('Lea Leads', ['member', 'subsystem_lead'], { places: [{ div, sub, leads: true }] });
const rea = await t.person('Rea Reads', ['member'], { level: 'read' });
const gus = await t.person('Gus Guest', ['guest']);

const find = (who, q, app) => t.good(who, 'abilities', { ...(q ? { q } : {}), ...(app ? { app } : {}) });
/** Every name an answer offers. */
const names = (r) => [...r.abilities.map((x) => x.name), ...(r.others ?? []).map((x) => x.split(' ')[0])];
const offers = async (who, q, app) => names(await find(who, q, app));

await test('an everyday tool is found too, by other forms of a word and by what people call it', async () => {
  for (const [q, name] of [['assigning tasks', 'update_item'], ['where is the torque wrench', 'inventory_find'], ['rsvp for a meeting', 'answer_event'], ['repay a teammate for a purchase', 'orders_bought_add']]) assert.ok((await offers(mel, q)).includes(name), q);
  const r = await find(mel, 'assign a task');
  const shown = [...r.abilities, ...(r.others ?? [])];
  assert.ok(shown.some((x) => x.use === 'a tool of its own' || /\(tool\): /.test(x)), 'and it says that it is a tool: ' + J(r));
});

await test('two in full, eight in a line, and how many are left; a name gives that one alone', async () => {
  const r = await find(admin, 'change something about an order');
  assert.deepEqual([r.abilities.length, r.others.length], [2, 8]);
  assert.match(r.says, /\d+ more/);
  const own = await find(mel, 'people_open');
  assert.deepEqual([names(own), own.says], [['people_open'], undefined]);
});

await test('an app by the word people use for it; a word that is no app is looked for', async () => {
  const money = (await find(admin, '', 'finance')).apps;
  assert.deepEqual(Object.keys(money), ['finances']);
  assert.match(money.finances, /budget_summary.*finances_budget/);
  assert.deepEqual((await find(admin, '', 'Finances')).apps, money);
  assert.ok((await offers(mel, 'pin', 'wiring')).every((x) => x.startsWith('gatorwire_')));
  assert.ok((await offers(mel, 'names', 'sharepoint')).includes('team_files_find'));
  assert.ok((await offers(mel, '', 'timeline')).includes('workbench_timeline'));
});

await test('nobody is offered what they could not use', async () => {
  const refusing = ['budget_summary', 'request_role_change', 'request_setting_change', 'request_order_decision'];
  const asked = ['how much budget is left', 'make someone a lead', 'change a setting of the site', 'approve or reject an order', 'delete a sponsor', 'accept a new member', 'add a wire', 'cad folder', 'comment on it', 'mark a task as done'];
  for (const who of [mel, lea, rea]) {
    const tools = new Set((await t.tools(who)).map((x) => x.name));
    const may = new Set((await t.as(who, () => db.query(`select b ->> 'name' as name from jsonb_array_elements(ai_abilities_open() -> 'rows') b where ai_may(b)`), 'client-ai')).rows.map((x) => x.name));
    for (const q of asked) for (const n of await offers(who, q)) {
      assert.ok(tools.has(n) || may.has(n), `${q}: ${n}`);
      assert.ok(!refusing.includes(n), `${q}: ${n}`);
    }
  }
  assert.ok((await offers(admin, 'approve or reject an order')).includes('request_order_decision'));
  assert.ok((await offers(admin, 'how much budget is left')).includes('budget_summary'));
  assert.ok((await offers(admin, 'change the role of a person')).includes('request_role_change'));
});

await test('deciding an order is offered to a member whose turn it is', async () => {
  const was = (await one(`select pg_get_functiondef('requests_waiting()'::regprocedure) d`)).d;
  await db.exec(`create or replace function public.requests_waiting() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$ select jsonb_build_object('x', jsonb_build_object('mine', auth.uid() = '${mel}', 'can', '[]'::jsonb)) $$`);
  assert.ok((await offers(mel, 'approve or reject an order')).includes('request_order_decision'));
  assert.ok(!(await offers(lea, 'approve or reject an order')).includes('request_order_decision'));
  await db.exec(was);
});

await test('a level, an app that was left out, a guest and nobody at all', async () => {
  const read = await find(rea, 'mark my task as done');
  assert.ok(!names(read).includes('update_item'));
  assert.match(read.higher, /with such words needs? a higher level/);
  await t.team(['projects', 'files']);
  const off = J(await find(mel, 'find a task or a file'));
  assert.doesNotMatch(off, /update_item|list_items|workbench_|team_files_find/);
  await t.team();
  await t.refused(/./, gus, 'abilities', { q: 'task' }).catch(async () => assert.ok((await t.tool(gus, 'abilities', { q: 'task' })).error));
  for (const fn of [`ai_findable()`, `ai_find_words('x')`, `ai_loose('x')`, `ai_tool_may('{}')`, `ai_abilities_find('{"q":"task"}')`]) await assert.rejects(t.as(null, () => db.query(`select * from ${fn}`)), fn);
});

await test('the extra words are for tools that are there', async () => {
  assert.deepEqual(await all(`select tool from ai_tool_words() where tool not in (select x ->> 'name' from jsonb_array_elements(ai_catalog()) x)`), []);
});

// ---- search and files -------------------------------------------------------------------------------------------------------

const space = async (key, name, visibility) => {
  const p = await t.by(admin, 'pm_save_project', null, { key, name });
  await db.query(`update pm_projects set visibility = $2, team_role_id = (select id from pm_roles where project_id = $1 and key = 'viewer') where id = $1`, [p.id, visibility]);
  return p;
};
const open = await space('FO', 'Finding open', 'team');
const hidden = await space('FH', 'Finding hidden', 'private');
const item = async (p, title) => t.as(admin, async () => t.call('pm_create_item', null, { project_id: p.id, title, type_id: (await one('select id from pm_types where project_id = $1 and level = 1 and archived_at is null order by sort limit 1', [p.id])).id }));
await item(open, 'Quarzbox mounts, final welds');
await item(hidden, 'Quarzbox secret welds');
for (let i = 0; i < 25; i++) await item(open, `Filling ${i}`);
await db.query(`insert into sharepoint_channels (library, folder, hidden) values ('F', 'Electrical', false), ('F', 'Leads', true) on conflict (library, folder) do update set hidden = excluded.hidden`);
await db.query(`insert into sharepoint_files (library, item_id, is_folder, last_change, name, folder_path, link, channel) values
  ('F', '1', false, 'updated', 'Quarzplan wiring.pdf', 'Electrical/Batteries', 'https://example.com/1', 'Electrical'), ('F', '2', false, 'updated', 'Quarzplan salaries.pdf', 'Leads/Batteries', 'https://example.com/2', 'Leads'),
  ('F', '3', false, 'deleted', 'Quarzplan wires old.pdf', 'Electrical/Batteries', 'https://example.com/3', 'Electrical')`);

await test('"search" looks again with the beginnings of the words, and says so; a hidden Space stays hidden', async () => {
  const mine = await t.good(mel, 'search', { q: 'the task for welding the quarzbox' });
  assert.deepEqual([mine.results.map((x) => x.title.split(' · ')[1]), mine.looked_for], [['Quarzbox mounts, final welds'], 'weld quarzbox']);
  assert.equal((await t.good(admin, 'search', { q: 'the task for welding the quarzbox' })).total, 2);
  const other = await t.good(mel, 'search', { q: 'secret welding' });   // 186: the closest they may see, and no word of the hidden one
  assert.deepEqual(other.results.map((x) => [x.title.split(' · ')[1], x.missing]), [['Quarzbox mounts, final welds', 'secret']]);
  assert.equal((await t.good(mel, 'search', { q: 'welds quarzbox' })).looked_for, undefined, 'the words as typed come first');
});

await test('a file by its folder and other forms of a word, never one of a hidden channel, nor that there is one', async () => {
  const f = await t.good(mel, 'team_files_find', { q: 'battery files quarzplans about wiring' });
  assert.deepEqual(f.files.map((x) => x.name), ['Quarzplan wiring.pdf']);
  assert.match(f.looked_for, /folders/);
  assert.deepEqual((await t.good(mel, 'team_files_find', { q: 'battery salaries' })).files, []);
  assert.equal((await t.good(admin, 'team_files_find', { q: 'battery salaries' })).total, 1);
  assert.match((await t.good(mel, 'search', { q: 'quarzplan wiring' })).says, /team_files_find/);
  assert.equal((await t.good(mel, 'search', { q: 'quarzplan salaries' })).says, undefined);
  await t.team(['files']);
  assert.equal((await t.good(mel, 'search', { q: 'quarzplan wiring' })).says, undefined);
  await t.team();
});

await test('a board and a sponsor\'s history say how to go on, until the end', async () => {
  const board = (skip) => t.tool(mel, 'look_up', { name: 'workbench_board', fields: { space: 'FO', limit: 20, skip } });
  const first = await board(0);
  assert.match(first.cut, /skip 20 /);
  assert.equal(first.data._page, undefined);
  assert.equal((await board(20)).cut, undefined);
  const { id } = await one(`insert into sponsor_cards (name, stage, season, position, sponsor_key) select 'Quarz Metals', (select key from ai_stages() order by n limit 1), value ->> 'season', 1, 'quarz' from app_settings where key = 'general' returning id`);
  await db.query(`insert into sponsor_activity (card_id, kind, body, actor_name) select $1, 'comment', 'Note ' || g, 'x' from generate_series(1, 20) g`, [id]);
  const story = (skip) => t.tool(admin, 'look_up', { name: 'sponsors_open', fields: { sponsor: id, skip } });
  assert.match((await story(0)).cut, /skip 15 /);
  const last = await story(15);
  assert.deepEqual([last.cut, last.data.more], [undefined, undefined]);
});

await test('the Treasurer reads "to order" and "already sent", by the steps in Finances; without Finances all are to order', async () => {
  const tia = await t.person('Tia Treasurer', ['member', 'treasurer']);
  const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
  await db.query(`update app_settings set value = '{"steps": [{"key": "to_submit", "counts": "pipeline"}, {"key": "x_early", "counts": "pipeline"}, {"key": "sent", "counts": "pipeline"}, {"key": "x_late", "counts": "pipeline"}, {"key": "ordered", "counts": "spent"}]}' where key = 'ledger'`);
  for (const [i, step] of ['to_submit', 'x_early', 'sent', 'x_late', 'dept_approved'].entries()) {
    const { id } = await one(`insert into requests (request_number, title, status, season, created_by) values ($1, 'Thing', 'Approved', $2, $3) returning id`, [`TB-${i}`, season, mel]);
    await db.query('delete from finance_purchases where request_id = $1', [id]);
    await db.query(`insert into finance_purchases (season, description, request_id, dept_status) values ($1, 'Thing', $2, $3)`, [season, id, step]);
  }
  await db.query(`insert into requests (request_number, title, status, season, created_by) values ('TB-9', 'Thing', 'Ordered', $1, $2)`, [season, mel]);
  const lines = async () => (await t.look(tia, 'inbox_waiting', { limit: 50 })).waiting.filter((x) => x.kind === 'queue');
  const line = async () => (await lines()).find((x) => /to order|sent/.test(x.what));
  assert.deepEqual([(await line()).what, (await line()).how_many], ['2 requests to order, 3 already sent', 2]);
  assert.ok((await lines()).some((x) => x.what === '1 order on the way' && /On the way$/.test(x.note)));
  await t.team(['finances']);
  assert.equal((await line()).what, '5 requests to order');
  await t.team();
});

done();
