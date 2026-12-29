/**
 * What GitHub Pages publishes (tools/build-site.mjs → .github/workflows/deploy.yml):
 *   - only the site: no tests, migrations, tools, docs or package files;
 *   - every page, script, style and icon the site refers to is in it (nothing 404s on the live site);
 *   - every library loaded from a CDN names an exact version (no floating "@2").
 *
 *   node tests/site.test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { buildSite } from '../tools/build-site.mjs';
import { PAGES, withCsp, gatorwireCspMeta } from '../tools/csp.mjs';
import { LIBRARIES, SOON, pageFiles, reader, routes, withPageFiles } from '../tools/page-files.mjs';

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

const out = mkdtempSync(join(tmpdir(), 'onesolar-site-'));
const files = buildSite({ out, version: 'test-sha' });
const published = new Set(files);

/**
 * References the live site never loads, with the reason. Keep this list short.
 * Solar Evals imports the fake backend only on localhost with ?fake (evals/index.html, FAKE), so it is
 * deliberately not published.
 */
const NOT_PUBLISHED_ON_PURPOSE = new Set(['tools/fake-supabase.js']);

console.log('Published site');

test('only the site is published (no tests, migrations, tools, docs or package files)', () => {
  const bad = files.filter((f) => /^(tests|supabase|tools|docs|node_modules|\.github|evals\/dev)\//.test(f) ||
    /^(package(-lock)?\.json|README\.md|\.gitignore|\.nvmrc|playwright\.config\.mjs)$/.test(f));
  assert.deepEqual(bad, []);
  for (const must of ['index.html', 'robots.txt', 'sitemap.xml', 'googleb518a5924a89d524.html', 'manifest.webmanifest', 'sw.js', 'account/index.html', 'connect-ai/index.html', 'help/index.html', 'inbox/index.html', 'people/index.html', 'sign-in/index.html', 'orders/index.html', 'finances/index.html', 'sponsors/index.html', 'admin/index.html', 'inventory/index.html', 'projects/index.html', 'events/index.html', 'vault/index.html',
    'evals/index.html', 'sgaa/index.html', 'gatorwire/index.html', 'scope-map/index.html', 'shared/config.js', 'hub/home.js']) {
    assert.ok(published.has(must), `${must} is missing from the site`);
  }
  assert.ok(existsSync(join(out, 'version.json')), 'version.json was not written');
  assert.equal(JSON.parse(readFileSync(join(out, 'version.json'), 'utf8')).sha, 'test-sha');
  // The page code knows its own commit too (shared/version-check.js compares it with version.json).
  assert.match(readFileSync(join(out, 'shared/version.js'), 'utf8'), /export const VERSION = "test-sha";/);
  assert.match(readFileSync(new URL('../shared/version.js', import.meta.url), 'utf8'), /export const VERSION = 'dev';/, 'the repo copy stays "dev"');
});

