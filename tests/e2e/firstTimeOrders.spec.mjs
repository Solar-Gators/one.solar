/**
 * What people who saw Orders and Inventory for the first time got stuck on (179 and its pages): answering a request that was sent
 * back, cancelling before it's ordered, who pays them back, and in Inventory what is on order, what "Used 1" counts for and what is
 * ticked when a box is put away. Fake backend; everything is made up.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const on = (n) => `((now() at time zone 'America/New_York')::date + ${Number(n)})`;
async function person(page, name, ...roles) {
  const id = crypto.randomUUID();
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, 'fake', jsonb_build_object('full_name', $3::text))`, [id, `${id}@ufl.edu`, name]);
  await sql(page, 'delete from profile_roles where user_id = $1', [id]);
  for (const r of roles) await sql(page, 'insert into profile_roles (user_id, role) values ($1, $2)', [id, r]);
  return id;
}
/** items: [name, how many, price, came?] */
async function request(page, me, ce, n, title, status, items, { asked = '', paid = false } = {}) {
  const [{ id }] = await sql(page, `insert into requests (request_number, title, status, season, requester, created_by, subsystem, priority, needed_by, justification, approval_plan, already_paid, paid_by, paid_by_name, paid_on)
    values ($1, $2, $3, (select value ->> 'season' from app_settings where key = 'general'), 'Mel Member', $4, 'Battery', 'Normal', ${on(9)}, 'For the pack.', '{"type":"any"}', $5, $6, $7, ${paid ? on(-4) : 'null'}) returning id`,
  [`SG27-${n}`, title, status, me, paid, paid ? me : null, paid ? 'Mel Member' : '']);
  for (const [i, [name, q, p, came]] of items.entries()) await sql(page, `insert into request_items (request_id, position, item_name, quantity, unit_price, vendor, arrived_on) values ($1, $2, $3, $4, $5, 'Digi-Key', ${came ? on(-1) : 'null'})`, [id, i, name, q, p]);
  await sql(page, `insert into request_events (request_id, kind, actor_id, actor_name, snapshot) values ($1, 'submitted', $2, 'Mel Member', request_snapshot($1))`, [id, me]);
  await sql(page, 'insert into approvals (request_id, approver_id, approver, decision, comment) values ($1, $2, $3, $4, $5)', [id, ce, 'Blake Rowan', asked ? 'request_changes' : 'approve', asked]);
  if (status === 'Ordered') await sql(page, `insert into order_information (request_id, order_date, department_order_number) values ($1, ${on(-5)}, '6046')`, [id]);
  return id;
}
async function team(page, email) {
  await signUp(page, { name: 'Mel Member', email, password: 'fake-only-first-pass-1' }, ['member']);
  const [{ id: me }] = await sql(page, 'select id from profiles where email = $1', [email]);
  const ce = await person(page, 'Blake Rowan', 'ce', 'member');
  await person(page, 'Camila Castellano', 'treasurer', 'member');
  await sql(page, `with d as (insert into org_divisions (name, sort) values ('Energy', 90) returning id), s as (insert into org_subsystems (division_id, name, sort) select id, 'Battery', 1 from d returning id, division_id)
    insert into person_org (user_id, division_id, subsystem_id, main) select $1, division_id, id, true from s`, [me]);
  await page.reload();   // the names are read once
  return { me, ce };
}

