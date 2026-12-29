/**
 * Each page's code comes when the page is opened (orders/js/pageCode.js), so a wrong file or name in the router no
 * longer breaks the site at once. These checks find it before anyone opens the page.
 *
 *   node tests/pageCode.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { posix } from 'node:path';
import { pageCode } from '../orders/js/pageCode.js';
import { friendlyMessage, isCodeError, CODE_TEXT, OFFLINE_TEXT } from '../orders/js/messages.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const exportsOf = (code) => new Set([
  ...[...code.matchAll(/^export (?:async )?(?:function|const|let|class) ([\w$]+)/gm)].map((m) => m[1]),
  ...[...code.matchAll(/^export \{([^}]+)\}/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(/\s+as\s+/).at(-1))),
]);

console.log('Page code');

await test('every page the router can open: its file exists and has that name', () => {
  const router = read('orders/js/router.js');
  const lists = [...router.matchAll(/^const \{([^}]+)\} = pageCode\(\(\) => import\('\.\/(views\/[^']+)'\)\);$/gm)];
  assert.equal(lists.length, router.match(/= pageCode\(/g).length, 'write each one as: const { name } = pageCode(() => import(\'./views/file.js\'));');
  assert.ok(lists.length > 40);
  const have = new Set(['renderLogin']);
  for (const [, names, file] of lists) {
    const found = exportsOf(read(`orders/js/${file}`));
    for (const n of names.split(',').map((x) => x.trim())) {
      assert.ok(found.has(n), `${file} has no "${n}"`);
      have.add(n);
    }
  }
  for (const [, view] of router.matchAll(/\bview: (render\w+)/g)) assert.ok(have.has(view), `${view} comes from nowhere`);
});

await test('opening an app fetches no other page: only the sign-in page is part of the start', () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, to] of read(file).matchAll(/^\s*(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?['"](\.[^'"]+)['"]/gm)) walk(posix.join(posix.dirname(file), to));
  };
  walk('orders/js/main.js');
  assert.deepEqual([...seen].filter((f) => /^orders\/js\/(views|projects|inventory|events|vault)\//.test(f)), ['orders/js/views/login.js'],
    'something that every app loads imports a page: import() it where it is used, or move the shared part to a small file');
});

await test('every page built on orders/js says "Loading…" before its code is there', () => {
  const root = new URL('../', import.meta.url);
  const pages = readdirSync(root).filter((d) => existsSync(new URL(`${d}/index.html`, root))).map((d) => `${d}/index.html`).filter((f) => /js\/main\.js"/.test(read(f)));
  assert.ok(pages.length >= 12);
  for (const f of pages) assert.match(read(f), /<main id="app"[^>]*><p class="first-load muted" role="status">Loading…<\/p><\/main>/, f);
});

await test('a page is fetched once; after a failure the next try asks again', async () => {
  let asked = 0, broken = true;
  const { show } = pageCode(async () => {
    asked++;
    if (broken) throw new TypeError('Failed to fetch dynamically imported module: http://x/a.js');
    return { show: async (a, b) => `${a} ${b}` };
  }, async () => '');
  await assert.rejects(show(1, 2), /dynamically imported/);
  await assert.rejects(show.code(), /dynamically imported/);
  broken = false;
  assert.equal(await show(1, 2), '1 2');
  assert.equal(await show.code(), '');
  assert.equal(await show(3, 4), '3 4');
  assert.equal(asked, 3);
});

await test('it says when a newer version is live, and never waits long to find out', async () => {
  const page = async () => ({ show: () => {} });
  assert.equal(await pageCode(page, async () => 'def456').show.code(), 'def456');
  assert.equal(await pageCode(page, async () => { throw new Error('offline'); }).show.code(), '');
  // how long it means to wait, not how long this computer takes
  const real = globalThis.setTimeout, waits = [];
  globalThis.setTimeout = (fn, ms, ...rest) => { waits.push(ms); return real(fn, 0, ...rest); };
  try { assert.equal(await pageCode(page, () => new Promise(() => {})).show.code(), ''); } finally { globalThis.setTimeout = real; }
  assert.equal(waits.length, 1);
  assert.ok(waits[0] < 3000);
});

await test('a file that did not arrive is told apart from the database being out of reach (Chrome, Firefox, Safari)', () => {
  for (const m of ['Failed to fetch dynamically imported module: https://x/a.js', 'error loading dynamically imported module: https://x/a.js', 'Importing a module script failed.',
    "The requested module './ui.js' does not provide an export named 'esc'", "Importing binding name 'esc' is not found."]) {
    assert.ok(isCodeError(new Error(m)), m);
    assert.equal(friendlyMessage(new Error(m)), CODE_TEXT);
  }
  assert.ok(!isCodeError(new Error('Failed to fetch')));
  assert.equal(friendlyMessage(new TypeError('Failed to fetch')), OFFLINE_TEXT);
});

console.log(`\n${passed} passed`);
