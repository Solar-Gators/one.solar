/**
 * Inventory (050), clicked through like a person would, on the fake backend. The acceptance scenario:
 *   make an item; receive 100 into Cabinet A; use 20 for a subsystem; move 30 to Cabinet B; receive 50 from an
 *   Orders request (approved and ordered in Orders as usual) → 130; check stock by location, the division →
 *   subsystem report and the history; follow the item's QR label and record a use; count Cabinet B and apply a
 *   controlled difference; a member without Receive / Manage can't change stock, and a Guest can't open it.
 *
 * The accounts exist only in this browser's fake database.
 */
import { test, expect } from '@playwright/test';
import { answer, watch, open, signUp, sql, signOut, undoStays, createFromMenu } from './helpers.mjs';

const TEST_PASS = ['inv', 'fake', 'mode', 'only', '7351'].join('-');
const LEAD = { name: 'Inv Lead', email: 'inv-lead@ufl.edu', password: TEST_PASS };
const MEMBER = { name: 'Inv Member', email: 'inv-member@ufl.edu', password: TEST_PASS };
const GUEST = { name: 'Inv Guest', email: 'inv-guest@ufl.edu', password: TEST_PASS };
const ITEM = 'M3x8 socket head cap screw';

/** The item's stock: { total, byLocation: { CAB-A: n } }, read straight from the database. */
async function stockOf(page) {
  const rows = await sql(page, `select l.code, sum(s.qty)::float8 qty from inventory_stock s join inventory_items i on i.id = s.item_id
    join inventory_locations l on l.id = s.location_id where i.name = $1 and s.qty > 0 group by l.code`, [ITEM]);
  const byLocation = Object.fromEntries(rows.map((r) => [r.code, r.qty]));
  return { total: rows.reduce((s, r) => s + r.qty, 0), byLocation };
}
const dialog = (page) => page.locator('dialog[open]');

