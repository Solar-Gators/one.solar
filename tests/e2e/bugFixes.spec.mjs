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
  await open(page, '/projects/#/projects/p/QCK/list', '[data-first-item]');   // the first one has a button and the form; then there's a box in the list
  await page.locator('[data-first-item]').click();
  await page.locator('dialog[open] #pm-new-title').fill('The very first');
  await page.locator('dialog[open] [type="submit"]').first().click();
  await expect(page.locator('.pm-table')).toContainText('The very first');
  await page.locator('.pm-qa input[type="text"]').first().click();
  for (const t of ['First thing', 'Second thing', 'Third thing']) {
    await page.keyboard.type(t);
    await page.keyboard.press('Enter');
    await expect(page.locator('.pm-table')).toContainText(t);
    await expect(page.locator('.pm-qa input[type="text"]').first()).toBeFocused();
  }
  const made = await sql(page, `select title from pm_items order by created_at`);
  expect((made.rows || made).map((r) => r.title)).toEqual(['The very first', 'First thing', 'Second thing', 'Third thing']);
  expect(problems).toEqual([]);
});

test('with no Space to add to, there is no New item button, and the menu says why', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Nia Nospace', email: 'nia@ufl.edu', password }, ['member']);
  await open(page, '/projects/', '.os-create-btn');
  await expect(page.locator('.os-create-more')).toBeHidden();
  await page.locator('.os-create-btn', { hasText: 'Create' }).click();
  await expect(page.locator('.os-create-note')).toContainText("You can't add items to any Space yet");
  await expect(page.locator('.os-create-pop a:visible')).not.toHaveCount(0);
  await expect(page.locator('.os-create-pop a[href$="?create=1"]')).toBeHidden();
  expect(problems).toEqual([]);
});

test('one orange button: New item in the Space you are in, an arrow for the rest; New space on Spaces', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ona Button', email: 'ona@ufl.edu', password }, ['admin']);
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    for (const [key, name] of [['one', 'Space one'], ['two', 'Space two']]) await supabase.rpc('pm_save_project', { p_id: null, p: { key, name } });
  });
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  await open(page, '/projects/#/projects/p/TWO', '.os-create-btn:has-text("New item")');
  // the button at the top turns white when the page has an orange one of its own, so count what is orange
  const orange = () => page.locator('.btn-primary:visible:not(.os-create-more)').evaluateAll((all) => all.filter((n) => getComputedStyle(n).color === 'rgb(255, 255, 255)').length);
  await expect.poll(orange).toBe(1);
  await page.click('.os-create-btn');
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.locator('dialog[open] [name=title]').fill('Made from the top');
  await page.locator('dialog[open]').getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('.kcard')).toContainText('Made from the top');   // still on this Space's Board
  await expect(page).toHaveURL(/p\/TWO$/);
  // the arrow, with the keyboard: everything else, Report a problem included, and not "Work item" again
  await page.locator('.os-create-more').focus();
  await page.keyboard.press('Enter');
  const pop = page.locator('.os-create-pop');
  await expect(pop).toContainText('New request');
  await expect(pop).toContainText('Report a problem');
  await expect(pop.locator('a[href$="?create=1"], [data-os-create-main]').filter({ visible: true })).toHaveCount(0);
  await expect(pop.locator('a:focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.os-create-more')).toBeFocused();
  // a phone: the + in the middle offers New item here first
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('.os-tab-create').click();
  await expect(pop.locator('[role="menuitem"]:visible').first()).toHaveText(/New item\s*In Space two/);
  await pop.locator('[role="menuitem"]:visible').first().click();
  await expect(page.locator('dialog[open] [name=title]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 720 });
  // a page with nothing of its own to make keeps the plain menu
  await open(page, '/orders/#/export', '.os-create-btn');
  await expect(page.locator('.os-create-btn')).toHaveText('Create');
  await expect(page.locator('.os-create-more')).toBeHidden();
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
    await open(page, '/orders/#/treasurer', '#to-order .head-more > summary');
    await page.locator('#to-order .head-more > summary').click();
  await page.locator('#batch-open').click();
    const row = page.locator('.batch-row', { hasText: 'Motor bearings' });
    await expect(row).toBeVisible();
    await shot(page, 'batch');
    expect((await row.locator('input[type="checkbox"]').first().boundingBox()).width).toBeLessThan(30);
    expect(problems).toEqual([]);
  });
});

test('a red message can be read, light and dark: white on red', async ({ page }) => {
  await signUp(page, { name: 'Ria Reader', email: 'ria-reader@ufl.edu', password: 'correct-horse-9' }, ['member', 'admin']);
  await open(page, '/orders/', '#app h1');
  for (const theme of ['light', 'dark']) {
    const seen = await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
      const el = Object.assign(document.createElement('div'), { className: 'os-toast is-bad', textContent: 'Not saved.' });
      document.body.append(el);
      const c = getComputedStyle(el), out = [c.color, c.backgroundColor];
      el.remove();
      return out;
    }, theme);
    expect(seen, theme).toEqual(['rgb(255, 255, 255)', 'rgb(180, 35, 24)']);
  }
});
