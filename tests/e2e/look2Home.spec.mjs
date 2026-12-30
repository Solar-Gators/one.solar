// More in one look (day-11, 13, 14, 15, 17): the week with its answers on Today, Updates with one row for each thing, Search by kind with how each
// one is doing, a part's page with its last 30 days, and Count a shelf with one press for each thing.
//
//   PW_PORT=5281 npx playwright test look2Home
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const pw = ['l2', 'fake', 'e2e', 'look'].join('-');
const LEE = { name: 'Lee Example', email: 'l2-lee@ufl.edu', password: pw };
const MEL = { name: 'Mel Example', email: 'l2-mel@ufl.edu', password: pw };
const SAM = { name: 'Sam Example', email: 'l2-sam@ufl.edu', password: pw };
const id = async (page, who) => (await sql(page, 'select id from profiles where email = $1', [who.email]))[0].id;
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('your week: who is coming, and your answer in one press', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, SAM, ['member']);
  await signOut(page);
  await signUp(page, MEL, ['member']);
  const [mel, sam] = [await id(page, MEL), await id(page, SAM)];
  const [ev] = await sql(page, `insert into ev_events (title, starts_at, ends_at, location, ask_rsvp) values ('Pack work session', now() + interval '26 hours', now() + interval '28 hours', 'Shop', true) returning id`);
  for (const who of [mel, sam]) await sql(page, 'insert into ev_invitees (event_id, user_id) values ($1, $2) on conflict do nothing', [ev.id, who]);
  await sql(page, `insert into ev_rsvps (event_id, user_id, answer) values ($1, $2, 'yes')`, [ev.id, sam]);
  await open(page, '/', '.week-days');
  await expect(page.locator('.week-day')).toHaveCount(7);
  const row = page.locator('.week-events li', { hasText: 'Pack work session' });
  await expect(row.locator('.week-faces')).toHaveAttribute('aria-label', /Sam Example/);
  await expect(page.locator('#inbox .today-title', { hasText: 'Pack work session' })).toHaveCount(0);   // only in the week
  await row.getByRole('button', { name: /I'm coming/ }).click();
  await expect(row.locator('.week-said')).toBeVisible();
  const answers = () => sql(page, 'select answer from ev_rsvps where event_id = $1 and user_id = $2', [ev.id, mel]);
  await expect.poll(answers).toEqual([{ answer: 'yes' }]);
  await page.locator('.os-toast-undo').last().click();
  await expect(row.getByRole('button', { name: /I'm coming/ })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await wide(page)).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});

test('Search: by kind, each with how it is doing; before typing, what you opened last', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, LEE, ['member', 'admin']);
  await sql(page, `insert into requests (request_number, title, status, season, requester) select 'SG27-611', 'Zeta bar', 'Ordered', value ->> 'season', 'Lee Example' from app_settings where key = 'general'`);
  const [part] = await sql(page, `insert into inventory_items (sku, name, unit, reorder_point) values ('Z-1', 'Zeta clip', 'ea', 4) returning id`);
  await sql(page, `insert into ev_events (title, starts_at, ends_at, created_by) values ('Zeta review', now() + interval '50 hours', now() + interval '51 hours', $1)`, [await id(page, LEE)]);
  await open(page, '/orders/#/requests/SG27-611', 'h1');
  await expect(page.locator('h1')).toContainText('Zeta bar');
  await page.keyboard.press('Control+k');
  const pal = page.locator('.os-pal');
  await expect(pal.locator('.os-pal-group').first()).toHaveText('Visited last');
  await expect(pal.locator('.os-pal-row').first()).toContainText('Zeta bar');
  await pal.locator('input').fill('zeta');
  await expect(pal.locator('.os-pal-group')).toHaveText(['Requests', 'Parts', 'Events']);
  await expect(pal.locator('mark')).toHaveText(['Zeta', 'Zeta', 'Zeta']);
  const row = (words) => pal.locator('.os-pal-row', { hasText: words });
  await expect(row('Zeta bar')).toContainText('Ordered');
  await expect(row('Zeta bar').locator('.os-track')).toBeVisible();
  await expect(row('Zeta clip')).toContainText('Out');
  await expect(row('Zeta review').locator('.os-date')).toBeVisible();
  await row('Zeta clip').click();
  await expect(page).toHaveURL(new RegExp(`/inventory/items/${part.id}$`));
  expect(problems).toEqual([]);
});

test('a part: how much is left, how fast it goes, and which subsystems used it', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, LEE, ['member', 'admin']);
  await sql(page, `do $$ declare it uuid; loc uuid; d uuid; s uuid; o uuid; x record; begin
    insert into inventory_locations (code, name) values ('CAB-A', 'Cabinet A') returning id into loc;
    insert into inventory_items (sku, name, unit, reorder_point, default_location_id, created_at) values ('S-1', 'Socket screw', 'ea', 100, loc, now() - interval '90 days') returning id into it;
    insert into inventory_stock (item_id, location_id, qty) values (it, loc, 190);
    insert into org_divisions (name) values ('Example division') returning id into d;
    insert into org_subsystems (division_id, name) values (d, 'Example Pack') returning id into s;
    for x in select * from (values (90, 20), (40, 10), (20, 2)) v(n, ago) loop
      o := gen_random_uuid();
      insert into inventory_ops (id, kind, item_id, actor_name) values (o, 'consume', it, 'Mel Example');
      insert into inventory_movements (op_id, kind, item_id, location_id, status, qty, use_for, division_id, subsystem_id, division_name, subsystem_name, occurred_on, actor_name)
        values (o, 'consume', it, loc, 'available', -x.n, 'subsystem', d, s, 'Example division', 'Example Pack', (now() at time zone 'America/New_York')::date - x.ago, 'Mel Example');
    end loop; end $$`);
  const [{ id: part }] = await sql(page, `select id from inventory_items where sku = 'S-1'`);
  await open(page, `/inventory/#/inventory/items/${part}`, '.part-now');
  await expect(page.locator('.part-now')).toContainText('190 left');
  await expect(page.locator('.part-pace')).toHaveText('At this pace it is down to 100 in about 18 days');
  await expect(page.locator('.part-chart')).toHaveAttribute('aria-label', /^340 on .+, 190 today\. Keep 100$/);
  await expect(page.locator('.part-used')).toContainText('150 in 30 days');
  await expect(page.locator('.part-used li')).toHaveText([/Example Pack\s*150/]);
  await expect(page.locator('.part-used')).not.toContainText('Mel');
  await expect(page.locator('.part-n')).toHaveText(['−20', '−40', '−90']);
  await expect(page.locator('main .btn-primary:visible')).toHaveCount(2);   // Use some, and Comment, which is white while the first one shows
  await expect(page.locator('.meta-grid')).toBeHidden();
  await page.getByText('Details, label and suppliers').click();
  await expect(page.locator('.meta-grid')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await wide(page)).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});

test('count a shelf: Still, − and +, what costs a lot, and it stays counted', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, LEE, ['member', 'admin']);
  await sql(page, `do $$ declare loc uuid; it uuid; x record; begin
    insert into inventory_locations (code, name) values ('CAB-A', 'Cabinet A') returning id into loc;
    for x in select * from (values ('Tape', 3, 2), ('Glue', 5, 4), ('Motor', 1, 900)) v(name, n, cost) loop
      insert into inventory_items (sku, name, unit, unit_cost, default_location_id, created_at) values (upper(x.name), x.name, 'ea', x.cost, loc, now() - interval '90 days') returning id into it;
      insert into inventory_stock (item_id, location_id, qty) values (it, loc, x.n);
    end loop; end $$`);
  const left = page.locator('[data-left]');
  const row = (name) => page.locator('.count-row', { hasText: name });
  const have = async () => Object.fromEntries((await sql(page, `select i.name, sum(s.qty)::float8 q from inventory_items i join inventory_stock s on s.item_id = i.id group by i.name`)).map((r) => [r.name, r.q]));
  const go = async () => {
    await open(page, '/inventory/#/inventory/first-count', '[data-shelf]');
    await page.locator('[data-shelf]', { hasText: 'Cabinet A' }).click();
  };
  await go();
  await expect(left).toHaveText('3 to go');
  await expect(row('Motor')).toContainText('Count it');   // $900: nobody is told what it was
  await expect(row('Motor')).not.toContainText('Still');
  await row('Tape').getByRole('button', { name: 'Still 3' }).click();
  await expect(row('Tape')).toHaveClass(/is-done/);
  await row('Glue').getByRole('button', { name: 'One less' }).click();
  await row('Glue').getByRole('button', { name: 'Save 4' }).click();
  await expect(row('Glue')).toHaveClass(/is-done/);
  await expect(left).toHaveText('1 to go');
  expect(await have()).toEqual({ Tape: 3, Glue: 4, Motor: 1 });
  await page.reload();
  await go();
  await expect(left).toHaveText('1 to go');
  // a finished one can be opened again
  await row('Glue').getByRole('button', { name: /counted\. Change it/ }).click();
  await row('Glue').locator('input').fill('6');
  await row('Glue').locator('input').press('Enter');
  await expect(row('Glue')).toHaveClass(/is-done/);
  expect((await have()).Glue).toBe(6);
  await row('Motor').getByRole('button', { name: 'One more' }).click();
  await row('Motor').getByRole('button', { name: 'Save 1' }).click();
  await expect(left).toHaveText('All done');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await wide(page)).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});
