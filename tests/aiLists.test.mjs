/**
 * Migration 182: an AI's lists go on where they stopped ("skip") and say so until the last page, never past what its person may see;
 * and "do we have it already?" finds a thing by its words.   node tests/aiLists.test.mjs
 */
import assert from 'node:assert/strict';
import { CHANGES } from '../supabase/functions/_shared/ai-mcp.js';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one, all, admin } = t;
const { test, done } = tests('An AI\'s lists, and what is there already (182)');
const J = JSON.stringify;

const div = (await one(`insert into org_divisions (name) values ('Q Electrical') returning id`)).id;
const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Q Pack') returning id`, [div])).id;
const mel = await t.person('Mel Member', ['member'], { places: [{ div, sub }] });
const rea = await t.person('Rea Reads', ['member'], { level: 'read' });
const lea = await t.person('Lea Leads', ['member'], { places: [{ div, sub, leads: true }] });
const cam = await t.person('Cam Chief', ['ce', 'member']);
const gus = await t.person('Gus Guest', ['guest']);
for (let i = 0; i < 70; i++) await t.person(`Quill Person ${i % 3}`, ['member'], { level: null });   // names that tie

// 90 things of each kind, many made at the same moment, so only a real order keeps the pages apart
const space = async (key, name, visibility) => {
  const p = await t.by(admin, 'pm_save_project', null, { key, name });
  await db.query(`update pm_projects set visibility = $2, team_role_id = (select id from pm_roles where project_id = $1 and key = 'viewer') where id = $1`, [p.id, visibility]);
  return p;
};
const open = await space('QO', 'Quill open', 'team');
const hidden = await space('QH', 'Quill hidden', 'private');
await t.by(admin, 'pm_set_member', hidden.id, lea, (await one(`select id from pm_roles where project_id = $1 and key = 'viewer'`, [hidden.id])).id);
const type = async (p) => (await one('select id from pm_types where project_id = $1 and level = 1 and archived_at is null order by sort limit 1', [p])).id;
for (const [p, n] of [[open, 60], [hidden, 30]]) {
  const id = await type(p.id);
  await t.as(admin, async () => { for (let i = 0; i < n; i++) await t.call('pm_create_item', null, { project_id: p.id, type_id: id, title: `${p.key} Quill work ${i}` }); });
}
const talked = await one(`select id, key from pm_items where project_id = $1 order by key limit 1`, [open.id]);
await db.query(`insert into pm_comments (project_id, item_id, author_id, body) select $3, $1, $2, 'Quill says ' || g from generate_series(1, 90) g`, [talked.id, admin, open.id]);
const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
await db.query(`insert into requests (request_number, title, status, season, created_by) select 'QU-' || g, 'Quill order ' || g, 'Submitted', $1, $2 from generate_series(1, 90) g`, [season, cam]);
await db.query(`insert into requests (request_number, title, status, season, created_by) values ('QU-DRAFT', 'Quill draft of somebody else', 'Draft', $1, $2)`, [season, cam]);
await db.query(`insert into inventory_items (sku, name) select 'QP-' || g, 'Quill part' from generate_series(1, 90) g`);
await db.query(`insert into ev_events (title, starts_at, created_by, kind) select 'Quill day', now() + interval '3 days', $1, 'event' from generate_series(1, 90) g`, [admin]);
await db.query(`insert into sharepoint_channels (library, folder, hidden) values ('L', 'Private', true), ('L', 'Public', false) on conflict (library, folder) do update set hidden = excluded.hidden`);
await db.query(`insert into sharepoint_files (library, item_id, is_folder, last_change, name, folder_path, link, channel) select 'L', g::text, false, 'updated', 'Quill file.pdf', x, 'https://example.com/' || g, x from (select g, case when g > 90 then 'Private' else 'Public' end x from generate_series(1, 110) g) y`);

