/**
 * The CE Scope Map in one.solar (migration 162): everything the old page said arrived word for word, who may look and who may
 * change it, the history, taking changes back, two people at once, telling the other Chief Engineers, and its drawing.
 *
 *   node tests/scopeMap.test.mjs
 *
 * tests/support/scope-map-old.json is what scope-map/index.html had in it before 162 (its empty parts left out).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';
import { doing, keptOf, CES, regionAt, regions, tidy, nearest, widthOf } from '../orders/js/scope/shape.js';
import { readOld, differs } from '../orders/js/scope/oldCopy.js';

const old = JSON.parse(readFileSync(new URL('support/scope-map-old.json', import.meta.url), 'utf8'));
const uuid = (a, b) => `${a}0000000-0000-0000-0000-${String(b).padStart(12, '0')}`;
// The site's own divisions exist when 162 runs, written a little differently.
const DIV = { aero: uuid(1, 1), vd: uuid(1, 2), powertrain: uuid(1, 3), electrical: uuid(1, 4) };
const SUB = { pack: uuid(2, 1), motor: uuid(2, 2), telemetry: uuid(2, 3), gone: uuid(2, 4) };
const db = await freshDb({ before: async (d, file) => {
  if (!/_scope_map\.sql$/.test(file)) return;
  await d.exec(`insert into org_divisions (id, name, sort) values ('${DIV.aero}', 'Aerostructures', 1), ('${DIV.vd}', 'Vehicle dynamics ', 2), ('${DIV.powertrain}', 'Powertrain', 3), ('${DIV.electrical}', 'Electrical', 4);
    insert into org_subsystems (id, division_id, name, sort) values ('${SUB.pack}', '${DIV.powertrain}', 'Battery Pack', 1), ('${SUB.motor}', '${DIV.powertrain}', 'motor', 2), ('${SUB.telemetry}', '${DIV.electrical}', 'Telemetry', 3);
    insert into org_subsystems (id, division_id, name, sort, archived_at) values ('${SUB.gone}', '${DIV.powertrain}', 'Solar Array', 4, now());`);
} });

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 14).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const rows = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p) => (await rows(q, p))[0];
/** As this person on the website, or (ai) through an AI's sign-in. */
async function as(uid, fn, ai = false) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid || '', JSON.stringify({ sub: uid || undefined, ...(ai ? { client_id: 'claude' } : {}) })]);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)`);
  }
}
const call = async (fn, args) => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, args));
const code = (c, words) => (err) => (assert.equal(err.code, c, err.message), words && assert.match(err.message, words), true);
let n = 0;
async function person(name, roles, places = []) {
  const id = uuid(0, ++n);
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  await db.query('delete from person_org where user_id = $1', [id]);
  for (const [i, p] of places.entries()) await db.query('insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, $4, $5)', [id, p.div, p.sub ?? null, i === 0, !!p.leads]);
  return id;
}
const ROLE = await one(`select eval_seed_key('subsystem_lead') as lead, eval_seed_key('ce') as ce`);
const admin = await person('Ada Admin', ['admin']);
const ptCe = await person('Pia Powertrain', ['member', ROLE.ce], [{ div: DIV.powertrain }]);
const elCe = await person('Eli Electrical', ['member', ROLE.ce], [{ div: DIV.electrical, sub: SUB.telemetry }]);
const vdCe = await person('Vera Dynamics', ['member', ROLE.ce], [{ div: DIV.vd }]);
const lead = await person('Lou Lead', ['member', ROLE.lead], [{ div: DIV.powertrain, sub: SUB.pack, leads: true }]);
const member = await person('Mo Member', ['member'], [{ div: DIV.powertrain, sub: SUB.pack }]);
const guest = await person('Gus Guest', ['guest']);
const former = await person('Fin Former', ['alumni']);
const EDIT = { admin, ptCe, elCe }, LOOK = { lead, member }, OUT = { guest, former, 'signed out': null };

const home = (uid = admin) => by(uid, 'scope_home');
const get = async (id, uid) => (await home(uid)).records.find((r) => r.id === id && r.kind === 'topic');
const save = (uid, id, set, was = {}, kind = 'topic') => by(uid, 'scope_save', kind, id, set, was);
const add = async (uid, body) => (await by(uid, 'scope_add', { name: 'Horn', owner: 'electrical', region: 'electrical', x: 1000, y: 600, ...body }));
const told = async (uid) => (await by(uid, 'my_updates')).items.filter((r) => r.app === 'scope').map((r) => r.title);

console.log('CE Scope Map');

// The old page: 27 topics of their own and 26 where circles meet ("ref" is one of the first, named again).
const places = old.interfaces.map((f) => ({ ...f, id: f.id === 'all-domains' ? 'all' : f.id }));
const oldTopics = [...old.systems.map((t) => ({ ...t, region: t.vennRegion })), ...places.flatMap((f) => f.items.filter((i) => !i.ref).map((t) => ({ ...t, region: f.id })))];

await test('everything the old page said arrived, word for word', async () => {
  const { records } = await home();
  const of = (kind) => records.filter((r) => r.kind === kind);
  assert.deepEqual([oldTopics.length, places.length, old.chiefEngineers.length, oldTopics.filter((t) => t.flag).length], [53, 7, 4, 5]);
  assert.deepEqual([of('topic').length, of('rule').length, of('division').length], [53, 7, 4]);
  for (const t of oldTopics) {
    const b = (await one(`select body from scope_records where kind = 'topic' and id = $1`, [t.id])).body;
    const does = Object.fromEntries(CES.map((c) => [c, b[`does.${c}`] || []]).filter(([, v]) => v.length));
    assert.deepEqual({ name: b.name, short: b.short, owner: b.owner, region: b.region, about: b.about, notes: b.notes, confirm: b.confirm, does },
      { name: t.name, short: t.shortName || '', owner: t.primaryCE, region: t.region, about: t.description || '', notes: t.notes || '', confirm: t.flag || '',
        does: Object.fromEntries(Object.entries(t.responsibilities || {}).filter(([, v]) => v.length)) }, t.id);
    assert.deepEqual([...b.helps].sort(), t.primaryCE === 'shared' ? [] : [...(t.supportingCEs || [])].sort(), `${t.id}: who helps`);   // "shared" is all four already
  }
  for (const f of places) {
    const { body: b } = of('rule').find((r) => r.id === f.id);
    assert.deepEqual({ name: b.name, about: b.about, rule: b.rule, notes: b.notes }, { name: f.name, about: f.description, rule: f.ownershipRule, notes: f.notes || '' }, f.id);
  }
  for (const c of old.chiefEngineers) {
    const { body: b } = of('division').find((r) => r.id === c.id);
    assert.deepEqual({ name: b.name, color: b.color, tagline: b.tagline, mission: b.mission }, { name: c.shortName, color: { aero: '#0021a5', vd: '#fa4616', powertrain: '#9a4fd6', electrical: '#f5c400' }[c.id], tagline: c.tagline, mission: c.mission }, c.id);
  }
  assert.ok(of('topic').every((r) => !r.body.checked), 'preliminary: nobody has checked anything yet');
});

await test('it is linked to the real divisions and subsystems, and the Chief Engineers come from People', async () => {
  const h = await home(ptCe);
  assert.deepEqual(Object.fromEntries(h.records.filter((r) => r.kind === 'division').map((r) => [r.id, r.body.division])), DIV);
  assert.deepEqual(h.records.find((r) => r.id === 'battery-pack').body.subs, [SUB.pack]);
  assert.deepEqual(h.records.find((r) => r.id === 'solar-array').body.subs, [], 'an archived subsystem isn\'t linked');
  assert.deepEqual(Object.fromEntries(Object.entries(h.chiefs).map(([k, v]) => [k, v.map((p) => p.name)])), { aero: [], vd: ['Vera Dynamics'], powertrain: ['Pia Powertrain'], electrical: ['Eli Electrical'] });
  assert.deepEqual([h.mine, h.edit, (await home(member)).mine, (await home(member)).edit], [['powertrain'], true, ['powertrain'], false]);
});

await test('the team looks, only Chief Engineers and Admins change it, and nobody else gets anything', async () => {
  const x = await add(admin, { name: 'Try-out' });
  const change = (await save(admin, x.id, { notes: 'one' })).change;
  const CHANGES = [['scope_save', 'topic', x.id, { notes: 'x' }, { notes: 'one' }], ['scope_add', { name: 'Y', owner: 'vd', region: 'vd', x: 300, y: 600 }], ['scope_remove', x.id], ['scope_check', x.id, true, 2], ['scope_places', { [x.id]: [990, 600] }], ['scope_undo', change, false]];
  const LOOKS = [['scope_home'], ['scope_changes', null, null]];
  for (const [who, id] of Object.entries({ ...EDIT, ...LOOK })) for (const c of LOOKS) assert.ok(await by(id, ...c), who);
  for (const [who, id] of Object.entries(LOOK)) for (const c of CHANGES) await assert.rejects(by(id, ...c), code('OS403', /Only Chief Engineers and Admins/), `${who}: ${c[0]}`);
  for (const [who, id] of Object.entries(OUT)) for (const c of [...LOOKS, ...CHANGES]) await assert.rejects(by(id, ...c), (e) => ['OS403', '42501'].includes(e.code), `${who}: ${c[0]}`);
  // an AI signed in as any of them, around its own tools
  for (const [who, id] of Object.entries({ ...EDIT, ...LOOK })) for (const [fn, ...args] of [...LOOKS, ...CHANGES]) await assert.rejects(as(id, () => call(fn, args), true), code('OS403'), `${who}'s AI: ${fn}`);
  for (const t of ['scope_records', 'scope_history']) for (const id of [admin, member, guest, null]) await assert.rejects(as(id, () => rows(`select * from ${t}`)), code('42501'), t);
  for (const id of [admin, member]) await assert.rejects(as(id, () => rows(`select scopex_put('topic', 'motor', '{}', 'x', null)`)), code('42501'));
  // each of the three can
  for (const id of Object.values(EDIT)) assert.ok((await save(id, x.id, { notes: `by ${id}` }, { notes: (await get(x.id)).body.notes })).change);
  // a role that ends, ends this at once
  await db.query('delete from profile_roles where user_id = $1 and role = $2', [elCe, ROLE.ce]);
  await assert.rejects(save(elCe, x.id, { notes: 'late' }), code('OS403'));
  await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [elCe, ROLE.ce]);
  await by(admin, 'scope_remove', x.id);
});

