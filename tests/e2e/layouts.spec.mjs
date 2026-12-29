/** The six approved layouts (Dec 2026): Finances lines + panel, My work, Orders home, one page header, the Workbench menu, People. */
import { test, expect } from '@playwright/test';
import { answer, watch, open, signUp, sql, toTop } from './helpers.mjs';

const password = 'fake-only-layouts-1';
const SEASON = `(select value ->> 'season' from app_settings where key = 'general')`;
const shot = (page, name) => (process.env.PM_SHOTS ? page.screenshot({ path: `test-results/pm-shots/${name}.png` }) : null);
/** Nothing hangs off the right side of the screen. */
const noSideways = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
const phone = (page) => page.setViewportSize({ width: 375, height: 812 });
const laptop = (page) => page.setViewportSize({ width: 1280, height: 800 });
const request = (page, no, title, status, subsystem, vendor, price, daysAgo = null) => sql(page, `with r as (
    insert into requests (request_number, title, status, season, requester, subsystem) values ($1, $2, $3, ${SEASON}, 'Someone Else', $4) returning id),
  i as (insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) select id, 0, $2, $5, 1, $6::numeric from r)
  insert into order_information (request_id, order_date) select id, current_date - $7::int from r where $7::int is not null`, [no, title, status, subsystem, vendor, price, daysAgo]);
const more = (page) => page.locator('.page-header .head-more > summary').first().click();

test('Finances: one line per purchase, the rest in the panel; phones slide it over', async ({ page }) => {
  const problems = await watch(page);
  await laptop(page);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password }, ['member', 'treasurer']);
  for (const [i, [d, a, c, st]] of [['LG M50LT cells (x420)', 1680, 'Battery', 'to_submit'], ['Nickel strip 0.2 x 10 mm', 223.4, 'Battery', 'ordered'], ['Carbon fibre prepreg for the lower shell', 366.8, 'Chassis', 'received'],
    ['Brake calipers', 129, 'Brakes', 'ordered'], ['Track fee deposit', 500, 'Competition', 'paid'], ['Hall sensor boards', 84.5, 'Motor', 'to_submit'], ['Zip ties', 12, 'Chassis', 'received'], ['Old part', 9, 'Chassis', 'cancelled']].entries()) {
    await sql(page, `insert into finance_purchases (season, description, amount, category, dept_status, purchased_on, notes) values (${SEASON}, $1, $2::numeric, $3, $4, current_date - $5::int, $6)`, [d, a, c, st, i, i === 1 ? 'Second roll, first was too thin' : '']);
  }
  await request(page, 'SG27-801', 'Motor controller spare', 'Ordered', 'Motor', 'Mitsuba', 410, 3);
  await open(page, '/finances/', '.fin-tabs');
  await page.locator('[data-tab="purchases"]').click();
  const rows = page.locator('#ledger-body tr[data-line]');
  await expect(rows).toHaveCount(5);   // what arrived or is paid (Done) and the cancelled one are folded away
  await page.locator('[data-fold="done"]').click();
  await expect(rows).toHaveCount(8);
  await page.locator('[data-fold="cancelled"]').click();
  await expect(rows).toHaveCount(9);
  for (const h of await rows.evaluateAll((l) => l.map((r) => r.getBoundingClientRect().height))) expect(h).toBeLessThanOrEqual(48);   // a name, and under it who sold it
  await shot(page, 'm1-finances');
  // whole words for the status and the category, on a laptop and a small window, with the longest standard step
  await sql(page, `update finance_purchases set dept_status = 'dept_approved', category = 'Suspension' where description = 'Zip ties'`);
  await page.reload();
  await expect(rows).toHaveCount(6);   // Zip ties are with the department again; two are in Done
  const cut = () => page.evaluate(() => [...document.querySelectorAll('#ledger-body :is(.fp-status, .fp-cat, .fp-next)')].filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.textContent));
  expect(await cut()).toEqual([]);
  for (const width of [1240, 1100, 800]) {
    await page.setViewportSize({ width, height: 768 });
    expect(await cut()).toEqual([]);
  }
  await laptop(page);

  // Picking a purchase shows it beside the list; its notes and order number save from there
  const panel = page.locator('#ledger-panel');
  const nickel = page.locator('#ledger-body tr', { hasText: 'Nickel strip' });
  await expect(panel).toBeHidden();
  await nickel.locator('[data-open]').click();
  await expect(panel.locator('[data-f="description"]')).toHaveValue('Nickel strip 0.2 x 10 mm');
  await expect(panel.locator('[data-f="notes"]')).toHaveValue('Second roll, first was too thin');
  await panel.locator('[data-f="order_number"]').fill('6046');
  await panel.locator('[data-f="notes"]').fill('Arrived bent');
  await page.locator('#ledger-body tr', { hasText: 'SG27-801' }).locator('[data-open]').click();
  await expect(panel).toContainText('Mitsuba');
  await expect(panel).toContainText('Someone Else');
  await expect.poll(async () => (await sql(page, `select order_number o, notes n from finance_purchases where description like 'Nickel%'`))[0]).toEqual({ o: '6046', n: 'Arrived bent' });

  // "⋯" holds the rest, and closes with Esc
  await toTop(page);   // scrolling closes the menu: done with that before opening it
  await more(page);
  await expect(page.locator('#fin-download')).toBeVisible();
  await expect(page.locator('#edit-steps')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#fin-download')).toBeHidden();

  await phone(page);
  await open(page, '/finances/', '#ledger-body tr[data-line]');
  await noSideways(page);
  await expect(panel).toBeHidden();
  await nickel.locator('[data-open]').click();
  await expect(panel.locator('[data-f="order_number"]')).toHaveValue('6046');
  await shot(page, 'm1-finances-phone');
  await panel.locator('[data-panel-close]').click();
  await expect(panel).toBeHidden();
  expect(problems).toEqual([]);
});

