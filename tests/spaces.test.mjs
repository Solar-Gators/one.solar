/**
 * Spaces (migration 072): every subsystem gets its own Workbench Space, made automatically, and the people in
 * that subsystem (person_org) work in it as Contributors without being added.
 *
 *   node tests/spaces.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}
async function rejects(promise, pattern) {
  try {
    await promise;
  } catch (err) {
    if (pattern) assert.match(`${err.message} ${err.detail || ''}`, pattern);
    return err;
  }
  throw new Error(`expected an error matching ${pattern}`);
}
const call = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const all = async (sql, params = []) => (await db.query(sql, params)).rows;

let n = 0;
async function person(email, name, roles = ['member']) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('sp-admin@ufl.edu', 'Ada Admin', ['admin']);
const batt = await person('sp-batt@ufl.edu', 'Bea Battery');
const aero = await person('sp-aero@ufl.edu', 'Al Aero');

console.log('Spaces');
const elec = (await one(`insert into org_divisions (name) values ('Electrical') returning id`)).id;
const space = (sub) => one(`select * from pm_projects where subsystem_id = $1 and archived_at is null`, [sub]);
let battery;
let pe;

await test('a new subsystem gets its own Space, named after it, with a key from its name', async () => {
  battery = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Battery') returning id`, [elec])).id;
  pe = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Power Electronics') returning id`, [elec])).id;
  const s = await space(battery);
  assert.equal(s.name, 'Battery');
  assert.equal(s.key, 'BATT');
  assert.equal(s.division_id, elec);
  assert.equal(s.visibility, 'team');
  assert.equal((await space(pe)).key, 'PE');
  assert.ok((await all(`select 1 from pm_types where project_id = $1`, [s.id])).length >= 4, 'it has the starting work types (epics, tasks…)');
  // a second subsystem with a similar name gets a key of its own
  const other = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Battery Box') returning id`, [elec])).id;
  assert.equal((await space(other)).key, 'BB');
  const again = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Batt') returning id`, [elec])).id;
  assert.equal((await space(again)).key, 'BATT2');
});

await test('only one Space per subsystem: renaming or saving again makes no second one', async () => {
  await db.query(`update org_subsystems set name = 'Battery Pack' where id = $1`, [battery]);
  assert.equal((await one(`select count(*)::int c from pm_projects where subsystem_id = $1`, [battery])).c, 1);
  assert.equal(await call('pmx_ensure_space', battery), (await space(battery)).id);
});

await test('people in the subsystem are Contributors there without being added; others on the team only view', async () => {
  const s = await space(battery);
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true)`, [batt, elec, battery]);
  const caps = async (uid) => (await one(`select public.pmx_caps_for($1, $2) as c`, [s.id, uid])).c;
  assert.ok((await caps(batt)).includes('create'));
  assert.ok((await caps(batt)).includes('transition'));
  assert.ok(!(await caps(batt)).includes('configure'));
  assert.ok(!(await caps(aero)).includes('create'));
  const task = (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [s.id])).id;
  const made = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: task, title: 'Cell holder' });
  assert.match(made.key, /^BATT-\d+$/);
  await rejects(by(aero, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: task, title: 'Nope' }), /Create items/);
});

await test('a private Space is still seen by its subsystem\'s people', async () => {
  const s = await space(pe);
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [s.id]);
  await db.query(`insert into person_org (user_id, division_id, subsystem_id) values ($1, $2, $3)`, [aero, elec, pe]);
  const sees = (uid) => as(uid, async () => (await db.query(`select count(*)::int c from pm_projects where id = $1`, [s.id])).rows[0].c);
  assert.equal(await sees(aero), 1);
  assert.equal(await sees(batt), 0);
});

await test('an archived subsystem keeps its Space; bringing the subsystem back doesn\'t make another', async () => {
  await db.query(`update org_subsystems set archived_at = now() where id = $1`, [pe]);
  await db.query(`update org_subsystems set archived_at = null where id = $1`, [pe]);
  assert.equal((await one(`select count(*)::int c from pm_projects where subsystem_id = $1`, [pe])).c, 1);
});

await test('the website can\'t call the Space helpers', async () => {
  await rejects(by(admin, 'pmx_ensure_space', battery), /permission denied/);
  await rejects(by(admin, 'pmx_space_key', 'X'), /permission denied/);
});

console.log('Deleting (073)');

await test('an item and everything under it can be deleted for good, by a role with "Archive and delete items" only; a dry run only counts', async () => {
  const s = await space(battery);
  const type = async (name) => (await one(`select id from pm_types where project_id = $1 and name = $2`, [s.id, name])).id;
  const epic = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Epic'), title: 'Pack v2' });
  const task = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Task'), title: 'Cell tabs', parent_id: epic.id });
  // a Contributor has no "Delete"; an Admin has everything
  await rejects(by(batt, 'pm_delete_item', epic.id, false), /Archive and delete items/);
  assert.equal((await by(admin, 'pm_delete_item', epic.id, true)).items, 2);
  assert.equal((await one(`select count(*)::int c from pm_items where id in ($1, $2)`, [epic.id, task.id])).c, 2, 'a dry run deletes nothing');
  const res = await by(admin, 'pm_delete_item', epic.id, false);
  assert.deepEqual(res, { key: epic.key, items: 2 });
  assert.equal((await one(`select count(*)::int c from pm_items where id in ($1, $2)`, [epic.id, task.id])).c, 0);
  assert.match((await one(`select summary from pm_events where project_id = $1 and kind = 'deleted' order by id desc limit 1`, [s.id])).summary, /Deleted BATT-\d+ "Pack v2" and 1 under it/);
});

await test('a Space is deleted only by an Admin who types its key; its subsystem gets a fresh, empty one', async () => {
  const s = await space(battery);
  const task = (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [s.id])).id;
  await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: task, title: 'Will go' });
  await rejects(by(batt, 'pm_delete_project', s.id, s.key), /Only an Admin/);
  await rejects(by(admin, 'pm_delete_project', s.id, 'NOPE'), /Type the Space's key/);
  const res = await by(admin, 'pm_delete_project', s.id, s.key.toLowerCase());
  assert.equal(res.key, s.key);
  assert.ok(res.items >= 1);
  assert.equal((await one(`select count(*)::int c from pm_projects where id = $1`, [s.id])).c, 0);
  assert.equal((await one(`select count(*)::int c from pm_items where project_id = $1`, [s.id])).c, 0);
  const fresh = await space(battery);
  assert.ok(fresh && fresh.id !== s.id, 'a new Space for the subsystem');
  assert.equal(res.new_space, fresh.key);
  assert.equal((await one(`select count(*)::int c from pm_items where project_id = $1`, [fresh.id])).c, 0);
  // a Space with no subsystem just goes
  const loose = await by(admin, 'pm_save_project', null, { key: 'LOOSE', name: 'Loose' });
  assert.equal((await by(admin, 'pm_delete_project', loose.id, 'LOOSE')).new_space, null);
});

console.log('The car is on the work (074)');

await test('a Space has no car; each item has one: given, else its parent\'s, else the current car; the car filter is the item\'s', async () => {
  const car5 = await by(admin, 'pm_save_program', null, { name: 'Car 5', start_date: '2026-08-01', current: true });
  const car6 = await by(admin, 'pm_save_program', null, { name: 'Car 6', start_date: '2027-08-01' });
  const s = await space(battery);
  assert.equal(s.program_id, null);
  const type = async (name) => (await one(`select id from pm_types where project_id = $1 and name = $2`, [s.id, name])).id;
  const now = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Epic'), title: 'Pack for Car 5' });
  assert.equal(now.program_id, car5.id, 'the current car when none is given');
  const next = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Epic'), title: 'Pack for Car 6', program_id: car6.id });
  assert.equal(next.program_id, car6.id);
  const child = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Task'), title: 'Cells for 6', parent_id: next.id });
  assert.equal(child.program_id, car6.id, 'under an item: its car');
  // moved to the other car like any other field
  const moved = await by(batt, 'pm_update_item', now.id, null, { program_id: car6.id });
  assert.equal(moved.program_id, car6.id);
  await by(batt, 'pm_update_item', now.id, null, { program_id: car5.id });
  // the switcher's filter: by the item's car, in one Space
  const found = await by(batt, 'pm_search', { project: s.id, filter: { f: 'program', op: 'in', v: [car6.id] } });
  assert.deepEqual(found.items.map((i) => i.title).sort(), ['Cells for 6', 'Pack for Car 6']);
  // an archived car can't be given
  await by(admin, 'pm_save_program', car6.id, { name: 'Car 6', archived: true });
  await rejects(by(batt, 'pm_update_item', now.id, null, { program_id: car6.id }), /car cycle doesn't exist, or it's archived/);
});

console.log('Leads archive (091)');

await test('a Subsystem Lead in the subsystem, a Chief Engineer in the division and the Space\'s lead archive and restore; they can\'t delete', async () => {
  const s = await space(battery);
  const role = async (k) => (await one(`select public.eval_seed_key($1) as k`, [k])).k;
  const lead = await person('sp-lead@ufl.edu', 'Lee Lead', ['member', await role('subsystem_lead')]);
  const otherLead = await person('sp-lead2@ufl.edu', 'Pat Pe-lead', ['member', await role('subsystem_lead')]);
  const ce = await person('sp-ce@ufl.edu', 'Cee Engineer', ['member', await role('ce')]);
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, true)`, [lead, elec, battery]);
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, true)`, [otherLead, elec, pe]);
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, null, true)`, [ce, elec]);
  const caps = async (uid, id = s.id) => (await one(`select public.pmx_caps_for($1, $2) as c`, [id, uid])).c;
  assert.ok((await caps(lead)).includes('archive'));
  assert.ok(!(await caps(lead)).includes('delete'), 'archive only, not delete');
  assert.ok((await caps(ce)).includes('archive'));
  assert.ok(!(await caps(otherLead)).includes('archive'), 'a lead of another subsystem');
  assert.ok(!(await caps(batt)).includes('archive'), 'a Contributor');
  assert.ok((await caps(admin)).includes('archive'));

  const task = (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [s.id])).id;
  const item = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: task, title: 'Old idea' });
  await rejects(by(batt, 'pm_archive_item', item.id, true), /Archive and delete items/);
  await rejects(by(otherLead, 'pm_archive_item', item.id, true), /Archive and delete items/);
  await by(lead, 'pm_archive_item', item.id, true);
  assert.ok((await one(`select archived_at from pm_items where id = $1`, [item.id])).archived_at);
  await by(ce, 'pm_archive_item', item.id, false);
  assert.equal((await one(`select archived_at from pm_items where id = $1`, [item.id])).archived_at, null);
  await rejects(by(lead, 'pm_delete_item', item.id, false), /Archive and delete items/);
  // the bulk bar's Archive goes through the same check
  const res = await by(lead, 'pm_bulk_update', [item.id], { archived: true });
  assert.equal(res.changed, 1);

  // a Space with no subsystem: its lead (project manager)
  const loose = await by(admin, 'pm_save_project', null, { key: 'LEADS', name: 'Leads test', lead_id: aero, visibility: 'team' });
  assert.ok((await caps(aero, loose.id)).includes('archive'));
  assert.ok(!(await caps(batt, loose.id)).includes('archive'));
});

console.log('Show archived items (092)');

await test('the archived list has the item that was archived (not the ones under it), newest first, searchable, only in Spaces you can see', async () => {
  const s = await space(battery);
  const type = async (name) => (await one(`select id from pm_types where project_id = $1 and name = $2`, [s.id, name])).id;
  const epic = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Epic'), title: 'Pack v1 wiring' });
  await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Task'), title: 'Old harness', parent_id: epic.id });
  await by(admin, 'pm_archive_item', epic.id, true);
  const list = await by(batt, 'pm_archived', { project: s.id });
  assert.equal(list.items[0].key, epic.key, 'newest archived first');
  assert.ok(!list.items.some((i) => i.title === 'Old harness'), 'what\'s under it comes back with it, so it isn\'t listed');
  assert.equal(list.items[0].under, 1);
  assert.equal(list.total, list.items.length);
  assert.deepEqual((await by(batt, 'pm_archived', { project: s.id, q: 'v1 WIR' })).items.map((i) => i.key), [epic.key]);
  assert.equal((await by(batt, 'pm_archived', { project: s.id, q: 'nothing like this' })).total, 0);
  // everything I can see, without a Space: an archived item in a private Space I'm not in isn't there
  const pes = await space(pe);
  const peTask = (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [pes.id])).id;
  const hidden = await by(aero, 'pm_create_item', randomUUID(), { project_id: pes.id, type_id: peTask, title: 'PE secret' });
  await by(admin, 'pm_archive_item', hidden.id, true);
  assert.ok(!(await by(batt, 'pm_archived', {})).items.some((i) => i.id === hidden.id));
  assert.ok((await by(aero, 'pm_archived', {})).items.some((i) => i.id === hidden.id));
  // restoring takes it off the list
  await by(admin, 'pm_archive_item', epic.id, false);
  assert.ok(!(await by(batt, 'pm_archived', { project: s.id })).items.some((i) => i.id === epic.id));
  await rejects(as(null, () => call('pm_archived', {})), /permission denied/);
});

console.log('Leads manage their Spaces (098)');

await test('a Subsystem Lead, a Chief Engineer and the project manager run their own Space, and nobody else does', async () => {
  const role = async (k) => (await one(`select public.eval_seed_key($1) as k`, [k])).k;
  const [subLead, ceRole] = [await role('subsystem_lead'), await role('ce')];
  const who = {
    lead: await person('lm-lead@ufl.edu', 'Lena Lead', ['member', subLead]), ce: await person('lm-ce@ufl.edu', 'Cal Chief', ['member', ceRole]),
    pm: await person('lm-pm@ufl.edu', 'Pam Manager'),
  };
  const no = {
    otherLead: await person('lm-lead2@ufl.edu', 'Olga Other', ['member', subLead]), otherCe: await person('lm-ce2@ufl.edu', 'Otto Other', ['member', ceRole]),
    noPlace: await person('lm-lead3@ufl.edu', 'Nia Nowhere', ['member', subLead]), contributor: await person('lm-con@ufl.edu', 'Cory Contributor'),
    guest: await person('lm-guest@ufl.edu', 'Gia Guest', ['guest']), former: await person('lm-former@ufl.edu', 'Fay Former', []),
  };
  const newbie = await person('lm-new@ufl.edu', 'Nat New');
  const aeroDiv = (await one(`insert into org_divisions (name) values ('Aerodynamics') returning id`)).id;
  const cells = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Cells') returning id`, [elec])).id;
  const shell = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Shell') returning id`, [aeroDiv])).id;
  const s = await space(cells);
  const put = (u, d, x) => db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, $4)`, [u, d, x, u === who.lead || u === no.otherLead]);
  await put(who.lead, elec, cells); await put(who.ce, elec, null); await put(no.contributor, elec, cells);
  await put(no.otherLead, elec, pe); await put(no.otherCe, aeroDiv, null); await put(no.former, elec, cells); await put(no.guest, elec, cells);
  await by(admin, 'pm_save_project', s.id, { lead_id: who.pm });

  const cfg = async () => ({
    wf: await one(`select * from pm_workflows where project_id = $1 and archived_at is null order by created_at limit 1`, [s.id]),
    contributor: (await one(`select id from pm_roles where project_id = $1 and key = 'contributor'`, [s.id])).id,
    adminRole: (await one(`select id from pm_roles where project_id = $1 and key = 'admin'`, [s.id])).id,
    managerRole: (await one(`select id from pm_roles where project_id = $1 and key = 'manager'`, [s.id])).id,
  });
  const { wf, contributor, adminRole, managerRole } = await cfg();
  const exported = await by(admin, 'pm_export_config', s.id, false);
  const flow = async () => {
    const w = await one(`select version from pm_workflows where id = $1`, [wf.id]);
    const e = exported.workflows.find((x) => x.id === wf.id);
    return { ...e, version: w.version };
  };
  let i = 0;
  const things = async (u) => ({
    field: () => by(u, 'pm_save_field', s.id, null, { name: `Field ${++i}`, key: `field_${i}`, type: 'text' }),
    workflow: async () => by(u, 'pm_save_workflow', s.id, wf.id, await flow()),
    rule: () => by(u, 'pm_save_automation', s.id, null, { name: `Rule ${++i}`, trigger: 'created', actions: [{ type: 'add_label', label: 'new' }] }),
    member: () => by(u, 'pm_set_member', s.id, newbie, contributor),
    details: () => by(u, 'pm_save_project', s.id, { description: `Changed ${++i}` }),
  });
  for (const [name, u] of Object.entries(who)) {
    for (const [what, go] of Object.entries(await things(u))) await go().catch((e) => { throw new Error(`${name} / ${what}: ${e.message}`); });
    const caps = (await one(`select public.pmx_caps_for($1, $2) as c`, [s.id, u])).c;
    assert.ok(!caps.includes('delete') && !caps.includes('space'), name);
  }
  for (const [name, u] of Object.entries(no)) {
    for (const [what, go] of Object.entries(await things(u))) {
      const err = await go().then(() => null, (e) => e);
      assert.ok(err && (err.code === '42501' || /accepted/.test(err.message)), `${name} / ${what} should be refused: ${err?.message}`);
    }
  }

  // what a lead can't do
  const { lead } = who;
  const item = await by(lead, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [s.id])).id, title: 'Keep me' });
  await rejects(by(lead, 'pm_delete_item', item.id, false), /Archive and delete items/);
  for (const p of [{ subsystem_id: shell }, { subsystem_id: null }, { visibility: 'private' }, { archived: true }]) {
    await rejects(by(lead, 'pm_save_project', s.id, p), /Move, hide or archive the Space/);
  }
  const now = await one(`select * from pm_projects where id = $1`, [s.id]);
  await by(lead, 'pm_save_project', s.id, { subsystem_id: now.subsystem_id, division_id: now.division_id, visibility: 'team', archived: false, lead_id: now.lead_id });   // the page sends them all, unchanged
  for (const r of [adminRole, managerRole]) await rejects(by(lead, 'pm_set_member', s.id, newbie, r), /can do more than yours/);
  await rejects(by(lead, 'pm_save_role', s.id, null, { name: 'Sneaky', caps: ['view', 'delete'] }), /your own role can't do/);
  await rejects(by(lead, 'pm_save_role', s.id, null, { name: 'Sneaky', caps: ['view', 'space'] }), /your own role can't do/);
  await rejects(by(lead, 'pm_save_role', s.id, adminRole, { name: 'Administrator', caps: ['view'] }), /can do more than yours/);

  // a settings role of their own gives a lead (or whoever they give it to) nothing extra
  const mine = await by(lead, 'pm_save_role', s.id, null, { name: 'Set-up', caps: ['view', 'configure', 'members'] });
  await by(lead, 'pm_set_member', s.id, lead, mine.id);
  await rejects(by(lead, 'pm_save_project', s.id, { archived: true }), /Move, hide or archive the Space/);
  await by(lead, 'pm_set_member', s.id, newbie, mine.id);
  await rejects(by(newbie, 'pm_save_project', s.id, { visibility: 'private' }), /Move, hide or archive the Space/);
  await rejects(by(newbie, 'pm_save_project', s.id, { lead_id: newbie }), /can do more in this Space than you can/);
  await rejects(by(newbie, 'pm_save_project', s.id, { lead_id: null }), /can do more in this Space than you can/);
  await by(lead, 'pm_save_project', s.id, { lead_id: newbie });
  // an Admin still does all of it
  await by(admin, 'pm_save_project', s.id, { visibility: 'private' });
  await rejects(by(who.ce, 'pm_save_field', s.id, null, { name: 'Hidden', key: 'hidden', type: 'text' }), /can't see it/);   // leading doesn't open a private Space
  await by(admin, 'pm_save_project', s.id, { visibility: 'team', archived: true });
  await by(admin, 'pm_save_project', s.id, { archived: false });
});

await test('a lead who is also a Project Manager (a role that deletes) can\'t turn that into moving, hiding or archiving the Space', async () => {
  const s = await one(`select p.* from pm_projects p join org_subsystems o on o.id = p.subsystem_id where o.name = 'Cells' and p.archived_at is null`);
  const lead = (await one(`select id from profiles where email = 'lm-lead@ufl.edu'`)).id;
  const mgr = await one(`select id, name, caps, sort from pm_roles where project_id = $1 and key = 'manager'`, [s.id]);
  const was = (await one(`select role_id from pm_members where project_id = $1 and user_id = $2`, [s.id, lead])).role_id;
  await by(admin, 'pm_set_member', s.id, lead, mgr.id);
  const caps = async () => (await one(`select public.pmx_caps_for($1, $2) as c`, [s.id, lead])).c;
  assert.ok((await caps()).includes('delete') && (await caps()).includes('configure') && !(await caps()).includes('space'));
  await rejects(by(lead, 'pm_save_role', s.id, mgr.id, { name: mgr.name, caps: [...mgr.caps, 'configure'] }), /your own role can't do/);
  await rejects(by(lead, 'pm_save_role', s.id, null, { name: 'Pair', caps: ['view', 'configure', 'delete'] }), /your own role can't do/);
  const pair = await by(admin, 'pm_save_role', s.id, null, { name: 'Pair', caps: ['view', 'configure', 'delete'] });
  await rejects(by(lead, 'pm_set_member', s.id, lead, pair.id), /can do more than yours/);
  await rejects(by(lead, 'pm_save_project', s.id, { team_role_id: pair.id }), /can do more than yours/);
  await rejects(by(lead, 'pm_delete_role', pair.id), /can do more than yours/);
  const cfg = await by(lead, 'pm_export_config', s.id, false);
  cfg.roles = cfg.roles.map((r) => (r.key === 'manager' ? { ...r, caps: [...r.caps, 'configure'] } : r));
  cfg.roles.push({ id: randomUUID(), key: 'pair2', name: 'Pair 2', caps: ['view', 'configure', 'delete'], sort: 50 });
  await rejects(by(lead, 'pm_apply_config', s.id, { config: cfg, parts: ['roles'] }), /can do more than yours/);
  await by(lead, 'pm_apply_config', s.id, { config: cfg, parts: ['workflows'] });
  assert.ok(!(await caps()).includes('space'));
  assert.deepEqual((await one(`select caps from pm_roles where id = $1`, [mgr.id])).caps, mgr.caps);
  assert.ok(!(await one(`select caps from pm_roles where project_id = $1 and key = 'pair2'`, [s.id])).caps.includes('delete'));
  await rejects(by(lead, 'pm_save_project', s.id, { archived: true }), /Move, hide or archive the Space/);
  await by(lead, 'pm_save_role', s.id, mgr.id, { name: 'Manager', caps: mgr.caps });   // the rest of that role is still theirs to change
  // two roles that are each fine don't add up to it either: "configure" on Contributor or the team's role, "delete" from Project Manager
  const con = await one(`select id, name, caps from pm_roles where project_id = $1 and key = 'contributor'`, [s.id]);
  await by(lead, 'pm_save_role', s.id, con.id, { name: con.name, caps: [...con.caps, 'configure'] });
  await by(lead, 'pm_save_project', s.id, { team_role_id: con.id });
  assert.ok((await caps()).includes('delete') && !(await caps()).includes('space'));
  await rejects(by(lead, 'pm_save_project', s.id, { visibility: 'private' }), /Move, hide or archive the Space/);
  await by(lead, 'pm_save_role', s.id, con.id, { name: con.name, caps: con.caps });
  await by(lead, 'pm_save_project', s.id, { team_role_id: s.team_role_id });
  await by(admin, 'pm_set_member', s.id, lead, was);
  await db.query(`delete from pm_roles where project_id = $1 and (key = 'pair2' or name = 'Pair')`, [s.id]);
  await db.query(`update pm_roles set name = $2 where id = $1`, [mgr.id, mgr.name]);
});

await test('whoever makes a Space can archive it, whatever the template\'s roles say; unticking a box takes away what came with it', async () => {
  const cfg = await by(admin, 'pm_export_config', (await space(battery)).id, false);
  cfg.roles = cfg.roles.map((r) => (r.key === 'admin' ? { ...r, caps: r.caps.filter((c) => !['delete', 'archive', 'space'].includes(c)) } : r));
  const chief = (await one(`select id from profiles where email = 'lm-ce2@ufl.edu'`)).id;
  const made = await by(chief, 'pm_save_project', null, { key: 'OWNED', name: 'Owned', visibility: 'team', config: cfg });
  await by(chief, 'pm_save_project', made.id, { archived: true });
  await by(chief, 'pm_save_project', made.id, { archived: false });
  const r = await by(admin, 'pm_save_role', made.id, null, { name: 'All', caps: ['view', 'delete', 'archive', 'configure', 'space'] });
  assert.deepEqual((await by(admin, 'pm_save_role', made.id, r.id, { name: 'All', caps: ['view', 'archive', 'configure', 'space'] })).caps.sort(), ['configure', 'view']);
});

await test('a subsystem that moves to another division is led by that division\'s Chief Engineer', async () => {
  const sub = await one(`select * from org_subsystems where name = 'Cells'`);
  const s = await space(sub.id);
  const [oldCe, newCe] = await Promise.all(['lm-ce@ufl.edu', 'lm-ce2@ufl.edu'].map(async (e) => (await one(`select id from profiles where email = $1`, [e])).id));
  const other = (await one(`select id from org_divisions where name = 'Aerodynamics'`)).id;
  const leads = async (u) => (await one(`select public.pmx_leads_space($1, $2) as r`, [s.id, u])).r;
  assert.deepEqual([await leads(oldCe), await leads(newCe)], [true, false]);
  await db.query(`update org_subsystems set division_id = $2 where id = $1`, [sub.id, other]);
  assert.deepEqual([await leads(oldCe), await leads(newCe)], [false, true]);
  const lead = (await one(`select id from profiles where email = 'lm-lead@ufl.edu'`)).id;
  await by(lead, 'set_person_org', lead, JSON.stringify([{ subsystem_id: sub.id }]));   // the place they had, not a new one
  // a Chief Engineer who was in that subsystem leads by division, so for them the new division is a new place
  await db.query(`delete from person_org where user_id = $1`, [oldCe]);
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true)`, [oldCe, sub.division_id, sub.id]);
  await rejects(by(oldCe, 'set_person_org', oldCe, JSON.stringify([{ subsystem_id: sub.id }])), /add you to Cells/);
  await db.query(`update org_subsystems set division_id = $2 where id = $1`, [sub.id, sub.division_id]);
});

await test('importing a set-up can\'t give roles more than the importer has', async () => {
  const lead = (await one(`select id from profiles where email = 'lm-lead@ufl.edu'`)).id;
  const s = await one(`select p.* from pm_projects p join org_subsystems o on o.id = p.subsystem_id where o.name = 'Cells' and p.archived_at is null`);
  const roles = () => all(`select key, name, array(select unnest(caps) order by 1) caps from pm_roles where project_id = $1 order by key`, [s.id]);
  const before = await roles();
  const cfg = await by(lead, 'pm_export_config', s.id, false);
  const evil = structuredClone(cfg);
  evil.roles.find((r) => r.key === 'contributor').caps = ['view', 'delete', 'space', 'configure', 'members'];
  evil.roles.push({ id: randomUUID(), key: 'boss', name: 'Boss', caps: ['view', 'edit', 'delete', 'space'], sort: 9 });
  evil.team_role = evil.roles.find((r) => r.key === 'admin').id;
  await rejects(by(lead, 'pm_apply_config', s.id, { config: evil, parts: ['roles'] }), /it can do more than yours/);
  assert.deepEqual(await roles(), before);
  // the same id twice, to reach the Administrator role under another name
  const twice = structuredClone(cfg);
  twice.roles.push({ ...twice.roles.find((r) => r.key === 'admin'), key: 'zzz', name: 'Taken over', caps: ['view'] });
  await rejects(by(lead, 'pm_apply_config', s.id, { config: twice, parts: ['roles'] }), /can do more than yours|duplicate key/);
  assert.deepEqual(await roles(), before);
  // with the workflows, they come along: the Space keeps its own, a new one is cut down
  const preview = await by(lead, 'pm_apply_config', s.id, { config: evil, parts: ['workflows', 'settings'], dry_run: true });
  assert.equal(preview.changes.find((c) => c.part === 'roles' && c.name === 'Contributor').action, 'same');
  await by(lead, 'pm_apply_config', s.id, { config: evil, parts: ['workflows', 'settings'] });
  const after = await roles();
  assert.deepEqual(after.filter((r) => r.key !== 'boss'), before);
  assert.deepEqual(after.find((r) => r.key === 'boss').caps, ['edit', 'view']);
  assert.equal((await one(`select team_role_id from pm_projects where id = $1`, [s.id])).team_role_id, s.team_role_id);
  // an Admin's import still changes them
  await by(admin, 'pm_apply_config', s.id, { config: evil, parts: ['roles'] });
  assert.ok((await roles()).find((r) => r.key === 'contributor').caps.includes('delete'));
});

await test('upgrading: a custom role or template that could move a Space without deleting keeps that; other roles stay as they were', async () => {
  const roles = [{ key: 'admin', caps: ['view', 'members', 'configure', 'delete'] }, { key: 'setup', caps: ['view', 'configure'] }, { key: 'viewer', caps: ['view'] }];
  const d = await freshDb({ before: async (x, file) => {
    if (!file.startsWith('098_')) return;
    await x.query(`insert into pm_projects (key, name) values ('OLD', 'Old')`);
    for (const r of roles) await x.query(`insert into pm_roles (project_id, key, name, caps) values ((select id from pm_projects where key = 'OLD'), $1, $1, $2)`, [r.key, r.caps]);
    await x.query(`insert into pm_templates (name, config) values ('Old template', $1), ('No roles', '{"format": 1}')`, [JSON.stringify({ format: 1, roles })]);
  } });
  const want = { admin: roles[0].caps, setup: ['view', 'configure', 'space'], viewer: ['view'] };
  const got = (await d.query(`select key, caps from pm_roles where project_id = (select id from pm_projects where key = 'OLD')`)).rows;
  assert.deepEqual(Object.fromEntries(got.map((r) => [r.key, r.caps])), want);
  const tpl = (await d.query(`select config from pm_templates where name = 'Old template'`)).rows[0].config;
  assert.deepEqual(Object.fromEntries(tpl.roles.map((r) => [r.key, r.caps])), want);
  assert.deepEqual((await d.query(`select config from pm_templates where name = 'No roles'`)).rows[0].config, { format: 1 });
});

console.log(`\n${passed} spaces tests passed`);
