/**
 * Local development server for every one.solar app (GitHub Pages serves the same files).
 *
 *   npm run dev            → http://localhost:5173/ (home screen), /orders/, /evals/, /gatorwire/, /scope-map/
 *                            talking to the real Supabase project
 *   npm run dev:fake       → no Supabase needed: Orders swaps orders/js/supabase.js for
 *                            tools/fake-supabase.js (every migration in an in-browser Postgres, PGlite),
 *                            and the home screen and Solar Evals use their own stand-ins. Data stays in your browser.
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/**
 * --fake: the in-browser database, ready-made. tools/fake-supabase.js would otherwise run every migration in each new
 * browser (many seconds each time). This runs the same stub and the same MIGRATIONS list (read from that file) once,
 * here, and hands the result to new browsers as a tarball. It's rebuilt when a migration or the list changes.
 */
let snapshot = null; // { key, blob: Promise<Buffer> }
async function fakeSnapshot() {
  const src = await readFile(join(ROOT, 'tools/fake-supabase.js'), 'utf8');
  const stub = src.match(/const STUB = `([\s\S]*?)`;/)[1];
  const names = src.match(/const MIGRATIONS = \[([^\]]*)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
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

createServer(async (req, res) => {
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
  // Like GitHub Pages: /evals → /evals/ (so the page's relative links work).
  if (!path.endsWith('/') && !extname(path)) {
    res.writeHead(301, { Location: path + '/' + new URL(req.url, 'http://x').search }).end();
    return;
  }
  if (path.endsWith('/')) path += 'index.html';
  if (FAKE && path === '/orders/js/supabase.js') path = '/tools/fake-supabase.js';

  const file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT.replace(/[\\/]$/, '') + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}).listen(PORT, () => {
  console.log(`one.solar dev server: http://localhost:${PORT}/${FAKE ? '  (FAKE backend — local data only)' : ''}`);
  if (FAKE) fakeSnapshot().catch(() => {}); // start building it now, so the first page doesn't wait as long
});
