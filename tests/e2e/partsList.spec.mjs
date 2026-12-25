/**
 * New Request → Import items: a parts list with no prices (Altium, SolidWorks) comes in with the prices blank, and the
 * request can't be submitted until they're filled in.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const PASS = ['pl', 'fake', 'mode', 'only', '5173'].join('-');

test('a circuit board\'s list: no prices, several boards, a part not to fit, and no $0 order', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ollie Board', email: 'ollie-board@ufl.edu', password: PASS }, ['member']);
  await open(page, '/orders/#/new', '#items-body tr');
  await page.locator('[data-action="import-items"]').click();
  await page.locator('#imp-paste').fill(['Comment\tDescription\tDesignator\tFootprint\tQuantity', '100nF\tCapacitor\tC1, C2\t0603\t2',
    '10k\tResistor\tR1, R2, R5\t0603\t', 'DNP\tTest header\tJ9\tHDR\t1'].join('\n'));
  await page.locator('#imp-next').click();
  const dialog = page.locator('.import-dialog');
  await expect(dialog.locator('.import-preview tbody tr')).toHaveCount(3);
  await expect(dialog.locator('.import-preview')).toContainText('needs a price');
  await expect(dialog.locator('[data-row="4"]')).not.toBeChecked();
  // Typing a number of boards, then straight to Import: the button is still the same one.
  await dialog.locator('#imp-sets').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('10');
  await expect(dialog.locator('.import-preview tbody tr').first()).toContainText('20');
  await dialog.locator('[data-row="4"]').check();
  await expect(page.locator('#imp-go')).toHaveText('Import 3 items');
  await dialog.locator('[data-row="4"]').uncheck();
  await page.locator('#imp-go').click();
  await expect(dialog).toHaveCount(0);

  const price = page.locator('#items-body [data-ifield="unit_price"]');
  await expect(price).toHaveCount(2);
  await expect(price.first()).toHaveValue('');
  await expect(page.locator('#items-body [data-ifield="quantity"]').nth(1)).toHaveValue('30');
  await expect(page.locator('#import-note')).toContainText('2 still need details');
  await page.locator('[data-submit="submit"]').click();
  await expect(page.locator('#form-errors')).toContainText('Item 1: Unit price is required');
  await expect(page.locator('#form-errors')).toContainText('Item 2: Unit price is required');
  expect(await sql(page, 'select count(*)::int as n from requests')).toEqual([{ n: 0 }]);

  // The total never passes for the whole order while prices are missing, on the form or on the saved draft.
  const total = page.locator('#grand-total');
  await expect(total).toHaveText('2 prices missing');
  await price.first().fill('0.5');
  await expect(total).toHaveText('$10.00 so far, 1 price missing');
  await price.nth(1).fill('0');   // free is a price
  await expect(total).toHaveText('$10.00');
  await price.nth(1).fill('');
  await page.locator('[data-action="add-item"]').click();   // an empty row isn't a missing price until it's named
  await expect(total).toHaveText('$10.00 so far, 1 price missing');
  await page.locator('#items-body [data-ifield="item_name"]').nth(2).fill('Solder');
  await expect(total).toHaveText('$10.00 so far, 2 prices missing');
  await page.setViewportSize({ width: 375, height: 800 });   // the longer total wraps instead of widening the page
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await page.locator('#f-title').fill('Battery board');
  await page.locator('[data-submit="draft"]').click();
  await expect(page.locator('.detail-items tfoot')).toContainText('$10.00 so far, 2 prices missing');
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.reload();
  await expect(page.locator('.detail-items thead')).toBeVisible();   // still a table: the longer total didn't widen a column
  await expect(page.locator('.os-record-id')).toContainText('$10.00 so far, 2 prices missing');
  expect(problems).toEqual([]);
});
