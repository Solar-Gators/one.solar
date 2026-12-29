/** Bringing in an old order sheet: an import that fails changes nothing, and what the sheet lacks is said before importing. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

const HEAD = ['Requester', 'Date', 'Subteam', 'Item Name', 'Quantity', 'Vendor Website', 'Gross Cost', 'From China'];
async function pick(page, head, rows, name = 'Orders.xlsx') {
  const bytes = await page.evaluate(async (all) => {
    const { loadExcelJS } = await import('/orders/js/excel.js');
    const wb = new (await loadExcelJS()).Workbook();
    const ws = wb.addWorksheet('Orders');
    for (const r of all) ws.addRow(r);
    return [...new Uint8Array(await wb.xlsx.writeBuffer())];
  }, [head, ...rows]);
  await page.setInputFiles('#file', { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes) });
}
async function choose(page, head, rows, count, name) {
  await pick(page, head, rows, name);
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

test('a price, a total or a status that can\'t be told is asked about or said; totals rows are left out', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password: 'correct horse battery' }, ['member', 'treasurer']);
  await open(page, '/orders/#/settings/import', '#file');
  const row = (name) => page.locator('.preview-table tr', { hasText: name });
  const HEADS = ['Requested by', 'Date', 'Subteam', 'Item', 'Qty', 'Price', 'Shipping', 'Order total', 'Status'];
  await choose(page, HEADS, [
    ['Sam', '2026-09-08', 'Battery', 'Cells', 10, 100, '', 100, 'To order'],
    ['Dana', '2026-09-09', 'Battery', 'Tube', 2, '', 8, 108, 'Ask Lee'],
    ['Lee', '2026-09-10', 'Battery', 'Wire', 10, 10, '', 107, 'Haven\'t ordered'],
    ['', '', '', 'Subtotal', '', '', '', 315, ''], ['Grand Total:', '', '', '', '', '', '', 315, '']], 3);
  await expect(row('Cells')).toContainText('$100.00');
  await expect(row('Subtotal')).toHaveCount(0);
  await expect(row('Tube')).toContainText('Unknown');
  await expect(row('Tube')).toContainText('Sheet: Ask Lee');
  await expect(page.locator('[data-import-unknown]')).toContainText('“Ask Lee”');
  await expect(page.locator('#do-import')).toBeDisabled();
  await expect(row('Tube')).toContainText('Not known yet');
  await expect(page.locator('[data-import-ask=differs]')).toContainText('row 4');
  await page.locator('[data-import-ask=differs] input[value=total]').check();
  await expect(row('Wire')).toContainText('$107.00');
  await expect(page.locator('#do-import')).toBeDisabled();
  await page.locator('[data-import-ask=shipping] input[value=in]').check();
  await expect(page.locator('[data-import-ask=shipping] input[value=in]')).toBeFocused();
  await expect(row('Tube')).toContainText('$108.00');
  // another file asks again; a plain price has to be chosen, in the Archive too
  await choose(page, ['Requested by', 'Date', 'Subteam', 'Item', 'Qty', 'Price'], [['Sam', '2026-09-08', 'Battery', 'Cells', 10, 100]], 1, 'Prices.xlsx');
  await page.check('[name=mode][value=archive]');
  await page.fill('#season', '2024-2025');
  await expect(page.locator('#do-import')).toBeDisabled();
  await page.locator('[data-import-ask=price] input[value=all]').check();
  await expect(page.locator('#do-import')).toBeEnabled();
  await page.check('[name=mode][value=requests]');
  await expect(row('Cells')).toContainText('$100.00');
  await press(page);
  await expect.poll(() => sql(page, `select i.quantity::int q, i.unit_price::float p, r.status from requests r join request_items i on i.request_id = r.id`)).toEqual([{ q: 10, p: 10, status: 'Submitted' }]);
  expect(problems).toEqual([]);
});

test('an undated order chosen again with its date is probably the same: unticked', async ({ page }) => {
  test.setTimeout(240000);
  await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password: 'correct horse battery' }, ['member', 'treasurer']);
  await open(page, '/orders/#/settings/import', '#file');
  const head = ['Requested by', 'Date', 'Subteam', 'Item', 'Qty', 'Unit price'];
  await choose(page, head, [['Sam', '', 'Battery', 'Fuse', 4, 2.5], ['Sam', '', 'Battery', 'Tube', 1, 9]], 1);
  await press(page);
  await expect.poll(async () => (await orders(page)).length).toBe(1);
  await page.waitForURL(/#\/requests/);
  await open(page, '/orders/#/settings/import', '#file');
  await choose(page, head, [['Sam', '2026-09-08', 'Battery', 'Fuse', 4, 2.5], ['Sam', '2026-09-09', 'Battery', 'Tube', 1, 9], ['Sam', '2026-09-10', 'Battery', 'Fuse', 4, 2.5]], 1, 'Orders with dates.xlsx');
  const row = (day) => page.locator('.preview-table tr', { hasText: day });
  for (const day of ['Sep 8', 'Sep 9']) {
    await expect(row(day)).toContainText('Maybe the same as');
    await expect(row(day).locator('[data-pick]')).not.toBeChecked();
  }
  await expect(row('Sep 10').locator('[data-pick]')).toBeChecked();   // one more like it is a new order
});

test('a file still being read when the page is drawn again shows up all the same; of two files, the last one chosen counts', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password: 'correct horse battery' }, ['member', 'treasurer']);
  await open(page, '/orders/#/settings/import', '#file');
  // Reading a file waits until the test lets it go, as a big one does.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    window.letGo = {};
    File.prototype.arrayBuffer = async function () { await new Promise((ok) => { window.letGo[this.name] = ok; }); return read.call(this); };
  });
  const held = (name) => page.waitForFunction((n) => window.letGo[n], name);
  const head = ['Requested by', 'Date', 'Subteam', 'Item', 'Qty', 'Unit price'];

  await pick(page, head, [['Sam', '2026-09-08', 'Battery', 'Fuse', 4, 2.5]], 'Big.xlsx');
  await held('Big.xlsx');
  // to another page and back
  await page.evaluate(() => { location.hash = '#/requests'; });
  await expect(page.locator('#file')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/settings/import'; });
  await expect(page.locator('#setup')).toContainText('Reading');
  await page.evaluate(() => window.letGo['Big.xlsx']());
  await expect(page.locator('[data-loaded]')).toContainText('Big.xlsx');
  await page.check('[name=mode][value=requests]');
  await expect(page.locator('#do-import')).toContainText('Import 1 request');

  // the first of two takes longer
  await pick(page, head, [['Sam', '2026-09-08', 'Battery', 'Slow one', 4, 2.5]], 'First.xlsx');
  await held('First.xlsx');
  await pick(page, head, [['Sam', '2026-09-08', 'Battery', 'Quick one', 4, 2.5]], 'Second.xlsx');
  await held('Second.xlsx');
  await page.evaluate(() => window.letGo['Second.xlsx']());
  await page.check('[name=mode][value=requests]');
  await expect(page.locator('.preview-table')).toContainText('Quick one');
  await page.evaluate(() => window.letGo['First.xlsx']());
  await page.waitForTimeout(1500);
  await expect(page.locator('.preview-table')).toContainText('Quick one');
  await expect(page.locator('.preview-table')).not.toContainText('Slow one');
  expect(problems).toEqual([]);
});
