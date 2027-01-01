/**
 * The Queue is the one list the Treasurer works from: one order from approved to arrived without leaving it, purchases added in Finances, who is owed
 * money, and who may not see or do some of that. The rules are in tests/treasurerQueue.test.mjs. Fake backend, made-up people.
 */
import { test, expect } from '@playwright/test';
import { open, signUp, sql, watch } from './helpers.mjs';

const password = ['queue', 'fake', 'only', '5308'].join('-');
const SEASON = `(select value ->> 'season' from app_settings where key = 'general')`;
const add = (page, n, title, status, step = '', more = {}) => sql(page, `with r as (insert into requests (request_number, title, status, season, requester, already_paid, paid_by_name, paid_on, paid_by) values ($1, $2, $3, ${SEASON}, 'Mel Member', $4, $5, case when $4 then os_today() end, case when $4 then (select id from profiles limit 1) end) returning id, season),
  i as (insert into request_items (request_id, position, item_name, quantity, unit_price, vendor) select id, 0, $2, 1, 10, 'McMaster-Carr' from r)
  insert into finance_purchases (season, request_id, dept_status) select season, id, $6 from r where $6 <> ''`, [`SG27-${n}`, title, status, !!more.paid, more.paid || '', step]);
const own = (page, what, step) => sql(page, `insert into finance_purchases (season, description, vendor, amount, dept_status, purchased_on) values (${SEASON}, $1, 'Home Depot', 5, $2, os_today())`, [what, step]);
const allow = async (page, role, perms) => {
  await sql(page, `delete from role_permissions where role = $1 and permission in ('finances.view', 'finances.edit', 'request.order', 'request.review')`, [role]);
  await sql(page, `insert into role_permissions (role, permission) select $1, unnest($2::text[])`, [role, perms]);
};
const team = async (page, role = 'treasurer') => {
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-queue@ufl.edu', password }, ['member', role]);
  // from a season that ended: written down while it was going on
  const [{ s: now }] = await sql(page, `select ${SEASON} s`);
  const season = (s) => sql(page, `update app_settings set value = value || jsonb_build_object('season', $1::text) where key = 'general'`, [s]);
  await season('2020-2021');
  await add(page, 905, 'Old gas', 'Received', '', { paid: 'Pat Payer' });
  await own(page, 'Old glue', 'to_submit');
  await season(now);
  await add(page, 901, 'New bolts', 'Approved');
  await add(page, 902, 'Sent cable', 'Approved', 'sent');
  await add(page, 903, 'Horn', 'Approved', 'dept_approved');
  await add(page, 904, 'Gas', 'Received', '', { paid: 'Pat Payer' });
  await own(page, 'Glue run', 'to_submit');
};
const row = (page, name) => page.locator('#to-order .oj-row, #in-transit .oj-row, #owed .oj-row').filter({ hasText: name });
const quick = (page) => page.locator('.oj-quick button');
const number = (page) => page.locator('#count-queue');

