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
  assert.ok((await all(`select 1 from pm_types where project_id = $1`, [s.id])).length >= 4, 'it has the starting work types (projects, tasks…)');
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

await test('people in the subsystem work there without being added; others on the team only view', async () => {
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
  await rejects(by(aero, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: task, title: 'Nope' }), /Only people who work in this Space/);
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

await test('an item and everything under it can be deleted for good, by an Admin only; a dry run only counts', async () => {
  const s = await space(battery);
  const type = async (name) => (await one(`select id from pm_types where project_id = $1 and name = $2`, [s.id, name])).id;
  const epic = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Project'), title: 'Pack v2' });
  const task = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Task'), title: 'Cell tabs', parent_id: epic.id });
  // a Contributor has no "Delete"; an Admin has everything
  await rejects(by(batt, 'pm_delete_item', epic.id, false), /Only an Admin can/);
  assert.equal((await by(admin, 'pm_delete_item', epic.id, true)).items, 2);
  assert.equal((await one(`select count(*)::int c from pm_items where id in ($1, $2)`, [epic.id, task.id])).c, 2, 'a dry run deletes nothing');
  const res = await by(admin, 'pm_delete_item', epic.id, false);
  assert.deepEqual(res, { key: epic.key, items: 2 });
  assert.equal((await one(`select count(*)::int c from pm_items where id in ($1, $2)`, [epic.id, task.id])).c, 0);
  assert.match((await one(`select summary from pm_events where project_id = $1 and kind = 'deleted' order by id desc limit 1`, [s.id])).summary, /Deleted BATT-\d+ "Pack v2" and 1 under it/);
});

await test('a Space can\'t be deleted, by anyone: an Admin archives it, and everything in it stays', async () => {
  const s = await space(battery);
  await rejects(by(admin, 'pm_delete_project', s.id, s.key), /does not exist/);
  await rejects(by(batt, 'pm_save_project', s.id, { archived: true }), /Only whoever runs this Space/);
  const n = (await one(`select count(*)::int c from pm_items where project_id = $1`, [s.id])).c;
  await by(admin, 'pm_save_project', s.id, { archived: true });
  assert.equal((await one(`select count(*)::int c from pm_items where project_id = $1`, [s.id])).c, n);
  await by(admin, 'pm_save_project', s.id, { archived: false });
});

console.log('The car is on the work (074)');

await test('a Space has no car; each item has one: given, else its parent\'s, else the current car; the car filter is the item\'s', async () => {
  const car5 = await by(admin, 'pm_save_program', null, { name: 'Car 5', start_date: '2026-08-01', current: true });
  const car6 = await by(admin, 'pm_save_program', null, { name: 'Car 6', start_date: '2027-08-01' });
  const s = await space(battery);
  assert.equal(s.program_id, null);
  const type = async (name) => (await one(`select id from pm_types where project_id = $1 and name = $2`, [s.id, name])).id;
  const now = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Project'), title: 'Pack for Car 5' });
  assert.equal(now.program_id, car5.id, 'the current car when none is given');
  const next = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Project'), title: 'Pack for Car 6', program_id: car6.id });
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
  await rejects(by(batt, 'pm_archive_item', item.id, true), /Only whoever runs this Space/);
  await rejects(by(otherLead, 'pm_archive_item', item.id, true), /Only whoever runs this Space/);
  await by(lead, 'pm_archive_item', item.id, true);
  assert.ok((await one(`select archived_at from pm_items where id = $1`, [item.id])).archived_at);
  await by(ce, 'pm_archive_item', item.id, false);
  assert.equal((await one(`select archived_at from pm_items where id = $1`, [item.id])).archived_at, null);
  await rejects(by(lead, 'pm_delete_item', item.id, false), /Only an Admin can/);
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
  const epic = await by(batt, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await type('Project'), title: 'Pack v1 wiring' });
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
  });
  const { wf, contributor } = await cfg();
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
  await rejects(by(lead, 'pm_delete_item', item.id, false), /Only an Admin can/);
  for (const p of [{ subsystem_id: shell }, { subsystem_id: null }, { visibility: 'private' }, { archived: true }]) {
    await rejects(by(lead, 'pm_save_project', s.id, p), /Only an Admin can move, hide or archive/);
  }
  const now = await one(`select * from pm_projects where id = $1`, [s.id]);
  await by(lead, 'pm_save_project', s.id, { subsystem_id: now.subsystem_id, division_id: now.division_id, visibility: 'team', archived: false, lead_id: now.lead_id });   // the page sends them all, unchanged
  // whoever is added to run it runs it like the lead
  const runs = (await one(`select id from pm_roles where project_id = $1 and key = 'manager'`, [s.id])).id;
  await by(lead, 'pm_set_member', s.id, newbie, runs);
  await rejects(by(newbie, 'pm_save_project', s.id, { archived: true }), /Only an Admin can move, hide or archive/);
  await by(newbie, 'pm_save_field', s.id, null, { name: 'Torque', key: 'torque', type: 'text' });
  await by(lead, 'pm_set_member', s.id, newbie, null);
  await rejects(by(newbie, 'pm_save_project', s.id, { lead_id: newbie }), /Only whoever runs this Space/);
  await by(lead, 'pm_save_project', s.id, { lead_id: newbie });
  // an Admin still does all of it
  await by(admin, 'pm_save_project', s.id, { visibility: 'private' });
  await rejects(by(who.ce, 'pm_save_field', s.id, null, { name: 'Hidden', key: 'hidden', type: 'text' }), /can't see it/);   // leading doesn't open a private Space
  await by(admin, 'pm_save_project', s.id, { visibility: 'team', archived: true });
  await by(admin, 'pm_save_project', s.id, { archived: false });
});

