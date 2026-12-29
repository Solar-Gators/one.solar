/**
 * The Alumni page opens with the car (mp-16): signed out, with needs of every kind, one sorted, and with nothing at all. The card opens the need;
 * its button opens the reply form with that choice made. Fake backend only.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const MEMBER = { name: 'Mia Member', email: 'home-member@ufl.edu', password: ['home', 'fake', 'e2e', 1].join('-') };
/** How many other buttons are as orange as the one on the car. */
const orange = (page) => page.locator('.hero .btn-primary, .btn-primary:not(.hero *)').evaluateAll((all) => {
  all.sort((a, b) => !!b.closest('.hero') - !!a.closest('.hero'));
  const [hero, ...rest] = all.filter((b) => b.offsetParent).map((b) => getComputedStyle(b).backgroundColor);
  return rest.filter((c) => c === hero).length;
});

test('the car, the counts and the cards', async ({ page }) => {
  test.setTimeout(120000);
  const problems = await watch(page);
  await open(page, '/sgaa/?fake', '.hero');
  await expect(page.locator('.hero .btn-primary')).toHaveText('How to help');   // nothing needed yet
  await expect(page.locator('.counts')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('There is nothing we need right now.');

  await signUp(page, MEMBER, ['member']);
  await sql(page, `insert into sgaa_needs (title, summary, kind, subsystem, missing, cost_estimate, quantity, needed_by, urgency, status, outcome, met_note, met_at, sort) values
    ('Tunnel time', 'Two hours before the shell is cut.', 'expertise', 'Aero', 'A contact at a lab', null, '', current_date + 40, 'normal', 'open', '', '', null, 1),
    ('Cell holders', 'Our printers can not run this plastic.', 'parts', 'Battery', '', 640, '240 pieces', current_date + 2, 'high', 'open', '', '', null, 2),
    ('Travel money', 'Hotel and fuel.', 'money', '', '', 4200, '', null, 'normal', 'open', '', '', null, 3),
    ('Ratchet straps', 'For the trailer.', 'parts', 'Trailer', '', null, '', null, 'normal', 'met', 'helped', 'Six arrived.', now(), 4)`);
  await sql(page, `update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);   // offers from strangers need email
  await sql(page, `insert into sgaa_updates (title, body, published) values ('The chassis is welded', 'Done.', true)`);
  await signOut(page);

  await open(page, '/sgaa/?fake', '.need-card');
  const photo = page.locator('.hero img');
  await expect(photo).toHaveAttribute('alt', /solar car/);
  await expect.poll(() => photo.evaluate((i) => i.naturalWidth)).toBeGreaterThan(1000);
  await expect(page.locator('.counts a')).toHaveText(['3 things we need', '1 sorted by an alum', 'The chassis is welded today']);
  await expect(page.locator('.need-card')).toHaveCount(3);
  await expect(page.locator('.need-foot .btn')).toHaveText(['I can make or send this', 'I know someone', 'I can give']);   // urgent first
  await expect(page.locator('.need-card').first().locator('.os-date')).toHaveClass(/is-soon/);
  await expect(page.locator('.thanks-row')).toContainText('Six arrived.');
  await expect(page.locator('.hero a', { hasText: 'Join as an alum' })).toBeVisible();
  expect(await orange(page)).toBe(0);   // Sign in, in the top bar, is white here
  expect(await page.locator('main').innerText()).not.toMatch(/\p{Extended_Pictographic}/u);

  // the button opens the reply form with that choice made; the rest of the card opens the need
  for (const [words, kind] of [['I know someone', 'intro'], ['I can make or send this', 'part'], ['I can give', 'money']]) {
    await open(page, '/sgaa/?fake', '.need-card');
    await page.locator('.need-foot .btn', { hasText: words }).click();
    await expect(page.locator(`[name=kind][value=${kind}]`)).toBeChecked();
  }
  await open(page, '/sgaa/?fake#/', '.need-card');
  await page.locator('.need-card').first().click({ position: { x: 30, y: 30 } });
  await expect(page.locator('main h1')).toHaveText('Cell holders');
  await page.goBack();
  await page.locator('.hero .btn-primary').click();
  await expect(page.locator('main h1')).toHaveText('What we need');
  await expect(page.locator('.need-card')).toHaveCount(3);

  // a phone: the car above its words, nothing wider than the screen
  await page.setViewportSize({ width: 375, height: 740 });
  for (const at of ['#/', '#/needs']) {
    await open(page, `/sgaa/?fake${at}`, '.need-card');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), at).toBeLessThanOrEqual(0);
  }
  await open(page, '/sgaa/?fake#/', '.hero');
  const [img, words] = [await photo.boundingBox(), await page.locator('.hero h1').boundingBox()];
  expect(img.y + img.height).toBeLessThanOrEqual(words.y);
  expect(problems).toEqual([]);
});
