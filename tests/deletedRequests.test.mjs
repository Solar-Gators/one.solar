/**
 * A request the Treasurer deletes goes to Recently deleted and comes back as it was (192): its rows, comments, and what pointed at it.
 * Only who may delete one sees it or puts it back, as before.
 *
 *   node tests/deletedRequests.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiTeam, tests } from './support/ai-team.mjs';
import { MIGRATIONS_DIR, migrationFiles, migrationNumber } from './support/supabase-stub.mjs';

const file = migrationFiles().find((f) => f.includes('money_leftovers'));
const { test, done } = tests('Deleted requests come back (192)');
const TABLES = ['request_items', 'approvals', 'order_information', 'request_events', 'cost_changes', 'finance_purchases', 'attachments', 'request_watchers'];
const FORM = { requester: 'Mel Member', subsystem: 'Aero', priority: 'Normal', needed_by: '2027-02-01', justification: 'For the car' };

/** Everything the site has about a request. */
async function everything(t, id) {
  const out = { requests: await t.all('select * from requests where id = $1', [id]), comments: await t.all(`select * from os_comments where kind = 'request' and ref_id = $1 order by id`, [id]) };
  for (const x of TABLES) out[x] = (await t.all(`select to_jsonb(x) as r from ${x} x where request_id = $1`, [id])).map((y) => JSON.stringify(y.r)).sort();
  return JSON.parse(JSON.stringify(out));
}
const submit = (t, uid, title, items = 1) => t.by(uid, 'save_request', null, JSON.stringify({ ...FORM, title }),
  JSON.stringify(Array.from({ length: items }, (_, i) => ({ item_name: `${title} ${i + 1}`, vendor: 'McMaster', quantity: String(i + 1), unit_price: '10', product_url: 'https://x.co' }))), 'submit');
/** A request with everything on it: ordered, one item arrived, a link, a comment, a step and a note in Finances. */
async function full(t, { mel, ada, tia }, title) {
  const number = await submit(t, mel, title, 2);
  const { id } = await t.one('select id from requests where request_number = $1', [number]);
  await t.by(ada, 'review_request', id, 'approve', 'ok');
  await t.by(tia, 'mark_ordered', id, '2026-12-20', 'PO-1', 'by mail');
  const items = await t.all('select id from request_items where request_id = $1 order by position', [id]);
  await t.by(tia, 'set_items_arrived', id, [items[0].id], true, '2026-12-21', 'in the shop');
  await t.by(tia, 'save_purchase', null, { request_id: id, notes: 'by card' });
  await t.db.query(`insert into attachments (request_id, file_name, url, label) values ($1, 'quote', 'https://x.co/q', 'Quote')`, [id]);
  await t.db.query(`update requests set updated_at = '2026-12-22T12:00:00Z' where id = $1`, [id]);
  return { id, items, number };
}

const t = await aiTeam();
const mel = await t.person('Mel Member', ['member']), ada = await t.person('Ada Admin', ['admin']), tia = await t.person('Tia Treasurer', ['treasurer']);
const spent = async () => (await t.look(tia, 'finances_season')).spent;
const entry = async (uid, number) => (await t.by(uid, 'os_recently_deleted')).find((x) => x.label.startsWith(`${number} ·`));
let r;

await test('deleted and put back: every row as it was, the money with it, and what pointed at its items', async () => {
  r = await full(t, { mel, ada, tia }, 'Bolts');
  await t.by(mel, 'os_add_comment', 'request', r.id, 'When does it come?');
  const loose = await t.all(`select c.conrelid::regclass::text as tab, a.attname as col from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.request_items'::regclass and c.confdeltype = 'n'`);
  assert.ok(loose.length, 'something points at an item and is only emptied');
  const before = await everything(t, r.id), money = await spent();
  assert.equal(before.comments.length, 1);
  await t.by(tia, 'purge_request', r.id, 'Twice');
  assert.equal((await t.all('select 1 from requests where id = $1', [r.id])).length, 0);
  assert.equal(await spent(), money - 30);
  const e = await entry(tia, r.number);
  assert.deepEqual([e.app, e.what, e.label, e.why], ['orders', 'Request', `${r.number} · Bolts`, 'Twice']);
  assert.equal((await t.by(tia, 'restore_deleted_record', Number(e.id))).path, `orders/#/requests/${r.number}`);
  const after = await everything(t, r.id);
  const line = after.request_events.map((x) => JSON.parse(x)).find((x) => x.kind === 'restored');
  assert.deepEqual([line.note, line.actor_name], ['Ordered', 'Tia Treasurer']);
  after.request_events = after.request_events.filter((x) => JSON.parse(x).id !== line.id);
  assert.deepEqual(after, before);
  assert.equal(await spent(), money);
  assert.equal(await entry(tia, r.number), undefined);
  await assert.rejects(t.by(tia, 'restore_deleted_record', Number(e.id)), /already put back/);
});

