/** The more visual Finances and Sponsors: colors of divisions, late money as bars, "Follow up now", and a sponsor's page. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const password = 'fake-only-money-look-1';
const color = (loc) => loc.first().evaluate((x) => getComputedStyle(x).getPropertyValue('--c').trim());

test('Finances: a division has its color from the CE Scope Map, and a category keeps its own on every page and in an earlier season', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-look@ufl.edu', password }, ['member', 'treasurer']);
  const q = (text, params) => sql(page, text, params);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  const year = Number(season.slice(0, 4));
  const before = `${year - 1}-${year}`;
  await q(`insert into org_divisions (name) values ('Electrical'), ('Vehicle Dynamics')`);
  await q(`insert into org_subsystems (division_id, name) select id, 'Suspension' from org_divisions where name = 'Vehicle Dynamics'`);
  await q(`update scope_records r set body = body || jsonb_build_object('division', d.id) from org_divisions d where r.kind = 'division' and (r.id, d.name) in (('electrical', 'Electrical'), ('vd', 'Vehicle Dynamics'))`);
  const budgets = { field: 'budget_line', defaultFrom: 'subsystem', block: false, order: [], parents: {}, amounts: { Travel: '900', Suspension: '800', Electrical: '100' } };
  await q(`update app_settings set value = value || jsonb_build_object('budgets', $1::jsonb) where key = 'workflow'`, [JSON.stringify(budgets)]);
  await q(`insert into finance_purchases (season, description, amount, category, dept_status, purchased_on) values
    ($1, 'Vans', 40, 'Travel', 'received', $2), ($1, 'Rod ends', 30, 'Suspension', 'received', $2), ($1, 'Wire', 20, 'Electrical', 'received', $2)`, [season, `${year}-09-10`]);
  await q('alter table finance_purchases disable trigger user');   // (a season that ended refuses new ones)
  await q(`insert into finance_purchases (season, description, amount, category, dept_status, purchased_on) values
    ($1, 'Wire', 900, 'Electrical', 'received', $2), ($1, 'Paint', 500, 'Paint', 'received', $2), ($1, 'Vans', 10, 'Travel', 'received', $2)`, [before, `${year - 1}-09-10`]);
  await q('alter table finance_purchases enable trigger user');

  await open(page, '/finances/#/finances/budget', '.fin-budgets [data-item]');
  const row = (name) => page.locator(`.fin-budgets [data-item="${name}"]`);
  const [electrical, suspension, travel] = [await color(row('Electrical')), await color(row('Suspension')), await color(row('Travel'))];
  expect([electrical, suspension]).toEqual(['#257de0', '#5531f0']);   // the divisions' own, Suspension's in place of Vehicle Dynamics
  expect([electrical, suspension]).not.toContain(travel);
  expect(await color(page.locator('path[data-slice="Travel"]'))).toBe(travel);
  await page.locator('[data-tab="funding"]').click();
  for (const [name, c] of [['Electrical', electrical], ['Suspension', suspension], ['Travel', travel]]) expect(await color(page.locator(`.flow-art [data-go-category="${name}"] [class^="pie-"]`))).toBe(c);

  // last season, with other sizes: the same colors, and one of its own for what isn't there any more
  await open(page, `/finances/#/finances/${before}/budget`, '.fin-budgets [data-item="Paint"]');
  expect([await color(row('Electrical')), await color(row('Travel'))]).toEqual([electrical, travel]);
  expect([electrical, travel]).not.toContain(await color(row('Paint')));
  expect(problems).toEqual([]);
});

test('Funding: late money is a line each, with what came in and how late, and opens its source; donated parts are not in it', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia-late@ufl.edu', password }, ['member', 'treasurer']);
  await sql(page, `insert into finance_funds (season, name, kind, expected, received, expected_on) values
    (current_season(), 'Student Government', 'University allocation', 20000, 8000, current_date - 9), (current_season(), 'College', 'Department', 500, null, current_date - 1),
    (current_season(), 'Alumni', 'Donation', 900, 100, current_date + 20), (current_season(), 'Carbon fiber', 'In-kind (parts or services)', 700, 0, current_date - 30)`);
  await open(page, '/finances/#/finances/funding', '.fin-late');
  const rows = page.locator('.fin-late li');
  await expect(rows).toHaveText([/Student Government\s*\$12,000 to come\s*9 days late/, /College\s*\$500 to come\s*1 day late/]);
  await expect(rows.first().getByRole('img', { name: '$8,000 of $20,000 is in' })).toBeVisible();
  await expect(rows.nth(1).locator('.is-in')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await rows.first().getByRole('link').click();
  await expect(page.locator('.fin-source h2')).toHaveText('Student Government');
  await sql(page, 'update finance_funds set expected_on = null');
  await open(page, '/finances/#/finances/funding', '.fin-top');
  await expect(page.locator('.fin-late')).toHaveCount(0);   // nothing late: nothing said
  expect(problems).toEqual([]);
});