test('my own request: answered and sent again, cancelled before it is ordered, and who pays me back', async ({ page }) => {
  test.setTimeout(180000);
  const problems = await watch(page);
  const { me, ce } = await team(page, 'mel-first@ufl.edu');
  const back = await request(page, me, ce, 901, 'Copper bar', 'Changes Requested', [['Copper bar, 3 mm', 4, 33]], { asked: 'Do we need four?' });
  const ok = await request(page, me, ce, 902, 'Hall sensors', 'Approved', [['Hall sensor', 4, 28]]);
  await request(page, me, ce, 903, 'Cell spacers', 'Ordered', [['Cell spacers', 40, 0.6]]);
  await request(page, me, ce, 904, 'Zip ties', 'Received', [['Zip ties', 1, 42.18]], { paid: true });

  // from the form ("Fix it" leads there) to the answer
  const next = page.locator('[data-next-words]');
  await open(page, '/orders/#/requests/SG27-901/edit', '#f-title');
  await page.getByRole('link', { name: 'Answer and send it again' }).click();
  await expect(next).toContainText('Do we need four?');
  await expect(page.locator('#app .btn-primary:visible')).toHaveText(['Answer and send again', 'Comment']);   // Comment is drawn plain beside it (styles.css)
  await page.getByRole('button', { name: 'Answer and send again' }).click();
  await expect(page.locator('#answer-form')).toContainText('Write your answer first.');
  await page.getByLabel('Your answer').fill('Two do it, two are spares.');
  await page.getByRole('button', { name: 'Answer and send again' }).click();
  await expect(next).toContainText('Mel Member: “Two do it, two are spares.”');
  await expect(next).toContainText('Do we need four?');
  await expect(page.locator('#answer-form')).toHaveCount(0);
  await expect(page.locator('#activity')).toContainText('Two do it, two are spares.');
  expect((await sql(page, `select r.status, (select count(*)::int from os_mentions m join os_comments c on c.id = m.comment_id where c.ref_id = r.id and m.user_id = $2) n from requests r where r.id = $1`, [back, ce]))[0]).toEqual({ status: 'Submitted', n: 1 });
  await expect(page.getByRole('button', { name: 'Withdraw request' })).toBeVisible();

  // approved: a reason, then it's cancelled; nothing to put it back with
  await open(page, '/orders/#/requests/SG27-902', '.cancel-order');
  await page.locator('.cancel-order summary').click();
  await page.getByRole('button', { name: 'Cancel this request' }).click();
  await expect(page.locator('#action-errors')).toContainText('so the Treasurer knows');
  await page.getByLabel('Why is it cancelled?').fill('A sponsor gave us some');
  await page.getByRole('button', { name: 'Cancel this request' }).click();
  await expect(page.locator('.ask-dialog')).toContainText('whoever approved it and the Treasurer are told why');
  await page.locator('.ask-dialog [data-ask-ok]').click();
  await expect(next).toContainText('A sponsor gave us some');
  await expect(page.locator('#restore-request')).toHaveCount(0);
  expect((await sql(page, 'select status from requests where id = $1', [ok]))[0].status).toBe('Cancelled');

  // it goes to the department while the box is open: no button any more, and whom to ask; the step isn't named
  const late = await request(page, me, ce, 905, 'Fuse holders', 'Approved', [['Fuse holder', 4, 6]]);
  await open(page, '/orders/#/requests/SG27-905', '.cancel-order');
  await page.locator('.cancel-order summary').click();
  await page.getByLabel('Why is it cancelled?').fill('We found some');
  await sql(page, `insert into finance_purchases (request_id, season, dept_status) select id, season, 'sent' from requests where id = $1`, [late]);
  await page.getByRole('button', { name: 'Cancel this request' }).click();
  await page.locator('.ask-dialog [data-ask-ok]').click();
  await expect(page.locator('.action-card')).toHaveText(/^\s*Ready to order\s*It's already with the department\. To stop it, ask Camila Castellano, the Treasurer\.\s*$/);
  await expect(page.locator('#cancel-form')).toHaveCount(0);
  expect((await sql(page, 'select status from requests where id = $1', [late]))[0].status).toBe('Approved');

  // a newer question came while I was writing: it's shown first, and my words are still in the box. From an earlier season: its new number
  const twice = await request(page, me, ce, 906, 'Ring lugs', 'Changes Requested', [['Ring lug', 20, 1]], { asked: 'Which size?' });
  await sql(page, `update requests set season = '2020-2021' where id = $1`, [twice]);
  await open(page, '/orders/#/requests/SG27-906', '#answer-form');
  await page.getByLabel('Your answer').fill('M5, tinned.');
  await sql(page, `insert into approvals (request_id, approver_id, approver, decision, comment) values ($1, $2, 'Blake Rowan', 'request_changes', 'And which color?')`, [twice, ce]);
  await page.getByRole('button', { name: 'Answer and send again' }).click();
  await expect(page.locator('.os-toast')).toContainText("There's a new question. Read it first.");
  await expect(next).toContainText('And which color?');
  await expect(page.getByLabel('Your answer')).toHaveValue('M5, tinned.');
  await page.getByRole('button', { name: 'Answer and send again' }).click();
  await expect(page.locator('#answer-form')).toHaveCount(0);
  const [{ n: now }] = await sql(page, 'select request_number n from requests where id = $1', [twice]);
  expect(now).not.toBe('SG27-906');
  await expect(page.locator('.os-toast').last()).toContainText(`SG27-906 is sent again, with your answer. It's ${now} now.`);

  // ordered: too late, and no button
  await open(page, '/orders/#/requests/SG27-903', '#here-card');
  await expect(page.locator('.action-card')).toContainText("It's ordered, so it's too late to cancel it.");
  await expect(page.locator('#cancel-form')).toHaveCount(0);

  await open(page, '/orders/#/requests/SG27-904', '#pay-card');
  await expect(next).toContainText('Camila Castellano, the Treasurer, gets the department to pay you back. The department takes a while. You have nothing else to do. Questions? Ask Camila.');
  expect(problems).toEqual([]);
});

/** The page's own reads and writes: slow(ms) for each function, or refused. */
const net = (page) => page.evaluate(async () => {
  const { supabase } = await import('/orders/js/supabase.js');
  const rpc = supabase.rpc.bind(supabase);
  window.__net = { wait: {}, fail: {} };   // fail: { function: how many calls go through first }
  supabase.rpc = async (fn, args) => {
    if (window.__net.wait[fn]) await new Promise((r) => setTimeout(r, window.__net.wait[fn]));
    if (fn in window.__net.fail && window.__net.fail[fn]-- <= 0) return { data: null, error: { message: 'No connection.' } };
    return rpc(fn, args);
  };
});

test('"Used 1", then Change: only a saved change changes anything, and the number is the one in the database', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await team(page, 'mel-count@ufl.edu');
  await sql(page, 'delete from inventory_items');
  await sql(page, 'delete from inventory_locations');
  await sql(page, `insert into inventory_locations (code, name) values ('A', 'Cabinet A')`);
  await sql(page, `insert into inventory_items (sku, name, unit, default_location_id) select 'P2', 'M6 nuts', 'ea', id from inventory_locations`);
  await sql(page, `insert into inventory_stock (item_id, location_id, status, qty) select id, default_location_id, 'available', 40 from inventory_items`);
  await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
  await net(page);
  const one = page.getByRole('button', { name: 'Used one M6 nuts' }), notice = page.locator('.os-toast'), dialog = page.locator('dialog.inv-dialog');
  const change = async () => { await notice.getByRole('button', { name: 'Change' }).click(); await expect(dialog).toBeVisible(); };
  const uses = async () => Object.fromEntries((await sql(page, `select coalesce(s.name, 'General shop') as what, sum(-m.qty)::float8 as n from inventory_movements m left join org_subsystems s on s.id = m.subsystem_id
    where m.kind = 'consume' group by 1 having sum(m.qty) <> 0`)).map((r) => [r.what, r.n]));
  /** On the page, in the notice when it says one, and in the database. */
  const left = async (n) => {
    await expect(page.locator('.shelf-count strong')).toHaveText(String(n));
    await expect.poll(async () => Number((await sql(page, 'select sum(qty) q from inventory_stock'))[0].q)).toBe(n);
    await expect(page.locator('.shelf-count strong')).toHaveText(String(n));
  };

  // closed in each of the ways: the count goes on, and one Undo is for all of them
  await one.click();
  await change();
  await dialog.locator('[data-cancel]').click();
  await expect(notice).toContainText('Used 1 × M6 nuts, for General shop. 39 now.');
  await one.click();
  await expect(notice).toContainText('Used 2 × M6 nuts, for General shop. 38 now.');
  await change();
  await page.keyboard.press('Escape');
  await expect(notice).toContainText('Used 2 × M6 nuts');
  for (let i = 0; i < 4; i++) await one.click();
  await expect(notice).toContainText('Used 6 × M6 nuts, for General shop. 34 now.');
  await left(34);
  expect(await uses()).toEqual({ 'General shop': 6 });
  await change();
  await dialog.locator('[data-cancel]').click();
  await notice.getByRole('button', { name: 'Undo' }).click();
  await expect(notice).toContainText('Undone: M6 nuts');
  await left(40);
  expect(await uses()).toEqual({});

  // tapped quickly while the first is still being saved, and Change at once
  await page.evaluate(() => (window.__net.wait = { inventory_consume: 400 }));
  for (let i = 0; i < 3; i++) await one.click();
  await change();
  await dialog.locator('[data-submit]').click();
  await expect(notice).toContainText('3 × M6 nuts used, for Battery.', { timeout: 15000 });
  await left(37);
  expect(await uses()).toEqual({ Battery: 3 });
  // a real change has its Undo too; what is tapped while it runs counts, and is shown
  await page.evaluate(() => (window.__net.wait = { inventory_reverse: 500, inventory_overview: 500 }));
  await notice.getByRole('button', { name: 'Undo' }).click();
  await one.click();
  await page.waitForTimeout(700);
  await one.click();
  await expect.poll(uses, { timeout: 15000 }).toEqual({ 'General shop': 2 });
  await left(38);
  await page.evaluate(() => (window.__net.wait = {}));
  await page.waitForTimeout(1500);
  await left(38);

  // a save that fails, before and halfway: closed then, nothing has changed; saved after all, it's right
  await page.reload();
  await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
  await net(page);
  await one.click();
  await one.click();
  await left(36);
  for (const [fn, n] of [['inventory_reverse', 0], ['inventory_reverse', 1], ['inventory_consume', 0]]) {
    await change();
    await page.evaluate(([f, k]) => (window.__net.fail = { [f]: k }), [fn, n]);
    await dialog.locator('[data-submit]').click();
    await expect(dialog.locator('.inv-dialog-error')).toContainText('No connection.');
    await page.evaluate(() => (window.__net.fail = {}));
    await dialog.locator('[data-cancel]').click();
    await expect(notice).toContainText('Used 2 × M6 nuts, for General shop. 36 now.');
    await left(36);
    expect(await uses()).toEqual({ 'General shop': 4 });
  }
  await change();
  await page.evaluate(() => (window.__net.fail = { inventory_consume: 0 }));
  await dialog.locator('[data-submit]').click();
  await expect(dialog.locator('.inv-dialog-error')).toContainText('No connection.');
  await page.evaluate(() => (window.__net.fail = {}));
  await dialog.locator('[data-submit]').click();
  await expect(notice).toContainText('2 × M6 nuts used, for Battery.');
  await left(36);
  expect(await uses()).toEqual({ 'General shop': 2, Battery: 2 });

  // closed while it is being saved: it was saved, and says so
  await one.click();
  await change();
  await page.evaluate(() => (window.__net.wait = { inventory_reverse: 600 }));
  await dialog.locator('[data-submit]').click();
  await page.keyboard.press('Escape');
  await expect(notice).toContainText('1 × M6 nuts used, for Battery.');
  await left(35);
  await notice.getByRole('button', { name: 'Undo' }).click();
  await expect(notice).toContainText('Undone: M6 nuts');
  await left(36);
  expect(await uses()).toEqual({ 'General shop': 2, Battery: 2 });
  expect(problems).toEqual([]);
});

