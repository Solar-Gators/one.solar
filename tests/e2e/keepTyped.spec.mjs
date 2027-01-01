/**
 * What someone filled in isn't lost by a slip: a pop-up asks before it's closed, a form before it's left, and saving one
 * thing leaves the rest as it was.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, answer, createFromMenu } from './helpers.mjs';

const password = 'fake-only-typed-pass-1';

test('A half-filled pop-up asks before Esc, Cancel or Back closes it; an untouched one closes at once', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'typed-ada@ufl.edu', password }, ['admin']);
  await open(page, '/inventory/#/inventory/items', '#app h1');
  await page.evaluate(() => (location.hash = '#/inventory'));
  await expect(page.locator('#app h1')).toHaveText('Inventory');
  const dialog = page.locator('.inv-dialog'), question = page.locator('.ask-dialog');
  const name = dialog.locator('#x-name');
  const back = () => page.evaluate(() => history.back());
  const reopen = async () => (await createFromMenu(page, '#/inventory/items/new'), await expect(name).toBeFocused());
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
    await sql(p, `insert into sponsor_cards (name, stage, season) values ('Acme Volts', 'contacted', current_season())`);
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

test('Solar Evals: "New evaluation" and a self-eval stay open with every choice when starting fails', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Cam Chief', email: 'typed-cam@ufl.edu', password }, ['member', 'ce', 'admin']);
  await open(page, '/evals/?fake#/evals', '#main .tb');
  const failing = (on) => page.evaluate(async (off) => {
    const { supabase } = await import('/orders/js/supabase.js');
    window.realRpc ||= supabase.rpc.bind(supabase);
    supabase.rpc = (fn, args) => (off && ['eval_save', 'eval_self_save'].includes(fn) ? Promise.resolve({ data: null, error: { message: 'No connection.' } }) : window.realRpc(fn, args));
  }, on);
  const count = async () => (await sql(page, 'select count(*)::int n from evals'))[0].n;

  const dialog = page.locator('#dNew'), wrong = dialog.locator('.dlg-err');
  await page.locator('[data-act="newEval"]:visible, .os-create-btn:visible').first().click();
  await expect(dialog).toBeVisible();
  await dialog.locator('#nName').fill('Flo Member');
  await dialog.locator('#nEmail').fill('flo@ufl.edu');
  await dialog.locator('#nSem').fill('Fall 2031');
  await failing(true);
  await dialog.locator('#nSem').press('Enter');   // Enter starts it, as the button does
  await expect(wrong).toHaveText("Couldn't start the evaluation: No connection.");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#nName')).toHaveValue('Flo Member');
  await expect(dialog.locator('#nEmail')).toHaveValue('flo@ufl.edu');
  await expect(dialog.locator('#nSem')).toHaveValue('Fall 2031');
  await page.keyboard.press('Escape');
  await answer(page, false);
  await failing(false);
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(page).toHaveURL(/#\/evals\/[0-9a-f-]{36}/);
  await expect(dialog).toBeHidden();
  expect(await sql(page, `select member_name, semester from evals`)).toEqual([{ member_name: 'Flo Member', semester: 'Fall 2031' }]);

  // a member's self-eval window does the same
  await signOut(page);
  await signUp(page, { name: 'Mo Member', email: 'typed-mo@ufl.edu', password }, ['member']);
  await sql(page, `update profiles set accepted_at = now()`);
  await sql(page, `with d as (insert into org_divisions (name, sort) values ('Electrical', 1) returning id) insert into org_subsystems (division_id, name, sort) select id, 'BMS', 1 from d`);
  await open(page, '/evals/?fake', '#tabs');
  await page.locator('.os-create-btn', { hasText: 'Fill out my self-eval' }).click();
  const self = page.locator('#dSelf');
  await self.locator('#sfSem').fill('Spring 2032');
  await self.locator('[data-org="div"]').selectOption({ label: 'Electrical' });
  await self.locator('[data-org="sub"]').selectOption({ label: 'BMS' });
  const lead = self.locator('#sfCe');
  if (await lead.isVisible()) await lead.selectOption({ index: 1 });
  await failing(true);
  await self.getByRole('button', { name: 'Start' }).click();
  await expect(self.locator('.dlg-err')).toContainText('No connection.');
  await expect(self.locator('#sfSem')).toHaveValue('Spring 2032');
  await expect(self.locator('[data-org="sub"] option:checked')).toHaveText('BMS');
  expect(await count()).toBe(1);
  await self.locator('[data-close]').click();
  await answer(page);
  await expect(self).toBeHidden();
  expect(problems.filter((p) => !p.includes('No connection.'))).toEqual([]);
});

test('Leaving a half-filled inventory item or alumni form asks first; an untouched or saved one just goes', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Cory Coordinator', email: 'typed-cory@ufl.edu', password }, ['admin', 'coordinator']);
  const question = page.locator('.ask-dialog');
  const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
  /** On this form's page: untouched it goes; typed in, "Stay" keeps every word and the address, "Leave" goes. */
  const asks = async (form, away, box, landmark) => {
    await go(form);
    await expect(page.locator(box)).toBeVisible();
    await go(away);
    await expect(page.locator(box)).toHaveCount(0);
    await expect(question).toHaveCount(0);
    await go(form);
    await page.locator(box).fill('Half a thought');
    await go(away);
    await expect(question).toContainText('Leave this page without saving?');
    await answer(page, false);
    await expect(page.locator(box)).toHaveValue('Half a thought');
    await expect(page).toHaveURL(new RegExp(`${form}$`));
    await page.evaluate(() => history.back());
    await answer(page);
    await expect(page.locator(box)).toHaveCount(0);
    await go(away);
    await expect(page.locator(landmark).first()).toBeVisible();
  };
  await open(page, '/inventory/#/inventory/items', '#app h1');
  await asks('#/inventory/items/new/details', '#/inventory/items', '[data-form] [name="name"]', '#app h1');
  // saved: it goes to the item without asking
  await go('#/inventory/items/new/details');
  await expect(page.locator('[data-form]')).toBeVisible();
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });   // as wide as a phone: a question in the middle of it is on the screen
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize(size);
  await page.locator('[data-form] [name="name"]').fill('Kapton tape');
  await page.locator('[data-form] [type="submit"]').click();
  await expect(page.locator('#app h1')).toContainText('Kapton tape');
  await expect(question).toHaveCount(0);

  await open(page, '/sgaa/?fake#/manage/needs', '#main .toolbar');
  await asks('#/manage/needs/new', '#/manage/needs', '#n-title', '#main .toolbar');
  await asks('#/manage/updates/new', '#/manage/updates', '#u-title', '#main .toolbar');
  await asks('#/manage/events/new', '#/manage/events', '#e-title', '#main .toolbar');
  await go('#/manage/events/new');
  await page.fill('#e-title', 'Alumni night');
  await page.fill('#e-start', '2099-03-14T18:00');
  await page.check('form[data-form="event"] [name=published]');
  await page.click('form[data-form="event"] [type=submit]');
  await expect(page.locator('.alert-success')).toContainText('Saved');
  await expect(question).toHaveCount(0);

  // the RSVP pop-up there: Back closes it, not the page, and asks when it's half filled in
  await go('#/events');
  const rsvp = page.locator('#dlg');
  await page.click('.event [data-act=rsvp]');
  await page.evaluate(() => history.back());
  await expect(rsvp).toBeHidden();
  await expect(page).toHaveURL(/#\/events$/);
  await page.click('.event [data-act=rsvp]');
  await page.fill('#r-note', 'No nuts');
  await page.evaluate(() => history.back());
  await answer(page, false);
  await expect(page.locator('#r-note')).toHaveValue('No nuts');
  await page.evaluate(() => history.back());
  await expect(question).toBeVisible();
  await page.evaluate(() => history.back());   // takes only the question away
  await expect(question).toHaveCount(0);
  await expect(page.locator('#r-note')).toHaveValue('No nuts');
  await expect(page).toHaveURL(/#\/events$/);
  await page.click('form[data-form="rsvp"] [type=submit]');
  await expect(page.locator('.event')).toContainText("You're going");
  expect(problems).toEqual([]);
});