await test('only who may delete one sees it and puts it back, also through an AI', async () => {
  await t.by(tia, 'purge_request', r.id, 'Twice');
  const { id } = await entry(tia, r.number);
  const cap = await t.person('Cam Chief', ['ce', 'member']);
  assert.equal(await entry(mel, r.number), undefined);
  assert.equal(await entry(cap, r.number), undefined);
  for (const uid of [mel, cap]) {
    await assert.rejects(t.by(uid, 'restore_deleted_record', Number(id)), /does not allow/);
    assert.equal((await t.as(uid, () => t.all(`select 1 from deleted_records where kind = 'purged_request'`))).length, 0);
    assert.ok(!JSON.stringify(await t.look(uid, 'recently_deleted')).includes(r.number));
  }
  assert.ok(JSON.stringify(await t.look(tia, 'recently_deleted')).includes(r.number));
  await t.by(tia, 'restore_deleted_record', Number(id));
  assert.ok(!JSON.stringify(await t.look(tia, 'orders_deleted')).includes(r.number), 'one that is back is not deleted');
});

await test('its number was given to another request: it stays in the list and says so', async () => {
  await t.by(tia, 'purge_request', r.id, 'Twice');
  const { id } = await entry(tia, r.number);
  const was = await submit(t, mel, 'Nuts');
  const other = (await t.one('select id from requests where request_number = $1', [was])).id;
  await t.db.query('update requests set request_number = $2 where id = $1', [other, r.number]);
  await assert.rejects(t.by(tia, 'restore_deleted_record', Number(id)), /Another request is called/);
  await t.db.query('update requests set request_number = $2 where id = $1', [other, was]);
  await t.by(tia, 'restore_deleted_record', Number(id));
});

const back = async (number, uid = tia) => t.by(uid, 'restore_deleted_record', Number((await entry(uid, number)).id));
const gone = (...args) => t.db.query(...args);
const noTeam = async (id) => { await gone('update pm_projects set subsystem_id = null where subsystem_id = $1', [id]); await gone('delete from org_subsystems where id = $1', [id]); };
const div = (await t.one(`insert into org_divisions (name) values ('Wheels') returning id`)).id;
/** A request linked to a competition, a subsystem, a budget category and a part in Inventory. */
async function linked(title) {
  const q = await full(t, { mel, ada, tia }, title);
  const sub = (await t.one(`insert into org_subsystems (division_id, name) values ($2, $1) returning id`, [`${title} team`, div])).id;
  const trip = (await t.one(`insert into finance_trips (name, season, starts_on, ends_on, category) values ($1, current_season(), '2026-12-01', '2026-12-09', 'Travel') returning id`, [`${title} race`])).id;
  const part = (await t.one('insert into inventory_items (name, sku) values ($1, upper(left($1, 3))) returning id', [`${title} part`])).id;
  await gone(`update app_settings set value = jsonb_set(value, '{budgets}', coalesce(value -> 'budgets', '{}') || jsonb_build_object('amounts', jsonb_build_object($1::text, '50'))) where key = 'workflow'`, [`${title} money`]);
  await gone('update requests set subsystem = $2, subsystem_id = $3, trip_id = $4, data = data || jsonb_build_object($5::text, $6::text) where id = $1', [q.id, `${title} team`, sub, trip, 'budget_line', `${title} money`]);
  await gone('update finance_purchases set category = $2 where request_id = $1', [q.id, `${title} money`]);
  await gone('insert into inventory_order_links (request_item_id, item_id) values ($1, $2)', [q.items[0].id, part]);
  return { ...q, sub, trip, part };
}

