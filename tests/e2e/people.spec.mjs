/**
 * People (find-04, show-02, show-09) on the fake backend: one list, and what each kind of person gets on it:
 * Admin, Chief Engineer, Subsystem Lead, Member and Guest. What the database refuses is in tests/personSave.test.mjs.
 */
import { test, expect } from '@playwright/test';
import { answer, watch, open, signUp, sql } from './helpers.mjs';

const PASS = ['people', 'fake', 'mode', 'only', '6148'].join('-');

test('People: one list, what each kind of person can do on it, and Edit saves everything together', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  const me = 'vera-viewer@ufl.edu';
  await signUp(page, { name: 'Vera Viewer', email: me, password: PASS }, ['member', 'admin']);
  await sql(page, `with d as (insert into org_divisions (name, sort) values ('Mechanical', 1), ('Electrical', 2) returning id, name)
    insert into org_subsystems (division_id, name, sort) select d.id, s.n, s.o from d join (values ('Mechanical', 'Chassis', 1), ('Mechanical', 'Aero', 2), ('Electrical', 'BMS', 1)) s(d, n, o) on s.d = d.name`);
  const add = async (name, role, subs = [], leads = null) => {
    const email = `${name.toLowerCase().replace(/\W+/g, '-')}@ufl.edu`;
    await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), $1, 'x', $2)`, [email, { full_name: name }]);
    await sql(page, `delete from profile_roles where user_id = (select id from profiles where email = $1)`, [email]);
    for (const r of role === 'guest' ? ['guest'] : ['member', role].filter((x, i, l) => l.indexOf(x) === i)) await sql(page, `insert into profile_roles (user_id, role) select id, case when $2 = 'lead' then eval_seed_key('subsystem_lead') else $2 end from profiles where email = $1`, [email, r]);
    for (const [i, s] of subs.entries()) await sql(page, `insert into person_org (user_id, division_id, subsystem_id, main, leads) select p.id, s.division_id, s.id, $3, $4 from profiles p, org_subsystems s where p.email = $1 and s.name = $2`, [email, s, i === 0, s === leads]);
  };
  await add('Ann Early', 'member', ['Chassis']);
  await add('Lou Lead', 'lead', ['Chassis', 'Aero'], 'Chassis');
  await add('Cam Chief', 'ce', ['Aero']);
  await add('Bo Battery', 'member', ['BMS']);
  await add('Nell Nowhere', 'member');
  await add('Gil Guest', 'guest');
  /** Vera with these roles, on a page loaded again. */
  const viewAs = async (...roles) => {
    await sql(page, `delete from profile_roles where user_id = (select id from profiles where email = $1)`, [me]);
    for (const r of roles) await sql(page, `insert into profile_roles (user_id, role) select id, case when $2 = 'lead' then eval_seed_key('subsystem_lead') else $2 end from profiles where email = $1`, [me, r]);
    await page.goto('about:blank');
    await page.goto('/people/#/people');
  };
  const row = (name) => page.locator('[data-user]', { hasText: name });
  const panel = page.locator('.ppl-panel');

  // a Member: the list, who leads, nothing to change; and no guests, no former members
  await viewAs('member');
  await expect(row('Lou Lead')).toBeVisible();
  await expect(page.locator('.ppl-top').first()).toContainText(/Mechanical\s+3 people\s+Chief Engineer\s+CC\s+Cam Chief/);
  const chassis = page.locator('.os-people-sub', { hasText: 'Chassis' }).locator('+ ul [data-user]');
  await expect(chassis.first()).toContainText('Lou Lead');   // the lead first, though A comes before L
  await expect(chassis.first()).toContainText(/Lead, also Aero/);
  await expect(chassis).toHaveCount(1);   // everyone else is in a list of their own
  const block = page.locator('.ppl-block', { hasText: 'Mechanical' });
  await expect(block.locator('.ppl-rest .ppl-one')).toHaveText([/Ann Early/, /Cam Chief\s+Chief Engineer/]);
  await expect(block).toHaveAttribute('data-division', /^[0-9a-f-]{36}$/);   // its color is the division's own, from the kit
  await expect(row('Lou Lead')).toHaveCount(1);
  await expect(row('Ann Early')).not.toContainText('Member');
  for (const s of ['[data-edit]', '.ppl-need', '#people-filter', '.page-header .head-more']) await expect(page.locator(s)).toHaveCount(0);
  await expect(row('Gil Guest')).toHaveCount(0);
  await page.locator('.view-menu > summary').click();
  await page.selectOption('[data-f="subsystem"]', { label: 'Aero' });
  await expect(page.locator('[data-user]')).toHaveCount(2);
  await expect(page).toHaveURL(/subsystem=/);
  await page.reload();
  await expect(page.locator('[data-user]')).toHaveCount(2);
  await page.click('[data-clear]');
  await page.locator('.view-menu > summary').click();
  await page.selectOption('[data-order]', 'az');
  await expect(page.locator('[data-user]').first()).toContainText('Ann Early');
  await page.goto('about:blank');
  await page.goto('/people/#/people?show=waiting');   // an address meant for someone else shows nothing more
  await expect(row('Ann Early')).toBeVisible();
  await expect(row('Gil Guest')).toHaveCount(0);

  // a Subsystem Lead: the same
  await viewAs('member', 'lead');
  await expect(row('Lou Lead')).toBeVisible();
  await expect(page.locator('[data-edit], .ppl-need')).toHaveCount(0);

  // a Guest never gets the list
  await viewAs('guest');
  await expect(page.locator('#app')).toContainText('Almost in');
  await expect(page.locator('[data-user]')).toHaveCount(0);

  // a Chief Engineer: Edit and who's waiting; roles they can't give are greyed out, an Admin's can't be changed
  await add('Ada Admin', 'admin', ['BMS']);
  await viewAs('member', 'ce');
  await expect(page.locator('.ppl-need[data-show="waiting"]')).toHaveText('Waiting to join 1');
  await row('Ada Admin').locator('[data-edit]').click();
  await expect(panel.locator('[data-roles]')).toBeDisabled();
  await expect(panel).toContainText("Only an Admin can change an Admin's roles");
  await expect(panel.locator('[data-deactivate]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(row('Ada Admin').locator('[data-edit]')).toBeFocused();
  await row('Ann Early').locator('[data-edit]').click();
  await panel.locator('[data-roles]').click();
  await expect(page.locator('.pm-pick-opt', { hasText: 'Admin' }).first()).toHaveAttribute('aria-disabled', 'true');
  await page.locator('[data-pick-cancel]').click();
  await page.keyboard.press('Escape');

  // an Admin: add a subsystem and make them its lead, with the role, in one save
  await viewAs('member', 'admin');
  await row('Bo Battery').locator('[data-edit]').click();
  await panel.locator('[data-add]').click();
  await page.locator('.pm-pick-q').fill('Aero');
  await page.keyboard.press('Enter');
  await panel.getByRole('checkbox', { name: /Leads Aero/ }).check();
  await expect(panel.locator('[data-role-part]')).toContainText('Subsystem Lead');
  await page.keyboard.press('Escape');   // asks first
  await answer(page, false);
  await panel.locator('[data-save]').click();
  await expect(page.locator('.os-toast')).toContainText('Leads Aero.');
  await expect(row('Bo Battery')).toContainText('also leads Aero');
  // the role changes and the removed people are behind the menu
  await page.locator('.page-header .head-more > summary').click();
  await page.click('.head-more-pop [data-show="changes"]');
  await expect(page.locator('#role-changes')).toContainText('Bo Battery');
  await expect(page.locator('#role-changes')).toContainText('Added Subsystem Lead');
  expect(problems).toEqual([]);
});

test('A person\'s page: the address with a copy button; Admins can deactivate them there, with the same question as in Edit', async ({ page, context }) => {
  const problems = await watch(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signUp(page, { name: 'Vera Viewer', email: 'vera-page@ufl.edu', password: PASS }, ['member', 'admin']);
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), 'bo-page@ufl.edu', 'x', '{"full_name": "Bo Battery"}')`);
  await sql(page, `delete from profile_roles where user_id = (select id from profiles where email = 'bo-page@ufl.edu')`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email = 'bo-page@ufl.edu'`);
  const idOf = async (email) => (await sql(page, `select id from profiles where email = '${email}'`))[0].id;
  const bo = await idOf('bo-page@ufl.edu'), me = await idOf('vera-page@ufl.edu');
  const more = page.locator('.os-phead .head-more');

  // your own page: neither
  await open(page, `/people/#/people/${me}`, '.os-phead h1');
  await expect(page.locator('.os-phead-mail')).toHaveCount(0);
  await expect(more).toHaveCount(0);

  // a Member reads the address of whoever they can already write to, and gets no menu
  await sql(page, `delete from profile_roles where role = 'admin'`);
  await page.goto('about:blank');
  await open(page, `/people/#/people/${bo}`, '.os-phead h1');
  await expect(page.locator('.os-phead-mail')).toHaveText('bo-page@ufl.edu');
  await expect(page.getByRole('link', { name: 'Email', exact: true })).toHaveAttribute('href', 'mailto:bo-page@ufl.edu');
  await page.getByRole('button', { name: 'Copy email address' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('bo-page@ufl.edu');
  await expect(more).toHaveCount(0);

  await sql(page, `insert into profile_roles (user_id, role) values ('${me}', 'admin')`);
  await page.goto('about:blank');
  await open(page, `/people/#/people/${bo}`, '.os-phead h1');
  await more.locator('summary').click();
  await more.getByRole('button', { name: 'Deactivate…' }).click();
  const question = page.locator('dialog[open]');
  await expect(question).toContainText('Deactivate Bo Battery?');
  await expect(question).toContainText('lose access to every one.solar app');
  await question.getByRole('button', { name: 'Cancel' }).click();
  expect((await sql(page, `select string_agg(role, ',') r from profile_roles where user_id = '${bo}'`))[0].r).toBe('member');
  await more.locator('summary').click();
  await more.getByRole('button', { name: 'Deactivate…' }).click();
  await question.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await expect(page.locator('.os-toast')).toContainText('Bo Battery is now a former member.');
  await expect(more.getByRole('button', { name: 'Deactivate…', includeHidden: true })).toHaveCount(0);
  expect((await sql(page, `select string_agg(role, ',') r from profile_roles where user_id = '${bo}'`))[0].r).toBe('alumni');

  // where the role was: that they left; an alum is an alum, for who manages people and for a Member who finds them in the alumni directory
  const tags = page.locator('.os-phead .os-tag');
  await expect(tags).toHaveText(['Former member']);
  await expect(page.locator('.os-phead')).not.toContainText('On the team since');
  const again = async () => { await page.goto('about:blank'); await open(page, `/people/#/people/${bo}`, '.os-phead h1'); };
  await sql(page, `insert into sgaa_alumni (user_id, status, listed) values ('${bo}', 'alum', false) on conflict (user_id) do update set status = 'alum', listed = false`);
  await again();
  await expect(tags).toHaveText(['Alum']);
  await sql(page, `delete from profile_roles where user_id = '${me}' and role = 'admin'`);
  await again();
  await expect(tags).toHaveText(['Former member']);   // not listed: a Member isn't told that they graduated
  await sql(page, `update sgaa_alumni set listed = true where user_id = '${bo}'`);
  await again();
  await expect(tags).toHaveText(['Alum']);
  // never accepted: nothing of the kind
  await sql(page, `delete from sgaa_alumni where user_id = '${bo}'`);
  await sql(page, `delete from profile_roles where user_id = '${bo}'`);
  await sql(page, `insert into profile_roles (user_id, role) values ('${bo}', 'guest') on conflict do nothing`);
  await again();
  await expect(tags).toHaveCount(0);
  expect(problems).toEqual([]);
});
