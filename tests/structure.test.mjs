/**
 * The site keeps its shape while many people and their AIs add to it:
 *   1. shared/ is for every app, so it uses nothing from one of them (only the list of apps, hub/apps.js);
 *   2. no new circles of files that need each other;
 *   3. no file grows past FILE_LINES lines, and the ones that are longer only get shorter;
 *   4. a style such as .is-bad names the part it belongs to. Alone it also reaches every other app's .is-bad;
 *   5. the connection to the database is made in one place, orders/js/supabase.js.
 * The numbers below may only go down. Fewer now? Lower the number. Over it? Move something out, don't raise it.
 *
 *   node tests/structure.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { siteFiles } from '../tools/build-site.mjs';
import { importsIn } from '../tools/page-files.mjs';

const MOST = { circles: 4, loneStates: 16, connections: 1 };
const FILE_LINES = 1000;
const LONGER = {
  'evals/index.html': 4401,
  'orders/css/styles.css': 2830,
  'shared/onesolar.css': 1854,
  'orders/js/views/projects/timeline.js': 1748,
  'orders/css/projects.css': 1746,
  'orders/js/views/requestDetail.js': 1461,
  'sgaa/app.js': 1413,
  'hub/home.js': 1290,
  'orders/js/api.js': 1287,
  'orders/js/views/requestForm.js': 1180,
  'orders/js/views/projects/kit.js': 1126,
  'orders/js/views/projects/item.js': 1086,
  'orders/js/views/sponsors.js': 1048,
};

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
/** Not more than MOST allows; what there is gets listed, so the new one is easy to see. */
const atMost = (what, found, say) => assert.ok(found.length <= MOST[what], `${found.length} ${say}, and ${MOST[what]} is the most:\n${found.join('\n')}`);

const files = siteFiles().filter((f) => /\.(js|html|css)$/.test(f) && !/^gatorwire\/|^shared\/vendor\//.test(f));   // GatorWire is built from tools/gatorwire
const text = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r/g, '')]));
const scripts = files.filter((f) => !f.endsWith('.css'));
const needs = Object.fromEntries(scripts.map((f) => [f, importsIn(text[f], posix.dirname(f)).filter((x) => text[x])]));
const later = (f) => [...text[f].matchAll(/\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)].map((m) => posix.normalize(posix.join(posix.dirname(f), m[1])));

console.log('The shape of the site');

test('shared/ uses nothing from an app', () => {
  const wrong = scripts.filter((f) => f.startsWith('shared/')).flatMap((f) => [...needs[f], ...later(f)].filter((x) => !x.startsWith('shared/') && x !== 'hub/apps.js').map((x) => `${f} uses ${x}`));
  assert.deepEqual(wrong, []);
});

/** Groups of files where each one needs, in the end, all the others (Tarjan's way of finding them). */
function circles(graph) {
  const at = {}, low = {}, open = [], found = [];
  let n = 0;
  const visit = (f) => {
    at[f] = low[f] = n++;
    open.push(f);
    for (const x of graph[f]) {
      if (at[x] === undefined) visit(x);
      if (open.includes(x)) low[f] = Math.min(low[f], low[x]);
    }
    if (low[f] !== at[f]) return;
    const group = open.splice(open.indexOf(f));
    if (group.length > 1) found.push(group.sort().join(' + '));
  };
  Object.keys(graph).forEach((f) => at[f] === undefined && visit(f));
  return found;
}
test('no new circle of files that need each other', () => {
  assert.deepEqual(circles({ a: ['b'], b: ['c'], c: ['b', 'd'], d: [], e: ['a'] }), ['b + c']);
  atMost('circles', circles(needs), 'circles');
});

test(`no file grows past ${FILE_LINES} lines, and longer ones only get shorter`, () => {
  const long = files.map((f) => [f, text[f].split('\n').length]).filter(([f, n]) => n > (LONGER[f] || FILE_LINES));
  assert.deepEqual(long.map(([f, n]) => `${f}: ${n} lines, and ${LONGER[f] || FILE_LINES} is the most. Put the new part in a file of its own.`), []);
});

/** Selectors that are only a state: ".is-bad", ".is-bad:hover", ".is-open .is-bad". */
const lone = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/)).map((s) => s.trim())
  .filter((s) => /^(?:(?::root|html|body)?(?:\[[^\]]*\])?\s+)?(?:\.(?:is|has)-[\w-]+(?::[\w-]+)*[\s>+~]*)+$/.test(s));
test('a state never styled by itself', () => {
  assert.deepEqual(lone('.a.is-bad { } .is-bad { } .b, .is-bad:hover { } .x .is-bad { } [data-theme="dark"] .is-bad { } .is-bad span { } .c:is(.is-a, .is-b) { } @media (x) { .is-on { } }'), ['.is-bad', '.is-bad:hover', '[data-theme="dark"] .is-bad', '.is-on']);
  atMost('loneStates', files.filter((f) => !f.endsWith('.js')).flatMap((f) => (f.endsWith('.css') ? [text[f]] : [...text[f].matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1])).flatMap(lone).map((s) => `${f}: ${s}`)), 'states styled by themselves');
});

test('one connection to the database', () => {
  atMost('connections', scripts.filter((f) => /@supabase\/supabase-js@/.test(text[f])), 'files load the database library');
});

console.log(`\n${passed} passed`);