await test('what it was linked to is gone: it comes back without that, and the answer says which', async () => {
  const cody = await t.person('Cody Comments', ['treasurer']);
  for (const [title, clear, says, left] of [
    ['Race', (q) => gone('delete from finance_trips where id = $1', [q.trip]), 'The competition "Race race" isn\'t there any more.', 'trip_id'],
    ['Aero', (q) => noTeam(q.sub), 'The subsystem "Aero team" isn\'t there any more.', 'subsystem_id'],
    ['Part', (q) => gone('delete from inventory_items where id = $1', [q.part]), 'The Inventory part "Part part" isn\'t there any more.', null],
    ['Cost', () => gone(`update app_settings set value = value #- '{budgets,amounts}' where key = 'workflow'`), 'The budget category "Cost money" isn\'t there any more.', null]]) {
    const q = await linked(title);
    await t.by(cody, 'os_add_comment', 'request', q.id, 'Mine');
    await t.by(tia, 'purge_request', q.id, 'Twice');
    await clear(q);
    const out = await back(q.number);
    assert.equal(out.note, says);
    const r = (await everything(t, q.id)).requests[0];
    if (left) assert.equal(r[left], null, title);
    assert.equal(r.data.budget_line ?? '', title === 'Cost' ? '' : `${title} money`, title);
    assert.equal((await t.one('select category from finance_purchases where request_id = $1', [q.id])).category, title === 'Cost' ? '' : `${title} money`);
    assert.equal((await t.all('select 1 from inventory_order_links where request_item_id = $1', [q.items[0].id])).length, title === 'Part' ? 0 : 1);
    assert.equal(r.subsystem, `${title} team`);
  }
  const q = await linked('All');
  await t.by(cody, 'os_add_comment', 'request', q.id, 'Mine');
  await t.by(tia, 'purge_request', q.id, 'Twice');
  await gone('delete from finance_trips where id = $1', [q.trip]);
  await noTeam(q.sub);
  await gone('delete from profiles where id = $1', [cody]);
  const said = JSON.stringify(await t.does(tia, 'record_put_back', { id: (await entry(tia, q.number)).id }));
  assert.ok(said.includes('The competition \\"All race\\" and the subsystem \\"All team\\" aren\'t there any more.'), said);
  assert.deepEqual(await t.all(`select body, author_id from os_comments where ref_id = $1`, [q.id]), [{ body: 'Mine', author_id: null }]);
});

await test('nothing linked is gone: nothing is said about it', async () => {
  const q = await linked('Fine');
  await t.by(tia, 'purge_request', q.id, 'Twice');
  assert.equal((await back(q.number)).note, undefined);
});

