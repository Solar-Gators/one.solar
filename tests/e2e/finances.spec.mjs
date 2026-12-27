/** Finances → Budget (095): saving keeps the starting field and the total, and never undoes someone else's change. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

const password = 'correct-horse-9';
/** A downloaded workbook → { tab name: rows of plain values }. */
async function sheetsOf(page, file) {
  const bytes = [...(await import('node:fs')).readFileSync(await file.path())];
  return page.evaluate(async (b) => {
    const { loadExcelJS } = await import('/orders/js/excel.js');
    const wb = new (await loadExcelJS()).Workbook();
    await wb.xlsx.load(new Uint8Array(b).buffer);
    const plain = (c) => (c && typeof c === 'object' ? c.result ?? c.text ?? c : c);
    return Object.fromEntries(wb.worksheets.map((w) => [w.name, w.getSheetValues().slice(1).map((r) => r.slice(1).map(plain))]));
  }, bytes);
}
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
  await page.locator('.card-actions [data-move-money], [data-move-money]').first().click();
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
  await open(page, '/finances/#/finances/overview', '.fin-over');
  const stat = (key) => page.locator(`.fin-over [data-stat="${key}"]`);
  await expect(stat('received')).toHaveAttribute('title', /^\$3,000\.00\./);
  await expect(page.locator('.fin-stand')).toContainText('Plus $3,000 in donated parts');
  await expect(stat('cash')).toHaveAttribute('title', /^\$2,150\.00\./);
  await expect(page.locator('.fin-needs')).toContainText('1 purchase without a receipt');
  await page.locator('[data-tab="purchases"]').click();

  // Missing a receipt: what was bought with no file (not the cancelled one). A refund gives the money back.
  await expect(page.locator('.ledger-table')).toContainText('Received');
  await page.evaluate(() => {
    const d = document.querySelector('.list-filter');
    if (d) d.open = true;
  });
  await page.locator('[data-filter="receipt"]').selectOption('missing');
  await expect(page.locator('#ledger-body tr[data-line]')).toHaveCount(1);
  await expect(page.locator('#ledger-panel')).toContainText('$850.00');   // nothing picked: what's shown, added up
  await page.locator('#ledger-body [data-open]').click();
  await shot('finances-purchases');
  await page.locator('#ledger-panel [data-refund]').click();
  await page.fill('#rf-amount', '900');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('dialog[open]')).toContainText('more than the $850.00');
  await page.fill('#rf-amount', '50');
  await page.fill('#rf-note', 'Two cells were damaged');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.locator('[data-tab="overview"]').click();
  await expect(stat('cash')).toHaveAttribute('title', /^\$2,200\.00\./);
  await expect(stat('spent')).toHaveAttribute('title', /^\$800\.00\./);
  await page.locator('[data-tab="purchases"]').click();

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
  await expect(page.locator('.fin-three')).toContainText('Donated parts');
  await shot('finances-funding');

  // The download: cancelled ones on their own sheet, and a total that adds up
  await page.locator('.page-header .head-more > summary').click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#fin-download').click()]);
  const sheets = await sheetsOf(page, file);
  expect(sheets.Purchases[0]).toEqual(expect.arrayContaining(['Vendor', 'Requested by']));
  expect(sheets.Purchases.some((r) => r.includes('Fell through'))).toBe(false);
  expect(sheets.Cancelled.some((r) => r.includes('Fell through'))).toBe(true);
  expect(sheets.Purchases.at(-1).slice(0, 3)).toEqual(['Total', undefined, 800]);

  // The next season: blank, then last year's amounts; last year's page keeps its own
  await q(`update app_settings set value = value || '{"season": "2031-2032"}' where key = 'general'`);
  await open(page, '/finances/', '.fin-tabs');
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
  const total = (name) => page.locator('.list-bar [data-list-count] span', { hasText: name });
  await expect(total('Raised')).toContainText('$1,000.00');
  await expect(total('Donated parts')).toContainText('$3,000.00');
  expect(problems).toEqual([]);
});