test('Orders home: approvals first with the budget after, deliveries five at a time', async ({ page }) => {
  const problems = await watch(page);
  await laptop(page);
  await signUp(page, { name: 'Cam Chief', email: 'cam@ufl.edu', password }, ['member', 'ce', 'treasurer']);
  await sql(page, `update app_settings set value = value || jsonb_build_object('budgets', '{"field": "subsystem", "amounts": {"Motor": "590", "Battery": "56.25"}}'::jsonb) where key = 'workflow'`);
  await request(page, 'SG27-811', 'Motor controller spare', 'Submitted', 'Motor', 'Mitsuba', 410);
  await request(page, 'SG27-812', 'Thermal pads', 'Submitted', 'Battery', 'Digikey', 96.25);
  for (const [i, [t, v, d]] of [['Carbon cloth for the lower shell', 'Rock West', 16], ['Cell holders', 'Mouser', 5], ['M4 titanium bolts', 'McMaster-Carr', 2], ['Kapton tape', 'Digikey', 1], ['Rivets', 'McMaster-Carr', 1], ['Zip ties', 'Mouser', 1]].entries()) await request(page, `SG27-82${i}`, t, 'Ordered', 'Chassis', v, 20, d);
  await page.reload();   // the budget was changed in the database: a page that's open has read the settings already
  await open(page, '/orders/#/home', '.home-approve');
  const first = page.locator('.home-approve :is(.os-next, .oj-row)', { hasText: 'Motor controller spare' });
  await expect(first).toContainText('$180.00 left');
  await expect(page.locator('.home-approve :is(.os-next, .oj-row)', { hasText: 'Thermal pads' })).toContainText('$40.00 over');
  const way = page.locator('.on-the-way .oj-row');
  await expect(way.filter({ visible: true })).toHaveCount(5);
  await expect(way.first()).toContainText('16 days so far');
  expect((await way.first().locator('.btn-received').boundingBox()).height).toBeLessThan(36);
  const top = async (sel) => (await page.locator(sel).boundingBox()).y;
  expect(await top('.home-approve')).toBeLessThan(await top('.on-the-way'));
  await shot(page, 'm3-orders');
  await page.locator('[data-show-all]').click();
  await expect(way.filter({ visible: true })).toHaveCount(6);

  await phone(page);
  await open(page, '/orders/#/home', '.on-the-way');
  await noSideways(page);
  expect((await way.first().locator('.btn-received').boundingBox()).height).toBeGreaterThanOrEqual(44);
  await shot(page, 'm3-orders-phone');
  await laptop(page);
  await open(page, '/orders/#/requests', '.page-tabs');
  expect(await top('h1')).toBeLessThan(await top('.page-tabs'));
  await shot(page, 'm4-requests');
  await first.waitFor({ state: 'detached' });
  await open(page, '/orders/#/home', '.home-approve');
  await first.getByRole('link', { name: 'Review SG27-811' }).click();
  await expect(page).toHaveURL(/requests\/SG27-811/);
  expect(problems).toEqual([]);
});

