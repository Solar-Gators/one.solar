/**
 * Workbench's buttons and keys as a person uses them: the panel's ↑ ↓ after a change, the G keys on the front page, the weekly
 * review's dates, and quick buttons that add up. Fake backend only.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const PASS = ['buttons', 'fake', 'mode', 'only'].join('-');
const day = (d) => new Date(Date.now() + d * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/** A Space "VDR reports" with these items: [title, { owner: true, due, blocked, done }]. → { title: key } */
async function space(page, items, email) {
  await sql(page, 'select 1');
  return page.evaluate(async ([list, mail]) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(`${fn}: ${error.message}`); return data; };
    const q = (s, p) => window.fakeSql(s, p);
    const [{ id: me }] = await q('select id from profiles where email = $1', [mail]);
    const p = await call('pm_save_project', { p_id: null, p: { key: 'vdr', name: 'VDR reports' } });
    const [t] = await q('select id from pm_types where project_id = $1 and level = 1 order by sort limit 1', [p.id]);
    const keys = {};
    for (const [title, set] of list) {
      const i = await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: p.id, title, type_id: t.id } });
      if (set.done) await call('pm_quick_move', { p_item: i.id, p_to: 'done', p: {} });
      await q('update pm_items set owner_id = $2, due_date = $3, blocked = $4 where id = $1', [i.id, set.owner ? me : null, set.due || null, !!set.blocked]);
      keys[title] = i.key;
    }
    return keys;
  }, [items, email]);
}

test('the panel keeps its arrows after a change, G and ? work on the front page, and the weekly review says when something was finished', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const me = { name: 'Bea Button', email: 'bea-button@ufl.edu', password: PASS };
  await signUp(page, me, ['admin']);
  await space(page, [['Pack drawing', { owner: true, due: day(2) }], ['Fuse study', { owner: true, due: day(3) }], ['Report template', { due: day(4) }], ['Old sketch', { owner: true, due: day(-20), done: true }]], me.email);

  for (const [path, row] of [['list', '.pm-table tbody tr'], ['board', '.kcard']]) {
    await open(page, `/projects/#/projects/p/VDR/${path}`, row);
    await page.locator(row, { hasText: 'Pack drawing' }).locator('a[href*="/item/"]').first().click();
    const peek = page.locator('aside.peek');
    const arrows = peek.locator('[data-peek-next]:enabled, [data-peek-prev]:enabled');
    await expect(arrows).not.toHaveCount(0);
    await peek.locator('[data-ie="priority"]').first().click();
    await page.locator('.pm-pick button', { hasText: path === 'list' ? 'High' : 'Low' }).click();
    await page.evaluate((r) => document.querySelector(r).setAttribute('data-before', ''), row);
    await expect(page.locator('[data-before]')).toHaveCount(0);   // the page behind is drawn again
    await expect(page.locator(row, { hasText: 'Pack drawing' })).toBeVisible();
    await expect(arrows).not.toHaveCount(0);
    await arrows.first().click();
    await expect(peek.locator('h1, .pm-item-title').first()).not.toContainText('Pack drawing');
    await page.keyboard.press('Escape');
  }

  await open(page, '/projects/', '#app h1');
  expect(new URL(page.url()).hash).toBe('');
  await page.keyboard.press('?');
  await expect(page.locator('dialog[open]')).toContainText('My work');
  await page.keyboard.press('Escape');
  await page.keyboard.press('g');
  await page.keyboard.press('l');
  await expect(page).toHaveURL(/#\/projects\/list$/);

  await open(page, '/projects/#/projects/dashboards/review', '.pm-review');
  const row = page.locator('.pm-review section', { has: page.getByRole('heading', { name: /^Finished/ }) }).locator('li', { hasText: 'Old sketch' });
  await expect(row.locator('.os-date')).toHaveAttribute('title', /^Finished /);
  await expect(row).not.toContainText(/late/);
  expect(problems).toEqual([]);
});

