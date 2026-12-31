/** Back to Workbench's front page from anywhere in it, by its name at the top or "‹ Workbench", and back to the same spot. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, still } from './helpers.mjs';

test('the name at the top left, the side menu, "‹ Workbench" in a narrow window; Back keeps the place; cards stay whole at 814 px', async ({ page }) => {
  test.setTimeout(480000);
  page.setDefaultTimeout(30000);
  const problems = await watch(page);
  const hash = () => new URL(page.url()).hash;
  await signUp(page, { name: 'Bo Lander', email: 'wbk-bo@ufl.edu', password: ['wbk', 'fake', 'e2e', '4'].join('-') }, ['admin']);
  await sql(page, `insert into org_divisions (id, name) values ('00000000-0000-4000-8000-0000000000b1', 'BK Power')`);
  await sql(page, `insert into org_subsystems (division_id, name) values ('00000000-0000-4000-8000-0000000000b1', 'BK Pack')`);
  const [{ id, key }] = await sql(page, `select id, key from pm_projects where name = 'BK Pack'`);
  await sql(page, `insert into pm_items (project_id, key, seq, title, type_id, status_id, category, priority, owner_id, due_date, rank)
    select $1, $2 || '-' || (100 + n)::text, 100 + n, 'Job ' || n, t.id, s.id, 'todo', 'urgent', p.id, current_date + n, n
    from generate_series(1, 30) n, profiles p, pm_types t join pm_statuses s on s.workflow_id = t.workflow_id and s.category = 'todo'
    where p.email = 'wbk-bo@ufl.edu' and t.project_id = $1 and t.level = 1 and not t.is_milestone and t.archived_at is null
      and t.id = (select id from pm_types where project_id = $1 and level = 1 and not is_milestone and archived_at is null order by sort limit 1)`, [id, key]);

  // a laptop: the name in the top bar, and the side menu
  await page.setViewportSize({ width: 1366, height: 700 });
  for (const link of ['.topbar a.brand-app', '.os-app[data-app-id="projects"] > a.os-row']) {
    await open(page, `/projects/#/projects/p/${key}/overview`, '.pm-tabs');
    await expect(page.locator('.pm-up')).toBeHidden();
    await page.locator(link).click();
    await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
    expect(hash()).toBe('#/projects');
  }

  // my own subsystem: a row under My work from the next page on, lit in its Space; one row is lit at a time, also after a link
  const lit = () => page.evaluate(() => [...document.querySelectorAll('.os-places [aria-current="page"]')].map((a) => a.title));
  await expect(page.locator('.os-groups')).toHaveCount(0);
  await sql(page, `insert into person_org (user_id, division_id, subsystem_id, main) select p.id, s.division_id, s.id, true from profiles p, org_subsystems s where p.email = 'wbk-bo@ufl.edu' and s.name = 'BK Pack'`);
  await page.reload();
  await page.locator('.os-groups a', { hasText: 'BK Pack' }).click();
  await expect(page.locator('.kcard').first()).toBeVisible();
  expect(hash()).toBe(`#/projects/p/${key}`);
  expect(await lit()).toEqual(['BK Pack: its Space in Workbench']);
  await page.locator('.os-places a', { hasText: 'My work' }).click();
  await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
  expect(await lit()).toEqual(['My work']);

  // Back: where I was in the list
  await page.locator('.pm-lines a', { hasText: 'Job 29' }).first().scrollIntoViewIfNeeded();
  const [y] = await still(page, () => scrollY);
  expect(y).toBeGreaterThan(300);
  await page.locator('.pm-lines a', { hasText: 'Job 29' }).first().click();
  await expect(page.locator('.pm-item')).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y - 5);

  // a narrow window: "‹ Workbench" over the Space, "‹ BK Pack" over an item, and whole cards
  await page.setViewportSize({ width: 814, height: 700 });
  await open(page, `/projects/#/projects/p/${key}`, '.kcard');
  const cut = () => page.evaluate(() => [...document.querySelectorAll('.kcard')].slice(0, 5).flatMap((c) => {
    const box = c.getBoundingClientRect(), left = c.querySelector('.pm-card-foot > span').getBoundingClientRect();
    return [...[...c.querySelectorAll('.pm-card-foot *')].filter((n) => n.getBoundingClientRect().right > box.right), ...(left.height > 30 ? ['the icon and the number are on lines of their own'] : [])];
  }).length);
  await expect.poll(cut).toBe(0);   // once the letters are in and everything has its place
  await page.evaluate((k) => { location.hash = `#/projects/item/${k}-101`; }, key);
  await expect(page.locator('.pm-item')).toBeVisible();
  await expect(page.locator('.pm-up')).toHaveCount(0);
  await page.getByRole('link', { name: '‹ BK Pack' }).click();
  await expect(page.locator('.kcard').first()).toBeVisible();
  await page.getByRole('link', { name: '‹ Workbench' }).click();
  await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
  expect(problems).toEqual([]);
});
