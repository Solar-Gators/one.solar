/**
 * Database functions the website calls (RPCs), checked the way Supabase's API (PostgREST) dispatches them:
 * by function name plus the set of named arguments sent.
 *
 *   (a) no function the website can call has two versions (overloads): PostgREST can't choose between
 *       f(a, b) and f(a, b, c default …) and fails every call with PGRST203;
 *   (b) the signature of every callable function matches tests/rpc-signatures.json, so a signature change
 *       is always deliberate (node tests/rpc.test.mjs --update rewrites it after you check the diff);
 *   (c) every .rpc('name', { … }) / call("name", { … }) / checkedRpc('name', { … }) in the website names an existing function that the
 *       website may call, sends only argument names it has, and sends every argument without a default;
 *   (d) nothing else is callable: Supabase lets signed-in accounts run every new function, so a helper that a
 *       migration forgets to close can be run by anyone with an account, without the checks its callers make.
 *
 *   node tests/rpc.test.mjs [--update]
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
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

const ROOT = new URL('../', import.meta.url);
const SNAPSHOT = new URL('rpc-signatures.json', import.meta.url);
const db = await freshDb();

/** Every public function `authenticated` may execute (what signed-in browsers can call), with its arguments. */
const callable = (await db.query(`
  select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result,
         p.pronargs as nargs, p.pronargdefaults as ndefaults, coalesce(p.proargnames, '{}') as argnames,
         coalesce(p.proargmodes::text[], '{}') as modes, p.prosecdef as definer, has_function_privilege('anon', p.oid, 'execute') as anon
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
    and has_function_privilege('authenticated', p.oid, 'execute')
  order by 1, 2`)).rows
  // What an AI can do (173): aix_… functions run as the person who calls them, so they add no rights. One that doesn't is listed like any other.
  .filter((f) => !f.name.startsWith('aix_') || f.definer);

console.log('Database functions the website calls');

await test('(a) no callable function has more than one version (PostgREST would fail with PGRST203)', () => {
  const counts = {};
  for (const f of callable) counts[f.name] = (counts[f.name] || 0) + 1;
  assert.deepEqual(Object.entries(counts).filter(([, n]) => n > 1), []);
});

const signatures = Object.fromEntries(callable.map((f) => [f.name, { args: f.args, returns: f.result, anon: f.anon }]));
if (process.argv.includes('--update')) {
  writeFileSync(SNAPSHOT, JSON.stringify(signatures, null, 1) + '\n');
  console.log(`  (wrote ${SNAPSHOT.pathname})`);
}
await test('(b) callable function signatures match tests/rpc-signatures.json', () => {
  const saved = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  assert.deepEqual(signatures, saved, 'A callable function was added, removed or changed. If that is intended (and old pages still work: see docs/MAINTAINING.md → "Changing a database function"), run: node tests/rpc.test.mjs --update');
});

/** The input argument names of a callable function, and how many trailing ones have defaults. */
const inputsOf = (f) => {
  const names = f.argnames.filter((_, i) => !f.modes.length || ['i', 'b', 'v'].includes(f.modes[i]));
  return { names, required: names.slice(0, names.length - f.ndefaults) };
};

/** Top-level keys of a JS object literal starting at text[start] === '{' (shorthand and `key:` forms). */
function objectKeys(text, start) {
  let depth = 0, i = start, quote = null, body = '';
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote && text[i - 1] !== '\\') quote = null; if (depth === 1) body += ' '; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; if (depth === 1) body += ' '; continue; }
    if ('{[('.includes(c)) { depth++; if (depth === 1) continue; }
    if ('}])'.includes(c)) { depth--; if (depth === 0) break; }
    if (depth === 1) body += c;
  }
  return body.split(',').map((part) => part.trim().match(/^([A-Za-z_$][\w$]*)\s*(?::|$)/)?.[1]).filter(Boolean);
}

