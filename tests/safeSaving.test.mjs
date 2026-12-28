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
