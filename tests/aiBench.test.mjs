/**
 * Runs the benchmark of what an AI can find and do (tools/ai-bench) when something it depends on changed: the AI server, the benchmark, or a
 * database update that touches an ai_ or aix_ function. Otherwise it takes no time.   Always: node tools/ai-bench/run.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { baseline, worse } from '../tools/ai-bench/run.mjs';

const root = new URL('../', import.meta.url);
const git = (...args) => execFileSync('git', args, { cwd: fileURLToPath(root), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** On GitHub: against main just before this change. Here: against where the branch left main, with what isn't committed yet. */
function changed() {
  try {
    const base = process.env.GITHUB_ACTIONS ? 'HEAD^1' : git('merge-base', 'origin/main', 'HEAD');
    return [...git('diff', '--name-only', '--diff-filter=d', base).split('\n'), ...git('ls-files', '--others', '--exclude-standard').split('\n')];
  } catch {
    return null;   // nothing to compare with: measure
  }
}
export const touchesAi = (file, text) => /^(supabase\/functions\/(_shared\/ai-mcp|ai\/)|tools\/(ai-bench\/|ai-practice))/.test(file) || (/^supabase\/migrations\//.test(file) && /\baix?_\w+/.test(text()));

console.log('What an AI finds and does (tools/ai-bench)');
let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};

await test('it runs for the AI part and not for the rest, and says so when something got worse', () => {
  assert.ok(touchesAi('supabase/functions/_shared/ai-mcp.js') && touchesAi('supabase/migrations/999_x.sql', () => 'create function public.aix_a()'));
  assert.ok(!touchesAi('supabase/migrations/999_x.sql', () => 'the main_ x') && !touchesAi('orders/js/api.js'));
  const was = baseline();
  assert.deepEqual(worse(was, was), []);
  const now = structuredClone(was);
  now.phrases.member.five -= 3;
  now.phrases.admin.heldFive -= 2;
  now.tools.member *= 1.2;
  const [name] = Object.keys(now.requests);
  now.requests[name].calls++;
  assert.equal(worse(now, was).length, 4);
});

const files = changed();
if (files && !files.some((f) => touchesAi(f, () => readFileSync(new URL(f, root), 'utf8')))) console.log('  (the AI part didn\'t change, so nothing was measured)');
else {
  await test('nothing got worse', () => {
    try { console.log(execFileSync(process.execPath, ['tools/ai-bench/run.mjs'], { cwd: fileURLToPath(root), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\n').filter((l) => /phrases|tool list|to ask/.test(l)).map((l) => `    ${l}`).join('\n')); } catch (e) { throw new Error(e.stderr || e.message); }
  });
}
console.log(`\n${passed} passed`);
