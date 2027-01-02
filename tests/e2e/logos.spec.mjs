/**
 * Logos and icons in the browser: tiles, names while typing, the vendor from a pasted link, the window that changes one with Undo,
 * the Admin list and adding many at once. Shops and sponsors are made up.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

const PASS = ['logo', 'fake', 'mode', 'only', '1707'].join('-');
const ADA = { name: 'Ada Logos', email: 'ada-logos@ufl.edu', password: PASS };

/** Two sent requests for each shop, sponsors, funding. */
async function seed(page, email) {
  let n = 0;
  for (const [vendor, status] of [['Volt Hut', 'Approved'], ['volthut.com', 'Approved'], ['VOLT HUT, LLC', 'Received'], ['Bolt Barn', 'Approved'], ['Bolt Barn', 'Approved'], ['Fibre Farm', 'Approved'], ['Fibre Farm', 'Received'], ['Once Only', 'Approved']]) {
    const [{ id }] = await sql(page, `insert into requests (request_number, title, status, season, requester, created_by, subsystem, priority) values ($1, $2, $3, current_season(), 'Mel', (select id from profiles where email = $4), 'Suspension', 'Normal') returning id`,
      [`SG27-7${String(++n).padStart(2, '0')}`, `Parts ${n}`, status, email]);
    await sql(page, `insert into request_items (request_id, position, item_name, quantity, unit_price, vendor) values ($1, 0, 'Part', 1, 5, $2)`, [id, vendor]);
  }
  await sql(page, `insert into sponsor_cards (name, stage, season, kind, position, follow_up) values ('Sunny Motors', 'prospect', current_season(), 'Donation', 0, current_date)`);
  await sql(page, `insert into finance_funds (season, name, kind, expected, received) values (current_season(), 'Rainy Jar', 'Savings', 500, 200), (current_season(), 'Dean Office', 'University allocation', 900, 900)`);
}
/** A made-up logo: a colored square with a see-through edge, as a PNG file. */
const picture = async (page, name, color, type = 'image/png') => {
  const url = await page.evaluate(([c, t]) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 200 });
    const pen = canvas.getContext('2d');
    pen.fillStyle = c;
    pen.fillRect(30, 30, 240, 140);
    return canvas.toDataURL(t);
  }, [color, type]);
  return { name, mimeType: type, buffer: Buffer.from(url.split(',')[1], 'base64') };
};
const box = async (page) => (await page.locator('.os-names').boundingBox());

