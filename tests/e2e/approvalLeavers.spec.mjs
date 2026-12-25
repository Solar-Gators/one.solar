/**
 * Someone who left the team never blocks an approval (116), in the pages: a waiting "all of them" request can be finished,
 * the rule says who left, and an Admin reads what their approval does.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

const PASS = ['al', 'fake', 'mode', 'only', '5173'].join('-');

test('a request that waited for someone who left can be finished; the rule page and the Admin\'s note say what is true', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada-leavers@ufl.edu', password: PASS }, ['admin']);
  await page.waitForFunction(() => typeof window.fakeSql === 'function');
  await page.evaluate(async () => {
    const q = window.fakeSql;
    const [me] = await q(`select id from profiles where email = 'ada-leavers@ufl.edu'`);
    const ids = {};
    for (const [k, name, role] of [['gone', 'Gail Gone', 'alumni'], ['here', 'Hal Here', 'ce']]) {
      ids[k] = crypto.randomUUID();
      await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, 'fake', $3)`, [ids[k], `${k}-leavers@ufl.edu`, { full_name: name }]);
      await q(`delete from profile_roles where user_id = $1`, [ids[k]]);
      await q(`insert into profile_roles (user_id, role) values ($1, $2)`, [ids[k], role]);
    }
    const plan = (people) => ({ type: 'people', rule: 'Big orders', people, needAll: true, submitted_at: '2026-01-01T00:00:00Z' });
    const [{ s }] = await q(`select value ->> 'season' as s from app_settings where key = 'general'`);
    for (const [num, title, people] of [['SG99-901', 'Half approved', [me.id, ids.gone]], ['SG99-902', 'Waits for Hal', [ids.here, ids.gone]]])
      await q(`insert into requests (request_number, title, status, season, requester, created_by, approval_plan) values ($1, $2, 'Submitted', $3, 'Hal', $4, $5)`, [num, title, s, ids.here, plan(people)]);
    await q(`insert into approvals (request_id, approver_id, approver, decision, comment) select id, $1, 'Ada Admin', 'approve', '' from requests where request_number = 'SG99-901'`, [me.id]);
    await q(`insert into app_settings (key, value) values ('workflow', $1) on conflict (key) do update set value = excluded.value`,
      [{ rules: [{ name: 'Big orders', when: {}, then: plan([ids.here, ids.gone]) }, { name: 'Battery', when: {}, then: { type: 'people', people: [ids.gone] } }] }]);
  });

  await page.reload();
  await open(page, '/orders/#/requests/SG99-902', '#review-form');
  await expect(page.locator('[data-left]')).toContainText('Gail Gone is no longer on the team');
  await expect(page.locator('[data-step-in]')).toContainText('it still waits for Hal Here');

  await open(page, '/orders/#/approvals', '#queue');
  await expect(page.locator('#queue')).toContainText('Half approved');
  await expect(page.locator('#queue-others')).toContainText('Waits for Hal');
  await expect(page.locator('#count-queue')).toHaveText('1');

  await open(page, '/orders/#/requests/SG99-901', '#review-form');
  await expect(page.locator('.action-card').first()).toContainText('approve again to finish it');
  await page.locator('[data-decision="approve"]').click();
  await expect(page.locator('.os-toast')).toContainText('SG99-901 approved');

  await open(page, '/orders/#/settings/workflow', '#rules li');
  const rules = page.locator('#rules li [data-left]');
  await expect(rules.nth(0)).toContainText('goes on without this person');
  await expect(rules.nth(1)).toContainText('any Chief Engineer or Admin can approve');
  await page.locator('#rules li').first().locator('[data-act="edit"]').click();
  await expect(page.locator('.role-chip', { hasText: 'Gail Gone' })).toContainText('no longer on the team');
  await expect(page.locator('#rules')).toContainText('an Admin\'s approval doesn\'t replace theirs');

  // my own request, and nobody the rule names is left: the page says who can
  await page.evaluate(async () => {
    const [{ id }] = await window.fakeSql(`select id from profiles where email = 'ada-leavers@ufl.edu'`);
    const [{ id: gone }] = await window.fakeSql(`select id from profiles where full_name = 'Gail Gone'`);
    await window.fakeSql(`insert into requests (request_number, title, status, season, requester, created_by, approval_plan) select 'SG99-903', 'My own', 'Submitted', value ->> 'season', 'Ada', $1, $2 from app_settings where key = 'general'`,
      [id, { type: 'people', rule: 'Battery', people: [gone], submitted_at: '2026-01-01T00:00:00Z' }]);
  });
  await open(page, '/orders/#/requests/SG99-903', '#review-form');
  await expect(page.locator('[data-can]')).toContainText('Ada Admin or Hal Here can approve');

  // a Chief Engineer can't take somebody a rule names off the team, and reads why
  const roleTo = (role) => page.evaluate(async (role) => {
    const [{ id }] = await window.fakeSql(`select id from profiles where email = 'ada-leavers@ufl.edu'`);
    await window.fakeSql(`delete from profile_roles where user_id = $1`, [id]);
    await window.fakeSql(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, role]);
  }, role);
  await page.evaluate(async () => {
    const [{ id }] = await window.fakeSql(`select id from profiles where full_name = 'Hal Here'`);
    await window.fakeSql(`delete from profile_roles where user_id = $1`, [id]);
    await window.fakeSql(`insert into profile_roles (user_id, role) values ($1, 'member')`, [id]);
  });
  await roleTo('ce');
  await page.reload();
  await open(page, '/admin/#/admin/users', '[data-edit-roles]');
  await page.locator('summary[aria-label="More for Hal Here"]').click();
  await expect(page.locator('[data-needed]:visible')).toContainText('Only an Admin can do this: Hal Here approves orders under the rule "Big orders"');
  await expect(page.getByRole('button', { name: 'Deactivate…' }).filter({ visible: true })).toBeDisabled();
  await roleTo('admin');

  // new pages, database not updated yet: the Queue still counts what waits (2 submitted), rather than saying 0
  await page.evaluate(() => window.fakeSql('drop function public.requests_waiting() cascade'));
  await page.reload();
  await open(page, '/orders/#/approvals', '#queue');
  await expect(page.locator('[data-tab-count="approvals"]')).toHaveText('2');
  expect(problems.filter((p) => !/requests_waiting/.test(p))).toEqual([]);
});

test('new season: someone else said a named approver is leaving; it waits, by name, until an Admin confirms it', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada-leavers2@ufl.edu', password: PASS }, ['admin']);
  await page.waitForFunction(() => typeof window.fakeSql === 'function');
  await page.evaluate(async () => {
    const hal = crypto.randomUUID();
    await window.fakeSql(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, 'hal-leavers2@ufl.edu', 'fake', '{"full_name":"Hal Here"}')`, [hal]);
    await window.fakeSql(`insert into profile_roles (user_id, role) values ($1, 'member') on conflict do nothing`, [hal]);
    await window.fakeSql(`insert into season_answers (season, user_id, answer, by_name) select season_planned(), $1, 'leaving', 'Gail Gone'`, [hal]);
    await window.fakeSql(`insert into app_settings (key, value) values ('workflow', $1) on conflict (key) do update set value = excluded.value`,
      [{ rules: [{ name: 'Big orders', when: {}, then: { type: 'people', people: [hal] } }] }]);
  });
  await open(page, '/admin/#/admin/new-season/5', '#ns-leave');
  await expect(page.locator('#ns-leave')).toContainText('Won\'t happen yet: Hal Here approves orders under the rule "Big orders"');
  await expect(page.locator('#ns-step')).toContainText('0 leave (1 more waits)');
  const asks = [];
  page.on('dialog', (d) => { asks.push(d.message()); d.dismiss(); });
  await page.click('#start-season');
  await expect.poll(() => asks.length).toBe(1);
  expect(asks[0]).not.toContain('Hal Here');   // nobody is said to leave who won't
  await page.click('.ns-steps a[href$="/1"]');
  await expect(page.locator('[data-waits]')).toContainText('Hal Here approves orders');
  await page.click('[data-confirm]');
  await expect(page.locator('[data-waits]')).toHaveCount(0);
  await page.click('.ns-steps a[href$="/5"]');
  await expect(page.locator('#ns-leave')).toContainText('Ada Admin filled this in');
  await expect(page.locator('#ns-leave')).not.toContainText('Won\'t happen yet');
  expect(problems).toEqual([]);
});
