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
import { gzipSync } from 'node:zlib';
import { pack, unpack } from './fake-wire.js';

const COOKIE = 'practice-db';
/**
 * How many databases run at once: about 350 MB each. The one that wasn't asked for longest makes room, but nothing is lost: what is
 * in it is put away (about 10 MB) and it goes on from there when its browser asks again. GitHub runs two tests at a time, and while
 * one waits five seconds for a page to save, the other can start three browsers.
 */
const RUNNING = 3;
/** What is put away is thrown out only when its browser has closed (no connection is left) and hasn't asked for this long. */
const FORGET_AFTER = 2 * 60_000;

/** `blob()` gives the ready-made database (a tarball). `clock` and `forgetAfter` are for the test. `ahead: false`: the next one isn't made ready in advance (it takes 350 MB). */
export function databases(blob, { running = RUNNING, forgetAfter = FORGET_AFTER, clock = Date.now, ahead = true } = {}) {
  const used = new Map();   // cookie → { db (running), kept (a promise of what was put away), asked, lines (its connections) }, the last asked at the end
  let spare = null;
  const forgotten = new Set();

  const start = (from) => {
    const waiting = new Map();
    let n = 0;
    const worker = from.then((tar) => {
      const w = new Worker(new URL(import.meta.url), { workerData: tar });
      w.on('message', ({ id, answer }) => { waiting.get(id)?.(answer); waiting.delete(id); });
      w.on('error', (e) => { for (const done of waiting.values()) done(pack({ error: { message: `The practice database stopped: ${e.message}` } })); waiting.clear(); });
      return w;
    });
    worker.catch(() => {});
    const ask = async (question) => { const w = await worker; return new Promise((done) => { waiting.set(++n, done); w.postMessage({ id: n, question }); }); };
    const end = () => worker.then((w) => w.terminate(), () => {});
    return {
      ask,
      end,
      /** After every question it was asked before this one: its contents. Then it stops. */
      async putAway() {
        const tar = await ask(null);
        void end();
        if (typeof tar === 'string') throw new Error(unpack(tar).error.message);
        return tar;
      },
    };
  };
  const nameOf = (req) => (req.headers.cookie || '').match(new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`))?.[1];

  function makeRoom() {
    const all = [...used.values()].filter((u) => u.db);
    for (const u of all.slice(0, -running)) {
      u.kept = u.db.putAway();
      u.kept.catch(() => {});
      u.db = null;
    }
    for (const [name, u] of used) {
      if (u.db || u.lines.size || clock() - u.asked < forgetAfter) continue;
      used.delete(name);
      forgotten.add(name);
    }
  }

  return {
    /** With every page: a browser that has no name yet gets one. */
    greet(req, res) {
      if (!nameOf(req)) res.setHeader('Set-Cookie', `${COOKIE}=${randomUUID()}; Path=/; HttpOnly; SameSite=Lax`);
      if (ahead) spare ||= start(blob());
    },
    /** One question from tools/fake-supabase.js: { as, role, sql, params, now } → { rows } or { error }. */
    async ask(req, question) {
      const name = nameOf(req);
      if (!name || forgotten.has(name)) return pack({ error: { message: 'This browser\'s practice database is gone: it was closed for minutes (tools/fake-databases.mjs).' } });
      const u = used.get(name) || { lines: new Set() };
      if (!u.db && u.kept) [u.db, u.kept] = [start(u.kept), null];
      if (!u.db) [u.db, spare] = [spare || start(blob()), null];
      u.asked = clock();
      if (req.socket && !u.lines.has(req.socket)) {
        u.lines.add(req.socket);
        req.socket.once('close', () => u.lines.delete(req.socket));
      }
      used.delete(name);
      used.set(name, u);
      const answer = u.db.ask(question);   // before making room: a question is never sent to one that is being put away
      makeRoom();
      if (ahead) spare ||= start(blob());
      return answer;
    },
    /** fakeReset(): the next question starts a new one. */
    reset(req) {
      const name = nameOf(req);
      used.get(name)?.db?.end();
      used.delete(name);
    },
    /** All that is in this browser's database, to look at later (tools/usability/hands.mjs). Its next question goes on from there. */
    async whole(req) {
      const u = used.get(nameOf(req));
      if (!u) throw new Error('This browser has no practice database.');
      if (u.db) [u.kept, u.db] = [u.db.putAway(), null];
      return Buffer.from(await u.kept);
    },
    /** For the test. */
    count: () => ({ running: [...used.values()].filter((u) => u.db).length, putAway: [...used.values()].filter((u) => u.kept).length }),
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
      if (question === null) {   // putAway(): all of it, packed quickly rather than small
        const whole = await db.dumpDataDir('none').then(async (f) => gzipSync(Buffer.from(await f.arrayBuffer()), { level: 1 })).catch((e) => pack({ error: { message: e.message } }));
        parentPort.postMessage({ id, answer: whole });
        return was;
      }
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
