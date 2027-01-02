/** Finances → Budget (095): saving keeps the starting field and the total, and never undoes someone else's change. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, answer, undoStays } from './helpers.mjs';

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
  await page.getByRole('button', { name: 'Edit budgets' }).click();
  await expect(page).toHaveURL(/edit-budgets$/);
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

test('097: a new season starts without amounts, copies last year\'s, and last year still shows its own; cash, donated parts, refunds', async ({ page }) => {
  test.setTimeout(240_000);   // many pages, one after another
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
  await open(page, '/finances/#/finances/overview', '.fin-flow');
  const top = (label) => page.locator(`.fin-flow [data-stat="${label}"]`);
  await expect(top('Still to come')).toContainText(/\$3,000.*\$3,000 is in/s);
  await expect(page.locator('.fin-flow')).toContainText('Also $3,000 in donated parts');
  await expect(top('On hand now').locator('strong')).toHaveText('$2,150');
  await page.locator('[data-tab="purchases"]').click();

  // What was bought (not the cancelled one). A refund gives the money back.
  await page.fill('#ledger-q', 'Cell order');
  await expect(page.locator('#ledger-body tr[data-line]')).toHaveCount(1);
  await expect(page.locator('[data-list-count]')).toContainText('$850.00');   // what's shown, added up
  await expect(page.locator('#ledger-panel')).toBeHidden();                 // nothing picked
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
  await page.locator('[data-tab="funding"]').click();
  await expect(top('On hand now').locator('strong')).toHaveText('$2,200');
  await page.locator('[data-tab="budget"]').click();
  await expect(page.locator('.fin-pie')).toContainText(/Spent\s*\$800/);
  await page.locator('[data-tab="purchases"]').click();
  await page.fill('#ledger-q', '');

  // A request's category is its budget line: changing it here moves it (it did nothing before)
  await q(`insert into requests (request_number, title, status, season, requester, data) values ('SG27-991', 'Tape', 'Approved', $1, 'x', '{"budget_line": "Aero"}')`, [season]);
  await page.reload();
  await page.locator('#ledger-body tr', { hasText: 'SG27-991' }).locator('[data-open]').click();
  const cat = page.locator('#ledger-panel [data-f="category"]');
  await cat.fill('Electrical');
  await cat.press('Tab');
  await expect.poll(async () => (await q(`select data ->> 'budget_line' b from requests where request_number = 'SG27-991'`))[0].b).toBe('Electrical');

  // 80% used: marked before it's over
  await page.locator('[data-tab="budget"]').click();
  await expect(page.locator('[data-item="Electrical"] .fin-pill')).toHaveClass(/is-near/);
  await page.locator('[data-edit-budgets]').click();
  await expect(page.locator('[data-row="Electrical"] .budget-pct')).toHaveClass(/is-near/);
  await page.locator('[data-tab="funding"]').click();
  await page.getByRole('button', { name: 'Edit funding' }).click();
  await expect(page.locator('.fs-table')).toContainText('donated parts');
  await shot('finances-funding');

  // The download: cancelled ones on their own sheet, and a total that adds up
  await page.locator('.page-header .head-more > summary').click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#fin-download').click()]);
  const sheets = await sheetsOf(page, file);
  expect(sheets.Purchases[0]).toEqual(expect.arrayContaining(['Vendor', 'Requested by']));
  expect(sheets.Purchases.some((r) => r.includes('Fell through'))).toBe(false);
  expect(sheets.Cancelled.some((r) => r.includes('Fell through'))).toBe(true);
  expect(sheets.Purchases.at(-1).slice(0, 3)).toEqual(['Total', undefined, 800]);
  // who placed the order: only when something in the download still says so
  expect(sheets.Purchases[0]).not.toContain('M/E');
  await q(`update finance_purchases set dept = 'M' where id = (select id from finance_purchases where season = $1 and dept_status <> 'cancelled' order by id limit 1)`, [season]);
  await open(page, '/finances/', '.fin-tabs');
  await page.locator('.page-header .head-more > summary').click();
  const [again] = await Promise.all([page.waitForEvent('download'), page.locator('#fin-download').click()]);
  const with188 = (await sheetsOf(page, again)).Purchases, at = with188[0].indexOf('M/E');
  expect(at).toBe(3);
  expect(with188.slice(1).filter((r) => r[at] === 'M')).toHaveLength(1);

  // The next season: blank, then last year's amounts; last year's page keeps its own
  await q(`update app_settings set value = value || '{"season": "2031-2032"}' where key = 'general'`);
  await open(page, '/finances/', '.fin-tabs');
  await page.goto('/finances/#/finances/edit-budgets');
  await expect(page.locator('[data-copy-last]')).toContainText(`Copy ${season}'s amounts`);
  await shot('finances-new-season');
  await page.locator('[data-copy-last]').click();
  await expect(page.locator('[data-budget="Electrical"]')).toHaveValue(/1,?000/);
  await page.locator('[data-budget="Electrical"]').fill('1200');
  await page.locator('[data-budget="Electrical"]').press('Enter');
  await expect.poll(async () => (await budgets(page)).amounts.Electrical).toBe('1200.00');
  await page.goto(`/finances/#/finances/${season}/budget`);
  await expect(page.locator('.season-band')).toContainText(`You're looking at ${season}, which has ended.`);
  await expect(page.getByText('The names and amounts are the ones the season ended with.')).toBeVisible();
  await expect(page.locator('[data-item="Electrical"]')).toContainText('$1,000');
  await expect(page.locator('[data-edit-budgets]')).toHaveCount(0);
  await expect(page.locator('[data-budget]')).toHaveCount(0);

  // Sponsors counts the same
  await q(`update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [season]);
  await open(page, '/sponsors/', '.sp-kanban');
  await expect(page.locator('.sp-money li')).toHaveText([/^\s*\$1,000 in\s*$/]);
  await expect(page.locator('.sp-money-gifts')).toContainText('$3,000 in parts');
  expect(problems).toEqual([]);
});

test('A category page, the months, and Funding: numbers open what is behind them, payments keep their day, a received sponsor is asked about', async ({ page }) => {
  test.setTimeout(240_000);   // many pages, one after another
  const problems = await watch(page);
  await undoStays(page);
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

  // A category's page: the purchases under it, subcategories too, adding up to the same number
  await open(page, '/finances/#/finances/budget', '.fin-pie');
  await expect(page.locator('.fin-pie')).toContainText(/Spent\s*\$540.*Approved, not ordered\s*\$50/s);
  await expect(page.locator('[data-item="Electrical"] .fb-spent')).toHaveText('$500');
  await page.locator('[data-item="Electrical"] a').click();
  await expect(page.locator('.fin-cat .fin-big')).toHaveText('$450 left');
  await expect(page.locator('[data-purchases-n]')).toHaveText('3');
  await expect(page.locator('[data-part="Motor"]')).toContainText('$150 left');
  await page.locator('.fp-table [data-open]', { hasText: 'Magnets' }).click();   // on Purchases, already picked
  await expect(page.locator('#ledger-panel [data-f="description"]')).toHaveValue('Magnets');
  await expect(page.locator('[data-back]')).toHaveText('← Back to Electrical');
  await page.reload();
  await expect(page.locator('#ledger-body')).toBeVisible();   // a reload stays on the tab

  // A payment, on its day; and off again with Undo
  await page.locator('[data-tab="funding"]').click();
  await page.locator('[data-sources]').click();
  const uni = page.locator('tbody[data-name="University"]');
  await uni.locator('[data-money-in]').click();
  await page.fill('#mi-amount', '$1,500');
  await page.fill('#mi-on', `${first}-09-20`);
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(uni.locator('.fs-in strong')).toHaveText('$1,500');
  await uni.locator('[data-pays]').click();
  await uni.locator('[data-take-off]').click();
  await expect(uni.locator('.fs-in strong')).toHaveText('$0');
  await page.locator('.os-toast-undo').click();
  await expect(uni.locator('.fs-in strong')).toHaveText('$1,500');

  // Money in and out: by month in this season, both ways
  await page.locator('[data-done]').click();
  await expect(page.locator('.fin-month')).toHaveCount(12);
  await expect(page.locator(`[data-month="${first}-09"]`)).toHaveAttribute('aria-label', `September ${first}: $1,500 in, $300 out`);
  await expect(page.locator('.is-months .fin-key')).toContainText('$40 out has no date');
  await page.locator(`[data-month="${first}-10"]`).click();
  await expect(page.locator('[data-stat="Left at the end"]')).toContainText('$1,000');
  await page.locator('[data-stat="Out"] button').click();
  await expect(page.locator('#ledger-body tr[data-line]')).toHaveCount(1);
  await expect(page.locator('#ledger-body')).toContainText('Magnets');

  // The table of budgets: a picked category, with what it did
  await page.locator('[data-tab="budget"]').click();
  await page.locator('[data-edit-budgets]').click();
  await page.locator('[data-pick="Electrical"]').click();
  await expect(page.locator('#budget-panel')).toContainText('$500');
  await page.fill('#budget-note', 'Cells first');
  await page.locator('#budget-note').press('Tab');
  await expect(page.locator('.budget-note-line')).toHaveText('Cells first');

  // Marking a sponsor received asks how much, when and which source; Finances counts it once
  await open(page, '/sponsors/', '.sp-kanban');
  const [{ id }] = await q(`select id from sponsor_cards where name = 'Ford'`);
  await open(page, `/sponsors/#/sponsors/${id}`, '#app h1');
  await page.locator('.sp-way').getByRole('button', { name: 'Received' }).click();
  await expect(page.locator('dialog[open]')).toContainText('Money in from Ford');
  await page.fill('#sm-amount', '750');
  await expect(page.locator('#sm-fund option:checked')).toContainText('Sponsors');
  await page.fill('#sm-on', `${second}-02-03`);
  await page.locator('dialog[open] [type="submit"]').click();
  await expect.poll(async () => (await q(`select c.stage, c.amount::float a, c.received_on::text d, f.name f from sponsor_cards c left join finance_funds f on f.id = c.fund_id where c.id = $1`, [id]))[0])
    .toEqual({ stage: 'received', a: 750, d: `${second}-02-03`, f: 'Sponsors' });
  await open(page, '/finances/#/finances/funding', '.fin-months');
  await expect(page.locator(`[data-month="${second}-02"]`)).toHaveAttribute('aria-label', `February ${second}: $750 in, $0 out`);
  await expect(page.locator('.fin-flow')).toContainText('$2,250 is in');
  expect(problems).toEqual([]);
});

test('Funding, the picture of the money: every part opens its page, by keyboard too, and a source has a page of its own', async ({ page }) => {
  test.setTimeout(180_000);   // many pages, one after another
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia5@ufl.edu', password }, ['member', 'treasurer']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  const [first] = season.split('-');
  await q(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: ['Electrical', 'Motor'], parents: { Motor: 'Electrical' }, amounts: { Electrical: '1000', Motor: '400' } })]);
  await q(`insert into finance_purchases (season, description, amount, category, dept_status) values ($1, 'Cells', 300, 'Electrical', 'received'), ($1, 'Magnets', 200, 'Motor', 'ordered'), ($1, 'Tape', 40, '', 'paid')`, [season]);
  await q(`with f as (insert into finance_funds (season, name, kind, expected, received) values ($1, 'University', 'University allocation', 5000, 1500), ($1, 'Sponsors', 'Sponsorship', 2000, null) returning id, name)
    insert into finance_payments (fund_id, amount, received_on) select id, 1500, $2 from f where name = 'University'`, [season, `${first}-09-20`]);
  await open(page, '/finances/#/finances/funding/Old%20name', '.flow-art');
  await expect(page.getByText('There\'s no funding source called "Old name"')).toBeVisible();
  const art = page.locator('.flow-art');
  const names = () => art.locator('a').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label')));
  // the whole season first: what's budgeted next to what's expected, and what that leaves
  expect(await names()).toEqual(['University: $1,500.00 in, $3,500.00 still to come', 'Sponsors: $2,000.00 still to come', 'Electrical: $500.00 spent of $1,000.00, $500.00 still to spend', 'No category: $40.00 spent',
    '$5,960.00 left over, once everything expected is in and every budget is spent']);
  await art.locator('[data-left]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#flow-left')).toContainText(/Expected in all\$7,000\.00Budgeted.\$1,000\.00.*Left over\$5,960\.00/s);
  // what's on top says the same as the picture's end
  await expect(page.locator('[data-stat="Left over at the end"]')).toHaveText(/^Left over at the end\s*\$5,960$/);
  await page.locator('[data-plan="0"]').click();
  await expect(page.locator('[data-plan="0"]')).toBeFocused();
  expect(await names()).toEqual(['University: $1,500.00 in, $3,500.00 still to come', 'Sponsors: $2,000.00 still to come', 'Electrical: $500.00 spent of $1,000.00', 'No category: $40.00 spent', '$960.00 left, $6,460.00 once the rest is in']);
  await page.locator('[data-subs]').check();
  expect(await names()).toContain('Motor: $200.00 spent of $400.00');
  await page.keyboard.press('Tab');
  await expect(art.locator('a').first()).toBeFocused();
  // the small card says what isn't beside it, to the keyboard too; Escape closes it
  const card = page.getByRole('tooltip');
  await expect(card).toHaveText(/30% is in\s*No date for the rest\s*71% of the season's money/);
  await expect(art.locator('a').first()).toHaveAttribute('aria-describedby', 'os-point');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await art.locator('a').first().focus();   // (Escape also closed the box about what's left over)
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/finances\/funding\/University$/);
  await expect(page.locator('.fin-source .fin-big')).toHaveText('$1,500 in');
  await expect(page.locator('.fin-source [data-stat="Still to come"] strong')).toHaveText('$3,500');
  await page.locator('[data-money-in]').click();
  await page.fill('#mi-amount', '500');
  await page.fill('#mi-on', `${first}-09-21`);
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('.fin-source .fin-big')).toHaveText('$2,000 in');
  await page.locator('[data-take-off]').first().click();
  await expect(page.locator('.fin-source .fin-big')).toHaveText('$1,500 in');
  await page.locator('[data-edit-fund]').click();      // renamed: still on its page, at its new address
  await page.fill('#fd-name', 'UF');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page).toHaveURL(/#\/finances\/funding\/UF$/);
  await expect(page.locator('.fin-source h2 .fo-called')).toHaveText('UF');
  await page.locator('[data-back]').click();
  await art.locator('[data-go-category="Motor"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.fin-cat h2')).toHaveText('Motor');
  await page.goBack();
  await art.locator('[data-left]').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#flow-left')).toContainText(/Came in\$1,500\.00Spent.\$540\.00Left now\$960\.00/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#flow-left')).toHaveCount(0);
  await expect(art.locator('[data-left]')).toBeFocused();
  await page.locator('[data-subs]').uncheck();
  await page.goto('/help/');
  await open(page, '/finances/#/finances/funding/uf', '.fin-source');   // however it's typed
  expect(problems).toEqual([]);
});

test('Three tabs with their own addresses: who starts where, old links, Back, quick lists, notes and the old sheets', async ({ page }) => {
  test.setTimeout(240_000);   // many pages, one after another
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
  await expect(page.locator('.fin-tabs a')).toContainText(['Funding', 'Budget', 'Purchases']);
  await expect(current).toHaveText('Purchases');
  await expect(tab('Budget 1 over')).toHaveAttribute('href', '#/finances/budget');
  await expect(tab('Funding 1 late')).toBeVisible();
  await expect(page).toHaveURL(/#\/finances\/purchases$/);

  // The three steps are the quick lists: one click, and everything else off
  await page.fill('#ledger-q', 'nothing like it');
  await expect(rows).toHaveCount(0);
  const quick = page.getByRole('group', { name: 'Steps' });
  await quick.getByRole('button', { name: '1 on the way' }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.locator('main')).not.toContainText(/receipt/i);   // the team doesn't track receipts
  await expect(page.locator('#ledger-q')).toHaveValue('');
  await quick.getByRole('button', { name: '1 to submit' }).click();
  await expect(rows).toHaveCount(1);
  await expect(quick.getByRole('button', { name: '1 to submit' })).toHaveAttribute('aria-pressed', 'true');
  await quick.getByRole('button', { name: '1 to submit' }).click();   // again: all of them
  await expect(rows).toHaveCount(3);

  // The browser's Back goes to the tab before; from the purchases behind a number it also takes their filters off
  await tab('Funding').click();
  await page.locator('.fin-key [data-when="none"]').click();
  await expect(rows).toHaveCount(2);
  await page.goBack();
  await expect(page.locator('.fin-flow')).toBeVisible();
  await expect(current).toHaveText('Funding 1 late');
  await tab('Purchases').click();
  await expect(rows).toHaveCount(3);

  // Late money is named without opening anything, and its name opens that source's own page
  await tab('Funding').click();
  await expect(page.locator('.fin-late')).toHaveText(/^\s*EcECE\s*\$500 to come\s*[\d,]+ days late\s*$/);
  await page.locator('.fin-late a').click();
  await expect(page).toHaveURL(/#\/finances\/funding\/ECE$/);
  await expect(page.locator('.fin-source')).toContainText('days late');
  await page.locator('[data-back]').click();

  // Notes are under the months, and what's typed is still there after looking at the table
  await page.locator('.fin-notes [contenteditable="true"]').fill('Ask ECE');
  await page.locator('[data-sources]').click();
  await expect(page.locator('.fin-notes')).toHaveCount(0);
  await page.locator('[data-done]').click();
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
  for (const [old, now, seen] of [['overview', 'funding', '.fin-flow'], ['cash', 'funding', '.fin-months'], ['notes', 'funding', '.fin-notes'], ['budget/aero', 'budget/Aero', '.fin-cat'], ['sources/ECE', 'sources/ECE', 'tbody.is-picked'], ['sheets', 'purchases', '#ledger-body'], ['nonsense', 'purchases', '#ledger-body']]) {
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`/help/`);
    await open(page, `/finances/#/finances/${old}`, seen);
    await expect(page).toHaveURL(new RegExp(`#/finances/${now}$`));
  }
  // a category nobody has: Budget, and it says so
  await page.goto('/help/');
  await open(page, '/finances/#/finances/budget/Old%20name', '.fin-pie');
  await expect(page.getByText('There\'s no budget category called "Old name"')).toBeVisible();
  await expect(page).toHaveURL(/#\/finances\/budget$/);
  // a filtered list saved in this browser before
  await page.evaluate(() => sessionStorage.clear());
  await page.evaluate(() => localStorage.setItem('onesolar:list:finances-purchases', JSON.stringify({ status: 'ordered' })));
  await page.goto('/help/');
  await open(page, '/finances/', '#ledger-body');
  await expect(rows).toHaveCount(1);
  await page.evaluate(() => localStorage.removeItem('onesolar:list:finances-purchases'));
  await page.evaluate(() => sessionStorage.setItem('onesolar.finances.tab', 'cash'));
  await page.goto('/help/');
  await open(page, '/finances/', '.fin-months');

  // Someone who only looks starts on what's left
  await q(`delete from profile_roles where role = 'treasurer'`);
  await q(`insert into profile_roles (user_id, role) select id, 'coordinator' from profiles`);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto('/help/');
  await open(page, '/finances/', '.fin-pie');
  await expect(current).toHaveText('Budget 1 over');
  await expect(tab('Purchases')).toHaveText('Purchases');
  await expect(page.locator('[data-edit-budgets]')).toHaveCount(0);
  await expect(page.locator('.os-create-btn')).toHaveText(/Create/);
  await page.locator('[data-item="Aero"] a').click();
  await expect(page.locator('.fin-cat')).toBeVisible();
  await expect(page.locator('#app :is([data-edit-budget], [data-move-money], [data-next], [data-tick])')).toHaveCount(0);
  const ask = page.getByRole('link', { name: 'New request for Aero' });
  await expect(ask).toHaveAttribute('href', /new\?budget=Aero$/);
  await q(`update app_settings set value = jsonb_set(value, '{requestFields}', (select jsonb_agg(case when f ->> 'key' = 'budget_line' then f || '{"hidden": false}' else f end) from jsonb_array_elements(value -> 'requestFields') f)) where key = 'form'`);   // the form asks for the budget line, as on the real site
  await ask.click();
  await expect(page.locator('[data-rfield="budget_line"]')).toHaveValue('Aero');
  await page.goto('/help/');
  await open(page, '/finances/#/finances/sources', '.fs-table');
  await expect(page.locator('#app :is([data-money-in], [data-edit-fund], [data-delete-fund], [data-add-fund])')).toHaveCount(0);
  await page.goto('/help/');
  await open(page, '/finances/#/finances/edit-budgets', '.fin-pie');   // only for people who set budgets
  // straight to the database: refused too
  await q(`update schema_migrations set applied_at = now() - interval '2 hours'`);
  const refused = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    return (await supabase.rpc('save_purchases', { p_changes: [{ id: crypto.randomUUID(), fields: { dept_status: 'sent' } }] })).error?.message || '';
  });
  expect(refused).toContain('Your role does not allow this action');
  expect(problems.filter((p) => !/status of 4\d\d/.test(p))).toEqual([]);
});

test('A member is told nothing about budgets; the Treasurer sees the amounts (125, 136)', async ({ page }) => {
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
  await open(page, '/orders/#/requests/SG27-951/edit', '[data-ifield="unit_price"]');
  await page.locator('[data-ifield="unit_price"]').first().fill('9999');   // far over, and the page says nothing
  await page.waitForTimeout(800);
  await expect(page.locator('#budget-heads')).toBeHidden();
  await expect(page.locator('body')).not.toContainText(/Van deposit|\$450|\$500|over budget/);
  // asked directly, the database refuses too
  await q(`update schema_migrations set applied_at = now() - interval '2 hours' where name like '%true_budget.sql'`);
  const direct = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const rows = async (t) => (await supabase.from(t).select('*')).data;
    return JSON.stringify([await rows('app_settings'), await rows('settings_history'), await rows('season_budgets'), await rows('budget_moves'), (await supabase.rpc('budget_use')).error?.message, !!(await supabase.rpc('budget_over_if', { p_line: 'Battery', p_total: 9999, p_except: null })).error]);
  });
  expect(direct).toContain('Only people who can see Finances see the budgets.');
  expect(direct).not.toMatch(/"500"|"450/);

  // an approver without Finances: nothing on Home or on the request either
  await q(`insert into roles (key, label, sort) values ('approver', 'Approver', 80)`);
  await q(`insert into role_permissions (role, permission) values ('approver', 'request.review')`);
  await q(`insert into profile_roles (user_id, role) select id, 'approver' from profiles where email = 'mia-budget@ufl.edu'`);
  await q(`insert into requests (request_number, title, status, season, requester, subsystem) values ('SG27-952', 'Cells', 'Submitted', $1, 'Someone Else', 'Battery')`, [season]);
  await q(`insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) select id, 1, 'Cell', 'Shop', 1, 190 from requests where request_number = 'SG27-952'`);
  await page.reload();
  await open(page, '/orders/#/requests/SG27-952', '#r-comment');
  await expect(page.locator('.budget-note, .budget-after')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/\$450|\$500|over budget/);
  await open(page, '/orders/#/home', '.home-approve');
  await expect(page.locator('.home-approve')).toContainText('Cells');
  await expect(page.locator('body')).not.toContainText(/\$450|\$500|Budget|over budget/);

  // the same person once they see Finances
  await q(`insert into profile_roles (user_id, role) select id, 'treasurer' from profiles where email = 'mia-budget@ufl.edu'`);
  await page.reload();
  await open(page, '/orders/#/requests/SG27-952', '.budget-after');
  await expect(page.locator('.budget-after')).toContainText('after this');
  await page.locator('.budget-after .os-bar').hover();
  await expect(page.locator('.os-point')).toContainText('$500 budget');   // where you point, not beside it
  expect(problems).toEqual([]);
});

test('144: an order that was partly refunded and is then cancelled gives the money back once, and says so first', async ({ page }) => {
  await signUp(page, { name: 'Tia Treasurer', email: 'tia3@ufl.edu', password }, ['member', 'treasurer']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  await q(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', defaultFrom: 'subsystem', block: false, order: ['Aero'], parents: {}, amounts: { Aero: '500' } })]);
  await q(`insert into requests (request_number, title, status, season, requester, data) values ('SG27-992', 'Foam', 'Ordered', $1, 'Mel', '{"budget_line": "Aero"}')`, [season]);
  await q(`insert into request_items (request_id, position, item_name, quantity, unit_price, arrived_on) select id, 0, 'Foam sheet', 1, 210, os_today() from requests where request_number = 'SG27-992'`);
  await q(`insert into order_information (request_id, order_date) select id, os_today() from requests where request_number = 'SG27-992'`);
  await open(page, '/finances/#/finances/purchases', '[data-tab="purchases"]');
  await page.locator('#ledger-body tr', { hasText: 'SG27-992' }).locator('[data-open]').click();
  await page.locator('#ledger-panel [data-refund]').click();
  await page.fill('#rf-amount', '50');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect((await q(`select r.request_number n from finance_purchases p join requests r on r.id = p.refund_of`))[0].n).toBe('SG27-992');

  // a second one: the panel and the box know the first, suggest what's left, and don't take more than that
  await page.locator('#ledger-body tr', { hasText: 'Foam' }).filter({ hasNotText: 'Refund:' }).locator('[data-open]').click();
  await expect(page.locator('#ledger-panel')).toContainText('Refunded so far');
  await expect(page.locator('#ledger-panel')).toContainText('$50.00 of $210.00');
  await page.locator('#ledger-panel [data-refund]').click();
  await expect(page.locator('#rf-amount')).toHaveValue('160.00');
  await expect(page.locator('dialog[open]')).toContainText('$50.00 of its $210.00 was refunded already.');
  await page.fill('#rf-amount', '170');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('dialog[open]')).toContainText("That's more than the $160.00 that's left. It cost $210.00, and $50.00 was refunded already.");
  await page.keyboard.press('Escape');
  await answer(page);   // an amount is typed: it asks first
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  await page.goto('/orders/#/requests/SG27-992');
  await page.locator('.cancel-order summary').click();
  await expect(page.locator('#cancel-form')).toContainText('$50.00 of its $210.00 was refunded already, so cancelling takes the other $160.00 off the budget.');
  await expect(page.locator('#cancel-form')).toContainText('Already here: "Foam sheet".');
  await page.fill('#c-reason', 'Sent back');
  await page.locator('#cancel-form [type="submit"]').click();
  await page.locator('dialog[open] .btn-danger').click();
  await expect(page.locator('#restore-request')).toBeVisible();

  await open(page, '/finances/#/finances/purchases', '[data-tab="purchases"]');
  await page.locator('main input[type="search"]').first().fill('SG27-992');
  await page.locator('#ledger-body tr', { hasText: 'Refund: SG27-992' }).locator('[data-open]').click();
  await expect(page.locator('#ledger-panel')).toContainText("SG27-992 doesn't count any more, so this refund isn't taken off on top.");
  await page.locator('[data-tab="budget"]').click();
  await expect(page.locator('[data-item="Aero"]')).toContainText('$500');
  await expect(page.locator('[data-item="Aero"]')).not.toContainText('$550');
});

test('a season that has ended: what counted in it can\'t be deleted or put back, and the page says why', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password }, ['member', 'treasurer']);
  const q = (sql, p = []) => page.evaluate(([s, a]) => window.fakeSql(s, a).then((r) => r.rows || r), [sql, p]);
  const season = (await q(`select value ->> 'season' s from app_settings where key = 'general'`))[0].s;
  await q(`insert into requests (request_number, title, status, season, requester) values ('SG99-001', 'Foam', 'Received', $1, 'x'), ('SG99-002', 'Resin', 'Received', $1, 'x')`, [season]);
  await open(page, '/orders/#/requests/SG99-002', '.oj-name .head-more');
  const more = page.locator('.oj-name .head-more > summary'), gone = page.locator('#purge-request');
  await more.click();
  await gone.click();
  await page.fill('#p-reason', 'Twice');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page).toHaveURL(/#\/treasurer$/);
  await q(`update app_settings set value = value || '{"season": "2031-2032"}' where key = 'general'`);
  await page.reload();
  await open(page, '/orders/#/requests/SG99-001', '.oj-name .head-more');
  await more.click();
  await gone.click();
  await expect(page.locator('.os-toast')).toContainText(`SG99-001 counts in ${season}, which has ended, so it can't be deleted.`);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await open(page, '/inbox/#/deleted', '.table-wrap');
  const row = page.locator('tr', { hasText: 'SG99-002' });
  await expect(row).toContainText(`${season} has ended, so SG99-002 can't come back`);
  await expect(row.getByRole('button')).toHaveCount(0);
  await q(`update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [season]);
  await page.reload();
  await open(page, '/inbox/#/deleted', '[data-restore]');
  await row.getByRole('button', { name: 'Put back' }).click();
  await expect(page.locator('.os-toast, .toast').first()).toContainText('is back.');
  expect(problems).toEqual([]);
});
