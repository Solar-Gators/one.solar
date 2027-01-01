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
import { pack, unpack } from '/tools/fake-wire.js';
import { sawAnswer } from '/shared/groups-due.js';

/**
 * The browser tests: tools/dev-server.mjs answers with true here, and Postgres runs beside it (tools/fake-databases.mjs) instead of
 * in every page. localStorage "sg-fake-in-page" = "1" (set before the page loads) keeps it in the page after all.
 */
const AT_SERVER = false && (() => { try { return localStorage.getItem('sg-fake-in-page') !== '1'; } catch { return true; } })();

export const isConfigured = true;
export const siteUrl = () => `${location.origin}${location.pathname}`;

const DB_NAME = 'idb://sg-orders-fake';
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
  const { PGlite } = await import('/node_modules/@electric-sql/pglite/dist/index.js');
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

/** One question to the database beside the dev server, as this person (`role`), or as its owner. */
let leaving = false;
window.addEventListener('pagehide', () => { leaving = true; });
window.addEventListener('pageshow', () => { leaving = false; });
const askServer = (as, role) => ({
  async query(sql, params = []) {
    let text;
    try {
      text = await (await fetch('/__fake/sql', { method: 'POST', body: pack({ as, role, sql, params, now: Date.now() }) })).text();
    } catch (e) {
      if (leaving) return new Promise(() => {});   // the page is gone, and so is whoever asked
      throw e;
    }
    const { rows, error } = unpack(text);
    if (error) throw Object.assign(new Error(error.message), error);
    return { rows };
  },
});

const ready = AT_SERVER ? null : (async () => {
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
  const names = await (await fetch('/__fake/migrations.json', { cache: 'no-store' })).json();   // the folder, as the dev server sees it
  for (const name of names) {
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
let waiting = 0;   // questions not answered yet (window.fakeWaiting)
/** Serialize queries so role/claim settings never interleave. */
function asCurrentUser(fn) {
  const run = queue.then(async () => {
    if (AT_SERVER) return fn(askServer(session?.user?.id || '', session ? 'authenticated' : 'anon'));
    const db = await ready;
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [session?.user?.id || '']);
    await db.exec(session ? 'set role authenticated' : 'set role anon');
    try {
      return await fn(db);
    } finally {
      await db.exec('reset role');
    }
  });
  waiting++;
  queue = run.catch(() => {}).then(() => { waiting--; });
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
    if (AT_SERVER) return (await askServer('', '').query(sql, params)).rows;
    const db = await ready;
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    return (await db.query(sql, params)).rows;
  });
  waiting++;
  queue = run.catch(() => {}).then(() => { waiting--; });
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
    sawAnswer('/token?grant_type=password');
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

// Files: kept in this browser, like the database.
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
      if (bucket === 'site-pictures' && !AT_SERVER) {   // read before anything else on the page is: kept where that is quick
        const src = await new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(file); });
        localStorage.setItem(`fake-picture:${path}`, src);
        return { data: { path }, error: null };
      }
      if (fakeFiles.has(path)) return { data: null, error: { message: 'The resource already exists' } };
      fakeFiles.set(path, URL.createObjectURL(file));
      if (bucket === 'attachments') await kept('readwrite', (s) => s.put(file, `${bucket}/${path}`));
      return { data: { path }, error: null };
    },
    async createSignedUrls(paths) {
      for (const p of paths) {
        const file = !fakeFiles.has(p) && await kept('readonly', (s) => s.get(`${bucket}/${p}`)).catch(() => null);
        if (file) fakeFiles.set(p, URL.createObjectURL(file));
      }
      return { data: paths.map((path) => ({ path, signedUrl: fakeFiles.get(path) || null, error: fakeFiles.has(path) ? null : 'Not found' })), error: null };
    },
    // Public buckets (SGAA photos): the in-memory file, or nothing after a reload.
    getPublicUrl(path) {
      const here = !AT_SERVER && localStorage.getItem(`fake-picture:${path}`);
      if (here) return { data: { publicUrl: here } };
      return { data: { publicUrl: fakeFiles.get(path) || '' } };
    },
    async remove(paths) {
      for (const p of paths) (fakeFiles.delete(p), await kept('readwrite', (s) => s.delete(`${bucket}/${p}`)));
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
        sawAnswer(`/rpc/${fn}`);   // as person-lock.js does for the real one
        return { data: rows[0]?.result ?? null, error: null };
      });
    } catch (e) {
      return { data: null, error: toError(e) };
    }
  },
};

// Console helpers for testing.
window.fakeWaiting = () => waiting;
window.fakeSql = async (sql, params) => superuser(sql, params);
window.fakeReset = async () => {
  if (AT_SERVER) await fetch('/__fake/reset', { method: 'POST' });
  else indexedDB.deleteDatabase('/pglite/sg-orders-fake');
  localStorage.removeItem(SESSION_KEY);
  location.reload();
};

console.info('%cFAKE Supabase backend (local only). Use fakeSql(...) / fakeReset() in the console.', 'color:#f26b1d;font-weight:bold');
