/** Asking for access to a Space (156): where it's offered, the answer in the Inbox and in Settings, and what changes after a yes. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const at = (name) => ({ name, email: `${name.split(' ')[0].toLowerCase()}-access@ufl.edu`, password: 'fake-only-access-1' });
const ADA = at('Ada Admin');
const LEO = at('Leo Lead');
const MIA = at('Mia Member');
const signIn = async (page, who) => {
  await page.fill('#l-email', who.email);
  await page.fill('#l-pass', who.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  await page.waitForFunction(() => location.pathname.startsWith('/orders/') && typeof window.fakeSql === 'function');
};
const toast = (page) => page.locator('.os-toast');
const dialog = (page) => page.locator('dialog[open]');

test('someone asks from an item, the lead allows it in the Inbox, and the next one in Settings', async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await browser.newPage();
  const problems = await watch(page);
  await signUp(page, ADA, ['member', 'admin']);
  await signOut(page);
  await signUp(page, LEO, ['member']);
  await signOut(page);
  await signUp(page, MIA, ['member']);
  await sql(page, `insert into org_divisions (name) values ('Access')`);
  await sql(page, `insert into org_subsystems (division_id, name) select id, 'Harness' from org_divisions where name = 'Access'`);
  const [{ id, key }] = await sql(page, `select p.id, p.key from pm_projects p join org_subsystems o on o.id = p.subsystem_id where o.name = 'Harness'`);
  await sql(page, `update pm_projects set lead_id = (select id from profiles where email = $1) where id = $2`, [LEO.email, id]);
  await sql(page, `insert into pm_items (project_id, type_id, status_id, category, seq, key, title)
    select $1, t.id, s.id, s.category, 901, $2 || '-901', 'Crimp the pins' from (select id, workflow_id from pm_types where project_id = $1 and level = 1 order by sort limit 1) t
    join lateral (select id, category from pm_statuses where workflow_id = t.workflow_id order by sort limit 1) s on true`, [id, key]);

  // Mia only looks: a value on the item is the way to ask
  await open(page, `/projects/#/projects/item/${key}-901`, '.pm-readonly');
  await page.locator('.is-ask').first().click();
  await expect(dialog(page)).toContainText('a yes from Leo Lead');
  await dialog(page).locator('[name=note]').fill('I am making the harness');
  await dialog(page).locator('[data-submit]').click();
  await expect(toast(page)).toContainText('when Leo Lead answers');
  await page.goto(`/projects/#/projects/p/${key}/board`);   // and it says so when asked again
  await page.getByRole('button', { name: 'Ask to work here' }).click();
  await expect(dialog(page)).toContainText('You already asked');
  await expect(dialog(page).locator('[data-submit]')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  // the settings are for whoever runs it
  await page.goto(`/projects/#/projects/p/${key}/settings`);
  await expect(page.getByRole('button', { name: 'Ask to help run it' })).toBeVisible();
  // a Space that doesn't exist, or that she can't see: the same words
  await page.goto('/projects/#/projects/p/NOPE');
  await page.getByRole('button', { name: 'Ask for access' }).click();
  await expect(dialog(page)).toContainText('If this Space exists');
  await dialog(page).locator('[data-submit]').click();
  await expect(toast(page)).toContainText('If the Space exists');
  await signOut(page);

  await signIn(page, LEO);
  await open(page, '/inbox/', '.os-inbox');
  await page.locator('.os-inbox').getByText('Mia Member asks to work in').first().click();
  await expect(page.locator('.os-inbox')).toContainText('I am making the harness');
  await page.locator('[data-answer=yes]').click();
  await expect(toast(page)).toContainText('They have access now');
  await signOut(page);

  await signIn(page, MIA);
  await open(page, `/projects/#/projects/item/${key}-901`, '.pm-title-edit');
  await expect(page.locator('.pm-readonly, .is-ask')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask to work here' })).toHaveCount(0);
  await page.goto(`/projects/#/projects/p/${key}/settings`);
  await page.getByRole('button', { name: 'Ask to help run it' }).click();
  await dialog(page).locator('[data-submit]').click();
  await expect(toast(page)).toContainText('Asked');
  await signOut(page);

  await signIn(page, LEO);
  await open(page, `/projects/#/projects/p/${key}/settings/access`, '.pm-asking');   // the old address too
  await expect(page.locator('.pm-asking')).toContainText('Mia Member asks to help run this Space');
  await expect(page.locator('tr', { hasText: 'Leo Lead' })).toContainText('Space lead');
  await page.screenshot({ path: 'test-results/space-people.png', fullPage: true });
  await page.locator('.pm-asking [data-answer=yes]').click();
  await expect(page.locator('tr', { hasText: 'Mia Member' }).locator('select option:checked')).toHaveText('Runs it');
  await expect(page.locator('.pm-asking')).toHaveCount(0);
  await expect(page.locator('.pm-set-nav')).not.toContainText('Archive');
  // the whole team may work here
  await page.locator('[name=who][value=more]').check();
  await page.locator('[data-part] [type=submit]').click();
  await expect(toast(page)).toContainText('Saved');
  expect((await sql(page, `select r.key from pm_projects p join pm_roles r on r.id = p.team_role_id where p.id = $1`, [id]))[0].key).toBe('contributor');
  expect(problems).toEqual([]);
  await page.close();
});
