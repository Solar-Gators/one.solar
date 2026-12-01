/**
 * Events scheduling (075), clicked through like a person would, on the fake backend:
 *   Find a time: a lead sends a poll from + New; a member answers it from "Needs you" by dragging over the grid;
 *   the lead sees the best time and makes it an event (the form is filled in, and saving decides the poll).
 *   Shift schedules: the lead makes a schedule from + New, adds Tuesday/Thursday shifts with a repeat, and publishes
 *   it; a member signs up on the sheet, then offers the shift to anyone; another member takes it from My schedule;
 *   the lead sees them on Coverage. No console errors anywhere.
 *
 * The accounts exist only in this browser's fake database.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut } from './helpers.mjs';

const TEST_PASS = ['sc', 'fake', 'mode', 'only', '3317'].join('-');
const LEAD = { name: 'Sam Lead', email: 'sc-lead@ufl.edu', password: TEST_PASS };
const ANA = { name: 'Ana Member', email: 'sc-ana@ufl.edu', password: TEST_PASS };
const BEN = { name: 'Ben Member', email: 'sc-ben@ufl.edu', password: TEST_PASS };

async function signIn(page, who) {
  await signOut(page);
  await page.fill('#l-email', who.email);
  await page.fill('#l-pass', who.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
}
/** An ISO date this many days from today (the browser's). */
const isoIn = (page, days) => page.evaluate((n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), days);

