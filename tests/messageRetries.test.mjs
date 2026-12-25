/**
 * Emails and Teams messages when sending fails (migration 124). Runs the real send-notifications code against the real
 * database functions, with a mail / Teams service that refuses, drops the line or works.
 *
 *   node tests/messageRetries.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await db.exec(`delete from notification_outbox`);
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const q = async (sql, params) => (await db.query(sql, params)).rows;

// ---- the sender, with a pretend Supabase and a pretend Power Automate flow ------------------------
let handler;
let flow = () => new Response('', { status: 202 });
let delivered = [];
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'http://sb', SUPABASE_SERVICE_ROLE_KEY: 'k', CRON_SECRET: 'secret', FLOW_URL: 'http://flow' })[k] }, serve: (f) => { handler = f; } };
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : {};
  if (String(url) === 'http://flow') {
    const res = flow(body);
    if (res.ok) delivered.push(body);
    return res;
  }
  const json = (x) => new Response(JSON.stringify(x), { status: 200 });
  const fn = String(url).match(/rpc\/(\w+)/)?.[1];
  if (!fn) return json([{ value: {} }]);
  const names = Object.keys(body);
  return json(await q(`select * from ${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')})`, Object.values(body)));
};
const { lateLine, surelyNotSent } = await import('../supabase/functions/send-notifications/index.ts');
const run = async () => {
  const before = delivered.length;
  const r = await (await handler(new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': 'secret' } }))).json();
  return { ...r, arrived: delivered.length - before };
};
const down = () => new Response('Too many requests', { status: 429 });
const up = () => new Response('', { status: 202 });
const dropped = () => { throw new TypeError('connection closed before message completed'); };
const add = (count = 1, { channel = 'teams', event = 'approved', ago = '0 minutes' } = {}) =>
  q(`insert into notification_outbox (event, email, channel, payload, created_at, send_after, due_at)
     select $1, 'a' || i || '@ufl.edu', $2, '{"title":"Bolts"}', now() - $3::interval, now() - $3::interval, now() - $3::interval from generate_series(1, $4::int) i returning id`, [event, channel, ago, count]);
const statuses = async () => (await q(`select status, count(*)::int n from notification_outbox group by 1 order by 1`)).map((r) => `${r.status} ${r.n}`).join(', ');
const minutesLater = (n) => q(`update notification_outbox set send_after = send_after - $1 * interval '1 minute', due_at = due_at - $1 * interval '1 minute', claimed_at = claimed_at - $1 * interval '1 minute', retried_at = retried_at - $1 * interval '1 minute'`, [n]);

let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}@ufl.edu`, { full_name: name }]);
  await q(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await q(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
async function as(uid, fn) {
  await q(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}
const people = {};
for (const [name, roles] of Object.entries({ admin: ['admin'], member: ['member'], lead: ['member', 'subsystem_lead'], treasurer: ['member', 'treasurer'], ce: ['member', 'ce'], guest: ['guest'], former: ['alumni'] })) people[name] = await person(name, roles);
const retryAll = () => as(people.admin, async () => (await q(`select retry_failed_notifications() r`))[0].r);

console.log('Messages when sending fails (124)');

await test('a short outage: one try per message, then all of them arrive 5 minutes later, once', async () => {
  await add(3);
  flow = down;
  let r = await run();
  assert.deepEqual([r.sent, r.failed, r.arrived], [0, 3, 0]); // messages, not tries
  assert.equal(await statuses(), 'pending 3');
  flow = up;
  assert.equal((await run()).arrived, 0); // not yet
  await minutesLater(5);
  r = await run();
  assert.deepEqual([r.sent, r.teams, r.failed, r.arrived], [3, 3, 0, 3]);
  assert.equal(await statuses(), 'sent 3');
  await minutesLater(3000);
  assert.equal((await run()).arrived, 0);
});

await test('still down 15 hours later: failed after 5 tries', async () => {
  await add(1);
  flow = down;
  for (const wait of [0, 5, 30, 120, 720]) {
    await minutesLater(wait);
    await run();
  }
  assert.equal((await q(`select status, attempts from notification_outbox`)).map((x) => `${x.status} ${x.attempts}`)[0], 'failed 5');
});

await test('a dropped connection may have delivered it, so it is never sent again by itself', async () => {
  await add(1);
  flow = dropped;
  assert.equal((await run()).failed, 1);
  flow = up;
  await minutesLater(60);
  assert.equal((await run()).arrived, 0);
  assert.deepEqual((await q(`select status, maybe_arrived from notification_outbox`))[0], { status: 'failed', maybe_arrived: true });
  assert.deepEqual(await retryAll(), { retried: 0, left_out: 1 }); // "Retry all" leaves it alone too
  const [{ id }] = await q(`select id from notification_outbox`);
  await assert.rejects(as(people.admin, () => q(`select retry_notification($1)`, [id])), (e) => e.code === 'OS428' && /may have arrived already/.test(e.message)); // the page asks
  await as(people.admin, () => q(`select retry_notification_anyway($1)`, [id])); // a person decided
  assert.equal((await run()).arrived, 1);
});

await test('the sender stops part-way: only the one it was sending is in doubt, the rest go out', async () => {
  await add(3);
  await q(`select * from claim_notifications(1)`); // …and then it's cut off
  flow = up;
  assert.equal((await run()).arrived, 2);
  await minutesLater(11);
  assert.equal((await run()).arrived, 0);
  assert.equal((await q(`select maybe_arrived from notification_outbox where status = 'failed'`))[0].maybe_arrived, true);
});

await test('nothing goes out by itself more than a day late; "Retry all failed" takes up to a week', async () => {
  await add(1, { ago: '23 hours' });
  await add(2, { ago: '3 days' });
  await add(1, { ago: '9 days' });
  flow = up;
  assert.equal((await run()).arrived, 1);
  assert.match(delivered.at(-1).text, /^This message is late\. It was meant to arrive on /);
  assert.equal(await statuses(), 'failed 3, sent 1');
  assert.deepEqual(await retryAll(), { retried: 2, left_out: 1 });
  assert.deepEqual(await retryAll(), { retried: 0, left_out: 1 }); // pressed twice: nothing doubles
  assert.equal((await run()).arrived, 2);
  assert.equal((await run()).arrived, 0);
});

await test('"Retry all failed" doesn\'t wait for the next try, and skips tests and people who left', async () => {
  await add(1);
  await add(1, { event: 'test' });
  const [{ id }] = await add(1);
  flow = down;
  await run();
  await q(`update notification_outbox set status = 'failed', recipient_id = $2 where id = $1`, [id, people.former]);
  assert.deepEqual(await retryAll(), { retried: 1, left_out: 1 });
  flow = up;
  assert.equal((await run()).arrived, 1);
  assert.equal((await q(`select status, attempts from notification_outbox where event = 'test'`))[0].status, 'failed'); // tried once
});

await test('"Retry all failed" counts first, and never sends what was in the log before the update', async () => {
  const { freshDb: fresh } = await import('./support/supabase-stub.mjs');
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const file = readdirSync(dir).find((f) => f.endsWith('_message_retries.sql'));
  const old = await fresh({ upTo: Number(file.slice(0, 3)) - 1 });
  const oq = async (sql, p) => (await old.query(sql, p)).rows;
  await oq(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'ada@ufl.edu', '{"full_name":"Ada"}')`, [people.admin]);
  await oq(`insert into profile_roles (user_id, role) values ($1, 'admin') on conflict do nothing`, [people.admin]);
  const put = (who, status, ago, attempts) => oq(`insert into notification_outbox (event, email, channel, payload, status, attempts, created_at, send_after) values ('approved', $1, 'teams', '{}', $2, $3, now() - $4::interval, now() - $4::interval)`, [who, status, attempts, ago]);
  await put('failed@ufl.edu', 'failed', '1 hour', 5);
  await put('waiting3days@ufl.edu', 'pending', '3 days', 0);
  await put('waiting1hour@ufl.edu', 'pending', '1 hour', 0);
  await old.exec(readFileSync(new URL(file, dir), 'utf8'));
  await oq(`select claim_notifications(25)`);
  await oq(`select finish_notification(id, false, 'busy') from notification_outbox where status = 'sending'`); // the last one fails after the update
  await put('new@ufl.edu', 'failed', '1 hour', 5);
  const asAda = async (sql) => {
    await oq(`select set_config('request.jwt.claim.sub', $1, false)`, [people.admin]);
    await old.exec('set role authenticated');
    try { return await oq(sql); } finally { await old.exec('reset role'); }
  };
  const due = async () => (await oq(`select email from notification_outbox where status = 'pending' and send_after <= now() order by id`)).map((r) => r.email);
  const press = async (only) => (await asAda(`select retry_failed_notifications(${only}) r`))[0].r;
  assert.deepEqual(await press(true), { retried: 1, left_out: 2 });
  assert.deepEqual(await due(), [], 'counting changes nothing');
  assert.deepEqual(await press(false), { retried: 1, left_out: 2 });
  assert.deepEqual(await due(), ['new@ufl.edu']);
  assert.deepEqual(await press(true), { retried: 0, left_out: 2 }, 'already on its way');
  await asAda(`select retry_notification(id) from notification_outbox where email = 'failed@ufl.edu'`); // the button on its row
  assert.deepEqual(await due(), ['failed@ufl.edu', 'new@ufl.edu']);
  await old.close();
});

await test('a person deactivated while their message was going out doesn\'t get it later', async () => {
  const [{ id }] = await add(1);
  await q(`select * from claim_notifications(1)`);
  await q(`update notification_outbox set status = 'failed', error = 'Not sent: the person was deactivated.' where id = $1`, [id]);
  await q(`select finish_notification($1, false, 'refused')`, [id]);
  assert.equal(await statuses(), 'failed 1');
});

await test('only an Admin can retry; nobody signed in can use the sender\'s own functions', async () => {
  for (const fn of ['retry_failed_notifications()', 'retry_notification(1)', 'retry_notification_anyway(1)']) {
    for (const who of ['member', 'lead', 'treasurer', 'ce', 'guest', 'former']) await assert.rejects(as(people[who], () => q(`select ${fn}`)), /site\.admin/, `${who} ${fn}`);
  }
  await assert.rejects(as(null, () => q(`select retry_failed_notifications()`)), /permission denied/);
  for (const who of ['member', 'admin']) await assert.rejects(as(people[who], () => q(`select finish_notification_unsure(1, '')`)), /permission denied/, who);
});

const waitingOn = async (who) => (await as(people[who], async () => (await q(`select my_inbox() r`))[0].r)).filter((x) => x.app === 'admin').map((x) => x.title);
await test('Admins hear about every message that was given up on, with the reason, even one that was never tried', async () => {
  await add(1, { ago: '26 hours' }); // the schedule didn't run
  await add(1);
  flow = dropped;
  await run();
  assert.deepEqual(await waitingOn('admin'), ['2 messages that could not be sent']);
  assert.deepEqual(await waitingOn('member'), []);
  assert.deepEqual((await q(`select attempts, error from notification_outbox order by id`)), [{ attempts: 0, error: 'Not sent: more than a day had passed.' }, { attempts: 1, error: 'connection closed before message completed' }]);
  await add(1, { event: 'test' }); // the page shows a test's problem right away
  flow = down;
  await run();
  await retryAll();
  assert.deepEqual(await waitingOn('admin'), ['1 message that could not be sent']); // the one that may have arrived
});

/** A request with this status, and a failed message about it. */
async function about(event, status, payload = {}) {
  const number = `SG99-${String(++n).padStart(3, '0')}`;
  const [{ id: request }] = await q(`insert into requests (request_number, title, status, season, requester) values ($1, 'Bolts', $2, '2098-2099', 'Mia') returning id`, [number, status]);
  const [{ id }] = await q(`insert into notification_outbox (event, request_id, recipient_id, email, channel, payload, status, attempts) values ($1, $2, $3, 'a@ufl.edu', 'teams', $4, 'failed', 5) returning id`, [event, request, people.member, { ...payload, status }]);
  return { id, request, number };
}
const doubt = (id) => as(people.admin, () => q(`select retry_notification($1)`, [id])).then(() => '', (e) => (e.code === 'OS428' ? e.message : Promise.reject(e)));

