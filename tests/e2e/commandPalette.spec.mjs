/**
 * The Ctrl/⌘ + K command palette (shared/command-palette.js) in every app: pages, actions for what you may do,
 * other apps, and requests / parts / sponsors found in the database (search_everything, 066), which only
 * shows what you could open anyway. In Workbench its own things come first.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';
import { demoProject } from '../support/gatorwire-demo.mjs';

const LEAD = { name: 'Kai Palette', email: 'kai-palette@ufl.edu', password: 'fake-only-palette-pass-1' };
const pal = (page) => page.locator('.os-pal');
const shot = (page, name) => (process.env.PM_SHOTS ? page.screenshot({ path: `test-results/pm-shots/${name}.png` }) : null);

test('Ctrl+K finds a request by number and opens it; actions follow permissions; Esc closes', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, LEAD, ['admin', 'treasurer']);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await sql(page, `insert into requests (request_number, title, status, season, requester)
    values ('SG27-777', 'Nickel strip for the pack', 'Submitted', ${season}, 'Kai Palette')`);
  await sql(page, `insert into sponsor_cards (name, stage, season) values ('Acme Nickel Supply', 'prospect', ${season})`);

  await open(page, '/orders/', '.home-head');
  await page.keyboard.press('Control+k');
  await expect(pal(page)).toBeVisible();
  await expect(pal(page).locator('input')).toBeFocused();
  // nothing typed: this app's pages and the actions this person may use
  await expect(pal(page).locator('.os-pal-row', { hasText: 'New request' })).toBeVisible();
  await expect(pal(page).locator('.os-pal-group', { hasText: 'Go to' })).toBeVisible();

  // a request number finds the request; a word finds requests and sponsors
  await pal(page).locator('input').fill('nickel');
  await expect(pal(page).locator('.os-pal-row', { hasText: 'Nickel strip for the pack' })).toContainText(/SG27-777.*Submitted/);
  await expect(pal(page).locator('.os-pal-row', { hasText: 'Acme Nickel Supply' })).toBeVisible();
  await shot(page, 'palette-search');
  await pal(page).locator('input').fill('SG27-777');
  const row = pal(page).locator('.os-pal-row', { hasText: 'SG27-777' });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/#\/requests\/SG27-777$/);
  await expect(page.locator('h1')).toContainText('Nickel strip for the pack');
  await expect(pal(page)).toBeHidden();

  // the arrow keys and Enter run an action; Esc closes without doing anything
  await page.keyboard.press('Control+k');
  await pal(page).locator('input').fill('admin users');
  await expect(pal(page).locator('.os-pal-row[aria-selected="true"]')).toContainText('People: accept, roles');
  await page.keyboard.press('Escape');
  await expect(pal(page)).toBeHidden();
  await page.keyboard.press('Control+k');
  await pal(page).locator('input').fill('admin users');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/people\/#\/people/);
  expect(problems).toEqual([]);
});

test('in Workbench the same search: its items, Spaces and pages first, then the rest of one.solar, nothing twice', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Wes Bench', email: 'wes-bench@ufl.edu', password: 'fake-only-palette-pass-6' }, ['member', 'admin']);
  await sql(page, `insert into requests (request_number, title, status, season, requester)
    values ('SG27-950', 'Harness tape', 'Submitted', (select value ->> 'season' from app_settings where key = 'general'), 'Wes Bench')`);
  await sql(page, `insert into org_divisions (id, name) values ('10000000-0000-0000-0000-000000000001', 'Electrical')`);
  await sql(page, `insert into org_subsystems (division_id, name) values ('10000000-0000-0000-0000-000000000001', 'Low Voltage')`);
  const [space] = await sql(page, `select id, key from pm_projects where name = 'Low Voltage'`);
  await open(page, `/projects/#/projects/p/${space.key}`, '.pm-tabs');
  const made = await page.evaluate(async (id) => {
    const { loadBase, loadConfig } = await import('/orders/js/views/projects/kit.js');
    const { pm } = await import('/orders/js/projects/api.js');
    const cfg = await loadConfig(await loadBase(), id);
    return pm.createItem(crypto.randomUUID(), { project_id: id, type_id: cfg.types.find((t) => t.name === 'Task').id, title: 'Harness route' });
  }, space.id);
  expect(made.key).toMatch(/-\d+$/);
  await page.keyboard.press('Control+k');
  const groups = () => pal(page).locator('.os-pal-group').allInnerTexts();
  await expect.poll(groups).toEqual(expect.arrayContaining(['Do', 'Low Voltage', 'Go to', 'Spaces']));
  await expect(pal(page).locator('.os-pal-row', { hasText: 'New item in Low Voltage' })).toBeVisible();
  await pal(page).locator('input').fill('harness');
  await expect(pal(page).locator('.os-pal-row', { hasText: 'Harness tape' })).toHaveCount(1);
  await expect(pal(page).locator('.os-pal-row', { hasText: 'Harness route' })).toHaveCount(1);
  expect((await groups())[0]).toBe('Work');
  await pal(page).locator('input').fill('low voltage');
  await expect(pal(page).locator('.os-pal-row').filter({ has: page.locator('.os-pal-t', { hasText: /^Low Voltage/ }) })).toHaveCount(1);
  await pal(page).locator('input').fill(made.key);
  await expect(pal(page).locator('.os-pal-row[aria-selected="true"]')).toContainText('Harness route');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`#/projects/item/${made.key}$`));
  expect(problems).toEqual([]);
});

test('someone without Sponsors access finds requests but not sponsors', async ({ page }) => {
  await signUp(page, { name: 'Mo Member', email: 'mo-member@ufl.edu', password: 'fake-only-palette-pass-2' }, ['member']);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await sql(page, `insert into sponsor_cards (name, stage, season) values ('Zephyr Sponsor Co', 'prospect', ${season})`);
  await open(page, '/', '.os-side');   // the home screen knows what the Admins show
  await open(page, '/orders/', '.home-head');
  await page.keyboard.press('Control+k');
  await pal(page).locator('input').fill('zephyr');
  await expect(pal(page).locator('.os-pal-none')).toContainText('Nothing matches');
  // an app of the menu that isn't open to them says so; the one that is on hold isn't named (every role: tests/searchFindsMore.test.mjs)
  await pal(page).locator('input').fill('budget');
  await expect(pal(page).locator('.os-pal-no')).toHaveText("You don't have permission to view Finances. If you think you should, ask an Admin.");
  await expect(pal(page)).not.toContainText('Nothing matches');
  await pal(page).locator('input').fill('vault');
  await expect(pal(page)).toContainText('Nothing matches');
  await expect(pal(page).locator('.os-pal-no')).toHaveCount(0);
  // taken off the home screen by an Admin: then the search doesn't speak of it either
  await sql(page, `insert into app_settings (key, value) values ('onesolar', '{"cards": {"finances": {"show": "hidden"}}}') on conflict (key) do update set value = excluded.value`);
  await open(page, '/', '.os-side');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('onesolar:apps')).off)).toEqual(['finances']);
  await open(page, '/orders/', '.home-head');
  await page.keyboard.press('Control+k');
  await pal(page).locator('input').fill('budget');
  await expect(pal(page)).toContainText('Nothing matches');
  await expect(pal(page).locator('.os-pal-no')).toHaveCount(0);
  for (const words of ['admin users', 'approval rules', 'stop emails']) {   // and no team settings, whatever they type
    await pal(page).locator('input').fill(words);
    await expect(pal(page).locator('.os-pal-group', { hasText: 'Settings you can change' })).toHaveCount(0);
  }
});

test('the same keys in every app: J / K pick a row and Enter opens it, C starts something new, / searches, ? lists them', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Jo Keys', email: 'jo-keys@ufl.edu', password: 'fake-only-palette-pass-3' }, ['admin']);
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  for (const [n, t] of [['SG27-801', 'Torque wrench'], ['SG27-802', 'Heat shrink kit']]) {
    await sql(page, `insert into requests (request_number, title, status, season, requester) values ($1, $2, 'Submitted', ${season}, 'Jo Keys')`, [n, t]);
  }
  await open(page, '/orders/#/requests', 'tr[data-href]');
  await page.keyboard.press('j');
  await expect(page.locator('tr.kbd-at')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/requests\/SG27-80[12]$/);
  await page.keyboard.press('?');
  await expect(page.locator('.kbd-help')).toContainText('Keyboard shortcuts');
  await page.keyboard.press('Escape');
  await expect(page.locator('.kbd-help')).toHaveCount(0);
  await page.keyboard.press('c');
  await expect(page).toHaveURL(/#\/new$/);
  // Sponsors: C is "+ New sponsor"
  await open(page, '/sponsors/', '.os-create.is-split');
  await page.keyboard.press('c');
  await expect(page.locator('dialog[open]')).toContainText('New sponsor');
  expect(problems).toEqual([]);
});

test('a wire, a plug and a box of the current car are found, and open in GatorWire', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Win Wire', email: 'win-wire@ufl.edu', password: 'fake-only-palette-pass-5' }, ['member', 'admin']);
  await sql(page, `select gw_start('Demo Car 5', null, 'file', null, $1) from (select set_config('request.jwt.claim.sub', (select id::text from profiles where email = 'win-wire@ufl.edu'), false)) who`, [JSON.stringify(demoProject())]);
  // the link on the Spaces of the two subsystems whose work it is, and on no other
  await sql(page, `insert into org_divisions (id, name) values ('10000000-0000-0000-0000-000000000001', 'Electrical')`);
  await sql(page, `insert into org_subsystems (division_id, name) values ('10000000-0000-0000-0000-000000000001', 'Low Voltage'), ('10000000-0000-0000-0000-000000000001', 'Telemetry')`);
  const keys = Object.fromEntries((await sql(page, 'select name, key from pm_projects')).map((p) => [p.name, p.key]));
  const link = page.locator('.pm-head').getByRole('link', { name: 'Wiring (GatorWire)' });
  await open(page, `/projects/#/projects/p/${keys.Telemetry}`, '.pm-tabs');
  await expect(link).toHaveCount(0);
  await open(page, `/projects/#/projects/p/${keys['Low Voltage']}`, '.pm-tabs');
  await expect(link).toHaveAttribute('href', /gatorwire\/$/);

  const go = async (words, row) => {
    await open(page, '/orders/', '.home-head');
    await page.keyboard.press('Control+k');
    await pal(page).locator('input').fill(words);
    await pal(page).locator('.os-pal-row', { hasText: row }).first().click();
    await expect(page).toHaveURL(/\/gatorwire\/$/);   // the address is tidied once it's shown
    await expect(page.locator('.studio-shell')).toBeVisible();
  };
  await go('can h', 'Battery: CAN H → Battery plug: 3');
  await expect(page.locator('.gw-side')).toContainText('Battery plug');
  await expect(page.locator('.gw-side')).toContainText('CAN H');
  // somebody who had their own copy open gets the team's car too
  await page.evaluate(() => localStorage.setItem('gatorwire:open', 'own'));
  await go('fan plug', 'Fan plug');
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 5');
  await expect(page.locator('.gw-side')).toContainText('Fan plug');
  await go('rear box', 'Rear box');
  await expect(page.locator('.gw-here')).toHaveAttribute('data-cell-id', 'cell-ZONE-001');

  // a big drawing takes its time: the rest is there meanwhile, and the row Enter would open stays the same
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-901', 'Battery screws', 'Submitted', ${season}, 'Win Wire')`);
  await sql(page, `insert into ev_events (title, starts_at, ends_at) values ('Battery evening', now() + interval '2 days', now() + interval '2 days 1 hour')`);
  await open(page, '/orders/', '.home-head');
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const rpc = supabase.rpc.bind(supabase), wait = new Promise((ok) => { window.letGo = ok; });
    supabase.rpc = (fn, ...a) => (fn === 'gw_search' ? wait.then(() => rpc(fn, ...a)) : rpc(fn, ...a));
  });
  await page.keyboard.press('Control+k');
  await pal(page).locator('input').fill('battery');
  await expect(pal(page).locator('.os-pal-row', { hasText: 'Battery screws' })).toBeVisible();
  await expect(pal(page).locator('.os-pal-group', { hasText: 'Wiring' })).toHaveCount(0);
  await pal(page).locator('.os-pal-row', { hasText: 'Battery evening' }).hover();
  const on = pal(page).locator('.os-pal-row[aria-selected="true"]');
  await expect(on).toContainText('Battery evening');
  await page.evaluate(() => window.letGo());
  await expect(pal(page).locator('.os-pal-group', { hasText: 'Wiring' })).toBeVisible();
  await expect(on).toContainText('Battery evening');
  await page.keyboard.press('Escape');

  // a link that isn't one doesn't break the page
  await open(page, '/gatorwire/#show=%', '.studio-shell');
  await expect(page.getByPlaceholder(/Find a part/)).toHaveValue('%');
  expect(problems).toEqual([]);
});
