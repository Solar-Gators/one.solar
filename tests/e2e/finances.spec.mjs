/** Finances → Budget (095): saving keeps the starting field and the total, and never undoes someone else's change. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

const password = 'correct-horse-9';
const budgets = (page) => page.evaluate(async () => {
  const r = await window.fakeSql(`select value -> 'budgets' b from app_settings where key = 'workflow'`);
  return (r.rows || r)[0].b;
});

test('Budget tab: two amounts in a row, someone else\'s change, and Move money', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password }, ['member', 'treasurer']);
  await page.evaluate(() => window.fakeSql(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: [], parents: { Motor: 'Electrical' }, amounts: { Electrical: '3000', Motor: '1000', Operations: '1500' } })]));
  await open(page, '/finances/', '[data-tab="budget"]');
  await page.locator('[data-tab="budget"]').click();
  const amount = (name) => page.locator(`[data-budget="${name}"]`);
  await expect(amount('Motor')).toBeVisible();

  // Two typed quickly: both kept
  await page.evaluate(() => {
    for (const [name, v] of [['Motor', '1100'], ['Operations', '1600']]) {
      const i = document.querySelector(`[data-budget="${name}"]`);
      i.value = v;
      i.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await expect.poll(async () => (await budgets(page)).amounts).toEqual({ Electrical: '3000', Motor: '1100.00', Operations: '1600.00' });
  expect((await budgets(page)).defaultFrom).toBe('subsystem');
  await expect(amount('Operations')).toHaveValue(/1,?600/);

  // Someone else changes Electrical while this page is open: theirs stays, this page shows it and says so
  await page.evaluate(() => window.fakeSql(`update app_settings set value = jsonb_set(value, '{budgets,amounts,Electrical}', '"3500"') where key = 'workflow'`));
  await amount('Operations').fill('1');
  await amount('Operations').press('Enter');
  await expect(page.getByText('The budgets were changed while this page was open')).toBeVisible();
  await expect(amount('Electrical')).toHaveValue(/3,?500/);
  expect((await budgets(page)).amounts).toEqual({ Electrical: '3500', Motor: '1100.00', Operations: '1600.00' });
  await amount('Operations').fill('1500');   // and again: saved now
  await amount('Operations').press('Enter');
  await expect.poll(async () => (await budgets(page)).amounts.Operations).toBe('1500.00');

  // Move money across the tree: the total stays $5,000
  await expect(page.locator('.budget-ledger tfoot')).toContainText('$5,000.00');
  await page.locator('[data-move-money]').click();
  await page.selectOption('#mm-from', 'Motor');
  await page.fill('#mm-to', 'Operations');
  await page.fill('#mm-amount', '300');
  await page.locator('dialog[open] [type="submit"], dialog[open] .btn-primary').first().click();
  await expect.poll(async () => (await budgets(page)).amounts).toEqual({ Electrical: '3200.00', Motor: '800.00', Operations: '1800.00' });
  await expect(page.locator('.budget-ledger tfoot')).toContainText('$5,000.00');
  // (the refused save is a 4xx, which the browser logs by itself)
  expect(problems.filter((p) => !/status of 4\d\d/.test(p))).toEqual([]);
});
