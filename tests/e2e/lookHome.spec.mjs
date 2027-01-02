// Today, the Inbox and the shelves, easier to look at (day-01, day-06, day-07): what comes first is the same on Today and in the Inbox, a request
// sent back is fixed from there, a work item is started and finished there, and only whoever manages Inventory sets a low level.
//
//   PW_PORT=5281 npx playwright test lookHome
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const pw = ['lh', 'fake', 'e2e', 'look'].join('-');
const LEE = { name: 'Lee Example', email: 'lh-lee@ufl.edu', password: pw };
const MEL = { name: 'Mel Example', email: 'lh-mel@ufl.edu', password: pw };
const SAM = { name: 'Sam Example', email: 'lh-sam@ufl.edu', password: pw };
const be = (page, who) => page.evaluate(async (email) => {
  const [u] = await window.fakeSql('select u.id, u.email, p.full_name from auth.users u join profiles p on p.id = u.id where u.email = $1', [email]);
  const s = JSON.parse(localStorage.getItem('sg-orders-fake-session'));
  localStorage.setItem('sg-orders-fake-session', JSON.stringify({ ...s, user: { ...s.user, id: u.id, email: u.email, user_metadata: { full_name: u.full_name } } }));
}, who.email);

test('Today and the Inbox start with the same thing; the answer is beside it', async ({ page }) => {
  test.setTimeout(180000);
  const problems = await watch(page);
  for (const [who, roles] of [[SAM, ['member']], [MEL, ['member']], [LEE, ['member', 'admin']]]) {
    if (who !== SAM) await signOut(page);
    await signUp(page, who, roles);
  }
  await open(page, '/projects/#/projects/all', '.page-header');
  const people = Object.fromEntries((await sql(page, 'select email, id from profiles')).map((p) => [p.email, p.id]));
  const [sub] = await sql(page, `with d as (insert into org_divisions (name) values ('Example division') returning id) insert into org_subsystems (division_id, name) select id, 'Example Pack' from d returning id, division_id`);
  for (const who of [MEL, SAM]) await sql(page, 'insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true) on conflict do nothing', [people[who.email], sub.division_id, sub.id]);
  const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const ids = await page.evaluate(async ([lead, sub, list]) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const { newId } = await import('/orders/js/projects/core.js');
    const had = (await pm.projects()).find((p) => p.subsystem_id === sub.id);   // a new subsystem may have its Space already
    const id = had?.id || (await pm.saveProject(null, { key: 'LHB', name: 'Battery work', lead_id: lead, subsystem_id: sub.id, division_id: sub.division_id })).id;
    const cfg = await pm.config(id);
    const type = cfg.types.find((x) => x.name === 'Task') || cfg.types.find((x) => x.level === 1);
    const out = {};
    for (const [title, owner_id, due_date] of list) out[title] = await pm.createItem(newId(), { project_id: id, type_id: type.id, title, owner_id, due_date });
    return out;
  }, [people[LEE.email], sub, [['Vent path drawing', MEL, -1], ['Older but alone', MEL, -6], ['Busbar cover', SAM, 9], ['Module 5', SAM, 12], ['Next week', MEL, 6]].map(([title, who, n]) => [title, people[who.email], day(n)])]);
  for (const to of ['Busbar cover', 'Module 5']) await sql(page, `insert into pm_deps (from_project, from_item, to_project, to_item, kind) select a.project_id, a.id, b.project_id, b.id, 'FS' from pm_items a, pm_items b where a.id = $1 and b.id = $2`, [ids['Vent path drawing'].id, ids[to].id]);
  await sql(page, `insert into pm_checklist (project_id, item_id, text, done, sort) select i.project_id, i.id, v.text, v.done, v.sort from pm_items i, (values ('Measure', true, 1), ('Send the drawing to Sam', false, 2)) v(text, done, sort) where i.id = $1`, [ids['Vent path drawing'].id]);
  await sql(page, `insert into requests (request_number, title, status, season, requester, created_by, needed_by)
    select 'SG27-601', 'Copper bar', 'Changes Requested', value ->> 'season', 'Mel Example', (select id from profiles where email = $1), current_date + 3 from app_settings where key = 'general'`, [MEL.email]);
  await sql(page, `insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) select id, 0, 'Bar', 'OnlineMetals', 4, 31.2 from requests where request_number = 'SG27-601'`);
  await sql(page, `insert into approvals (request_id, approver, decision, comment) select id, 'Lee Example', 'request_changes', 'This links to the 6 mm bar.' from requests where request_number = 'SG27-601'`);

  await be(page, MEL);
  await page.goto('about:blank');

  // Today: late and holding someone up comes before what is later but holds nobody up
  await open(page, '/', '#inbox .os-next');
  const first = page.locator('#inbox .os-next');
  await expect(first).toContainText('Vent path drawing');
  await expect(first).toContainText("Two others can't go on until it's done:");
  await expect(page.locator('#inbox .today-title')).toHaveText(['Older but alone', 'Copper bar', 'Next week']);
  await expect(page.locator('main .btn-primary')).toHaveCount(1);
  await expect(page.locator('#my-requests')).toContainText('Back with you');

  // the Inbox: the same order in three groups, and the first one is open beside the list
  await open(page, '/inbox/', '.os-inbox-row');
  await expect(page.locator('.os-inbox-title')).toHaveText(['Vent path drawing', 'Older but alone', 'Copper bar', 'Next week']);
  await expect(page.locator('.os-inbox-group')).toHaveText([/Late\s*2/, /Needs your answer\s*1/, /Coming up\s*1/]);
  const side = page.locator('.os-inbox-preview');
  await expect(side).toContainText("Two others can't go on until it's done:");
  await expect(side).toContainText('Next step: Send the drawing to Sam (1 of 2 done)');
  await expect(side.locator('.btn-primary')).toHaveText(['Start']);
  await side.getByRole('button', { name: 'Start' }).click();
  await expect(side.locator('.btn-primary')).toHaveText(['Done']);
  await side.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.os-inbox-title')).toHaveText(['Older but alone', 'Copper bar', 'Next week']);
  await page.locator('.os-toast-undo').last().click();
  await expect(page.locator('.os-inbox-title').first()).toHaveText('Vent path drawing');

  // a request sent back: who said what, and the form to fix it
  await page.locator('.os-inbox-row', { hasText: 'Copper bar' }).click();
  await expect(side).toContainText('Lee Example asked for changes today');
  await expect(side).toContainText('This links to the 6 mm bar.');
  await expect(side).toContainText('$124.80');
  await expect(side.locator('.btn-primary')).toHaveText(['Fix and send again']);
  await side.getByRole('link', { name: 'Fix and send again' }).click();
  await expect(page).toHaveURL(/orders\/#\/requests\/SG27-601\/edit$/);
  expect(problems).toEqual([]);
});

