/**
 * Each form saves its own thing, once (orders/js/once.js, migration 145): trying again in the same window or box is the
 * same save, and a window opened later never changes what an earlier one saved. The site's own api.js runs here against
 * PGlite with every migration, and answers are lost on purpose.
 *
 *   node tests/onceForms.test.mjs
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { freshDb } from './support/supabase-stub.mjs';

const storage = () => new Proxy({}, { get: (o, k) => ({ getItem: (n) => o[n] ?? null, setItem: (n, v) => { o[n] = String(v); }, removeItem: (n) => { delete o[n]; } })[k] ?? o[k] });
Object.assign(globalThis, { sessionStorage: storage(), localStorage: storage(), location: { search: '', hash: '#/x', origin: 'http://x', pathname: '/' } });
registerHooks({
  resolve: (spec, ctx, next) => (/(^|\/)supabase\.js$/.test(spec) ? { url: 'data:text/javascript,export const supabase = globalThis.client, isConfigured = true, siteUrl = () => "";', shortCircuit: true } : next(spec, ctx)),
});

const db = await freshDb();
let who = null, answers = 'ok';   // 'lost': saved, but no answer; 'never': didn't arrive
const rpc = async (fn, args = {}) => {
  const none = { data: null, error: { message: 'TypeError: Failed to fetch', code: '', details: '' } };
  if (answers === 'never') return none;
  const k = Object.keys(args);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who]);
  await db.exec('set role authenticated');
  try {
    const { rows } = await db.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(', ')}) as r`, k.map((x) => args[x]));
    return answers === 'lost' ? none : { data: rows[0].r, error: null };
  } catch (e) {
    return answers === 'lost' ? none : { data: null, error: { message: e.message, code: e.code, details: e.detail || '' } };
  } finally {
    await db.exec('reset role');
  }
};
globalThis.client = { rpc, auth: new Proxy({}, { get: () => () => ({ data: { subscription: {} } }) }), from: () => ({}) };

const { api } = await import('../orders/js/api.js');
const drafts = await import('../shared/drafts.js');
const all = async (sql, params) => (await db.query(sql, params)).rows;
const lose = async (fn, how = 'lost') => { answers = how; await assert.rejects(fn()); answers = 'ok'; };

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
  answers = 'ok';
}
who = '00000000-0000-0000-0000-000000000001';
await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'tia@ufl.edu', '{"full_name":"Tia Treasurer"}')`, [who]);
await db.query(`delete from profile_roles where user_id = $1`, [who]);
for (const r of ['member', 'treasurer', 'admin']) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [who, r]);
drafts.draftsFor(who);
const other = '00000000-0000-0000-0000-000000000002';
await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'ada@ufl.edu', '{"full_name":"Ada Admin"}')`, [other]);
await db.query(`insert into profile_roles (user_id, role) values ($1, 'treasurer')`, [other]);
const season = (await all('select current_season() s'))[0].s;

console.log('Each form saves its own thing, once');

const p = (description, amount) => ({ season, description, amount: String(amount) });
const bought = async () => (await all(`select description || ' ' || amount::float8 as x from finance_purchases order by created_at`)).map((r) => r.x);
const cleared = () => db.exec('delete from finance_purchases');
for (const how of ['lost', 'never']) {
  await test(`a second window's purchase never replaces the first one's (its own first try ${how === 'lost' ? 'saved without an answer' : 'never arrived'})`, async () => {
    await cleared();
    const one = {}, two = {};
    await lose(() => api.addPurchaseOnce(one, p('Glue', 5)));
    await lose(() => api.addPurchaseOnce(two, p('Tape', 7)), how);
    await api.addPurchaseOnce(two, p('Tape', 7));
    assert.deepEqual(await bought(), ['Glue 5', 'Tape 7']);
  });
}
await test('two refunds stay two, also of the same amount', async () => {
  await cleared();
  const one = {}, two = {};
  await lose(() => api.addPurchaseOnce(one, p('Refund: SG-001 Bolts', -5)));
  await lose(() => api.addPurchaseOnce(two, p('Refund: SG-002 Nuts', -5)));
  await api.addPurchaseOnce(two, p('Refund: SG-002 Nuts', -5));
  assert.deepEqual(await bought(), ['Refund: SG-001 Bolts -5', 'Refund: SG-002 Nuts -5']);
});
await test('the same window tried again is one purchase, with its last changes, even if that answer is lost too', async () => {
  await cleared();
  const form = {};
  await lose(() => api.addPurchaseOnce(form, p('Wire', 25)));
  await lose(() => api.addPurchaseOnce(form, p('Wire', 26)));
  const id = await api.addPurchaseOnce(form, p('Wire', 26));
  assert.deepEqual(await bought(), ['Wire 26']);
  assert.equal((await all('select id from finance_purchases'))[0].id, id);
});
await test('a purchase someone changed since is not overwritten by trying again', async () => {
  await cleared();
  const form = {};
  await lose(() => api.addPurchaseOnce(form, p('Foam', 5)));
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [other]);
  await db.exec('update finance_purchases set amount = 9');
  await assert.rejects(api.addPurchaseOnce(form, p('Foam', 6)), (e) => e.conflict);
  assert.deepEqual(await bought(), ['Foam 9']);
});

const { onceOpen } = await import('../orders/js/once.js');
const card = (await all(`insert into sponsor_cards (name, stage, season) values ('Ford', 'contacted', current_season()) returning id`))[0].id;
const history = async (kind) => (await all(`select body from sponsor_activity where kind = $1 order by created_at`, [kind])).map((r) => r.body);
await test('a note: the words still in the box are the same note; the same words in a new, empty box are another one', async () => {
  const box = `sponsor:${card}:comment`;
  drafts.keepDraft(box, 'Called');   // what keepTyping.js does as it's typed
  await lose(() => api.addSponsorComment(card, 'Called'));
  onceOpen(box);   // the page is drawn again with the words in it
  await api.addSponsorComment(card, 'Called');
  drafts.dropDraft(box);
  assert.deepEqual(await history('comment'), ['Called']);
  await lose(() => api.addSponsorComment(card, 'Called'));
  onceOpen(box);   // opened later, empty
  await api.addSponsorComment(card, 'Called');
  assert.deepEqual(await history('comment'), ['Called', 'Called', 'Called']);
});
await test('a logged contact never replaces or swallows an earlier one', async () => {
  const box = `sponsor:${card}:contact`;
  await lose(() => api.logSponsorContact(card, '', 'Emailed Cindy'));
  onceOpen(box);
  await lose(() => api.logSponsorContact(card, '', 'Called Bob'));
  await api.logSponsorContact(card, '', 'Called Bob');
  assert.deepEqual(await history('contacted'), ['Contacted them: Emailed Cindy', 'Contacted them: Called Bob']);
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
