/**
 * A request the Treasurer deletes goes to Recently deleted and comes back as it was (188): its rows, comments, and what pointed at it.
 * Only who may delete one sees it or puts it back, as before.
 *
 *   node tests/deletedRequests.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiTeam, tests } from './support/ai-team.mjs';
import { MIGRATIONS_DIR, migrationFiles, migrationNumber } from './support/supabase-stub.mjs';

const file = migrationFiles().find((f) => f.includes('money_leftovers'));
const { test, done } = tests('Deleted requests come back (188)');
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
