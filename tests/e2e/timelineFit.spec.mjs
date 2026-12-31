/** The Timeline fits its room though the side menu takes room after it's drawn, and finished work never says it's blocked. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

test('"Everything shown" is all on the screen; a finished item that was blocked doesn\'t say so', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await signUp(page, { name: 'Tia Lines', email: 'tf-tia@ufl.edu', password: ['tf', 'fake', 'e2e', '9'].join('-') }, ['admin']);
  await sql(page, `insert into org_divisions (id, name) values ('00000000-0000-4000-8000-0000000000f1', 'TF Power')`);
  await sql(page, `insert into org_subsystems (division_id, name) values ('00000000-0000-4000-8000-0000000000f1', 'TF Pack')`);
  const [{ id, key }] = await sql(page, `select id, key from pm_projects where name = 'TF Pack'`);
  for (const [n, title, category, from, to] of [[1, 'Weld cells', 'done', -40, -20], [2, 'Drill box', 'todo', -10, 5], [3, 'Paint box', 'todo', 40, 70]]) {
    await sql(page, `insert into pm_items (project_id, key, seq, title, type_id, status_id, category, start_date, due_date, blocked, blocked_reason, completed_at, rank)
      select $1, $2 || '-' || $3::text, $3::int, $4, t.id, s.id, $5, current_date + $6::int, current_date + $7::int, true, 'paint from the shop', case when $5 = 'done' then now() end, $3::int
      from pm_types t join pm_statuses s on s.workflow_id = t.workflow_id and s.category = $5 where t.project_id = $1 and t.level = 1 and not t.is_milestone and t.archived_at is null order by t.sort, s.sort limit 1`, [id, key, n, title, category, from, to]);
  }

  await open(page, '/projects/#/projects/timeline', '.pm-g-bar');
  await expect(page.locator('.os-side')).toBeVisible();
  const off = () => page.evaluate(() => {
    const box = document.querySelector('.pm-gantt-wrap [data-scroll]');
    const edge = box.getBoundingClientRect().right + 1;
    return { more: box.scrollWidth - box.clientWidth, bars: [...box.querySelectorAll('.pm-g-bar')].filter((n) => n.getBoundingClientRect().right > edge).length };
  });
  const fits = () => expect.poll(off).toEqual({ more: 0, bars: 0 });
  await fits();
  // the menu taking its room after the chart is drawn, with the window the same size: folded, drawn, and back
  await page.locator('[data-os-collapse]').click();
  await page.reload();
  await expect(page.locator('.pm-g-bar').first()).toBeVisible();
  await fits();
  await page.locator('[data-os-collapse]').click();
  await page.waitForTimeout(1000);
  await fits();

  const says = async (path, row) => {
    await open(page, `/projects/#/projects/p/${key}${path}`, row);
    const at = (title) => page.locator(row, { hasText: title });
    await expect(at('Drill box')).toContainText(/Blocked|Waiting on|⛔/);
    await expect(at('Weld cells')).toBeVisible();
    await expect(at('Weld cells')).not.toContainText(/Blocked|Waiting on|⛔/);
  };
  await says('/board', '.kcard');
  await says('/list?show=changed', 'tr[data-item]');
  // the filters above the chart change what it shows: the whole car's, and a Space's
  await sql(page, `update pm_items set owner_id = (select id from profiles where email = 'tf-tia@ufl.edu'), priority = 'high' where title = 'Drill box'`);
  for (const where of ['timeline', `p/${key}/timeline`]) {
    await open(page, `/projects/#/projects/${where}`, '.pm-g-bar');
    const row = (title) => page.locator('.pm-g-label', { hasText: title });
    const only = async (f, value, shown, gone) => {
      const box = page.locator(`.pm-g-filters [data-f="${f}"]`);
      if (['category', 'type', 'priority'].includes(f) && !(await box.isVisible())) await page.locator('.pm-g-filters .pm-filter-pop > summary').click();
      await (f === 'q' ? box.fill(value) : box.selectOption(value));
      await expect(row(gone)).toHaveCount(0);
      await expect(row(shown)).toBeVisible();
      await page.locator('.pm-g-filters [data-clear-filters]').click();
      await expect(row(gone)).toBeVisible();
    };
    await page.locator('[data-filters-open]').click();
    await only('owner', 'me', 'Drill box', 'Paint box');
    await only('priority', 'high', 'Drill box', 'Paint box');
    await only('category', 'done', 'Weld cells', 'Paint box');
    await only('q', 'Paint box', 'Paint box', 'Drill box');
  }
  expect(problems).toEqual([]);
});
