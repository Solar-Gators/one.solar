/** Finances: typing straight on while the last change saves, adding a purchase (and to which season), and changing several at once. */
import { test, expect } from '@playwright/test';
import { pause, watch, open, signUp, undoStays } from './helpers.mjs';

const password = 'correct-horse-9';
const q = (page, text) => page.evaluate(async (t) => {
  const r = await window.fakeSql(t);
  return r.rows || r;
}, text);
const treasurer = (page) => signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password }, ['member', 'treasurer']);
const add = async (page, what, cost, more = {}) => {
  await page.click('.os-create-btn');
  await page.fill('#ap-what', what);
  await page.fill('#ap-cost', cost);
  for (const [id, v] of Object.entries(more)) await (id === 'ap-season' || id === 'ap-org' ? page.selectOption(`#${id}`, v) : page.fill(`#${id}`, v));
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
};
const marked = (page) => page.evaluate(() => document.querySelector('#fin-tab').setAttribute('data-old', ''));   // gone once the page has redrawn

test('A category typed right after a cost is saved whole, and the page still catches up', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  await open(page, '/finances/', '.fin-tabs');
  await add(page, 'Zip ties', '1');
  const panel = page.locator('#ledger-panel');
  await expect(page.locator('#ledger-body tr[data-purchase]')).toHaveCount(1);
  if (await panel.isHidden()) await page.locator('#ledger-body [data-open]').click();
  await panel.locator('[data-f="amount"]').click();
  await page.keyboard.press('Control+a');
  await marked(page);
  await page.keyboard.type('12.5');
  await panel.locator('[data-f="category"]').click();
  await page.keyboard.type('Suspension and steering', { delay: 90 });
  await expect(panel.locator('[data-f="category"]')).toBeFocused();
  await expect(panel.locator('[data-f="category"]')).toHaveValue('Suspension and steering');
  // on to the date: the cost and category are saved, and typing a date isn't cut off either
  await panel.locator('[data-f="purchased_on"]').focus();
  await page.keyboard.type('1105202', { delay: 90 });
  await pause(page, 1500);   // somebody who types slowly: the year isn't whole yet, so nothing is saved
  expect((await q(page, `select count(*)::int n from finance_purchases where purchased_on < '2000-01-01'`))[0].n).toBe(0);
  await page.keyboard.type('6');
  await expect(panel.locator('[data-f="purchased_on"]')).toHaveValue('2026-11-05');
  await panel.locator('[data-f="notes"]').focus();
  await expect.poll(() => q(page, `select description, amount::float a, category, purchased_on::text d from finance_purchases`))
    .toEqual([{ description: 'Zip ties', a: 12.5, category: 'Suspension and steering', d: '2026-11-05' }]);
  await panel.locator('[data-panel-close]').click();
  await expect(page.locator('[data-old]')).toHaveCount(0);
  await expect(page.locator('#ledger-body')).toContainText('$12.50');
  await expect(page.locator('#ledger-body .fp-cat')).toHaveText('Suspension and steering');
  await page.locator('#ledger-body [data-open]').click();

  // a cost that isn't a number, typed while the page was waiting to redraw: the message stays
  await marked(page);
  await panel.locator('[data-f="category"]').fill('Aero');
  await panel.locator('[data-f="amount"]').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('twelve', { delay: 90 });
  await page.keyboard.press('Tab');
  await expect(page.locator('#fin-errors')).toContainText('"twelve" isn\'t a number');
  await expect(page.locator('[data-old]')).toHaveCount(0);
  await expect(page.locator('#fin-errors')).toContainText('"twelve" isn\'t a number');
  expect(problems).toEqual([]);
});

