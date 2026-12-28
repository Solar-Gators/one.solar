/** Bringing in an old order sheet: an import that fails changes nothing, and what the sheet lacks is said before importing. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

const HEAD = ['Requester', 'Date', 'Subteam', 'Item Name', 'Quantity', 'Vendor Website', 'Gross Cost', 'From China'];
async function choose(page, head, rows, count, name = 'Orders.xlsx') {
  const bytes = await page.evaluate(async (all) => {
    const { loadExcelJS } = await import('/orders/js/excel.js');
    const wb = new (await loadExcelJS()).Workbook();
    const ws = wb.addWorksheet('Orders');
    for (const r of all) ws.addRow(r);
    return [...new Uint8Array(await wb.xlsx.writeBuffer())];
  }, [head, ...rows]);
  await page.setInputFiles('#file', { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes) });
  await page.check('[name=mode][value=requests]');
  await expect(page.locator('#do-import')).toContainText(`Import ${count} request`);
}
const labels = async (page) => (await sql(page, `select value -> 'itemFields' f from app_settings where key = 'form'`))[0]?.f?.map((f) => f.label) || [];
const orders = (page) => sql(page, `select title, requester, (created_at at time zone 'America/New_York')::date::text as day from requests order by title`);
const press = async (page) => { const asked = answer(page); await page.click('#do-import'); await asked; };

test('an import that fails changes nothing; when only the form fails, the orders are in and the rest can be tried again', async ({ page }) => {
  test.setTimeout(240000);
  await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password: 'correct horse battery' }, ['member', 'treasurer']);
  await open(page, '/orders/#/settings/import', '#file');
  const before = await sql(page, `select key, value from app_settings order by key`);

  await choose(page, HEAD, [['Sam', '2026-09-08', 'Rockets', 'Fuse', '1', 'javascript:alert(1)', '30', 'no']], 1);
  await press(page);
  await expect(page.locator('#import-errors .alert')).toBeVisible();
  expect(await orders(page)).toEqual([]);
  expect(await sql(page, `select key, value from app_settings order by key`), 'nobody\'s request form changed').toEqual(before);

  // corrected and tried again on the same page, but the form can't be changed at that moment
  await sql(page, `delete from role_permissions where permission = 'settings.edit' and role in ('member', 'treasurer')`);
  await choose(page, HEAD, [['Sam', '2026-09-08', 'Rockets', 'Fuse', '1', 'https://a.example', '30', 'no']], 1);
  await press(page);
  await expect(page.locator('[data-import-unfinished]')).toContainText('The orders are in, but the request form wasn\'t changed.');
  await expect(page.locator('[data-import-unfinished]')).toContainText('“From China” and “Rockets” still have to be added to it.');
  expect((await orders(page)).map((o) => o.title)).toEqual(['Fuse']);
  await sql(page, `insert into role_permissions (role, permission) values ('treasurer', 'settings.edit')`);
  await page.click('#finish-form');
  await expect(page.locator('[data-import-unfinished]')).toHaveCount(0);
  expect((await labels(page)).filter((l) => l === 'From China')).toHaveLength(1);
  expect((await orders(page)).length).toBe(1);
});

test('what is missing is said before importing: columns, and rows with no date, which get today\'s', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password: 'correct horse battery' }, ['member', 'treasurer']);
  await open(page, '/orders/#/settings/import', '#file');
  await choose(page, ['Date', 'Subteam', 'Item Name'], [['2026-09-08', 'Battery', 'Fuse'], ['2026-09-09', 'Battery', 'Lugs']], 2);
  await expect(page.locator('[data-import-missing]')).toContainText('No price, quantity or requester column was found.');
  await expect(page.locator('[data-import-undated]')).toHaveCount(0);

  await choose(page, ['Requested by', 'Date', 'Subteam', 'Item', 'Qty', 'Unit price', 'Status'], [['Sam', '2026-09-08', 'Battery', 'Fuse', '4', '2.50', ''], ['Dana', '', 'Battery', 'Tube', '2', '10', '']], 2, 'Other names.xlsx');
  await expect(page.locator('[data-import-missing]')).toHaveCount(0);
  await expect(page.locator('[data-import-undated]')).toContainText('Row 3 has no date we can read.');
  await expect(page.locator('.preview-table tr', { hasText: 'Tube' })).toContainText('No date, row 3');
  await expect(page.locator('.preview-table tr', { hasText: 'Fuse' })).toContainText('$10.00');
  // the Archive's preview counts its rows right
  await page.check('[name=mode][value=archive]');
  await expect(page.locator('#preview')).toContainText('2 rows into the Archive');
  await expect(page.locator('#preview')).not.toContainText('first 8 of');
  await page.check('[name=mode][value=requests]');
  await press(page);
  const today = await page.evaluate(async () => (await import('/orders/js/ui.js')).todayISO());
  await expect.poll(() => orders(page)).toEqual([{ title: 'Fuse', requester: 'Sam', day: '2026-09-08' }, { title: 'Tube', requester: 'Dana', day: today }]);
  expect(await labels(page)).not.toContain('Qty');
  expect(problems).toEqual([]);
});
