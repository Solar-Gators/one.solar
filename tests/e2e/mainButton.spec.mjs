/**
 * The orange button in the top bar (shared/frame.js): "+ Create" with its menu, or a page's own (setMainAction) with an
 * arrow beside it for everything else. With a mouse, the keyboard, and on a phone.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

test('a page can make the top button its own; the arrow keeps everything else', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ona Button', email: 'ona@ufl.edu', password: 'correct horse battery' }, ['admin']);
  await open(page, '/orders/#/archive', '.os-create-btn');   // a page with no button of its own
  const btn = page.locator('.os-create-btn');
  const more = page.locator('.os-create-more');
  const pop = page.locator('.os-create-pop');
  const set = (a) => page.evaluate(async (x) => {
    const { setMainAction } = await import('/shared/frame.js');
    setMainAction(x && { ...x, act: () => (document.title = 'done it') });
  }, a);

  // nothing said: the menu, as everywhere
  await expect(btn).toHaveText('Create');
  await expect(more).toBeHidden();
  await btn.click();
  await expect(pop).toContainText('New request');
  await expect(pop.locator('[role="menuitem"]:visible').filter({ hasNot: page.locator('svg') })).toHaveCount(0);   // each with its icon
  await page.keyboard.press('Escape');
  await expect(btn).toBeFocused();

  // its own: one click does it, and the arrow opens the rest
  await set({ label: 'New event', where: 'Events', without: ['events/#/events/new'] });
  await expect(btn).toHaveText('New event');
  await btn.click();
  await expect(page).toHaveTitle('done it');
  await expect(pop).toBeHidden();
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(pop.locator('a:focus')).toHaveCount(1);
  await expect(pop.locator('a[href$="#/events/new"]')).toBeHidden();   // the button already does that
  await expect(pop.locator('[data-os-create-main]')).toBeHidden();
  await expect(pop).toContainText('Report a problem');
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();

  // a phone: the + opens the menu, with the page's own first
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('.os-tab-create').click();
  await expect(pop.locator('[role="menuitem"]:visible').first()).toHaveText(/New event\s*Events/);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 720 });

  // someone who can't: the menu, and why
  await page.evaluate(async () => (await import('/shared/frame.js')).setMainAction({ note: "You can't add events. You can still create:" }));
  await expect(more).toBeHidden();
  await btn.click();
  await expect(page.locator('.os-create-note')).toHaveText("You can't add events. You can still create:");
  await page.keyboard.press('Escape');
  await set(null);
  await expect(btn).toHaveText('Create');
  expect(problems).toEqual([]);
});
