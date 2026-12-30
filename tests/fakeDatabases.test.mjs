/**
 * The browser tests' databases beside the dev server (tools/fake-databases.mjs): each browser its own, the same answers and
 * refusals as a database in the page, and the page's clock.
 *
 *   node tests/fakeDatabases.test.mjs
 */
import assert from 'node:assert/strict';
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
const dbs = databases(async () => tar);

const browser = (name) => {
  const req = { headers: { cookie: `other=1; practice-db=${name}` } };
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

await test('starting over empties it; a browser whose database made room is told so, and doesn\'t get an empty one', async () => {
  dbs.reset(b.req);
  assert.deepEqual((await b.ask('select * from notes')).rows, []);
  for (const n of ['c', 'd']) await browser(n).ask('select 1');
  assert.match((await a.ask('select 1')).error.message, /practice database is gone/);
  assert.deepEqual((await b.ask('select 1 as one')).rows, [{ one: 1 }]);
});

console.log(`${passed} passed`);
process.exit();
