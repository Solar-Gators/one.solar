/**
 * Writes docs/reference/schema/: what the database looks like now, one page per app. Built by running every migration in
 * PGlite, so it can't drift: tests/schemaDocs.test.mjs fails when it is out of date.
 *
 *   node tools/schema-docs.mjs        (or: npm run schema)
 *
 * The migrations are history: a function may have been replaced ten times. These pages say which file has the version
 * that counts, so nobody has to read the other nine.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { freshDb, migrationFiles, MIGRATIONS_DIR } from '../tests/support/supabase-stub.mjs';

export const OUT = new URL('../docs/reference/schema/', import.meta.url);

/** Which app a table or function belongs to: the first line that matches. A new table must match one (the test checks). */
const APPS = [
  ['ai', 'People\'s own AI', /^aix?_|^validate_ai_/],
  ['vault', 'PLM Vault', /^vaultx?_|^subsystem_around$/],
  ['gatorwire', 'GatorWire', /^gwx?_/],
  ['scope', 'CE Scope Map', /^scopex?_|^division_colors$/],
  ['workbench', 'Workbench', /^pmx?_|^projects_link_/],
  ['events', 'Events', /^(ev|evx)_|^search_events|^(events|schedules)_link_/],
  ['evals', 'Solar Evals', /^evals?(_|$)|rubric|steps_shown_to|eval_questions/],
  ['inventory', 'Inventory', /^inv(entory|x)?_/],
  ['alumni', 'Alumni hub', /^sgaa_|graduate_person|alumni/],
  ['sponsors', 'Sponsors', /sponsor/],
  ['finances', 'Finances', /finance|budget|fund|purchase|paid_back|handed_in$|^keep_sent_day$|already_paid|^owed_back$|_receipts?(_|$)|^ledger|^trips?_|_trip$|workflow_open|workflow_without|old_pages|late_money/],
  ['people', 'People, roles and settings', /^hand_over|^eboard_|^(limit_rules|limits_check|team_limit)$|^(profiles?|profile_roles|roles?|role_|permissions|person_org|org_|removed_people|app_settings|settings_)|person|member|guest|people|_role|permission|settings|first_week|my_profile|new_user|admin|domains|manage_users|clear_removed_flag|set_sign_in_blocked|sync_profile_email|link_after_profile|first_last_key|leave_led|subsystem_leads|^waiting_/],
  ['orders', 'Orders', /request|order|approval|^cancel_|archive|attachment|^cost_|item_cost|received|import_batches|season|category|items_arrived|form_field|form_value|field_visible|custom_fields|repeat_import|plan_approvers|^approver_|rule_matches|wording_field|step_label|fix_refs/],
  ['shared', 'Shared by every app', /^(os|osx)_|^push_|_push$|^my_|^search_|sharepoint|^schema_|^migration_|client_error|diagnostic|notif|deleted_records|deleted_record|outbox|^(assert_unchanged|fmt_money|is_valid_date|keep_deleted|name_key|rows_as_json|touch_updated_at)$/],
];
export const appOf = (name) => APPS.find(([, , re]) => re.test(name))?.[0] || '';

const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const short = (s, n) => { const t = oneLine(s); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const TYPES = [['timestamp with time zone', 'timestamptz'], ['character varying', 'varchar'], ['double precision', 'float8'], ['boolean', 'bool'], ['integer', 'int']];
const shortType = (t) => TYPES.reduce((s, [a, b]) => s.replaceAll(a, b), t);

/** Where each function was written: { name: [{ file, line, note, text }] }, oldest first. */
export function definitions() {
  const at = {};
  for (const file of migrationFiles()) {
    const lines = readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      const renamed = line.match(/alter\s+function\s+(?:public\.)?(\w+)\s*(?:\([^)]*\))?\s*rename\s+to\s+(\w+)/i);
      if (renamed && at[renamed[1]]) at[renamed[2]] = [...at[renamed[1]]];
      const m = line.match(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?(\w+)\s*\(/i);
      if (!m) return;
      // The comment right above it, if there is one
      let j = i - 1;
      while (j >= 0 && /^\s*--/.test(lines[j])) j--;
      const note = oneLine(lines.slice(j + 1, i).map((l) => l.replace(/^\s*--+\s?/, '')).filter((l) => !/-{4,}|={4,}/.test(l)).join(' '));
      (at[m[1]] ||= []).push({ file, line: i + 1, note, text: () => lines.slice(i).join('\n') });
    });
  }
  return at;
}

