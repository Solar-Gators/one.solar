/**
 * Local development server for every one.solar app (GitHub Pages serves the same files).
 *
 *   npm run dev            → http://localhost:5173/ (home screen), /orders/, /evals/, /gatorwire/, /scope-map/
 *                            talking to the real Supabase project
 *   npm run dev:fake       → the practice copy, no Supabase needed: every page gets tools/fake-supabase.js (every
 *                            migration in an in-browser Postgres, PGlite) as orders/js/supabase.js. Data stays in your
 *                            browser. The real database can't be reached: its address is taken out of everything this
 *                            server sends (LIVE_HOST below), and the browser is told to refuse other sites (PRACTICE_CSP).
 *   --team=<file>            with --fake and PRACTICE_DB=server: every new browser starts from this database instead of an empty one
 *                            (tools/usability/hands.mjs)
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseUrl } from './csp.mjs';
import { databases } from './fake-databases.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FAKE = process.argv.includes('--fake');
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7) || process.env.PORT) || 5173;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.sql': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
};

// --fake: what keeps the practice copy away from the real database, and the mark that says it is one.
const LIVE_HOST = new URL(supabaseUrl()).host;
const PRACTICE_HOST = 'practice.invalid';   // ".invalid" never exists; the home screen and Solar Evals look for it too
const PRACTICE_CSP = "connect-src 'self' https://api.weather.gov";   // weather: PLM Vault's sky
const PRACTICE_MARK = `<style>.practice-mark{position:fixed;z-index:3000;top:0;left:50%;transform:translateX(-50%);pointer-events:none;padding:1px 10px 2px;border-radius:0 0 8px 8px;background:#6b21a8;color:#fff;font:600 11px/1.4 system-ui,sans-serif;white-space:nowrap}@media print{.practice-mark{display:none}}</style>
<div class="practice-mark" role="note">Practice: nothing here is real</div>
`;
// More for every practice page, and files from elsewhere on this computer ({ address: path }), for a start command of its own (tools/workbench-practice.mjs, gatorwire-practice.mjs).
const PRACTICE_MORE = globalThis.practiceMore || '', PRACTICE_FILES = globalThis.practiceFiles || {};
// A page an earlier "npm run dev" saved for offline use would still know the real address: forget them all.
const PRACTICE_SW = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== 'onesolar-car').map((k) => caches.delete(k)))).then(() => self.registration.unregister())));
`;
function forPractice(path, body) {
  if (path === '/sw.js') return PRACTICE_SW;
  if (!['.html', '.js', '.mjs', '.json'].includes(extname(path))) return body;
  let text = body.toString('utf8').replaceAll(LIVE_HOST, PRACTICE_HOST);
  // GatorWire's own policy is stricter than the other pages': the practice database is WebAssembly.
  if (path === '/gatorwire/index.html') text = text.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'");
  const end = path.endsWith('.html') ? text.lastIndexOf('</body>') : -1;
  return end < 0 ? text : text.slice(0, end) + PRACTICE_MARK + PRACTICE_MORE + text.slice(end);
}

/**
 * --fake: the in-browser database, ready-made. tools/fake-supabase.js would otherwise run every migration in each new
 * browser (many seconds each time). This runs the same stub (read from that file) and every migration in the folder once,
 * here, and hands the result to new browsers as a tarball. It's rebuilt when a migration changes.
 */
