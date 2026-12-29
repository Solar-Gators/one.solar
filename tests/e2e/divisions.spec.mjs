/**
 * Admin → Divisions & subsystems (146) on the fake backend: adding, choosing a lead, moving, archiving with Undo, and
 * Orders' subsystem choices following a rename. Linking an old choice, and taking that back.
 */
import { test, expect } from '@playwright/test';
import { answer, watch, open, signUp, signOut, sql, undoStays } from './helpers.mjs';

const PASS = ['org', 'fake', 'mode', 'only', '7351'].join('-');
const ADMIN = { name: 'Org Admin', email: 'org-admin@ufl.edu', password: PASS };
const MEMBER = { name: 'Org Member', email: 'org-member@ufl.edu', password: PASS };

test.describe.serial('divisions and subsystems', () => {
  let page, problems;
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = await watch(page);
    await undoStays(page);
    await signUp(page, MEMBER, ['member']);
    await sql(page, `delete from profile_roles where role = 'guest'`);
    await signOut(page);
    await signUp(page, ADMIN, ['admin']);
    problems.splice(0);   // signing out stops what Orders' Home was still reading
  });
  test.afterAll(async () => page?.close());
  test.afterEach(() => expect(problems.splice(0)).toEqual([]));

  const row = (name) => page.locator('.orgl-row', { hasText: name });
  const menu = async (name, act) => {
    await row(name).scrollIntoViewIfNeeded();
    await row(name).locator('summary').click();
    await row(name).locator(`[data-act="${act}"]`).click();
  };

  test('add a division and its subsystems, and choose a lead: they get the role and the place', async () => {
    await open(page, '/admin/#/admin/org', '.os-create.is-split');
    await page.click('.os-create-btn');   // the page's main button is in the top bar
    await page.fill('#ask-text', 'Powertrain');
    await answer(page);
    await page.click('[data-act="add-sub"]');
    await page.fill('#ask-text', 'Battery\nMotor\nPower Stage');
    await answer(page);
    await expect(page.locator('.orgl-row')).toHaveCount(3);
    await row('Motor').locator('[data-lead]').click();
    await page.locator('.pm-pick-q').fill('Org Mem');
    await page.keyboard.press('Enter');
    await expect(row('Motor').locator('.orgl-lead')).toContainText('Org Member');
    await expect(row('Motor').locator('.orgl-n')).toContainText('1 person');
    const rows = await sql(page, `select 1 from profile_roles r join profiles p on p.id = r.user_id where p.email = $1 and r.role = eval_seed_key('subsystem_lead')`, [MEMBER.email]);
    expect(rows).toHaveLength(1);
  });

  test('move with the menu, archive and Undo; the keyboard stays where it was', async () => {
    await menu('Motor', 'up-sub');
    await expect(page.locator('.orgl-name').first()).toHaveText('Motor');
    await expect(row('Motor').locator('summary')).toBeFocused();
    await menu('Battery', 'archive-sub');
    await expect(page.locator('.orgl-old')).toContainText('1 archived');
    await page.click('.os-toast-undo');
    await expect(row('Battery')).toHaveCount(1);
  });

  test('an icon: one that fits the name, another by choice, and Undo; the division\'s color comes from the CE Scope Map', async () => {
    const drawn = () => row('Motor').locator('.os-tile path, .os-tile circle').first().evaluate((x) => x.outerHTML);
    const own = await drawn();
    await menu('Motor', 'icon-sub');
    await page.locator('.pm-pick-q').fill('Battery');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await sql(page, `select icon from org_subsystems where name = 'Motor'`))[0].icon).toBe('battery');
    await expect.poll(drawn).not.toBe(own);
    await page.click('.os-toast-undo');
    await expect.poll(drawn).toBe(own);
    await sql(page, `update scope_records set body = body || jsonb_build_object('division', (select id from org_divisions where name = 'Powertrain')) where kind = 'division' and id = 'powertrain'`);
    await page.goto('about:blank');   // read afresh
    await open(page, '/admin/#/admin/org', '.orgl-row');
    await expect(page.locator('.orgl-title .os-division-dot').first()).toHaveCSS('background-color', 'rgb(137, 21, 121)');
  });

  test('a rename shows in Orders at once; an old choice is linked by hand, and taken back', async () => {
    await menu('Battery', 'rename-sub');
    await page.fill('#ask-text', 'HV Battery');
    await answer(page);
    await expect(row('HV Battery')).toHaveCount(1);
    await open(page, '/orders/#/settings/dropdowns', '[data-orgc]');
    await expect(page.locator('[data-offer="HV Battery"]')).toBeChecked();
    await expect(page.locator('[data-offer="Battery"]')).toHaveCount(0);
    await expect(page.locator('.orgc-new')).toContainText('Aero');
    await page.click('[data-link="Aero"]');
    await page.locator('.pm-pick-q').fill('Power Stage');
    await page.keyboard.press('Enter');
    await expect(page.locator('.orgc-done')).toContainText('“Aero” is Power Stage now');
    await page.click('.os-toast-undo');
    await expect(page.locator('[data-link="Aero"]')).toBeVisible();
    await page.click('[data-own="Other"]');
    await expect(page.locator('[data-own="Other"]')).toHaveCount(0);
  });

  test('one of Orders\' own choices is no name for a subsystem; the page says what a rename does', async () => {
    await open(page, '/admin/#/admin/org', '.orgl-row');
    await expect(page.locator('#app')).toContainText('Its Workbench Space gets the new name too, unless someone gave the Space a name of its own');
    await expect(page.locator('#app')).not.toContainText('everywhere at once');
    await expect(page.locator('#app')).toContainText('A rename never takes over one of Orders\' own choices');   // whoever renames
    await menu('Motor', 'rename-sub');
    await page.fill('#ask-text', 'Other');
    await answer(page);
    await expect(page.locator('[data-err]')).toContainText('"Other" is a choice of its own in Orders');
    await expect(row('Motor')).toHaveCount(1);
  });

  test('a Chief Engineer renames: Orders\' form and the Workbench Space say the new name; a Space with its own name keeps it', async () => {
    const mine = `(select id from profiles where email = $1)`;
    const roles = async (list) => {
      await sql(page, `delete from profile_roles where user_id = ${mine}`, [ADMIN.email]);
      await sql(page, `insert into profile_roles (user_id, role) select id, r from profiles, unnest($2::text[]) r where email = $1`, [ADMIN.email, list]);
      await page.goto('about:blank');   // a fresh page, with the new role
    };
    await sql(page, `update pm_projects set name = 'Night shift' where subsystem_id = (select id from org_subsystems where name = 'Motor')`);
    // a Chief Engineer who may not change Orders' settings (Admin can take that away), so it's the job that does it
    await sql(page, `delete from role_permissions where role = 'ce' and permission = 'settings.edit'`);
    await sql(page, `insert into role_permissions (role, permission) values ('ce', 'inventory.manage') on conflict do nothing`);
    await roles(['member', 'ce']);
    await open(page, '/admin/#/admin/org', '.orgl-row');
    await menu('Power Stage', 'rename-sub');
    await page.fill('#ask-text', 'Inverter');
    await answer(page);
    await expect(page.locator('.os-toast')).toContainText('Power Stage is Inverter now');
    await expect(page.locator('.os-toast')).not.toContainText('Orders still says');
    await row('Inverter').locator('.orgl-space a').click();
    await expect(page).toHaveURL(/\/projects\/#\/projects\/p\//);
    await expect(page.locator('#app')).toContainText('Inverter');
    await expect(page.locator('#app')).not.toContainText('Power Stage');
    await open(page, '/orders/#/new', '#f-title');
    const choices = () => page.locator('#f-subsystem option').allInnerTexts();
    expect(await choices()).toContain('Inverter');
    expect(await choices()).not.toContain('Power Stage');

    // This one's Space has a name of its own. And nothing else of Orders' settings opened up for them.
    await open(page, '/admin/#/admin/org', '.orgl-row');
    await menu('Motor', 'rename-sub');
    await page.fill('#ask-text', 'Drive');
    await answer(page);
    await expect(row('Drive')).toHaveCount(1);
    await row('Drive').locator('.orgl-space a').click();
    await expect(page.locator('#app')).toContainText('Night shift');
    await page.goto('about:blank');
    await page.goto('/orders/#/settings/dropdowns');
    await expect(page.locator('#app')).toContainText(/don.t have access|can.t open|permission/i);
    await expect(page.locator('[data-orgc]')).toHaveCount(0);
    await open(page, '/admin/#/admin/org', '.orgl-row');
    await menu('Drive', 'rename-sub');
    await page.fill('#ask-text', 'Motor');
    await answer(page);
    await expect(row('Motor')).toHaveCount(1);
    await sql(page, `insert into role_permissions (role, permission) values ('ce', 'settings.edit') on conflict do nothing`);
  });

  test('an Inventory manager renames: Orders keeps its name, and the page says so', async () => {
    const mine = `(select id from profiles where email = $1)`;
    await sql(page, `delete from profile_roles where user_id = ${mine}`, [ADMIN.email]);
    await sql(page, `insert into profile_roles (user_id, role) select id, r from profiles, unnest(array['member', 'inventory_manager']) r where email = $1`, [ADMIN.email]);
    await page.goto('about:blank');   // a fresh page, with the new role
    await open(page, '/admin/#/admin/org', '.orgl-row');
    await menu('Motor', 'rename-sub');
    await page.fill('#ask-text', 'Drive');
    await answer(page);
    await expect(page.locator('.os-toast')).toContainText('Motor is Drive now. Orders still says Motor: an Admin or the Treasurer can link the old choice');
    const [{ list }] = await sql(page, `select value -> 'subsystems' as list from app_settings where key = 'form'`);
    expect(list).toContain('Motor');
    expect(list).not.toContain('Drive');
    await page.click('.os-toast-undo');
    await expect(row('Motor')).toHaveCount(1);
    // renamed twice: Orders has the first name still, so it's linked, not added a second time
    for (const [was, now] of [['Motor', 'Drive'], ['Drive', 'Gearbox']]) {
      await menu(was, 'rename-sub');
      await page.fill('#ask-text', now);
      await answer(page);
      await expect(row(now)).toHaveCount(1);
    }
    await expect(page.locator('.os-toast', { hasText: 'Drive is Gearbox now' })).toContainText('can link the old choice');
    await page.click('[data-act="add-sub"]');
    await page.fill('#ask-text', 'Harness');
    await answer(page);
    await expect(page.locator('.os-toast', { hasText: 'Harness added' })).toContainText('Orders doesn\'t offer it yet: an Admin or the Treasurer can tick it');
  });

  test('a member doesn\'t get the page', async () => {
    await sql(page, `delete from profile_roles where user_id = (select id from profiles where email = $1) and role <> 'member'`, [MEMBER.email]);
    await signOut(page);
    await page.fill('#l-email', MEMBER.email);
    await page.fill('#l-pass', MEMBER.password);
    await page.locator('#auth-form [type="submit"]').click();
    await expect(page.locator('#auth-form')).toHaveCount(0);
    problems.splice(0);
    await page.goto('/admin/#/admin/org');
    await page.waitForTimeout(2500);
    await expect(page.locator('.orgl-row, [data-act]')).toHaveCount(0);
  });
});
