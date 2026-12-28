/**
 * Doing something doesn't mean you're finished: after an approval, a save or a tick the page stays where it was, with
 * the same scroll, open sections, filters and half-typed text; Back returns to the same place in a list. (The Workbench's
 * own pages have their own tests.)
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

const password = 'fake-only-stay-pass-1';
const PHONE = { width: 390, height: 844 };
const SEASON = `(select value ->> 'season' from app_settings where key = 'general')`;
const y = (page) => page.evaluate(() => Math.round(window.scrollY));
/** Still at `was` once the page has settled (give or take a few pixels). */
const stays = async (page, was) => {
  await page.waitForTimeout(900);
  expect(Math.abs(await y(page) - was), `scrolled from ${was} to ${await y(page)}`).toBeLessThan(40);
};
const request = (page, no, title, status = 'Submitted') => sql(page, `with r as (insert into requests (request_number, title, status, season, requester)
  values ($1::text, $2::text, $3::text, ${SEASON}, 'Rae Requester') returning id) insert into request_items (request_id, item_name, quantity, unit_price) select id, 'Bolt M5', 2, 3 from r`, [no, title, status]);
/** Made-up people: "Sam Number 11" … with addresses like sam11@ufl.edu. */
const people = (page, name, from, to) => sql(page, `insert into auth.users (id, email, password, raw_user_meta_data, email_confirmed_at)
  select gen_random_uuid(), $1 || n || '@ufl.edu', 'fake', jsonb_build_object('full_name', $2::text || ' ' || n), now() from generate_series($3::int, $4::int) n`, [name.split(' ')[0].toLowerCase(), name, from, to]);
/** Scroll until this is near the top, below the site's own bar. */
const bring = async (page, target) => {
  await target.evaluate((t) => window.scrollBy(0, t.getBoundingClientRect().top - 180));
  await page.waitForTimeout(200);
  return y(page);
};

test('Requests on a phone: Back returns to the same place in the list, with "Show more" still open', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize(PHONE);
  await signUp(page, { name: 'Lee Lead', email: 'stay-list@ufl.edu', password }, ['admin', 'treasurer']);
  await sql(page, `insert into requests (request_number, title, status, season, requester)
    select 'SG27-' || (400 + n), 'Order number ' || n, 'Submitted', ${SEASON}, 'Rae Requester' from generate_series(1, 130) n`);
  await open(page, '/orders/#/requests', 'tr[data-href]');
  await page.click('#more');
  await expect(page.locator('#results tr[data-href]')).toHaveCount(130);
  const row = page.locator('#results tr[data-href]').nth(115);
  await row.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const was = await y(page);
  expect(was).toBeGreaterThan(1000);
  await row.locator('a').first().click();
  await expect(page.locator('#activity')).toBeVisible();
  expect(await y(page)).toBe(0);   // another page starts at its top
  await page.goBack();
  await expect(page.locator('#results tr[data-href]')).toHaveCount(130);
  await stays(page, was);
  await page.goForward();
  await expect(page.locator('#activity')).toBeVisible();
  await stays(page, 0);
  // opening the list from its own link is a new visit: from the top
  await page.evaluate(() => { location.hash = '#/requests'; });
  await expect(page.locator('#results tr[data-href]').first()).toBeVisible();
  await stays(page, 0);
  expect(problems).toEqual([]);
});
