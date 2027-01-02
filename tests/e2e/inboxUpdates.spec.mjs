/**
 * 101, as a person sees it: the quick buttons with counts above a List (kept on the device), the Overview's sentences opening them,
 * orders and files under a title, Space updates, the Inbox's two tabs, and Workbench's choices in My account.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const ADMIN = { name: 'Alex Rivera', email: 'alex.rivera@ufl.edu', password: 'correct horse battery' };
const day = (d) => new Date(Date.now() + d * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

test('lists with counts, linked orders and files, Space updates, one Inbox, choices in My account', async ({ page }) => {
  test.setTimeout(300_000);
  const problems = await watch(page);
  await signUp(page, ADMIN, ['admin']);
  await sql(page, 'select 1');
  await page.evaluate(async ([late, soon]) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    };
    const q = (s, p) => window.fakeSql(s, p);
    const [{ id: me }] = await q(`select id from profiles where email = 'alex.rivera@ufl.edu'`);
    const p = await call('pm_save_project', { p_id: null, p: { key: 'vdr', name: 'VDR reports' } });
    const [t] = await q('select id from pm_types where project_id = $1 and level = 1 order by sort limit 1', [p.id]);
    const add = async (title, set) => {
      const i = await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: p.id, title, type_id: t.id } });
      await q('update pm_items set owner_id = $2, due_date = $3, blocked = $4 where id = $1', [i.id, set.owner ? me : null, set.due || null, !!set.blocked]);
      return i.id;
    };
    const pack = await add('Pack drawing', { owner: true, due: late, blocked: true });
    const fuse = await add('Fuse study', { owner: true, due: soon });
    await add('Report template', {});
    await q(`insert into requests (request_number, title, status, season, requester, created_by) values ('SG27-950', 'Fuses', 'Ordered', (select value ->> 'season' from app_settings where key = 'general'), 'Alex', $1)`, [me]);
    await q(`insert into pm_refs (item_id, project_id, kind, ref_id) select $1, $2, 'order', id from requests where request_number = 'SG27-950'`, [pack, p.id]);
    const [r] = await q(`insert into pm_resources (project_id, url, title) values ($1, 'https://example.com/a', 'Data sheet') returning id`, [p.id]);
    await q('insert into pm_resource_links (resource_id, project_id, item_id) values ($1, $2, $3)', [r.id, p.id, pack]);
    await q(`insert into pm_notifications (user_id, project_id, item_id, kind, title, body) values ($1, $2, $3, 'comment', 'Sam commented on the pack', 'Two are **missing**'), ($1, $2, $3, 'updated', 'Changed: Pack drawing', ''), ($1, $2, $4, 'status', 'Moved', '')`, [me, p.id, pack, fuse]);
  }, [day(-4), day(3)]);

  // ---- the List: counts; the choice holds on the Space's pages and starts fresh each time
  await open(page, '/projects/#/projects/p/VDR/list', '.pm-table');
  const quick = page.locator('.pm-quick [data-quick]');
  await expect(quick).toHaveText([/Mine\s*2/, /Due this week\s*1/, /Late\s*1/, /Blocked\s*1/, /No owner\s*1/, /In review\s*0/]);
  await expect(page.locator('.pm-quick [aria-pressed="true"]')).toHaveCount(0);
  const pack = page.locator('.pm-table tbody tr', { hasText: 'Pack drawing' });
  await expect(pack.locator('.pm-t-under')).toHaveText(/SG27-950 Ordered.*1 file/s);
  await expect(pack.locator('.pm-t-stuck')).toContainText('Blocked');   // what is stuck stands at the right
  await expect(pack.locator('.pm-t-order')).toHaveAttribute('href', /orders\/#\/requests\/SG27-950$/);
  await quick.nth(4).click();
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.pm-table')).toContainText('Report template');
  await expect(page).toHaveURL(/list\?quick=noowner$/);   // in the address, so a copied link shows the same
  await page.reload();
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.pm-quick [aria-pressed="true"]')).toHaveCount(1);
  await page.evaluate(() => { location.hash = '#/projects/all'; });
  await expect(page.locator('#app h1')).toHaveText(/Spaces/);
  await page.evaluate(() => { location.hash = '#/projects/p/VDR/list'; });
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(3);
  await quick.nth(4).click();
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(1);
  if (process.env.PM_SHOTS) await page.screenshot({ path: 'test-results-local/list-noowner.png' });
  // the same choice on the Board, where a Space opens; Show everything ends it on both
  await page.evaluate(() => { location.hash = '#/projects/p/VDR'; });
  await expect(page.locator('.kanban')).toBeVisible();
  await expect(page.locator('.pm-tabs-row [aria-current="page"]')).toHaveText('Board');
  await expect(page.locator('.kcard')).toHaveCount(1);
  await expect(page.locator('.kcard')).toContainText('Report template');
  await page.locator('[data-quick-clear]').click();
  await expect(page.locator('.kcard')).toHaveCount(3);
  // an item nobody has says so on its card, and Move is a button on it (phones and keyboards can't drag)
  const card = page.locator('.kcard', { hasText: 'Report template' });
  await card.locator('[data-ie="owner"]').click();
  await page.locator('.pm-pick-opt', { hasText: ADMIN.name }).first().click();
  await expect(page.locator('[data-quick="noowner"]')).toHaveText(/No owner\s*0/);
  // the tick box comes up in place of the kind's icon, and can be pressed there
  await card.hover();
  await card.locator('.pm-pickbox').click();
  await expect(page.locator('.pm-bulkbar')).toBeVisible();
  await card.locator('.pm-pickbox').click();
  await card.locator('[data-card-move]').click();
  const to = page.locator('.pm-float-menu button').first();
  const name = (await to.textContent()).replace(/^Move to /, '').trim();
  await to.click();
  await expect(page.locator('.kanban-col', { has: page.getByRole('heading', { name }) }).locator('.kcard')).toContainText('Report template');
  await sql(page, `update pm_items set owner_id = null where title = 'Report template'`);
  await open(page, '/projects/#/projects/p/VDR/list?show=noowner', '.pm-table');   // addresses from before
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(1);
  await open(page, '/projects/#/projects/p/VDR/list', '.pm-table');
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(3);
  // a search that finds nothing because a button is on says so
  await page.locator('[data-quick="late"]').click();
  await page.locator('.pm-tbar input[type="search"]').first().fill('Fuse');
  await expect(page.locator('#app .empty')).toContainText('Nothing matches while “Late” is on');
  await page.locator('#app .empty [data-quick-clear]').click();
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(1);
  await page.locator('.pm-tbar input[type="search"]').first().fill('');
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(3);
  if (process.env.PM_SHOTS) await page.screenshot({ path: 'test-results-local/list.png' });

  // ---- the Overview's numbers open them
  await open(page, '/projects/#/projects/p/VDR/overview', '.pm-acts');
  await expect(page.locator('.pm-act', { hasText: 'late' })).toContainText('oldest: Pack drawing');
  await page.locator('.pm-act', { hasText: 'late' }).click();
  await expect(page).toHaveURL(/\/list\?quick=late$/);
  await expect(page.locator('.pm-quick [aria-pressed="true"]')).toHaveText(/Late/);
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.pm-table')).toContainText('Pack drawing');

  // ---- a Space update
  await open(page, '/projects/#/projects/p/VDR/overview', '.pm-upd');
  await expect(page.locator('.pm-upd')).toContainText('No updates yet');
  for (const [health, text] of [['On track', 'Started'], ['At risk', 'Waiting on a fuse']]) {
    await page.locator('.os-create-more').click();   // not due yet: under New item's arrow
    await page.getByRole('menuitem', { name: 'Post update' }).click();
    const d = page.locator('dialog[open]');
    await d.getByText(health, { exact: true }).click();
    await d.getByRole('textbox', { name: 'What changed, and what do you need?' }).click();
    await page.keyboard.type(text);
    if (process.env.PM_SHOTS) await page.screenshot({ path: 'test-results-local/post.png' });
    await d.getByRole('button', { name: 'Post' }).click();
    await expect(page.locator('.pm-upd .rt-text').first()).toHaveText(text);
  }
  await expect(page.locator('.pm-upd .chip-tone').first()).toHaveText(/At risk/);
  await expect(page.locator('.pm-upd summary')).toContainText('Last 2 updates');
  if (process.env.PM_SHOTS) await page.screenshot({ path: 'test-results-local/summary.png' });
  await open(page, '/projects/#/projects/all', '[data-project="VDR"]');
  const vdr = page.locator('[data-project="VDR"]');
  await expect(vdr.getByText('At risk')).toHaveAttribute('title', 'Update from today');
  await expect(vdr.locator('.pm-upd-text')).toHaveText(/^Waiting on a fuse/);
  if (process.env.PM_SHOTS) await page.screenshot({ path: 'test-results-local/spaces.png' });
  await sql(page, `update pm_space_updates set created_at = now() - interval '19 days'`);
  await page.reload();
  await expect(vdr.getByText('Update missing')).toHaveAttribute('title', 'The last one was 19 days ago');
  await expect(vdr.locator('.pm-upd-text')).toHaveCount(0);

  // ---- the Inbox: waiting (counted on the bell) and updates (not counted), read one by one or all
  // waiting: two items due, and the order awaiting delivery
  await sql(page, `delete from pm_notifications where kind not in ('comment', 'status')`);   // (the reminder that one is overdue)
  await open(page, '/inbox/', '.os-inbox');
  const tabs = page.locator('.page-tabs a');
  await expect(tabs).toHaveText([/Waiting on you\s*3/, /Updates\s*2 new/]);
  await expect(page.locator('.os-bell .os-count')).toHaveText('3');
  await tabs.nth(1).click();
  await expect(page).toHaveURL(/#\/inbox\/updates$/);
  await expect(page.locator('.os-inbox-row')).toHaveCount(2);
  await expect(page.locator('.os-inbox-row', { hasText: 'Pack drawing' })).toContainText('4 days late');   // both of its updates are this row
  await page.locator('.os-inbox-row', { hasText: 'Pack drawing' }).click();
  await expect(page.locator('.os-inbox-preview')).toContainText('Two are missing');
  if (process.env.PM_SHOTS) await page.screenshot({ path: 'test-results-local/updates.png' });
  await page.locator('[data-read-one]').click();
  await expect(tabs.nth(1)).toHaveText(/1 new/);
  await page.locator('[data-read-all]').click();
  await expect(page.locator('[data-read-all]')).toHaveCount(0);
  await expect(page.locator('.os-inbox-row')).toHaveCount(2);   // read ones stay
  await expect(page.locator('.os-inbox-row.is-urgent')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.os-inbox-row.is-urgent')).toHaveCount(0);

  // ---- My account: Workbench's choices, one by one
  await open(page, '/account/', '[data-wb]');
  const box = page.getByRole('checkbox', { name: "Inbox: A comment on something you're on" });
  await expect(box).toBeChecked();
  await expect(page.getByRole('checkbox', { name: "Email, Teams and push: A comment on something you're on" })).not.toBeChecked();
  if (process.env.PM_SHOTS) await page.locator('#notify-table').screenshot({ path: 'test-results-local/account.png' });
  await box.uncheck();
  await expect(page.locator('#notify-saved')).toBeVisible();
  await page.fill('#pf-hours', '12');
  await page.getByRole('button', { name: 'Save hours' }).click();
  await expect(page.getByText('Hours saved.')).toBeVisible();
  await expect(box).not.toBeChecked();
  expect((await sql(page, `select notify, hours_per_week::int h from pm_prefs`))[0]).toEqual({ notify: { comment: { inapp: false } }, h: 12 });
  expect(problems).toEqual([]);
});
