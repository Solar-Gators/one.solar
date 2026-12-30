/**
 * The browser tests' databases (playwright.config.mjs sets PRACTICE_DB=server; "npm run dev:fake" keeps its data in the browser).
 *
 * The same Postgres (PGlite) with the same migrations, but it runs beside the dev server instead of inside the page. In the
 * page, every page load started Postgres again (4 to 7 seconds) and every query waited for its files to be stored. Each
 * browser has a database of its own, known by a cookie, in a thread of its own. The next one is always made ready while a
 * test runs, so a new browser doesn't wait either.
 */
import { randomUUID } from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pack, unpack } from './fake-wire.js';

const COOKIE = 'practice-db';
/** Browsers whose database is kept. A test has one or two browsers; those of tests that are over make room. */
const KEPT = 3;

/** `blob()` gives the ready-made database (a tarball). */
export function databases(blob) {
  const used = new Map();   // cookie → { ask, end }, the last used at the end
  let spare = null;
  const forgotten = new Set();

  const start = () => {
    const waiting = new Map();
    let n = 0;
    const worker = blob().then((tar) => {
      const w = new Worker(new URL(import.meta.url), { workerData: tar });
      w.on('message', ({ id, answer }) => { waiting.get(id)?.(answer); waiting.delete(id); });
      w.on('error', (e) => { for (const done of waiting.values()) done(pack({ error: { message: `The practice database stopped: ${e.message}` } })); waiting.clear(); });
      return w;
    });
    worker.catch(() => {});
    return {
      ask: async (question) => { const w = await worker; return new Promise((done) => { waiting.set(++n, done); w.postMessage({ id: n, question }); }); },
      end: () => worker.then((w) => w.terminate(), () => {}),
    };
  };
  const nameOf = (req) => (req.headers.cookie || '').match(new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`))?.[1];

  return {
    /** With every page: a browser that has no name yet gets one. */
    greet(req, res) {
      if (!nameOf(req)) res.setHeader('Set-Cookie', `${COOKIE}=${randomUUID()}; Path=/; HttpOnly; SameSite=Lax`);
      spare ||= start();
    },
    /** One question from tools/fake-supabase.js: { as, role, sql, params, exec, now } → { rows } or { error }. */
    async ask(req, question) {
      const name = nameOf(req);
      if (!name || forgotten.has(name)) return pack({ error: { message: `This browser's practice database is gone: only the last ${KEPT} browsers have one (tools/fake-databases.mjs).` } });
      const db = used.get(name) || spare || start();
      if (db === spare) spare = null;
      used.delete(name);
      used.set(name, db);
      for (const [old, gone] of [...used].slice(0, -KEPT)) { used.delete(old); forgotten.add(old); gone.end(); }
      const answer = await db.ask(question);
      spare ||= start();
      return answer;
    },
    /** fakeReset(): the next question starts a new one. */
    reset(req) {
      const name = nameOf(req);
      used.get(name)?.end();
      used.delete(name);
    },
  };
}

if (!isMainThread && workerData) {
  const { PGlite } = await import('@electric-sql/pglite');
  // The page's clock, also when a test moves it: Postgres asks Date.now() what time it is.
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  // `date` columns as "YYYY-MM-DD", like PostgREST.
  const ready = (async () => {
    const db = new PGlite({ loadDataDir: new Blob([workerData]), parsers: { 1082: (value) => value } });
    await db.query('select 1');
    return db;
  })();
  let turn = ready;
  parentPort.on('message', ({ id, question }) => {
    turn = turn.then(async (was) => {
      const db = await ready;
      const { as, role, sql, params, now } = unpack(question);
      ahead = Math.abs(now - real()) > 2000 ? now - real() : 0;
      let answer;
      try {
        await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [as]);
        if (role) await db.exec(`set role ${role}`);
        try {
          answer = { rows: (await db.query(sql, params)).rows };
        } finally {
          if (role) await db.exec('reset role');
        }
      } catch (e) {
        answer = { error: { message: e.message, detail: e.detail, hint: e.hint, code: e.code } };
      }
      parentPort.postMessage({ id, answer: pack(answer) });
      return was;
    });
  });
}
