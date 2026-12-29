/** Who may do what in a Space: the four levels, asking for access and the answer (159). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
let passed = 0;
/** Each test runs inside a transaction that is taken back, so it starts from the same team. */
async function test(name, fn) {
  await db.exec('begin');
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 8).join('\n    ')}`);
    process.exitCode = 1;
  }
  await db.exec('rollback');
}
const all = async (q, p = []) => (await db.query(q, p)).rows;
const one = async (q, p = []) => (await all(q, p))[0];
async function as(uid, fn) {
  await db.exec('savepoint s');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } catch (err) {
    await db.exec('rollback to savepoint s');
    throw err;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (uid, fn, ...args) => as(uid, async () => (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r);
const refused = (uid, why, fn, ...args) => assert.rejects(by(uid, fn, ...args), why, `${fn} is refused`);
let n = 0;
async function person(name, ...roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}${n}@ufl.edu`, { full_name: `${name} Tester` }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of ['member', ...roles]) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
const names = async (list) => (await Promise.all(list.map((id) => one(`select full_name n from profiles where id = $1`, [id])))).map((r) => r.n.split(' ')[0]).sort();
const inbox = async (who) => (await by(who, 'my_inbox')).filter((x) => x.kind === 'space_access');
const news = async (who) => (await by(who, 'my_notice_updates')).filter((x) => x.kind === 'space_access');
const caps = async (project, who) => (await one(`select public.pmx_caps_for($1, $2) c`, [project, who])).c;
const seed = async (k) => (await one(`select public.eval_seed_key($1) k`, [k])).k;

