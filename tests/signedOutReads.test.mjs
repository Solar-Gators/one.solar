/**
 * softReads() (orders/js/ui.js): a read that fails because the person signed out, or somebody else signed in, while it was
 * running is not reported; any other failure still is.
 *
 *   node tests/signedOutReads.test.mjs
 */
import assert from 'node:assert/strict';
import { softReads } from '../orders/js/ui.js';
import { personIs, askWith } from '../orders/js/whoAsked.js';

const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(e));   // what the error log (Diagnostics) would get
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const denied = () => new Error('permission denied for table sponsor_cards');
const lateFail = async (ms = 30) => { await wait(ms); throw denied(); };
let signIn = null;   // the sign-in itself (what Supabase keeps), which auth.js asks for
askWith(async () => signIn);
const arrive = (uid) => { signIn = uid; personIs(uid); };

/** Run one slow read, do something meanwhile, and say what was logged and shown. */
async function read(meanwhile = () => {}) {
  const logged = [];
  const was = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    const load = softReads();
    const answer = load(lateFail(), ['kept'], 'sponsor follow-ups');
    await wait(5);
    await meanwhile();
    assert.deepEqual(await answer, ['kept'], 'the page still gets its fallback');
    return { logged: logged.length, shown: load.note() !== '' };
  } finally {
    console.error = was;
  }
}
const QUIET = { logged: 0, shown: false };
const SAID = { logged: 1, shown: true };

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

console.log('Reads that outlast the sign-in');

await test('still signed in: a permission error is logged and shown', async () => {
  arrive('ann');
  assert.deepEqual(await read(), SAID);
});
await test('signed out during the read: nothing is logged or shown', async () => {
  arrive('ann');
  assert.deepEqual(await read(() => arrive(null)), QUIET);
});
await test('the sign-in is gone but the page has not heard yet: nothing either', async () => {
  arrive('ann');
  assert.deepEqual(await read(() => { signIn = null; }), QUIET);
});
await test('the sponsor follow-ups: the cards arrived, then the person signed out, so their watchers are refused', async () => {
  arrive('ann');
  const watchers = async () => { if (!signIn) throw new Error('permission denied for table sponsor_watchers'); return []; };
  const followUps = async () => { await wait(5); await wait(20); return watchers(); };   // api.listSponsorCards: one read after the other
  const logged = [];
  const was = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    const load = softReads();
    const answer = load(followUps(), [], 'sponsor follow-ups');
    await wait(8);
    signIn = null;   // signed out; the page hears of it later
    assert.deepEqual(await answer, []);
    assert.deepEqual([logged, load.note()], [[], '']);
  } finally {
    console.error = was;
  }
});
await test('somebody else signed in, here or in another tab', async () => {
  arrive('ann');
  assert.deepEqual(await read(() => arrive('bo')), QUIET);
  arrive('ann');
  assert.deepEqual(await read(() => { signIn = 'bo'; }), QUIET);
});
await test('the same person signed out and in again', async () => {
  arrive('ann');
  assert.deepEqual(await read(() => { arrive(null); arrive('ann'); }), QUIET);
});
await test('the sign-in cannot be checked (no connection), or signing out did not work: still said', async () => {
  arrive('ann');
  askWith(async () => undefined);
  assert.deepEqual(await read(), SAID);
  askWith(async () => { throw new Error('Failed to fetch'); });
  assert.deepEqual(await read(), SAID);
  askWith(async () => signIn);
  assert.deepEqual(await read(async () => { await wait(5); }), SAID);
});
await test('a page drawn signed out: a failure is said', async () => {
  arrive(null);
  assert.deepEqual(await read(), SAID);
});
await test('nothing reaches the error log', async () => {
  await wait(20);
  assert.deepEqual(unhandled, []);
});

console.log(`\n${passed} passed`);
