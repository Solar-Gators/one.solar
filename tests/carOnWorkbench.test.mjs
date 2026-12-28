/**
 * The 3D car on the first page of Workbench (migration 140): everyone on the team reads the one model shown now and whose its
 * parts are; guests, alumni and signed-out visitors nothing; and the PLM Vault stays shut. Also what counts as one subsystem on it.
 *
 *   node tests/carOnWorkbench.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';
import { findAreas, bySubsystem, subsystemOf } from '../orders/js/car/areas.js';
import { kindOf } from '../orders/js/car/pit.js';
import { boardOf, fitName } from '../orders/js/car/pit-signs.js';
import { make } from '../orders/js/car/pit-make.js';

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
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `cw-${n}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const admin = await person('Ada Admin', ['admin']), mem = await person('Mel Member', ['member']), guest = await person('Gus Guest', ['guest']), alum = await person('Al Alum', ['alumni']), former = await person('Fay Former', []);
const car = (uid) => as(uid, async () => (await rows(`select pm_car_model() r`))[0].r);
const file = (i) => `${String(i).repeat(8)}-0000-4000-8000-000000000000.glb`;
const [div] = await rows(`insert into org_divisions (name) values ('CW Mechanical') returning id`);
const [pack] = await rows(`insert into org_subsystems (division_id, name) values ($1, 'CW Pack') returning id`, [div.id]);

// Supabase's own file list, as far as the rules go: the policies are taken from the migrations themselves.
await db.exec(`create schema if not exists storage; create table if not exists storage.objects (bucket_id text, name text);
  alter table storage.objects enable row level security; grant usage on schema storage to authenticated, anon; grant select, insert on storage.objects to authenticated, anon;`);
const read = (f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8');
const policies = [...read('129_plm_vault.sql').matchAll(/create policy "vault models: \w+" on storage\.objects[\s\S]*?(?=\s*\$p\$)/g), ...read('140_car_on_workbench.sql').matchAll(/create policy "workbench: the car shown now"[\s\S]*?(?=\s*\$p\$)/g)].map((m) => m[0]);
for (const p of policies) await db.exec(p.replace(/^create policy ("[^"]+")/, 'drop policy if exists $1 on storage.objects; create policy $1'));
const files = (uid) => as(uid, async () => (await rows(`select bucket_id, name from storage.objects order by name`)).map((r) => `${r.bucket_id}/${r.name}`));

await test('without a model there is nothing to show, for anyone', async () => {
  assert.equal(policies.length, 3);
  for (const u of [admin, mem, guest]) assert.equal(await car(u), null);
});

const [now] = await rows(`insert into pm_programs (name, is_current) values ('CW now', not exists (select 1 from pm_programs where is_current)) returning id`);
await db.query(`update pm_programs set is_current = false where is_current and id <> $1`, [now.id]);
await db.query(`update pm_programs set is_current = true where id = $1`, [now.id]);
const [old] = await rows(`insert into pm_programs (name) values ('CW old') returning id`);
await db.query(`insert into vault_models (program_id, path, name, created_by_name, created_at) values
  ($1, $3, 'secret-name.glb', 'Ada Admin', now() - interval '3 days'), ($1, $4, 'secret-name-2.glb', 'Ada Admin', now() - interval '2 days'), ($2, $5, 'secret-name-3.glb', 'Ada Admin', now())`, [now.id, old.id, file(1), file(2), file(3)]);
const [project] = await rows(`insert into vault_nodes (kind, subsystem_id, program_id, name, path) values ('project', $1, $2, 'Secret project', 'C:\\Secret') returning id`, [pack.id, now.id]);
await db.query(`insert into vault_parts (program_id, part, subsystem_id, node_id, split, updated_by_name) values ($1, 'Power / Battery', $2, $3, true, 'Ada Admin'), ($1, 'Power / Battery / Secret project', $2, $3, false, 'Ada Admin'), ($4, 'Power / Old car', $2, null, false, 'Ada Admin')`, [now.id, pack.id, project.id, old.id]);
for (const [b, f] of [['vault-models', file(1)], ['vault-models', file(2)], ['vault-models', file(3)], ['attachments', file(2)]]) await db.query(`insert into storage.objects values ($1, $2)`, [b, f]);

await test('a member gets the current car\'s newest model and whose its parts are: ids only, no project, folder, path or person', async () => {
  const got = await car(mem);
  assert.deepEqual(got, { path: file(2), parts: [{ part: 'Power / Battery', sub: pack.id }] });
  assert.doesNotMatch(JSON.stringify(got), /secret|Ada Admin/i);
  assert.ok(!JSON.stringify(got).includes(project.id));
});

await test('a member can read that one file, and not an older one, another car\'s, or the same name elsewhere', async () => {
  assert.deepEqual(await files(mem), [`vault-models/${file(2)}`]);
  await assert.rejects(as(mem, () => db.query(`insert into storage.objects values ('vault-models', $1)`, [file(4)])), /row-level security/);
});

await test('an Admin still reads every model, as before', async () => assert.equal((await files(admin)).length, 3));

await test('guests, alumni, former members and signed-out visitors get nothing', async () => {
  for (const u of [guest, alum, former]) {
    assert.equal(await car(u), null);
    assert.deepEqual(await files(u), []);
  }
  await assert.rejects(car(null), /permission denied/);
});

await test('what is due says Workbench, not Projects', async () => {
  const [f] = await rows(`select prosrc from pg_proc where oid = 'public.my_inbox_075()'::regprocedure`);
  assert.equal(f.prosrc.match(/'Workbench · /g).length, 3);
  assert.doesNotMatch(f.prosrc, /'Projects · /);
});

await test('the Vault stays shut for members', async () => {
  await assert.rejects(as(mem, () => rows(`select vault_home()`)), /only open to Admins/);
  for (const t of ['vault_nodes', 'vault_models', 'vault_parts', 'vault_prefs']) assert.equal((await as(mem, () => rows(`select * from ${t}`))).length, 0, t);
});

await test('with no model for the current car, the newest one shows', async () => {
  await db.query(`delete from vault_models where program_id = $1`, [now.id]);
  assert.deepEqual(await car(mem), { path: file(3), parts: [{ part: 'Power / Old car', sub: pack.id }] });
});

// ---- whole subsystems on the car ----
const root = { name: 'car', userData: {}, parent: null };
const part = (name, area, housing) => ({ name, userData: { ...(area ? { area } : {}), ...(housing ? { housing } : {}) }, parent: root });
const divisions = [{ id: 'd1', name: 'Power' }, { id: 'd2', name: 'Body' }];
const subsystems = [{ id: 's1', name: 'Battery Pack', division_id: 'd1' }, { id: 's2', name: 'Frame', division_id: 'd2' }, { id: 's3', name: 'Frame', division_id: 'd1' }, { id: 's4', name: 'Gone', division_id: 'd1', archived_at: 'x' }];

await test('all of a subsystem is one thing: its projects, its boxes, and other names a lead gave it', () => {
  const cells = part('cells', ['Power', 'Battery', 'Modules']), box = part('box', ['Power', 'Battery', 'Rear box'], true), lone = part('x', ['Power', 'Contactors']), wire = part('wire', []), odd = part('odd', ['Power', 'Nobody']);
  const found = findAreas([cells, box, lone, wire, odd], root);
  const links = [{ part: 'Power / Battery', sub: 's1' }, { part: 'Power / Contactors', sub: 's1' }];
  const { list, of } = bySubsystem(found, (at) => { const s = subsystemOf(at, { links, subsystems, divisions }); return s && { id: s.id, name: s.name }; });
  assert.deepEqual(list.map((a) => [a.key, a.name, a.parts.length, a.of]), [['s1', 'Battery Pack', 3, '']]);
  for (const p of [cells, box, lone]) assert.equal(of(p).key, 's1');
  for (const p of [wire, odd]) assert.equal(of(p), null);
});

await test('the id a lead chose wins over the name; then the name, in its own division; never a guess', () => {
  const known = { links: [{ part: 'Body / Battery Pack', sub: 's2' }, { part: 'Body / Lost', sub: 'nobody' }], subsystems, divisions };
  const sub = (...path) => subsystemOf({ key: path.join(' / '), path }, known)?.id || null;
  assert.equal(sub('Body', 'Battery Pack'), 's2');
  assert.equal(sub('Body', 'Lost'), null);
  assert.equal(sub('Power', ' battery pack'), 's1');
  assert.equal(sub('Power', 'Frame'), 's3');
  assert.equal(sub('Elsewhere', 'Frame'), null);
  assert.equal(sub('Power', 'Gone'), null);
  assert.equal(sub('Battery Pack'), null);
});

await test('what is inside a garage is guessed from the names, with a workshop for any other', () => {
  assert.equal(kindOf('Wires', ['Telemetry', 'Firmware', 'Strategy', 'Battery Systems']), 'screens');
  assert.equal(kindOf('Powertrain', ['Battery Pack', 'Motor']), 'battery');
  assert.equal(kindOf('Aerostructures'), 'bodywork');
  assert.equal(kindOf('VDR'), 'inspection');
  assert.equal(kindOf('Build Space'), 'printing');
  assert.equal(kindOf('Anything'), 'workshop');
});

await test('a division\'s name fits the board over its door, on one line or two', () => {
  for (const [small, phone] of [[false, false], [false, true], [true, false], [true, true]]) {
    const b = boardOf(small, phone);
    assert.ok(b.h < b.top, 'the board is on its wall');
    for (const name of ['VDR', 'Electrical', 'Vehicle Dynamics', 'Research and Development Group']) {
      const { lines, size } = fitName(name, b);
      assert.equal(lines.join(' '), name);
      assert.ok(size > 0.1 && size <= b.letters && lines.length * size <= b.h, `${name}: ${size}`);
    }
  }
  assert.ok(boardOf(false).h < boardOf(false, true).h, 'larger on a phone');
});

await test('what stands in a small garage stays between its walls, also where four stand wall to wall, and stays light to draw', () => {
  const prints = new Proxy({}, { get: () => [0, 0, 1, 1] });
  for (const kind of ['printing', 'inspection', 'screens', 'workshop']) for (const close of [false, true]) for (const coarse of [false, true]) {
    const board = boardOf(true, coarse, close), s = { w: close ? 3.2 : 3.3, h: 2.4, d: 3.4, small: true, close, board, top: board.top };
    assert.ok(board.w + 0.1 < s.w, 'the board is on its own wall');
    const { pos, surf, rest } = make({ stand: [{ kind, small: true, x: 0, y: 0, s, last: true }], a: -s.w / 2, b: s.w / 2, coarse, prints });
    let out = 0;
    for (let i = 0; i < pos.length / 3; i++) if (surf[i * 4 + 3] >= 32) out = Math.max(out, Math.abs(pos[i * 3]) - s.w / 2, -s.d - pos[i * 3 + 2], pos[i * 3 + 1] - s.h);
    assert.ok(out < 0.001, `${kind}${close ? ', wall to wall' : ''}: ${out.toFixed(3)} m through a wall`);
    assert.ok(rest.length / 3 < (coarse ? 5000 : 13000), `${kind}: ${rest.length / 3} triangles`);
  }
});

console.log(`${passed} passed`);