test('quick buttons add up, stay in the address and in a saved view, and one shows only my own subsystem', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const me = { name: 'Quin Quick', email: 'quin-quick@ufl.edu', password: PASS };
  await signUp(page, me, ['admin']);
  await space(page, [['My late one', { owner: true, due: day(-3) }], ['My next one', { owner: true, due: day(3) }], ['Late and free', { due: day(-2) }], ['Later on', {}]], me.email);
  await sql(page, `with d as (insert into org_divisions (name) values ('Test Division') returning id),
    s as (insert into org_subsystems (division_id, name) select id, 'Test Bench' from d returning id, division_id),
    o as (delete from person_org where user_id = (select id from profiles where email = $1))
    insert into person_org (user_id, division_id, subsystem_id, main) select (select id from profiles where email = $1), division_id, id, true from s`, [me.email]);
  await sql(page, `update pm_items set subsystem_id = (select id from org_subsystems where name = 'Test Bench') where title in ('My late one', 'Later on')`);
  const rows = page.locator('.pm-table tbody tr');
  const quick = (name) => page.locator('.pm-quick button', { hasText: name });
  const on = page.locator('.pm-quick [aria-pressed="true"]');

  await open(page, '/projects/#/projects/p/VDR/list', '.pm-table');
  await expect(quick('Test Bench')).toHaveCount(0);   // one Space: its subsystem is no choice
  await quick('Mine').click();
  await expect(rows).toHaveCount(2);
  await quick('Late').click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('My late one');
  await expect(on).toHaveText([/Mine\s*2/, /Late\s*2/]);   // each still says what it finds by itself
  await expect(page).toHaveURL(/list\?quick=mine\+late$/);

  // an item and Back, the Board, and a saved view keep both
  await page.evaluate(() => { location.hash = document.querySelector('.pm-table tbody a[href*="/item/"]').getAttribute('href'); });
  await expect(page.locator('#app .pm-item')).toBeVisible();
  await page.goBack();
  await expect(on).toHaveCount(2);
  await page.evaluate(() => { location.hash = '#/projects/p/VDR'; });
  await expect(page.locator('.kcard')).toHaveCount(1);
  await expect(page).toHaveURL(/quick=mine\+late$/);
  await open(page, '/projects/#/projects/p/VDR/list?quick=late,mine', '.pm-table');
  await expect(rows).toHaveCount(1);
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-view-new]').click();
  await page.locator('dialog[open] [name="name"]').fill('My late items');
  await page.locator('dialog[open] button[type="submit"], dialog[open] .btn-primary').first().click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.locator('[data-quick-clear]').click();
  await expect(rows).toHaveCount(4);
  await expect(page).toHaveURL(/list$/);
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-view-pick]').selectOption({ label: 'Usual view' });
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-view-pick]').selectOption({ label: 'My late items' });
  await expect(rows).toHaveCount(1);
  await expect(on).toHaveCount(2);
  // a view from before these were kept in it: none on
  await sql(page, `update pm_views set config = config - 'quick' where name = 'My late items'`);
  await open(page, '/projects/#/projects/all', '#app h1');
  await page.reload();
  await open(page, '/projects/#/projects/p/VDR/list', '.pm-table');
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-view-pick]').selectOption({ label: 'My late items' });
  await expect(rows).toHaveCount(4);
  await expect(on).toHaveCount(0);
  // an address that says by itself what to show, then a button: that one is added to it
  await open(page, '/projects/#/projects/p/VDR/list?show=overdue', '.pm-table');
  await expect(rows).toHaveCount(2);
  await quick('Mine').click();
  await expect(rows).toHaveCount(1);
  await expect(on).toHaveCount(2);

  await open(page, '/projects/#/projects/list', '.pm-table');
  await expect(page.locator('.pm-quick button').first()).toHaveText(/Test Bench\s*2/);
  await quick('Test Bench').click();
  await expect(rows).toHaveCount(2);
  await quick('Mine').click();
  await expect(rows).toHaveCount(1);
  await quick('Blocked').click();
  await expect(page.locator('#app .empty')).toContainText('Nothing matches while “Test Bench”, “Mine” and “Blocked” are on.');
  await open(page, '/projects/#/projects/calendar', '.pm-cal');
  await expect(page.locator('.pm-quick button').first()).toHaveText(/Test Bench/);
  expect(problems).toEqual([]);
});

/** Move these to a status, as somebody else would have. */
const at = (page, title, status) => sql(page, `update pm_items i set status_id = s.id, category = s.category from pm_statuses s, pm_types t where t.id = i.type_id and s.workflow_id = t.workflow_id and s.name = $2 and i.title = $1`, [title, status]);

