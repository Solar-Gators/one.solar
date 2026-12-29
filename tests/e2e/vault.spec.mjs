/**
 * PLM Vault (129), clicked through on the fake backend: it starts empty; a lead makes a project, folders and a file; a
 * member sees them, can't change them, and keeps a view of their own. No console errors.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, answer, sql, undoStays } from './helpers.mjs';

const TEST_PASS = ['pv', 'fake', 'mode', 'only', '7712'].join('-');
const LEAD = { name: 'Vera Lead', email: 'pv-lead@ufl.edu', password: TEST_PASS };
const MEM = { name: 'Milo Member', email: 'pv-mem@ufl.edu', password: TEST_PASS };
const shot = async (page, name) => { if (process.env.VAULT_SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.VAULT_SHOTS}/${name}.png` }); } };
async function signIn(page, who) {
  await signOut(page);
  await page.fill('#l-email', who.email);
  await page.fill('#l-pass', who.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
}
const menu = async (page, row, item) => {
  await page.locator('[data-row]', { hasText: row }).locator('.head-more > summary').click();
  await page.locator('details[open] .head-more-pop').getByText(item, { exact: true }).click();
};

test('a lead sets up the Vault and a member uses it', async ({ page }) => {
  test.setTimeout(300000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, MEM);
  await signOut(page);
  await signUp(page, LEAD);
  await sql(page, `delete from profile_roles where user_id in (select id from profiles where email in ($1, $2))`, [LEAD.email, MEM.email]);
  await sql(page, `insert into profile_roles (user_id, role) select id, case when email = $1 then 'subsystem_lead' else 'member' end from profiles where email in ($1, $2)`, [LEAD.email, MEM.email]);
  await sql(page, `insert into org_divisions (id, name, sort) values ('00000000-0000-4000-8000-0000000000d1', 'PV Mechanical', -5)`);
  await sql(page, `insert into org_subsystems (id, division_id, name, sort) values ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000d1', 'PV Battery', 1), ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000d1', 'PV Cockpit', 2)`);
  await sql(page, `insert into person_org (user_id, division_id, subsystem_id, leads) select id, '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', true from profiles where email = $1`, [LEAD.email]);

  // for now only Admins get in (vaultx_in, 129); the rest is how it works once it's open to the team
  await page.goto('/vault/#/vault');
  await expect(page.locator('body')).toContainText('PLM Vault is only open to Admins for now.');
  await sql(page, `create or replace function public.vaultx_in() returns boolean language sql stable security definer set search_path = public, pg_temp as $$ select is_member() $$`);
  await page.reload();   // the same address again wouldn't

  // empty, and only their own subsystem can be set up
  await open(page, '/vault/#/vault', '.vault');
  await shot(page, '1-start');
  await page.locator('.vault-main').getByRole('link', { name: 'PV Mechanical' }).click();
  await expect(page).toHaveURL(/#\/vault\/d\/pv-mechanical$/);
  await page.locator('.vault-main').getByRole('link', { name: 'PV Cockpit' }).click();
  await expect(page.locator('.vault-main')).toContainText('No projects in PV Cockpit yet');
  await expect(page.getByRole('button', { name: 'New project' })).toHaveCount(0);
  await page.locator('.vault-side').getByRole('link', { name: 'PV Battery' }).click();
  await expect(page.locator('.vault-main')).toContainText('No projects in PV Battery yet');
  await shot(page, '2-empty-subsystem');

  // a project, with folders picked from the suggestions and one typed
  await page.locator('.vault-main').getByRole('button', { name: 'New project' }).click();
  await page.fill('#v-name', 'Pack V2');
  for (const idea of ['MCAD (mechanical CAD)', 'MBOM (mechanical parts list)', 'PDR', 'CDR']) await page.locator(`[data-idea="${idea}"]`).click();
  await page.locator('#v-folders').press('End');
  await page.locator('#v-folders').evaluate((t) => { t.value += '\nWelding notes'; t.dispatchEvent(new Event('input', { bubbles: true })); });
  await shot(page, '3-new-project');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('.vault-phases .is-now')).toHaveText('PDR');
  await expect(page.locator('[data-row]')).toHaveCount(3);
  await shot(page, '4-project');

  // a file: the name comes from the path; a bad link is explained in the form
  await page.locator('.vault-main').getByRole('link', { name: 'MCAD (mechanical CAD)' }).click();
  await expect(page.locator('.vault-main')).toContainText('Nothing here yet');
  await page.locator('.vault-main').getByRole('button', { name: 'Add a file' }).click();
  await page.fill('#v-link', 'http://example.com/x');
  await page.fill('#v-path', 'C:\\SolarGators\\Pack\\Top cover.SLDPRT');
  await expect(page.locator('#v-name')).toHaveValue('Top cover.SLDPRT');
  await page.selectOption('#v-state', 'In review');
  await page.fill('#v-rev', 'B');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.locator('[data-pick-errors]')).toContainText('https://');
  await page.fill('#v-link', '');
  await shot(page, '5-add-file');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.locator('[data-row]')).toContainText('In review');

  // rename, then remove and undo
  await menu(page, 'Top cover', 'Edit');
  await page.fill('#v-name', 'Lid.SLDPRT');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('[data-row]')).toContainText('Lid.SLDPRT');
  const said = page.waitForTimeout(0).then(() => answer(page));
  await menu(page, 'Lid', 'Remove');
  expect(await said).toContain('stay in Teams');
  await expect(page.locator('.vault-main')).toContainText('Nothing here yet');
  await page.locator('.os-toast-undo').click();
  await expect(page.locator('[data-row]')).toContainText('Lid.SLDPRT');
  const link = page.url();
  await expect(page.locator('[data-key="model"]')).toBeDisabled();   // no 3D model added yet

  // a member looks, with the keyboard, and keeps their own view
  await page.evaluate(() => localStorage.setItem('onesolar:apps', JSON.stringify({ apps: [{ id: 'vault', name: 'PLM Vault', href: 'vault/' }] })));
  await signIn(page, MEM);
  expect(await page.evaluate(() => localStorage.getItem('onesolar:apps')), 'the next person starts without the last one\'s apps').toBeNull();
  await open(page, link.replace(/^https?:\/\/[^/]+/, ''), '.vault [data-row]');
  await expect(page.getByText('Add', { exact: true })).toHaveCount(0);
  await page.locator('[data-pick]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.vault-info')).toContainText('Top cover.SLDPRT');
  await expect(page.locator('[data-pick]')).toBeFocused();
  await expect(page.locator('.vault-info').getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await shot(page, '6-member-file');
  await page.getByRole('button', { name: 'My view' }).click();
  await page.selectOption('[data-view="as"]', 'icons');
  await shot(page, '7-my-view');
  await expect.poll(async () => JSON.stringify(await sql(page, `select prefs from vault_prefs p join profiles o on o.id = p.user_id where o.email = $1`, [MEM.email]))).toContain('icons');   // saved a moment later
  await page.reload();
  await expect(page.locator('.vault-tiles.is-icons')).toBeVisible();

  // search says where things are and leads back to the folder
  await page.locator('[data-find]').pressSequentially('lid');
  await expect(page.locator('[data-find]')).toBeFocused();
  await expect(page.locator('[data-row] small')).toContainText('PV Battery › Pack V2 › MCAD (mechanical CAD)');
  await page.locator('[data-pick]').click();
  await expect(page.locator('.vault-info').getByRole('link', { name: 'Show in folder' })).toBeVisible();
  await open(page, '/vault/#/vault/f/00000000-0000-4000-8000-00000000dead', '.vault-empty');
  await expect(page.locator('.vault-empty')).toContainText('moved or removed');

  // a phone: nothing runs off the side, the folder list opens and closes
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, link.replace(/^https?:\/\/[^/]+/, ''), '.vault [data-row]');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.locator('[data-pick]').click();
  await shot(page, '8-phone-file');
  await page.locator('[data-key="close"]').click();
  await page.locator('[data-key="side"]').click();
  await expect(page.locator('.vault-side')).toBeVisible();
  await shot(page, '9-phone-folders');
  await page.locator('.vault-shade').click({ position: { x: 370, y: 300 } });
  await expect(page.locator('.vault-side')).toHaveCount(0);
  expect(problems).toEqual([]);
});
