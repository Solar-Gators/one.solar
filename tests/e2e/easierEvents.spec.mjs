/**
 * Easier events (158) on the fake backend: telling people an event moved, "No answer yet" with copying and reminding, checking
 * several people in with one Undo, on time or late once it's over, the same event every week, and answering in the Inbox.
 * SHOTS=folder saves pictures.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, undoStays, pause } from './helpers.mjs';

const PASS = ['easy', 'fake', 'mode', 'only', '2208'].join('-');
const person = (name) => ({ name, email: `easy-${name.split(' ')[0].toLowerCase()}@ufl.edu`, password: PASS });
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

test.describe('easier events', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page, problems;
  const row = (name) => page.locator('[data-row]').filter({ hasText: name });
  const pick = async (name) => {
    await page.click('#ev-add-person');
    await page.fill('.pm-pick-q', name);
    await page.locator('.pm-pick-opt').filter({ hasText: name }).click();
  };
  /** An event so many hours from now, with everyone invited. */
  const add = async (title, hours, more = {}) => (await page.evaluate(async ([t, h, m]) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const start = Date.now() + h * 36e5;
    const { data, error } = await supabase.rpc('ev_save_event', { p_id: null, p: { title: t, location: 'Shop', starts_at: new Date(Math.max(start, Date.now() + 6e4)).toISOString(), invite: { all: true }, ...m } });
    if (error) throw new Error(error.message);
    if (h < 0) await window.fakeSql('update ev_events set starts_at = $2, ends_at = $3 where id = $1', [data.id, new Date(start).toISOString(), new Date(start + 72e5).toISOString()]);
    return data;
  }, [title, hours, more])).id;
  const signIn = async (who) => {
    await signOut(page);
    await page.fill('#l-email', who.email);
    await page.fill('#l-pass', who.password);
    await page.locator('#auth-form [type="submit"]').click();
    await expect(page.locator('#auth-form')).toHaveCount(0);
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

  test('moving an event offers to tell the people invited; an ordinary change doesn\'t', async () => {
    const id = await add('Testing day', 72);
    await open(page, `/events/#/events/e/${id}/edit`, '.ev-form');
    await expect(page.locator('[data-tell]')).toBeHidden();
    await page.fill('#ev-notes', 'Bring gloves').catch(() => {});
    await expect(page.locator('[data-submit]')).toHaveText('Save changes');
    await page.fill('#ev-loc', 'NEB 100');
    await expect(page.locator('[data-tell]')).toContainText('Tell the 3 people invited');
    await expect(page.locator('[data-tell]')).toContainText('at Shop');
    await expect(page.locator('[data-tell] input')).toBeChecked();
    await expect(page.locator('[data-submit]')).toHaveText('Save and tell them');
    await shots(page, '1-moved', '#ev-title');
    await page.fill('#ev-loc', 'Shop');
    await expect(page.locator('[data-tell]')).toBeHidden();
    await page.fill('#ev-loc', 'NEB 100');
    await page.click('[data-submit]');
    await expect(page.locator('.os-toast')).toContainText('3 people were told it moved');
    expect((await sql(page, `select count(*)::int n from os_notices where kind = 'event_moved'`))[0].n).toBe(3);
    await page.locator('.page-tabs a', { hasText: 'Log' }).click();
    await expect(page.locator('.ev-log')).toContainText('Lee Lead told 3 people it moved');
  });

  test('unticked: nobody is told', async () => {
    const id = await add('Quiet day', 72);
    await open(page, `/events/#/events/e/${id}/edit`, '.ev-form');
    await page.fill('#ev-loc', 'NEB 200');
    await page.locator('[data-tell] input').uncheck();
    await expect(page.locator('[data-submit]')).toHaveText('Save changes');
    await page.click('[data-submit]');
    await expect(page.locator('.ev-facts')).toContainText('NEB 200');
    expect((await sql(page, `select count(*)::int n from os_notices where kind = 'event_moved' and ref_id = $1`, [id]))[0].n).toBe(0);
  });

  test('No answer yet: copy names and emails, and remind once a day', async () => {
    const id = await add('Town hall', 48);
    await sql(page, `insert into ev_rsvps (event_id, user_id, answer) select $1, id, 'yes' from profiles where email = any($2::text[])`, [id, [MIA.email, LEAD.email]]);
    await open(page, `/events/#/events/e/${id}`, '[data-table]');
    await expect(page.locator('[data-silent]')).toBeHidden();
    await page.click('[data-filter=silent]');
    await expect(page.locator('[data-filter=silent]')).toHaveText('No answer yet 2');
    await expect(page.locator('[data-row]')).toHaveCount(2);
    await page.click('[data-copy-list=name]');
    await expect(page.locator('.os-toast')).toContainText('Copied 2 names');
    expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, '')).toBe('Max Member\nZoe Member');
    await page.click('[data-copy-list=email]');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${MAX.email}; ${ZOE.email}`);
    await shots(page, '2-no-answer', '.ev-list-bar');
    await page.click('[data-remind]');
    await expect(page.locator('dialog[open]')).toContainText('Remind 2 people?');
    await shot(page, '2-remind-question');
    await page.locator('dialog[open] [data-ask-ok]').click();
    await expect(page.locator('.os-toast')).toContainText('Reminded 2 people');
    await expect(page.locator('[data-reminded]')).toBeVisible();
    await expect(page.locator('[data-remind]')).toHaveCount(0);
    expect((await sql(page, `select count(*)::int n from os_notices where kind = 'event_ask'`))[0].n).toBe(2);
  });

  test('several people checked in at once: one Undo; whoever it didn\'t work for is named and stays picked', async () => {
    const id = await add('Shop day', -0.5);
    await open(page, `/events/#/events/e/${id}`, '[data-table]');
    await expect(page.locator('[data-add-go]')).toBeDisabled();
    await expect(page.locator('.ev-were')).toHaveCount(0);   // still going on: the clock decides
    await pick('Mia Member');
    await pick('Max Member');
    await expect(page.locator('[data-add-go]')).toHaveText('Check in 2');
    await shots(page, '3-check-in', '.ev-add');
    await page.click('[data-add-go]');
    await expect(row('Mia Member')).toContainText('Came');
    await expect(row('Max Member')).toContainText('Came');
    await expect(page.locator('.os-toast')).toContainText('Checked in 2 people');
    await page.click('.pm-toast-undo');
    await expect(row('Mia Member')).toContainText('Invited');
    await expect(row('Max Member')).toContainText('Invited');
    await pick('Mia Member');
    await pick('Zoe Member');
    // Zoe left the team while the page was open
    await sql(page, `delete from profile_roles where user_id = (select id from profiles where email = $1)`, [ZOE.email]);
    await page.click('[data-add-go]');
    await expect(row('Mia Member')).toContainText('Came');
    await expect(page.locator('.os-toast')).toContainText('Not checked in: Zoe Member (');
    await expect(page.locator('.os-toast')).toContainText('Checked in Mia Member');
    await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email = $1 on conflict do nothing`, [ZOE.email]);
  });

  test('once it\'s over: on time or late is asked, and the start time is saved', async () => {
    const id = await add('Paper list', -30, { late_after_min: '10' });
    await open(page, `/events/#/events/e/${id}`, '[data-table]');
    await expect(page.locator('[data-filter=silent]')).toHaveCount(0);   // nobody can answer any more
    await expect(page.locator('.ev-head .card-actions > .btn')).toHaveText('Plan it again');
    await expect(page.locator('.ev-head .card-actions > .btn')).toHaveAttribute('href', `#/events/new?copy=${id}`);
    await expect(page.locator('.ev-head .ev-more [data-open-screen]')).toHaveCount(1);
    await expect(page.locator('[data-add]')).toBeHidden();
    await page.click('[data-show-add]');
    await expect(page.locator('.ev-were')).toContainText('This event is over. They were:');
    await expect(page.locator('.ev-were [value=ontime]')).toBeChecked();
    await pick('Mia Member');
    await shots(page, '4-on-time-or-late', '.ev-add');
    await page.click('[data-add-go]');
    await expect(row('Mia Member')).toContainText('Came');
    await expect(row('Mia Member')).not.toContainText('Came late');
    await row('Max Member').locator('[data-act=in]').click();
    await page.locator('dialog[open] [value=late]').check();
    await page.locator('dialog[open] [data-submit]').click();
    await expect(row('Max Member')).toContainText('Came late');
    expect((await sql(page, `select count(*)::int n from ev_attendance a join ev_events e on e.id = a.event_id where e.id = $1 and a.checked_in_at = e.starts_at`, [id]))[0].n).toBe(2);
  });

  test('every week: the dates listed, one unticked, the rest made at once', async () => {
    const id = await add('Workday', 50);
    await open(page, `/events/#/events/new?copy=${id}`, '.ev-form');
    await expect(page.locator('[data-dates]')).toBeHidden();
    await page.selectOption('#ev-repeat', { label: 'Every week' });
    await expect(page.locator('[data-day]')).toHaveCount(8);
    const days = await page.locator('[data-day]').evaluateAll((l) => l.map((x) => x.dataset.day));
    await page.fill('#ev-until', days[3]);
    await expect(page.locator('[data-day]')).toHaveCount(4);
    await page.locator('[data-day]').nth(2).uncheck();
    await expect(page.locator('[data-submit]')).toHaveText(/^Create 3 events for \d+ (person|people)$/);
    await shots(page, '5-every-week', '#ev-repeat');
    // reloaded by accident: it's all still there
    page.once('dialog', (d) => d.accept());
    await page.reload();
    await expect(page.locator('[data-submit]')).toHaveText(/^Create 3 events for \d+ (person|people)$/);
    await expect(page.locator('[data-day]').nth(2)).not.toBeChecked();
    await page.click('[data-submit]');
    await expect(page.locator('.os-toast')).toContainText('Created 3 events called "Workday"');
    expect((await sql(page, `select count(*)::int n from ev_events where title = 'Workday'`))[0].n).toBe(4);
  });

  test('the Inbox: answered there, with Undo; a moved event and a reminder are updates', async () => {
    await signIn(MAX);
    await sql(page, `delete from ev_events where title = 'Workday'`);
    await open(page, '/inbox/#/inbox', '.os-inbox-row');
    const line = page.locator('.os-inbox-row').filter({ hasText: 'Town hall' });
    const n = await page.locator('.os-inbox-row').count();
    await line.click();
    await expect(line.locator('.is-on-line button:visible')).toHaveText(['Going', 'Can\'t']);   // on the line you're on, in place of its date
    await page.locator('h1').hover();
    await page.locator('h1').click();
    await expect(line.locator('.is-on-line')).toBeHidden();
    await shots(page, '6-inbox', '.os-inbox');
    await page.locator('.os-inbox-preview [data-rsvp=yes]').click();
    await expect(line).toHaveCount(0);
    const answer = async () => (await sql(page, `select r.answer, r.note from ev_rsvps r join ev_events e on e.id = r.event_id join profiles p on p.id = r.user_id where e.title = 'Town hall' and p.email = $1`, [MAX.email]))[0];
    expect((await answer()).answer).toBe('yes');
    await page.click('.pm-toast-undo');
    await expect(line).toHaveCount(1);
    await expect(page.locator('.os-inbox-row')).toHaveCount(n);
    await expect.poll(answer).toBe(undefined);
    // on a phone: on the line itself, without opening the event
    await page.setViewportSize({ width: 390, height: 844 });
    await line.locator('[data-rsvp=no]').click();
    await page.fill('#ask-text', 'Exam');
    await page.locator('dialog[open] [data-ask-ok]').click();
    await expect(line).toHaveCount(0);
    await expect(page).toHaveURL(/\/inbox\//);
    expect(await answer()).toEqual({ answer: 'no', note: 'Exam' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, '/inbox/#/inbox/updates', '.os-inbox-row');
    await expect(page.locator('.os-inbox-title', { hasText: 'Testing day' })).toBeVisible();
    await page.locator('.os-inbox-row').filter({ hasText: 'moved it' }).click();
    await expect(page.locator('.os-inbox-preview')).toContainText(/Now .* at NEB 100\. It was .* at Shop\./);
    await expect(page.locator('.os-inbox-row', { hasText: "asks if you're coming" })).toHaveCount(0);   // answered
    await shot(page, '1-moved-inbox-computer');
    expect(problems).toEqual([]);
  });
});