test('in review: Accept finishes and accepts in one press, Undo takes both back, Send back is one step back; the page and the panel', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const me = { name: 'Ari Accept', email: 'ari-accept@ufl.edu', password: PASS };
  await signUp(page, me, ['admin']);
  const keys = await space(page, [['Seat bracket', { owner: true }], ['Nose mount', {}]], me.email);
  for (const t of ['Seat bracket', 'Nose mount']) await at(page, t, 'In Review');
  const now = (t) => sql(page, `select s.name as step, i.accepted_at is not null as accepted from pm_items i join pm_statuses s on s.id = i.status_id where i.title = $1`, [t]).then((r) => (Array.isArray(r) ? r[0] : r.rows[0]));
  for (const root of ['#app', 'aside.peek']) {
    if (root === '#app') await open(page, `/projects/#/projects/item/${keys['Seat bracket']}`, '.pm-top');
    else {
      await open(page, '/projects/#/projects/p/VDR/list', '.pm-table');
      await page.locator('.pm-table tbody tr', { hasText: 'Seat bracket' }).locator('a[href*="/item/"]').first().click();
    }
    const top = page.locator(`${root} .pm-top`);
    await expect(top.locator('.btn')).toHaveText(['Send back', 'Accept']);
    await expect(page.locator(`${root} .btn-primary:visible`).filter({ hasText: 'Accept' })).toHaveCount(1);
    await expect(page.locator(`${root} .pm-wait-btn`)).toHaveText('Stuck?');
    await top.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(page.locator('.os-toast')).toContainText('is done and accepted.');
    await expect(page.locator(`${root} .pm-accept`)).toContainText('Finished and accepted.');
    expect(await now('Seat bracket')).toEqual({ step: 'Done', accepted: true });
    await page.locator('.os-toast-undo').last().click();
    await expect(top.locator('.btn')).toHaveText(['Send back', 'Accept']);
    await expect(page.locator(`${root} .pm-accept`)).toHaveCount(0);
    expect(await now('Seat bracket')).toEqual({ step: 'In Review', accepted: false });
  }
  // somebody else accepts it while this page is open: pressing Accept says so, without an Undo that would be refused
  await open(page, `/projects/#/projects/item/${keys['Seat bracket']}`, '.pm-top');
  await expect(page.locator('#app .pm-top').getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
  await at(page, 'Seat bracket', 'Done');
  await sql(page, `update pm_items set accepted_at = now() where title = $1`, ['Seat bracket']);
  await page.locator('#app .pm-top').getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.locator('.os-toast').last()).toContainText('is done and accepted.');
  await expect(page.locator('.os-toast').last().locator('.os-toast-undo')).toHaveCount(0);
  await open(page, `/projects/#/projects/item/${keys['Nose mount']}`, '.pm-top');
  await page.locator('.pm-send-back').click();
  await expect(page.locator('.pm-top [data-move-to]')).toHaveCount(1);
  expect(await now('Nose mount')).toEqual({ step: 'In Progress', accepted: false });
  expect(problems).toEqual([]);
});