/** Is this function's code the one written there, and not in a function further down the file? */
export const isWrittenAt = (d, src, t = d.text()) => { const i = t.indexOf(src.replace(/\r/g, '')); return i > 0 && !/\$\w*\$[^]*\$\w*\$/.test(t.slice(0, i)); };

export async function build() {
  // These changed a few words inside functions written before them, so the text to look for in the older files is from just before.
  const written = new Map();
  const db = await freshDb({ before: async (d, file) => {
    if (!/_(florida_time|ai_money_and_parts|ai_workbench|ai_lists_go_on|ai_fuller_answers|ai_finds|ai_closest|with_the_department)\.sql$/.test(file)) return;
    for (const r of (await d.query(`select proname || '(' || pg_get_function_identity_arguments(oid) || ')' as id, prosrc from pg_proc where pronamespace = 'public'::regnamespace`)).rows) written.set(r.id, [...(written.get(r.id) || []), r.prosrc]);
  } });
  const rows = async (sql) => (await db.query(sql)).rows;
  const tables = await rows(`select c.oid::int, c.relname as name from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by c.relname`);
  const columns = await rows(`select a.attrelid::int as t, a.attname as name, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as req,
      coalesce((select i.indisprimary from pg_index i where i.indrelid = a.attrelid and i.indisprimary and a.attnum = any(i.indkey)), false) as pk,
      (select f.relname from pg_constraint k join pg_class f on f.oid = k.confrelid where k.conrelid = a.attrelid and k.contype = 'f' and k.conkey = array[a.attnum] order by k.conname limit 1) as ref
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped order by a.attrelid, a.attnum`);
  const policies = await rows(`select tablename as t, roles::text[] as roles, qual, permissive = 'RESTRICTIVE' as always from pg_policies where schemaname = 'public' order by tablename, policyname`);
  const readable = new Set((await rows(`select relname as x from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and has_any_column_privilege('authenticated', oid, 'SELECT')`)).map((r) => r.x));
  const triggers = await rows(`select c.relname as t, p.proname as f from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_proc p on p.oid = g.tgfoid
    where c.relnamespace = 'public'::regnamespace and not g.tgisinternal group by 1, 2 order by 1, 2`);
  const functions = await rows(`select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result, p.prosrc as src,
      p.prorettype = 'trigger'::regtype as trigger, has_function_privilege('authenticated', p.oid, 'execute') as callable, has_function_privilege('anon', p.oid, 'execute') as anon
    from pg_proc p where p.pronamespace = 'public'::regnamespace order by p.proname, 2`);
  await db.close();

  const at = definitions();
  const by = (list, key) => list.reduce((m, r) => { (m[r[key]] ||= []).push(r); return m; }, {});
  const colsOf = by(columns, 't');
  const policiesOf = by(policies, 't');
  const triggersOf = by(triggers, 't');
  const unplaced = [];
  const pages = {};
  const place = (name) => { const a = appOf(name); if (!a) unplaced.push(name); return a || 'shared'; };
  // The newest place whose code is exactly what the database runs, so the page never points at an old version.
  // (040 changed the brand's spelling inside the functions made before it.)
  const lost = [];
  const found = new Map();
  const defOf = (f) => {
    if (!found.has(f)) {
      const find = (src) => (at[f.name] || []).findLast((d) => isWrittenAt(d, src, d.file < '040' ? d.text().replaceAll('OneSolar', 'one.solar') : d.text()));
      const before = written.get(`${f.name}(${f.args})`);
      const hit = find(f.src) || before?.map(find).findLast(Boolean);
      if (!hit) lost.push(f.name);
      found.set(f, hit);
    }
    return found.get(f);
  };
  // A migration can change words inside a function without writing it again: then no file has its current text.
  const where = (f) => { const d = defOf(f); return d ? `${d.file.slice(0, 3)}:${d.line}${isWrittenAt(d, f.src) ? '' : ', changed later'}` : 'built by a migration'; };
  const noteOf = (f) => defOf(f)?.note || (at[f.name] || []).findLast((d) => d.note)?.note || '';
  const needs = (f) => [...new Set([
    ...[...f.src.matchAll(/(?:has_permission|sgaa_can|sgaa_require|require_permission)\(\s*'([\w.]+)'/g)].map((m) => m[1]),
    ...[...f.src.matchAll(/inv_require\(\s*array\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([\w.]+)'/g)].map((k) => k[1])),
    ...[...f.src.matchAll(/pmx_need\([^;']*'(\w+)'\)/g)].map((m) => `Space role: ${m[1]}`),
  ])];
  const line = (f) => {
    const extra = [needs(f).length && `needs ${needs(f).map((k) => `\`${k}\``).join(' / ')}`, f.anon && 'signed-out too'].filter(Boolean).join('; ');
    const note = short(noteOf(f), 110);
    return `- \`${f.name}(${shortType(f.args).replace(/\bp_/g, '')})\` → ${shortType(short(f.result, 60))} · ${where(f)}${extra ? ` · ${extra}` : ''}${note ? ` · ${note}` : ''}`;
  };

  for (const [key, label] of APPS) {
    const t = tables.filter((x) => place(x.name) === key);
    const f = functions.filter((x) => place(x.name) === key);
    const calls = f.filter((x) => x.callable && !x.trigger);
    const helpers = f.filter((x) => !x.callable && !x.trigger);
    const trig = f.filter((x) => x.trigger);
    const out = [
      `# ${label}: database reference`, '',
      'Generated by `npm run schema`: don\'t edit it. How to read it: [README.md](README.md).', '',
      `## Tables (${t.length})`, '',
    ];
    for (const x of t) {
      const cols = (colsOf[x.oid] || []).map((c) => `${c.name} ${shortType(c.type)}${c.pk ? ' pk' : c.req ? '!' : ''}${c.ref ? ` → ${c.ref}` : ''}`);
      out.push(`### ${x.name}`, cols.join(', '), '');
      const reads = (policiesOf[x.name] || []).filter((p) => !p.always), always = (policiesOf[x.name] || []).filter((p) => p.always);
      out.push(!readable.has(x.name) ? 'Read: only through functions'
        : `Read: ${reads.map((p) => `${p.roles.includes('anon') ? 'signed out: ' : ''}\`${short(p.qual, 160)}\``).join(' or ') || 'nobody directly'}${always.map((p) => `; and always \`${short(p.qual, 160)}\``).join('')}`);
      if (triggersOf[x.name]) out.push(`Triggers: ${triggersOf[x.name].map((g) => g.f).join(', ')}`);
      out.push('');
    }
    if (calls.length) out.push(`## Functions the website calls (${calls.length})`, '', ...calls.map(line), '');
    if (helpers.length) out.push(`## Helpers, only used inside the database (${helpers.length})`, '', ...helpers.map(line), '');
    if (trig.length) out.push(`## Trigger functions (${trig.length})`, '', ...trig.map((x) => `- \`${x.name}\` · ${where(x)}${noteOf(x) ? ` · ${short(noteOf(x), 110)}` : ''}`), '');
    pages[`${key}.md`] = `${out.join('\n').trimEnd()}\n`;
  }
  pages['README.md'] = `${[
    '# Database reference', '',
    'What the database looks like now, one page per app. Generated from every file in `supabase/migrations/` by `npm run schema`;',
    '`npm test` fails if it is out of date. Don\'t edit these pages.', '',
    '| Page | Tables | Functions |', '| --- | --- | --- |',
    ...APPS.map(([key, label]) => `| [${label}](${key}.md) | ${tables.filter((x) => place(x.name) === key).length} | ${functions.filter((x) => place(x.name) === key).length} |`), '',
    '**How to read a page**',
    '- **Columns:** `name type`; `!` = always filled in; `pk` = the key; `→ table` = points at a row there.',
    '- **Read:** the row-level security rule: which rows a signed-in person can load. Nobody writes to a table directly.',
    '- **Functions:** arguments are sent with a `p_` in front (`p_id`), left out here. `097:120` = the current version is in migration 097, line 120.',
    '  Older versions in earlier files no longer count. `184:251, changed later` = a later migration changed some words of it, so that file',
    '  has an older text. `npm run function <name>` prints any function as it is now.',
    '- **needs** lists the permissions named in the function itself (`Space role: edit` = an ability of the person\'s role in that Space). A helper it calls may check more, so read the function before relying on it.', '',
    'Looking for one name? `grep -rn "name" docs/reference/schema/` finds it in one step.',
  ].join('\n')}\n`;
  return { pages, unplaced: [...new Set(unplaced)], lost };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { pages, unplaced, lost } = await build();
  if (unplaced.length) console.log(`No app for: ${unplaced.join(', ')} (put them in APPS in tools/schema-docs.mjs)`);
  if (lost.length) console.log(`Definition not found for: ${lost.join(', ')}`);
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (f.endsWith('.md') && !pages[f]) rmSync(new URL(f, OUT));
  for (const [f, text] of Object.entries(pages)) writeFileSync(new URL(f, OUT), text);
  console.log(`Wrote ${Object.keys(pages).length} pages to docs/reference/schema/`);
  process.exit(unplaced.length || lost.length ? 1 : 0);
}