test.describe('scheduling', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page;
  let problems;
  let pollUrl;
  let scheduleUrl;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = await watch(page);
    for (const who of [ANA, BEN]) {
      await signUp(page, who, ['member']);
      await signOut(page);
    }
    await signUp(page, LEAD, ['subsystem_lead']);
  });
  test.afterAll(async () => page?.close());

  test('a lead sends a "Find a time" poll from + New', async () => {
    await open(page, '/events/#/events', '.ev-head');
    await page.click('[data-new-menu] summary');
    await page.click('[data-nav="ev-poll-new"]');
    await expect(page.locator('.ev-poll-form')).toBeVisible();
    await page.fill('#pl-title', 'Design review');
    await page.click('[data-days-mode="weekdays"]');
    await page.fill('[name=wd_from]', await isoIn(page, 7));
    await page.click('[data-wd-apply]');
    await expect(page.locator('[data-days-count]')).toContainText('5 days picked');
    await page.click('[data-submit]');
    await expect(page.locator('.ev-head h1')).toHaveText('Design review');
    pollUrl = new URL(page.url()).hash;
    expect(pollUrl).toMatch(/^#\/events\/poll\//);
  });

  test('a member answers from "Needs you" by dragging over the grid', async () => {
    await signIn(page, ANA);
    await open(page, '/events/#/events', '.ev-head');
    const needs = page.locator('.ev-needs');
    await expect(needs).toContainText('Design review');
    await needs.getByRole('link', { name: 'Answer' }).click();
    const first = page.locator('#ev-mine .ev-slot[data-d="0"][data-i="0"]');
    const fourth = page.locator('#ev-mine .ev-slot[data-d="0"][data-i="3"]');
    await expect(first).toBeVisible();
    const a = await first.boundingBox();
    const b = await fourth.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator('#ev-mine .ev-slot.is-free')).toHaveCount(4);
    await expect(page.locator('[data-saved]')).toHaveText('Saved');
    // It's no longer waiting on them
    await open(page, '/events/#/events', '.ev-head');
    await expect(page.locator('.ev-needs')).toHaveCount(0);
  });

  test('the lead sees the best time and makes it an event; saving decides the poll', async () => {
    await signIn(page, LEAD);
    await open(page, `/events/${pollUrl}`, '.ev-head');
    await expect(page.locator('[data-answered]')).toContainText('1 of');
    await expect(page.locator('.ev-best-row').first()).toContainText('1 of 2 free');   // Ana answered; Ana and Ben are asked
    await page.locator('[data-make]').first().click();
    await expect(page.locator('#ev-title')).toHaveValue('Design review');
    expect(await page.locator('#ev-start').inputValue()).not.toBe('');
    await page.click('[data-submit]');
    await expect(page.locator('.ev-head h1')).toHaveText('Design review');
    await open(page, `/events/${pollUrl}`, '.ev-head');
    await expect(page.locator('.alert-success')).toContainText('Decided');
  });

  test('the lead makes a shift schedule, adds repeating shifts and publishes it', async () => {
    await open(page, '/events/#/events', '.ev-head');
    await page.click('[data-new-menu] summary');
    await page.click('[data-nav="ev-schedule-new"]');
    await expect(page.locator('.ev-form')).toBeVisible();
    await page.fill('#sc-title', 'Shop nights');
    await page.fill('#sc-cut', '0');
    await page.click('[data-submit]');
    await expect(page.locator('.ev-head h1')).toHaveText('Shop nights');
    await expect(page.locator('.alert-info')).toContainText('draft');
    scheduleUrl = new URL(page.url()).hash;
    await page.click('[data-add-series]');
    const dlg = page.locator('dialog');
    await dlg.locator('[name=from]').fill(await isoIn(page, 1));
    await dlg.locator('[name=until]').fill(await isoIn(page, 14));
    await expect(dlg.locator('[data-preview]')).toContainText('4 shifts');
    // the length is sent (a field named "length" was read as the form's field count, so it was dropped)
    await dlg.locator('[name=shift_length]').selectOption('120');
    await expect(dlg.locator('[data-preview]')).toContainText('6:00 pm–8:00 pm');
    await dlg.locator('.ev-role-max').first().fill('1');
    await dlg.locator('[data-submit]').click();
    await expect(dlg).toHaveCount(0);
    await expect(page.locator('.ev-cov-stats')).toContainText('4 need people');
    await expect(page.locator('.ev-series-list')).toContainText('6:00 pm–8:00 pm');
    // 2 hours long, whatever time zone the browser is in (CI runs on UTC, so 6 pm team time shows as 11 PM)
    const span = (await page.locator('.ev-shift').first().innerText()).match(/(\d+):(\d\d) ([AP]M) – (\d+):(\d\d) ([AP]M)/);
    const mins = (h, m, ap) => ((+h % 12) + (ap === 'PM' ? 12 : 0)) * 60 + +m;
    expect(span).not.toBeNull();
    expect((mins(span[4], span[5], span[6]) - mins(span[1], span[2], span[3]) + 1440) % 1440).toBe(120);
    await page.click('[data-publish]');
    await page.locator('dialog [data-submit]').click();
    await expect(page.locator('.ev-head')).toContainText('Published');
  });

  test('a member signs up, then offers the shift to anyone', async () => {
    await signIn(page, ANA);
    await open(page, '/events/#/events', '.ev-head');
    await page.locator('.ev-plain li').filter({ hasText: 'Shop nights' }).getByRole('link', { name: 'Sign up' }).click();
    const card = page.locator('.ev-sheet-card').first();
    await card.locator('[data-sign-up]').click();
    await expect(page.locator('.ev-sheet-card.is-mine')).toHaveCount(1);
    await expect(page.locator('.ev-sheet-card.is-mine')).toContainText('Confirmed');
    await page.locator('.ev-sheet-card.is-mine [data-give]').click();
    await page.locator('dialog [data-submit]').click();
    await expect(page.locator('.ev-sheet-card.is-mine')).toContainText('Offered to anyone');
    // It's on their schedule
    await open(page, '/events/#/events', '.ev-head');
    await expect(page.locator('.ev-card-shift')).toContainText('Shop nights');
  });

  test('another member takes it from My schedule; the lead sees them on Coverage', async () => {
    await signIn(page, BEN);
    await open(page, '/events/#/events', '.ev-head');
    await page.locator('.ev-plain li').filter({ hasText: 'Up for grabs' }).getByRole('link', { name: 'See it' }).click();
    await page.locator('.ev-swaps [data-take]').click();
    await expect(page.locator('.ev-sheet-card.is-mine')).toHaveCount(1);
    await signIn(page, LEAD);
    await open(page, `/events/${scheduleUrl}`, '.ev-head');
    await page.click('[data-show="all"]');
    await expect(page.locator('.ev-person[data-c]')).toContainText(['Ben Member']);
    await expect(page.locator('.ev-person[data-c]').filter({ hasText: 'Ana Member' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Log' }).click();
    await expect(page.locator('.ev-log')).toContainText('took a shift');
    expect(problems).toEqual([]);
  });
});
