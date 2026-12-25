/**
 * Workbench: an item's checklist, used quickly. Ticks and steps made one right after the other are all kept, also with slow
 * answers, a refused save or no connection, and next to someone else's changes; and nothing being typed on the page is lost.
 * Fake backend only; the account and the Space exist only in this browser's fake database.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const ADMIN = { name: 'Cleo Checks', email: 'cleo-checks@ufl.edu', password: 'fake-only-checklist-pass-1' };

/** Every database call about checklists waits (ms, one per call), or fails with this message. */
const net = (page, set) => page.evaluate((s) => Object.assign(window.__net, s), set);
async function control(page) {
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    window.__net = { waits: [], error: '' };
    const rpc = supabase.rpc.bind(supabase);
    supabase.rpc = (fn, args) => {
      if (!/check/.test(fn)) return rpc(fn, args);
      return (async () => {
        const wait = window.__net.waits.shift();
        if (wait) await new Promise((r) => setTimeout(r, wait));
        return window.__net.error ? { data: null, error: { message: window.__net.error } } : rpc(fn, args);
      })();
    };
  });
}
const rpc = (page, fn, args) => page.evaluate(async ([f, a]) => {
  const { supabase } = await import('/orders/js/supabase.js');
  const { data, error } = await supabase.rpc(f, a);
  if (error) throw new Error(error.message);
  return data;
}, [fn, args]);
const steps = (page) => page.locator('.pm-checklist li');
const addBox = (page) => page.locator('[data-check-add] input');

