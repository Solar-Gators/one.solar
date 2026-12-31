/**
 * The save arrived and its answer was lost (migration 145): the person presses the button again, or reloads first. Nothing
 * is saved twice, no message says "nothing was saved", and an order that says "submitted" is. What's typed on an
 * evaluation comes back after a reload or an ended sign-in, only for the person who typed it.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

const password = 'fake-only-safe-saving-1';
/** These saves arrive but their answer doesn't ('lost'), or they never arrive ('drop'). {} is a good connection. */
const net = (page, modes) => page.evaluate(async (m) => {
  const { supabase } = await import('/orders/js/supabase.js');
  window.__net = m;
  if (window.__wrapped) return;
  window.__wrapped = true;
  const rpc = supabase.rpc.bind(supabase);
  supabase.rpc = async (fn, args) => {
    const mode = window.__net[fn];
    if (mode !== 'drop') { const r = await rpc(fn, args); if (!mode) return r; }
    return { data: null, status: 0, error: { message: 'TypeError: Failed to fetch', code: '', hint: '', details: 'TypeError: Failed to fetch\n    at https://cdn.example/x.js:7:21034' } };
  };
}, modes);
const lost = (page, ...fns) => net(page, Object.fromEntries(['os_save_once', ...fns].map((f) => [f, 'lost'])));
const NEVER = /nothing was|TypeError|cdn\.example/i;
const orders = (page, title) => sql(page, `select r.status, (select sum(unit_price * quantity)::float8 from request_items i where i.request_id = r.id) as total from requests r where title = $1`, [title]);

async function typeOrder(page, title, price = '10') {
  await page.goto('about:blank');
  await open(page, '/orders/#/new', '#f-title');
  await page.fill('#f-title', title);
  await page.selectOption('#f-subsystem', { index: 1 });
  await page.fill('#f-justification', 'Testing.');
  await page.fill('#f-vendor', 'Hint Co');
  await page.fill('#f-needed_by', '2027-03-01');
  for (const [k, v] of Object.entries({ item_name: 'M5 bolts', product_link: 'https://example.com/a', part_number: 'P-1', quantity: '2', unit_price: price })) await page.fill(`tr[data-index="0"] [data-ifield="${k}"]`, v);
}
const send = (page, how) => page.locator(`[data-submit="${how}"]`).click();
const formError = (page) => page.locator('.alert-error').first();

test.beforeEach(async ({ page }) => {
  await watch(page);
  page.on('dialog', (d) => d.accept());
});

test('orders: Submit after a lost answer submits, with the changes, once; also after a reload', async ({ page }) => {
  test.setTimeout(120000);
  await signUp(page, { name: 'Lena Lead', email: 'lena@ufl.edu', password }, ['member']);

  await typeOrder(page, 'Draft first');
  await lost(page, 'save_request_once');
  await send(page, 'draft');
  await expect(formError(page)).toContainText("won't be saved twice");
  await expect(formError(page)).not.toContainText(NEVER);
  await net(page, {});
  await page.fill('tr[data-index="0"] [data-ifield="unit_price"]', '99');
  await send(page, 'submit');
  await expect(page.locator('.os-toast')).toContainText('submitted for approval');
  expect(await orders(page, 'Draft first')).toEqual([{ status: 'Submitted', total: 198 }]);

  await typeOrder(page, 'Reloaded');
  await lost(page, 'save_request_once');
  await send(page, 'submit');
  await expect(formError(page)).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-kept]')).toContainText('It may be saved already');
  await send(page, 'submit');
  await expect(page.locator('.os-toast')).toContainText('submitted for approval');
  expect(await orders(page, 'Reloaded')).toEqual([{ status: 'Submitted', total: 20 }]);

  await typeOrder(page, 'Changed too late');
  await expect(page.locator('[data-kept]')).toHaveCount(0);   // the last one is finished with
  await lost(page, 'save_request_once');
  await send(page, 'submit');
  await expect(formError(page)).toBeVisible();
  await net(page, {});
  await page.fill('tr[data-index="0"] [data-ifield="unit_price"]', '99');
  await send(page, 'submit');
  await expect(formError(page)).toContainText('already submitted on an earlier try, without your last changes');
  await page.locator('[data-saved-request]').click();
  await expect(page.locator('h1')).toContainText('Changed too late');
  expect(await orders(page, 'Changed too late')).toEqual([{ status: 'Submitted', total: 20 }]);
});

