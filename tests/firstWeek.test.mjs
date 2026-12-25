/**
 * Migration 115: a new member's first week. Who leads a subsystem, what the "You're in" card gets, events that show as
 * soon as someone is accepted or picks a subsystem, and the lead's "Pedro joined Battery".
 *
 *   node tests/firstWeek.test.mjs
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
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const call = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0]?.r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
let n = 0;
/** roles null: they only signed up (a Guest). */
async function person(email, name, roles = ['member']) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  for (const r of roles || []) await db.query(`insert into profile_roles (user_id, role) values ($1, $2) on conflict do nothing`, [id, r]);
  return id;
}
const joined = async (uid) => (await by(uid, 'my_updates')).items.filter((x) => ['joined', 'person'].includes(x.kind));
const pick = (uid, who, ...subs) => by(uid, 'set_person_org', who, JSON.stringify(subs.map((s) => ({ subsystem_id: s }))));

const leadRole = (await one(`select eval_seed_key('subsystem_lead') r`)).r;
const admin = await person('f-admin@ufl.edu', 'Ada Admin', ['admin']);
const chief = await person('f-ce@ufl.edu', 'Cal Chief', ['member', 'ce']);
const lead = await person('f-lead@ufl.edu', 'Nadia Lead', ['member', leadRole]);
const other = await person('f-other@ufl.edu', 'Omar Other', ['member', leadRole]);
const pedro = await person('f-pedro@ufl.edu', 'Pedro New', null);
await db.exec(`insert into org_divisions (name) values ('Test Electrical')`);
const div = (await one(`select id from org_divisions where name = 'Test Electrical'`)).id;
for (const s of ['Pack', 'Radio']) await db.query(`insert into org_subsystems (division_id, name) values ($1, $2)`, [div, s]);
const pack = (await one(`select id from org_subsystems where name = 'Pack'`)).id;
const radio = (await one(`select id from org_subsystems where name = 'Radio'`)).id;
await pick(admin, lead, pack);
await pick(admin, other, radio);
const at = (days, extra = 0) => new Date(Date.now() + days * 864e5 + extra).toISOString();
const event = (title, invite) => by(admin, 'ev_save_event', null, JSON.stringify({ title, starts_at: at(5), ends_at: at(5, 36e5), invite }));
await event('Build day', { all: true });
await event('Pack meeting', { subsystems: [pack] });
const coming = async (uid) => (await by(uid, 'my_today')).coming.map((e) => e.title).sort();

await test('someone waiting to be accepted gets nothing', async () => {
  assert.equal(await by(pedro, 'my_first_week'), null);
  assert.deepEqual(await by(pedro, 'subsystem_leads', pack), []);
  await assert.rejects(by(pedro, 'set_person_org', pedro, '[]'), /accepted/);
  await assert.rejects(by(null, 'my_first_week'), /permission denied/);
});

await test('once accepted, an event for the whole team shows on Today without opening Events', async () => {
  await by(chief, 'accept_member', pedro);
  assert.deepEqual(await coming(pedro), ['Build day']);
  const w = await by(pedro, 'my_first_week');
  assert.equal(w.ask, true);
  assert.ok(w.subsystems.some((s) => s.id === pack && s.division === 'Test Electrical'));
  assert.deepEqual(w.places, []);
  assert.deepEqual(w.chiefs, ['Cal Chief']);
  assert.equal(w.next.title, 'Build day');
});

await test('who may accept or move people is as before, and the older versions can\'t be called', async () => {
  const guest = await person('f-guest@ufl.edu', 'Gus Guest', null);
  await assert.rejects(by(guest, 'accept_member', guest));
  await assert.rejects(by(pedro, 'accept_member_044', guest), /permission denied/);
  await assert.rejects(by(pedro, 'set_person_org_098', pedro, '[]'), /permission denied/);
  await assert.rejects(pick(pedro, lead, radio), /only change subsystems in your own divisions/);
});

await test('picking a subsystem: its lead, its Space and its events, and the lead is told once', async () => {
  assert.deepEqual(await joined(lead), []);
  await pick(pedro, pedro, pack);
  const w = await by(pedro, 'my_first_week');
  assert.equal(w.ask, false);
  assert.equal(w.places[0].name, 'Pack');
  assert.deepEqual(w.places[0].leads, ['Nadia Lead']);
  assert.deepEqual(await coming(pedro), ['Build day', 'Pack meeting']);
  const rows = await joined(lead);
  assert.deepEqual(rows.map((r) => [r.title, r.unread]), [['Pedro New joined Pack', true]]);
  assert.deepEqual(await joined(other), []);
  assert.deepEqual(await joined(pedro), []);
});

await test('the line opens the work with no owner, goes away when they leave, and isn\'t new again the same day', async () => {
  const space = await one(`select id, key from pm_projects where subsystem_id = $1`, [pack]);
  const type = await one(`select id from pm_types where project_id = $1 order by sort limit 1`, [space.id]);
  assert.ok(space, 'a subsystem has a Space (072)');
  await by(lead, 'pm_create_item', randomUUID(), JSON.stringify({ project_id: space.id, type_id: type.id, title: 'Weigh the pack' }));
  await db.query(`update pm_items set owner_id = null where project_id = $1`, [space.id]);
  const [row] = await joined(lead);
  assert.equal(row.href, `projects/#/projects/p/${space.key}/list?show=noowner`);
  assert.match(row.note, /1 item in .+ has no owner/);
  assert.equal((await by(pedro, 'my_first_week')).places[0].space.unowned, 1);
  await by(lead, 'my_updates_read', [row.id]);
  await pick(pedro, pedro);
  assert.deepEqual(await joined(lead), []);
  assert.deepEqual(await coming(pedro), ['Build day']);
  await pick(pedro, pedro, pack);
  assert.equal((await joined(lead))[0].unread, false);
});

await test('saving the same places again tells nobody, and each lead hears about their own subsystem', async () => {
  await db.exec(`update os_notices set created_at = now() - interval '3 days' where kind = 'joined'`);
  await pick(pedro, pedro, pack);
  assert.equal((await joined(lead))[0].unread, false);
  const zoe = await person('f-zoe@ufl.edu', 'Zoe New');
  await pick(admin, zoe, pack, radio);
  assert.deepEqual((await joined(lead)).filter((r) => r.unread).map((r) => r.title), ['Zoe New joined Pack']);
  assert.deepEqual((await joined(other)).map((r) => r.title), ['Zoe New joined Radio']);
});

await test('a lead with no place isn\'t asked: someone else has to add them (098)', async () => {
  const l = await person('f-l2@ufl.edu', 'Lou Lead', ['member', leadRole]);
  const w = await by(l, 'my_first_week');
  assert.equal(w.ask, false);
  assert.deepEqual(w.subsystems, []);
});

console.log(`\n${passed} passed`);
