/**
 * What an Admin changes without code (191): a role's first week, the accounts to hand over, how to connect an AI, the logo in messages, the
 * banner in every app; and what a message's preview shows. The rules are in tests/adminWithoutCode.test.mjs and messageSamples.test.mjs.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, pause } from './helpers.mjs';

const ADMIN = { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-pass' };
/** Pictures of the pages, only when SHOTS names a folder. */
async function shot(page, name) {
  if (!process.env.SHOTS) return;
  await pause(page, 350);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}
const saved = async (page, key) => (await sql(page, 'select value from app_settings where key = $1', [key]))[0]?.value;

test("a role's first week is changed in Roles & permissions and read in Help", async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['member', 'admin']);
  await open(page, '/admin/#/admin/roles', '.role-list');
  const row = page.locator('[data-role-row="member"]');
  const edit = async () => { await row.evaluate((r) => r.scrollIntoView({ block: 'center' })); await pause(page, 100); await row.locator('summary').click(); await row.getByRole('button', { name: 'First week…' }).click(); };
  await edit();
  const area = page.locator('dialog .rt-area');
  await expect(area).toContainText('Events');
  await shot(page, 'first-week');
  await area.fill('Say hello in the shop');
  await page.locator('dialog .btn-primary').click();
  await expect(page.getByText('Saved the first week of Member.')).toBeVisible();
  await open(page, '/orders/#/help', '#first-week');
  await expect(page.locator('#first-week')).toContainText('Say hello in the shop');
  await open(page, '/admin/#/admin/roles', '.role-list');
  await edit();
  await page.locator('dialog').getByRole('button', { name: 'Use the standard one' }).click();
  await expect(area).toContainText('Events');
  await page.locator('dialog .btn-primary').click();
  await expect.poll(() => saved(page, 'first_week')).toEqual({});
  expect(problems).toEqual([]);
});

test('the accounts to hand over: one added, one renamed, and the standard list again', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['member', 'admin']);
  await open(page, '/admin/#/admin/new-season/7', '#ns-edit');
  await page.locator('#ns-edit').click();
  await page.getByRole('button', { name: '+ Add an account' }).click();
  await page.getByLabel('Account 5', { exact: true }).fill('Domain');
  await page.getByLabel('What account 5 is for').fill('The address of the site');
  await page.getByLabel('Account 1', { exact: true }).fill('Database');
  await page.getByRole('button', { name: 'Move account 5 up' }).click();
  await shot(page, 'accounts-edit');
  await page.getByRole('button', { name: 'Save the list' }).click();
  await expect(page.getByText('The list is saved.')).toBeVisible();
  await expect(page.locator('[data-out]')).toHaveCount(5);
  expect((await saved(page, 'accounts')).list.map((a) => a.name)).toEqual(['Database', 'GitHub', 'Email flow', 'Domain', 'Team Gmail']);
  await page.locator('[data-out]').nth(3).selectOption('yes');
  await page.locator('#ns-save').click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  await shot(page, 'accounts');
  await page.locator('#ns-edit').click();
  await page.getByRole('button', { name: 'Use the standard list' }).click();
  await page.getByRole('button', { name: 'Save the list' }).click();
  await expect.poll(() => saved(page, 'accounts')).toEqual({});
  expect(problems).toEqual([]);
});

test('how to connect an AI: changed in Admin, shown on Your AI', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['member', 'admin']);
  await open(page, '/admin/#/admin/ai', '#ai-on');
  const first = page.locator('[data-guide-key]').first();
  await first.locator('summary').click();
  await first.locator('[data-f="steps"]').fill('Open **Settings**.\nPaste the address.');
  await shot(page, 'ai-steps');
  await first.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.os-toast').last()).toContainText('Saved the steps for');
  await page.getByRole('button', { name: '+ Add an AI' }).click();
  const added = page.locator('[data-guide-key]').last();
  await added.locator('[data-f="name"]').fill('Practice AI');
  await added.locator('[data-f="steps"]').fill('Paste the address into it.');
  await added.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.os-toast').last()).toContainText('Practice AI');
  await page.locator('#ai-on').click();
  await page.locator('.ask-dialog .btn-primary').click();
  await expect.poll(async () => (await saved(page, 'ai'))?.on).toBe(true);
  await open(page, '/account/#/account/ai', '#ai-address');
  await expect(page.locator('.ai-page')).toContainText('Practice AI');
  await expect(page.locator('.ai-page')).toContainText('Paste the address.');
  await shot(page, 'your-ai');
  expect(problems).toEqual([]);
});

