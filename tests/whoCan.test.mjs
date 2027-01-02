/**
 * "Who can do this?" (orders/js/whoCan.js) gives the same answer as the database: for every permission, approval rules, a
 * request that is still waiting, budgets, Space leads and Admin-only things. And everyday words find the right ability.
 *
 *   node tests/whoCan.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { abilities, throughPositions, whoCan, whatCan, PERMISSION_WORDS } from '../orders/js/whoCan.js';
import { findIn } from '../shared/find-words.js';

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
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r);
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `${name.split(' ')[0]}@ufl.edu`, { full_name: name }]);
  await db.query('delete from profile_roles where user_id = $1', [id]);
  for (const r of roles) await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, r]);
  return id;
}
const id = {};
for (const [k, ...roles] of [['ada', 'admin'], ['cy', 'member', 'ce'], ['cleo', 'ce'], ['tia', 'member', 'treasurer'], ['bo', 'coordinator'], ['eb', 'eboard'], ['iva', 'inventory_manager'],
  ['pres', 'eboard', 'president'], ['lee', 'member', 'subsystem_lead'], ['mel', 'member'], ['uma', 'member'], ['gus', 'guest'], ['al', 'alumni']]) id[k] = await person(`${k[0].toUpperCase()}${k.slice(1)} Person`, roles);
const who = Object.fromEntries(Object.entries(id).map(([k, v]) => [v, k]));

// Subsystems: Lee leads Brakes; Cy is a Chief Engineer in its division, Cleo in another.
const [mech, elec] = await all(`insert into org_divisions (name) values ('Test Mechanical'), ('Test Electrical') returning id`);
const brakes = await one(`insert into org_subsystems (division_id, name) values ($1, 'Test Brakes') returning id`, [mech.id]);
await db.query('insert into person_org (user_id, division_id, subsystem_id, leads) values ($1, $2, $3, true), ($4, $2, null, false), ($5, $6, null, false)', [id.lee, mech.id, brakes.id, id.cy, id.cleo, elec.id]);
const space = await one('select id from pm_projects where subsystem_id = $1', [brakes.id]) || { id: await by(id.ada, 'pm_save_project', null, { name: 'Brakes', subsystem_id: brakes.id }).then((r) => r?.id || r) };
await db.query('update pm_projects set lead_id = null where id = $1', [space.id]);

/** What the page loads, read as an Admin. */
async function load() {
  const rows = await all('select user_id, division_id, subsystem_id, leads from person_org');
  const byUser = new Map();
  for (const r of rows) byUser.set(r.user_id, [...(byUser.get(r.user_id) || []), r]);
  return {
    ...throughPositions({ people: await all(`select p.id, p.full_name, p.email, (select to_jsonb(b) from profile_roles b where b.user_id = p.id and b.role = 'eboard') as board, coalesce(array_agg(r.role) filter (where r.role is not null), '{}') as roles from profiles p left join profile_roles r on r.user_id = p.id group by p.id order by p.full_name`),
    roles: await all('select * from roles'), grants: await all('select role, permission from role_permissions') }),
    permissions: await all('select key, label, description from permissions order by sort'),
    rules: (await one(`select value -> 'rules' as r from app_settings where key = 'workflow'`))?.r || [],
    waiting: await all(`select request_number, approval_plan from requests where status = 'Submitted'`),
    org: { divs: await all('select id, name from org_divisions'), subs: await all('select id, name, division_id from org_subsystems'), byUser },
    spaces: await all('select id, name, lead_id, subsystem_id, division_id from pm_projects'), seesAllSpaces: true,
  };
}
const names = (ids) => ids.map((x) => who[x]).sort();
const answer = (data, key) => names(whoCan(data, abilities(data).find((a) => a.id === key)).people.map((p) => p.id));
/** The database's answer, one person at a time (its queries share one connection). */
async function ask(sql, params = []) {
  const yes = [];
  for (const x of Object.values(id)) {   // as them, but able to call the helpers the site itself may not
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [x]);
    if ((await one(`select (${sql}) as r`, params)).r) yes.push(x);
  }
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  return names(yes);
}

await test('every permission in the database has everyday words, and no words are for one that is gone', async () => {
  const keys = (await all('select key from permissions')).map((p) => p.key).sort();
  assert.deepEqual(Object.keys(PERMISSION_WORDS).sort(), keys);
});

await test('every permission: the same people as the database says', async () => {
  const data = await load();
  for (const { key } of data.permissions) {
    if (['request.review', 'people.subsystems'].includes(key)) continue;   // below
    const w = PERMISSION_WORDS[key];
    const sql = `is_member() and (${[key, ...(w.also || [])].map((k) => `has_permission('${k}')`).join(' or ')}${w.orRole ? ' or is_admin()' : ''})`;
    assert.deepEqual(answer(data, key), await ask(sql), key);
  }
});