test('the shelves: a bar with the amount to keep, Order all for what is low; a member sees it and cannot set it', async ({ page }) => {
  test.setTimeout(150000);
  const problems = await watch(page);
  await signUp(page, MEL, ['member']);
  await signOut(page);
  await signUp(page, LEE, ['member', 'admin']);
  await open(page, '/inventory/#/inventory', '.page-header');
  await sql(page, `insert into inventory_locations (code, name, kind) values ('LH-A', 'Cabinet A', 'cabinet')`);
  for (const [name, qty, low] of [['Gloves', 0, 4], ['Fuses', 6, 6], ['Cable ties', 90, 10], ['Tape', 7, null]]) {
    await sql(page, `with i as (insert into inventory_items (sku, name, unit, reorder_point, default_location_id) select 'LH-' || upper(replace($1, ' ', '-')), $1, 'ea', $3::numeric, id from inventory_locations where code = 'LH-A' returning id)
      insert into inventory_stock (item_id, location_id, qty) select i.id, l.id, $2::numeric from i, inventory_locations l where l.code = 'LH-A'`, [name, qty, low]);
  }
  // the first time it opens on Everything; after that on the list picked last
  await page.reload();
  await expect(page.locator('.shelf-row').first()).toBeVisible();
  await expect(page.locator('.shelf-tabs [aria-pressed="true"]')).toContainText('Everything');
  await page.click('[data-view="low"]');
  await page.reload();
  await expect(page.locator('.shelf-tabs [aria-pressed="true"]')).toContainText('Running low');
  await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
  const row = (name) => page.locator('.shelf-row', { hasText: name });
  await expect(row('Gloves').locator('.shelf-state')).toContainText('Out · keep 4');
  await expect(row('Fuses').locator('.shelf-state')).toContainText('Low · keep 6');
  await expect(row('Cable ties').locator('.shelf-state')).toHaveText('');   // enough: a bar, no word
  await expect(row('Cable ties').locator('.os-level-bar')).toBeVisible();
  await expect(row('Tape').locator('.os-level-bar')).toHaveCount(0);
  await expect(page.locator('.shelf-group').first()).toContainText('Running low or out');
  await expect(page.locator('[data-order-all]')).toHaveText('Order all 2');
  await expect(page.locator('main .btn-primary')).toHaveCount(0);
  await row('Tape').getByRole('button', { name: /Set when this counts as low/ }).click();
  await page.locator('dialog #x-low').fill('10');
  await page.locator('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(row('Tape').locator('.shelf-state')).toContainText('Low · keep 10');
  await expect(page.locator('[data-order-all]')).toHaveText('Order all 3');

  await be(page, MEL);
  await page.goto('about:blank');
  await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
  await expect(row('Fuses').locator('.shelf-state')).toContainText('Low · keep 6');
  await expect(page.locator('.shelf-level, [data-edit]')).toHaveCount(0);
  await expect(row('Fuses').locator('.shelf-minus')).toBeVisible();
  expect(problems).toEqual([]);
});
