/**
 * A page never saves as somebody else (shared/person-lock.js): the clients' fetch refuses a request that would go out with
 * another person's sign-in, and the page locks. The page itself: tests/e2e/personLock.spec.mjs.
 *
 *   node tests/personLock.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { siteFiles } from '../tools/build-site.mjs';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}

const token = (sub) => `x.${Buffer.from(JSON.stringify({ sub, name: 'Zoë ÿ??>' })).toString('base64url')}.y`;
let sent;
globalThis.fetch = async (url) => { sent.push(url); return new Response('{}'); };
const element = () => ({ innerHTML: '', classList: { add() {} }, querySelector: () => ({ focus() {} }), replaceChildren() { this.cleared = true; } });
let n = 0;
/** A page just opened, with its own copy of the module. */
async function page() {
  sent = [];
  const on = {};
  globalThis.document = { addEventListener() {}, createElement: element, documentElement: element(), body: element(), title: 'Orders' };
  globalThis.addEventListener = (type, fn) => (on[type] ||= []).push(fn);
  const m = await import(`../shared/person-lock.js?page=${++n}`);
  const key = `sb-${new URL((await import('../shared/config.js')).SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
  return { ...m, key, wake: () => on.pageshow.forEach((f) => f({ persisted: true })), save: (sub, headers = { Authorization: `Bearer ${token(sub)}` }) => m.personFetch('/rest/v1/rpc/save_request', { method: 'POST', headers }),
    otherTab: (value, k = key) => on.storage.forEach((f) => f({ key: k, newValue: value === null ? null : JSON.stringify(value) })) };
}

await test('the lists this browser keeps about a person go when they sign out, and when someone else signs in', async () => {
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
  globalThis.localStorage = store;
  globalThis.sessionStorage = {};
  try {
    const p = await page();
    const LISTS = ['onesolar:recent', 'pm.recentItems', 'onesolar:apps'];
    const fill = () => { for (const k of LISTS) kept.set(k, '[1]'); kept.set('theme', 'dark'); };
    const left = () => LISTS.filter((k) => kept.has(k));
    fill();
    p.pageFor('ana');
    assert.deepEqual(left(), [], 'nobody knows whose they were');
    fill();
    p.pageFor('ana');
    p.pageFor(null);   // her sign-in ended by itself
    p.pageFor('ana');
    assert.deepEqual(left(), LISTS, 'her own stay');
    p.pageFor('ben');
    assert.deepEqual(left(), [], 'somebody else');
    fill();
    (await import('../shared/forget.js')).forgetPerson();
    assert.deepEqual(left(), [], 'signed out');
    assert.equal(kept.get('theme'), 'dark', 'the computer\'s own settings stay');
  } finally {
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
  }
});

await test('a save with someone else\'s sign-in is refused, also before the browser says the sign-in changed', async () => {
  const p = await page();
  p.pageFor('ana');
  await p.save('ana');
  await p.save('ana', new Headers({ authorization: `Bearer ${token('ana')}` }));
  assert.equal(sent.length, 2);
  await assert.rejects(p.save('ben'), /Someone else signed in/);
  assert.equal(sent.length, 2, 'nothing went out');
  assert.ok(p.isLocked() && document.body.cleared);
  await assert.rejects(p.save('ana'), /Someone else signed in/, 'and it stays locked until it is reloaded');
});

await test('another tab: someone else locks the page; signing out, or the same person\'s fresh sign-in, does not', async () => {
  const p = await page();
  p.pageFor('ana');
  p.otherTab({ access_token: token('ana'), user: { id: 'ana' } });
  p.otherTab(null);
  p.otherTab({ user: { id: 'ben' } }, 'theme');
  assert.ok(!p.isLocked());
  p.otherTab({ access_token: token('ben') });
  assert.ok(p.isLocked());
});

await test('a page drawn signed out, or a sign-in on the page itself, takes whoever it is', async () => {
  const p = await page();
  p.otherTab({ user: { id: 'ben' } });
  assert.ok(p.stillFor('ben'));
  p.pageFor('ana');
  assert.equal(await p.signingInHere(async () => (p.stillFor('ben'), 'in')), 'in', 'an email link for another account');
  assert.ok(!p.isLocked());
  p.pageFor('ana');
  await assert.rejects(p.signingInHere(async () => { throw new Error('wrong password'); }), /wrong password/);
  assert.ok(!p.stillFor('ben'), 'a failed sign-in changes nothing');
});

await test('a refused sign-in or email link leaves the page with its person', async () => {
  const p = await page();
  p.pageFor('ana');
  assert.deepEqual(await p.signingInHere(async () => ({ data: {}, error: { message: 'Email link is invalid or has expired' } })), { data: {}, error: { message: 'Email link is invalid or has expired' } });
  p.otherTab({ user: { id: 'ben' } });
  assert.ok(p.isLocked());
});

await test('signing out in another tab is passed on, only while the page is somebody\'s', async () => {
  const p = await page();
  let told = 0;
  p.signedOutElsewhere(() => told++);
  p.otherTab(null);
  assert.equal(told, 0, 'drawn signed out');
  p.pageFor('ana');
  p.otherTab({ user: { id: 'ana' } });
  p.otherTab(null, 'sb-something-else');
  assert.equal(told, 0);
  p.otherTab(null);
  assert.equal(told, 1);
});

await test('back to a sleeping tab: another person locks it; a second, unused sign-in kept beside the page\'s own does not', async () => {
  const kept = {};
  globalThis.localStorage = { getItem: (k) => kept[k] ?? null };
  const p = await page();
  const real = p.key;
  p.pageFor('ana');
  Object.assign(kept, { [real]: JSON.stringify({ user: { id: 'ben' } }), 'sg-orders-fake-session': JSON.stringify({ user: { id: 'ana' } }) });
  p.wake();
  assert.ok(!p.isLocked());
  delete kept['sg-orders-fake-session'];
  p.wake();
  assert.ok(p.isLocked());
});

await test('requests without a person (the public key, files, other sites) go out as before', async () => {
  const p = await page();
  p.pageFor('ana');
  await p.save('', {});
  await p.save('', { Authorization: 'Bearer sb_publishable_x' });
  await p.personFetch('/file');
  assert.equal(sent.length, 3);
});

await test('there is one connection to the database, and it uses this fetch', () => {
  const root = new URL('../', import.meta.url), read = (f) => readFileSync(new URL(f, root), 'utf8');
  const code = ['index.html', 'sw.js', ...siteFiles().filter((f) => /\.(js|html)$/.test(f) && !f.startsWith('gatorwire/')), 'tools/new-app.mjs'];
  assert.deepEqual([...new Set(code)].filter((f) => /supabase-js@|\bcreateClient\(/.test(read(f))), ['orders/js/supabase.js']);
  assert.match(read('orders/js/supabase.js'), /createClient\([\s\S]{0,400}?global: ?\{ ?fetch: personFetch ?\}/);
});

console.log(`\n${passed} passed`);
