/** PLM Vault is on hold: an Admin doesn't see it on the home screen, in the menu, in Ctrl + K or in Admin → AI. */
import { test, expect } from '@playwright/test';
import { watch, signUp, open } from './helpers.mjs';

test('the Vault is hidden for Admins too', async ({ page }) => {
  test.setTimeout(120000);
  await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada.admin@ufl.edu', password: 'fake-only-hidden-pass-1' }, ['admin']);
  await open(page, '/', '[data-card="projects"]');
  await expect(page.locator('body')).toContainText('Workbench');
  await expect(page.locator('body')).not.toContainText('PLM Vault');
  await open(page, '/orders/#/home', '.home-head');
  await expect(page.locator('a[href*="projects/"]').first()).toBeAttached();
  await expect(page.locator('a[href*="vault/"]')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await page.locator('.os-pal input').fill('vault');
  await page.waitForTimeout(800);
  await expect(page.locator('.os-pal')).not.toContainText('PLM Vault');
  await page.keyboard.press('Escape');
  await open(page, '/admin/#/admin/ai', '.ai-apps');
  await expect(page.locator('.ai-apps')).toContainText('Workbench');
  await expect(page.locator('.ai-apps')).not.toContainText('Vault');
});