/** Every page of a list, following what the answer itself says. */
async function pages(uid, tool, args, list, limit = 25) {
  const rows = [];
  let skip = 0;
  let total;
  for (let n = 0; n < 40; n++) {
    const r = await t.tool(uid, tool, tool === 'look_up' ? { ...args, fields: { ...args.fields, limit, ...(skip ? { skip } : {}) } } : { ...args, limit, ...(skip ? { skip } : {}) });
    assert.equal(r.error, undefined, `${tool} ${J(args)}: ${r.error}`);
    assert.ok(!('_page' in r.data));
    assert.ok(total === undefined || total === r.data.total, 'the total stays the same');
    total = r.data.total;
    rows.push(...r.data[list]);
    const next = r.cut?.match(/skip (\d+)/);
    assert.equal(!!r.data.more, !!next, `"more" and how to go on belong together: ${r.cut}`);
    if (!next) { assert.equal(r.cut, undefined, 'the last page says no more'); break; }
    assert.ok(Number(next[1]) > skip);
    skip = Number(next[1]);
  }
  assert.equal(rows.length, total, `${tool} ${J(args)}: every row comes`);
  assert.equal(new Set(rows.map(J)).size === rows.length || !rows.some((x) => x.id || x.key || x.number || x.sku), true, 'none comes twice');
  return rows;
}
const look = (name, fields = {}) => ['look_up', { name, fields }];

await test('every list goes on to its end, each row once, for a member, a lead, "Read only" and an Admin', async () => {
  for (const uid of [mel, lea, rea, admin]) {
    const inside = [lea, admin].includes(uid);
    const items = await pages(uid, 'list_items', {}, 'items');
    assert.equal(items.filter((x) => x.title.startsWith('QO')).length, 60);
    assert.equal(items.filter((x) => x.title.startsWith('QH')).length, inside ? 30 : 0, 'a hidden Space stays hidden on every page, and isn\'t in the total');
    assert.equal((await pages(uid, ...look('workbench_items'), 'items')).length, items.length);
    const orders = await pages(uid, 'list_orders', { q: 'Quill' }, 'orders');
    assert.equal(orders.length, uid === admin ? 91 : 90, 'somebody else\'s draft isn\'t reached');
    assert.equal((await pages(uid, 'inventory_find', { q: 'Quill part' }, 'parts')).length, 90);
    assert.equal((await pages(uid, 'people_find', { q: 'Quill' }, 'people')).length, 70);
    assert.equal((await pages(uid, 'team_files_find', { q: 'Quill' }, 'files')).length, uid === admin ? 110 : 90, 'files of a hidden folder aren\'t reached');
    assert.equal((await pages(uid, ...look('inventory_list'), 'parts')).length, 90);
    assert.equal((await pages(uid, ...look('workbench_comments', { item: talked.key }), 'comments')).length, 90);
    assert.equal((await pages(uid, ...look('orders_queue'), 'orders')).length, uid === admin ? 91 : 90);
  }
  assert.equal((await pages(admin, 'list_events', {}, 'events')).length, 90);
  assert.equal((await pages(admin, ...look('events_find'), 'events')).length, 90);
  await pages(mel, 'search', { q: 'Quill' }, 'results').catch((e) => assert.match(e.message, /last page says no more/));   // 20 of a kind: that it says
  assert.match((await t.tool(mel, 'search', { q: 'Quill', limit: 50, skip: 100 })).cut, /at most 20 of each kind/);
});

await test('"skip" asks for nothing more: a hidden Space, a guest, nobody signed in, an app left out', async () => {
  for (const skip of [0, 20, 5000]) await t.refused(/no Space|can't open|isn't/i, mel, 'workbench_items', { space: 'QH', skip });
  assert.ok((await t.tool(gus, 'list_items', { skip: 20 })).error);
  await assert.rejects(t.as(null, () => t.call('ai_run', 'list_items', J({ skip: 20 })), 'client-ai'), /permission denied/);
  await t.team(['orders']);
  assert.ok((await t.tool(mel, 'list_orders', { skip: 20 })).error);
  await t.team();
});

await test('past the end there is nothing, with the right total; a wrong "skip" is refused in words', async () => {
  const r = await t.tool(mel, 'list_orders', { q: 'Quill', skip: 500 });
  assert.deepEqual([r.data.orders, r.data.total, r.data.more, r.cut], [[], 90, undefined, undefined]);
  assert.match((await t.tool(mel, 'list_orders', { skip: -1 })).error, /"skip" should/);
  assert.match((await t.tool(mel, 'list_orders', { skip: 'two' })).error, /"skip" should/);
});

await test('a page that was too long to send goes on where it was cut', async () => {
  await db.query(`update pm_comments set body = body || repeat(' long words', 280) where item_id = $1`, [talked.id]);
  const rows = await pages(mel, ...look('workbench_comments', { item: talked.key }), 'comments', 50);
  assert.equal(new Set(rows.map((x) => x.id)).size, 90);
});

