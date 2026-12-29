/** 105: items handed over in one go are one Inbox line, a shared eval and a cancelled event are updates, and Evals keeps finished self-evals out of the way. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

test('Inbox → Updates and the self-evals sent to you', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Alex Rivera', email: 'alex.rivera@ufl.edu', password: 'correct horse battery' }, ['admin', 'ce']);
  await page.evaluate(async () => {
    const q = (s, p) => window.fakeSql(s, p).then((r) => r.rows || r);
    const [{ id: me }] = await q(`select id from profiles where email = 'alex.rivera@ufl.edu'`);
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (fn, args) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    };
    const p = await call('pm_save_project', { p_id: null, p: { key: 'aro', name: 'Aero' } });
    const [t] = await q('select id from pm_types where project_id = $1 and level = 1 order by sort limit 1', [p.id]);
    for (const title of ['Canopy', 'Duct', 'Fairing', 'Mirror']) {
      const i = await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: p.id, title, type_id: t.id } });
      await q(`insert into pm_notifications (user_id, project_id, item_id, kind, title, body, actor_name, created_at) values ($1, $2, $3, 'assigned', $4, '', 'Sam Ortiz', date_trunc('hour', now()))`, [me, p.id, i.id, `Assigned to you: ${title}`]);
    }
    const [ev] = await q(`insert into ev_events (title, starts_at, invite) values ('Track day', now() + interval '3 days', '{}') returning id`);
    await q('insert into ev_invitees (event_id, user_id) values ($1, $2)', [ev.id, me]);
    await q('update ev_events set cancelled_at = now() where id = $1', [ev.id]);
    const evals = async (name, status) => {
      const [s] = await q(`insert into evals (kind, status, rubric, member_name, semester, ce_id, finalized_at) values ('self', 'final', '{"questions": []}', $1, 'Fall 2026', $2, now()) returning id`, [name, me]);
      if (status) await q(`insert into evals (kind, status, rubric, member_name, semester, evaluator_id, self_eval_id) values ('ce', $1, '{"pages": []}', $2, 'Fall 2026', $3, $4)`, [status, name, me, s.id]);
    };
    await evals('Wendy Waiting', null);
    await evals('Dana Draft', 'draft');
    await evals('Shay Shared', 'shared');
  });

  await open(page, '/inbox/#/inbox/updates', '.os-inbox-row');
  await expect(page.locator('.os-inbox-title')).toHaveText(['Cancelled: Track day', 'Sam Ortiz gave you 4 items']);
  await page.locator('.os-inbox-row').nth(1).click();
  await expect(page.locator('.os-inbox-many li')).toHaveCount(4);
  await expect(page.locator('.os-inbox-many a').first()).toHaveAttribute('href', /projects\/#\/projects\/item\/ARO-1$/);
  await page.locator('[data-read-one]').click();
  await expect.poll(async () => (await sql(page, 'select count(*)::int n from pm_notifications where read_at is null'))[0].n).toBe(0);

  await open(page, '/evals/?fake#/evals', 'section.inbox');
  const top = page.locator('section.inbox');
  await expect(top.locator('.ev-list-top')).toContainText('Waiting on you2');
  await expect(top.locator('.ev-wait')).toHaveCount(2);
  await expect(top).not.toContainText('Shay Shared');
  await expect(top.locator('.ev-progress')).toContainText('1 of 3 shared');
  await expect(page.locator('.ev-rows')).toContainText('Shay Shared');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/evals-after.png` });
  await open(page, '/inbox/#/inbox/updates', '.os-inbox-row');
  await page.locator('.os-inbox-row').nth(1).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/inbox-after.png` });
  expect(problems).toEqual([]);
});
