/**
 * A made-up team whose people have connected an AI, for the tests of what an AI can do (aiEverything, aiGatorwire, …).
 *
 *   const t = await aiTeam();                       // the team's limit is "Changes and admin requests"
 *   const mel = await t.person('Mel Member', ['member']);           // connected at the highest level; { level: 'read' | 'act' | 'admin' | null }
 *   await t.look(mel, 'gatorwire_cars');            // look_up, and the data; fails if it was refused
 *   await t.does(mel, 'some_ability', { … });       // do, and the data
 *   await t.refused(/words/, mel, 'some_ability', { … });    // must be refused, in these words
 *   await t.by(mel, 'gw_home');                     // the same person on the website
 *   await t.confirm(mel);                           // the person says yes, on the website, to what waits last
 */
import assert from 'node:assert/strict';
import { freshDb } from './supabase-stub.mjs';

const AI = 'client-ai';

export async function aiTeam(options) {
  const db = await freshDb(options);
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const all = async (sql, p = []) => (await db.query(sql, p)).rows;
  /** As someone on the website, or with `client` through their AI. */
  async function as(uid, fn, client = null) {
    await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
      [uid || '', JSON.stringify({ role: uid ? 'authenticated' : 'anon', ...(uid ? { sub: uid } : {}), ...(client ? { client_id: client } : {}) })]);
    await db.exec(uid ? 'set role authenticated' : 'set role anon');
    try { return await fn(); } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`); }
  }
  const call = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
  const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
  /** One tool of the AI's, with whatever it answers. The count of calls a minute starts again each time. */
  const tool = async (uid, name, args = {}) => { await db.query('delete from ai_log'); return as(uid, () => call('ai_run', name, JSON.stringify(args)), AI); };
  const good = async (uid, name, args) => { const r = await tool(uid, name, args); assert.equal(r.error, undefined, `${name} ${args?.name ?? ''}: ${r.error}`); return r.data; };
  const kind = async (name) => (await one('select kind from ai_abilities where name = $1', [name]))?.kind;
  const use = async (uid, name, fields = {}) => tool(uid, (await kind(name)) === 'read' ? 'look_up' : 'do', { name, fields });

  let n = 0;
  async function setRoles(id, roles) {
    await db.query('delete from profile_roles where user_id = $1', [id]);
    for (const r of roles) await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, r]);
  }
  async function person(name, roles, { level = 'admin', places = [] } = {}) {
    const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
    await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `ai-${n}@ufl.edu`, { full_name: name }]);
    await setRoles(id, ['member']);
    await db.query('delete from person_org where user_id = $1', [id]);
    for (const [i, p] of places.entries()) await db.query('insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, $4, $5)', [id, p.div, p.sub ?? null, i === 0, !!p.leads]);
    if (level) await by(id, 'ai_connect', AI, 'Claude', level);
    await setRoles(id, roles);   // after connecting, so a guest or a former member had an AI
    return id;
  }
  await db.query(`insert into app_settings (key, value) values ('ai', '{"on": true, "ceiling": "admin", "apps_off": []}') on conflict (key) do update set value = excluded.value`);
  const admin = await person('Ada Admin', ['admin']);
  /** Leave these apps out for AIs, or lower the limit. */
  const team = (off = [], ceiling = 'admin') => by(admin, 'ai_save_team', JSON.stringify({ on: true, ceiling, apps_off: off }));
  const waiting = async (uid) => (await by(uid, 'ai_home')).requests.filter((r) => r.state === 'waiting');

  return {
    db, one, all, as, by, call, tool, good, use, person, setRoles, admin, team, waiting,
    look: (uid, name, fields = {}) => good(uid, 'look_up', { name, fields }),
    does: (uid, name, fields = {}) => good(uid, 'do', { name, fields }),
    async refused(re, uid, name, fields = {}) {
      const r = await use(uid, name, fields);
      assert.ok(r.error, `${name} was not refused: ${JSON.stringify(r).slice(0, 300)}`);
      assert.match(r.error, re);
      return r.error;
    },
    /** While building: "That didn't work" hides the database's own error. This shows it: `await t.raw(mel, 'some_ability_shows', { … })`. */
    raw: (uid, name, fields = {}) => as(uid, () => call(`aix_${name}`, JSON.stringify(fields)), AI),
    tools: (uid) => as(uid, () => call('ai_tools'), AI),
    async confirm(uid) {
      const [r] = await waiting(uid);
      return by(uid, 'ai_request_confirm', r.id, r.facts.seen);
    },
  };
}

/** `const { test, done } = tests('Title')`: each test's name with a tick or a cross, like the other files here. */
export function tests(title) {
  let passed = 0;
  console.log(title);
  return {
    async test(name, fn) {
      try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) {
        console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 25).join('\n    ')}`);
        process.exitCode = 1;
      }
    },
    done: () => console.log(`\n${passed} passed`),
  };
}
