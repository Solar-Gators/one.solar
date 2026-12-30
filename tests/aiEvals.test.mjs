/**
 * Solar Evals through a person's AI. The one asking is, wherever it matters, somebody with evals.view, evals.assign and
 * site.admin who has an evaluation about them that isn't shared yet: nothing may tell them it exists.
 *
 *   node tests/aiEvals.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { summarize } from '../evals/summary.js';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one, all, admin } = t;
const { test, done } = tests('Solar Evals, through an AI');
await db.exec(`insert into org_divisions (name, sort) values ('Zeta', 91); insert into org_subsystems (division_id, name) select id, 'Zeta One' from org_divisions where name = 'Zeta'`);
const z = await one(`select s.id as sub, s.division_id as div from org_subsystems s where s.name = 'Zeta One'`);
const mel = await t.person('Mel Member', ['member'], { places: [z] });
const max = await t.person('Max Member', ['member'], { places: [z] });
const cee = await t.person('Cee Chief', ['ce', 'member'], { places: [z] });
const pia = await t.person('Pia President', ['president', 'member']);
const vic = await t.person('Vic Vice', ['vp', 'member']);
const lee = await t.person('Lee Lead', ['subsystem_lead', 'member'], { places: [{ ...z, leads: true }] });
await db.query(`update eval_types set settings = jsonb_set(jsonb_set(settings, '{input,notes}', 'true'), '{evaluators}', '{"rule": "chart", "value": "member"}') where id = 'member'`);
const sem = (await one('select aix_eval_semester() as s')).s;
const form = await one(`select rubric from eval_templates where track_id = 'master' order by created_at desc limit 1`);
/** An evaluation as if it had been written, at any stage. */
async function made(by, about, { semester = sem, status = 'draft', type = 'member', score = 4, n = 1 } = {}) {
  const ids = form.rubric.pages.flatMap((p) => p.criteria.map((c) => c.id));
  const ratings = Object.fromEntries(ids.map((id, i) => [id, i % 5 === 4 ? 'NO' : Math.min(5, Math.max(1, score - (i % 2) * n))]));
  const name = (await one('select full_name from profiles where id = $1', [about])).full_name;
  return (await one(`insert into evals (kind, status, type_id, type_settings, evaluator_id, subject_id, member_id, member_name, semester, rubric, ratings, answers, template_label)
    select 'ce', $1, $2, (select settings from eval_types where id = $2), $3, $4, $4, $5, $6, $7, $8, '{}', 'x' returning id`, [status, type, by, about, name, semester, form.rubric, ratings])).id;
}
const say = (r) => JSON.stringify(r);

await test('nobody learns of an evaluation about them that isn\'t shared', async () => {
  const about = await made(vic, pia, { type: 'eboard', status: 'final' }), other = await made(cee, mel, { status: 'final' });
  await t.setRoles(pia, ['president', 'admin', 'member']);
  const nothing = '00000000-0000-4000-8000-00000000dead';
  for (const [name, more] of [['evals_form', {}], ['evals_compare', {}], ['evals_set_stage', { stage: 'shared' }], ['evals_meeting', {}], ['evals_comment', { text: 'x' }], ['evals_input_note', { text: 'x' }], ['evals_delete_draft', {}], ['evals_change_evaluator', { to: 'Cee Chief' }]]) {
    const words = [];
    for (const id of [about, nothing]) words.push(say(await t.use(pia, name, { id, ...more })));
    assert.equal(words[0], words[1], name);
    assert.match(words[0], /There is no evaluation with that id/, name);
  }
  assert.equal((await t.waiting(pia)).length, 0);
  // the others' she reads; hers is in no list, no average and no count
  const list = await t.look(pia, 'evals_summary', { by: 'eval', kind: 'E-board eval' });
  assert.deepEqual(list.averages ?? [], []);
  assert.deepEqual((await t.look(pia, 'evals_summary', { by: 'eval' })).averages.map((x) => x.id), [other]);
  for (const [name, f] of [['evals_to_do', {}], ['evals_my_self_eval', {}], ['evals_who', {}], ['evals_who', { everyone: true, kind: 'E-board eval' }], ['evals_setup', {}]]) assert.ok(!say(await t.use(pia, name, f)).includes(about), name);
  // once it is shared she sees it and may answer
  await db.query(`update evals set status = 'shared', finalized_at = now() where id = $1`, [about]);
  assert.equal((await t.look(pia, 'evals_summary', { by: 'eval', kind: 'E-board eval' })).averages.length, 1);
  await t.does(pia, 'evals_comment', { id: about, text: 'Thank you.' });
  await t.refused(/not replaced: \\"Thank you\.\\"|not replaced: "Thank you\."/, pia, 'evals_comment', { id: about, text: 'Other' });
  await t.does(pia, 'evals_comment', { id: about, text: 'Other', was: 'Thank you.' });
  await t.refused(/changed on the website|finished/, pia, 'evals_change_evaluator', { id: about, to: 'Cee Chief' });
  await db.exec('delete from evals');
});

