/**
 * The Treasurer's lists say when things are needed: words, with the date on hover, the soonest first, and a count that filters.
 * The sort somebody picked still wins.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const PASS = ['nb', 'fake', 'mode', 'only', '5173'].join('-');

test('To order & deliveries: needed-by in words, soonest first, a count that filters, a picked sort stays, the team sets the limit', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-needed@ufl.edu', password: PASS }, ['admin']);
  await page.waitForFunction(() => typeof window.fakeSql === 'function');
  // days from the browser's own today, as the page counts them
  const day = (n) => page.evaluate((x) => { const d = new Date(); d.setDate(d.getDate() + x); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, n);
  for (const [num, title, status, n] of [['SG99-801', 'Far off', 'Approved', 30], ['SG99-802', 'In three', 'Approved', 3], ['SG99-803', 'Way late', 'Approved', -5],
    ['SG99-804', 'Needed today', 'Approved', 0], ['SG99-805', 'No date', 'Approved', null], ['SG99-806', 'Still coming', 'Ordered', -1], ['SG99-807', 'Eight days', 'Ordered', 8]])
    await sql(page, `insert into requests (request_number, title, status, season, requester, needed_by) values ($1, $2, $3, (select value ->> 'season' from app_settings where key = 'general'), 'Mel', $4::date)`, [num, title, status, n === null ? null : await day(n)]);
  await sql(page, `insert into finance_purchases (season, request_id, dept_status) select season, id, 'dept_approved' from requests where status = 'Approved'`);   // ready to order
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  const titles = (box) => page.locator(`${box} .oj-link`).allTextContents();   // the first one is the card above them
  const date = (title) => page.locator('.oj-row, [data-next]', { hasText: title }).locator('.os-date');
  await expect(page.locator('[data-next]')).toContainText('Way late');
  expect(await titles('#to-order')).toEqual(['Needed today', 'In three', 'Far off', 'No date']);
  await expect(date('Way late').first()).toHaveText('5 days late');
  await expect(date('Needed today')).toHaveText('Today');
  await expect(date('In three')).toHaveText('In 3 days');
  await expect(date('Far off')).not.toHaveClass(/is-late|is-soon/);   // just the date
  await expect(date('Still coming')).toHaveText('1 day late');

  const count = page.getByRole('group', { name: 'Quick lists' }).getByRole('button', { name: 'Late or needed soon' });
  await expect(count).toHaveText('Late or needed soon 4');
  await expect(count).toHaveAttribute('title', 'Late or needed within 3 days');
  await count.click();
  await expect(count).toHaveAttribute('aria-pressed', 'true');
  expect(await titles('#to-order')).toEqual(['Needed today', 'In three']);
  expect(await titles('#in-transit')).toEqual(['Still coming']);
  await count.click();
  expect(await titles('#to-order')).toHaveLength(4);

  // the sort somebody picked stays while they look around
  await page.locator('#to-order [data-sort-select]').selectOption('title:asc');
  await open(page, '/orders/#/home', '.home-head');
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  expect((await titles('#to-order'))[0]).toBe('Far off');

  // needed soon: as many days as the team says (limits, 192)
  await sql(page, `insert into app_settings (key, value) values ('limits', '{"needed_soon": 30}') on conflict (key) do update set value = excluded.value`);
  await page.reload();
  await expect(count).toHaveText('Late or needed soon 6');
  await expect(count).toHaveAttribute('title', 'Late or needed within 30 days');
  await expect(date('Far off')).toHaveClass(/is-soon/);
  expect(problems).toEqual([]);
});
