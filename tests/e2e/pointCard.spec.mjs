/** The small card where you point (shared/point-card.js): on a touch screen the first tap opens it, the second opens the page; a mouse needs none. */
import { test, expect } from '@playwright/test';
import { signUp, open, watch } from './helpers.mjs';

test.use({ hasTouch: true });
test('A tap opens the card and stays on the page, the next tap goes on; the mouse shows it, asks the database nothing, and takes it away', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-card@ufl.edu', password: 'practice-pass-1' }, ['member', 'treasurer']);
  await page.evaluate(() => window.fakeSql(`insert into finance_funds (season, name, kind, expected, received) values (current_season(), 'University', 'University allocation', 4000, 1000)`));
  await open(page, '/finances/#/finances/funding', '.flow-art a');
  const band = page.locator('.flow-art [data-go-source="University"]'), card = page.getByRole('tooltip');
  const at = await band.locator('.is-hit').boundingBox();
  const spot = [at.x + at.width - 20, at.y + at.height / 2];

  const asked = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.mouse.move(...spot);
  await expect(card).toContainText('25% is in');
  const box = await card.boundingBox(), { width, height } = page.viewportSize();
  expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height).toBe(true);
  expect(asked).toEqual([]);
  await page.mouse.move(5, 5);
  await expect(card).toBeHidden();

  await page.touchscreen.tap(...spot);
  await expect(card).toContainText('25% is in');
  await expect(page).toHaveURL(/#\/finances\/funding$/);
  await page.touchscreen.tap(...spot);
  await expect(page).toHaveURL(/#\/finances\/funding\/University$/);
  await expect(card).toBeHidden();
  expect(problems).toEqual([]);
});
