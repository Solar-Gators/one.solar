/** 096 and its page fixes: mentions while typing, adding several items in a row, people in search, phone widths, tick boxes, Help. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, createFromMenu } from './helpers.mjs';

const password = 'fake-only-fixes-pass-1';
const shot = (page, name) => (process.env.PM_SHOTS ? page.screenshot({ path: `test-results/pm-shots/${name}.png` }) : null);
const SEASON = `(select value ->> 'season' from app_settings where key = 'general')`;
/** Someone else on the team, straight in the fake database. */
const teammate = (page, email, name) => page.evaluate(async ([e, nm]) => {
  await window.fakeSql(`insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), $1, 'x', $2)`, [e, { full_name: nm }]);
  await window.fakeSql(`insert into profile_roles (user_id, role) select id, 'member' from profiles where email = $1 on conflict do nothing`, [e]);
}, [email, name]);

test('@ in a comment narrows as you type and keeps the cursor; search finds the person', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Moe Mentions', email: 'moe@ufl.edu', password }, ['member', 'treasurer']);
  await teammate(page, 'ben@ufl.edu', 'Ben Ortiz');
  await teammate(page, 'bella@ufl.edu', 'Bella Ruiz');
  await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-971', 'Busbars', 'Approved', ${SEASON}, 'Moe Mentions')`);
  await open(page, '/orders/#/requests/SG27-971', '.os-record-activity textarea');
  const box = page.locator('.os-record-activity .rt-area');
  const kept = page.locator('.os-record-activity textarea');   // what's saved (shared/rich-text.js)
  await box.click();
  await page.keyboard.type('Thanks @be', { delay: 40 });
  const list = page.locator('.os-mentions .pm-pick-opt');
  await expect(list).toHaveCount(2);
  await expect(box).toBeFocused();
  await shot(page, 'mentions');
  await page.keyboard.type('n o', { delay: 40 });
  await expect(list).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(kept).toHaveValue('Thanks @Ben Ortiz');   // (the space after the name is in the box: see below)
  await page.keyboard.type('for x@y.com and @bel');
  await page.keyboard.press('Escape');               // not a mention after all: the text stays as typed
  await expect(list).toHaveCount(0);
  await expect(kept).toHaveValue('Thanks @Ben Ortiz for x@y.com and @bel');

  await page.keyboard.press('Control+k');
  await page.locator('.os-pal input').fill('ortiz');
  await page.locator('.os-pal-row', { hasText: 'Ben Ortiz' }).click();
  await expect(page).toHaveURL(/people\/#\/people\//);
  await expect(page.locator('h1')).toContainText('Ben Ortiz');
  expect(problems).toEqual([]);
});

test('several items typed one after another all go in', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Quinn Quick', email: 'quinn@ufl.edu', password }, ['admin']);
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const { error } = await supabase.rpc('pm_save_project', { p_id: null, p: { name: 'Battery', key: 'QCK' } });
    if (error) throw new Error(error.message);
  });
  await open(page, '/projects/#/projects/p/QCK/list', '.pm-qa input[type="text"]');
  await page.locator('.pm-qa input[type="text"]').first().click();
  for (const t of ['First thing', 'Second thing', 'Third thing']) {
    await page.keyboard.type(t);
    await page.keyboard.press('Enter');
    await expect(page.locator('.pm-table')).toContainText(t);
    await expect(page.locator('.pm-qa input[type="text"]').first()).toBeFocused();
  }
  const made = await sql(page, `select title from pm_items order by created_at`);
  expect((made.rows || made).map((r) => r.title)).toEqual(['First thing', 'Second thing', 'Third thing']);
  expect(problems).toEqual([]);
});

test('Create → Work item says why when there is no Space to add to', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Nia Nospace', email: 'nia@ufl.edu', password }, ['member']);
  await open(page, '/projects/', '.os-create-btn');
  await createFromMenu(page, '?create=1');
  await expect(page.getByText("You can't add items to any Space yet")).toBeVisible();
  expect(problems).toEqual([]);
});

test('Help tells a guest what happens next', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Gia Guest', email: 'gia@ufl.edu', password });
  await open(page, '/orders/#/help', '#help-waiting');
  await expect(page.locator('#help-waiting')).toContainText('accept');
  expect(problems).toEqual([]);
});

test.describe('phone and laptop layout', () => {
  test('the new order form fits a phone, with a search button on top; the batch list shows what each order is', async ({ page }) => {
    const problems = await watch(page);
    await signUp(page, { name: 'Pat Phone', email: 'pat@ufl.edu', password }, ['member', 'treasurer']);
    for (const [no, title] of [['SG27-981', 'Motor bearings'], ['SG27-982', 'Aero tape']]) {
      await sql(page, `insert into requests (request_number, title, status, season, requester) values ('${no}', '${title}', 'Approved', ${SEASON}, 'Pat Phone')`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/orders/#/new', '#items-body tr');
    await shot(page, 'new-order-phone');
    const wide = await page.evaluate(() => [...document.querySelectorAll('#app *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && e.offsetParent && !e.closest('.table-wrap:not(.flat), .os-subnav')).map((e) => `${e.tagName}#${e.id}.${e.className}`).slice(0, 8));
    expect(wide).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('[data-os-find]').click();
    await expect(page.locator('.os-pal input')).toBeFocused();
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, '/orders/#/treasurer', '#batch');
    await page.locator('#batch > summary').click();
    const row = page.locator('.batch-row', { hasText: 'Motor bearings' });
    await expect(row).toBeVisible();
    await shot(page, 'batch');
    expect((await row.locator('input[type="checkbox"]').first().boundingBox()).width).toBeLessThan(30);
    expect(problems).toEqual([]);
  });
});
