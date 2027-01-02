/**
 * "Hand over their work" (150): everything somebody holds in one window, by group or one line, saved in one go with an Undo;
 * the leaver's own part in My account; and what the page says when nothing is left.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

const ADMIN = { name: 'Ada Admin', email: 'ho-ada@ufl.edu', password: 'fake-only-ho-pass-1' };

/** Two made-up people beside the one signed in: Lee, who leaves with four items and a sponsor, and Mo. */
async function team(page) {
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000a1', 'ho-lee@ufl.edu', 'x', '{"full_name":"Lee Leaver"}'), ('00000000-0000-0000-0000-0000000000a2', 'ho-mo@ufl.edu', 'x', '{"full_name":"Mo Member"}')`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email like 'ho-%' on conflict do nothing`);
  await open(page, '/projects/#/projects/all', '#app h1');
  await page.evaluate(async () => {
    const { pm } = await import('/orders/js/projects/api.js');
    const made = await pm.saveProject(null, { name: 'Practice space', key: 'PRAC' });
    const [type] = await window.fakeSql('select id from pm_types where project_id = $1 and not coalesce(is_milestone, false) limit 1', [made.id]);
    for (const title of ['Weld the frame', 'Drill the mounts', 'Weigh the arms', 'Fit the jack points']) await pm.createItem(crypto.randomUUID(), { project_id: made.id, type_id: type.id, title });
  });
  await sql(page, `update pm_items set owner_id = '00000000-0000-0000-0000-0000000000a1'`);
  await sql(page, `insert into sponsor_cards (name, stage, season, owner_id) values ('Lakeside Metals', 'contacted', current_season(), '00000000-0000-0000-0000-0000000000a1')`);
}
const held = async (page, who) => (await sql(page, `select (select count(*) from pm_items where owner_id = $1)::int + (select count(*) from sponsor_cards where owner_id = $1)::int as n`, [`00000000-0000-0000-0000-0000000000${who}`]))[0].n;
const pick = async (page, where, name) => {
  await page.locator(`dialog ${where}`).click();
  await page.keyboard.type(name.split(' ')[0]);
  await page.locator('.pm-pick-opt', { hasText: name }).first().click();
};

for (const [size, width] of [['a computer', 1280], ['a phone', 375]]) test(`by group, one line on its own, one save and Undo, on ${size}`, async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width, height: 800 });
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, ADMIN, ['admin']);
  await team(page);
  await open(page, '/people/#/people/00000000-0000-0000-0000-0000000000a1', '.os-phead-actions summary');
  await page.click('.os-phead-actions summary');
  await page.click('.os-phead-actions [data-hand-over]');
  const box = page.locator('dialog.pm-dialog');
  await expect(box).toContainText('Lee still holds 5 things');
  const items = box.locator('.lv-g', { hasText: 'Workbench items' });
  const index = await items.locator('[data-group]').getAttribute('data-group');
  await pick(page, `[data-group="${index}"]`, 'Mo Member');
  await items.getByRole('button', { name: 'Someone else for Weigh the arms' }).click();
  await page.keyboard.type('Ada');
  await page.locator('.pm-pick-opt', { hasText: 'Ada Admin' }).first().click();
  await expect(box.locator('.lv-sum')).toContainText('3 to Mo Member');
  await expect(box.locator('.lv-sum')).toContainText('1 to Ada Admin');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await box.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1);
  await box.locator('[data-submit]').click();
  const toast = page.locator('.os-toast');
  await expect(toast).toContainText(/handed over/);
  expect((await toast.boundingBox()).height).toBeLessThan(100);
  expect(await held(page, 'a2')).toBe(3);
  await page.locator('.os-toast-undo').click();
  await expect(page.locator('.os-toast').last()).toContainText('put back.');
  expect(await held(page, 'a1')).toBe(5);
  expect(await held(page, 'a2')).toBe(0);
  expect(problems).toEqual([]);
});

test('from Edit in People: the window, its Undo, and a leaver with nothing left', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, ADMIN, ['admin']);
  await team(page);
  const edit = async (name) => {
    await open(page, '/people/#/people', '#app [data-edit]');
    await page.locator('[data-user]', { hasText: name }).first().locator('[data-edit]').first().click();
    await page.locator('.ppl-panel [data-hand-over]').waitFor();
  };
  await edit('Lee Leaver');
  await page.locator('.ppl-panel [data-hand-over]').click();
  await pick(page, '[data-group="0"]', 'Mo Member');
  await page.locator('dialog.pm-dialog [data-submit]').click();
  await expect(page.locator('.os-toast')).toContainText('handed over');
  await expect(page.locator('.ppl-panel')).toHaveCount(0);
  await page.locator('.os-toast-undo').click();
  await expect(page.locator('.os-toast').last()).toContainText('put back.');
  expect(await held(page, 'a1')).toBe(5);
  await edit('Mo Member');
  await page.locator('.ppl-panel [data-deactivate]').click();
  await page.locator('.ask-dialog button[type="submit"]').click();
  await expect(page.getByText('Mo Member is now a former member. Nothing left to hand over.')).toBeVisible();
  await expect(page.locator('dialog.pm-dialog')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the leaver in My account, and a window that says there is nothing', async ({ page }) => {
  test.setTimeout(120000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, ADMIN, ['admin']);
  await team(page);
  await sql(page, `update pm_items set owner_id = (select id from profiles where email = 'ho-ada@ufl.edu')`);
  await open(page, '/account/', '#roles-card [data-hand-over]');
  await expect(page.locator('#roles-card')).toContainText('Workbench items');
  await page.click('#roles-card [data-hand-over]');
  await expect(page.locator('dialog.pm-dialog h2').first()).toContainText('Hand over what you hold');
  await page.locator('dialog.pm-dialog [data-cancel]').click();
  await open(page, '/people/#/people/00000000-0000-0000-0000-0000000000a2', '.os-phead-actions summary');
  await page.click('.os-phead-actions summary');
  await page.click('.os-phead-actions [data-hand-over]');
  await expect(page.locator('dialog.pm-dialog')).toContainText('Nothing left to hand over.');
  expect(problems).toEqual([]);
});
