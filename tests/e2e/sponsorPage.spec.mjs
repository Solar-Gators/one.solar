/**
 * One sponsor's page (views/sponsorCard.js): plain text that changes in place and saves by itself, with Undo; empty
 * fields wait behind a button; typing isn't lost when something else saves; people who can't edit see it without boxes.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

test('Log contact asks when to follow up again: nothing picked changes nothing, and a refused date never logs twice', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Bea Coordinator', email: 'bea-follow@ufl.edu', password: 'fake-only-sponsor-pass-2' }, ['admin', 'coordinator']);
  await sql(page, `insert into sponsor_cards (name, stage, season, follow_up) values ('Ford', 'contacted', current_season(), current_date - 3)`);
  const [{ id }] = await sql(page, `select id from sponsor_cards`);
  const due = async () => (await sql(page, `select (follow_up - current_date) n from sponsor_cards`))[0].n;
  const logged = async () => (await sql(page, `select count(*)::int n from sponsor_activity where kind = 'contacted'`))[0].n;
  await open(page, `/sponsors/#/sponsors/${id}`, '.sp-page');
  const box = page.locator('[data-follow-box]');
  const pick = (name) => box.getByRole('button', { name, exact: true });
  const send = async (words) => {
    await page.fill('#contact-note', words);
    await page.locator('#contact-form [type="submit"]').click();
    await expect(page.locator('#contact-form')).toBeHidden();
  };

  // nothing picked: the date stays
  await page.click('#log-contact');
  await expect(box.locator('[aria-pressed="true"]')).toHaveCount(0);
  await expect(box).toContainText('It was due');
  await send('Emailed them');
  expect([await due(), await logged()]).toEqual([-3, 1]);

  await page.click('#log-contact');
  await pick('In 1 week').click();
  await pick('In 2 weeks').click();
  await expect(box.locator('[aria-pressed="true"]')).toHaveText(['In 2 weeks']);
  await expect(box).toContainText('The follow-up will be on');
  expect(await due()).toBe(-3);   // only saved with the contact
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/14-follow-laptop.png` });
  await send('Called them');
  expect([await due(), await logged()]).toEqual([14, 2]);
  await expect(page.locator('.os-toast').last()).toContainText('Logged. The follow-up is on');

  // Cancel forgets what was picked; a day can be picked
  await page.click('#log-contact');
  await pick('No').click();
  await page.click('#contact-cancel');
  await page.click('#log-contact');
  await expect(box.locator('[aria-pressed="true"]')).toHaveCount(0);
  await pick('Pick a date').click();
  await page.locator('.pm-pick').getByRole('option', { name: 'Tomorrow' }).click();
  await expect(box.locator('[data-follow="pick"]')).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(800);
  // one column: the facts come before what happened, for Tab too (recordPage.js)
  expect(await page.evaluate(() => { const [side, last] = ['side', 'activity'].map((k) => document.querySelector(`[data-record-${k}]`)); return !!(side.compareDocumentPosition(last) & 4) && side.getBoundingClientRect().top < last.getBoundingClientRect().top; })).toBe(true);
  await box.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/14-follow-phone.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await send('');
  expect([await due(), await logged()]).toEqual([1, 3]);

  // the date is refused: the contact is logged once, and the page says what didn't happen
  await sql(page, `create function no_date() returns trigger language plpgsql as $$ begin raise exception 'Dates are closed.'; end $$`);
  await sql(page, `create trigger no_date before update of follow_up on sponsor_cards for each row when (old.follow_up is distinct from new.follow_up) execute function no_date()`);
  await page.click('#log-contact');
  await pick('No').click();
  await send('Wrote again');
  await expect(page.locator('.os-toast').last()).toContainText("Logged, but the follow-up date didn't change: Dates are closed.");
  expect([await due(), await logged()]).toEqual([1, 4]);
  await sql(page, `drop trigger no_date on sponsor_cards`);
  await page.click('#log-contact');
  await pick('No').click();
  await expect(box).toContainText('That date is taken off.');
  await send('Last one');
  expect([await due(), await logged()]).toEqual([null, 5]);
  expect(problems).toEqual([]);
});

test('a sponsor: read it first, change what you need', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, { name: 'Bea Coordinator', email: 'bea-sponsors@ufl.edu', password: 'fake-only-sponsor-pass-1' }, ['admin', 'coordinator']);
  await sql(page, `insert into sponsor_cards (name, stage, season, amount, follow_up, owner_id, contact_name, contact_email)
    values ('Ford', 'contacted', current_season(), 1250, current_date - 3, (select id from profiles where email = 'bea-sponsors@ufl.edu'), 'Jamie Contact', 'contact@example.com')`);
  const row = async () => (await sql(page, `select * from sponsor_cards where name like 'Ford%'`))[0];
  const { id } = await row();
  await open(page, `/sponsors/#/sponsors/${id}`, '.sp-page');
  const field = (key) => page.locator(`[data-field="${key}"]`);
  const toast = page.locator('.os-toast');

  // reads as a page: no boxes but the note, and the late follow-up is said first
  await expect(page.locator('.sp-page input:visible')).toHaveCount(0);
  await expect(page.locator('.sp-next')).toContainText('Follow up with Jamie Contact');
  await expect(page.locator('.sp-next')).toContainText('3 days late');
  await expect(page.locator('.sp-next')).toContainText('You are reaching out');
  await expect(field('amount')).toContainText('$1,250');
  await expect(field('contact_email').getByRole('link')).toHaveAttribute('href', 'mailto:contact@example.com');

  // a stage saves when pressed, and Undo puts it back
  const stage = page.locator('.sp-way [aria-current="step"]');
  await page.locator('.sp-way').getByRole('button', { name: 'In talks' }).click();
  await expect(stage).toHaveText('In talks');
  await toast.locator('.os-toast-undo').click();
  await expect(stage).toHaveText('Contacted');
  expect((await row()).stage).toBe('contacted');

  // typing saves with Enter; Esc changes nothing; a refused value stays in the box with the reason
  await field('amount').getByRole('button').click();
  await field('amount').locator('input').fill('$2,500');
  await page.keyboard.press('Enter');
  await expect(field('amount')).toHaveText('$2,500');
  await field('amount').getByRole('button').click();
  await field('amount').locator('input').fill('9');
  await page.keyboard.press('Escape');
  await expect(field('amount')).toHaveText('$2,500');
  await field('amount').getByRole('button').click();
  await field('amount').locator('input').fill('lots');
  await page.keyboard.press('Enter');
  await expect(page.locator('#card-errors')).toContainText('must be a number');
  await expect(field('amount').locator('input')).toHaveValue('lots');
  await field('amount').getByRole('button', { name: 'Cancel' }).click();
  expect(Number((await row()).amount)).toBe(2500);

  // empty fields: one button, then "Add"; a half-written note and write-up survive the save
  await page.locator('#comment-form [role="textbox"], #comment-form [contenteditable="true"]').first().click();
  await page.keyboard.type('Half a note');
  await page.getByRole('button', { name: 'Edit Tips for next time' }).click();
  await page.getByRole('textbox', { name: 'Tips for next time' }).click();
  await page.keyboard.type('Ask in August');
  await expect(field('tags')).toBeHidden();
  await page.locator('[data-empty]').click();
  await field('tags').getByRole('button').click();
  await field('tags').locator('input').fill('local, aerospace');
  await page.keyboard.press('Enter');
  await expect(field('tags').locator('.tag')).toHaveCount(2);
  await expect(page.locator('#comment')).toHaveValue('Half a note');
  await expect(page.locator('textarea[name="playbook"]')).toHaveValue('Ask in August');
  await page.locator('[data-write="playbook"] [type="submit"]').click();
  await expect(page.locator('[data-write="playbook"] .rt-text')).toHaveText('Ask in August');
  await page.locator('#comment-form').getByRole('button', { name: 'Add note' }).click();
  await expect(page.locator('.sponsor-timeline')).toContainText('Half a note');
  await expect(page.locator('#comment')).toHaveValue('');

  // the follow-up date from the banner; rename under ⋯
  await page.locator('[data-next-date]').click();
  await page.locator('.pm-pick').getByRole('option', { name: 'In a week' }).click();
  await expect(page.locator('.sp-next')).toContainText('In 7 days');
  await page.locator('.head-more summary').click();
  await page.locator('#rename-card').click();
  await page.locator('#ask-text').fill('Ford Motor');
  await page.locator('dialog[open]').getByRole('button', { name: 'Rename' }).click();
  await expect(page.locator('h1')).toHaveText('Ford Motor');

  // on a phone: the details are folded, and nothing goes off the side
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(field('follow_up')).toBeHidden();
  await page.locator('[data-fold]').click();
  await expect(field('follow_up')).toBeVisible();
  await expect(field('amount')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });

  // someone who can only see sponsors: the same page, nothing to change
  await sql(page, `update sponsor_cards set owner_id = null where id = $1`, [id]);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'ce' from profiles where email = 'bea-sponsors@ufl.edu' on conflict do nothing`);
  await sql(page, `alter table profile_roles disable trigger user`);   // (this is the last Admin; the real site refuses it)
  await sql(page, `delete from profile_roles where role <> 'ce'`);
  await sql(page, `alter table profile_roles enable trigger user`);
  await page.reload();   // (the same address: only a reload reads the new role)
  await expect(page.locator('.sp-page')).toBeVisible();
  await expect(field('amount')).toHaveText('$2,500');
  await expect(page.locator('.sp-page [data-f], [data-write-edit], [data-empty], [data-next-date], #delete-card, #log-contact')).toHaveCount(0);
  await expect(page.locator('#claim')).toBeVisible();
  await expect(page.locator('#comment')).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('Log contact is there once: in the card when a follow-up is due, otherwise at the top; Same sponsor as… is in the menu', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Bea Once', email: 'bea-once@ufl.edu', password: 'fake-only-sponsor-pass-3' }, ['member', 'coordinator']);
  const [{ id }] = await sql(page, `insert into sponsor_cards (name, stage, season, owner_id, follow_up, position) values ('Osprey Energy', 'talks', current_season(), (select id from profiles where email = 'bea-once@ufl.edu'), current_date - 3, 0) returning id`);
  await sql(page, `insert into sponsor_cards (name, stage, season, position) values ('Osprey Holdings', 'talks', current_season(), 1)`);
  await open(page, `/sponsors/#/sponsors/${id}`, '.sp-page');
  const log = page.getByRole('button', { name: 'Log contact' });
  await expect(log).toHaveCount(1);
  await expect(page.locator('.sp-next [data-log]')).toBeVisible();
  await sql(page, `update sponsor_cards set follow_up = current_date + 9 where id = $1`, [id]);
  await page.reload();
  await expect(page.locator('#log-contact')).toBeVisible();
  await expect(log).toHaveCount(1);
  await page.click('.sp-head .head-more > summary');
  await page.click('#same-sponsor');
  await page.locator('.pm-pick-opt', { hasText: 'Osprey Holdings' }).click();
  await expect(page.locator('.chip-return')).toBeVisible();
  await expect(page.locator('.history-list')).toContainText('as "Osprey Holdings"');
  expect(problems).toEqual([]);
});
