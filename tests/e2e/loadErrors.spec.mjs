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
  await visit('/finances/', '.fin-tabs');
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
  await expect(page.locator('.fin-tabs')).toHaveCount(0);
  await visit('/orders/#/treasurer', '[data-missed]');
  await expect(page.locator('[data-missed]').first()).toContainText('Steps and notes are left out');

  // Inbox: not "all caught up".
  await fail('my_inbox');
  await visit('/inbox/', '.alert-error');
  await expect(page.getByText("You're all caught up")).toHaveCount(0);
  await expect(page.locator('.alert-error')).not.toContainText('sav');   // nobody was saving anything
  // Try again reads it again: still failing says so again, and then the list is there
  await page.locator('[data-try-again]').click();
  await expect(page.locator('[data-try-again]')).toBeEnabled();
  await fail('');
  await page.locator('[data-try-again]').click();
  await expect(page.locator('.os-inbox-row, .os-inbox-clear').first()).toBeVisible();
  await expect(page.locator('.alert-error')).toHaveCount(0);

  // A part of a page: only that part.
  await fail('list_attachments, attachments');
  const [{ no }] = await q(`insert into requests (request_number, title, status, season, requester) values ('SG27-601', 'Fuse box', 'Submitted', $1, 'Lena Lead') returning request_number as no`, [season]);
  await visit(`/orders/#/requests/${no}`, '#request-files [data-try-again]');
  await fail('');
  await page.locator('#request-files [data-try-again]').click();
  await expect(page.locator('#request-files')).not.toContainText("couldn't be loaded");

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
  await visit('/finances/', '.fin-tabs');
  await expect(page.locator('[data-missed]')).toHaveCount(0);
  await expect.poll(blanks).toBe(0);
  expect(problems.filter((p) => !/Couldn't load|Failed to fetch/.test(p))).toEqual([]);
});

test('Evals never shows someone who is signed in the sign-in form because something failed to load', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Lena Lead', email: 'lena@ufl.edu', password }, ['member', 'ce', 'admin']);
  const fail = (names) => page.evaluate((n) => localStorage.setItem('sg-fake-fail', n), names);
  const visit = async (path, landmark) => {
    await page.goto('about:blank');
    await open(page, path, landmark);
  };
  // Evals: a list that doesn't load, or a sign-in that can't be checked, is never the sign-in form.
  for (const part of ['evals', 'profiles', 'eval_types', 'auth_session']) {
    await fail(part);
    await visit('/evals/', '[data-load-failed]');
    await expect(page.locator('#main')).toContainText("Evals couldn't load");
    await expect(page.locator('#main')).toContainText('still signed in');
    await expect(page.locator('#fSignIn')).toHaveCount(0);
  }
  await fail('');
  await page.click('#loadAgain');
  await expect(page.locator('#main h2, #main h1').first()).toContainText('Evaluations');
  await expect(page.locator('#tabs')).toBeVisible();
  expect(problems.filter((p) => !/couldn't load|Couldn't load|Failed to fetch/.test(p))).toEqual([]);
});

test('Today says what did not load, with Try again', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Lena Lead', email: 'lena@ufl.edu', password }, ['member', 'ce', 'admin']);
  const fail = (names) => page.evaluate((n) => localStorage.setItem('sg-fake-fail', n), names);
  const visit = async (path, landmark) => {
    await page.goto('about:blank');
    await open(page, path, landmark);
  };
  // Today: what's waiting on you and what's coming say so when they don't load, each with its own Try again.
  await fail('my_inbox');
  await visit('/', '#inbox [data-missed]');
  await expect(page.locator('#inbox')).toContainText("Couldn't load what's waiting on you");
  await expect(page.locator('#lede')).not.toContainText('nothing is waiting');
  await expect(page.locator('#inbox')).not.toContainText('all caught up');
  await expect(page.locator('#my-requests')).toBeVisible();
  await fail('my_inbox, my_today');
  await visit('/', '#coming [data-missed]');
  await expect(page.locator('#inbox [data-again]')).toBeVisible();
  await fail('');
  await page.click('#inbox [data-again]');
  await expect(page.locator('#inbox .inbox-list, #inbox .inbox-clear').first()).toBeVisible();
  await expect(page.locator('#coming [data-missed]')).toHaveCount(0);
  // …and someone on the team is never told they're waiting to be accepted, nor offered to edit a home screen that didn't load.
  await fail('profile_roles, app_settings');
  await visit('/', '#inbox [data-missed]');
  await expect(page.locator('#lede')).not.toContainText('needs to accept you');
  await fail('app_settings');
  await visit('/', '#my-requests');
  await visit('/?edit', '#my-requests');
  await expect(page.locator('.os-toast, .toast').filter({ hasText: "Couldn't load the home screen" })).toBeVisible();
  await expect(page.locator('#edit-save')).toHaveCount(0);
  await fail('auth_session');
  await visit('/', '#inbox [data-missed]');
  await fail('');
  await page.click('#inbox [data-again]');
  await expect(page.locator('#hello')).toContainText('Lena');
  await visit('/?edit', '#edit-save');
  expect(problems.filter((p) => !/couldn't load|Couldn't load|Failed to fetch/.test(p))).toEqual([]);
});