const migrationNames = async () => (await readdir(join(ROOT, 'supabase/migrations'))).filter((f) => f.endsWith('.sql')).sort();
const TEAM = process.argv.find((a) => a.startsWith('--team='))?.slice(7);
let snapshot = null; // { key, blob: Promise<Buffer> }
async function fakeSnapshot() {
  if (TEAM) return (snapshot ||= { blob: readFile(TEAM) }).blob;
  const src = await readFile(join(ROOT, 'tools/fake-supabase.js'), 'utf8');
  const stub = src.match(/const STUB = `([\s\S]*?)`;/)[1];
  const names = await migrationNames();
  const files = await Promise.all(names.map((n) => readFile(join(ROOT, 'supabase/migrations', n), 'utf8')));
  const key = createHash('sha256').update([stub, ...names, ...files].join('\n-- next file --\n')).digest('hex');
  if (snapshot?.key !== key) {
    snapshot = { key, blob: (async () => {
      const { PGlite } = await import('@electric-sql/pglite');
      const t = Date.now();
      const db = new PGlite();
      await db.exec(stub);
      await db.exec('create schema if not exists fake_meta; create table if not exists fake_meta.migrations (name text primary key)');
      for (const [i, sql] of files.entries()) {
        await db.exec(sql);
        await db.query('insert into fake_meta.migrations values ($1)', [names[i]]);
      }
      const blob = Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer());
      await db.close();
      console.log(`Fake backend: ready-made database with ${names.length} migrations (${Math.round((Date.now() - t) / 100) / 10}s)`);
      return blob;
    })() };
    snapshot.blob.catch(() => (snapshot = null));
  }
  return snapshot.blob;
}

// The browser tests: each browser's database is here instead of in its pages (tools/fake-databases.mjs says why).
const here = FAKE && process.env.PRACTICE_DB === 'server' ? databases(fakeSnapshot, TEAM ? { ahead: false, forgetAfter: 3_600_000 } : {}) : null;
const bodyOf = async (req) => { const parts = []; for await (const p of req) parts.push(p); return Buffer.concat(parts).toString('utf8'); };

createServer(async (req, res) => {
  if (FAKE) res.setHeader('Content-Security-Policy', PRACTICE_CSP);   // on top of the page's own policy
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (FAKE && path === '/__fake/snapshot.tar.gz') {
    try {
      const body = await fakeSnapshot();
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store' }).end(body);
    } catch (e) {
      console.error('Fake backend: could not build the ready-made database', e);
      res.writeHead(500, { 'Content-Type': 'text/plain' }).end(String(e.message || e));
    }
    return;
  }
  if (FAKE && path === '/__fake/migrations.json') {
    res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' }).end(JSON.stringify(await migrationNames()));
    return;
  }
  if (here && path === '/__fake/sql' && req.method === 'POST') {
    const answer = await here.ask(req, await bodyOf(req)).catch((e) => JSON.stringify({ error: { message: String(e.message || e) } }));
    res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' }).end(answer);
    return;
  }
  if (here && TEAM && path === '/__fake/keep' && req.method === 'POST') {
    const whole = await here.whole(req).catch((e) => String(e.message || e));
    res.writeHead(typeof whole === 'string' ? 500 : 200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store' }).end(whole);
    return;
  }
  if (here && path === '/__fake/reset' && req.method === 'POST') {
    here.reset(req);
    res.writeHead(204).end();
    return;
  }
  // Like GitHub Pages: /evals → /evals/ (so the page's relative links work).
  if (!path.endsWith('/') && !extname(path)) {
    res.writeHead(301, { Location: path + '/' + new URL(req.url, 'http://x').search }).end();
    return;
  }
  if (path.endsWith('/')) path += 'index.html';
  if (FAKE && path === '/orders/js/supabase.js') path = '/tools/fake-supabase.js';

  const file = (FAKE && PRACTICE_FILES[path]) || normalize(join(ROOT, path));
  if (file !== PRACTICE_FILES[path] && !file.startsWith(ROOT.replace(/[\\/]$/, '') + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    let body = await readFile(file);
    if (here && extname(path) === '.html') here.greet(req, res);
    if (here && path === '/tools/fake-supabase.js') body = Buffer.from(body.toString('utf8').replace('const AT_SERVER = false', 'const AT_SERVER = true'));
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(FAKE ? forPractice(path, body) : body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}).listen(PORT, function () {
  this.keepAliveTimeout = here ? 600_000 : 60_000;   // building the database keeps this busy for seconds: a browser that asks right after finds its connection still open. Minutes there: one without a connection has closed
  console.log(`one.solar dev server: http://localhost:${PORT}/${FAKE ? '  (practice copy: nothing here is real)' : '  (the REAL database; for a practice copy: npm run dev:fake)'}`);
  if (FAKE) fakeSnapshot().catch(() => {}); // start building it now, so the first page doesn't wait as long
});
