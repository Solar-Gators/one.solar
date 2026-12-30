/**
 * The practice copy (npm run dev:fake) never reaches the real database, on any page, without anything added to the address.
 * The other browser tests open some pages with ?fake, so they wouldn't notice.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';
import { PAGES, supabaseUrl } from '../../tools/csp.mjs';

const LIVE = supabaseUrl();
const ADMIN = { name: 'Practice Admin', email: 'practice-admin@ufl.edu', password: 'fake-only-practice-1' };
const PATHS = [...PAGES, 'sgaa/index.html', 'gatorwire/index.html'].map((p) => `/${p.replace(/index\.html$/, '')}`);
const NO_DATABASE = ['/gatorwire/'];

test('every page, signed out and as an Admin, uses the pretend database and says it is a practice copy', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);   // records (and blocks) any request to the real Supabase
  const tour = async () => {
    for (const path of PATHS) {
      await open(page, path, '.practice-mark');
      if (NO_DATABASE.includes(path)) continue;
      // Its pretend database has answered, so the page's own first reads have gone somewhere too (signed out, some pages first go to sign-in/)
      await expect(async () => { await page.evaluate(() => window.fakeSql('select 1')); }).toPass({ timeout: 30_000 });
    }
  };
  // Someone who signed in on this address with "npm run dev" still has that sign-in saved
  await page.goto('/gatorwire/');
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ access_token: 'x', refresh_token: 'x', expires_at: 4e9, user: { id: 'x' } })), `sb-${new URL(LIVE).host.split('.')[0]}-auth-token`);
  await tour();
  await signUp(page, ADMIN, ['admin']);
  await tour();
  expect(problems).toEqual([]);
});

test('the menu between apps stays on the pretend database: home, Solar Evals and back', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['admin']);
  await open(page, '/orders/', '#main-nav a');
  await page.locator('.os-side .os-places a', { hasText: 'Today' }).click();
  await expect(page).toHaveURL(/localhost:\d+\/(index\.html)?$/);
  await expect(page.locator('#apps .app-chip').first()).toBeVisible();
  await expect(page.locator('#account-btn, .account-link').first()).toContainText('Practice');   // still the same person
  await page.locator('.os-side a', { hasText: 'Evals' }).first().click();
  await expect(page).toHaveURL(/\/evals\//);
  await expect(page.locator('#tabs')).toBeVisible();
  expect(await page.evaluate(() => typeof window.fakeSql)).toBe('function');
  expect(problems).toEqual([]);
});

test('npm run dev:fake keeps its data in the browser: signed up, saved, and still there after a reload', async ({ page }) => {
  // The other browser tests have their database beside the server (tools/fake-databases.mjs). This one has it in the page, as people do.
  test.setTimeout(180_000);
  const problems = await watch(page);
  await page.addInitScript(() => localStorage.setItem('sg-fake-in-page', '1'));
  await signUp(page, ADMIN, ['admin']);
  await expect(page.locator('#main-nav a').first()).toBeVisible();
  await page.evaluate(() => window.fakeSql(`insert into org_divisions (name) values ('Kept division')`));
  await open(page, '/people/', '#app h1');   // another app, the same data and the same person
  expect(await page.evaluate(() => window.fakeSql(`select name from org_divisions where name = 'Kept division'`))).toEqual([{ name: 'Kept division' }]);
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toContain('/pglite/sg-orders-fake');
  expect(await page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.endsWith('/__fake/sql')))).toBe(false);
  await expect(page.locator('#account-btn, .account-link').first()).toContainText('Practice');
  expect(problems).toEqual([]);
});

test('the browser itself refuses the real address', async ({ page }) => {
  let sent = 0;
  await page.route(`${LIVE}/**`, (route) => { sent++; return route.abort(); });
  await open(page, '/', '.practice-mark');
  const refused = await page.evaluate(async (url) => {
    const blocked = new Promise((ok) => addEventListener('securitypolicyviolation', (e) => ok(e.blockedURI), { once: true }));
    await fetch(`${url}/rest/v1/`).catch(() => {});
    return blocked;
  }, LIVE);
  expect(refused).toContain(new URL(LIVE).host);
  expect(sent).toBe(0);
});
