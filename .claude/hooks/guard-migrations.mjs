/**
 * Claude Code runs this before every file edit (.claude/settings.json). It refuses edits to a database update that is already
 * on main: it has run on the live database, so changing the file would only make the two disagree. A new migration, or one
 * that is only on this branch, can be edited freely. tests/migrationHistory.test.mjs checks the same thing on GitHub, for
 * changes made any other way.
 */
import { execFileSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { tool_input: given = {}, cwd = process.cwd() } = JSON.parse(input);
const file = resolve(cwd, given.file_path || given.notebook_path || '');
if (!/[\\/]supabase[\\/]migrations[\\/]\d{3}_[^\\/]*\.sql$/i.test(file)) process.exit(0);

const git = (...args) => {
  try {
    return execFileSync('git', ['-C', dirname(file), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};
const main = git('rev-parse', '--verify', 'origin/main') ? 'origin/main' : 'HEAD';
if (git('ls-tree', '--name-only', main, basename(file))) {
  console.error(`${basename(file)} is already on main, so it has run on the live database and can't be changed. Put the change in a new migration with the next number (see supabase/CLAUDE.md).`);
  process.exit(2);   // 2 = refuse, and tell Claude why
}