test('one order from approved to arrived: seven clicks, all on one page', async ({ page }) => {
  const problems = await watch(page);
  await team(page);
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  await page.evaluate(() => { window.clicks = 0; addEventListener('click', (e) => { if (e.isTrusted && e.detail) window.clicks += 1; }, true); });
  await expect(number(page)).toHaveText('3');   // the bolts, the glue and the horn; not what is with the department, nor who is owed
  await page.getByRole('button', { name: 'Mark sent: New bolts' }).click();
  await expect(number(page)).toHaveText('2');
  await page.getByRole('button', { name: 'Mark approved: New bolts' }).click();
  await expect(number(page)).toHaveText('3');
  await page.getByRole('link', { name: 'Open to order SG27-901' }).click();
  const peek = page.locator('aside.peek');
  await peek.locator('[name="department_order_number"]').fill('6046');
  await peek.locator('#order-form [type="submit"]').click();
  await expect.poll(async () => (await sql(page, `select status s from requests where request_number = 'SG27-901'`))[0].s).toBe('Ordered');
  await peek.locator('[data-peek-close]').click();
  await expect(row(page, 'New bolts')).toContainText('6046');
  await expect(number(page)).toHaveText('2');
  await row(page, 'New bolts').getByRole('button', { name: 'Mark SG27-901 as received' }).click();
  const came = page.locator('dialog[open]');
  await came.getByLabel('Add New bolts to').selectOption({ label: "Don't keep track of this" });   // (a part Inventory knows needs no answer here)
  await came.locator('[type="submit"]').click();
  await expect.poll(async () => (await sql(page, `select status s from requests where request_number = 'SG27-901'`))[0].s).toBe('Received');
  await expect(row(page, 'New bolts')).toHaveCount(0);
  await expect(page).toHaveURL(/orders\/#\/treasurer$/);
  expect(await page.evaluate(() => window.clicks)).toBe(7);   // undefined: the page was left
  expect(problems).toEqual([]);
});

test('197: what the department has had too long is amber, with a reminder to copy; nothing is said without a day', async ({ page }) => {
  await team(page);
  await sql(page, `update finance_purchases set sent_on = os_today() - 3 where dept_status = 'sent'`);
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  await expect(row(page, 'Sent cable')).toContainText('3 days');
  await expect(row(page, 'Sent cable').locator('.is-late')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Copy a reminder' })).toHaveCount(0);
  await sql(page, `update finance_purchases set sent_on = os_today() - 12 where dept_status = 'sent'`);
  await page.reload();
  await expect(row(page, 'Sent cable').locator('.is-late')).toContainText('12 days');
  await expect(page.getByRole('button', { name: 'Copy a reminder' })).toHaveAttribute('data-copy', /more than 7 days[\s\S]*- SG27-902, McMaster-Carr, \$10\.00, sent/);
  await sql(page, `update finance_purchases set sent_on = null where dept_status = 'sent'`);
  await page.reload();
  await expect(row(page, 'Sent cable')).toBeVisible();
  await expect(row(page, 'Sent cable').locator('.oj-since')).toHaveCount(0);
});

test('purchases added in Finances go their whole way here, Undo takes a step back, the quick buttons leave one list, and people are paid back', async ({ page }) => {
  const problems = await watch(page);
  await team(page);
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  await expect(quick(page)).toHaveText(['Ready to order 1', 'To submit 2', 'With the department 1', 'Owed to people 2']);
  await expect(page.locator('main')).not.toContainText('Old glue');   // a purchase of a season that ended is a record
  await quick(page).filter({ hasText: 'To submit' }).click();
  await expect(page.locator('main .oj-head h2')).toHaveText([/To submit/]);
  await expect(quick(page).filter({ hasText: 'To submit' })).toHaveAttribute('aria-pressed', 'true');
  await quick(page).filter({ hasText: 'To submit' }).click();
  await expect(page.locator('main .oj-head')).toHaveCount(5);   // with "On the way", which is empty

  // on a phone the row of buttons scrolls, the page doesn't
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize(size);

  const step = async () => (await sql(page, `select dept_status s from finance_purchases where description = 'Glue run'`))[0].s;
  for (const [says, is] of [['Mark sent', 'sent'], ['Mark approved', 'dept_approved'], ['Mark ordered', 'ordered']]) {
    await page.getByRole('button', { name: `${says}: Glue run` }).click();
    await expect.poll(step).toBe(is);
  }
  await expect(page.locator('#in-transit .oj-row')).toContainText('Glue run');
  await page.getByRole('button', { name: 'Mark received: Glue run' }).click();
  await expect(row(page, 'Glue run')).toHaveCount(0);
  await page.locator('.os-toast', { hasText: 'Glue run: Received.' }).locator('.os-toast-undo').click();
  await expect(row(page, 'Glue run')).toBeVisible();

  await expect(page.locator('#owed h2')).toContainText('1 from an earlier season');
  await page.getByRole('button', { name: 'Mark handed in: Old gas' }).click();   // 197
  await expect(row(page, 'Old gas')).toContainText('handed in');
  await page.getByRole('button', { name: 'Mark paid back: Old gas' }).click();
  await expect(page.locator('#owed .oj-row')).toHaveCount(1);
  expect((await sql(page, `select paid_back_amount::float a from requests where request_number = 'SG27-905'`))[0].a).toBe(10);

  // a purchase opens in Finances, in its panel
  await row(page, 'Glue run').getByRole('link', { name: 'Glue run' }).click();
  await expect(page.locator('#ledger-panel [data-f="description"]')).toHaveValue('Glue run');
  // links from before, and to who is owed
  await page.goto('/orders/#/treasurer?show=delivery');
  await expect(page.locator('#awaiting')).toBeInViewport();
  await page.goto('/orders/#/treasurer?show=owed');
  await expect(page.locator('#owed .oj-head')).toBeInViewport();
  await expect(page).toHaveURL(/orders\/#\/treasurer$/);
  expect(problems).toEqual([]);
});

test('the steps as they are set up: one of the Treasurer\'s own before "Ordered", and one that is hidden', async ({ page }) => {
  await team(page);
  const std = [['to_submit', 'To submit'], ['sent', 'Request sent'], ['dept_approved', 'Dept approved'], ['dean', 'Dean signed'], ['ordered', 'Ordered'], ['received', 'Received'], ['paid', 'Paid'], ['cancelled', 'Cancelled']];
  await sql(page, `insert into app_settings (key, value) values ('ledger', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify({ steps: std.map(([key, label]) => ({ key, label, hidden: key === 'dept_approved', ...(key === 'dean' ? { counts: 'pipeline' } : {}) })) })]);
  await page.reload();
  await open(page, '/orders/#/treasurer', '#to-order .oj-row');
  await expect(quick(page)).toHaveText(['To submit 2', 'With the department 2', 'Owed to people 2']);
  await expect(number(page)).toHaveText('2');
  await page.getByRole('button', { name: 'Mark "Dean signed": Horn' }).click();
  await expect(page.locator('.os-next')).toContainText('Horn');
  await expect(page.locator('.os-next .step-chip')).toHaveText('Dean signed');
  await expect(number(page)).toHaveText('3');
});

test('who may not: orders without Finances, orders and only looks at Finances, approves and only looks, approves and changes Finances', async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await watch(page);
  await team(page);
  const as = async (perms) => {
    await allow(page, 'treasurer', perms);
    await page.goto('/orders/#/home');
    await page.reload();
    await open(page, '/orders/#/treasurer', '#to-order .oj-row');
    return { quick: await quick(page).allInnerTexts(), steps: await page.locator('[data-step]').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')).sort()), number: await number(page).evaluate((n) => (n.hidden ? 0 : Number(n.textContent))) };
  };
  const clean = (x) => ({ ...x, quick: x.quick.map((t) => t.replace(/\s+/g, ' ').trim()) });

  // orders, no Finances: everything approved is to order, with the step where the team shows it in Orders (049), as before; no amount owed, no purchase from Finances, no button for a step
  expect(clean(await as(['request.order']))).toEqual({ quick: ['Ready to order 3'], steps: [], number: 3 });
  await expect(page.locator('#owed')).toBeEmpty();
  for (const word of ['Pat Payer', 'Glue run', 'Owed to people', 'Mark sent', 'Mark approved']) await expect(page.locator('main')).not.toContainText(word);
  await expect(page.locator('.oj-note')).toHaveCount(0);
  await expect(page.locator('.os-next')).toContainText('Open to order');

  // orders, looks at Finances: the steps of requests as before; sees who is owed but can't mark it
  expect(clean(await as(['request.order', 'finances.view']))).toEqual({ quick: ['Ready to order 1', 'To submit 1', 'With the department 1', 'Owed to people 2'], steps: ['Mark approved: Sent cable', 'Mark sent: New bolts'], number: 2 });
  await expect(page.locator('#owed .oj-act')).toHaveText(['Open', 'Open']);

  // approves, only looks at Finances: nothing to press
  expect(clean(await as(['request.review', 'finances.view']))).toEqual({ quick: ['Ready to order 1', 'To submit 1', 'With the department 1', 'Owed to people 2'], steps: [], number: 0 });
  for (const gone of ['#batch-open', '[data-all-next]', '.os-next', 'button.oj-note']) await expect(page.locator(gone)).toHaveCount(0);

  // approves and changes Finances: what Finances lets them change, and no order form
  expect((await as(['request.review', 'finances.edit'])).steps).toEqual(['Mark approved: Sent cable', 'Mark handed in: Gas', 'Mark handed in: Old gas', 'Mark sent: Glue run', 'Mark sent: New bolts']);
  await expect(page.locator('#batch-open, .os-next')).toHaveCount(0);

  // changes Finances and can't open the Queue: who is owed from before is still said there, no link that leads nowhere, and the next step is in the panel
  await allow(page, 'treasurer', ['finances.edit']);
  await open(page, '/finances/', '.fin-tabs');
  await page.reload();
  await open(page, '/finances/#/finances/purchases', '#ledger-body [data-line]');
  await expect(page.locator('.fin-to-do')).toHaveCount(0);
  await expect(page.locator('.fp-earlier')).toContainText('1 from 2020-2021 is still owed');
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-filter="status"]').selectOption('@owed');
  await expect(page.locator('#ledger-body [data-line]')).toHaveText([/Gas/]);
  await expect(page.locator('.list-chip')).toContainText('Step: Owed to people (1)');
  await page.locator('[data-unfilter="status"]').click();
  await page.locator('#ledger-body [data-line]', { hasText: 'New bolts' }).locator('[data-open]').click();
  await expect(page.locator('#ledger-panel').getByRole('button', { name: /Mark sent/ })).toBeVisible();
  expect(problems).toEqual([]);
});
