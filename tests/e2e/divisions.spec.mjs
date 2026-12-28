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

  test('one of Orders\' own choices is no name for a subsystem; the page says the Space keeps its name', async () => {
    await open(page, '/admin/#/admin/org', '.orgl-row');
    await expect(page.locator('#app')).toContainText('Its Workbench Space keeps the name it has');
    await expect(page.locator('#app')).not.toContainText('everywhere at once');
    await expect(page.locator('#app')).toContainText('A rename never takes over one of Orders\' own choices');   // whoever renames
    await menu('Motor', 'rename-sub');
    await page.fill('#ask-text', 'Other');
    await answer(page);
    await expect(page.locator('[data-err]')).toContainText('"Other" is a choice of its own in Orders');
    await expect(row('Motor')).toHaveCount(1);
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