test('the own logo is kept as a picture for messages, and goes with the standard one', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['member', 'admin']);
  await open(page, '/admin/#/admin/brand', 'form input[type="file"]');
  await shot(page, 'logo');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100" width="300" height="100"><rect width="300" height="100" rx="20" fill="#0b2341"/><circle cx="60" cy="50" r="30" fill="#f26b1d"/></svg>';
  await page.locator('form input[type="file"]').first().setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  const save = page.locator('form [type="submit"]');
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(async () => (await saved(page, 'appearance')).logoMail || '').toMatch(/^[0-9a-f-]{36}\.png$/);
  const name = (await saved(page, 'appearance')).logoMail;
  const size = await page.evaluate(async (n) => { const i = new Image(); i.src = localStorage.getItem(`fake-picture:${n}`); await i.decode(); return [i.naturalWidth, i.naturalHeight]; }, name);
  expect(size).toEqual([420, 140]);
  await page.getByRole('button', { name: 'Use the standard logo' }).click();
  await save.click();
  await expect.poll(async () => 'logoMail' in (await saved(page, 'appearance'))).toBe(false);
  expect(problems).toEqual([]);
});

test('the banner is at the top of every app, and a preview shows its own example', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['member', 'admin']);
  await sql(page, `update app_settings set value = value || '{"announcement": {"text": "Shop is **closed** on Friday", "tone": "warning"}}' where key = 'appearance'`);
  for (const [name, path, there] of [['today', '/', 'main'], ['evals', '/evals/', 'main'], ['alumni', '/sgaa/', 'main'], ['gatorwire', '/gatorwire/', 'header'], ['workbench', '/projects/', '#app'], ['orders', '/orders/', '#app']]) {
    await open(page, path, there);
    await expect(page.locator('#announcement strong')).toHaveText('closed');
    await shot(page, `banner-${name}`);
  }
  await open(page, '/admin/#/admin/notifications', '[data-edit]');
  for (const [key, words] of [['event_reminder', 'In an hour: Battery workday 3'], ['sponsor_update', 'Sunny Metals: moved from In talks to Committed'], ['items_changed', 'Bolts: 10, was 8'], ['purchase_step', 'Request sent: Steering hardware']]) {
    await page.locator(`tr[data-ev="${key}"] [data-edit]`).click();
    await expect(page.locator('#preview')).toContainText(words);
    await page.locator('#preview').scrollIntoViewIfNeeded();
    await shot(page, `preview-${key}`);
  }
  expect(problems).toEqual([]);
});

test('old links to the intros and to Other apps open what replaced them', async ({ page }) => {
  await signUp(page, ADMIN, ['member', 'admin']);
  await open(page, '/admin/#/admin/intros', '#text-form');
  await expect(page).toHaveURL(/#\/admin\/text/);
  await shot(page, 'intros');
  await open(page, '/admin/#/admin/apps', '.set-results, [data-find-box]');
  await expect(page).toHaveURL(/#\/admin$/);
  await shot(page, 'admin');
});

test('before permissions go back, the question says who gains and loses what', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['member', 'admin']);
  const q = (s, p) => sql(page, s, p);
  await q("delete from role_permissions where role = 'ce' and permission = 'request.review'");
  await q("insert into role_permissions (role, permission) values ('treasurer', 'request.review'), ('treasurer', 'evals.templates') on conflict do nothing");
  await open(page, '/admin/#/admin/history', '#history-kind');
  const row = page.locator('tr[data-kind="permissions"]:has([data-restore])').last();
  const dialog = page.locator('.ask-dialog');
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(dialog).toContainText('Chief Engineer gains: Approve requests');
  await expect(dialog).toContainText(/Treasurer loses: .*Approve requests/);
  await shot(page, '19-permissions-question');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, '19-permissions-question-dark');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect((await q("select 1 from role_permissions where role = 'ce' and permission = 'request.review'")).length).toBe(0);
  await expect(row.getByRole('button', { name: 'Restore' })).toBeEnabled();
  await row.getByRole('button', { name: 'Restore' }).click();
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Permissions restored.')).toBeVisible();
  expect((await q("select 1 from role_permissions where role = 'ce' and permission = 'request.review'")).length).toBe(1);
  expect(problems).toEqual([]);
});

test('the question before approval rules go back says that budgets stay', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, ADMIN, ['member', 'admin']);
  const old = (v) => sql(page, "insert into settings_history (key, value, changed_by_name) values ('workflow', $1, 'Sam Sample')", [JSON.stringify(v)]);
  await old({ rules: [{ name: 'Small', when: { maxTotal: 50 }, then: { type: 'auto' } }], budgets: { amounts: { Battery: 7 } } });
  await old({ rules: [] });
  const before = (await saved(page, 'workflow')).budgets;
  await open(page, '/admin/#/admin/history?id=workflow', '#history-kind');
  const row = page.locator('tr[data-kind="workflow"]', { hasText: 'Sam Sample' }).last();
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(page.locator('.ask-dialog')).toContainText('Budgets stay as they are today.');
  await shot(page, '20-rules-question');
  await page.locator('.ask-dialog').getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Approval rules restored.')).toBeVisible();
  expect((await saved(page, 'workflow')).rules.map((r) => r.name)).toEqual(['Small']);
  expect((await saved(page, 'workflow')).budgets).toEqual(before);
  expect(problems).toEqual([]);
});