test('My account: saving one card keeps what is typed in the others, and passwords are kept nowhere else', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Mia Member', email: 'typed-mia@ufl.edu', password }, ['member', 'admin']);
  await open(page, '/account/#/account', '#profile-form');
  const drawn = async (save) => {   // the page is drawn again after a save: wait for the new one
    await page.locator('.account-page').evaluate((n) => n.setAttribute('data-old', ''));
    await save();
    await expect(page.locator('.account-page:not([data-old])')).toBeVisible();
  };
  const secret = 'fake-only-new-pass-7';
  await page.fill('#a-email', 'mia@example.com');
  await page.fill('#pf-hours', '6');
  await page.fill('#a-pass', secret);
  await page.fill('#a-pass2', 'fake-only-new');
  await page.fill('#a-name', 'Mia M. Member');
  await drawn(() => page.locator('#profile-form [type="submit"]').click());
  const rest = async (hours) => {
    await expect(page.locator('#a-name')).toHaveValue('Mia M. Member');
    await expect(page.locator('#a-email')).toHaveValue('mia@example.com');
    await expect(page.locator('#pf-hours')).toHaveValue(hours);
    await expect(page.locator('#a-pass')).toHaveValue(secret);
  };
  await rest('6');
  await expect(page.locator('#a-pass2')).toHaveValue('fake-only-new');
  await drawn(() => page.locator('#hours-form [type="submit"]').click());
  await rest('6');
  expect(await page.evaluate((s) => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]).includes(s), secret)).toBe(false);

  // saved: that card is empty again, the rest still isn't
  await page.fill('#a-pass2', secret);
  await drawn(() => page.locator('#password-form [type="submit"]').click());
  await expect(page.locator('#a-pass')).toHaveValue('');
  await expect(page.locator('#a-pass2')).toHaveValue('');
  await expect(page.locator('#a-email')).toHaveValue('mia@example.com');
  expect(await sql(page, `select full_name from profiles`)).toEqual([{ full_name: 'Mia M. Member' }]);
  expect(problems).toEqual([]);
});