await test('the search has it only for who can change it, and an AI reaches it only through its own doors, which check the person', async () => {
  const doors = ['ai_scope_changes', 'ai_scope_do', 'ai_scope_edits', 'ai_scope_map', 'ai_scope_records'];
  // what reads its tables or the closed functions: the doors, and nothing else outside the page's own functions
  const src = (await rows(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname !~ '^scopex?_' and prosrc ~ '\\m(scope_(records|history|home|changes)|scopex_[a-z_]+)\\M'`)).map((r) => r.proname);
  assert.deepEqual(src.sort(), [...doors, 'division_colors'].sort(), 'the doors for AIs, and the divisions\' colors (165)');
  for (const r of await rows(`select proname, provolatile v, prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^ai_scope_'`)) {
    assert.ok(doors.includes(r.proname), r.proname);
    assert.match(r.prosrc, r.proname === 'ai_scope_edits' ? /scopex_edits\(auth\.uid\(\)\)/ : /is_member\(auth\.uid\(\)\)/, `${r.proname} checks the person`);
    if (r.proname === 'ai_scope_do') assert.match(r.prosrc, /if not scopex_edits\(auth\.uid\(\)\) then raise/, 'changes are for Chief Engineers and Admins');
    else assert.equal(r.v, 's', `${r.proname} is stable: the database lets it change nothing`);
  }
  // the search asks one function, which answers only Chief Engineers and Admins, and never an AI (who finds what: searchFindsMore.test.mjs)
  const [{ prosrc: found }] = await rows(`select prosrc from pg_proc where oid = 'scope_search(text,int)'::regprocedure`);
  assert.match(found, /ai_client\(\) is not null/);
  assert.match(found, /not scopex_edits\(auth\.uid\(\)\)/);
  assert.deepEqual(await by(member, 'scope_search', 'steering', 5), []);
  assert.equal((await by(ptCe, 'scope_search', 'steering', 5))[0].id, 'steering');
  // the abilities have no rights of their own, and nothing else for AIs or the search knows it
  assert.deepEqual(await rows(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^aix_' and prosecdef`), []);
  assert.deepEqual(await rows(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^(ai|search)_' and proname !~ '^ai_scope_' and replace(replace(replace(prosrc, 'ai_scope_map', ''), '"scope_map"', ''), case when proname = 'search_everything' then 'scope_search(' else '-' end, '') ~ 'scope(x_|_[a-ln-z])'`), []);
});

await test('every change is in the history with who, when, before and after, and can be taken back', async () => {
  const t = await add(ptCe, { name: 'Fuse box', owner: 'powertrain', region: 'powertrain', x: 900, y: 300, about: 'Holds the fuses.', 'does.powertrain': ['Pick the fuses', ' Label them ', ''], links: ['https://example.com/fuses'] });
  let b = (await get(t.id)).body;
  assert.deepEqual([b['does.powertrain'], b.links, b.about], [['Pick the fuses', 'Label them'], ['https://example.com/fuses'], 'Holds the fuses.']);
  const c = await save(ptCe, t.id, { notes: 'Next to the pack.', owner: 'electrical', helps: ['powertrain', 'electrical', 'powertrain'] }, { notes: '', owner: 'powertrain', helps: [] });
  b = (await get(t.id)).body;
  assert.deepEqual([b.owner, b.helps, b.notes], ['electrical', ['powertrain'], 'Next to the pack.'], 'the owner doesn\'t also help');
  const [h, first] = await by(member, 'scope_changes', null, t.id);
  assert.deepEqual([h.id, h.by, h.text, h.before.owner, h.after.owner, first.text], [c.change, 'Pia Powertrain', 'Fuse box: changed who owns it, who helps, the notes', 'powertrain', 'electrical', 'Added Fuse box']);
  assert.ok(Date.now() - new Date(h.at) < 60_000);
  assert.deepEqual(Object.keys(h.before).sort(), ['helps', 'notes', 'owner'], 'only what changed');
  await by(elCe, 'scope_undo', c.change, false);
  b = (await get(t.id)).body;
  assert.deepEqual([b.owner, b.helps, b.notes, b.about], ['powertrain', [], '', 'Holds the fuses.']);
  const after = await by(member, 'scope_changes', null, t.id);
  assert.deepEqual([after[0].text, after[0].back, after[0].by, after[1].undone_by], ['Took back: Fuse box: changed who owns it, who helps, the notes', true, 'Eli Electrical', 'Eli Electrical']);
  await assert.rejects(by(admin, 'scope_undo', c.change, false), code('OS409', /already took this back/));
  await assert.rejects(by(admin, 'scope_undo', after[0].id, false), /can't be taken back/);
  // removed, and back
  const gone = await by(admin, 'scope_remove', t.id);
  assert.equal(await get(t.id), undefined);
  await assert.rejects(save(admin, t.id, { notes: 'x' }), code('OS409', /removed this/));
  await by(ptCe, 'scope_undo', gone.change, false);
  assert.equal((await get(t.id)).body.name, 'Fuse box');
  // taking back the adding takes it off
  await by(ptCe, 'scope_undo', t.change, false);
  assert.equal(await get(t.id), undefined);
  // the same text again is no change
  assert.equal((await save(admin, 'motor', { name: (await get('motor')).body.name })).change, null);
  // the line that says the old page moved in stays
  const start = await one(`select id from scope_history where kind = 'start' order by id limit 1`);
  await assert.rejects(by(admin, 'scope_undo', start.id, true), /can't be taken back/);
});

await test('taking back an older change leaves newer ones alone, or takes back the ones on the same part, asked first', async () => {
  const t = await add(admin, { name: 'Wheel nut', owner: 'vd', region: 'vd', x: 350, y: 560, notes: 'A', about: 'one' });
  const c1 = (await save(admin, t.id, { notes: 'B' }, { notes: 'A' })).change;
  const c2 = (await save(vdCe, t.id, { about: 'two' }, { about: 'one' })).change;
  await by(admin, 'scope_undo', c1, false);   // another part: nothing to ask
  assert.deepEqual([(await get(t.id)).body.notes, (await get(t.id)).body.about], ['A', 'two']);
  const c3 = (await save(admin, t.id, { notes: 'C' }, { notes: 'A' })).change;
  const c4 = (await save(vdCe, t.id, { notes: 'D', short: 'Nut' }, { notes: 'C', short: '' })).change;
  await assert.rejects(by(admin, 'scope_undo', c3, false), code('OS409', /changed again/));
  await by(admin, 'scope_undo', c3, true);
  const b = (await get(t.id)).body;
  assert.deepEqual([b.notes, b.short, b.about], ['A', '', 'two']);
  const list = await by(admin, 'scope_changes', null, t.id);
  assert.match(list[0].text, /and one later change$/);
  assert.deepEqual([c3, c4, c2].map((id) => !!list.find((h) => h.id === id).undone), [true, true, false]);
  await by(admin, 'scope_remove', t.id);
  await assert.rejects(by(admin, 'scope_undo', c2, false), /Take that back first/);
});

await test('two people at once: different parts both arrive, the same part is refused and nothing is lost', async () => {
  const t = await add(admin, { name: 'Mirror', owner: 'aero', region: 'aero', x: 420, y: 200, notes: 'start', about: 'start' });
  await save(ptCe, t.id, { notes: 'from Pia' }, { notes: 'start' });
  await save(elCe, t.id, { about: 'from Eli' }, { about: 'start' });   // Eli's page still shows the old notes
  await assert.rejects(save(elCe, t.id, { notes: 'from Eli', short: 'M' }, { notes: 'start', short: '' }), code('OS409', /changed the notes at the same time/));
  let b = (await get(t.id)).body;
  assert.deepEqual([b.notes, b.about, b.short || ''], ['from Pia', 'from Eli', '']);
  await save(elCe, t.id, { notes: 'from Pia' }, { notes: 'start' });   // both typed the same
  await save(elCe, t.id, { notes: 'from both' }, { notes: 'from Pia' });
  b = (await get(t.id)).body;
  assert.equal(b.notes, 'from both');
  await by(admin, 'scope_remove', t.id);
});

await test('"checked" is for the words somebody read: it goes when they change, comes back with Undo, and can be taken off', async () => {
  const t = await get('motor');
  await by(ptCe, 'scope_check', 'motor', true, t.version);
  assert.equal((await get('motor')).body.checked.by, 'Pia Powertrain');
  await save(elCe, 'motor', { x: t.body.x + 5 }, { x: t.body.x });
  assert.ok((await get('motor')).body.checked, 'a moved label is still checked');
  const c = (await save(elCe, 'motor', { notes: 'New words' }, { notes: t.body.notes })).change;
  assert.equal((await get('motor')).body.checked, null);
  await assert.rejects(by(ptCe, 'scope_check', 'motor', true, t.version), code('OS409', /Read it again/));
  await by(ptCe, 'scope_undo', c, false);
  assert.equal((await get('motor')).body.checked.by, 'Pia Powertrain');
  await by(elCe, 'scope_check', 'motor', false, 0);
  assert.equal((await get('motor')).body.checked, null);
});

await test('labels: moved one at a time or all at once, and back', async () => {
  const [a, b] = [(await get('motor')).body, (await get('telemetry')).body];
  const move = await by(admin, 'scope_places', { motor: [900, 300], telemetry: [1000, 640], nobody: [1, 1] });
  assert.deepEqual([(await get('motor')).body.x, (await get('telemetry')).body.x], [900, 1000]);
  await save(elCe, 'telemetry', { x: 1010 }, { x: 1000 });
  await by(admin, 'scope_undo', move.change, false);
  assert.deepEqual([(await get('motor')).body.x, (await get('telemetry')).body.x], [a.x, 1010], 'the one Eli moved afterwards stays');
  await assert.rejects(by(admin, 'scope_undo', move.change, false), code('OS409'));
  await save(admin, 'telemetry', { x: b.x, y: b.y }, { x: 1010, y: 640 });
  assert.equal((await by(admin, 'scope_places', { motor: [a.x, a.y] })).change, null);
});

await test('the other Chief Engineers on a topic are told, once per topic; nobody is told of a moved label', async () => {
  await db.query(`delete from os_notices where kind = 'scope'`);
  const t = await add(ptCe, { name: 'Brake light', owner: 'electrical', region: 'electrical', helps: ['vd'] });
  await save(ptCe, t.id, { notes: 'Red' }, { notes: '' });
  assert.deepEqual([await told(elCe), await told(vdCe), await told(ptCe), await told(admin), await told(member)], [['CE Scope Map: Brake light: changed the notes'], ['CE Scope Map: Brake light: changed the notes'], [], [], []]);
  await db.query(`delete from os_notices where kind = 'scope'`);
  await save(ptCe, t.id, { x: 1005 }, { x: 1000 });
  assert.deepEqual(await told(elCe), []);
  await save(elCe, 'powertrain', { tagline: 'Everything that moves the car' }, { tagline: old.chiefEngineers.find((c) => c.id === 'powertrain').tagline }, 'division');
  assert.deepEqual([await told(ptCe), await told(elCe)], [['CE Scope Map: Powertrain: changed the short text'], []]);
  await by(admin, 'scope_remove', t.id);
  // the notices of the other apps are still there
  const ev = (await db.query(`insert into ev_events (title, starts_at, ends_at) values ('Moved one', now() + interval '3 days', now() + interval '3 days 1 hour') returning id`)).rows[0].id;
  await db.query(`insert into os_notices (user_id, kind, ref_id, title, body) values ($1, 'event_moved', $2, '', 'another time')`, [elCe, ev]);
  assert.ok((await by(elCe, 'my_updates')).items.some((r) => r.app === 'events' && r.kind === 'moved'));
});

await test('what can\'t be right is refused: other links, colors, places, owners, long texts, unknown parts', async () => {
  const no = (set, why, kind = 'topic', id = 'motor') => assert.rejects(save(admin, id, set, {}, kind), why, JSON.stringify(set).slice(0, 60));
  for (const l of ['javascript:alert(1)', 'data:text/html,x', '//example.com', 'https://x.com/"onclick', 'http://a b', 'ftp://x.com', ' JavaScript:x']) await no({ links: [l] }, /isn't a web address/);
  for (const c of ['#1F7A6B', '#ff0000', '#C2622A']) await assert.rejects(save(admin, 'aero', { color: c }, { color: '#0021a5' }, 'division'), /one of the six colors/);
  for (const c of ['red', '#fff', '#12345g', '#123456;x', 'url(x)']) await no({ color: c }, /Choose a color/, 'division', 'aero');
  await no({ region: 'aero-vd-powertrain' }, /no such place/);   // no rule for exactly those three
  await no({ region: 'moon' }, /no such place/);
  await no({ owner: 'moon' }, /Choose who owns it/);
  await no({ helps: ['moon'] }, /isn't on the map/);
  await no({ name: '  ' }, /Give it a name/);
  await no({ name: 'x'.repeat(81) }, /too long/);
  await no({ about: 'x'.repeat(4001) }, /too long/);
  await no({ 'does.vd': Array(41).fill('x') }, /40 lines/);
  await no({ 'does.vd': 'x' }, /isn't a list/);
  await no({ x: 5000 }, /isn't on the map/);
  await no({ checked: { by: 'Me' } }, /no "checked"/);
  await no({ removed: true }, /no "removed"/);
  await no({ name: 'x' }, /no "name"/, 'division', 'aero');
  await assert.rejects(by(admin, 'scope_save', 'topic', 'nobody', { name: 'x' }, {}), /isn't on the map/);
  await assert.rejects(by(admin, 'scope_add', { name: 'x' }), /needs a name, an owner/);
  const words = '<img src=x onerror=alert(1)> & "quotes" — ↔';
  const was = (await get('motor')).body.notes;
  const c = await save(admin, 'motor', { notes: words, subs: [SUB.motor, uuid(9, 9), 'nonsense'] }, { notes: was, subs: [SUB.motor] });
  assert.deepEqual([(await get('motor')).body.notes, (await get('motor')).body.subs], [words, [SUB.motor]]);
  await by(admin, 'scope_undo', c.change, false);
});

await test('whose jobs are shown: who owns it and who helps, the same on the page and in the database', async () => {
  const jobs = { 'does.aero': ['a'], 'does.vd': ['b'], 'does.electrical': ['c'], 'does.powertrain': [] };
  const cases = [{ owner: 'vd', helps: [], ...jobs }, { owner: 'vd', helps: ['electrical', 'powertrain'], ...jobs }, { owner: 'shared', helps: [], ...jobs }, { owner: 'powertrain', helps: ['aero'], ...jobs }, { owner: 'aero', helps: [] },
    ...(await rows("select body from scope_records where kind = 'topic'")).map((r) => r.body)];
  for (const b of cases) assert.deepEqual([...doing(b)].sort(), [...(await one('select aix_scope_doing($1::jsonb) as x', [JSON.stringify(b)])).x].sort());
  assert.deepEqual(cases.slice(0, 5).map(doing), [['vd'], ['vd', 'electrical'], ['aero', 'vd', 'electrical'], ['aero'], []]);
  assert.deepEqual(cases.slice(0, 5).map(keptOf), [['aero', 'electrical'], ['aero'], [], ['vd', 'electrical'], []]);
  assert.ok(cases.slice(5).every((b) => !keptOf(b).length), 'none of the old page\'s words go');
});

await test('the drawing: every label is in its own circles, none on top of another, and there is room for new ones', async () => {
  const topics = (await home()).records.filter((r) => r.kind === 'topic').map((r) => ({ id: r.id, short: '', confirm: '', ...r.body }));
  const clash = (list) => list.flatMap((a, i) => list.slice(i + 1).filter((b) => Math.abs(a.x - b.x) < (widthOf(a) + widthOf(b)) / 2 && Math.abs(a.y - b.y) < 22).map((b) => `${a.name} / ${b.name}`));
  assert.deepEqual(topics.filter((t) => regionAt(t.x, t.y) !== t.region).map((t) => t.name), []);
  assert.deepEqual(clash(topics), []);
  const at = tidy(topics);
  assert.deepEqual(clash(topics.map((t) => ({ ...t, x: at[t.id][0], y: at[t.id][1] }))), []);
  for (const region of ['aero', 'vd', 'powertrain', 'electrical', ...places.map((p) => p.id)]) {
    assert.ok(regions().includes(region), region);
    const t = { id: 'new', name: 'New one', region }, p = nearest(t, { x: 700, y: 450 }, region, topics);
    assert.equal(regionAt(p.x, p.y), region);
  }
  assert.equal(regionAt(150, 90), '');
});

await test('what a browser kept from the old page: only real differences are shown, and anything odd in it is left out', async () => {
  const records = Object.entries({ chassis: { name: 'Chassis', owner: 'aero', helps: ['vd'], region: 'aero', about: 'The frame' } }).map(([id, body]) => ({ kind: 'topic', id, version: 1, body }));
  const copy = (items, more = {}) => readOld(JSON.stringify({ schema: 2, items, ...more }));
  const kept = { id: 'chassis', name: 'Chassis', primaryCE: 'aero', supportingCEs: ['vd'], region: 'aero', description: 'The frame', responsibilities: {} };
  assert.deepEqual(differs(copy([kept]), records), []);
  assert.deepEqual(differs(copy([{ ...kept, description: '<b>Else</b>', primaryCE: 'nobody' }]), records), [{ kind: 'topic', id: 'chassis', name: 'Chassis', set: { about: '<b>Else</b>' } }]);
  assert.equal(differs(copy([{ id: 'own-idea', name: 'Own idea' }]), records)[0].id, null);
  assert.deepEqual(copy([kept], { ces: [{ id: 'aero', color: 'red;}' }] }).divisions[0].body.color, '');
  assert.deepEqual([readOld(null), readOld('{'), readOld('{"items": 1}'), copy([null, 7, {}]).topics], [null, null, null, []]);
});

console.log(`${passed} passed`);
await db.close?.();
