/**
 * Team dates (201) through an AI: whoever has the role does the same as on the page, and only that; showing one to everyone and deleting one
 * wait for the person's yes.
 *
 *   node tests/aiTeamDates.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { one, by } = t;
const { test, done } = tests('Team dates through an AI (201)');

const elle = await t.person('Elle Board', ['member', 'eboard']);
const ivy = await t.person('Ivy Inventory', ['member', 'inventory_manager']);
const mel = await t.person('Mel Member', ['member']);
const day = async (d) => (await one('select (os_today() + $1::int)::text as d', [d])).d;
const row = (id) => one('select shown from ev_team_dates where id = $1', [id]);
await by(elle, 'ev_save_team_date', null, { name: 'Race fee', role: 'inventory_manager', day: await day(5) });

await test('their AI can do the same, and only that; showing one to everyone and deleting wait for their yes', async () => {
  const mine = await t.look(ivy, 'events_team_dates', { show: 'mine' });
  assert.equal(mine.total, 1);
  assert.match(JSON.stringify(mine), /Race fee/);
  assert.match(JSON.stringify((await t.look(ivy, 'inbox_waiting')).waiting), /Race fee/);
  const r = await t.does(ivy, 'events_save_date', { name: 'Tax form', role: 'Inventory manager', day: await day(40), every_year: true });
  assert.match(r.done, /Added "Tax form"\. Only the E-board, Admins/);
  await t.does(ivy, 'events_save_date', { id: 'Tax form', remind_days: 30 });
  await t.refused(/role you have/, ivy, 'events_save_date', { name: 'Not mine', role: 'E-board' });
  await t.does(ivy, 'events_date_done', { id: 'Tax form' });
  await t.does(ivy, 'events_date_done', { id: 'Tax form', undo: true });
  await t.does(ivy, 'events_show_date', { id: 'Tax form', everyone: true }, { other: { id: 'Race fee' } });
  assert.equal((await row(r.id)).shown, false, 'nothing until they say yes');
  await t.confirm(ivy);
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