await test('"Retry all failed" leaves out what is no longer true; Retry on it says so first', async () => {
  const back = await about('cancelled', 'Approved'); // cancelled, then put back
  const undone = await about('received', 'Ordered');
  await about('cancelled', 'Cancelled');
  await about('approved', 'Received');
  assert.deepEqual(await retryAll(), { retried: 2, left_out: 2 });
  flow = up;
  assert.equal((await run()).arrived, 2);
  assert.equal(await doubt(back.id), `${back.number} is now "Approved".`);
  assert.equal(await doubt(undone.id), `${undone.number} is now "Ordered".`);
  const soon = `insert into ev_events (title, starts_at, invite, cancelled_at) values ('Track day', now() + $1::interval, '{}', $2) returning id`;
  for (const [starts, cancelled, what, expected] of [['3 days', null, 'You\'re invited: Track day', ''], ['-1 hour', null, 'You\'re invited: Track day', 'The event has already started.'],
    ['3 days', new Date(), 'You\'re invited: Track day', 'The event was cancelled.'], ['3 days', new Date(), 'Cancelled: Track day', ''], ['3 days', null, 'Cancelled: Track day', 'The event is back on.']]) {
    const [ev] = await q(soon, [starts, cancelled]);
    const [m] = await q(`insert into notification_outbox (event, email, channel, status, payload) values ('event_invite', 'a@ufl.edu', 'email', 'failed', $1) returning id`, [{ what, app_path: `events/#/events/e/${ev.id}` }]);
    assert.equal(await doubt(m.id), expected, what);
  }
});

