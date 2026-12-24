/** When part of a page doesn't load, the page says so: never a wrong number, "nothing here", or a real thing lost. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

const password = 'correct-horse-9';

test('A read that fails is never shown as "nothing here"', async ({ page }) => {
  const problems = await watch(page);
  const email = 'lena@ufl.edu';
  await signUp(page, { name: 'Lena Lead', email, password }, ['member', 'treasurer', 'ce', 'admin']);
  const q = (text, params = []) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  /** These reads fail from the next page on ('' = all work again). */
  const fail = (names) => page.evaluate((n) => localStorage.setItem('sg-fake-fail', n), names);
  const visit = async (path, landmark) => {
    await page.goto('about:blank');
    await open(page, path, landmark);
  };
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);

  // Finances: a blank row that has been there for hours may hold only a receipt. It's tidied away when the file
  // counts loaded, never when they didn't.
  await q(`insert into finance_purchases (season, created_at) values ($1, now() - interval '3 hours')`, [season]);
  const blanks = async () => (await q(`select count(*)::int n from finance_purchases where description = ''`))[0].n;
  await fail('attachment_counts');
  await visit('/finances/', '.fin-tiles');
  await expect(page.locator('[data-missed]').first()).toContainText("Couldn't load which purchases have files");
  expect(await blanks()).toBe(1);

  // The season's notes: no empty box to save over the real ones.
  await q(`insert into finance_seasons (season, notes) values ($1, 'Keep me') on conflict (season) do update set notes = 'Keep me'`, [season]);
  await fail('finance_seasons');
  await visit('/finances/', '.alert-error');
  await expect(page.locator('#fin-notes')).toHaveCount(0);

  // Purchases: an error, not totals without them.
  await fail('finance_purchases');
  await visit('/finances/', '.alert-error');
  await expect(page.locator('.fin-tiles')).toHaveCount(0);
  await visit('/orders/#/treasurer', '[data-missed]');
  await expect(page.locator('[data-missed]').first()).toContainText('Budgets, steps and notes are left out');

  // Inbox: not "all caught up".
  await fail('my_inbox');
  await visit('/inbox/', '.alert-error');
  await expect(page.getByText("You're all caught up")).toHaveCount(0);

  // Events: opens, and says what's missing.
  await fail('ev_polls');
  await visit('/events/', '[data-missed]');
  await expect(page.locator('[data-missed]').first()).toContainText("Couldn't load polls");

  // Evals: the editor for your own questions stays shut, so the defaults can't be saved over your list.
  await fail('eval_questions');
  await visit('/evals/?fake#/questions', '#main .empty');
  await expect(page.locator('#main')).toContainText("The questions couldn't be loaded");
  await expect(page.locator('[data-act="qSave"]')).toHaveCount(0);

  // All working again: no notices, and the abandoned blank row goes as before.
  await fail('');
  await visit('/finances/', '.fin-tiles');
  await expect(page.locator('[data-missed]')).toHaveCount(0);
  await expect.poll(blanks).toBe(0);
  expect(problems.filter((p) => !/Couldn't load|Failed to fetch/.test(p))).toEqual([]);
});
