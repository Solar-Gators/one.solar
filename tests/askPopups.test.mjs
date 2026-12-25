/**
 * Questions use one.solar's own dialog (shared/ask.js), never the browser's confirm(), alert() or prompt(); and
 * they're waited for: "if (ask(…))" without await would always be a yes, and delete without asking.
 *
 *   node tests/askPopups.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

/** Places that may still use the browser's own, with the reason. Keep this list short. */
const ALLOWED = [
  [/^gatorwire\//, 'built from its own project; not edited here'],
  [/^scope-map\//, 'a page of its own that also works as a downloaded file, without shared/'],
  [/^shared\/vendor\//, "other people's code"],
];
const NATIVE = /(?<![\w.$])(?:(?:window|globalThis|self)\s*\.\s*)?(?:confirm|alert|prompt)\s*\(\s*(?:[^)\s]|$)/;
const NOT_AWAITED = /[(!&|=?:,]\s*(?:ask|askText|askLeave)\(\s*(?:[^)\s]|$)/;

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message.split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const files = execSync('git ls-files "*.js" "*.html"', { encoding: 'utf8' }).split('\n')
  .filter((f) => f && !/^(tests|tools|docs|supabase|node_modules)\//.test(f) && !ALLOWED.some(([re]) => re.test(f)));
/** Every line of the site that matches, leaving out comments. */
const find = (re) => files.flatMap((f) => readFileSync(f, 'utf8').split(/\r?\n/)
  .flatMap((line, i) => (re.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line) ? [`${f}:${i + 1}`] : [])));

test('the checks catch what they should, and leave the rest alone', () => {
  for (const s of ["if (!confirm('Sure?')) return;", 'x && window.confirm(`a`)', 'alert(err.message)', "const n = prompt('Name')"]) assert.match(s, NATIVE);
  for (const s of ['install.prompt()', 'the old confirm()', 'askConfirm(x)', "await ask({ title: 'x' })"]) assert.doesNotMatch(s, NATIVE);
  for (const s of ["if (ask({ title: 'x' })) go();", 'if (!ask({})) return;', 'if (a && ask({}))', 'const v = askText({})']) assert.match(s, NOT_AWAITED);
  for (const s of ['if (!(await ask({}))) return;', 'const v = await askText({})', 'const f = (u) => ask({ u })']) assert.doesNotMatch(s, NOT_AWAITED);
});
test("no page uses the browser's own pop-ups (use ask() or askText() from shared/ask.js)", () => assert.deepEqual(find(NATIVE), []));
test('every question is waited for (await ask(…))', () => assert.deepEqual(find(NOT_AWAITED), []));

console.log(`\n${passed} passed`);
