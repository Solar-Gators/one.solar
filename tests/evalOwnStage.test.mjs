/**
 * Solar Evals (174): the person an evaluation is about reads it when its type's "Who sees what" says so, whatever else their
 * roles let them read; and nobody else loses anything. Real users against PGlite with every migration loaded.
 *
 * The AI tools are in aiAbilities.test.mjs.
 *
 *   node tests/evalOwnStage.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, migrationFiles } from './support/supabase-stub.mjs';
import { summarize, behind, teamMakeup } from '../evals/summary.js';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').slice(0, 12).join('\n    ')}`);
    process.exitCode = 1;
  }
}
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const all = async (sql, args) => (await db.query(sql, args)).rows;
const call = async (fn, ...args) => (await all(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args))[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
const COLS = 'id, kind, status, semester, division, subsystem, member_id, member_name, evaluator_id, rubric, ratings, type_id, subject_id';
const rowsOf = (uid) => as(uid, () => all(`select ${COLS} from evals`));
const sees = async (uid, id) => (await rowsOf(uid)).some((e) => e.id === id);

let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `Own-${n}@ufl.edu`, { full_name: name }]);
  await db.query('delete from profile_roles where user_id = $1', [id]);
  for (const r of roles) await db.query('insert into profile_roles (user_id, role) values ($1, $2) on conflict do nothing', [id, r]);
  return id;
}
const writer = await person('Wil Writer', ['ce', 'member']);
const subjects = {
  member: await person('Mia Member', ['member']),
  lead: await person('Lee Lead', ['subsystem_lead', 'member']),
  'Chief Engineer': await person('Cam Chief', ['ce', 'member']),
  'E-board': await person('Eve Board', ['eboard', 'member']),
  Admin: await person('Ada Admin', ['admin', 'member']),
  'Admin and President': await person('Pat President', ['admin', 'president', 'eboard', 'member']),
};
const outsider = await person('Oli Other', ['member']);
const readsFinished = ['Chief Engineer', 'E-board', 'Admin', 'Admin and President'];

const settings = (await all(`select settings from eval_types where id = 'member'`))[0].settings;
const stage = (subject) => ({ ...settings, visibility: { ...settings.visibility, eval: { ...settings.visibility.eval, subject } } });
const RUBRIC = { scale: ['1', '2', '3', '4', '5'], pages: [{ criteria: [{ id: 'c1', name: 'Teamwork', levels: [] }], boxes: [] }] };
/** how: which of the ways an evaluation can name its person this one uses. */
async function evaluation({ about, status = 'final', how = 'subject', score = 2, s = settings, by: who = writer, inputs = [], self = null }) {
  const p = (await all('select full_name, email from profiles where id = $1', [about]))[0];
  return (await all(`insert into evals (kind, status, rubric, ratings, answers, evaluator_id, subject_id, member_id, member_email, member_name, semester, division, type_id, type_settings, input_ids, self_eval_id)
    values ('ce', $1, $2, $3, '{"b": "Private words"}', $4, $5, $6, $7, $8, 'Fall 2026', 'Electrical', 'member', $9, $10, $11) returning id`,
  [status, RUBRIC, { c1: score }, who, how === 'subject' ? about : null, how === 'member' || (status === 'shared' && how !== 'subject') ? about : null, how === 'email' ? `  ${p.email.toUpperCase()} ` : '', p.full_name, s, inputs, self]))[0].id;
}
const setStatus = (id, status) => db.query('update evals set status = $2 where id = $1', [id, status]);
const drop = (...ids) => db.query('delete from evals where id = any($1)', [ids]);

console.log('Solar Evals: an evaluation about you (174)');

for (const [role, me] of Object.entries(subjects)) {
  await test(`${role}: reads theirs at its own stage, however it names them; everybody else reads what they did`, async () => {
    for (const how of ['subject', 'member', 'email', 'self']) {
      const self = how === 'self' ? (await all(`insert into evals (kind, status, evaluator_id, subject_id, ce_id, member_name, semester, rubric, answers, type_id, type_settings)
        values ('self', 'final', $1, $1, $2, 'Me', 'Fall 2026', '{"questions":[]}', '{}', 'member', $3) returning id`, [me, writer, settings]))[0].id : null;
      const id = await evaluation({ about: me, how, self });
      for (const status of ['draft', 'final']) {
        await setStatus(id, status);
        assert.equal(await sees(me, id), false, `${how}, ${status}`);
        assert.equal((await as(me, () => all('select answers from evals where id = $1', [id]))).length, 0);
        assert.equal(await sees(writer, id), true, 'who writes it');
        assert.equal(await sees(outsider, id), false);
        for (const other of readsFinished) if (other !== role) assert.equal(await sees(subjects[other], id), status === 'final', `${other} reads others' once finished`);
      }
      if (self) {
        assert.equal(await sees(me, self), true, 'their own self-eval stays');
        for (const status of ['draft', 'final']) { await setStatus(id, status); assert.equal(await by(me, 'eval_answers_visible', self), true, 'and its answer doesn\'t change with the evaluation'); }
      }
      await drop(id, ...(self ? [self] : []));
    }
    const shared = await evaluation({ about: me, status: 'shared' });
    assert.equal(await sees(me, shared), true, 'shared with them');
    const early = await evaluation({ about: me, s: stage('final') });
    assert.equal(await sees(me, early), true, 'a kind they may read once it is finished');
    await setStatus(early, 'draft');
    assert.equal(await sees(me, early), false);
    await drop(shared, early);
  });
}

