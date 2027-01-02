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
import { quiet, watch, open, signUp, signOut, createFromMenu, sql } from './helpers.mjs';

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
const isoIn = (page, days) => page.evaluate((n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), days);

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
    // Sam leads the brakes, with Ana in it: they are asked first, and the button says how many that is
    await sql(page, `with d as (insert into org_divisions (name) values ('Test division') returning id), s as (insert into org_subsystems (division_id, name) select id, 'Test brakes' from d returning id, division_id)
      insert into person_org (user_id, division_id, subsystem_id, main, leads) select p.id, s.division_id, s.id, true, p.email = $1 from s, profiles p where p.email in ($1, $2)`, [LEAD.email, ANA.email]);
    await open(page, '/events/#/events/new', '.ev-form');
    await expect(page.locator('[name=mode]:checked')).toHaveAccessibleName('Test brakes, 2 people');
    await expect(page.locator('[data-submit]')).toHaveText('Create event for 2 people');
    await open(page, '/events/#/events', '.ev-head');
    await createFromMenu(page, '#/events/poll/new');
    await expect(page.locator('.ev-poll-form')).toBeVisible();
    await expect(page.locator('[data-submit]')).toHaveText('Send poll to 2 people');
    await page.getByRole('radio', { name: /^Everyone on the team/ }).check();
    await expect(page.locator('[data-submit]')).toHaveText(/^Send poll to ([3-9]|\d\d+) people$/);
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
    // On a phone "Saving…" gets a line of its own: the grid must not move under the finger (a second tap then cleared the first)
    const size = page.viewportSize();
    for (const width of [390, 375, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const tops = await page.evaluate(() => {
        const [say, grid] = [document.querySelector('[data-saved]'), document.querySelector('#ev-mine')];
        const was = say.textContent;
        const all = ['', 'Saving…', 'Saved'].map((words) => ((say.textContent = words), grid.getBoundingClientRect().top));
        say.textContent = was;
        return all;
      });
      expect(new Set(tops).size, `${width} wide: ${tops}`).toBe(1);
    }
    await page.setViewportSize(size);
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
    await createFromMenu(page, '#/events/schedule/new');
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

  test('a night shift over the March clock change ends when it says, and changing only a label moves nothing', async () => {
    await open(page, `/events/${scheduleUrl}`, '.ev-head');
    // The Saturday before the second Sunday of next March: the clocks go forward that night.
    const sat = await page.evaluate(() => { const y = new Date().getFullYear() + 1; const d = new Date(Date.UTC(y, 2, 1)); return new Date(Date.UTC(y, 2, 1 + ((7 - d.getUTCDay()) % 7) + 7 - 1)).toISOString().slice(0, 10); });
    const add = async (date, start, end, label) => {
      await page.click('[data-add-series]');
      const dlg = page.locator('dialog');
      await dlg.locator('[data-freq=once]').click();   // just one
      await dlg.locator('[name=from]').fill(date);
      await dlg.locator('[name=start]').selectOption(String(start));
      await dlg.locator('[name=end]').selectOption(String(end));
      await dlg.locator('[name=label]').fill(label);
      await dlg.locator('[data-submit]').click();
      await expect(dlg).toHaveCount(0);
    };
    await page.click('[data-show="all"]');
    await add(sat, 22 * 60, 6 * 60, 'Charging');
    await add(sat, 21 * 60, 1440, 'Late');
    const relabel = async (was, now, end) => {
      const shift = page.locator('.ev-shift').filter({ hasText: was });
      await expect(shift).toContainText(end);
      await quiet(page);   // the list is drawn anew after a shift is added: one opened before that closes again
      await shift.locator('summary').first().click();
      await shift.locator('[data-edit-shift]').click();
      const dlg = page.locator('dialog');
      await dlg.locator('[name=label]').fill(now);
      await dlg.locator('[data-submit]').click();
      await expect(dlg).toHaveCount(0);
      await expect(page.locator('.ev-shift').filter({ hasText: now })).toContainText(end);
    };
    await relabel('Charging', 'Battery', '10:00 PM – 6:00 AM');
    await relabel('Late', 'Molds', '9:00 PM – 12:00 AM');
    expect(problems).toEqual([]);
  });

  test('duplicating an event over a clock change, from the form to saved, keeps 6:30 PM', async () => {
    // The Wednesdays before the clocks change next March and November.
    const weds = await page.evaluate(() => { const y = new Date().getFullYear() + 1; const sunday = (m, nth) => 1 + ((7 - new Date(Date.UTC(y, m, 1)).getUTCDay()) % 7) + 7 * (nth - 1);
      return [[2, sunday(2, 2)], [10, sunday(10, 1)]].map(([m, d]) => [-4, 3].map((n) => new Date(Date.UTC(y, m, d + n)).toISOString().slice(0, 10))); });
    for (const [day, next] of weds) {
      await open(page, '/events/#/events/new', '.ev-form');
      await page.fill('#ev-title', `Meeting ${day}`);
      await page.fill('#ev-start', `${day}T18:30`);
      await page.fill('#ev-end', `${day}T20:00`);
      await page.click('[data-submit]');
      await expect(page.locator('.ev-head h1')).toHaveText(`Meeting ${day}`);
      await page.locator('.ev-head .ev-more summary').click();
      await page.getByRole('link', { name: 'Duplicate' }).click();
      await expect(page.locator('.ev-head h1')).toHaveText(`Duplicate Meeting ${day}`);
      await expect(page.locator('#ev-start')).toHaveValue(`${next}T18:30`);
      await expect(page.locator('#ev-end')).toHaveValue(`${next}T20:00`);
      await page.fill('#ev-title', `Copy ${next}`);
      await page.click('[data-submit]');
      await expect(page.locator('.ev-head h1')).toHaveText(`Copy ${next}`);
      await expect(page.locator('main')).toContainText('6:30 PM – 8:00 PM');
      const saved = await page.evaluate((t) => window.fakeSql(`select to_char(starts_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') as s,
        to_char(ends_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') as e from ev_events where title = $1`, [t]), `Copy ${next}`);
      expect(saved.rows ?? saved).toEqual([{ s: `${next} 18:30`, e: `${next} 20:00` }]);
    }
    expect(problems).toEqual([]);
  });

  test('a member signs up, then offers the shift to anyone', async () => {
    await signIn(page, ANA);
    await open(page, '/events/#/events', '.ev-head');
    await page.locator('.ev-plain li').filter({ hasText: 'Shop nights' }).getByRole('link', { name: 'Sign up' }).click();
    const card = page.locator('.ev-sheet-card').first();
    await card.locator('[data-sign-up]').dblclick();   // a double click signs up once, with no red message
    await expect(page.locator('.ev-sheet-card.is-mine')).toHaveCount(1);
    await expect(page.locator('.ev-sheet-card.is-mine')).toContainText('Confirmed');
    await expect(page.getByText('already on this shift')).toHaveCount(0);
    await page.locator('.ev-sheet-card.is-mine [data-give]').click();
    await page.locator('dialog [data-submit]').click();
    // still theirs until somebody takes it, and the page says so (here, and on My schedule)
    await expect(page.locator('.ev-sheet-card.is-mine')).toContainText('Offered to anyone. You\'re still on it until someone takes it.');
    await page.locator('.ev-sheet-card.is-mine').getByRole('button', { name: 'Cancel my shift' }).click();
    await expect(page.locator('dialog .form-actions button')).toHaveText(['Keep my shift', 'Cancel my shift']);
    await page.getByRole('button', { name: 'Keep my shift' }).click();
    // It's on their schedule
    await open(page, '/events/#/events', '.ev-head');
    await expect(page.locator('.ev-row-shift')).toContainText('Shop nights');
    await expect(page.locator('.ev-row-shift')).toContainText('Offered, still yours');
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
