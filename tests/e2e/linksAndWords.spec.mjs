/**
 * Links end where they say, the search on Today knows the pages in the side list, a closed page doesn't claim the whole app
 * is closed, and "Your AI" is in the menu under your name for everyone who may connect one.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const pal = (page) => page.locator('.os-pal');
async function find(page, words) {
  await page.keyboard.press('Control+k');
  await pal(page).locator('input').fill(words);
}

test('a member: my own requests, the search on Today, a closed page, Your AI', async ({ page }) => {
  test.setTimeout(120000);
  const problems = await watch(page);
  await signUp(page, { name: 'Lina Links', email: 'lina-links@ufl.edu', password: 'fake-only-links-pass-1' }, ['member']);
  await sql(page, `insert into requests (request_number, title, status, season, requester, created_by)
    select n, t, 'Submitted', (select value ->> 'season' from app_settings where key = 'general'), 'x', case when mine then (select id from profiles where email = 'lina-links@ufl.edu') end
    from (values ('SG27-801', 'Mine to see', true), ('SG27-802', 'Somebody else''s', false)) v(n, t, mine)`);

  await open(page, '/', '#my-requests .today-req');
  await page.locator('#my-requests').getByRole('link', { name: 'All' }).click();
  await expect(page.locator('#results')).toContainText('Mine to see');
  await expect(page.locator('#results')).not.toContainText("Somebody else's");

  await open(page, '/', '.os-side');
  for (const [words, row] of [['inbox', 'Inbox'], ['help', 'Help'], ['schedule', 'My schedule'], ['timeline', 'Timeline'], ['people', 'People'], ['projects', 'Workbench']]) {
    await find(page, words);
    await expect(pal(page).locator('.os-pal-t', { hasText: new RegExp(`^${row}`) }).first(), words).toBeVisible();
    await page.keyboard.press('Escape');
  }

  // the menu under your name, on Today and in an app
  await page.locator('.os-me .account-link').click();
  await expect(page.locator('.account-pop a', { hasText: 'Your AI' })).toBeVisible();
  await open(page, '/orders/', '.home-head');
  await page.locator('#account-btn').click();
  await page.locator('#menu-ai').click();
  await expect(page).toHaveURL(/account\/#\/account\/ai$/);
  await expect(page.locator('h1')).toContainText('Your AI');

  // Events opens for them; only this page of it doesn't
  await open(page, '/events/#/events/stats', '.no-access');
  await expect(page.locator('.no-access h1')).toHaveText("You can't open this page");
  await expect(page.locator('.no-access a', { hasText: 'Events' })).toBeVisible();
  await open(page, '/events/#/events/all?tab=polls', '.empty');
  await expect(page.locator('.empty')).toHaveText('No polls yet.');
  await open(page, '/finances/', '.no-access');
  await expect(page.locator('.no-access h1')).toHaveText("You don't have access to Finances");
  expect(problems).toEqual([]);
});

test('the account menu stays open when its page is drawn again, and closes on going to another', async ({ page }) => {
  await signUp(page, { name: 'Gia Guest', email: 'gia-links@ufl.edu', password: 'fake-only-links-pass-3' }, ['member']);
  const pop = page.locator('#account-pop');
  await open(page, '/orders/#/home', '#account-btn');
  // opened while the page is still being drawn
  await page.reload({ waitUntil: 'commit' });
  await expect(async () => { if (await pop.isHidden()) await page.locator('#account-btn').click({ timeout: 500 }); await expect(pop).toBeVisible({ timeout: 200 }); }).toPass();
  await expect(page.locator('#app .first-load, #app .sk-page, body.is-loading')).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(pop).toBeVisible();
  // drawn again
  await page.evaluate(() => dispatchEvent(new HashChangeEvent('hashchange')));
  await page.waitForTimeout(800);
  await expect(pop).toBeVisible();
  await page.evaluate(() => { location.hash = '#/requests'; });
  await expect(pop).toBeHidden();
  // the home page's own menu
  await open(page, '/', '.account-link');
  await page.locator('.account-link').first().click();
  await page.evaluate(async () => { const { renderAccount } = await import('/shared/account-menu.js'); renderAccount(document.querySelector('#account'), { user: { email: 'gia-links@ufl.edu' }, name: 'Gia Guest' }); });
  await expect(page.locator('.account-pop')).toBeVisible();
  await expect(page.locator('.account-link').first()).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.account-pop')).toBeHidden();
});

test('somebody who is not accepted yet gets no "Your AI"', async ({ page }) => {
  await signUp(page, { name: 'Gus Guest', email: 'gus-links@ufl.edu', password: 'fake-only-links-pass-2' });
  await open(page, '/orders/#/home', '#account-btn');
  await expect(page.locator('#app .first-load, #app .sk-page, body.is-loading')).toHaveCount(0);   // drawing the page closes the menu
  await page.locator('#account-btn').click();
  await expect(page.locator('#account-pop')).toBeVisible();
  await expect(page.locator('#menu-ai')).toBeHidden();
  await open(page, '/', '.account-link');
  await page.locator('.account-link').first().click();
  await expect(page.locator('.account-pop')).toBeVisible();
  await expect(page.locator('.account-pop a', { hasText: 'Your AI' })).toHaveCount(0);
});
