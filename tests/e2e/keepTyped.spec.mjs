/**
 * What someone filled in isn't lost by a slip: a pop-up asks before it's closed, a form before it's left, and saving one
 * thing leaves the rest as it was.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

const password = 'fake-only-typed-pass-1';

test('A half-filled pop-up asks before Esc, Cancel or Back closes it; an untouched one closes at once', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'typed-ada@ufl.edu', password }, ['admin']);
  await open(page, '/inventory/#/inventory/items', '#app h1');
  await page.evaluate(() => (location.hash = '#/inventory'));
  await expect(page.locator('#app h1')).toHaveText('Inventory');
  const add = page.getByRole('button', { name: 'Add item' }), dialog = page.locator('.inv-dialog'), question = page.locator('.ask-dialog');
  const name = dialog.locator('#x-name');
  const back = () => page.evaluate(() => history.back());
  const reopen = async () => (await add.click(), await expect(name).toBeFocused());
  const here = () => expect(page).toHaveURL(/#\/inventory$/);
  const keep = async () => {
    await expect(question).toContainText('Close without saving?');
    await question.locator('[data-ask-cancel]').click();
    await expect(question).toHaveCount(0);
    await expect(name).toHaveValue('Acetone');
  };

  // untouched, or typed and taken out again: gone at once
  for (const close of [() => page.keyboard.press('Escape'), () => dialog.locator('[data-cancel]').click(), back]) {
    await reopen();
    await close();
    await expect(dialog).toHaveCount(0);
    await expect(question).toHaveCount(0);
    await here();
  }
  await reopen();
  await name.pressSequentially('Ace');
  for (let n = 0; n < 3; n++) await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // half filled in: each way asks, more than once in a row
  await reopen();
  await name.fill('Acetone');
  await page.keyboard.press('Escape');
  await keep();
  await page.keyboard.press('Escape');
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');   // on the question itself: no
  await expect(question).toHaveCount(0);
  await expect(name).toHaveValue('Acetone');
  await dialog.locator('[data-cancel]').click();
  await keep();
  await back();
  await keep();
  await here();
  await back();
  await expect(question).toBeVisible();
  await back();   // takes the question away, nothing else
  await expect(question).toHaveCount(0);
  await expect(name).toHaveValue('Acetone');
  await here();
  await dialog.locator('[data-cancel]').click();
  await answer(page);
  await expect(dialog).toHaveCount(0);

  // with nothing open, Back leaves the page as ever
  await here();
  await back();
  await expect(page).toHaveURL(/#\/inventory\/items$/);

  // the same everywhere: here a form that isn't Inventory's, and one that's saved is just closed
  await page.locator('#account-btn').click();
  await page.locator('#menu-report').click();
  const report = page.locator('.os-report-dialog');
  await report.locator('textarea').fill('The label printer is stuck');
  await page.keyboard.press('Escape');
  await answer(page, false);
  await report.getByRole('button', { name: 'Send' }).click();
  await expect(report).toContainText('Thanks');
  await report.locator('[data-report-cancel]').click();
  await expect(report).toHaveCount(0);
  await expect(question).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Sponsors: Enter posts the note, Shift+Enter starts a new line; a touch keyboard keeps Enter as a new line', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const go = async (p) => {
    const problems = await watch(p);
    await signUp(p, { name: 'Tess Treasurer', email: 'typed-tess@ufl.edu', password }, ['admin']);
    await sql(p, `insert into sponsor_cards (name, stage, season) values ('Acme Volts', 'todo', (select value ->> 'season' from app_settings where key = 'general'))`);
    const [{ id }] = await sql(p, `select id from sponsor_cards`);
    await open(p, `/sponsors/#/sponsors/${id}`, '#comment-form .rt-area');
    return problems;
  };
  const area = (p) => p.locator('#comment-form .rt-area'), notes = (p) => p.locator('.sponsor-timeline .tl-comment');
  const problems = await go(page);
  await expect(page.locator('#comment-form .os-enter-hint')).toHaveText('Enter to post, Shift+Enter for a new line');
  await area(page).click();
  await page.keyboard.press('Enter');   // empty: nothing to post
  await page.keyboard.type('Called Jane');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('She wants the packet');
  await expect(notes(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(notes(page)).toHaveCount(1);
  await expect(notes(page)).toContainText('She wants the packet');
  await expect(area(page)).toHaveText('');
  expect((await sql(page, `select body from sponsor_activity where kind = 'comment'`)).map((r) => r.body.split(/\n+/))).toEqual([['Called Jane', 'She wants the packet']]);
  expect(problems).toEqual([]);

  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const p = await phone.newPage();
  const more = await go(p);
  await expect(p.locator('#comment-form .os-enter-hint')).toHaveCount(0);
  await area(p).click();
  await p.keyboard.type('Called Jane');
  await p.keyboard.press('Enter');
  await p.keyboard.type('She is away');
  await expect(notes(p)).toHaveCount(0);
  await p.locator('#comment-form [type="submit"]').click();
  await expect(notes(p)).toContainText('She is away');
  expect(more).toEqual([]);
  await phone.close();
});
