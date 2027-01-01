/**
 * Phone width (390px): two-line lists and their Filter sheet (Workbench, Requests, Solar Evals), the alumni hub's tabs, Events → Stats filters, Admin role boxes.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

test.use({ viewport: { width: 390, height: 844 } });

test('on a phone: nothing covers a label, no tab hides off the edge, filters sit in one menu', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Pia Phone', email: 'pia-phone@ufl.edu', password: 'fake-only-phone-pass-1' }, ['admin', 'coordinator']);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await sql(page, `insert into requests (request_number, title, status, season, requester, needed_by) values ('SG27-951', 'Phone wire', 'Approved', ${season}, 'Pia Phone', current_date + 9)`);

  // Orders → Requests: title and total on one line; status, needed-by and requester on the next; nothing overlaps
  await open(page, '/orders/#/requests', 'tr[data-href]');
  const row = page.locator('tr[data-href]').first();
  const box = (sel) => row.locator(sel).boundingBox();
  const [title, total, status, by, who] = [await box('.title-link'), await box('td[data-col="total"]'), await box('td[data-col="status"]'), await box('td[data-col="needed_by"]'), await box('td[data-col="requester"]')];
  expect(total.x).toBeGreaterThanOrEqual(title.x + title.width - 1);
  expect(Math.abs(total.y - title.y)).toBeLessThan(12);
  for (const b of [status, by, who]) expect(b.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
  expect(by.x).toBeGreaterThanOrEqual(status.x + status.width - 1);
  expect(who.x).toBeGreaterThanOrEqual(by.x + by.width - 1);
  expect((await row.boundingBox()).height).toBeLessThan(100);

  // People: one short row per person, nothing off the side of the screen
  await open(page, '/people/#/people', '[data-edit]');
  const edit = await page.locator('[data-edit]').first().boundingBox();
  expect(edit.x + edit.width).toBeLessThanOrEqual(page.viewportSize().width);

  // Events → Stats: the semester in view, the rest in Filter ▾
  await open(page, '/events/#/events/stats', '.ev-stats-filters');
  const filter = page.locator('.ev-stats-filters .list-filter');
  await expect(page.locator('.ev-stats-filters select[name="semester"]')).toBeVisible();
  await expect(page.locator('.ev-stats-filters input[name="from"]')).toBeHidden();
  await filter.locator('summary').click();
  const [menu, tabs] = [await page.locator('.ev-stats-pop').boundingBox(), await page.locator('.os-tabs').boundingBox()];
  expect(menu.y + menu.height, 'the menu ends above the tabs along the bottom, so Reset can be tapped').toBeLessThanOrEqual(tabs.y);
  await page.locator('.ev-stats-filters input[name="noIsExcused"]').uncheck();
  await expect(filter.locator('summary')).toContainText('Filter · 1');
  await page.locator('.ev-stats-filters [data-reset]').click();
  await expect(page.locator('.ev-stats-filters .list-filter summary')).toHaveText(/^Filter\s*▾$/);

  // Alumni hub (as a team member who can manage it): every tab is on screen or under "More ▾"
  await open(page, '/sgaa/?fake', '#sgaa-nav');
  const nav = page.locator('#sgaa-nav');
  await expect(nav.locator('.nav-more')).toBeVisible();
  expect(await nav.evaluate((n) => n.scrollWidth <= n.clientWidth + 1)).toBe(true);
  await nav.locator('.nav-more-btn').click();
  await expect(nav.locator('.nav-more-pop a', { hasText: 'Events' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('on a phone: one Filter button opens the filters from the bottom, in all three apps', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Finn Filter', email: 'finn-filter@ufl.edu', password: 'fake-only-phone-pass-2' }, ['admin', 'ce']);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-961', 'Fuse holders', 'Approved', ${season}, 'Finn Filter'), ('SG27-962', 'Brake lines', 'Submitted', ${season}, 'Finn Filter')`);
  await page.evaluate(async () => {   // as the signed-in person
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(error.message);
      return data;
    };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'PHN', name: 'Phone Space' } });
    const { data: types } = await supabase.from('pm_types').select('id, level').eq('project_id', space.id).eq('level', 1);
    for (const title of ['Fuse study with a title that is far too long for one line of a phone', 'Lid test'])
      await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, title, type_id: types[0].id } });
  });
  await sql(page, `update pm_items set owner_id = (select id from profiles where email = 'finn-filter@ufl.edu') where title = 'Lid test'`);
  await sql(page, `insert into evals (template_id, template_label, rubric, member_name, semester, division, subsystem, evaluator_id, status, kind, type_id, type_settings)
    select t.id, t.label, t.rubric, w.n, w.s, 'Electrical', 'BMS', (select id from profiles where email = 'finn-filter@ufl.edu'), w.st, 'ce', 'member', (select settings from eval_types where id = 'member')
    from (select * from eval_templates where track_id = 'master' order by created_at desc limit 1) t, (values ('Ana One', 'Fall 2026', 'draft'), ('Ben Two', 'Spring 2027', 'final')) w(n, s, st)`);
  const sheet = page.locator('.fs-body');
  const button = page.locator('.fs-open');
  const noSideways = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Workbench: two lines an item; the sheet stays open while choosing, though the page redraws after each choice
  await open(page, '/projects/#/projects/p/PHN/list', '.pm-rows tr[data-item]');
  const items = page.locator('.pm-rows tr[data-item]');
  await expect(items).toHaveCount(2);
  for (const h of await items.evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height))) expect(h).toBeLessThan(90);
  await noSideways();
  await expect(sheet).toBeHidden();
  await button.click();
  await expect(sheet).toBeVisible();
  await sheet.locator('[data-f="owner"]').selectOption('me');
  await expect(items).toHaveCount(1);
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.fs-done')).toHaveText('Show 1 item');
  await sheet.locator('[data-f="category"]').selectOption('open');
  await sheet.locator('.fs-done').click();
  await expect(sheet).toBeHidden();
  await expect(button).toHaveText('Filter · 1');
  await button.click();
  await sheet.locator('[data-fs-clear]').click();
  await expect(items).toHaveCount(2);
  await expect(button).toHaveText('Filter');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  // search works beside the button, and keeps the cursor
  await page.locator('.fs-row input[type="search"]').pressSequentially('lid');
  await expect(items).toHaveCount(1);
  await expect(page.locator('.fs-row input[type="search"]')).toBeFocused();
  await page.locator('.fs-row input[type="search"]').fill('');
  await expect(items).toHaveCount(2);
  // tick boxes only after "Select"
  await expect(page.locator('.pm-rows [data-item] .pm-sel-cell').first()).toBeHidden();
  await page.locator('[data-picking]').click();
  await page.locator('.pm-rows [data-item] .pm-sel-cell input').first().check();
  await expect(page.locator('.pm-bulkbar')).toBeVisible();
  await page.locator('[data-picking]').click();
  await expect(page.locator('.pm-bulkbar')).toBeHidden();

  // Requests: Sort by is in the sheet too
  await open(page, '/orders/#/requests', 'tr[data-href]');
  await button.click();
  await sheet.locator('[data-filter="status"]').selectOption('Approved');
  await expect(page.locator('tr[data-href]')).toHaveCount(1);
  await expect(sheet.locator('.fs-done')).toHaveText('Show 1 request');
  await sheet.locator('[data-fs-clear]').click();
  await expect(page.locator('tr[data-href]')).toHaveCount(2);
  await sheet.locator('[data-list-group]').selectOption('');
  await sheet.locator('[data-sort-select]').selectOption('title:asc');
  await sheet.locator('.fs-done').click();
  await expect(page.locator('tr[data-href] .title-link')).toHaveText(['Brake lines', 'Fuse holders']);
  await noSideways();

  // Solar Evals
  await open(page, '/evals/?fake#/evals', '.ev-rows tbody tr');
  await expect(page.locator('.ev-rows tbody tr')).toHaveCount(2);
  await button.click();
  await sheet.locator('#fSt').selectOption('draft');
  await expect(page.locator('.ev-rows .ev-who')).toHaveText([/Ana One/]);
  await expect(sheet).toBeVisible();
  await sheet.locator('.fs-done').click();
  await expect(button).toHaveText('Filter · 1');
  await noSideways();

  // on a wider screen the toolbar is back as it was
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(button).toBeHidden();
  await expect(page.locator('.view-bar .view-menu > summary')).toContainText('View: 1 filter');
  await expect(page.locator('.view-bar #fQ')).toBeVisible();
  expect(problems).toEqual([]);
});

test('Today on a phone: what is waiting keeps its whole title and reason, with its buttons under them', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tess Today', email: 'tess-today@ufl.edu', password: 'fake-only-phone-pass-4' }, ['admin', 'treasurer']);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-971', 'Fuse holders', 'Approved', ${season}, 'Tess Today')`);
  await sql(page, `insert into requests (request_number, title, status, season, requester, created_by) select 'SG27-97' || g, 'Draft of a rather long list of small things for the battery box ' || g, 'Draft', ${season}, 'Tess Today', (select id from profiles where email = 'tess-today@ufl.edu') from generate_series(2, 3) g`);
  await open(page, '/', '#inbox .today-wait');
  const cut = await page.locator('#inbox .today-wait').evaluateAll((rows) => rows.flatMap((r) => ['.today-title', '.today-meta'].map((c) => r.querySelector(c))).filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent));
  expect(cut).toEqual([]);
  const [title, button] = await Promise.all(['.today-title', '.today-acts .btn'].map((c) => page.locator(`#inbox .today-line ${c}`).first().boundingBox()));
  expect(button.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(problems).toEqual([]);
});
