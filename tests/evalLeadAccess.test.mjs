/**
 * Solar Evals (migration 084): any Chief Engineer reads Member evals and self-eval answers once the eval is
 * finished, and a subsystem lead reads their own members' self-eval answers as soon as they're submitted.
 * Run as real users against PGlite with every migration loaded.
 *
 *   node tests/evalLeadAccess.test.mjs
 */
import assert from 'node:assert/strict';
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
const call = async (fn, ...args) =>
  (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const seen = async (uid) => (await as(uid, () => db.query(`select id from evals`))).rows.map((r) => r.id);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

let n = 0;
async function person(email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const ce = await person('ce1@ufl.edu', 'Cy Engineer', ['ce']);
const ce2 = await person('ce2@ufl.edu', 'Cass Engineer', ['ce']);
const lead = await person('lead@ufl.edu', 'Lee Lead', ['subsystem_lead']);
const otherLead = await person('lead2@ufl.edu', 'Lou Lead', ['subsystem_lead']);
const peer = await person('peer@ufl.edu', 'Pat Peer', ['member']);
const kid = await person('kid@ufl.edu', 'Kim Member', ['member']);

// Electrical → BMS (Kim, Lee, Pat) and Motor Controller (Lou)
const elec = (await one(`insert into org_divisions (name) values ('Electrical') returning id`)).id;
const bms = (await one(`insert into org_subsystems (division_id, name) values ($1, 'BMS') returning id`, [elec])).id;
const mc = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Motor Controller') returning id`, [elec])).id;
for (const [u, s] of [[kid, bms], [lead, bms], [peer, bms], [otherLead, mc]]) {
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, $4)`, [u, elec, s, u === lead || u === otherLead]);
}
const tid = (await db.query(`select t.id from eval_templates t join eval_tracks k on k.id = t.track_id
  where (k.id = 'master' or k.parent_id = 'master') and t.removed_at is null order by (k.id = 'master'), t.created_at limit 1`)).rows[0].id;

console.log('Solar Evals: any CE, and subsystem leads (084)');

await test('the Member eval says so in its "Who sees what"', async () => {
  const v = (await one(`select settings -> 'visibility' v from eval_types where id = 'member'`)).v;
  assert.deepEqual(v.extraWho, { rule: 'role', value: 'ce' });
  assert.equal(v.answers.extra, v.answers.viewers);
  assert.equal(v.eval.extra, v.eval.viewers);
  assert.equal(v.answers.leads, 'submitted');
});

const self = await by(kid, 'eval_self_save', null, { type_id: 'member', template_id: tid, semester: 'Fall 2026', ce_id: ce, answers: { a: 'my semester' } });
await by(kid, 'eval_self_submit', self, true);

await test('their subsystem lead reads the answers as soon as they\'re submitted; another subsystem\'s lead and a peer don\'t', async () => {
  assert.ok((await seen(lead)).includes(self));
  const ans = (await as(lead, () => db.query(`select answers from evals where id = $1`, [self]))).rows[0].answers;
  assert.equal(ans.a, 'my semester');
  assert.ok(!(await seen(otherLead)).includes(self));
  assert.ok(!(await seen(peer)).includes(self));   // same subsystem, but not a lead
});

await test('the lead can\'t change it', async () => {
  await assert.rejects(as(lead, () => db.query(`update evals set answers = '{}' where id = $1`, [self])), /permission denied/);
  assert.equal((await one(`select answers ->> 'a' a from evals where id = $1`, [self])).a, 'my semester');
});

await test('any CE reads the eval and the answers once the eval is finished, not before', async () => {
  const evId = await by(ce, 'eval_start_review', self);
  assert.ok(!(await seen(ce2)).includes(evId));
  assert.ok(!(await seen(ce2)).includes(self));
  await by(ce, 'eval_set_status', evId, 'final');
  assert.ok((await seen(ce2)).includes(evId));
  assert.ok((await seen(ce2)).includes(self));
  assert.ok(!(await seen(peer)).includes(evId));
});

await test('"Their subsystem leads" is checked when a type is saved, and off by default elsewhere', async () => {
  const v = (await one(`select eval_default_settings() -> 'visibility' -> 'answers' ->> 'leads' l`)).l;
  assert.equal(v ?? 'never', 'never');
  const s = (await one(`select jsonb_set(settings, '{visibility,answers,leads}', '"sometimes"') s from eval_types where id = 'member'`)).s;
  await assert.rejects(db.query(`select eval_check_settings($1)`, [s]), /subsystem leads/);
});

console.log(`\n${passed} passed`);