await test('the same for a purchase added in Finances; the database\'s own error never shows', async () => {
  const sub = (await t.one(`insert into org_subsystems (division_id, name) values ($1, 'Glue team') returning id`, [div])).id;
  const id = await t.by(tia, 'save_purchase', null, { description: 'Glue', amount: '9', subsystem_id: sub });
  await t.by(tia, 'delete_purchase', id);
  await noTeam(sub);
  const e = (await t.by(tia, 'os_recently_deleted')).find((x) => x.label === 'Glue');
  assert.equal((await t.by(tia, 'restore_deleted_record', Number(e.id))).note, 'The subsystem "Glue team" isn\'t there any more.');
  assert.equal(Number((await t.one('select amount from finance_purchases where id = $1', [id])).amount), 9);
  await t.by(tia, 'delete_purchase', id);
  const broken = (await t.by(tia, 'os_recently_deleted')).find((x) => x.label === 'Glue');
  await gone(`update deleted_records set snapshot = snapshot || '{"season": null}' where id = $1`, [Number(broken.id)]);
  await assert.rejects(t.by(tia, 'restore_deleted_record', Number(broken.id)), (err) => /can't be put back/.test(err.message) && !/null value|constraint|relation/.test(err.message));
});

await test('deleted more than once: an AI lists it once, and only while it is deleted', async () => {
  for (const why of ['One', 'Two', 'Three']) {
    await t.by(tia, 'purge_request', r.id, why);
    const list = (await t.look(tia, 'orders_deleted')).deleted.filter((x) => x.order === r.number);
    assert.deepEqual(list.map((x) => x.reason), [why]);
    await back(r.number);
    assert.ok(!JSON.stringify(await t.look(tia, 'orders_deleted')).includes(r.number));
  }
});

await test('a season that has ended keeps its numbers: nothing counted in it is deleted or put back', async () => {
  const kept = await full(t, { mel, ada, tia }, 'Kept'), out = await full(t, { mel, ada, tia }, 'Out');
  const waiting = await submit(t, mel, 'Waiting'), idOf = async (n) => (await t.one('select id from requests where request_number = $1', [n])).id;
  const glue = (await t.by(tia, 'save_purchase', null, { description: 'Tape', amount: '4' }));
  await t.by(tia, 'delete_purchase', glue);
  await t.by(tia, 'purge_request', out.id, 'Twice');
  const was = (await t.one(`select value ->> 'season' as s from app_settings where key = 'general'`)).s, y = Number(was.slice(5));
  const set = (s) => gone(`update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [s]);
  await set(`${y}-${y + 1}`);
  const words = `${was} has ended, so ${out.number} can't come back: it would change that season's numbers.`;
  await assert.rejects(t.by(tia, 'purge_request', kept.id, 'Twice'), new RegExp(`${kept.number} counts in ${was}, which has ended, so it can't be deleted`));
  await t.refused(/which has ended/, tia, 'orders_delete', { order: kept.number, note: 'Twice' });
  assert.equal((await entry(tia, out.number)).blocked, words);
  assert.ok((await t.by(tia, 'os_recently_deleted')).find((x) => x.label === 'Tape').blocked.startsWith(`${was} has ended`));
  await assert.rejects(back(out.number), (err) => err.message === words);
  const tape = (await t.by(tia, 'os_recently_deleted')).find((x) => x.label === 'Tape');
  await assert.rejects(t.by(tia, 'restore_deleted_record', Number(tape.id)), (err) => err.message === tape.blocked);
  await t.refused(/has ended, so/, tia, 'record_put_back', { id: (await entry(tia, out.number)).id });
  assert.ok(JSON.stringify(await t.look(tia, 'recently_deleted')).includes(words));
  // one that was never counted changes no number
  await t.by(tia, 'purge_request', await idOf(waiting), 'Twice');
  assert.equal((await entry(tia, waiting)).blocked ?? null, null);
  await back(waiting);
  await set(was);
  assert.equal((await entry(tia, out.number)).blocked ?? null, null);
  await back(out.number);
});

await test('the ones deleted before this can be put back too', async () => {
  const old = await aiTeam({ upTo: migrationNumber(file) - 1 });
  const who = { mel: await old.person('Mel Member', ['member']), ada: await old.person('Ada Admin', ['admin']), tia: await old.person('Tia Treasurer', ['treasurer']) };
  const q = await full(old, who, 'Foam');
  const before = await everything(old, q.id);
  await old.by(who.tia, 'purge_request', q.id, 'A mistake');
  await old.db.exec(readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8'));
  const list = (await old.by(who.tia, 'os_recently_deleted')).filter((x) => x.label.startsWith(q.number));
  assert.deepEqual(list.map((x) => x.why), ['A mistake']);
  await old.by(who.tia, 'restore_deleted_record', Number(list[0].id));
  const after = await everything(old, q.id);
  const same = (x) => x.map((y) => { const { id, created_at, snapshot, ...rest } = JSON.parse(y); return rest; });
  assert.deepEqual(after.requests, before.requests);
  for (const x of ['request_items', 'approvals', 'order_information', 'cost_changes', 'finance_purchases']) assert.deepEqual(after[x], before[x], x);
  assert.deepEqual(same(after.request_events).filter((x) => x.kind !== 'restored').map((x) => x.kind).sort(), same(before.request_events).map((x) => x.kind).sort());
  assert.deepEqual(after.attachments.map((x) => JSON.parse(x).url), ['https://x.co/q']);
});
done();
