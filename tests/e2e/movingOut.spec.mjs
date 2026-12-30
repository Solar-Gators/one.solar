/**
 * "Move to another Space" on an item's page (169): offered to whoever runs the Space and to whoever created the item, not to the
 * other people who work there, and it moves the item. The rule itself is the database's (spaces.test.mjs).
 */
import { test, expect } from '@playwright/test';
import { watch, open, sql } from './helpers.mjs';
import { packSpace, lookAs, shots } from './workbenchSpace.mjs';

test('moving an item to another Space is offered only to people who may do it', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const { space, item, person } = await packSpace(page);
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const made = await supabase.rpc('pm_save_project', { p_id: null, p: { key: 'OTHER', name: 'Other Space' } });
    if (made.error) throw new Error(made.error.message);
  });
  // Mel works in both Spaces, owns "Assemble module 5" and created "Pick a paint"
  await sql(page, `insert into pm_members (project_id, user_id, role_id) select project_id, $1, id from pm_roles where key = 'contributor' and project_id in (select id from pm_projects where key in ('PACK', 'OTHER'))`, [person.mel]);
  await sql(page, 'update pm_items set created_by = $1 where id = $2', [person.mel, item['Pick a paint'].id]);
  await sql(page, 'update pm_items set created_by = $1 where project_id = $2 and created_by is null', [person.lee, space]);

  const menuOf = async (title) => {
    await page.goto('about:blank');
    await open(page, `/projects/#/projects/item/${item[title].key}`, '[data-feed]');
    await page.locator('details.pm-more > summary[aria-label="More"]').click();
    await expect(page.locator('.pm-more-pop [data-copy-link]')).toBeVisible();
    return page.locator('.pm-more-pop [data-move-project]');
  };
  await expect(await menuOf('Assemble module 5')).toHaveCount(1);   // Lee runs the Space

  await lookAs(page, person.mel);
  await expect(await menuOf('Assemble module 5')).toHaveCount(0);   // Mel owns it, but anyone who works there can say that
  await shots(page, 'someone-elses');
  const move = await menuOf('Pick a paint');
  await expect(move).toHaveCount(1);
  await move.click();
  await expect(page.locator('dialog #mv-type option')).not.toHaveCount(0);
  await page.locator('dialog [type=submit]').click();
  await expect.poll(async () => (await sql(page, 'select key from pm_items where id = $1', [item['Pick a paint'].id]))[0].key).toMatch(/^OTHER-\d+$/);
  expect(problems).toEqual([]);
});
