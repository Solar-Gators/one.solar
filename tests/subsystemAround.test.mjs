/**
 * What the site has about one subsystem (migration 131), in one read. Each person gets only what the apps already show them.
 *
 *   node tests/subsystemAround.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`); process.exitCode = 1; }
}
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const around = (uid, subs, rows = 5) => as(uid, async () => (await one('select subsystem_around($1, $2) r', [subs, rows])).r);
let n = 0;
async function person(name, role) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `sa${n}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, role]);
  return id;
}
const admin = await person('Ada Admin', 'admin'), lead = await person('Lia Lead', 'subsystem_lead'), mem = await person('Mel Member', 'member'), guest = await person('Gus Guest', 'guest');
const div = (await one(`insert into org_divisions (name) values ('SA / Mech') returning id`)).id;
const sub = async (name) => (await one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [div, name])).id;
const pack = await sub('SA Pack'), seat = await sub('SA Seat');
for (const [u, l] of [[lead, true], [mem, false]]) await db.query(`insert into person_org (user_id, division_id, subsystem_id, leads) values ($1, $2, $3, $4)`, [u, div, pack, l]);
const season = (await one('select current_season() s')).s;
const order = (title, status, s = 'SA Pack', by = mem) => one(`insert into requests (title, status, subsystem, requester, created_by, season) values ($1, $2, $3, 'Mel Member', $4, $5) returning id`, [title, status, s, by, season]);

await test('nothing there yet: every part answers, with zero', async () => {
  const r = await around(mem, [pack]);
  for (const part of ['work', 'orders', 'files']) assert.equal(r[part].count, 0, part);
  assert.equal(r.people.count, 2);
  assert.deepEqual(r.people.leads, ['Lia Lead']);
});
await test('orders: what is still coming first, no drafts, no other subsystem', async () => {
  await order('Got it', 'Received'); await order('On its way', 'Ordered'); await order('Asked for', 'Submitted'); await order('My draft', 'Draft'); await order('Seat foam', 'Ordered', 'SA Seat');
  const { orders } = await around(mem, [pack]);
  assert.deepEqual(orders.rows.map((o) => o.title), ['On its way', 'Asked for', 'Got it']);
  assert.deepEqual([orders.count, orders.coming, orders.waiting], [3, 1, 1]);
  assert.equal((await around(mem, [pack, seat])).orders.count, 4, 'a division is its subsystems together');
  assert.equal((await around(mem, [pack], 1)).orders.rows.length, 1);
});
await test('orders that only name the division: the budget line decides, else they are the whole division\'s', async () => {
  const line = (title, budget, s = 'SA-Mech') => db.query(`insert into requests (title, status, subsystem, requester, created_by, season, data) values ($1, 'Ordered', $2, 'Mel Member', $3, $4, $5)`, [title, s, mem, season, { budget_line: budget }]);
  await line('Cells', 'SA Pack'); await line('Shop rags', 'SA-Mech'); await line('Elsewhere', 'Other', 'Other division');
  const { orders } = await around(mem, [pack], 20);
  assert.deepEqual([orders.count, orders.named, orders.wide, orders.division], [4, 3, 1, 'SA / Mech']);
  assert.deepEqual([orders.rows.at(-1).title, orders.rows.at(-1).wide], ['Shop rags', 'SA / Mech'], 'the division\'s come last and say so');
  assert.ok(orders.rows.some((o) => o.title === 'Cells' && !o.wide));
  assert.equal((await around(mem, [seat], 20)).orders.count, 1, 'another subsystem\'s budget line is not its own');
  const all = (await around(mem, [pack, seat], 20)).orders;
  assert.deepEqual([all.count, all.wide], [6, 0], 'the division\'s own page counts them all');
});
await test('work: late first, done left out', async () => {
  const p = await one(`select p.id, p.key from pm_projects p where p.subsystem_id = $1`, [pack]);
  assert.ok(p, 'a subsystem has its own Space');
  const st = async (c) => (await one(`select s.id, s.workflow_id from pm_statuses s join pm_types t on t.workflow_id = s.workflow_id where s.category = $1 limit 1`, [c]));
  let seq = 900;
  const item = async (title, c, due) => { const s = await st(c), t = await one(`select id from pm_types where workflow_id = $1 limit 1`, [s.workflow_id]); await db.query(`insert into pm_items (project_id, type_id, seq, key, title, status_id, category, owner_id, due_date) values ($1, $2, $3, $4, $5, $6, $7, $8, os_today() + $9::int)`, [p.id, t.id, ++seq, `${p.key}-${seq}`, title, s.id, c, mem, due]); };
  await item('Soon', 'todo', 5); await item('Late one', 'doing', -3); await item('Finished', 'done', -9);
  const { work } = await around(mem, [pack]);
  assert.deepEqual(work.rows.map((w) => w.title), ['Late one', 'Soon']);
  assert.deepEqual([work.count, work.late, work.space, work.rows[0].who], [2, 1, p.key, 'Mel Member']);
});
await test('team files: its own channel, never a hidden one', async () => {
  await db.query(`insert into sharepoint_channels (library, folder, division_id, subsystem_id, hidden) values ('Documents', 'SA 1 Pack', $1, $2, false), ('Documents', 'SA 2 Secret', $1, $2, true)`, [div, pack]);
  const cols = (await db.query(`select column_name from information_schema.columns where table_name = 'sharepoint_files' and is_nullable = 'NO' and column_default is null and is_generated = 'NEVER'`)).rows.map((r) => r.column_name);
  for (const [id, folder] of [['a', 'SA 1 Pack'], ['b', 'SA 2 Secret']]) {
    const row = { library: 'Documents', item_id: id, name: `${id}.docx`, folder_path: `Shared Documents/${folder}/`, link: `https://x.sharepoint.com/${id}`, modified_at: '2026-01-01' };
    for (const c of cols) row[c] ??= '';
    const gen = (await one(`select is_generated g from information_schema.columns where table_name = 'sharepoint_files' and column_name = 'channel'`)).g;
    if (gen === 'NEVER') row.channel = folder;
    const k = Object.keys(row);
    await db.query(`insert into sharepoint_files (${k.join(', ')}) values (${k.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
  }
  const { files } = await around(mem, [pack]);
  assert.deepEqual([files.rows.map((f) => f.name), files.channels], [['a.docx'], ['SA 1 Pack']]);
});
await test('budget only for people who can see Finances; guests get nothing', async () => {
  assert.ok(!('budget' in await around(mem, [pack])));
  assert.ok('budget' in await around(admin, [pack]));
  await assert.rejects(around(guest, [pack]), /Only for people on the team/);
  await assert.rejects(around(null, [pack]), /permission denied/);
});
console.log(`${passed} passed`);
