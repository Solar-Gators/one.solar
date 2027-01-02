/**
 * Undo after "Approve" and "Mark as Ordered", several ticked rows at once in the Queue, the ⋯ of a request, and the button at the top right of
 * Finances. What an Undo puts back, and who may, is in tests/undoSteps.test.mjs. Fake backend, made-up people.
 */
import { test, expect } from '@playwright/test';
import { open, signUp, sql, watch } from './helpers.mjs';

const password = ['undo', 'fake', 'only', '7714'].join('-');
const top = (page) => page.locator('.os-create-btn');
const toast = (page) => page.locator('.os-toast');
const add = (page, n, title, status, needed = 20, price = 10) => sql(page, `with r as (insert into requests (request_number, title, status, season, requester, needed_by) values ($1, $2, $3, (select value ->> 'season' from app_settings where key = 'general'), 'Mel Member', os_today() + $4::int) returning id)
  insert into request_items (request_id, position, item_name, quantity, unit_price, vendor) select id, 0, $2, 1, $5, 'Shop A' from r`, [`SG27-${n}`, title, status, needed, price]);
const status = async (page, n) => (await sql(page, `select status s from requests where request_number = $1`, [`SG27-${n}`]))[0].s;
const ordered = (page, n) => sql(page, `insert into order_information (request_id, order_date, department_order_number) select id, os_today(), 'T-1' from requests where request_number = $1`, [`SG27-${n}`]);
const row = (page, name) => page.locator('.oj-row').filter({ hasText: name });

test('Mark as Ordered: what comes next, and Undo for a few seconds', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-undo@ufl.edu', password }, ['member', 'treasurer']);
  await add(page, 701, 'Bearings', 'Approved', 9);
  await add(page, 702, 'Horn', 'Approved', 2, 202.6);
  await add(page, 703, 'Tape', 'Approved', 5);
  await open(page, '/orders/#/requests/SG27-701', '#order-form');
  await page.fill('#o-number', '6046');
  await page.click('#order-form [type="submit"]');
  await expect(toast(page)).toContainText('SG27-701 marked as ordered.');
  await expect(toast(page)).toContainText('Next: Horn, $202.60');
  await expect(toast(page)).toContainText('2 left');
  await toast(page).locator('.os-toast-undo').click();
  await expect(toast(page)).toContainText('Undone: SG27-701 is still to be ordered.');
  expect(await status(page, 701)).toBe('Approved');
  await expect(page.locator('#order-form')).toBeVisible();
  expect(await sql(page, `select 1 from order_information`)).toEqual([]);

  // how long is a setting
  await sql(page, `insert into app_settings (key, value) values ('notifications', '{"undoSeconds": 2}') on conflict (key) do update set value = app_settings.value || excluded.value`);
  await page.reload();
  await page.fill('#o-number', '6047');
  await page.click('#order-form [type="submit"]');
  await expect(toast(page)).toContainText('marked as ordered');
  await expect(toast(page).locator('.os-toast-undo')).toHaveCount(0, { timeout: 4000 });
  await expect(toast(page).locator('.os-toast-go')).toBeVisible();   // the rest of it stays
  expect(problems).toEqual([]);
});

test('Approve: Undo puts it back to waiting', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Cam Chief', email: 'cam-undo@ufl.edu', password }, ['member', 'ce']);
  await add(page, 711, 'Bearings', 'Submitted');
  await open(page, '/orders/#/requests/SG27-711', '#review-form');
  await page.click('[data-decision="approve"]');
  await expect(toast(page)).toContainText('SG27-711 approved.');
  await toast(page).locator('.os-toast-undo').click();
  await expect(toast(page)).toContainText('Undone: SG27-711 waits for approval again.');
  expect(await status(page, 711)).toBe('Submitted');
  await expect(page.locator('#review-form')).toBeVisible();
  expect(problems).toEqual([]);
});

