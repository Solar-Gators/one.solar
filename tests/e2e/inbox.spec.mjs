/**
 * "Waiting on you" on the one.solar home screen (067, my_inbox): the one thing to start on, then a list of what needs you from every app: late,
 * your answers (who waits first), then what's coming up, six at a time ("Show all" is remembered). Uses the home screen's fake mode (hub/fake.js), whose
 * rows match what my_inbox returns; tests/inbox.test.mjs checks the database side.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

test('what needs you: one thing to start on, then late, your answers and what is coming up; Show all is remembered', async ({ page }) => {
  const problems = await watch(page);
  await page.goto('/?fake=admin');
  const box = page.locator('#inbox');
  await expect(box).toBeVisible();
  await expect(box.locator('h2')).toContainText('Waiting on you');
  await expect(box.locator('.inbox-n')).toHaveText('7, and 1 event');   // the event is answered in your week
  await expect(box.locator('.os-next')).toContainText(/Start here\s*5 days late\s*Pack thermal test plan/);
  const color = (sel) => page.locator(sel).first().evaluate((n) => getComputedStyle(n).backgroundColor);   // one orange button on the page: accepting people is white meanwhile
  await expect(box.locator('.btn-primary')).toHaveCount(1);
  expect(await color('#waiting .btn-primary')).not.toBe(await color('#inbox .btn-primary'));
  await expect(box.locator('.inbox-row .today-title')).toHaveText(['Follow up with Acme Volts', '1 person wants to join the team', '3 requests to approve', 'Battery spot welder tips', 'Finish your self-evaluation']);
  await expect(box.locator('.inbox-row.is-urgent')).toHaveCount(1);
  await expect(box).not.toContainText('BAT-12');
  await expect(box.locator('.today-line', { hasText: 'spot welder' })).toContainText('Zara sent it back: These are for the old welder.');
  await expect(box.locator('.today-line', { hasText: 'spot welder' }).getByRole('link', { name: /^Fix it/ })).toHaveAttribute('href', /requests\/SG27-104\/edit$/);
  await box.locator('.inbox-row').nth(1).click();
  await expect(page.locator('#waiting')).toBeInViewport();
  // your open requests: how far each is and who has it
  await expect(page.locator('#my-requests .today-req')).toContainText([/spot welder.*Back with you/s, /socket head.*On the way from McMaster-Carr/s, /Spare fuses.*Not sent yet/s]);
  await box.locator('#inbox-more').click();
  await expect(box.locator('.inbox-row')).toHaveCount(6);
  await expect(box.locator('.inbox-row', { hasText: '3 requests to approve' })).toHaveAttribute('href', /orders\/#\/approvals$/);
  await page.reload();
  await expect(page.locator('#inbox .inbox-row')).toHaveCount(6);
  await page.goto('about:blank');
  await page.goto('/index.html?fake=admin#waiting');   // from the Inbox: the list is on screen once it has loaded
  await expect(page.locator('#waiting')).toBeInViewport();
  await page.locator('[data-accept]').click();
  await expect(box.locator('.inbox-n')).toHaveText('6, and 1 event');
  await expect(box).not.toContainText('to join the team');
  expect(problems).toEqual([]);
});

test('nothing waiting: one quiet line; guests and signed-out visitors get no list', async ({ page }) => {
  await page.goto('/?fake');
  // 118: someone new has a question to answer first, so not "all caught up" yet
  await expect(page.locator('#inbox')).toContainText('Start with the question at the top');
  await expect(page.locator('#inbox .inbox-clear')).toHaveCount(0);
  await page.getByRole('button', { name: 'Not sure yet' }).click();
  await expect(page.locator('#inbox .inbox-clear')).toContainText('all caught up');
  await page.goto('/?fake=guest');
  await expect(page.locator('#hello')).toBeVisible();
  await expect(page.locator('#inbox')).toBeHidden();
  await page.goto('/?fake=out');
  await expect(page.locator('#hello')).toBeVisible();
  await expect(page.locator('#inbox')).toBeHidden();
});

test('the apps on Today are one row of small buttons, favorites first; a visitor still gets the cards that say what each is for', async ({ page }) => {
  const problems = await watch(page);
  await page.goto('/?fake=admin');
  const chips = page.locator('.app-row .app-chip');
  await expect(chips.first()).toBeVisible();
  await expect(page.locator('.app-card, #search')).toHaveCount(0);
  await chips.filter({ hasText: 'Inventory' }).hover();
  await chips.filter({ hasText: 'Inventory' }).getByRole('button', { name: 'Favorite Inventory' }).click();
  await expect(chips.first()).toContainText('Inventory');
  await expect(chips.first().getByRole('button')).toBeFocused();
  await page.reload();
  await expect(chips.first()).toContainText('Inventory');
  await chips.first().getByRole('button').click();
  await expect(chips.first()).not.toContainText('Inventory');
  await page.goto('/?fake=out');
  await expect(page.locator('.app-card').first()).toBeVisible();
  await expect(page.locator('.app-row')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('orders on the way: the line on Today says how many are from earlier seasons, and opens that list', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-today@ufl.edu', password: 'fake-only-today-pass-1' }, ['member', 'treasurer']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  await q('delete from requests');
  const add = (from, to, status, year) => q(`insert into requests (request_number, title, status, season, requester) select 'SG20-' || g, 'Part ' || g, $1, $2, 'Someone Else' from generate_series($3::int, $4::int) g`, [status, year, from, to]);
  await add(100, 101, 'Submitted', season);
  await add(110, 110, 'Changes Requested', season);
  await add(120, 149, 'Approved', season);
  await add(200, 202, 'Ordered', season);
  await add(210, 219, 'Received', season);
  await add(300, 304, 'Ordered', '2019-2020');

  await open(page, '/', '#inbox .inbox-row');
  const wait = page.locator('#inbox .inbox-row', { hasText: '8 orders on the way' });
  await expect(wait).toContainText('5 from earlier seasons');
  await expect(page.locator('#inbox .os-next')).toContainText('to order');   // waiting for a delivery is never the thing to start on
  await wait.click();
  await expect(page.locator('#awaiting')).toContainText('On the way $0.00 · 5 from earlier seasons');
  await expect(page.locator('.oj-quick button', { hasText: 'On the way' })).toHaveText('On the way 8');
  await expect(page.getByRole('heading', { name: 'On the way' })).toBeInViewport();
  await expect(page.locator('h1')).not.toBeInViewport();
  await expect(page).toHaveURL(/#\/treasurer$/);   // a reload starts at the top again
  expect(problems).toEqual([]);
});

test('only purchases added in Finances to order: Today and the Inbox say so to who changes Finances, and nothing to who may not see it (194)', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-own@ufl.edu', password: 'fake-only-today-pass-1' }, ['member', 'treasurer']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  await q('delete from finance_purchases');
  await q('delete from requests');
  await q(`insert into finance_purchases (season, description, dept_status) select value ->> 'season', 'Glue run', 'to_submit' from app_settings where key = 'general'`);
  for (const at of ['/', '/inbox/']) {
    await open(page, at, 'main');
    await expect(page.locator('main')).toContainText('1 purchase to order');
  }
  await q(`delete from role_permissions where role = 'treasurer' and permission in ('finances.view', 'finances.edit')`);
  await open(page, '/', '#inbox');
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#inbox')).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/purchase|to order/);
  expect(problems).toEqual([]);
});
