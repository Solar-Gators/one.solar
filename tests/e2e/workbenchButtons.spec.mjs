/**
 * Workbench's buttons and keys as a person uses them: the panel's ↑ ↓ after a change, the G keys on the front page, the weekly
 * review's dates, and quick buttons that add up. Fake backend only.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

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
    await expect(page.locator(row, { hasText: 'Pack drawing' }).locator(`[data-ie="priority"]`).first()).toBeVisible();
    await page.waitForTimeout(600);   // the page behind has redrawn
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
  await sql(page, `with s as (insert into org_subsystems (division_id, name) select id, 'Test Bench' from org_divisions order by sort limit 1 returning id, division_id),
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