test('Overview, money in and out, and Funding: numbers open what is behind them, payments keep their day, a received sponsor is asked about', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia3@ufl.edu', password }, ['member', 'treasurer', 'coordinator']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  const [first, second] = season.split('-');
  await q(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: ['Electrical', 'Motor'], parents: { Motor: 'Electrical' }, amounts: { Electrical: '1000', Motor: '400' } })]);
  await q(`insert into finance_purchases (season, description, amount, category, dept_status, purchased_on) values
    ($1, 'Cells', 300, 'Electrical', 'received', $2), ($1, 'Magnets', 200, 'Motor', 'ordered', $3), ($1, 'Tape', 40, '', 'paid', null), ($1, 'Waiting', 50, 'Motor', 'to_submit', null)`, [season, `${first}-09-10`, `${first}-10-02`]);
  await q(`insert into finance_funds (season, name, kind, expected) values ($1, 'University', 'University allocation', 5000)`, [season]);
  await q(`insert into finance_funds (season, name, kind, expected) values ($1, 'Sponsors', 'Sponsorship', 2000)`, [season]);
  await q(`insert into sponsor_cards (name, stage, season, kind) values ('Ford', 'contacted', $1, 'Sponsorship')`, [season]);

  // "Where it went" → the purchases under it, subcategories too, adding up to the same number
  await open(page, '/finances/#/finances/overview', '.fin-over');
  await expect(page.locator('.fin-over [data-stat="spent"]')).toHaveText('$540');
  await expect(page.locator('.fin-went [data-go-category="Electrical"]')).toContainText('$500');
  await page.locator('.fin-went [data-go-category="Electrical"]').click();
  await expect(page.locator('#ledger-body tr[data-line]')).toHaveCount(2);
  await expect(page.locator('.list-bar [data-list-count]')).toContainText('$500.00');
  await expect(page.locator('#ledger-body .ledger-day')).toHaveCount(2);
  await page.reload();
  await expect(page.locator('#ledger-body')).toBeVisible();   // a reload stays on the tab

  // A payment, on its day; and off again with Undo
  await page.locator('[data-tab="funding"]').click();
  const uni = page.locator('.fund-card', { hasText: 'University' });
  await uni.locator('[data-money-in]').click();
  await page.fill('#mi-amount', '$1,500');
  await page.fill('#mi-on', `${first}-09-20`);
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(uni.locator('.fund-in')).toHaveText('$1,500');
  await uni.locator('[data-take-off]').click();
  await expect(uni.locator('.fund-in')).toHaveText('$0');
  await page.locator('.os-toast-undo').click();
  await expect(uni.locator('.fund-in')).toHaveText('$1,500');

  // Money in and out: by month in this season, both ways
  await page.locator('[data-tab="overview"]').click();
  await page.locator('[data-show="flow"]').click();
  await expect(page.locator('.fin-month')).toHaveCount(12);
  await expect(page.locator(`[data-month="${first}-09"]`)).toHaveAttribute('aria-label', `September ${first}: $1,500 in, $300 out`);
  await expect(page.locator('.fin-key')).toContainText('$40 out has no date');
  await page.locator(`[data-month="${first}-10"]`).click();
  await expect(page.locator('[data-stat="Left at the end"]')).toContainText('$1,000');
  await page.locator('[data-show="budget"]').click();
  await expect(page.locator(`[data-month="${first}-10"]`)).toContainText('50%');
  await page.locator('[data-stat="Spent that month"] button').click();
  await expect(page.locator('#ledger-body tr[data-line]')).toHaveCount(1);
  await expect(page.locator('#ledger-body')).toContainText('October 2');

  // The budget tab: a picked category, with what it did
  await page.locator('[data-tab="budget"]').click();
  await page.locator('[data-pick="Electrical"]').click();
  await expect(page.locator('#budget-panel')).toContainText('$500');
  await page.fill('#budget-note', 'Cells first');
  await page.locator('#budget-note').press('Tab');
  await expect(page.locator('.budget-note-line')).toHaveText('Cells first');

  // Marking a sponsor received asks how much, when and which source; Finances counts it once
  await open(page, '/sponsors/', '.sp-kanban');
  const [{ id }] = await q(`select id from sponsor_cards where name = 'Ford'`);
  await open(page, `/sponsors/#/sponsors/${id}`, '#app h1');
  await page.locator('dd[data-field="stage"]').getByRole('button').click();
  await page.getByText('Received', { exact: true }).last().click();
  await expect(page.locator('dialog[open]')).toContainText('Money in from Ford');
  await page.fill('#sm-amount', '750');
  await expect(page.locator('#sm-fund option:checked')).toContainText('Sponsors');
  await page.fill('#sm-on', `${second}-02-03`);
  await page.locator('dialog[open] [type="submit"]').click();
  await expect.poll(async () => (await q(`select c.stage, c.amount::float a, c.received_on::text d, f.name f from sponsor_cards c left join finance_funds f on f.id = c.fund_id where c.id = $1`, [id]))[0])
    .toEqual({ stage: 'received', a: 750, d: `${second}-02-03`, f: 'Sponsors' });
  await open(page, '/finances/', '.fin-tabs');
  await page.locator('[data-tab="overview"]').click();
  await page.locator('[data-show="flow"]').click();
  await expect(page.locator(`[data-month="${second}-02"]`)).toHaveAttribute('aria-label', `February ${second}: $750 in, $0 out`);
  await expect(page.locator('[data-stat="In"]')).toContainText('$2,250');
  expect(problems).toEqual([]);
});