test('a purchase, a comment and a sponsor note tried again are saved once', async ({ page }) => {
  test.setTimeout(150000);
  await signUp(page, { name: 'Tia Treasurer', email: 'tia@ufl.edu', password }, ['member', 'treasurer', 'admin']);
  const bodies = async (table, where = 'true') => (await sql(page, `select body from ${table} where ${where} order by created_at`)).map((r) => r.body);

  // a purchase, with its cost put right before the second try
  await open(page, '/finances/', '.fin-tabs');
  const dialog = page.locator('dialog[open]');
  const buy = async (what, cost) => {
    await expect(async () => {   // (the page is drawn again after a save)
      if (!(await page.locator('#ap-what').count())) await page.locator('.os-create-btn').click({ timeout: 2000 });
      await expect(page.locator('#ap-what')).toBeVisible({ timeout: 1000 });
    }).toPass();
    await page.fill('#ap-what', what); await page.fill('#ap-cost', cost);
  };
  const bought = () => sql(page, `select description, amount::float8 as amount from finance_purchases order by created_at`);
  await buy('Battery wire', '25');
  await lost(page, 'save_purchase_checked');
  await dialog.locator('[type="submit"]').click();
  await expect(dialog.locator('.alert-error')).toContainText("won't be saved twice");
  await expect(dialog.locator('.alert-error')).not.toContainText(NEVER);
  await net(page, {});
  await page.fill('#ap-cost', '26');
  await dialog.locator('[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  expect(await bought()).toEqual([{ description: 'Battery wire', amount: 26 }]);
  // closed after a lost answer: something else typed in a new window is another purchase
  await buy('Glue', '5');
  await lost(page, 'save_purchase_checked');
  await dialog.locator('[type="submit"]').click();
  await expect(dialog.locator('.alert-error')).toBeVisible();
  await dialog.locator('[data-pick-cancel]').click();
  await answer(page);   // it's filled in: it asks first
  await net(page, {});
  await buy('Tape', '7');
  await lost(page, 'save_purchase_checked');   // its own first try is lost too: still not the first window's purchase
  await dialog.locator('[type="submit"]').click();
  await expect(dialog.locator('.alert-error')).toBeVisible();
  await net(page, {});
  await dialog.locator('[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  expect((await bought()).map((p) => p.description)).toEqual(['Battery wire', 'Glue', 'Tape']);

  // a Workbench comment: tried again, and posted after a reload while it was on its way
  const key = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const c = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
    const { id } = await c('pm_save_project', { p_id: null, p: { key: 'TYP', name: 'Chassis' } });
    const [{ id: type }] = await window.fakeSql(`select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [id]);
    return (await c('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: id, type_id: type, title: 'Weld' } })).key;
  });
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/item/${key}`, '[data-comment] .rt-area');
  const write = async (form, text) => { await page.locator(`${form} .rt-area`).click(); await page.keyboard.type(text); };
  const post = (form) => page.locator(`${form} [type="submit"]`).click();
  await write('[data-comment]', 'one');
  await lost(page, 'pm_comment');
  await post('[data-comment]');
  await expect(page.locator('.os-toast')).toContainText("won't be saved twice");
  await net(page, {});
  await post('[data-comment]');
  await expect(page.locator('[data-comment] .rt-area')).toHaveText('');
  await write('[data-comment]', 'two');
  await lost(page, 'pm_comment');
  await post('[data-comment]');
  await expect(page.locator('.os-toast')).toContainText("won't be saved twice");
  await page.reload();
  await expect(page.locator('[data-comment] .rt-area')).toHaveText('two');
  await post('[data-comment]');
  await expect(page.locator('[data-comment] .rt-area')).toHaveText('');
  expect(await bodies('pm_comments')).toEqual(['one', 'two']);
  // changed before the second try: the first is posted, and what's in the box now stays there and is said not to be
  await write('[data-comment]', 'three');
  await lost(page, 'pm_comment');
  await post('[data-comment]');
  await expect(page.locator('.os-toast')).toContainText("won't be saved twice");
  await net(page, {});
  await write('[data-comment]', ' and more');
  await post('[data-comment]');
  await expect(page.locator('.os-toast')).toContainText('Your first try was saved after all');
  await expect(page.locator('[data-comment] .rt-area')).toContainText('and more');
  expect(await bodies('pm_comments')).toEqual(['one', 'two', 'three']);

  // a comment on a request, and a sponsor note
  const [{ request_number: number }] = await sql(page, `insert into requests (title, status, season, request_number, requester, subsystem, priority) values ('Bolts', 'Submitted', current_season(), 'SG-900', 'x', '', '') returning request_number`);
  await page.goto('about:blank');
  await open(page, `/orders/#/requests/${number}`, '[data-comment-form] .rt-area');
  await write('[data-comment-form]', 'Which size?');
  await lost(page, 'os_add_comment');
  await post('[data-comment-form]');
  await expect(page.locator('.os-comment-error')).toContainText("won't be saved twice");
  await net(page, {});
  await post('[data-comment-form]');
  await expect(page.locator('[data-comment-form] .rt-area')).toHaveText('');
  expect(await bodies('os_comments')).toEqual(['Which size?']);

  const [{ id }] = await sql(page, `insert into sponsor_cards (name, stage, season) values ('Ford', 'contacted', current_season()) returning id`);
  await page.goto('about:blank');
  await open(page, `/sponsors/#/sponsors/${id}`, '#comment-form .rt-area');
  await write('#comment-form', 'Called Jane');
  await lost(page, 'add_sponsor_comment');
  await post('#comment-form');
  await expect(page.locator('#card-errors')).toContainText("won't be saved twice");
  await net(page, {});
  await post('#comment-form');
  await expect(page.locator('#comment-form .rt-area')).toHaveText('');
  expect(await bodies('sponsor_activity', `kind = 'comment'`)).toEqual(['Called Jane']);
});

test('Restock and "Order again": another window makes another draft, and never changes the first one', async ({ page }) => {
  test.setTimeout(120000);
  await signUp(page, { name: 'Lena Lead', email: 'lena@ufl.edu', password }, ['member', 'admin']);
  const drafts = async () => (await sql(page, `select r.title, string_agg(i.item_name, ', ') as items from requests r join request_items i on i.request_id = r.id where r.status = 'Draft' group by r.id, r.title, r.created_at order by r.created_at`)).map((r) => `${r.title}: ${r.items}`);
  const dialog = page.locator('dialog[open]');

  await open(page, '/inventory/', '#app');
  const restock = async (sku, name) => {
    const [item] = await sql(page, `insert into inventory_items (sku, name) values ($1, $2) returning id, sku, name, mpn, unit`, [sku, name]);
    await page.evaluate(async (x) => { (await import('/orders/js/views/inventory/restock.js')).confirmRestock([{ ...x, available: 0, reorder_point: 5, reorder_qty: 5 }]); }, item);
  };
  const make = () => dialog.locator('[type="submit"]').click();
  await restock('BOLT-1', 'Bolts');
  await lost(page, 'save_request_once');
  await make();
  await expect(dialog).toContainText("won't be saved twice");
  await dialog.locator('button', { hasText: 'Cancel' }).click();
  await net(page, {});
  await restock('NUT-1', 'Nuts');
  await lost(page, 'save_request_once');
  await make();
  await expect(dialog).toContainText("won't be saved twice");
  await net(page, {});
  await make();   // the same window again: the same draft
  await expect(dialog).toHaveCount(0);
  expect(await drafts()).toEqual(['Restock: Bolts: Bolts', 'Restock: Nuts: Nuts']);

  // Somebody who may not receive parts can't tie the draft to Inventory: that isn't tried, and they aren't warned about it
  const tried = [];
  page.on('request', (r) => r.url().endsWith('/__fake/sql') && /inventory_link_order_line/.test(r.postData()) && tried.push(r.postData()));
  const said = async (sku, name) => {
    const [item] = await sql(page, `insert into inventory_items (sku, name) values ($1, $2) returning id, sku, name, mpn, unit`, [sku, name]);
    const html = page.evaluate(async (x) => (await import('/orders/js/views/inventory/restock.js')).confirmRestock([{ ...x, available: 0, reorder_point: 5, reorder_qty: 5 }]), item);
    await make();
    return html;
  };
  expect(await said('PIN-1', 'Pins')).not.toContain("couldn't be linked");
  expect(tried.length).toBeGreaterThan(0);
  await sql(page, `delete from profile_roles where role = 'admin'`);
  await page.reload();
  await open(page, '/inventory/', '#app');
  tried.length = 0;
  const html = await said('CLIP-1', 'Clips');
  expect(html).toContain('Draft request made');
  expect(html).not.toContain("couldn't be linked");
  expect(tried).toEqual([]);
  expect((await drafts()).at(-1)).toBe('Restock: Clips: Clips');
  await sql(page, `insert into profile_roles (user_id, role) select id, 'admin' from profiles where email = 'lena@ufl.edu'`);
  await page.reload();
  await open(page, '/inventory/', '#app');

  await sql(page, `delete from requests`);
  await typeOrder(page, 'Monthly');
  await send(page, 'submit');
  await expect(page.locator('.os-toast')).toContainText('submitted for approval');
  const [{ request_number: number }] = await sql(page, `select request_number from requests`);
  const again = async (title) => {
    await page.goto('about:blank');
    await open(page, `/orders/#/requests/${number}/again`, '#f-title');
    await page.fill('#f-title', title);
    await page.fill('#f-needed_by', '2027-03-01');
  };
  await again('First copy');
  await lost(page, 'save_request_once');
  await send(page, 'draft');
  await expect(formError(page)).toBeVisible();
  await again('Second copy');
  await send(page, 'draft');
  await expect(page.locator('h1')).toContainText('Second copy');
  expect(await drafts()).toEqual(['First copy: M5 bolts', 'Second copy: M5 bolts']);
});

test('an evaluation: words that were not saved come back after a reload or an ended sign-in, only for whoever typed them', async ({ page }) => {
  test.setTimeout(120000);
  const id = '00000000-0000-4000-8000-00000000c005';
  const other = { name: 'Ola Other', email: 'ola@ufl.edu', password };
  const mo = { name: 'Mo Member', email: 'mo@ufl.edu', password };
  await signUp(page, other, ['member', 'admin']);
  await page.evaluate(async () => (await import('/orders/js/supabase.js')).supabase.auth.signOut());
  await signUp(page, mo, ['member', 'ce']);
  await sql(page, `with t as (select id, label, rubric from eval_templates where track_id = 'master' order by created_at desc limit 1), s as (select settings s from eval_types where id = 'member')
    insert into evals (id, template_id, template_label, rubric, member_name, semester, evaluator_id, input_ids, status, kind, type_id, type_settings)
    select $1::uuid, t.id, t.label, t.rubric, 'Eve Three', 'Fall 2026', (select id from profiles where email = 'mo@ufl.edu'), '{}', 'draft', 'ce', 'member', s.s from t, s`, [id]);
  const area = page.locator('.sheets textarea[data-box]').first();
  const kept = () => page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('onesolar:draft:') && k.includes(':eval:')).length);
  const inDatabase = async (word) => JSON.stringify(await sql(page, `select answers from evals where id = $1`, [id])).includes(word);
  const signIn = async (who) => { await page.fill('#siEmail', who.email); await page.fill('#siPass', password); await page.click('#siGo'); };
  await page.goto('about:blank');
  await open(page, `/evals/?fake#/evals/${id}`, '.sheets textarea[data-box]');

  await net(page, { eval_save: 'drop' });
  await area.click();
  await page.keyboard.type('Alpha');
  await expect(page.locator('#saveState')).toContainText('No answer from one.solar. Trying again');
  await page.reload();
  await expect(area).toHaveValue('Alpha');
  await expect(page.locator('#saveState')).toHaveText('· All changes saved');
  expect(await inDatabase('Alpha')).toBe(true);
  expect(await kept()).toBe(0);   // gone once it's saved

  const expire = () => page.evaluate(async () => (await import('/orders/js/supabase.js')).supabase.auth.signOut());
  await net(page, { eval_save: 'drop' });
  await area.press('End');
  await page.keyboard.type(' Bravo');
  await expect(page.locator('#saveState')).toContainText('No answer');
  await expire();
  await signIn(mo);
  await expect(area).toHaveValue('Alpha Bravo');
  await net(page, {});
  await expect.poll(() => inDatabase('Bravo')).toBe(true);
  await expect.poll(kept).toBe(0);

  // changed elsewhere, then shared, before the words were saved: nothing is replaced, and they're shown to copy
  const answers = async () => Object.values((await sql(page, `select answers from evals where id = $1`, [id]))[0].answers);
  const left = page.locator('#evLeft');
  await net(page, { eval_save: 'drop' });
  await area.press('End');
  await page.keyboard.type(' Delta');
  await expect(page.locator('#saveState')).toContainText('No answer');
  await sql(page, `update evals set answers = (select jsonb_object_agg(key, 'Theirs') from jsonb_each(answers)) where id = $1`, [id]);
  await page.reload();
  await expect(left).toContainText('Alpha Bravo Delta');
  await expect(left).toContainText('nothing was replaced');
  await expect(area).toHaveValue('Theirs');
  await net(page, { eval_save: 'drop' });
  await area.press('End');
  await page.keyboard.type(' Echo');
  await expect(page.locator('#saveState')).toContainText('No answer');
  await sql(page, `update evals set status = 'shared', shared_at = now() where id = $1`, [id]);
  await page.reload();
  await expect(left).toContainText('Theirs Echo');
  await expect(left).toContainText('Alpha Bravo Delta');
  await expect(area).toHaveCount(0);
  expect(await answers()).toEqual(['Theirs']);
  await left.locator('[data-act="leftDrop"]').click();
  await expect(left).toHaveCount(0);
  await sql(page, `update evals set status = 'draft', shared_at = null where id = $1`, [id]);
  await page.reload();
  await expect(area).toHaveValue('Theirs');
  await expect(left).toHaveCount(0);

  // someone else signs in here: they never see it, and it's gone
  await net(page, { eval_save: 'drop' });
  await area.press('End');
  await page.keyboard.type(' Charlie');
  await expect.poll(kept).toBe(1);
  await expire();
  await signIn(other);
  await expect(page.locator('#tabs')).toBeVisible();
  expect(await kept()).toBe(0);
  await expect(page.locator('body')).not.toContainText('Charlie');
});
