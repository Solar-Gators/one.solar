/** The one row above boards and lists (orders/js/viewBar.js): everything the old rows had is in it or one click away, and the button says what is on. */
import { test, expect } from '@playwright/test';
import { watch, open } from './helpers.mjs';
import { packSpace } from './workbenchSpace.mjs';

test('View: every control of Board, List, Backlog, Calendar and Requests; what is on, by name; keyboard, saved views, links and the stand-up', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  await packSpace(page);
  await page.setViewportSize({ width: 1366, height: 620 });
  const button = page.locator('.view-menu > summary'), panel = page.locator('.view-panel');
  const at = (tab, ready = '.view-menu') => open(page, `/projects/#/projects/p/PACK/${tab}`, ready);
  /** In sight without the panel, then with it: all of it on the screen, or a scroll away in the panel. */
  const reach = async (row, inside) => {
    for (const s of row) await expect(page.locator(s).first(), s).toBeVisible();
    await button.click();
    for (const s of inside) { await panel.locator(s).first().scrollIntoViewIfNeeded(); await expect(panel.locator(s).first(), s).toBeInViewport(); }
    const box = await panel.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1366);
    expect(box.y + box.height).toBeLessThanOrEqual(620);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(button).toBeFocused();
  };
  const QUICK = ['[data-quick=mine]', '[data-quick=week]', '[data-quick=late]', '[data-quick=blocked]', '[data-quick=noowner]', '[data-quick=review]'];
  const FILTERS = ['[data-f=owner]', '[data-f=category]', '[data-f=type]', '[data-f=priority]', '[data-more-filters]'];
  const VIEWS = ['[data-view-pick]', '[data-view-new]'];

  await at('board');
  await reach([...QUICK, '[data-f=q]'], [...FILTERS, ...VIEWS, '[data-lane]', '[data-standup]', '[data-board-settings]', '[data-show-top]']);
  await at('list');
  await reach([...QUICK, '[data-f=q]', '.pm-tabs-row .pm-subtabs a:has-text("Backlog")'], [...FILTERS, ...VIEWS, '[data-sort]', '[data-tree]', '[data-columns]', '[data-csv]', '[data-show-archived]']);
  await at('backlog');
  await reach(['[data-f=q]', '[data-sprints-on]', '.pm-tabs-row .pm-subtabs a:has-text("Table")'], [...FILTERS, '[data-group]']);
  await at('calendar');
  await reach([...QUICK, '[data-f=q]', '[data-mode=month]', '[data-new-event]'], [...FILTERS, '[data-work]']);

  // "/" goes to the page's own search box; a page without one opens the site's search
  await at('board');
  await page.keyboard.press('/');
  await expect(page.locator('.view-bar [data-f=q]')).toBeFocused();
  await at('overview', '.pm-tabs');
  await expect(page.locator('#app input[type="search"]')).toHaveCount(0);
  await page.keyboard.press('/');
  await expect(page.locator('.os-pal input')).toBeFocused();
  await page.keyboard.press('Escape');

  // a choice draws the page again: the panel stays, the cursor too, and the button says it
  await at('board');
  await button.click();
  await panel.locator('[data-f=owner]').selectOption('me');
  await expect(button).toContainText('View: only mine');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-f=owner]')).toBeFocused();
  await panel.locator('[data-lane]').selectOption('priority');
  await expect(button).toContainText('View: only mine, by priority');
  // it is kept while you look at another page, and saved with a name
  await page.locator('.pm-tabs-row a', { hasText: 'Overview' }).click();
  await page.locator('.pm-tabs-row a', { hasText: 'Board' }).click();
  await expect(button).toContainText('View: only mine, by priority');
  await button.click();
  // the page drawing itself again (its data came in) leaves the open panel open
  await panel.evaluate((p) => { p.dataset.before = ''; dispatchEvent(new HashChangeEvent('hashchange', { oldURL: location.href, newURL: location.href })); });
  await expect(page.locator('.view-panel[data-before]')).toHaveCount(0);
  await expect(panel).toBeVisible();
  // the longest case, on two laptops: a quick button on and a long "View: …" still share one row, and the panel stays at the right
  await page.keyboard.press('Escape');
  await page.locator('[data-quick=late]').click();
  for (const width of [1366, 1280]) {
    await page.setViewportSize({ width, height: 620 });
    await expect(page.locator('[data-quick-clear]')).toBeVisible();
    expect(await page.locator('.view-bar').evaluate((bar) => [bar.offsetHeight <= 34, bar.scrollWidth <= bar.clientWidth]), String(width)).toEqual([true, true]);
  }
  await page.locator('[data-quick-clear]').click();
  await page.setViewportSize({ width: 1366, height: 620 });
  await button.click();
  await panel.locator('[data-view-new]').click();
  await page.locator('dialog [name=name]').fill('Monday check-in');
  await page.locator('dialog [type=submit]').click();
  await expect(button).toContainText('View: Monday check-in');
  await expect(panel).toBeHidden();
  await button.click();
  await panel.locator('[data-f=priority]').selectOption('high');
  await expect(button).toContainText('View: Monday check-in (changed), only mine, 1 filter, by priority');
  await panel.locator('[data-clear-filters]').click();
  await expect(panel.locator('[data-f=owner]')).toHaveValue('');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-view-save]').first()).toBeVisible();
  await expect(panel.locator('[data-view-delete]')).toBeVisible();
  await panel.locator('[data-view-pick]').selectOption('none');
  await expect(button).toHaveText(/^View\s*▾$/);
  await expect(panel).toBeHidden();

  // the stand-up: its end is in the row while it runs; Escape ends it too
  await button.click();
  await panel.locator('[data-standup]').click();
  await expect(page.locator('.pm-standup')).toBeVisible();
  await expect(button).toContainText('View: Stand-up');
  await page.locator('.view-bar > [data-standup]').click();
  await expect(page.locator('.pm-standup')).toHaveCount(0);

  // a link with filters in it: "/" goes to the search, and the row says them
  await page.goto('about:blank');
  await open(page, '/orders/#/requests?status=Approved&q=x', '.view-menu');
  await expect(page.locator('.list-views [aria-pressed=true]')).toContainText('To order');
  await expect(button).toHaveText(/^View\s*▾$/);   // the marked view says it already
  await expect(page.locator('.list-chips')).toBeHidden();
  await page.keyboard.press('/');
  await expect(page.locator('#q')).toBeFocused();
  await expect(page.locator('#q')).toHaveValue('x');
  await reach(['#q', '[data-view=mine]', '[data-list-count]'], ['[data-filter=status]', '[data-filter=owner]', '[data-list-group]', '[data-unfilter]']);
  await button.click();
  await panel.locator('[data-filter=owner]').selectOption('mine');
  await expect(button).toContainText('View: 2 filters');
  await expect(page.locator('.list-chip')).toHaveCount(2);
  await button.click();
  await panel.locator('[data-list-group]').selectOption('');
  await expect(button).toContainText('View: 2 filters, no groups');
  await page.reload();
  await expect(button).toContainText('View: 2 filters, no groups');
  expect(problems).toEqual([]);
});