/** Local references in one published file, as site paths ("orders/js/api.js"). */
function referencesIn(file) {
  const text = readFileSync(join(out, file), 'utf8');
  const dir = posix.dirname(file);
  const refs = [];
  const add = (raw, base = dir) => {
    const ref = raw.trim().replace(/^['"]|['"]$/g, '');
    if (!ref || /^(https?:|mailto:|tel:|data:|blob:|javascript:|#|\/\/)/i.test(ref) || /[${}'"]|\s\+\s/.test(ref)) return; // built in code, not a fixed path
    const path = ref.split(/[?#]/)[0];
    if (!path) return;
    if (path.startsWith('/')) refs.push({ ref, resolved: null }); // absolute paths break under /one.solar/
    else refs.push({ ref, resolved: posix.normalize(posix.join(base, path)) });
  };
  const scripts = (code) => {
    for (const m of code.matchAll(/\bimport\s*(?:[\w*{}\s,]+\s*from\s*)?['"](\.{1,2}\/[^'"]+)['"]/g)) add(m[1]);
    for (const m of code.matchAll(/\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) add(m[1]);
    for (const m of code.matchAll(/new URL\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)) add(m[1]);
  };
  if (file.endsWith('.html')) {
    // The built GatorWire bundle is one minified file: only its <link>/<script src> tags are checked.
    for (const m of text.matchAll(/<(?:script|img|link|source|iframe)\b[^>]*?\s(?:src|href)=("[^"]*"|'[^']*')/gi)) add(m[1]);
    for (const m of text.matchAll(/<a\b[^>]*?\shref=("[^"]*"|'[^']*')/gi)) add(m[1]);
    if (!file.startsWith('gatorwire/')) for (const m of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) scripts(m[1]);
  } else if (/\.(m?js)$/.test(file)) {
    scripts(text);
  } else if (file.endsWith('.css')) {
    for (const m of text.matchAll(/url\(\s*([^)]+?)\s*\)/g)) add(m[1]);
  } else if (file.endsWith('.webmanifest')) {
    const manifest = JSON.parse(text);
    for (const icon of manifest.icons || []) add(icon.src);
    if (manifest.start_url) add(manifest.start_url);
  }
  return refs;
}

test('every local page, script, style and icon the site refers to is published', () => {
  const missing = [];
  for (const file of files) {
    if (!/\.(html|m?js|css|webmanifest)$/.test(file)) continue;
    for (const { ref, resolved } of referencesIn(file)) {
      if (resolved === null) { missing.push(`${file}: "${ref}" is an absolute path (breaks under /one.solar/)`); continue; }
      if (NOT_PUBLISHED_ON_PURPOSE.has(resolved)) continue;
      const ok = published.has(resolved) || published.has(posix.join(resolved, 'index.html')) || resolved === '.' ||
        resolved === 'version.json' || // written by the build itself (--version)
        (resolved.endsWith('/') && published.has(resolved + 'index.html'));
      if (!ok) missing.push(`${file}: "${ref}" → ${resolved}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('every library from a CDN names an exact version', () => {
  const floating = [];
  for (const file of files) {
    if (!/\.(html|m?js)$/.test(file)) continue;
    const text = readFileSync(join(out, file), 'utf8');
    for (const m of text.matchAll(/cdn\.jsdelivr\.net\/npm\/((?:@[\w.-]+\/)?[\w.-]+)(@[^/'"\s)]*)?/g)) {
      if (!/^@\d+\.\d+\.\d+$/.test(m[2] || '')) floating.push(`${file}: ${m[1]}${m[2] || ' (no version)'}`);
    }
  }
  assert.deepEqual(floating, []);
});

test('every app page carries the Content-Security-Policy, up to date (tools/csp.mjs)', () => {
  const missing = PAGES.filter((page) => { const html = readFileSync(join(out, page), 'utf8'); return !html.includes('http-equiv="Content-Security-Policy"') || withCsp(html) !== html; });
  assert.deepEqual(missing, [], 'run: node tools/csp.mjs');
  for (const page of PAGES) {
    const html = readFileSync(join(out, page), 'utf8');
    assert.ok(html.indexOf('http-equiv="Content-Security-Policy"') < html.indexOf('<script'), `${page}: the policy must come before any script`);
    assert.equal(html.includes('api.weather.gov'), ['vault/index.html', 'projects/index.html'].includes(page), `${page}: only the pages with the 3D car may read the weather`);
  }
});

test('GatorWire cleans drawings, and its policy allows only its own script', () => {
  const html = readFileSync(join(out, 'gatorwire/index.html'), 'utf8');
  const lf = (s) => s.replace(/\r\n/g, '\n');
  assert.ok(html.includes('return gwCleanDrawing('), 'run: npm run gatorwire');
  assert.ok(html.includes(gatorwireCspMeta(html)), 'the policy is missing or out of date: npm run gatorwire');
  assert.ok(html.indexOf(gatorwireCspMeta(html)) < html.indexOf('<script'), 'the policy must come before any script');
  assert.equal(lf(readFileSync(join(out, 'gatorwire/purify.min.js'), 'utf8')),
    lf(readFileSync(new URL('../node_modules/dompurify/dist/purify.min.js', import.meta.url), 'utf8')), 'purify.min.js differs from the dompurify package: npm run gatorwire');
});

test('a new service worker clears old copies, not the 3D car\'s file (shared/car-file.js)', () => {
  const kept = readFileSync(join(out, 'shared/car-file.js'), 'utf8').match(/const CACHE = '([^']+)'/)[1], gone = [];
  let start;
  const self = { addEventListener: (type, f) => { if (type === 'activate') start = f; }, skipWaiting() {}, clients: { claim() {} } };
  const now = (v) => ({ then: (f) => now(f(v)) });   // a promise that's ready at once
  new Function('self', 'caches', 'Promise', readFileSync(join(out, 'sw.js'), 'utf8'))(self, { keys: () => now(['onesolar-v0', kept, 'sg-orders-3']), delete: (k) => gone.push(k) }, { all: (x) => x });
  start({ waitUntil() {} });
  assert.deepEqual(gone, ['onesolar-v0', 'sg-orders-3']);
});

// ---- each page's list of its own files (tools/page-files.mjs)
const repo = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const listed = (html) => [...html.matchAll(/<link rel="modulepreload" crossorigin href="([^"]+)">/g)].map((m) => m[1]);
/** What a file loads at once, found another way than page-files.mjs does: comments out, then every "from '…'" that isn't inside import(…). */
function loads(file) {
  const code = readFileSync(join(out, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(/(?:\bfrom|^\s*import)\s*(['"])((?:\.{1,2}\/|https:)[^'"]+)\1/gm)].map((m) => (m[2].startsWith('https:') ? m[2] : posix.normalize(posix.join(posix.dirname(file), m[2]))));
}
/** The files a page's own script fetches for one address, by running it as a browser would. */
function askedFor(page, hash, signedIn = true) {
  const html = readFileSync(join(out, page), 'utf8'), code = html.match(/<script>(\/\* what this address needs[\s\S]*?)<\/script>/)?.[1], got = [];
  if (!code) return null;
  new Function('localStorage', 'location', 'setTimeout', 'document', code)({ getItem: (k) => (signedIn && k === 'sb-xvacijpdfqccsigcoctg-auth-token' ? '{}' : null) }, { hash }, (f) => f(),   // after the page's style sheets
    { createElement: () => ({}), head: { appendChild: (l) => { assert.equal(l.rel, 'modulepreload'); assert.equal(l.crossOrigin, ''); got.push(l.href); } } });
  return got.map((f) => (f.startsWith('https:') ? f : posix.normalize(posix.join(posix.dirname(page), f))));
}

test('every page names all the files it starts with, and only files that are published', () => {
  const wrong = [];
  for (const page of files.filter((f) => f.endsWith('.html') && !f.startsWith('gatorwire/'))) {
    const html = readFileSync(join(out, page), 'utf8'), dir = posix.dirname(page);
    const names = listed(html).map((f) => (f.startsWith('https:') ? f : posix.normalize(posix.join(dir, f))));
    assert.equal(new Set(names).size, names.length, `${page} names a file twice`);
    const needs = [];
    for (const [, attrs, code] of html.matchAll(/<script\b([^>]*type="module"[^>]*)>([\s\S]*?)<\/script>/g)) {
      const src = attrs.match(/src="([^"]+)"/)?.[1];
      if (src) needs.push(posix.normalize(posix.join(dir, src)));
      for (const m of code.matchAll(/^import .*?from "(\.[^"]+|https:[^"]+)"/gm)) needs.push(m[1].startsWith('https:') ? m[1] : posix.normalize(posix.join(dir, m[1])));
    }
    for (const f of names) {
      if (f.startsWith('https:')) continue;
      if (!published.has(f)) wrong.push(`${page} names ${f}, which isn't published`);
      else needs.push(...loads(f));
    }
    for (const f of new Set(needs)) if (!names.includes(f)) wrong.push(`${page} doesn't name ${f}`);
  }
  assert.deepEqual(wrong, []);
});

test("the page in the address: its files are fetched too, for every page of the router", () => {
  const read = reader(out), all = routes(read), wrong = [];
  const views = [...repo('orders/js/router.js').matchAll(/^const \{[^}]+\} = pageCode\(\(\) => import\('\.\/([^']+)'\)\);/gm)].map((m) => `orders/js/${m[1]}`);
  assert.equal(all.length, (repo('orders/js/router.js').match(/^ {2}\{ pattern: /gm) || []).length, 'a page of the router was not understood');
  const reached = new Set();
  for (const page of files.filter((f) => /^[\w-]+\/index\.html$/.test(f) && readFileSync(join(out, f), 'utf8').includes('orders/js/main.js'.replace(f.startsWith('orders/') ? 'orders/' : '', '')))) {
    const { always, byAddress } = pageFiles(page, repo(page), read);
    for (const { files: list } of byAddress) {
      list.forEach((f) => reached.add(f));
      for (const f of list) {
        if (!published.has(f)) wrong.push(`${page}: ${f} isn't published`);
        for (const x of loads(f)) if (!list.includes(x) && !always.includes(x)) wrong.push(`${page}: ${f} loads ${x}, which isn't named beside it`);
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(views.filter((f) => !reached.has(f)), [], 'no address asks for these');
  const has = (page, hash, file) => assert.ok(askedFor(page, hash).includes(file), `${page}${hash} doesn't fetch ${file}`);
  has('orders/index.html', '', 'orders/js/views/home.js');
  has('orders/index.html', '#/requests?status=%40open', 'orders/js/views/requestList.js');
  has('orders/index.html', '#/requests/SG27-001', 'orders/js/views/requestDetail.js');
  has('finances/index.html', '#/finances/2026-2027/orders', 'orders/js/views/finances.js');
  has('projects/index.html', '', 'orders/js/views/projects/myWork.js');
  has('projects/index.html', '#/projects/timeline', 'orders/js/views/projects/timeline.js');
  has('projects/index.html', '#/projects/timeline', 'orders/js/views/projects/project.js');
  has('people/index.html', '', 'orders/js/views/peopleList.js');
  has('inbox/index.html', '#/deleted', 'orders/js/views/osDeleted.js');
  assert.ok(!askedFor('orders/index.html', '#/requests').includes('orders/js/views/requestDetail.js'), 'only the page in the address');
  assert.deepEqual(askedFor('orders/index.html', '#/requests', false), [], 'nobody signed in: nothing');
});

test('left out of the lists: the 3D library and the car, ExcelJS, and anything from a floating version', () => {
  for (const page of files.filter((f) => f.endsWith('.html') && !f.startsWith('gatorwire/'))) {
    const html = readFileSync(join(out, page), 'utf8');
    assert.doesNotMatch(html.slice(0, html.indexOf('</head>')), /three@|exceljs|js\/car\/model\.js|fake/, page);
  }
  const code = files.filter((f) => /\.(js|html)$/.test(f) && !f.startsWith('gatorwire/')).map((f) => repo(f)).join('\n');
  for (const top of Object.keys(LIBRARIES)) assert.ok(code.includes(top), `${top} isn't used any more: tools/page-files.mjs, LIBRARIES`);
  for (const m of code.matchAll(/https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/[^'"]+/g)) assert.ok(LIBRARIES[m[0]], `${m[0]} isn't in tools/page-files.mjs, LIBRARIES (node tools/page-files.mjs --libraries)`);
  for (const [, , file] of SOON) assert.ok(published.has(file), `${file} isn't published`);
});

test('the lists change nothing else on a page: the policy stays first, and the repo has none', () => {
  const read = reader(out);
  for (const page of files.filter((f) => f.endsWith('.html'))) {
    const mine = repo(page), html = readFileSync(join(out, page), 'utf8');
    assert.doesNotMatch(mine.startsWith('<!doctype') && !page.startsWith('gatorwire/') ? mine : '', /<link rel="modulepreload"/, `${page}: the list belongs in the published copy only`);
    const without = html.replace(/<script>\/\* what this address needs[\s\S]*?<\/script>\n(?:<link rel="preload" as="style" href="[^":]+">\n)*/, '').replace(/^<link rel="(?:modulepreload" crossorigin|preload" as="style"|preconnect") href="[^"]+"(?: crossorigin)?>\n/gm, (l) => (mine.includes(l.trim()) ? l : ''));
    if (html !== mine) assert.equal(without, mine, page);
    if (html !== mine) assert.ok(html.indexOf('http-equiv="Content-Security-Policy"') < html.search(/<(script|link)\b/), page);
  }
  assert.equal(readFileSync(join(out, 'gatorwire/index.html'), 'utf8'), repo('gatorwire/index.html'), "GatorWire's policy refuses added scripts");
  assert.throws(() => withPageFiles('orders/index.html', repo('orders/index.html'), (f) => { if (f === 'orders/js/auth.js') throw new Error('not on the site'); return read(f); }), /not on the site/);
});

rmSync(out, { recursive: true, force: true });
console.log(`\n${passed} passed`);