await test('whoever makes a Space runs it; archiving it is for Admins', async () => {
  const chief = (await one(`select id from profiles where email = 'lm-ce2@ufl.edu'`)).id;
  const made = await by(chief, 'pm_save_project', null, { key: 'OWNED', name: 'Owned', visibility: 'team' });
  assert.equal((await one(`select r.key from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = $1`, [made.id])).key, 'manager');
  await rejects(by(chief, 'pm_save_project', made.id, { archived: true }), /Only an Admin can move, hide or archive/);
  await by(admin, 'pm_save_project', made.id, { archived: true });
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

await test('a set-up from before the levels: its roles become levels, whatever they say they can do', async () => {
  const lead = (await one(`select id from profiles where email = 'lm-lead@ufl.edu'`)).id;
  const s = await one(`select p.* from pm_projects p join org_subsystems o on o.id = p.subsystem_id where o.name = 'Cells' and p.archived_at is null`);
  const roles = () => all(`select key, name, array(select unnest(caps) order by 1) caps from pm_roles where project_id = $1 order by key`, [s.id]);
  const before = await roles();
  assert.deepEqual(before.map((r) => r.key), ['contributor', 'manager', 'viewer']);
  const evil = await by(lead, 'pm_export_config', s.id, false);
  const [boss, tester] = [randomUUID(), randomUUID()];
  evil.roles.find((r) => r.key === 'contributor').caps = ['view', 'delete', 'space', 'configure', 'members'];
  evil.roles.push({ id: boss, key: 'boss', name: 'Boss', caps: ['view', 'edit', 'delete', 'space', 'members'], sort: 9 }, { id: tester, key: 'approver', name: 'Approver', caps: ['view', 'approve'], sort: 9 });
  evil.team_role = boss;
  evil.workflows[0].transitions[0].role_ids = [boss, tester];
  const preview = await by(lead, 'pm_apply_config', s.id, { config: evil, parts: ['roles', 'workflows', 'settings'], dry_run: true });
  assert.ok(!preview.changes.some((c) => c.part === 'roles'));
  // a new Space from it: the same levels, the team only works there, and the move is for whoever runs it
  const made = await by(admin, 'pm_save_project', null, { key: 'EVIL', name: 'From an old file', config: evil });
  assert.deepEqual(await all(`select key, name, array(select unnest(caps) order by 1) caps from pm_roles where project_id = $1 order by key`, [made.id]), before);
  assert.equal((await one(`select r.key from pm_projects p join pm_roles r on r.id = p.team_role_id where p.id = $1`, [made.id])).key, 'contributor');
  assert.deepEqual(await all(`select r.key from pm_transitions t cross join unnest(t.role_ids) x join pm_roles r on r.id = x where t.project_id = $1`, [made.id]), [{ key: 'manager' }]);
  await by(lead, 'pm_apply_config', s.id, { config: evil, parts: ['roles', 'workflows', 'settings'] });
  assert.deepEqual(await roles(), before);
});

await test('upgrading to levels (159): people, moves, earlier versions and the team\'s role all point at a level', async () => {
  const d = await freshDb({ before: async (x, file) => {
    if (!file.startsWith('159_')) return;
    await x.query(`insert into pm_projects (key, name) values ('OLD', 'Old')`);
    const P = `(select id from pm_projects where key = 'OLD')`;
    for (const [k, caps] of [['admin', '{view,members,configure,delete,space}'], ['manager', '{view,edit,members,delete}'], ['approver', '{view,comment,transition,approve}'], ['viewer', '{view}'], ['r1', '{view,plan}'], ['contributor', '{view}']]) {
      await x.query(`insert into pm_roles (project_id, key, name, caps) values (${P}, $1, $1, $2)`, [k, caps]);
      if (k === 'contributor') continue;
      const id = (await x.query(`insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id`, [`${k}-up@ufl.edu`])).rows[0].id;
      await x.query(`insert into pm_members (project_id, user_id, role_id) values (${P}, $1, (select id from pm_roles where key = $2 and project_id = ${P}))`, [id, k]);
    }
    await x.query(`update pm_projects set team_role_id = (select id from pm_roles r where r.project_id = pm_projects.id and r.key = 'admin') where key = 'OLD'`);
    await x.query(`insert into pm_workflows (project_id, name) values (${P}, 'Flow')`);
    await x.query(`insert into pm_statuses (project_id, workflow_id, name, category) values (${P}, (select id from pm_workflows where name = 'Flow'), 'Done', 'done')`);
    await x.query(`insert into pm_transitions (project_id, workflow_id, name, to_status, role_ids) select s.project_id, s.workflow_id, 'Finish', s.id, array(select id from pm_roles where project_id = s.project_id and key in ('admin', 'manager', 'approver')) from pm_statuses s where s.project_id = ${P}`);
    await x.query(`insert into pm_workflow_versions (workflow_id, project_id, version, snapshot) select workflow_id, project_id, 1, jsonb_build_object('transitions', jsonb_agg(to_jsonb(t))) from pm_transitions t where project_id = ${P} group by 1, 2`);
  } });
  const q = async (sql) => (await d.query(sql)).rows;
  const P = `(select id from pm_projects where key = 'OLD')`;
  assert.deepEqual((await q(`select key from pm_roles where project_id = ${P} order by sort`)).map((r) => r.key), ['viewer', 'contributor', 'manager']);
  assert.deepEqual(Object.fromEntries((await q(`select split_part(pr.email, '-', 1) k, r.key from pm_members m join pm_roles r on r.id = m.role_id join profiles pr on pr.id = m.user_id where m.project_id = ${P}`)).map((r) => [r.k, r.key])),
    { admin: 'manager', manager: 'manager', approver: 'contributor', viewer: 'viewer', r1: 'viewer' });
  assert.equal((await q(`select r.key from pm_projects p join pm_roles r on r.id = p.team_role_id where p.key = 'OLD'`))[0].key, 'contributor');
  const [t] = await q(`select t.role_ids, r.id from pm_transitions t join pm_roles r on r.project_id = t.project_id and r.key = 'manager' where t.project_id = ${P}`);
  assert.deepEqual(t.role_ids, [t.id]);
  assert.ok((await q(`select snapshot from pm_workflow_versions where project_id = ${P}`))[0].snapshot.transitions[0].role_ids.every((x) => x === t.id));
});

console.log('Moving an item out of a Space');

await test('someone who works in a Space but doesn\'t run it can\'t archive somebody else\'s item by moving it to a Space they run', async () => {
  const s = await space(battery);
  const task = async (id) => (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [id])).id;
  const mine = await by(admin, 'pm_save_project', null, { key: 'MINE', name: 'Run by Bea', lead_id: batt, visibility: 'team' });
  const item = await by(admin, 'pm_create_item', randomUUID(), { project_id: s.id, type_id: await task(s.id), title: 'Somebody else\'s work' });
  await rejects(by(batt, 'pm_archive_item', item.id, true), /Only whoever runs this Space/);
  const way = await by(batt, 'pm_move_item', item.id, { project_id: mine.id, type_id: await task(mine.id) })
    .then(() => by(batt, 'pm_archive_item', item.id, true)).then(() => 'moved, then archived', (e) => e.message);
  assert.match(way, /Only whoever runs this Space/);
  const now = await one(`select project_id, archived_at from pm_items where id = $1`, [item.id]);
  assert.deepEqual(now, { project_id: s.id, archived_at: null }, 'it is still where it was');
});

await test('who may move an item out (169): whoever runs the Space, or created the item and still works there; not its owner', async () => {
  const role = async (k) => (await one(`select public.eval_seed_key($1) as k`, [k])).k;
  const task = async (id) => (await one(`select id from pm_types where project_id = $1 and name = 'Task'`, [id])).id;
  const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Harness') returning id`, [elec])).id;
  const from = (await space(sub)).id;
  const to = (await by(admin, 'pm_save_project', null, { key: 'GOTO', name: 'Everyone works here', visibility: 'team' })).id;
  await db.query(`update pm_projects set team_role_id = (select id from pm_roles where project_id = $1 and key = 'contributor') where id = $1`, [to]);
  const [subLead, ceRole] = [await role('subsystem_lead'), await role('ce')];
  const p = {
    lead: await person('mv-lead@ufl.edu', 'Mo Lead', ['member', subLead]), ce: await person('mv-ce@ufl.edu', 'Mo Chief', ['member', ceRole]),
    spaceLead: await person('mv-pm@ufl.edu', 'Mo Manager'), added: await person('mv-added@ufl.edu', 'Mo Added'),
    works: await person('mv-works@ufl.edu', 'Mo Works'), viewer: await person('mv-view@ufl.edu', 'Mo Viewer'),
    otherLead: await person('mv-other@ufl.edu', 'Mo Other', ['member', subLead]),
    guest: await person('mv-guest@ufl.edu', 'Mo Guest', ['guest']), former: await person('mv-former@ufl.edu', 'Mo Former', []),
  };
  const put = (u, d, x, leads = false) => db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, $4)`, [u, d, x, leads]);
  await put(p.lead, elec, sub, true); await put(p.ce, elec, null); await put(p.works, elec, sub); await put(p.otherLead, elec, battery, true);
  await put(p.guest, elec, sub); await put(p.former, elec, sub);
  await by(admin, 'pm_save_project', from, { lead_id: p.spaceLead });
  await by(admin, 'pm_set_member', from, p.added, (await one(`select id from pm_roles where project_id = $1 and key = 'manager'`, [from])).id);
  const make = async (uid) => (await by(uid, 'pm_create_item', randomUUID(), { project_id: from, type_id: await task(from), title: 'Moves?' })).id;
  const move = async (uid, id, where = to) => by(uid, 'pm_move_item', id, { project_id: where, type_id: await task(where) });
  const at = async (id) => (await one(`select project_id from pm_items where id = $1`, [id])).project_id;

  for (const k of ['lead', 'ce', 'spaceLead', 'added']) {
    const id = await make(admin);
    await move(p[k], id).catch((e) => { throw new Error(`${k}: ${e.message}`); });
    assert.equal(await at(id), to, k);
  }
  const theirs = await make(admin);
  for (const k of ['works', 'viewer', 'otherLead', 'guest', 'former']) {
    const err = await move(p[k], theirs).then(() => null, (e) => e);
    assert.ok(err && (err.code === '42501' || /accepted/.test(err.message)), `${k} should be refused: ${err?.message}`);
  }
  await rejects(as(null, async () => call('pm_move_item', theirs, {})), /permission denied/);
  // the refusal offers to ask whoever runs the Space
  assert.equal((await rejects(move(p.works, theirs), /Only whoever runs this Space/)).hint, `access:${from}:runs`);
  // being the owner isn't enough: anyone who works there can make themselves the owner
  await by(p.works, 'pm_update_item', theirs, null, { owner_id: p.works, created_by: p.works, reporter_id: p.works });
  assert.equal((await one(`select owner_id from pm_items where id = $1`, [theirs])).owner_id, p.works);
  await rejects(move(p.works, theirs), /Only whoever runs this Space/);
  assert.equal(await at(theirs), from);
  // an item nobody is down as having made (the person's account is gone)
  await db.query(`update pm_items set created_by = null where id = $1`, [theirs]);
  await rejects(move(p.works, theirs), /Only whoever runs this Space/);
  await move(admin, theirs);

  // what you made yourself moves, where you may add items
  const own = await make(p.works);
  await rejects(move(p.works, own, (await space(battery)).id), /Only people who work in this Space/);
  await move(p.works, own);
  assert.equal(await at(own), to);
  // not once you don't work there any more
  const left = await make(p.works);
  await db.query(`delete from person_org where user_id = $1`, [p.works]);
  await rejects(move(p.works, left), /Only people who work in this Space/);
  assert.equal(await at(left), from);
});

console.log(`\n${passed} spaces tests passed`);
