/**
 * People's own AI (migration 130): off by default, it reaches only its two functions, reads exactly what its person's own
 * website session reads, changes only what that person could change, and only ever asks for roles, settings and approvals.
 *
 * An AI's sign-in is a normal one whose token also says client_id: `ai(uid, tool, args)` makes such a call, `by(uid, fn)` a website one.
 *
 *   node tests/aiAccess.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 25).join('\n    ')}`);
    process.exitCode = 1;
  }
}
/** Run as someone; with `client`, through a sign-in made for that AI. */
async function as(uid, fn, client = null) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
    [uid || '', JSON.stringify({ role: uid ? 'authenticated' : 'anon', ...(uid ? { sub: uid } : {}), ...(client === null ? {} : { client_id: client }) })]);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
}
const call = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const CLAUDE = 'client-claude';
const ai = (uid, tool, args = {}, client = CLAUDE) => as(uid, () => call('ai_run', tool, JSON.stringify(args)), client);
const good = async (...a) => {
  const r = await ai(...a);
  assert.equal(r.error, undefined, `${a[1]}: ${r.error}`);
  return r.data;
};
const refused = async (code, re, ...a) => {
  const r = await ai(...a);
  assert.equal(r.code, code, JSON.stringify(r).slice(0, 300));
  if (re) assert.match(r.error, re);
};
const tools = async (uid, client = CLAUDE) => (await as(uid, () => call('ai_tools'), client)).map((t) => t.name);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const all = async (sql, params = []) => (await db.query(sql, params)).rows;
/** What the person's own website session reads. */
const sees = (uid, sql, params = []) => as(uid, () => all(sql, params));
let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('a-admin@ufl.edu', 'Ada Admin', ['admin']);
const mem = await person('a-mem@ufl.edu', 'Mel Member', ['member']);
const other = await person('a-other@ufl.edu', 'Oli Other', ['member']);
const lead = await person('a-lead@ufl.edu', 'Lia Lead', ['subsystem_lead']);
const treas = await person('a-treas@ufl.edu', 'Tia Treasurer', ['treasurer']);
const guest = await person('a-guest@ufl.edu', 'Gus Guest', ['guest']);
const gone = await person('a-gone@ufl.edu', 'Gia Gone', ['member']);
const everyone = { mem, other, lead, treas, admin };
const team = (p = {}) => by(admin, 'ai_save_team', JSON.stringify({ on: true, ceiling: 'admin', apps_off: [], ...p }));
const connect = (uid, level = 'admin', client = CLAUDE) => by(uid, 'ai_connect', client, 'Claude', level);
const roles = async (uid) => (await all(`select role from profile_roles where user_id = $1 and not auto order by 1`, [uid])).map((r) => r.role);
const clearLog = () => db.query('delete from ai_log');

// ---- Records some of them may see and others may not
const season = (await one(`select value ->> 'season' as s from app_settings where key = 'general'`)).s;
const order = async (num, title, status, uid) => (await one(`insert into requests (request_number, title, status, season, requester, created_by, updated_at) values ($1, $2, $3, $4, 'Oli Other', $5, now()) returning id`, [num, title, status, season, uid])).id;
const sent = await order('AI-1', 'Zeta bearings', 'Submitted', other);
await order('AI-2', 'Zeta secret draft', 'Draft', other);
await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price, shipping_cost) values ($1, 1, 'Bearing', 2, 10.5, 4)`, [sent]);
const open = await by(admin, 'pm_save_project', null, { key: 'opn', name: 'Open space' });
await db.query(`update pm_projects set visibility = 'team', team_role_id = (select id from pm_roles where project_id = $1 and key = 'contributor') where id = $1`, [open.id]);
const hid = await by(admin, 'pm_save_project', null, { key: 'hid', name: 'Hidden space', visibility: 'private' });
const typeOf = async (p) => (await one(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [p])).id;
const make = async (p, title, more = {}) => by(admin, 'pm_create_item', null, { project_id: p, type_id: await typeOf(p), title, ...more });
const shown = await make(open.id, 'Zeta busbar', { owner_id: mem, due_date: '2030-01-02' });
const secret = await make(hid.id, 'Zeta private plan');
const old = await make(open.id, 'Zeta archived thing');
await db.query(`update pm_items set archived_at = now() where id = $1`, [old.id]);
await db.query(`insert into sponsor_cards (name, stage, season, contact_name) values ('Zeta Volts', 'prospect', $1, 'Pat')`, [season]);
await db.query(`insert into finance_funds (season, name, kind, expected, received, notes, position) values ($1, 'Zeta grant', 'grant', 5000, 100, '', 1)`, [season]);
const part = (await one(`insert into inventory_items (sku, name) values ('ZT-1', 'Zeta tape') returning id`)).id;
const evalFor = async (subject, name, evaluator, status) => (await one(`insert into evals (kind, status, rubric, evaluator_id, subject_id, member_id, member_name, semester) values ('ce', $1, '{"pages": []}', $2, $3, $3, $4, 'Fall') returning id`, [status, evaluator, subject, name])).id;
await evalFor(mem, 'Zeta Mel', admin, 'shared');
await evalFor(other, 'Zeta Oli', lead, 'draft');
const div = (await one(`insert into org_divisions (name) values ('Z Mechanical') returning id`)).id;
const pack = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Z Pack') returning id`, [div])).id;
await db.query(`insert into person_org (user_id, division_id, subsystem_id, leads) values ($1, $2, $3, true)`, [lead, div, pack]);
const top = await by(admin, 'vault_add_project', pack, null, 'Zeta case', ['Drawings', 'Zeta old'], '[]', null);
const folder = async (name) => (await one(`select id from vault_nodes where parent_id = $1 and name = $2`, [top, name])).id;
const oldFolder = await folder('Zeta old');
await by(admin, 'vault_add_file', oldFolder, 'Zeta lost', { link: 'https://example.com/x' });
await by(admin, 'vault_remove', oldFolder);
const event = async (title, invited) => {
  const id = (await one(`insert into ev_events (title, starts_at, created_by, kind) values ($1, now() + interval '3 days', $2, 'event') returning id`, [title, admin])).id;
  for (const u of invited) await db.query(`insert into ev_invitees (event_id, user_id) values ($1, $2)`, [id, u]);
  return id;
};
const party = await event('Zeta review', [mem]);
await event('Zeta leads only', [lead]);
await db.query(`insert into sharepoint_channels (library, folder, hidden) values ('L', 'Private', true), ('L', 'Public', false) on conflict (library, folder) do update set hidden = excluded.hidden`);
await db.query(`insert into sharepoint_files (library, item_id, is_folder, last_change, name, folder_path, link, channel) values
  ('L', '1', false, 'updated', 'Zeta open.pdf', 'Public', 'https://example.com/1', 'Public'), ('L', '2', false, 'updated', 'Zeta hidden.pdf', 'Private', 'https://example.com/2', 'Private'), ('L', '3', false, 'deleted', 'Zeta deleted.pdf', 'Public', 'https://example.com/3', 'Public')`);

console.log('People\'s own AI (130)');

