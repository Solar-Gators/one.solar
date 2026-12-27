/** Finances: the budget as a pie, and getting from a chart to exactly the purchases behind it, and back. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

test('pie and cash flow open the purchases behind them', async ({ page }) => {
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
  const count = page.locator('[data-list-count]');
  const back = page.locator('[data-back]');

  await open(page, '/finances/', '[data-tab="budget"]');
  await page.locator('[data-tab="budget"]').click();
  await page.locator('[data-budget-as="pie"]').click();
  await expect(page.locator('.fin-pie-mid')).toContainText('$6,900');   // Motor is inside Electrical, not added again
  await expect(page.locator('.fin-pie-ring path')).toHaveCount(7);
  await page.locator('[data-pie-by="spent"]').click();
  await page.locator('.fin-pie-list button', { hasText: 'Electrical' }).hover();
  await expect(page.locator('.fin-pie-mid')).toContainText('$1,000');
  // a category with sub-budgets opens theirs too: the list adds up to the slice
  await page.locator('.fin-pie-list button', { hasText: 'Electrical' }).click();
  await expect(count).toContainText('2 of 8 · $1,000.00');
  await expect(back).toHaveText('← Back to Budget');
  await back.click();
  await page.locator('[data-slice=""]').dispatchEvent('click');
  await expect(page.locator('.fin-pie-list button')).toHaveCount(1);
  await expect(page.locator('.fin-pie-list')).toContainText('1%');      // of the whole, not of what's left over
  await page.locator('[data-slice="Outreach"]').dispatchEvent('click');
  await expect(count).toContainText('1 of 8 · $10.00');

  // sub-categories: an outer ring and rows under their category; the choice also holds on the Overview
  await back.click();
  await expect(page.locator('.fin-pie-list .is-sub')).toHaveCount(0);
  await page.locator('[data-subs]').check();
  await expect(page.locator('.fin-pie-list .is-sub')).toContainText(['Motor']);
  await page.locator('path.is-sub[data-slice="Motor"]').dispatchEvent('click');
  await expect(count).toContainText('1 of 8 · $150.00');
  await page.locator('[data-tab="overview"]').click();
  await page.locator('[data-show="flow"]').click();
  await page.locator('.fin-bands [data-go-category="Motor"] .is-hit').click();
  await expect(count).toContainText('1 of 8 · $150.00');
  await back.click();
  await page.locator('[data-show="budget"]').click();
  await expect(page.locator('.fin-cats .is-sub')).toContainText('of $1,000');
  await page.locator('[data-subs]').uncheck();
  await expect(page.locator('.fin-cats .is-sub')).toHaveCount(0);
  await page.locator('[data-show="flow"]').click();
  await expect(page.locator('.fin-bands [data-go-category="Motor"]')).toHaveCount(0);
  await expect(page.locator('[data-back]')).toHaveCount(0);
  await page.locator(`[data-month="${year}-10"]`).first().click();
  await page.locator('.fin-see button').click();
  await expect(count).toContainText('1 of 8 · $150.00');
  await back.click();
  await expect(page.locator('.fin-month.is-on')).toHaveAttribute('data-month', `${year}-10`);   // still on that month
  await page.locator('[data-when="none"]').click();
  await expect(count).toContainText('1 of 8 · $40.00');
  await back.click();
  await page.locator('.fin-bands [data-go-category="Electrical"] .is-hit').click();
  await expect(count).toContainText('2 of 8 · $1,000.00');
  await back.click();
  await page.locator('.fin-bands [data-source="University"] .is-hit').click();
  await expect(page.locator('.fund-card.is-picked')).toHaveAttribute('aria-label', 'University');
  expect(problems).toEqual([]);
});
