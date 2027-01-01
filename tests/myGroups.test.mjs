/**
 * Who has which of their own groups in the side menu, under My work (shared/my-groups.js), and which row is lit there.
 *
 *   node tests/myGroups.test.mjs
 */
import assert from 'node:assert/strict';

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

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
globalThis.matchMedia = () => ({ matches: false });
globalThis.addEventListener = () => {};
globalThis.document = { documentElement: { setAttribute() {} } };
globalThis.window = globalThis;
globalThis.location = { href: 'http://localhost/', pathname: '/', hash: '' };
const { askEarly, askGroups, followGroups, giveGroups, groupsFrom, groupsNow, rowsFor, spaceAt } = await import('../shared/my-groups.js');
const { browserOf, forgetPerson } = await import('../shared/forget.js');
const { isDue, sawAnswer } = await import('../shared/groups-due.js');

const sub = (id, more) => ({ id, name: id, division_id: 'd1', sort: 0, archived_at: null, ...more });
const space = (key, subsystem_id, more) => ({ key, subsystem_id, archived_at: null, created_at: '2026-09-01', ...more });
const place = (subsystem_id, main = false) => ({ subsystem_id, main });
const keys = (x) => groupsFrom(x).map((g) => g.key);

console.log('Your own groups in the side menu');
await test('a row for each subsystem you are in, your main one first', () => {
  assert.deepEqual(keys({ places: [place('Motor'), place('Battery', true), place('Array')], subsystems: [sub('Array', { sort: 2 }), sub('Motor', { sort: 1 }), sub('Battery', { sort: 3 })],
    spaces: [space('ARR', 'Array'), space('MOT', 'Motor'), space('BAT', 'Battery')] }), ['BAT', 'MOT', 'ARR']);
});
await test('no row: no subsystem, only a division, no Space (or one you can\'t open), an archived Space, an archived subsystem, somebody else\'s', () => {
  const subsystems = [sub('Battery')], spaces = [space('BAT', 'Battery')];
  assert.deepEqual(keys({ places: [], subsystems, spaces }), []);
  assert.deepEqual(keys({ places: [place(null, true)], subsystems, spaces }), []);
  assert.deepEqual(keys({ places: [place('Battery')], subsystems, spaces: [] }), []);
  assert.deepEqual(keys({ places: [place('Battery')], subsystems, spaces: [space('BAT', 'Battery', { archived_at: '2026-10-01' })] }), []);
  assert.deepEqual(keys({ places: [place('Battery')], subsystems: [sub('Battery', { archived_at: '2026-10-01' })], spaces }), []);
  assert.deepEqual(keys({ places: [place('Motor')], subsystems, spaces }), []);
});
await test('two Spaces for one subsystem: the subsystem\'s own, which is the older', () => {
  assert.deepEqual(keys({ places: [place('Battery')], subsystems: [sub('Battery')], spaces: [space('NEW', 'Battery', { created_at: '2026-10-01' }), space('BAT', 'Battery')] }), ['BAT']);
});
await test('from four on: two rows and the rest under "more"; the one you are in always has a row', () => {
  const list = ['A1', 'B1', 'C1', 'D1'].map((key) => ({ key }));
  const at = (key, l = list) => { const { shown, more } = rowsFor(l, key); return [shown, more].map((x) => x.map((g) => g.key).join(' ')); };
  assert.deepEqual(at('', list.slice(0, 3)), ['A1 B1 C1', '']);
  assert.deepEqual(at(''), ['A1 B1', 'C1 D1']);
  assert.deepEqual(at('B1'), ['A1 B1', 'C1 D1']);
  assert.deepEqual(at('D1'), ['A1 D1', 'B1 C1']);
});
await test('which Space an address is in', () => {
  assert.equal(spaceAt('#/projects/p/BAT/list?mine=1'), 'BAT');
  assert.equal(spaceAt('#/projects/item/BAT-24'), 'BAT');
  assert.equal(spaceAt('#/projects/list'), '');
  assert.equal(spaceAt('#/people'), '');
});

