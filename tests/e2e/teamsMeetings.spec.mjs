/**
 * Teams links and the reminder an hour before (153), clicked through on the fake backend: a lead pastes another site's link
 * (refused) and then a Teams one; a member gets the Join button on the event and on My schedule five minutes before, a plain
 * link days before, and nothing from someone else's event; My account has the reminder's own choice.
 *
 * The accounts and the meeting exist only in this browser's fake database. Nothing is ever opened at Microsoft.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, signOut } from './helpers.mjs';

const TEST_PASS = ['tm', 'fake', 'mode', 'only', '3306'].join('-');
const LEAD = { name: 'Lee Lead', email: 'tm-lead@ufl.edu', password: TEST_PASS };
const MIA = { name: 'Mia Member', email: 'tm-mia@ufl.edu', password: TEST_PASS };
const MAX = { name: 'Max Member', email: 'tm-max@ufl.edu', password: TEST_PASS };
const LINK = 'https://teams.microsoft.com/meet/20000000000001?p=Example';   // made up

async function signIn(page, who) {
  await signOut(page);
  await page.fill('#l-email', who.email);
  await page.fill('#l-pass', who.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
}
const localInput = (page, minutes) => page.evaluate((m) => {
  const d = new Date(Date.now() + m * 60000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}, minutes);

test.describe('Teams meetings', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page;
  let problems;
  let eventUrl;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = await watch(page);
    for (const who of [MIA, MAX]) {
      await signUp(page, who, ['member']);
      await signOut(page);
    }
    await signUp(page, LEAD, ['subsystem_lead']);
  });
  test.afterAll(async () => page?.close());

  test('the form refuses another site and takes a Teams link; the reminder is off until it is ticked', async () => {
    await open(page, '/events/#/events/new', '.ev-form');
    await page.fill('#ev-title', 'Battery Pack weekly');
    await page.fill('#ev-loc', 'NEB 100');
    await page.fill('#ev-start', await localInput(page, 5));
    await page.fill('#ev-end', await localInput(page, 65));
    await expect(page.locator('[name=remind_hour]')).not.toBeChecked();
    await page.fill('#ev-teams', 'https://teams-meeting.example.com/join/212');
    await page.locator('[data-submit]').click();
    await expect(page.locator('[data-teams-says]')).toHaveText(/That isn't a Teams meeting/);
    await expect(page.locator('#ev-teams')).toBeFocused();
    await expect(page.locator('#ev-teams')).toHaveAttribute('aria-invalid', 'true');
    await page.fill('#ev-teams', LINK);
    await expect(page.locator('[data-teams-says]')).toHaveText(/This is a Teams meeting/);
    await page.locator('[name=mode][value=some]').check();
    await sql(page, 'select 1');
    const id = (await sql(page, `select id from profiles where email = $1`, [MIA.email]))[0].id;
    await page.locator('[name=remind_hour]').check();
    await page.locator('[data-submit]').click();
    await expect(page.locator('.ev-form .alert-error')).toBeVisible();   // nobody is invited yet: what was typed stays
    await page.locator('[name=mode][value=all]').check();
    await page.locator('[data-submit]').click();
    await expect(page.locator('.ev-info')).toBeVisible();
    eventUrl = `/events/${new URL(page.url()).hash}`;
    await sql(page, `update ev_events set invite = jsonb_build_object('people', jsonb_build_array($1::text)) where title = 'Battery Pack weekly'`, [id]);
    await sql(page, `delete from ev_invitees where user_id <> $1`, [id]);
    expect((await sql(page, 'select teams_link, remind_hour from ev_events'))[0]).toEqual({ teams_link: LINK, remind_hour: true });
  });

  test('five minutes before, the one invited has a Join button on the event and on My schedule', async () => {
    await signIn(page, MIA);
    await open(page, eventUrl, '.ev-join');
    await expect(page.locator('.ev-join strong')).toHaveText(/Starts in \d minutes?/);
    await expect(page.locator('.ev-join [data-join]')).toHaveAttribute('href', LINK);
    await expect(page.locator('.ev-join [data-join]')).toHaveAttribute('rel', /noopener/);
    await expect(page.locator('[data-join-place]')).toHaveText('NEB 100, or on Teams');
    await open(page, '/events/#/events', '.ev-row');
    await expect(page.locator('.ev-row.is-joinable [data-join]')).toHaveAttribute('href', LINK);
    await expect(page.locator('.ev-row .ev-row-facts')).toContainText('NEB 100, or on Teams');
  });

  test('days before it is a plain link; cancelled, there is nothing to click', async () => {
    await sql(page, `update ev_events set starts_at = starts_at + interval '3 days', ends_at = ends_at + interval '3 days'`);
    await open(page, eventUrl, '.ev-info');
    await expect(page.locator('[data-join-place]')).toHaveText('NEB 100, or join on Teams');
    await expect(page.locator('[data-join-place] a')).toHaveAttribute('href', LINK);
    await expect(page.locator('.ev-join')).toHaveCount(0);
    await sql(page, `update ev_events set cancelled_at = now()`);
    await page.reload();   // the same address: opening it again wouldn't load it again
    await expect(page.locator('.ev-facts')).toBeVisible();
    await expect(page.locator('[data-join]')).toHaveCount(0);
    await expect(page.locator('[data-join-place]')).toHaveText('NEB 100');
    await sql(page, `update ev_events set cancelled_at = null`);
  });

  test('someone who isn\'t invited sees neither the event nor its link', async () => {
    await signIn(page, MAX);
    await open(page, eventUrl, '.no-access');
    await expect(page.locator('body')).not.toContainText('Teams');
    await expect(page.locator('[data-join]')).toHaveCount(0);
  });

  test('My account: the reminder can be turned off by itself, for email and for Teams', async () => {
    await sql(page, `insert into app_settings (key, value) values ('notifications', '{"enabled": true, "events": {"event_reminder": {"email": true, "teams": true}}}')
      on conflict (key) do update set value = excluded.value`);
    await open(page, '/orders/#/account', '#notify-table');
    const box = page.locator('[data-ev="event_reminder"][data-ch="teams"]');
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(page.locator('#notify-saved')).toBeVisible();
    expect((await sql(page, `select notify_events from profiles where email = $1`, [MAX.email]))[0].notify_events).toEqual({ event_reminder: { teams: false } });
  });

  test('invitations and shifts (187): Teams is off, an Admin ticks it, then it is in My account', async () => {
    const mine = (key, ch) => page.locator(`#notify-table [data-ev="${key}"][data-ch="${ch}"]`);
    for (const key of ['event_invite', 'event_schedule']) {
      await expect(mine(key, 'email')).toBeChecked();
      await expect(mine(key, 'teams')).toHaveCount(0);
    }
    await signOut(page);
    await signUp(page, { name: 'Ada Admin', email: 'tm-ada@ufl.edu', password: TEST_PASS }, ['admin']);
    await open(page, '/admin/#/admin/notifications', '[data-ev="event_invite"]');
    for (const key of ['event_invite', 'event_schedule']) {
      const row = page.locator(`tr[data-ev="${key}"]`);
      await expect(row.locator('[data-ch="email"]')).toBeChecked();
      await expect(row.locator('[data-ch="teams"]')).not.toBeChecked();
      await row.locator('[data-ch="teams"]').check();
    }
    await expect(page.locator('tr[data-ev="sgaa_message"] [data-ch="teams"]')).toHaveCount(0);
    await page.locator('#n-save').click();
    await expect.poll(async () => (await sql(page, `select value -> 'events' as e from app_settings where key = 'notifications'`))[0].e)
      .toEqual({ event_reminder: { email: true, teams: true }, event_invite: { teams: true }, event_schedule: { teams: true } });
    await open(page, '/orders/#/account', '#notify-table');
    await expect(mine('event_schedule', 'teams')).toBeChecked();
    await expect(mine('event_invite', 'email')).toBeChecked();
    await mine('event_invite', 'teams').uncheck();
    await expect(page.locator('#notify-saved')).toBeVisible();
    expect((await sql(page, `select notify_events from profiles where email = 'tm-ada@ufl.edu'`))[0].notify_events).toEqual({ event_invite: { teams: false } });
    expect(problems).toEqual([]);
  });
});
