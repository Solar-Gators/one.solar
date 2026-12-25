/**
 * Read rules ask "may this person?" once per read, not once per row (migration 115).
 *
 *   node tests/fastReads.test.mjs
 *
 * If this fails on a new rule: write `(select has_permission('x'))` instead of `has_permission('x')`, and the same for
 * is_member(), inv_can_view() or any other check that doesn't use the row. The meaning is the same.
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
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
const q = async (sql, params) => (await db.query(sql, params)).rows;

// Short lists (setup, one row per season…) measured as fast enough to leave alone. Don't add to this list.
const SHORT = new Set(`app_settings archive_imports deleted_requests eval_assignments eval_chart eval_deletions eval_evaluator_changes eval_groups
  eval_input_notes eval_questionnaires eval_questions eval_questions_archive eval_templates eval_tracks eval_type_history eval_types finance_seasons
  finance_sheets import_batches inventory_categories inventory_counts inventory_import_batches inventory_locations org_divisions org_subsystems
  pm_key_dates removed_people schema_baseline schema_migrations season_answers season_budgets season_changes season_handovers season_plans
  sgaa_alumni sgaa_contacts sgaa_events sgaa_messages sgaa_needs sgaa_rsvps sgaa_update_images sgaa_updates sharepoint_channels`.split(/\s+/));

/** The rule without its "(select …)" parts that read no table: those are asked once. */
function withoutOnce(rule) {
  let out = rule;
  for (let at = out.indexOf('( SELECT '); at >= 0; at = out.indexOf('( SELECT ', at)) {
    let end = at;
    for (let depth = 0; end < out.length; end++) {
      if (out[end] === '(') depth++;
      else if (out[end] === ')' && --depth === 0) break;
    }
    if (/\bFROM\b/.test(out.slice(at, end))) at++;
    else out = `${out.slice(0, at)}once${out.slice(end + 1)}`;
  }
  return out;
}

/** The checks in a rule that don't use the row but would be asked for every row. auth.uid() and the time are only lookups, so they may stay. */
const perRow = (rule) => [...withoutOnce(rule).matchAll(/\b[a-z_][\w.]*\((?:'[^']*'::\w+(?:,\s*)?)*\)/g)].map((m) => m[0]).filter((c) => !['auth.uid()', 'now()', 'os_today()'].includes(c));
const slowRules = async () => (await q(`select tablename as t, policyname as p, concat_ws(' ', qual, with_check) as rule from pg_policies where schemaname = 'public' order by 1, 2`))
  .map((r) => ({ ...r, calls: perRow(r.rule) })).filter((r) => r.calls.length);

console.log('Read rules check once per read (115)');

await test('no table outside the short lists asks the same question for every row', async () => {
  const slow = (await slowRules()).filter((r) => !SHORT.has(r.t)).map((r) => `${r.t} "${r.p}": write (select ${r.calls[0]})`);
  assert.deepEqual(slow, []);
});

await test('the short lists are all still needed (a rule that was made fast comes off the list)', async () => {
  const slow = new Set((await slowRules()).map((r) => r.t));
  assert.deepEqual([...SHORT].filter((t) => !slow.has(t)), []);
});

await test('a new rule written the slow way is caught; the fast way and a check about the row are fine', async () => {
  await db.exec(`create table public.zz_new (id uuid, owner uuid); alter table public.zz_new enable row level security;
    create policy "r" on public.zz_new for select using (owner = auth.uid() or public.has_permission('site.admin'))`);
  const found = async () => (await slowRules()).filter((r) => r.t === 'zz_new').flatMap((r) => r.calls);
  assert.deepEqual(await found(), [`has_permission('site.admin'::text)`]);
  await db.exec(`alter policy "r" on public.zz_new using (owner = auth.uid() or (select public.has_permission('site.admin')) or public.ev_sees(id))`);
  assert.deepEqual(await found(), []);
  await db.exec(`alter table public.zz_new add column at timestamptz; alter policy "r" on public.zz_new using (at > now() and (select public.has_permission('site.admin') or public.is_member()))`);
  assert.deepEqual(await found(), []);
  await db.exec(`alter policy "r" on public.zz_new using (exists (select 1 from public.profiles p where p.id = owner and public.is_member()))`);
  assert.deepEqual(await found(), ['is_member()']);
});

await test('each kind of person reads the same as with the check on every row', async () => {
  const people = [];
  for (const [i, roles] of [['guest'], ['member'], ['member', 'subsystem_lead'], ['member', 'treasurer'], ['member', 'ce'], ['member', 'coordinator'], ['admin'], ['alumni']].entries()) {
    const id = `00000000-0000-0000-0000-00000000000${i + 1}`;
    await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, '{"full_name":"Pat"}')`, [id, `p${i}@ufl.edu`]);
    await q(`delete from profile_roles where user_id = $1`, [id]);
    for (const r of roles) await q(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
    people.push([id, roles.at(-1)]);
  }
  await db.exec(`set session_replication_role = replica;
    insert into sponsor_cards (name, stage, season) values ('Acme', 'prospect', '2026-2027');
    insert into client_errors (kind, message) values ('error', 'Oops');
    insert into notification_outbox (event, email, channel) values ('test', 'a@ufl.edu', 'email');
    insert into sharepoint_channels (library, folder, hidden) values ('Docs', 'Open', false), ('Docs', 'Secret', true);
    set session_replication_role = default`);
  const tables = ['profiles', 'profile_roles', 'settings_history', 'sponsor_cards', 'client_errors', 'notification_outbox', 'inventory_units', 'role_changes'];
  const seen = async () => {
    const out = {};
    for (const [id, role] of people) {
      await q(`select set_config('request.jwt.claim.sub', $1, false)`, [id]);
      await db.exec('set role authenticated');
      out[role] = {};
      for (const t of tables) out[role][t] = (await q(`select count(*)::int n from ${t}`))[0].n;
      await db.exec('reset role');
    }
    return out;
  };
  const fast = await seen();
  assert.deepEqual([fast.guest.sponsor_cards, fast.guest.profiles, fast.alumni.profiles, fast.member.client_errors, fast.admin.client_errors, fast.treasurer.sponsor_cards, fast.member.notification_outbox, fast.admin.notification_outbox], [0, 1, 1, 0, 1, 1, 0, 1]);
  for (const r of await q(`select tablename t, policyname p, qual from pg_policies where schemaname = 'public' and tablename = any($1)`, [tables])) {
    await db.exec(`alter policy "${r.p}" on ${r.t} using (${r.qual.replace(/\( SELECT ([\w.]+\((?:'[^']*'::text)?\)) AS \w+\)/g, '$1')})`);
  }
  assert.ok((await slowRules()).some((r) => r.t === 'sponsor_cards')); // really back to the slow way
  assert.deepEqual(await seen(), fast);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
