/** 134: email held at a person's daily limit (what the planner and the Admin see), and deleting an account keeps the name. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

test('held invitations: the planner is told, an Admin sends them once; a deleted person\'s name stays', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, { name: 'Nadia Planner', email: 'nadia@ufl.edu', password: 'correct horse battery' }, ['member']);
  await sql(page, `insert into role_permissions (role, permission) values ('member', 'events.create') on conflict do nothing`);
  await sql(page, `update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) select gen_random_uuid(), 'member' || g || '@ufl.edu', 'x', jsonb_build_object('full_name', 'Member ' || g) from generate_series(1, 3) g`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email like 'member%'`);
  await sql(page, `select set_config('request.jwt.claim.sub', (select id::text from profiles where email = 'nadia@ufl.edu'), false)`);
  await sql(page, `insert into notification_outbox (event, email, channel, payload, status) select 'event_invite', 'x@ufl.edu', 'email', '{}', 'sent' from generate_series(1, 300)`);
  await sql(page, `update notification_outbox set caused_by = (select id from profiles where email = 'nadia@ufl.edu')`);

  await open(page, '/events/#/events/new', '#ev-title');
  await page.fill('#ev-title', 'Welcome night');
  const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  await page.fill('#ev-start', `${day}T18:00`);
  await page.check('[name=mode][value=all]');
  await page.locator('[name=notify]').check();
  await page.click('[data-submit]');
  await expect(page.locator('.ev-head h1')).toHaveText('Welcome night');
  await expect(page.locator('.os-toast')).toContainText('3 emails wait for an Admin to send');

  // Now an Admin
  await sql(page, `insert into profile_roles (user_id, role) select id, 'admin' from profiles where email = 'nadia@ufl.edu'`);
  await open(page, '/admin/#/admin/notifications', '#log table');
  await expect(page.locator('#send-held')).toBeVisible();
  await expect(page.locator('#retry-all')).toBeHidden();
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    supabase.functions = { invoke: async () => {
      const r = await window.fakeSql(`update notification_outbox set status = 'sent' where status = 'pending' and send_after <= now() returning channel`);
      return { data: { sent: (r.rows || r).length, teams: 0, failed: 0, errors: [] }, error: null };
    } };
  });
  const asked = answer(page);
  await page.click('#send-held');
  expect(await asked).toContain('Send 3 held messages?');
  await expect(page.locator('#send-result')).toContainText('3 emails sent');
  await expect(page.locator('#send-held')).toBeHidden();

  // Deleting an account
  await sql(page, `update profiles set full_name = 'Camila Comments' where email = 'member1@ufl.edu'`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'alumni' from profiles where email = 'member1@ufl.edu'`);
  await open(page, '/admin/#/admin/users', '#app table');
  await page.locator('[data-remove]').first().waitFor({ state: 'attached' });   // (in the row's menu)
  await page.evaluate(() => document.querySelector('[data-remove]').click());
  const box = page.locator('.ask-dialog');
  await expect(box).toContainText('Kept, with their name');
  await box.locator('input').fill('member1@ufl.edu');
  await box.locator('[data-ask-ok]').click();
  await expect(page.locator('.os-toast')).toContainText('Camila Comments\'s account was deleted.');
  await expect(page.locator('[data-remove]')).toHaveCount(0);
  const [left] = await sql(page, `select id, full_name, deleted_at is not null as gone from profiles where full_name = 'Camila Comments'`);
  expect(left.gone).toBe(true);
  await open(page, `/people/#/people/${left.id}`, '.os-person-page');
  await expect(page.locator('.os-phead')).toContainText('Their account was deleted');
  await expect(page.locator('.os-phead')).not.toContainText('deleted:');
  expect(problems).toEqual([]);
});