const ada = await person('Ada', 'admin');
const cal = await person('Cal', await seed('ce'));
const lena = await person('Lena', await seed('subsystem_lead'));
const sam = await person('Sam');
const mia = await person('Mia');
const zed = await person('Zed');
await db.exec('begin');
const div = (await one(`insert into org_divisions (name) values ('Acc Electrical') returning id`)).id;
const sub = (await one(`insert into org_subsystems (division_id, name) values ($1, 'Acc Battery') returning id`, [div])).id;
const space = await one(`select * from pm_projects where subsystem_id = $1`, [sub]);
const S = space.id;
await db.query(`insert into person_org (user_id, division_id, main) values ($1, $2, true)`, [cal, div]);
await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true)`, [sam, div, sub]);
const secret = (await by(ada, 'pm_save_project', null, { key: 'HUSH', name: 'Hush', visibility: 'private' })).id;
await db.exec('commit');
const lead = () => db.query(`insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, true)`, [lena, div, sub]);
const whom = async (project, except = null) => names((await one(`select public.pmx_ask_whom($1, $2) w`, [project, except])).w);

await test('the four levels: who has which, without anyone being added', async () => {
  await lead();
  assert.deepEqual((await caps(S, mia)).sort(), ['comment', 'view']);
  assert.ok((await caps(S, sam)).includes('edit') && !(await caps(S, sam)).includes('members'));
  for (const who of [lena, cal]) assert.ok((await caps(S, who)).includes('members') && !(await caps(S, who)).includes('space'));
  assert.ok((await caps(S, ada)).includes('space'));
  const { people } = await by(mia, 'pm_space_people', S);
  assert.deepEqual(people.map((p) => [p.id, p.level, p.why]), [[cal, 'runs', ['ce']], [lena, 'runs', ['subsystem_lead', 'subsystem']], [sam, 'works', ['subsystem']]]);
});

await test('who is asked: the lead; a Chief Engineer when there is none; an Admin when there is neither', async () => {
  assert.deepEqual(await whom(S), ['Cal']);
  await lead();
  assert.deepEqual(await whom(S), ['Lena']);
  assert.deepEqual(await whom(S, lena), ['Cal']);
  await db.query(`delete from person_org`);
  assert.deepEqual(await whom(S), ['Ada']);
});

await test('a refused action says who can and carries the question', async () => {
  const type = (await one(`select id from pm_types where project_id = $1 and level = 1 limit 1`, [S])).id;
  await assert.rejects(by(mia, 'pm_create_item', randomUUID(), { project_id: S, type_id: type, title: 'x' }), (e) => /Only people who work in this Space/.test(e.message) && e.hint === `access:${S}:works`);
  await assert.rejects(by(sam, 'pm_save_project', S, { name: 'x' }), (e) => /Only whoever runs/.test(e.message) && e.hint === `access:${S}:runs`);
});

await test('asking: the lead sees it with the reason, allows it, and the person hears; it can be asked twice without two lines', async () => {
  await lead();
  assert.deepEqual(await by(mia, 'pm_ask_access', space.key, 'works', 'I am wiring the box'), { state: 'waiting', asked: ['Lena Tester'] });
  await by(mia, 'pm_ask_access', S, 'works', '');
  const [line, ...more] = await inbox(lena);
  assert.deepEqual([line.title, line.note, more.length], [`Mia Tester asks to work in ${space.name}`, 'I am wiring the box', 0]);
  for (const who of [mia, sam, cal, ada]) assert.deepEqual(await inbox(who), []);
  assert.equal((await by(mia, 'pm_my_access', S)).waiting.level, 'works');
  await refused(sam, /someone else answers it/, 'pm_answer_access', line.ask, true);
  await refused(mia, /someone else answers it/, 'pm_answer_access', line.ask, true);
  await by(lena, 'pm_answer_access', line.ask, true);
  assert.ok((await caps(S, mia)).includes('edit') && !(await caps(S, mia)).includes('members'));
  assert.deepEqual((await news(mia)).map((x) => x.title), [`You can work in ${space.name} now`]);
  assert.deepEqual(await inbox(lena), []);
  await refused(lena, /already answered/, 'pm_answer_access', line.ask, false);
  assert.deepEqual(await by(mia, 'pm_ask_access', S, 'works', ''), { state: 'allowed' });
  assert.deepEqual((await by(lena, 'pm_space_people', S)).people.find((p) => p.id === mia).why, ['added']);
});

await test('asking to run it, and a "not now": again after three days, but asking for less is fine', async () => {
  await lead();
  await by(sam, 'pm_ask_access', S, 'runs', '');
  const [line] = await inbox(lena);
  assert.match(line.title, /asks to help run/);
  await by(lena, 'pm_answer_access', line.ask, false);
  assert.match((await news(sam))[0].title, /not now/);
  await refused(sam, /said not now. You can ask again on/, 'pm_ask_access', S, 'runs', '');
  await db.query(`update pm_access_requests set decided_at = now() - interval '4 days'`);
  assert.equal((await by(sam, 'pm_ask_access', S, 'runs', '')).state, 'waiting');
  await by(cal, 'pm_answer_access', (await inbox(lena))[0].ask, true);   // a Chief Engineer may answer it too
  assert.ok((await caps(S, sam)).includes('members'));
  await refused(sam, /Only an Admin can/, 'pm_save_project', S, { archived: true });
});

await test('a private Space: asking never says whether it exists, and whoever runs it still gets the question', async () => {
  const there = await by(mia, 'pm_ask_access', 'HUSH', 'works', 'please');
  assert.deepEqual(there, await by(mia, 'pm_ask_access', 'NOPE', 'works', 'please'));
  assert.deepEqual(there, await by(mia, 'pm_ask_access', 'NOPE-12', 'works', 'please'));
  await refused(mia, /can't see it/, 'pm_my_access', secret);
  await refused(mia, /can't see it/, 'pm_space_people', secret);
  const [line] = await inbox(ada);
  assert.equal(line.title, 'Mia Tester asks to work in Hush');
  await by(ada, 'pm_answer_access', line.ask, false);
  assert.deepEqual(await by(mia, 'pm_ask_access', 'HUSH', 'works', ''), there, 'also after a "not now"');
});

await test('added by hand, put in the subsystem, or gone from the team: nobody is left asking', async () => {
  await lead();
  await by(mia, 'pm_ask_access', S, 'works', '');
  await by(zed, 'pm_ask_access', S, 'works', '');
  await by(lena, 'pm_set_member', S, mia, (await one(`select id from pm_roles where project_id = $1 and key = 'contributor'`, [S])).id);
  assert.equal((await news(mia)).length, 1);
  assert.equal((await inbox(lena)).length, 1);
  await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true)`, [zed, div, sub]);
  assert.deepEqual(await inbox(lena), []);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'alumni')`, [zed]);
  assert.equal((await one(`select state from pm_access_requests where user_id = $1`, [zed])).state, 'closed');
});

await test('the Inbox shows the answer about a Space beside an event that moved and a host asking for an answer (158)', async () => {
  const at = (hours) => new Date(Date.now() + hours * 36e5).toISOString();
  const event = (title) => by(ada, 'ev_save_event', null, { title, location: 'Shop', starts_at: at(72), ends_at: at(74), invite: { people: [mia] } });
  const moved = await event('Testing day'), asked = await event('Town hall');
  await by(ada, 'ev_save_event', moved.id, { starts_at: at(96), ends_at: at(98), tell_moved: true });
  assert.equal(await by(ada, 'ev_ask_again', asked.id), 1);
  await by(mia, 'pm_ask_access', S, 'works', '');
  await by(cal, 'pm_answer_access', (await inbox(cal))[0].ask, true);
  const want = [['asked', 'Are you coming? Town hall'], ['moved', 'Moved: Testing day'], ['space_access', `You can work in ${space.name} now`]];
  const short = (rows) => rows.map((x) => [x.kind, x.title]).filter(([k]) => want.some(([w]) => w === k)).sort();
  assert.deepEqual(short(await by(mia, 'my_notice_updates')), want);
  assert.deepEqual(short((await by(mia, 'my_updates')).items), want, 'and on the Inbox page itself');
  const lines = (await by(mia, 'my_updates')).items.filter((x) => want.some(([w]) => w === x.kind));
  assert.ok(lines.every((x) => x.unread));
  await by(mia, 'my_updates_read', lines.map((x) => x.id));
  assert.ok((await by(mia, 'my_updates')).items.filter((x) => want.some(([w]) => w === x.kind)).every((x) => !x.unread), 'reading marks all three');
});

await test('nobody reads or writes the requests themselves, and a move for whoever runs it is the lead\'s too', async () => {
  await assert.rejects(as(mia, () => db.query(`select * from pm_access_requests`)), /permission denied/);
  await lead();
  const type = await one(`select id, workflow_id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [S]);
  const id = (await by(sam, 'pm_create_item', randomUUID(), { project_id: S, type_id: type.id, title: 'Pack' })).id;
  const t = await one(`update pm_transitions set role_ids = array[(select id from pm_roles where project_id = $2 and key = 'manager')] where id = (select t.id from pm_transitions t join pm_statuses s on s.id = t.to_status where t.workflow_id = $1 and s.category = 'done' limit 1) returning id`, [type.workflow_id, S]);
  await assert.rejects(by(sam, 'pm_transition', id, t.id, {}), (e) => /Only whoever runs this Space can make the move/.test(e.message) && /:runs$/.test(e.hint));
  await by(lena, 'pm_transition', id, t.id, {});
});

console.log(`\n${passed} passed`);
