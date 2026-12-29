/**
 * Workbench pages you can scan (docs/look.md): All work as a list with faces, late days and what is stuck (wb-11), which Space
 * needs help (wb-13), and one square for each thing a person has (wb-14). The first Space: workbenchSpace.mjs; `team` adds more.
 */
import { test, expect } from '@playwright/test';
import { watch, open, sql } from './helpers.mjs';
import { packSpace, lookAs, shots } from './workbenchSpace.mjs';

test.setTimeout(420_000);

/** Two divisions, five Spaces, and a private one only Lee sees. Mel leads Battery, Sam works in Aero. */
async function team(page, who = 'lee') {
  const made = await packSpace(page);
  await page.evaluate(async ({ person, space }) => {
    const q = (s, a = []) => window.fakeSql(s, a);
    const { supabase } = await import('/orders/js/supabase.js');
    const sub = {};
    for (const [div, scope, names] of [['Power', 'electrical', ['Battery', 'Motor']], ['Shell', 'aero', ['Aero', 'Chassis']]]) {
      const [{ id }] = await q('insert into org_divisions (name) values ($1) returning id', [div]);
      await q(`update scope_records set body = body || jsonb_build_object('division', $1::text) where kind = 'division' and id = $2`, [id, scope]);
      for (const name of names) sub[name] = { division: id, id: (await q('insert into org_subsystems (division_id, name) values ($1, $2) returning id', [id, name]))[0].id };
    }
    const place = (p, s, leads) => q('insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, $4)', [p, sub[s].division, sub[s].id, leads]);
    await q(`insert into profile_roles (user_id, role) values ($1, 'subsystem_lead') on conflict do nothing`, [person.mel]);
    await place(person.mel, 'Battery', true);
    await place(person.sam, 'Aero', false);
    await q('update pm_projects set archived_at = now(), subsystem_id = null where subsystem_id = $1', [sub.Battery.id]);   // the made-up one stands in for it
    await q('update pm_projects set subsystem_id = $2, division_id = $3, lead_id = null where id = $1', [space, sub.Battery.id, sub.Battery.division]);
    const fill = async (name, s, n) => {
      let [at] = s ? await q('select id, key from pm_projects where subsystem_id = $1', [s.id]) : [];   // a subsystem comes with its Space (072)
      if (!at) {
        const { data, error } = await supabase.rpc('pm_save_project', { p_id: null, p: { key: 'DEAL', name, visibility: 'private' } });
        if (error) throw new Error(error.message);
        at = data;
      }
      await q(`insert into pm_items (project_id, key, seq, title, type_id, status_id, category, owner_id, reporter_id, due_date, rank, blocked, blocked_reason, division_id, subsystem_id, completed_at)
        select $1::uuid, $2 || '-' || (900 + g), 900 + g, $2 || ' job ' || g, t.id, s.id, s.category, (array[$3::uuid, $4::uuid, $5::uuid, null])[1 + g % 4], $3::uuid,
          current_date + (array[-9, 3, 20, null, -2])[1 + g % 5], 900 + g, g % 7 = 1 and s.category <> 'done', case when g % 7 = 1 and s.category <> 'done' then 'Shop is closed' else '' end, $7::uuid, $8::uuid, case when s.category = 'done' then now() end
        from generate_series(1, $6::int) g, lateral (select id, workflow_id from pm_types where project_id = $1::uuid and name = 'Task') t,
          lateral (select id, category from pm_statuses where project_id = $1::uuid and workflow_id = t.workflow_id and category = (array['todo', 'doing', 'done'])[1 + g % 3] order by sort limit 1) s`,
      [at.id, at.key, person.lee, person.mel, person.sam, n, s?.division || null, s?.id || null]);
    };
    await fill('Motor', sub.Motor, 14);
    await fill('Aero', sub.Aero, 33);
    await fill('Chassis', sub.Chassis, 20);
    await fill('Secret deal', null, 9);
  }, made);
  await lookAs(page, made.person[who]);
  await page.goto('about:blank');   // the page keeps its list of Spaces and people
  return made;
}

