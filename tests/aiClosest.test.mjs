/**
 * Migration 186: when nothing has every word, an AI's "search" shows the closest, says what is missing, and never says anything about
 * a record this person can't see.   node tests/aiClosest.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one, all, admin } = t;
const { test, done } = tests('An AI\'s search shows the closest (186)');

const mel = await t.person('Mel Member', ['member']);
const rea = await t.person('Rea Reads', ['member'], { level: 'read' });
const lea = await t.person('Lea Leads', ['member', 'subsystem_lead']);
const tia = await t.person('Tia Treasurer', ['member', 'treasurer']);
const gus = await t.person('Gus Guest', ['guest']);
const alu = await t.person('Alu Alum', ['alumni']);
const space = async (key, name, visibility) => {
  const p = await t.by(admin, 'pm_save_project', null, { key, name });
  await db.query(`update pm_projects set visibility = $2, team_role_id = (select id from pm_roles where project_id = $1 and key = 'viewer') where id = $1`, [p.id, visibility]);
  return p;
};
const open = await space('CO', 'Quarz open', 'team');
const hidden = await space('CH', 'Quarz hidden', 'private');
const item = async (p, title, more = {}) => t.as(admin, async () => t.call('pm_create_item', null, { project_id: p.id, title, type_id: (await one('select id from pm_types where project_id = $1 and level = 1 and archived_at is null order by sort limit 1', [p.id])).id, ...more }));
await item(open, 'Roll cage sims, front impact');
await item(open, 'Roll cage tubes');
await item(open, 'Manufacture the lids');
const glue = await item(open, 'Glue for the canopy');
await db.query(`insert into pm_comments (project_id, item_id, author_id, body) values ($1, $2, $3, 'Cured it twice, holds well')`, [open.id, glue.id, admin]);
for (let i = 0; i < 30; i++) await item(open, `Bracket number ${i}`);
await item(hidden, 'Roll cage zebrium validation');
await item(hidden, 'Zebrium gearbox plan');

const ask = (who, q, app) => t.good(who, 'search', { q, ...(app ? { app } : {}) });
const names = (r) => r.results.map((x) => x.title.split(' · ').pop());

await test('the most of the words, rare ones first, marked as no full match with what is missing', async () => {
  const r = await ask(mel, 'roll cage fatigue');
  assert.deepEqual(names(r).sort(), ['Roll cage sims, front impact', 'Roll cage tubes']);
  assert.ok(r.results.every((x) => x.missing === 'fatigue'));
  assert.match(r.says, /No full match/);
  // one of them holds three of the four, so the one with two isn't next to it
  assert.deepEqual((await ask(mel, 'roll cage simulation fatigue')).results.map((x) => x.missing), ['fatigue']);
});

await test('other forms of a word are the word: nothing is missing, and only full ones come', async () => {
  for (const q of ['roll cage simulation', 'roll cage simulations', 'cage sim roll', 'simulated roll cages']) {
    const r = await ask(mel, q);
    assert.deepEqual([names(r), r.results[0].missing], [['Roll cage sims, front impact'], undefined], q);
    assert.doesNotMatch(r.says ?? '', /No full match/, q);
  }
  for (const q of ['manufacturing lid', 'manufactured lids']) assert.deepEqual(names(await ask(mel, q)), ['Manufacture the lids'], q);
});

await test('a full match stands alone, as before', async () => {
  const r = await ask(mel, 'roll cage');
  assert.equal(r.total, 2);
  assert.deepEqual([r.says, r.results.some((x) => x.missing)], [undefined, false]);
});

await test('words in different places of one record', async () => {
  const r = await ask(mel, 'canopy cured');
  assert.deepEqual([names(r), r.results[0].also_in], [['Glue for the canopy'], 'a comment']);
});

await test('"form" isn\'t "formula", "car" isn\'t "card", and short words have their long one', async () => {
  const fits = async (p, text) => (await one('select $2 ~* ai_word_forms($1) as ok', [p, text])).ok;
  for (const [p, text] of [['simulation', 'two sims'], ['sims', 'a simulation'], ['manufacture', 'manufacturing'], ['battery', 'batteries'], ['batteries', 'battery'], ['weld', 'welding'], ['inspection', 'inspect it'], ['inspect', 'inspection'], ['mfg', 'to manufacture'], ['order', 'ordered'], ['cell', 'cells']]) assert.ok(await fits(p, text), `${p}: ${text}`);
  for (const [p, text] of [['form', 'formula'], ['car', 'card'], ['sim', 'simple'], ['rating', 'operation'], ['station', 'state'], ['12', '112']]) assert.ok(!(await fits(p, text)), `${p}: ${text}`);
});

await test('nothing when only common words, or too few of them, are there', async () => {
  for (const q of ['bracket xylophone', 'number xylophone', 'canopy xylophone trumpet', 'xylophone', 'the for with', 'order']) assert.equal((await ask(mel, q)).results.length, 0, q);
  assert.ok((await ask(admin, 'roll cage fatigue')).results.length <= 5);
});

await test('a hidden Space: its items only for who sees it, and "missing" is the same as if it weren\'t there', async () => {
  const before = await ask(mel, 'roll cage zebrium');
  assert.deepEqual([...new Set(before.results.map((x) => x.missing))], ['zebrium']);
  assert.ok(!names(before).some((x) => /zebrium/i.test(x)));
  assert.deepEqual((await ask(mel, 'zebrium gearbox trumpet')).results, []);
  for (const who of [rea, lea, tia]) assert.ok(!JSON.stringify((await ask(who, 'roll cage zebrium')).results.map((x) => x.title)).includes('zebrium'));
  assert.deepEqual(names(await ask(admin, 'zebrium gearbox trumpet')), ['Zebrium gearbox plan']);
  // the very same answer when the hidden ones are gone
  await db.query('delete from pm_items where project_id = $1', [hidden.id]);
  assert.deepEqual(await ask(mel, 'roll cage zebrium'), before);
});

await test('orders, sponsors and evaluations: each only for whom "search" finds it', async () => {
  const season = (await one(`select value ->> 'season' s from app_settings where key = 'general'`)).s;
  const order = (number, title, status, by, why = '') => db.query(`insert into requests (request_number, title, status, season, created_by, justification) values ($1, $2, $3, $4, $5, $6)`, [number, title, status, season, by, why]);
  await order('CL-1', 'Quarzite pump', 'Submitted', lea, 'For the vermilion loop');
  await order('CL-2', 'Quarzite draft pump', 'Draft', lea);
  await db.query(`insert into sponsor_cards (name, stage, season, position, sponsor_key) select 'Obsidian Metals', (select key from ai_stages() order by n limit 1), $1, 1, 'obsidian'`, [season]);
  const q = 'quarzite pump trumpet';
  assert.deepEqual((await ask(mel, q)).results.map((x) => x.id), ['CL-1']);
  assert.deepEqual((await ask(lea, q)).results.map((x) => x.id).sort(), ['CL-1', 'CL-2']);
  // a field that is only for leads is not read for others, nor is it said that it has the word
  const was = (await one(`select value from app_settings where key = 'layout'`)).value;
  await db.query(`update app_settings set value = value || '{"leadOnly": ["request:justification"]}' where key = 'layout'`);
  assert.deepEqual((await ask(mel, 'quarzite vermilion')).results.map((x) => x.missing), ['vermilion']);
  assert.deepEqual((await ask(tia, 'quarzite vermilion')).results.map((x) => x.missing), [undefined]);
  await db.query(`update app_settings set value = $1 where key = 'layout'`, [was]);

  assert.deepEqual((await ask(mel, 'obsidian trumpet')).results, []);
  assert.deepEqual((await ask(admin, 'obsidian trumpet')).results.map((x) => x.kind), ['sponsor']);

  await db.query(`insert into evals (rubric, member_name, member_id, subject_id, semester, division, subsystem, evaluator_id, ratings, answers, status, kind, ce_id, type_id, type_settings)
    select '{}', 'Ximena Quill', $1, $1, 'Fall 2026', 'X', 'Y', $2, '{}', '{}', 'draft', 'ce', $2, 'member', settings from eval_types where id = 'member'`, [mel, lea]);
  for (const [who, sees] of [[lea, true], [mel, false], [rea, false]]) assert.equal((await ask(who, 'ximena trumpet')).results.some((x) => x.kind === 'eval'), sees);
});

await test('an app that was left out or not asked for, and files that have all of it', async () => {
  assert.equal((await ask(mel, 'roll cage fatigue', 'orders')).results.length, 0);
  await t.team(['projects']);
  assert.equal((await ask(mel, 'roll cage fatigue')).results.length, 0);
  await t.team();
  await db.query(`insert into sharepoint_channels (library, folder, hidden) values ('C', 'Pub', false), ('C', 'Pri', true) on conflict (library, folder) do update set hidden = excluded.hidden`);
  await db.query(`insert into sharepoint_files (library, item_id, is_folder, last_change, name, folder_path, link, channel) values ('C', '1', false, 'updated', 'Roll cage fatigue.pdf', 'Pri', 'https://example.com/1', 'Pri')`);
  assert.doesNotMatch((await ask(mel, 'roll cage fatigue')).says, /team_files_find/);
  await db.query(`update sharepoint_files set folder_path = 'Pub', channel = 'Pub' where library = 'C'`);
  assert.match((await ask(mel, 'roll cage fatigue')).says, /No full match.*team_files_find/);
});

await test('Guests, alumni and nobody get nothing', async () => {
  for (const who of [gus, alu]) await t.refused(/./, who, 'search', { q: 'roll cage fatigue' }).catch(async () => assert.ok((await t.tool(who, 'search', { q: 'roll cage fatigue' })).error));
  for (const who of [gus, alu]) assert.equal((await t.as(who, () => db.query(`select ai_closest('roll cage fatigue', '[]', null) as r`))).rows[0].r, null);
  await assert.rejects(t.as(null, () => db.query(`select ai_closest('roll cage', '[]', null)`)));
  assert.deepEqual(await all(`select w from ai_short_words(), regexp_split_to_table(words, ' ') w group by 1 having count(*) > 1`), [], 'a word is in one line only');
});

done();
