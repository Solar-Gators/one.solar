/**
 * The Treasurer's lists say when things are needed: words, with the date on hover, the soonest first, and a count that filters.
 * An Admin's own columns and sort still win, and so does the sort somebody picked.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const PASS = ['nb', 'fake', 'mode', 'only', '5173'].join('-');

test('To order & deliveries: needed-by in words, soonest first, a count that filters, and saved choices win', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-needed@ufl.edu', password: PASS }, ['admin']);
  await page.waitForFunction(() => typeof window.fakeSql === 'function');
  // days from the browser's own today, as the page counts them
  const day = (n) => page.evaluate((x) => { const d = new Date(); d.setDate(d.getDate() + x); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, n);
  for (const [num, title, status, n] of [['SG99-801', 'Far off', 'Approved', 30], ['SG99-802', 'In three', 'Approved', 3], ['SG99-803', 'Way late', 'Approved', -5],
    ['SG99-804', 'Needed today', 'Approved', 0], ['SG99-805', 'No date', 'Approved', null], ['SG99-806', 'Still coming', 'Ordered', -1], ['SG99-807', 'Eight days', 'Ordered', 8]])
    await sql(page, `insert into requests (request_number, title, status, season, requester, needed_by) values ($1, $2, $3, (select value ->> 'season' from app_settings where key = 'general'), 'Mel', $4::date)`, [num, title, status, n === null ? null : await day(n)]);
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  await page.getByRole('button', { name: 'Show as a table' }).click();   // the list has the same dates: ordersLook.spec.mjs
  await expect(page.locator('#to-order tbody tr').first()).toBeVisible();
  const titles = (box) => page.locator(`${box} .title-link`).allInnerTexts();
  const cell = (title) => page.locator('tr', { hasText: title }).locator('td[data-col="needed_by"]');
  expect(await titles('#to-order')).toEqual(['Way late', 'Needed today', 'In three', 'Far off', 'No date']);
  await expect(cell('Way late').locator('.os-date.is-late')).toHaveText('5 days late');
  await expect(cell('Needed today')).toHaveText('Today');
  await expect(cell('In three')).toHaveText('In 3 days');
  await expect(cell('Far off').locator('.is-late, .is-soon')).toHaveCount(0);   // just the date
  await expect(cell('No date')).toHaveText('—');
  await expect(cell('Still coming')).toHaveText('1 day late');

  // the extra column still fits a laptop as a table, not as cards
  await expect(page.locator('#to-order table')).not.toHaveClass(/is-stacked/);

  const count = page.locator('#soon-only');
  await expect(count).toHaveText('Late or needed within 3 days: 3 to order, 1 on the way');
  await count.click();
  await expect(count).toHaveText('Show all');
  await expect(count).toHaveAttribute('aria-pressed', 'true');
  expect(await titles('#to-order')).toEqual(['Way late', 'Needed today', 'In three']);
  expect(await titles('#in-transit')).toEqual(['Still coming']);
  await expect(page.locator('[data-shown="treasurerToOrder"]')).toHaveText('3 of 5');
  await count.click();
  await expect(page.locator('#to-order tbody tr')).toHaveCount(5);

  // the sort somebody picked stays while they look around
  await page.locator('#to-order [data-sort="title"]').click();
  await open(page, '/orders/#/home', '.home-head');
  await open(page, '/orders/#/treasurer', '#to-order tbody tr');
  expect((await titles('#to-order'))[0]).toBe('Far off');

  // an Admin's choice of columns and sort wins
  await sql(page, `insert into app_settings (key, value) values ('lists', $1) on conflict (key) do update set value = excluded.value`,
    [{ treasurerToOrder: { columns: ['requested', 'title', 'total'], sort: { key: 'title', dir: 'desc' } } }]);
  await page.reload();
  await open(page, '/orders/#/treasurer', '#to-order tbody tr');
  expect((await titles('#to-order'))[0]).toBe('Way late');
  await expect(page.locator('#to-order [data-col="needed_by"]')).toHaveCount(0);
  await expect(page.locator('#in-transit th[data-col="needed_by"]')).toHaveCount(1);
  expect(problems).toEqual([]);
});