test.describe('inventory', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page;
  let problems;
  let itemUrl;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = await watch(page);
    await undoStays(page);
    await signUp(page, LEAD, ['admin', 'ce', 'treasurer']);
  });
  test.afterAll(async () => page?.close());
  test.afterEach(() => {
    const found = problems.splice(0);
    expect(found).toEqual([]);
  });

  test('setup: a CE division with a subsystem, and two cabinets', async () => {
    await open(page, '/inventory/#/inventory/setup/org', '.os-create.is-split');   // its old address: one list for the whole site now
    await expect(page).toHaveURL(/\/admin\/#\/admin\/org$/);
    await page.click('.os-create-btn');   // the page's main button is in the top bar
    await page.locator('.ask-dialog #ask-text').fill('Powertrain');
    await answer(page);
    await expect(page.locator('.orgl-head')).toContainText('Powertrain');
    await page.click('[data-act="add-sub"]');
    await page.locator('.ask-dialog #ask-text').fill('Battery\nMotor controller');
    await answer(page);
    await expect(page.locator('.orgl-subs')).toContainText('Battery');

    await open(page, '/inventory/#/inventory/setup/locations', '.os-create.is-split');
    for (const [code, name] of [['CAB-A', 'Cabinet A'], ['CAB-B', 'Cabinet B']]) {
      await page.click('.os-create-btn');   // the page's main button is in the top bar
      await dialog(page).locator('#l-code').fill(code);
      await dialog(page).locator('#l-name').fill(name);
      await dialog(page).getByRole('button', { name: 'Save' }).click();
      await expect(page.locator('.inv-tree')).toContainText(code);
    }
  });

  test('make an item; receive 100 into Cabinet A; use 20 for Battery; move 30 to Cabinet B', async () => {
    await open(page, '/inventory/#/inventory/items/new/details', '#i-name');
    await page.fill('#i-name', ITEM);
    await page.fill('#i-mpn', '91292A112');
    await page.fill('#i-rp', '40');
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page.locator('h1')).toContainText(ITEM);
    itemUrl = page.url();

    await page.click('[data-act="receive"]');
    await dialog(page).locator('#a-to').selectOption({ label: 'CAB-A · Cabinet A' });
    await dialog(page).locator('#a-qty').fill('100');
    await dialog(page).getByRole('button', { name: 'Add to stock' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: '100 ea available now' }).first()).toBeVisible();

    await page.click('.inv-actions [data-act="use"]');
    await dialog(page).locator('#a-qty').fill('20');
    await dialog(page).locator('#att-division').selectOption({ label: 'Powertrain' });
    await dialog(page).locator('#att-subsystem').selectOption({ label: 'Battery' });
    await dialog(page).getByRole('button', { name: 'Take it out' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: '80 ea available now' }).first()).toBeVisible();

    await page.click('.page-header .head-more > summary');   // two buttons on the page, the rest under ⋯
    await page.click('.page-header [data-act="move"]');
    await dialog(page).locator('#a-to').selectOption({ label: 'CAB-B · Cabinet B' });
    await dialog(page).locator('#a-qty').fill('30');
    await dialog(page).getByRole('button', { name: 'Move it' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: '80 ea available now' }).first()).toBeVisible();

    expect(await stockOf(page)).toEqual({ total: 80, byLocation: { 'CAB-A': 50, 'CAB-B': 30 } });
  });

  test('Orders still approves and orders as before; receiving 50 of it in Inventory makes 130 and marks it Received', async () => {
    await open(page, '/orders/#/new', '#f-title');
    await page.fill('#f-title', 'Screws restock');
    await page.selectOption('#f-subsystem', { index: 1 });
    await page.fill('#f-needed_by', '2030-01-15');
    await page.fill('#f-justification', 'Running low on M3 screws.');
    await page.fill('#f-vendor', 'McMaster-Carr');
    const line = page.locator('tr[data-index="0"]');
    await line.locator('[data-ifield="item_name"]').fill('M3x8 SHCS');
    await line.locator('[data-ifield="product_link"]').fill('https://example.com/screws');
    await line.locator('[data-ifield="quantity"]').fill('50');
    await line.locator('[data-ifield="unit_price"]').fill('0.10');
    await page.getByRole('button', { name: 'Submit Request' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'submitted for approval' }).first()).toBeVisible();
    const number = (page.url().match(/#\/requests\/([^/?]+)/) || [])[1];
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'approved' }).first()).toBeVisible();
    await page.fill('#o-number', 'T-5150');
    await page.getByRole('button', { name: 'Mark as Ordered' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'marked as ordered' }).first()).toBeVisible();
    // The request page now offers receiving it in Inventory.
    await expect(page.locator('#inventory-panel')).toContainText('Receive in Inventory');

    // 143: a number the order had before it moved to a new season opens it too
    await page.evaluate((x) => window.fakeSql(`update requests set former_numbers = '{WAS-7}' where request_number = '${x}'`), number);
    await open(page, '/inventory/#/inventory/receive/WAS-7', '[data-line]');
    await expect(page.locator('h1')).toContainText(number);
    await open(page, `/inventory/#/inventory/receive/${number}`, '[data-line]');
    await page.click('[data-link]');
    await dialog(page).locator('[data-q]').fill('M3x8');
    await dialog(page).locator('[data-items]').selectOption({ index: 0 });
    await dialog(page).getByRole('button', { name: 'Link' }).click();
    await expect(page.locator('[data-line]')).toContainText(ITEM);

    await page.click('[data-receive]');
    await expect(dialog(page).locator('#r-qty')).toHaveValue('50');
    await dialog(page).locator('#r-loc').selectOption({ label: 'CAB-A · Cabinet A' });
    await dialog(page).getByRole('button', { name: 'Receive' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'The request is now Received in Orders' }).first()).toBeVisible();

    expect(await stockOf(page)).toEqual({ total: 130, byLocation: { 'CAB-A': 100, 'CAB-B': 30 } });
    const [req] = await sql(page, 'select status from requests where request_number = $1', [number]);
    expect(req.status).toBe('Received');
    await open(page, `/orders/#/requests/${number}`, '#inventory-panel .card');
    await expect(page.locator('#inventory-panel')).toContainText('50 of 50');
    await expect(page.locator('.timeline')).toContainText('Received in Inventory');
  });

  test('stock by location, the division → subsystem report, and the history', async () => {
    await page.goto(itemUrl);
    await expect(page.locator('.inv-big')).toContainText('130 left');
    const where = page.locator('section', { hasText: 'Where it is' });
    await expect(where.locator('tr', { hasText: 'CAB-A' })).toContainText('100 ea');
    await expect(where.locator('tr', { hasText: 'CAB-B' })).toContainText('30 ea');
    const history = page.locator('[data-history]');
    for (const what of ['Received from Orders', 'Received', 'Used', 'Moved']) await expect(history).toContainText(what);
    await expect(history).toContainText('Battery');

    await open(page, '/inventory/#/inventory/reports?from=&to=', '.inv-roll');
    const powertrain = page.locator('.inv-roll', { hasText: 'Powertrain' });
    await expect(powertrain).toContainText('Battery');
    await expect(powertrain).toContainText('20 ea');
    await powertrain.locator('a', { hasText: 'Battery' }).click();   // the uses behind the number
    await expect(page.locator('[data-uses]')).toContainText('20 ea');
    await expect(page.locator('.os-linked')).toContainText('Battery');
    await page.locator('[data-way-back]').click();
    await expect(page.locator('.inv-roll').first()).toBeVisible();
  });

  test('a QR label opens the item, and a use can be recorded from it', async () => {
    await page.goto(itemUrl);
    for (const pair of await page.locator('.meta-grid > *').all()) {   // each value sits under its own label
      await expect(pair.locator('dt')).toHaveCount(1);
      await expect(pair.locator('dd')).toHaveCount(1);
    }
    await page.click('.page-header .head-more > summary');
    await page.click('[data-print-label]');
    await expect(page.locator('.inv-label svg')).toHaveCount(1);
    // The address in the code (the QR round-trip itself is checked in tests/inventoryModules.test.mjs).
    const itemId = itemUrl.split('/').pop();
    const target = await page.evaluate(async (id) => (await import('/orders/js/views/inventory/labels.js')).labelUrl('item', id), itemId);
    expect(target).toContain(`inventory/#/inventory/items/${itemId}`);
    await page.goto(target);
    await expect(page.locator('h1')).toContainText(ITEM);
    await page.click('.inv-actions [data-act="use"]');
    await dialog(page).locator('#a-from').selectOption({ index: 0 });
    await dialog(page).locator('#a-qty').fill('2');
    await dialog(page).locator('#att-division').selectOption({ label: 'General shop (not for one subsystem)' });
    await dialog(page).getByRole('button', { name: 'Take it out' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: '128 ea available now' }).first()).toBeVisible();
  });

  test('count Cabinet B, find 28 not 30, apply the correction', async () => {
    await open(page, '/inventory/#/inventory/counts', '.os-create.is-split');
    await page.click('.os-create-btn');   // the page's main button is in the top bar
    await dialog(page).locator('#c-name').fill('Cabinet B check');
    await dialog(page).locator('#c-loc').selectOption({ label: 'CAB-B · Cabinet B' });
    await dialog(page).getByRole('button', { name: 'Start' }).click();
    await expect(page.locator('h1')).toContainText('Cabinet B check');
    const input = page.locator('[data-count]');
    await input.fill('28');
    await input.press('Enter');
    await expect(input).toHaveClass(/is-saved/);
    await expect(page.locator('[data-diff]')).toContainText('−2');
    await page.click('[data-submit]');
    await dialog(page).getByRole('button', { name: 'Submit' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'Submitted' }).first()).toBeVisible();
    await page.click('[data-apply]');
    await dialog(page).getByRole('button', { name: 'Apply' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'Applied: 1 correction' }).first()).toBeVisible();
    expect(await stockOf(page)).toEqual({ total: 126, byLocation: { 'CAB-A': 98, 'CAB-B': 28 } });
  });

  test('a cabinet\'s page counts that cabinet: pressed again, the same count goes on', async () => {
    const [{ id }] = await sql(page, `select id from inventory_locations where code = 'CAB-B'`);
    await open(page, `/inventory/#/inventory/locations/${id}`, '[data-count-here]');
    await expect(page.locator('[data-count-here]')).toHaveText('Count this cabinet');
    await page.click('[data-count-here]');
    await expect(page.locator('[data-count]')).toHaveCount(1);
    const at = page.url();
    await open(page, `/inventory/#/inventory/locations/${id}`, '[data-count-here]');
    await page.click('[data-count-here]');
    await expect(page).toHaveURL(at);
    await page.click('[data-cancel]');
    await dialog(page).getByRole('button', { name: 'Cancel the count' }).click();
    await expect(page.locator('[data-cancel]')).toHaveCount(0);
  });

  test('counting: "Same" fills in the expected number for one line, stock stays as it is, and a blind count has no such button', async () => {
    const start = async (name) => {
      await open(page, '/inventory/#/inventory/counts', '.os-create.is-split');
      await page.click('.os-create-btn');
      await dialog(page).locator('#c-name').fill(name);
      await dialog(page).getByRole('button', { name: 'Start' }).click();
      await expect(page.locator('h1')).toContainText(name);
    };
    const drop = async () => {
      await page.click('[data-cancel]');
      await dialog(page).getByRole('button', { name: 'Cancel the count' }).click();
      await expect(page.locator('[data-cancel]')).toHaveCount(0);
    };
    const lines = () => sql(page, `select l.code, c.counted::float8 n from inventory_count_lines c join inventory_locations l on l.id = c.location_id
      join inventory_counts k on k.id = c.count_id where k.status = 'open' order by 1`);
    const before = await stockOf(page);
    await start('Same check');
    const row = (code) => page.locator('.inv-count-loc', { hasText: code }).locator('tr[data-line]');
    const same = (code) => row(code).locator('[data-same]');
    await expect(page.locator('[data-same][aria-pressed="true"]')).toHaveCount(0);   // nothing is filled in by itself
    expect(await lines()).toEqual([{ code: 'CAB-A', n: null }, { code: 'CAB-B', n: null }]);
    await same('CAB-A').click();
    await expect(row('CAB-A').locator('[data-count]')).toHaveValue('98');
    await expect(same('CAB-A')).toHaveAttribute('aria-pressed', 'true');
    await expect(row('CAB-A').locator('[data-diff]')).toHaveText('0');
    await expect.poll(lines).toEqual([{ code: 'CAB-A', n: 98 }, { code: 'CAB-B', n: null }]);   // only that line
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/18-same-laptop.png` });
    // typed over: no longer the same; and Same right after typing wins
    await row('CAB-A').locator('[data-count]').fill('97');
    await row('CAB-A').locator('[data-count]').press('Enter');
    await expect(row('CAB-A').locator('[data-diff]')).toContainText('−1');
    await expect(same('CAB-A')).toHaveAttribute('aria-pressed', 'false');
    await row('CAB-B').locator('[data-count]').fill('3');
    await same('CAB-B').click();
    await expect.poll(lines).toEqual([{ code: 'CAB-A', n: 97 }, { code: 'CAB-B', n: 28 }]);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const at = await same('CAB-A').boundingBox();
    expect(at.x + at.width).toBeLessThanOrEqual(375);   // reached without scrolling the table sideways
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/18-same-phone.png` });
    await page.setViewportSize({ width: 1280, height: 720 });
    await drop();
    expect(await stockOf(page)).toEqual(before);

    await sql(page, `update app_settings set value = value || '{"blindCounts": true}' where key = 'inventory'`);
    await start('Blind check');
    await expect(page.locator('[data-count]')).toHaveCount(2);
    await expect(page.locator('[data-same]')).toHaveCount(0);
    await drop();
    await sql(page, `update app_settings set value = value || '{"blindCounts": false}' where key = 'inventory'`);
  });

  test('the main page: one tap uses one, taps share an Undo, All gone empties it, a first count adds things', async () => {
    await open(page, '/inventory/#/inventory/first-count', '[data-more]');
    await page.click('[data-more]');   // "+ Something not on the list"
    await page.getByRole('button', { name: 'Cabinet A', exact: true }).click();
    await page.fill('#fc-name', 'Acetone (1 gal)');
    await expect(page.locator('[name="chem"]')).toBeChecked();
    await page.fill('#fc-qty', '3.5');
    await page.press('#fc-qty', 'Enter');
    await expect(page.locator('[data-added]')).toContainText('Acetone (1 gal)');
    await expect(page.locator('#fc-name')).toBeFocused();

    await open(page, '/inventory/#/inventory', '.shelf-row');
    const row = page.locator('.shelf-row', { hasText: 'Acetone' });
    const have = async () => Number((await sql(page, `select coalesce(sum(s.qty), 0)::float8 q from inventory_stock s join inventory_items i on i.id = s.item_id where i.name = 'Acetone (1 gal)'`))[0].q);
    await expect(row.locator('strong')).toHaveText('3.5 bottles');
    await row.locator('.shelf-minus').click();   // finishes the open one
    await row.locator('.shelf-minus').click();
    await expect(row.locator('strong')).toHaveText('2 bottles');
    await expect.poll(have).toBe(2);
    await page.locator('.os-toast-undo').click();
    await expect(page.locator('.os-toast')).toContainText('Undone');
    await expect(row.locator('strong')).toHaveText('3.5 bottles');
    await expect.poll(have).toBe(3.5);
    await row.locator('.shelf-plus').click();
    await expect.poll(have).toBe(4.5);
    await row.locator('[data-gone]').click();
    await expect(row.locator('.shelf-state')).toContainText('Out');
    await expect.poll(have).toBe(0);
  });

  test('what has a batch to check comes after what runs low, and nothing is listed twice', async () => {
    const lot = (name, days) => sql(page, `with l as (insert into inventory_lots (item_id, lot_code, expires_on) select id, 'B' || $2::text, current_date + $2::int from inventory_items where name = $1 returning id, item_id)
      insert into inventory_stock (item_id, location_id, lot_id, status, qty) select l.item_id, (select id from inventory_locations where code = 'CAB-A'), l.id, 'available', 3 from l`, [name, days]);
    await sql(page, `insert into inventory_items (sku, name, unit, reorder_point, track_lots) values ('GLUE-1', 'Low glue', 'ea', 9, true), ('GLUE-2', 'Plenty glue', 'ea', 1, true)`);
    await lot('Low glue', 9);
    await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
    await expect(page.locator('.shelf-row', { hasText: 'Low glue' })).toContainText('expires');
    const head = page.locator('.shelf-group', { hasText: 'Batches to check' }), one = (name) => page.locator('.shelf-row', { hasText: name });
    await expect(head).toHaveCount(0);   // said in its row: no heading either
    await lot('Low glue', 11);
    await lot('Plenty glue', 9);
    // the page of tools is gone: its address leads to Inventory, and what it listed is in the side menu and behind "⋯"
    await open(page, '/inventory/#/inventory/tools', '.shelf-row');
    await expect(page).toHaveURL(/#\/inventory$/);
    await expect(page.locator('#main-nav a')).toHaveText(['What we have', 'Counts', 'History', 'Reports', 'Settings', /All one\.solar apps/]);
    await page.click('.inv-head .head-more > summary');
    await expect(page.locator('.inv-head .head-more-pop > *')).toHaveText(['Scan a label', 'Receive part of an order', 'As a table, with codes', 'Download spreadsheet']);
    await page.click('.inv-head .head-more-pop a[href="#/inventory/items"]');
    await expect(page.locator('.inv-items')).toBeVisible();
    await open(page, '/inventory/#/inventory/counts', '.inv-head');
    await page.click('.inv-head a[href="#/inventory/first-count"]');
    await expect(page.locator('[data-more]')).toBeVisible();
    await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
    await expect(page.locator('.shelf > :first-child')).toContainText('Running low or out');
    await expect(page.locator('.shelf-group:has-text("Batches to check") + .shelf-row')).toContainText('Plenty glue');
    await expect(one('Plenty glue')).toHaveCount(1);
    await expect(one('Plenty glue').locator('.shelf-plus')).toBeVisible();
    await expect(one('Low glue')).toHaveCount(1);
    await expect(one('Low glue')).toContainText('3 expire ');   // the second batch, in the same row
    await page.click('[data-view="low"]');
    await expect(one('Low glue')).toBeVisible();
    await expect(one('Plenty glue')).toHaveCount(0);
    await expect(head).toHaveCount(0);
    await sql(page, `delete from inventory_stock where item_id in (select id from inventory_items where name in ('Low glue', 'Plenty glue'))`);
    await sql(page, `update inventory_items set status = 'archived' where name in ('Low glue', 'Plenty glue')`);
  });

  test('"It arrived" on an order puts it all in inventory: a new item is made, a known one is added to', async () => {
    const [{ id }] = await sql(page, `insert into requests (title, status, season) values ('Resin restock', 'Ordered', (select season from requests limit 1)) returning id`);
    await sql(page, `insert into order_information (request_id, order_date) values ($1, current_date)`, [id]);
    await sql(page, `insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) values ($1, 0, 'acetone 1 gal', 'Store', 2, 20), ($1, 1, 'Epoxy resin', 'Store', 1, 80), ($1, 2, 'Pizza', 'Store', 1, 12)`, [id]);
    await page.reload();   // already on this page
    await expect(page.locator('[data-arrived]')).toBeVisible();
    await page.click('[data-arrived]');
    const d = dialog(page);
    await expect(d.locator('[data-line]')).toHaveCount(3);
    await expect(d.locator('[data-line]').nth(0).locator('[data-as] option:checked')).toContainText('Acetone (1 gal)');
    await expect(d.locator('[data-line]').nth(1).locator('[data-chem]')).toBeChecked();
    await d.locator('[data-line]').nth(2).locator('[data-as]').selectOption('skip');
    await d.getByRole('button', { name: 'Cabinet A', exact: true }).click();
    await d.getByRole('button', { name: 'Add to inventory' }).click();
    await expect(page.locator('.os-confetti')).toBeAttached();
    await expect(page.locator('.os-toast')).toContainText('2 items added to inventory');
    await expect(page.locator('.os-confetti')).toHaveCount(0);   // and it clears itself
    const rows = await sql(page, `select i.name, sum(s.qty)::float8 q from inventory_items i join inventory_stock s on s.item_id = i.id where i.name <> $1 group by i.name order by i.name`, [ITEM]);
    expect(rows).toEqual([{ name: 'Acetone (1 gal)', q: 2 }, { name: 'Epoxy resin', q: 1 }]);
    const [req] = await sql(page, 'select status from requests where id = $1', [id]);
    expect(req.status).toBe('Received');
    await expect(page.locator('[data-arrived]')).toHaveCount(0);
  });

  test('the same short form from every way in; More details takes along what was typed; old addresses still open', async () => {
    await open(page, '/inventory/#/inventory/items', '.inv-items');
    await createFromMenu(page, '#/inventory/items/new');
    await dialog(page).locator('#x-name').fill('Brake fluid');
    await dialog(page).locator('#x-qty').fill('3');
    await dialog(page).getByRole('button', { name: 'Cabinet B', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'More details' }).click();
    await expect(page.locator('#i-name')).toHaveValue('Brake fluid');
    await page.fill('#i-mpn', 'DOT-4');
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page.locator('h1')).toContainText('Brake fluid');
    const now = () => sql(page, `select i.mpn, l.code, sum(s.qty)::float8 q from inventory_items i join inventory_stock s on s.item_id = i.id join inventory_locations l on l.id = s.location_id where i.name = 'Brake fluid' group by 1, 2`);
    expect(await now()).toEqual([{ mpn: 'DOT-4', code: 'CAB-B', q: 3 }]);

    await open(page, '/inventory/#/inventory/items/new?name=Shim&qty=0', '.inv-dialog');
    await expect(dialog(page).locator('#x-name')).toHaveValue('Shim');
    await expect(dialog(page).locator('#x-qty')).toHaveValue('0');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/#\/inventory$/);
    await open(page, '/inventory/#/inventory/overview', '.shelf');
    await expect(page).toHaveURL(/#\/inventory$/);
  });

  test('+ Add item and Edit on the main page; "Mark as received" from the list of requests', async () => {
    await createFromMenu(page, '#/inventory/items/new');   // under + New, and made in the pop-up here
    await dialog(page).locator('#x-name').fill('Mixing cups');
    await dialog(page).locator('#x-qty').fill('12');
    await dialog(page).getByRole('button', { name: 'Cabinet B', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Add to inventory' }).click();
    await expect(page.locator('.os-toast')).toContainText('Mixing cups added');
    await page.click('[data-view="all"]');
    await page.locator('.shelf-row', { hasText: 'Mixing cups' }).locator('[data-edit]').click();
    await dialog(page).locator('#x-name').fill('Mixing cups, 8 oz');
    await dialog(page).locator('#x-qty').fill('10.5');
    await dialog(page).getByRole('button', { name: 'Cabinet A', exact: true }).click();
    await dialog(page).locator('#x-low').fill('20');
    await dialog(page).getByRole('button', { name: 'Save' }).click();
    const row = page.locator('.shelf-row', { hasText: 'Mixing cups, 8 oz' });
    await expect(row.locator('strong')).toHaveText('10.5');
    await expect(row).toContainText('Cabinet A');
    await expect(row.locator('.shelf-state')).toContainText('Low');

    const [{ id }] = await sql(page, `insert into requests (title, status, season) values ('More cups', 'Ordered', (select season from requests limit 1)) returning id`);
    await sql(page, `insert into order_information (request_id, order_date) values ($1, current_date)`, [id]);
    await sql(page, `insert into request_items (request_id, position, item_name, quantity) values ($1, 0, 'Mixing cups 8 oz', 24)`, [id]);
    await open(page, '/orders/#/home', '.on-the-way [data-received]');
    await open(page, '/orders/#/requests', '.col-receive [data-received]');
    await page.click('.col-receive [data-received]');
    await expect(dialog(page).locator('[data-place]')).toBeHidden();   // it knows where these go
    await dialog(page).getByRole('button', { name: 'Add to inventory' }).click();
    await expect(page.locator('.os-toast')).toContainText('1 item added to inventory');
    const [got] = await sql(page, `select sum(s.qty)::float8 q, (select status from requests where id = $1) status from inventory_stock s join inventory_items i on i.id = s.item_id where i.name = 'Mixing cups, 8 oz'`, [id]);
    expect(got).toEqual({ q: 34.5, status: 'Received' });

    await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
    await row.locator('[data-edit]').click();
    await dialog(page).locator('[data-remove]').click();
    await dialog(page).locator('[data-remove]').click();
    await expect(page.locator('.os-toast')).toContainText('removed from inventory');
    await expect(row).toHaveCount(0);
  });

  test('"Mark as received" counts packs: 2 packs of 100 are 200, at the price of one', async () => {
    await sql(page, `insert into inventory_items (sku, name, unit, default_location_id) select 'NUT-M5', 'M5 lock nut', 'ea', id from inventory_locations where code = 'CAB-A'`);
    await sql(page, `insert into inventory_supplier_parts (item_id, supplier, supplier_pn, pack_qty) select id, 'McMaster', 'NUT-100PK', 100 from inventory_items where sku = 'NUT-M5'`);
    const [{ id }] = await sql(page, `insert into requests (title, status, season) values ('Nuts', 'Ordered', (select season from requests limit 1)) returning id`);
    await sql(page, `insert into order_information (request_id, order_date) values ($1, current_date)`, [id]);
    await sql(page, `insert into request_items (request_id, position, item_name, part_number, vendor, quantity, unit_price) values ($1, 0, 'Lock nuts, pack of 100', 'NUT-100PK', 'McMaster', 2, 10)`, [id]);
    const got = async () => (await sql(page, `select i.unit_cost::float8 cost, (select sum(qty)::float8 from inventory_stock s where s.item_id = i.id) q,
      (select status from requests where id = $1) status from inventory_items i where i.sku = 'NUT-M5'`, [id]))[0];
    // One pack now, the other later: the second time it goes by the line's own link.
    for (const [packs, adds, want] of [['1', 100, { cost: 0.1, q: 100, status: 'Ordered' }], ['1', 100, { cost: 0.1, q: 200, status: 'Received' }]]) {
      await open(page, '/inventory/#/inventory', '.shelf-row');
      await page.reload();
      await page.click(`[data-arrived="${id}"]`);
      const line = dialog(page).locator('[data-line]');
      await line.locator('[data-qty]').fill(packs);
      await line.locator('[data-qty]').press('Tab');
      await expect(line.locator('[data-home]')).toHaveText(`Packs of 100: adds ${adds}. Goes in Cabinet A`);
      await dialog(page).getByRole('button', { name: 'Add to inventory' }).click();
      await expect(page.locator('.os-toast')).toContainText('added to inventory');
      expect(await got()).toEqual(want);
    }
  });

  test('Count a shelf: last time\'s items only need a number; places and categories make themselves', async () => {
    await open(page, '/inventory/#/inventory/first-count', '.count-row');
    const row = (name) => page.locator('.count-row', { hasText: name });
    await row('28 oz').locator('input').fill('8.5');
    await row('28 oz').locator('input').press('Enter');
    await expect(row('DP 460').locator('input')).toBeFocused();   // on to the next one, without waiting
    await row('DP 460').locator('input').fill('0');
    await row('DP 460').locator('input').press('Enter');
    await expect(row('DP 460')).toHaveClass(/is-done/);
    await expect(page.locator('[data-left]')).toHaveText('30 to go');
    const got = await sql(page, `select i.name, i.manufacturer, c.name category, l.name place, coalesce((select sum(qty) from inventory_stock s where s.item_id = i.id), 0)::float8 q
      from inventory_items i join inventory_categories c on c.id = i.category_id join inventory_locations l on l.id = i.default_location_id where c.name = 'Adhesives & Epoxies' order by i.name`);
    expect(got).toEqual([
      { name: '3M Scotch-Weld epoxy adhesive DP 460 (off-white) (13.5 fl oz)', manufacturer: '3M', category: 'Adhesives & Epoxies', place: 'Yellow Chemical Cabinet', q: 0 },
      { name: 'Loctite PL 3X stronger adhesive premium (28 oz)', manufacturer: 'Loctite', category: 'Adhesives & Epoxies', place: 'Yellow Chemical Cabinet', q: 8.5 }]);
    await page.reload();
    await expect(page.locator('[data-left]')).toHaveText('30 to go');   // what was counted stays counted
    await expect(row('28 oz')).toContainText('8.5');
    await page.click('[data-more]');
    // Where things go: places to tap (this one was just made), a few ready-made ones, or type another.
    const picks = page.locator('.first-count [data-pick-place]');
    await expect(picks.filter({ hasText: 'Yellow Chemical Cabinet' })).toHaveCount(1);
    await picks.filter({ hasText: 'Other…' }).click();
    await page.fill('[name="place_name"]', 'Trailer');
    await page.fill('#fc-name', 'Tie-down strap');
    await page.press('#fc-name', 'Enter');
    await expect(page.locator('[data-added]')).toContainText('Trailer');
    await expect(picks.filter({ hasText: 'Trailer' })).toHaveAttribute('aria-pressed', 'true');
    await picks.filter({ hasText: 'Office' }).click();
    await page.fill('#fc-name', 'Printer paper');
    await page.press('#fc-name', 'Enter');
    await expect(page.locator('[data-added]')).toContainText('Office');
  });

  test('a member can use parts but not receive or correct; a Guest can\'t open Inventory', async () => {
    // Same browser (the fake database lives in it): sign the lead out, then sign up as a member.
    await signOut(page);
    const member = page;
    const memberProblems = problems;
    await signUp(member, MEMBER, ['member']);
    await member.goto(itemUrl.replace(/^.*?\/inventory\//, '/inventory/'));
    await expect(member.locator('h1')).toContainText(ITEM);
    await expect(member.locator('.inv-actions [data-act="use"]')).toBeVisible();
    for (const act of ['receive', 'correct', 'release']) await expect(member.locator(`.inv-actions [data-act="${act}"]`)).toHaveCount(0);
   await member.goto('/inventory/#/inventory');
    await member.click('.inv-head .head-more > summary');
    await expect(member.locator('.inv-head .head-more-pop > *')).toHaveText(['Scan a label', 'As a table, with codes', 'Download spreadsheet']);
    await member.keyboard.press('Escape');
    await member.goto('/inventory/#/inventory');
    await expect(member.locator('.shelf-minus').first()).toBeVisible();
    await expect(member.locator('[data-new], [data-edit], [data-arrived]')).toHaveCount(0);
    // The database refuses it too, whatever the page shows.
    const refused = await member.evaluate(async () => {
      const { supabase } = await import('/orders/js/supabase.js');
      const [{ data: item }] = [await supabase.from('inventory_items').select('id').limit(1).single()];
      const { data: loc } = await supabase.from('inventory_locations').select('id').eq('code', 'CAB-A').single();
      const op = () => crypto.randomUUID();
      const r1 = await supabase.rpc('inventory_receive', { p_op: op(), p: { item_id: item.id, location_id: loc.id, qty: 5 } });
      const r2 = await supabase.rpc('inventory_adjust', { p_op: op(), p: { item_id: item.id, location_id: loc.id, set_to: 500, expected: 98, reason: 'nope' } });
      return [r1.error?.message || 'allowed', r2.error?.message || 'allowed'];
    });
    for (const msg of refused) expect(msg).toMatch(/Receive|Manage|permission|can't|isn't allowed/i);
    expect(await stockOf(member)).toEqual({ total: 126, byLocation: { 'CAB-A': 98, 'CAB-B': 28 } });
    expect(memberProblems.splice(0).filter((p) => !/403|401|Forbidden|permission/i.test(p))).toEqual([]);

    await signOut(page);
    const guest = page;
    await signUp(guest, GUEST, []);
    await guest.goto('/inventory/#/inventory');
    await expect(guest.locator('#app')).toContainText(/accept|waiting|Guest/i);
    await expect(guest.locator('.inv-actions, [data-restock]')).toHaveCount(0);
  });
});