test('Sponsors: name and one main button, tabs, then the bar; columns 220px wide', async ({ page }) => {
  const problems = await watch(page);
  await laptop(page);
  await signUp(page, { name: 'Bo Business', email: 'bo@ufl.edu', password }, ['member', 'treasurer', 'admin']);
  for (const [n, s, a] of [['Altium', 'prospect', 500], ['Ford', 'contacted', 1250], ['Siemens', 'talks', 2000], ['Lockheed Martin', 'committed', 2750], ['NextEra Energy', 'received', 8750]]) {
    await sql(page, `insert into sponsor_cards (name, stage, season, kind, amount) values ($1, $2, ${SEASON}, 'Sponsorship', $3::numeric)`, [n, s, a]);
  }
  await open(page, '/sponsors/', '.sp-kanban');
  for (const w of await page.locator('.kanban-col').evaluateAll((l) => l.map((c) => c.getBoundingClientRect().width))) expect(Math.round(w)).toBe(220);
  await expect(page.locator('.list-bar')).toContainText('Raised $8,750.00 · Committed $2,750.00');
  await expect(page.locator('.page-header .btn:visible')).toHaveCount(1);   // the ⋯ menu: the main button is in the top bar
  await expect(page.locator('.os-create-btn')).toHaveText(/sponsor/i);
  await shot(page, 'm4-sponsors');
  await more(page);
  await page.locator('#board-settings').click();
  await expect(page.locator('#settings-box')).not.toBeEmpty();
  await page.getByRole('tab', { name: 'All sponsors' }).click();
  await expect(page.locator('#sp-body')).toContainText('Lockheed Martin');
  await phone(page);
  await open(page, '/sponsors/', 'h1');
  await noSideways(page);
  await shot(page, 'm4-sponsors-phone');
  expect(problems).toEqual([]);
});