test('Inventory: what is on order, what "Used 1" counts for, my own division, a filled-in draft, and only what came is ticked', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  const { me, ce } = await team(page, 'mel-shelf@ufl.edu');
  await request(page, me, ce, 903, 'Cell spacers for modules', 'Ordered', [['Cell spacers', 40, 0.6], ['Kapton tape', 2, 11]]);
  await sql(page, 'delete from inventory_items');
  await sql(page, 'delete from inventory_locations');
  await sql(page, `insert into inventory_locations (code, name) values ('A', 'Cabinet A')`);
  await sql(page, `insert into inventory_items (sku, name, unit, reorder_point, default_location_id) select v.sku, v.name, 'ea', 3, l.id from (values ('P1', 'Epoxy resin'), ('P2', 'M5 nuts')) v(sku, name), inventory_locations l`);
  await sql(page, `insert into inventory_stock (item_id, location_id, status, qty) select id, default_location_id, 'available', case sku when 'P1' then 1 else 12 end from inventory_items`);

  await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
  await page.fill('[data-q]', 'cell spacers');
  const found = page.locator('.shelf-ordered');
  await expect(found).toHaveCount(1);
  await expect(found).toContainText(/Cell spacers\s*On order \(SG27-903, .+\)\. Is it here\?/);
  await expect(found.locator('.os-tile')).toHaveCount(1);
  await expect(found.getByRole('link')).toHaveAttribute('href', /orders\/#\/requests\/SG27-903$/);
  await expect(page.locator('.shelf .empty')).toHaveCount(0);
  // the line has another name than its request: any form of the words finds it, the title only shows when nothing else fits
  await request(page, me, ce, 907, 'Pack holders', 'Ordered', [['3D printed cell clip', 40, 0.6]]);
  await page.reload();
  await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
  await page.fill('[data-q]', 'clips cell');
  await expect(found).toContainText(/3D printed cell clip\s*On order \(SG27-907, [^)]+\)\. Is it here\?/);
  await page.fill('[data-q]', 'pack holder');
  await expect(found).toContainText(/3D printed cell clip\s*On order \(SG27-907, [^)]+\), under “Pack holders”\. Is it here\?/);
  await page.fill('[data-q]', 'nothing like it');
  await expect(page.locator('.shelf .empty')).toHaveText('Nothing called "nothing like it".');

  // the shop is for leads only: its logo isn't drawn either
  await sql(page, `insert into app_settings (key, value) values ('layout', '{"leadOnly":["item:vendor"]}') on conflict (key) do update set value = app_settings.value || excluded.value`);
  await page.reload();
  await open(page, '/inventory/#/inventory?show=all', '.shelf-row');
  await page.fill('[data-q]', 'cell spacers');
  await expect(found).toHaveCount(1);
  await expect(found.locator('.os-tile')).toHaveCount(0);

  // twice in a row is one notice, and both move to my subsystem
  await page.locator('[data-view="all"]').click();
  const one = page.getByRole('button', { name: 'Used one M5 nuts' }), notice = page.locator('.os-toast');
  await one.click();
  await one.click();
  await expect(notice).toContainText('Used 2 × M5 nuts, for General shop. 10 now.');
  await notice.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByLabel('CE division')).toHaveValue(/./);
  await expect(page.locator('#att-subsystem option:checked')).toHaveText('Battery');
  await page.locator('dialog [data-submit]').click();
  await expect(notice).toContainText('2 × M5 nuts used, for Battery.');
  expect(await sql(page, `select coalesce(s.name, 'General shop') as what, sum(-m.qty)::float8 as n from inventory_movements m join inventory_items i on i.id = m.item_id left join org_subsystems s on s.id = m.subsystem_id
    where i.sku = 'P2' and m.kind in ('consume', 'return') group by 1 having sum(m.qty) <> 0`)).toEqual([{ what: 'Battery', n: 2 }]);
  expect(Number((await sql(page, `select sum(qty) q from inventory_stock s join inventory_items i on i.id = s.item_id where i.sku = 'P2'`))[0].q)).toBe(10);

  // "Use some" starts with it too, and says what must be filled in
  await sql(page, 'delete from inventory_prefs');
  await page.getByRole('link', { name: 'M5 nuts' }).click();
  await page.locator('[data-act="use"]').first().click();
  await expect(page.locator('#att-subsystem option:checked')).toHaveText('Battery');
  for (const must of ['a-from', 'a-qty', 'att-division']) await expect(page.locator(`label[for="${must}"] .req`)).toHaveCount(1);
  await expect(page.locator('label[for="a-note"] .req')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // the draft knows who asks
  await open(page, '/inventory/#/inventory?show=low', '[data-order]');
  await page.locator('[data-order]').first().click();
  await page.locator('dialog [data-submit]').click();
  await page.locator('[data-made] a').click();
  await expect(page.locator('#f-requester')).toHaveValue('Mel Member');
  await expect(page.locator('#f-subsystem')).toHaveValue('Battery');

  // the vendor's usual time comes without moving what is below it
  await sql(page, `with r as (insert into requests (request_number, title, requester, status, season) select 'OLD-' || g, 'Old', 'x', 'Received', '2025-2026' from generate_series(1, 4) g returning id),
    i as (insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) select id, 0, 'Old part', 'Digi-Key', 1, 1 from r)
    insert into order_information (request_id, order_date, received_date) select id, current_date - 30, current_date - 25 from r`);
  await open(page, '/orders/#/new', '#f-vendor');
  const top = () => page.locator('.vendor-field + *').evaluate((n) => Math.round(n.getBoundingClientRect().top + scrollY));
  const was = await top();
  await page.fill('#f-vendor', 'Digi-Key');
  await page.locator('#f-title').focus();
  await expect(page.locator('#vendor-hint')).toContainText('Usually here about 5 days');
  expect(await top()).toBe(was);

  // putting it away: one of two was marked as here
  await sql(page, `insert into profile_roles (user_id, role) values ($1, 'admin')`, [me]);
  await sql(page, `update request_items set arrived_on = ${on(0)} where item_name = 'Cell spacers'`);
  await page.reload();
  await open(page, '/inventory/#/inventory', '[data-arrived]');
  await page.locator('[data-arrived]').first().click();
  const ticks = page.locator('.arrive-line [data-here]');
  await expect(ticks).toHaveCount(2);
  await expect(ticks.nth(0)).toBeChecked();
  await expect(ticks.nth(1)).not.toBeChecked();
  await page.keyboard.press('Escape');
  await open(page, '/orders/#/requests/SG27-903', '#it-arrived');
  await page.click('#it-arrived');   // "All of it is here"
  await expect(ticks.nth(1)).toBeChecked();
  await page.keyboard.press('Escape');

  // Today, being arranged: the way to the message for everyone
  await open(page, '/', '#edit-open');
  await page.locator('#edit-open').click();
  await expect(page.getByRole('link', { name: 'Banner & messages' })).toHaveAttribute('href', /admin\/#\/admin\/text$/);
  expect(problems).toEqual([]);
});

