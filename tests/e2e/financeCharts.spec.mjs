/** Finances: the budget as a pie, and getting from a chart to exactly the purchases behind it, and back. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

test('the pie and the months open what is behind them', async ({ page }) => {
  test.setTimeout(180_000);   // many pages, one after another
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia3@ufl.edu', password: 'correct-horse-9' }, ['member', 'treasurer']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  const year = Number(season.slice(0, 4));
  const amounts = { Electrical: '3000', Motor: '1000', Aero: '900', Travel: '800', Chassis: '700', Cockpit: '600', Array: '500', Outreach: '400' };
  await q(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: [], parents: { Motor: 'Electrical' }, amounts })]);
  await q(`insert into finance_purchases (season, description, amount, category, dept_status, purchased_on) values
    ($1, 'Cells', 850, 'Electrical', 'received', $2), ($1, 'Magnets', 150, 'Motor', 'received', $3), ($1, 'Foam', 60, 'Aero', 'received', $2),
    ($1, 'Vans', 40, 'Travel', 'received', null), ($1, 'Tubes', 30, 'Chassis', 'received', $2), ($1, 'Seat', 20, 'Cockpit', 'received', $2),
    ($1, 'Diodes', 15, 'Array', 'received', $2), ($1, 'Flyers', 10, 'Outreach', 'received', $2)`, [season, `${year}-09-10`, `${year}-10-10`]);
  await q(`insert into finance_funds (season, name, kind, expected, received, received_on) values ($1, 'University', 'University allocation', 5000, 2000, $2)`, [season, `${year}-09-01`]);
  const sum = page.locator('.fin-cat [data-stat="Spent"] strong');   // on a category's page
  const bought = page.locator('[data-purchases-n]');
  const count = page.locator('[data-list-count]');        // on Purchases
  const back = page.locator('[data-back]');
  const items = page.locator('.fin-budgets [data-item]');

  await open(page, '/finances/', '[data-tab="budget"]');
  await page.locator('[data-tab="budget"]').click();
  await expect(page.locator('.fin-pie-mid')).toContainText('$6,900');   // Motor is inside Electrical, not added again
  await expect(page.locator('[data-stat="Left to spend"] strong')).toHaveText('$5,725');
  await expect(page.locator('.fin-pie-ring path')).toHaveCount(7);
  await page.locator('[data-pie-by="spent"]').click();
  await items.filter({ hasText: 'Electrical' }).hover();
  await expect(page.locator('.fin-pie-mid')).toContainText(/Electrical\s*\d+%\s*of what's spent/);   // (its amount is in its row)
  // a category with sub-budgets counts theirs too: its page adds up to the slice
  await page.getByRole('link', { name: 'Electrical', exact: true }).click();
  await expect(sum).toHaveText('$1,000');
  await expect(bought).toHaveText('2');
  await expect(page).toHaveURL(/#\/finances\/budget\/Electrical$/);
  await expect(back).toHaveText('← Back to Budget');
  await back.click();
  await page.locator('[data-slice=""]').dispatchEvent('click');
  await expect(items).toHaveCount(1);
  await items.hover();
  await expect(page.locator('.fin-pie-mid')).toContainText('1%');      // of the whole, not of what's left over
  await page.locator('[data-slice="Outreach"]').dispatchEvent('click');
  await expect(sum).toHaveText('$10');

  // sub-categories: an outer ring and rows under their category
  await back.click();
  await expect(page.locator('.fin-budgets .is-sub')).toHaveCount(0);
  await page.locator('[data-subs]').check();
  await expect(page.locator('.fin-budgets .is-sub')).toContainText(['Motor']);
  await page.locator('path.is-sub[data-slice="Motor"]').dispatchEvent('click');
  await expect(sum).toHaveText('$150');
  await expect(page.locator('.fin-cat')).toContainText('part of Electrical');
  await page.goBack();
  await page.locator('[data-subs]').uncheck();
  await expect(page.locator('.fin-budgets .is-sub')).toHaveCount(0);

  // Funding: a month, its purchases and back, still on that month
  await page.locator('[data-tab="funding"]').click();
  await expect(back).toHaveCount(0);
  await page.locator(`[data-month="${year}-10"]`).first().click();
  await page.locator('.fin-see button').click();
  await expect(count).toContainText('1 of 8 · $150.00');
  await back.click();
  await expect(page.locator('.fin-month.is-on')).toHaveAttribute('data-month', `${year}-10`);
  await page.locator('.fin-key [data-when="none"]').click();
  await expect(count).toContainText('1 of 8 · $40.00');
  await back.click();
  await page.locator(`.fin-month[data-month="${year}-09"]`).click();
  await page.locator('.fin-from [data-go-source="University"]').click();
  await expect(page.locator('.fin-source h2 .fo-called')).toHaveText('University');
  await back.click();
  await expect(page.locator('.fin-months')).toBeVisible();
  expect(problems).toEqual([]);
});
