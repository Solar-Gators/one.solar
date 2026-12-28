/**
 * The save arrived and its answer was lost (migration 144): the person presses the button again, or reloads first. Nothing
 * is saved twice, no message says "nothing was saved", and an order that says "submitted" is. What's typed on an
 * evaluation comes back after a reload or an ended sign-in, only for the person who typed it.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const password = 'fake-only-safe-saving-1';
/** These saves arrive but their answer doesn't ('lost'), or they never arrive ('drop'). {} is a good connection. */
const net = (page, modes) => page.evaluate(async (m) => {
  const { supabase } = await import('/orders/js/supabase.js');
  window.__net = m;
  if (window.__wrapped) return;
  window.__wrapped = true;
  const rpc = supabase.rpc.bind(supabase);
  supabase.rpc = async (fn, args) => {
    const mode = window.__net[fn];
    if (mode !== 'drop') { const r = await rpc(fn, args); if (!mode) return r; }
    return { data: null, status: 0, error: { message: 'TypeError: Failed to fetch', code: '', hint: '', details: 'TypeError: Failed to fetch\n    at https://cdn.example/x.js:7:21034' } };
  };
}, modes);
const lost = (page, ...fns) => net(page, Object.fromEntries(['os_save_once', ...fns].map((f) => [f, 'lost'])));
const NEVER = /nothing was|TypeError|cdn\.example/i;
const orders = (page, title) => sql(page, `select r.status, (select sum(unit_price * quantity)::float8 from request_items i where i.request_id = r.id) as total from requests r where title = $1`, [title]);

async function typeOrder(page, title, price = '10') {
  await page.goto('about:blank');
  await open(page, '/orders/#/new', '#f-title');
  await page.fill('#f-title', title);
  await page.selectOption('#f-subsystem', { index: 1 });
  await page.fill('#f-justification', 'Testing.');
  await page.fill('#f-vendor', 'Hint Co');
  await page.fill('#f-needed_by', '2027-03-01');
  for (const [k, v] of Object.entries({ item_name: 'M5 bolts', product_link: 'https://example.com/a', part_number: 'P-1', quantity: '2', unit_price: price })) await page.fill(`tr[data-index="0"] [data-ifield="${k}"]`, v);
}
const send = (page, how) => page.locator(`[data-submit="${how}"]`).click();
const formError = (page) => page.locator('.alert-error').first();

test.beforeEach(async ({ page }) => {
  await watch(page);
  page.on('dialog', (d) => d.accept());
});

test('orders: Submit after a lost answer submits, with the changes, once; also after a reload', async ({ page }) => {
  test.setTimeout(120000);
  await signUp(page, { name: 'Lena Lead', email: 'lena@ufl.edu', password }, ['member']);

  await typeOrder(page, 'Draft first');
  await lost(page, 'save_request_once');
  await send(page, 'draft');
  await expect(formError(page)).toContainText("won't be saved twice");
  await expect(formError(page)).not.toContainText(NEVER);
  await net(page, {});
  await page.fill('tr[data-index="0"] [data-ifield="unit_price"]', '99');
  await send(page, 'submit');
  await expect(page.locator('.os-toast')).toContainText('submitted for approval');
  expect(await orders(page, 'Draft first')).toEqual([{ status: 'Submitted', total: 198 }]);

  await typeOrder(page, 'Reloaded');
  await lost(page, 'save_request_once');
  await send(page, 'submit');
  await expect(formError(page)).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-kept]')).toContainText('It may be saved already');
  await send(page, 'submit');
  await expect(page.locator('.os-toast')).toContainText('submitted for approval');
  expect(await orders(page, 'Reloaded')).toEqual([{ status: 'Submitted', total: 20 }]);

  await typeOrder(page, 'Changed too late');
  await expect(page.locator('[data-kept]')).toHaveCount(0);   // the last one is finished with
  await lost(page, 'save_request_once');
  await send(page, 'submit');
  await expect(formError(page)).toBeVisible();
  await net(page, {});
  await page.fill('tr[data-index="0"] [data-ifield="unit_price"]', '99');
  await send(page, 'submit');
  await expect(formError(page)).toContainText('already submitted on an earlier try, without your last changes');
  await page.locator('[data-saved-request]').click();
  await expect(page.locator('h1')).toContainText('Changed too late');
  expect(await orders(page, 'Changed too late')).toEqual([{ status: 'Submitted', total: 20 }]);
});