const sources = execFileSync('git', ['ls-files', 'orders/*.js', 'hub/*.js', 'shared/*.js', 'evals/*.html'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => f && !/fake/.test(f));
const calls = [];
for (const file of sources) {
  const text = readFileSync(new URL(file, ROOT), 'utf8');
  for (const m of text.matchAll(/(?:\.rpc|\bcall|\bcheckedRpc)\(\s*(['"])([a-z_]+)\1\s*(,\s*)?/g)) {
    const after = m.index + m[0].length;
    const line = text.slice(0, m.index).split('\n').length;
    const keys = m[3] && text[after] === '{' ? objectKeys(text, after) : m[3] ? null : [];
    calls.push({ where: `${file}:${line}`, name: m[2], keys }); // keys null = arguments passed in a variable
  }
}

await test(`(c) all ${calls.length} calls in the website match a callable function's arguments`, () => {
  const problems = [];
  const byName = Object.fromEntries(callable.map((f) => [f.name, f]));
  for (const c of calls) {
    const f = byName[c.name];
    if (!f) { problems.push(`${c.where}: ${c.name} doesn't exist or the website isn't allowed to call it`); continue; }
    if (c.keys === null) continue;
    const { names, required } = inputsOf(f);
    const unknown = c.keys.filter((k) => !names.includes(k));
    const missing = required.filter((k) => !c.keys.includes(k));
    if (unknown.length) problems.push(`${c.where}: ${c.name} has no argument ${unknown.join(', ')} (it takes ${names.join(', ') || 'none'})`);
    if (missing.length) problems.push(`${c.where}: ${c.name} needs ${missing.join(', ')}`);
  }
  assert.deepEqual(problems, []);
  assert.ok(calls.length > 50, `only ${calls.length} calls found: is the pattern still right?`);
});

const OLD_SHEETS = 'Finances\' custom sheets, taken off the site (only their download is left); checks "Edit finances". Waits for a clean-up the owner approves';
/** Callable on purpose although no page calls them. Each one checks the caller itself. */
const CALLABLE_ANYWAY = {
  save_season_step: 'pages opened before 128, which adds save_season_step_seen',
  set_role_permissions: 'saved roles before role_save; checks "Edit roles & permissions"',
  pm_save_checklist: 'saved the whole checklist before 127, for pages opened before it; checks who may edit the item',
  eval_track_save: 'the old name of eval_form_save, which checks the permission',
  sharepoint_sync_record: 'the SharePoint sync job; needs its key',
  sharepoint_sync_record_many: 'the SharePoint sync job; needs its key',
  sharepoint_sync_sweep: 'the SharePoint sync job; needs its key',
  ai_check_request: 'runs before every API request (PostgREST pre-request, 130); refuses an AI\'s sign-in outside its two functions',
  ai_client: 'read by the storage rule that refuses an AI\'s sign-in (130)',
  sgaa_shares: 'read by the storage rules for the Alumni page\'s photos (163)',
  sgaa_photo_used: 'read by the storage rules for the Alumni page\'s photos (163)',
  attachment_listed: 'read by the storage rules for files (161): is a file listed anywhere, also where the person can\'t look',
  os_picture_file_open: 'read by the storage rule for files (164): may the person read a text this picture is in',
  add_finance_rows: OLD_SHEETS,
  delete_finance_rows: OLD_SHEETS,
  delete_finance_sheet: OLD_SHEETS,
  move_finance_row: OLD_SHEETS,
  save_finance_sheet: OLD_SHEETS,
  set_finance_cell: OLD_SHEETS,
  set_finance_cell_checked: OLD_SHEETS,
  ai_tools: 'the AI server (supabase/functions/ai); only answers a connected AI',
  ai_money: 'for what an AI can do (aix_…, 173): writes a number as money',
  ai_version: 'for what an AI can do (aix_…, 173): only counts with what it is given',
  ai_changed: 'for what an AI can do (aix_…, 173): only counts with what it is given',
  ai_confirmed_note: 'for what an AI can do (aix_…, 173): the caller\'s own name, or nothing',
  ai_run: 'the AI server (supabase/functions/ai); only answers a connected AI',
};

await test('(d) signed-in accounts can only call what the website, or row-level security, uses', async () => {
  const pages = execFileSync('git', ['ls-files', '*.js', '*.mjs', '*.html'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter((f) => f && !/^(tests|tools)\/|fake/.test(f)).map((f) => readFileSync(new URL(f, ROOT), 'utf8')).join('\n');
  const inPages = new Set([...pages.matchAll(/(['"`])([a-z][a-z0-9_]+)\1/g)].map((m) => m[2]));
  // Policies, security_invoker views and plain (not security definer) functions run as the person, so what they use must be callable.
  const asPerson = (await db.query(`
    select coalesce(qual, '') || ' ' || coalesce(with_check, '') as sql from pg_policies
    union all select pg_get_viewdef(c.oid) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'`)).rows.map((r) => r.sql);
  const plain = Object.fromEntries((await db.query(`
    select proname, prosrc from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f' and not prosecdef`)).rows.map((r) => [r.proname, r.prosrc]));
  const names = callable.map((f) => f.name);
  const needed = new Set(names.filter((n) => inPages.has(n)));
  const queue = [...asPerson, ...[...needed, ...Object.keys(CALLABLE_ANYWAY), ...Object.keys(plain).filter((n) => n.startsWith('aix_'))].map((n) => plain[n] || '')];
  while (queue.length) {
    const used = new Set([...queue.pop().matchAll(/\b([a-z_][a-z0-9_]*)\s*\(/g)].map((m) => m[1]));
    for (const n of names) if (used.has(n) && !needed.has(n)) { needed.add(n); queue.push(plain[n] || ''); }
  }
  assert.deepEqual(names.filter((n) => !needed.has(n) && !CALLABLE_ANYWAY[n]), [],
    'These helpers can be run by any account. In the migration that makes them: revoke execute on function … from public, anon, authenticated;');
  assert.deepEqual(Object.keys(CALLABLE_ANYWAY).filter((n) => !names.includes(n)), [], 'CALLABLE_ANYWAY names functions that no longer exist');
});

await db.close();
console.log(`\n${passed} passed`);
