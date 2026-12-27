/** Finances → Purchases and Budget: typing straight on while the last change saves, and a double click on "Add a purchase". */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

const password = 'correct-horse-9';
const q = (page, text) => page.evaluate(async (t) => {
  const r = await window.fakeSql(t);
  return r.rows || r;
}, text);
const treasurer = (page) => signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password }, ['member', 'treasurer']);
const marked = (page) => page.evaluate(() => document.querySelector('#fin-tab').setAttribute('data-old', ''));   // gone once the page has redrawn

test('A category typed right after a cost is saved whole, and the page still catches up', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  await open(page, '/finances/', '#ledger-add');
  await page.click('#ledger-add');
  await page.locator('[data-f="description"]:focus').fill('Zip ties');
  await page.selectOption('#ledger-sort', 'cost');   // not split by day, so the Date column shows
  const row = page.locator('#ledger-body tr[data-purchase]');
  await row.locator('[data-f="amount"]').click();
  await marked(page);
  await page.keyboard.type('12.5');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Suspension and steering', { delay: 90 });
  await expect(row.locator('[data-f="category"]')).toBeFocused();
  await expect(row.locator('[data-f="category"]')).toHaveValue('Suspension and steering');
  await page.keyboard.press('Tab');
  // on to the date: the cost and category are saved, and typing a date isn't cut off either
  await page.keyboard.type('11052026', { delay: 90 });
  await expect(row.locator('[data-f="purchased_on"]')).toHaveValue('2026-11-05');
  await page.keyboard.press('Tab');
  await expect.poll(() => q(page, `select description, amount::float a, category, purchased_on::text d from finance_purchases`))
    .toEqual([{ description: 'Zip ties', a: 12.5, category: 'Suspension and steering', d: '2026-11-05' }]);
  await expect(page.locator('[data-old]')).toHaveCount(0);
  await expect(page.locator('[data-list-count]')).toContainText('$12.50');
  await expect(row.locator('[data-f="category"]')).toHaveValue('Suspension and steering');

  // a cost that isn't a number, typed while the page was waiting to redraw: the message stays
  await marked(page);
  await row.locator('[data-f="category"]').fill('Aero');
  await page.keyboard.press('Tab');
  await row.locator('[data-f="amount"]').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('twelve', { delay: 90 });
  await page.keyboard.press('Tab');
  await expect(page.locator('#fin-errors')).toContainText('"twelve" isn\'t a number');
  await expect(page.locator('[data-old]')).toHaveCount(0);
  await expect(page.locator('#fin-errors')).toContainText('"twelve" isn\'t a number');
  expect(problems).toEqual([]);
});

test('A purchase can say who sold it and which subsystem it was for (133)', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  await page.evaluate(() => window.fakeSql(`with d as (insert into org_divisions (name) values ('Zed') returning id) insert into org_subsystems (division_id, name) select id, 'Zed Pack' from d`));
  await open(page, '/finances/', '#ledger-add');
  await page.click('#ledger-add');
  await page.locator('[data-f="description"]:focus').fill('Pit pass');
  await page.keyboard.press('Tab');
  const saved = () => q(page, `select vendor, (select name from org_divisions where id = division_id) d, (select name from org_subsystems where id = subsystem_id) s from finance_purchases`);
  const panel = page.locator('#ledger-panel');
  await panel.locator('[data-f="vendor"]').fill('amazon.com');
  await page.keyboard.press('Tab');
  await panel.locator('[data-f="org"]').selectOption({ label: 'Zed Pack' });
  await expect.poll(saved).toEqual([{ vendor: 'amazon.com', d: 'Zed', s: 'Zed Pack' }]);
  await panel.locator('[data-f="org"]').selectOption({ label: 'All of Zed' });
  await expect.poll(saved).toEqual([{ vendor: 'amazon.com', d: 'Zed', s: null }]);
  await page.reload();
  await page.locator('[data-tab="purchases"]').click();
  await page.fill('#ledger-q', 'amazon zed');
  await expect(page.locator('#ledger-body tr[data-purchase]')).toHaveCount(1);
  await page.locator('#ledger-body [data-open]').click();
  await expect(panel.locator('[data-f="vendor"]')).toHaveValue('amazon.com');
  await expect(panel.locator('[data-f="org"] option:checked')).toHaveText('All of Zed');
  await panel.locator('[data-f="org"]').selectOption('');
  await panel.locator('[data-f="vendor"]').fill('');
  await page.keyboard.press('Tab');
  await expect.poll(saved).toEqual([{ vendor: '', d: null, s: null }]);
  expect(problems).toEqual([]);
});

test('Two budgets typed one after the other are both saved whole', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  await page.evaluate(() => window.fakeSql(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`,
    [JSON.stringify({ field: 'budget_line', order: ['Aero', 'Motor'], parents: {}, amounts: { Aero: '100', Motor: '200' } })]));
  await open(page, '/finances/', '[data-tab="budget"]');
  await page.click('[data-tab="budget"]');
  await page.locator('[data-budget="Aero"]').fill('1500');
  await marked(page);
  await page.locator('[data-budget="Motor"]').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('123456', { delay: 400 });
  await expect(page.locator('[data-budget="Motor"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await q(page, `select value -> 'budgets' -> 'amounts' a from app_settings where key = 'workflow'`))[0].a)
    .toEqual({ Aero: '1500.00', Motor: '123456.00' });
  await expect(page.locator('[data-old]')).toHaveCount(0);
  await expect(page.locator('#fin-tab')).toContainText('$124,956');
  expect(problems).toEqual([]);
});

test('"Add a purchase" pressed twice makes one empty purchase, and another once that one is used', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  await open(page, '/finances/', '#ledger-add');
  const count = async () => (await q(page, 'select count(*)::int n from finance_purchases'))[0].n;
  await page.dblclick('#ledger-add');
  const name = page.locator('[data-f="description"]:focus');
  await expect(name).toBeVisible();
  await page.click('#ledger-add');   // still empty: back to it
  await expect(name).toBeVisible();
  expect(await count()).toBe(1);
  await name.fill('Zip ties');
  await page.click('#ledger-add');
  await expect.poll(count).toBe(2);
  await expect(page.locator('#ledger-body tr[data-purchase]')).toHaveCount(2);
  await expect(name).toHaveValue('');
  expect(problems).toEqual([]);
});
