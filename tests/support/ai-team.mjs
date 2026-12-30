/**
 * A made-up team whose people have connected an AI, for the tests of what an AI can do (aiEverything, aiGatorwire, …).
 *
 *   const t = await aiTeam();                       // the team's limit is "Changes and admin requests"
 *   const mel = await t.person('Mel Member', ['member']);           // connected at the highest level; { level: 'read' | 'act' | 'admin' | null }
 *   await t.look(mel, 'gatorwire_cars');            // look_up, and the data; fails if it was refused
 *   await t.does(mel, 'some_ability', { … });       // do, and the data
 *   await t.refused(/words/, mel, 'some_ability', { … });    // must be refused, in these words
 *   await t.by(mel, 'gw_home');                     // the same person on the website
 *                                                   // for one to prepare, each field is tried too: the page must show it, or refuse it
 *   await t.confirm(mel);                           // the person says yes, on the website, to what waits last
 */
import assert from 'node:assert/strict';
import { freshDb } from './supabase-stub.mjs';

const AI = 'client-ai';

/** For each ability prepared in this file: its fields, and those that got another value on the page (showsAll). */
const tried = new Map();
/** Every field an ability takes, also inside lists and objects: ["order", "items.name"]. */
const fieldsOf = ({ props = {} }, before = '') => Object.entries(props).flatMap(([k, v]) => {
  const inside = v.items?.props ? v.items : v.props ? v : null;
  return inside ? fieldsOf(inside, `${before}${k}.`) : [`${before}${k}`];
});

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
  const tool = async (uid, name, args = {}, { other, with: along } = {}) => {
    await db.query('delete from ai_log');
    const r = await as(uid, () => call('ai_run', name, JSON.stringify(args)), AI);
    if (name === 'do' && r.data?.waiting) await showsAll(uid, args.name, typeof args.fields === 'string' ? JSON.parse(args.fields) : args.fields || {}, other, along);
    return r;
  };

  /**
   * The rule for everything that is prepared (173): whatever the AI passes, the person sees on the page before the yes, in full, or it is refused.
   * So each field of a call that worked gets another value, and the page must change:
   *   a text          a mark at its end, short and as long as it may be; the page must have all of it
   *   one of a list   each other choice
   *   yes or no       the other answer
   *   number, date    one more and one less
   *   a person        somebody else
   *   anything        left out, when it isn't needed
   *   "version"       another one must be refused
   * What can't be guessed (another order, somebody who also asks) the test gives: t.does(uid, name, fields, { other: { order: 'ORD-13' } }).
   * A field further in is "items.0.line", and what has to come along goes in `with`: { other: { order: 'ORD-13' }, with: { order: { version: v13 } } }.
   * done() fails for a field that no call in the file passed, or that couldn't be tried.
   */
  async function showsAll(uid, name, fields, other = {}, along = {}) {
    const { takes } = await one('select takes from ai_abilities where name = $1', [name]);
    if (!tried.has(name)) tried.set(name, { all: fieldsOf(takes), ok: new Set() });
    const state = tried.get(name);
    const spec = (path) => { let at = takes; for (const k of path) at = typeof k === 'number' ? at?.items ?? {} : at?.props?.[k]; return at ?? {}; };
    const count = (path) => {   // a value inside a free object or a plain list counts for the field that is declared
      const words = path.filter((k) => typeof k !== 'number');
      for (let n = words.length; n; n--) if (state.all.includes(words.slice(0, n).join('.'))) { state.ok.add(words.slice(0, n).join('.')); return; }
    };
    const page = async (f) => {
      if ((await one('select ai_args_problem($1, $2) as r', [JSON.stringify(takes), JSON.stringify(f)])).r) return null;
      try { const { seen, ...shown } = (await as(uid, () => call('ai_shows_now', name, JSON.stringify(f)), AI)).page; return JSON.stringify(shown).toLowerCase(); } catch { return null; }
    };
    const asIs = await page(fields);
    assert.ok(asIs, `${name}: what waits can't be shown`);
    const hidden = [];
    const at = (path, change) => { const f = structuredClone(fields); let o = f; for (const k of path.slice(0, -1)) o = o[k]; change(o, path.at(-1)); return f; };
    const steps = (k) => k.split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : x));
    /** The page with each of these values instead: was one taken, and did the page change every time? */
    async function instead(path, values, more = {}) {
      let taken = 0;
      for (const v of values) {
        const f = at(path, (o, k) => { o[k] = v; });
        for (const [k, w] of Object.entries(more)) { const way = steps(k); let o = f; for (const x of way.slice(0, -1)) o = o[x]; o[way.at(-1)] = w; }
        const p = await page(f);
        if (p === null) continue;
        taken++;
        if (p === asIs) hidden.push(`${path.join('.')} (${JSON.stringify(v)} shows the same page)`);
      }
      if (taken) count(path);
      return taken;
    }
    async function walk(v, path) {
      const where = path.join('.');
      if (v && typeof v === 'object') { for (const k of Object.keys(v)) await walk(v[k], [...path, Array.isArray(v) ? Number(k) : k]); return; }
      if (path.at(-1) === 'version') {   // what the AI read: it isn't on the page, but it has to be the right one
        if ((await page(at(path, (o, k) => { o[k] = 'zzq'; }))) === null) count(path); else hidden.push(`${where} (any version is taken)`);
        return;
      }
      const choices = spec(path).enum;
      if (choices) {
        // when no other choice is taken here, there is only this one, and nothing to hide
        if (!(await instead(path, choices.filter((c) => c !== v && c !== '')))) count(path);
        return;
      }
      if (typeof v === 'boolean') { if (!(await instead(path, [!v]))) count(path); return; }
      if (typeof v === 'number') { if (await instead(path, [v + 1, v - 1])) return; }
      if (typeof v === 'string') {
        let taken = false;
        for (const n of [0, 100, 900, 3900]) {
          const mark = `zzq${'m'.repeat(n)}end`;
          const p = await page(at(path, (o, k) => { o[k] = `${v}${mark}`; }));
          if (p === null) continue;
          taken = true;
          if (!p.includes(mark)) { hidden.push(`${where} (a text of ${v.length + mark.length} characters)`); break; }
        }
        if (taken) return count(path);
        if (/^\d{4}-\d\d-\d\d/.test(v)) {
          const day = (n) => new Date(Date.parse(`${v.slice(0, 10)}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10) + v.slice(10);
          if (await instead(path, [day(1), day(-1)])) return;
        }
        if (/^-?\d+(\.\d+)?$/.test(v) && await instead(path, [String(Number(v) + 1), String(Number(v) - 1)])) return;
        const people = await all('select id::text, full_name, email from profiles order by full_name');
        const form = ['id', 'full_name', 'email'].find((k) => people.some((p) => p[k]?.toLowerCase() === v.trim().toLowerCase()));
        if (form && await instead(path, people.map((p) => p[form]).filter((x) => x && x.toLowerCase() !== v.trim().toLowerCase()))) return;
      }
      const without = await page(at(path, (o, k) => { if (Array.isArray(o)) o.splice(k, 1); else delete o[k]; }));
      if (without !== null && without !== asIs) count(path);
    }
    for (const k of Object.keys(fields)) await walk(fields[k], [k]);
    for (const [k, v] of Object.entries(other)) assert.ok(await instead(steps(k), [v], along[k]), `${name}: the other value for "${k}" (${JSON.stringify(v)}) is refused, so it proves nothing`);
    assert.deepEqual(hidden, [], `${name}: the page the person confirms on must show these fields in full, or aix_${name}_shows must refuse them`);
  }
  const good = async (uid, name, args, more) => { const r = await tool(uid, name, args, more); assert.equal(r.error, undefined, `${name} ${args?.name ?? ''}: ${r.error}`); return r.data; };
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
    does: (uid, name, fields = {}, more) => good(uid, 'do', { name, fields }, more),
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
    done() {
      const missing = [...tried].flatMap(([name, { all, ok }]) => all.filter((f) => !ok.has(f)).map((f) => `${name}.${f}`));
      if (missing.length) {
        console.error(`  ✗ fields the person might not see before the yes: ${missing.join(', ')}\n    Pass each in a call of t.does. If it was passed and is here, no other value could be guessed: give one, { other: { field: value } }.`);
        process.exitCode = 1;
      }
      console.log(`\n${passed} passed`);
    },
  };
}
