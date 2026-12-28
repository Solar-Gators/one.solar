/**
 * The practice copy (npm run dev:fake) never knows the real database's address, and npm run dev still does.
 *
 *   node tests/devServer.test.mjs
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteFiles } from '../tools/build-site.mjs';
import { supabaseUrl } from '../tools/csp.mjs';

const LIVE = new URL(supabaseUrl()).host;
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    process.exitCode = 1;
  }
}

const freePort = () => new Promise((done) => {
  const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => done(port)); });
});
async function withServer(args, fn, start = 'dev-server') {
  const port = await freePort();
  const child = spawn(process.execPath, [fileURLToPath(new URL(`../tools/${start}.mjs`, import.meta.url)), `--port=${port}`, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((ok, no) => { child.stdout.once('data', ok); child.once('exit', () => no(new Error('the dev server stopped'))); });
    await fn((path) => fetch(`http://localhost:${port}/${path}`));
  } finally {
    child.kill();
  }
}

console.log('Dev server');

await withServer(['--fake'], async (get) => {
  await test('practice: no page, script or data file contains the real address', async () => {
    const files = [...siteFiles().filter((f) => /\.(html|m?js|json|webmanifest|css|svg)$/.test(f)), 'tools/fake-supabase.js'];
    assert.ok(files.length > 100 && files.includes('shared/config.js'));
    const bad = [];
    for (const f of files) if ((await (await get(f)).text()).includes(LIVE)) bad.push(f);
    assert.deepEqual(bad, []);
  });

  await test('practice: every page has the mark, and the browser may only talk to this server (and GitHub, and the weather)', async () => {
    const pages = siteFiles().filter((f) => f.endsWith('index.html'));
    for (const f of pages) {
      const res = await get(f);
      assert.equal(res.headers.get('content-security-policy'), "connect-src 'self' https://api.github.com https://api.weather.gov", f);
      assert.match(await res.text(), /class="practice-mark"/, f);
    }
  });

  await test('practice: the shared client is the pretend one, and offline copies of the real pages are forgotten', async () => {
    assert.match(await (await get('orders/js/supabase.js')).text(), /FAKE Supabase client/);
    assert.match(await (await get('sw.js')).text(), /caches\.delete[\s\S]*unregister/);
  });
});

const away = mkdtempSync(join(tmpdir(), 'practice-')), car = join(away, 'car.glb');
writeFileSync(car, 'a car');
await withServer([car], async (get) => {
  await test('Workbench practice: the car comes from the path given, and every page has the switch between people', async () => {
    assert.equal(await (await get('__practice/car.glb')).text(), 'a car');
    const page = await (await get('projects/')).text();
    assert.match(page, /workbench-practice-page\.js" data-car="/);
    assert.ok(!page.includes(LIVE));
  });
}, 'workbench-practice');
await withServer(['--fake'], async (get) => {
  await test('the ordinary practice copy has neither', async () => {
    assert.equal((await get('__practice/car.glb')).status, 404);
    assert.doesNotMatch(await (await get('projects/')).text(), /workbench-practice/);
  });
});
rmSync(away, { recursive: true, force: true });

await withServer([], async (get) => {
  await test('npm run dev: the files as they are, with the real address and no mark', async () => {
    for (const f of ['index.html', 'shared/config.js', 'orders/js/supabase.js', 'sw.js']) {
      const res = await get(f);
      assert.equal(await res.text(), readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), f);
      assert.equal(res.headers.get('content-security-policy'), null);
    }
  });
});

console.log(`${passed} passed`);