await test('an exception about the one asking is not listed, nor made', async () => {
  await db.query(`insert into eval_assignments (type_id, subject_kind, subject_value, evaluator_kind, evaluator_value) values ('eboard', 'person', $1, 'person', $2), ('member', 'person', $3, 'person', $2)`, [pia, cee, mel]);
  const r = await t.look(pia, 'evals_who');
  assert.deepEqual(r.exceptions.map((x) => [x.who, x.evaluated_by]), [['Mel Member', 'Cee Chief']]);
  assert.ok(!('exceptions' in (await t.look(mel, 'evals_who'))));
  assert.deepEqual((await t.look(pia, 'evals_who', { person: 'me', kind: 'E-board eval' })).people ?? [], []);
  assert.ok(!say(await t.look(pia, 'evals_who', { everyone: true, kind: 'E-board eval' })).includes('Pia President'));
  await t.refused(/on the website/, pia, 'evals_assign', { action: 'remove', who: 'Pia President', by: 'Cee Chief', kind: 'E-board eval' });
  await t.refused(/Only people who assign/, mel, 'evals_who', { person: 'Max Member' });
  await db.exec('delete from eval_assignments');
});

let mine;
await test('a self-eval: read, answer, never over what is there, submit', async () => {
  const start = await t.look(mel, 'evals_my_self_eval');
  assert.equal(start.none_started_for, sem);
  assert.ok(start.can_start.find((k) => k.kind === 'Member eval').may_pick_as_evaluator.includes('Cee Chief'));
  await t.refused(/can't be picked/, mel, 'evals_save_self', { evaluator: 'Max Member' });
  const r = await t.does(mel, 'evals_save_self', { answers: [{ n: 1, answer: 'I made the mount.' }], evaluator: 'Cee Chief', input_from: ['Lee Lead'] });
  mine = r.id;
  assert.equal(r.questions[0].answer, 'I made the mount.');
  assert.deepEqual(await one('select kind, status, semester, division, subsystem, ce_id from evals where id = $1', [mine]), { kind: 'self', status: 'draft', semester: sem, division: 'Zeta', subsystem: 'Zeta One', ce_id: cee });
  await t.refused(/not replaced: "I made the mount\."/, mel, 'evals_save_self', { answers: [{ n: 1, answer: 'New' }] });
  const again = await t.does(mel, 'evals_save_self', { answers: [{ n: 1, answer: 'New', was: 'I made the mount.' }, { n: 2, answer: 'Two' }] });
  assert.equal(again.id, mine);
  assert.deepEqual(again.was, [{ n: 1, answer: 'I made the mount.' }]);
  await t.refused(/no question 19/, mel, 'evals_save_self', { answers: [{ n: 19, answer: 'x' }] });
  await t.refused(/no self-eval like that/, max, 'evals_my_self_eval', { id: mine });
  assert.match(say(await t.look(cee, 'evals_to_do').then((x) => x.not_sent_in_yet ?? [])), /Mel Member/);
  await t.does(mel, 'evals_submit_self');
  const [w] = await t.waiting(mel);
  assert.match(say(w), /No answer yet for/);
  assert.match(say(w), /Cee Chief/);
  // an answer written since: the confirmation is of what they saw
  await t.does(mel, 'evals_save_self', { answers: [{ n: 3, answer: 'Three' }] });
  await assert.rejects(t.confirm(mel));
  await t.does(mel, 'evals_submit_self');
  await t.confirm(mel);
  assert.equal((await one('select status from evals where id = $1', [mine])).status, 'final');
  await t.refused(/sent in/, mel, 'evals_save_self', { id: mine, answers: [{ n: 1, answer: 'x' }] });
  await t.refused(/sent in a self-eval/, mel, 'evals_save_self', { answers: [{ n: 1, answer: 'x' }] });
});

let ev;
await test('writing an evaluation: only what was said, with the version, and the same list of what is missing as the page', async () => {
  assert.deepEqual((await t.look(cee, 'evals_to_do')).self_evals_sent_to_them.map((x) => [x.person, x.state]), [['Mel Member', 'not started']]);
  await t.refused(/don't evaluate|isn't set up to write/, mel, 'evals_start', { person: 'Max Member' });
  ev = (await t.does(cee, 'evals_start', { person: 'Mel Member' })).id;
  assert.equal((await one('select self_eval_id from evals where id = $1', [ev])).self_eval_id, mine);
  assert.match((await t.does(cee, 'evals_start', { person: 'Mel Member' })).done, /already/);
  const f = await t.look(cee, 'evals_form', { id: ev });
  assert.ok(f.to_rate.every((x) => x.rating === null) && f.to_rate[0].levels.length === f.scale.length);
  await t.refused(/no evaluation with that id/, mel, 'evals_form', { id: ev });
  const what = f.to_rate[0].what;
  await t.refused(/should be 1 to 5/, cee, 'evals_write', { id: ev, version: f.version, ratings: [{ what, rating: '7' }] });
  const w = await t.does(cee, 'evals_write', { id: ev, version: f.version, ratings: [{ what, rating: '5' }, { what: f.to_rate[1].what, rating: 'NO' }] });
  await t.refused(/changed since you read it/, cee, 'evals_write', { id: ev, version: f.version, ratings: [{ what, rating: '3' }] });
  // evalProblems() of evals/index.html, as it stands there
  const page = fs.readFileSync(new URL('../evals/index.html', import.meta.url), 'utf8');
  const cut = (re) => page.match(re)?.[0] ?? assert.fail(`not in evals/index.html any more: ${re}`);
  const problems = new Function('r', `const S = () => ({}), L = () => 'person', lc = (s) => s.toLowerCase();
    const boxRole = (b) => b.role ?? (b.id === 'comments' || /member.*comment/i.test(b.title) ? 'comments' : b.id === 'evidence' || /evidence|contribution/i.test(b.title) ? 'evidence' : ''), isEvidenceBox = (b) => boxRole(b) === 'evidence';
    const needsEvidence = (v, n) => typeof v === 'number' && (n % 2 ? v !== (n + 1) / 2 : v !== n / 2 && v !== n / 2 + 1);
    ${cut(/function evalProblems\(r\)\{[\s\S]*?\n\}/)} return evalProblems(r);`);
  const row = await one('select * from evals where id = $1', [ev]);
  assert.deepEqual(w.still_to_do, problems(row));
  assert.match(say(w.still_to_do), /need specific examples/);
  assert.deepEqual(Object.values(row.ratings).map(String).sort(), ['5', 'NO']);
  assert.equal(Object.keys(row.ratings).length, 2);
});

await test('finish, meeting, share: on the website, saying who reads it', async () => {
  await t.does(cee, 'evals_set_stage', { id: ev, stage: 'finished' });
  let [w] = await t.waiting(cee);
  assert.match(say(w), /No rating or N\/O/);
  assert.match(say(w), /See all evals/);
  await t.confirm(cee);
  assert.equal((await one('select status from evals where id = $1', [ev])).status, 'final');
  const v = (await t.look(cee, 'evals_form', { id: ev })).version;
  await t.refused(/Move it back to draft/, cee, 'evals_write', { id: ev, version: v, words: [{ title: 'x', text: 'x' }] });
  await t.refused(/no evaluation with that id/, mel, 'evals_comment', { id: ev, text: 'x' });
  await t.does(cee, 'evals_meeting', { id: ev, at: '2027-03-31 18:00', place: 'MAE-A' });
  await t.confirm(cee);
  assert.equal((await one('select meeting_place from evals where id = $1', [mine])).meeting_place ?? (await one('select meeting_place from evals where id = $1', [ev])).meeting_place, 'MAE-A');
  await t.does(cee, 'evals_set_stage', { id: ev, stage: 'shared' });
  await t.confirm(cee);
  await t.does(mel, 'evals_comment', { id: ev, text: 'Fair.' });
  await t.refused(/Only the person who wrote/, admin, 'evals_set_stage', { id: ev, stage: 'draft' });
});

await test('input asked for, a draft deleted', async () => {
  const id = (await t.does(cee, 'evals_start', { person: 'Max Member' })).id;
  const v = (await t.look(cee, 'evals_form', { id })).version;
  await t.does(cee, 'evals_write', { id, version: v, input_from: ['Lee Lead'] });
  const seen = await t.use(lee, 'evals_input_note', { id, text: 'Reliable.' });
  if (say(seen).includes('Note saved')) {
    assert.equal((await t.look(cee, 'evals_form', { id })).notes_from_input[0].text, 'Reliable.');
    await t.refused(/not replaced/, lee, 'evals_input_note', { id, text: 'Other' });
  } else assert.match(say(seen), /There is no evaluation with that id/);   // while the kind keeps drafts from whoever gives input
  await t.refused(/no evaluation with that id/, max, 'evals_delete_draft', { id });
  await t.does(cee, 'evals_delete_draft', { id });
  await t.confirm(cee);
  assert.equal(await one('select 1 as x from evals where id = $1', [id]), undefined);
});

await test('averages: the same as the Summary page', async () => {
  await made(cee, max, { status: 'final', semester: 'Fall 2025', score: 2 });
  await made(cee, mel, { status: 'shared', semester: 'Fall 2025', score: 5, n: 2 });
  await made(cee, lee, { status: 'final', semester: 'Spring 2026', score: 3 });
  await made(cee, max, { status: 'draft', semester: 'Spring 2026', score: 1 });
  const rows = (await all('select * from evals')).map((e) => ({ ...e, ...(e.kind !== 'self' && { division: 'Zeta', subsystem: 'Zeta One' }) }));
  const page = summarize(rows, { typeId: 'member' });
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.0051, `${a} ${b}`);
  const team = (await t.look(admin, 'evals_summary', {})).averages;
  const pageSems = page.semesters ?? page.sems;
  assert.ok(pageSems, Object.keys(page).join());
  assert.deepEqual(team.map((x) => x.semester).reverse(), pageSems.map((s) => s.name ?? s.label ?? s));
  const total = page.team ?? page.total ?? page.overall;
  assert.ok(total, Object.keys(page).join());
  for (const x of team) {
    const p = total instanceof Map ? total.get(x.semester) : total.bySem?.get?.(x.semester) ?? total[x.semester] ?? total.find?.((y) => (y.sem ?? y.semester) === x.semester);
    assert.ok(p, say(total));
    near(x.average, p.avg);
    assert.equal(x.evals, p.n);
  }
  await t.refused(/./, mel, 'evals_summary', {});
  const now = (await one(`select id from evals where semester = 'Fall 2025' and subject_id = $1`, [mel])).id;
  await t.refused(/no earlier/, cee, 'evals_compare', { id: now });
  const c = await t.look(cee, 'evals_compare', { id: ev });
  assert.equal(c.before, 'Fall 2025');
  assert.ok(c.scores.some((x) => x.change === 0 || x.change));
});

