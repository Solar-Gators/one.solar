/**
 * "Waiting on you" on the one.solar home screen (067, my_inbox): one list of what needs you from every app: what
 * someone else is waiting for, then the urgent ones, six at a time ("Show all" is remembered). Uses the home screen's fake mode (hub/fake.js), whose
 * rows match what my_inbox returns; tests/inbox.test.mjs checks the database side.
 */
import { test, expect } from '@playwright/test';
import { watch } from './helpers.mjs';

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
  // 116: someone new has a question to answer first, so not "all caught up" yet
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