/** The answers of a database: table → rows (or an Error), and what was asked for. */
const db = (tables) => ({ asked: [], from(t) {
  this.asked.push(t);
  const answer = Promise.resolve(tables[t] instanceof Error ? { error: tables[t] } : { data: tables[t] });
  return { select: () => Object.assign(answer, { eq: () => answer }) };
}, rpc: () => Promise.resolve({ error: new Error('no colors') }) });
await test('remembered for the person who asked, and gone for the next one; a refusal keeps what was there', async () => {
  browserOf('u1');
  const tables = { person_org: [place('Battery', true)], org_subsystems: [sub('Battery')], pm_projects: [space('BAT', 'Battery')] };
  assert.deepEqual((await askGroups(db(tables), 'u1')).map((g) => g.key), ['BAT']);
  await assert.rejects(askGroups(db({ person_org: new Error('offline') }), 'u1'));
  assert.deepEqual(groupsNow('u1').map((g) => g.key), ['BAT']);
  assert.deepEqual(groupsNow('u2'), []);
  await askGroups(db(tables), 'u2');   // an answer that comes after somebody else signed in
  assert.deepEqual(groupsNow('u2'), []);
  browserOf('u2');
  assert.equal(kept.has('onesolar:groups'), false);
});
await test('one wait: nothing is asked after another answer; asked early, the menu does not ask again', async () => {
  const none = db({ person_org: [], org_subsystems: [sub('Battery')], pm_projects: [space('BAT', 'Battery')] });
  const answer = askGroups(none, 'u2');
  assert.deepEqual(none.asked, ['person_org', 'org_subsystems', 'pm_projects']);
  assert.deepEqual(await answer, []);
  browserOf('u6');
  const d = db({ person_org: [place('Battery')], org_subsystems: [sub('Battery')], pm_projects: [space('BAT', 'Battery')] }), seen = [];
  askEarly(d, 'u6');
  followGroups({ db: d, uid: 'u6', inWorkbench: false, set: (l) => seen.push(l.length) });
  await new Promise((ok) => setTimeout(ok, 5));
  assert.deepEqual([d.asked.length, seen], [3, [0, 1]]);
});
await test('asked at most every 30 minutes; again after a sign-in, a change to groups, subsystems or a Space, and for somebody else', async () => {
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  try {
    browserOf('u3');
    const tables = { person_org: [place('Battery', true)], org_subsystems: [sub('Battery')], pm_projects: [space('BAT', 'Battery')] };
    const page = async () => { const d = db(tables), seen = []; followGroups({ db: d, uid: 'u3', inWorkbench: false, set: (l) => seen.push(l.length) }); await new Promise((ok) => setTimeout(ok, 5)); return [d.asked.length, seen.at(-1)]; };
    assert.deepEqual(await page(), [3, 1]);
    now += 29 * 60_000;
    assert.deepEqual(await page(), [0, 1]);
    now += 60_000;
    assert.deepEqual(await page(), [3, 1]);
    for (const fn of ['set_person_org', 'person_save', 'pm_save_project', 'org_archive_subsystem', 'org_subsystem_icon']) {
      sawAnswer(`https://db.example/rest/v1/rpc/${fn}`);
      assert.equal(isDue('u3'), true, fn);
      assert.equal(groupsNow('u3').length, 1, 'still shown');
      assert.equal((await page())[0], 3, fn);
    }
    for (const signIn of ['token?grant_type=password', 'verify']) {
      sawAnswer(`https://db.example/auth/v1/${signIn}`);
      assert.equal((await page())[0], 3, signIn);
    }
    for (const other of ['rest/v1/rpc/pm_save_view', 'rest/v1/rpc/org_choose_leads', 'rest/v1/person_org?select=*', 'auth/v1/token?grant_type=refresh_token']) sawAnswer(`https://db.example/${other}`);
    assert.deepEqual(await page(), [0, 1]);
    assert.equal(isDue('u4'), true);
  } finally { Date.now = real; }
});
await test('Workbench hands over what it read: the menu asks nothing; nothing is kept after signing out', async () => {
  browserOf('u5');
  const d = db({}), seen = [];
  followGroups({ db: d, uid: 'u5', inWorkbench: true, set: (l) => seen.push(l.length) });
  giveGroups('u5', { places: [place('Battery')], subsystems: [sub('Battery')], spaces: [space('BAT', 'Battery')] });
  assert.deepEqual([d.asked, seen, isDue('u5')], [[], [0, 1], false]);
  await forgetPerson().catch(() => {});
  assert.equal(kept.has('onesolar:groups'), false);
  giveGroups('u5', { places: [] });
  assert.equal(kept.has('onesolar:groups'), false);
});
console.log(`\n${passed} passed`);
process.exit();   // (Workbench's 10 seconds are still counting)