test('All work: kind, key, face, late days, and what is stuck at the right; "+ Owner" gives it to somebody', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { person, item } = await team(page);
  await open(page, '/projects/#/projects/list', '.pm-rows tr[data-item]');
  const row = (title) => page.locator('.pm-rows tr[data-item]', { has: page.getByRole('link', { name: title, exact: true }) });
  await expect(page.locator('.pm-rows thead th')).toHaveText(['', 'Item', 'Space', 'Status', 'Owner', 'Due']);
  const bar = row('Busbar drawing');
  await expect(bar.locator('.pm-t-key')).toHaveText(item['Busbar drawing'].key);
  await expect(bar.locator('[data-col="title"] .os-tile')).toHaveAttribute('aria-label', 'Task');
  await expect(bar.locator('[data-col="project"] .os-tile')).toHaveAttribute('data-division', /^[0-9a-f-]{36}$/);
  await expect(bar.locator('[data-col="due_date"]')).toHaveText('2 days late');
  await expect(row('Order fuse holders').locator('.pm-t-stuck')).toHaveText('Blocked: The supplier\'s price, until Friday');
  await expect(row('Assemble module 5').locator('.pm-t-stuck')).toHaveText('After 1 other item');
  // a face says whose it is to a screen reader, and shows the name to the keyboard
  const owner = bar.getByRole('button', { name: 'Lee Lead', exact: true });
  await expect(owner.locator('.pm-who')).toHaveCSS('opacity', '0');
  await owner.focus();
  await expect(owner.locator('.pm-who')).toHaveCSS('opacity', '1');
  await page.evaluate(() => document.activeElement.blur());
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shots(page, 'wb-11');

  await row('Pick a paint').getByRole('button', { name: '+ Owner' }).click();
  await page.locator('.pm-pick-q').fill('Sam');
  await page.locator('.pm-pick-opt', { hasText: 'Sam Beam' }).click();
  await expect(row('Pick a paint').getByRole('button', { name: 'Sam Beam' })).toBeVisible();
  await expect.poll(async () => (await sql(page, `select owner_id from pm_items where title = 'Pick a paint'`))[0].owner_id).toBe(person.sam);

  // a Space's own list: no Space, and Medium stays silent
  await open(page, '/projects/#/projects/p/PACK/list', '.pm-rows tr[data-item]');
  await expect(page.locator('.pm-rows thead th')).toHaveText(['', 'Item', 'Status', 'Owner', 'Priority', 'Due']);
  await expect(page.locator('.pm-rows')).not.toContainText('Medium');
  await shots(page, 'wb-11-space');

  // Mel can't change what she doesn't work on, and never sees a private Space
  await lookAs(page, person.mel);
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/list', '.pm-rows tr[data-item]');
  await expect(page.locator('.pm-rows')).not.toContainText('DEAL');
  expect(problems).toEqual([]);
});

test('Dashboards: which Space needs help, and who has how much; every number opens its list, a private Space stays private', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  await team(page, 'mel');
  await open(page, '/projects/#/projects/dashboards', '.pm-help');
  const facts = page.locator('.pm-facts a');
  await expect(facts).toHaveText([/^\d+late$/, /^\d+blocked$/, /^\d+free to take$/, /^\d+being worked on$/, /^\d+done$/]);
  await expect(page.locator('.pm-help-div')).toHaveText([/Power/, /Shell/]);
  const names = await page.locator('.pm-help-name').allTextContents();
  expect(names).not.toContain('Secret deal');
  expect(names.indexOf('Aero'), 'the latest first in its division').toBeLessThan(names.indexOf('Chassis'));
  const pack = page.locator('.pm-help tr', { has: page.getByRole('link', { name: 'Battery Pack', exact: true }) });
  await expect(pack.locator('.pm-help-lead [role="img"]')).toHaveAttribute('aria-label', 'Mel Member');
  await expect(pack.locator('.pm-help-done')).toContainText('13%');
  // the rows add up to the numbers above, and each opens the list it counts
  const count = async (loc) => (await loc.locator('b').allTextContents()).reduce((s, n) => s + Number(n), 0);
  for (const [n, k] of [[0, 'overdue'], [1, 'blocked'], [2, 'noowner']]) {
    expect(await count(page.locator(`.pm-help a[href*="show=${k}"]`)), k).toBe(Number(await facts.nth(n).locator('strong').textContent()));
  }
  await shots(page, 'wb-13', { full: true });
  await pack.getByRole('link', { name: /late in Battery Pack/ }).click();
  await expect(page.locator('.pm-rows tr[data-item]')).toHaveCount(1);
  await expect(page.locator('.pm-rows')).toContainText('Busbar drawing');
  await page.locator('[data-way-back]').click();

  await open(page, '/projects/#/projects/dashboards/workload', '.pm-squares li');
  await expect(page.locator('.pm-load-free h2')).toHaveText(/^\d+ items are free to take$/);
  const rows = page.locator('.pm-squares li');
  await expect(rows).toHaveCount(3);
  const sizes = await rows.evaluateAll((l) => l.map((r) => [r.querySelectorAll('.pm-sq').length, Number(r.querySelector('b').textContent)]));
  expect(sizes.every(([a, b]) => a === b)).toBe(true);
  expect(sizes.map(([n]) => n)).toEqual(sizes.map(([n]) => n).sort((x, y) => y - x));
  const mel = rows.filter({ hasText: 'Mel Member' });
  await expect(mel.locator('small')).toHaveText('Battery');
  await expect(mel.getByRole('link')).toHaveAccessibleName(/^Mel Member: \d+ open, \d+ late, \d+ due in the next 7 days/);
  await expect(page.locator('.pm-hours')).toHaveCount(0);   // nobody estimates here
  await shots(page, 'wb-14');
  const had = Number(await mel.locator('b').textContent());
  await mel.getByRole('link').click();
  await expect(page.locator('.pm-rows tr[data-item]')).toHaveCount(had);
  await sql(page, `update pm_items set estimate_hours = 3 where title = 'Busbar drawing'`);
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/dashboards/workload', '.pm-hours');
  await page.locator('.pm-hours > summary').click();
  await expect(page.locator('.pm-load')).toContainText('Lee Lead');
  await page.goto('/projects/#/projects/dashboards/schedule');
  await expect(page.locator('.pm-sched th', { hasText: 'Milestones' })).toBeVisible();
  expect(problems).toEqual([]);
});