test('a Space: an update that is due is the top button, somebody who doesn\'t work there asks in one place, and its ready-made line is read once', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const me = { name: 'Una Update', email: 'una-update@ufl.edu', password: PASS };
  await signUp(page, me, ['admin']);
  await space(page, [['Pack drawing', { owner: true }]], me.email);
  const top = page.locator('.os-create-btn'), line = page.locator('#app .pm-head .subtitle');
  const ready = "The VDR reports subsystem's Space. Its projects hold the work; people in the subsystem can add to it.";
  await sql(page, `update pm_projects set created_at = now() - interval '60 days', description = $1 where key = 'VDR'`, [ready]);
  await page.reload();
  await open(page, '/projects/#/projects/p/VDR/overview', '.pm-how');
  await expect(line).toHaveText(ready);
  await expect(top).toHaveText('Post update');
  await expect(page.locator('.pm-how [data-post-update]')).toBeHidden();
  await page.locator('.os-create-more').click();
  await expect(page.locator('.os-create-pop').getByText('Work item').or(page.locator('.os-create-pop').getByText('New item')).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await top.click();
  await page.locator('dialog[open]').getByText('On track', { exact: true }).click();
  await page.locator('dialog[open]').getByRole('textbox').first().click();
  await page.keyboard.type('We started');
  await page.locator('dialog[open]').getByRole('button', { name: 'Post' }).click();
  await expect(page.locator('.pm-how')).toContainText('We started');
  await expect(top).toHaveText('New item');
  await expect(line).toHaveText(ready);   // the same visit
  await page.evaluate(() => { location.hash = '#/projects/all'; });
  await expect(page.locator('.pm-how')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/projects/p/VDR/overview'; });
  await expect(page.locator('.pm-how')).toBeVisible();
  await expect(line).toHaveCount(0);
  await sql(page, `update pm_space_updates set created_at = now() - interval '40 days'`);
  await open(page, '/projects/#/projects/all', '[data-project="VDR"]');
  await expect(page.locator('[data-project="VDR"]')).toContainText('Update missing');
  await sql(page, `update pm_projects set description = 'Notes: [Cell data](https://example.com/cells)' where key = 'VDR'`);
  await page.reload();
  await open(page, '/projects/#/projects/p/VDR/overview', '.pm-how');
  await expect(line.locator('a')).toHaveAttribute('href', 'https://example.com/cells');

  await signOut(page);
  await signUp(page, { name: 'Lou Looker', email: 'lou-looker@ufl.edu', password: PASS }, ['member']);
  await open(page, '/projects/#/projects/p/VDR/list', '.pm-table');
  await expect(top).toHaveText('Ask to work here');
  await expect(page.locator('.os-create-more')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Ask to work here' })).toHaveCount(1);
  await expect(line.locator('a')).toHaveText('Cell data');
  await open(page, '/projects/#/projects/all', '[data-project="VDR"]');
  await expect(page.locator('#app')).not.toContainText('Update missing');   // only for the people who can post one
  expect(problems).toEqual([]);
});

test('Files is one page, the Backlog moves a row by its arrows, and the weekly review opens an item beside it', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const me = { name: 'Fay Files', email: 'fay-files@ufl.edu', password: PASS };
  await signUp(page, me, ['admin']);
  await space(page, [['First job', { owner: true, due: day(2) }], ['Second job', { due: day(3) }]], me.email);
  const top = page.locator('.os-create-btn');

  await open(page, '/projects/#/projects/p/VDR/docs', '#app h2:has-text("Links")');   // the address of the page Links had
  await expect(page.locator('.pm-nochannel')).toBeVisible();
  await expect(page.locator('.pm-tabs [aria-current="page"]')).toHaveText('Files');
  await expect(top).toHaveText('Add a link');
  await top.click();
  await page.locator('dialog[open] #doc-url').fill('https://github.com/Solar-Gators/one.solar/blob/main/docs/inventory.md');
  await page.locator('dialog[open] #doc-title').fill('Inventory guide');
  await page.locator('dialog[open] button[type="submit"]').click();
  await expect(page.locator('#app tbody tr')).toContainText('Inventory guide');
  await page.locator('[data-q]').fill('nothing like it');
  await expect(page.locator('#app')).toContainText('No link matches');
  await expect(page.locator('[data-q]')).toBeFocused();
  await page.locator('[data-q]').fill('');

  await open(page, '/projects/#/projects/p/VDR/backlog', '.pm-bl-row');
  const rows = page.locator('.pm-bl-row'), jobs = () => rows.locator('.pm-bl-main > a:not(.pm-keylink)').allTextContents();
  const [first, second] = await jobs();
  const seen = (n) => rows.nth(n).locator('.pm-bl-move').evaluate((x) => getComputedStyle(x).opacity);
  await rows.nth(1).hover();
  expect([await seen(0), await seen(1)]).toEqual(['0', '1']);
  await page.mouse.move(2, 2);
  await rows.nth(1).locator('[data-up]').focus();   // or with Tab
  expect(await seen(1)).toBe('1');
  await page.keyboard.press('Enter');
  await expect.poll(jobs).toEqual([second, first]);

  await page.locator('[data-nav="pm-dash"]').first().click();
  await expect(page.locator('.pm-review')).toBeVisible();
  await expect(page.locator('.pm-tabs [aria-current="page"]')).toHaveText('Weekly review');
  await expect(top).toHaveText('Copy as text');
  await page.locator('.pm-review a', { hasText: 'First job' }).first().click();
  await expect(page.locator('aside.peek h1')).toContainText('First job');
  await expect(page.locator('.pm-review')).toBeVisible();
  await expect(page).toHaveURL(/review\?item=VDR-\d+$/);
  await page.locator('[data-peek-next]').click();
  await expect(page.locator('aside.peek h1')).toContainText('Second job');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/review$/);
  expect(problems).toEqual([]);
});
