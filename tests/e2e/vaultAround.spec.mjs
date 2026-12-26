/**
 * PLM Vault: what the rest of one.solar has, under a subsystem's folders (131). Lines open in place, stay open, and fit a phone.
 *   SHOTS=<folder> also saves pictures; GLB=<a .glb> adds one with the 3D model.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';
const P = ['pv', 'fake', 'mode', 'only', '7712'].join('-');
const D = '00000000-0000-4000-8000-0000000000d1', A = '00000000-0000-4000-8000-0000000000a1', B = '00000000-0000-4000-8000-0000000000a2';
test('a subsystem shows its work, orders, parts, dates, files and people', async ({ page }) => {
  test.setTimeout(170000);
  const shot = async (n) => { if (!process.env.SHOTS) return; await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }); };
  const problems = await watch(page);
  await page.setViewportSize({ width: 1366, height: 820 });
  await signUp(page, { name: 'Ada Admin', email: 'ar-ada@ufl.edu', password: P });
  const q = (s, p) => sql(page, s, p);
  await q(`insert into profile_roles (user_id, role) select id, 'admin' from profiles where email = 'ar-ada@ufl.edu' on conflict do nothing`);
  await q(`insert into org_divisions (id, name, sort) values ('${D}', 'Practice Powertrain', -5)`);
  await q(`insert into org_subsystems (id, division_id, name, sort) values ('${A}', '${D}', 'Battery Pack', 1), ('${B}', '${D}', 'Motor Mounts', 2)`);
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) select ('00000000-0000-4000-9000-00000000000' || n)::uuid, 'ar' || n || '@ufl.edu', 'x', jsonb_build_object('full_name', x) from unnest(array['Lena Ortiz','Sam Whitfield','Priya Nair','Jo Park']) with ordinality t(x, n)`);
  await q(`insert into profile_roles (user_id, role) select id, 'member' from profiles where email ~ '^ar[1-4]@' on conflict do nothing`);
  await q(`insert into person_org (user_id, division_id, subsystem_id, leads) select id, '${D}', '${A}', email = 'ar1@ufl.edu' from profiles where email ~ '^ar[1-4]@'`);
  const work = [['Weld the lower pack frame', 'doing', -4, 1], ['Choose the cell holder material', 'doing', 3, 2], ['Vent path review with Cockpit', 'todo', 9, 3], ['Fuse the balance leads', 'todo', 16, 4], ['Write the pack assembly steps', 'todo', 24, 2], ['Order spare module covers', 'todo', 30, null], ['Weigh the finished pack', 'todo', null, null]];
  let n = 800;
  for (const [t, c, d, w] of work) await q(`insert into pm_items (project_id, type_id, seq, key, title, status_id, category, owner_id, due_date, blocked, blocked_reason) select p.id, y.id, $1::int, p.key || '-' || $1, $2, s.id, s.category, (select id from profiles where email = 'ar' || $4 || '@ufl.edu'), os_day(now()) + $3::int, $5, '' from pm_projects p, lateral (select s.* from pm_statuses s join pm_types y on y.workflow_id = s.workflow_id where s.category = $6 limit 1) s join pm_types y on y.workflow_id = s.workflow_id where p.subsystem_id = '${A}' limit 1`, [++n, t, d, w && String(w), t.startsWith('Vent'), c]);
  const orders = [['Aluminium for the pack frame', 'Ordered', 'Lena Ortiz', 5, 3, 1], ['Nomex insulation sheets', 'Ordered', 'Priya Nair', 12, 1, 0], ['High-voltage contactors', 'Approved', 'Sam Whitfield', 20, 2, 0], ['M5 rivet nuts', 'Submitted', 'Jo Park', null, 1, 0], ['Cell test leads', 'Received', 'Priya Nair', null, 2, 2], ['Thermal paste', 'Received', 'Jo Park', null, 1, 1]];
  for (const [t, s, w, d, l, a] of orders) {
    const [r] = await q(`insert into requests (title, status, subsystem, requester, season, needed_by, created_by) select $1, $2, 'Battery Pack', $3, value ->> 'season', os_day(now()) + $4::int, (select id from profiles where full_name = $3 limit 1) from app_settings where key = 'general' returning id`, [t, s, w, d]);
    for (let i = 0; i < l; i++) await q(`insert into request_items (request_id, position, item_name, quantity, unit_price, arrived_on) values ($1, $2, $3, 2, 18.5, $4)`, [r.id, i, `${t} ${i + 1}`, i < a ? '2026-12-20' : null]);
  }
  await q(`insert into sharepoint_channels (library, folder, division_id, subsystem_id) values ('Documents', '1E - Battery Pack', '${D}', '${A}')`);
  for (const [i, f, dir] of [[1, 'Pack weight budget.xlsx', 'Calculations'], [2, 'Module assembly photos.pdf', 'Build'], [3, 'Battery design report.docx', 'VDR']]) await q(`insert into sharepoint_files (library, item_id, name, folder_path, link, modified_at, channel) values ('Documents', $1, $2, $3, 'https://example.sharepoint.com/x', now() - make_interval(days => $4::int), '1E - Battery Pack')`, [`ar${i}`, f, `Shared Documents/1E - Battery Pack/${dir}/`, i * 3]);
  await q(`insert into pm_key_dates (day, name, kind) values (os_day(now()) + 18, 'Critical design review', 'review')`);
  await q(`insert into ev_events (title, starts_at, location, invite) values ('Battery Pack build night', now() + interval '4 days', 'Wing B shop', '{"subsystems": ["${A}"]}')`);
  await q(`insert into inventory_locations (code, name) values ('AR-B14', 'Wing B, bin 14')`);
  await q(`with l as (select id from inventory_locations where name like 'Wing B, bin%' limit 1), i as (insert into inventory_items (sku, name) values ('AR-M5', 'M5 x 20 bolts'), ('AR-KAP', 'Kapton tape') returning id, sku), o as (insert into inventory_ops (id, kind) values (gen_random_uuid(), 'consume') returning id), s as (insert into inventory_stock (item_id, location_id, qty) select i.id, l.id, 64 from i, l where sku = 'AR-M5') insert into inventory_movements (op_id, kind, item_id, location_id, status, qty, use_for, division_id, subsystem_id) select o.id, 'consume', i.id, l.id, 'available', -12, 'subsystem', '${D}', '${A}' from o, i, l`);
  await open(page, `/vault/#/vault/s/${A}`, '.vault-around ul');
  await shot('1-no-projects');
  await q(`insert into vault_nodes (kind, subsystem_id, name, updated_by_name) values ('project', '${A}', 'Car 5 Pack V2', 'Lena Ortiz'), ('project', '${A}', 'Pack test stand', 'Priya Nair')`);
  await page.reload(); await page.waitForSelector('.vault-around ul');
  await shot('2-subsystem');
  const line = (k) => page.locator(`[data-around="${k}"]`);
  await expect(line('work')).toContainText('1 late · 1 blocked · 2 being worked on');
  await expect(line('orders')).toContainText('2 on the way');
  for (const [k, n] of [['work', 7], ['orders', 6], ['parts', 2], ['dates', 2], ['files', 3], ['people', 4]]) await expect(line(k).locator('b')).toHaveText(String(n));
  await expect(page.locator('.vault-around-rows a').first()).toHaveAttribute('href', /projects\/#\/projects\/item\//);
  for (const k of ['work']) await page.locator(`[data-around="${k}"]`).click();
  for (const k of ['orders', 'parts', 'dates', 'files', 'people']) if (await page.locator(`[data-around="${k}"]`).count()) await page.locator(`[data-around="${k}"]`).click();
  await page.evaluate(() => { document.querySelector('.vault-main').scrollTop = 9999; });
  await shot('3-others-open');
  await expect(page.locator('[data-around="people"]')).toBeFocused();
  await page.locator('[data-around="people"]').click();
  await page.goto(`/vault/#/vault/d/practice-powertrain`); await page.waitForSelector('.vault-around ul'); await shot('4-division');
  await page.goto(`/vault/#/vault/s/${B}`); await page.waitForSelector('.vault-around ul'); await shot('5-nothing-yet');
  await page.goto(`/vault/#/vault/s/${A}`); await page.waitForSelector('.vault-around ul');
  for (const k of ['orders', 'work']) if (await page.locator(`[data-around="${k}"]`).getAttribute('aria-expanded') === 'false') await page.locator(`[data-around="${k}"]`).click();
  await page.setViewportSize({ width: 375, height: 812 }); await shot('6-phone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1366, height: 820 });
  if (process.env.GLB) {
    await page.goto('/vault/#/vault');
    const [ch] = await Promise.all([page.waitForEvent('filechooser'), (async () => { await page.locator('.vault-bar .head-more > summary').last().click(); await page.getByText('Add the 3D model').click(); })()]);
    await ch.setFiles(process.env.GLB);
    await page.waitForTimeout(6000);
    await page.goto(`/vault/#/vault/s/${A}`); await page.waitForSelector('.vault-beside'); await page.waitForTimeout(5000); await shot('7-with-model');
  }
  expect(problems).toEqual([]);
});