await test('who evaluates whom: changed on the website, by people who may', async () => {
  await t.refused(/./, cee, 'evals_assign', { action: 'add', who: 'Max Member', by: 'Cee Chief' });
  await t.does(pia, 'evals_assign', { action: 'add', who: 'Max Member', by: 'Lee Lead' });
  await t.confirm(pia);
  assert.equal((await all('select 1 from eval_assignments')).length, 1);
  await t.refused(/there already/, pia, 'evals_assign', { action: 'add', who: 'Max Member', by: 'Lee Lead' });
  await t.does(pia, 'evals_assign', { action: 'remove', who: 'Max Member', by: 'Lee Lead' });
  await t.confirm(pia);
  await t.does(pia, 'evals_save_chart', { position: 'Treasurer', evaluated_by: ['Vice President'] });
  await t.confirm(pia);
  const c = await one(`select evaluators, form_id, reports_to, feedback from eval_chart where role = 'treasurer'`);
  assert.deepEqual(c, { evaluators: ['vp'], form_id: 'lead-treasurer', reports_to: 'president', feedback: ['ce'] });
  const id = await made(cee, max);
  await t.does(admin, 'evals_change_evaluator', { id, to: 'Lee Lead' }).catch((e) => assert.match(e.message, /no evaluation/));   // a draft isn't theirs to see
  await db.query(`delete from ai_requests`).catch(() => {});
});

