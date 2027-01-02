/**
 * Finding and changing settings: Admin's front page, the search in Admin and in Ctrl/⌘ + K, and every address on the one list
 * of settings (shared/settings-list.js) really opens at its spot. Runs on the fake backend.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';
import { SETTINGS, settingHref } from '../../shared/settings-list.js';

const box = (page) => page.locator('[data-find-box="settings"] input');
const results = (page) => page.locator('.set-results [role="option"]');

test('Admin opens on every setting in groups; typing in your own words finds one, marks it, and offers the way back', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-1' }, ['admin']);
  await open(page, '/admin/', '.set-groups');
  await expect(page.locator('.set-group h2')).toHaveText([/^People/, /^Season & car/, /^Look & messages/, /^Orders/, /^Finances & sponsors/, /^Other apps/, /^Behind the scenes/]);
  // a long group shows five, then all
  const orders = page.locator('[data-group="orders"]');
  await expect(orders.locator('a')).toHaveCount(5);
  await orders.getByRole('button', { name: 'Show all 6' }).click();
  await expect(orders.locator('a')).toHaveCount(6);

  await box(page).fill('stop emials');   // with a typing mistake
  await expect(results(page).first()).toContainText('Your own notifications');
  await expect(results(page).nth(1)).toContainText('Notifications');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin\/#\/admin\/notifications$/);
  await expect(page.locator('.os-spot')).toContainText('Send notifications');
  await page.locator('[data-way-back]', { hasText: 'Back to results for “stop emials”' }).click();
  await expect(box(page)).toHaveValue('stop emials');
  await expect(results(page).first()).toBeVisible();

  // used lately is on top now
  await open(page, '/admin/', '.set-lately');
  await expect(page.locator('.set-lately')).toContainText('Notifications');
  expect(problems).toEqual([]);
});

test('Ctrl + K finds settings on every page; a Member finds only their own', async ({ page }) => {
  await signUp(page, { name: 'Mo Member', email: 'mo@ufl.edu', password: 'practice-1' }, ['member']);
  const rows = page.locator('.os-pal-row');
  await open(page, '/orders/#/home', '#main-nav');
  await page.keyboard.press('Control+k');
  await page.locator('.os-pal input').fill('stop emails');
  await expect(rows.first()).toContainText('Your own notifications');
  await expect(page.locator('.os-pal-group', { hasText: 'Settings you can change' })).toHaveCount(0);
  await page.locator('.os-pal input').fill('approval rules');
  await expect(page.locator('.os-pal-none')).toBeVisible();
  // opened from the palette: the way back opens it again
  await page.locator('.os-pal input').fill('stop emails');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/account\/#\/account$/);
  await expect(page.locator('.os-spot')).toContainText('Notifications');
  await page.locator('[data-way-back]').click();
  await expect(page.locator('.os-pal input')).toHaveValue('stop emails');
  // Admin has nothing for them
  await open(page, '/admin/', '.no-access');

  await page.evaluate(() => window.fakeSql("insert into profile_roles (user_id, role) select id, 'admin' from profiles where email = 'mo@ufl.edu'"));
  await open(page, '/orders/#/home', '#main-nav');
  await page.reload();
  await expect(page.locator('#main-nav')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.locator('.os-pal input').fill('approval rules');
  await expect(rows.first()).toContainText('Approval rules');
  await page.keyboard.press('Escape');
  await open(page, '/gatorwire/', '#root > *');   // no sign-in of its own
  await page.keyboard.press('Control+k');
  await page.locator('.os-pal input').fill('approval rules');
  await expect(rows.first()).toContainText('Approval rules');
});

test('every setting on the list opens at its spot', async ({ page }) => {
  test.setTimeout(400_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-1' }, ['admin', 'president']);
  const missing = [];
  for (const s of SETTINGS.flatMap((x) => [x, ...(x.spots || []).map((p) => ({ ...x, ...p }))])) {
    if (!s.spot) continue;
    if (['role-changes', 'roles-card', 'org-card', 'sp-tags'].includes(s.spot)) continue;   // only there once there's something in them
    await page.goto('about:blank');
    await page.goto(`/${settingHref(s)}`);
    const there = s.spot === 'board-settings' ? page.locator('#settings-box form, #settings-box .card') : s.spot === 'edit-steps' ? page.locator('.steps-dialog[open]') : page.locator('.os-spot');
    if (!(await there.first().waitFor({ timeout: 30_000 }).then(() => true, () => false))) missing.push(`${s.name} (${s.spot})`);
  }
  expect(missing).toEqual([]);
  expect(problems).toEqual([]);
});

test('Who can do this? answers in everyday words, for an ability, a person and a role; the tick boxes stay below', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-1' }, ['admin']);
  await open(page, '/admin/#/admin/roles', '#permissions');
  const ask = page.getByRole('combobox', { name: /Who can do this/ });
  const answer = page.locator('#who-answer');
  await ask.fill('who buys stuf');   // half typed
  await expect(page.locator('#find-who [role="option"]').first()).toContainText('Order parts and mark them received');
  await page.keyboard.press('Enter');
  await expect(answer).toContainText('1 person can order parts');
  await expect(answer.locator('.who-people')).toContainText('Ada Admin');
  await ask.fill('ada');
  await page.locator('#find-who [role="option"]', { hasText: 'Ada Admin' }).click();
  await expect(answer).toContainText('Change the budget');
  await answer.getByRole('button', { name: 'Approve requests' }).click();
  await expect(answer).toContainText('No approval rules are set');
  await ask.fill('zzzz');
  await expect(page.locator('#find-who [role="status"]')).toContainText('Try a simpler word');
  await expect(page.locator('#save-perms')).toBeAttached();
  expect(problems).toEqual([]);
});

test('settings pages as rows: "?" opens the longer explanation, switches and Save work', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-1' }, ['admin']);
  await open(page, '/admin/#/admin/season', '#settings-form');
  await expect(page.locator('.set-section h2')).toHaveText(['Team', 'Season', 'Who can sign up']);
  const row = page.locator('.set-row', { hasText: 'Alumni can use any address' });
  await expect(row.locator('.set-help')).toBeHidden();
  await row.getByRole('button', { name: /More about/ }).click();
  await expect(row.locator('.set-help')).toContainText('graduates rarely have a UF address');
  await page.getByRole('switch', { name: 'Former members can still sign in' }).check();
  await page.getByRole('button', { name: 'Save team settings' }).click();
  await expect(page.getByText('Team settings saved.')).toBeVisible();
  await expect(page.locator('#s-former')).toBeChecked();

  await open(page, '/orders/#/settings/dropdowns', '#settings-form');
  await page.locator('#s-order-number').uncheck();
  await page.locator('[data-key="subsystem"]').fill('Battery\nAero');
  await page.getByRole('button', { name: 'Save dropdowns & rules' }).click();
  await expect(page.getByText('Dropdowns & rules saved.')).toBeVisible();
  await expect(page.locator('#s-order-number')).not.toBeChecked();
  await expect(page.locator('[data-key="subsystem"]')).toHaveValue('Battery\nAero');

  await open(page, '/admin/#/admin/text', '#text-form');
  await page.getByRole('textbox', { name: 'Banner message' }).fill('No orders this week');
  await page.getByRole('button', { name: 'Save banner & messages' }).click();
  await expect(page.getByText(/essages.* saved/).first()).toBeVisible();
  await open(page, '/inventory/#/inventory/setup/settings', '[data-settings]');
  await page.getByRole('switch', { name: 'Blind counts' }).check();
  await page.getByLabel('Count class A every').fill('21');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByLabel('Count class A every')).toHaveValue('21');
  await expect(page.getByRole('switch', { name: 'Blind counts' })).toBeChecked();
  expect(problems).toEqual([]);
});

test('roles read first: rename and delete from "⋯", add as the last row, built-in ones can\'t be deleted, and a tick makes one part of the E-board', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-1' }, ['admin']);
  await open(page, '/admin/#/admin/roles', '.role-list');
  await page.getByRole('button', { name: '+ Add role' }).click();
  await page.locator('#ask-text').fill('Test Pilot');
  await page.keyboard.press('Enter');
  const row = page.locator('[data-role-row]', { hasText: 'Test Pilot' });
  await expect(row).toContainText('Nobody');
  await row.locator('summary').click();
  await row.getByRole('button', { name: 'Rename' }).click();
  await expect(page.locator('#ask-text')).toHaveValue('Test Pilot');
  await page.locator('#ask-text').fill('Driver');
  await page.keyboard.press('Enter');
  const driver = page.locator('[data-role-row]', { hasText: 'Driver' });
  await expect(driver).toBeVisible();
  // the tick: says who joins the E-board and waits for the yes; the person is shown with the position only
  const dana = '00000000-0000-4000-8000-0000000000d1';
  const key = await driver.getAttribute('data-role-row');
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values ($1, 'dana-board@ufl.edu', 'fake', '{"full_name":"Dana Driver"}')`, [dana]);
  await sql(page, `insert into profile_roles (user_id, role) values ($1, 'member'), ($1, $2)`, [dana, key]);
  const onBoard = async () => (await sql(page, `select 1 from profile_roles where user_id = $1 and role = 'eboard'`, [dana])).length;
  await page.reload();
  const tick = driver.getByRole('checkbox', { name: 'Driver: part of the E-board' });
  await tick.click();
  await expect(page.locator('.ask-dialog')).toContainText('1 person joins the E-board');
  await expect(page.locator('.ask-dialog li')).toHaveText(['Dana Driver']);
  await page.locator('[data-ask-cancel]').click();
  await expect(tick).not.toBeChecked();
  await tick.click();
  await page.locator('[data-ask-ok]').click();
  await expect(page.getByText('Driver is part of the E-board.')).toBeVisible();
  await expect(tick).toBeChecked();
  expect(await onBoard()).toBe(1);
  await open(page, `/people/#/people/${dana}`, 'h1');
  await expect(page.locator('.os-tag-blue')).toHaveText(['Driver']);
  await open(page, '/admin/#/admin/roles', '.role-list');
  await driver.locator('summary').click();
  await driver.getByRole('button', { name: 'Delete…' }).click();
  await page.getByRole('button', { name: 'Delete role' }).click();
  await expect(driver).toHaveCount(0);
  const treasurer = page.locator('[data-role-row="treasurer"]');
  await treasurer.locator('summary').click();
  await expect(treasurer.getByRole('button', { name: 'Rename' })).toBeVisible();
  await expect(treasurer.getByRole('button', { name: 'Delete…' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('request form settings: one question open at a time, moved by dragging or by button, saved in the new order', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-1' }, ['admin']);
  await open(page, '/orders/#/settings/fields', '.ff');
  const names = () => page.locator('[data-list="request"] .ff-name strong').allTextContents();
  const row = (name) => page.locator('[data-list="request"] .ff', { has: page.locator('.ff-name strong', { hasText: new RegExp(`^${name}$`) }) });
  const start = await names();
  await row('Priority').locator('[data-open]').click();
  await row('Subsystem').locator('[data-open]').click();
  await expect(page.locator('.ff-body')).toHaveCount(1);
  await expect(row('Subsystem').locator('[data-open]')).toBeFocused();
  await expect(row('Subsystem').getByRole('link', { name: 'Edit options' })).toBeVisible();

  // by button, with the focus kept on it
  await row('Subsystem').getByRole('button', { name: 'Move down' }).click();
  const at = start.indexOf('Subsystem');
  expect((await names())[at + 1]).toBe('Subsystem');
  await expect(row('Subsystem').getByRole('button', { name: 'Move down' })).toBeFocused();
  // by dragging: the first one under the third
  await row('Subsystem').locator('[data-open]').click();
  const from = await page.locator('[data-list="request"] [data-grip]').nth(0).boundingBox();
  const third = await page.locator('[data-list="request"] .ff').nth(2).boundingBox();
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, third.y + third.height - 4, { steps: 5 });
  await expect(page.locator('.ff.lands-after')).toHaveCount(1);
  await page.mouse.up();
  expect((await names())[2]).toBe(start[0]);

  // a new question opens by itself; its name shows on the line while it's typed
  await page.locator('[data-add="request"]').click();
  await page.keyboard.type('Test day');
  await expect(row('Test day')).toBeVisible();
  await row('Test day').getByLabel('Type').selectOption('yesno');
  await expect(row('Test day').locator('[data-open]')).toContainText('Yes / No');
  await row('Test day').getByRole('checkbox', { name: 'Required' }).check();
  await expect(row('Test day').locator('[data-open]')).toContainText('Required');
  await row('Test day').getByRole('button', { name: 'Rules' }).click();
  await expect(page.locator('.rules-panel')).toBeVisible();
  // a locked one can't be hidden
  await page.locator('.ff', { hasText: 'Always on' }).first().locator('[data-open]').click();
  await expect(page.locator('.ff-body [data-prop="shown"]')).toBeDisabled();
  const now = await names();
  await page.locator('#save-fields').click();
  await expect(page.getByText('Form saved.')).toBeVisible();
  await page.reload();
  await expect(page.locator('.ff').first()).toBeVisible();
  expect(await names()).toEqual(now);
  expect(problems).toEqual([]);
});

test('from the request form to its settings and back; whoever can\'t change anything sees no button', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-1' }, ['admin']);
  await open(page, '/orders/#/new', '#request-form');
  await page.getByText('Form settings').click();
  await expect(page.locator('.set-menu .head-more-pop a strong')).toHaveText(['Choices in the lists', 'Fields on this form', 'Budget lines', 'Approval rules']);
  await page.locator('.set-menu a', { hasText: 'Choices in the lists' }).click();
  await expect(page.locator('.os-spot')).toContainText('Choices in the lists');
  await expect(page.locator('.set-shows a')).toHaveText(['New request', 'Request page', 'Excel export']);
  await page.locator('.set-shows a', { hasText: 'New request' }).click();
  await expect(page.locator('#request-form')).toBeVisible();
  await open(page, '/events/#/events/setup', '.set-shows');
  await open(page, '/sponsors/#/sponsors?spot=board-settings', '.set-shows');
  await page.locator('.set-shows a', { hasText: 'Sponsor board' }).click();
  await expect(page.locator('.set-shows')).toHaveCount(0);   // closed: the board is there again
  await open(page, '/admin/#/admin/notifications', '.set-shows');

  await page.evaluate(() => window.fakeSql("update profile_roles set role = 'member' where role = 'admin'"));   // now a Member
  await open(page, '/orders/#/new', '#request-form');
  await page.reload();
  await expect(page.locator('#request-form')).toBeVisible();
  await expect(page.locator('.set-menu')).toHaveCount(0);
  expect(problems).toEqual([]);
});
