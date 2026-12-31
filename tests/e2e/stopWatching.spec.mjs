/** Workbench: Stop watching on a row of My work, several at once with one Undo, and in a List for somebody who may not change the items. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';
import { lookAs, shots } from './workbenchSpace.mjs';

test('Stop watching: one row, several with Undo, and without the right to change the items', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, { name: 'Ada Admin', email: 'stop-ada@ufl.edu', password: ['fake', 'only', 'stop', '1'].join('-') }, ['member', 'admin']);
  await sql(page, `insert into org_divisions (name) values ('Electrical')`);
  await sql(page, `insert into org_subsystems (division_id, name) select id, 'Battery' from org_divisions where name = 'Electrical'`);
  const [{ id: space, key }] = await sql(page, `select p.id, p.key from pm_projects p join org_subsystems o on o.id = p.subsystem_id where o.name = 'Battery'`);
  const [{ id: mel }] = await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), 'stop-mel@ufl.edu', 'x', '{"full_name": "Mel Member"}') returning id`);
  const [{ id: ada }] = await sql(page, `select id from profiles where email = 'stop-ada@ufl.edu'`);
  await sql(page, `update profiles set accepted_at = now()`);
  await sql(page, `insert into profile_roles (user_id, role) values ($1, 'member') on conflict do nothing`, [mel]);
  // eight open items of Ada's: Mel helps with the first and watches the first six; the seventh, finished, is watched too
  const names = ['Pack harness', 'Weld module 3', 'Busbar covers', 'Fuse box lid', 'Cell holders', 'Contactor mount', 'Old test strips', 'Label the pack'];
  await sql(page, `insert into pm_items (project_id, type_id, status_id, category, seq, key, title, priority, owner_id, updated_at)
    select $1, t.id, s.id, s.category, x.n, $2 || '-' || x.n, x.title, 'medium', $4, now() - x.n * interval '1 minute' from unnest($3::text[]) with ordinality x(title, n), (select id, workflow_id from pm_types where project_id = $1 and level = 1 order by sort limit 1) t
    join lateral (select id, category from pm_statuses where workflow_id = t.workflow_id order by sort limit 1) s on true`, [space, key, names, ada]);
  await sql(page, `update pm_items i set status_id = s.id, category = 'done', completed_at = now() from pm_types t join pm_statuses s on s.workflow_id = t.workflow_id and s.category = 'done' where i.title = 'Old test strips' and t.id = i.type_id`);
  await sql(page, `insert into pm_people (item_id, user_id, kind, project_id) select id, u, 'watch', project_id from pm_items, unnest(array[$1, $2]::uuid[]) u where project_id = $3 and seq <= 7`, [mel, ada, space]);
  const watching = async (who) => (await sql(page, `select i.title from pm_people w join pm_items i on i.id = w.item_id where w.user_id = $1 and w.kind = 'watch' order by i.seq`, [who])).map((r) => r.title);
  const toast = page.locator('.os-toast'), bar = page.locator('.pm-bulkbar'), tab = page.locator('[data-mw-tab=watching]');
  const row = (title) => page.locator('[data-mw-pane=watching] tr', { hasText: title });

  await lookAs(page, mel);
  await page.goto('about:blank');
  await open(page, '/projects/#/projects', '[data-mw-tab=watching]');
  await expect(tab).toContainText('6');
  await shots(page, 'my-work-row', { full: true });

  // one row, and back
  await row('Weld module 3').getByRole('button', { name: 'Stop watching Weld module 3' }).click();
  await expect(toast).toContainText('You stopped watching "Weld module 3".');
  await expect(toast).not.toContainText('still get messages');
  await expect(tab).toContainText('5');
  await expect(row('Weld module 3')).toHaveCount(0);
  await expect(page.locator('[data-unwatch]:focus')).toHaveAttribute('aria-label', 'Stop watching Busbar covers');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toContainText('You\'re watching "Weld module 3" again.');
  await expect(tab).toContainText('6');

  // all of them: nothing here is Mel's to change, so the bar offers only this
  await page.locator('[data-picking]').click();
  await page.locator('[data-mw-pane=watching] [data-select-all]').check();
  await expect(bar).toContainText('6 selected');
  await expect(bar.locator('[data-b=unwatch]')).toBeVisible();
  await expect(bar.locator('[data-b=status], [data-b=owner], [data-b=due], [data-b=priority], [data-b=more], [data-b=archive]')).toHaveCount(0);
  await shots(page, 'my-work-select');
  await sql(page, `delete from pm_people where user_id = $1 and kind = 'watch' and item_id = (select id from pm_items where title = 'Cell holders')`, [mel]);   // stopped in another window meanwhile
  await sql(page, `insert into pm_people (item_id, user_id, kind, project_id) select id, $1, 'collab', project_id from pm_items where title = 'Pack harness'`, [mel]);
  await bar.locator('[data-b=unwatch]').click();
  await expect(toast).toContainText('You stopped watching 5 items. You still get messages about 1 of them, because you own or help with it. 1 other wasn\'t watched.');
  await expect(tab).toHaveCount(0);
  await expect(bar).toBeHidden();
  expect(await watching(mel)).toEqual(['Old test strips']);
  expect(await watching(ada)).toEqual(names.slice(0, 7));   // nobody else's
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toContainText('You\'re watching 5 items again.');
  expect(await watching(mel)).toEqual(names.filter((n) => !['Cell holders', 'Label the pack'].includes(n)));

  // a List in a Space Mel only looks at: the boxes are there because some are watched, and only this is offered
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/p/${key}/list`, '[data-select-all]');
  await page.locator('tr[data-item]', { hasText: 'Label the pack' }).locator('[data-select]').check();
  await expect(bar).toContainText('1 selected');
  await expect(bar.locator('.btn:visible')).toHaveCount(0);   // not watched: nothing to offer
  await page.locator('tr[data-item]', { hasText: 'Busbar covers' }).locator('[data-select]').check();
  await expect(bar.locator('.btn:visible')).toHaveText(['Stop watching']);
  await shots(page, 'list-no-rights');
  await bar.locator('[data-b=unwatch]').click();
  await expect(toast).toContainText('You stopped watching "Busbar covers". 1 other wasn\'t watched.');
  expect(await watching(mel)).not.toContain('Busbar covers');
  // the item's own page says the same
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/item/${key}-3`, '[data-watch-me]');
  await expect(page.locator('[data-watch-me]')).toHaveText('Watch');
  await sql(page, `delete from pm_people where user_id = $1 and kind = 'watch'`, [mel]);
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/p/${key}/list`, 'tr[data-item]');
  await expect(page.locator('[data-select-all], [data-select]')).toHaveCount(0);   // watches nothing here: no boxes, as before

  // somebody who may change them has everything
  await lookAs(page, ada);
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/p/${key}/list`, '[data-select-all]');
  await page.locator('[data-select-all]').check();
  await expect(bar.locator('.btn:visible')).toHaveText(['Status', 'Owner', 'Due date', 'Priority', 'More…', 'Stop watching', 'Archive']);
  await shots(page, 'list-editor');
  expect(problems).toEqual([]);
});
