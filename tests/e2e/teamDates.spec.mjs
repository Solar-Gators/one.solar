/**
 * Team dates (201): the first list, adding one, the Inbox and "Mark it done" with Undo, the panel; and a member, who sees nothing of it
 * until a date is shown to everyone.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signOut, signUp, sql, undoStays } from './helpers.mjs';

const ADA = { name: 'Ada Admin', email: 'td-ada@ufl.edu', password: 'fake-only-td-pass-1' };
const MIA = { name: 'Mia Member', email: 'td-mia@ufl.edu', password: 'fake-only-td-pass-2' };
const link = (page) => page.locator('[data-nav="ev-dates"]').first();

test('the E-board sets up the list and does one; a member sees only what is shown to everyone', async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, ADA, ['eboard']);
  await open(page, '/events/#/events/dates', '.ev-date-first');
  await expect(page.locator('.ev-date-pick b')).toHaveCount(2);
  await page.getByLabel('Team photo', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Add 1 date' }).click();
  await expect(page.locator('.ev-date')).toHaveCount(1);
  await expect(page.locator('.ev-date')).toContainText('Elections');

  await page.getByRole('button', { name: 'New date' }).click();
  const box = page.locator('dialog.pm-dialog');
  await box.getByLabel('What').fill('Track fee');
  await box.getByLabel('Who does it').click();
  await page.keyboard.type('E-b');
  await page.keyboard.press('Enter');
  await box.getByLabel('Day', { exact: true }).fill(await page.evaluate(() => new Date(Date.now() + 5 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })));
  await box.getByLabel('How it\'s done').fill('With the department card.');
  await expect(box.getByLabel('Show to everyone on the team')).not.toBeChecked();
  await box.getByRole('button', { name: 'Add it' }).click();
  await expect(page.locator('.ev-date', { hasText: 'Track fee' })).toContainText('In 5 days');

  await page.getByRole('link', { name: 'Track fee' }).click();
  const panel = page.locator('.peek');
  await expect(panel).toContainText('With the department card.');
  await panel.getByRole('button', { name: 'Mark it done' }).click();
  await page.locator('.os-toast-undo').click();
  await expect(panel.getByRole('button', { name: 'Mark it done' })).toBeVisible();

  await open(page, '/inbox/#/inbox', '.os-inbox-row');
  await page.locator('.os-inbox-row', { hasText: 'Track fee' }).click();
  await expect(page.locator('.os-inbox-preview')).toContainText('With the department card.');
  await page.getByRole('button', { name: 'Mark it done' }).click();
  await expect(page.locator('.os-inbox-row', { hasText: 'Track fee' })).toHaveCount(0);
  expect((await sql(page, `select done_at is not null as done from ev_team_dates where name = 'Track fee'`))[0].done).toBe(true);

  // a role handed over brings its dates along
  await sql(page, `insert into os_notices (user_id, kind, ref_id, title, body) select id, 'role', gen_random_uuid(), 'You''re now E-board', 'Somebody handed this over to you' from profiles where email = 'td-ada@ufl.edu'`);
  await open(page, '/inbox/#/inbox/updates', '.os-inbox-row');
  await page.locator('.os-inbox-row', { hasText: 'now E-board' }).click();
  await expect(page.locator('.os-inbox-preview')).toContainText('Your dates');
  await expect(page.locator('.os-inbox-preview .os-inbox-many')).toContainText('Elections');
  await expect(page.locator('.os-inbox-preview').getByRole('link', { name: 'Open team dates' })).toBeVisible();

  await signOut(page);
  await signUp(page, MIA);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email = 'td-mia@ufl.edu' on conflict do nothing`);
  await sql(page, `delete from profile_roles where role = 'guest'`);
  await open(page, '/events/#/events/dates', '#app .empty');
  await expect(link(page)).toBeHidden();
  await sql(page, `update ev_team_dates set shown = true where name = 'Elections'`);
  await page.reload();
  await expect(page.locator('.ev-date')).toHaveCount(1);
  await expect(link(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'New date' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Elections' }).click();
  await expect(page.locator('.peek')).toContainText('Who does it');
  await expect(page.locator('.peek .ev-date-one button')).toHaveCount(0);
  expect(problems).toEqual([]);
});
