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
globalThis.location = { href: 'http://localhost/', pathname: '/', hash: '' };
const { askGroups, groupsFrom, groupsNow, rowsFor, spaceAt } = await import('../shared/my-groups.js');
const { browserOf } = await import('../shared/forget.js');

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
  return { select: () => ({ eq: () => answer, in: () => answer }) };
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
await test('somebody without a group costs one question', async () => {
  const none = db({ person_org: [] });
  assert.deepEqual(await askGroups(none, 'u2'), []);
  assert.deepEqual(none.asked, ['person_org']);
});
console.log(`\n${passed} passed`);
