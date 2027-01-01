/**
 * All sponsors, by eye (mp-14): closest to done first, how far each is, how much and how real it is, who has it and when to write next.
 * "Ask again" has the same rows. SHOTS=folder saves pictures.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, pause } from './helpers.mjs';

const PASS = ['look', 'fake', 'mode', 'only', '2210'].join('-');
const BEA = { name: 'Bea Money', email: 'bea-rows@ufl.edu', password: PASS };
const GIFT = 'In-kind (parts or services)';
/** [name, stage, type, amount, days from now to write again, mine] */
const LIST = [['Magnolia Bank', 'talks', 'Sponsorship', 7500, 2, true], ['Magnolia Energy', 'contacted', GIFT, null, 20, true], ['Magnolia Metals', 'declined', 'Donation', 2500, -40, true],
  ['Magnolia Plastics', 'contacted', 'Donation', 1000, 0, true], ['Prairie Bank', 'received', 'Sponsorship', 10000, 3, true], ['Prairie Energy', 'thanked', GIFT, 5000, null, true],
  ['Prairie Metals', 'talks', 'Discount', 2500, -6, true], ['Prairie Plastics', 'prospect', 'Donation', 10000, 5, false], ['Prairie Robotics', 'committed', 'Sponsorship', 3000, -2, true], ['Prairie Tools', 'committed', GIFT, 5000, 1, true]];

test('All sponsors: how far along, how much, who has it; a heading sorts; Ask again has the same rows', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signUp(page, BEA, ['member', 'coordinator']);
  for (const [i, [name, stage, kind, amount, days, mine]] of LIST.entries()) {
    await sql(page, `insert into sponsor_cards (name, stage, season, kind, amount, follow_up, owner_id, position, tags) values ($1, $2, current_season(), $3, $4, current_date + $5::int,
      case when $6::boolean then (select id from profiles where email = $7) end, $8, $9)`, [name, stage, kind, amount, days, mine, BEA.email, i, name === 'Prairie Tools' ? ['cnc'] : []]);
  }
  await sql(page, `insert into sponsor_cards (name, stage, season, kind, amount, position, contact_name) values ('Old Friend', 'thanked', '2020-2021', 'Donation', 4000, 50, 'Pat Example'), ('Never Said Yes', 'declined', '2020-2021', '', null, 51, '')`);
  await open(page, '/sponsors/', '.sp-kanban');
  await page.getByRole('tab', { name: 'All sponsors' }).click();
  const names = page.locator('.sp-rows .title-link');
  await expect(names).toHaveText(['Prairie Energy', 'Prairie Bank', 'Prairie Tools', 'Prairie Robotics', 'Magnolia Bank', 'Prairie Metals', 'Magnolia Plastics', 'Magnolia Energy', 'Prairie Plastics', 'Magnolia Metals']);
  await expect(page.locator('.sp-says')).toHaveText(/^\s*9 sponsors this season, \$15,000 in\s*in\s*promised\s*asked\s*$/);
  const row = (name) => page.locator('.sp-rows tbody tr').filter({ hasText: name });
  await expect(row('Prairie Tools').locator('.os-track')).toHaveAttribute('aria-label', 'Step 4 of 6');
  await expect(row('Prairie Tools').locator('.sp-sum-bar i')).toHaveClass('is-soon');
  await expect(row('Prairie Tools')).toContainText(/In-kind[\s\S]*Committed[\s\S]*\$5,000[\s\S]*Tomorrow/);
  await expect(row('Prairie Tools').locator('.tag')).toHaveText('cnc');
  await expect(row('Prairie Bank').locator('.sp-sum-bar i')).toHaveClass('is-in');
  await expect(row('Prairie Bank').locator('.os-date')).toHaveCount(0);   // it's in: nobody to write to
  await expect(row('Magnolia Bank').locator('.sp-sum-bar i')).toHaveClass('is-ask');
  await expect(row('Prairie Metals').locator('.os-date.is-late')).toHaveText('6 days late');
  await expect(row('Magnolia Energy')).toContainText('no amount yet');
  await expect(row('Magnolia Metals')).toHaveClass(/is-lost/);
  await expect(row('Magnolia Metals').locator('.os-track')).toHaveCount(0);
  await expect(row('Prairie Plastics').locator('[data-label=Lead]')).toHaveText('nobody yet');
  const shots = async (name) => {
    if (!process.env.SHOTS) return;
    const shot = async (k) => { await pause(page, 500); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${k}.png`, fullPage: k === 'phone' }); };
    await page.evaluate(() => (document.activeElement.blur(), scrollTo(0, 0)));
    await shot('computer');
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
    await shot('dark');
    await page.evaluate(() => delete document.documentElement.dataset.theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('phone');
    await page.setViewportSize({ width: 1280, height: 900 });
  };
  await shots('mp-14');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  // headings sort, also from the keyboard; "Not this year" stays last
  await page.locator('[data-sort=follow]').focus();
  await page.keyboard.press('Enter');
  await expect(names.first()).toHaveText('Prairie Metals');
  await expect(names.last()).toHaveText('Magnolia Metals');
  await expect(page.locator('[data-sort=follow]')).toBeFocused();
  await page.locator('[data-sort=amount]').click();
  await expect(names.first()).toHaveText(/Prairie (Bank|Plastics)/);
  await expect(page.locator('th[aria-sort=descending]')).toHaveText(/Amount/);
  await page.locator('[data-sort=far]').click();
  await page.locator('.view-menu > summary').click();
  await page.locator('#sp-season').selectOption('all');
  await expect(page.locator('.view-menu > summary')).toContainText('View: every season');
  await expect(names).toHaveCount(12);
  await expect(row('Old Friend')).toContainText('Donation · 2020-2021');
  await page.getByRole('tab', { name: 'Ask again' }).click();
  await expect(page.locator('.ask-list .title-link')).toHaveText(['Old Friend', 'Never Said Yes']);
  await expect(row('Old Friend').locator('.os-track')).toHaveAttribute('aria-label', 'Step 6 of 6');
  await expect(row('Old Friend')).toContainText(/Thanked[\s\S]*\$4,000[\s\S]*2020-2021[\s\S]*Pat Example/);
  await expect(row('Never Said Yes')).toContainText(/Not this year[\s\S]*nothing yet/);
  await shots('mp-14-again');
  await row('Old Friend').locator('[data-ask]').check();
  await expect(page.locator('#ask-go')).toHaveText(/^Add 1 to/);
  expect(problems).toEqual([]);
});