test.describe('checklist', () => {
  /** @type {import('@playwright/test').Page} */
  let page;
  let problems;
  let item;
  const saved = async () => (await sql(page, `select text, done from pm_checklist where item_id = $1 order by sort`, [item.id])).map((c) => c.text + (c.done ? '✓' : '')).join(' ');

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    page.on('dialog', (d) => d.accept());
    problems = await watch(page);
    await signUp(page, ADMIN, ['admin']);
    await sql(page, `update profiles set accepted_at = now() where email = $1`, [ADMIN.email]);
    await open(page, '/projects/#/projects', '#app h1');
    const project = await rpc(page, 'pm_save_project', { p_id: null, p: { key: 'chk', name: 'Checks', visibility: 'team' } });
    const type = (await sql(page, `select id from pm_types where project_id = $1 and level = 1 order by sort limit 1`, [project.id]))[0].id;
    item = await rpc(page, 'pm_create_item', { p_op: '00000000-0000-4000-8000-00000000d001', p: { project_id: project.id, type_id: type, title: 'Build day' } });
  });
  test.afterAll(async () => page?.close());
  // each test starts with the same four steps, none ticked
  test.beforeEach(async () => {
    await sql(page, `delete from pm_checklist`);
    await sql(page, `insert into pm_checklist (item_id, project_id, text, sort) select $1, project_id, t, n from pm_items, unnest(array['A', 'B', 'C', 'D']) with ordinality x(t, n) where id = $1`, [item.id]);
    await page.goto('about:blank');
    await open(page, `/projects/#/projects/item/${item.key}`, '[data-check-add]');
    await expect(steps(page)).toHaveCount(4);
    await control(page);
    problems.length = 0;
  });
  test.afterEach(() => expect(problems.splice(0)).toEqual([]));

  test('four ticks as fast as they can be clicked, with slow answers: all kept, and the boxes never flicker back', async () => {
    await net(page, { waits: [900, 300, 0, 0] });
    for (const i of [0, 1, 2, 3]) await steps(page).nth(i).locator('input').click();
    await expect(page.locator('.pm-checklist input:checked')).toHaveCount(4);
    await page.waitForTimeout(1000);
    await expect(page.locator('.pm-checklist input:checked')).toHaveCount(4);
    await expect.poll(saved).toBe('A✓ B✓ C✓ D✓');
    await expect(page.locator('.card', { hasText: 'Checklist' }).locator('h2').first()).toContainText('4/4');
    await page.reload();
    await expect(page.locator('.pm-checklist input:checked')).toHaveCount(4);
  });

  test('steps typed one after another without waiting are all added, in order, and the cursor stays in the box', async () => {
    await net(page, { waits: [600, 200, 100, 0] });
    await addBox(page).click();
    for (const text of ['Cut', 'Sand', 'Glue', 'Paint']) {
      await page.keyboard.type(text, { delay: 30 });
      await page.keyboard.press('Enter');
    }
    await page.keyboard.type('Half a st', { delay: 30 });
    await expect.poll(saved).toBe('A B C D Cut Sand Glue Paint');
    await page.keyboard.type('ep');
    await expect(addBox(page)).toHaveValue('Half a step');
    await expect(steps(page)).toHaveCount(8);
    // a step can be ticked right after it was added, and removed
    await steps(page).nth(7).locator('input').click();
    await steps(page).nth(0).locator('[data-check-del]').click();
    await expect.poll(saved).toBe('B C D Cut Sand Glue Paint✓');
    await expect(steps(page)).toHaveCount(7);
  });

  test("a comment being written isn't lost when a tick is saved", async () => {
    await net(page, { waits: [500] });
    await steps(page).nth(1).locator('input').click();
    await page.locator('[data-comment] .rt-area').click();
    await page.keyboard.type('I measured it twice and it fits', { delay: 40 });
    await expect.poll(saved).toBe('A B✓ C D');
    await expect(page.locator('[data-comment] .rt-area')).toContainText('I measured it twice and it fits');
  });

  test("someone else's changes to the same checklist are kept, and show after your next tick", async () => {
    await sql(page, `update pm_checklist set done = true where text = 'B'`);
    await sql(page, `insert into pm_checklist (item_id, project_id, text, sort) select item_id, project_id, 'Theirs', 5 from pm_checklist where text = 'A'`);
    await sql(page, `delete from pm_checklist where text = 'D'`);
    await steps(page).nth(0).locator('input').click();
    await expect.poll(saved).toBe('A✓ B✓ C Theirs');
    await expect(steps(page)).toHaveText([/^\s*A/, /^\s*B/, /^\s*C/, /^\s*Theirs/]);
    await expect(page.locator('.pm-checklist input:checked')).toHaveCount(2);
    // ticking a step someone just removed says so
    await sql(page, `delete from pm_checklist where text = 'C'`);
    await steps(page).nth(2).locator('input').click();
    await expect(page.locator('.os-toast')).toContainText('Someone else removed that step');
    await expect(steps(page)).toHaveCount(3);
  });

  test('a refused change is taken back with the reason, and the words of a refused step go back in the box', async () => {
    await net(page, { error: 'Your role changed.' });
    await steps(page).nth(0).locator('input').click();
    await expect(page.locator('.os-toast')).toContainText('Your role changed.');
    await expect(steps(page).nth(0).locator('input')).not.toBeChecked();
    await addBox(page).fill('Do not lose this');
    await addBox(page).press('Enter');
    await expect(addBox(page)).toHaveValue('Do not lose this');
    await expect(steps(page)).toHaveCount(4);
    await net(page, { error: '' });
    await addBox(page).press('Enter');
    await expect.poll(saved).toBe('A B C D Do not lose this');
  });

  test('no connection: it says so, keeps the ticks, and saves them by itself once there is one again, also after leaving the item', async () => {
    await net(page, { error: 'TypeError: Failed to fetch' });
    await steps(page).nth(0).locator('input').click();
    await steps(page).nth(2).locator('input').click();
    await expect(page.locator('.os-toast')).toContainText("The checklist isn't saved yet");
    await expect(page.locator('.pm-checklist input:checked')).toHaveCount(2);
    await page.evaluate(() => (location.hash = '#/projects'));
    await expect(page.locator('.pm-checklist')).toHaveCount(0);
    expect(await saved()).toBe('A B C D');
    await net(page, { error: '' });
    await expect.poll(saved, { timeout: 15000 }).toBe('A✓ B C✓ D');
  });
});
