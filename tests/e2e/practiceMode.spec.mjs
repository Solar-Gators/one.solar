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
const NO_DATABASE = ['/scope-map/', '/gatorwire/'];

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
  await page.goto('/scope-map/');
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
  await expect(page.locator('#apps .app-main').first()).toBeVisible();
  await expect(page.locator('#account-btn, .account-link').first()).toContainText('Practice');   // still the same person
  await page.locator('.os-side a', { hasText: 'Evals' }).first().click();
  await expect(page).toHaveURL(/\/evals\//);
  await expect(page.locator('#tabs')).toBeVisible();
  expect(await page.evaluate(() => typeof window.fakeSql)).toBe('function');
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
