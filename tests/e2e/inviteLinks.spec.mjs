/**
 * Events invite links (076), clicked through on the fake backend: a lead makes an event for "Anyone on the team with
 * the link", copies the link from the event page; a member who wasn't invited opens it and is in (and can RSVP);
 * the lead's page says who joined. No console errors.
 *
 * The accounts exist only in this browser's fake database.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut } from './helpers.mjs';

const TEST_PASS = ['il', 'fake', 'mode', 'only', '5521'].join('-');
const LEAD = { name: 'Lia Lead', email: 'il-lead@ufl.edu', password: TEST_PASS };
const ANA = { name: 'Ana Joiner', email: 'il-ana@ufl.edu', password: TEST_PASS };

async function signIn(page, who) {
  await signOut(page);
  await page.fill('#l-email', who.email);
  await page.fill('#l-pass', who.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
}
const localInput = (page, days) => page.evaluate((n) => {
  const d = new Date(Date.now() + n * 864e5);
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T18:00`;
}, days);

test.describe('invite links', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page;
  let problems;
  let eventHash;
  let joinHash;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = await watch(page);
    await signUp(page, ANA, ['member']);
    await signOut(page);
    await signUp(page, LEAD, ['subsystem_lead']);
  });
  test.afterAll(async () => page?.close());

  test('a lead makes an event for anyone with the link and gets the link on its page', async () => {
    await open(page, '/events/#/events', '.ev-head');
    await page.click('[data-new-menu] summary');
    await page.click('[data-nav="ev-new"]');
    await page.fill('#ev-title', 'Recruiting mixer');
    await page.fill('#ev-start', await localInput(page, 3));
    await page.check('[name=mode][value=link]');
    await expect(page.locator('[data-link-hint]')).toBeVisible();
    await expect(page.locator('.ev-invite-some')).toBeHidden();
    await page.click('[data-submit]');
    await expect(page.locator('.ev-head h1')).toHaveText('Recruiting mixer');
    eventHash = new URL(page.url()).hash;
    await expect(page.locator('.ev-facts')).toContainText('Anyone on the team with the link');
    const url = page.locator('[data-link-url]');
    await expect(url).toHaveValue(/#\/events\/join\/[0-9a-f]{64}$/);
    joinHash = new URL(await url.inputValue()).hash;
    await expect(page.locator('[data-link-copy]')).toBeEnabled();
  });

  test('a member who opens the link is in and can RSVP', async () => {
    await signIn(page, ANA);
    await open(page, `/events/${eventHash}`, '.no-access');
    await expect(page.locator('.no-access h1')).toHaveText('Event not found');   // not invited yet: they can't see it
    await open(page, `/events/${joinHash}`, '.ev-head');
    await expect(page.locator('.ev-head h1')).toHaveText('Recruiting mixer');
    await expect(page.locator('.os-toast').filter({ hasText: 'You\'re in' })).toBeVisible();
    await expect(page.locator('.ev-mine')).toContainText('Are you going?');
    await expect(page.locator('[data-link-box]')).toHaveCount(0);
  });

  test('the lead sees who joined; a new link stops the old one', async () => {
    await signIn(page, LEAD);
    await open(page, `/events/${eventHash}`, '.ev-head');
    await expect(page.locator('.ev-facts')).toContainText('(1 joined)');
    await page.click('[data-link-new]');
    await page.locator('dialog [data-submit]').click();
    await expect(page.locator('[data-link-url]')).not.toHaveValue(new RegExp(`${joinHash.split('/').pop()}$`));
    await signIn(page, ANA);
    await open(page, `/events/${joinHash}`, '.ev-join');
    await expect(page.locator('.ev-join')).toContainText('doesn\'t work anymore');
    expect(problems).toEqual([]);
  });
});
