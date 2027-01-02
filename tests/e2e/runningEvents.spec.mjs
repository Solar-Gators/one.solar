/**
 * Easier for the people who run events, on the fake backend: the end that follows the start, one button for check-in and its
 * screen (and saying it's still open afterwards), Copy link, several people on a shift at once, approving every sign-up, and
 * poll and schedule forms that come back after a reload. SHOTS=folder saves pictures.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, undoStays, pause } from './helpers.mjs';

const PASS = ['hosts', 'fake', 'mode', 'only', '6140'].join('-');
const person = (name) => ({ name, email: `hosts-${name.split(' ')[0].toLowerCase()}@ufl.edu`, password: PASS });
const LEAD = person('Lee Lead'), MIA = person('Mia Member'), MAX = person('Max Member'), ZOE = person('Zoe Member');
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
/** Computer, phone and dark of what's on screen now. */
async function shots(page, name, at) {
  if (!process.env.SHOTS) return;
  const see = () => page.locator(at).first().evaluate((n) => scrollTo(0, n.getBoundingClientRect().top + scrollY - 160));
  await see();
  await shot(page, `${name}-computer`);
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await pause(page, 400);
  await shot(page, `${name}-dark`);
  await page.evaluate(() => delete document.documentElement.dataset.theme);
  await page.setViewportSize({ width: 390, height: 844 });
  await pause(page, 700);   // the menu slides away
  await see();
  await shot(page, `${name}-phone`);
  await page.setViewportSize({ width: 1280, height: 800 });
}

const inDays = (n, time) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) + time;

