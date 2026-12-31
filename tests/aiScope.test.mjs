/**
 * The CE Scope Map through a person's AI: the page's own functions still refuse an AI, and the doors check the person the same way.
 *
 *   node tests/aiScope.test.mjs
 */
import assert from 'node:assert/strict';
import { TONES } from '../shared/look.js';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db, one, all } = t;
const { test, done } = tests('CE Scope Map, through an AI');
const mel = await t.person('Mel Member', ['member']), cee = await t.person('Cee Chief', ['ce', 'member']);
const guest = await t.person('Gus Guest', ['member'], { level: null });
await t.setRoles(guest, ['guest']);
const topic = (await one(`select body ->> 'name' as name from scope_records where kind = 'topic' order by id limit 1`)).name;

await test('the doors, called directly, ask who it is', async () => {
  for (const call of [['ai_scope_records', 'topic'], ['ai_scope_changes', null, null], ['ai_scope_do', 'undo', '{"change": 1}']]) await assert.rejects(t.by(guest, ...call), /only for people on the team/);
  assert.equal(await t.by(guest, 'ai_scope_edits'), false);
  await assert.rejects(t.by(mel, 'ai_scope_do', 'remove', '{"id": "x"}'), /Only Chief Engineers and Admins/);
  for (const fn of ['scopex_save_do(text,text,jsonb,jsonb)', 'scopex_add_do(jsonb)', 'scopex_remove_do(text)', 'scopex_check_do(text,boolean,integer)', 'scopex_undo_do(bigint,boolean)', 'scopex_changes_do(bigint,text)', 'scopex_get(text,text)'])
    assert.equal((await one(`select has_function_privilege('authenticated', $1, 'execute') as x`, [fn])).x, false, fn);
  await assert.rejects(t.by(mel, 'scope_remove', 'x'), /Only Chief Engineers and Admins/);
});

await test('read, change with the version, undo', async () => {
  const r = await t.look(mel, 'scope_open', { which: topic });
  assert.equal(r.name, topic);
  await t.refused(/Only Chief Engineers and Admins/, mel, 'scope_save', { which: topic, version: r.version, notes: 'x' });
  await t.refused(/Read it with scope_open/, cee, 'scope_save', { which: topic, notes: 'x' });
  const w = await t.does(cee, 'scope_save', { which: topic, version: r.version, notes: 'Ask Aero first.', who_does_what: [{ division: r.owner === 'Shared' ? 'aero' : r.owner, jobs: ['One', 'Two'] }] });
  assert.equal(w.was.notes, r.notes);
  await t.refused(/changed since you read it/, cee, 'scope_save', { which: topic, version: r.version, notes: 'y' });
  const c = await t.look(mel, 'scope_changes', { topic });
  assert.equal(c.changes[0].after.notes, 'Ask Aero first.');
  await t.does(cee, 'scope_undo', { change: c.changes[0].change });
  assert.equal((await t.look(mel, 'scope_open', { which: topic })).notes, r.notes);
  await t.refused(/took this back/, cee, 'scope_undo', { change: c.changes[0].change });
});

await test('who does what: only for who owns it or helps; what an unticked division had is kept, and only for who may change it', async () => {
  const { id, body } = await one("select id, body from scope_records where kind = 'topic' and body ->> 'owner' <> 'shared' and jsonb_array_length(body -> 'helps') > 1 and body -> ('does.' || (body -> 'helps' ->> 0)) <> '[]' order by id limit 1");
  const ce = body.helps[0], name = (await one('select aix_scope_ce_name($1) as x', [ce])).x, jobs = body[`does.${ce}`];
  const of = (r) => r.who_does_what.map((x) => x.division);
  const r = await t.look(cee, 'scope_open', { which: body.name });
  assert.ok(of(r).includes(name));
  assert.equal(r.kept_not_shown, undefined);
  const w = await t.does(cee, 'scope_save', { which: body.name, version: r.version, helps: body.helps.slice(1) });
  assert.match(w.say_this, new RegExp(`${name}.*isn't shown on the map.*The text is kept`));
  assert.deepEqual((await one('select body from scope_records where id = $1', [id])).body[`does.${ce}`], jobs, 'the record still has it');
  const now = await t.look(cee, 'scope_open', { which: body.name }), seen = await t.look(mel, 'scope_open', { which: body.name });
  assert.ok(!of(now).includes(name) && !of(seen).includes(name));
  assert.deepEqual(now.kept_not_shown, [{ division: name, jobs }]);
  assert.equal(seen.kept_not_shown, undefined);
  // the map, asked for it by name, and by a word that only the hidden job has
  const map = async (q) => (await t.by(mel, 'ai_scope_map', q)).topics;
  const topic1 = (await map(body.name)).find((x) => x.topic === body.name);
  assert.ok(topic1.who_does_what && !JSON.stringify(topic1.who_does_what).includes(jobs[0]));
  await db.query("update scope_records set body = body || jsonb_build_object('does.' || $2::text, '[\"Polish the zanzibar\"]'::jsonb) where id = $1", [id, ce]);
  assert.deepEqual(await map('zanzibar'), []);
  await db.query("update scope_records set body = body || jsonb_build_object('helps', $2::jsonb) where id = $1", [id, JSON.stringify(body.helps)]);
  assert.deepEqual((await map('zanzibar')).map((x) => x.topic), [body.name], 'ticked again: back');
  await db.query('update scope_records set body = $2::jsonb where id = $1', [id, JSON.stringify(body)]);
});

