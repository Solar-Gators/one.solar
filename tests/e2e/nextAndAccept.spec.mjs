/**
 * "Next: …" after a decision on a request (in the panel beside the queue and on a phone), and accepting several new people at
 * once (160), on Today and in People. Fake backend only. The rules are in tests/acceptSeveral.test.mjs.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const PASS = ['next', 'fake', 'mode', 'only', '5296'].join('-');
const season = `(select value ->> 'season' from app_settings where key = 'general')`;
const shot = async (page, name, opts = {}) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, ...opts }); };
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

async function requests(page) {
  for (const [n, title, price] of [['SG27-951', 'Bearings', 30], ['SG27-952', 'Brake pads', 84], ['SG27-953', 'Cable ties and heat shrink for the whole battery pack harness', 12.5]]) {
    await sql(page, `with r as (insert into requests (request_number, title, status, season, requester, created_at, updated_at)
        values ($1, $2, 'Submitted', ${season}, 'Someone Else', now(), now()) returning id)
      insert into request_items (request_id, position, item_name, quantity, unit_price, vendor) select id, 0, $2, 1, $3, 'A shop' from r`, [n, title, price]);
  }
}
const toast = (page) => page.locator('.os-toast');
const go = (page) => toast(page).locator('.os-toast-go');

test('after a decision: the next request waiting on me, in the same panel, until none is left', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  await signUp(page, { name: 'Quinn Queue', email: 'quinn-next@ufl.edu', password: PASS }, ['admin', 'ce']);
  await requests(page);
  await open(page, '/orders/#/approvals', '#queue .oj-row');
  const order = await page.locator('#queue :is([data-next], .oj-row) .btn').evaluateAll((l) => l.map((a) => a.getAttribute('href')));
  expect(order).toHaveLength(3);
  await page.locator('#queue [data-next] .btn').click();
  const peek = page.locator('aside.peek');
  await peek.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(toast(page)).toContainText('approved.');
  await expect(toast(page)).toContainText('2 left');
  await expect(go(page)).toHaveAttribute('href', order[1]);
  await shot(page, '7-next-laptop');
  await expect(page.getByRole('button', { name: /approve all/i })).toHaveCount(0);

  await go(page).focus();
  await page.keyboard.press('Enter');
  await expect(peek.locator('[data-peek-full]')).toHaveAttribute('href', order[1]);   // beside the list, not a new page
  await expect(page).toHaveURL(/#\/approvals$/);
  await expect(toast(page)).toHaveCount(0);
  await expect(peek.locator('#review-form')).toBeVisible();
  expect(await page.evaluate(() => !!document.activeElement.closest('.peek'))).toBe(true);

  // sent back: the same; the last one has no "Next"
  await peek.locator('#r-comment').fill('Which size?');
  await peek.getByRole('button', { name: 'Request Changes' }).click();
  await expect(toast(page)).toContainText('1 left');
  await expect(go(page)).toHaveAttribute('href', order[2]);
  await go(page).click();
  await expect(peek.locator('[data-peek-full]')).toHaveAttribute('href', order[2]);
  await peek.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(toast(page)).toContainText('approved.');
  await expect(go(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('on a phone "Next" opens the next request\'s own page; one that waits on somebody else is not offered', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 375, height: 800 });
    await page.waitForTimeout(800);   // the side menu slides away
  await signUp(page, { name: 'Quinn Queue', email: 'quinn-phone@ufl.edu', password: PASS }, ['admin', 'ce']);
  await requests(page);
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), 'hal-next@ufl.edu', 'x', '{"full_name":"Hal Here"}')`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'ce' from profiles where email = 'hal-next@ufl.edu'`);
  await sql(page, `update requests set approval_plan = (select jsonb_build_object('type', 'people', 'rule', 'Big', 'people', jsonb_build_array(id)) from profiles where email = 'hal-next@ufl.edu') where request_number = 'SG27-953'`);
  await open(page, '/orders/#/requests/SG27-951', '#review-form');
  await page.locator('[data-decision="approve"]').click();
  await expect(go(page)).toHaveText('Next: Brake pads, $84');
  await expect(toast(page)).toContainText('1 left');
  await fits(page);
  const box = await toast(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await shot(page, '7-next-phone');
  await go(page).click();
  await expect(page).toHaveURL(/#\/requests\/SG27-952$/);
  await expect(page.locator('#review-form')).toBeVisible();
  await expect(toast(page)).toHaveCount(0);
  await page.locator('[data-decision="approve"]').click();
  await expect(toast(page)).toContainText('SG27-952 approved.');
  await expect(go(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

async function newPeople(page) {
  await sql(page, `with d as (insert into org_divisions (name, sort) values ('Zeta Electrical', 91) returning id) insert into org_subsystems (division_id, name, sort) select id, x, 1 from d, unnest(array['Zeta Pack', 'Zeta Telemetry']) x`);
  for (const name of ['New Ann', 'New Bob', 'New Col', 'New Late', 'New Again']) {
    await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data, email_confirmed_at) values (gen_random_uuid(), $1, 'x', $2, now())`, [`${name.toLowerCase().replace(' ', '-')}@ufl.edu`, { full_name: name }]);
  }
  await sql(page, `update auth.users set email_confirmed_at = null where email = 'new-late@ufl.edu'`);
  await sql(page, `insert into removed_people (email, full_name, roles, kind, note, removed_at, removed_by_name) values ('new-again@ufl.edu', 'New Again', '{member}', 'removed', '', now() - interval '3 days', 'Someone')`);
}
const inPack = (page) => sql(page, `select p.full_name n from person_org o join org_subsystems s on s.id = o.subsystem_id join profiles p on p.id = o.user_id where s.name = 'Zeta Pack' order by 1`).then((l) => l.map((x) => x.n));

for (const [where, path, item] of [['Today', '/', '#waiting li'], ['People', '/people/#/people?show=waiting', '[data-user]']]) {
  test(`${where}: tick two new people, put them in a subsystem, accept them; nobody starts ticked`, async ({ page }) => {
    test.setTimeout(150000);
    const problems = await watch(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await signUp(page, { name: 'Ada Admin', email: `ada-${where.toLowerCase()}@ufl.edu`, password: PASS }, ['admin']);
    await newPeople(page);
    await open(page, path, '[data-tick-person]');
    const row = (name) => page.locator(item, { hasText: name });
    const all = page.locator('[data-accept-all]');
    await expect(page.locator('[data-tick-person]')).toHaveCount(5);
    await expect(page.locator('[data-tick-person]:checked')).toHaveCount(0);
    await expect(all).toBeDisabled();
    for (const name of ['New Late', 'New Again']) await expect(row(name).locator('[data-tick-person]')).toBeDisabled();
    await expect(row('New Late')).toContainText('Email not confirmed yet');

    await row('New Ann').locator('[data-tick-person]').focus();
    await page.keyboard.press('Space');
    await row('New Bob').locator('[data-tick-person]').check();
    await expect(all).toHaveText('Accept 2');
    await page.locator('[data-accept-place]').click();
    await page.locator('.pm-pick-q').fill('zeta pack');
    await page.locator('.pm-pick-opt', { hasText: 'Zeta Pack' }).click();
    await expect(page.locator('[data-accept-place]')).toContainText('Put them in: Zeta Pack');
    await all.scrollIntoViewIfNeeded();
    await shot(page, `8-accept-${where.toLowerCase()}`);
    if (process.env.SHOTS) {
      await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
      await shot(page, `8-accept-${where.toLowerCase()}-dark`);
      await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
    }
    await page.setViewportSize({ width: 375, height: 800 });
    await page.waitForTimeout(800);   // the side menu slides away
    await fits(page);
    expect((await page.locator('[data-tick-person]').first().boundingBox()).x).toBeLessThan(60);   // before the name, not after it
    await all.evaluate((b) => b.scrollIntoView({ block: 'center' }));
    await shot(page, `8-accept-${where.toLowerCase()}-phone`);
    await page.setViewportSize({ width: 1280, height: 900 });

    // one of them can't be accepted any more: the other is, and the page says who wasn't
    await sql(page, `update auth.users set email_confirmed_at = null where email = 'new-bob@ufl.edu'`);
    await all.click();
    await expect(page.locator(where === 'Today' ? '#waiting-done' : '.os-toast')).toContainText('New Ann is on the team now. They\'re in Zeta Pack.');
    await expect(page.locator(where === 'Today' ? '#waiting-error' : '[data-errors]')).toContainText('New Bob wasn\'t accepted');
    await expect(row('New Ann')).toHaveCount(0);
    await expect(row('New Col').locator('[data-tick-person]')).not.toBeChecked();
    expect(await inPack(page)).toEqual(['New Ann']);

    // loaded again: nobody is ticked
    await sql(page, `update auth.users set email_confirmed_at = now() where email = 'new-bob@ufl.edu'`);
    await page.reload();
    await expect(page.locator('[data-tick-person]')).toHaveCount(4);
    await expect(page.locator('[data-tick-person]:checked')).toHaveCount(0);
    expect(problems.filter((p) => !/400|haven't confirmed/.test(p))).toEqual([]);
  });
}

test('One "Accept" asks once for the subsystem in the message; closed without an answer, they are on the team without one', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada-one@ufl.edu', password: PASS }, ['admin']);
  await newPeople(page);
  const asks = page.locator('.os-toast');
  for (const [name, path, item, press] of [['New Ann', '/', '#waiting li', 'Accept as Member'], ['New Bob', '/people/#/people?show=waiting', '[data-user]', 'Accept']]) {
    await open(page, path, '[data-tick-person]');
    await page.locator(item, { hasText: name }).getByRole('button', { name: press, exact: true }).click();
    await expect(asks).toContainText(`${name} is on the team. Which subsystem?`);
    await asks.getByRole('button', { name: 'Pick a subsystem' }).click();
    await page.locator('.pm-pick-q').fill('zeta pack');
    await page.locator('.pm-pick-opt', { hasText: 'Zeta Pack' }).click();
    await expect(asks).toContainText(`${name} is in Zeta Pack now.`);
    await expect(page.locator(item, { hasText: name })).toHaveCount(0);
  }
  await page.locator('[data-user]', { hasText: 'New Col' }).getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(asks).toContainText('New Col is on the team. Which subsystem?');
  await asks.getByRole('button', { name: 'Close' }).click();
  expect(await inPack(page)).toEqual(['New Ann', 'New Bob']);
  expect((await sql(page, `select count(*)::int n from person_org o join profiles p on p.id = o.user_id where p.full_name = 'New Col'`))[0].n).toBe(0);
  expect(problems).toEqual([]);
});
