/**
 * Workbench's buttons and keys as a person uses them: the panel's ↑ ↓ after a change, the G keys on the front page, and the
 * weekly review's dates. Fake backend only.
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
