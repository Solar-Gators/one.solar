/** 142: deleting an account keeps the name; a sheet's approved orders wait for approval unless an Admin imports it. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

test('a deleted person\'s name stays, and they are nobody to pick', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'correct horse battery' }, ['member', 'admin']);
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) select gen_random_uuid(), 'member' || g || '@ufl.edu', 'x', jsonb_build_object('full_name', 'Member ' || g) from generate_series(1, 3) g`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email like 'member%'`);
  await sql(page, `update profiles set full_name = 'Camila Comments' where email = 'member1@ufl.edu'`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'alumni' from profiles where email = 'member1@ufl.edu'`);
  await open(page, '/admin/#/admin/users', '[data-user]');   // the old address opens People
  await page.locator('input[type=search]').first().fill('Camila');   // a search finds former members too
  await page.locator('[data-user]', { hasText: 'Camila Comments' }).locator('[data-edit]').click();
  await page.locator('[data-do=remove][data-permanent]').click();
  const box = page.locator('.ask-dialog');
  await expect(box).toContainText('Kept, with their name');
  await expect(box).toContainText('Their email address is kept for one year');
  await box.locator('input').fill('member1@ufl.edu');
  await box.locator('[data-ask-ok]').click();
  await expect(page.locator('.os-toast')).toContainText('Camila Comments\'s account was deleted.');
  await expect(page.locator('[data-user]', { hasText: 'Camila Comments' })).toHaveCount(0);
  const [left] = await sql(page, `select id, full_name, deleted_at is not null as gone from profiles where full_name = 'Camila Comments'`);
  expect(left.gone).toBe(true);
  await open(page, `/people/#/people/${left.id}`, '.os-person-page');
  await expect(page.locator('.os-phead')).toContainText('Their account was deleted');
  await expect(page.locator('.os-phead')).not.toContainText('deleted:');

  // Not in the names to mention either; everybody else is
  await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-972', 'Busbars', 'Approved', (select value ->> 'season' from app_settings where key = 'general'), 'Ada Admin')`);
  await open(page, '/orders/#/requests/SG27-972', '.os-record-activity textarea');
  await page.locator('.os-record-activity .rt-area').click();
  await page.keyboard.type('Thanks @member', { delay: 40 });
  await expect(page.locator('.os-mentions .pm-pick-opt')).toHaveCount(2);
  for (let i = 0; i < 6; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('camila', { delay: 40 });
  await expect(page.locator('.os-mentions .pm-pick-opt')).toHaveCount(0);
  expect(problems).toEqual([]);
});

const HEAD = ['Requester', 'Date', 'Subteam', 'Item Name', 'Quantity', 'Vendor Website', 'Gross Cost', 'CE Approval (ONLY CEs)', 'Order Status (ONLY TREASURER)', 'Ticket Number'];
const ROWS = [['Bella North', '2026-09-08', 'Battery', 'Fuse', '1', 'https://a.example', '30', 'Griffin', 'Ordered', '6157'], ['Zach South', '2026-09-10', 'Battery', 'Cells', '2', 'https://a.example', '10', '', '', '']];
async function preview(page) {
  await open(page, '/orders/#/settings/import', '#file');
  const bytes = await page.evaluate(async ([head, rows]) => {
    const { loadExcelJS } = await import('/orders/js/excel.js');
    const wb = new (await loadExcelJS()).Workbook();
    const ws = wb.addWorksheet('Orders');
    for (const r of [head, ...rows]) ws.addRow(r);
    return [...new Uint8Array(await wb.xlsx.writeBuffer())];
  }, [HEAD, ROWS]);
  await page.setInputFiles('#file', { name: 'Orders.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes) });
  await page.check('[name=mode][value=requests]');
  await expect(page.locator('#do-import')).toContainText('Import 2 requests');
}

test('importing a sheet: a Chief Engineer is told first that ordered rows will wait, and the order keeps what the sheet said', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, { name: 'Cleo Chief', email: 'cleo@ufl.edu', password: 'correct horse battery' }, ['member', 'ce']);
  await preview(page);
  await expect(page.locator('[data-import-waits]')).toContainText('1 order marked Approved, Ordered or Received will wait for approval.');
  await expect(page.locator('.preview-table tr', { hasText: 'Bella North' })).toContainText('Sheet: Ordered');
  const asked = answer(page);
  await page.click('#do-import');
  await asked;
  await expect.poll(async () => (await sql(page, `select status from requests order by created_at`)).map((r) => r.status)).toEqual(['Submitted', 'Submitted']);
  const [{ n }] = await sql(page, `select request_number n from requests where requester = 'Bella North'`);
  await open(page, `/orders/#/requests/${n}`, '.os-props');
  await expect(page.locator('.os-props')).toContainText('By Cleo Chief');
  await expect(page.locator('.os-props')).toContainText('Status in the sheet: Ordered');
  await expect(page.locator('.os-props')).toContainText('Approved by: Griffin');
  await expect(page.locator('#app')).toContainText('Imported by Cleo Chief from Orders.xlsx');

  // An Admin: as the sheet says
  await sql(page, `insert into profile_roles (user_id, role) select id, 'admin' from profiles`);
  await sql(page, `delete from requests`);
  await sql(page, `delete from import_batches`);
  await page.goto('about:blank');   // a fresh page, with the new role
  await preview(page);
  await expect(page.locator('[data-import-waits]')).toHaveCount(0);
  const again = answer(page);
  await page.click('#do-import');
  await again;
  await expect.poll(async () => (await sql(page, `select status from requests order by created_at`)).map((r) => r.status)).toEqual(['Ordered', 'Submitted']);
  expect(problems).toEqual([]);
});
