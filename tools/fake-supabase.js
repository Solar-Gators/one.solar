/**
 * FAKE Supabase client for local development and testing (npm run dev -- --fake).
 * Never used on the live site.
 *
 * Implements just the parts of supabase-js this app uses, on top of PGlite
 * (real Postgres in the browser) loaded with supabase/schema.sql. Queries run
 * as the `authenticated` role with auth.uid() set, so row-level security and
 * permission checks behave like production.
 *
 * Differences from real Supabase: no emails are sent (sign-up signs you in
 * immediately; password reset is not available), and passwords are stored in
 * plain text in the local database. Data is kept in this browser (IndexedDB).
 *
 * Handy from the browser console:
 *   await fakeSql("insert into profile_roles select id, 'treasurer' from profiles where email = 'you@ufl.edu' on conflict do nothing")
 *   await fakeReset()   // wipe all local data
 */
import { PGlite } from '/node_modules/@electric-sql/pglite/dist/index.js';

export const isConfigured = true;
export const siteUrl = () => `${location.origin}${location.pathname}`;

const DB_NAME = 'idb://sg-orders-fake';
// Keep in sync with the files in supabase/migrations/.
const MIGRATIONS = ['001_initial.sql', '002_form_fields.sql', '003_archive_and_import.sql', '004_cost_adjustments.sql', '005_editable_permissions.sql', '006_seasons.sql', '007_one_vendor_per_request.sql', '008_roles_admin_history.sql', '009_form_rules_layout_exports.sql', '010_workflow_budgets_notifications.sql', '011_notification_choices.sql', '012_link_imported_requests.sql', '013_history_drafts_ticket.sql', '014_finances.sql', '015_sponsors.sql', '016_request_watchers.sql', '017_attachments.sql', '018_treasurer_ledger.sql', '019_fix_wording_pickup.sql', '020_ledger_category.sql', '021_budget_categories.sql', '022_paid_status.sql', '023_rename_category_fix.sql', '024_cancel_approved.sql', '025_treasurer_tools.sql', '026_sponsor_history.sql', '027_sponsor_outreach.sql', '028_solar_evals.sql', '029_onesolar.sql', '030_onesolar_wording.sql', '031_eval_self_reviews.sql', '032_eval_questions.sql', '033_undo_received.sql', '034_edit_approved_items.sql', '035_people_admin_only.sql', '036_eval_types.sql', '037_eval_form_names.sql', '038_eval_communication.sql', '039_eval_more_forms.sql', '040_guests.sql', '041_migration_ledger.sql', '042_role_guard.sql', '043_accept_guard.sql', '044_deactivate.sql', '045_conflicts.sql', '046_diagnostics.sql', '047_soft_delete.sql', '048_imports_links.sql', '049_steps_in_orders.sql', '050_inventory.sql', '051_projects.sql', '052_sgaa.sql', '053_eval_assignments.sql', '054_eval_chart.sql', '055_eval_see_every.sql', '056_people_subsystems.sql', '057_people_org_from_evals.sql', '058_budget_tree.sql', '059_eval_change_evaluator.sql', '060_project_spend.sql', '061_project_planning.sql', '062_season_start.sql', '063_kinds_and_car_cycles.sql', '064_events.sql', '065_eval_guardrails.sql', '066_search.sql', '067_inbox.sql', '068_link_registry.sql', '069_projects_stage2.sql', '070_workflow_owners.sql', '071_template_field_types.sql', '072_spaces.sql', '073_delete.sql', '074_car_on_items.sql', '075_scheduling.sql', '076_invite_links.sql', '077_site_admin.sql', '078_today.sql', '079_budget_line.sql', '080_files_everywhere.sql', '081_watch.sql', '082_comments.sql', '083_recently_deleted.sql', '084_eval_ce_and_lead_access.sql', '085_fund_dates.sql', '086_sponsor_counts_toward.sql', '087_sharepoint_index.sql', '088_sharepoint_names.sql', '089_sharepoint_channels.sql', '090_sharepoint_sweep.sql', '091_leads_archive.sql', '092_archived_list.sql', '093_workbench_mentions.sql', '094_internal_functions.sql', '095_budget_fixes.sql', '096_bug_fixes.sql', '097_season_budgets.sql', '098_leads_manage_spaces.sql', '099_link_fixes.sql', '100_plain_notices.sql', '101_inbox_and_space_updates.sql', '102_people_waiting.sql', '103_practice_year_fixes.sql', '104_fund_payments.sql', '105_inbox_shared_and_cancelled.sql', '106_season_safety.sql', '107_new_season_page.sql', '108_hand_over_roles.sql', '109_hand_over_any_time.sql', '110_role_notices.sql', '111_sponsor_promises.sql', '112_request_hints.sql', '113_nothing_silent.sql', '114_florida_time.sql', '115_role_safety.sql', '116_role_notes.sql', '117_approvals_leavers.sql', '118_first_week.sql', '119_approve_what_you_see.sql', '120_undo_delivery.sql', '121_event_lessons.sql', '122_use_parts.sql', '123_fast_reads.sql', '124_message_retries.sql', '125_true_budget.sql', '126_approve_treasurer_edits.sql', '127_checklist_steps.sql', '128_season_gaps.sql', '129_plm_vault.sql', '130_ai_access.sql', '131_subsystem_around.sql', '132_ai_fewer_lookups.sql', '133_ai_for_everyone.sql', '134_team_wiring.sql', '135_deleted_evals_private.sql', '136_over_budget_finances_only.sql', '137_finance_purchases.sql', '138_past_seasons.sql', '139_item_information.sql', '140_car_on_workbench.sql', '141_event_times.sql', '142_safer_accounts.sql', '143_same_numbers.sql', '144_refunds_of_orders.sql', '145_stand_in.sql', '146_stand_in.sql', '147_stand_in.sql', '148_whose_is_it.sql', '149_stand_in.sql', '150_making_space.sql', '151_stand_in.sql', '152_stand_in.sql', '153_easy_updates.sql'];
const SESSION_KEY = 'sg-orders-fake-session';

const STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null,
                           raw_user_meta_data jsonb default '{}', password text not null,
                           email_confirmed_at timestamptz default now(), banned_until timestamptz);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  -- Like a real Supabase project: new objects in public are granted to anon/authenticated unless a migration revokes them.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
`;

/**
 * A brand-new browser (no local database yet) starts from the dev server's ready-made copy: the stub below with every
 * migration already run (tools/dev-server.mjs builds it once from these same files). Running all the migrations in
 * the browser takes many seconds on every new browser, which is most of the time of each browser test. If the copy
 * can't be had, it runs them here as before.
 */
async function openDb(opts) {
  const known = await (indexedDB.databases ? indexedDB.databases().then((l) => l.some((d) => d.name === '/pglite/sg-orders-fake'), () => true) : true);
  if (!known) {
    try {
      const r = await fetch('/__fake/snapshot.tar.gz', { cache: 'no-store' });
      if (r.ok) {
        const db = new PGlite(DB_NAME, { ...opts, loadDataDir: await r.blob() });
        await db.query('select 1');
        return db;
      }
    } catch (e) {
      console.warn('Fake backend: no ready-made database, running the migrations here.', e);
      await new Promise((done) => { const d = indexedDB.deleteDatabase('/pglite/sg-orders-fake'); d.onsuccess = d.onerror = d.onblocked = done; });
    }
  }
  return new PGlite(DB_NAME, opts);
}

const ready = (async () => {
  // Return `date` columns (type OID 1082) as "YYYY-MM-DD" strings, like PostgREST does.
  const db = await openDb({ parsers: { 1082: (value) => value } });
  const { rows } = await db.query(`select to_regclass('public.requests') as t`);
  const fresh = !rows[0].t;
  if (fresh) await db.exec(STUB);

  // Apply supabase/migrations/* in order, remembering which ran (like running them in Supabase).
  await db.exec(`create schema if not exists fake_meta;
                 create table if not exists fake_meta.migrations (name text primary key)`);
  const applied = new Set((await db.query(`select name from fake_meta.migrations`)).rows.map((r) => r.name));
  if (!fresh && !applied.size) applied.add('001_initial.sql'); // local DB created before migrations were tracked
  for (const name of MIGRATIONS) {
    if (applied.has(name)) continue;
    await db.exec(await (await fetch(`../supabase/migrations/${name}`)).text());
    await db.query(`insert into fake_meta.migrations values ($1) on conflict do nothing`, [name]);
  }
  if (!fresh) await db.query(`insert into fake_meta.migrations values ('001_initial.sql') on conflict do nothing`);
  return db;
})();

// ---- running queries as a user ------------------------------------------------------

let session = (() => {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
})();

let queue = Promise.resolve();
/** Serialize queries so role/claim settings never interleave. */
function asCurrentUser(fn) {
  const run = queue.then(async () => {
    const db = await ready;
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [session?.user?.id || '']);
    await db.exec(session ? 'set role authenticated' : 'set role anon');
    try {
      return await fn(db);
    } finally {
      await db.exec('reset role');
    }
  });
  queue = run.catch(() => {});
  return run;
}

const toError = (e) => ({ message: e.message, details: e.detail || null, code: e.code });

/** localStorage "sg-fake-fail" = "finance_purchases, my_inbox": reading those tables / functions fails, like a dropped connection (for tests). */
const failing = (name) => {
  try { return (localStorage.getItem('sg-fake-fail') || '').split(',').some((x) => x.trim() === name); } catch { return false; }
};
const DROPPED = { data: null, count: null, error: { message: 'TypeError: Failed to fetch', details: '', code: '' } };

// ---- query builder: from(table).select(...).eq().in().order().maybeSingle() -----------

// Embedded relations used by the app: name -> [fk column, one-to-one?]
const EMBEDS = { request_events: ['request_id', false], request_items: ['request_id', false], approvals: ['request_id', false], order_information: ['request_id', true], cost_changes: ['request_id', false], profile_roles: ['user_id', false] };

/** Supabase's per-request row cap. Set localStorage "fake-max-rows" (e.g. 5) to try paging with little data. */
const maxRows = () => {
  try { return Math.max(1, Number(localStorage.getItem('fake-max-rows')) || 1000); } catch { return 1000; }
};

class Query {
  constructor(table) {
    this.table = table;
    this.filters = [];
    this.params = [];
    this.orders = [];
    this.mode = 'many';
    this.columns = '*';
  }
  select(columns = '*', opts = {}) {
    this.columns = columns;
    this.head = opts.head;
    this.count = opts.count;
    return this;
  }
  /** Only 'Prefer: count=exact' (allPages): how many rows there are, with the rows. */
  setHeader(name, value) {
    if (name === 'Prefer') this.count = value.match(/count=(\w+)/)?.[1];
    return this;
  }
  eq(col, value) {
    this.params.push(value);
    this.filters.push(`t.${col} = $${this.params.length}`);
    return this;
  }
  neq(col, value) {
    this.params.push(value);
    this.filters.push(`t.${col} is distinct from $${this.params.length}`);
    return this;
  }
  in(col, values) {
    this.params.push(values);
    this.filters.push(`t.${col} = any($${this.params.length})`);
    return this;
  }
  /** A list column holding all of these, like supabase-js. */
  contains(col, values) {
    this.params.push(values);
    this.filters.push(`t.${col} @> $${this.params.length}`);
    return this;
  }
  is(col, value) {
    this.filters.push(`t.${col} is ${value === null ? 'null' : value ? 'true' : 'false'}`);
    return this;
  }
  /** Case-insensitive match: % and _ are wildcards and a backslash escapes them, as in Postgres (and PostgREST). */
  ilike(col, pattern) {
    this.params.push(pattern);
    this.filters.push(`t.${col} ilike $${this.params.length}`);
    return this;
  }
  gte(col, value) {
    this.params.push(value);
    this.filters.push(`t.${col} >= $${this.params.length}`);
    return this;
  }
  lte(col, value) {
    this.params.push(value);
    this.filters.push(`t.${col} <= $${this.params.length}`);
    return this;
  }
  lt(col, value) {
    this.params.push(value);
    this.filters.push(`t.${col} < $${this.params.length}`);
    return this;
  }
  gt(col, value) {
    this.params.push(value);
    this.filters.push(`t.${col} > $${this.params.length}`);
    return this;
  }
  /** .not(col, 'is', null) and .not(col, 'eq', value), like supabase-js. */
  not(col, op, value) {
    if (op === 'is') this.filters.push(`t.${col} is not ${value === null ? 'null' : value ? 'true' : 'false'}`);
    else if (op === 'eq') {
      this.params.push(value);
      this.filters.push(`t.${col} is distinct from $${this.params.length}`);
    } else throw new Error(`fake-supabase: .not(..., '${op}') isn't supported`);
    return this;
  }
  order(col, { ascending = true } = {}) {
    this.orders.push(`t.${col} ${ascending ? 'asc' : 'desc'}`);
    return this;
  }
  range(from, to) {
    this.limitSql = ` limit ${Math.min(Number(to) - Number(from) + 1, maxRows())} offset ${Number(from)}`;
    return this;
  }
  limit(n) {
    this.limitSql = ` limit ${Number(n)}`;
    return this;
  }
  maybeSingle() {
    this.mode = 'maybeSingle';
    return this;
  }
  single() {
    this.mode = 'single';
    return this;
  }
  sql(capped = true, everyRow = false) {
    const parts = this.columns.split(',').map((s) => s.trim()).filter(Boolean).map((c) => {
      // Embeds: "table(*)" or "table(col, col)".
      const m = c.match(/^(\w+)\(([^)]*)\)$/);
      // Part of a JSON column under its own name: "suggest:config->suggest".
      const j = c.match(/^(\w+):(\w+)->(\w+)$/);
      if (j) return `t.${j[2]} -> '${j[3]}' as ${j[1]}`;
      if (!m) return c === '*' ? 't.*' : `t.${c}`;
      const [fk, one] = EMBEDS[m[1]];
      const cols = m[2].split(',').map((s) => s.trim()).filter(Boolean);
      const row = cols.length === 1 && cols[0] === '*' ? 'x' : `json_build_object(${cols.map((k) => `'${k}', x.${k}`).join(', ')})`;
      return one
        ? `(select ${row === 'x' ? 'row_to_json(x)' : row} from ${m[1]} x where x.${fk} = t.id) as ${m[1]}`
        : `(select coalesce(json_agg(${row}), '[]') from ${m[1]} x where x.${fk} = t.id) as ${m[1]}`;
    });
    const where = this.filters.length ? ` where ${this.filters.join(' and ')}` : '';
    const order = this.orders.length ? ` order by ${this.orders.join(', ')}` : '';
    // Like Supabase (API settings → "Max rows", 1000 by default): one request returns at most this many rows.
    return `select ${parts.join(', ')} from ${this.table} t${where}${order}${everyRow ? '' : this.limitSql || (capped ? ` limit ${maxRows()}` : '')}`;
  }
  async run() {
    if (failing(this.table)) return { ...DROPPED };
    try {
      return await asCurrentUser(async (db) => {
        if (this.head) {
          const { rows } = await db.query(`select count(*)::int as n from (${this.sql(false)}) q`, this.params); // counts aren't capped
          return { data: null, count: rows[0].n, error: null };
        }
        const { rows } = await db.query(this.sql(), this.params);
        const data = JSON.parse(JSON.stringify(rows, (k, v) => (typeof v === 'bigint' ? Number(v) : v)));
        if (this.mode === 'many') {
          const count = this.count ? (await db.query(`select count(*)::int as n from (${this.sql(false, true)}) q`, this.params)).rows[0].n : null;
          return { data, count, error: null };
        }
        if (data.length > 1 || (this.mode === 'single' && !data.length)) return { data: null, error: { message: 'Expected one row' } };
        return { data: data[0] || null, error: null };
      });
    } catch (e) {
      return { data: null, error: toError(e) };
    }
  }
  then(resolve, reject) {
    return this.run().then(resolve, reject);
  }
}

