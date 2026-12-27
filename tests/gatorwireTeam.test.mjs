/**
 * The team's wiring projects (migration 134): who may look, change, give access and ask for it, saves that never write
 * over each other, bringing an older version back, and a history that doesn't grow without end. Made-up wiring only.
 *
 *   node tests/gatorwireTeam.test.mjs            (--size also prints how much room a big project takes)
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';
import { demoProject } from './support/gatorwire-demo.mjs';

// A live site where the divisions already exist when 134 runs ("Powertrain" with different capitals), and one more.
const DIV = { electrical: '10000000-0000-0000-0000-000000000001', powertrain: '10000000-0000-0000-0000-000000000002', mechanical: '10000000-0000-0000-0000-000000000003' };
const SUB = { battery: '20000000-0000-0000-0000-000000000001', telemetry: '20000000-0000-0000-0000-000000000002', chassis: '20000000-0000-0000-0000-000000000003' };
const db = await freshDb({ before: async (d, file) => {
  if (!file.startsWith('134')) return;
  await d.exec(`insert into org_divisions (id, name, sort) values ('${DIV.electrical}', 'Electrical', 1), ('${DIV.powertrain}', ' powertrain', 2), ('${DIV.mechanical}', 'Mechanical', 3);
    insert into org_subsystems (id, division_id, name, sort) values ('${SUB.battery}', '${DIV.powertrain}', 'Battery', 1), ('${SUB.telemetry}', '${DIV.electrical}', 'Telemetry', 2), ('${SUB.chassis}', '${DIV.mechanical}', 'Chassis', 3);`);
} });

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
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const by = (uid, fn, ...args) => as(uid, async () => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r);
const no = (code) => (err) => (assert.equal(err.code, code, err.message), true);
let n = 0;
async function person(name, roles, places = []) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  await db.query('delete from person_org where user_id = $1', [id]);
  for (const [i, p] of places.entries()) await db.query('insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, $4, $5)', [id, p.div, p.sub ?? null, i === 0, !!p.leads]);
  return id;
}
const ROLE = (await one(`select eval_seed_key('subsystem_lead') as lead, eval_seed_key('ce') as ce`));
for (const [key, label] of [[ROLE.lead, 'Subsystem Lead'], [ROLE.ce, 'Chief Engineer']]) await db.query('insert into roles (key, label) values ($1, $2) on conflict do nothing', [key, label]);

const admin = await person('Ada Admin', ['admin']);
const elecLead = await person('Eli Electrical', ['member', ROLE.lead], [{ div: DIV.electrical, sub: SUB.telemetry, leads: true }]);
const powerCe = await person('Pia Powertrain', ['member', ROLE.ce], [{ div: DIV.powertrain }]);
const mechLead = await person('Moe Mechanical', ['member', ROLE.lead], [{ div: DIV.mechanical, sub: SUB.chassis, leads: true }, { div: DIV.electrical, sub: SUB.telemetry }]);   // also a plain member of Telemetry
const mechCe = await person('Mia Mechanical', ['member', ROLE.ce], [{ div: DIV.mechanical }]);
const viewer = await person('Vic Viewer', ['member'], [{ div: DIV.electrical, sub: SUB.telemetry }]);
const granted = await person('Gia Granted', ['member'], [{ div: DIV.mechanical, sub: SUB.chassis }]);
const guest = await person('Gus Guest', ['guest']);
const former = await person('Fin Former', ['alumni']);

const TEAM = { admin, elecLead, powerCe, mechLead, mechCe, viewer, granted };
const GIVERS = { admin, elecLead, powerCe };
const CANT = { mechLead, mechCe, viewer, granted };
const OUT = { guest, former, 'signed out': null };

const text = (change) => JSON.stringify(demoProject(change));
const wire = (id, notes) => (ds) => { ds.segments.find((s) => s.id === id).notes = notes; };
let car;
const version = async () => (await one('select version from gw_cars where id = $1', [car])).version;
const waiting = async (uid) => (await by(uid, 'my_inbox')).filter((r) => r.kind === 'wiring_access');
const updates = async (uid) => (await by(uid, 'my_updates')).items.filter((r) => r.app === 'gatorwire');

console.log('The team\'s wiring (134)');

await test('the migration finds Electrical and Powertrain by itself', async () => {
  const { r } = await one(`select value -> 'divisions' as r from app_settings where key = 'gatorwire'`);
  assert.deepEqual([...r].sort(), [DIV.electrical, DIV.powertrain]);
});
await test('…and doesn\'t fail where they are missing: then only Admins can give access', async () => {
  const bare = await freshDb();
  assert.deepEqual((await bare.query(`select value from app_settings where key = 'gatorwire'`)).rows[0].value, { divisions: [] });
  await bare.close();
});

await test('only those Chief Engineers and leads, and Admins, start a car', async () => {
  for (const [who, uid] of Object.entries(CANT)) await assert.rejects(by(uid, 'gw_start', `Car of ${who}`, null, 'file', null, text()), no('OS403'), who);
  await assert.rejects(by(guest, 'gw_start', 'Car G', null, 'blank', null, text()), no('OS403'));
  await assert.rejects(by(former, 'gw_start', 'Car F', null, 'blank', null, text()), no('OS403'));
  await assert.rejects(by(null, 'gw_start', 'Car X', null, 'blank', null, text()), no('42501'));
  const made = await by(elecLead, 'gw_start', '  Demo   Car 5 ', null, 'file', null, text());
  car = made.id;
  assert.deepEqual([made.version, made.counts], [1, { wires: 15, connectors: 4, items: 8, splices: 1 }]);
  assert.equal((await by(viewer, 'gw_home')).cars[0].name, 'Demo Car 5');
  await assert.rejects(by(powerCe, 'gw_start', 'demo car 5', null, 'blank', null, text()), no('OS412'));
});

await test('everyone on the team can look; guests, former members and signed-out visitors can\'t', async () => {
  for (const uid of Object.values(TEAM)) {
    assert.equal((await by(uid, 'gw_open', car, null)).text, text());
    assert.equal((await by(uid, 'gw_look', car)).version, 1);
    assert.equal((await by(uid, 'gw_history', car)).length, 1);
  }
  for (const uid of [guest, former]) {
    assert.deepEqual(await by(uid, 'gw_home'), { member: false });
    for (const call of [['gw_open', car, null], ['gw_look', car], ['gw_history', car]]) await assert.rejects(by(uid, ...call), no('OS403'), call[0]);
  }
  for (const call of [['gw_home'], ['gw_open', car, null], ['gw_look', car], ['gw_save', car, 1, text()], ['gw_ask', car, '']]) await assert.rejects(by(null, ...call), no('42501'), call[0]);
});
await test('nobody reads or writes the tables directly, Admins included', async () => {
  for (const t of ['gw_cars', 'gw_versions', 'gw_editors', 'gw_requests']) {
    for (const uid of [null, viewer, elecLead, admin]) await as(uid, async () => {
      await assert.rejects(db.query(`select * from ${t}`), no('42501'));
      await assert.rejects(db.query(`delete from ${t}`), no('42501'));
    });
  }
  await assert.rejects(as(viewer, () => db.query(`insert into gw_editors (user_id) values ($1)`, [viewer])), no('42501'));
});
await test('checking for changes is a few words, not the project', async () => {
  assert.ok(JSON.stringify(await by(viewer, 'gw_look', car)).length < 400);
});

await test('saving: refused for everyone without access, whatever they send', async () => {
  for (const [who, uid] of [...Object.entries(CANT), ['guest', guest], ['former', former]]) await assert.rejects(by(uid, 'gw_save', car, 1, text(wire('W-001', who))), no('OS403'), who);
  assert.equal(await version(), 1);
});
await test('the Electrical lead, the Powertrain Chief Engineer and Admins save', async () => {
  let v = 1;
  for (const [who, uid] of Object.entries(GIVERS)) {
    const r = await by(uid, 'gw_save', car, v, text(wire('W-001', who)));
    assert.equal(r.version, ++v);
  }
  assert.equal((await by(viewer, 'gw_home')).cars[0].by, 'Pia Powertrain');
});
await test('two people saving at once: the second is refused, nothing is written over, and it can save after merging', async () => {
  const v = await version();
  await by(elecLead, 'gw_save', car, v, text(wire('W-002', 'Eli was first')));
  await assert.rejects(by(powerCe, 'gw_save', car, v, text(wire('W-003', 'Pia was second'))), no('OS409'));
  const now = await by(powerCe, 'gw_open', car, null);
  assert.match(now.text, /Eli was first/);
  const merged = text((ds) => { wire('W-002', 'Eli was first')(ds); wire('W-003', 'Pia was second')(ds); });
  await by(powerCe, 'gw_save', car, now.version, merged);
  assert.equal((await by(viewer, 'gw_open', car, null)).text, merged);
  await assert.rejects(by(powerCe, 'gw_save', car, null, text()), no('OS409'));
  // The answer to a save got lost on the way and it's sent again: refused, and the page finds its own work there.
  await assert.rejects(by(powerCe, 'gw_save', car, now.version, merged), no('OS409'));
});
await test('a save with nothing new in it makes no version', async () => {
  const v = await version();
  const { text: t } = await by(elecLead, 'gw_open', car, null);
  assert.equal((await by(elecLead, 'gw_save', car, v, JSON.stringify({ ...JSON.parse(t), saved_at: 'later' }))).version, v);
});

await test('only a wiring project is accepted', async () => {
  const v = await version();
  const p = demoProject();
  const bad = [['', /nothing/], ['{', /isn't a GatorWire/], ['[]', /isn't a GatorWire/], ['{"a":1}', /isn't a GatorWire/], [JSON.stringify({ ...p, version: 2 }), /newer GatorWire/], ['{"a":"\\u0000"}', /isn't a GatorWire/],
    [JSON.stringify({ ...p, dataset: { ...p.dataset, links: undefined } }), /missing its links/], [JSON.stringify({ ...p, dataset: { ...p.dataset, parts: [{ name: 'x' }] } }), /no id/],
    [JSON.stringify({ ...p, dataset: { ...p.dataset, parts: ['x'] } }), /no id/], [JSON.stringify({ ...p, diagram: { drawio: 'x', svg: '<svg' } }), /no drawing/], [JSON.stringify({ ...p, dataset: 3 }), /no wiring/],
    [JSON.stringify({ ...p, more: 'x'.repeat(3 * 1024 * 1024) }), /too big/]];
  for (const [t, why] of bad) await assert.rejects(by(elecLead, 'gw_save', car, v, t), why);
  assert.equal(await version(), v);
});

await test('asking: one request at a time, seen by those Chief Engineers and leads in their Inbox, and nobody is emailed', async () => {
  const before = (await one('select count(*)::int as n from notification_outbox')).n;
  assert.deepEqual((await by(viewer, 'gw_home')).askable, ['Eli Electrical', 'Pia Powertrain']);
  const first = await by(viewer, 'gw_ask', car, '  Adding the new horn  ');
  assert.equal(first.state, 'waiting');
  assert.deepEqual(await by(viewer, 'gw_ask', car, 'again!'), first);
  assert.equal((await one('select count(*)::int as n from gw_requests')).n, 1);
  assert.deepEqual((await by(viewer, 'gw_home')).request, first);
  for (const uid of [elecLead, powerCe]) {
    const [line] = await waiting(uid);
    assert.deepEqual([line.title, line.note, line.href], ['Vic Viewer asks to edit the wiring', 'Adding the new horn', 'gatorwire/#access']);
  }
  for (const uid of [admin, mechLead, mechCe, viewer, granted, guest]) assert.deepEqual(await waiting(uid), []);   // Admins only when there's no Chief Engineer or lead to ask
  assert.equal((await by(admin, 'gw_home')).waiting, 1);
  assert.equal((await one('select count(*)::int as n from notification_outbox')).n, before);
  await assert.rejects(by(guest, 'gw_ask', car, ''), no('OS403'));
  await assert.rejects(by(former, 'gw_ask', car, ''), no('OS403'));
});
await test('only people who give access can answer; "not now" is told, and asking again waits three days', async () => {
  const [{ ask }] = await waiting(elecLead);
  for (const uid of [...Object.values(CANT), guest, former]) await assert.rejects(by(uid, 'gw_answer', ask, true), no('OS403'));
  await assert.rejects(by(null, 'gw_answer', ask, true), no('42501'));
  await by(powerCe, 'gw_answer', ask, false);
  await assert.rejects(by(elecLead, 'gw_answer', ask, true), no('OS409'));
  assert.deepEqual(await waiting(elecLead), []);
  assert.equal((await updates(viewer))[0].title, 'Editing the wiring: not now');
  assert.equal((await by(viewer, 'gw_home')).request.state, 'declined');
  await assert.rejects(by(viewer, 'gw_ask', car, 'please'), /Pia Powertrain said not now/);
  await assert.rejects(by(viewer, 'gw_save', car, await version(), text()), no('OS403'));
  await db.query(`update gw_requests set decided_at = now() - interval '4 days'`);
  assert.equal((await by(viewer, 'gw_ask', car, 'please')).state, 'waiting');
});
await test('allowed: told in their Inbox, can save, but can\'t give access on, start, rename or lock', async () => {
  const [{ ask }] = await waiting(elecLead);
  await by(elecLead, 'gw_answer', ask, true);
  const [line] = await updates(viewer);
  assert.deepEqual([line.title, line.note, line.unread], ['You can edit the wiring now', 'Eli Electrical gave you access in GatorWire.', true]);
  await by(viewer, 'my_updates_read', null);
  assert.equal((await updates(viewer))[0].unread, false);
  await by(viewer, 'gw_save', car, await version(), text(wire('W-004', 'Vic')));
  assert.equal((await by(viewer, 'gw_ask', car, '')).state, 'allowed');
  for (const call of [['gw_give', granted], ['gw_take', viewer], ['gw_access'], ['gw_start', 'Mine', null, 'blank', null, text()], ['gw_rename', car, 'Mine', null], ['gw_lock', car, true]]) {
    await assert.rejects(by(viewer, ...call), no('OS403'), call[0]);
  }
  await assert.rejects(by(viewer, 'gw_set_divisions', [DIV.mechanical]), no('OS403'));
});
await test('giving and taking away access', async () => {
  await assert.rejects(by(elecLead, 'gw_give', guest), /Only someone on the team/);
  await assert.rejects(by(elecLead, 'gw_give', former), /Only someone on the team/);
  await by(granted, 'gw_ask', car, '');
  await by(powerCe, 'gw_give', granted);
  await by(powerCe, 'gw_give', granted);
  assert.deepEqual(await waiting(elecLead), [], 'giving access answers the request');
  await by(granted, 'gw_save', car, await version(), text(wire('W-005', 'Gia')));
  const a = await by(elecLead, 'gw_access');
  assert.deepEqual([a.leads.map((p) => p.name), a.editors.map((p) => [p.name, p.by])], [['Eli Electrical', 'Pia Powertrain'], [['Gia Granted', 'Pia Powertrain'], ['Vic Viewer', 'Eli Electrical']]]);
  assert.deepEqual(a.people.map((p) => p.name), ['Mia Mechanical', 'Moe Mechanical'], 'only people on the team who can\'t edit yet');
  await by(elecLead, 'gw_take', viewer);
  await assert.rejects(by(viewer, 'gw_save', car, await version(), text()), no('OS403'));
  assert.match((await updates(viewer))[0].title, /can't edit the wiring any more/);
});
await test('leaving the team ends access, and coming back doesn\'t bring it back', async () => {
  await db.query(`delete from profile_roles where user_id = $1`, [granted]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'alumni')`, [granted]);
  await assert.rejects(by(granted, 'gw_save', car, await version(), text()), no('OS403'));
  await assert.rejects(by(granted, 'gw_open', car, null), no('OS403'));
  await db.query(`delete from profile_roles where user_id = $1`, [granted]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'member')`, [granted]);
  assert.equal((await by(granted, 'gw_home')).edit, false);
});
await test('a Chief Engineer or lead can edit only while they hold the role, in a division that counts', async () => {
  await db.query('delete from profile_roles where user_id = $1 and role = $2', [powerCe, ROLE.ce]);
  assert.equal((await by(powerCe, 'gw_home')).edit, false);
  await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [powerCe, ROLE.ce]);
  await db.query('update person_org set leads = false where user_id = $1', [elecLead]);
  assert.equal((await by(elecLead, 'gw_home')).edit, false);
  await db.query('update person_org set leads = true where user_id = $1', [elecLead]);
  assert.equal((await by(elecLead, 'gw_home')).give, true);
});
await test('an Admin changes which divisions count; nobody else can', async () => {
  await assert.rejects(by(elecLead, 'gw_set_divisions', [DIV.mechanical]), no('OS403'));
  await by(admin, 'gw_set_divisions', [DIV.mechanical]);
  assert.deepEqual([(await by(mechLead, 'gw_home')).give, (await by(mechCe, 'gw_home')).give, (await by(elecLead, 'gw_home')).give], [true, true, false]);
  await by(admin, 'gw_set_divisions', []);
  assert.deepEqual((await by(viewer, 'gw_home')).askable, ['Ada Admin'], 'nobody left to ask: the Admins');
  await by(viewer, 'gw_ask', car, 'hello');
  assert.equal((await waiting(admin)).length, 1);
  await by(admin, 'gw_set_divisions', [DIV.electrical, DIV.powertrain]);
  await by(elecLead, 'gw_answer', (await waiting(elecLead))[0].ask, false);
});

await test('a locked car can\'t be changed by anyone until it\'s unlocked', async () => {
  await by(elecLead, 'gw_lock', car, true);
  const v = await version();
  for (const uid of [elecLead, powerCe, admin]) await assert.rejects(by(uid, 'gw_save', car, v, text()), no('OS423'));
  const [first] = (await by(elecLead, 'gw_history', car)).slice(-1);
  await assert.rejects(by(admin, 'gw_restore', car, first.id, v), no('OS423'));
  assert.equal((await by(viewer, 'gw_look', car)).locked_by, 'Eli Electrical');
  await by(powerCe, 'gw_lock', car, false);
  await by(elecLead, 'gw_save', car, v, text(wire('W-006', 'unlocked')));
});

await test('the history says who and what, and an older version comes back as a new save', async () => {
  const list = await by(viewer, 'gw_history', car);
  assert.deepEqual([list.at(-1).kind, list.at(-1).summary, list.at(-1).by], ['file', 'Brought in from a file', 'Eli Electrical']);
  assert.match(list[0].summary, /^\d wires? changed$/);
  const v = await version();
  const old = list.at(-1);
  await assert.rejects(by(viewer, 'gw_restore', car, old.id, v), no('OS403'));
  await assert.rejects(by(elecLead, 'gw_restore', car, old.id, v - 1), no('OS409'));
  assert.equal((await by(elecLead, 'gw_restore', car, old.id, v)).version, v + 1);
  assert.equal((await by(viewer, 'gw_open', car, null)).text, text());
  const after = await by(viewer, 'gw_history', car);
  assert.equal(after.length, list.length + 1, 'the version it replaced is still there');
  assert.match(after[0].summary, /^Went back to the version from /);
  assert.equal((await by(viewer, 'gw_open', car, list[0].id)).text.includes('unlocked'), true);
});
await test('one person\'s quick saves are one line, unless a lot disappears', async () => {
  const lines = async () => (await by(elecLead, 'gw_history', car)).length;
  await by(elecLead, 'gw_save', car, await version(), text(wire('W-001', 'a')));
  const n0 = await lines();
  await by(elecLead, 'gw_save', car, await version(), text((ds) => { wire('W-001', 'b')(ds); wire('W-002', 'b')(ds); }));
  assert.equal(await lines(), n0);
  assert.equal((await by(elecLead, 'gw_history', car))[0].summary, '2 wires changed');
  await by(elecLead, 'gw_save', car, await version(), text((ds) => { ds.segments = ds.segments.slice(0, 3); }));
  assert.equal(await lines(), n0 + 1);
  assert.match((await by(elecLead, 'gw_history', car))[0].summary, /12 wires removed/);
  await by(elecLead, 'gw_save', car, await version(), text());
});
await test('the history doesn\'t grow without end, and keeps what matters', async () => {
  const v = await version();
  await db.query('update gw_versions set version = version + 5000 where car_id = $1', [car]);   // make room below
  await db.query('update gw_cars set version = $2 where id = $1', [car, v + 5000]);
  // two years of saves: 20 a day, the oldest first; one from long ago has a name
  await db.query(`insert into gw_versions (car_id, version, kind, name, body, counts, by_name, started_at, saved_at)
    select $1, i, 'edit', case when i = 25 then 'As raced' else '' end, 'x', '{}', 'Old Hand', t, t from generate_series(1, 4900) i cross join lateral (select now() - interval '735 days' + i * interval '72 minutes' * 3 as t) x`, [car]);
  await by(powerCe, 'gw_save', car, v + 5000, text(wire('W-009', 'after two years')));
  const kept = (await db.query('select version, name, kind, saved_at from gw_versions where car_id = $1 order by version desc', [car])).rows;
  assert.ok(kept.length < 340, `${kept.length} kept`);
  assert.ok(kept.some((r) => r.name === 'As raced'));
  assert.ok(kept.some((r) => r.kind === 'file'));
  const weekAgo = Date.now() - 7 * 864e5;
  assert.ok(kept.filter((r) => r.saved_at > weekAgo).length > 40, 'the last week is all there');
  await by(elecLead, 'gw_name_version', kept[1] && (await one('select id from gw_versions where car_id = $1 and version = $2', [car, kept[1].version])).id, 'Before testing');
  await assert.rejects(by(viewer, 'gw_name_version', 1, 'x'), no('OS403'));
});

await test('one car for each car cycle; renaming', async () => {
  const program = (await one(`insert into pm_programs (name, is_current) values ('Demo cycle', not exists (select 1 from pm_programs where is_current)) returning id`)).id;
  const next = await by(powerCe, 'gw_start', 'Demo Car 6', program, 'copy', car, text());
  assert.equal((await by(powerCe, 'gw_history', next.id))[0].summary, 'Copied from Demo Car 5');
  await assert.rejects(by(powerCe, 'gw_rename', car, 'Demo Car 5', program), no('OS412'));
  await assert.rejects(by(granted, 'gw_rename', car, 'Mine', null), no('OS403'));
  await by(powerCe, 'gw_rename', next.id, 'Demo Car Six', program);
  assert.ok((await by(viewer, 'gw_home')).cars.some((c) => c.name === 'Demo Car Six' && c.program === program));
});

if (process.argv.includes('--size')) {
  // A made-up project about as big as a real one: ~600 KB as a file.
  const p = demoProject();
  for (const k of ['segments', 'connectors', 'components', 'links']) p.dataset[k] = Array.from({ length: { segments: 420, connectors: 110, components: 90, links: 260 }[k] }, (_, i) => ({ ...p.dataset[k][i % p.dataset[k].length], id: `${k}-${i}`, notes: `Made-up note ${(i * 7919).toString(36)}` }));
  const shapes = (s, tag) => s.replace(tag, Array.from({ length: 460 }, (_, i) => s.slice(s.indexOf(tag === '</root>' ? '<object' : '<g'), s.indexOf(tag === '</root>' ? '</object>' : '</g>')).replace(/\d+/g, (d) => (Number(d) * (i + 3)) % 9973) + (tag === '</root>' ? '</object>' : '</g>')).join('') + tag);
  p.diagram.drawio = shapes(p.diagram.drawio, '</root>'); p.diagram.svg = shapes(p.diagram.svg, '</svg>');
  const t0 = Date.now();
  const big = await by(admin, 'gw_start', 'Big', null, 'file', null, JSON.stringify(p));
  const t1 = Date.now();
  p.dataset.segments[5].notes = 'changed';
  await by(elecLead, 'gw_save', big.id, 1, JSON.stringify(p));
  const s = await one('select octet_length(body)::int as raw, pg_column_size(body)::int as kept from gw_versions where car_id = $1 limit 1', [big.id]);
  console.log(`  as a file ${Math.round(JSON.stringify(p, null, 2).length / 1024)} KB, sent ${Math.round(s.raw / 1024)} KB, kept ${Math.round(s.kept / 1024)} KB; bring in ${t1 - t0} ms, save ${Date.now() - t1} ms`);
}

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
