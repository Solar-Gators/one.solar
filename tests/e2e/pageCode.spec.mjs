/** Each page's code comes when the page is opened: slow, failing and out-of-date connections, and the browser tab's name. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, answer, sql } from './helpers.mjs';

const password = 'correct-horse-9';
const mine = (problems) => problems.filter((p) => !/Failed to load resource|ERR_FAILED/.test(p));   // the files these tests block
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);

test('Only the opened page is fetched; one that fails says so, and Try again opens it', async ({ page }) => {
  const problems = await watch(page);
  const files = [];
  page.on('request', (r) => files.push(new URL(r.url()).pathname));
  await signUp(page, { name: 'Pia Page', email: 'pia@ufl.edu', password }, ['member']);
  await page.goto('about:blank');   // Orders, still fetching ahead after signing in, isn't what this looks at
  files.length = 0;
  await open(page, '/help/', '#app h1');
  expect(files).toContain('/orders/js/views/help.js');
  expect(files.filter((f) => /\/views\/(projects|inventory|events|finances|admin|vault)/.test(f))).toEqual([]);

  // (the menu's pages are fetched ahead a moment after the first one, so block before opening the app)
  await page.route('**/views/requestList.js', (r) => r.abort());
  await open(page, '/orders/', '#app h1');
  await go(page, '#/requests');
  const card = page.locator('[data-page-code="failed"]');
  await expect(card).toContainText("This page didn't load");
  await page.goBack();
  await expect(card).toHaveCount(0);
  await expect(page.locator('#app h1')).toBeVisible();
  await page.goForward();
  await expect(card).toBeVisible();
  await page.unroute('**/views/requestList.js');
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveTitle(/^Requests · Orders|^My requests · Orders/);
  await expect(card).toHaveCount(0);
  expect(page.url()).toMatch(/#\/requests$/);
  expect(mine(problems)).toEqual([]);
});

test('Going on while a page is still coming: it never takes over, and unsaved work is still asked about', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Pia Page', email: 'pia@ufl.edu', password }, ['member', 'ce']);
  let let_go;
  const held = new Promise((r) => { let_go = r; });
  await page.route('**/views/events/list.js', async (r) => { await held; await r.continue(); });
  await open(page, '/events/', '#app h1');
  const home = await page.locator('#app h1').innerText();
  await go(page, '#/events/all');
  await page.waitForTimeout(500);
  await page.goBack();
  await expect(page.locator('#app h1')).toHaveText(home);
  await page.goForward();
  await go(page, '#/events/poll/new');
  const box = page.locator('#app form input:visible').first();
  await box.fill('Banner for the table');
  let_go();
  await page.waitForTimeout(800);
  await expect(box).toHaveValue('Banner for the table');
  await go(page, '#/events');
  expect(await answer(page, false)).toContain('Leave this page without saving?');
  await expect(box).toHaveValue('Banner for the table');
  await go(page, '#/events/all');
  await answer(page, true);
  await expect(page).toHaveTitle('All events · Events · one.solar');
  expect(mine(problems)).toEqual([]);
});

test('A new version going live: an open tab asks before mixing old and new, a tab that just opened gets it by itself', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Pia Page', email: 'pia@ufl.edu', password }, ['member']);
  let mineIs = 'old1', liveIs = 'old1', loads = 0;
  await page.route('**/shared/version.js', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace("VERSION = 'dev'", `VERSION = '${mineIs}'`) });
  });
  await page.route('**/version.json', (r) => r.fulfill({ json: { sha: liveIs } }));
  page.on('load', () => loads++);
  await open(page, '/orders/', '#app h1');
  liveIs = 'new2';
  // Requests was fetched ahead or not; a request's own page certainly wasn't.
  await go(page, '#/archive');
  const card = page.locator('[data-page-code="updated"]');
  await expect(card).toContainText('one.solar was updated');
  mineIs = 'new2';
  loads = 0;
  await card.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(() => loads).toBe(1);
  await expect(page).toHaveTitle(/· Orders · one\.solar$/);
  await expect(card).toHaveCount(0);
  expect(page.url()).toMatch(/#\/archive$/);
  expect(loads).toBe(1);

  // Just opened with old files from the browser's own copy: once by itself, never round and round.
  liveIs = 'new3';
  loads = 0;
  await page.goto('/help/');
  await expect(page.locator('#app h1')).toBeVisible();
  await expect.poll(() => loads).toBe(2);
  await page.waitForTimeout(1000);
  expect(loads).toBe(2);
  await expect(card).toHaveCount(0);
  expect(mine(problems)).toEqual([]);
});

test('A first visit says "Loading…" at once, and says so when the code never comes', async ({ page }) => {
  let let_go;
  const held = new Promise((r) => { let_go = r; });
  await page.route('**/orders/js/router.js', async (r) => { await held; await r.abort(); });
  await page.goto('/orders/', { waitUntil: 'commit' });
  await expect(page.locator('#app')).toHaveText('Loading…');
  await expect(page.locator('#app')).toContainText('Still loading');
  let_go();
  await expect(page.locator('#app')).toContainText("didn’t finish loading");
  await page.unroute('**/orders/js/router.js');
  await page.locator('#app').getByRole('button', { name: 'Reload' }).click();
  await expect(page.locator('#auth-form')).toBeVisible();
});

test('The browser tab is named after the page', async ({ page }) => {
  await signUp(page, { name: 'Pia Page', email: 'pia@ufl.edu', password }, ['member', 'admin']);
  await sql(page, `insert into requests (title, requester_id, status) select 'Table banner', id, 'Submitted' from profiles where email = 'pia@ufl.edu'`).catch(() => {});
  await open(page, '/orders/', '#app h1');
  await expect(page).toHaveTitle('Orders · one.solar');
  await go(page, '#/new');
  await expect(page).toHaveTitle(/^New .*request · Orders · one\.solar$/i);
  await page.goto('/admin/#/admin/roles');
  await expect(page).toHaveTitle('Roles & permissions · Admin · one.solar');
  await page.goto('/projects/');
  await expect(page).toHaveTitle('My work · Workbench · one.solar');
});

test('An app opens beside an older shared file the browser still has from just before an update', async ({ page }) => {
  const problems = await watch(page);
  // as the home screen left it: version-check.js from before newerVersion and reloadFresh
  await page.route('**/shared/version-check.js', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace('export async function newerVersion', 'async function newerVersion').replace('export async function reloadFresh', 'async function reloadFresh') });
  });
  await signUp(page, { name: 'Pia Page', email: 'pia@ufl.edu', password }, ['member']);
  await open(page, '/orders/', '#app h1');
  await go(page, '#/new');
  await expect(page).toHaveTitle(/request · Orders · one\.solar$/i);
  expect(mine(problems)).toEqual([]);
});
