/** Numbers and charts open the records they count, with a way back, and the address keeps what was asked for. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

test.setTimeout(180_000);

const start = async (page) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada-numbers@ufl.edu', password: 'correct-horse-9' }, ['member', 'admin']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const [{ id: me }] = await q(`select id from profiles where email = 'ada-numbers@ufl.edu'`);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  const [{ id: division_id }] = await q(`insert into org_divisions (name) values ('Powertrain Numbers') returning id`);
  const [{ id }] = await q(`insert into org_subsystems (division_id, name) values ($1, 'Cells') returning id`, [division_id]);
  const sub = { id, division_id, name: 'Cells', division: 'Powertrain Numbers' };
  return { problems, q, me, season, sub };
};
const back = (page) => page.locator('[data-way-back]');
const num = async (loc) => Number((await loc.textContent()).trim());

test('Workbench: a dashboard number, a status and a person open exactly those items', async ({ page }) => {
  const { problems, q, me, sub } = await start(page);
  await open(page, '/projects/#/projects/all', '.page-header');
  const pid = await page.evaluate(async (s) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const id = await pm.saveProject(null, { name: 'Numbers', key: 'NUM', subsystem_id: s.id, division_id: s.division_id });
    return typeof id === 'string' ? id : id?.id;
  }, sub);
  const [{ id: type }] = await q(`select id from pm_types where project_id = $1 and not is_milestone order by level desc limit 1`, [pid]);
  const status = (c) => q(`select id, name from pm_statuses where project_id = $1 and category = $2 order by sort limit 1`, [pid, c]).then((r) => r[0]);
  const [todo, doing, done] = [await status('todo'), await status('doing'), await status('done')];
  let n = 0;
  const item = (title, st, cat, { due = null, blocked = false, owner = null, division = sub.division_id, subsystem = sub.id } = {}) => q(`insert into pm_items (project_id, key, seq, title, type_id, status_id, category, due_date, blocked, blocked_reason, owner_id, division_id, subsystem_id, completed_at)
    values ($1, 'NUM-9' || $2::text, 900 + $2::int, $3, $4, $5, $6, $7, $8, case when $8 then 'Parts' else '' end, $9, $10, $11, case when $6 = 'done' then now() end)`, [pid, ++n, title, type, st.id, cat, due, blocked, owner, division, subsystem]);
  await item('Late one', todo, 'todo', { due: '2020-01-01', owner: me });
  await item('Late and blocked', doing, 'doing', { due: '2020-01-02', blocked: true });
  await item('On time', todo, 'todo', { owner: me });
  await item('Whole division', todo, 'todo', { subsystem: null });
  await item('Finished', done, 'done');

  await page.goto('about:blank');   // the page keeps its list of Spaces
  await open(page, '/projects/#/projects/dashboards', '.pm-dash');
  const nums = page.locator('.pm-facts a');
  await expect(nums).toHaveText([/^2late/, /^1blocked/, /^2free to take/, /^1being worked on/, /^1done/]);
  const rows = page.locator('.pm-rows tr[data-item]');
  await nums.first().click();
  await expect(rows).toHaveCount(2);
  await expect(back(page)).toHaveText('← Back to Dashboards');
  await page.locator('.pm-quick [data-quick="blocked"]').click();   // another choice on the same list keeps the way back
  await expect(rows).toHaveCount(1);
  await back(page).click();
  await expect(nums.first()).toBeVisible();
  await expect(back(page)).toHaveCount(0);

  // a division, then its subsystems under it, each number with its own list (a widget people can add)
  await page.locator('.page-header .head-more > summary').click();
  await page.locator('[data-edit-widgets]').click();
  await page.locator('[data-add-widget]').selectOption('subsystems');
  await page.locator('[data-edit-done]').click();
  const tree = page.locator('.os-tree');
  await expect(tree.locator('tr.is-main').first()).toContainText(sub.division);
  await expect(tree.locator('tr.is-sub td:first-child')).toHaveText([sub.name, 'Whole division']);
  await tree.locator('tr.is-sub').first().locator('.os-go').first().click();
  await expect(page.locator('[data-linked]')).toContainText(sub.name);
  await expect(rows).toHaveCount(3);
  await back(page).click();
  await tree.locator('tr.is-sub').nth(1).locator('.os-go').first().click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Whole division');
  await back(page).click();
  await page.locator('.pm-widget', { hasText: 'Workload by member' }).locator('a', { hasText: 'Ada Admin' }).click();
  await expect(rows).toHaveCount(2);
  await page.locator('[data-nav="pm-dash"]').first().click();
  await page.locator('.pm-tabs a', { hasText: /^Dashboard$/ }).click();
  await page.locator('.pm-vbars a').last().click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Finished');
  await page.reload();
  await expect(rows).toHaveCount(1);   // the address alone is enough
  expect(problems).toEqual([]);
});

test('Orders: a Space\'s money opens the requests it adds up, and the list keeps its filters in the address', async ({ page }) => {
  const { problems, q, me, season, sub } = await start(page);
  const req = async (number, status, price, name = sub.name) => {
    const [{ id }] = await q(`insert into requests (request_number, title, status, season, subsystem, created_by, requester) values ($1, $1 || ' parts', $2, $3, $4, $5, 'Ada') returning id`, [number, status, season, name, me]);
    await q(`insert into request_items (request_id, item_name, quantity, unit_price) values ($1, 'Bolt', 2, $2)`, [id, price]);
    return id;
  };
  await req('T-1', 'Ordered', 10);
  const linked = await req('T-2', 'Received', 25);
  await req('T-3', 'Approved', 5);
  await req('T-4', 'Ordered', 999, 'Somewhere else');
  await open(page, '/projects/#/projects/all', '.page-header');
  await page.evaluate(async ([s, id]) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const made = await pm.saveProject(null, { name: 'Money', key: 'MON', subsystem_id: s.id, division_id: s.division_id });
    const pid = typeof made === 'string' ? made : made?.id;
    const t = (await window.fakeSql(`select id from pm_types where project_id = $1 order by level desc limit 1`, [pid]))[0].id;
    const st = (await window.fakeSql(`select id from pm_statuses where project_id = $1 and category = 'todo' limit 1`, [pid]))[0].id;
    const it = (await window.fakeSql(`insert into pm_items (project_id, key, seq, title, type_id, status_id, category) values ($1, 'MON-91', 91, 'Cells', $2, $3, 'todo') returning id`, [pid, t, st]))[0].id;
    await window.fakeSql(`insert into pm_refs (project_id, item_id, kind, ref_id) values ($1, $2, 'order', $3)`, [pid, it, id]);
  }, [sub, linked]);
  await page.goto('about:blank');   // the page keeps its list of Spaces
  await open(page, '/projects/#/projects/p/MON/summary', '.pm-summary');
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Orders this season' }) });
  await card.locator('a', { hasText: '$70 spent' }).click();
  await expect(page).toHaveURL(/\/orders\/#\/requests\?/);
  const count = page.locator('[data-list-count]');
  await expect(count).toContainText('2 of 4 · $70.00');
  await expect(back(page)).toHaveText('← Back to Money');
  await back(page).click();
  await card.locator('summary').click();
  await card.locator('a', { hasText: '$50 spent' }).click();   // only the one linked to an item
  await expect(count).toContainText('1 of 4 · $50.00');
  await expect(page.locator('#results')).toContainText('T-2');

  await page.goto('/orders/#/requests');
  await expect(count).toHaveText('4');
  await page.locator('[data-view="order"]').click();
  await expect(page).toHaveURL(/status=Approved/);
  await page.reload();
  await expect(count).toHaveText('1 of 4');
  expect(problems).toEqual([]);
});

test('Events: a division and "Below 75%" open their people, a month opens its events, and the link carries the filters', async ({ page, context }) => {
  const { problems, q, me, sub } = await start(page);
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), 'lena@ufl.edu', 'x', '{"full_name":"Lena Low"}')`);
  const [other] = await q(`update profiles set accepted_at = now() where email = 'lena@ufl.edu' returning id`);
  const people = [me, other.id];
  for (const p of people) {
    await q(`insert into profile_roles (user_id, role) values ($1, 'member') on conflict do nothing`, [p]);
    await q(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true)`, [p, sub.division_id, sub.id]);
  }
  for (const [i, days] of [[1, 20], [2, 60]]) {
    const [{ id }] = await q(`insert into ev_events (title, starts_at, ends_at, host_id, created_by) values ('Build ' || $1::text, now() - make_interval(days => $2::int), now() - make_interval(days => $2::int, hours => -2), $3, $3) returning id`, [i, days, me]);
    for (const p of people) await q(`insert into ev_invitees (event_id, user_id) values ($1, $2) on conflict do nothing`, [id, p]);
    await q(`insert into ev_attendance (event_id, user_id, how) values ($1, $2, 'host')`, [id, me]);
  }
  await open(page, '/events/#/events/stats/groups?semester=all', '[data-out] table');
  await expect(page.locator('.ev-trend a')).toHaveCount(2);
  const tree = page.locator('.os-tree');
  await expect(tree.locator('tr.is-main', { hasText: sub.division })).toContainText('50%');
  const row = tree.locator('tr.is-sub', { hasText: sub.name });
  await row.locator('td').last().waitFor();
  await row.locator('td[data-label^="Below"] a').click();
  const body = page.locator('[data-out] tbody tr');
  await expect(body).toHaveCount(1);
  await expect(body).toContainText('Lena Low');
  await expect(page.locator('.os-linked')).toContainText('below 75%');
  await expect(back(page)).toHaveText('← Back to Attendance stats');
  const link = page.url();
  await page.locator('[data-unfilter="rate"]').click();
  await expect(body).toHaveCount(2);
  await back(page).click();
  await page.locator('.ev-trend a').first().dispatchEvent('click');
  await expect(body).toHaveCount(1);
  await expect(body).toContainText('Build 2');
  // someone else opening the link sees the same table, whatever they had filtered before
  const tab = await context.newPage();
  await tab.goto(link);
  await expect(tab.locator('[data-out] tbody tr')).toHaveCount(1);
  await tab.close();
  expect(problems).toEqual([]);
});

test('Sponsors and people: a stage opens its sponsors, a number opens its tab', async ({ page }) => {
  const { problems, q, me, season } = await start(page);
  for (const [name, stage, amount] of [['Volt Co', 'contacted', 500], ['Amp Inc', 'contacted', 250], ['Ohm Ltd', 'talks', 100]]) {
    await q(`insert into sponsor_cards (name, stage, season, amount, position) values ($1, $2, $3, $4, 1)`, [name, stage, season, amount]);
  }
  await open(page, '/sponsors/#/sponsors', '.sp-kanban');
  await expect(page.locator('.sp-money')).toContainText('$750 asked or to ask');
  const step = page.locator('.sp-kanban header a', { hasText: 'Contacted' });
  await step.click();
  const rows = page.locator('.sponsor-list tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(back(page)).toHaveText('← Back to the board');
  await back(page).click();
  await expect(page.locator('.sp-kanban')).toBeVisible();

  await open(page, `/people/#/people/${me}`, '.os-pstats');
  const cell = page.locator('.os-pstat', { hasText: 'Overdue' });
  expect(await num(cell.locator('.os-pstat-n'))).toBe(0);
  await cell.click();
  await expect(page).toHaveURL(/only=late/);
  await expect(page.locator('#ptab-panel')).toContainText('No open Workbench items');
  await page.locator('[data-only-off]').click();
  await expect(page.locator('[data-only-off]')).toHaveCount(0);
  expect(problems).toEqual([]);
});
