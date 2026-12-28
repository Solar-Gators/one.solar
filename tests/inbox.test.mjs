/**
 * The home screen's "Waiting on you" (migration 067, my_inbox), its Today parts (078, my_today) and the Ctrl/⌘ + K search (066, search_everything):
 * each person sees only their own to-dos and only the queues their role works, and search finds only what row-level
 * security lets them read. Run as real users against PGlite with every migration loaded.
 *
 *   node tests/inbox.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { availableFilters, OPEN } from '../orders/js/listColumns.js';
const rules = await import('../shared/open-requests.js').catch(() => ({}));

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
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const call = async (fn, ...args) =>
  (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));

let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const member = await person('mem@ufl.edu', 'Mel Member', ['member']);
const ce = await person('ce@ufl.edu', 'Cy Engineer', ['member', 'ce']);
const treasurer = await person('tres@ufl.edu', 'Tia Treasurer', ['member', 'treasurer']);
const coord = await person('coord@ufl.edu', 'Cory Coordinator', ['member', 'eboard', 'coordinator']);

const season = (await db.query(`select value ->> 'season' as s from app_settings where key = 'general'`)).rows[0].s;
const request = (num, title, status, owner) => db.query(
  `insert into requests (request_number, title, status, season, requester, created_by) values ($1, $2, $3, $4, 'x', $5)`, [num, title, status, season, owner]);
await request('SG27-901', 'Battery spot welder tips', 'Changes Requested', member);
await request('SG27-902', 'Spare fuses', 'Draft', member);
await request('SG27-903', 'Aero tape', 'Submitted', ce);
await request('SG27-904', 'Motor bearings', 'Approved', ce);
await db.query(`insert into sponsor_cards (name, stage, season, owner_id, follow_up) values
  ('Acme Volts', 'contacted', $1, $2, current_date - 2), ('Done Deal Co', 'thanked', $1, $2, current_date - 2), ('Later Inc', 'prospect', $1, $2, current_date + 9)`, [season, coord]);

const titles = (rows) => rows.map((r) => r.title);

await test('my own requests: sent back first (urgent), then drafts; nobody else sees them', async () => {
  const mine = await by(member, 'my_inbox');
  const req = mine.filter((r) => r.app === 'orders');
  assert.deepEqual(titles(req), ['Battery spot welder tips', 'Spare fuses']);
  assert.equal(req[0].urgent, true);
  assert.equal(req[0].href, 'orders/#/requests/SG27-901');
  assert.ok(!titles(await by(ce, 'my_inbox')).includes('Spare fuses'));
});

await test('queues go to whoever works them: approvals to a Chief Engineer, ordering to the Treasurer', async () => {
  const ceRows = (await by(ce, 'my_inbox')).filter((r) => r.kind === 'queue');
  assert.deepEqual(titles(ceRows), ['1 request to approve']);
  const tRows = (await by(treasurer, 'my_inbox')).filter((r) => r.kind === 'queue');
  assert.ok(titles(tRows).includes('1 approved request to order'));
  assert.equal((await by(member, 'my_inbox')).filter((r) => r.kind === 'queue').length, 0);
});

await test('people waiting to join: for whoever may accept them, once their email is confirmed (102)', async () => {
  const joins = async (u) => (await by(u, 'my_inbox')).filter((r) => r.kind === 'join');
  const [a, b] = [await person('new1@ufl.edu', 'Nia New', ['guest']), await person('new2@ufl.edu', 'Ned New', ['guest'])];
  await db.query(`update auth.users set email_confirmed_at = null where id = any($1)`, [[a, b]]);
  assert.deepEqual(await joins(ce), [], 'nobody can accept them yet');
  await db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [a]);
  const all = await by(ce, 'my_inbox');
  assert.deepEqual([all[0].title, all[0].count, all[0].href], ['1 person wants to join the team', 1, 'index.html#waiting']);
  await db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [b]);
  assert.deepEqual(titles(await joins(ce)), ['2 people want to join the team']);
  assert.deepEqual(await joins(member), []);
  await db.query(`delete from auth.users where id = any($1)`, [[a, b]]);
  assert.deepEqual(await joins(ce), []);
});

await test('sponsor follow-ups: due ones on open cards I lead; not closed cards, not future dates, not other people', async () => {
  const rows = (await by(coord, 'my_inbox')).filter((r) => r.app === 'sponsors');
  assert.deepEqual(titles(rows), ['Follow up with Acme Volts']);
  assert.equal(rows[0].urgent, true);
  assert.equal((await by(member, 'my_inbox')).filter((r) => r.app === 'sponsors').length, 0);
});

// ---- 078: Today (my_today) ----------------------------------------------------------------------------------
await test('Today: my open requests (not finished ones, not other people), and the team counts', async () => {
  await request('SG27-905', 'Old plate', 'Received', member);
  const t = await by(member, 'my_today');
  assert.deepEqual(t.requests.map((r) => r.number).sort(), ['SG27-901', 'SG27-902']);
  assert.equal(t.season, season);
  assert.equal(t.counts.to_approve, 1);
  assert.equal(t.counts.to_order, 1);
  assert.equal(t.counts.open_requests, 2);   // Submitted + Approved; drafts and sent-back ones aren't on their way
  assert.equal((await by(ce, 'my_today')).requests.map((r) => r.number).sort().join(), 'SG27-903,SG27-904');
});

await test('Today: orders still open from last season are counted, like in the Queue (103)', async () => {
  const before = (await by(member, 'my_today')).counts;
  await db.query(`insert into requests (request_number, title, status, season, requester) values ('SG26-990', 'Last season''s motor', 'Ordered', '2025-2026', 'Someone')`);
  const after = (await by(member, 'my_today')).counts;
  assert.equal(after.open_requests, before.open_requests + 1);
  await db.query(`delete from requests where request_number = 'SG26-990'`);
});

await test('Today: "Open requests" is what the list it opens shows: this season, everything not finished; older ones are said apart', async () => {
  const more = [['SG27-980', 'Submitted', season], ['SG27-981', 'Changes Requested', season], ['SG27-982', 'Ordered', season], ['SG27-983', 'Received', season], ['SG27-984', 'Rejected', season], ['SG26-985', 'Ordered', '2025-2026'], ['SG26-986', 'Approved', '2025-2026'], ['SG26-987', 'Changes Requested', '2025-2026']];
  for (const [number, status, year] of more) await db.query(`insert into requests (request_number, title, status, season, requester) values ($1, 'x', $2, $3, 'Someone')`, [number, status, year]);
  const { counts } = await by(member, 'my_today');
  // the same read hub/home.js makes, as this person
  const open = await as(member, async () => (await db.query(`select status from requests where season = $1 and status not in ('${rules.FINISHED.join("','")}')`, [season])).rows);
  const list = await as(member, async () => (await db.query('select status from requests where season = $1', [season])).rows);
  const status = availableFilters({ statuses: [], fields: [] }).find((f) => f.key === 'status');
  const c = rules.openCounts(open, counts);
  assert.equal(c.open, list.filter((r) => status.match(r, OPEN)).length);
  assert.equal(c.toApprove, list.filter((r) => r.status === 'Submitted').length);
  assert.equal(c.toOrder, list.filter((r) => r.status === 'Approved').length);
  assert.equal(c.ordered, list.filter((r) => r.status === 'Ordered').length);
  assert.equal(c.earlier, 2, 'one ordered and one approved last season');
  assert.equal(rules.openCounts([], { open_requests: 0 }).earlier, 0);
  await db.query(`delete from requests where request_number = any($1)`, [more.map((r) => r[0])]);
});

await test('what waits for delivery opens its own list on the Queue; every other line keeps its address', () => {
  const row = (note, href = 'orders/#/treasurer') => rules.whereTo({ kind: 'queue', note, href });
  assert.equal(row('Orders › Queue › Awaiting delivery'), 'orders/#/treasurer?show=delivery');
  assert.equal(row('Orders › Queue › To order'), 'orders/#/treasurer');
  assert.equal(row('Orders › Queue › To approve', 'orders/#/approvals'), 'orders/#/approvals');
  assert.equal(rules.whereTo({ kind: 'item', note: 'Awaiting delivery', href: 'projects/#/x' }), 'projects/#/x');
  assert.deepEqual(['8 orders awaiting delivery', '1 order awaiting delivery', 'Orders › Queue › Awaiting delivery', 'Ship 8 orders awaiting delivery now', null].map(rules.lineWords),
    ['8 orders on the way', '1 order on the way', 'Orders › Queue › On the way', 'Ship 8 orders awaiting delivery now', '']);
});

await test('Today: events I am invited to in the next two weeks, with my answer; not cancelled ones, not later ones', async () => {
  const ev = async (title, days, extra = '') => (await db.query(
    `insert into ev_events (title, starts_at, location${extra ? ', cancelled_at' : ''}) values ($1, now() + make_interval(days => $2), 'NEB 100'${extra ? ', now()' : ''}) returning id`, [title, days])).rows[0].id;
  const soon = await ev('Shop night', 2);
  const cancelled = await ev('Cancelled thing', 3, 'cancelled');
  const later = await ev('Next month', 30);
  for (const id of [soon, cancelled, later]) await db.query(`insert into ev_invitees (event_id, user_id) values ($1, $2)`, [id, member]);
  await db.query(`insert into ev_rsvps (event_id, user_id, answer) values ($1, $2, 'yes')`, [soon, member]);
  const t = await by(member, 'my_today');
  assert.deepEqual(t.coming.map((c) => [c.kind, c.title, c.going, c.location]), [['event', 'Shop night', 'yes', 'NEB 100']]);
  assert.equal(t.coming[0].href, `events/#/events/e/${soon}`);
  assert.deepEqual((await by(ce, 'my_today')).coming, []);   // not invited
});

await test('Today: signed out gets nothing', async () => {
  assert.equal(await by(null, 'my_today').catch(() => null), null);
});

await test('signed out: nothing', async () => {
  assert.deepEqual(await by(null, 'my_inbox').catch(() => []), []);
});

await test('search finds requests by number or words, and sponsors only for people who can see Sponsors', async () => {
  const hit = await by(member, 'search_everything', 'sg27-903', 5);
  assert.deepEqual(hit.map((r) => [r.kind, r.id]), [['request', 'SG27-903']]);
  assert.ok((await by(coord, 'search_everything', 'acme', 5)).some((r) => r.kind === 'sponsor' && r.title === 'Acme Volts'));
  assert.equal((await by(member, 'search_everything', 'acme', 5)).filter((r) => r.kind === 'sponsor').length, 0);
  assert.deepEqual(await by(member, 'search_everything', 'a', 5), []);   // too short
});

console.log(`\n${passed} passed`);
