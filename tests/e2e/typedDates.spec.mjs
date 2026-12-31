/**
 * Dates typed digit by digit, the way somebody without a calendar does it: where a day saves by itself, the first digit of the
 * year is not an answer (it was: year 0002). And opening the list of days leaves the page where it was.
 * What counts as a whole day is checked in tests/dayBox.test.mjs.
 */
import { test, expect } from '@playwright/test';
import { watch, open, sql } from './helpers.mjs';
import { packSpace } from './workbenchSpace.mjs';

test('a day typed, stepped or picked: for a sponsor, an item and its own date question', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const { space, item } = await packSpace(page);
  await sql(page, `insert into sponsor_cards (name, stage, season) values ('Ford', 'contacted', current_season())`);
  const [{ id }] = await sql(page, 'select id from sponsor_cards');
  await sql(page, `insert into sponsor_activity (card_id, kind, body) select $1, 'comment', 'Called them, call ' || n from generate_series(1, 40) n`, [id]);   // a long page
  await page.setViewportSize({ width: 1280, height: 720 });
  const pop = page.locator('.pm-pick');
  const day = pop.locator('.pm-pick-date input');
  const follow = async () => (await sql(page, 'select follow_up::text d from sponsor_cards'))[0].d;

  await open(page, `/sponsors/#/sponsors/${id}`, '.sp-page');
  const chip = page.locator('[data-field="follow_up"]').getByRole('button');
  const show = page.locator('[data-empty]');
  if (!(await chip.isVisible())) await show.click();
  const at = await chip.evaluate((b) => {   // near the top of the window, on a page that goes on for long
    scrollTo(0, scrollY + b.getBoundingClientRect().top - 130);
    return scrollY;
  });
  expect(at).toBeGreaterThan(50);
  await chip.click();
  await expect(pop).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY), 'the page stays where it was').toBe(at);

  // typed from left to right: saved with the last digit of the year
  await day.focus();
  await page.keyboard.type('1201202', { delay: 60 });
  await expect(pop).toBeVisible();
  expect(await follow()).toBe(null);
  await page.keyboard.type('7');
  await expect(pop).toHaveCount(0);
  await expect.poll(follow).toBe('2027-12-01');

  // the arrow keys step the box itself, not the list above it; Enter takes it
  await expect(chip).toContainText('Dec');
  await chip.click();
  await day.focus();
  await page.keyboard.press('ArrowDown');
  await expect(day).toBeFocused();
  await expect(day).toHaveValue('2027-11-01');
  await page.keyboard.press('Enter');
  await expect.poll(follow).toBe('2027-11-01');

  // a click elsewhere takes what was typed; Escape doesn't
  await expect(chip).toContainText('Nov');
  await chip.click();
  await day.focus();
  await page.keyboard.type('03');
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await chip.click();
  await day.focus();
  await page.keyboard.type('09');
  await page.locator('.sp-top').click({ position: { x: 2, y: 2 } });
  await expect.poll(follow).toBe('2027-09-01');

  // an item's own date question saves by itself too
  await page.evaluate(async (p) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const { error } = await supabase.rpc('pm_save_field', { p_project: p, p_id: null, p: { key: 'review_date', name: 'Review date', type: 'date' } });
    if (error) throw new Error(error.message);
  }, space);
  await open(page, `/projects/#/projects/item/${item['Pick a paint'].key}`, '.pm-item-side');
  const custom = async () => (await sql(page, `select custom ->> 'review_date' d from pm_items where id = $1`, [item['Pick a paint'].id]))[0].d;
  const field = page.locator('[data-edit-field="cf.review_date"]');
  if (!(await field.isVisible())) await page.locator('.pm-item-side').getByRole('button', { name: /empty/ }).click();
  await field.click();
  await page.locator('.pm-ief input[type=date]').focus();
  await page.keyboard.type('0301202', { delay: 60 });
  await expect(page.locator('.pm-ief')).toBeVisible();
  expect(await custom()).toBe(null);
  await page.keyboard.type('7');
  await expect.poll(custom).toBe('2027-03-01');
  expect(problems).toEqual([]);
});
