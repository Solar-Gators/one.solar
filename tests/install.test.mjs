/** Getting the app and push notifications in the browser (189): shared/install.js, shared/push.js, sw.js, with pretend devices. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { device, deviceName, howTo, stepsHtml, thisOne, unblock } from '../shared/install.js';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { process.exitCode = 1; console.log(`  ✗ ${name}\n    ${err.message}`); }
}
const AP = 'AppleWebKit/605.1.15 (KHTML, like Gecko)', CH = 'AppleWebKit/537.36 (KHTML, like Gecko)';
const IP = (os, rest) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) ${AP} ${rest}`;
const AND = (rest, more = '') => `Mozilla/5.0 (Linux; Android 15; Pixel 9${more}) ${rest}`;
const WIN = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CH} Chrome/143.0.0.0 Safari/537.36`;
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const AT = [
  // what it is, user agent, name, 'steps' or 'elsewhere', words that must be in it
  ['iPhone Safari', IP('18_6', 'Version/18.6 Mobile/15E148 Safari/604.1'), 'iPhone', 'steps', /Share[\s\S]*Add to Home Screen[\s\S]*Open as Web App/],
  ['iPhone Chrome', IP('18_6', 'CriOS/143.0 Mobile/15E148 Safari/604.1'), 'iPhone', 'elsewhere', /Safari/],
  ['iPhone Firefox', IP('18_6', 'FxiOS/145.0 Mobile/15E148 Safari/605.1.15'), 'iPhone', 'elsewhere', /Safari/],
  ['iPhone Instagram', IP('18_6', 'Mobile/15E148 Instagram 400.0'), 'iPhone', 'elsewhere', /another app[\s\S]*Safari/],
  ['iPhone, an app that only says it is WebKit', IP('18_6', 'Mobile/15E148'), 'iPhone', 'elsewhere', /another app/],
  ['iPad Safari', `${MAC} ${AP} Version/18.6 Safari/605.1.15`, 'iPad', 'steps', /Add to Home Screen/, { maxTouchPoints: 5 }],
  ['Android Chrome', AND(`${CH} Chrome/143.0.0.0 Mobile Safari/537.36`), 'Chrome on Android', 'steps', /Install and create shortcut/],
  ['Android Samsung', AND(`${CH} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`), 'Samsung Internet on Android', 'steps', /Add page to/],
  ['Android Firefox', 'Mozilla/5.0 (Android 15; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0', 'Firefox on Android', 'steps', /Install/],
  ['Android LinkedIn', AND(`${CH} Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36`, '; wv'), 'Chrome on Android', 'elsewhere', /Chrome/],
  ['Windows Chrome', WIN, 'Chrome on Windows', 'steps', /Install page as app[\s\S]*Start menu/],
  ['Windows Edge', `${WIN} Edg/143.0.0.0`, 'Edge on Windows', 'steps', /More tools[\s\S]*Apps/],
  ['Windows Firefox', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0', 'Firefox on Windows', 'elsewhere', /Edge/],
  ['Mac Safari', `${MAC} ${AP} Version/18.6 Safari/605.1.15`, 'Safari on a Mac', 'steps', /Add to Dock/],
  ['Mac Chrome', `${MAC} ${CH} Chrome/143.0.0.0 Safari/537.36`, 'Chrome on a Mac', 'steps', /Install[\s\S]*Dock/],
  ['Mac Firefox', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0', 'Firefox on a Mac', 'elsewhere', /Chrome/],
];

await test('every phone and computer gets the way that works on it', () => {
  for (const [what, userAgent, name, way, words, more] of AT) {
    const d = device({ userAgent, maxTouchPoints: 0, ...more });
    const how = howTo(d);
    assert.equal(deviceName(d), name, what);
    assert.equal(how.way, way, what);
    assert.match(stepsHtml(how), words, what);
    assert.equal((stepsHtml(how).match(/<svg/g) || []).length, how.steps.length, `${what}: every step has a picture`);
    assert.doesNotMatch(stepsHtml(how), /undefined|\*/, what);
    assert.ok(unblock(d).length > 30, what);
  }
});

await test('an iPhone before 16.4 is known as too old for push', () => {
  const at = (os) => device({ userAgent: IP(os, 'Version/16.0 Mobile/15E148 Safari/604.1') }).old;
  assert.deepEqual(['15_8', '16_3', '16_4', '16_10', '18_0', '26_1'].map(at), [true, true, false, false, false, false]);
  assert.equal(thisOne(device({ userAgent: WIN })), 'this computer');
});

