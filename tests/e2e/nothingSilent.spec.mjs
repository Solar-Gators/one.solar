/** 113: a cancelled order is in the Inbox and on the item waiting on it, the site's own problems are one line, and My account keeps the Inbox choice. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';

test('a cancelled order, a problem report, and the Inbox column in My account', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Alex Rivera', email: 'alex.rivera@ufl.edu', password: 'correct horse battery' }, ['admin']);
  await page.evaluate(async () => {
    const q = (s, p) => window.fakeSql(s, p).then((r) => r.rows || r);
    const [{ id: me }] = await q(`select id from profiles where email = 'alex.rivera@ufl.edu'`);
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    };
    const p = await call('pm_save_project', { p_id: null, p: { key: 'bat', name: 'Battery' } });
    const [t] = await q('select id from pm_types where project_id = $1 and level = 1 order by sort limit 1', [p.id]);
    const i = await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: p.id, title: 'Fit the contactor', type_id: t.id } });
    await q('update pm_items set owner_id = $2 where id = $1', [i.id, me]);
    const [r] = await q(`insert into requests (request_number, title, status, season, requester) values ('SG27-950', 'Contactor', 'Approved', (select value ->> 'season' from app_settings where key = 'general'), 'Sam') returning id`);
    await q(`insert into pm_refs (item_id, project_id, kind, ref_id, label) values ($1, $2, 'order', $3, 'SG27-950')`, [i.id, p.id, r.id]);
    // someone else cancels it (nobody is told about what they did themselves)
    await q(`insert into request_events (request_id, kind, actor_name, note) values ($1, 'cancelled', 'Sam', 'Out of stock <b>for good</b>')`, [r.id]);
    await q(`update requests set status = 'Cancelled' where id = $1`, [r.id]);
    await call('log_client_error', { p: { kind: 'report', message: 'Blank page' } });
  });

  await open(page, '/inbox/#/inbox/updates', '.os-inbox-row');
  await expect(page.locator('.os-inbox-title')).toHaveText(["This part isn't coming: SG27-950 was cancelled"]);
  await page.locator('[data-open-sel]').click();
  const alert = page.locator('.alert-error', { hasText: "This part isn't coming" });
  await expect(alert).toContainText('SG27-950 (Contactor) was cancelled. Sam: Out of stock <b>for good</b>');
  await expect(alert.locator('a')).toHaveAttribute('href', /orders\/#\/requests\/SG27-950$/);

  await open(page, '/inbox/', '.os-inbox-row');
  await page.locator('.os-inbox-row', { hasText: '1 problem report' }).click();
  await page.locator('[data-open-sel]').click();
  await expect(page.locator('main')).toContainText('Blank page');

  await open(page, '/account/', '#notify-table');
  // scrolled down in the list, Inbox / Email / Teams still stand above the ticks, right under the top bar
  await page.evaluate(() => { const t = document.querySelector('#notify-table table').getBoundingClientRect(); scrollTo(0, t.top + scrollY + 250); });
  const head = await page.locator('#notify-table thead th', { hasText: 'Teams' }).boundingBox(), bar = await page.locator('.topbar').boundingBox();
  expect(Math.abs(head.y - (bar.y + bar.height))).toBeLessThan(3);
  const box = page.locator('[data-ev="cancelled"][data-ch="inbox"]');
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(page.locator('#notify-saved')).toBeVisible();
  await open(page, '/account/', '#notify-table');
  await expect(page.locator('[data-ev="cancelled"][data-ch="inbox"]')).not.toBeChecked();
  expect(problems).toEqual([]);
});