// ---- auth -----------------------------------------------------------------------------

const listeners = new Set();
/** Emails the fake site "sent" (sign-up confirmations), for tests to read: window.__fakeMail. */
const fakeMail = [];
/** localStorage "sg-fake-confirm" = "1": act like the real site with "Confirm email" on. */
const fakeConfirm = () => { try { return localStorage.getItem('sg-fake-confirm') === '1'; } catch { return false; } };
try { window.__fakeMail = fakeMail; } catch {}
function setSession(next, event) {
  session = next;
  try {
    next ? localStorage.setItem(SESSION_KEY, JSON.stringify(next)) : localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((cb) => cb(event, session));
}

/**
 * As the database owner, like the Supabase SQL editor: nobody signed in (auth.uid() is null). Waits its turn,
 * so it never runs while a page query has switched to a user's role.
 */
function superuser(sql, params) {
  const run = queue.then(async () => {
    const db = await ready;
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    return (await db.query(sql, params)).rows;
  });
  queue = run.catch(() => {});
  return run;
}

const authApi = {
  async getSession() {
    if (failing('auth_session')) return { data: { session: null }, error: DROPPED.error };   // couldn't check: not the same as signed out
    return { data: { session }, error: null };
  },
  onAuthStateChange(cb) {
    listeners.add(cb);
    return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
  },
  async signInWithPassword({ email, password }) {
    const [user] = await superuser(`select id, email, email_confirmed_at, raw_user_meta_data as user_metadata, banned_until > now() as banned from auth.users where lower(email) = lower($1) and password = $2`, [email, password]);
    if (!user) return { data: {}, error: { message: 'Invalid login credentials' } };
    if (user.banned) return { data: {}, error: { message: 'User is banned' } };
    if (!user.email_confirmed_at && fakeConfirm()) return { data: {}, error: { message: 'Email not confirmed' } };
    delete user.banned;
    setSession({ user }, 'SIGNED_IN');
    return { data: { session }, error: null };
  },
  async signUp({ email, password, options }) {
    // localStorage "sg-fake-confirm" = "1": act like the real site with "Confirm email" on (no session; an email is "sent").
    const confirm = fakeConfirm();
    try {
      const [user] = await superuser(
        `insert into auth.users (email, password, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3, case when $4 then null else now() end) returning id, email, email_confirmed_at, raw_user_meta_data as user_metadata`,
        [email, password, options?.data || {}, confirm]
      );
      if (confirm) { fakeMail.push({ type: 'signup', email, at: Date.now() }); return { data: { session: null, user }, error: null }; }
      setSession({ user }, 'SIGNED_IN');
      return { data: { session, user }, error: null };
    } catch (e) {
      const message = /duplicate key/.test(e.message) ? 'User already registered' : 'Database error saving new user';
      return { data: {}, error: { message } };
    }
  },
  /** Like Supabase: one confirmation email a minute per address. */
  async resend({ type, email }) {
    const last = [...fakeMail].reverse().find((m) => m.email === email);
    if (last && Date.now() - (last.at || 0) < 60000) {
      return { data: {}, error: { message: `For security purposes, you can only request this after ${Math.ceil((60000 - (Date.now() - last.at)) / 1000)} seconds.` } };
    }
    fakeMail.push({ type, email, at: Date.now() });
    return { data: {}, error: null };
  },
  async resetPasswordForEmail() {
    return { data: {}, error: { message: 'Password reset emails are not available in fake mode.' } };
  },
  async verifyOtp() {
    return { data: {}, error: { message: 'Email link is invalid or has expired' } };
  },
  /** A new password, or a new email address (no confirmation email here: it changes right away). */
  async updateUser({ password, email }) {
    if (password) await superuser(`update auth.users set password = $2 where id = $1`, [session.user.id, password]);
    if (email) {
      try {
        await superuser(`update auth.users set email = $2 where id = $1`, [session.user.id, email]);
      } catch (e) {
        return { data: {}, error: { message: /duplicate key/.test(e.message) ? 'A user with this email address has already been registered' : e.message } };
      }
      setSession({ ...session, user: { ...session.user, email } }, 'USER_UPDATED');
    }
    return { data: { user: session.user }, error: null };
  },
  async signOut() {
    setSession(null, 'SIGNED_OUT');
    return { error: null };
  },
};

/**
 * Signing in to other apps ("OAuth server"), as in Supabase Auth (internal/api/oauthserver/authorize.go): a request works
 * once, for ten minutes, for the first person who opens it, and an app that person allowed before is let straight through.
 *   window.fakeOAuth.ask({ client, name, redirect })   an app asks to connect: the request's id
 *   localStorage "sg-fake-oauth-off" = "1"             turned off in Supabase
 *   localStorage "sg-fake-fail" = "oauth_approve"      that call fails
 */
const oauthState = () => { try { return JSON.parse(localStorage.getItem('sg-fake-oauth')) || { asks: {}, grants: {} }; } catch { return { asks: {}, grants: {} }; } };
const oauthRefuse = (status, code, message) => ({ data: null, error: { status, code, message } });
/** Runs `work(state, my user id)`, and keeps what it changed. */
async function oauthCall(name, work) {
  if (!session) return oauthRefuse(400, 'session_not_found', 'Auth session missing!');
  if (localStorage.getItem('sg-fake-oauth-off') === '1') return oauthRefuse(404, 'feature_disabled', 'OAuth server is disabled');
  if (failing(name)) return oauthRefuse(500, 'unexpected_failure', 'Supabase didn\'t answer.');
  const state = oauthState();
  const answer = work(state, session.user.id);
  localStorage.setItem('sg-fake-oauth', JSON.stringify(state));
  return answer.error ? answer : { data: answer, error: null };
}
const oauthBack = (ask, more) => {
  const url = new URL(ask.redirect);
  for (const [k, v] of Object.entries(more)) url.searchParams.set(k, v);
  return { redirect_url: url.href };
};
const oauthPending = (state, id) => {
  const ask = state.asks[id];
  if (!ask || ask.until < Date.now()) return oauthRefuse(404, 'oauth_authorization_not_found', 'authorization not found');
  return ask.status === 'pending' ? ask : oauthRefuse(400, 'validation_failed', 'authorization request cannot be processed');
};
const oauthDecide = (name, id, yes) => oauthCall(name, (state, me) => {
  const ask = oauthPending(state, id);
  if (ask.error) return ask;
  if (ask.user !== me) return oauthRefuse(404, 'oauth_authorization_not_found', 'authorization not found');
  ask.status = yes ? 'approved' : 'denied';
  if (yes) state.grants[me] = [...(state.grants[me] || []).filter((g) => g.id !== ask.client.id), ask.client];
  return oauthBack(ask, yes ? { code: `fake-${id}` } : { error: 'access_denied' });
});
authApi.oauth = {
  getAuthorizationDetails: (id) => oauthCall('oauth_details', (state, me) => {
    const ask = oauthPending(state, id);
    if (ask.error) return ask;
    if (!ask.user) {
      ask.user = me;
      if ((state.grants[me] || []).some((g) => g.id === ask.client.id)) { ask.status = 'approved'; return oauthBack(ask, { code: `fake-${id}` }); }
    }
    if (ask.user !== me) return oauthRefuse(404, 'oauth_authorization_not_found', 'authorization not found');
    return { authorization_id: id, redirect_uri: ask.redirect, client: ask.client, user: { id: me, email: session.user.email }, scope: 'email' };
  }),
  approveAuthorization: (id) => oauthDecide('oauth_approve', id, true),
  denyAuthorization: (id) => oauthDecide('oauth_deny', id, false),
  listGrants: () => oauthCall('oauth_grants', (state, me) => (state.grants[me] || []).map((client) => ({ client, scopes: ['email'], granted_at: new Date().toISOString() }))),
  revokeGrant: ({ clientId }) => oauthCall('oauth_revoke', (state, me) => {
    if (!(state.grants[me] || []).some((g) => g.id === clientId)) return oauthRefuse(404, 'oauth_consent_not_found', 'No active grant found for this client');
    state.grants[me] = state.grants[me].filter((g) => g.id !== clientId);
    return {};
  }),
};
window.fakeOAuth = {
  ask({ client, name, redirect = `${location.origin}/account/#/account/ai` }) {
    const state = oauthState();
    const id = `fake${Math.random().toString(36).slice(2).padEnd(12, '0')}`;
    state.asks[id] = { client: { id: client, name, uri: '', logo_uri: '' }, redirect, status: 'pending', until: Date.now() + 600000 };
    localStorage.setItem('sg-fake-oauth', JSON.stringify(state));
    return id;
  },
};
/** Practice: a link with ?client=…&name=… stands for an app asking (there is no real one to start from). Before the page reads it. */
function practiceLink() {
  const [path, search] = location.hash.split('?');
  const query = new URLSearchParams(search);
  if (path !== '#/account/ai/connect' || !query.get('client')) return;
  history.replaceState(null, '', `${path}?authorization_id=${window.fakeOAuth.ask({ client: query.get('client'), name: query.get('name') || '' })}`);
}
practiceLink();
window.addEventListener('hashchange', practiceLink);

// Files: kept in memory for this tab (gone after a reload), enough to try attachments. The Vault's 3D models stay.
const fakeFiles = new Map();
const kept = (mode, act) => new Promise((ok, bad) => {
  const r = indexedDB.open('sg-fake-files', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onerror = () => bad(r.error);
  r.onsuccess = () => { const q = act(r.result.transaction('files', mode).objectStore('files')); q.onsuccess = () => (ok(q.result), r.result.close()); q.onerror = () => bad(q.error); };
});
const storageApi = {
  from: (bucket) => ({
    async download(path) {
      const hit = await kept('readonly', (s) => s.get(`${bucket}/${path}`));
      return hit ? { data: hit, error: null } : { data: null, error: { message: 'Object not found' } };
    },
    async upload(path, file) {
      if (bucket === 'vault-models') {
        await kept('readwrite', (s) => s.put(file, `${bucket}/${path}`));
        return { data: { path }, error: null };
      }
      if (fakeFiles.has(path)) return { data: null, error: { message: 'The resource already exists' } };
      fakeFiles.set(path, URL.createObjectURL(file));
      return { data: { path }, error: null };
    },
    async createSignedUrls(paths) {
      return { data: paths.map((path) => ({ path, signedUrl: fakeFiles.get(path) || null, error: fakeFiles.has(path) ? null : 'Not found (fake mode forgets files after a reload)' })), error: null };
    },
    // Public buckets (SGAA photos): the in-memory file, or nothing after a reload.
    getPublicUrl(path) {
      return { data: { publicUrl: fakeFiles.get(path) || '' } };
    },
    async remove(paths) {
      for (const p of paths) fakeFiles.delete(p);
      return { data: paths.map((name) => ({ name })), error: null };
    },
  }),
};

export const supabase = {
  auth: authApi,
  storage: storageApi,
  from: (table) => new Query(table),
  async rpc(fn, args = {}) {
    if (failing(fn)) return { ...DROPPED };
    try {
      return await asCurrentUser(async (db) => {
        const names = Object.keys(args);
        const values = names.map((n) => args[n]);
        const call = `public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})`;
        // Functions that return a table come back as a list of rows, like PostgREST does.
        const [set] = (await db.query(`select bool_or(proretset) as s from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [fn])).rows;
        if (set?.s) return { data: (await db.query(`select * from ${call}`, values)).rows, error: null };
        const { rows } = await db.query(`select ${call} as result`, values);
        return { data: rows[0]?.result ?? null, error: null };
      });
    } catch (e) {
      return { data: null, error: toError(e) };
    }
  },
};

// Console helpers for testing.
window.fakeSql = async (sql, params) => superuser(sql, params);
window.fakeReset = async () => {
  indexedDB.deleteDatabase('/pglite/sg-orders-fake');
  localStorage.removeItem(SESSION_KEY);
  location.reload();
};

console.info('%cFAKE Supabase backend (local only). Use fakeSql(...) / fakeReset() in the console.', 'color:#f26b1d;font-weight:bold');