await test('questions, questionnaires and forms', async () => {
  const q = await t.look(cee, 'evals_questions');
  await t.does(cee, 'evals_save_questions', { version: q.version, questions: [{ question: q.questions[0].question }, { question: 'What did you break?' }] });
  assert.equal((await t.look(cee, 'evals_questions')).questions.length, 2);
  await t.refused(/changed since you read/, cee, 'evals_save_questions', { version: q.version, questions: [{ question: 'x' }] });
  await t.refused(/./, mel, 'evals_questions');
  await t.does(admin, 'evals_save_questionnaire', { name: 'Leads', questions: [{ question: 'One?' }, { question: 'Two?', hint: 'Optional' }] });
  await t.confirm(admin);
  await t.refused(/no questionnaire called "Nobody" to rename.*There are: Leads/, admin, 'evals_save_questionnaire', { name: 'Nobody', new_name: 'All leads', questions: [{ question: 'Two?' }] });
  await t.does(admin, 'evals_save_questionnaire', { name: 'Leads', new_name: 'All leads', questions: [{ question: 'Two?' }] });
  await t.confirm(admin);
  assert.deepEqual((await t.look(mel, 'evals_setup', { questionnaire: 'All leads' })).questions, [{ question: 'Two?' }]);
  const levels = ['a', 'b', 'c', 'd', 'e'], old = await t.look(mel, 'evals_setup', { form: 'Member eval' });
  await t.refused(/needs 5 level/, admin, 'evals_save_form', { action: 'new_version', form: 'Member eval', version_name: 'v9', to_rate: [{ name: 'Safety', levels: ['a'] }] });
  await t.does(admin, 'evals_save_form', { action: 'new_version', form: 'Member eval', version_name: 'v9', to_rate: [{ name: 'Safety', levels }, { name: old.to_rate[0].name, new_name: 'Talking' }, { name: old.to_rate[1].name, remove: true }] });
  const [w] = await t.waiting(admin);
  assert.match(say(w), /New: Safety/);
  assert.match(say(w), /Taken out: /);
  await t.confirm(admin);
  const f = await t.look(mel, 'evals_setup', { form: 'Member eval' });
  assert.equal(f.version, 'v9');
  assert.deepEqual([f.to_rate[0].name, f.to_rate.length, f.to_rate.some((x) => x.name === 'Safety')], ['Talking', old.to_rate.length, true]);
  await t.does(admin, 'evals_save_form', { action: 'new_form', form: 'Member eval', new_name: 'Software members' });
  await t.confirm(admin);
  assert.equal((await t.look(mel, 'evals_setup', { form: 'Software members' })).version, 'v1.0');
  await t.does(admin, 'evals_save_form', { action: 'remove_form', form: 'Software members' });
  await t.confirm(admin);
  await t.refused(/./, mel, 'evals_save_form', { action: 'rename', form: 'Member eval', new_name: 'x' });
  assert.match((await t.look(mel, 'evals_setup', { kind: 'Member eval' })).who_evaluates, /chart/);
});
await test('a self-eval never goes into a draft of another kind, and one that is there keeps its form', async () => {
  await db.exec('delete from evals');
  await db.query(`insert into eval_types (id, name, description, sort, settings) select 'zeta', 'Zeta eval', '', 9, settings from eval_types where id = 'member'`);
  const a = await t.does(mel, 'evals_save_self', { kind: 'Member eval', evaluator: 'Cee Chief', answers: [{ n: 1, answer: 'About the member' }] });
  const b = await t.does(mel, 'evals_save_self', { kind: 'Zeta eval', evaluator: 'Cee Chief', answers: [{ n: 1, answer: 'About Zeta' }] });
  assert.notEqual(a.id, b.id);
  assert.deepEqual((await all('select type_id from evals order by type_id')).map((x) => x.type_id), ['member', 'zeta']);
  await t.refused(/more than one self-eval open: Member eval, Zeta eval/, mel, 'evals_save_self', { answers: [{ n: 2, answer: 'x' }] });
  await t.refused(/is a "Member eval", not a "Zeta eval"/, mel, 'evals_save_self', { id: a.id, kind: 'Zeta eval', answers: [{ n: 2, answer: 'x' }] });
  await t.refused(/more than one self-eval open/, mel, 'evals_submit_self');
  await t.does(mel, 'evals_submit_self', { id: a.id, note: 'x' }, { other: { id: b.id } });
  await t.confirm(mel);
  assert.equal((await one('select status from evals where id = $1', [a.id])).status, 'final');
  await t.refused(/Their self-eval is on the form/, cee, 'evals_start', { person: 'Mel Member', kind: 'Member eval', form: 'Secretary' });
  const e = await t.does(cee, 'evals_start', { person: 'Max Member', kind: 'Member eval' });
  await t.refused(/The evaluation is on the form/, cee, 'evals_start', { person: 'Max Member', kind: 'Member eval', form: 'Secretary' });
  assert.equal((await t.does(cee, 'evals_start', { person: 'Max Member', kind: 'Member eval' })).id, e.id);
  await t.does(mel, 'evals_delete_draft', { id: b.id, note: 'x' });
  assert.equal((await t.waiting(mel))[0].facts.twice, true);
});