test('Undo of Approve after going on: the message stays, and the page that is open then is the one drawn again', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Cam Chief', email: 'cam-on@ufl.edu', password }, ['member', 'ce']);
  await add(page, 712, 'Bearings', 'Submitted');
  await add(page, 713, 'Spacers', 'Submitted');
  await add(page, 714, 'Washers', 'Submitted');
  // another request
  await open(page, '/orders/#/requests/SG27-712', '#review-form');
  await page.click('[data-decision="approve"]');
  await expect(toast(page)).toContainText('SG27-712 approved.');
  await page.evaluate(() => { location.hash = '#/requests/SG27-713'; });
  await expect(page.locator('.oj-name')).toContainText('Spacers');
  await toast(page).locator('.os-toast-undo').click();
  await expect(toast(page)).toContainText('Undone: SG27-712 waits for approval again.');
  await expect(page.locator('.oj-name')).toContainText('Spacers');
  expect([await status(page, 712), await status(page, 713)]).toEqual(['Submitted', 'Submitted']);
  // approved beside the list, and the panel closed before Undo: it's in the list again
  await open(page, '/orders/#/approvals', '#app a[href*="SG27-714"], #app [data-href*="SG27-714"]');
  await page.locator('#app').getByText('Washers', { exact: true }).first().click();
  await page.locator('.peek-page [data-decision="approve"]').click();
  await expect(toast(page)).toContainText('SG27-714 approved.');
  await page.keyboard.press('Escape');
  await expect(page.locator('.peek-page')).toHaveCount(0);
  await expect(page.locator('#app').getByText('Washers', { exact: true })).toHaveCount(0);
  await toast(page).locator('.os-toast-undo').click();
  await expect(page.locator('#app').getByText('Washers', { exact: true }).first()).toBeVisible();
  expect(await status(page, 714)).toBe('Submitted');
  expect(problems).toEqual([]);
});

test('the Queue: several ticked with the keyboard, sent together, ordered together, received together', async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-ticks@ufl.edu', password }, ['member', 'treasurer']);
  await add(page, 721, 'Bolts', 'Approved', 3);
  await add(page, 722, 'Nuts', 'Approved', 4);
  await add(page, 723, 'Tape', 'Approved', 5);
  for (const n of [731, 732]) { await add(page, n, `Came ${n}`, 'Ordered', 6); await ordered(page, n); }
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  const bar = page.locator('.fin-several'), tick = (name) => row(page, name).locator('[data-tick]');
  await expect(page.locator('#to-order .oj-bar .link-btn')).toHaveCount(0);

  await tick('Bolts').focus();
  await page.keyboard.press('Space');
  await expect(tick('Bolts')).toBeFocused();
  await expect(bar).toContainText('1 picked');
  await tick('Tape').click({ modifiers: ['Shift'] });   // and the one in between
  await expect(bar).toContainText('3 picked');
  await expect(bar).toContainText('$30.00');
  await expect(page.locator('aside.peek')).toHaveCount(0);   // ticking doesn't open it
  await tick('Nuts').uncheck();
  await bar.getByRole('button', { name: 'Mark 2 sent' }).click();
  await expect(toast(page)).toContainText('2 purchases: Request sent.');
  await expect(bar).toHaveCount(0);
  expect(await sql(page, `select count(*)::int n from finance_purchases where dept_status = 'sent'`)).toEqual([{ n: 2 }]);

  // what isn't shown isn't picked
  await tick('Nuts').check();
  await page.locator('.oj-quick button', { hasText: 'On the way' }).click();
  await expect(bar).toHaveCount(0);
  await page.locator('.oj-quick button', { hasText: 'On the way' }).click();

  // the ones ticked are picked in the one-checkout form, and that can be undone together
  await tick('Nuts').check();
  await tick('Tape').check();
  await bar.getByRole('button', { name: 'Order 2 in one checkout…' }).click();
  await expect(page.locator('#batch-go')).toHaveText('Mark 2 as ordered');
  await page.fill('#b-number', '6050');
  await page.click('#batch-go');
  await expect(toast(page)).toContainText('marked as ordered.');
  await toast(page).locator('.os-toast-undo').click();
  await expect(toast(page)).toContainText('are still to be ordered.');
  expect([await status(page, 722), await status(page, 723)]).toEqual(['Approved', 'Approved']);

  // received: one place for both
  await tick('Came 731').check();
  await tick('Came 732').check();
  await bar.getByRole('button', { name: 'Mark 2 received…' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('[type="submit"]').click();
  await expect(dialog).toContainText('Say where it is');
  await dialog.locator('#rs-where').fill('In our office');
  await dialog.locator('[type="submit"]').click();
  await expect(toast(page)).toContainText('SG27-731, SG27-732 marked as received.');
  expect(await sql(page, `select distinct received_notes w from order_information`)).toEqual([{ w: 'In our office' }]);
  await toast(page).locator('.os-toast-undo').click();
  await expect(toast(page)).toContainText('are on the way again.');
  expect([await status(page, 731), await status(page, 732)]).toEqual(['Ordered', 'Ordered']);
  expect(problems).toEqual([]);
});

test('several ordered in one checkout and one could not be: the others are ordered, and Undo is for those', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-part@ufl.edu', password }, ['member', 'treasurer']);
  for (const [n, title] of [[751, 'Bolts'], [752, 'Nuts'], [753, 'Washers']]) await add(page, n, title, 'Approved', 5);
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  for (const title of ['Bolts', 'Nuts', 'Washers']) await row(page, title).locator('[data-tick]').check();
  await page.locator('[data-with="order"]').click();
  await page.fill('#b-number', '6050');
  await sql(page, `update requests set status = 'Cancelled' where request_number = 'SG27-752'`);   // by somebody else, meanwhile
  await page.click('#batch-go');
  await expect(page.locator('#batch-errors')).toContainText("2 marked as ordered; 1 couldn't be:");
  await expect(toast(page)).toContainText('marked as ordered.');
  await expect(toast(page)).not.toContainText('SG27-752');
  await toast(page).locator('.os-toast-undo').click();
  await expect(toast(page)).toContainText('Undone: SG27-751, SG27-753 are still to be ordered.');
  expect([await status(page, 751), await status(page, 752), await status(page, 753)]).toEqual(['Approved', 'Cancelled', 'Approved']);
  await expect(row(page, 'Bolts').locator('[data-tick]')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a request sent back: answer or edit side by side, the rest in the ⋯; "Order again" asks nothing when nothing was typed', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Mel Member', email: 'mel-undo@ufl.edu', password }, ['member']);
  await add(page, 741, 'Crimp tool', 'Changes Requested');
  await sql(page, `update requests set created_by = (select id from profiles limit 1) where request_number = 'SG27-741'`);
  await sql(page, `insert into approvals (request_id, approver, decision, comment) select id, 'Blake', 'request_changes', 'Why not borrow one?' from requests where request_number = 'SG27-741'`);
  await open(page, '/orders/#/requests/SG27-741', '#answer-form');
  await expect(page.locator('#answer-form .oj-answer-do')).toHaveText(/Answer and send again\s+Edit request/);
  await expect(page.locator('.action-card, .here-again')).toHaveCount(0);
  const more = page.locator('.oj-name .head-more');
  await more.locator('summary').click();
  await expect(more.locator('.head-more-pop > :is(a, button)')).toHaveText(['Order again', 'Delete this request']);
  await more.getByRole('link', { name: 'Order again' }).click();
  await expect(page).toHaveURL(/again$/);
  await expect(page.locator('#items-body tr').first()).toBeVisible();
  await page.goBack();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('#answer-form')).toBeVisible();
  // Once something is typed in the copy, leaving does ask
  await more.locator('summary').click();
  await more.getByRole('link', { name: 'Order again' }).click();
  await page.locator('#items-body input').first().fill('7');
  await page.goBack();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.locator('dialog[open] .btn-danger, dialog[open] .btn-primary').first().click();
  await expect(page.locator('#answer-form')).toBeVisible();
  await more.locator('summary').click();
  await more.getByRole('button', { name: 'Delete this request' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Delete request' }).click();
  await expect.poll(() => sql(page, `select 1 from requests`)).toEqual([]);
  expect(problems).toEqual([]);
});