test.describe('running events is easier', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page, problems, scheduleId;
  const rpc = (name, args) => page.evaluate(async ([n, a]) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const { data, error } = await supabase.rpc(n, a);
    if (error) throw new Error(error.message);
    return data;
  }, [name, args]);
  const add = async (title, hours) => (await rpc('ev_save_event', { p_id: null, p: { title, starts_at: new Date(Date.now() + hours * 36e5).toISOString(), invite: { all: true } } })).id;
  const signIn = async (who) => {
    await signOut(page);
    await page.fill('#l-email', who.email);
    await page.fill('#l-pass', who.password);
    await page.locator('#auth-form [type="submit"]').click();
    await expect(page.locator('#auth-form')).toHaveCount(0);
  };
  /** The page again, as after an expired sign-in or a reload. */
  const again = async (at) => {
    page.once('dialog', (d) => d.accept());   // the browser's own "leave?"
    await page.reload();
    await expect(page.locator(at)).toBeVisible();
  };

  test.beforeAll(async ({ browser }) => {
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
    problems = await watch(page);
    await undoStays(page);
    for (const who of [MIA, MAX, ZOE]) {
      await signUp(page, who, ['member']);
      await signOut(page);
    }
    await signUp(page, LEAD, ['subsystem_lead']);
  });
  test.afterAll(async () => page?.close());

  test('the end follows the start, until someone clears it', async () => {
    await open(page, '/events/#/events/new', '.ev-form');
    await page.fill('#ev-start', inDays(3, 'T18:00'));
    await expect(page.locator('#ev-end')).toHaveValue(inDays(3, 'T19:00'));
    await page.fill('#ev-end', inDays(3, 'T20:30'));
    await page.fill('#ev-start', inDays(5, 'T17:00'));
    await expect(page.locator('#ev-end')).toHaveValue(inDays(5, 'T19:30'));
    await expect(page.locator('[data-end-note]')).toContainText('The end moved with it');
    await shots(page, '9-end-follows', '#ev-start');
    await page.fill('#ev-end', '');
    await page.fill('#ev-start', inDays(6, 'T17:00'));
    await expect(page.locator('#ev-end')).toHaveValue('');
    await page.fill('#ev-title', 'No end');
    await page.click('[data-submit]');
    await expect(page.locator('.ev-head h1')).toHaveText('No end');
    expect((await sql(page, `select ends_at from ev_events where title = 'No end'`))[0].ends_at).toBeNull();
  });

  test('one button opens check-in and shows the code; hours before, it asks', async () => {
    const id = await add('Shop night', 0.02);
    await open(page, `/events/#/events/e/${id}`, '.ev-head');
    await shots(page, '10-open-and-show', '.ev-head');
    await page.click('[data-open-screen]');
    await expect(page).toHaveURL(/\/screen$/);
    await expect(page.locator('main svg').first()).toBeVisible();
    expect((await sql(page, 'select checkin_open from ev_events where id = $1', [id]))[0].checkin_open).toBe(true);
    const later = await add('Next week', 170);
    await open(page, `/events/#/events/e/${later}`, '[data-table]');
    // before its day: Edit in front; check-in only in the menu, nobody can be checked in by hand, the list's own tools behind "⋯"
    await expect(page.locator('.ev-head .card-actions > .btn')).toHaveText('Edit');
    await expect(page.locator('[data-add], [data-act=in]')).toHaveCount(0);
    await expect(page.locator('[data-act=excuse]').first()).toBeVisible();
    await expect(page.locator('[data-csv]')).toBeHidden();
    await page.click('.ev-list-more > summary');
    await page.click('.ev-list-more .ev-cols > summary');
    await page.locator('[data-col=email]').check();
    await expect(page.locator('[data-table] th').filter({ hasText: 'Email' })).toBeVisible();
    await page.locator('[data-col=email]').uncheck();
    await expect(page.locator('.ev-list-more')).toContainText('Excuse everyone');
    // somebody is let in early: check-in is there
    await page.evaluate(async (e) => {
      const { auth } = await import('/orders/js/auth.js'), { ev } = await import('/orders/js/events/api.js');
      await ev.hostCheckIn(e, auth.user.id);
    }, later);
    await page.reload();
    await expect(page.locator('[data-add]')).toBeVisible();
    await expect(page.locator('.ev-head .card-actions > .btn')).toHaveText('Check-in code');
    await sql(page, 'delete from ev_attendance where event_id = $1', [later]);
    await page.reload();
    await expect(page.locator('[data-table]')).toBeVisible();
    await page.click('.ev-head .ev-more > summary');
    await page.click('[data-open-screen]');
    await expect(page.locator('dialog[open]')).toContainText('Open check-in now?');
    await page.locator('dialog[open] [data-ask-cancel], dialog[open] [data-cancel]').first().click();
    expect((await sql(page, 'select checkin_open from ev_events where id = $1', [later]))[0].checkin_open).toBe(false);
  });

  test('over with check-in still open: no "Check in now", and its host can close it', async () => {
    await sql(page, `update ev_events set starts_at = now() - interval '4 hours', ends_at = now() - interval '2 hours' where title = 'Shop night'`);
    await signIn(MIA);
    await open(page, '/events/#/events', '.ev-head');
    await expect(page.locator('.ev-now')).toHaveCount(0);
    await expect(page.locator('[data-close-checkin]')).toHaveCount(0);
    await signIn(LEAD);
    await open(page, '/events/#/events', '.ev-head');
    await expect(page.locator('main')).toContainText('Check-in still open');
    await shots(page, '10-still-open', '[data-close-checkin]');
    await page.click('[data-close-checkin]');
    await expect(page.locator('[data-close-checkin]')).toHaveCount(0);
    expect((await sql(page, `select checkin_open from ev_events where title = 'Shop night'`))[0].checkin_open).toBe(false);
  });

  test('Copy link gives the address of the event', async () => {
    const [{ id }] = await sql(page, `select id from ev_events where title = 'Next week'`);
    await open(page, `/events/#/events/e/${id}`, '.ev-head');
    await page.locator('.ev-head .ev-more summary').click();
    await shots(page, '11-copy-link', '.ev-head');
    await page.click('[data-copy-link]');
    await expect(page.locator('.os-toast')).toContainText('Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/events/#/events/e/${id}$`));
  });

  test('two people put on a shift at once; no more than there are places', async () => {
    const s = await rpc('ev_save_schedule', { p_id: null, p: { title: 'Shop shifts', invite: { all: true }, mode: 'self', approve_signups: true, confirm_assignments: true } });
    scheduleId = s.id;
    const at = (h) => new Date(Date.now() + h * 36e5).toISOString();
    for (const h of [48, 72]) await rpc('ev_save_shift', { p_id: null, p: { schedule_id: s.id, starts_at: at(h), ends_at: at(h + 2), roles: [{ name: 'Helper', min: 1, max: 2 }] } });
    await rpc('ev_publish_schedule', { p_schedule: s.id, p_status: 'published' });
    await open(page, `/events/#/events/s/${s.id}`, '.ev-cov');
    await page.click('[data-show="all"]');
    await page.locator('[data-assign]').first().click();
    const dlg = page.locator('dialog[open]');
    await expect(dlg.locator('[data-left]')).toHaveText('2 places left');
    await dlg.locator('.ev-pick', { hasText: 'Mia' }).click();
    await dlg.locator('.ev-pick', { hasText: 'Max' }).click();
    await expect(dlg.locator('[data-submit]')).toHaveText('Assign 2');
    await expect(dlg.locator('.ev-pick', { hasText: 'Zoe' }).locator('input')).toBeDisabled();
    await shots(page, '16-assign-several', 'dialog[open]');
    await dlg.locator('[data-submit]').click();
    await expect(page.locator('.os-toast')).toContainText('Assigned 2 people.');
    await expect(page.locator('.ev-shift').first().locator('.ev-person[data-c]')).toHaveCount(2);
    expect((await sql(page, `select count(*)::int as n from ev_commitments where status = 'pending'`))[0].n).toBe(2);
  });

  test('every sign-up approved at once; one that was taken back meanwhile is named', async () => {
    const [{ id: role }] = await sql(page, `select r.id from ev_shift_roles r join ev_events e on e.id = r.event_id where e.schedule_id = $1 order by e.starts_at desc limit 1`, [scheduleId]);
    await sql(page, 'update ev_shift_roles set max_people = 3 where id = $1', [role]);
    for (const who of [MIA, MAX, ZOE]) {
      await signIn(who);
      await rpc('ev_sign_up', { p_role: role });
    }
    await signIn(LEAD);
    await open(page, `/events/#/events/s/${scheduleId}`, '.ev-cov');
    await shots(page, '17-approve-all', '[data-approve-all]');
    // Zoe takes theirs back while the list is open.
    await sql(page, `delete from ev_commitments c using profiles p where p.id = c.user_id and p.email = $1 and c.role_id = $2`, [ZOE.email, role]);
    await page.click('[data-approve-all]');
    await expect(page.locator('dialog[open]')).toContainText('Approve all 3 sign-ups?');
    await page.locator('dialog[open] [data-ask-ok]').click();
    await expect(page.locator('.os-toast')).toContainText('Approved 2 sign-ups. Not done: Zoe Member');
    await expect(page.locator('[data-approve-all]')).toHaveCount(0);
    expect((await sql(page, `select count(*)::int as n from ev_commitments where role_id = $1 and status = 'confirmed'`, [role]))[0].n).toBe(2);
  });

  test('Find a time and a shift schedule come back after a reload; sending or throwing away ends that', async () => {
    await open(page, '/events/#/events/poll/new', '.ev-poll-form');
    await page.fill('#pl-title', 'Design review');
    await page.locator('[data-slot="60"]').click();
    await page.click('[data-days-mode="weekdays"]');
    await page.fill('[name=wd_from]', inDays(7, ''));
    await page.click('[data-wd-apply]');
    await page.locator('[name=notify]').uncheck();
    await again('.ev-poll-form');
    await expect(page.locator('[data-draft]')).toContainText('What you filled in before is back');
    await expect(page.locator('#pl-title')).toHaveValue('Design review');
    await expect(page.locator('[data-days-count]')).toContainText('5 days picked');
    await expect(page.locator('[data-slot="60"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[name=notify]')).not.toBeChecked();
    await shots(page, '19-poll-back', '.ev-head');
    await page.click('[data-submit]');
    await expect(page.locator('.ev-head h1')).toHaveText('Design review');
    await open(page, '/events/#/events/poll/new', '.ev-poll-form');
    await expect(page.locator('[data-draft]')).toHaveCount(0);

    await open(page, '/events/#/events/schedule/new', '.ev-form');
    await page.fill('#sc-title', 'Outreach');
    await page.locator('[name=mode][value=assign]').check();
    await again('.ev-form');
    await expect(page.locator('#sc-title')).toHaveValue('Outreach');
    await expect(page.locator('[name=mode][value=assign]')).toBeChecked();
    await page.click('[data-draft-drop]');
    await expect(page.locator('#sc-title')).toHaveValue('');
    await expect(page.locator('[data-draft]')).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});