await test('being asked for input, the troubleshooting permission or keeping it to share doesn\'t open your own', async () => {
  const me = subjects.Admin;
  const id = await evaluation({ about: me, inputs: [me] }), other = await evaluation({ about: outsider, status: 'draft' });
  assert.equal(await sees(me, id), false);
  await db.query(`insert into role_permissions (role, permission) values ('admin', 'evals.all')`);
  assert.equal(await sees(me, id), false);
  assert.equal(await sees(me, other), true, 'drafts about somebody else, as before');
  await db.query(`delete from role_permissions where role = 'admin' and permission = 'evals.all'`);
  await db.query('update evals set keeper_id = $2 where id = any($1)', [[id], me]);
  assert.equal(await sees(me, id), false);
  await drop(id, other);
});

await test('whoever writes one keeps it, also with their own email address on it', async () => {
  const id = await evaluation({ about: writer, how: 'email', status: 'draft' });
  assert.equal(await sees(writer, id), true);
  await by(writer, 'eval_set_status', id, 'final');
  assert.equal(await sees(writer, id), true);
  await drop(id);
});

await test('the Summary: averages, the evals behind them and the headcount say nothing about your own', async () => {
  const me = subjects['E-board'];
  const others = [await evaluation({ about: outsider, score: 4 }), await evaluation({ about: subjects.lead, score: 5 })];
  const look = async (uid) => { const r = await rowsOf(uid), s = summarize(r); return { team: s.team.get('Fall 2026'), div: s.divisions[0].cells.get('Fall 2026'), cat: s.catTeam.get('Fall 2026').get('Teamwork'), behind: behind(r, { sem: 'Fall 2026' }).map((x) => x.score), people: teamMakeup(r, 'Fall 2026').total }; };
  const before = await look(me);
  assert.deepEqual([before.team, before.div, before.cat], Array(3).fill({ avg: 4.5, n: 2 }));
  for (const [how, score] of [['subject', 1], ['subject', 5], ['email', 1]]) {
    const id = await evaluation({ about: me, how, score });
    assert.deepEqual(await look(me), before, 'not one number changes when theirs is finished');
    assert.equal((await look(subjects['Chief Engineer'])).team.n, 3, 'somebody else\'s Summary has it');
    await drop(id);
  }
  const id = await evaluation({ about: me, score: 1, status: 'shared' });
  assert.equal((await look(me)).team.n, 3, 'counted once they may read it');
  await drop(id, ...others);
});

