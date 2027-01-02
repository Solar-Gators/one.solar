/**
 * "Sign out" (shared/sign-out.js): within about 3 seconds this browser is signed out, whatever the sign-in server does,
 * and only when somebody asked for it.
 *
 *   node tests/signOut.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { siteFiles } from '../tools/build-site.mjs';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const kept = new Map(), page = new EventTarget();
globalThis.localStorage = new Proxy({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) }, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
globalThis.sessionStorage = {};
globalThis.addEventListener = page.addEventListener.bind(page);
globalThis.removeEventListener = page.removeEventListener.bind(page);
let reloads = 0;
globalThis.location = { pathname: '/evals/', hash: '', origin: 'https://one.example', reload: () => { reloads++; } };
globalThis.history = { replaceState() {} };
const element = () => ({ innerHTML: '', classList: { add() {} }, querySelector: () => ({ focus() {} }), replaceChildren(box) { this.shows = box.innerHTML; } });
globalThis.document = { createElement: element, documentElement: element(), body: element(), addEventListener() {} };
const { SUPABASE_URL } = await import('../shared/config.js');
const { signOut } = await import('../shared/sign-out.js');
const { signedOutElsewhere } = await import('../shared/person-lock.js');
const KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;

const never = new Promise(() => {});
/** Signs out with this server; what's left 3 seconds later at most. `session`, `tell`, `client`: what each of the client's calls does. */
async function press({ session = async () => ({ data: { session: { access_token: 'theirs' } } }), tell = async () => ({ error: null }), client = async () => ({ error: null }) } = {}) {
  kept.clear();
  for (const k of [KEY, `${KEY}-code-verifier`, 'onesolar:person', 'onesolar:recent', 'theme']) kept.set(k, 'x');
  reloads = 0;
  const told = [], start = Date.now();
  const sb = { auth: { getSession: session, admin: { signOut: (token, scope) => (told.push([token, scope]), tell()) }, signOut: client } };
  const done = signOut(sb).then(() => 'goes on');
  const how = await Promise.race([done, new Promise((ok) => { const t = setInterval(() => reloads && (clearInterval(t), ok('starts again')), 10); })]);
  return { how, told, ms: Date.now() - start, left: [...kept.keys()].filter((k) => k !== 'onesolar:signed-out-at') };
}

console.log('Signing out');

await test('the page says so at once, before the server answers', async () => {
  press({ tell: () => never });
  assert.match(document.body.shows, /You signed out/);
  await new Promise((ok) => setTimeout(ok, 2600));
});
await test('the server is told, on every device; the computer\'s own settings stay', async () => {
  const r = await press();
  assert.deepEqual([r.how, r.told, r.left], ['goes on', [['theirs', 'global']], ['theme']]);
  assert.ok(r.ms < 1000);
});
await test('a server that is down, or refuses: signed out here at once', async () => {
  for (const tell of [async () => ({ error: { status: 503 } }), async () => { throw new TypeError('Failed to fetch'); }]) {
    const r = await press({ tell });
    assert.deepEqual([r.how, r.left], ['goes on', ['theme']]);
    assert.ok(r.ms < 1000);
  }
});
await test('a server that never answers: signed out here within 3 seconds', async () => {
  const r = await press({ tell: () => never });
  assert.deepEqual([r.how, r.left], ['goes on', ['theme']]);
  assert.ok(r.ms < 3000, `${r.ms} ms`);
});
await test('even the client is stuck (an old sign-in being renewed): signed out here; a public page starts again', async () => {
  const own = await press({ session: () => never, client: () => never });
  assert.deepEqual([own.how, own.left], ['goes on', ['theme']]);
  signedOutElsewhere(() => {});
  const r = await press({ session: () => never, client: () => never });
  assert.deepEqual([r.how, r.left], ['starts again', ['theme']]);
  assert.ok(r.ms < 3000, `${r.ms} ms`);
});
await test('the tab is closed while the server is being told: signed out all the same', async () => {
  press({ tell: () => never });
  await new Promise((ok) => setTimeout(ok, 20));
  assert.ok(kept.has(KEY));
  page.dispatchEvent(new Event('pagehide'));
  assert.ok(!kept.has(KEY) && !kept.has('onesolar:person'));
});
await test('every app signs out this way, and no other', () => {
  const own = siteFiles().filter((f) => /\.(js|html)$/.test(f) && !f.startsWith('gatorwire/')).concat('tools/new-app.mjs')
    .filter((f) => /\.auth\.signOut\(/.test(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')));
  assert.deepEqual(own, ['shared/sign-out.js']);
});

console.log(`\n${passed} passed`);
process.exit();
