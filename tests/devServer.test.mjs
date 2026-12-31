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
import { pack, unpack } from '../tools/fake-wire.js';
import { freshDb } from './support/supabase-stub.mjs';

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
    await fn((path, how) => fetch(`http://${start === 'clearer-practice' ? '127.0.0.1' : 'localhost'}:${port}/${path}`, how));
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

  await test('practice: every page has the mark, and the browser may only talk to this server (and the weather)', async () => {
    const pages = siteFiles().filter((f) => f.endsWith('index.html'));
    for (const f of pages) {
      const res = await get(f);
      assert.equal(res.headers.get('content-security-policy'), "connect-src 'self' https://api.weather.gov", f);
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

// The team of "npm run clearer:practice" takes minutes to make: two people are enough to see that its pages reach its database.
const team = await freshDb();
const PEOPLE = { admin: '00000000-0000-4000-8000-000000000001', member: '00000000-0000-4000-8000-000000000002' };
for (const [role, id] of Object.entries(PEOPLE)) {
  await team.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `practice-${role}@ufl.edu`, { full_name: `Practice ${role}` }]);
  await team.query('delete from profile_roles where user_id = $1', [id]);
  await team.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, role]);
}
const teamAt = mkdtempSync(join(tmpdir(), 'practice-team-')), teamFile = join(teamAt, 'team.tar.gz');
writeFileSync(teamFile, Buffer.from(await (await team.dumpDataDir('gzip')).arrayBuffer()));
await team.close();
await withServer([`--team=${teamFile}`], async (get) => {
  await test('clearer practice: the shared client is the pretend one, and asks the database beside this server', async () => {
    const res = await get('orders/js/supabase.js');
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /FAKE Supabase client/);
    assert.match(text, /const AT_SERVER = true/);
    assert.ok(!text.includes(LIVE));
    assert.match(text, /signedUrl: location\.origin/);
    assert.equal((await get('projects/')).status, 200);
  });
  await test('clearer practice: every question is asked as the person who asks it, also several at once', async () => {
    const ask = async (question) => unpack(await (await get('__fake/sql', { method: 'POST', body: pack({ params: [], now: Date.now(), ...question }) })).text());
    const me = { sql: 'select auth.uid()::text id, current_user::text who' };
    const [a, wrong, m, nobody, owner] = await Promise.all([ask({ ...me, as: PEOPLE.admin, role: 'authenticated' }), ask({ as: PEOPLE.member, role: 'authenticated', sql: 'select nothing_like_this' }),
      ask({ ...me, as: PEOPLE.member, role: 'authenticated' }), ask({ ...me, as: '', role: 'anon' }), ask({ ...me, as: '', role: '' })]);
    assert.deepEqual([a.rows, m.rows], [[{ id: PEOPLE.admin, who: 'authenticated' }], [{ id: PEOPLE.member, who: 'authenticated' }]]);
    assert.match(wrong.error.message, /nothing_like_this/);
    assert.deepEqual([nobody.rows[0].who, nobody.rows[0].id], ['anon', null]);
    assert.ok(!['anon', 'authenticated'].includes(owner.rows[0].who));
  });
}, 'clearer-practice');
rmSync(teamAt, { recursive: true, force: true });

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