await test('what one page needs from another: inventory, Workbench, finances and events as the database checks them', async () => {
  const data = await load();
  assert.deepEqual(answer(data, 'inventory.view'), await ask('inv_can_view()'));
  assert.deepEqual(answer(data, 'finances.view'), await ask('sees_finances()'));
  assert.deepEqual(answer(data, 'projects.kinds'), await ask('pm_may_edit_kinds()'));
  assert.deepEqual(answer(data, 'events.attendance'), await ask('ev_sees_all()'));
  assert.deepEqual(answer(data, 'budget'), await ask(`sees_finances() and (has_permission('request.order') or has_permission('workflow.edit'))`));
  assert.deepEqual(answer(data, 'make-admin'), ['ada']);
});

await test('people in subsystems: everywhere, or only in their own divisions', async () => {
  const data = await load();
  const may = new Set([...await ask('person_org_may_edit($1, $2)', [id.gus, mech.id]), ...await ask('person_org_may_edit($1, $2)', [id.gus, elec.id])]);
  may.delete('gus');   // their own
  assert.deepEqual(answer(data, 'people.subsystems'), [...may].sort());
});

await test('a subsystem\'s Space: its lead, the Chief Engineers of its division, and whoever manages all of them', async () => {
  const data = await load();
  const mine = { ...data, spaces: data.spaces.filter((s) => s.id === space.id) };
  const leads = [];
  for (const x of Object.values(id)) if ((await one(`select pmx_leads_space($1, $2) or pmx_has($2, 'projects.manage') as r`, [space.id, x])).r) leads.push(x);
  assert.deepEqual(answer(mine, 'leads'), names(leads));
  assert.ok(names(leads).includes('lee') && names(leads).includes('cy') && !names(leads).includes('cleo'));
  const two = whoCan({ ...mine, spaces: [...mine.spaces, { ...mine.spaces[0], id: 'x', name: 'Second' }] }, abilities(data).find((a) => a.id === 'leads'));
  assert.deepEqual(two.people.find((p) => p.id === id.cy).through, ['Test Brakes, Second: Chief Engineer of the division'].map((t) => t.replace('Test Brakes', mine.spaces[0].name)), 'one reason, both Spaces');
  assert.ok(whoCan({ ...mine, seesAllSpaces: false }, abilities(data).find((a) => a.id === 'leads')).notes.some((t) => /can't see them/.test(t)), 'says what it can\'t see');
});

// ---- approving: ask the database who may decide a request, by trying it ----
const items = JSON.stringify([{ item_name: 'Bolt', vendor: 'McMaster', quantity: 1, unit_price: 5, product_link: 'https://x.test', part_number: '1' }]);
const submit = async (title) => one('select * from requests where request_number = $1',
  [await by(id.mel, 'save_request', null, { title, requester: 'Mel', subsystem: 'Electrical', priority: '', needed_by: '2027-03-01', justification: 'x' }, items, 'submit')]);
const rules = (list) => as(id.ada, () => db.query(`select update_settings('workflow', $1)`, [{ rules: list }]));
async function approvers(r) {
  const yes = [];
  for (const x of Object.values(id)) {
    await db.exec('begin');
    await by(x, 'review_request', r.id, 'approve', '').then(() => yes.push(x), () => {});
    await db.exec('rollback');
    await db.exec('reset role');
  }
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  return names(yes);
}
await test('approving with no rules: whoever has it through a role', async () => {
  assert.deepEqual(answer(await load(), 'request.review'), await approvers(await submit('No rules')));
});
await test('approving under a rule for every request: only who it names, and who may step in', async () => {
  await rules([{ name: 'Uma decides', when: {}, then: { type: 'people', people: [id.uma, id.mel] } }]);
  const r = await submit('Any of');
  await db.query('update requests set approval_plan = null, status = \'Rejected\' where id <> $1', [r.id]);
  const got = answer(await load(), 'request.review');
  assert.deepEqual(got, await approvers(r));
  assert.ok(got.includes('uma') && !got.includes('cy'));
});
await test('"all of them": stepping in doesn\'t count as approving', async () => {
  await rules([{ name: 'Both', when: {}, then: { type: 'people', people: [id.uma, id.mel], needAll: true } }]);
  await db.exec(`update requests set status = 'Rejected' where status = 'Submitted'`);
  assert.deepEqual(answer(await load(), 'request.review'), ['mel', 'uma']);
});
await test('a request sent under an earlier rule still waits for the person it named, and the answer says so', async () => {
  const waiting = await submit('Sent before the change');
  await rules([]);
  const a = whoCan(await load(), abilities(await load()).find((x) => x.id === 'request.review'));
  const uma = a.people.find((p) => p.id === id.uma);
  assert.match(uma.through.join(), new RegExp(`Only ${waiting.request_number}`));
  await db.exec(`update requests set status = 'Rejected' where status = 'Submitted'`);
});
await test('a rule whose people all left works like no rule; a rule with a condition leaves the others in', async () => {
  await rules([{ name: 'Gone', when: {}, then: { type: 'people', people: [id.al] } }]);
  assert.deepEqual(answer(await load(), 'request.review'), await approvers(await submit('Nobody left')));
  await db.exec(`update requests set status = 'Rejected' where status = 'Submitted'`);
  await rules([{ name: 'Big ones', when: { minTotal: 500 }, then: { type: 'people', people: [id.uma] } }]);
  const got = answer(await load(), 'request.review');
  assert.ok(got.includes('uma') && got.includes('cy') && got.includes('cleo'));
  await rules([]);
});
await test('nobody has the permission: Admins approve', async () => {
  const kept = await all(`delete from role_permissions where permission = 'request.review' returning role, permission`);
  assert.deepEqual(answer(await load(), 'request.review'), await approvers(await submit('Fallback')));
  for (const k of kept) await db.query('insert into role_permissions (role, permission) values ($1, $2)', [k.role, k.permission]);
});

await test('a permission given to Member counts for everyone on the team, whatever their role; never for Guests or former members', async () => {
  await db.query(`insert into role_permissions (role, permission) values ('member', 'events.create') on conflict do nothing`);
  const data = await load();
  assert.deepEqual(answer(data, 'events.create'), await ask(`has_permission('events.create')`));
  const a = whoCan(data, abilities(data).find((x) => x.id === 'events.create'));
  assert.ok(a.everyone && !a.people.some((p) => [id.gus, id.al].includes(p.id)));
  await db.query(`delete from role_permissions where role = 'member' and permission = 'events.create'`);
});

await test('one person: what they can do and why, in groups; a Guest can do nothing', async () => {
  const data = await load();
  const tia = whatCan(data, id.tia);
  const buys = tia.groups.find((g) => g.app === 'Orders').items.find((i) => i.id === 'request.order');
  assert.deepEqual(buys.through, ['Treasurer']);
  assert.ok(tia.groups.find((g) => g.app === 'Finances').items.some((i) => i.id === 'budget'));
  assert.ok(!tia.groups.some((g) => g.items.some((i) => i.id === 'request.review')));
  const gus = whatCan(data, id.gus);
  assert.deepEqual([gus.groups, gus.team], [[], []]);
  assert.match(gus.notes[0], /Not accepted yet/);
});

const WORDS = { approve: 'request.review', 'who buys stuff': 'request.order', 'add sponsor': 'sponsors.edit', 'edit budget': 'budget', 'who can approve orders': 'request.review', 'see money': 'finances.view',
  'accept new members': 'people.accept', 'make someone admin': 'make-admin', 'give roles': 'users.manage', 'kick someone out': 'users.manage', 'change permissions': 'roles.edit', 'write evals': 'evals.write',
  'create event': 'events.create', attendence: 'events.attendance', 'count parts': 'inventory.count', 'take parts': 'inventory.use', 'rename subsystem': 'divisions', 'stop emails': 'site.admin',
  'aprove': 'request.review', 'purchas': 'request.order purchases', 'who leads': 'leads', 'subsystem lead': 'leads', 'approval rules': 'workflow.edit', logo: 'site.customize', 'new season': 'seasons.manage',
  'move money': 'budget', 'request form': 'settings.edit', 'read evals': 'evals.view', 'delete account': 'delete-account', 'new project': 'projects.create', alumni: 'sgaa.alumni sgaa.messages sgaa.edit' };
await test(`${Object.keys(WORDS).length} everyday words find the right ability in the first three`, async () => {
  const list = abilities(await load());
  const missed = Object.entries(WORDS).flatMap(([q, want]) => {
    const got = findIn(list, q, (a) => ({ name: a.can, words: a.words, also: a.app })).slice(0, 3).map((h) => h.item.id);
    return got.some((x) => want.split(' ').includes(x)) ? [] : [`${q}: wanted ${want}, got ${got.join(', ') || 'nothing'}`];
  });
  assert.deepEqual(missed, []);
});

console.log(`\n${passed} passed${process.exitCode ? ', some failed' : ''}`);
