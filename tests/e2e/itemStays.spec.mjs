/**
 * Nothing done to a work item closes it or takes you away from it: in the panel beside a board or list, and on its own
 * page. After each save it's in the same place, the board behind it is up to date, and half-typed words are still there.
 *
 *   PW_PORT=5180 npx playwright test itemStays
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const ADA = { name: 'Ada Admin', email: 'stay-ada@ufl.edu', password: ['stay', 'fake', 'e2e', '1'].join('-') };

async function setUp(page) {
  await signUp(page, ADA, ['member', 'admin']);
  await sql(page, 'update profiles set accepted_at = now() where email = $1', [ADA.email]);
  await open(page, '/projects/#/projects', '#app h1');
  return page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'STY', name: 'Stay' } });
    const [{ id }] = await window.fakeSql(`select id from pm_types where project_id = $1 and name = 'Task'`, [space.id]);
    const make = (title) => call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: id, title, description: 'Line one.\n\nLine two.\n\nLine three.' } });
    await make('Other work');
    const it = await make('Cut the plate');
    await call('pm_comment', { p_item: it.id, p_body: 'First result', p_mentions: [] });
    return it;
  });
}

/** Do something, wait until the item was drawn again, and see that it's still there with the half-typed step. */
async function stays(page, root, act, { drawn = true } = {}) {
  const step = root.locator('[data-check-add] input');
  if (await root.locator('[data-open-card="checklist"]:visible').count()) await root.locator('[data-open-card="checklist"]').click();
  await step.fill('half a step');
  await root.evaluate((n) => (n.querySelector('.pm-item').dataset.old = '1'));
  await act();
  if (drawn) await expect(page.locator('.pm-item[data-old]')).toHaveCount(0);
  await expect(root.locator('.pm-item')).toBeVisible();
  await expect(step).toHaveValue('half a step');
}

async function everything(page, root) {
  const comment = root.locator('[data-comment] .rt-area'), feed = root.locator('.pm-feed-comment');
  const pick = async (field, n) => {
    await root.locator(`[data-ie="${field}"]`).first().click();
    await page.locator('.pm-pick-opt:not(.is-current):not([aria-disabled])').nth(n).click();
  };
  await test.step('comments', async () => {
    await stays(page, root, async () => { await comment.click(); await page.keyboard.type('Second result'); await root.locator('[data-comment] [type=submit]').click(); });
    await expect(feed).toHaveCount(2);
    await expect(comment).toHaveText('');
    await stays(page, root, async () => {
      await root.locator('[data-edit-comment]').first().click();
      await root.locator('[data-comment-body] .rt-area').press('End');
      await page.keyboard.type(', again');
      await root.locator('[data-comment-body] [type=submit]').click();
    });
    await expect(feed.first()).toContainText('Second result, again');
    await stays(page, root, () => root.locator('.pm-feed [data-pin]').first().click());
    await stays(page, root, async () => { await root.locator('.pm-feed [data-del-comment]').first().click(); await page.getByRole('button', { name: 'Remove comment' }).click(); });
  });
  await test.step('fields', async () => {
    await comment.click();
    await page.keyboard.type('half a comment');
    for (const [field, n] of [['status', 0], ['owner', 0], ['due_date', 0], ['priority', 0]]) await stays(page, root, () => pick(field.replace('_date', ''), n));
    await stays(page, root, async () => {
      await root.locator('[data-edit-field="acceptance"]').click();
      await root.locator('.pm-ief .rt-area, .pm-ief textarea').first().click();
      await page.keyboard.type('It fits.');
      await root.locator('.pm-ief [type=submit]').click();
    });
    await stays(page, root, () => root.locator('[data-watch]').first().click());
    await expect(comment).toHaveText('half a comment');
  });
  await test.step('undo', async () => {
    await stays(page, root, () => pick('priority', 0));
    await stays(page, root, () => page.locator('.os-toast-undo').click());
    await expect(comment).toHaveText('half a comment');
  });
}

test('beside the board: comments, fields and undo leave the item open, Esc leaves the box first, and the board keeps up', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const it = await setUp(page);
  await page.setViewportSize({ width: 814, height: 768 });
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/STY/board', '.kcard');
  await page.locator('.kcard', { hasText: 'Cut the plate' }).locator(`a[href="#/projects/item/${it.key}"]`).first().click();
  const root = page.locator('.peek-page'), comment = root.locator('[data-comment] .rt-area');
  await expect(root.locator('.pm-feed-comment')).toHaveCount(1);
  await everything(page, root);
  await expect(page).toHaveURL(new RegExp(`board\\?item=${it.key}$`));

  // the board behind it shows the new title while the item stays open
  await stays(page, root, async () => { await root.locator('[data-rename-title]').click(); await page.keyboard.type('Cut the big plate'); await page.keyboard.press('Enter'); });
  await expect(page.locator('#app .kcard', { hasText: 'Cut the big plate' })).toHaveCount(1);
  await expect(comment).toHaveText('half a comment');

  // Esc: a picker closes, then the box being written in is left, and only then the item closes
  await root.locator('[data-ie="priority"]').first().click();
  await expect(page.locator('.pm-pick')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.pm-pick')).toHaveCount(0);
  await comment.click();
  await page.keyboard.press('Escape');
  await expect(comment).not.toBeFocused();
  await expect(root.locator('.pm-item')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.peek')).toHaveCount(0);

  // opened again, the half-typed comment is back; deleting closes it, says so and can be undone
  await page.locator('.kcard', { hasText: 'Cut the big plate' }).locator('a[href*="/item/"]').first().click();
  await expect(comment).toHaveText('half a comment');
  await root.locator('.pm-more > summary').click();
  await root.locator('[data-delete-item]').click();
  await page.locator('dialog [data-submit]').click();
  await expect(page.locator('.peek')).toHaveCount(0);
  await expect(page).toHaveURL(/p\/STY\/board$/);
  await expect(page.locator('.kcard', { hasText: 'Cut the big plate' })).toHaveCount(0);
  await page.locator('.os-toast-undo').click();
  await expect(page.locator('#app h1')).toContainText('Cut the big plate');
  expect(problems).toEqual([]);
});

test('on its own page: the same, and the place on the page stays', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const it = await setUp(page);
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/item/${it.key}`, '[data-feed]');
  const root = page.locator('#app'), card = root.locator('[data-activity]');
  await everything(page, root);
  await expect(page).toHaveURL(new RegExp(`/item/${it.key}$`));
  await card.scrollIntoViewIfNeeded();
  await root.locator('[data-comment] .rt-area').click();
  const at = () => card.evaluate((n) => Math.round(n.getBoundingClientRect().top));
  const was = await at();
  await stays(page, root, () => root.locator('[data-comment] [type=submit]').click());
  await page.waitForTimeout(800);   // files and faces come in after the page
  expect(Math.abs((await at()) - was)).toBeLessThan(12);
  expect(problems).toEqual([]);
});