test('A purchase can say who sold it and which subsystem it was for (137)', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  await page.evaluate(() => window.fakeSql(`with d as (insert into org_divisions (name) values ('Zed') returning id) insert into org_subsystems (division_id, name) select id, 'Zed Pack' from d`));
  await open(page, '/finances/', '.fin-tabs');
  await add(page, 'Pit pass', '20');
  const saved = () => q(page, `select vendor, (select name from org_divisions where id = division_id) d, (select name from org_subsystems where id = subsystem_id) s from finance_purchases`);
  const panel = page.locator('#ledger-panel');
  await expect(page.locator('#ledger-body tr[data-purchase]')).toHaveCount(1);
  if (await panel.isHidden()) await page.locator('#ledger-body [data-open]').click();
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
  await open(page, '/finances/#/finances/edit-budgets', '[data-budget="Aero"]');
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

test('"Add a purchase" pressed twice makes one, and nothing is saved until it is filled in', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  await open(page, '/finances/', '.fin-tabs');
  const count = async () => (await q(page, 'select count(*)::int n from finance_purchases'))[0].n;
  await page.evaluate(() => { const b = document.querySelector('.os-create-btn'); b.click(); b.click(); });
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(await count()).toBe(0);
  await page.locator('.os-create-btn').focus();   // all of it from the keyboard
  await page.keyboard.press('Enter');
  await expect(page.locator('#ap-what')).toBeFocused();
  await page.keyboard.type('Zip ties');
  await page.keyboard.press('Tab');
  await page.keyboard.type('$1,012.50');
  await page.keyboard.press('Enter');
  await expect.poll(() => q(page, 'select description d, amount::float a, dept_status s from finance_purchases')).toEqual([{ d: 'Zip ties', a: 1012.5, s: 'to_submit' }]);
  expect(problems).toEqual([]);
});

test('"Already paid" goes straight to Paid and counts as spent, never as something still to come', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  await q(page, `update app_settings set value = value || '{"budgets": {"field": "budget_line", "amounts": {"Travel": "1000"}, "parents": {}}}' where key = 'workflow'`);
  await open(page, '/finances/#/finances/purchases', '.fin-tabs');
  await add(page, 'Quote by phone', '40', { 'ap-cat': 'Travel' });
  await expect(page.locator('#ledger-body tr[data-purchase]')).toHaveCount(1);
  await page.click('.os-create-btn');
  await page.fill('#ap-what', 'Trailer rental');
  await page.fill('#ap-cost', '260');
  await page.fill('#ap-cat', 'Travel');
  await page.getByRole('checkbox', { name: 'Already paid' }).check();
  await page.locator('dialog[open] [type="submit"]').click();
  await expect(page.getByText('It\'s paid, so it\'s under Done.')).toBeVisible();
  await expect.poll(() => q(page, 'select description d, dept_status s from finance_purchases order by amount')).toEqual([{ d: 'Quote by phone', s: 'to_submit' }, { d: 'Trailer rental', s: 'paid' }]);
  await expect(page.locator('.fin-tabs [data-tab="purchases"] .fin-tab-n')).toHaveCount(0);   // what is to do is in the Queue, and the link says how much
  await expect(page.getByRole('link', { name: '1 to do in the Queue' })).toHaveAttribute('href', '#/treasurer');
  await open(page, '/finances/#/finances/budget/Travel', '.fin-cat');
  // of the $1,000: $260 is gone, $40 is still to come, $700 is left
  const box = page.locator('#fin-tab');
  for (const sum of ['$260', '$40', '$700']) await expect(box).toContainText(sum);
  expect(problems).toEqual([]);
});