test('the Admin list, the window with Undo, many at once, and the tiles on every page', async ({ page }) => {
  test.setTimeout(300_000);
  const problems = await watch(page);
  await undoStays(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signUp(page, ADA, ['member', 'treasurer', 'admin']);
  await seed(page, ADA.email);

  await open(page, '/admin/#/admin/logos', '.logo-admin');
  const row = (name) => page.locator('.logo-admin tbody tr').filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row('Volt Hut')).toHaveCount(1);
  await expect(row('Volt Hut').locator('.btn')).toHaveText('Add a picture');
  await expect(row('Rainy Jar')).toContainText('Funding');
  await expect(row('Volt Hut').locator('.os-tile')).toHaveText('VH');

  // a file that isn't a picture is refused, a big one is made small
  await row('Volt Hut').locator('.btn').click();
  const win = page.locator('dialog.sheet-dialog');
  await expect(win.locator('h2')).toHaveText('Picture for Volt Hut');
  await win.locator('[type="submit"]').click();
  await expect(win.locator('[data-pick-errors]')).toContainText('Choose a picture first');
  await win.locator('[type="file"]').setInputFiles({ name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(win.locator('[data-pick-errors]')).toContainText('PNG, JPG or WebP');
  await win.locator('[type="file"]').setInputFiles(await picture(page, 'volt.png', '#c8102e'));
  await expect(win.locator('.logo-previews .os-tile.is-logo img')).toHaveCount(4);
  expect(await win.locator('[data-big] img').evaluate((i) => [i.naturalWidth, i.naturalHeight])).toEqual([128, 85]);
  await win.locator('[data-add]').click();
  await page.keyboard.type('The Hut');
  await page.keyboard.press('Enter');
  await expect(win.locator('.logo-also .tag')).toHaveText(/The Hut/);
  await expect(win).toBeVisible();   // Enter added the spelling, it didn't save
  await win.locator('[type="submit"]').click();
  await expect(win).toHaveCount(0);
  await expect(row('Volt Hut').locator('.os-tile.is-logo img')).toHaveCount(1);
  await expect(row('Volt Hut')).toContainText('The Hut');
  await expect(row('Volt Hut')).toContainText('Ada, ');
  await page.locator('.os-toast-undo').click();
  await expect(row('Volt Hut').locator('.os-tile')).toHaveText('VH');
  await expect(row('Volt Hut').locator('.btn')).toHaveText('Add a picture');

  // many at once: said first, then done
  await page.locator('[data-many]').click();
  const list = 'name,file,icon,also,kind,dark,letters,color\r\nVolt Hut,volt.png,,The Hut,vendor,,,\r\n"Bolt Barn",barn.webp,,,vendor,yes,,\r\nRainy Jar,,piggy,,fund,,,\r\nDean Office,,,,fund,,DEAN,#0021a5\r\nSunny Motors,gone.png,,,sponsor,,,\r\n';
  const file = win.locator('[type="file"]');
  await file.setInputFiles([await picture(page, 'volt.png', '#c8102e')]);
  await expect(win.locator('[data-plan]')).toContainText('Choose list.csv too');
  await file.setInputFiles([await picture(page, 'volt.png', '#c8102e'), await picture(page, 'barn.webp', '#ffffff', 'image/webp'), await picture(page, 'spare.png', '#000'), { name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(list) }]);
  await expect(win.locator('[data-plan]')).toContainText('4 pictures to add. 1 line left out: the list says why. No line for spare.png.');
  await expect(win.locator('.logo-plan li').last()).toContainText("gone.png isn't among the files you chose");
  expect((await sql(page, 'select count(*)::int as n from os_logos'))[0].n).toBe(0);
  await win.locator('[type="submit"]').click();
  await expect(win).toHaveCount(0);
  await expect(row('Dean Office').locator('.os-tile.is-lettered')).toHaveText('DEAN');
  await expect(row('Volt Hut')).toContainText('First set');
  await page.locator('[data-bare="1"]').click();
  await expect(page.locator('.logo-admin tbody strong')).toHaveText(['Fibre Farm', 'Once Only', 'Sunny Motors'], { useInnerText: true });
  await page.locator('[data-bare=""]').click();
  await page.fill('[data-q]', 'the hut');
  await expect(page.locator('.logo-admin tbody strong')).toHaveText(['Volt Hut']);

  // the tiles: every spelling has it, and nothing jumps
  await open(page, '/orders/#/requests', '#results');
  await expect(page.locator('#results tr, #results li').filter({ hasText: 'Parts 2' }).locator('.os-tile.is-logo').first()).toBeVisible();
  await open(page, '/orders/#/requests/SG27-702', '.oj-what');
  await expect(page.locator('.oj-what .os-tile-change .is-logo')).toBeVisible();
  await page.locator('.oj-what .os-tile-change').click();
  await expect(win.locator('.logo-by')).toContainText('From the first set by Ada Logos');
  await page.keyboard.press('Escape');
  await expect(win).toHaveCount(0);
  await open(page, '/orders/#/treasurer', '#to-order .head-more > summary');
  await page.locator('#to-order .head-more > summary').click();
  await page.locator('#batch-open').click();
  await expect(page.locator('#batch legend .is-logo')).not.toHaveCount(0);

  await open(page, '/finances/#/finances/funding', '.flow-art');
  await expect(page.locator('.flow-art foreignObject .os-tile')).toHaveCount(2);
  await expect(page.locator('.flow-art .tone-blue svg')).toHaveCount(1);
  await expect(page.locator('.flow-art .is-lettered')).toHaveText('DEAN');

  // a sponsor's page: letters, then an icon by the pencil
  await open(page, '/sponsors/', '.sp-kanban');
  await expect(page.locator('.kcard .os-tile')).toHaveText('SM');
  await page.locator('.kcard-name').click();
  await page.locator('.os-tile-change.has-pencil').click();
  await win.locator('[data-look="icon"]').click();
  await win.locator('[data-icon="sun"]').click();
  await win.locator('[type="submit"]').click();
  await expect(page.locator('.sp-top .os-tile.tone-blue svg.os-ico').first()).toBeVisible();
  expect((await sql(page, `select kinds from os_logos where name = 'Sunny Motors'`))[0].kinds).toEqual(['sponsor']);

  // a person's requests, and Inventory's orders on the way
  const [{ id: ada }] = await sql(page, 'select id from profiles where email = $1', [ADA.email]);
  await open(page, `/people/#/people/${ada}?tab=requests`, '.os-plist .os-prow');
  await expect(page.locator('.os-plist .os-prow .os-tile')).toHaveCount(8);
  await expect(page.locator('.os-plist .os-tile.is-logo')).not.toHaveCount(0);
  await sql(page, `update requests set status = 'Ordered' where id = (select request_id from request_items where vendor = 'volthut.com')`);
  await open(page, '/inventory/', '.shelf-wait');
  await expect(page.locator('.shelf-wait li').filter({ hasText: 'SG27-702' }).locator('.os-tile.is-logo')).toHaveCount(1);

  // no request, sponsor or source was changed
  expect((await sql(page, `select string_agg(vendor, '|' order by vendor) as v from request_items`))[0].v).toContain('volthut.com');
  expect(problems).toEqual([]);
});

test('names while typing, with the keyboard too; a pasted link fills an empty vendor, with Undo', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signUp(page, ADA, ['member']);
  await seed(page, ADA.email);
  await open(page, '/orders/#/new', '#f-vendor');
  const vendor = page.locator('#f-vendor'), names = page.locator('.os-names'), options = names.locator('[role="option"]');
  await vendor.click();
  await expect(names).toContainText('Used most');
  await expect(options).toHaveText([/Volt Hut/, /Bolt Barn/, /Fibre Farm/]);   // not "Once Only", a sponsor or a source
  await page.keyboard.type('fi');
  await expect(options).toHaveText([/Fibre Farm/, /Use “fi”/]);
  await expect(options.first().locator('mark')).toHaveText('Fi');
  await expect(vendor).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(vendor).toHaveValue('Fibre Farm');
  await expect(names).toHaveCount(0);
  await expect(page).toHaveURL(/#\/new/);

  // Tab keeps what was typed; Esc closes; the arrows wrap; another spelling finds it
  await vendor.fill('');
  await page.keyboard.type('Vol');
  await expect(names).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(vendor).toHaveValue('Vol');
  await expect(names).toHaveCount(0);
  await vendor.fill('volt-h');
  await expect(options.first()).toContainText('Volt Hut');
  await page.keyboard.press('Escape');
  await expect(names).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(names).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toHaveClass(/is-at/);
  await options.first().click();
  await expect(vendor).toHaveValue('Volt Hut');
  // a new shop: nothing to close
  await vendor.fill('Brand New Shop');
  await expect(names).toHaveCount(0);

  // a link: only into an empty box, only a shop the team knows, and Undo is for good
  const link = page.locator('[data-ifield="product_link"]').first();
  await link.fill('https://www.volthut.com/dp/1');
  await expect(vendor).toHaveValue('Brand New Shop');
  await vendor.fill('');
  await link.fill('https://unknown-shop.example/part');
  await expect(vendor).toHaveValue('');
  await link.fill('https://www.volthut.com/dp/2');
  await expect(vendor).toHaveValue('Volt Hut');
  await expect(page.locator('#vendor-from-link')).toContainText('Filled in from your link.');
  await expect(page.locator('.vendor-field .os-tile')).toHaveCount(1);
  await page.locator('[data-not-that-vendor]').click();
  await expect(vendor).toHaveValue('');
  await expect(page.locator('.vendor-field .os-tile')).toHaveCount(0);
  await link.fill('https://www.volthut.com/dp/3');
  await expect(vendor).toHaveValue('');

  // on a phone the list stays inside the window
  await page.setViewportSize({ width: 375, height: 700 });
  await vendor.click();
  await expect(names).toBeVisible();
  const at = await box(page);
  expect(at.x >= 0 && at.x + at.width <= 375).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  // a Member can't change a picture
  await open(page, '/orders/#/requests/SG27-702', '.oj-what');
  await expect(page.locator('.os-tile-change')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a new sponsor: Enter adds what was typed; one on the board says so', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, ADA, ['member', 'coordinator']);
  await seed(page, ADA.email);
  await open(page, '/sponsors/', '.sp-kanban');
  const add = page.locator('.kanban-add input').first();
  await add.click();
  await page.keyboard.type('Sun');
  await expect(page.locator('.os-names [role="option"]').first()).toContainText('on the board');
  await page.keyboard.press('Enter');
  await expect(page.locator('.kcard-name', { hasText: /^Sun$/ })).toHaveCount(1);
  await page.locator('.os-create-btn').click();   // (the page's own button moves up there)
  await page.locator('#ask-text').fill('sunny');
  await expect(page.locator('.ask-dialog .os-names')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.os-names')).toHaveCount(0);
  await expect(page.locator('.ask-dialog')).toBeVisible();
  expect(problems).toEqual([]);
});
