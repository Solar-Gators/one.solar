/**
 * What we promised a sponsor (111): one line each on the sponsor's page, a word on the board when one is late, the
 * Promises tab, the Inbox, and the next season's card. People who can't edit Sponsors read it.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer, undoStays } from './helpers.mjs';

test('promises: add, tick off, undo, see what is late, and take the open ones to the next season', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, { name: 'Bea Coordinator', email: 'bea-promises@ufl.edu', password: 'fake-only-promise-pass-1' }, ['member', 'coordinator']);
  const [{ id }] = await sql(page, `insert into sponsor_cards (name, stage, season) values ('Ford', (select s ->> 'key' from app_settings, jsonb_array_elements(value -> 'stages') s where key = 'sponsors' and s ->> 'kind' = 'received'), current_season()) returning id`);
  await open(page, `/sponsors/#/sponsors/${id}`, '#sp-promised');
  const box = page.locator('#sp-promised');
  const row = (text) => box.locator('.sp-promises > li', { hasText: text });
  const toast = page.locator('.os-toast');

  // empty: one line, one button
  await expect(box).toContainText('Nothing written down yet.');
  await expect(box.getByRole('button')).toHaveCount(1);

  // add one with a date and a person; an empty one is refused and what was picked stays
  await box.getByRole('button', { name: 'Add a promise' }).click();
  await box.getByRole('button', { name: 'Who?' }).click();
  await page.locator('.pm-pick-q').fill('Bea');
  await page.keyboard.press('Enter');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('#card-errors')).toContainText('Write what you promised');
  await box.locator('[name="what"]').fill('Logo on the car');
  await box.getByRole('button', { name: 'By when?' }).click();
  await page.locator('.pm-pick input[type="date"]').fill('2026-01-15');
  await expect(box.locator('[data-promise-due]')).toContainText('By Jan 15');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  // the late one is the highlighted card on top, and isn't said again in the list
  const top = page.locator('.sp-next [data-next]');
  await expect(top).toContainText('We still owe them: Logo on the car');
  await expect(top).toContainText('days late');
  await expect(top).toContainText('Bea Coordinator');
  await expect(box.locator('.sp-promises > li')).toHaveCount(0);

  // Enter adds; a half-written one survives ticking another
  await box.getByRole('button', { name: 'Add a promise' }).click();
  await box.locator('[name="what"]').fill('Two posts');
  await page.keyboard.press('Enter');
  await expect(row('Two posts')).toBeVisible();
  await box.getByRole('button', { name: 'Add a promise' }).click();
  await box.locator('[name="what"]').fill('Half wri');
  await row('Two posts').getByRole('checkbox').check();
  await expect(row('Two posts')).toContainText('Done by Bea Coordinator');
  await expect(box.locator('[name="what"]')).toHaveValue('Half wri');
  await toast.locator('.os-toast-undo').click();
  await expect(row('Two posts').getByRole('checkbox')).not.toBeChecked();
  await box.locator('[name="what"]').press('Escape');   // the key that asks doesn't answer
  expect(await answer(page, false)).toContain('Throw away what you typed?');
  await expect(box.locator('[name="what"]')).toHaveValue('Half wri');
  await box.getByRole('button', { name: 'Cancel' }).click();
  await answer(page);

  // change the words; remove, and Undo
  await row('Two posts').getByRole('button', { name: /^Edit/ }).click();
  await box.locator('[name="what"]').fill('Three posts');
  await box.getByRole('button', { name: 'Save' }).click();
  await row('Three posts').getByRole('button', { name: /^Edit/ }).click();
  await box.getByRole('button', { name: 'Remove' }).click();
  await expect(row('Three posts')).toHaveCount(0);
  await toast.locator('.os-toast-undo').click();
  await expect(row('Three posts')).toBeVisible();

  // the Inbox has the late one, the board says so, the Promises tab lists both and ticks one
  await open(page, '/inbox/', '.os-inbox-row');
  await expect(page.locator('.os-inbox-row', { hasText: 'Promised to Ford: Logo on the car' })).toContainText(/\d+ days late/);
  await open(page, '/sponsors/', '.kcard');
  await expect(page.locator('.kcard', { hasText: 'Ford' })).toContainText('1 promise late');
  await page.getByRole('tab', { name: 'Promises' }).click();
  await expect(page.locator('#sp-body tbody tr')).toHaveCount(2);
  await page.setViewportSize({ width: 375, height: 800 });   // on a phone the open tab is in view, though the tabs scroll
  await page.getByRole('tab', { name: 'Board' }).click();
  await page.getByRole('tab', { name: 'Promises' }).click();
  await expect(page.getByRole('tab', { name: 'Promises', selected: true })).toBeInViewport({ ratio: 0.9 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('#sp-q').fill('logo');
  await expect(page.locator('#sp-body tbody tr')).toHaveCount(1);
  await page.locator('#sp-body').getByRole('checkbox').check();
  await expect(toast).toContainText('Promise kept.');
  await page.locator('#sp-q').fill('');
  await expect(page.locator('#sp-body tbody tr')).toHaveCount(1);

  // the next season: the open one comes along, the finished one stays
  await open(page, `/sponsors/#/sponsors/${id}`, '#sp-promised');
  await page.locator('#renew').click();
  expect(await answer(page)).toContain('still owe');
  await expect(page.locator('.sp-head')).toContainText('Renewed from');
  await expect(box.locator('.sp-promises > li')).toHaveCount(1);
  await expect(row('Three posts')).toBeVisible();

  // someone who can only see Sponsors reads it
  await sql(page, `delete from profile_roles where role = 'coordinator'`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'treasurer' from profiles where email = 'bea-promises@ufl.edu'`);
  await page.reload();
  await expect(row('Three posts').getByRole('checkbox')).toBeDisabled();
  await expect(box.getByRole('button')).toHaveCount(0);
  // …and ticks the one they're named on, nothing else
  await sql(page, `update sponsor_promises set owner_id = (select id from profiles where email = 'bea-promises@ufl.edu') where what = 'Three posts'`);
  await page.reload();
  await row('Three posts').getByRole('checkbox').check();
  await expect(row('Three posts')).toContainText('Done by Bea Coordinator');
  await expect(box.getByRole('button')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('something came in: thank them from the page or the Inbox, and take it back (198)', async ({ page }) => {
  test.setTimeout(120_000);
  await watch(page);
  await undoStays(page);
  await signUp(page, { name: 'Bea Coordinator', email: 'bea-thanks@ufl.edu', password: 'fake-only-thanks-pass-1' }, ['member', 'coordinator']);
  const [{ id }] = await sql(page, `insert into sponsor_cards (name, stage, season, amount, contact_name, contact_email, owner_id) select 'Magnolia Plastics', 'committed', '2026-2027', 1500, 'Priya Raman', 'priya@example.com', id from profiles where email = 'bea-thanks@ufl.edu' returning id`);
  await sql(page, `update sponsor_cards set stage = 'received', received_on = os_today() - 3 where id = '${id}'`);
  await open(page, '/inbox/', '.os-inbox-row');
  const line = page.locator('.os-inbox-row', { hasText: 'Thank Magnolia Plastics' });
  await expect(line).toContainText('$1,500 came in 3 days ago');
  await line.click();
  await page.getByRole('link', { name: 'Open the sponsor' }).click();
  const next = page.locator('.sp-next [data-next]');
  await expect(next).toContainText('Thank Priya Raman');
  await expect(next).toContainText('$1,500 came in 3 days ago');
  await expect(next.getByRole('link', { name: 'priya@example.com' })).toBeVisible();
  await expect(page.locator('.sp-page .btn-primary:visible, .sp-head .btn-primary:visible')).toHaveCount(1);
  await next.getByRole('button', { name: 'Mark thanked' }).click();
  await expect(next).toHaveCount(0);
  await expect(page.locator('.sp-way [aria-current]')).toContainText('Thanked');
  await page.locator('.os-toast-undo').click();
  await expect(next).toContainText('Thank Priya Raman');
  // what we still owe them comes first: then that is the orange one
  await sql(page, `insert into sponsor_promises (card_id, what, due_on) values ('${id}', 'Logo on the car', os_today() - 5)`);
  await open(page, `/sponsors/#/sponsors/${id}`, '#sp-promised');
  await page.reload();
  await expect(next).toContainText('We still owe them: Logo on the car');
  await expect(page.locator('.sp-next .sp-plain')).toContainText('Thank Priya Raman');
  await page.locator('.sp-plain').getByRole('button', { name: 'Mark thanked' }).click();
  await expect(page.locator('.sp-plain')).toHaveCount(0);
});