await test('looking after evals: your own closed one isn\'t there to move, delete, put back or check', async () => {
  const me = subjects.Admin, colleague = subjects['Admin and President'];
  const gone = /doesn't exist any more/;
  for (const how of ['subject', 'email']) {
    const id = await evaluation({ about: me, how });
    await assert.rejects(by(me, 'eval_change_evaluator', id, me, ''), gone);
    await assert.rejects(by(me, 'eval_remove', id, ''), gone);
    await setStatus(id, 'draft');
    await assert.rejects(by(me, 'eval_change_evaluator', id, me, ''), gone);
    await assert.rejects(by(colleague, 'eval_change_evaluator', id, me, ''), /their own evaluator/);
    await by(colleague, 'eval_change_evaluator', id, subjects['Chief Engineer'], 'Away');
    const log = (uid) => as(uid, () => all('select id from eval_evaluator_changes where eval_id = $1', [id]));
    assert.deepEqual([(await log(me)).length, (await log(colleague)).length], [0, 1]);
    const del = await by(colleague, 'eval_remove', id, 'Twice');
    const list = (uid) => as(uid, () => all('select id from eval_deletions where id = $1', [del]));
    assert.deepEqual([(await list(me)).length, (await list(colleague)).length], [0, 1]);
    const recent = async (uid) => (await by(uid, 'os_recently_deleted')).some((x) => x.id === del);
    assert.deepEqual([await recent(me), await recent(colleague)], [false, true]);
    await assert.rejects(by(me, 'eval_restore', del), /isn't on the list any more/);
    assert.equal(await by(colleague, 'eval_restore', del), id);
    await drop(id);
  }
  const mine = await evaluation({ about: me }), theirs = await evaluation({ about: colleague });
  await db.query('update evals set evaluator_id = $2 where id = any($1)', [[mine, theirs], outsider]);   // breaks the rules: not who is assigned
  await db.query(`update eval_types set settings = settings || '{"assigned": true}' where id = 'member'`);
  await db.query(`insert into eval_assignments (type_id, subject_kind, subject_value, evaluator_kind, evaluator_value) values ('member', 'person', $1, 'person', $3), ('member', 'person', $2, 'person', $3)`, [me, colleague, writer]);
  const checked = async (uid) => (await by(uid, 'eval_rule_check', 'member')).map((x) => x.id);
  assert.deepEqual([(await checked(me)).includes(mine), (await checked(me)).includes(theirs)], [false, true]);
  assert.deepEqual([(await checked(colleague)).includes(mine), (await checked(colleague)).includes(theirs)], [true, false]);
  await db.query('delete from eval_assignments');
  await db.query(`update eval_types set settings = $1 where id = 'member'`, [settings]);
  await drop(mine, theirs);
});

await test('your own self-eval once it is sent in: somebody else moves it, whether or not an evaluation was started', async () => {
  const me = subjects.Admin, colleague = subjects['Admin and President'], to = subjects['Chief Engineer'];
  const self = (await all(`insert into evals (kind, status, evaluator_id, ce_id, member_name, semester, rubric, answers, type_id, type_settings)
    values ('self', 'final', $1, $2, 'Ada', 'Fall 2026', '{"questions":[]}', '{}', 'member', $3) returning id`, [me, writer, settings]))[0].id;
  const answer = async () => by(me, 'eval_change_evaluator', self, to, '').then(() => 'moved', (e) => e.message);
  const lines = async (uid) => { const l = await by(uid, 'hand_over_list', writer); return { shown: l.groups.filter((g) => g.kind === 'eval').flatMap((g) => g.lines.map((x) => x.title)), n: l.others.filter((o) => o.kind === 'eval').map((o) => o.n) }; };
  const first = [await answer(), await lines(me)];
  assert.match(first[0], /somebody else who can assign evaluators/);
  assert.deepEqual(first[1], { shown: [], n: [1] });
  assert.deepEqual((await lines(colleague)).shown, ['Ada']);
  const id = await evaluation({ about: me, self, status: 'draft' });
  assert.deepEqual([await answer(), await lines(me)], first);
  assert.deepEqual((await lines(colleague)).shown, ['Ada Admin']);
  await setStatus(id, 'final');
  assert.deepEqual([await answer(), await lines(me)], first, 'finishing it moves no number');
  await db.query('update evals set keeper_id = $2 where id = $1', [id, colleague]);
  assert.deepEqual(await lines(me), first[1]);
  await setStatus(id, 'shared');
  assert.deepEqual(await lines(me), { shown: [], n: [] });
  await drop(id);
  await by(colleague, 'eval_change_evaluator', self, to, '');
  await drop(self);
});

await test('the message log: messages to others about your closed one aren\'t there, also once it is deleted; everybody else sees them', async () => {
  const me = subjects.Admin, colleague = subjects['Admin and President'], { lead } = subjects;
  const was = (await all(`select value from app_settings where key = 'notifications'`))[0].value;
  await db.query(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
  const s = { ...settings, input: { ...settings.input, on: true }, notify: { submitted: true, input: true, finished: true, meeting: true, shared: true } };
  const log = (uid) => as(uid, () => all(`select id, payload ->> 'what' as what from notification_outbox where event = 'eval_update' order by id`));
  const both = async () => [(await log(me)).length, (await log(colleague)).length];
  const failed = (uid) => by(uid, 'retry_failed_notifications', true);
  for (const how of ['subject', 'email']) {
    await db.query('delete from notification_outbox');
    const id = await evaluation({ about: me, status: 'draft', how, s, inputs: [lead] });
    if (how === 'email') await db.query('update evals set member_email = lower(btrim(member_email)) where id = $1', [id]);
    await call('eval_notify_inputs', id, [], [lead]);
    const n = (await log(colleague)).length;
    assert.ok(n > 0);
    assert.deepEqual((await all('select distinct about_id, about_eval from notification_outbox')), [{ about_id: me, about_eval: id }]);
    assert.deepEqual(await both(), [0, n], how);
    // numbers and "send again": as if it weren't there
    await db.query(`update notification_outbox set status = 'failed', failed_at = now()`);
    const none = { retried: 0, left_out: 0 };
    assert.deepEqual(await failed(me), none);
    assert.notDeepEqual(await failed(colleague), none);
    const one = (await all('select min(id)::int as id from notification_outbox'))[0].id;
    for (const f of ['retry_notification', 'retry_notification_anyway']) await by(me, f, one);
    assert.equal((await all('select status from notification_outbox where id = $1', [one]))[0].status, 'failed');
    // one to the reader is theirs; one about somebody else is as before
    await db.query(`insert into notification_outbox (event, recipient_id, email, channel, about_eval, about_id, payload) values ('eval_update', $1, 'x', 'email', $2, $1, '{"what": "Your evaluation is complete"}')`, [me, id]);
    const other = await evaluation({ about: outsider, status: 'draft', s, inputs: [lead] });
    await call('eval_notify_inputs', other, [], [lead]);
    assert.deepEqual(await both(), [1 + n, 1 + 2 * n]);
    await db.query('delete from notification_outbox where about_eval = $1 and recipient_id = $2 or about_eval = $3', [id, me, other]);
    // shared: they may read it, so the messages are there; then deleted, with a kept copy and without
    await db.query(`update evals set status = 'shared', member_id = $2 where id = $1`, [id, me]);
    assert.deepEqual(await both(), [n, n]);
    await setStatus(id, 'final');
    await by(colleague, 'eval_remove', id, '');
    assert.deepEqual(await both(), [0, n], 'deleted, kept copy');
    await db.query('delete from eval_deletions');
    assert.deepEqual(await both(), [0, n], 'deleted for good');
    await db.query('update notification_outbox set about_id = null');
    assert.deepEqual(await both(), [0, n], 'no account known: by the name on it');
    await drop(other);
  }
  await db.query('delete from notification_outbox');
  await db.query(`update app_settings set value = $1 where key = 'notifications'`, [was]);
});

await test('messages from before 174 are given their evaluation', async () => {
  const old = await freshDb({ upTo: 173 }), q = async (sql, args) => (await old.query(sql, args)).rows;
  const u = ['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2'];
  for (const [i, id] of u.entries()) await old.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `old-${i}@ufl.edu`, { full_name: `Old ${i}` }]);
  const add = async (kind) => (await q(`insert into evals (kind, status, rubric, evaluator_id, subject_id, member_name, semester, type_id) values ($1, 'draft', '{}', $2, $3, 'Old 1', 'F', 'member') returning id`, [kind, u[0], u[1]]))[0].id;
  const live = await add('ce'), removed = await add('ce'), self = await add('self'), gone = await add('ce'), lost = '11111111-2222-4333-8444-555555555555';
  await old.query(`insert into eval_deletions (eval_id, kind, status, snapshot) select id, kind, status, to_jsonb(e) from evals e where id = $1`, [removed]);
  await old.query('delete from evals where id = $1', [removed]);
  // About somebody whose account is gone since: the kept copy still names it
  await old.query(`insert into eval_deletions (eval_id, kind, status, snapshot) select id, kind, status, to_jsonb(e) || '{"subject_id": "00000000-0000-0000-0000-0000000000ff"}' from evals e where id = $1`, [gone]);
  await old.query('delete from evals where id = $1', [gone]);
  const say = (what, path) => old.query(`insert into notification_outbox (event, email, channel, payload) values ('eval_update', 'x', 'email', $1)`, [{ what, member: 'Old 1', app_path: path }]);
  for (const id of [live, removed, lost, self]) await say(id === self ? 'Eval meeting: Monday' : "Your input on Old 1's eval", `evals/#/evals/${id}`);
  await say("Old 1's self-eval is in", 'evals/#/evals');
  await say("Your input on Old 1's eval", `evals/#/evals/${gone}`);
  await old.exec(readFileSync(new URL('../supabase/migrations/' + migrationFiles().find((f) => f.endsWith('_eval_own_stage.sql')), import.meta.url), 'utf8'));
  assert.deepEqual((await q('select about_eval, about_id from notification_outbox order by id')).map((r) => [r.about_eval, r.about_id]),
    [[live, u[1]], [removed, u[1]], [lost, null], [null, null], [null, null], [gone, null]]);
  await old.close();
});

await test('the notes people gave for it stay between them and the writer', async () => {
  const me = subjects.Admin, id = await evaluation({ about: me, inputs: [subjects.lead] });
  await db.query(`insert into eval_input_notes (eval_id, author_id, author_name, body) values ($1, $2, 'Lee', 'A note')`, [id, subjects.lead]);
  const notes = (uid) => as(uid, () => all('select body from eval_input_notes')).then((r) => r.length);
  assert.deepEqual([await notes(me), await notes(writer), await notes(subjects.lead)], [0, 1, 1]);
  await drop(id);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
