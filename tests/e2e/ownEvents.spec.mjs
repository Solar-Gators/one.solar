/**
 * My schedule opens with the next three weeks (id-02): drawn by your answer, a day pressed opens what's on it, the next seven days on
 * a phone, and the question still on the first screen. SHOTS=folder saves pictures.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays, pause } from './helpers.mjs';

const PASS = ['own', 'fake', 'mode', 'only', '2208'].join('-');
const KOFI = { name: 'Kofi Member', email: 'own-kofi@ufl.edu', password: PASS };

test.describe('the next three weeks', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page, problems, me, other;
  const id = {};
  /** An event so many days from today at an hour, lasting so long, asked of Kofi (unless hosted). */
  const add = async (title, days, category, { hour = 10, hours = 2, answer, host = other, ask = true, more = '', schedule = null } = {}) => {
    const at = await page.evaluate(([d, h, n]) => {
      const a = new Date(); a.setDate(a.getDate() + d); a.setHours(h, 0, 0, 0);
      return [a.toISOString(), new Date(+a + n * 36e5).toISOString()];
    }, [days, hour, hours]);
    const [row] = await sql(page, `insert into ev_events (title, category_id, starts_at, ends_at, location, invite, ask_rsvp, host_id, created_by, kind, schedule_id)
      values ($1, (select id from ev_categories where name = $2), $3, $4, 'Shop', $9, $5, $6, $6, $7, $8) returning id`, [title, category, ...at, ask, host, schedule ? 'shift' : 'event', schedule, { people: host === me ? [other] : [me] }]);
    if (host !== me) await sql(page, 'insert into ev_invitees (event_id, user_id, excused) values ($1, $2, $3) on conflict do nothing', [row.id, me, more === 'excused']);
    if (answer) await sql(page, 'insert into ev_rsvps (event_id, user_id, answer) values ($1, $2, $3)', [row.id, me, answer]);
    if (more === 'cancelled') await sql(page, 'update ev_events set cancelled_at = now() where id = $1', [row.id]);
    return (id[title] = row.id);
  };
  const day = (n) => page.evaluate(async (d) => { const a = new Date(); a.setDate(a.getDate() + d); return (await import('/orders/js/events/core.js')).dayKey(a); }, n);
  const cell = async (n) => page.locator(`[data-day="${await day(n)}"]`);
  const shot = async (name) => {
    if (!process.env.SHOTS) return;
    await page.evaluate(() => scrollTo(0, 0));
    await pause(page, 500);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  };
  const sizes = async (name) => {
    for (const [k, width, height] of [['computer', 1280, 720], ['phone', 375, 812]]) {
      await page.setViewportSize({ width, height });
      await shot(`${name}-${k}`);
      await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
      await shot(`${name}-${k}-dark`);
      await page.evaluate(() => delete document.documentElement.dataset.theme);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
  };

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    problems = await watch(page);
    await undoStays(page);
    await signUp(page, KOFI, ['member']);
    await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), 'own-nadia@ufl.edu', 'none', '{"full_name":"Nadia Lead"}')`);
    [{ id: me }] = await sql(page, 'select id from profiles where email = $1', [KOFI.email]);
    [{ id: other }] = await sql(page, `select id from profiles where email = 'own-nadia@ufl.edu'`);
  });
  test.afterAll(async () => page?.close());

  test('nothing in three weeks: no calendar, and no line under the title', async () => {
    await add('Far off', 30, 'Workday', { answer: 'yes' });
    await open(page, '/events/#/events', '.ev-head');
    await expect(page.locator('[data-coming]')).toContainText('Far off');
    await expect(page.locator('.ev-wk')).toHaveCount(0);
    await expect(page.locator('.ev-head .subtitle')).toHaveCount(0);
  });

  test('like the mockup: filled, dashed, crossed out, with the key in words, and the question on the first screen', async () => {
    await add('Battery module workday', 1, 'Workday');
    await add('Module 5 pull test', 7, 'Testing day');
    await add('Build day', 9, 'Workday', { answer: 'yes' });
    await add('School visit', 13, 'Outreach', { answer: 'no', hour: 13 });
    await page.reload();
    await expect(page.locator('.ev-wk-day')).toHaveCount(21);
    for (const [n, look, words] of [[1, 'ask', 'Battery module workday at 10:00 AM, not answered yet'], [7, 'ask', 'Module 5 pull test at 10:00 AM, not answered yet'], [9, 'going', 'Build day at 10:00 AM, you\'re going'], [13, 'no', 'School visit at 1:00 PM, you can\'t make it']]) {
      const c = await cell(n);
      await expect(c.locator('.ev-wk-chip')).toHaveClass(`ev-wk-chip is-${look}`);
      await expect(c).toHaveAttribute('aria-label', new RegExp(`^\\w+day, \\w+ \\d+: ${words}$`));
    }
    await expect(page.locator('.ev-wk-key > span')).toHaveText(['you\'re going', 'not answered', 'can\'t make it']);
    await expect(page.locator('.is-today .visually-hidden')).toHaveText(/, today: nothing$/);
    for (const [width, height, shown] of [[1280, 720, 21], [375, 812, 7]]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('.ev-wk-day:visible')).toHaveCount(shown);
      const answer = await page.locator('.ev-needs [data-rsvp=yes]').first().boundingBox();
      expect(answer.y + answer.height).toBeLessThan(height - (width < 700 ? 64 : 0));   // above the bar at the bottom of a phone
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
    await sizes('id-02');
  });

  test('a day opens its event, by mouse and by keyboard', async () => {
    await (await cell(9)).click();
    await expect(page.locator('h1')).toContainText('Build day');
    await page.goBack();
    const c = await cell(1);
    await c.focus();
    await page.keyboard.press('Tab');
    await expect(await cell(7)).toBeFocused();
    await c.press('Enter');
    await expect(page.locator('h1')).toContainText('Battery module workday');
    await page.goBack();
    // answering redraws it
    await page.locator('.ev-needs [data-rsvp=yes]').first().click();
    await expect(c.locator('.is-going')).toHaveCount(1);
  });

  test('several on a day, over several days, hosted, excused, maybe, nothing asked, cancelled, shifts', async () => {
    await add('Paint the shell', 1, 'Workday', { hour: 14, answer: 'no' });
    await add('Movie night', 1, 'Social', { hour: 19, answer: 'maybe' });
    for (const [title, hour] of [['Early', 8], ['Midday', 12]]) await add(title, 5, 'Social', { hour, answer: 'yes' });
    await add('Evening', 5, 'Social', { hour: 18 });
    await add('Race weekend', 3, 'Testing day', { hours: 50, answer: 'yes' });
    await add('Wiring help', 6, 'Workday', { host: me });
    await add('Town hall', 10, 'Town hall', { ask: false });
    await add('Sponsor dinner', 11, 'Social', { more: 'excused' });
    await add('Called off', 12, 'Workday', { more: 'cancelled' });
    const [sch] = await sql(page, `insert into ev_schedules (title, host_id, created_by, status, mode) values ('Expo booth', $1, $1, 'published', 'assign') returning id`, [other]);
    for (const [n, status] of [[2, 'pending'], [8, 'confirmed']]) {
      const x = await add(`Expo ${n}`, n, 'Outreach', { schedule: sch.id });
      const [role] = await sql(page, `insert into ev_shift_roles (event_id, name) values ($1, 'Helper') returning id`, [x]);
      await sql(page, `insert into ev_commitments (event_id, schedule_id, role_id, user_id, status, source) values ($1, $2, $3, $4, $5, 'assigned')`, [x, sch.id, role.id, me, status]);
    }
    await page.reload();
    const looks = async (n) => (await cell(n)).locator('.ev-wk-chip').evaluateAll((l) => l.map((x) => x.className.replace('ev-wk-chip is-', '')));
    await expect(await cell(1)).toContainText('+1');
    expect(await looks(1)).toEqual(['going', 'no']);
    expect([await looks(2), await looks(3), await looks(4), await looks(6), await looks(8), await looks(10), await looks(11)])
      .toEqual([['ask'], ['going'], ['going'], ['going'], ['going'], ['open'], ['no']]);
    expect(await looks(5)).toEqual(['ask', 'going']);   // four that day: the one that waits is drawn
    await expect(await cell(5)).toContainText('+2');
    await expect(await cell(12)).toHaveCount(0);
    await expect(await cell(4)).toHaveAttribute('aria-label', /Race weekend since \w+, \w+ \d+, you're going$/);
    await expect(await cell(6)).toHaveAttribute('aria-label', /you're hosting$/);
    await expect(await cell(11)).toHaveAttribute('aria-label', /you're excused$/);
    await expect(await cell(2)).toHaveAttribute('href', `#/events/s/${sch.id}/sheet`);
    await expect(page.locator('.ev-wk-key > span').last()).toHaveText('maybe or no answer needed');
    await sizes('id-02-full');
    await (await cell(1)).press('Enter');
    const pick = page.locator('dialog[open]');
    await expect(pick.locator('li a')).toHaveText(['Battery module workday', 'Paint the shell', 'Movie night']);
    await expect(pick.locator('li').last()).toContainText('at 7:00 PM, maybe');
    await shot('id-02-pick');
    await pick.locator('a', { hasText: 'Movie night' }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('h1')).toContainText('Movie night');
    expect(problems).toEqual([]);
  });
});
