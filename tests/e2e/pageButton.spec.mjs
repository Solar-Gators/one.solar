/**
 * One orange button on the screen (shared/main-action.js): the top bar takes over a page's own button, gives it back on the
 * next page, never offers it to somebody who may not use it, and turns white beside a Save or Submit.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

test('the page\'s main button is in the top bar, and follows the page and the person', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Pat Button', email: 'pat-button@ufl.edu', password: 'correct horse battery' }, ['admin']);
  const btn = page.locator('.os-create-btn');
  const more = page.locator('.os-create-more');
  const orange = () => page.evaluate(() => [...document.querySelectorAll('.btn-primary')].filter((b) => b.offsetParent && getComputedStyle(b).color === 'rgb(255, 255, 255)').map((b) => b.textContent.trim()));

  await open(page, '/orders/#/requests', '.list-bar');
  await expect(btn).toHaveText('New request');
  await expect(page.locator('main [data-main]')).toBeHidden();
  await page.evaluate(() => { location.hash = '#/archive'; });   // nothing to make there
  await expect(btn).toHaveText('Create');
  await expect(more).toBeHidden();
  await page.evaluate(() => { location.hash = '#/requests'; });
  await expect(btn).toHaveText('New request');
  await btn.click();
  await expect(page).toHaveURL(/#\/new$/);
  await expect(btn).toHaveText('Create');
  await expect.poll(orange).toEqual(['Submit Request']);   // the form's own button is the orange one
  await open(page, '/events/#/events/all', '.ev-head');
  await expect(btn).toHaveText('New');   // several things to make: newMenu.spec.mjs
  await open(page, '/inventory/', '.shelf-bar');
  await expect(btn).toHaveText('New');
  await expect(page.locator('main [data-main]')).toBeHidden();
  await page.keyboard.press('c');   // the same as pressing it
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.keyboard.press('Escape');

  // a phone keeps the page's own button, in white; the round + has it too
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('main [data-main]')).toBeVisible();
  await expect(btn).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });

  // a member may not add stock or make events: the plain menu
  await signOut(page);
  await signUp(page, { name: 'Mo Member', email: 'mo-button@ufl.edu', password: 'correct horse battery' }, ['member']);
  await sql(page, `update profiles set accepted_at = now() where email = 'mo-button@ufl.edu'`);
  for (const [url, sel] of [['/inventory/', '.shelf-bar'], ['/events/#/events/all', '.ev-head']]) {
    await open(page, url, sel);
    await expect(btn).toHaveText('Create');
    await expect(more).toBeHidden();
    await expect(page.locator('main [data-main]')).toHaveCount(0);
  }
  await open(page, '/orders/', 'main [data-main]:not([hidden]), .home-block, h1');
  await expect(btn).toHaveText('Create');   // a first visit: New request is in the middle of the page, and it is the orange one
  await expect.poll(orange).toEqual(['+ New request']);
  expect(problems).toEqual([]);
});
