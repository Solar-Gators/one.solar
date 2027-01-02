/**
 * The list behind the top bar's orange button (shared/frame.js). An app with several things to make says "+ New" and lists its own
 * first, the other apps one step further; every other page keeps "+ Create" or its own button, with the same kind of list. Every app is
 * looked at here, so none keeps an old one by accident. White only when something orange is really on the page. SHOTS=folder saves pictures.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, pause } from './helpers.mjs';

const PASS = ['new', 'menu', 'only', '2208'].join('-');
/** What an Admin's top bar says, page by page. New: the list of this app's own. */
const PAGES = {
  '/': 'Create', '/inbox/': 'Create', '/account/': 'Create', '/help/': 'Create', '/admin/': 'Create', '/people/': 'Create', '/vault/': 'Create',
  '/orders/#/requests': 'New request', '/orders/#/export': 'Create', '/orders/#/new': 'Create',
  '/projects/': 'New item', '/projects/#/projects/all': 'New Space', '/finances/': 'Add a purchase', '/sponsors/': 'New sponsor', '/evals/': 'New evaluation', '/scope-map/': 'Check topics',
  '/events/': 'New', '/events/#/events/all': 'New', '/events/#/events/stats': 'New', '/events/#/events/setup': 'New',
  '/inventory/': 'New', '/inventory/#/inventory/items': 'New', '/inventory/#/inventory/receive': 'New', '/inventory/#/inventory/scan': 'New', '/inventory/#/inventory/activity': 'New',
  '/inventory/#/inventory/counts': 'Start a count', '/inventory/#/inventory/setup/locations': 'Add a location',
};
/** GatorWire and Alumni have a top bar of their own, without this button. */
const WITHOUT = ['/gatorwire/', '/sgaa/'];

const parts = (page) => ({ btn: page.locator('.os-create-btn'), more: page.locator('.os-create-more'), pop: page.locator('.os-create-pop'), rows: page.locator('.os-create-pop [role="menuitem"]:visible') });
const names = (page) => parts(page).rows.locator('.os-create-label').allTextContents();
/** Not while the mouse is on it: it is a shade darker then. */
const isOrange = async (page) => (await page.mouse.move(2, 400), page.locator('.os-create-btn').evaluate((b) => {
  const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'background: var(--orange-strong)' }));
  const orange = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return getComputedStyle(b).backgroundColor === orange;
}));
async function shot(page, name) {
  if (!process.env.SHOTS) return;
  await pause(page, 300);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}
