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
  await q(`insert into org_divisions (name) values ('Electrical'), ('Vehicle Dynamics'), ('Aerostructures')`);
  await q(`insert into org_subsystems (division_id, name) select id, 'Suspension' from org_divisions where name = 'Vehicle Dynamics'`);
  await q(`update scope_records r set body = body || jsonb_build_object('division', d.id) from org_divisions d where r.kind = 'division' and (r.id, d.name) in (('electrical', 'Electrical'), ('vd', 'Vehicle Dynamics'), ('aero', 'Aerostructures'))`);
  const budgets = { field: 'budget_line', defaultFrom: 'subsystem', block: false, order: [], parents: {}, amounts: { Travel: '900', Suspension: '800', 'Aero-Structures': '500', Electrical: '100' } };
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
  expect([electrical, suspension]).toEqual(['#f5c400', '#fa4616']);   // the divisions' own, Suspension's in place of Vehicle Dynamics
  const aero = await color(row('Aero-Structures'));
  expect(aero).toBe('#0021a5');   // the division Aerostructures, written another way
  expect([electrical, suspension, aero]).not.toContain(travel);
  // every slice has the same gap around it, the page's own color, and no color has an edge of its own
  const strokes = await page.locator('.fin-pie-ring path').evaluateAll((all) => [...new Set(all.map((x) => getComputedStyle(x).stroke))]);
  expect(strokes).toEqual([await page.locator('.fin-pie').evaluate((x) => getComputedStyle(x).backgroundColor)]);
  expect(await page.locator('.fin-pie-list i, .fb-name i, .fb-bar .fin-bar i').evaluateAll((all) => all.filter((x) => getComputedStyle(x).boxShadow !== 'none').length)).toBe(0);
  if (process.env.PICS) for (const theme of ['dark', 'light']) { await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.PICS}/budget-colors-${theme}.png` }); }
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
  await expect(page.locator('.fin-source h2 .fo-called')).toHaveText('Student Government');
  await sql(page, 'update finance_funds set expected_on = null');
  await open(page, '/finances/#/finances/funding', '.fin-top');
  await expect(page.locator('.fin-late')).toHaveCount(0);   // nothing late: nothing said
  expect(problems).toEqual([]);
});

/** Sponsors of this season: [name, stage, type, amount, days from now to write again, mine]. */
const addSponsors = async (page, list) => {
  for (const [i, [name, stage, kind, amount, days, mine]] of list.entries()) {
    await sql(page, `insert into sponsor_cards (name, stage, season, kind, amount, follow_up, owner_id, position) values ($1, $2, current_season(), $3, $4, current_date + $5::int,
      case when $6::boolean then (select id from profiles where email like 'bea-%') end, $7)`, [name, stage, kind, amount, days, mine, i]);
  }
};
const oranges = (page) => page.locator('.btn-primary:visible, .os-create:visible').evaluateAll((list) => list.filter((b) => {
  const [r, g, bl] = getComputedStyle(b).backgroundColor.match(/[\d.]+/g).map(Number);
  return r > 180 && g < 120 && bl < 60;
}).map((b) => b.textContent.trim()));

test('Sponsors: who to write to now, the longest late first, and the season\'s money as one bar', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Bea Coordinator', email: 'bea-now@ufl.edu', password }, ['member', 'coordinator']);
  await addSponsors(page, [['Prairie Metals', 'talks', 'In-kind (parts or services)', 2500, -6, false], ['Magnolia Robotics', 'contacted', 'Sponsorship', 1000, -13, true], ['Prairie Bank', 'received', 'Sponsorship', 10000, -20, true],
    ['Gator Tools', 'committed', 'Sponsorship', 3000, 0, true], ['Later Co', 'talks', 'Donation', 7500, 5, true], ['No Thanks', 'declined', 'Donation', 900, -40, true]]);
  await open(page, '/sponsors/', '.sp-now');
  const rows = page.locator('.sp-now li');
  await expect(rows).toHaveText([/Magnolia Robotics.*Contacted.*\$1,000.*13 days late/s, /Prairie Metals.*In talks.*\$2,500.*6 days late/s, /Gator Tools.*Committed.*\$3,000.*Today/s]);
  expect(await oranges(page)).toEqual(['New sponsor', '']);   // one orange button, with its ▾, and it's that one
  await expect(page.locator('.sp-money li')).toHaveText([/\$10,000 in$/, /\$3,000 promised/, /\$7,500 in talks/, /\$1,000 asked or to ask/]);
  await expect(page.locator('.sp-money')).toContainText('+ $2,500 in parts');
  await page.getByRole('button', { name: 'Mine', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Mine', exact: true })).toBeFocused();
  await page.getByRole('button', { name: "Everyone's" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Log contact opens the sponsor with the form ready; logged with a date in 2 weeks, it leaves the list
  await rows.first().getByRole('link', { name: 'Log contact with Magnolia Robotics' }).click();
  await expect(page.locator('#contact-note')).toBeFocused();
  await expect(page).toHaveURL(/#\/sponsors\/[0-9a-f-]{36}$/);
  await page.locator('[data-follow="two"]').click();
  await page.locator('#contact-form [type="submit"]').click();
  await expect(page.locator('#contact-form')).toBeHidden();
  await open(page, '/sponsors/', '.sp-now');
  await expect(rows).toHaveCount(2);

  // with many, five and then all of them
  await addSponsors(page, ['A', 'B', 'C', 'D', 'E'].map((n) => [`Company ${n}`, 'contacted', '', null, -3, false]));
  await page.reload();
  await expect(rows).toHaveCount(5);
  await page.getByRole('button', { name: 'Show all 7' }).click();
  await expect(rows).toHaveCount(7);
  // nobody to write to: the card isn't there, and the top bar's button is orange again
  await sql(page, 'update sponsor_cards set follow_up = null');
  await page.reload();
  await expect(page.locator('.sp-kanban')).toBeVisible();
  await expect(page.locator('.sp-now')).toHaveCount(0);

  // someone who only looks can't log for another person, but can take one nobody has
  await sql(page, `update sponsor_cards set follow_up = current_date - 1 where name in ('Gator Tools', 'Prairie Metals')`);
  await sql(page, `update sponsor_cards set owner_id = null where name = 'Prairie Metals'`);
  await sql(page, `insert into auth.users (id, email, raw_user_meta_data, password) values ('00000000-0000-0000-0000-0000000000ab', 'other-now@ufl.edu', '{"full_name": "Olive Other"}', 'x')`);
  await sql(page, `update sponsor_cards set owner_id = '00000000-0000-0000-0000-0000000000ab' where name = 'Gator Tools'`);
  await sql(page, `update profile_roles set role = 'treasurer' where role = 'coordinator'`);
  await page.reload();
  await expect(rows).toHaveCount(2);
  await expect(rows.locator('.btn')).toHaveText(["I'll reach out"]);
  expect(problems).toEqual([]);
});

test('a sponsor\'s page: the stages as a way, what we still owe them on top, and no way for one who said no', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Bea Coordinator', email: 'bea-owe@ufl.edu', password }, ['member', 'coordinator']);
  await addSponsors(page, [['Prairie Bank', 'received', 'Sponsorship', 10000, 14, true], ['Quiet Co', 'talks', 'Donation', null, 20, true]]);
  const [{ id }] = await sql(page, `select id from sponsor_cards where name = 'Prairie Bank'`);
  const [{ id: quiet }] = await sql(page, `select id from sponsor_cards where name = 'Quiet Co'`);
  await sql(page, `insert into sponsor_promises (card_id, what, due_on, owner_id, done_at) select $1, x.what, current_date + x.days, p.id, case when x.done then now() end
    from profiles p, (values ('Instagram post', -4, false), ('Logo on the car', 12, false), ('Invite to the reveal', 40, false), ('Thank-you letter', -9, true)) x (what, days, done) where p.email = 'bea-owe@ufl.edu'`, [id]);
  await open(page, `/sponsors/#/sponsors/${id}`, '.sp-way');
  await expect(page.locator('.sp-head')).toContainText('$10,000');
  await expect(page.locator('.sp-head')).toContainText('Bea Coordinator leads');
  await expect(page.locator('.sp-way [aria-current="step"]')).toHaveText('Received');
  await expect(page.locator('.sp-way .is-past')).toHaveCount(4);
  await expect(page.locator('.sp-details dt').filter({ hasText: /^(Stage|Amount|Season|Type|Lead)$/ })).toHaveCount(0);
  const card = page.locator('.sp-next [data-next]');
  await expect(card).toContainText('We still owe them: Instagram post');
  await expect(card).toContainText('4 days late');
  expect(await oranges(page)).toEqual(['Mark it done']);
  await expect(page.getByRole('img', { name: '1 of 4 promises kept' })).toBeVisible();
  await expect(page.locator('.sp-promises > li')).toHaveCount(3);
  await page.locator('.head-more summary').click();   // changing it: in ⋯, the card has one button
  await page.locator('.head-more').getByRole('button', { name: 'Change the late promise' }).click();
  await expect(page.locator('.sp-promises input[value="Instagram post"], .sp-page form input:visible').first()).toHaveValue('Instagram post');
  await page.locator('[data-promise-cancel]').click();
  await card.getByRole('button', { name: 'Mark it done' }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('img', { name: '2 of 4 promises kept' })).toBeVisible();

  // nothing owed, nothing due: no highlighted card. A stage by keyboard; Not this year has no way, only the word, and a way back
  await open(page, `/sponsors/#/sponsors/${quiet}`, '.sp-way');
  await expect(page.locator('[data-next]')).toHaveCount(0);
  await expect(page.locator('.sp-next')).toContainText('Follow up with them');
  await page.locator('.sp-way').getByRole('button', { name: 'Committed' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.sp-way [aria-current="step"]')).toHaveText('Committed');
  await page.locator('.head-more summary').click();
  await page.locator('#change-stage').click();
  await page.locator('.pm-pick').getByRole('option', { name: 'Not this year' }).click();
  await expect(page.locator('.sp-head [data-field="stage"]')).toHaveText('Not this year');
  await expect(page.locator('.sp-way')).toHaveCount(0);
  await page.locator('.sp-head [data-f="stage"]').click();
  await page.locator('.pm-pick').getByRole('option', { name: 'In talks' }).click();
  await expect(page.locator('.sp-way [aria-current="step"]')).toHaveText('In talks');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // someone who only looks sees the same, and can press none of it
  await sql(page, `update sponsor_cards set owner_id = null`);
  await sql(page, `update sponsor_promises set owner_id = null, done_at = null`);
  await sql(page, `update profile_roles set role = 'treasurer' where role = 'coordinator'`);
  await page.goto(`/sponsors/#/sponsors/${id}`);
  await page.reload();
  await expect(card).toContainText('We still owe them: Thank-you letter');
  await expect(page.locator('.sp-way button, .sp-head [data-f], .sp-next .btn')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Purchases: the money in three steps, each its own list; nothing there asks for work, the Queue says what waits too long', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Tess Treasurer', email: 'tess-steps@ufl.edu', password }, ['member', 'treasurer']);
  const add = (list) => Promise.all(list.map(([what, vendor, amount, status, days]) => sql(page, `insert into finance_purchases (season, description, vendor, amount, category, dept_status, purchased_on)
    values (current_season(), $1, $2, $3, 'Shell', $4, (now() at time zone 'America/New_York')::date - $5::int)`, [what, vendor, amount, status, days])));
  await add([['Rods', 'Airgas', 72.75, 'to_submit', 7], ['Glue', 'McMaster-Carr', 48.25, 'to_submit', 3], ['Tube', 'Aircraft Spruce', 200, 'ordered', 29], ['Foam', 'Home Depot', 600, 'received', 90], ['Never mind', '', 5, 'cancelled', 90]]);
  await open(page, '/finances/#/finances/purchases', '.fp-steps');
  const steps = page.getByRole('group', { name: 'Steps' }).getByRole('button');
  const rows = page.locator('#ledger-body tr[data-line]');
  const amber = page.locator('.fp-steps .is-soon, #ledger-body .is-late');
  await expect(steps).toHaveText([/\$121\s+2 to submit\s+longest 7 days/, /\$200\s+1 on the way\s+longest 29 days/, /\$600\s+1 done\s*$/]);
  await expect(amber).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Quick lists' }).getByRole('button')).toHaveCount(0);
  await expect(rows).toHaveText([/Glue/, /Rods/, /Tube/, /Foam/, /Never mind/]);   // newest first, each with its status
  await expect(rows.first().locator('.os-tile')).toHaveText('MC');
  await expect(rows.locator('.fp-status')).toHaveText(['To submit', 'To submit', 'Ordered', 'Received', 'Cancelled']);

  // a step is its list; again is all of them. By keyboard, and it stays where it was
  await steps.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(steps.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(steps.nth(1)).toBeFocused();
  await steps.nth(2).click();
  await expect(rows).toHaveText([/Foam/]);
  await steps.nth(2).click();
  await expect(page.locator('.fp-steps [aria-pressed="true"]')).toHaveCount(0);
  await expect(rows).toHaveCount(5);

  // what the department approved is ready to order: a choice under View, and its chip says it in words
  await sql(page, `update finance_purchases set purchased_on = purchased_on - 1`);
  await sql(page, `insert into finance_purchases (season, description, amount, dept_status, purchased_on) values (current_season(), 'Resin', 30, 'dept_approved', current_date)`);
  await page.reload();
  await expect(steps).toContainText([/longest 8 days/, /longest 30 days/, /done/]);
  await expect(amber).toHaveCount(0);
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-filter="status"]').selectOption('@ready');
  await expect(rows).toHaveText([/Resin/]);
  await expect(page.locator('.list-chip')).toContainText('Step: Ready to order (1)');
  // the Queue: 8 days to submit is too long (7 isn't)
  await page.getByRole('link', { name: '3 to do in the Queue' }).click();
  await expect(page.locator('.oj-since.is-late')).toHaveText('8 days');
  await expect(page.locator('#to-order .oj-row', { hasText: 'Glue' }).locator('.oj-since')).toHaveText('4 days');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(problems).toEqual([]);
});
