/**
 * What Claude Code gets from the repository (.claude/): the limits really limit, and the skills and the reviewer can be loaded.
 *
 *   node tests/assistantSetup.test.mjs
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, ROOT), 'utf8').replace(/\r\n/g, '\n');
const frontmatter = (f) => {
  const m = read(f).match(/^---\n([^]*?)\n---\n/);
  assert.ok(m, `${f} has no --- block at the top`);
  return Object.fromEntries(m[1].split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
};

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 12).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const settings = JSON.parse(read('.claude/settings.json'));

console.log('Assistant setup');
test('the shared settings only limit: nothing is approved in advance for everyone', () => {
  assert.deepEqual(Object.keys(settings).sort(), ['$schema', 'hooks', 'permissions']);
  assert.deepEqual(Object.keys(settings.permissions).sort(), ['ask', 'deny']);
  for (const rule of ['Bash(supabase *)', 'PowerShell(supabase *)', 'Bash(psql *)', 'PowerShell(psql *)', 'Bash(gh secret *)', 'Read(.env)']) {
    assert.ok(settings.permissions.deny.includes(rule), `missing: ${rule}`);
  }
});

const [group] = settings.hooks.PreToolUse;
const hook = group.hooks[0];
const tryEdit = (file, tool = 'Edit') => spawnSync(hook.command, hook.args.map((a) => a.replace('${CLAUDE_PROJECT_DIR}', fileURLToPath(ROOT))),
  { input: JSON.stringify({ tool_name: tool, cwd: fileURLToPath(ROOT), tool_input: { file_path: file } }), encoding: 'utf8' });
test('editing a migration that already ran is refused, with the reason', () => {
  assert.equal(group.matcher, 'Edit|Write|NotebookEdit');
  for (const file of ['supabase/migrations/001_initial.sql', fileURLToPath(new URL('supabase/migrations/097_season_budgets.sql', ROOT))]) {
    const r = tryEdit(file);
    assert.equal(r.status, 2, `${file}: ${r.stderr}`);
    assert.match(r.stderr, /new migration/);
  }
});
test('a new migration and every other file can be edited', () => {
  for (const file of ['supabase/migrations/999_new_thing.sql', 'orders/js/ui.js', 'supabase/CLAUDE.md', '']) assert.equal(tryEdit(file).status, 0, file);
});

test('each skill can be found: its name is its folder, and it says when to use it', () => {
  const skills = readdirSync(new URL('.claude/skills/', ROOT));
  assert.deepEqual(skills.sort(), ['database-change', 'finish-change', 'plan-feature', 'ui-proposal', 'usability-test']);
  for (const s of skills) {
    const f = frontmatter(`.claude/skills/${s}/SKILL.md`);
    assert.equal(f.name, s);
    assert.match(f.description, /\bUse (for|when|before)/, s);
    assert.ok(read('CLAUDE.md').includes(`\`${s}\``), `CLAUDE.md doesn't mention ${s}`);
  }
});
test('the permissions reviewer has no tool that edits files', () => {
  const f = frontmatter('.claude/agents/permissions-reviewer.md');
  assert.equal(f.name, 'permissions-reviewer');
  assert.deepEqual(f.tools.split(', ').sort(), ['Bash', 'Glob', 'Grep', 'Read']);
});

console.log(`\n${passed} passed`);
