/**
 * The guides (docs/, README.md and every CLAUDE.md) match the repository: links lead somewhere, folder guides name every
 * page file, and the file every assistant reads each session stays short.
 *
 *   node tests/guides.test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, ROOT), 'utf8');
const guides = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.md'], { cwd: fileURLToPath(ROOT), encoding: 'utf8' })
  .split('\n').filter((f) => f && existsSync(new URL(f, ROOT)));
const prose = (text) => text.replace(/^```[^]*?^```/gm, '').replace(/`[^`\n]*`/g, (m) => 'x'.repeat(m.length));
/** The way GitHub turns a heading into a link: lowercase, spaces to dashes, punctuation dropped. */
const slug = (h) => h.trim().toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const headings = (f) => new Set([...read(f).replace(/^```[^]*?^```/gm, '').matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1])));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 20).join('\n    ')}`);
    process.exitCode = 1;
  }
}

console.log('Guides');
test('every link in a guide leads to a file, and to a heading that exists', () => {
  const bad = [];
  for (const f of guides) {
    for (const [, target] of prose(read(f)).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      const [path, hash] = target.split('#');
      const to = path ? new URL(path, new URL(f, ROOT)) : new URL(f, ROOT);
      if (!existsSync(to)) bad.push(`${f}: ${target}`);
      else if (hash && to.pathname.endsWith('.md') && !headings(fileURLToPath(to).slice(fileURLToPath(ROOT).length).replaceAll('\\', '/')).has(decodeURIComponent(hash))) bad.push(`${f}: ${target} (no such heading)`);
    }
  }
  assert.ok(guides.length > 20, 'found the guides');
  assert.deepEqual(bad, []);
});

for (const [app, logic] of [['projects', 'projects'], ['inventory', 'inventory'], ['events', 'events']]) {
  test(`orders/js/views/${app}/CLAUDE.md names every file there, and only files that exist`, () => {
    const text = read(`orders/js/views/${app}/CLAUDE.md`);
    const js = (dir) => readdirSync(new URL(dir, ROOT)).filter((f) => f.endsWith('.js'));
    const views = js(`orders/js/views/${app}/`);
    const known = new Set([...views, ...js(`orders/js/${logic}/`)]);
    assert.deepEqual([...known].filter((f) => !text.includes(`\`${f}\``)), [], 'not in the guide');
    assert.deepEqual([...text.matchAll(/`([\w.-]+\.js)`/g)].map((m) => m[1]).filter((f) => !known.has(f)), [], 'named, but gone');
  });
}

test('test files named in tests/CLAUDE.md exist', () => {
  const text = read('tests/CLAUDE.md');
  const files = readdirSync(new URL('tests/', ROOT)).filter((f) => f.endsWith('.test.mjs')).map((f) => f.toLowerCase());
  for (const [, words] of text.matchAll(/run-all\.mjs ([\w ]+)`/g)) {
    for (const w of words.split(' ')) assert.ok(files.some((f) => f.includes(w.toLowerCase())), `no test file has "${w}" in its name`);
  }
});

test('CLAUDE.md stays short: every session reads all of it', () => {
  assert.ok(read('CLAUDE.md').split('\n').length <= 85, 'move details into the CLAUDE.md of the folder they are about');
});

console.log(`\n${passed} passed`);