test('Looking at last season: it says so, nothing there is asked for, and nothing can be changed or added', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  const last = (await q(page, `select value ->> 'season' s from app_settings where key = 'general'`))[0].s;
  const now = last.split('-').map((y) => Number(y) + 1).join('-');
  await page.evaluate((s) => window.fakeSql(`insert into finance_purchases (season, description, amount, category, dept_status, purchased_on) values ($1, 'Old cells', 90, 'Battery', 'ordered', '2020-01-02'), ($1, 'Old tape', 5, 'Battery', 'to_submit', null)`, [s]), last);
  await page.evaluate((s) => window.fakeSql(`insert into finance_funds (season, name, expected, expected_on) values ($1, 'Old promise', 500, '2020-01-01')`, [s]), last);
  await page.evaluate((s) => window.fakeSql(`update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [s]), now);
  await open(page, '/finances/', '.fin-tabs');
  await expect(page.locator('.season-band')).toHaveCount(0);
  await page.click('[data-season-menu]');
  await page.click(`[data-season="${last}"]`);
  await expect(page.locator('.season-band')).toContainText(`You're looking at ${last}, which has ended.`);
  await expect(page.locator('#ledger-body tr[data-line]')).toHaveCount(2);
  await expect(page.locator('.fin-tab-n')).toHaveCount(0);
  await expect(page.locator('#ledger-body :is([data-next], [data-add-receipt], [data-tick], .is-late)')).toHaveCount(0);
  await expect(page.locator('.os-create-btn', { hasText: 'Add a purchase' })).toHaveCount(0);
  await page.locator('#ledger-body [data-open]').first().click();
  await expect(page.locator('#ledger-panel .season-band')).toContainText(last);
  await expect(page.locator('#ledger-panel :is(input, select, textarea, [data-delete], [data-refund], [data-drop])')).toHaveCount(0);
  await page.locator('[data-tab="funding"]').click();
  await expect(page.locator('.fin-flow [data-stat="Never came in"] strong')).toHaveText('$500');
  await expect(page.locator('.fin-late, #fin-notes')).toHaveCount(0);
  await page.click('[data-this-season]');
  await expect(page.locator('.season-band')).toHaveCount(0);
  await expect(page.locator('[data-tab="funding"]')).toHaveAttribute('aria-current', 'page');   // the same tab
  await expect(page.locator('.os-create-btn', { hasText: 'Add a purchase' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('A group\'s box ticks only the lines shown under it; Shift ticks a range; nothing changes by ticking', async ({ page }) => {
  const problems = await watch(page);
  await treasurer(page);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await q(page, `insert into finance_purchases (season, description, amount, category, dept_status, purchased_on) values
    ${[['Brake pads', 84, 'Brakes', 'sent'], ['Cable ties', 12.5, 'Electrical', 'sent'], ['Epoxy', 61.2, 'Brakes', 'sent'], ['Bolts', 5, 'Brakes', 'to_submit'], ['Old foam', 7, 'Aero', 'received'], ['Old tape', 8, 'Aero', 'received']]
    .map(([d, a, c, s]) => `(${season}, '${d}', ${a}, '${c}', '${s}', current_date - ${s === 'sent' ? 0 : 40})`).join(', ')}`);   // three this month, the others in an earlier one
  const saved = () => q(page, `select description, amount::float a, dept_status, category, updated_at::text u from finance_purchases order by 1`);
  const before = await saved();
  await open(page, '/finances/', '.fin-tabs');
  const group = (i) => page.locator('.fp-group').nth(i).locator('[data-tick-group]');
  const tick = (name) => page.locator('#ledger-body tr[data-line]', { hasText: name }).locator('[data-tick]');
  const bar = page.locator('.fin-several');
  await expect(page.locator('#ledger-body input:checked')).toHaveCount(0);

  await group(0).check();
  await expect(bar).toContainText('3 picked');
  await expect(tick('Bolts')).not.toBeChecked();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/12-group-laptop.png` });
  await tick('Epoxy').uncheck();
  expect(await group(0).evaluate((b) => [b.checked, b.indeterminate])).toEqual([false, true]);
  await group(0).check();   // the rest too
  await expect(bar).toContainText('3 picked');
  await group(1).check();   // another month with them
  await expect(bar).toContainText('6 picked');
  await group(1).uncheck();
  await group(0).uncheck();
  await expect(bar).toHaveCount(0);

  // Shift: everything from the last one to this one, in the order shown
  const all = page.locator('#ledger-body [data-tick]');
  await all.nth(0).click();
  await all.nth(2).click({ modifiers: ['Shift'] });
  await expect(page.locator('#ledger-body [data-tick]:checked')).toHaveCount(3);
  await expect(bar).toContainText('3 picked');
  await all.nth(1).click({ modifiers: ['Shift'] });   // unticks from there
  await expect(page.locator('#ledger-body [data-tick]:checked')).toHaveCount(1);
  await page.click('[data-several="clear"]');

  // searching: only what's found
  await page.fill('#ledger-q', 'Cable');
  await expect(all).toHaveCount(1);
  await group(0).check();
  await expect(bar).toContainText('1 picked');
  await page.click('[data-several="clear"]');
  await page.fill('#ledger-q', '');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(800);
  await group(0).check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/12-group-phone.png` });
  expect(await saved()).toEqual(before);
  expect(problems).toEqual([]);
});

test('Several purchases at once: the next step, the category and who for, left out ones named, and Undo', async ({ page }) => {
  const problems = await watch(page);
  await undoStays(page);
  await treasurer(page);
  await page.evaluate(() => window.fakeSql(`with d as (insert into org_divisions (name) values ('Zed') returning id) insert into org_subsystems (division_id, name) select id, 'Zed Pack' from d`));
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await q(page, `insert into finance_purchases (season, description, amount, category, dept_status) values (${season}, 'Cells', 30, 'Battery', 'to_submit'), (${season}, 'Wire', 20, 'Motor', 'to_submit'), (${season}, 'Foam', 10, 'Aero', 'dept_approved')`);
  await q(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-871', 'Hubs', 'Approved', ${season}, 'Someone Else')`);
  await q(page, `insert into finance_purchases (season, request_id, dept_status) select season, id, 'dept_approved' from requests where request_number = 'SG27-871'`);
  await open(page, '/finances/', '.fin-tabs');
  const body = page.locator('#ledger-body');
  const row = (name) => body.locator('tr[data-line]', { hasText: name });
  const bar = page.locator('.fin-several');
  const steps = () => q(page, `select description d, dept_status s, category c, subsystem_id is not null o from finance_purchases where request_id is null order by 1`);
  const before = await steps();

  // all of them to the next step: in the Queue
  await open(page, '/orders/#/treasurer', '#to-order .head-more > summary');
  await page.click('#to-order .head-more > summary');
  await page.getByRole('button', { name: 'Mark both sent' }).click();
  await expect.poll(async () => (await steps()).map((x) => x.s)).toEqual(['sent', 'dept_approved', 'sent']);
  await page.locator('.os-toast', { hasText: '2 purchases: Request sent.' }).locator('.os-toast-undo').click();
  await expect.poll(steps).toEqual(before);
  await open(page, '/finances/', '.fin-tabs');

  // ticking keeps the panel shut; a request's Ordered is done on the request, so it's left out, by name
  await row('Foam').locator('[data-tick]').check();
  await row('SG27-871').locator('[data-tick]').check();
  await expect(page.locator('#ledger-panel')).toBeHidden();
  await expect(bar).toContainText('2 picked');
  await expect(bar).toContainText('SG27-871 is ordered on the request itself, so it is left out.');
  await bar.locator('[data-several="step"]').click();
  await expect(page.locator('.os-toast').last()).toContainText('Left out: SG27-871');
  await expect.poll(async () => (await steps())[1].s).toBe('ordered');
  expect((await q(page, `select status from requests where request_number = 'SG27-871'`))[0].status).toBe('Approved');
  await expect(bar).toHaveCount(0);

  await row('Cells').locator('[data-tick]').focus();
  await page.keyboard.press('Space');
  await expect(row('Cells').locator('[data-tick]')).toBeFocused();
  await row('Wire').locator('[data-tick]').check();
  await bar.locator('[data-several="org"]').click();
  await page.selectOption('#sv-org', { label: 'Zed Pack' });
  await page.locator('dialog[open] [type="submit"]').click();
  await expect.poll(async () => (await steps()).map((x) => x.o)).toEqual([true, false, true]);
  await expect(bar).toHaveCount(0);
  await row('Cells').locator('[data-tick]').check();
  await row('Wire').locator('[data-tick]').check();
  await bar.locator('[data-several="category"]').click();
  await page.fill('#sv-cat', 'Electrical');
  await page.locator('dialog[open] [type="submit"]').click();
  await expect.poll(async () => (await steps()).map((x) => x.c)).toEqual(['Electrical', 'Aero', 'Electrical']);
  await page.locator('.os-toast', { hasText: '2 purchases moved to Electrical.' }).locator('.os-toast-undo').click();
  await expect.poll(async () => (await steps()).map((x) => x.c)).toEqual(['Battery', 'Aero', 'Motor']);
  expect(problems).toEqual([]);
});
