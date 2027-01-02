/** Inventory's first page opens with the places in the shop (id-03): drawn, pressed to filter, and Back works. */
import { test, expect } from '@playwright/test';
import { watch, signUp, open, sql, quiet } from './helpers.mjs';

test('the places in the shop: what is low or out there, one press shows only that place, Back and a second press show the rest', async ({ page }) => {
  test.setTimeout(180000);
  const problems = await watch(page);
  await signUp(page, { name: 'Pia Places', email: 'pia@ufl.edu', password: 'fake-only-places-pass-1' }, ['member']);
  await sql(page, 'delete from inventory_items');
  await sql(page, 'delete from inventory_locations');
  await sql(page, `insert into inventory_locations (code, name) values ('A', 'Chemical cabinet'), ('B', 'Battery cage')`);
  await sql(page, `insert into inventory_locations (code, name, parent_id) select 'A1', 'Top row', id from inventory_locations where code = 'A'`);
  await sql(page, `insert into inventory_items (sku, name, unit, reorder_point, default_location_id) select v.sku, v.name, 'ea', v.keep, l.id
    from (values ('P1', 'Epoxy', 1, 'A'), ('P2', 'Acetone', 1, 'A1'), ('P3', 'Fuse', 3, 'B'), ('P4', 'Tape', null, null)) v(sku, name, keep, code) left join inventory_locations l on l.code = v.code`);
  await sql(page, `insert into inventory_stock (item_id, location_id, status, qty) select i.id, i.default_location_id, 'available', v.qty from (values ('P2', 5), ('P3', 4)) v(sku, qty) join inventory_items i on i.sku = v.sku`);

  await open(page, '/inventory/#/inventory', '.shop-place');
  await page.click('[data-view="all"]');
  const places = page.locator('.shop-place'), rows = page.locator('.shelf-row .shelf-what > a');
  await expect(places).toHaveText([/Chemical cabinet\s*2 things · 1 out/, /Battery cage\s*1 thing$/, /No place yet\s*1 thing · 1 out/]);
  await expect(places.nth(0).locator('.out')).toHaveCount(1);
  await expect(places.nth(1).locator('.low')).toHaveCount(0);
  await expect(rows).toHaveCount(4);

  // using one makes it low there too, at once
  await page.getByRole('button', { name: 'Used one Fuse' }).click();
  await expect(places.nth(1)).toHaveText(/1 thing · 1 low/);
  await expect(places.nth(1).locator('.low')).toHaveCount(1);
  await expect.poll(async () => Number((await sql(page, `select sum(qty)::float8 q from inventory_stock s join inventory_items i on i.id = s.item_id where i.sku = 'P3'`))[0].q)).toBe(3);

  await places.nth(0).focus();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveText(['Epoxy', 'Acetone']);   // also what is on a shelf inside it
  await expect(places.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(places.nth(0)).toBeFocused();
  await expect(page.locator('[data-view][aria-pressed="true"]')).toHaveCount(0);
  await places.nth(1).click();
  await expect(rows).toHaveText(['Fuse']);
  await page.goBack();
  await expect(rows).toHaveText(['Epoxy', 'Acetone']);
  await page.reload();   // it is in the address
  await expect(rows).toHaveText(['Epoxy', 'Acetone']);
  await rows.first().click();
  await expect(page.locator('.peek h1')).toContainText('Epoxy');   // beside the list
  await page.locator('[data-peek-full]').click();
  await expect(page).toHaveURL(/inventory\/items\//);
  await quiet(page);
  await page.goBack();
  await quiet(page);   // the list is drawn anew: before that it is still the one from before, and what is typed there is gone
  await expect(rows).toHaveText(['Epoxy', 'Acetone']);
  await expect(page.locator('.peek h1')).toContainText('Epoxy');
  await page.locator('[data-peek-close]').click();
  await expect(page.locator('.peek')).toHaveCount(0);
  await places.nth(0).click();
  await expect(rows).toHaveCount(4);
  await expect(page.locator('[data-view="all"]')).toHaveAttribute('aria-pressed', 'true');

  // looking for something looks everywhere
  await places.nth(0).click();
  await page.fill('[data-q]', 'fuse');
  await expect(rows).toHaveText(['Fuse']);
  await expect(page.locator('.shop-place[aria-pressed="true"]')).toHaveCount(0);

  // many places, on a phone: the row slides, the page doesn't, and what is low stays on the first screen
  await sql(page, `insert into inventory_locations (code, name) select 'Z' || g, 'A place with quite a long name that goes on and on, number ' || g from generate_series(1, 12) g`);
  await sql(page, `insert into inventory_items (sku, name, unit, default_location_id) select 'Z' || code, 'Thing in ' || code, 'ea', id from inventory_locations where code like 'Z%'`);
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, '/inventory/#/inventory?show=all', '.shop-place');
  await expect(places).toHaveCount(15);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await page.locator('.shop-places').evaluate((n) => n.scrollWidth > n.clientWidth)).toBe(true);
  await expect(page.locator('[data-order-all]')).toBeInViewport({ ratio: 1 });
  await places.last().click();
  await expect(rows).toHaveText(['Tape']);
  await page.reload();
  await expect(rows).toHaveText(['Tape']);
  await expect(places.last()).toBeInViewport({ ratio: 1 });

  // one place: nothing to choose between
  await sql(page, `update inventory_items set status = 'archived' where sku <> 'P3'`);
  await open(page, '/inventory/#/inventory', '.shelf-row');
  await expect(page.locator('.shop-places')).toHaveCount(0);
  expect(problems).toEqual([]);
});
