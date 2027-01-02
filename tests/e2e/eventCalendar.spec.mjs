/**
 * "Add to calendar" on the fake backend: a member with an event, two shifts, a "can't make it" and a waitlist place saves
 * the right ones as a calendar file from My schedule, one from the event page, and their shifts from the sign-up sheet.
 * What's in the file is tested in tests/eventCalendar.test.mjs.
 */
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const MIA = { name: 'Mia Member', email: 'cal-mia@ufl.edu', password: ['cal', 'fake', 'mode', 'only', '2208'].join('-') };

test('add an event and shifts to a calendar', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, MIA, ['member']);
  const [{ id: me }] = await sql(page, 'select id from profiles where email = $1', [MIA.email]);
  const event = async (title, days, extra = {}) => (await sql(page, `insert into ev_events (title, starts_at, ends_at, location, notes, invite, kind, schedule_id)
    values ($1, now() + $2::int * interval '1 day', now() + $2::int * interval '1 day' + interval '2 hours', 'Shop', 'door code 4412', '{"all":true}', $3, $4) returning id`,
  [title, days, extra.kind || 'event', extra.schedule || null]))[0].id;
  const invite = (id) => sql(page, 'insert into ev_invitees (event_id, user_id) values ($1, $2) on conflict do nothing', [id, me]);
  const testing = await event('Testing day; track, dry', 3);
  const no = await event('Town hall', 4);
  const over = await event('Last week', -7);
  for (const id of [testing, no, over]) await invite(id);
  await sql(page, `insert into ev_rsvps (event_id, user_id, answer) values ($1, $2, 'no')`, [no, me]);
  const [{ id: schedule }] = await sql(page, `insert into ev_schedules (title, invite, mode, status) values ('Shop nights', '{"all":true}', 'self', 'published') returning id`);
  await sql(page, 'insert into ev_schedule_invitees (schedule_id, user_id) values ($1, $2)', [schedule, me]);
  for (const [i, status] of ['confirmed', 'pending', 'waitlisted'].entries()) {
    const id = await event(`Shop nights ${status}`, 5 + i, { kind: 'shift', schedule });
    await invite(id);
    await sql(page, `with r as (insert into ev_shift_roles (event_id, name) values ($1, 'Helper') returning id)
      insert into ev_commitments (schedule_id, event_id, role_id, user_id, status, source) select $2, $1, r.id, $3, $4, 'signup' from r`, [id, schedule, me, status]);
  }
  const save = async () => {
    const download = page.waitForEvent('download');
    await page.locator('dialog [data-submit]').click();
    const file = await download;
    await expect(page.locator('dialog')).toHaveCount(0);
    return { name: file.suggestedFilename(), text: (await readFile(await file.path(), 'utf8')).replace(/\r\n /g, '') };
  };
  const titles = (text) => [...text.matchAll(/^SUMMARY:(.*)\r$/gm)].map((m) => m[1]);

  await open(page, '/events/#/events', '.ev-head');
  await expect(page.locator('.ev-head .card-actions > .btn')).toHaveText('All events');
  await page.click('.ev-head .head-more > summary');
  await page.click('[data-calendar]');
  await expect(page.locator('dialog [name=item]')).toHaveCount(3);
  await expect(page.locator('dialog')).toContainText('Later changes don\'t follow');
  for (const box of await page.locator('dialog [name=item]').all()) await box.uncheck();
  await page.locator('dialog [data-submit]').click();
  await expect(page.locator('dialog')).toContainText('Tick at least one.');
  for (const box of await page.locator('dialog [name=item]').all()) await box.check();
  const all = await save();
  expect(all.name).toBe('my-solar-gators-schedule.ics');
  expect(titles(all.text)).toEqual(['Testing day\\; track\\, dry', 'Shop nights confirmed', 'Shop nights pending']);
  expect(all.text.match(/^STATUS:.*$/gm).map((x) => x.trim())).toEqual(['STATUS:CONFIRMED', 'STATUS:CONFIRMED', 'STATUS:TENTATIVE']);

  await open(page, `/events/#/events/e/${testing}`, '.ev-facts');
  await page.click('[data-calendar]');
  const google = await page.locator('dialog [data-google]').getAttribute('href');
  expect(google).toMatch(/^https:\/\/calendar\.google\.com\//);
  const single = await save();
  expect(titles(single.text)).toHaveLength(1);
  expect(single.text).toContain(`/events/#/events/e/${testing}`);
  expect(single.text + google + all.text).not.toContain('4412');   // the notes stay here

  await open(page, `/events/#/events/s/${schedule}/sheet`, '.ev-sheet');
  await page.click('[data-calendar]');
  expect(titles((await save()).text)).toEqual(['Shop nights confirmed', 'Shop nights pending']);

  // Nothing to add once it's over.
  await open(page, `/events/#/events/e/${over}`, '.ev-facts');
  await expect(page.locator('[data-calendar]')).toHaveCount(0);
  expect(problems).toEqual([]);
});
