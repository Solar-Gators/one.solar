/** Workbench: Undo after changing several items (each gets what it had, one changed since is left), and My work keeps its grouping. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

test('several items changed or archived come back with Undo; My work stays grouped as it was', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, { name: 'Una Undo', email: 'una-undo@ufl.edu', password: 'fake-only-undo-1' }, ['member', 'admin']);
  await sql(page, `insert into org_divisions (name) values ('Undo')`);
  await sql(page, `insert into org_subsystems (division_id, name) select id, 'Second thoughts' from org_divisions where name = 'Undo'`);
  const [{ id, key }] = await sql(page, `select p.id, p.key from pm_projects p join org_subsystems o on o.id = p.subsystem_id where o.name = 'Second thoughts'`);
  await sql(page, `insert into pm_items (project_id, type_id, status_id, category, seq, key, title, priority, owner_id)
    select $1, t.id, s.id, s.category, 900 + n, $2 || '-' || (900 + n), 'Part ' || n, (array['low', 'medium', 'urgent'])[1 + n % 3], (select id from profiles where email = 'una-undo@ufl.edu')
    from generate_series(1, 6) n, (select id, workflow_id from pm_types where project_id = $1 and level = 1 order by sort limit 1) t
    join lateral (select id, category from pm_statuses where workflow_id = t.workflow_id order by sort limit 1) s on true`, [id, key]);
  await sql(page, `update pm_items set parent_id = (select id from pm_items where key = $1 || '-901'), archived_at = case when key = $1 || '-903' then now() end where key in ($1 || '-902', $1 || '-903')`, [key]);
  const read = async (what) => (await sql(page, `select key, ${what} v from pm_items where project_id = $1 and seq > 900 order by seq`, [id])).map((r) => r.v);
  const toast = page.locator('.os-toast'), bar = page.locator('.pm-bulkbar');
  const tickAll = async () => { await page.locator('[data-select-all]').check(); await expect(bar).toContainText('5 selected'); };
  const was = await read('priority');

  await open(page, `/projects/#/projects/p/${key}/list`, '[data-select-all]');
  await tickAll();
  await bar.locator('[data-b=priority]').click();
  await page.locator('.pm-pick-opt', { hasText: 'High' }).click();
  await expect(page.locator('dialog[open]')).toContainText('you can undo it afterwards');
  await page.locator('dialog[open] [data-submit]').click();
  await expect(toast).toContainText('Changed 5 items');
  // someone else changes one of them before Undo
  await sql(page, `update pm_items set version = version + 1, title = 'Part 6, renamed' where key = $1`, [`${key}-906`]);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toContainText('Put back 4 items');
  await expect(toast).toContainText(`left as it is: ${key}-906`);
  expect(await read('priority')).toEqual([...was.slice(0, 5), 'high']);

  await tickAll();
  await bar.locator('[data-b=archive]').click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Archive' }).click();
  await page.locator('dialog[open] [data-submit]').click();
  await expect(toast).toContainText('Changed 5 items');
  expect(await read('archived_at is null')).toEqual([false, false, false, false, false, false]);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toContainText('Put back');
  expect(await read('archived_at is null')).toEqual([true, true, false, true, true, true]);   // 903 was archived before
  await expect(page.locator('#app')).toContainText('Part 5');

  await open(page, '/projects/#/projects', '#mw-group');
  await page.locator('#mw-group').selectOption('project');
  await expect(page.locator('.pm-mine-group')).toContainText('Second thoughts');
  await page.reload();
  await expect(page.locator('#mw-group')).toHaveValue('project');
  await expect(page.locator('.pm-mine-group')).toContainText('Second thoughts');
  expect(problems).toEqual([]);
});