/** Lee asks them to come to something tomorrow. */
async function ask(page, email, title) {
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) select gen_random_uuid(), 'nm-lee@ufl.edu', 'none', '{"full_name":"Lee Host"}' where not exists (select 1 from auth.users where email = 'nm-lee@ufl.edu')`);
  const [{ id }] = await sql(page, 'select id from profiles where email = $1', [email]);
  const at = new Date(Date.now() + 864e5);
  const [e] = await sql(page, `insert into ev_events (title, starts_at, ends_at, location, invite, ask_rsvp, host_id, created_by) select $1, $2, $3, 'Shop', $4, true, p.id, p.id from profiles p where p.email = 'nm-lee@ufl.edu' returning id`,
    [title, at.toISOString(), new Date(+at + 72e5).toISOString(), { people: [id] }]);
  await sql(page, 'insert into ev_invitees (event_id, user_id) values ($1, $2) on conflict do nothing', [e.id, id]);
  return e.id;
}

test('+ New: this app first, the others one step further; keyboard, links and phones', async ({ page, context }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada New', email: 'nm-ada@ufl.edu', password: PASS }, ['admin']);
  await ask(page, 'nm-ada@ufl.edu', 'Shop night');
  await open(page, '/events/', '.ev-needs');
  const { btn, more, pop, rows } = parts(page);
  await expect(btn).toHaveText('New');
  await expect(more).toBeHidden();
  expect(await isOrange(page)).toBe(true);   // the card that asks has no orange button
  await btn.click();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.os-create-head')).toHaveText('In Events');
  await expect(rows.locator('.os-create-text')).toHaveText([/Event\s*A date and a place, and who's invited/, /Find a time\s*Ask when people are free, then pick/, /Shift schedule\s*People sign up for time slots/,
    /Something in another app\s*Request, work item, part, delivery/], { useInnerText: true });
  expect(await names(page)).toEqual(['Event', 'Find a time', 'Shift schedule', 'Something in another app', 'Report a problem']);
  expect(Math.round((await pop.boundingBox()).width)).toBe(330);
  // keyboard: into the other apps and back, Escape to the button
  await expect(rows.first()).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  expect(await names(page)).toEqual(['In Events', 'New request', 'Work item', 'Inventory part', 'Scan a label', 'Receive a delivery', 'Open a competition', 'Report a problem']);
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.nth(3).locator('.os-create-where')).toHaveText('Inventory');
  await shot(page, 'other-apps');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-os-create-others]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await expect(btn).toBeFocused();
  // a real link: a new tab with Ctrl, this one without
  await btn.click();
  const [tab] = await Promise.all([context.waitForEvent('page'), rows.nth(1).click({ modifiers: ['ControlOrMeta'] })]);
  await expect(tab).toHaveURL(/events\/#\/events\/poll\/new$/);
  await tab.close();
  await rows.first().click();
  await expect(page).toHaveURL(/#\/events\/new$/);
  await expect(btn).toHaveText('New');
  await expect.poll(() => isOrange(page)).toBe(false);   // Create event is the orange one
  await open(page, '/events/#/events/all', '.ev-head');
  await expect(page.locator('h1')).toHaveText('All events');
  await page.keyboard.press('c');   // still an event at once
  await expect(page).toHaveURL(/#\/events\/new$/);

  // Inventory: a part is made in the pop-up on the page, and with Ctrl on its own page
  await open(page, '/inventory/', '.shelf-bar');
  await btn.click();
  expect(await names(page)).toEqual(['Inventory part', 'Scan a label', 'Receive a delivery', 'Something in another app', 'Report a problem']);
  await expect(page.locator('[data-os-create-others] .os-create-what')).toHaveText('Request, work item, event, competition');
  await shot(page, 'inventory');
  await rows.first().click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.keyboard.press('Escape');
  await open(page, '/inventory/#/inventory/counts', '.os-create.is-split');
  await more.click();
  expect((await names(page)).slice(0, 4)).toEqual(['Inventory part', 'Scan a label', 'Receive a delivery', 'New request']);
  await expect(page.locator('.os-create-head')).toBeHidden();
  await shot(page, 'start-a-count');
  await page.keyboard.press('Escape');

  // a phone: the same list from the + at the bottom, inside the screen
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, '/events/', '.ev-needs');
  await page.locator('.os-tab-create').click();
  expect((await names(page))[0]).toBe('Event');
  await shot(page, 'phone');
  await page.locator('[data-os-create-others]').click();
  await expect(rows).toHaveCount(8);
  const box = await pop.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  expect(problems).toEqual([]);
});

test('every app has the same kind of list, and says what it should', async ({ page }) => {
  test.setTimeout(400_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Abe Apps', email: 'nm-abe@ufl.edu', password: PASS }, ['admin']);
  await page.evaluate(async () => { const { supabase } = await import('/orders/js/supabase.js'); await supabase.rpc('pm_save_project', { p_id: null, p: { key: 'one', name: 'Space one' } }); });
  const { btn, more, pop, rows } = parts(page);
  for (const [url, says] of Object.entries(PAGES)) await test.step(`${url}: ${says}`, async () => {
    await open(page, url, '.os-create-btn');
    await expect(btn, url).toHaveText(new RegExp(`^${says}$`, 'i'));
    const own = !['New', 'Create'].includes(says);
    await expect(more, url).toBeVisible({ visible: own });
    await (own ? more : btn).click();
    await expect(pop, url).toBeVisible();
    await expect(page.locator('.os-create-head')).toBeVisible({ visible: says === 'New' });
    const bare = await rows.evaluateAll((all) => all.filter((r) => !r.querySelector('.os-create-ico svg path') || !(r.querySelector('.os-create-what')?.textContent || r.matches('[data-os-report]'))).map((r) => r.textContent));
    expect(bare, `${url}: an icon and a line on each`).toEqual([]);
    await expect(rows.last()).toHaveText('Report a problem');
    await page.keyboard.press('Escape');
  });
  for (const url of WITHOUT) {
    await page.goto(url);
    await expect(page.locator('body')).toBeVisible();
    await expect(page.locator('.os-create')).toHaveCount(0);
  }
  // the apps on the home screen are all here: a new one has to say which button it gets
  await open(page, '/', '.os-create-btn');
  const apps = await page.evaluate(async () => (await import('/hub/apps.js')).APPS.map((a) => a.href));
  const seen = [...Object.keys(PAGES).map((p) => p.split('/')[1]), ...WITHOUT.map((p) => p.split('/')[1])];
  expect(apps.filter((h) => !/^https?:/.test(h)).map((h) => h.split('/')[0]).filter((a) => !seen.includes(a))).toEqual([]);
  expect(problems).toEqual([]);
});

test('a member: only what they may make, and orange unless the page has its own', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Mo New', email: 'nm-mo@ufl.edu', password: PASS }, ['member']);
  const event = await ask(page, 'nm-mo@ufl.edu', 'Shop cleanup');
  const { btn, rows } = parts(page);
  await open(page, '/events/', '.ev-needs');
  await expect(btn).toHaveText('Create');
  expect(await isOrange(page)).toBe(true);
  await btn.click();
  for (const no of ['Event', 'Find a time', 'Shift schedule']) expect(await names(page)).not.toContain(no);
  await expect(rows.first()).toContainText('New request');
  await shot(page, 'member-create');
  await page.keyboard.press('Escape');
  // the event itself: three white answers, and Comment is white while they wait
  await open(page, `/events/#/events/e/${event}`, '.ev-coming.os-next [data-rsvp]');
  await expect(page.locator('[data-event-comments] .btn-primary')).toBeVisible();
  await expect.poll(() => isOrange(page)).toBe(true);
  await page.locator('[data-rsvp=yes]').click();
  await expect(page.locator('.ev-coming')).not.toHaveClass(/os-next/);
  await expect.poll(() => isOrange(page)).toBe(false);   // now Comment is the orange one
  await signOut(page);
  expect(problems).toEqual([]);
});