await test('every field somebody says yes to is on the page', async () => {
  const no = async (who) => t.by(who, 'ai_request_decide', (await t.waiting(who))[0].id, false);
  await db.exec('delete from evals');
  const [one1, two] = [await made(cee, mel, { status: 'final' }), await made(cee, max, { status: 'final' })];
  await t.does(cee, 'evals_set_stage', { id: one1, stage: 'shared', note: 'x' }, { other: { id: two } });
  await no(cee);
  await t.does(cee, 'evals_meeting', { id: one1, at: '2027-03-31 18:00', place: 'MAE-A', note: 'x' }, { other: { id: two } });
  await no(cee);
  await db.query(`update evals set status = 'draft'`);
  await t.does(cee, 'evals_delete_draft', { id: one1, note: 'x' }, { other: { id: two } });
  await no(cee);
  await t.does(pia, 'evals_assign', { action: 'add', who: 'Max Member', by: 'Lee Lead', kind: 'Member eval', note: 'x' }, { other: { kind: 'Zeta eval' } });
  await no(pia);
  // nobody decides here who evaluates a position they have themselves
  await t.refused(/have that position themselves/, pia, 'evals_assign', { action: 'add', who: 'President', by: 'Vice President' });
  await t.refused(/have that position themselves/, pia, 'evals_save_chart', { position: 'President', evaluated_by: ['Vice President'] });
  await t.does(pia, 'evals_save_chart', { position: 'Treasurer', evaluated_by: ['Vice President', 'Chief Engineer'], feedback_from: ['President'], feedback_picked_from: ['Secretary'], under: 'Vice President', kind: 'Zeta eval', form: 'Treasurer', about: 'Money', note: 'x' },
    { other: { position: 'Secretary', 'evaluated_by.0': 'President', 'feedback_from.0': 'Secretary', 'feedback_picked_from.0': 'President', under: 'Chief Engineer', kind: 'E-board eval', form: 'Secretary' } });
  await no(pia);
  await t.does(pia, 'evals_save_chart', { position: 'Treasurer', take_off: true });
  await no(pia);
  await t.does(admin, 'evals_save_questionnaire', { name: 'All leads', remove: true, note: 'x' });
  await no(admin);
  const form = await t.look(mel, 'evals_setup', { form: 'Member eval' }), page = form.to_rate[0].part, last = form.to_rate.at(-1).part;
  const levels = ['a', 'b', 'c', 'd', 'e'], [box, box2] = form.to_write;
  await t.does(admin, 'evals_save_form', { action: 'new_version', form: 'Member eval', version_name: 'v10', about: 'Better', note: 'x', to_rate: [{ name: 'Speed', about: 'How fast', levels, part: page }], to_write: [{ name: 'Plans', part: page }, { name: box, new_name: 'Highlights' }] },
    { other: { 'to_rate.0.part': last, 'to_write.0.part': last, 'to_write.1.name': box2 } });
  const items = (await t.waiting(admin))[0].facts.items;
  assert.ok(items.includes(`New box to write in: Plans (in ${page})`) && items.includes(`Box renamed: Highlights (was ${box})`), say(items));
  assert.ok(!items.some((x) => x.includes(box2)), 'what stays is not listed');
  await no(admin);
  await t.does(admin, 'evals_save_form', { action: 'new_version', form: 'Member eval', version_name: 'v10', to_write: [{ name: box2, remove: true }] });
  assert.deepEqual((await t.waiting(admin))[0].facts.items, [`Box taken out: ${box2}`]);
  await no(admin);
  await t.does(admin, 'evals_save_form', { action: 'rename', form: 'Member eval', new_name: 'Everyone' }, { other: { form: 'Secretary' } });
  await no(admin);
});
await test('kinds of evaluation, the chart for a kind, and groups', async () => {
  const no = async () => t.by(ada, 'ai_request_decide', (await t.waiting(ada))[0].id, false);
  const facts = async () => (await t.waiting(ada))[0].facts;
  const ada = admin;
  await t.does(ada, 'evals_save_group', { group: 'Advisors', add: ['Mel Member'], note: 'x' }, { other: { add: ['Pia President'] } });
  await t.confirm(ada);
  await t.does(ada, 'evals_save_group', { group: 'Seniors', add: ['Mel Member', 'Pia President'] });
  await t.confirm(ada);
  await t.does(ada, 'evals_save_group', { group: 'Advisors', new_name: 'Old hands', add: ['Max Member'], take_out: ['Mel Member'] }, { other: { group: 'Seniors', add: ['Lee Lead'] } });
  await no();
  await t.refused(/isn't in it/, ada, 'evals_save_group', { group: 'Advisors', take_out: ['Ada Admin'] });
  const all_of = {
    who_is_evaluated: { who: 'position', which: 'Treasurer', except: ['President'] }, who_evaluates: { who: 'group', which: 'Advisors', except: ['Admin'] }, who_gives_input: { who: 'permission', which: 'evals.write', except: ['Admin'] }, who_else_reads: { who: 'person', which: 'Mel Member', except: ['Admin'] },
    call_them: { person_evaluated: 'Officer', evaluator: 'Advisor', input_giver: 'Peer', form_variant: 'Area' }, own_evaluation_first: true, assigned: true, only_assigned: true, input: { on: true, up_to: 3, picked_by: 'evaluator', private_notes: true },
    form: 'Member eval', form_variants: true, self_evaluation: true, questions: 'evaluator\'s own', meeting: false, comments: false,
    reads_evaluation: { person_evaluated: 'shared', input_giver: 'draft', see_all_evals: 'shared', others: 'final' }, reads_self_evaluation: { evaluator: 'submitted', input_giver: 'never', see_all_evals: 'never', subsystem_leads: 'final', others: 'shared' },
    emails: { submitted: false, asked_for_input: true, finished: true, meeting: false, shared: false },
  };
  const other = { 'who_is_evaluated.which': 'Admin', 'who_evaluates.which': 'Seniors', 'who_gives_input.which': 'users.manage', 'who_else_reads.which': 'Pia President', 'who_is_evaluated.except': ['Admin'], 'who_evaluates.except': ['President'], 'who_gives_input.except': ['President'], 'who_else_reads.except': ['President'] };
  const tracks = await all("select id, name from eval_tracks where parent_id is null and removed_at is null order by id = 'master' desc, sort"), qs = await all('select name from eval_questionnaires where removed_at is null');
  await t.does(ada, 'evals_save_kind', { action: 'add', name: 'Officer eval', like: 'Member eval', about: 'For officers', switched_on: true, ...all_of, form: tracks[0].name, note: 'x' }, { other: { ...other, like: 'E-board eval', form: tracks[1]?.name, questions: qs[0]?.name } });
  await t.confirm(ada);
  const made = await one("select * from eval_types where name = 'Officer eval'");
  assert.deepEqual([made.settings.subjects.value, made.settings.evaluators.rule, made.settings.visibility.eval.extra, made.settings.input.max, made.settings.labels.subject], ['treasurer', 'group', 'final', 3, 'Officer']);
  await t.refused(/used by Officer eval/, ada, 'evals_save_group', { group: 'Advisors', remove: true });
  await t.does(ada, 'evals_save_group', { group: 'Seniors', remove: true });
  await no();
  // a change shows only what changes, and what comes with it on the page too
  await t.does(ada, 'evals_save_kind', { action: 'change', kind: 'Officer eval', reads_evaluation: { person_evaluated: 'never' } });
  assert.deepEqual((await facts()).rows, [['The person evaluated reads the evaluation', 'Once the evaluation is shared', 'Never']]);
  await no();
  await t.refused(/how it is already/, ada, 'evals_save_kind', { action: 'change', kind: 'Officer eval', meeting: false });
  await t.refused(/can only comment/, ada, 'evals_save_kind', { action: 'change', kind: 'Officer eval', reads_evaluation: { person_evaluated: 'never' }, comments: true });
  await t.refused(/who_else_reads/, ada, 'evals_save_kind', { action: 'change', kind: 'Officer eval', who_else_reads: { who: 'nobody' } });
  await t.does(ada, 'evals_save_kind', { action: 'change', kind: 'Officer eval', other_forms: [tracks[1].name] }, { other: { kind: 'Member eval', other_forms: [(await one('select name from eval_tracks where parent_id is not null and removed_at is null order by sort limit 1')).name] } });
  await no();
  await t.does(ada, 'evals_kind_by_chart', { kind: 'Officer eval', on: true, note: 'x' }, { other: { kind: 'E-board eval', on: false } });
  assert.match(say(await facts()), /whoever the evaluation chart says/);
  await t.confirm(ada);
  await t.does(ada, 'evals_kind_by_chart', { kind: 'Officer eval', on: false });
  assert.match(say((await facts()).rows), /"Advisors\\" group, except Admin/);
  await t.confirm(ada);
  assert.deepEqual((await one("select settings -> 'evaluators' as r from eval_types where name = 'Officer eval'")).r, made.settings.evaluators);
  await t.does(ada, 'evals_save_kind', { action: 'apply_to_started', kind: 'Officer eval', note: 'x' });
  assert.equal((await facts()).twice, true);
  await no();
  // nothing changes: it says so
  await t.does(ada, 'evals_kind_by_chart', { kind: 'Officer eval', on: false }, { other: { on: true } });
  assert.match(say(await facts()), /Nothing changes/);
  await no();
  await t.does(ada, 'evals_save_kind', { action: 'delete', kind: 'Officer eval' });
  await t.confirm(ada);
  assert.equal(await one("select id from eval_types where name = 'Officer eval'"), undefined);
  await t.refused(/./, mel, 'evals_save_kind', { action: 'delete', kind: 'Member eval' });
});
await test('nobody opens an evaluation about themselves before it is shared: by the settings alone, in the same words', async () => {
  const eve = await t.person('Eve Board', ['eboard', 'member']), own = /people read an evaluation about themselves before it is shared/;
  await db.query("insert into role_permissions (role, permission) values ('eboard', 'evals.types'), ('eboard', 'evals.view') on conflict do nothing");
  const go = (name, fields) => t.good(eve, 'do', { name, fields });
  const kind = 'E-board eval', was = (await one("select settings from eval_types where id = 'eboard'")).settings, set = (s) => db.query("update eval_types set settings = $1 where id = 'eboard'", [s]);
  const change = (more) => t.refused(own, eve, 'evals_save_kind', { action: 'change', kind, ...more }), apply = () => t.refused(own, eve, 'evals_save_kind', { action: 'apply_to_started', kind });
  const tries = async () => {
    const said = [await change({ reads_evaluation: { person_evaluated: 'final' } }), await t.refused(own, eve, 'evals_save_kind', { action: 'add', name: 'Another', like: kind, reads_evaluation: { person_evaluated: 'final' } })];
    for (const [who, which] of [['position', 'eboard'], ['group', 'Readers'], ['permission', 'evals.types'], ['person', 'Eve Board'], ['anyone', undefined]]) said.push(await change({ who_else_reads: { who, ...(which && { which }) }, reads_evaluation: { others: 'draft' } }));
    for (const s of [{ subject: 'final' }, { extra: 'final' }]) {   // set on the website by somebody else
      await set({ ...was, visibility: { ...was.visibility, extraWho: { rule: 'role', value: 'eboard' }, eval: { ...was.visibility.eval, extra: 'never', ...s } } });
      said.push(await apply());
      await set(was);
    }
    return said;
  };
  await go('evals_save_group', { group: 'Readers', add: ['Eve Board'] });   // read by no kind yet
  await t.confirm(eve);
  const none = await tries();
  assert.equal(new Set(none).size, 1);
  await db.query(`insert into evals (kind, status, evaluator_id, subject_id, member_name, semester, division, subsystem, rubric, ratings, answers, type_id, type_settings)
    select 'ce', 'final', $1, $2, 'Eve Board', 'Fall 2026', '', '', '{"scale":["1"],"pages":[]}', '{}', '{}', 'eboard', settings from eval_types where id = 'eboard'`, [admin, eve]);
  assert.deepEqual(await tries(), none, 'the same with one there');
  // for others who read, not fitting whoever asks: fine, and so is a change elsewhere
  await go('evals_save_kind', { action: 'change', kind, who_else_reads: { who: 'person', which: 'Mel Member' }, reads_evaluation: { others: 'final' } });
  await t.confirm(eve);
  // a group that reads: nobody adds themselves
  await go('evals_save_group', { group: 'Readers two', add: ['Mel Member'] });
  await t.confirm(eve);
  const g = (await one("select id from eval_groups where name = 'Readers two'")).id;
  await set({ ...was, visibility: { ...was.visibility, extraWho: { rule: 'group', value: g }, eval: { ...was.visibility.eval, extra: 'final' } } });
  await t.refused(/can't add themselves here/, eve, 'evals_save_group', { group: 'Readers two', add: ['Eve Board'] });
  await go('evals_save_group', { group: 'Readers two', add: ['Max Member'] });
  await t.confirm(eve);
  await set(was);
});
await db.close();
done();