test('Finances: "+ Money in" on Funding, from a source or a new one; Orders home: "Order them"', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-moneyin@ufl.edu', password }, ['member', 'treasurer']);
  await add(page, 751, 'Bolts', 'Approved');
  await open(page, '/finances/#/finances/funding', '.fin-tabs');
  await expect(top(page)).toHaveText('Money in');
  await top(page).click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('#mi-source').fill('Bake sale');
  await dialog.locator('#mi-amount').fill('120');
  await dialog.locator('[type="submit"]').click();
  await expect(toast(page)).toContainText('$120.00 from Bake sale added.');
  await top(page).click();
  await expect(dialog.locator('#mi-from option:checked')).toHaveText('Bake sale');
  await expect(dialog.locator('#mi-source')).toBeHidden();
  await dialog.locator('#mi-amount').fill('30');
  await dialog.locator('[type="submit"]').click();
  await expect(toast(page)).toContainText('$30.00 from Bake sale added.');
  expect(await sql(page, `select name, received::float r from finance_funds`)).toEqual([{ name: 'Bake sale', r: 150 }]);
  await page.locator('[data-tab="budget"]').click();
  await expect(top(page)).toHaveText('Add a purchase');

  await open(page, '/orders/#/home', '.task-list');
  await page.locator('.task-list .btn-primary', { hasText: 'Order them' }).click();
  await expect(page).toHaveURL(/#\/treasurer$/);
  expect(problems).toEqual([]);
});