test('a new request starts with my subsystem when I have exactly one; never over a draft, a copy, or my own choice', async ({ page }) => {
  const problems = await watch(page);
  const { me, ce } = await team(page, 'mel-sub@ufl.edu');
  const list = page.locator('#f-subsystem'), says = page.locator('[data-your-subsystem]');
  const other = await page.evaluate(async () => (await (await import('/orders/js/supabase.js')).supabase.from('app_settings').select('value').eq('key', 'form').single()).data.value.subsystems.find((s) => s !== 'Battery'));
  await open(page, '/orders/#/new', '#f-title');
  await expect(list).toHaveValue('Battery');
  await expect(says).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('onesolar:unfinished-request')))).toEqual([]);   // nothing was started yet
  // my own choice stays, also when I come back to what I started
  await list.selectOption(other);
  await expect(says).toBeHidden();
  await page.fill('#f-title', 'Half filled');
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('onesolar:unfinished-request')).length)).toBe(1);
  await page.reload();
  await expect(page.locator('#f-title')).toHaveValue('Half filled');
  await expect(list).toHaveValue(other);
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('onesolar:unfinished-request')).forEach((k) => localStorage.removeItem(k)));
  // a draft without one, and a copy of an order for another subsystem
  const draft = await request(page, me, ce, 951, 'No subsystem yet', 'Draft', [['Bolt', 1, 1]]);
  await sql(page, `update requests set subsystem = '' where id = $1`, [draft]);
  const old = await request(page, me, ce, 952, 'For someone else', 'Received', [['Bolt', 1, 1]]);
  await sql(page, 'update requests set subsystem = $2 where id = $1', [old, other]);
  await open(page, '/orders/#/requests/SG27-951/edit', '#f-title');
  await expect(list).toHaveValue('');
  await open(page, '/orders/#/requests/SG27-952/again', '#f-title');
  await expect(list).toHaveValue(other);
  // in two: nobody can know which
  await sql(page, `with s as (insert into org_subsystems (division_id, name, sort) select division_id, 'Second one', 2 from org_subsystems where name = 'Battery' returning id, division_id)
    insert into person_org (user_id, division_id, subsystem_id) select $1, division_id, id from s`, [me]);
  await page.goto('about:blank');
  await open(page, '/orders/#/new', '#f-title');
  await expect(list).toHaveValue('');
  await expect(says).toHaveCount(0);
  expect(problems).toEqual([]);
});
