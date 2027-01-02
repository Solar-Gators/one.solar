// What people put in a work item, as they do it (139): found by what's written in it, a CAD path, a pasted photo, pinned results, "Waiting on…", changing a comment, an empty item that stays short, and the phone's owner / due / priority.
//
//   PW_PORT=5180 npx playwright test itemInformation
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const MIA = { name: 'Mia Lopez', email: 'ii-mia@ufl.edu', password: ['ii', 'fake', 'e2e', '139'].join('-') };
const paste = (page, where, { text = '', image = false }) => page.locator(where).first().evaluate(async (box, [t, img]) => {
  const data = new DataTransfer();
  if (t) data.setData('text/plain', t);
  if (img) {
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
    c.getContext('2d').fillRect(0, 0, 40, 30);
    data.items.add(new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'image.png', { type: 'image/png' }));
  }
  box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, [text, image]);

test('a result, a path, a photo and a reason go in, and are found again', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, MIA, ['member', 'admin']);
  await sql(page, `update profiles set accepted_at = now() where email = $1`, [MIA.email]);
  await open(page, '/projects/#/projects', '#app h1');
  const it = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'PAK', name: 'Pack' } });
    const [{ id }] = await window.fakeSql(`select id from pm_types where project_id = $1 and name = 'Task'`, [space.id]);
    const make = (title) => call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: id, title } });
    await make('Something else');
    return make('Busbar test');
  });
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/item/${it.key}`, '[data-feed]');
  const toast = page.locator('.os-toast');
  const files = page.locator('[data-card="files"]');

  // ---- an empty item is short: one "+ Add" list
  await expect(page.locator('h1')).toContainText('Busbar test');
  await page.locator('[data-add-row] > summary').click();
  await expect(page.locator('[data-open-card]:visible')).toHaveText(['Checklist', 'Sub-item', 'Dependency', 'File or link']);
  for (const c of ['checklist', 'related', 'files']) await expect(page.locator(`[data-card="${c}"]`)).toBeHidden();
  await page.locator('[data-open-card="files"]').click();
  await expect(files.locator('[name="what"]')).toBeFocused();

  // ---- a folder path is text with a Copy button, never a link; nonsense says why
  await files.locator('[name="what"]').fill('the blue folder');
  await files.locator('[name="what"]').press('Enter');
  await expect(files.locator('[data-file-error]')).toContainText('isn\'t a link or a folder path');
  await expect(files.locator('[name="what"]')).toHaveValue('the blue folder');
  await files.locator('[name="what"]').fill('"C:\\Team\\Car Five\\Battery Pack"');   // as Windows copies it
  await files.locator('[name="what"]').press('Enter');
  await expect(files.locator('.pm-path')).toHaveText('C:\\Team\\Car Five\\Battery Pack');
  await expect(files.locator('.pm-file a')).toHaveCount(0);
  await expect(files.locator('.sp-tip-line')).toBeVisible();   // a path isn't a file yet
  await page.evaluate(() => { window.copied = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copied = t; } } }); });
  await files.getByRole('button', { name: 'Copy path' }).click();
  expect(await page.evaluate(() => window.copied)).toBe('C:\\Team\\Car Five\\Battery Pack');

  // ---- a photo pasted beside the texts goes in the files (one pasted in a text: textPictures.spec.mjs); words win over a picture (Excel copies both)
  await page.locator('[data-comment] .rt-area').click();
  await page.keyboard.type('Result: 52 C next to the main fuse');
  await paste(page, '[name="what"]', { image: true });
  await expect(files.locator('.pm-photo')).toHaveCount(1);
  await expect(files.locator('.sp-tip-line')).toBeHidden();   // the tip goes with the first file
  await expect(files.locator('.pm-photo .pm-file-name')).toHaveText(/^Photo .*\.png$/);
  await expect(page.locator('[data-comment] .rt-area')).toHaveText('Result: 52 C next to the main fuse');
  await paste(page, '[name="what"]', { image: true, text: 'a cell' });
  await files.locator('.pm-photo [data-file-name]').click();
  await page.locator('dialog #ask-text').fill('Busbar after the run');
  await page.locator('dialog [type=submit], dialog .btn-primary').last().click();
  await expect(files.locator('.pm-photo .pm-file-name')).toHaveText('Busbar after the run');
  await expect(files.locator('.pm-photo')).toHaveCount(1);

  // ---- "Add a photo" next to Comment: in the files too, not in the comment
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-comment]').getByText('Add a photo').click()]);
  await chooser.setFiles([{ name: 'bench.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }]);
  await expect(files.locator('.pm-photo')).toHaveCount(2);
  await expect(page.locator('[data-comment] .rt-area')).toHaveText('Result: 52 C next to the main fuse');
  await expect(page.locator('[data-comment] .rt-area img')).toHaveCount(0);

  // ---- a comment: changed in place, then pinned
  await page.locator('[data-comment] [type=submit]').click();
  await expect(page.locator('.pm-feed-comment')).toHaveCount(1);
  await page.locator('[data-edit-comment]').click();
  await page.locator('[data-comment-body] .rt-area').press('End');
  await page.keyboard.type(', lid off');
  await page.locator('[data-comment-body] [type=submit]').click();
  await expect(page.locator('.pm-feed-comment')).toContainText('main fuse, lid off');
  await expect(page.locator('.pm-feed-comment')).toContainText('edited');
  await expect(page.locator('.pm-pins')).toHaveCount(0);
  await page.locator('[data-pin]').click();
  await expect(page.locator('.pm-pins')).toContainText('main fuse, lid off');
  await expect(page.locator('.pm-pins h2')).toHaveText('Pinned');
  await page.locator('.pm-pins').getByRole('button', { name: 'Unpin' }).click();
  await expect(page.locator('.pm-pins')).toHaveCount(0);
  await page.locator('.pm-feed').getByRole('button', { name: 'Pin', exact: true }).click();
  await expect(page.locator('.pm-pins')).toHaveCount(1);

  // ---- waiting on someone: said at the top, on the card, and in plain words in the history
  await page.locator('.pm-wait-btn').click();
  await page.locator('dialog #ask-text').fill('Alex, until Friday');
  await page.locator('dialog').getByRole('button', { name: 'Mark as blocked' }).click();
  await expect(page.locator('.alert-error')).toContainText('Waiting on: Alex, until Friday');
  await expect(page.locator('.pm-wait-btn')).toHaveCount(0);
  await page.locator('[data-activity-tab="history"]').click();
  await expect(page.locator('[data-feed]')).toContainText('marked it as blocked');
  await expect(page.locator('[data-feed]')).toContainText('Waiting on: nothing → Alex, until Friday');
  await expect(page.locator('[data-feed]')).not.toContainText('blocked_reason');
  await page.locator('.pm-pins [data-go-comment]').click();   // from the history back to the comment itself
  await expect(page.locator('.pm-feed-comment.is-found')).toBeVisible();

  // ---- the board: the card's reason, and search in what's written
  await page.evaluate(() => { location.hash = '#/projects/p/PAK/board'; });
  const card = page.locator('.kcard', { hasText: 'Busbar test' });
  await expect(card).toContainText('Waiting on Alex, until Friday');
  await page.locator('[data-f="q"]').fill('MAIN FUSE');
  await expect(page.locator('.kcard')).toHaveCount(1);
  await expect(card.locator('.pm-found')).toContainText('In a pinned comment:');
  await expect(card.locator('.pm-found mark')).toHaveText('main fuse');
  await page.locator('[data-f="q"]').fill('nothing like it');
  await expect(page.locator('.empty')).toContainText('Nothing on this board matches "nothing like it"');
  await page.locator('[data-clear-all]').click();
  await expect(page.locator('.kcard')).toHaveCount(2);

  // ---- New item: the cursor is in the title
  await page.locator('h1').click();
  await page.keyboard.press('c');
  await expect(page.locator('dialog[open] [name="f:title"], dialog[open] [name="title"]').first()).toBeFocused();
  await page.keyboard.press('Escape');

  // ---- a phone: owner and due date right under the title, once
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((k) => { location.hash = `#/projects/item/${k}`; }, it.key);
  await expect(page.locator('.pm-top')).toContainText('Owner');
  await expect(page.locator('.pm-top')).toContainText('Due');
  await expect(page.locator('[data-ie="owner"]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await expect(toast.filter({ hasText: 'Couldn\'t' })).toHaveCount(0);
  expect(problems).toEqual([]);
});