test('Four tabs with their own addresses: who starts where, old links, Back, quick lists, notes and the old sheets', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia4@ufl.edu', password }, ['member', 'treasurer']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  await q(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: [], parents: {}, amounts: { Aero: '100' } })]);
  await q(`insert into finance_purchases (season, description, amount, category, dept_status) values
    ($1, 'Foam', 160, 'Aero', 'received'), ($1, 'Tape', 5, 'Aero', 'to_submit'), ($1, 'Cloth', 30, 'Aero', 'ordered')`, [season]);
  await q(`insert into finance_funds (season, name, kind, expected, expected_on) values ($1, 'ECE', 'Department', 500, '2020-01-01')`, [season]);
  await q(`with s as (insert into finance_sheets (name, position, columns) values ('Reimbursements', -1, $1) returning id), r as (insert into finance_rows (sheet_id, position, data)
    select id, 1, '{"who": "Sam", "owed": "$12.50", "gone": "was here"}'::jsonb from s union all select id, 2, '{"who": "Ana", "owed": "ask her"}'::jsonb from s returning id, position)
    insert into attachments (finance_row_id, url, label) select id, 'https://example.com/r', 'Gas receipt' from r where position = 1`,
    [JSON.stringify([{ key: 'who', label: 'Who', type: 'text' }, { key: 'owed', label: 'Owed', type: 'money' }, { key: 'bal', label: 'Balance', type: 'running', of: 'owed' }])]);
  const tab = (name) => page.locator('.fin-tabs').getByRole('link', { name });
  const current = page.locator('.fin-tabs [aria-current="page"]');
  const rows = page.locator('#ledger-body tr[data-line]');

  // Someone who edits starts on Purchases; the tabs say in words what needs a look
  await open(page, '/finances/', '.fin-tabs');
  await expect(page.locator('.fin-tabs a')).toHaveCount(4);
  await expect(current).toHaveText('Purchases 1 to submit');
  await expect(tab('Budget 1 over')).toHaveAttribute('href', '#/finances/budget');
  await expect(tab('Funding 1 late')).toBeVisible();
  await expect(page).toHaveURL(/#\/finances\/purchases$/);

  // Quick lists: one click, and everything else off
  await page.fill('#ledger-q', 'nothing like it');
  await expect(rows).toHaveCount(0);
  const quick = page.getByRole('group', { name: 'Quick lists' });
  await quick.getByRole('button', { name: 'No receipt 2' }).click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#ledger-q')).toHaveValue('');
  await quick.getByRole('button', { name: 'To submit 1' }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#ledger-step')).toHaveValue('to_submit');
  await expect(quick.getByRole('button', { name: 'To submit 1' })).toHaveAttribute('aria-pressed', 'true');
  await quick.getByRole('button', { name: 'All 3' }).click();
  await expect(rows).toHaveCount(3);

  // The browser's Back goes to the tab before; from the purchases behind a number it also takes their filters off
  await tab('Overview').click();
  await page.locator('[data-stat="spent"]').click();
  await expect(rows).toHaveCount(2);
  await page.goBack();
  await expect(page.locator('.fin-over')).toBeVisible();
  await expect(current).toHaveText('Overview');
  await tab('Purchases').click();
  await expect(rows).toHaveCount(3);

  // Notes are on the Overview, and what's typed is still there after looking at another view
  await tab('Overview').click();
  await page.locator('.fin-notes [contenteditable="true"]').fill('Ask ECE');
  await page.locator('[data-show="budget"]').click();
  await expect(page.locator('.fin-notes')).toHaveCount(0);
  await page.locator('[data-show="glance"]').click();
  await expect(page.locator('.fin-notes')).toContainText('Ask ECE');
  await expect.poll(async () => (await q(`select notes from finance_seasons where season = $1`, [season]))[0]?.notes).toContain('Ask ECE');

  // The old custom sheets: one download, everything in it, and only while something is saved in them
  const dots = page.locator('.page-header .head-more > summary');
  await dots.click();
  await expect(page.getByText('Custom sheets', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Import from spreadsheet')).toHaveCount(0);
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download old custom sheets (.xlsx)' }).click();
  const old = await sheetsOf(page, await file);
  expect(old['Reimbursements']).toEqual([['Who', 'Owed', 'Balance', 'Deleted column 1'], ['Sam', 12.5, 12.5, 'was here'], ['Ana', 'ask her', 12.5, '']]);
  expect(old['Attached files'][1].slice(0, 4)).toEqual(['Reimbursements', 2, 'Gas receipt', 'Open']);
  expect((await q(`select count(*)::int n from finance_rows`))[0].n).toBe(2);
  await q(`delete from finance_rows`);
  await page.reload();
  await dots.click();
  await expect(page.locator('#fin-download')).toBeVisible();
  await expect(page.locator('#fin-old-sheets')).toHaveCount(0);

  // Addresses and remembered tabs from before land where their content went
  for (const [old, now, seen] of [['cash', 'overview', '.fin-months'], ['notes', 'overview', '.fin-notes'], ['sheets', 'purchases', '#ledger-body'], ['nonsense', 'purchases', '#ledger-body']]) {
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`/help/`);
    await open(page, `/finances/#/finances/${old}`, seen);
    await expect(page).toHaveURL(new RegExp(`#/finances/${now}$`));
  }
  await page.evaluate(() => sessionStorage.setItem('onesolar.finances.tab', 'cash'));
  await page.goto('/help/');
  await open(page, '/finances/', '.fin-months');

  // Someone who only looks starts on what's left
  await q(`delete from profile_roles where role = 'treasurer'`);
  await q(`insert into profile_roles (user_id, role) select id, 'coordinator' from profiles`);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto('/help/');
  await open(page, '/finances/', '.budget-ledger');
  await expect(current).toHaveText('Budget 1 over');
  await expect(tab('Purchases')).toHaveText('Purchases');
  expect(problems).toEqual([]);
});

test('A member is told only by how much a request goes over; the Treasurer sees the amounts (125)', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Mia Member', email: 'mia-budget@ufl.edu', password }, ['member']);
  const q = (sql, params) => page.evaluate(([s, p]) => window.fakeSql(s, p), [sql, params]);
  const [{ season }] = await q(`select value ->> 'season' as season from app_settings where key = 'general'`);
  await q(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'subsystem', block: false, order: [], parents: {}, amounts: { Battery: '500' } })]);
  await q(`insert into finance_purchases (season, description, amount, category, dept_status) values ($1, 'Van deposit', 450, 'Battery', 'received')`, [season]);
  await q(`insert into requests (request_number, title, status, season, requester, created_by, subsystem)
    select 'SG27-951', 'Hotel', 'Draft', $1, 'Mia Member', id, 'Battery' from profiles where email = 'mia-budget@ufl.edu'`, [season]);
  await q(`insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) select id, 1, 'Room', 'Hotel', 1, 100 from requests where request_number = 'SG27-951'`);
  await page.reload();   // the page read the budgets at sign-in
  await open(page, '/orders/#/requests/SG27-951/edit', '#budget-heads');
  const note = page.locator('#budget-heads');
  await expect(note).toHaveText('This would put Battery $50.00 over budget. You can still submit it; the approver sees the same warning.');
  await expect(page.locator('body')).not.toContainText(/Van deposit|\$450|\$500/);
  await page.locator('[data-ifield="unit_price"]').first().fill('20');   // fits: nothing about the budget
  await expect(note).toBeHidden();
  await page.locator('[data-ifield="unit_price"]').first().fill('90');
  await expect(note).toContainText('$40.00 over budget');
  // asked directly, the database refuses too
  await q(`update schema_migrations set applied_at = now() - interval '2 hours' where name like '%true_budget.sql'`);
  const direct = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const rows = async (t) => (await supabase.from(t).select('*')).data;
    return JSON.stringify([await rows('app_settings'), await rows('settings_history'), await rows('season_budgets'), await rows('budget_moves'), (await supabase.rpc('budget_use')).error?.message]);
  });
  expect(direct).toContain('Only people who can see Finances see the budgets.');
  expect(direct).not.toMatch(/"500"|"450/);

  // an approver without Finances: the same sentence on Home and on the request
  await q(`insert into roles (key, label, sort) values ('approver', 'Approver', 80)`);
  await q(`insert into role_permissions (role, permission) values ('approver', 'request.review')`);
  await q(`insert into profile_roles (user_id, role) select id, 'approver' from profiles where email = 'mia-budget@ufl.edu'`);
  await q(`insert into requests (request_number, title, status, season, requester, subsystem) values ('SG27-952', 'Cells', 'Submitted', $1, 'Someone Else', 'Battery')`, [season]);
  await q(`insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) select id, 1, 'Cell', 'Shop', 1, 190 from requests where request_number = 'SG27-952'`);
  await page.reload();
  await open(page, '/orders/#/requests/SG27-952', '.budget-note');
  await expect(page.locator('.budget-note')).toHaveText('This would put Battery $140.00 over budget.');
  await expect(page.locator('body')).not.toContainText(/\$450|\$500/);
  await open(page, '/orders/#/home', 'text=$140.00 over');
  await expect(page.locator('body')).not.toContainText(/\$450|\$500|Budget after/);

  // the same person once they see Finances
  await q(`insert into profile_roles (user_id, role) select id, 'treasurer' from profiles where email = 'mia-budget@ufl.edu'`);
  await page.reload();
  await open(page, '/orders/#/requests/SG27-952', '.budget-note');
  await expect(page.locator('.budget-note')).toContainText('$500.00');
  expect(problems).toEqual([]);
});