/** The browser's own store, as strict as a real one: a short address counts from whoever asks (a page, or sw.js at the top of the site). */
function cacheFor(store, base) {
  const full = (k) => new URL(k.url || k, base).href;
  return { open: async () => ({ match: async (k) => store.get(full(k))?.clone(), put: async (k, v) => void store.set(full(k), v), delete: async (k) => store.delete(full(k)), keys: async () => [...store.keys()].map((url) => ({ url })) }) };
}
/** sw.js with a pretend browser. `who`: the person signed in here; store: what the pages wrote. */
function worker({ who = '', open = [], store = new Map(who ? [['https://one.example/who', new Response(who)]] : []) } = {}) {
  const on = {}, shown = [], opened = [], focused = [];
  const self = { addEventListener: (k, f) => (on[k] = f), skipWaiting() {},
    registration: { scope: 'https://one.example/', showNotification: async (title, o) => shown.push({ title, ...o }) },
    clients: { claim() {}, matchAll: async () => open.map((url) => ({ url, focus: async () => focused.push(url) })), openWindow: async (u) => opened.push(u) } };
  const caches = cacheFor(store, 'https://one.example/sw.js');
  new Function('self', 'caches', readFileSync(new URL('../sw.js', import.meta.url), 'utf8'))(self, caches);
  const send = async (kind, e) => { let p; on[kind]({ ...e, waitUntil: (x) => (p = x) }); await p; };
  return { shown, opened, focused, push: (m) => send('push', { data: { json: () => (typeof m === 'string' ? JSON.parse(m) : m) } }), tap: (path) => send('notificationclick', { notification: { close() {}, data: { path } } }) };
}
const MSG = { title: 'Needs your approval: Seat foam', body: 'Asked by Owen Okafor', path: 'orders/#/requests/SG26-014', tag: 'a', to: 'me', at: '2026-12-31T10:00:00Z' };

await test('a push shows its words only to the person it is for', async () => {
  const w = worker({ who: 'me' });
  await w.push(MSG);
  assert.equal(w.shown[0].title, MSG.title);
  assert.equal(w.shown[0].body, MSG.body);
  assert.equal(w.shown[0].data.path, MSG.path);
  for (const who of ['', 'somebody else']) {
    const other = worker({ who });
    await other.push(MSG);
    assert.equal(other.shown.length, 1, 'the browser wants something shown every time');
    assert.doesNotMatch(JSON.stringify(other.shown), /Seat foam|Owen|SG26/);
  }
  const broken = worker({ who: 'me' });
  await broken.push('{');
  assert.equal(broken.shown.length, 1);
});

await test('what a page in any app writes down is what the service worker reads; signed out, nobody\'s words are shown', async () => {
  const store = new Map([['https://one.example/orders/who', new Response('me')]]), kept = new Map();
  const src = readFileSync(new URL('../shared/push.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
  /** push.js as a page at this address has it. */
  const page = (at) => new Function('appUrl', 'caches', 'localStorage', 'navigator', 'PushManager', 'Notification', 'globalThis', `${src}; return { startPush, forgetPush };`)(
    (p) => new URL(p, 'https://one.example/').href, cacheFor(store, at), { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
    { serviceWorker: { getRegistration: async () => null } }, class {}, { permission: 'granted' }, { PushManager: 1, Notification: 1 });
  const words = async () => { const w = worker({ store }); await w.push(MSG); return w.shown[0].title; };
  const soon = () => new Promise((ok) => setTimeout(ok, 5));
  const on = () => kept.set('onesolar-push', JSON.stringify({ who: 'me', at: 'x', looked: Date.now() }));
  for (const app of ['', 'account/', 'orders/', 'events/']) {
    on();
    page(`https://one.example/${app}`).startPush({}, 'me');
    await soon();
    assert.equal(await words(), MSG.title, `turned on in /${app}`);
    assert.deepEqual([...store.keys()], ['https://one.example/who'], 'one place, and strays are gone');
    page('https://one.example/sign-in/').startPush({}, null);   // the session ran out
    await soon();
    assert.equal(await words(), 'one.solar');
    page('https://one.example/inventory/').startPush({}, 'me');   // the same person is back
    await soon();
    assert.equal(await words(), MSG.title);
    await page('https://one.example/orders/').forgetPush();   // signing out in another app
    assert.equal(await words(), 'one.solar');
    assert.equal(store.size, 0);
  }
});

await test('a tap opens the page, in its tab when there is one, and never another site', async () => {
  const w = worker({ open: ['https://one.example/orders/#/requests/SG26-014'] });
  await w.tap('orders/#/requests/SG26-014');
  assert.deepEqual([w.focused.length, w.opened.length], [1, 0]);
  await w.tap('events/#/events/1');
  assert.deepEqual(w.opened, ['https://one.example/events/#/events/1']);
  for (const bad of ['https://evil.example/', '//evil.example/x', 'javascript:alert(1)']) await w.tap(bad);
  assert.deepEqual(w.opened.slice(1), ['https://one.example/', 'https://one.example/', 'https://one.example/']);
});

await test('the key for reaching a device never comes to the website', () => {
  for (const f of ['shared/push.js', 'sw.js', 'orders/js/api.js', 'orders/js/views/account.js', 'orders/js/views/adminWorkflow.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /private_key|push_sender_keys|push_keys/, f);
  }
});

console.log(`${passed} passed`);
