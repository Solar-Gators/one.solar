/**
 * Start-up asks the database its questions together (orders/js/auth.js), and a list that fits in one page takes one
 * request (allPages in orders/js/api.js). Neither may change what anyone ends up seeing: every kind of visitor, and
 * answers that fail or arrive in any order. No database, no browser: a made-up client answers.
 *
 *   node tests/fastStart.test.mjs
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { fromEmailLink } from '../shared/email-link.js';

globalThis.location = { search: '', hash: '', origin: 'http://x', pathname: '/' };
registerHooks({
  resolve: (spec, ctx, next) => (/(^|\/)supabase\.js$/.test(spec) ? { url: 'data:text/javascript,export const supabase = globalThis.client, isConfigured = true, siteUrl = () => "";', shortCircuit: true } : next(spec, ctx)),
});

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

const PERMS = Object.entries({ member: ['projects.view', 'inventory.view'], treasurer: ['finances.edit'], admin: ['site.admin', 'users.manage'], sgaa: [] }).flatMap(([role, l]) => l.map((permission) => ({ role, permission })));
let world, asked, waiting, listeners, order;
/** A question to the database: answered when `order` lets it (all that are waiting, first or last one first). */
class Question {
  constructor(table) { this.table = table; this.eqs = []; this.name = table; }
  select(cols, opts = {}) { this.cols = cols; this.counted = opts.count; return this; }
  order() { return this; }
  eq(col, v) { this.eqs.push((r) => r[col] === v); return this; }
  in(col, l) { this.eqs.push((r) => l.includes(r[col])); this.name += ' (theirs)'; return this; }
  maybeSingle() { this.single = true; return this; }
  then(ok, no) {
    const as = world.session?.user?.id || null; // who the browser says it is when the question goes out
    asked.push(this.name);
    const line = waiting; // this visit's
    return new Promise((answer) => {
      line.push(() => answer(this.answer(as)));
      setTimeout(() => line.splice(order === 'last first' ? line.length - 1 : 0, 1)[0](), order === 'one by one' ? asked.length : 2);
    }).then(ok, no);
  }
  answer(as) {
    if (world.fails?.includes(this.name)) return { data: null, count: null, error: { message: `${this.name} failed` } };
    const all = (world.tables[this.table] || []).filter((r) => this.eqs.every((f) => f(r)) && (this.table !== 'app_settings' || as || r.key === 'general'));
    const data = all.slice(0, world.rowLimit || 1000);
    return { data: this.single ? data[0] || null : data, count: this.counted ? all.length : null, error: null };
  }
}
globalThis.client = {
  from: (table) => new Question(table),
  auth: {
    getSession: async () => ({ data: { session: world.session } }),
    onAuthStateChange: (cb) => { listeners.push(cb); },
    signOut: async () => { world.session = null; },
  },
};
const readSettings = async () => {
  const { data, error } = await new Question('app_settings').select('key');
  await world.slowSettings;
  if (error) throw new Error(error.message);
  return data.map((r) => r.key).join(', ');
};

let copy = 0;
/** Open the site: what the person ends up as, or the error the page shows. */
async function openSite({ roles = [], signedIn = true, account = true, during, ...rest } = {}) {
  world = { session: signedIn ? { user: { id: 'me' } } : null, ...rest };
  world.tables = {
    profiles: account ? [{ id: 'me', full_name: 'Mia' }] : [],
    roles: [{ key: 'member', label: 'Member' }, { key: 'treasurer', label: 'Treasurer' }, { key: 'admin', label: 'Admin' }],
    profile_roles: [...roles.map((role) => ({ user_id: 'me', role })), { user_id: 'someone else', role: 'admin' }],
    role_permissions: PERMS,
    app_settings: [{ key: 'general' }, { key: 'form' }],
  };
  [asked, waiting, listeners] = [[], [], []];
  const { auth } = await import(`../orders/js/auth.js?${++copy}`);
  let settings;
  try {
    const going = auth.init(() => {}, readSettings);
    await during?.(auth);
    settings = await going;
  } catch (err) {
    return { error: err.message };
  }
  return { signedIn: auth.signedIn, guest: auth.isGuest, former: auth.isFormer, removed: auth.removed, label: auth.roleLabel,
    can: ['projects.view', 'finances.edit', 'site.admin'].filter((p) => auth.can(p)).join(' '), settings };
}
const signedOut = { signedIn: false, guest: false, former: false, removed: false, label: 'Member', can: '', settings: 'general' };
const person = (x) => ({ signedIn: true, guest: false, former: false, removed: false, label: 'Member', can: 'projects.view', settings: 'general, form', ...x });

