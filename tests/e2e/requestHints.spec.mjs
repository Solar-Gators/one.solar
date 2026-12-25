/**
 * "We already have this" on the request form and for the approver (migration 111): the line shows for the item that
 * matches and goes when the item changes; without the database function the form works as before.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const LEAD = { name: 'Hint Lead', email: 'hint-lead@ufl.edu', password: 'fake-only-hint-pass-1' };

test('request hints: shelf, other requests and the vendor\'s usual time; silent without the function', async ({ page }) => {
  test.setTimeout(120000);
  const problems = await watch(page);
  await signUp(page, LEAD, ['admin', 'ce', 'treasurer']);
  await sql(page, `with l as (insert into inventory_locations (code, name, kind) values ('HINT', 'Hint cabinet', 'cabinet') returning id),
    i as (insert into inventory_items (sku, name, unit) values ('HINT-1', 'Hint widget', 'ea') returning id)
    insert into inventory_stock (item_id, location_id, status, qty) select i.id, l.id, 'available', 12 from i, l`);
  await sql(page, `with r as (insert into requests (request_number, title, requester, subsystem, priority, status, season)
      select 'HINT-' || g, 'Hint order', 'x', '', '', case g when 4 then 'Ordered' else 'Received' end, '2026-2027' from generate_series(1, 4) g returning id, status),
    i as (insert into request_items (request_id, position, item_name, vendor, product_link, part_number, quantity, unit_price)
      select id, 0, 'Hint part', 'Hint Co', '', 'HINTPART-77', 1, 1 from r)
    insert into order_information (request_id, order_date, received_date) select id, current_date - 3, case status when 'Received' then current_date + 3 end from r`);

  const box = (n, key) => page.locator(`tr[data-index="${n}"] [data-ifield="${key}"]`);
  const line = (n) => page.locator(`tr[data-index="${n}"] [data-hint]`);
  await open(page, '/orders/#/new', '#f-title');
  await page.fill('#f-title', 'Hint request');
  await page.selectOption('#f-subsystem', { index: 1 });
  await page.fill('#f-justification', 'Testing.');
  await page.fill('#f-vendor', 'Hint Co');
  await box(0, 'item_name').fill('hint  WIDGET');
  await box(0, 'quantity').fill('1');
  await box(0, 'unit_price').fill('5');
  await page.click('[data-action="add-item"]');
  await box(1, 'item_name').fill('Something else');
  await box(1, 'part_number').fill('hintpart-77');
  await box(1, 'quantity').fill('1');
  await box(1, 'unit_price').fill('5');
  await page.locator('#f-title').focus();
  await expect(line(0)).toContainText('12 on the shelf in Hint cabinet (last changed today)');
  await expect(line(1)).toContainText('HINT-4 has this too, ordered 3 days ago');
  await expect(page.locator('#vendor-hint')).toHaveText('Usually here about 6 days after ordering (last 3 orders).');

  // A needed-by date sooner than that is said, gently; and an item that changed loses its line at once
  const day = (n) => page.evaluate((d) => { const x = new Date(); x.setDate(x.getDate() + d); return x.toLocaleDateString('en-CA'); }, n);
  await page.fill('#f-needed_by', await day(2));
  await page.locator('#f-title').focus();
  await expect(page.locator('#vendor-hint')).toContainText('Even ordered today');
  await page.fill('#f-needed_by', await day(30));
  await page.locator('#f-title').focus();
  await expect(page.locator('#vendor-hint')).not.toContainText('Even ordered today');
  await box(1, 'part_number').fill('hintpart-7');
  await expect(line(1)).toBeEmpty();
  // Removing the first item leaves the others with their own lines
  await box(1, 'part_number').fill('HINTPART-77');
  await page.locator('#f-title').focus();
  await expect(line(1)).toContainText('HINT-4');
  await page.locator('tr[data-index="0"] [data-action="remove-item"]').click();
  await expect(line(0)).toContainText('HINT-4');

  // The approver sees the same line
  await page.getByRole('button', { name: 'Submit Request' }).click();
  await expect(page.locator('#items-card .item-hint')).toContainText('HINT-4 has this too, ordered 3 days ago');

  // The function isn't there (or fails): nothing is said, and the form saves as always
  await sql(page, 'alter function request_hints(jsonb, text, uuid) rename to request_hints_gone');
  await open(page, '/orders/#/new', '#f-title');
  await page.fill('#f-title', 'No hints');
  await page.selectOption('#f-subsystem', { index: 1 });
  await page.fill('#f-needed_by', await day(30));
  await page.fill('#f-justification', 'Testing.');
  await page.fill('#f-vendor', 'Hint Co');
  await box(0, 'item_name').fill('Hint widget');
  await box(0, 'quantity').fill('1');
  await box(0, 'unit_price').fill('5');
  await page.locator('#f-title').focus();
  await page.waitForTimeout(1200);
  await expect(line(0)).toBeEmpty();
  await expect(page.locator('#vendor-hint')).toBeHidden();
  await page.getByRole('button', { name: 'Submit Request' }).click();
  await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'submitted for approval' }).first()).toBeVisible();
  expect(problems).toEqual([]);
});
