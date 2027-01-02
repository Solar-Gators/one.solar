/**
 * Parts used for a Workbench item (122), clicked through: "Use" on the item (what's still needed is filled in, a double
 * tap takes it once, Undo), and "For which work item?" when taking stock out in Inventory.
 *
 * The accounts exist only in this browser's fake database.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

const TEST_PASS = ['use', 'fake', 'mode', 'only', '7351'].join('-');
const LEAD = { name: 'Use Lead', email: 'use-lead@ufl.edu', password: TEST_PASS };
const dialog = (page) => page.locator('dialog[open]');
const stock = async (page) => (await sql(page, `select l.code, s.qty::float8 q from inventory_stock s join inventory_locations l on l.id = s.location_id order by 1`)).map((r) => [r.code, r.q]);

test('use a part from its work item, undo it, and use it for the item from Inventory', async ({ page }) => {
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, LEAD, ['admin']);
  const made = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    };
    const op = () => crypto.randomUUID();
    const [{ code: unit }] = await window.fakeSql(`select code from inventory_units where code = 'ea'`);
    const space = await call('pm_save_project', { p_id: null, p: { key: 'USE', name: 'Pack' } });
    const [{ id: type }] = await window.fakeSql(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id]);
    const item = await call('pm_create_item', { p_op: op(), p: { project_id: space.id, type_id: type, title: 'Weld the strips' } });
    const part = await call('inventory_save_item', { p_id: null, p: { name: 'Nickel strip', unit } });
    for (const [code, qty] of [['CAB-A', 6], ['CAB-B', 24]]) {
      const loc = await call('inventory_save_location', { p_id: null, p: { code, name: code, kind: 'cabinet' } });
      await call('inventory_receive', { p_op: op(), p: { item_id: part, location_id: loc, qty } });
    }
    const ref = await call('pm_add_ref', { p_item: item.id, p_kind: 'inventory', p_ref: part, p_note: '' });
    await call('pm_set_ref_qty', { p_ref: ref.id, p_qty: 10 });
    return { key: item.key, part };
  });

  await open(page, `/projects/#/projects/item/${made.key}`, '[data-use-part]');
  const line = page.locator('.pm-links li').filter({ hasText: 'Nickel strip' });
  await expect(line).toContainText('needs 10 ea');
  await line.locator('[data-use-part]').click();
  await dialog(page).locator('#a-from').selectOption({ label: 'CAB-A — 6 ea' });
  await expect(dialog(page).locator('#a-qty')).toHaveValue('6');   // what's there, when it's less than what's needed
  await dialog(page).locator('#a-from').selectOption({ label: 'CAB-B — 24 ea' });
  await expect(dialog(page).locator('#a-qty')).toHaveValue('10');
  await dialog(page).locator('#a-qty').fill('4');
  await dialog(page).locator('#a-from').selectOption({ label: 'CAB-A — 6 ea' });
  await expect(dialog(page).locator('#a-qty')).toHaveValue('4');   // what they typed stays
  await dialog(page).locator('[data-submit]').dblclick();
  await expect(line).toContainText('Used 4 of 10');
  await expect(line).toContainText('needs 6 more ea');
  expect(await stock(page)).toEqual([['CAB-A', 2], ['CAB-B', 24]]);

  await page.locator('.os-toast-undo').click();
  await expect(line).toContainText('needs 10 ea');
  await expect(line).not.toContainText('Used');
  expect(await stock(page)).toEqual([['CAB-A', 6], ['CAB-B', 24]]);

  // someone else uses 7 while this page is open: nothing is taken, and the box gets the number it is now
  await line.locator('[data-use-part]').click();
  await dialog(page).locator('#a-from').selectOption({ label: 'CAB-B — 24 ea' });
  await expect(dialog(page).locator('#a-qty')).toHaveValue('10');
  const other = await page.evaluate(async ({ key, part }) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const [{ item, loc }] = await window.fakeSql(`select (select id from pm_items where key = $1) item, (select id from inventory_locations where code = 'CAB-B') loc`, [key]);
    const { data, error } = await supabase.rpc('inventory_consume', { p_op: crypto.randomUUID(), p: { item_id: part, location_id: loc, qty: 7, work_item_id: item } });
    if (error) throw new Error(error.message);
    return data.op;
  }, made);
  await dialog(page).locator('[data-submit]').click();
  await expect(dialog(page).locator('.inv-dialog-error')).toContainText(`${made.key} needs 3 ea now`);
  await expect(dialog(page).locator('#a-qty')).toHaveValue('3');
  expect(await stock(page)).toEqual([['CAB-A', 6], ['CAB-B', 17]]);
  await dialog(page).locator('[data-cancel]').click();
  await page.evaluate(async (op) => {
    const { supabase } = await import('/orders/js/supabase.js');
    await supabase.rpc('inventory_reverse', { p_op: crypto.randomUUID(), p_target: op, p_reason: 'test' });
  }, other);

  // from Inventory: the item that needs it is offered before anything is typed, and answers "What's it for?"
  await page.goto(`/inventory/#/inventory/items/${made.part}`);
  await page.click('.inv-actions [data-act="use"]');
  await dialog(page).locator('#a-from').selectOption({ label: 'CAB-B — 24 ea' });
  await dialog(page).locator('#a-work').fill('nothing like it');
  await expect(dialog(page).locator('[data-work-list]')).toContainText('No Workbench item matches');
  await dialog(page).locator('#a-work').fill('welding');   // another form of the word, and Enter takes the first one, before the list is there
  await dialog(page).locator('#a-work').press('Enter');
  await expect(dialog(page).locator('[data-work-picked]')).toContainText(`${made.key} · Weld the strips`);
  await dialog(page).locator('[data-work-clear]').click();
  await dialog(page).locator('[data-work-pick]').filter({ hasText: `${made.key} · Weld the strips (needs 10 ea)` }).click();
  await expect(dialog(page).locator('[data-for]')).toBeHidden();
  await expect(dialog(page).locator('#a-qty')).toHaveValue('10');
  await dialog(page).getByRole('button', { name: 'Take it out' }).click();
  await expect(page.locator('.alert-success, .os-toast').filter({ hasText: '20 ea available now' }).first()).toBeVisible();
  await expect(page.locator('#app')).not.toContainText('Reserved for work');
  await open(page, `/projects/#/projects/item/${made.key}`, '.pm-links');
  await expect(line).toContainText('Used 10 of 10');
  await expect(line).not.toContainText('needs');

  // "+ Link" on the part: the same search, and Enter links the first one
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const [{ project_id, type_id }] = await window.fakeSql('select project_id, type_id from pm_items limit 1');
    await supabase.rpc('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id, type_id, title: 'Order gas for the welder' } });
  });
  await open(page, `/inventory/#/inventory/items/${made.part}`, '[data-more] > summary');
  await page.locator('[data-more] > summary').click();
  await page.locator('[data-rel-add]').click();
  await page.locator('[data-rel-find] input').fill('welding gases');
  await page.locator('[data-rel-find] input').press('Enter');
  await expect(page.locator('.os-rel-list')).toContainText('Order gas for the welder');
  expect(problems).toEqual([]);
});

test('order a part from its work item (2027): what is short is filled in, no part is a blank line, and the order is linked to the item', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { ...LEAD, email: 'order-lead@ufl.edu' }, ['admin']);
  const keys = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    };
    const op = () => crypto.randomUUID();
    const [{ name: subsystem }] = await window.fakeSql(`select value -> 'subsystems' ->> 0 as name from app_settings where key = 'form'`);
    const [{ id: sub }] = await window.fakeSql(`with d as (insert into org_divisions (name) values ('Order div') returning id) insert into org_subsystems (division_id, name) select id, $1 from d returning id`, [subsystem]);
    const space = await call('pm_save_project', { p_id: null, p: { key: 'ORD', name: 'Pack', subsystem_id: sub } });
    const [{ id: type }] = await window.fakeSql(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [space.id]);
    const make = (title, more) => call('pm_create_item', { p_op: op(), p: { project_id: space.id, type_id: type, title, ...more } });
    const item = await make('Weld the strips', { due_date: '2099-11-28' }), bare = await make('Clean the bench');
    const part = await call('inventory_save_item', { p_id: null, p: { name: 'Nickel strip', unit: 'ea', unit_cost: '27.95' } });
    const loc = await call('inventory_save_location', { p_id: null, p: { code: 'CAB-Z', name: 'CAB-Z', kind: 'cabinet' } });
    await call('inventory_receive', { p_op: op(), p: { item_id: part, location_id: loc, qty: 2 } });
    await call('inventory_save_supplier_part', { p_id: null, p_item: part, p: { supplier: 'Shop A' } });
    const ref = await call('pm_add_ref', { p_item: item.id, p_kind: 'inventory', p_ref: part, p_note: '' });
    await call('pm_set_ref_qty', { p_ref: ref.id, p_qty: 6 });
    return { item: item.key, bare: bare.key, subsystem };
  });
  const box = (key) => page.locator(`#request-form [data-rfield="${key}"]`);
  const cell = (key) => page.locator(`#items-body [data-ifield="${key}"]`).first();
  const linked = (key) => sql(page, `select r.title, r.status, r.subsystem from pm_refs f join pm_items i on i.id = f.item_id join requests r on r.id::text = f.ref_id::text where f.kind = 'order' and i.key = $1`, [key]);

  await open(page, `/projects/#/projects/item/${keys.item}`, '[data-use-part]');
  await page.getByRole('link', { name: 'Order 4 Nickel strip' }).click();
  await expect(page.locator('[data-for-item]')).toHaveText(/For\s+Weld the strips/);
  await expect(box('title')).toHaveValue('Nickel strip');
  await expect(box('subsystem')).toHaveValue(keys.subsystem);
  await expect(box('needed_by')).toHaveValue('2099-11-28');
  await expect(box('justification')).toHaveValue('For Weld the strips. It needs 6, and 2 are on the shelf.');
  await expect(page.locator('#f-vendor')).toHaveValue('Shop A');
  await expect(cell('quantity')).toHaveValue('4');
  await expect(cell('unit_price')).toHaveValue('27.95');
  await page.locator('[data-submit="draft"]').click();
  await expect(page).toHaveURL(/#\/requests\//);
  expect(await linked(keys.item)).toEqual([{ title: 'Nickel strip', status: 'Draft', subsystem: keys.subsystem }]);

  // no part linked: as easy, with a blank line
  await open(page, `/projects/#/projects/item/${keys.bare}`, '[data-add-row]');
  await page.locator('[data-add-row] > summary').click();
  await page.locator('[data-order-part]').click();
  await expect(page.locator('[data-for-item]')).toContainText('Clean the bench');
  await expect(box('justification')).toHaveValue('For Clean the bench.');
  await expect(box('subsystem')).toHaveValue(keys.subsystem);
  await expect(cell('item_name')).toHaveValue('');
  await box('title').fill('Wipes');
  await cell('item_name').fill('Wipes');
  await page.locator('[data-submit="draft"]').click();
  await expect(page).toHaveURL(/#\/requests\//);
  expect((await linked(keys.bare)).map((r) => r.title)).toEqual(['Wipes']);
  // an ordinary new request knows nothing of it
  await open(page, '/orders/#/new', '#request-form');
  await expect(page.locator('[data-for-item]')).toHaveCount(0);
  await expect(box('title')).toHaveValue('');
  expect(problems).toEqual([]);
});
