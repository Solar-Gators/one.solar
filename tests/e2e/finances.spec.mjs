/** Finances → Budget (095): saving keeps the starting field and the total, and never undoes someone else's change. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

const password = 'correct-horse-9';
const budgets = (page) => page.evaluate(async () => {
  const r = await window.fakeSql(`select value -> 'budgets' b from app_settings where key = 'workflow'`);
  return (r.rows || r)[0].b;
});

test('Budget tab: two amounts in a row, someone else\'s change, and Move money', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password }, ['member', 'treasurer']);
  await page.evaluate(() => window.fakeSql(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: [], parents: { Motor: 'Electrical' }, amounts: { Electrical: '3000', Motor: '1000', Operations: '1500' } })]));
  await open(page, '/finances/', '[data-tab="budget"]');
  await page.locator('[data-tab="budget"]').click();
  const amount = (name) => page.locator(`[data-budget="${name}"]`);
  await expect(amount('Motor')).toBeVisible();

  // Two typed quickly: both kept
  await page.evaluate(() => {
    for (const [name, v] of [['Motor', '1100'], ['Operations', '1600']]) {
      const i = document.querySelector(`[data-budget="${name}"]`);
      i.value = v;
      i.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await expect.poll(async () => (await budgets(page)).amounts).toEqual({ Electrical: '3000', Motor: '1100.00', Operations: '1600.00' });
  expect((await budgets(page)).defaultFrom).toBe('subsystem');
  await expect(amount('Operations')).toHaveValue(/1,?600/);

  // Someone else changes Electrical while this page is open: theirs stays, this page shows it and says so
  await page.evaluate(() => window.fakeSql(`update app_settings set value = jsonb_set(value, '{budgets,amounts,Electrical}', '"3500"') where key = 'workflow'`));
  await amount('Operations').fill('1');
  await amount('Operations').press('Enter');
  await expect(page.getByText('The budgets were changed while this page was open')).toBeVisible();
  await expect(amount('Electrical')).toHaveValue(/3,?500/);
  expect((await budgets(page)).amounts).toEqual({ Electrical: '3500', Motor: '1100.00', Operations: '1600.00' });
  await amount('Operations').fill('1500');   // and again: saved now
  await amount('Operations').press('Enter');
  await expect.poll(async () => (await budgets(page)).amounts.Operations).toBe('1500.00');

  // Move money across the tree: the total stays $5,000
  await expect(page.locator('.budget-ledger tfoot')).toContainText('$5,000.00');
  await page.locator('[data-move-money]').click();
  await page.selectOption('#mm-from', 'Motor');
  await page.fill('#mm-to', 'Operations');
  await page.fill('#mm-amount', '300');
  await page.locator('dialog[open] [type="submit"], dialog[open] .btn-primary').first().click();
  await expect.poll(async () => (await budgets(page)).amounts).toEqual({ Electrical: '3200.00', Motor: '800.00', Operations: '1800.00' });
  await expect(page.locator('.budget-ledger tfoot')).toContainText('$5,000.00');
  // (the refused save is a 4xx, which the browser logs by itself)
  expect(problems.filter((p) => !/status of 4\d\d/.test(p))).toEqual([]);
});

test('097: a new season starts without amounts, copies last year\'s, and last year still shows its own; cash, donated parts, refunds, receipts', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia2@ufl.edu', password }, ['member', 'treasurer', 'coordinator']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const shot = (name) => (process.env.PM_SHOTS ? page.screenshot({ path: `test-results/pm-shots/${name}.png`, fullPage: true }) : null);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  await q(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: ['Electrical', 'Aero'], parents: {}, amounts: { Electrical: '1000', Aero: '500' } })]);
  await q(`insert into finance_purchases (season, description, amount, category, dept_status) values ($1, 'Cell order', 850, 'Electrical', 'received'), ($1, 'Fell through', 400, 'Aero', 'cancelled')`, [season]);
  await q(`insert into finance_funds (season, name, kind, expected, received) values ($1, 'University', 'University allocation', 5000, 2000)`, [season]);
  await q(`insert into sponsor_cards (name, stage, season, kind, amount) values ('Molicel', 'received', $1, 'In-kind (parts or services)', 3000), ('Ford', 'received', $1, 'Sponsorship', 1000)`, [season]);

  // Money and donated parts are kept apart: 2,000 + 1,000 in, 850 spent
  await open(page, '/finances/', '.fin-tiles');
  const tile = (name) => page.locator('.fin-tile', { has: page.locator('.fin-tile-label', { hasText: name }) });
  await expect(tile('Funds received')).toContainText('$3,000.00');
  await expect(tile('Funds received')).toContainText('$3,000.00 in donated parts');
  await expect(tile('Cash on hand').locator('strong')).toHaveText('$2,150.00');

  // Missing a receipt: what was bought with no file (not the cancelled one). A refund gives the money back.
  await expect(page.locator('.ledger-table')).toContainText('Received');
  await page.evaluate(() => {
    const d = document.querySelector('.list-filter');
    if (d) d.open = true;
  });
  await page.locator('[data-filter="receipt"]').selectOption('missing');
  await expect(page.locator('#ledger-body tr')).toHaveCount(1);
  await shot('finances-purchases');
  await page.locator('#ledger-panel [data-refund]').click();
  await page.fill('#rf-amount', '900');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('dialog[open]')).toContainText('more than the $850.00');
  await page.fill('#rf-amount', '50');
  await page.fill('#rf-note', 'Two cells were damaged');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(tile('Cash on hand').locator('strong')).toHaveText('$2,200.00');
  await expect(tile('Spent').locator('strong')).toHaveText('$800.00');

  // A request's category is its budget line: changing it here moves it (it did nothing before)
  await q(`insert into requests (request_number, title, status, season, requester, data) values ('SG27-991', 'Tape', 'Approved', $1, 'x', '{"budget_line": "Aero"}')`, [season]);
  await page.reload();
  await expect(page.locator('.ledger-table')).toBeVisible();
  await page.evaluate(() => {
    const d = document.querySelector('.list-filter');
    if (d) d.open = true;
  });
  await page.locator('[data-filter="receipt"]').selectOption('');
  const cat = page.locator('#ledger-body tr', { hasText: 'SG27-991' }).locator('[data-f="category"]');
  await cat.fill('Electrical');
  await cat.press('Tab');
  await expect.poll(async () => (await q(`select data ->> 'budget_line' b from requests where request_number = 'SG27-991'`))[0].b).toBe('Electrical');

  // 80% used: marked before it's over
  await page.locator('[data-tab="budget"]').click();
  await expect(page.locator('[data-row="Electrical"] .budget-pct')).toHaveClass(/is-near/);
  await page.locator('[data-tab="funding"]').click();
  await expect(page.locator('.funds-table tfoot')).toContainText('Donated parts');
  await shot('finances-funding');

  // The download: cancelled ones on their own sheet, and a total that adds up
  await page.locator('.page-header .head-more > summary').click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#fin-download').click()]);
  const bytes = [...(await import('node:fs')).readFileSync(await file.path())];
  const sheets = await page.evaluate(async (b) => {
    const { loadExcelJS } = await import('/orders/js/excel.js');
    const wb = new (await loadExcelJS()).Workbook();
    await wb.xlsx.load(new Uint8Array(b).buffer);
    return Object.fromEntries(wb.worksheets.map((w) => [w.name, w.getSheetValues().slice(1).map((r) => r.slice(1).map((c) => (c && typeof c === 'object' && 'result' in c ? c.result : c)))]));
  }, bytes);
  expect(sheets.Purchases[0]).toEqual(expect.arrayContaining(['Vendor', 'Requested by']));
  expect(sheets.Purchases.some((r) => r.includes('Fell through'))).toBe(false);
  expect(sheets.Cancelled.some((r) => r.includes('Fell through'))).toBe(true);
  expect(sheets.Purchases.at(-1).slice(0, 3)).toEqual(['Total', undefined, 800]);

  // The next season: blank, then last year's amounts; last year's page keeps its own
  await q(`update app_settings set value = value || '{"season": "2031-2032"}' where key = 'general'`);
  await open(page, '/finances/', '.fin-tiles');
  await page.selectOption('#fin-season', '2031-2032').catch(() => {});
  await page.locator('[data-tab="budget"]').click();
  await expect(page.locator('[data-copy-last]')).toContainText(`Copy ${season}'s amounts`);
  await shot('finances-new-season');
  await page.locator('[data-copy-last]').click();
  await expect(page.locator('[data-budget="Electrical"]')).toHaveValue(/1,?000/);
  await page.locator('[data-budget="Electrical"]').fill('1200');
  await page.locator('[data-budget="Electrical"]').press('Enter');
  await expect.poll(async () => (await budgets(page)).amounts.Electrical).toBe('1200.00');
  await page.selectOption('#fin-season', season);
  await expect(page.getByText(`${season}'s budgets, as they were when that season ended.`)).toBeVisible();
  await expect(page.locator('[data-row="Electrical"]')).toContainText('$1,000.00');
  await expect(page.locator('[data-budget]')).toHaveCount(0);

  // Sponsors counts the same
  await q(`update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [season]);
  await open(page, '/sponsors/', '.sp-kanban');
  const stat = (name) => page.locator('.list-bar [data-list-count] span', { hasText: name });
  await expect(stat('Raised')).toContainText('$1,000.00');
  await expect(stat('Donated parts')).toContainText('$3,000.00');
  expect(problems).toEqual([]);
});
