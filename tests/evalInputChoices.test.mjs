/** Who is offered on an evaluation, as the subsystem lead (or whoever gives input) and as the one a new evaluation is for: people on the team now. */
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n${e.stack}`); process.exitCode = 1; }
};
console.log('Who can be picked on an evaluation');

const page = fs.readFileSync(new URL('../evals/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const cut = (re) => page.match(re)?.[0] ?? assert.fail(`not in evals/index.html any more: ${re}`);
// the rules as they stand in the page, with a made-up team
const code = [/^const gone = .*$/m, /^function userPerms\(.*$/m, /^function otherPositions\([\s\S]*?^}/m, /^function ruleMatch\([\s\S]*?^}/m, /^const candidates = .*$/m,
  /^const holders = .*$/m, /^const onTeam = .*$/m, /^function inputChoices\([\s\S]*?^}/m, /^const subjectChoices = [\s\S]*?;$/m].map(cut).join('\n');
const choices = (input, { feedback_pick = [], except = [] } = {}) => run(`inputChoices('member', { input: ${JSON.stringify(input)} }, 'mia', ${JSON.stringify(except)})`, feedback_pick);
/** As the lead, in a kind where anyone may evaluate; assigned: the only ones the lead is to evaluate. */
const subjects = (rule, assigned = null) => run(`subjectChoices({ id: 'member', settings: { subjects: ${JSON.stringify(rule)}, evaluators: { rule: 'anyone' } } })`, [], assigned);
const run = (what, feedback_pick, assigned) => new Function('people', 'roleRows', 'permRows', 'groups', 'chart', 'assignments', 'shareSubsystem', 'chartBoxes', 'typeById', 'setupView', 'me', 'typeAssigned', 'evaluatorsFor',
  `${code}\nreturn ${what}.map((p) => p.id);`)(
  [['mia', 'mia@ufl.edu'], ['lead', 'lead@ufl.edu'], ['max', 'max@ufl.edu'], ['guest', 'guest@ufl.edu'], ['alum', 'alum@example.com'], ['none', 'none@ufl.edu'], ['deleted', 'deleted:1']].map(([id, email]) => ({ id, email })),
  [['mia', 'member'], ['lead', 'member'], ['lead', 'subsystem_lead'], ['max', 'member'], ['guest', 'guest'], ['alum', 'alumni'], ['deleted', 'member']].map(([user_id, role]) => ({ user_id, role })),
  [], [{ id: 'g', members: ['max', 'alum', 'guest'] }], [], [], (a, b) => b === 'lead', () => [{ feedback_pick }], () => null, null,
  { id: 'lead' }, () => !!assigned, (type, s, subject) => (assigned.includes(subject) ? [{ id: 'lead' }] : []));

await test('"anyone" offers the team: no guest, nobody who left, no account without a role or that was deleted', () => {
  assert.deepEqual(choices({ rule: 'anyone' }, { except: ['mia'] }), ['lead', 'max']);   // the same subsystem first
});
await test('a group somebody is still in after they left does not offer them either', () => {
  assert.deepEqual(choices({ rule: 'group', value: 'g' }), ['max']);
});
await test("the chart's roles still narrow it, and with nobody in them the whole team is offered", () => {
  assert.deepEqual(choices({ rule: 'anyone' }, { feedback_pick: ['subsystem_lead'] }), ['lead']);
  assert.deepEqual(choices({ rule: 'anyone' }, { feedback_pick: ['treasurer'] }), ['lead', 'mia', 'max']);
  assert.deepEqual(choices({ rule: 'anyone' }, { feedback_pick: ['alumni'], except: ['mia'] }), ['lead', 'max']);
});
await test('both lists ask it: the one when you start, and "+ Add" on an evaluation', () => {
  cut(/\$\("#sfLead"\)\.innerHTML = opt\(inputChoices\(/);
  cut(/const left = inputChoices\([\s\S]{0,900}id="inAdd"[\s\S]{0,200}opt\(left, ""\)/);
});

// "New evaluation → Who it's for"
await test("a new evaluation is for somebody on the team now, not for whoever writes it", () => {
  assert.deepEqual(subjects({ rule: 'anyone' }), ['mia', 'max']);
  assert.deepEqual(subjects({ rule: 'anyone' }, ['max', 'guest', 'alum']), ['max']);   // still only who you're assigned
});
const OFF = [{ rule: 'role', value: 'guest' }, { rule: 'role', value: 'alumni' }, { rule: 'person', value: 'guest' }, { rule: 'person', value: 'alum' }];
await test('a kind whose rule names guests or people who left offers none of them', () => {
  for (const rule of OFF) assert.deepEqual(subjects(rule), [], JSON.stringify(rule));
  assert.deepEqual(subjects({ rule: 'group', value: 'g' }), ['max']);
});
await test('the list asks that rule, and a name can still be typed where anyone can be evaluated', () => {
  const fill = cut(/^function fillNewEval\([\s\S]*?^}/m);
  assert.match(fill, /who = subjectChoices\(ty\)/);
  assert.match(fill, /anyone \? `<option value="">Type their name instead<\/option>`/);
});
await test('the database refuses the same people, by every kind of rule, and keeps a typed name', async () => {
  const db = await freshDb(), one = async (q, p) => (await db.query(q, p)).rows[0];
  const person = async (email, role) => {
    const { id } = await one(`insert into auth.users (id, email, raw_user_meta_data) values (gen_random_uuid(), $1, jsonb_build_object('full_name', $1::text)) returning id`, [email]);
    await db.query('delete from profile_roles where user_id = $1', [id]);
    await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, role]);
    return id;
  };
  const ce = await person('ce@ufl.edu', 'ce'), max = await person('max@ufl.edu', 'member'), off = { guest: await person('gus@ufl.edu', 'guest'), alumni: await person('ada@ufl.edu', 'alumni') };
  await db.query(`insert into eval_groups (id, name, members) values ('g', 'G', $1)`, [[max, off.guest, off.alumni]]);
  const form = (await one(`select id from eval_templates where track_id = 'master' order by created_at desc limit 1`)).id;
  const start = async (p) => {
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [ce]);
    await db.exec('set role authenticated');
    try { return (await one('select eval_save(null, $1) id', [{ type_id: 'member', template_id: form, semester: 'Fall 2026', ...p }])).id; } finally { await db.exec('reset role'); }
  };
  const rule = (r) => db.query(`update eval_types set settings = jsonb_set(settings, '{subjects}', $1) where id = 'member'`, [r]);
  for (const [role, id] of Object.entries(off)) for (const r of [{ rule: 'anyone' }, { rule: 'role', value: role }, { rule: 'person', value: id }, { rule: 'group', value: 'g' }]) {
    await rule(r);
    await assert.rejects(start({ subject_id: id }), /isn't someone who gets this kind of eval/, JSON.stringify(r));
  }
  assert.ok(await start({ subject_id: max }));   // in the group, and on the team
  await rule({ rule: 'anyone' });
  const typed = await start({ member_name: 'Pat Example', member_email: '' });
  assert.deepEqual(await one('select member_name, subject_id from evals where id = $1', [typed]), { member_name: 'Pat Example', subject_id: null });
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
