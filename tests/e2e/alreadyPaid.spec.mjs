/**
 * "I already paid for it" (149): the form asks for the day instead of how soon, an approver sees who paid, the Treasurer marks it
 * paid back (with Undo), and nothing on the way there offers to order or receive it.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

const LEAD = { name: 'Pat Payer', email: 'pat-payer@ufl.edu', password: 'fake-only-paid-pass-1' };

test('a click right after typing lands: on a row under "Same for every item", and on the receipt button', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  await signUp(page, { ...LEAD, email: 'pat-clicks@ufl.edu' }, ['member']);
  await open(page, '/orders/#/new', '#f-title');
  const box = (key) => page.locator(`tr[data-index="0"] [data-ifield="${key}"]`);
  // leaving a box says "change" between pressing the mouse and letting go: a row drawn again then takes the cursor with it
  for (const [key, value] of [['quantity', '3'], ['unit_price', '4.5']]) {
    await page.locator(`[data-share="${key}"]`).check();
    await page.locator(`#s-${key}`).click();
    await page.keyboard.type(value);
    await box('item_name').click();
    await expect(box('item_name')).toBeFocused();
    await page.keyboard.type(`${key} `);
  }
  await expect(box('item_name')).toHaveValue('quantity unit_price ');
  await expect(page.locator('tr[data-index="0"] [data-role="row-total"]')).toHaveText('$13.50');

  await page.click('[data-paid="1"]');
  await page.locator('#f-title').click();
  await page.keyboard.type('Shop rags');
  const [picker] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), page.locator('[data-pick-file]').click()]);
  await picker.setFiles({ name: 'slip.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 made up') });
  await expect(page.locator('[data-wrap="paid_file"]')).toContainText('slip.pdf');
  expect(problems).toEqual([]);
});

test('bought it myself: ask, approve, paid back, Undo, and never something to order', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, LEAD, ['admin', 'ce', 'treasurer']);
  await open(page, '/orders/#/new', '#f-title');

  // the usual form comes first and doesn't ask who pays: one quiet line after its last question does
  await expect(page.locator('[data-paid-note]')).toBeHidden();
  await expect(page.locator('#request-form')).not.toContainText('Who is paying');
  const ask = page.getByRole('button', { name: 'Ask to be paid back' });
  await expect(ask).toHaveCount(1);
  expect(await ask.evaluate((b) => [...document.querySelectorAll('#request-form [data-rfield]')].filter((x) => x.offsetParent)
    .every((x) => x.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await expect(page.locator('[data-wrap="paid_on"]')).toBeHidden();
  await ask.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#f-paid_on')).toBeFocused();
  await expect(page.locator('[data-paid-note]')).toContainText('asking to be paid back for something you already bought');
  await expect(ask).toBeHidden();
  for (const key of ['needed_by', 'priority']) await expect(page.locator(`[data-wrap="${key}"]`)).toBeHidden();
  await page.getByRole('button', { name: 'Go back to a normal request' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#details-head')).toBeFocused();
  await expect(page.locator('[data-paid-note]')).toBeHidden();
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
  await expect(page.locator('[data-way] [aria-current="step"]')).toContainText('Paid back');   // the step it waits for
  for (const gone of ['#order-form', '#receive-form', '#it-arrived', '#undo-received']) await expect(page.locator(gone)).toHaveCount(0);

  // the lists of things to order and receive don't have it
  await open(page, '/orders/#/treasurer', '#owed .oj-row');
  for (const list of ['#to-order', '#in-transit']) await expect(page.locator(list)).not.toContainText('Shop rags');

  // the Queue has it under who is owed: marked there and undone; it is not in the number of what is to do
  const owed = page.locator('#owed');
  await expect(owed.locator('h2')).toHaveText(/Owed to people\s+\$42\.50/);
  await expect(owed.locator('.oj-row')).toContainText('Pat Payer paid');
  await expect(page.locator('[data-tab-count="treasurer"]')).toBeHidden();
  await owed.getByRole('button', { name: 'Mark handed in: Shop rags' }).click();   // 196
  await owed.getByRole('button', { name: 'Mark paid back: Shop rags' }).click();
  await expect(page.locator('.os-toast')).toContainText('Pat Payer was paid back $42.50');
  await expect(owed).toBeEmpty();
  await page.locator('.os-toast-undo').click();
  await expect(owed.locator('.oj-row')).toContainText('Shop rags');

  // Finances: marked again there, in its panel
  await open(page, '/finances/#/finances/purchases', '#ledger-body [data-line]');
  const row = page.locator('#ledger-body [data-line]', { hasText: 'Shop rags' });
  await expect(row).toContainText('Pat Payer paid');
  await expect(row.locator('.fp-status')).toHaveText('To be paid back');
  await row.locator('[data-open]').click();
  await expect(page.locator('#ledger-panel .is-now')).toHaveText('Handed in');
  await page.click('[data-pay-back]');
  await expect(page.locator('#ledger-panel')).toContainText('The department paid Pat Payer back on');

  // on the request itself
  const number = (await sql(page, `select request_number n from requests where title = 'Shop rags'`))[0].n;
  await open(page, `/orders/#/requests/${number}`, '#pay-card');
  await expect(page.locator('#pay-card')).toContainText('You were paid back');

  // a draft of one opens as one
  await sql(page, `insert into requests (request_number, title, status, season, requester, created_by, paid_by, paid_by_name, already_paid, paid_on)
    select 'PAY-9', 'Zip ties', 'Draft', current_season(), full_name, id, id, full_name, true, current_date - 2 from profiles where email = 'pat-payer@ufl.edu'`);
  await open(page, '/orders/#/requests/PAY-9/edit', '#f-title');
  await expect(page.locator('[data-paid-note]')).toBeVisible();
  await expect(page.locator('#f-paid_on')).toBeVisible();
  await expect(page.locator('[data-paid="1"]')).toBeHidden();

  // Order again starts as a usual one
  await open(page, `/orders/#/requests/${number}/again`, '#f-title');
  await expect(page.locator('[data-paid-note]')).toBeHidden();
  await expect(page.locator('[data-paid="1"]')).toBeVisible();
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
  await open(page, '/orders/#/treasurer', '#owed .oj-row');
  await fits();
  await page.locator('#owed [data-step="handed_in"]').click();
  await expect(page.locator('#owed .oj-row')).toContainText('handed in');
  await page.locator('#owed [data-step="paid_back"]').click();
  const toast = page.locator('.os-toast');
  await expect(toast).toContainText('paid back $42.50');
  expect((await toast.boundingBox()).height).toBeLessThan(90);
});
