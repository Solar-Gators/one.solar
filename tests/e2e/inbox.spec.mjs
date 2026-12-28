/**
 * "Waiting on you" on the one.solar home screen (067, my_inbox): one list of what needs you from every app: what
 * someone else is waiting for, then the urgent ones, six at a time ("Show all" is remembered). Uses the home screen's fake mode (hub/fake.js), whose
 * rows match what my_inbox returns; tests/inbox.test.mjs checks the database side.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

test('what needs you: what holds others up, then urgent, links into each app; Show all is remembered', async ({ page }) => {
  const problems = await watch(page);
  await page.goto('/?fake=admin');
  const box = page.locator('#inbox');
  await expect(box).toBeVisible();
  await expect(box.locator('h2')).toContainText('Waiting on you');
  await expect(box.locator('.inbox-n')).toHaveText('8');
  await expect(box.locator('.inbox-row')).toHaveCount(6);
  await expect(box.locator('.inbox-row').first()).toContainText('1 person wants to join the team');
  await box.locator('.inbox-row').first().click();
  await expect(page.locator('#waiting')).toBeInViewport();
  // what someone else is waiting for comes first, then the urgent ones
  await expect(box.locator('.inbox-row').nth(1)).toContainText('3 requests to approve');
  const urgent = await box.locator('.inbox-row').evaluateAll((rows) => rows.slice(2).map((r) => r.classList.contains('is-urgent')));
  expect(urgent[0]).toBe(true);
  expect(urgent.lastIndexOf(true)).toBeLessThan(urgent.includes(false) ? urgent.indexOf(false) : urgent.length);
  await box.locator('#inbox-more').click();
  await expect(box.locator('.inbox-row')).toHaveCount(8);
  await expect(box.locator('.inbox-row', { hasText: '3 requests to approve' })).toHaveAttribute('href', /orders\/#\/approvals$/);
  await page.reload();
  await expect(page.locator('#inbox .inbox-row')).toHaveCount(8);
  await page.goto('about:blank');
  await page.goto('/index.html?fake=admin#waiting');   // from the Inbox: the list is on screen once it has loaded
  await expect(page.locator('#waiting')).toBeInViewport();
  await page.locator('[data-accept]').click();
  await expect(box.locator('.inbox-n')).toHaveText('7');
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

test('Today\'s request numbers are the lists they open: this season, on "All open"; awaiting delivery opens on that list', async ({ page }) => {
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

  await open(page, '/', '#today-stats a');
  const stat = page.locator('#today-stats a', { hasText: 'Open requests' });
  await expect(stat.locator('.today-stat-value')).toHaveText('36');
  await expect(stat).toContainText('2 awaiting approval · 30 to order · 5 from earlier seasons');
  for (const width of [390, 1280]) {   // all of it can be read
    await page.setViewportSize({ width, height: 800 });
    expect(await stat.locator('.today-stat-sub').evaluate((n) => n.scrollWidth - n.clientWidth), `${width} wide`).toBeLessThanOrEqual(1);
  }
  const wait = page.locator('#inbox .inbox-row', { hasText: '8 orders awaiting delivery' });
  await expect(wait).toContainText('5 from earlier seasons');
  await stat.click();
  await expect(page.locator('.list-views [aria-pressed="true"]')).toContainText('All open');
  await expect(page.locator('[data-list-count]')).toContainText('36');

  await open(page, '/', '#inbox .inbox-row');
  await wait.click();
  await expect(page.locator('.page-header .subtitle')).toContainText('8 awaiting delivery ($0.00), 5 from earlier seasons');
  await expect(page.getByRole('heading', { name: 'Awaiting delivery' })).toBeInViewport();
  await expect(page.locator('h1')).not.toBeInViewport();
  await expect(page).toHaveURL(/#\/treasurer$/);   // a reload starts at the top again
  expect(problems).toEqual([]);
});
