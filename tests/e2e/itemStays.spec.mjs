/**
 * Nothing done to a work item closes it or takes you away from it: in the panel beside a board or list, and on its own
 * page. After each save it's in the same place, the board behind it is up to date, and half-typed words are still there.
 *
 *   PW_PORT=5180 npx playwright test itemStays
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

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
  await undoStays(page);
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
  await undoStays(page);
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

test('Enter posts a comment and the item stays open: beside the board, on its own page, and in a request', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const it = await setUp(page);
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), 'stay-sam@ufl.edu', 'x', '{"full_name":"Sam Lee"}')`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email = 'stay-sam@ufl.edu' on conflict do nothing`);
  const bodies = () => sql(page, 'select body from pm_comments where item_id = $1 and deleted_at is null order by created_at', [it.id]).then((r) => (r.rows || r).map((x) => x.body));
  const count = async (n) => { await expect.poll(async () => (await bodies()).length).toBe(n); return (await bodies())[n - 1]; };
  await page.setViewportSize({ width: 814, height: 842 });
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/STY/board', '.kcard');
  await page.locator('.kcard', { hasText: 'Cut the plate' }).locator('a[href*="/item/"]').first().click();
  for (const [where, root] of [['panel', page.locator('.peek-page')], ['page', page.locator('#app')]]) {
    await test.step(where, async () => {
      if (where === 'page') await open(page, `/projects/#/projects/item/${it.key}`, '[data-feed]');
      const box = root.locator('[data-comment] .rt-area'), n = (await bodies()).length;
      const open2 = async () => { await expect(root.locator('.pm-item')).toBeVisible(); await expect(box).toBeFocused(); await expect(box).toHaveText(''); };
      await box.click();
      await page.keyboard.press('Enter');   // nothing written: nothing posted, no empty line
      await page.keyboard.type('One');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.type('two');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');   // pressed twice: posted once
      expect(await count(n + 1)).toBe('One\ntwo');
      await expect(root.locator('.pm-feed-comment').first()).toContainText('One');
      await open2();
      await expect(root.locator('[data-comment]')).toContainText('Enter to post, Shift+Enter for a new line');
      // the "@" list takes Enter first; the next Enter posts
      await page.keyboard.type('Ask @Sa');
      await expect(page.locator('.os-mentions [role=option]')).toHaveText([/Sam Lee/]);
      await page.keyboard.press('Enter');
      await expect(page.locator('.os-mentions')).toHaveCount(0);
      expect((await bodies()).length).toBe(n + 1);
      await page.keyboard.press('Enter');
      expect(await count(n + 2)).toBe('Ask @Sam Lee');
      await open2();
      // in a list: Shift+Enter gives the next bullet, Enter posts
      await page.keyboard.type('- first');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.type('second');
      await page.keyboard.press('Enter');
      expect(await count(n + 3)).toBe('- first\n- second');
      await open2();
      // changing one
      await expect(root.locator('.pm-feed-comment').first()).toContainText('second');
      await root.locator('[data-edit-comment]').first().click();
      await root.locator('[data-comment-body] .rt-area').press('Control+End');
      await page.keyboard.type(' and third');
      await page.keyboard.press('Enter');
      await expect(root.locator('[data-comment-body] form')).toHaveCount(0);
      await expect.poll(async () => (await bodies())[n + 2]).toBe('- first\n- second and third');
      await expect(root.locator('.pm-item')).toBeVisible();
      if (where === 'panel') await expect(page).toHaveURL(new RegExp(`item=${it.key}$`));
    });
  }
  await test.step('one that fails keeps its words', async () => {
    await page.evaluate(async () => { const { supabase } = await import('/orders/js/supabase.js'); const rpc = supabase.rpc.bind(supabase); supabase.rpc = (f, a) => (f === 'os_save_once' ? Promise.resolve({ data: null, error: { message: 'No connection' } }) : rpc(f, a)); });
    const box = page.locator('#app [data-comment] .rt-area');
    await box.click();
    await page.keyboard.type('Keep me');
    await page.keyboard.press('Enter');
    await expect(page.locator('.os-toast')).toBeVisible();
    await expect(box).toHaveText('Keep me');
  });
  await test.step('a request', async () => {
    await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-977', 'Enter test', 'Submitted', (select value ->> 'season' from app_settings where key = 'general'), 'Someone Else')`);
    await open(page, '/orders/#/requests/SG27-977', '[data-comment-form] .rt-area');
    const form = page.locator('[data-comment-form]');
    await expect(form).toContainText('Enter to post');
    await form.locator('.rt-area').click();
    await page.keyboard.type('Ordered it');
    await page.keyboard.press('Enter');
    await expect(page.locator('.os-comment')).toHaveCount(1);
    await expect(page.locator('.os-comment')).toContainText('Ordered it');
    await expect(form.locator('.rt-area')).toBeFocused();
    await expect(form.locator('.rt-area')).toHaveText('');
  });
  expect(problems).toEqual([]);
});

test('left from the panel ("Open full page", another item, a request): the address is that page\'s, and saving stays there', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const it = await setUp(page);
  const other = (await sql(page, `select id, key from pm_items where title = 'Other work'`))[0];
  await page.evaluate(async ([from, to]) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const { error } = await supabase.rpc('pm_link', { p: { from, to } });
    if (error) throw new Error(error.message);
  }, [other.id, it.id]);
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/STY/board', '.kcard');
  const app = page.locator('#app'), peek = page.locator('.peek'), box = app.locator('[data-comment] .rt-area');
  const stillOn = async (key) => { await expect(app.locator('.pm-item')).toBeVisible(); await expect(page).toHaveURL(new RegExp(`#/projects/item/${key}$`)); };
  const comment = async (words) => {
    await box.click();
    await page.keyboard.type(words);
    await page.keyboard.press('Enter');
    await expect(app.locator('.pm-feed-comment').first()).toContainText(words);
  };

  await page.locator('.kcard', { hasText: 'Cut the plate' }).locator(`a[href="#/projects/item/${it.key}"]`).first().click();
  await peek.locator('[data-peek-full]').click();
  await expect(box).toBeVisible();
  await expect(peek).toHaveCount(0);
  await stillOn(it.key);
  await comment('Written on its own page');
  await stillOn(it.key);
  const was = await app.locator('[data-ie="status"]').first().textContent();
  await app.locator('[data-ie="status"]').first().click();
  await page.locator('.pm-pick-opt:not(.is-current):not([aria-disabled])').first().click();
  await expect(app.locator('[data-ie="status"]').first()).not.toHaveText(was);
  await stillOn(it.key);
  if (await app.locator('[data-open-card="checklist"]:visible').count()) await app.locator('[data-open-card="checklist"]').click();
  await app.locator('[data-check-add] input').fill('Measure twice');
  await app.locator('[data-check-add] input').press('Enter');
  await app.locator('[data-step]', { hasText: 'Measure twice' }).locator('[data-check]').check();
  await expect.poll(async () => (await sql(page, 'select count(*)::int n from pm_checklist where item_id = $1 and done', [it.id]))[0].n).toBe(1);
  await stillOn(it.key);

  await page.goBack();
  await expect(app.locator('.kcard').first()).toBeVisible();
  await expect(page).toHaveURL(/#\/projects\/p\/STY\/board/);

  // a link in the panel to another item
  if (!(await peek.count())) await page.locator('.kcard', { hasText: 'Cut the plate' }).locator(`a[href="#/projects/item/${it.key}"]`).first().click();
  await peek.locator(`.peek-page a[href="#/projects/item/${other.key}"]`).first().click();
  await expect(app.locator('h1')).toContainText('Other work');
  await comment('On the other one');
  await stillOn(other.key);

  // a request opened from the list in Orders
  await sql(page, `insert into requests (request_number, title, status, season, requester) values ('SG27-978', 'Panel test', 'Submitted', (select value ->> 'season' from app_settings where key = 'general'), 'Someone Else')`);
  await open(page, '/orders/#/requests', 'tr[data-href]');
  await page.locator('#results tr[data-href]', { hasText: 'Panel test' }).click();
  await peek.locator('[data-peek-full]').click();
  await expect(peek).toHaveCount(0);
  await app.locator('[data-comment-form] .rt-area').click();
  await page.keyboard.type('Ordered it');
  await page.keyboard.press('Enter');
  await expect(app.locator('.os-comment')).toContainText('Ordered it');
  await expect(page).toHaveURL(/#\/requests\/SG27-978$/);
  await page.goBack();
  await expect(page.locator('#results tr[data-href]', { hasText: 'Panel test' })).toBeVisible();
  expect(problems).toEqual([]);
});