for (order of ['first first', 'last first', 'one by one']) {
  console.log(`Start-up, answers arriving ${order}`);
  await test('each kind of person gets what their roles allow, and nothing more', async () => {
    assert.deepEqual(await openSite({ roles: ['member'] }), person());
    assert.deepEqual(await openSite({ roles: ['member', 'treasurer'] }), person({ label: 'Treasurer', can: 'projects.view finances.edit' }));
    assert.deepEqual(await openSite({ roles: ['treasurer'] }), person({ label: 'Treasurer', can: 'projects.view finances.edit' })); // 096: Member's access too
    assert.deepEqual(await openSite({ roles: ['admin'] }), person({ label: 'Admin', can: 'projects.view site.admin' }));
    assert.deepEqual(await openSite({ roles: ['guest'] }), person({ guest: true, can: '' }));
    assert.deepEqual(await openSite({ roles: [] }), person({ guest: true, can: '' }));
    assert.deepEqual(await openSite({ roles: ['alumni'] }), person({ guest: true, former: true, can: '' }));
  });
  await test('signed out, or a sign-in that expired: nothing about a person is asked, and only the public settings', async () => {
    assert.deepEqual(await openSite({ signedIn: false }), signedOut);
    assert.deepEqual(asked, ['app_settings']);
  });
  await test('an account that was removed: signed out, with the settings a signed-out visitor gets', async () => {
    assert.deepEqual(await openSite({ account: false }), { ...signedOut, removed: true });
    assert.deepEqual(await openSite({ account: false, roles: ['admin'] }), { ...signedOut, removed: true });
  });
  await test('what failed to load is an error, or no access; never more access', async () => {
    assert.deepEqual(await openSite({ roles: ['admin'], fails: ['profiles'] }), { error: 'profiles failed' });
    assert.deepEqual(await openSite({ roles: ['admin'], fails: ['app_settings'] }), { error: 'app_settings failed' });
    assert.deepEqual(await openSite({ roles: ['admin'], fails: ['profiles', 'app_settings'] }), { error: 'profiles failed' });
    assert.deepEqual(await openSite({ roles: ['admin'], fails: ['profile_roles'] }), person({ guest: true, can: '' }));
    assert.deepEqual(await openSite({ roles: ['admin'], fails: ['role_permissions'] }), person({ label: 'Admin', can: 'projects.view site.admin' })); // asked once more
    assert.deepEqual(await openSite({ roles: ['admin'], fails: ['role_permissions', 'role_permissions (theirs)'] }), person({ label: 'Admin', can: '' }));
  });
  await test('nothing is decided before all the answers are in', async () => {
    const seen = new Set();
    await openSite({ roles: ['admin'], during: async (auth) => {
      while (!listeners.length) {
        seen.add(`${auth.user} ${auth.isGuest} ${auth.can('projects.view')} ${auth.roles.length}`);
        await new Promise((r) => setImmediate(r));
      }
      assert.ok(auth.can('site.admin') && !auth.isGuest);
    } });
    assert.deepEqual([...seen], ['null false false 0']);
  });
}
order = 'first first';
await test('the questions go out together', async () => {
  await openSite({ roles: ['member'], during: async () => {
    await new Promise((r) => setImmediate(r));
    assert.deepEqual([...asked].sort(), ['app_settings', 'profile_roles', 'profiles', 'role_permissions', 'roles']);
    assert.equal(waiting.length, 5);
  } });
  assert.equal(asked.length, 5);
});
await test('a row limit too low for the whole permission list: asks for just theirs', async () => {
  assert.deepEqual(await openSite({ roles: ['admin'], rowLimit: 4 }), person({ label: 'Admin', can: 'projects.view site.admin' }));
  assert.equal(asked.at(-1), 'role_permissions (theirs)');
});
await test('signing out while the settings load: the signed-out settings', async () => {
  let arrive;
  const r = await openSite({ roles: ['member'], slowSettings: new Promise((ok) => { arrive = ok; }), during: async () => {
    while (!listeners.length) await new Promise((ok) => setImmediate(ok));
    world.session = null;
    listeners[0]('SIGNED_OUT', null);
    arrive();
  } });
  assert.equal(r.settings, 'general');
});

