/** Undo after changing several Workbench items: everyone gets back what they had, and nothing someone changed since is touched. */
import assert from 'node:assert/strict';
import { planUndo, planUnarchive } from '../orders/js/projects/bulkUndo.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const row = (id, more = {}) => ({ id, key: id.toUpperCase(), version: 1, parent_id: null, archived_at: null, priority: 'medium', owner_id: null, start_date: null, due_date: null, labels: [], ...more });
const later = (rows, change) => rows.map((r) => ({ ...r, ...change(r) }));

test('each item gets what it had; the same values go back together, and labels one at a time', () => {
  const before = [row('a', { due_date: '2027-01-05' }), row('b', { due_date: '2027-01-05', labels: ['cad'] }), row('c')];
  const after = later(before, (r) => ({ version: 2, due_date: '2027-02-01', labels: [...r.labels, 'rush'] }));
  assert.deepEqual(planUndo(['due_date', 'labels'], before, after, after), {
    groups: [{ ids: ['a', 'b'], patch: { due_date: '2027-01-05' } }, { ids: ['c'], patch: { due_date: null } }],
    labels: [{ id: 'a', version: 2, labels: [] }, { id: 'b', version: 2, labels: ['cad'] }, { id: 'c', version: 2, labels: [] }], skipped: [] });
});

test('an item changed since is left alone and named; one the change left as it was is not touched', () => {
  const before = [row('a'), row('b'), row('c', { priority: 'high' }), row('d')];
  const after = later(before, (r) => (r.id === 'c' ? {} : { version: 2, priority: 'high' }));
  const now = later(after, (r) => (r.id === 'b' ? { version: 3 } : {})).filter((r) => r.id !== 'd');
  assert.deepEqual(planUndo(['priority'], before, after, now), { groups: [{ ids: ['a'], patch: { priority: 'medium' } }], labels: [], skipped: ['B', 'D'] });
});

test('archiving: the top one brings back what went with it, and what was archived before stays archived', () => {
  const old = '2026-11-01T00:00:00Z', at = '2026-12-29T00:00:00Z';
  const before = [row('top'), row('kid', { parent_id: 'top' }), row('gone', { parent_id: 'top', archived_at: old }), row('under', { parent_id: 'gone', archived_at: old }), row('other'), row('was', { archived_at: old })];
  const after = later(before, (r) => (r.archived_at ? {} : { version: 2, archived_at: at }));
  assert.deepEqual(planUnarchive(['kid', 'top', 'other', 'was'], before, after, after), { restore: ['top', 'other'], archive: ['gone'], skipped: [] });
  const now = later(after, (r) => (r.id === 'other' ? { version: 3, archived_at: null } : {}));
  assert.deepEqual(planUnarchive(['kid', 'top', 'other'], before, after, now), { restore: ['top'], archive: ['gone'], skipped: ['OTHER'] });
});

console.log(`\n${passed} passed`);