await test('a rule where two meet, and a division', async () => {
  const m0 = (await t.look(cee, 'scope_open')).meetings[0], m = await t.look(cee, 'scope_open', { which: m0, kind: 'meeting' });
  await t.does(cee, 'scope_save', { which: m0, kind: 'meeting', version: m.version, rule: 'They talk.' });
  await t.refused(/isn't part of that/, cee, 'scope_save', { which: m0, kind: 'meeting', version: m.version, owner: 'aero' });
  const d = await t.look(cee, 'scope_open', { which: 'aero', kind: 'division' });
  await t.does(cee, 'scope_save', { which: 'aero', kind: 'division', version: d.version, tagline: 'The shell.' });
  assert.equal((await t.look(cee, 'scope_open', { which: 'aero', kind: 'division' })).tagline, 'The shell.');
  const e = await t.look(cee, 'scope_open', { which: 'aero', kind: 'division' });
  assert.deepEqual((await one('select aix_tones() as x')).x, Object.fromEntries(TONES.map(([hex, name]) => [name.toLowerCase(), hex])));
  await t.does(cee, 'scope_save', { which: 'aero', kind: 'division', version: e.version, color: e.color === 'plum' ? 'teal' : 'plum' });
  const now = await t.look(cee, 'scope_open', { which: 'aero', kind: 'division' });
  assert.equal(now.color, e.color === 'plum' ? 'teal' : 'plum');
  await db.query("insert into org_divisions (name) values ('Aerodynamics team')");
  const div = 'Aerodynamics team';
  if (now.division !== div) await t.does(cee, 'scope_save', { which: 'aero', kind: 'division', version: now.version, team_division: div });
  assert.equal((await t.look(cee, 'scope_open', { which: 'aero', kind: 'division' })).division, div);
});

await test('a topic\'s label is moved, and nobody is told', async () => {
  const { version } = await t.look(cee, 'scope_open', { which: topic });
  await t.refused(/isn't on the map/, cee, 'scope_save', { which: topic, version, label_at: { x: 10 } });
  const r = await t.does(cee, 'scope_save', { which: topic, version, label_at: { x: 100, y: 200 } });
  assert.doesNotMatch(r.done, /told/);
  assert.deepEqual((await t.look(cee, 'scope_open', { which: topic })).label_at, { x: 100, y: 200 });
  await t.does(cee, 'scope_undo', { change: r.change });
  assert.notDeepEqual((await t.look(cee, 'scope_open', { which: topic })).label_at, { x: 100, y: 200 });
});

await test('add a topic in a free place, check it, remove it', async () => {
  await t.refused(/needs a name and an owner/, cee, 'scope_save', { name: 'Horn' });
  await t.does(cee, 'scope_save', { name: 'Horn button', owner: 'electrical', helps: ['aero'] });
  const row = await one(`select body from scope_records where body ->> 'name' = 'Horn button'`);
  assert.deepEqual([row.body.region, row.body.helps], ['electrical', ['aero']]);
  const others = (await all(`select body from scope_records where kind = 'topic' and body ->> 'name' <> 'Horn button' and coalesce(body ->> 'removed', 'false') = 'false'`)).map((x) => x.body);
  assert.ok(others.every((o) => Math.abs(o.x - row.body.x) >= 88 || Math.abs(o.y - row.body.y) >= 25), JSON.stringify(row.body));
  await t.refused(/already/, cee, 'scope_save', { name: 'Horn button', owner: 'aero' });
  await t.refused(/Only Chief Engineers/, mel, 'scope_check', { which: 'Horn button', action: 'checked' });
  await t.does(cee, 'scope_check', { which: 'Horn button', action: 'checked' });
  await t.does(cee, 'scope_save', { which: 'Horn button', version: (await t.look(cee, 'scope_open', { which: 'Horn button' })).version, about: 'Loud.' });
  await assert.rejects(t.confirm(cee));   // other words than they saw
  await t.does(cee, 'scope_check', { which: 'Horn button', action: 'checked' });
  await t.confirm(cee);
  assert.equal((await t.look(cee, 'scope_open', { which: 'Horn button' })).checked, 'Cee Chief');
  const other = others.find((o) => o.name).name;
  await t.does(cee, 'scope_check', { which: 'Horn button', action: 'remove', note: 'x' }, { other: { which: other } });
  await t.confirm(cee);
  await t.refused(/nothing called/, cee, 'scope_open', { which: 'Horn button' });
});
await db.close();
done();
