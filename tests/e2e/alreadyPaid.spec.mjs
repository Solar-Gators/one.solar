/**
 * "I already paid for it" (149): the form asks for the day instead of how soon, an approver sees who paid, the Treasurer marks it
 * paid back (with Undo), and nothing on the way there offers to order or receive it.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

const LEAD = { name: 'Pat Payer', email: 'pat-payer@ufl.edu', password: 'fake-only-paid-pass-1' };

test('bought it myself: ask, approve, paid back, Undo, and never something to order', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, LEAD, ['admin', 'ce', 'treasurer']);
  await open(page, '/orders/#/new', '#f-title');

  // the usual form comes first, and changes back
  await expect(page.locator('[data-wrap="paid_on"]')).toBeHidden();
  await page.click('[data-paid="1"]');
  for (const key of ['needed_by', 'priority']) await expect(page.locator(`[data-wrap="${key}"]`)).toBeHidden();
  await page.click('[data-paid=""]');
  await expect(page.locator('[data-wrap="needed_by"]')).toBeVisible();
  await expect(page.locator('[data-wrap="paid_on"]')).toBeHidden();
  await page.click('[data-paid="1"]');

  await page.fill('#f-title', 'Shop rags');
  await page.selectOption('#f-subsystem', { index: 1 });
  await page.locator('[data-wrap="justification"] [contenteditable], #f-justification').first().fill('We ran out.');
  await page.fill('#f-vendor', 'Hardware shop');
  const box = (key) => page.locator(`tr[data-index="0"] [data-ifield="${key}"]`);
  await box('item_name').fill('Rags');
  await box('quantity').fill('2');
  await box('unit_price').fill('21.25');
  await page.click('[data-submit="submit"]');
  await expect(page.locator('#form-errors')).toContainText('Paid on is required.');
  await expect(page.locator('#form-errors')).toContainText('A picture of the receipt is required.');
  await expect(page.locator('#f-paid_on')).toHaveClass(/is-invalid/);
  await expect(page.locator('[data-pick-file]')).toHaveClass(/is-invalid/);
  const today = await page.evaluate(() => new Date().toLocaleDateString('en-CA'));
  await page.fill('#f-paid_on', today);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/receipt.png`, fullPage: true });
  await page.setInputFiles('[data-paid-file]', { name: 'slip.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 made up') });
  await expect(page.locator('[data-wrap="paid_file"]')).toContainText('slip.pdf');
  await page.click('[data-submit="submit"]');

  await expect(page.locator('[data-paid-already]')).toContainText('Pat Payer already paid for this');
  await expect(page.locator('#request-files')).toContainText('slip.pdf');
  expect((await sql(page, `select count(*)::int n from requests where title = 'Shop rags'`))[0].n).toBe(1);   // its draft became the request
  await page.click('[data-decision="approve"]');
  await expect(page.locator('#pay-card')).toContainText('Waiting to be paid back');
  await expect(page.locator('#pay-card')).toContainText('$42.50 to Pat Payer');
  await expect(page.locator('.os-record-meta')).toContainText('To be paid back');
  for (const gone of ['#order-form', '#receive-form', '#it-arrived', '#undo-received']) await expect(page.locator(gone)).toHaveCount(0);

  // the lists of things to order and receive don't have it
  await open(page, '/orders/#/treasurer', 'h1');
  await expect(page.locator('main')).not.toContainText('Shop rags');

  // Finances: marked there, undone, and marked again
  await open(page, '/finances/#/finances/purchases', '#ledger-body [data-line]');
  const row = page.locator('#ledger-body [data-line]', { hasText: 'Shop rags' });
  await expect(page.locator('#ledger-body .fp-group').first()).toContainText('Owed to people 1 · $42.50');
  await expect(row).toContainText('Pat Payer paid');
  await row.locator('[data-next="paid_back"]').click();
  await expect(page.locator('.os-toast')).toContainText('Pat Payer was paid back $42.50');
  await expect(page.locator('#ledger-body')).not.toContainText('Owed to people');
  await page.locator('.os-toast-undo').click();
  await expect(page.locator('#ledger-body .fp-group').first()).toContainText('Owed to people');
  await row.locator('[data-open]').click();
  await expect(page.locator('#ledger-panel .is-now')).toHaveText('Owed');
  await page.click('[data-pay-back]');
  await expect(page.locator('#ledger-panel')).toContainText('The department paid Pat Payer back on');

  // on the request itself, and Order again starts as a usual one
  const number = (await sql(page, `select request_number n from requests where title = 'Shop rags'`))[0].n;
  await open(page, `/orders/#/requests/${number}`, '#pay-card');
  await expect(page.locator('#pay-card')).toContainText('You were paid back');
  await open(page, `/orders/#/requests/${number}/again`, '#f-title');
  await expect(page.locator('[data-paid=""]')).toHaveAttribute('aria-pressed', 'true');
  expect(problems).toEqual([]);
});

test('on a phone the form, the request and Finances fit', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 375, height: 800 });
  await signUp(page, { ...LEAD, email: 'pat-phone@ufl.edu' }, ['admin', 'ce', 'treasurer']);
  await sql(page, `with r as (insert into requests (request_number, title, status, season, requester, created_by, paid_by, paid_by_name, already_paid, paid_on)
      select 'PAY-1', 'Shop rags and tape', 'Received', current_season(), full_name, id, id, full_name, true, current_date - 6 from profiles where email = 'pat-phone@ufl.edu' returning id)
    insert into request_items (request_id, position, item_name, quantity, unit_price, vendor) select id, 0, 'Rags', 2, 21.25, 'Hardware shop' from r`);
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await open(page, '/orders/#/new', '#f-title');
  await page.click('[data-paid="1"]');
  await fits();
  await open(page, '/orders/#/requests/PAY-1', '#pay-card');
  await fits();
  await open(page, '/finances/#/finances/purchases', '#ledger-body [data-line]');
  await fits();
  await page.locator('[data-next="paid_back"]').click();
  const toast = page.locator('.os-toast');
  await expect(toast).toContainText('paid back $42.50');
  expect((await toast.boundingBox()).height).toBeLessThan(90);
});
