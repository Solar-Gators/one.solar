/**
 * Database updates that are already on main have run on the live database, so they can't be edited, renamed or deleted: the
 * live one would no longer match the files. Fix things with a new, higher-numbered file.
 *
 * On GitHub this compares with main as it was just before the change (the first parent of the merge being tested). On your
 * computer it compares with where your branch left origin/main, uncommitted changes included.
 *
 *   node tests/migrationHistory.test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const DIR = 'supabase/migrations/';

/** What isn't simply a new file: ["M supabase/migrations/001_initial.sql", …] */
export const changedHistory = (nameStatus) => nameStatus.split('\n').filter((l) => l && !l.startsWith('A')).map((l) => l.replace(/\t/g, ' '));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 15).join('\n    ')}`);
    process.exitCode = 1;
  }
}

console.log('Migration history');
test('only new files count as allowed', () => {
  assert.deepEqual(changedHistory('A\tsupabase/migrations/098_new.sql\n'), []);
  assert.deepEqual(changedHistory('M\tsupabase/migrations/001_initial.sql\nD\tsupabase/migrations/002_x.sql\nA\tsupabase/migrations/098_new.sql'),
    ['M supabase/migrations/001_initial.sql', 'D supabase/migrations/002_x.sql']);
});
test('no database update that is already on main was edited, renamed or deleted', () => {
  let base;
  try {
    base = process.env.CI ? git('rev-parse', 'HEAD^1') : git('merge-base', 'origin/main', 'HEAD');
  } catch {
    assert.fail(process.env.CI ? 'the commit before this one is missing: the checkout in ci.yml needs fetch-depth: 2' : 'there is no origin/main here: run git fetch origin');
  }
  assert.ok(git('ls-tree', '--name-only', base, DIR).split('\n').length > 90, 'found the updates on main');
  assert.deepEqual(changedHistory(git('diff', '--name-status', '--no-renames', base, '--', DIR)), [],
    'these already ran on the live database. Put them back, and make the change in a new migration');
});

console.log(`\n${passed} passed`);
