/**
 * Trying again after the connection was lost (migration 144). The answer to a save can be lost although the save arrived;
 * the page then sends it again with the same id. Nothing is saved twice, and an order is never called submitted while
 * it's still a draft. Runs against PGlite with every migration loaded.
 *
 *   node tests/safeSaving.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { friendlyMessage, isNoAnswer, RETRY_TEXT, OFFLINE_TEXT } from '../orders/js/messages.js';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const count = async (sql, params) => (await one(`select count(*)::int n from ${sql}`, params)).n;
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('Ada Admin', ['admin']);
const mel = await person('Mel Member', ['member']);
const sam = await person('Sam Ortiz', ['member']);
const tia = await person('Tia Treasurer', ['treasurer']);
const guest = await person('Gus Guest', ['guest']);
const uuid = () => crypto.randomUUID();

console.log('Trying again after a lost connection (144)');

const order = (title = 'Bolts') => ({ title, requester: 'Mel Member', subsystem: 'Battery', priority: 'Normal', needed_by: '2027-03-01', justification: 'Testing.' });
const items = (price) => [{ item_name: 'M5 bolts', vendor: 'Hint Co', product_link: 'https://example.com/a', part_number: 'P-1', quantity: 2, unit_price: price }];
const saved = (number) => one(`select r.id, r.status, r.title, (select sum(quantity * unit_price)::float8 from request_items where request_id = r.id) as total from requests r where request_number = $1`, [number]);

await test('a draft whose answer was lost is submitted when Submit is pressed, with what the form says now', async () => {
  const token = uuid();
  const first = await by(mel, 'save_request_once', token, order(), items(10), 'draft');
  const again = await by(mel, 'save_request_once', token, order('Better bolts'), items(99), 'submit');
  assert.equal(again, first);
  const r = await saved(first);
  assert.equal(r.status, 'Submitted');
  assert.equal(r.title, 'Better bolts');
  assert.equal(r.total, 198);
  assert.equal(await count('requests where client_token = $1', [token]), 1);
});
await test('a draft saved again with changes takes the changes', async () => {
  const token = uuid();
  const first = await by(mel, 'save_request_once', token, order(), items(10), 'draft');
  await by(mel, 'save_request_once', token, order(), items(12), 'draft');
  const r = await saved(first);
  assert.equal(r.status, 'Draft');
  assert.equal(r.total, 24);
});
await test('already submitted: the same again is answered, changes are refused with the number, never dropped', async () => {
  const token = uuid();
  const first = await by(mel, 'save_request_once', token, order(), items(10), 'submit');
  assert.equal(await by(mel, 'save_request_once', token, order(), items(10), 'submit'), first);
  assert.equal(await by(mel, 'save_request_once', token, order(), items(10), 'draft'), first);
  await assert.rejects(by(mel, 'save_request_once', token, order(), items(99), 'submit'), (e) => e.code === 'OS409' && e.detail === first && /without your last changes/.test(e.message));
  assert.equal((await saved(first)).total, 20);
});
await test('a draft changed on its own page since is not overwritten by the old form', async () => {
  const token = uuid();
  const first = await by(mel, 'save_request_once', token, order(), items(10), 'draft');
  await by(mel, 'save_request', (await saved(first)).id, order('Changed on its page'), items(11), 'draft');
  await assert.rejects(by(mel, 'save_request_once', token, order(), items(10), 'submit'), (e) => e.code === 'OS409' && e.detail === first);
  assert.equal((await saved(first)).title, 'Changed on its page');
});
await test('a refused order leaves nothing behind, and goes through once it is put right', async () => {
  const token = uuid();
  await assert.rejects(by(mel, 'save_request_once', token, order(''), items(10), 'submit'), /fix the following/);
  assert.equal(await count('os_saved_once where once_id = $1', [token]), 0);
  assert.ok(await by(mel, 'save_request_once', token, order(), items(10), 'submit'));
});

const purchase = (what, amount) => ({ fields: { description: what, amount } });
await test('a purchase, comment, item comment, sponsor note and logged contact sent twice are saved once', async () => {
  const request = (await saved(await by(mel, 'save_request', null, order('Commented'), items(1), 'submit'))).id;
  const card = (await one(`insert into sponsor_cards (name, stage, season) values ('Ford', 'contacted', current_season()) returning id`)).id;
  const space = await by(admin, 'pm_save_project', null, { key: 'TYP', name: 'Chassis' });
  const type = (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id])).id;
  const item = await by(admin, 'pm_create_item', uuid(), { project_id: space.id, type_id: type, title: 'Weld' });
  const twice = async (who, what, p, table, args = []) => {
    const id = uuid();
    const was = await count(table, args);
    const a = await by(who, 'os_save_once', id, what, p);
    const b = await by(who, 'os_save_once', id, what, p);
    assert.equal(a.again, false);
    assert.deepEqual(b, { result: a.result, again: true, same: true }, what);
    assert.equal(await count(table, args), was + 1, what);
    return a.result;
  };
  const bought = await twice(tia, 'purchase', purchase('Battery wire', '25'), 'finance_purchases');
  assert.ok(bought.id && bought.updated_at);
  await twice(sam, 'comment', { kind: 'request', id: request, body: 'Ping @Mel Member' }, 'os_comments where ref_id = $1', [request]);
  assert.equal(await count('os_mentions where user_id = $1', [mel]), 1);
  await twice(admin, 'item_comment', { item: item.id, body: 'Looks good', mentions: [admin] }, 'pm_comments where item_id = $1', [item.id]);
  await twice(admin, 'sponsor_note', { id: card, body: 'Called' }, `sponsor_activity where card_id = $1 and kind = 'comment'`, [card]);
  await twice(admin, 'sponsor_contact', { id: card, date: '', note: 'Emailed' }, `sponsor_activity where card_id = $1 and kind = 'contacted'`, [card]);
});
await test('something else sent with the same id says so, and saves nothing', async () => {
  const id = uuid();
  const a = await by(tia, 'os_save_once', id, 'purchase', purchase('Glue', '5'));
  const b = await by(tia, 'os_save_once', id, 'purchase', purchase('Glue', '50'));
  assert.deepEqual(b, { result: a.result, again: true, same: false });
  assert.equal(await count(`finance_purchases where description = 'Glue'`), 1);
  await assert.rejects(by(tia, 'os_save_once', id, 'comment', {}), /used for something else/);
});
await test('each save is still refused to whoever could not do it, and the id stays free', async () => {
  const id = uuid();
  const request = (await one(`select id from requests limit 1`)).id;
  const card = (await one(`select id from sponsor_cards limit 1`)).id;
  const item = (await one(`select id from pm_items limit 1`)).id;
  await assert.rejects(by(mel, 'os_save_once', id, 'purchase', purchase('Mine', '1')), /does not allow/);
  await assert.rejects(by(mel, 'os_save_once', id, 'sponsor_note', { id: card, body: 'x' }), /does not allow/);
  await assert.rejects(by(mel, 'os_save_once', id, 'sponsor_contact', { id: card, date: '', note: 'x' }), /Only whoever/);
  await assert.rejects(by(guest, 'os_save_once', id, 'comment', { kind: 'request', id: request, body: 'x' }), /can't comment/);
  await assert.rejects(by(guest, 'os_save_once', id, 'item_comment', { item, body: 'x' }));
  await assert.rejects(by(admin, 'os_save_once', id, 'delete_everything', {}), /Unknown kind/);
  await assert.rejects(by(null, 'os_save_once', id, 'purchase', {}), /permission denied/);
  assert.equal(await count('os_saved_once where once_id = $1', [id]), 0);
});
await test('an id is one person\'s: someone else using it saves their own, and nobody can read the list', async () => {
  const id = uuid();
  await by(tia, 'os_save_once', id, 'purchase', purchase('Tia\'s', '5'));
  const theirs = await by(admin, 'os_save_once', id, 'purchase', purchase('Ada\'s', '6'));
  assert.equal(theirs.again, false);
  await assert.rejects(as(tia, () => db.query('select * from os_saved_once')), /permission denied/);
});
await test('the timed work clears what is older than 30 days, except for a request that is still a draft', async () => {
  await db.exec('delete from os_saved_once');
  const [old, fresh, draft, sent] = [uuid(), uuid(), uuid(), uuid()];
  await by(tia, 'os_save_once', old, 'purchase', purchase('Long ago', '5'));
  await by(mel, 'save_request_once', draft, order('Old draft'), items(1), 'draft');
  await by(mel, 'save_request_once', sent, order('Old order'), items(1), 'submit');
  await db.exec(`update os_saved_once set saved_at = now() - interval '31 days'`);
  await by(tia, 'os_save_once', fresh, 'purchase', purchase('Just now', '5'));
  assert.equal(await count('os_saved_once'), 4, 'a save clears nothing itself');
  await db.exec(`update pm_schedule_state set last_run = now() - interval '1 day'`);
  await by(mel, 'pm_run_scheduled');
  const left = (await db.query('select once_id from os_saved_once')).rows.map((r) => r.once_id).sort();
  assert.deepEqual(left, [fresh, draft].sort());
  // an order whose row is gone still says it was submitted instead of dropping changes without a word
  await assert.rejects(by(mel, 'save_request_once', sent, order('Old order'), items(9), 'submit'), (e) => e.code === 'OS409' && /already submitted on an earlier try/.test(e.message));
  assert.equal(await count(`requests where title = 'Old order'`), 1);
});
await test('pages opened before the update still save without an id', async () => {
  const p = await by(tia, 'save_purchase_checked', null, { description: 'Old page', amount: '3' }, null);
  assert.ok(p.id);
  assert.ok(await by(mel, 'save_request_once', null, order(), items(1), 'draft'));
});

await test('no answer: the message never says it was not saved', () => {
  const err = { message: 'TypeError: Failed to fetch', code: '' };
  assert.ok(isNoAnswer(err));
  assert.ok(!isNoAnswer({ message: 'Failed to fetch', code: 'P0001' }));
  assert.equal(friendlyMessage(err), OFFLINE_TEXT);
  assert.equal(friendlyMessage({ ...err, safeToRetry: true }), RETRY_TEXT);
  for (const t of [OFFLINE_TEXT, RETRY_TEXT]) assert.doesNotMatch(t, /nothing was|wasn't saved|not saved/i);
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
