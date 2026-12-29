/**
 * A comment shows on the page it was written on, also when the same record was opened in the panel first and the panel was left
 * before it had loaded: that late panel must not take over the page's list of comments.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

test('"Open full page" before the panel has loaded: what is posted, and deleted, shows on the page', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Una Early', email: 'una-early@ufl.edu', password: ['early', 'fake', 'e2e', '1'].join('-') }, ['member', 'admin']);
  await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-979', 'Left early', 'Submitted', (select value ->> 'season' from app_settings where key = 'general'), 'Someone Else')`);
  await open(page, '/orders/#/requests', 'tr[data-href]');
  // the panel's own load takes long; the full page's doesn't. Each feed reads the comments once when it's ready.
  await page.evaluate(async () => {
    const [{ api }, { supabase }] = await Promise.all([import('/orders/js/api.js'), import('/orders/js/supabase.js')]);
    const get = api.getRequest.bind(api), from = supabase.from.bind(supabase);
    window.__feeds = 0;
    let first = true;
    api.getRequest = async (id) => {
      if (first) (first = false, await new Promise((r) => (window.__letPanelLoad = r)));
      return get(id);
    };
    supabase.from = (table) => ((window.__feeds += table === 'os_comments' ? 1 : 0), from(table));
  });
  const app = page.locator('#app'), line = app.locator('.os-comment');
  await page.locator('#results tr[data-href]', { hasText: 'Left early' }).click();
  await page.locator('.peek [data-peek-full]').click();
  await expect(app.locator('[data-comment-form] .rt-area')).toBeVisible();
  expect(await page.evaluate(() => window.__feeds)).toBe(1);
  await page.evaluate(() => window.__letPanelLoad());
  await expect.poll(() => page.evaluate(() => window.__feeds)).toBe(2);   // the panel nobody sees is ready now

  await app.locator('[data-comment-form] .rt-area').click();
  await page.keyboard.type('Ordered it');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await sql(page, `select count(*)::int n from os_comments where body = 'Ordered it'`))[0].n).toBe(1);
  await expect(line).toContainText('Ordered it');
  await expect(app.locator('[data-comment-form] .rt-area')).toHaveText('');
  await line.locator('[data-del-comment]').click();
  await page.getByRole('button', { name: 'Delete comment' }).click();
  await expect(line).toContainText('This comment was deleted.');
  expect(problems).toEqual([]);
});