test('Workbench: lined-up lists, the short menu, a Space\'s tabs and breadcrumbs', async ({ page }) => {
  test.slow();
  const problems = await watch(page);
  await laptop(page);
  await signUp(page, { name: 'Alex Rivera', email: 'alex@ufl.edu', password }, ['member', 'admin']);
  await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const rpc = async (fn, args) => { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(error.message); return data; };
    await rpc('pm_save_project', { p_id: null, p: { name: 'Battery', key: 'BATT' } });
    const rows = async (q) => { const r = await window.fakeSql(q); return r.rows || r; };
    const [t] = await rows(`select t.id, t.project_id from pm_types t join pm_projects p on p.id = t.project_id where p.key = 'BATT' and t.level = 1 limit 1`);
    const me = (await rows(`select id from profiles where email = 'alex@ufl.edu'`))[0].id;
    const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    for (const [title, due] of [['Busbar design review with a rather long name that would wrap', day(-6)], ['Build module 2', day(10)], ['Contactor box wiring', day(3)], ['Clean the workbench', null]]) {
      await rpc('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: t.project_id, type_id: t.id, title, owner_id: me, due_date: due } });
    }
    await window.fakeSql(`update pm_items set blocked = true, blocked_reason = 'Waiting for cells' where title = 'Build module 2'`);
  });
  await open(page, '/projects/#/projects', '[data-next]');
  await page.reload();
  const mine = page.locator('.pm-line:visible');
  await expect(mine.first()).toBeVisible();
  await shot(page, 'm2-mywork');
  for (const part of ['.pm-line-title', '.pm-line .os-shape']) {
    const lefts = await page.locator(`${part}:visible`).evaluateAll((l) => l.map((x) => Math.round(x.getBoundingClientRect().left)));
    expect(new Set(lefts).size, `${part}: one under the other`).toBe(1);
  }
  for (const h of await mine.evaluateAll((l) => l.map((r) => r.getBoundingClientRect().height))) expect(h).toBeLessThanOrEqual(66);
  await expect(page.locator('[data-next]')).toContainText('Busbar design review');
  await expect(page.locator('[data-next]')).toContainText('6 days late');
  await expect(page.locator('.pm-lines h2:visible')).toHaveText([/Keep going/, /Can't start yet/]);
  await expect(page.locator('.pm-lines')).toContainText('Blocked: Waiting for cells');
  await expect(page.locator('.pm-pickbox:visible')).toHaveCount(0);
  await shot(page, 'm2-mywork');
  await page.locator('[data-picking]').click();
  await page.locator('.pm-pickbox:visible').first().check();
  await expect(page.locator('.pm-bulkbar')).toBeVisible();
  await page.locator('[data-picking]').click();
  await expect(page.locator('.pm-bulkbar')).toBeHidden();

  // the menu: My work and Inbox once; every page people use in view, the set-up ones under More
  await expect(page.locator('.os-side a', { hasText: /^My work$/ })).toHaveCount(1);
  await expect(page.locator('.os-side a', { hasText: 'nbox' })).toHaveCount(1);
  await expect(page.locator('[data-nav="pm-kinds"]')).toBeHidden();
  await page.locator('[data-nav="pm-boards"]').click();
  await expect(page).toHaveURL(/projects\/boards/);

  await open(page, '/projects/#/projects/p/BATT/list', '.pm-table tr[data-item]');
  await expect(page.locator('.os-crumbs')).toHaveText('/Battery');
  await expect(page.locator('.pm-tabs-row a')).toHaveText(['Board', 'Timeline', 'Calendar', 'List', 'Files', 'Overview', '⚙']);
  await shot(page, 'm5-space');
  await page.locator('.pm-tabs-row a', { hasText: 'Calendar' }).click();
  await expect(page.locator('.pm-tabs-row [aria-current="page"]')).toHaveText('Calendar');
  const key = (await sql(page, `select key from pm_items where title = 'Build module 2'`))[0].key;
  await open(page, `/projects/#/projects/item/${key}`, '.pm-title-edit');
  await expect(page.locator('.os-crumbs')).toHaveText(`/Battery/${key}`);

  await phone(page);
  await open(page, '/projects/#/projects', '.pm-lines');
  await noSideways(page);
  await shot(page, 'm2-mywork-phone');
  await open(page, '/projects/#/projects/p/BATT/list', '.pm-tabs');
  await noSideways(page);
  await shot(page, 'm5-space-phone');
  expect(problems).toEqual([]);
});

test('People: who is waiting, one line each, roles from the searchable dropdown', async ({ page }) => {
  const problems = await watch(page);
  await laptop(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password }, ['member', 'admin']);
  await page.evaluate(async () => {
    for (const [e, n, r] of [['kai@ufl.edu', 'Kai Nakamura', null], ['jordan@ufl.edu', 'Jordan Lee', null], ['diego@ufl.edu', 'Diego Santos', 'ce'], ['grace@ufl.edu', 'Grace Liu', 'treasurer'], ['aisha@ufl.edu', 'Aisha Khan', 'member']]) {
      await window.fakeSql(`insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), $1, 'x', $2)`, [e, { full_name: n }]);
      if (r) {
        await window.fakeSql(`delete from profile_roles where user_id = (select id from profiles where email = $1)`, [e]);
        await window.fakeSql(`insert into profile_roles (user_id, role) select id, $2 from profiles where email = $1`, [e, r]);
      }
    }
  });
  await open(page, '/admin/#/admin/users', '[data-edit]');   // the old address
  for (const h of await page.locator('[data-user]:visible').evaluateAll((l) => l.map((r) => r.getBoundingClientRect().height))) expect(h).toBeLessThanOrEqual(42);
  await shot(page, 'm6-users');
  const waiting = page.locator('.ppl-need[data-show="waiting"]');
  await expect(waiting).toHaveText('Waiting to join 2');
  await waiting.click();
  await expect(page.locator('[data-user]')).toHaveCount(2);
  await page.locator('[data-user]', { hasText: 'Kai Nakamura' }).locator('[data-accept]').click();
  await expect(waiting).toHaveText('Waiting to join 1');
  await expect(page.locator('[data-user]', { hasText: 'Kai Nakamura' })).toHaveCount(0);
  await page.click('.ppl-note [data-show]');
  await expect(page.locator('[data-user]', { hasText: 'Kai Nakamura' })).toBeVisible();

  const aisha = page.locator('[data-user]', { hasText: 'Aisha Khan' });
  const panel = page.locator('.ppl-panel');
  const pop = page.locator('.pm-pick');
  const treasurer = async () => {
    await panel.locator('[data-roles]').click();
    await pop.locator('.pm-pick-q').fill('treas');
    await pop.locator('.pm-pick-opt', { hasText: 'Treasurer' }).click();
    await pop.locator('[data-pick-save]').click();
  };
  await aisha.locator('[data-edit]').click();
  await treasurer();
  await shot(page, 'm6-users-roles');
  await panel.locator('[data-save]').click();
  await expect(aisha.locator('.os-people-roles')).toContainText('Treasurer');
  await expect(page.locator('.os-toast')).toContainText('Aisha Khan is now: Member + Treasurer');
  // Cancel asks first when something changed, and changes nothing
  await aisha.locator('[data-edit]').click();
  await treasurer();
  await panel.locator('.ppl-foot [data-cancel]').click();
  await answer(page);
  await expect(panel).toHaveCount(0);
  await expect(aisha.locator('.os-people-roles')).toContainText('Treasurer');
  await page.fill('#people-q', 'grace@');
  await expect(page.locator('[data-user]')).toHaveCount(1);
  await page.locator('[data-user] [data-edit]').click();
  await expect(panel.locator('[data-deactivate]')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await page.fill('#people-q', '');
  await phone(page);
  await open(page, '/people/#/people', '[data-edit]');
  await noSideways(page);
  await shot(page, 'm6-users-phone');
  expect(problems).toEqual([]);
});