test('Alumni updates keep the name of who wrote them, also when someone else edits one; the form says the name is public', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Wes Writer', email: 'typed-wes@ufl.edu', password }, ['coordinator']);
  await open(page, '/sgaa/?fake#/manage/updates/new', '#u-title');
  const form = page.locator('form[data-form="update"]');
  await expect(form).toContainText("Your name is shown as its author. Once it's public, anyone can see that name.");
  await page.fill('#u-title', 'We finished third');
  await form.locator('[name=published]').check();
  await form.locator('[type=submit]').click();
  await expect(page.locator('.alert-success')).toContainText('Saved');
  await signOut(page);

  await signUp(page, { name: 'Eda Editor', email: 'typed-eda@ufl.edu', password }, ['coordinator']);
  await open(page, '/sgaa/?fake#/manage/updates', '#main table');
  await page.click('text=We finished third');
  await expect(form).toContainText('Wes Writer is named as its author.');
  await page.fill('#u-title', 'We finished second');
  await form.locator('[type=submit]').click();
  await expect(page.locator('.alert-success')).toContainText('Saved');
  await signOut(page);

  await open(page, '/sgaa/?fake#/updates', '.update');
  await expect(page.locator('.update')).toContainText('We finished second');
  await expect(page.locator('.update')).toContainText('Wes Writer');
  await expect(page.locator('.update')).not.toContainText('Eda Editor');
  expect(problems).toEqual([]);
});
