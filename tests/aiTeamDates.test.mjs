/**
 * Team dates (200) through an AI: whoever has the role does the same as on the page, and only that; showing one to everyone and deleting one
 * wait for the person's yes.
 *
 *   node tests/aiTeamDates.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { one, by } = t;
const { test, done } = tests('Team dates through an AI (200)');

const elle = await t.person('Elle Board', ['member', 'eboard']);
const tia = await t.person('Tia Treasurer', ['member', 'treasurer']);
const mel = await t.person('Mel Member', ['member']);
const day = async (d) => (await one('select (os_today() + $1::int)::text as d', [d])).d;
const row = (id) => one('select shown from ev_team_dates where id = $1', [id]);
await by(elle, 'ev_save_team_date', null, { name: 'Race fee', role: 'treasurer', day: await day(5) });

await test('their AI can do the same, and only that; showing one to everyone and deleting wait for their yes', async () => {
  const mine = await t.look(tia, 'events_team_dates', { show: 'mine' });
  assert.equal(mine.total, 1);
  assert.match(JSON.stringify(mine), /Race fee/);
  assert.match(JSON.stringify((await t.look(tia, 'inbox_waiting')).waiting), /Race fee/);
  const r = await t.does(tia, 'events_save_date', { name: 'Tax form', role: 'Treasurer', day: await day(40), every_year: true });
  assert.match(r.done, /Added "Tax form"\. Only the E-board, Admins/);
  await t.does(tia, 'events_save_date', { id: 'Tax form', remind_days: 30 });
  await t.refused(/role you have/, tia, 'events_save_date', { name: 'Not mine', role: 'E-board' });
  await t.does(tia, 'events_date_done', { id: 'Tax form' });
  await t.does(tia, 'events_date_done', { id: 'Tax form', undo: true });
  await t.does(tia, 'events_show_date', { id: 'Tax form', everyone: true }, { other: { id: 'Race fee' } });
  assert.equal((await row(r.id)).shown, false, 'nothing until they say yes');
  await t.confirm(tia);
  assert.equal((await row(r.id)).shown, true);
  await t.refused(/Only whoever has this role|E-board/, mel, 'events_delete_date', { id: 'Tax form' });
  await t.does(elle, 'events_delete_date', { id: 'Tax form' }, { other: { id: 'Race fee' } });
  await t.confirm(elle);
  assert.equal(await row(r.id), undefined);
});

await test('somebody else\'s dates stay out of every answer', async () => {
  assert.equal((await t.look(mel, 'events_team_dates', {})).total, 0);
  assert.doesNotMatch(JSON.stringify((await t.look(mel, 'inbox_waiting')).waiting || []), /Race fee/);
});

await done();
