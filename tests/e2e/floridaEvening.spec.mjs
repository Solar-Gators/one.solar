/**
 * At 8:30 in the evening in Florida, when world time is already on tomorrow's date, the pages still say today (114).
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

test('in the evening, a new purchase is dated today and a poll can still start today', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'evening@ufl.edu', password: 'Evening-Test-1!' }, ['member', 'treasurer', 'ce']);
  await page.clock.setFixedTime(new Date('2027-01-20T20:30:00-05:00'));

  await open(page, '/finances/', '.fin-tabs');
  await page.click('.os-create-btn');
  await page.fill('#ap-what', 'Tape');
  await page.fill('#ap-cost', '4');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('#ledger-body tr[data-purchase]').first()).toBeVisible();
  const [bought] = await page.evaluate(() => window.fakeSql(`select purchased_on::text d from finance_purchases order by created_at desc limit 1`));
  expect(bought.d).toBe('2027-01-20');

  await open(page, '/events/#/events/poll/new', '.ev-cal-day');
  await expect(page.locator('[data-day="2027-01-20"]')).toBeEnabled();
  await expect(page.locator('[data-day="2027-01-19"]')).toBeDisabled();
  expect(problems).toEqual([]);
});
