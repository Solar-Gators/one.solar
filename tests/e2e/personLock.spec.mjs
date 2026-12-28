/**
 * Someone else signs in in another tab: pages still open for the first person are cleared and locked, in every app.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const KEY = 'sg-orders-fake-session';
const password = 'fake-only-lock-pass-1';
/** What this browser's other tabs see when somebody signs in there (null: signs out). */
const elsewhere = (tab, session) => tab.evaluate(([k, v]) => (v ? localStorage.setItem(k, v) : localStorage.removeItem(k)), [KEY, session]);
const kept = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);

test('the first person\'s page is cleared and saves nothing; reloading opens it for whoever is signed in', async ({ page, context }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, { name: 'Ben Second', email: 'ben@ufl.edu', password }, ['member']);
  const ben = await kept(page);
  await signOut(page);
  await signUp(page, { name: 'Ana First', email: 'ana@ufl.edu', password }, ['member', 'admin']);
  const ana = await kept(page);
  const tab = await context.newPage();
  await tab.goto('/shared/assets/apple-touch-icon.png');

  // Orders, half-way through a request
  await open(page, '/orders/#/new', '#f-title');
  await page.fill('#f-title', 'Secret motor');
  await elsewhere(tab, ana);   // her own sign-in renewed: nothing happens
  await page.waitForTimeout(300);
  await expect(page.locator('#f-title')).toHaveValue('Secret motor');
  await elsewhere(tab, ben);
  await expect(page.locator('.os-lock h1')).toHaveText('Someone else signed in');
  await page.waitForTimeout(1500);   // whatever the old page still had planned
  expect(await page.evaluate(() => document.documentElement.outerHTML)).not.toMatch(/Ana First|ana@ufl|Secret motor/);
  expect(await page.title()).toBe('one.solar');
  await expect(page.locator('.os-lock button')).toBeFocused();
  let asked = false;
  page.on('dialog', (d) => { asked = true; d.accept(); });
  await page.click('.os-lock button');
  await expect(page.locator('#account-btn')).toContainText('Ben');
  expect(asked, 'no "Leave without saving?"').toBe(false);
  expect(JSON.stringify(await sql(page, `select title from requests`))).not.toContain('Secret motor');

  // The other apps
  for (const [path, landmark] of [['/', '.os-topbar, .topbar'], ['/evals/', '#tabs'], ['/sgaa/', '#sgaa-nav'], ['/projects/', '#app h1'], ['/account/', '#profile-form'], ['/gatorwire/', '.studio-shell']]) {
    await elsewhere(tab, ana);
    await page.goto('about:blank');
    await open(page, path, landmark);
    if (path === '/gatorwire/') await expect(page.locator('.gwt-state'), path).toBeVisible();   // it doesn't show who you are
    else await expect(page.locator('body'), path).toContainText('Ana');
    await elsewhere(tab, ben);
    await expect(page.locator('.os-lock'), path).toBeVisible();
    expect(await page.evaluate(() => document.body.innerText), path).not.toContain('Ana');
  }

  // The alumni hub: signed out in another tab, nothing of the person stays on it
  await elsewhere(tab, ana);
  await page.goto('about:blank');
  await open(page, '/sgaa/', '#sgaa-nav');
  await expect(page.locator('#account')).toContainText('Ana');
  await elsewhere(tab, null);
  await expect(page.locator('#account')).not.toContainText('Ana');
  // Home, signed out on the page itself: nobody's, so the next person's sign-in in another tab doesn't lock it
  await elsewhere(tab, ana);
  await page.goto('about:blank');
  await open(page, '/', '#account .account-link');
  await page.click('#account .account-link');
  await page.locator('#account').getByText('Sign out').click();
  await expect(page.locator('body')).not.toContainText('Ana First');
  await elsewhere(tab, ben);
  await page.waitForTimeout(500);
  await expect(page.locator('.os-lock')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('signing out, or someone else signing in, clears what this browser lists about a person', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  const LISTS = ['onesolar:recent', 'pm.recentItems', 'onesolar:apps'];
  const lists = () => page.evaluate((names) => names.filter((n) => localStorage.getItem(n)), LISTS);
  const fill = () => page.evaluate((names) => names.forEach((n) => localStorage.setItem(n, n === 'onesolar:apps' ? '{"apps":[]}' : '[]')), LISTS);
  await signUp(page, { name: 'Ana First', email: 'ana@ufl.edu', password }, ['member', 'admin']);
  const ana = await kept(page);
  await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-971', 'Busbar order', 'Approved', (select value ->> 'season' from app_settings where key = 'general'), 'Ana First')`);
  await open(page, '/orders/#/requests/SG27-971', '.os-props');
  await open(page, '/', '#account .account-link');
  await expect(page.locator('.today-chips')).toContainText('Busbar order');
  // the shared menu (Today, Evals, Alumni)
  await fill();
  await page.click('#account .account-link');
  await page.locator('#account').getByText('Sign out').click();
  await expect(page.locator('#account')).not.toContainText('Ana First');
  expect((await lists()).filter((n) => n !== 'onesolar:apps')).toEqual([]);   // (signed out, Today lists the public apps)
  // Orders' own menu
  await signUp(page, { name: 'Ben Second', email: 'ben@ufl.edu', password }, ['member']);
  await fill();
  await signOut(page);
  expect(await lists()).toEqual([]);
  // Nobody pressed Sign out: Ana's sign-in replaces the one before
  await signUp(page, { name: 'Cy Third', email: 'cy@ufl.edu', password }, ['member']);
  await open(page, '/orders/#/requests/SG27-971', '.os-props');
  expect(await lists()).toContain('onesolar:recent');
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, ana]);
  await page.goto('about:blank');
  await open(page, '/', '#account .account-link');
  await expect(page.locator('#account')).toContainText('Ana');
  await expect(page.locator('#today')).toContainText('Your open requests');   // drawn
  await expect(page.locator('.today-chips')).toHaveCount(0);
  expect(problems).toEqual([]);
});
