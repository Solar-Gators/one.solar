/**
 * Every table is protected, whichever migration made it: row-level security is on, the website can't write to a table
 * directly (only through database functions, which check permissions), and signed-out visitors can read only the few
 * things listed here.
 *
 *   node tests/tableProtection.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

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
const db = await freshDb();
const list = async (sql) => (await db.query(sql)).rows.map((r) => r.x);

const unprotected = () => list(`select relname x from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity order by 1`);
const writable = () => list(`select distinct r.role || ' ' || p.priv || ' ' || c.relname x
  from pg_class c, (values ('anon'), ('authenticated')) r(role), (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
    and (has_table_privilege(r.role, c.oid, p.priv) or (p.priv in ('INSERT', 'UPDATE') and has_any_column_privilege(r.role, c.oid, p.priv)))
  order by 1`);
const views = () => list(`select relname x from pg_class where relnamespace = 'public'::regnamespace
  and (relkind = 'm' or (relkind = 'v' and not coalesce(reloptions && array['security_invoker=true', 'security_invoker=on'], false))) order by 1`);
const readableSignedOut = () => list(`select distinct tablename x from pg_policies
  where schemaname = 'public' and cmd in ('SELECT', 'ALL') and roles && array['anon', 'public']::name[] order by 1`);

console.log('Table protection');

await test('row-level security is on for every table', async () => assert.deepEqual(await unprotected(), []));
await test('nobody can write to a table directly', async () => assert.deepEqual(await writable(), []));
await test('no view shows rows past the table\'s own rules (use "with (security_invoker = true)")', async () => assert.deepEqual(await views(), []));
await test('signed-out visitors can read only the public settings and published alumni hub pages', async () => {
  // Adding one here is a decision to make it public: ask first.
  assert.deepEqual(await readableSignedOut(), ['app_settings', 'sgaa_events', 'sgaa_needs', 'sgaa_update_images', 'sgaa_updates']);
});
await test('these checks notice a table made without protection', async () => {
  await db.exec('create table public.forgotten (id int); create view public.peephole as select * from public.profiles; create policy "oops" on public.requests for select to anon using (true);');
  assert.deepEqual(await unprotected(), ['forgotten']);
  assert.ok((await writable()).includes('authenticated INSERT forgotten'));
  assert.deepEqual(await views(), ['peephole']);
  assert.ok((await readableSignedOut()).includes('requests'));
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
