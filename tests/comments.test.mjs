/**
 * Comments on any record, with @mentions (migration 082): requests, Inventory parts and Events. Who reads and writes
 * them follows who can see the record; a mention reaches the person's Inbox (my_inbox) until they open the record.
 * Runs against PGlite with every migration loaded.
 *
 *   node tests/comments.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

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
const call = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('c-admin@ufl.edu', 'Ada Admin', ['admin']);
const mel = await person('c-mel@ufl.edu', 'Mel Member', ['member']);
const sam = await person('c-sam@ufl.edu', 'Sam Ortiz', ['member']);
const host = await person('c-host@ufl.edu', 'Hal Host', ['member']);
const guest = await person('c-guest@ufl.edu', 'Gus Guest', ['guest']);

const season = (await one(`select value ->> 'season' as s from app_settings where key = 'general'`)).s;
const request = (await one(`insert into requests (request_number, title, status, season, requester, created_by) values ('SG27-960', 'Spot welder tips', 'Submitted', $1, 'Mel', $2) returning id`, [season, mel])).id;
const part = (await one(`insert into inventory_items (sku, name) values ('KT-TAPE', 'Kapton tape') returning id`)).id;
const event = (await one(`insert into ev_events (title, starts_at, host_id) values ('Design review', now() + interval '2 days', $1) returning id`, [host])).id;
const comments = (uid, kind, id) => as(uid, () => db.query(`select author_name, body, deleted_at from os_comments where kind = $1 and ref_id = $2 order by created_at`, [kind, id])).then((r) => r.rows);
const mentions = async (uid) => (await by(uid, 'my_updates')).items.filter((x) => x.kind === 'mentioned' && x.unread);

console.log('Comments & mentions (082)');

await test('a member comments on a request; everyone signed in reads it; guests can not comment', async () => {
  await by(sam, 'os_add_comment', 'request', request, 'Can we add a tip dressing file?');
  const rows = await comments(admin, 'request', request);
  assert.deepEqual(rows.map((r) => [r.author_name, r.body]), [['Sam Ortiz', 'Can we add a tip dressing file?']]);
  await assert.rejects(by(guest, 'os_add_comment', 'request', request, 'hi'), /can't comment/);
  await assert.rejects(by(sam, 'os_add_comment', 'request', request, '   '), /Write something/);
});

await test('"@Mel Member" puts it in Mel\'s Inbox; opening the record clears it; "@Mel" alone or an email does not', async () => {
  await by(sam, 'os_add_comment', 'request', request, 'Ping @mel member, and @Ada Admin.');
  await by(sam, 'os_add_comment', 'request', request, 'Not a mention: x@Mel Membership, @Mel');
  const inbox = await mentions(mel);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].title, 'Sam Ortiz mentioned you on SG27-960');
  assert.equal(inbox[0].href, 'orders/#/requests/SG27-960');
  assert.equal((await mentions(admin)).length, 1);
  assert.equal((await mentions(sam)).length, 0);
  await by(mel, 'os_mentions_seen', 'request', request);
  assert.equal((await mentions(mel)).length, 0);
  assert.equal((await mentions(admin)).length, 1);
});

await test('the other Inbox sections are still there', async () => {
  await db.query(`insert into requests (request_number, title, status, season, requester, created_by) values ('SG27-961', 'Draft thing', 'Draft', $1, 'Mel', $2)`, [season, mel]);
  assert.ok((await by(mel, 'my_inbox')).some((x) => x.kind === 'request' && x.href === 'orders/#/requests/SG27-961'));
});

await test('an event: people not invited can\'t read or write its comments, and a mention of them shows nothing', async () => {
  await by(host, 'os_add_comment', 'event', event, 'Slides are up. @Sam Ortiz');
  assert.equal((await comments(host, 'event', event)).length, 1);
  assert.equal((await comments(sam, 'event', event)).length, 0);
  await assert.rejects(by(sam, 'os_add_comment', 'event', event, 'hi'), /can't comment/);
  assert.equal((await mentions(sam)).length, 0);
});

await test('parts: members who use Inventory comment; a mention links to the part', async () => {
  await by(mel, 'os_add_comment', 'part', part, '@Sam Ortiz we are almost out');
  const m = await mentions(sam);
  assert.equal(m.length, 1);
  assert.equal(m[0].app, 'inventory');
  assert.equal(m[0].href, `inventory/#/inventory/items/${part}`);
});

await test('only the author or an Admin deletes a comment; it stays as deleted and its mentions go', async () => {
  const id = (await one(`select id from os_comments where kind = 'part' and ref_id = $1`, [part])).id;
  await assert.rejects(by(sam, 'os_delete_comment', id), /Only whoever wrote/);
  await by(admin, 'os_delete_comment', id);
  const row = (await comments(mel, 'part', part))[0];
  assert.equal(row.body, '');
  assert.ok(row.deleted_at);
  assert.equal((await mentions(sam)).length, 0);
});

await test('deleting the record deletes its comments; nobody writes the table directly', async () => {
  await db.query(`delete from ev_events where id = $1`, [event]);
  assert.equal((await one(`select count(*)::int n from os_comments where kind = 'event'`)).n, 0);
  await assert.rejects(as(mel, () => db.query(`insert into os_comments (kind, ref_id, body) values ('request', $1, 'x')`, [request])), /permission denied/);
});

await test('notices and emails quote the words, without the formatting marks (100)', async () => {
  const plain = async (s) => (await db.query(`select os_plain_text($1) t`, [s])).rows[0].t;
  assert.equal(await plain('## Plan\n**Ask Dean** in *August*, see [the form](https://a.co/x)\n- 2 * 3 * 4'), 'Plan\nAsk Dean in August, see the form\n- 2 * 3 * 4');
  assert.equal(await plain('**a** and **b**: 5*3*2'), 'a and b: 5*3*2');
  assert.equal(await plain(null), '');
});

console.log(`\n${passed} passed`);
