/**
 * What the search finds since first-time users looked for it in vain, and who finds it (search_finds_more): the wiring of the current
 * car, for the people on the team; the topics of the CE Scope Map, for Chief Engineers and Admins only; and words that share
 * a beginning, wherever a record is linked. And what an AI hears about it.
 *
 *   node tests/searchFindsMore.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam } from './support/ai-team.mjs';
import { busyProject, demoProject } from './support/gatorwire-demo.mjs';
import { stem } from '../shared/find-words.js';
import { noPermission, notOpenTo } from '../shared/commands-list.js';
import { notOpen, notShown, rememberApps } from '../shared/remembered-apps.js';
import { APPS } from '../hub/apps.js';

const t = await aiTeam();
const { by, one, db } = t;
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack || err.message).split('\n').slice(0, 12).join('\n    ')}`);
    process.exitCode = 1;
  }
}

const admin = await t.person('Ada Admin', ['member', 'admin']);
const chief = await t.person('Cy Chief', ['member', 'ce']);
const lead = await t.person('Lee Lead', ['member', 'treasurer']);
const member = await t.person('Mo Member', ['member']);
const guest = await t.person('Gus Guest', ['guest'], { level: null });
const alum = await t.person('Al Alumni', ['alumni'], { level: null });
const gone = await t.person('Gia Gone', [], { level: null });
// the page asks for the wiring by itself (command-palette.js)
const found = (uid, q, kind, n = 5) => by(uid, kind === 'wiring' ? 'gw_search' : 'search_everything', q, n).then((r) => r.filter((x) => x.kind === kind));
const titles = (rows) => rows.map((r) => r.title);

const cars = {};
const start = async (name, project) => (cars[name] = (await by(admin, 'gw_start', name, null, 'file', null, JSON.stringify(project))).id);
await start('Demo Car 5', demoProject((ds) => { ds.segments[4].wire_label = 'BUS-A'; ds.connectors[2].name = 'Fan_plug'; }));

await test('wires, connectors, splices, items and boxes are found by name, with both ends of a wire', async () => {
  assert.deepEqual((await found(member, 'battery plug', 'wiring'))[0], { kind: 'wiring', id: 'J-001', title: 'Battery plug', sub: 'Connector · J-001' });
  // "CAN H" isn't CAN L, and the hole of the wire is in the line itself
  const can = await found(member, 'can h', 'wiring');
  assert.deepEqual(titles(can), ['Battery: CAN H → Battery plug: 3', 'Bulkhead plug: 1 → Dash: CAN H']);
  assert.deepEqual(titles(await found(member, 'CAN_H', 'wiring')), titles(can));
  assert.deepEqual(titles(await found(member, 'canh', 'wiring')), titles(can));
  assert.deepEqual(titles(await found(member, 'can high', 'wiring')), titles(can));
  // the words for what it is don't have to be in the name
  const cable = await found(member, 'battery cable', 'wiring');
  assert.ok(cable.length > 1 && cable.every((r) => r.sub.startsWith('Wire') && r.title.includes('Battery')), JSON.stringify(cable));
  assert.deepEqual((await found(member, 'fan connector', 'wiring')).map((r) => r.id), ['J-003']);
  assert.deepEqual((await found(member, 'fan plug', 'wiring')).map((r) => r.id)[0], 'J-003');
  assert.deepEqual((await found(member, 'lights', 'wiring')).map((r) => r.id)[0], 'JX-001');
  assert.deepEqual((await found(member, 'rear box', 'wiring')).map((r) => [r.id, r.sub]), [['ZONE-001', 'Box · ZONE-001']]);
  assert.deepEqual((await found(member, 'bus-a', 'wiring')).map((r) => r.sub), ['Wire · W-005 · BUS-A']);
  assert.deepEqual((await found(member, 'W-012', 'wiring')).map((r) => r.title), ['Lights splice: left → Left light: +']);
  assert.deepEqual(await found(member, 'handbrake', 'wiring'), []);
  // a common word: some of each, never more than asked for
  const battery = await found(member, 'battery', 'wiring');
  assert.equal(battery.length, 5);
  assert.deepEqual(titles(battery).slice(0, 2), ['Battery', 'Battery plug']);
  assert.ok(battery.some((r) => r.sub.startsWith('Wire')));
  assert.equal((await by(member, 'gw_search', 'battery', 1)).length, 1);
});

await test('everyone on the team finds the wiring; guests, alumni, former members and signed-out visitors find nothing', async () => {
  for (const uid of [admin, chief, lead, member]) assert.equal((await found(uid, 'bulkhead', 'wiring')).length, 5);
  for (const uid of [guest, alum, gone]) {
    for (const q of ['bulkhead', 'can h', 'battery']) assert.deepEqual(await found(uid, q, 'wiring'), []);
    assert.deepEqual(await by(uid, 'gw_search', 'bulkhead', 20), []);
  }
  await assert.rejects(by(null, 'search_everything', 'bulkhead', 5), /permission denied/);
  await assert.rejects(by(null, 'gw_search', 'bulkhead', 5), /permission denied/);
});

await test('it is the car everybody opens: this season\'s, else the newest with something in it; and only its newest version', async () => {
  await by(admin, 'gw_start', 'Just started', null, 'blank', null, null).catch(() => by(admin, 'gw_start', 'Just started', null, 'blank', null, JSON.stringify(demoProject((ds) => { for (const k of ['components', 'connectors', 'junctions', 'segments', 'links', 'enclosures']) ds[k] = []; }))));
  assert.equal((await found(member, 'battery plug', 'wiring'))[0]?.id, 'J-001');   // the empty one is newer
  const other = JSON.stringify(demoProject((ds) => { ds.connectors[0].name = 'Handover plug'; }));
  await by(admin, 'gw_save', cars['Demo Car 5'], (await one('select version from gw_cars where id = $1', [cars['Demo Car 5']])).version, other);
  assert.equal((await found(member, 'handover', 'wiring'))[0]?.title, 'Handover plug');
  assert.deepEqual((await found(member, 'battery plug', 'wiring')).filter((r) => r.title === 'Battery plug'), []);
  await start('Demo Car 6', demoProject((ds) => { ds.connectors[0].name = 'Newest plug'; }));
  assert.equal((await found(member, 'newest', 'wiring'))[0]?.title, 'Newest plug');
  const program = (await one(`insert into pm_programs (name, is_current) values ('Test cycle', true) returning id`)).id;
  await db.query('update gw_cars set program_id = $1 where id = $2', [program, cars['Demo Car 5']]);
  assert.deepEqual(titles(await found(member, 'newest', 'wiring')), []);
  assert.equal((await found(member, 'handover', 'wiring'))[0]?.title, 'Handover plug');
});

await test('topics of the CE Scope Map: only for Chief Engineers and Admins, by their name and the words in them', async () => {
  for (const uid of [chief, admin]) {
    const [x] = await found(uid, 'cockpit', 'topic');
    assert.ok(x && /cockpit/i.test(x.title), JSON.stringify(x));
    assert.ok(x.sub);
  }
  const topic = await one(`select id, body from scope_records where kind = 'topic' and body ->> 'owner' <> 'shared' order by id limit 1`);
  const owner = await one(`select coalesce(d.name, r.body ->> 'name') as name from scope_records r left join org_divisions d on d.id::text = r.body ->> 'division' where r.kind = 'division' and r.id = $1`, [topic.body.owner]);
  assert.deepEqual((await found(chief, topic.body.name, 'topic', 20)).find((x) => x.id === topic.id), { kind: 'topic', id: topic.id, title: topic.body.name, sub: owner.name });
  for (const uid of [lead, member, guest, alum, gone]) {
    for (const q of ['cockpit', 'driver', topic.body.name]) assert.deepEqual(await found(uid, q, 'topic', 20), [], q);
    assert.deepEqual(await by(uid, 'scope_search', 'cockpit', 20), []);
  }
  // for as long as they hold the role, and never a topic that was taken off
  await db.query(`update scope_records set body = body || '{"removed": true}' where id = $1 and kind = 'topic'`, [topic.id]);
  assert.ok(!(await found(chief, topic.body.name, 'topic', 20)).some((x) => x.id === topic.id));
  await db.query(`update scope_records set body = body - 'removed' where id = $1 and kind = 'topic'`, [topic.id]);
  await db.query(`delete from profile_roles where user_id = $1 and role = 'ce'`, [chief]);
  assert.deepEqual(await found(chief, 'cockpit', 'topic'), []);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'ce')`, [chief]);
});

await test('what the search found before is still there, first, with how it is doing', async () => {
  await db.query(`insert into requests (request_number, title, status, season, requester) values ('SG30-901', 'Battery box screws', 'Submitted', '2030', 'Mo Member')`);
  const r = await by(member, 'search_everything', 'battery', 5);
  assert.equal(r[0].kind, 'request');
  assert.equal(r[0].now.status, 'Submitted');
  assert.ok(!r.some((x) => x.kind === 'wiring'), 'a big drawing would keep all of it waiting');
  assert.deepEqual(await by(member, 'search_everything', 'x', 5), []);
});

await test('a drawing it can\'t read doesn\'t stop the rest of the search, nor of an AI\'s', async () => {
  const at = await one(`select v.id, v.body from gw_versions v join gw_cars c on c.id = v.car_id and c.version = v.version where c.id = $1`, [cars['Demo Car 5']]);
  await db.query(`update gw_versions set body = 'not json' where id = $1`, [at.id]);
  assert.deepEqual((await by(member, 'search_everything', 'battery box', 5)).map((x) => x.kind), ['request']);
  for (const body of ['not json', '{"dataset": {"components": [1, "x", null], "segments": [{"end_a": 5}]}}', '{"dataset": 7}']) {
    await db.query(`update gw_versions set body = $2 where id = $1`, [at.id, body]);
    const r = await t.tool(member, 'search', { q: 'battery box' });
    assert.deepEqual([r.error, r.data?.results?.length, r.data?.wiring], [undefined, 1, undefined], body);
  }
  await db.query(`update gw_versions set body = $2 where id = $1`, [at.id, at.body]);
});

// ---- words that share a beginning ----
const WORDS = 'weld welding welded welds welder modules module batteries battery cable cables testing tests test motor motors motion wiring wires wire brakes braking brake mounted mounting mount arrival approvals approving orders ordered ordering stopped stopping planning planner a an can fuse fuses used uses assembly assemblies installations installation final'.split(' ');
await test('the database cuts words the same way as the page (os_stem, find-words.js)', async () => {
  for (const w of WORDS) assert.equal((await one('select os_stem($1) as s', [w])).s, stem(w), w);
});

const div = (await one(`insert into org_divisions (name) values ('Shop') returning id`)).id;
const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Low Voltage') returning id`, [div])).id;
const space = await one('select id, key from pm_projects where subsystem_id = $1', [sub]);
const type = (await one(`select id from pm_types where project_id = $1 and archived_at is null and name = 'Task'`, [space.id])).id;
const item = async (title) => by(admin, 'pm_create_item', crypto.randomUUID(), JSON.stringify({ project_id: space.id, type_id: type, title }));
for (const title of ['Clean up the welding corner', 'Weld modules 5 to 8', 'Weld the brackets', 'Charge the batteries', 'Order motion sensors', 'Unwelded frame', 'Mount the motor']) await item(title);
const linked = (uid, q, kind = 'item') => by(uid, 'os_link_search', kind, q).then(titles);

await test('"welding" finds "Weld modules 5 to 8", under what has the word itself', async () => {
  const r = await linked(member, 'welding');
  assert.equal(r[0], 'Clean up the welding corner');
  assert.deepEqual(r.slice(1).sort(), ['Weld modules 5 to 8', 'Weld the brackets']);
  assert.deepEqual(await linked(member, 'welded module'), ['Weld modules 5 to 8']);        // every word has to fit
  assert.deepEqual(await linked(member, 'battery'), ['Charge the batteries']);
  assert.deepEqual(await linked(member, 'motors'), ['Mount the motor']);                 // "mot" alone is too little: no "motion"
  assert.deepEqual(await linked(member, `${space.key}-2`), ['Weld modules 5 to 8']);
  assert.deepEqual(await linked(member, ''), []);
  assert.deepEqual(await linked(member, '%'), []);
  // the other kinds of record go the same way
  assert.deepEqual(await linked(member, 'battery screwing', 'order'), ['Battery box screws']);
});

await test('and nobody finds an item by it that they couldn\'t find before', async () => {
  await db.query(`update pm_projects set visibility = 'private' where id = $1`, [space.id]);
  assert.deepEqual(await linked(member, 'welding'), []);
  assert.ok((await linked(admin, 'welding')).length > 1);
  await db.query(`update pm_projects set visibility = 'team' where id = $1`, [space.id]);
  for (const uid of [guest, alum, gone]) await assert.rejects(by(uid, 'os_link_search', 'item', 'welding'), /accepted team members/);
});

// ---- an AI ----
await test('an AI\'s search says that wiring fits and where to ask, its name as a field of its own; the rest of the answer is as it was', async () => {
  const r = (await t.tool(member, 'search', { q: 'can h' })).data;
  assert.deepEqual(r.wiring, { name: 'Battery: CAN H → Handover plug: 3', what: 'Wire · W-005', more: 'look_up gatorwire_find' });
  assert.ok(!JSON.stringify(r).includes('"kind":"wiring"'));
  assert.ok(JSON.stringify(r.wiring).length < 240);
  assert.equal((await t.tool(member, 'search', { q: 'welding' })).data.wiring, undefined);
  assert.equal((await t.tool(member, 'search', { q: 'battery', app: 'orders' })).data.wiring, undefined);
  // left out for AIs by the team: not a word about it
  const was = (await one(`select value from app_settings where key = 'ai'`)).value;
  await db.query(`update app_settings set value = value || '{"apps_off": ["gatorwire"]}' where key = 'ai'`);
  assert.equal((await t.tool(member, 'search', { q: 'can h' })).data.wiring, undefined);
  assert.ok((await found(member, 'can h', 'wiring')).length);   // the person themself still finds it
  await db.query(`update app_settings set value = $1 where key = 'ai'`, [was]);
  // topics: the ability "scope_map" is the place, for everybody's AI; the search doesn't offer the map to a member's
  assert.ok(!/scope|topic/i.test(JSON.stringify((await t.tool(member, 'search', { q: 'cockpit' })).data)));
});

// ---- "You don't have permission to view …" ----
await test('the search says so for an app of the menu that this person can\'t open, by its name or an everyday word, and for nothing else', async () => {
  const perms = async (role) => new Set((await db.query(`select permission from role_permissions where role = any($1)`, [['member', role]])).rows.map((r) => r.permission));
  const may = {};
  for (const role of ['member', 'treasurer', 'ce', 'admin']) { const set = await perms(role); may[role] = (p) => set.has(p); }
  // as the home screen does it: the admins' settings, what this person sees by them, and what is remembered of that
  const kept = {};
  globalThis.localStorage = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
  const home = (role, cards = {}) => {
    const all = APPS.map((a) => ({ ...a, name: cards[a.id]?.name || a.name }));
    const allowed = (c) => !Array.isArray(c.access) ? c.access !== 'nobody' : c.access.some((p) => may[role](p));
    const sees = (c) => ({ hidden: false, everyone: true, signedIn: true, roles: (cards[c.id]?.roles || []).includes(role) })[cards[c.id]?.show] ?? allowed(c);
    rememberApps(all.filter(sees), [], null, all.filter((c) => !sees(c) && allowed(c)).map((c) => c.id), notShown(all, { cards }, sees));
  };
  assert.deepEqual(notOpenTo('finances', may.member, APPS, notOpen()), [], 'the home screen was never opened here');
  kept['onesolar:apps'] = '{"apps":[],"hidden":[]}';   // remembered before this update
  assert.deepEqual(notOpenTo('finances', may.member, APPS, notOpen()), []);
  const no = (role, q, cards) => { home(role, cards); return notOpenTo(q, may[role], APPS, notOpen()); };
  for (const q of ['finances', 'Finance', 'budget', 'the budget', 'fina', 'money']) assert.deepEqual(no('member', q), ['Finances'], q);
  assert.deepEqual(no('member', 'sponsors'), ['Sponsors']);
  assert.deepEqual(no('member', 'admin'), ['Admin']);
  for (const role of ['treasurer', 'ce', 'admin']) assert.deepEqual(no(role, 'budget'), [], role);
  // what can be opened, what isn't an app, words about a record, and a few letters: nothing
  for (const q of ['orders', 'workbench', 'inventory', 'gatorwire', 'events', 'evals', 'budget for the brakes', 'finances mo member', 'SG30-901', 'fin', 'bu', '', 'the']) assert.deepEqual(no('member', q), [], q);
  // the Vault is on hold: never named, to anybody, not even with the words of its name
  for (const role of Object.keys(may)) for (const q of ['vault', 'plm vault', 'plm', 'plm vault finances']) assert.ok(!no(role, q).some((x) => /vault/i.test(x)), `${role}: ${q}`);
  // an Admin took it off this person's home screen: not a word, also to somebody who couldn't open it anyway
  for (const show of [{ show: 'hidden' }, { show: 'roles', roles: ['treasurer'] }, { show: 'nobody' }]) {
    assert.deepEqual(no('member', 'finances', { finances: show }), [], show.show);
    assert.deepEqual(no('member', 'budget', { finances: { ...show, name: 'Money box' } }), []);
  }
  assert.ok(!kept['onesolar:apps'].includes('Money box'), 'and its name isn\'t kept in the browser');
  assert.deepEqual(no('member', 'sponsors', { finances: { show: 'hidden' } }), ['Sponsors']);
  // called something else by an Admin: that name, found by both
  for (const q of ['treasury', 'finances']) assert.deepEqual(no('member', q, { finances: { name: 'Treasury' } }), ['Treasury'], q);
  assert.equal(noPermission('Finances'), "You don't have permission to view Finances. If you think you should, ask an Admin.");
});

await test('a big car: still quick', async () => {
  await by(admin, 'gw_save', cars['Demo Car 5'], (await one('select version from gw_cars where id = $1', [cars['Demo Car 5']])).version, JSON.stringify(busyProject(9, 7)));
  const big = JSON.parse((await one(`select v.body from gw_versions v join gw_cars c on c.id = v.car_id and c.version = v.version where c.id = $1`, [cars['Demo Car 5']])).body);
  const ds = big.dataset, times = 10;
  for (const list of ['components', 'connectors', 'junctions', 'segments']) ds[list] = Array.from({ length: times }, (_, i) => ds[list].map((r) => JSON.parse(JSON.stringify(r).replace(/"((?:C|J|W|JX)-\w+)"/g, `"$1x${i}"`)))).flat();
  big.diagram.svg += ' '.repeat(10) + 'x'.repeat(800_000);
  await db.query(`update gw_versions set body = $2 where car_id = $1 and version = (select version from gw_cars where id = $1)`, [cars['Demo Car 5'], JSON.stringify(big)]);
  for (const [who, uid] of [['member', member], ['Chief Engineer', chief]]) for (const q of ['plug', 'can h', 'big plug', 'cockpit']) {
    const a = performance.now();
    await by(uid, 'search_everything_143', q, 5);
    const b = performance.now();
    await by(uid, 'search_everything', q, 5);
    const c = performance.now();
    await by(uid, 'gw_search', q, 5);
    const d = performance.now();
    console.log(`    ${who}, ${q}: ${Math.round(b - a)} ms before, ${Math.round(c - b)} ms now, the wiring ${Math.round(d - c)} ms by itself (${ds.segments.length} wires, ${ds.connectors.length} connectors)`);
    assert.ok(d - c < 3000);
  }
});

console.log(`${passed} passed`);
