/**
 * The same list toolbar and "peek" panel in every list (orders/js/listBar.js, orders/js/peek.js), on
 * Orders → Requests and Inventory → Items: one Filter ▾ menu, the filters in use as chips (× takes one off),
 * filters remembered in this browser; a click on a row opens it beside the list, ↓ / ↑ move, Esc closes.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const LEAD = { name: 'Lee Lists', email: 'lee-lists@ufl.edu', password: 'fake-only-lists-pass-1' };

test('Requests: Filter menu, chips, remembered filters, and peek with ↓ / Esc', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, LEAD, ['admin', 'treasurer']);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  for (const [n, t, s] of [['SG27-901', 'Peek cells', 'Changes Requested'], ['SG27-902', 'Peek wire', 'Changes Requested'], ['SG27-903', 'Peek bolts', 'Ordered']]) {
    await sql(page, `insert into requests (request_number, title, status, season, requester) values ($1, $2, $3, ${season}, 'Lee Lists')`, [n, t, s]);
  }
  await open(page, '/orders/#/requests', 'tr[data-href]');
  const bar = page.locator('.list-bar');
  await expect(bar.locator('[data-list-count]')).toContainText('3');

  // View → Status: Changes Requested shows a chip and narrows the list (a status one of the views stands for shows as that view: viewBar.spec.mjs)
  await bar.locator('.view-menu > summary').click();
  await bar.locator('select[data-filter="status"]').selectOption('Changes Requested');
  await expect(bar.locator('.list-chip')).toContainText(/changes requested/i);
  await expect(bar.locator('.view-menu > summary')).toContainText('View: 1 filter');
  await expect(page.locator('#results tr[data-href]')).toHaveCount(2);
  // picking a filter closes the menu; open again, a click elsewhere closes it
  await expect(bar.locator('.view-menu')).not.toHaveAttribute('open', '');
  await bar.locator('.view-menu > summary').click();
  await expect(bar.locator('.view-menu')).toHaveAttribute('open', '');
  await page.locator('h1, h2').first().click();
  await expect(bar.locator('.view-menu')).not.toHaveAttribute('open', '');

  // remembered after a reload
  await page.reload();
  await expect(page.locator('.list-bar .list-chip')).toContainText(/changes requested/i);
  await expect(page.locator('#results tr[data-href]')).toHaveCount(2);

  // peek: a click on a row opens it beside the list, without leaving the list
  await page.locator('#results tr[data-href]').first().click();
  const peek = page.locator('aside.peek');
  await expect(peek).toBeVisible();
  await expect(page).toHaveURL(/#\/requests\?status=Changes(\+|%20)Requested$/);
  await expect(peek.locator('.peek-body')).toContainText(/Peek (cells|wire)/);
  const first = await peek.locator('.peek-body').innerText();
  await expect(page.locator('tr.is-peeked')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await expect(peek.locator('.peek-body')).not.toHaveText(first);
  await expect(peek.locator('.peek-body')).toContainText(/Peek (cells|wire)/);
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);

  // × on the chip takes the filter off
  await page.locator('.list-chip button').click();
  await expect(page.locator('.list-chip')).toHaveCount(0);
  await expect(page.locator('#results tr[data-href]')).toHaveCount(3);

  // "Open full page" goes to the request
  await page.locator('#results tr[data-href]').first().click();
  await page.locator('aside.peek [data-peek-full]').click();
  await expect(page).toHaveURL(/#\/requests\/SG27-90\d$/);
  await expect(page.locator('aside.peek')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Inventory items: Filter menu keeps its filters in the address, and a row peeks', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { ...LEAD, name: 'Ivy Lists', email: 'ivy-lists@ufl.edu' }, ['admin']);
  await sql(page, `insert into inventory_items (sku, name, hazardous) values ('PEEK-1', 'Peek resistor', false), ('PEEK-2', 'Peek solvent', true)`);
  await open(page, '/inventory/#/inventory/items', 'tr[data-href]');
  await page.locator('.view-menu > summary').click();
  await page.locator('select[data-filter="show"]').selectOption('hazard');
  await expect(page).toHaveURL(/state=hazard/);
  await expect(page.locator('.list-chip')).toContainText('Hazardous');
  await expect(page.locator('[data-list] tr[data-href]')).toHaveCount(1);
  await page.locator('[data-list] tr[data-href]').first().click();
  await expect(page.locator('aside.peek .peek-body')).toContainText('Peek solvent');
  await expect(page).toHaveURL(/#\/inventory\/items\?state=hazard$/);
  await page.locator('aside.peek [data-peek-close]').click();
  await expect(page.locator('aside.peek')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('The same list toolbar on Finances purchases, Sponsors and Events', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Toolbar', email: 'tia-toolbar@ufl.edu', password: 'fake-only-toolbar-pass-1' }, ['admin', 'treasurer']);

  // Finances → Purchases: search, and View ▾ with Category and the sort, in one bar
  await open(page, '/finances/', '.fin-tabs');
  await page.locator('[data-tab="purchases"]').click();
  await expect(page.locator('.list-bar #ledger-q')).toBeVisible();
  await page.locator('.list-bar .view-menu > summary').click();
  await page.locator('#ledger-sort').selectOption('newest');
  await expect(page.locator('.list-bar .view-menu > summary')).toContainText('View: newest first');
  await page.fill('#ledger-q', 'nothing like it');   // searching: how many, and what they add up to
  await expect(page.locator('.list-bar [data-list-count]')).toContainText('$');

  // Sponsors: Whose sits in the Filter menu and shows as a chip
  await open(page, '/sponsors/', '.list-bar');
  const bar = page.locator('.list-bar');
  await bar.locator('.view-menu > summary').click();
  await bar.locator('select[data-filter="who"]').selectOption('mine');
  await expect(bar.locator('.list-chip')).toContainText("I'm leading");
  await bar.locator('.list-chip button').click();
  await expect(bar.locator('.list-chip')).toHaveCount(0);

  // Events → All events: Upcoming / Past / Everything stays in view next to the Filter menu
  await open(page, '/events/#/events/all', '.list-bar');
  await expect(page.locator('.list-bar .pm-seg [data-when="upcoming"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.list-bar [data-list-count]')).toContainText('events');
  expect(problems).toEqual([]);
});

test('Queue: approve a request from the peek panel, and the queue updates when it closes', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { ...LEAD, name: 'Quinn Queue', email: 'quinn-queue@ufl.edu' }, ['admin', 'ce']);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  for (const [n, t] of [['SG27-931', 'Queue peek A'], ['SG27-932', 'Queue peek B']]) {
    await sql(page, `insert into requests (request_number, title, status, season, requester) values ($1, $2, 'Submitted', ${season}, 'Someone Else')`, [n, t]);
  }
  await open(page, '/orders/#/approvals', '#queue [data-next]');
  await expect(page.locator('#queue :is([data-next], .oj-row)')).toHaveCount(2);
  await page.locator('#queue [data-next] .btn').click();
  const peek = page.locator('aside.peek');
  await expect(peek.locator('.peek-body')).toContainText(/Queue peek [AB]/);
  await peek.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.locator('.os-toast').filter({ hasText: 'approved' })).toBeVisible();
  await expect(page).toHaveURL(/#\/approvals$/);
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  await expect(page.locator('#queue :is([data-next], .oj-row)')).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('Queue: a request changed while its panel is open isn\'t approved; what changed is shown, then it can be (119)', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { ...LEAD, name: 'Quinn Queue', email: 'quinn-queue@ufl.edu' }, ['admin', 'ce']);
  await sql(page, `insert into requests (request_number, title, status, season, requester)
    values ('SG27-941', 'Bench parts', 'Submitted', (select value ->> 'season' from app_settings where key = 'general'), 'Someone Else')`);
  const snap = (item, price) => JSON.stringify({ request: { title: 'Bench parts' }, items: [{ item_name: item, quantity: 1, unit_price: price }] });
  const version = async (kind, item, price) => {
    await sql(page, `delete from request_items where request_id = (select id from requests where request_number = 'SG27-941')`);
    await sql(page, `insert into request_items (request_id, position, item_name, quantity, unit_price) select id, 1, $1, 1, $2 from requests where request_number = 'SG27-941'`, [item, price]);
    await sql(page, `insert into request_events (request_id, kind, actor_name, snapshot, created_at) select id, $1, 'Someone Else', $2::jsonb, ${kind === 'submitted' ? 'updated_at' : 'now()'} from requests where request_number = 'SG27-941'`, [kind, snap(item, price)]);
    if (kind !== 'submitted') await sql(page, `update requests set updated_at = now() where request_number = 'SG27-941'`);
  };
  await version('submitted', 'Bolts', 50);
  await open(page, '/orders/#/approvals', '#queue [data-next]');
  await page.locator('#queue [data-next] .btn').click();
  const peek = page.locator('aside.peek');
  await expect(peek.locator('#items-body')).toContainText('$50.00');
  await version('resubmitted', 'Oscilloscope', 5000);
  await peek.locator('#r-comment').fill('Needed for the pack');
  await peek.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(peek.locator('#changed-since')).toContainText('Total: $50.00 → $5,000.00');
  await expect(peek.locator('#items-body')).toContainText('Oscilloscope');
  await expect(peek.locator('#r-comment')).toHaveValue('Needed for the pack');
  await peek.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.locator('.os-toast').filter({ hasText: 'approved' })).toBeVisible();
  await expect(peek.locator('#changed-since')).toHaveCount(0);
  // the refusal itself is a 409 the browser may log; nothing else went wrong
  expect(problems.filter((p) => !/409|OS409/.test(p))).toEqual([]);
});