console.log('Lists, a page at a time');
const { allPages } = await import('../orders/js/api.js');
/** A table of `n` rows, newest first, behind a database that sends at most `limit` rows. `between` runs after each request. */
function table(n, { limit = 1000, counts = true, between, fails, bare } = {}) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: n - i }));
  let requests = 0;
  const build = () => {
    let counted = false;
    return {
      setHeader(name, value) { counted = name === 'Prefer' && value === 'count=exact'; return this; },
      async range(from, to) {
        requests++;
        if (fails === requests) return { data: null, count: null, error: { message: 'dropped' } };
        const res = { data: rows.slice(from, Math.min(to + 1, from + limit)).map((r) => (bare ? { season: 'same' } : r)), count: counted && counts ? rows.length : null, error: null };
        between?.(rows, requests);
        return res;
      },
    };
  };
  return { build, rows, count: () => requests };
}
const read = async (t, size) => { const r = await allPages(t.build, size); return r.error ? r.error.message : r.data.map((x) => x.id); };
const down = (n) => Array.from({ length: n }, (_, i) => n - i);

await test('one request when the first page was everything, also when it is exactly full', async () => {
  for (const [n, size, opts] of [[0, 1000], [76, 1000], [10, 10], [5, 1000, { limit: 5 }]]) {
    const t = table(n, opts);
    assert.deepEqual(await read(t, size), down(n));
    assert.equal(t.count(), 1, `${n} rows`);
  }
});
await test('every row, once, whatever the database\'s row limit', async () => {
  for (const n of [1, 6, 10, 11, 23]) for (const limit of [1, 3, 5, 1000]) for (const size of [5, 10, 1000]) for (const counts of [true, false])
    assert.deepEqual(await read(table(n, { limit, counts }), size), down(n), `${n} rows, limit ${limit}, page ${size}, ${counts}`);
});
await test('rows added while the pages load: none of the others is lost or doubled', async () => {
  for (const n of [10, 11, 14, 15]) {
    const t = table(n, { limit: 5, between: (rows, i) => rows.unshift({ id: 100 + i }) });
    assert.deepEqual(await read(t), down(n), `${n} rows`);
    const end = table(n, { limit: 5, between: (rows, i) => i < 3 && rows.push({ id: -i }) }); // added at the end: they come along
    assert.deepEqual((await read(end)).slice(0, n), down(n));
  }
});
await test('rows without an id are all kept, and an error on any page is an error', async () => {
  assert.equal((await allPages(table(12, { limit: 5, bare: true }).build)).data.length, 12);
  for (const fails of [1, 2, 3]) assert.equal(await read(table(12, { limit: 5, fails })), 'dropped');
});

await test('the home screen passes email links on to the sign-in page, and nothing else', () => {
  const from = (search, hash = '') => fromEmailLink({ search, hash });
  for (const s of ['?code=abc', '?token_hash=abc&type=recovery', '?error=access_denied&error_code=otp_expired', '?error_description=x']) assert.equal(from(s), true, s);
  for (const h of ['#error=access_denied&error_code=otp_expired', '#/error=access_denied']) assert.equal(from('', h), true, h);
  for (const [s, h] of [['', ''], ['?edit', ''], ['?fake=admin&newseason', ''], ['', '#waiting'], ['', '#/requests?code=1']]) assert.equal(from(s, h), false, s + h);
});

console.log(`${passed} passed`);
