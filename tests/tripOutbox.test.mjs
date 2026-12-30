/**
 * What "I bought something" keeps on the device (orders/js/tripOutbox.js, 172): it's only given up when the site itself said no,
 * and nothing of it stays once the person signed out (shared/forget.js).
 *
 *   node tests/tripOutbox.test.mjs
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const kept = new Map();
const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
globalThis.localStorage = new Proxy(store, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (_, k) => (kept.has(k) ? { enumerable: true, configurable: true, value: kept.get(k) } : undefined) });
globalThis.sessionStorage = {};
globalThis.location = { search: '', hash: '#/bought', origin: 'http://x', pathname: '/' };
registerHooks({ resolve: (spec, ctx, next) => (/(^|\/)supabase\.js$/.test(spec) ? { url: 'data:text/javascript,export const supabase = { auth: { onAuthStateChange() {} } }, isConfigured = true, siteUrl = () => ""', shortCircuit: true } : next(spec, ctx)) });

/** The browser's database, as far as it's used here. */
const rows = new Map();
globalThis.indexedDB = {
  open() {
    const ask = {};
    const later = (o, fn, result) => { const r = { result }; queueMicrotask(() => o[fn]?.()); return r; };
    ask.result = { transaction: () => { const tx = { objectStore: () => ({
      put: (r) => later(tx, 'oncomplete', void rows.set(r.id, structuredClone(r))), delete: (id) => later(tx, 'oncomplete', void rows.delete(id)),
      getAll: () => later(tx, 'oncomplete', [...rows.values()]), clear: () => later(tx, 'oncomplete', void rows.clear()) }) }; return tx; } };
    queueMicrotask(() => ask.onsuccess());
    return ask;
  },
};
const { api } = await import('../orders/js/api.js');
const outbox = await import('../orders/js/tripOutbox.js');
const { forgetPerson, browserOf } = await import('../shared/forget.js');
const { notSent } = await import('../shared/trip-open.js');

let passed = 0;
async function test(name, fn) {
  rows.clear();
  kept.clear();
  browserOf('mel');
  await new Promise((ok) => setTimeout(ok, 5));
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 12).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const fail = (message, code = '') => async () => { throw Object.assign(new Error(message), { code }); };
const one = (id, more = {}) => ({ id, uid: 'mel', trip: 't', fields: { amount: 5, what: 'Bolts' }, file: null, ...more });
const state = async () => (await outbox.waiting('mel')).map((r) => r.state);

await test('only the site\'s own no is final; an expired sign-in, a busy server and no signal are tried again', async () => {
  for (const [message, code, want] of [
    ['Competition is closed, so nothing can be added to it.', 'P0001', 'refused'], ['Only people on the team can add what they bought.', '42501', 'refused'], ['Changed since', 'OS409', 'refused'],
    ['JWT expired', 'PGRST301', 'waiting'], ['permission denied for function trip_add', '42501', 'waiting'], ['Could not query the database for the schema cache', 'PGRST002', 'waiting'],
    ['deadlock detected', '40P01', 'waiting'], ['canceling statement due to statement timeout', '57014', 'waiting'], ['Bad Gateway', '', 'waiting'], ['TypeError: Failed to fetch', '', 'waiting']]) {
    api.addTripPurchase = fail(message, code);
    await outbox.addToOutbox(one('a'));
    await outbox.send((await outbox.waiting('mel'))[0]);
    assert.deepEqual(await state(), [want], message);
  }
  api.addTripPurchase = async () => ({ id: 'r1', status: 'Received' });
  assert.equal(await outbox.sendAll('mel'), 1);
  assert.deepEqual(await state(), []);
});

await test('one that the server can\'t take doesn\'t hold up the others; without a connection it stops at once', async () => {
  let asked = 0;
  const go = (message) => async (once) => { asked += 1; if (once === 'a') throw Object.assign(new Error(message), { code: '' }); return { id: once }; };
  for (const [message, want, left] of [['Internal Server Error', 2, 1], ['TypeError: Failed to fetch', 1, 2]]) {
    rows.clear();
    asked = 0;
    await outbox.addToOutbox(one('a', { at: 1 }));
    await outbox.addToOutbox(one('b', { at: 2 }));
    api.addTripPurchase = go(message);
    await outbox.sendAll('mel');
    assert.deepEqual([asked, (await state()).length], [want, left], message);
  }
});

await test('what keeps going wrong is tried less and less often, and says why', async () => {
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => outbox.waitFor(n) / 1000), [30, 60, 120, 300, 300]);
  await outbox.addToOutbox(one('a'));
  for (const [message, why] of [['mime type image/bmp is not supported', /not supported/], ['TypeError: Failed to fetch', /^$/]]) {
    api.addTripPurchase = fail(message);
    await outbox.sendAll('mel');
    assert.match((await outbox.waiting('mel'))[0].why, why);
  }
});

await test('when only the photo didn\'t arrive, only the photo is sent again', async () => {
  let added = 0;
  api.addTripPurchase = async () => { added += 1; return { id: 'r1' }; };
  api.addTripReceipt = fail('Internal Server Error');
  await outbox.addToOutbox(one('a', { file: { name: 'x.jpg' } }));
  await outbox.sendAll('mel');
  assert.deepEqual((await outbox.waiting('mel')).map((r) => [r.state, r.request]), [['waiting', 'r1']]);
  api.addTripReceipt = async () => 'file';
  await outbox.sendAll('mel');
  assert.deepEqual([added, rows.size], [1, 0]);
});

await test('signed out: the purchases, the form with its photo and the count are gone, and one still on its way isn\'t written down again', async () => {
  let answer;
  api.addTripPurchase = () => new Promise((_, no) => { answer = no; });
  await outbox.addToOutbox(one('a'));
  await outbox.keepForm('mel', { values: { what: 'Half typed' }, file: { name: 'x.jpg' } });
  assert.deepEqual([rows.size, notSent('mel')], [2, 1]);
  const going = outbox.send((await outbox.waiting('mel'))[0]);
  await forgetPerson();
  answer(new Error('TypeError: Failed to fetch'));
  await going;
  assert.deepEqual([rows.size, notSent('mel'), [...kept.values()].filter((v) => /mel/.test(v)).length], [0, 0, 0]);
});

await test('somebody else signs in: nothing of the one before is left. The same person again: all of it is', async () => {
  await outbox.addToOutbox(one('a'));
  browserOf('mel');
  await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(rows.size, 1);
  browserOf('max');
  await new Promise((ok) => setTimeout(ok, 5));
  assert.deepEqual([rows.size, notSent('mel')], [0, 0]);
});

console.log(`\n${passed} passed${process.exitCode ? ', some failed' : ''}`);
