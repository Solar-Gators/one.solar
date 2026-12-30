/**
 * The browser tests' databases beside the dev server (tools/fake-databases.mjs): each browser its own, the same answers and
 * refusals as a database in the page, and the page's clock.
 *
 *   node tests/fakeDatabases.test.mjs
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PGlite } from '@electric-sql/pglite';
import { databases } from '../tools/fake-databases.mjs';
import { pack, unpack } from '../tools/fake-wire.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    process.exitCode = 1;
  }
}

const made = new PGlite();
await made.exec(`create role anon nologin; create role authenticated nologin;
  create table notes (id int primary key, body text, who text default current_setting('request.jwt.claim.sub', true));
  create table secrets (x int); grant select, insert on notes to authenticated;`);
const tar = Buffer.from(await (await made.dumpDataDir('gzip')).arrayBuffer());
await made.close();
let later = 0;
const dbs = databases(async () => tar, { running: 2, clock: () => Date.now() + later });

const browser = (name) => {
  const req = { headers: { cookie: `other=1; practice-db=${name}` }, socket: new EventEmitter() };
  const ask = async (sql, params = [], more = {}) => unpack(await dbs.ask(req, pack({ as: '', role: '', sql, params, now: Date.now(), ...more })));
  return { req, ask };
};
const a = browser('a'), b = browser('b');

console.log('Databases for the browser tests');

await test('a new browser gets a name once', () => {
  const named = [];
  const res = { setHeader: (k, v) => named.push([k, v]) };
  dbs.greet({ headers: {} }, res);
  dbs.greet(a.req, res);
  assert.equal(named.length, 1);
  assert.match(named[0][1], /^practice-db=[\w-]{36}; Path=\/; HttpOnly/);
});

await test('each browser has its own, and finds what it saved', async () => {
  await a.ask(`insert into notes (id, body) values (1, 'mine')`);
  assert.deepEqual((await a.ask('select body from notes')).rows, [{ body: 'mine' }]);
  assert.deepEqual((await b.ask('select body from notes')).rows, []);
});

await test('runs as the person who asks, and never leaves that role behind', async () => {
  const mel = { as: 'mel', role: 'authenticated' };
  await a.ask(`insert into notes (id, body) values (2, 'x')`, [], mel);
  assert.deepEqual((await a.ask('select who from notes where id = 2')).rows, [{ who: 'mel' }]);
  const no = await a.ask('select * from secrets', [], mel);
  assert.equal(no.error.code, '42501');
  assert.match(no.error.message, /permission denied/);
  assert.match((await a.ask('select * from notes', [], { role: 'anon' })).error.message, /permission denied/);
  assert.deepEqual((await a.ask(`select current_user = session_user as owner, current_setting('request.jwt.claim.sub') as me`)).rows, [{ owner: true, me: '' }]);
});

await test('answers are the same as from a database in the page: times, dates, large numbers, bytes, lists, nothing', async () => {
  const q = `select '2027-01-20 20:30+00'::timestamptz t, '2027-01-20'::date d, 9007199254740993::bigint big, 5::bigint small, 1.50::numeric n, '\\x0102'::bytea bytes,
    '{"a": [1, null]}'::jsonb j, array['x', 'y'] list, null z, $1::int[] given`;
  const inPage = new PGlite({ parsers: { 1082: (v) => v } });
  const here = (await inPage.query(q, [[3, 4]])).rows;
  await inPage.close();
  const there = (await a.ask(q, [[3, 4]])).rows;
  assert.deepEqual(there, here);
  assert.ok(there[0].t instanceof Date && there[0].bytes instanceof Uint8Array);
});

await test('its clock is the page\'s, also when a test moves it', async () => {
  const at = Date.parse('2027-01-21T01:30:00Z');
  const [{ t }] = (await a.ask('select now() t', [], { now: at })).rows;
  assert.ok(Math.abs(t - at) < 5000, String(t));
  const [{ t: again }] = (await a.ask('select now() t')).rows;
  assert.ok(Math.abs(again - Date.now()) < 5000, String(again));
});

await test('starting over empties it', async () => {
  await b.ask(`insert into notes (id, body) values (1, 'old')`);
  dbs.reset(b.req);
  assert.deepEqual((await b.ask('select * from notes')).rows, []);
});

await test('one test waits while another starts many browsers: few run at once, and it finds everything when it goes on', async () => {
  const long = browser('long');
  await long.ask(`insert into notes (id, body) values (7, 'typed before the wait')`);
  const last = long.ask(`insert into notes (id, body) values (8, 'on its way')`);   // not answered yet when the others come
  for (const n of ['s1', 's2', 's3', 's4', 's5']) await browser(n).ask(`insert into notes (id, body) values (1, $1)`, [n]);
  assert.deepEqual(await last, { rows: [] });
  assert.ok(dbs.count().running <= 2, `${dbs.count().running} run`);
  // several questions at once wake it once
  const [one, two] = await Promise.all([long.ask('select body from notes order by id'), long.ask('select count(*)::int as n from notes')]);
  assert.deepEqual(one.rows.map((r) => r.body), ['typed before the wait', 'on its way']);
  assert.deepEqual(two.rows, [{ n: 2 }]);
  assert.deepEqual((await browser('s1').ask('select body from notes')).rows, [{ body: 's1' }]);
  await long.ask(`insert into notes (id, body) values (9, 'and on')`);
  assert.equal((await long.ask('select 1 from notes')).rows.length, 3);
});

await test('put away, it is thrown out only when its browser closed and minutes went by; asking then says so, instead of starting empty', async () => {
  const open = browser('open'), closed = browser('closed');
  await open.ask(`insert into notes (id, body) values (1, 'open')`);
  await closed.ask(`insert into notes (id, body) values (1, 'closed')`);
  closed.req.socket.emit('close');
  for (const n of ['t1', 't2', 't3']) await browser(n).ask('select 1');
  assert.deepEqual((await closed.ask('select body from notes')).rows, [{ body: 'closed' }], 'a moment later it is still there');
  closed.req.socket.emit('close');
  for (const n of ['t4', 't5', 't6']) await browser(n).ask('select 1');
  later = 10 * 60_000;
  await browser('t7').ask('select 1');
  assert.deepEqual((await open.ask('select body from notes')).rows, [{ body: 'open' }], 'a browser that is open, however long it waited');
  assert.match((await closed.ask('select 1')).error.message, /practice database is gone/);
});

console.log(`${passed} passed`);
process.exit();
