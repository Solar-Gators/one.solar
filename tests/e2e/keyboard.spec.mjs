/**
 * Using one.solar without a mouse, and what a finger can hit: the side preview takes the keyboard and gives it back
 * (orders/js/peek.js), the closed menu on phones can't be reached and "Skip to the page" passes it by (shared/frame.js),
 * white text on the orange button can be read, and small buttons are big enough on a touch screen.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const season = `(select value ->> 'season' from app_settings where key = 'general')`;
const addRequests = async (page, list) => {
  for (const [n, t] of list) await sql(page, `insert into requests (request_number, title, status, season, requester, needed_by) values ($1, $2, 'Submitted', ${season}, 'Someone Else', current_date + 9)`, [n, t]);
};
const inPreview = (page) => page.evaluate(() => !!document.activeElement.closest('aside.peek'));

test('the side preview takes the keyboard, keeps it from row to row, and gives it back', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Kay Board', email: 'kay-board@ufl.edu', password: 'fake-only-keyboard-pass-1' }, ['admin', 'treasurer']);
  await addRequests(page, [['SG27-971', 'Keyboard cells'], ['SG27-972', 'Keyboard wire'], ['SG27-973', 'Keyboard bolts']]);
  await open(page, '/orders/#/requests', '#results tr[data-href]');
  const peek = page.locator('aside.peek');
  const link = (i) => page.locator('#results tr[data-href]').nth(i).locator('a.title-link');

  await link(0).focus();
  await page.keyboard.press('Enter');
  await expect(peek.locator('.peek-body h1')).toBeVisible();
  expect(await inPreview(page)).toBe(true);
  await page.keyboard.press('Tab');   // the first thing in it, not the next row behind it
  expect(await inPreview(page)).toBe(true);

  // ↓ and J still go through the list, and the keyboard stays in the preview while its page changes
  const second = await link(1).innerText();
  await page.keyboard.press('ArrowDown');
  await expect(peek.locator('.peek-body h1')).toContainText(second);
  expect(await inPreview(page)).toBe(true);
  const third = await link(2).innerText();
  await page.keyboard.press('j');
  await expect(peek.locator('.peek-body h1')).toContainText(third);
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  await expect(link(2)).toBeFocused();

  // something was saved in it, so the list is drawn again: still back on that row
  await page.keyboard.press('Enter');
  await peek.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(peek.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  await expect(page.locator('#results tr[data-href]', { hasText: third }).locator('a.title-link')).toBeFocused();

  // with the mouse nothing jumps: the keyboard stays with the list
  await page.locator('#results tr[data-href]').first().click({ position: { x: 5, y: 5 } });
  await expect(peek.locator('.peek-body h1')).toBeVisible();
  expect(await inPreview(page)).toBe(false);
  expect(problems).toEqual([]);
});

test('"Skip to the page" comes first on a laptop, and goes past the sidebar', async ({ page }) => {
  await signUp(page, { name: 'Skye Skip', email: 'skye-skip@ufl.edu', password: 'fake-only-keyboard-pass-2' }, ['admin']);
  await open(page, '/orders/#/requests', '.os-side');
  const skip = page.locator('.os-skip');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  await expect(page).toHaveURL(/#\/requests$/);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the closed menu can\'t be reached; open, it works and gives the keyboard back', async ({ page }) => {
    const problems = await watch(page);
    await signUp(page, { name: 'Mina Menu', email: 'mina-menu@ufl.edu', password: 'fake-only-keyboard-pass-3' }, ['admin', 'treasurer']);
    await addRequests(page, [['SG27-974', 'Phone cells']]);
    await open(page, '/orders/#/requests', '#results tr[data-href]');
    const side = page.locator('.os-side');
    await expect(side).toBeHidden();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement.closest('.os-side'))).toBe(false);
    }
    const apps = page.locator('.os-tab-apps');
    await apps.focus();
    await page.keyboard.press('Enter');
    await expect(side).toBeVisible();
    expect(await page.evaluate(() => !!document.activeElement.closest('.os-side'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(side).toBeHidden();
    await expect(apps).toBeFocused();

    // a finger just beside a small icon still presses it
    await open(page, '/orders/#/new', '[data-action="remove-item"]');
    const hit = await page.locator('[data-action="remove-item"]').first().evaluate((b) => {
      b.disabled = false;
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      return [[r.left + r.width / 2, r.top - 4], [r.left + r.width / 2, r.bottom + 4]].every(([x, y]) => b === document.elementFromPoint(x, y));
    });
    expect(hit).toBe(true);
    expect(problems).toEqual([]);
  });

  test('a request\'s side sections keep the page\'s margin', async ({ page }) => {
    await signUp(page, { name: 'Tess Margin', email: 'tess-margin@ufl.edu', password: 'fake-only-keyboard-pass-4' }, ['admin', 'treasurer']);
    await addRequests(page, [['SG27-975', 'Margin cells']]);
    await open(page, '/orders/#/requests/SG27-975', '.treasurer-notes');
    const lefts = await page.evaluate(() => ['.os-record-head h1', '.treasurer-notes h2', '.owner-card summary', '.delete-card summary'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(1);
  });
});

test('white text on the orange button can be read', async ({ page }) => {
  await signUp(page, { name: 'Cole Contrast', email: 'cole-contrast@ufl.edu', password: 'fake-only-keyboard-pass-5' }, ['admin']);
  for (const colorScheme of ['light']) {   // dark mode keeps its brighter orange, as the team chose
    await page.emulateMedia({ colorScheme });
    await open(page, '/orders/#/new', 'main .btn-primary');
    const ratio = await page.locator('main .btn-primary').first().evaluate((b) => {
      const lum = (c) => { const [r, g, bl] = c.match(/[\d.]+/g).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
      const s = getComputedStyle(b);
      return (lum(s.color) + 0.05) / (lum(s.backgroundColor) + 0.05);
    });
    expect(ratio, colorScheme).toBeGreaterThanOrEqual(4.5);
  }
});