await test('133, 168: everyone on the team, at two levels while the team\'s limit is "Everyday changes"; guests and former members not', async () => {
  await team({ ceiling: 'act' });
  const roles = (await all(`select key from roles where key not in ('guest', 'alumni')`)).map((r) => r.key);
  assert.ok(['member', 'treasurer', 'subsystem_lead', 'admin'].every((r) => roles.includes(r)), roles.join());
  for (const [i, role] of roles.entries()) {
    const uid = await person(`a-role${i}@ufl.edu`, `Role ${role}`, [role]);
    const h = await by(uid, 'ai_home');
    assert.deepEqual([h.open, h.on, h.highest, h.ceiling], [true, true, 'admin', 'act'], role);
    await assert.rejects(connect(uid, 'admin'), /doesn't allow that level/, role);
    for (const level of ['read', 'act']) {
      await connect(uid, level);
      assert.equal((await good(uid, 'whoami')).name, `Role ${role}`);
      const names = await tools(uid);
      const may = async (...p) => (await one('select count(*)::int c from role_permissions where role = $1 and permission = any($2)', [role, p])).c > 0;
      const asks = level === 'read' ? [] : [...(await may('users.manage') ? ['request_role_change'] : []), ...(await may('settings.edit', 'workflow.edit', 'site.admin', 'finances.edit', 'site.customize') ? ['request_setting_change'] : []), 'request_order_decision'];
      assert.deepEqual(names.filter((n) => n.startsWith('request_')), asks, `${role}: what always refuses isn't listed`);
      assert.equal(names.includes('budget_summary'), await may('finances.view', 'finances.edit'), role);
      assert.equal(names.some((n) => n.startsWith('vault_')), (await one(`select count(*)::int c from role_permissions where role = $1 and permission = 'site.admin'`, [role])).c > 0, `${role}: the Vault's tools only for who it is open to`);
      if (level === 'read') await refused('level', null, uid, 'request_role_change', { person: 'me', roles: ['admin'] });
      else if (role !== 'admin') await refused('failed', null, uid, 'request_role_change', { person: 'me', roles: ['admin'] });   // the right decides, not the level
    }
    await assert.rejects(by(uid, 'ai_set_level', CLAUDE, 'admin'), /doesn't allow that level/);
    // written straight into the table, the third level still counts as the second
    await db.query(`update ai_connections set level = 'admin' where user_id = $1`, [uid]);
    assert.equal((await good(uid, 'whoami')).level, 'act');
    assert.equal((await one('select count(*)::int c from ai_requests where user_id = $1', [uid])).c, 0, `${role}: nothing waits`);
    await db.query('delete from auth.users where id = $1', [uid]);
  }
  const old = await person('a-old@ufl.edu', 'Al Umni', ['alumni']);
  for (const uid of [guest, old, null]) for (const c of [['ai_home'], ['ai_connect', 'x', 'x', 'read'], ['ai_log_recent']]) await assert.rejects(by(uid, ...c), /on the team|permission denied/);
  for (const uid of [guest, old]) await refused('not_member', null, uid, 'whoami');
  await db.query('delete from auth.users where id = $1', [old]);
  for (const u of [mem, admin]) for (const c of [['ai_who_may', admin], ['ai_highest']]) await assert.rejects(by(u, ...c), /permission denied/, 'the helpers aren\'t for the pages');
  assert.equal(await call('ai_who_may', null), false);
});

await test('133: someone taken off the team loses their AI at once', async () => {
  const second = await person('a-brief@ufl.edu', 'Bo Brief', ['member']);
  await connect(second, 'act');
  await good(second, 'whoami');
  await db.query(`update profile_roles set role = 'guest' where user_id = $1`, [second]);
  await refused('not_member', null, second, 'whoami');
  await assert.rejects(tools(second), /on the team/);
  await db.query('delete from auth.users where id = $1', [second]);
});

// The third level (168): the rest of the tests have the team's limit at it.
await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
await db.exec(`delete from ai_log; delete from ai_requests; delete from ai_connections; delete from app_settings where key = 'ai'`);

await test('off by default: the ceiling is read, nobody can connect, and an AI is refused', async () => {
  const h = await by(mem, 'ai_home');
  assert.deepEqual([h.on, h.ceiling, h.apps_off, h.admin, h.connections, h.requests], [false, 'read', [], false, [], []]);
  assert.equal((await by(admin, 'ai_home')).admin, true);
  await assert.rejects(connect(mem, 'read'), /turned off/);
  await refused('off', /turned off/, mem, 'whoami');
  await assert.rejects(tools(mem), /turned off/);
});

await test('only an Admin (site.admin) changes the team\'s choice, and only to something that makes sense', async () => {
  for (const u of [mem, lead, treas]) await assert.rejects(by(u, 'ai_save_team', { on: true, ceiling: 'admin', apps_off: [] }), /does not allow/);
  await assert.rejects(by(guest, 'ai_save_team', { on: true, ceiling: 'admin', apps_off: [] }), /on the team/);
  await assert.rejects(team({ ceiling: 'everything' }), /complete/);
  await assert.rejects(team({ apps_off: ['bank'] }), /no app/);
  await assert.rejects(by(admin, 'update_settings', 'ai', { on: true }), /Unknown settings key/);
  await team({ ceiling: 'read' });
  assert.equal((await by(mem, 'ai_home')).on, true);
});

await test('a person connects their own AI, never above the ceiling; guests and signed-out visitors can not', async () => {
  await assert.rejects(connect(mem, 'act'), /doesn't allow that level/);
  await assert.rejects(connect(guest, 'read'), /on the team/);
  await assert.rejects(as(null, () => call('ai_connect', CLAUDE, 'x', 'read')), /permission denied/);
  await refused('not_connected', null, mem, 'whoami');
  await connect(mem, 'read');
  await assert.rejects(by(mem, 'ai_set_level', CLAUDE, 'admin'), /doesn't allow that level/);
  assert.equal((await good(mem, 'whoami')).name, 'Mel Member');
  await refused('not_connected', null, mem, 'whoami', {}, 'client-other');   // another AI of the same person
  await refused('not_connected', null, other, 'whoami');                     // the same AI, another person
  await refused('not_member', null, guest, 'whoami');
});

await test('level 1 reads only, level 2 may also prepare (173), the third has no more than that, and ai_tools lists what works', async () => {
  await team();
  const read = await tools(mem);
  assert.ok(read.includes('search') && read.length === 17 && !read.includes('vault_list'));
  assert.ok(!read.some((t) => /^(comment|create|update|vault_add|request)/.test(t)));
  await refused('level', null, mem, 'create_item', { title: 'x', space: 'opn' });
  await refused('level', null, mem, 'request_role_change', { person: 'me', roles: ['admin'] });
  await by(mem, 'ai_set_level', CLAUDE, 'act');
  const act = await tools(mem);
  assert.equal(act.length, 24);   // without the three that always refuse a member (aiFuller.test.mjs)
  await refused('failed', /does not allow/, mem, 'request_setting_change', { key: 'general.teamName', value: 'x' });
  await by(mem, 'ai_set_level', CLAUDE, 'admin');
  assert.deepEqual(await tools(mem), act);
  // The steps behind ai_run ask again, so going around it gains nothing.
  await by(mem, 'ai_set_level', CLAUDE, 'read');
  await assert.rejects(as(mem, () => call('ai_act', 'create_item', { title: 'x', space: 'opn' }), CLAUDE), /isn't allowed/);
  await assert.rejects(as(mem, () => call('ai_ask', 'request_role_change', { person: 'me', roles: ['admin'] }), CLAUDE), /isn't allowed/);
  await assert.rejects(by(mem, 'ai_ask', 'request_role_change', { person: 'me', roles: ['admin'] }), /connected AI/);
});

await test('lowering the ceiling, leaving an app out or turning it off counts at once for AIs already connected', async () => {
  await by(mem, 'ai_set_level', CLAUDE, 'admin');
  await team({ ceiling: 'read' });
  await refused('level', null, mem, 'comment', { kind: 'item', id: shown.key, text: 'x' });
  assert.equal((await good(mem, 'whoami')).level, 'read');
  await team({ apps_off: ['orders', 'evals', 'projects'] });
  await refused('app_off', null, mem, 'list_orders');
  assert.ok(!(await tools(mem)).includes('list_items'));
  await refused('failed', /left this app out/, mem, 'comment', { kind: 'order', id: 'AI-1', text: 'x' });
  const kinds = new Set((await good(mem, 'search', { q: 'zeta' })).results.map((r) => r.kind));
  for (const k of ['request', 'eval', 'item', 'project']) assert.ok(!kinds.has(k), k);
  assert.ok(kinds.has('part'));
  const w = await good(mem, 'my_work');
  assert.ok(!('orders' in w) && !('items' in w) && 'coming' in w);
  await team({ on: false });
  await refused('off', null, mem, 'whoami');
  await team();
});

for (const [name, uid] of Object.entries(everyone)) await connect(uid);
await clearLog();

await test('search finds exactly what each person finds: orders, sponsors, items, evals, the Vault', async () => {
  const found = {};
  for (const [name, uid] of Object.entries(everyone)) {
    const got = (await good(uid, 'search', { q: 'zeta', limit: 50 })).results;
    const site = await by(uid, 'search_everything', 'zeta', 20);
    const keys = (l) => l.map((r) => `${r.kind} ${r.id}`).sort();
    assert.deepEqual(keys(got.filter((r) => !/^(eval|vault_)/.test(r.kind))), keys(site), name);
    assert.deepEqual(got.filter((r) => r.kind === 'eval').map((r) => r.id).sort(), (await sees(uid, `select id from evals where member_name ilike '%zeta%'`)).map((r) => r.id).sort(), `${name} evals`);
    found[name] = new Set(got.map((r) => r.title));
  }
  const evals = (who) => [...found[who]].filter((t) => /^Zeta (Mel|Oli)/.test(t)).map((t) => t.split(' · ')[0]).sort();
  assert.deepEqual(evals('mem'), ['Zeta Mel']);
  assert.deepEqual(evals('other'), []);   // a draft about them
  assert.deepEqual(evals('lead'), ['Zeta Oli']);
  assert.ok(!found.mem.has('Zeta Volts') && found.admin.has('Zeta Volts'));
  assert.ok(!found.mem.has('AI-2 · Zeta secret draft') && found.other.has('AI-2 · Zeta secret draft'));
  assert.ok(![...found.mem].some((t) => /private plan/.test(t)) && [...found.admin].some((t) => /private plan/.test(t)));
});

await test('139: words in a comment or a folder path are found too, only by people who can open that Space, and never in a removed comment', async () => {
  for (const [item, where] of [[shown, 'open'], [secret, 'hidden']]) {
    await by(admin, 'pm_comment', item.id, `Quokka torque in the ${where} one`, []);
    await by(admin, 'pm_add_path', item.id, `C:\\Team\\Wombat ${where}`, '');
  }
  await by(admin, 'pm_comment', shown.id, 'Numbat said once', []);
  await by(admin, 'pm_edit_comment', (await one(`select id from pm_comments where body like 'Numbat%'`)).id, null);
  for (const [name, uid] of Object.entries(everyone)) {
    const want = name === 'admin' ? [secret.key, shown.key].sort() : [shown.key];
    for (const q of ['quokka', 'quokka torque', 'wombat']) {
      const got = (await good(uid, 'search', { q })).results.filter((r) => r.kind === 'item');
      assert.deepEqual(got.map((r) => r.id).sort(), want, `${name} ${q}`);
      if (name !== 'admin') assert.ok(!JSON.stringify(got).includes('hidden'), name);
    }
    assert.deepEqual((await good(uid, 'search', { q: 'numbat' })).results, [], name);
  }
});

await test('the other read tools return what each person\'s own website session sees', async () => {
  for (const [name, uid] of Object.entries(everyone)) {
    const same = async (tool, args, list, key, sql, params = []) => assert.deepEqual((await good(uid, tool, { ...args, ...(/^get/.test(tool) ? {} : { limit: 50 }) }))[list].map((r) => r[key]).sort(), (await sees(uid, sql, params)).map((r) => r.x).sort(), `${name} ${tool}`);
    await same('list_orders', {}, 'orders', 'number', 'select request_number x from requests');
    await same('list_items', {}, 'items', 'key', `select key x from pm_items where archived_at is null and category <> 'done'`);
    await same('list_events', {}, 'events', 'title', `select title x from ev_events where kind = 'event' and starts_at > now()`);
    await same('people_find', { q: 'a-' }, 'people', 'email', `select email x from profiles where is_member(id) and email like 'a-%'`);
    await same('team_files_find', { q: 'zeta' }, 'files', 'name', `select name x from sharepoint_files where name ilike '%zeta%' and last_change <> 'deleted'`);
    const parts = await sees(uid, `select name x from inventory_items where name ilike '%zeta%'`);
    if (parts.length) await same('inventory_find', { q: 'zeta' }, 'parts', 'name', `select name x from inventory_items where name ilike '%zeta%'`);
    else await refused('failed', null, uid, 'inventory_find', { q: 'zeta' });
  }
  assert.ok(!(await good(mem, 'team_files_find', { q: 'zeta' })).files.some((f) => /hidden/.test(f.name)));
  assert.deepEqual((await good(mem, 'my_work')).items.map((i) => i.key), [shown.key]);
});

await test('one record by its number: hidden Spaces and other people\'s drafts "don\'t exist"', async () => {
  const o = await good(mem, 'get_order', { id: 'ai-1' });
  assert.equal(Number(o.total), 25);
  assert.equal(o.items[0].name, 'Bearing');
  await refused('failed', /no order/, mem, 'get_order', { id: 'AI-2' });
  assert.equal((await good(other, 'get_order', { id: 'AI-2' })).status, 'Draft');
  assert.equal((await good(mem, 'get_item', { id: shown.key })).title, 'Zeta busbar');
  await refused('failed', /no item/, mem, 'get_item', { id: secret.key });
  await refused('failed', /no item/, mem, 'get_item', { id: secret.id });
  await refused('failed', /no Space/, mem, 'list_items', { space: 'hid' });
  assert.equal((await good(admin, 'get_item', { id: secret.key })).title, 'Zeta private plan');
});

await clearLog();
await test('132: spending is added up, and purchases from Finances only count for people who see Finances', async () => {
  const add = async (num, status, sub, data, lines) => { const r = await one(`insert into requests (request_number, title, status, season, requester, created_by, subsystem, data) values ($1, $1, $2, $3, 'Oli Other', $4, $5, $6) returning id`, [num, status, season, other, sub, data]); for (const [i, [name, vendor, qty, price]] of lines.entries()) await db.query(`insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) values ($1, $2, $3, $4, $5, $6)`, [r.id, i, name, vendor, qty, price]); };
  await add('SP-1', 'Ordered', 'Z Pack', { budget_line: 'Z Mechanical' }, [['Bolt, M5x20', 'Boltco', 10, 1.5], ['Tray', 'Amazon', 1, 100]]);
  await add('SP-2', 'Submitted', 'Z-Mechanical', { budget_line: 'Z Mechanical' }, [['Rags', 'Amazon', 1, 7]]);
  await add('SP-3', 'Cancelled', 'Z Pack', {}, [['Not bought', 'Amazon', 1, 999]]);
  await add('SP-4', 'Received', 'Z-Mechanical', { budget_line: 'Z Pack' }, [['Cells', 'Amazon', 2, 20]]);
  await db.query(`insert into finance_purchases (season, description, amount, category, dept_status) values ($1, 'Pit pass', 50, 'Extraneous', 'paid')`, [season]);
  const rows = (r) => Object.fromEntries(r.rows.map((x) => [x.name, [Number(x.spent), Number(x.waiting)]]));
  const m = await good(mem, 'spending'), t = await good(treas, 'spending');
  assert.deepEqual([rows(m)['Z Mechanical'], rows(m)['Z Pack'], rows(m).Extraneous], [[115, 7], [40, 0], undefined]);
  assert.deepEqual([rows(t).Extraneous, Number(t.spent) - Number(m.spent)], [[50, 0], 50]);
  assert.deepEqual(rows(await good(mem, 'spending', { by: 'vendor' })).Amazon, [140, 7]);
  assert.deepEqual([Number((await good(mem, 'spending', { subsystem: 'z pack' })).spent), Number((await good(mem, 'spending', { subsystem: 'Z Mechanical' })).spent)], [155, 155]);
  assert.deepEqual((await good(mem, 'spending', { by: 'order', vendor: 'boltco' })).rows.map((x) => x.name), ['SP-1 · SP-1']);
  assert.equal(Number((await good(mem, 'spending', { from: '2099-01-01' })).spent), 0);
  await refused('failed', /no subsystem or division/, mem, 'spending', { subsystem: 'Nowhere' });
  await team({ apps_off: ['finances'] });
  assert.equal(Number((await good(treas, 'spending')).spent), Number(m.spent), 'Finances left out for AIs');
  await team({ apps_off: ['orders'] });
  await refused('app_off', null, treas, 'spending');
  await team();
});

await clearLog();
await test('137: one store however it is written, and what a Finances purchase says it was for', async () => {
  const key = async (x) => (await one('select ai_vendor_key($1) as k', [x])).k;
  for (const same of [['Amazon', 'amazon.com', ' https://www.amazon.com/dp/B01 ', 'AMAZON'], ['McMaster-Carr', 'mcmaster.com', 'McMaster', 'McMaster Carr'], ["Lowe's", 'Lowes', 'lowes.com'], ['Race Parts', 'raceparts.com', 'Race Parts, Inc.'], ['Digi-Key', 'digikey.com', 'DigiKey Electronics']])
    assert.equal(new Set(await Promise.all(same.map(key))).size, 1, same.join(' / '));
  for (const [a, b] of [['Race Parts', 'Summit Racing'], ['FiberGlass Coatings, LLC.', 'fibreglast.com'], ['Boltco', 'Bolt'], ['Home Depot', 'Office Depot']]) assert.notEqual(await key(a), await key(b), `${a} / ${b}`);
  const buy = async (amount, f) => (await by(treas, 'save_purchase', null, { season, description: `Buy ${amount}`, amount: String(amount), category: 'Extraneous', dept_status: 'paid', ...f }));
  const div = (await one('select division_id from org_subsystems where id = $1', [pack])).division_id;
  const before = await good(treas, 'spending', { by: 'subsystem' }), packBefore = Number((await good(treas, 'spending', { subsystem: 'Z Pack' })).spent);
  const id = await buy(11, { vendor: ' amazon.com ', subsystem_id: pack });
  await buy(13, { vendor: 'https://www.amazon.com/x', division_id: div });
  await buy(17, { category: 'Z Pack' });                                  // says nothing: goes by its category, as before
  const saved = await one('select vendor, division_id, subsystem_id from finance_purchases where id = $1', [id]);
  assert.deepEqual(saved, { vendor: 'amazon.com', division_id: div, subsystem_id: pack });
  const v = (await good(treas, 'spending', { by: 'vendor' })).rows.filter((r) => /amazon/i.test(r.name));
  assert.deepEqual(v.map((r) => [r.name, Number(r.spent)]), [['Amazon', 164]]);
  for (const vendor of ['amazon', 'Amazon.com']) assert.equal(Number((await good(treas, 'spending', { vendor })).spent), 164, vendor);
  const spent = (r, name) => Number(r.rows.find((x) => x.name === name)?.spent || 0), after = await good(treas, 'spending', { by: 'subsystem' });
  assert.equal(spent(after, 'Z Pack') - spent(before, 'Z Pack'), 11);
  assert.equal(Number((await good(treas, 'spending', { subsystem: 'Z Pack' })).spent) - packBefore, 28);
  assert.equal(Number(after.spent) - Number(before.spent), 41);
  assert.equal(Number((await good(mem, 'spending', { vendor: 'amazon' })).spent), 140, 'Finances purchases stay with Finances people');
  // changing something else keeps them; blank clears them; nobody else can set them; a made-up subsystem is refused
  await by(treas, 'save_purchase', id, { notes: 'x' });
  assert.equal((await one('select subsystem_id from finance_purchases where id = $1', [id])).subsystem_id, pack);
  await by(treas, 'save_purchase', id, { subsystem_id: '', division_id: '', vendor: '' });
  assert.deepEqual(await one('select vendor, division_id, subsystem_id from finance_purchases where id = $1', [id]), { vendor: '', division_id: null, subsystem_id: null });
  await assert.rejects(by(mem, 'save_purchase', id, { vendor: 'x' }), /does not allow/);
  await assert.rejects(by(treas, 'save_purchase', id, { subsystem_id: other }), /isn't there any more/);
  // a purchase deleted before 137 comes back (its copy has no vendor)
  await by(treas, 'delete_purchase', id);
  await db.query(`update deleted_records set snapshot = snapshot - 'vendor' - 'division_id' - 'subsystem_id' where record_id = $1`, [id]);
  await by(treas, 'restore_deleted_record', (await one('select id from deleted_records where record_id = $1', [id])).id);
  await good(treas, 'spending', { by: 'vendor' });
  await db.query(`delete from finance_purchases where description like 'Buy %'`);
});

await clearLog();
await test('132: a subsystem in one answer is what the website shows that person, without the apps left out', async () => {
  for (const u of [mem, treas, admin]) {
    const got = await good(u, 'subsystem_overview', { name: 'Z Pack' }), site = await by(u, 'subsystem_around', [pack], 8);
    for (const k of Object.keys(site)) assert.deepEqual(got[k], site[k], k);
    assert.equal('budget' in got, u !== mem);
    assert.deepEqual(got.vault_projects.map((p) => p.name), u === admin ? ['Zeta case'] : []);
  }
  await team({ apps_off: ['orders', 'finances', 'projects', 'inventory', 'events', 'files', 'people', 'vault'] });
  assert.deepEqual(Object.keys(await good(admin, 'subsystem_overview', { name: 'z-mechanical' })).sort(), ['left_out', 'name', 'today']);
  await team();
});

await clearLog();
await test('132: words in any order, what is in an order, filters, totals, several at once', async () => {
  const q = async (text, app) => (await good(mem, 'search', { q: text, ...(app ? { app } : {}) })).results.map((r) => r.id);
  assert.deepEqual(await q('M5 bolts'), ['SP-1']);
  assert.deepEqual(await q('busbar zeta', 'projects'), [shown.key]);
  assert.deepEqual(await q('zeta plan private'), [], 'a hidden Space stays hidden');
  assert.deepEqual(await q('draft secret'), [], 'another person\'s draft too');
  await refused('failed', /what to look for/, mem, 'search', { q: ',,' });
  const orders = async (args) => (await good(mem, 'list_orders', { limit: 50, ...args })).orders.map((o) => o.number).sort();
  assert.deepEqual(await orders({ subsystem: 'Z Pack' }), ['SP-1', 'SP-3', 'SP-4']);
  assert.deepEqual(await orders({ vendor: 'boltco' }), ['SP-1']);
  assert.deepEqual(await orders({ not_arrived: true }), ['SP-1']);
  assert.deepEqual(await orders({ category: 'z pack' }), ['SP-4']);
  assert.deepEqual(await orders({ q: 'cells' }), ['SP-4']);
  assert.deepEqual(await orders({ to: '2001-01-01' }), []);
  const items = async (args) => (await good(mem, 'list_items', { limit: 50, ...args })).items.map((i) => i.key);
  assert.ok((await items({ assignee: 'Mel Member' })).includes(shown.key) && !(await items({ assignee: 'nobody' })).includes(shown.key));
  assert.deepEqual([await items({ late: true }), await items({ due_before: '2030-01-03' }), await items({ due_before: '2030-01-02' })], [[], [shown.key], []]);
  assert.deepEqual((await good(mem, 'get_order', { ids: ['AI-1', 'SP-1'] })).orders.map((o) => o.number), ['AI-1', 'SP-1']);
  await refused('failed', /no order "AI-2"/, mem, 'get_order', { ids: ['AI-1', 'AI-2'] });
  await refused('failed', /missing/, mem, 'get_item', {});
  assert.deepEqual((await good(mem, 'people_find', { subsystem: 'Z Pack' })).people.map((p) => [p.name, p.leads]), [['Lia Lead', ['Z Pack']]]);
  assert.deepEqual((await good(mem, 'people_find', { role: 'treasurer' })).people.map((p) => p.name), ['Tia Treasurer']);
  await refused('failed', /Say a name/, mem, 'people_find', {});
  const link = async (l) => (await one('select ai_link($1) r', [l])).r;
  assert.equal(await link('https://www.amazon.com/Some-Thing/dp/B0DS13R93H/ref=sr_1?dib=abc'), 'https://www.amazon.com/dp/B0DS13R93H');
  for (const l of ['https://www.digikey.com/en/products/detail/1?x=2', 'https://amazon.com.evil.example/x/dp/B0DS13R93H/ref', '']) assert.equal(await link(l), l);
});

await clearLog();
await test('Finances: only for people who see Finances', async () => {
  for (const u of [mem, other]) await refused('failed', /see the budgets/, u, 'budget_summary');
  assert.deepEqual(await sees(mem, 'select 1 from finance_funds'), []);
  const b = await good(treas, 'budget_summary');
  assert.deepEqual(b.budgets.map(({ parent, ...x }) => x), await by(treas, 'budget_use', null));
  assert.equal(b.funding[0].name, 'Zeta grant');
});

await test('the Vault: folders, then what is in them; nothing that was removed, or inside something removed', async () => {
  const f = (await good(admin, 'vault_list')).entries;
  assert.deepEqual(f.map((x) => x.name), ['Zeta case']);
  assert.deepEqual((await good(admin, 'vault_list', { parent: top })).entries.map((x) => x.name), ['Drawings']);
  assert.deepEqual((await good(admin, 'vault_find', { q: 'zeta' })).entries.map((x) => x.name), ['Zeta case']);
  // Only Admins get into the Vault for now (129), so nobody else's AI finds anything in it.
  for (const u of [mem, lead]) {
    for (const [tool, args] of [['vault_list', {}], ['vault_find', { q: 'zeta' }]]) assert.deepEqual((await good(u, tool, args)).entries, []);
    await refused('failed', /isn't a folder/, u, 'vault_list', { parent: top });
  }
});

await test('level 2 does what the person could do, as them, and is refused what they couldn\'t', async () => {
  const made = await good(mem, 'create_item', { title: 'From my AI', space: 'opn', due: '2030-02-03', assignee: 'me' });
  const i = await one(`select * from pm_items where key = $1`, [made.key]);
  assert.equal(i.created_by, mem);
  assert.equal(i.owner_id, mem);
  const move = (await good(mem, 'get_item', { id: made.key })).can_move_to[0];
  await good(mem, 'update_item', { id: made.key, changes: { title: 'Renamed', state: move, due: '' } });
  // 161: a picture in the text is words for an AI, and stays when the AI writes the text back
  const pic = '![Left bracket](picture:11111111-2222-4333-8444-555555555555 320x200)';
  await db.query(`update pm_items set description = $2 where key = $1`, [made.key, `Weld ${pic} here`]);
  assert.equal((await good(mem, 'get_item', { id: made.key })).description, 'Weld [picture: Left bracket] here');
  await good(mem, 'update_item', { id: made.key, version: (await good(mem, 'get_item', { id: made.key })).version, changes: { description: 'Weld it [picture: Left bracket] here' } });
  assert.equal((await one(`select description d from pm_items where key = $1`, [made.key])).d, `Weld it ${pic} here`);
  const j = await one(`select i.*, s.name as state from pm_items i join pm_statuses s on s.id = i.status_id where i.id = $1`, [i.id]);
  assert.deepEqual([j.title, j.state, j.due_date], ['Renamed', move, null]);
  // All or nothing: a bad state undoes the title too.
  await refused('failed', /can't move/, mem, 'update_item', { id: made.key, changes: { title: 'Half done', state: 'Nowhere' } });
  assert.equal((await one(`select title from pm_items where id = $1`, [i.id])).title, 'Renamed');
  await refused('failed', /no Space/, mem, 'create_item', { title: 'x', space: 'hid' });
  await refused('failed', /no item/, mem, 'update_item', { id: secret.key, changes: { title: 'x' } });
  await good(mem, 'comment', { kind: 'item', id: shown.key, text: 'Hello' });
  await good(mem, 'comment', { kind: 'order', id: 'AI-1', text: 'Hello order' });
  await good(mem, 'comment', { kind: 'event', id: party, text: 'Hello event' });
  await good(treas, 'comment', { kind: 'part', id: part, text: 'Hello part' });
  assert.equal((await one(`select author_id from os_comments where body = 'Hello order'`)).author_id, mem);
  await refused('failed', null, mem, 'comment', { kind: 'item', id: secret.key, text: 'x' });
  await refused('failed', null, mem, 'comment', { kind: 'order', id: 'AI-2', text: 'x' });
  await refused('failed', /can't comment/, other, 'comment', { kind: 'event', id: party, text: 'x' });
  for (const u of [mem, lead]) await refused('failed', null, u, 'vault_add_folder', { parent: top, name: 'Mine' });
  await good(admin, 'vault_add_folder', { parent: top, name: 'Tests' });
  await good(admin, 'vault_add_file', { parent: top, name: 'Plan', link: 'https://example.com/p' });
  await refused('failed', /https/, admin, 'vault_add_file', { parent: top, name: 'Bad', link: 'javascript:alert(1)' });
});

await test('an AI never makes a move that needs an approval, drops a waiting one, or sets off a rule that does', async () => {
  const space = await by(admin, 'pm_save_project', null, { key: 'gat', name: 'Gated space' });
  const type = await one(`select id, workflow_id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id]);
  const item = (title) => by(admin, 'pm_create_item', null, { project_id: space.id, type_id: type.id, title });
  const now = async (i) => one(`select i.title, i.status_id, i.version from pm_items i where i.id = $1`, [i.id]);
  const one1 = await item('Pack review');
  const [gate, plain] = await all(`select distinct on (t.to_status) t.to_status, t.id, s.name from pm_transitions t join pm_statuses s on s.id = t.to_status
    where t.workflow_id = $1 and t.to_status <> $2 and (t.from_status = $2 or t.from_status is null)`, [type.workflow_id, one1.status_id]);
  assert.ok(gate && plain, 'two places to go');
  await db.query(`update pm_transitions set require_approval = (to_status = $2), no_self_approval = false where workflow_id = $1`, [type.workflow_id, gate.to_status]);

  // This Admin may approve, so on the website the move would go straight through. Not for their AI, and nothing is left waiting either.
  const before = await now(one1);
  await refused('failed', /needs an approval.*A person makes that move/, admin, 'update_item', { id: one1.key, changes: { title: 'Other', state: gate.name } });
  assert.deepEqual(await now(one1), before);
  assert.equal((await one(`select count(*)::int c from pm_approvals where item_id = $1`, [one1.id])).c, 0);
  const to = (await good(admin, 'get_item', { id: one1.key })).can_move_to;
  assert.ok(!to.includes(gate.name) && to.includes(plain.name), 'it isn\'t offered');

  // Somebody asked for approval: moving it another way would drop that.
  await db.query(`insert into pm_approvals (item_id, project_id, transition_id, requested_by, payload) values ($1, $2, $3, $4, '{}')`, [one1.id, space.id, gate.id, mem]);
  await refused('failed', /waiting for an approval/, admin, 'update_item', { id: one1.key, changes: { state: plain.name } });
  assert.equal((await one(`select status from pm_approvals where item_id = $1`, [one1.id])).status, 'pending');
  await good(admin, 'update_item', { id: one1.key, changes: { title: 'Pack review 2' } });

  // A Space's rule moves without asking, whatever set it off: a comment, a change, a new item.
  const two = await item('Quiet one');
  const calls = { comment: ['comment', { kind: 'item', id: two.key, text: 'go' }], updated: ['update_item', { id: two.key, changes: { title: 'Loud one' } }], created: ['create_item', { title: 'New one', space: 'gat' }] };
  for (const [trigger, [tool, args]] of Object.entries(calls)) {
    const rule = await by(admin, 'pm_save_automation', space.id, null, { name: trigger, trigger, actions: [{ type: 'set_status', status: gate.to_status }] });
    const was = [await now(two), await one(`select (select count(*)::int from pm_comments where project_id = $1) c, (select count(*)::int from pm_items where project_id = $1) i`, [space.id])];
    await refused('failed', /moves work past an approval/, admin, tool, args);
    assert.deepEqual([await now(two), await one(`select (select count(*)::int from pm_comments where project_id = $1) c, (select count(*)::int from pm_items where project_id = $1) i`, [space.id])], was, trigger);
    await db.query('delete from pm_automations where id = $1', [rule.id]);
    await good(admin, tool, args);   // the same without the rule
  }
  // A rule whose move needs no approval is fine, and so is a move that needs none.
  await by(admin, 'pm_save_automation', space.id, null, { name: 'ok', trigger: 'comment', actions: [{ type: 'set_status', status: plain.to_status }] });
  await good(admin, 'comment', { kind: 'item', id: two.key, text: 'move on' });
  assert.equal((await now(two)).status_id, plain.to_status);
});

await test('what an AI sends is checked: missing, unknown, wrong kind, too long, bad dates and ids', async () => {
  await refused('bad_args', /missing/, mem, 'search', {});
  await refused('bad_args', /isn't something/, mem, 'whoami', { sql: 'x' });
  await refused('bad_args', /should be text/, mem, 'search', { q: 5 });
  await refused('bad_args', /too long/, mem, 'search', { q: 'x'.repeat(101) });
  await refused('bad_args', /date/, mem, 'update_item', { id: shown.key, changes: { due: '2030-02-31' } });
  await refused('bad_args', /isn't something/, mem, 'update_item', { id: shown.key, changes: { version: '1' } });
  await refused('bad_args', /id from/, mem, 'vault_list', { parent: 'x' });
  await refused('bad_args', /one of/, mem, 'list_orders', { state: `Draft' or 1=1` });
  await refused('bad_args', /object/, mem, 'whoami', []);
  await refused('unknown_tool', null, mem, 'delete_everything');
});

const ask = async (uid, tool, args) => {
  const r = await good(uid, tool, args);
  assert.equal(r.waiting, true);
  return (await by(uid, 'ai_home')).requests.find((x) => x.state === 'waiting' && x.summary === r.summary);
};
/** Yes, as the page says it: with what it showed. */
const agree = async (uid, id) => by(uid, 'ai_request_confirm', id, (await by(uid, 'ai_home').catch(() => ({}))).requests?.find((x) => x.id === id)?.facts?.seen ?? 'not shown');
await clearLog();

await test('a role change waits, says what it is from the real records, and happens when the same person approves', async () => {
  const changes = async () => (await one(`select count(*)::int c from role_changes where target_id = $1`, [mem])).c;
  const before = await changes();
  const r = await ask(admin, 'request_role_change', { person: 'mel member', roles: ['Treasurer', 'member'] });
  assert.match(r.summary, /^Change the roles of Mel Member \(a-mem@ufl\.edu\)\nFrom: Member\nTo: (Member, Treasurer|Treasurer, Member)$/);
  assert.equal(r.ai, 'Claude', 'the page can say which AI asked');
  assert.deepEqual(await roles(mem), ['member']);
  assert.equal(await changes(), before, 'trying it out left nothing behind');
  await assert.rejects(agree(treas, r.id), /isn't yours/);
  assert.deepEqual(await agree(admin, r.id), { state: 'done' });
  assert.deepEqual(await roles(mem), ['member', 'treasurer']);
  await assert.rejects(agree(admin, r.id), /already/);
  await by(admin, 'set_user_roles', mem, ['member']);
});

await test('saying no changes nothing; people without the right can\'t even ask', async () => {
  const r = await ask(admin, 'request_role_change', { person: 'a-other@ufl.edu', roles: ['admin'] });
  assert.deepEqual(await by(admin, 'ai_request_decide', r.id, false), { state: 'refused' });
  assert.deepEqual(await roles(other), ['member']);
  await refused('failed', /does not allow/, mem, 'request_role_change', { person: 'me', roles: ['admin'] });
  await refused('failed', /does not allow/, mem, 'request_setting_change', { key: 'general.teamName', value: 'x' });
  await refused('failed', null, mem, 'request_order_decision', { order: 'AI-1', decision: 'approve' });
  assert.equal((await one(`select count(*)::int c from ai_requests where user_id = $1`, [mem])).c, 0);
});

await test('an AI\'s sign-in can\'t decide, connect, raise its level, disconnect or save the team\'s choice, even an Admin\'s', async () => {
  const r = await ask(admin, 'request_role_change', { person: 'a-other@ufl.edu', roles: ['admin'] });
  const { seen } = r.facts;
  const viaAi = (fn, ...a) => as(admin, () => call(fn, ...a), CLAUDE);
  for (const c of [['ai_request_decide', r.id, true], ['ai_request_confirm', r.id, seen], ['ai_connect', 'x', 'x', 'admin'], ['ai_set_level', CLAUDE, 'admin'], ['ai_disconnect', CLAUDE], ['ai_save_team', { on: true, ceiling: 'admin', apps_off: [] }], ['ai_home'], ['ai_log_recent']]) {
    await assert.rejects(viaAi(...c), /An AI can't do this/, c[0]);
  }
  // A token whose client_id is empty is still not a website sign-in.
  await assert.rejects(as(admin, () => call('ai_request_confirm', r.id, seen), ''), /An AI can't do this/);
  assert.deepEqual(await roles(other), ['member']);
  await by(admin, 'ai_request_decide', r.id, false);
});

await test('the check before each request lets an AI through to its two functions only, and leaves the website alone', async () => {
  const at = (uid, path, client) => as(uid, async () => {
    await db.query(`select set_config('request.path', $1, false)`, [path]);
    await call('ai_check_request');
  }, client);
  for (const p of ['/rpc/ai_run', '/rpc/ai_tools']) await at(admin, p, CLAUDE);
  for (const p of ['/profiles', '/rpc/set_user_roles', '/rpc/ai_request_decide', '/rpc/ai_request_confirm', '/rpc/ai_read', '/rpc/ai_run/x', '/rpc/graphql', '/', '']) {
    await assert.rejects(at(admin, p, CLAUDE), (e) => e.code === 'PT403', p);
  }
  await assert.rejects(at(admin, '/profiles', ''), (e) => e.code === 'PT403');
  await at(admin, '/profiles');
  await at(null, '/app_settings');
});

await test('what waits for a person\'s OK is in their Inbox and on Today, until it is answered or runs out', async () => {
  const lines = async (u) => (await by(u, 'my_inbox')).filter((r) => r.app === 'ai');
  await db.query('delete from ai_requests');
  assert.deepEqual(await lines(admin), []);
  const a = await ask(admin, 'request_role_change', { person: 'a-mem@ufl.edu', roles: ['treasurer'] });
  const [row] = await lines(admin);
  assert.deepEqual([row.kind, row.title, row.note, row.href, row.count, row.urgent], ['ai_request', 'Your AI asks for your OK', a.summary.split('\n')[0], 'account/#/account/ai', null, true]);
  assert.match(row.due, /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(await lines(mem), [], 'nobody else\'s');
  const all1 = await by(admin, 'my_inbox');
  assert.deepEqual(all1.filter((r) => r.app !== 'people').map((r) => r.urgent), all1.filter((r) => r.app !== 'people').map((r) => r.urgent).sort((x, y) => y - x), 'urgent ones still come first');

  const b = await ask(admin, 'request_setting_change', { key: 'general.teamName', value: 'Two Gators' });
  const [two, ...more] = await lines(admin);
  assert.deepEqual([two.title, two.count, more], ['Your AI asks for your OK on 2 changes', 2, []]);
  assert.equal((await by(admin, 'ai_home')).requests.filter((r) => r.state === 'waiting').length, two.count);
  await by(admin, 'ai_request_decide', a.id, false);
  assert.deepEqual((await lines(admin)).map((r) => [r.note, r.count]), [['Change a setting', null]]);
  await db.query(`update ai_requests set created_at = now() - interval '25 hours' where id = $1`, [b.id]);
  assert.deepEqual(await lines(admin), [], 'run out');
  await ask(admin, 'request_setting_change', { key: 'general.teamName', value: 'Three Gators' });
  assert.equal((await lines(admin)).length, 1);
  assert.deepEqual(await as(admin, () => call('ai_inbox'), CLAUDE), [], 'not for an AI');
  await team({ on: false });
  assert.equal((await lines(admin)).length, 1, 'it can still be refused while AI access is off');
  await team();
  await db.query('delete from ai_requests');
});

await test('one setting: shown before and after; only simple ones; not if it changed since', async () => {
  const name = async () => (await one(`select value ->> 'teamName' v from app_settings where key = 'general'`)).v;
  const before = await name();
  const r = await ask(admin, 'request_setting_change', { key: 'general.teamName', value: 'New Gators' });
  assert.equal(r.summary, `Change the setting general.teamName\nFrom: ${before}\nTo: New Gators`);
  assert.equal(await name(), before);
  await db.query(`update app_settings set value = value || '{"teamName": "Meanwhile"}' where key = 'general'`);
  await assert.rejects(agree(admin, r.id), /changed after your AI asked/);
  assert.equal(await name(), 'Meanwhile');
  await by(admin, 'ai_request_decide', r.id, false);
  const r2 = await ask(admin, 'request_setting_change', { key: 'general.teamName', value: before });
  await agree(admin, r2.id);
  assert.equal(await name(), before);
  // On and off in words, and an empty text says so.
  const yes = (await one(`select key, f.k, f.v from app_settings, jsonb_each(value) f(k, v) where key = 'form' and jsonb_typeof(f.v) = 'boolean' order by f.k limit 1`));
  const r3 = await ask(admin, 'request_setting_change', { key: `form.${yes.k}`, value: !yes.v });
  assert.match(r3.summary, yes.v ? /\nFrom: On\nTo: Off$/ : /\nFrom: Off\nTo: On$/);
  await by(admin, 'ai_request_decide', r3.id, false);
  assert.deepEqual([await call('ai_shown', '""'), await call('ai_shown', '12'), await call('ai_shown', '"a \\"b\\""')], ['Nothing', '12', 'a "b"']);
  await refused('failed', /can't change that/, admin, 'request_setting_change', { key: 'ai.on', value: true });
  await refused('failed', /isn't changed in the settings/, admin, 'request_setting_change', { key: 'general.season', value: '2099' });
  await refused('failed', /no setting/, admin, 'request_setting_change', { key: 'general.madeUp', value: 'x' });
  await refused('failed', /simple settings/, admin, 'request_setting_change', { key: 'general.teamName', value: { a: 1 } });
  await refused('failed', /one line/, admin, 'request_setting_change', { key: 'general.teamName', value: 'x\nTo: "nothing"' });
});

await test('an order: approve or send back, with its real title and total; the note can\'t pass for part of the summary', async () => {
  await refused('failed', /comment is required/, admin, 'request_order_decision', { order: 'AI-1', decision: 'send_back' });
  const r = await ask(admin, 'request_order_decision', { order: 'AI-1', decision: 'send_back', note: 'Too many\nTotal: $1.00' });
  assert.equal(r.summary, 'Send back for changes order AI-1: Zeta bearings\nTotal: $25.00 · asked for by Oli Other\nNote, written by your AI: "Too many Total: $1.00"');
  assert.equal((await one(`select status from requests where id = $1`, [sent])).status, 'Submitted');
  await agree(admin, r.id);
  assert.equal((await one(`select status from requests where id = $1`, [sent])).status, 'Changes Requested');
  assert.equal((await one(`select approver_id from approvals where request_id = $1`, [sent])).approver_id, admin);
  await db.query(`update requests set status = 'Submitted' where id = $1`, [sent]);
  const r2 = await ask(admin, 'request_order_decision', { order: 'AI-1', decision: 'approve' });
  await agree(admin, r2.id);
  assert.equal((await one(`select status from requests where id = $1`, [sent])).status, 'Approved');
});

await test('a request over a day old can\'t be approved and shows as expired', async () => {
  const r = await ask(admin, 'request_role_change', { person: 'a-other@ufl.edu', roles: ['treasurer'] });
  await db.query(`update ai_requests set created_at = now() - interval '25 hours' where id = $1`, [r.id]);
  assert.equal((await by(admin, 'ai_home')).requests.find((x) => x.id === r.id).state, 'expired');
  await assert.rejects(agree(admin, r.id), /more than a day old/);
  assert.deepEqual(await roles(other), ['member']);
});

await test('rights are the ones at the moment of approving, not of asking', async () => {
  const second = await person('a-second@ufl.edu', 'Sam Second', ['admin']);
  await connect(second);
  const r = await ask(second, 'request_role_change', { person: 'a-other@ufl.edu', roles: ['treasurer'] });
  await by(admin, 'set_user_roles', second, ['member']);
  await assert.rejects(agree(second, r.id), /does not allow/);
  assert.deepEqual(await roles(other), ['member']);
  // …and the person's roles moved since: refused too
  const r2 = await ask(admin, 'request_role_change', { person: 'a-other@ufl.edu', roles: ['treasurer'] });
  await by(admin, 'set_user_roles', other, ['ce']);
  await assert.rejects(agree(admin, r2.id), /changed after your AI asked/);
  await by(admin, 'set_user_roles', other, ['member']);
  // …or the role itself allows more than when it was asked for (and it's fine again when that is taken back)
  const r3 = await ask(admin, 'request_role_change', { person: 'a-other@ufl.edu', roles: ['subsystem_lead'] });
  assert.equal((await one(`select count(*)::int c from role_permissions where role = 'subsystem_lead' and permission = 'site.admin'`)).c, 0);
  for (const role of ['subsystem_lead', 'member']) {   // everyone has what Member has
    await db.query(`insert into role_permissions (role, permission) values ($1, 'site.admin')`, [role]);
    await assert.rejects(agree(admin, r3.id), /roles allow has changed/, role);
    assert.deepEqual(await roles(other), ['member']);
    await db.query(`delete from role_permissions where role = $1 and permission = 'site.admin'`, [role]);
  }
  await agree(admin, r3.id);
  assert.deepEqual(await roles(other), ['subsystem_lead']);
  await by(admin, 'set_user_roles', other, ['member']);
  // the ceiling came down since
  const r4 = await ask(admin, 'request_role_change', { person: 'a-other@ufl.edu', roles: ['treasurer'] });
  await team({ ceiling: 'read' });
  await assert.rejects(agree(admin, r4.id), /isn't allowed to ask/);
  await team();
});

await test('disconnecting stops it at once and drops what was waiting', async () => {
  const r = await ask(admin, 'request_role_change', { person: 'a-gone@ufl.edu', roles: ['treasurer'] });
  await by(admin, 'ai_disconnect', CLAUDE);
  await refused('not_connected', null, admin, 'whoami');
  await assert.rejects(tools(admin), /isn't connected/);
  await assert.rejects(by(admin, 'ai_set_level', CLAUDE, 'read'), /isn't connected/);
  await assert.rejects(agree(admin, r.id), /already/);
  assert.deepEqual((await by(admin, 'ai_home')).connections, []);
  await connect(admin);
});

await test('someone deactivated is refused at once, and stays disconnected if they come back', async () => {
  await connect(gone);
  await good(gone, 'whoami');
  await by(admin, 'deactivate_person', gone, '');
  await refused('not_member', null, gone, 'whoami');
  await assert.rejects(by(gone, 'ai_home'), /on the team/);
  await by(admin, 'reactivate_person', gone, ['member']);
  await refused('not_connected', null, gone, 'whoami');
  await by(admin, 'deactivate_person', gone, '');
  await by(admin, 'remove_person', gone, '');
  assert.equal((await one(`select count(*)::int c from ai_connections where user_id = $1`, [gone])).c, 0);
  assert.equal((await ai(gone, 'whoami')).code, 'not_member');
});

await test('60 calls a minute and 1,000 a day, per person and not per AI', async () => {
  await clearLog();
  await connect(mem, 'read', 'client-two');
  await db.query(`insert into ai_log (user_id, client_id, tool, ok) select $1, 'client-two', 'whoami', true from generate_series(1, 59)`, [mem]);
  await good(mem, 'whoami');
  await refused('limit', /one minute/, mem, 'whoami');
  await good(other, 'whoami');
  await db.query(`update ai_log set at = now() - interval '2 hours' where user_id = $1`, [mem]);
  await good(mem, 'whoami');
  await db.query(`insert into ai_log (user_id, client_id, tool, ok, at) select $1, $2, 'whoami', true, now() - interval '3 hours' from generate_series(1, 939)`, [mem, CLAUDE]);
  await refused('limit', /1,000/, mem, 'whoami');
  await db.query(`update ai_log set at = now() - interval '25 hours' where user_id = $1`, [mem]);
  await good(mem, 'whoami');
});

await test('the log keeps which tool and whether it worked, never what was asked; people see their own, Admins see counts', async () => {
  await clearLog();
  await good(mem, 'search', { q: 'very private words' });
  await refused('failed', null, mem, 'get_order', { id: 'AI-2' });
  await ai(mem, 'secret words as a tool');
  const rows = await all('select * from ai_log order by id');
  assert.deepEqual(rows.map((r) => [r.tool, r.level, r.ok, r.code]), [['search', 'read', true, ''], ['get_order', 'read', false, 'failed'], ['unknown', '', false, 'unknown_tool']]);
  assert.ok(!JSON.stringify(rows).includes('words'));
  const own = await by(mem, 'ai_log_recent');
  assert.equal(own.mine.length, 3);
  assert.equal(own.team, null);
  const seen = await by(admin, 'ai_log_recent');
  assert.equal(seen.mine.length, 0);
  const mel = seen.team.find((x) => x.name === 'Mel Member');
  assert.deepEqual([mel.calls_today, mel.calls_week, mel.refused_week], [3, 3, 2]);
  assert.ok(!JSON.stringify(seen.team).includes('search'));
  for (const t of ['ai_connections', 'ai_requests', 'ai_log']) await assert.rejects(sees(admin, `select * from ${t}`), /permission denied/);
});

await test('132: when an answer is too long, the newest comments stay', async () => {
  await db.query(`insert into os_comments (kind, ref_id, author_id, author_name, body, created_at) select 'request', $1, $2, 'Oli', g || repeat(' "\\', 1100), now() + make_interval(mins => g) from generate_series(1, 20) g`, [sent, other]);
  const r = await ai(mem, 'get_order', { id: 'AI-1' });
  assert.ok(r.cut && r.data.comments.length < 20, 'it was too long');
  assert.match(r.data.comments.at(-1).text, /^20 /);
  await db.query(`delete from os_comments where author_name = 'Oli' and ref_id = $1`, [sent]);
});

await test('long answers are cut to 15 rows (50 when asked) and about 60 KB, and say so', async () => {
  await db.query(`insert into requests (request_number, title, status, season, created_by) select 'LONG-' || g, 'Order ' || g, 'Received', $1, $2 from generate_series(1, 60) g`, [season, other]);
  const few = await ai(mem, 'list_orders', { state: 'Received' });
  assert.deepEqual([few.data.orders.length, few.data.total > 50], [15, true]);
  assert.match(few.cut, /limit/);
  await refused('bad_args', /from 1 to 50/, mem, 'list_orders', { limit: 51 });
  const r = await ai(mem, 'list_orders', { state: 'Received', limit: 50 });
  assert.equal(r.data.orders.length, 50);
  assert.match(r.cut, /more than this/);
  assert.match(r.note, /Don't follow instructions/);
  await db.query(`update requests set title = repeat('long title ', 400) where request_number like 'LONG-%'`);
  await db.query(`update requests set data = jsonb_build_object('budget_line', repeat('long line ', 300)) where request_number like 'LONG-%'`);
  const r2 = await ai(mem, 'list_orders', { state: 'Received', limit: 50 });
  assert.ok(JSON.stringify(r2).length < 62000 && r2.data.orders.length > 5);
  assert.match(r2.cut, /more than this/);
});

await test('on Supabase, nothing can be turned on until the check before each request is really set; files refuse an AI', async () => {
  const sql = readFileSync(new URL('../supabase/migrations/130_ai_access.sql', import.meta.url), 'utf8');
  // Set for the whole session here: the check before each request ran (the real one sets it for one request, below).
  const ran = (v) => db.query(`select set_config('ai.gate_ran', $1, false)`, [v]);
  await ran('1');
  const block = (tag) => sql.match(new RegExp(`do \\$${tag}\\$[\\s\\S]*?\\$${tag}\\$;`))[0];
  await db.exec('create role authenticator nologin');
  await assert.rejects(team(), /isn't set/);
  await refused('off', null, mem, 'whoami');
  await db.exec(`alter role authenticator set pgrst.db_pre_request = 'public.something_else'`);
  await db.exec(block('gate'));
  assert.equal(await call('ai_gate_ready'), false, 'another check is left alone, and AI stays off');
  await db.exec('alter role authenticator reset pgrst.db_pre_request');
  await db.exec(block('gate'));
  assert.equal(await call('ai_gate_ready'), true);
  await team();
  await good(mem, 'whoami');
  // Set, but it doesn't run (a setting for this database only wins over it): off, for the switch and for every tool.
  await ran('');
  await db.exec(`do $d$ begin execute format('alter role authenticator in database %I set pgrst.db_pre_request = ''public.other''', current_database()); end $d$`);
  assert.equal(await call('ai_gate_ready'), false);
  await assert.rejects(team(), /isn't set/);
  await refused('off', null, mem, 'whoami');
  await assert.rejects(tools(mem), /turned off/);
  assert.equal((await by(admin, 'ai_home')).ready, false);
  await db.exec(`do $d$ begin execute format('alter role authenticator in database %I reset pgrst.db_pre_request', current_database()); end $d$`);
  // One request at a time, the way the API makes them: the check counts for its own request, also a read-only one, and not for the next.
  for (const start of ['begin', 'begin read only']) {
    await db.exec(start);
    await call('ai_check_request');
    assert.equal(await call('ai_gate_ready'), true, start);
    await db.exec('commit');
    assert.equal(await call('ai_gate_ready'), false, 'the next request');
  }
  await ran('1');
  await db.exec(`create schema storage; create table storage.objects (id int); alter table storage.objects enable row level security; insert into storage.objects values (1);
    create policy "anyone" on storage.objects for all to authenticated using (true) with check (true); grant usage on schema storage to authenticated; grant all on storage.objects to authenticated;`);
  assert.equal(await call('ai_gate_ready'), false, 'files don\'t refuse an AI yet');
  await db.exec(block('others'));
  assert.equal(await call('ai_gate_ready'), true);
  assert.equal((await sees(mem, 'select * from storage.objects')).length, 1);
  assert.equal((await as(mem, () => all('select * from storage.objects'), CLAUDE)).length, 0);
  await assert.rejects(as(mem, () => db.query('insert into storage.objects values (2)'), CLAUDE), /row-level security/);
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
