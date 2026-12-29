/** How Workbench shows its work (docs/look.md): the board's cards, an empty Space, and an item's page. The Space: workbenchSpace.mjs. */
import { test, expect } from '@playwright/test';
import { watch, open, sql } from './helpers.mjs';
import { packSpace, lookAs, shots } from './workbenchSpace.mjs';

test.setTimeout(420_000);

test('board cards say what matters: late, waiting, steps, a picture; asked for once for the whole board', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { item, person } = await packSpace(page);
  const card = (title) => page.locator('.kcard', { has: page.getByRole('link', { name: title, exact: true }) });
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/PACK/board', '.kcard');

  // late: a red edge and the days; its steps; High; its own picture
  const bar = card('Busbar drawing');
  await expect(bar).toHaveClass(/is-overdue/);
  await expect(bar).toContainText('2 days late');
  await expect(bar.locator('.os-ring')).toHaveAttribute('aria-label', '2 of 4 steps done');
  await expect(bar.getByRole('button', { name: /change priority/ })).toHaveText('High');
  await expect.poll(() => bar.locator('.pm-card-cover').evaluate((i) => i.naturalWidth)).toBe(480);
  // what holds a card up, in words
  await expect(card('Assemble module 5').locator('.pm-card-band')).toHaveText('After Busbar drawing');
  await expect(card('Order fuse holders').locator('.pm-card-band.is-blocked')).toHaveText('Waiting on: the supplier\'s price, until Friday');
  // finished: no edge, no picture, only the date it was due
  await expect(card('Sort the cells by capacity')).not.toHaveClass(/is-overdue/);
  await expect(card('Sort the cells by capacity')).not.toContainText('late');
  await shots(page, 'wb-01');

  // its buttons are there for the mouse and for the keyboard
  await bar.hover();
  await expect(bar.locator('.pm-card-tools')).toHaveCSS('opacity', '1');
  await expect(bar.locator('.pm-keylink')).toHaveText(item['Busbar drawing'].key);
  await page.mouse.move(2, 2);
  await expect(bar.locator('.pm-card-tools')).toHaveCSS('opacity', '0');
  await bar.locator('.kcard-name').focus();
  await expect(bar.locator('.pm-card-tools')).toHaveCSS('opacity', '1');
  // the parent still narrows the board to what's under it
  await bar.locator('[data-parent-filter]').click();
  await expect(card('Order fuse holders')).toHaveCount(0);
  await expect(bar).toBeVisible();

  // pictures can be left off
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/PACK/board', '.pm-card-cover');
  await page.locator('.pm-tbar .pm-more > summary, .pm-tbar [aria-label="More"]').first().click();
  await page.locator('[data-board-settings]').click();
  await page.locator('dialog [name="show_pictures"]').uncheck();
  await page.locator('dialog [type="submit"]').click();
  await expect(bar).toBeVisible();
  await expect(page.locator('.pm-card-cover')).toHaveCount(0);

  // someone who may only look: the same cards, nothing to press on them
  await sql(page, `update pm_projects set team_role_id = pmx_level(id, 'viewer') where key = 'PACK'`);
  await lookAs(page, person.mel);
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/PACK/board', '.kcard');
  await expect(card('Assemble module 5').locator('.pm-card-band')).toHaveText('After Busbar drawing');
  await expect(page.locator('[data-card-move], .kcard[draggable]')).toHaveCount(0);
  expect(problems).toEqual([]);
});
