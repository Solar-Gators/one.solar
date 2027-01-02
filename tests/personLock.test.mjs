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
globalThis.location = { pathname: '/orders/', hash: '#/requests' };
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

await test('another tab: someone else locks the page; a sign-in that ran out, or the same person\'s fresh one, does not', async () => {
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

await test('signed out on purpose: another tab is cleared at once; a page opened afterwards, and the public one, are not', async () => {
  const kept = {};
  globalThis.localStorage = { getItem: (k) => kept[k] ?? null, setItem() {}, removeItem: (k) => delete kept[k] };
  globalThis.sessionStorage = { clear() {} };
  const AT = 'onesolar:signed-out-at';
  const says = () => document.body.says?.innerHTML;
  const p = await page(), body = document.body;
  body.replaceChildren = (box) => { body.says = box; };
  p.pageFor('ana');
  p.beforeCleared(() => 'Kept.');
  kept[p.key] = JSON.stringify({ user: { id: 'ana' } });   // the server is slow: the sign-in is still there
  kept[AT] = String(Date.now());
  p.otherTab(1, AT);
  assert.ok(p.isLocked());
  assert.match(says(), /You signed out/);
  await assert.rejects(p.save('ana'));
  delete kept[p.key];

  kept[AT] = String(Date.now() - 1000);   // before this page was opened
  const q = await page();
  q.pageFor('ana');
  q.otherTab(null);
  assert.ok(!q.isLocked(), 'her sign-in ran out');

  const r = await page();   // the public page: it is told, and goes on by itself
  let told = 0;
  r.signedOutElsewhere(() => told++);
  r.pageFor('ana');
  kept[AT] = String(Date.now());
  r.otherTab(1, AT);
  r.otherTab(null);
  assert.deepEqual([told, r.isLocked()], [1, false]);

  const s = await page();   // pressed here: the server is still told in her name
  s.pageFor('ana');
  assert.ok(s.leaveNow() && s.isLocked());
  await s.save('ana');
  await assert.rejects(s.save('ben'));
  delete globalThis.localStorage;
  delete globalThis.sessionStorage;
});

await test('what the browser knows about the team goes at sign-out; what somebody hasn\'t saved or made themselves is there again for them only', async () => {
  const kept = new Map();
  globalThis.localStorage = new Proxy({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) },
    { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
  globalThis.sessionStorage = {};
  const { browserOf, forgetPerson } = await import('../shared/forget.js');
  browserOf('ana');
  const at = JSON.stringify({ version: 1, text: '{}', at: Date.now() });
  for (const [k, v] of Object.entries({ 'gatorwire:team': '{}', 'gatorwire:open': 'c1', 'gatorwire:car:ana:c1': at, 'gatorwire:car:ana:c2': at, 'gatorwire:car:ana:c2:draft': '{}',
    'gatorwire:workspace:draft': 'own', 'onesolar:list:requests': '{}', 'pm.gantt.1': '{}', 'onesolar:views:requests': '[1]', 'sg-evals-draft': '{}', theme: 'dark' })) kept.set(k, v);
  await forgetPerson();
  const left = () => [...kept.keys()].filter((k) => !/^onesolar:(signed-out-at|person)$/.test(k)).sort();
  const quiet = ['gatorwire:car:ana:c2', 'gatorwire:car:ana:c2:draft', 'gatorwire:workspace:draft', 'onesolar:away:ana', 'theme'];
  assert.deepEqual(left(), quiet);
  browserOf('ben');
  assert.deepEqual(left(), quiet, 'nothing of hers for him');
  browserOf('ana');
  assert.equal(kept.get('onesolar:views:requests'), '[1]');
  assert.ok(kept.has('sg-evals-draft') && !kept.has('onesolar:away:ana'));
  delete globalThis.localStorage;
  delete globalThis.sessionStorage;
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
