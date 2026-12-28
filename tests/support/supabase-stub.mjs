/**
 * A small stand-in for what Supabase provides before our migrations run, shared by the database tests
 * and tools (tests/db.test.mjs, tests/migrations.test.mjs, tools/baseline.mjs).
 *
 * Like a real Supabase project, new tables, functions and sequences in `public` are granted to anon and
 * authenticated by default, so a migration that forgets a revoke behaves here the way it would live.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

// Postgres sets itself an alarm of 10 seconds when it starts, and Node waits for it: every test file sat idle that long after
// its last test (one, on a copied database, for ever). An alarm of Postgres's own needn't keep Node running.
const { setTimeout: later } = globalThis;
globalThis.setTimeout = (...args) => {
  const timer = later(...args);
  if (args[1] > 1000 && new Error().stack.includes('__setitimer_js')) timer.unref();
  return timer;
};

export const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text not null, raw_user_meta_data jsonb default '{}',
                           email_confirmed_at timestamptz default now(), banned_until timestamptz);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
`;

export const MIGRATIONS_DIR = new URL('../../supabase/migrations/', import.meta.url);

/** Migration files in order, e.g. ['001_initial.sql', …]. */
export const migrationFiles = () => readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();

/** The number a migration file starts with (41 for "041_migration_ledger.sql"). */
export const migrationNumber = (file) => Number(file.slice(0, 3));

/**
 * Every migration takes seconds to run and most test files want the same result, so it is made once and kept in this
 * computer's temporary folder; each test gets its own copy. The name is a fingerprint of the stub, every migration, the
 * Postgres version and today's date: change any of them and it is made again.
 */
const KEPT = join(tmpdir(), 'onesolar-test-db');
function keptFile() {
  const all = createHash('sha256').update(SUPABASE_STUB).update(PG_VERSION).update(new Date().toISOString().slice(0, 10));
  for (const f of migrationFiles()) all.update(`\n-- ${f}\n`).update(readFileSync(new URL(f, MIGRATIONS_DIR)));
  return join(KEPT, `${all.digest('hex').slice(0, 32)}.tar`);
}
const PG_VERSION = JSON.parse(readFileSync(join(createRequire(import.meta.url).resolve('@electric-sql/pglite'), '../../package.json'), 'utf8')).version;

async function copyOf(file) {
  try {
    const db = new PGlite({ loadDataDir: new Blob([readFileSync(file)]) });
    await db.query('select 1');
    return db;
  } catch {
    rmSync(file, { force: true });   // half a file: make it again
    return null;
  }
}

/** Keep this database for the next test. Written beside it first, so nobody reads half a file. */
async function keep(db, file) {
  try {
    mkdirSync(KEPT, { recursive: true });
    for (const f of readdirSync(KEPT)) if (Date.now() - statSync(join(KEPT, f)).mtimeMs > 864e5) rmSync(join(KEPT, f), { force: true });
    const half = `${file}.${process.pid}`;
    writeFileSync(half, Buffer.from(await (await db.dumpDataDir('none')).arrayBuffer()));
    renameSync(half, file);
  } catch { /* another test was first, or the disk is full: the next one makes it itself */ }
}

/** Make the kept database now, if it isn't there yet (run-all.mjs, before it starts several files at once). */
export async function makeKept() {
  if (!existsSync(keptFile())) await (await freshDb()).close();
}

/**
 * A fresh database with the stub and every migration up to and including `upTo` (default: all). `oneByOne`: run them here
 * instead of taking a copy, for tests about the migrations themselves (always so with `upTo` or `before`).
 */
export async function freshDb({ upTo = Infinity, before, oneByOne = false } = {}) {
  const kept = oneByOne || before || upTo !== Infinity ? null : keptFile();
  const copy = kept && existsSync(kept) && (await copyOf(kept));
  if (copy) return copy;
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  for (const file of migrationFiles()) {
    if (migrationNumber(file) > upTo) break;
    if (before) await before(db, file);
    await db.exec(readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8'));
  }
  if (kept) await keep(db, kept);
  return db;
}

export const FINGERPRINT_SQL = readFileSync(new URL('../../supabase/checks/fingerprint.sql', import.meta.url), 'utf8')
  .replace(/^--.*$/gm, '')
  .trim();

/** The fingerprint rows of a database: [{ kind, name, hash }] sorted. */
export async function fingerprint(db) {
  return (await db.query(`select * from (${FINGERPRINT_SQL}) f order by kind, name`)).rows;
}

/** One hash over the strict kinds (everything except grants), as migration 041 computes it. */
export const strictHash = async (db) =>
  (await db.query(`select md5(coalesce(string_agg(kind || '|' || name || '|' || hash, ';' order by kind collate "C", name collate "C"), ''))
                   as h from (${FINGERPRINT_SQL}) f where kind <> 'grant'`)).rows[0].h;
