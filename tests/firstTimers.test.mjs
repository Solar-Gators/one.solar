/**
 * What first-time users tripped on (December 2026), as rules that hold for the whole site.
 *
 *   node tests/firstTimers.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const files = ['orders/js', 'shared', 'hub', 'sgaa', 'evals'].flatMap((dir) => readdirSync(ROOT + dir, { recursive: true }).filter((f) => /\.(js|html)$/.test(f)).map((f) => `${dir}/${f.replaceAll('\\', '/')}`));

console.log('First-time users');

test('a question that offers "Cancel…" has other words on the button that does nothing', () => {
  let found = 0;
  for (const f of files) for (const [i, line] of readFileSync(ROOT + f, 'utf8').split('\n').entries()) {
    if (!/\b(ok|submit): ['"`]Cancel\b/.test(line)) continue;
    found++;
    assert.match(line, /\bcancel: ['"`](?!Cancel\b)\w/, `${f}:${i + 1}`);
  }
  assert.ok(found >= 5, `only ${found} found: do the questions look different now?`);
});

console.log(`\n${passed} passed`);