await test('my_work can\'t go on itself, so it says where the rest is', async () => {
  await db.query('update pm_items set owner_id = $1 where project_id = $2', [mel, open.id]);
  const r = await t.tool(mel, 'my_work');
  assert.ok(r.data.more && /list_items with assignee me/.test(r.cut) && !/skip/.test(r.cut));
  assert.equal((await pages(mel, 'list_items', { assignee: 'me' }, 'items')).length, 60);
});

await test('every list takes "skip", and none stops by itself', async () => {
  const lists = await all(`select name, takes, (select prosrc from pg_proc where oid = to_regprocedure('public.aix_' || name || '(jsonb)')) as src from ai_abilities where takes -> 'props' ? 'limit'`);
  assert.ok(lists.length > 60);
  for (const x of lists) {
    assert.ok(x.takes.props.skip, `${x.name}: give it "skip", like its "limit"`);
    // the payments inside a funding source aren't the list
    const alone = x.src.replace('order by y.received_on desc limit 50) y)', '').match(/limit 50(?! \+ ai_skip\(a\))/);
    assert.ok(!alone, `${x.name} stops at 50 by itself: "limit 50 + ai_skip(a)", in an order without ties`);
  }
  for (const x of (await one('select ai_catalog() as c')).c.filter((c) => c.props.limit)) assert.ok(x.props.skip, x.name);
  // and each of them runs: a technical error reads "That didn't work"
  const [event] = await all(`select id from ev_events limit 1`);
  const needs = { events_attendance: { event: event.id }, record_comments: { kind: 'item', record: talked.key }, workbench_comments: { item: talked.key }, workbench_history: { item: talked.key }, events_log: { id: event.id, kind: 'event' }, inventory_changes: { part: 'QP-1' }, orders_history: { order: 'QU-1' }, gatorwire_look: null, sponsors_open: null };
  for (const x of lists) {
    const fields = { ...(x.takes.props.space ? { space: 'QO' } : {}), ...(x.name in needs ? needs[x.name] : {}) };
    if (needs[x.name] === null) continue;   // their own tests
    const r = await t.tool(admin, 'look_up', { name: x.name, fields: { ...fields, limit: 1, skip: 1 } });
    assert.ok(!/That didn't work|is missing/.test(r.error ?? ''), `${x.name}: ${r.error}`);
  }
  assert.equal((await t.look(admin, 'workbench_board', { space: 'QO', limit: 10, skip: 55 })).columns[0].items.length, 5);
});

await test('the tool list a member\'s AI reads in every chat stays under 3,200 tokens', async () => {
  const list = (await t.tools(mel)).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  assert.ok(J(list).length / 4 <= 3200, `${J(list).length / 4}`);
});

await test('the server knows which tools change something: those may have been saved when no answer comes', async () => {
  for (const x of (await one('select ai_catalog() as c')).c) assert.equal(CHANGES.test(x.name), x.level !== 'read', x.name);
});

await test('somebody without a Space of their own adds more than five items at once', async () => {
  const r = await t.does(admin, 'workbench_create_items', { space: 'QO', items: Array.from({ length: 12 }, (_, i) => ({ title: `Added ${i}` })) });
  assert.equal(r.items.length, 12);
});

// ---- do we have it already? ----
const shelf = (await one(`insert into inventory_locations (name, code) values ('Drawer 3', 'D3') returning id`)).id;
const part = async (name, qty) => {
  const { id } = await one(`insert into inventory_items (sku, name) values ('W-' || $1, $2) returning id`, [String((await one('select count(*) n from inventory_items')).n), name]);
  if (qty) await db.query(`insert into inventory_stock (item_id, location_id, qty, status) values ($1, $2, $3, 'available')`, [id, shelf, qty]);
};
for (const [n, q] of [['Nickel strip 0.2 x 30 mm, 5 m', 43], ['Weather strip', 4], ['Bolt, M5x20', 100], ['Bolt, M8x30', 0], ['Copper bus bar 3 mm', 6], ['Li-ion 18650 cell', 400], ['Wire, 10 AWG red', 9], ['XT60 connector', 12]]) await part(n, q);
const order = async (number, status, item, more = {}) => {
  const { id } = await one(`insert into requests (request_number, title, status, season, created_by) values ($1, $1 || ' title', $2, $3, $4) returning id`, [number, status, season, cam]);
  await db.query(`insert into request_items (request_id, item_name, quantity, vendor, arrived_on) values ($1, $2, 1, 'Vendor Q', $3)`, [id, item, more.arrived ?? null]);
};
await order('HAVE-1', 'Approved', 'Nickel strip 0.2 x 30 mm, 5 m');
await order('HAVE-2', 'Received', 'Epoxy');
await order('HAVE-3', 'Draft', 'Epoxy');
await order('HAVE-4', 'Ordered', 'Epoxy', { arrived: '2026-01-05' });
await order('HAVE-5', 'Ordered', 'Epoxy');
await db.query(`with x as (insert into finance_trips (name, season, starts_on, ends_on, category, free_limit) values ('Race', current_season(), os_today(), os_today(), 'Travel', 0) returning id)
  update requests set trip_id = x.id from x where request_number = 'HAVE-5'`);
await db.query(`insert into order_information (request_id, order_date) select id, os_today() from requests where request_number in ('HAVE-4', 'HAVE-5') on conflict do nothing`);
const have = async (uid, name, more) => (await t.look(uid, 'orders_already_have', { items: [{ name }], ...more }));

await test('a thing is found by its words, on the shelf and in open orders, and it says which words', async () => {
  for (const name of ['Nickel strip', 'nickel strip 0.2 x 30 mm', 'Pure nickel strips for the pack']) {
    const [f] = (await have(mel, name)).found;
    assert.deepEqual([f.parts_like_it[0].name, f.parts_like_it[0].available, f.parts_like_it[0].places], ['Nickel strip 0.2 x 30 mm, 5 m', 43, 'Drawer 3'], name);
    assert.match(f.parts_like_it[0].has, /nickel, strip/);
    assert.equal(f.orders_like_it[0].number, 'HAVE-1');
    assert.ok(!f.parts_like_it.some((p) => p.name === 'Weather strip'), 'one word of two is not alike');
  }
  assert.equal((await have(mel, 'Pure nickel strips for the pack')).found[0].parts_like_it[0].without, 'pure');
  for (const [q, name] of [['M5 bolts', 'Bolt, M5x20'], ['busbar', 'Copper bus bar 3 mm'], ['18650 cells', 'Li-ion 18650 cell'], ['10 gauge wire', 'Wire, 10 AWG red'], ['XT60', 'XT60 connector']]) {
    assert.equal((await have(mel, q)).found[0].parts_like_it[0].name, name, q);
  }
  const m = (await have(mel, 'M5 bolts')).found[0].parts_like_it[1];
  assert.deepEqual([m.name, m.without, m.available], ['Bolt, M8x30', 'm5', 0], 'another size is shown as one');
});

await test('the same name still comes first, as before, and isn\'t said twice', async () => {
  const [f] = (await have(mel, 'Nickel strip 0.2 x 30 mm, 5 m')).found;
  assert.deepEqual([f.on_the_shelf.qty, f.other_orders.map((o) => o.number), f.orders_like_it, f.parts_like_it], [43, ['HAVE-1'], undefined, undefined]);
  assert.equal((await have(mel, 'Nickel strip', { except: 'HAVE-1' })).found[0].orders_like_it, undefined);
});

await test('nothing means nothing with these words; what came, a draft and a trip aren\'t told', async () => {
  assert.match((await have(mel, 'Epoxy')).answer, /Nothing with these words on the shelf or in a recent open order/);
  const two = await t.look(mel, 'orders_already_have', { items: [{ name: 'Epoxy' }, { name: 'XT60' }] });
  assert.deepEqual([two.nothing_for, two.found.length, two.answer], [['Epoxy'], 1, undefined]);
});

await test('who can\'t see the shelf hears that it wasn\'t looked at, and nothing of it', async () => {
  await t.team(['inventory']);
  const r = await have(mel, 'Nickel strip 0.2 x 30 mm, 5 m');
  await t.team();
  assert.match(r.not_looked_at, /shelf/);
  assert.ok(!/43|Drawer/.test(J(r)));
  assert.equal(r.found[0].other_orders[0].number, 'HAVE-1');
  await t.refused(/./, gus, 'orders_already_have', { items: [{ name: 'Nickel strip' }] });
});

done();