await test('a message that stops being true while it waits for its next try is dropped, not sent', async () => {
  const m = await about('received', 'Received');
  await q(`update notification_outbox set status = 'pending', attempts = 1, send_after = now() where id = $1`, [m.id]);
  await q(`update requests set status = 'Ordered' where id = $1`, [m.request]);
  flow = up;
  assert.equal((await run()).arrived, 0);
  assert.equal((await q(`select status || ': ' || error as r from notification_outbox where id = $1`, [m.id]))[0].r, `cancelled: Not sent again: ${m.number} is now "Ordered".`);
});

await test('Retry on a message to someone who left asks first', async () => {
  const [{ id }] = await add(1);
  await q(`update notification_outbox set status = 'failed', recipient_id = $2 where id = $1`, [id, people.former]);
  assert.equal(await doubt(id), 'This person left the team.');
  flow = up;
  assert.equal((await run()).arrived, 0);
  await as(people.admin, () => q(`select retry_notification_anyway($1)`, [id]));
  assert.equal((await run()).arrived, 1);
});

await test('with the old sender still running: its cut-off batch goes out later instead of all stopping, and failures wait', async () => {
  await add(30);
  const old = async (die) => { // what the sender did before 124: 25 at a time, no word when it is cut off
    for (let round = 0; round < 10; round++) {
      const rows = await q(`select * from claim_notifications(25)`);
      if (!rows.length) return;
      if (die) return;
      for (const row of rows) await q(`select finish_notification($1, $2, 'refused')`, [row.id, flow({}).ok]);
    }
  };
  flow = up;
  await old(true);
  await old(false);
  assert.equal(await statuses(), 'sending 25, sent 5');
  await minutesLater(11);
  await old(false);
  assert.equal(await statuses(), 'sent 30');
  await add(1);
  flow = down;
  await old(false);
  assert.deepEqual((await q(`select status, attempts from notification_outbox where status <> 'sent'`)), [{ status: 'pending', attempts: 1 }]); // waits 5 minutes, not 5 tries at once
  // the new sender takes over: one at a time, and what it leaves is in doubt
  await minutesLater(5);
  await q(`select * from claim_notifications(1)`);
  await minutesLater(11);
  flow = up;
  assert.equal((await run()).arrived, 0);
  assert.equal((await q(`select maybe_arrived from notification_outbox where status = 'failed'`))[0].maybe_arrived, true);
});

await test('which errors mean it certainly didn\'t go out', () => {
  for (const e of [{ responseCode: 550, code: 'EENVELOPE' }, { code: 'EAUTH' }, { code: 'ESOCKET', syscall: 'connect' }, { message: 'Connection timeout', code: 'ETIMEDOUT' },
    new TypeError('error sending request for url: dns error: failed to lookup address')]) assert.equal(surelyNotSent(e), true, JSON.stringify(e));
  for (const e of [{ message: 'Timeout', code: 'ETIMEDOUT' }, { message: 'Connection closed unexpectedly', code: 'ECONNECTION', command: 'CONN' }, new Error('Power Automate answered 504: '), null]) assert.equal(surelyNotSent(e), false, JSON.stringify(e));
});

await test('the "late" line gives the Florida time, and only after 2 hours', () => {
  const now = Date.parse('2026-12-24T15:00:00Z');
  assert.equal(lateLine({ due_at: '2026-12-22T21:10:00Z' }, now), 'This message is late. It was meant to arrive on Tuesday, December 22 at 4:10 PM, so things may have changed since.');
  assert.equal(lateLine({ due_at: '2026-12-24T13:30:00Z' }, now), '');
  assert.equal(lateLine({}, now), '');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
