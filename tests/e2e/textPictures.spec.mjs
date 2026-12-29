// Pictures inside a work item's texts (161): pasted, dropped and chosen, sized with the mouse and the keyboard, described, undone, read on a phone,
// and never half saved: Save and Enter wait for one that's still uploading, and leaving asks.
//
//   PW_PORT=5180 npx playwright test textPictures
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

const MIA = { name: 'Mia Lopez', email: 'tp-mia@ufl.edu', password: ['tp', 'fake', 'e2e', '161'].join('-') };
/** Pastes or drops made-up pictures: [[width, height, type?], …], or words. `at`: 'paste' or 'drop'. */
const give = (page, where, pics, { how = 'paste', text = '' } = {}) => page.locator(where).first().evaluate(async (box, [list, kind, words]) => {
  const data = new DataTransfer();
  if (words) data.setData('text/plain', words);
  for (const [w, h, type = 'image/png'] of list) {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const x = c.getContext('2d');
    x.fillStyle = '#2266aa';
    x.fillRect(0, 0, w, h);
    data.items.add(new File([await new Promise((r) => c.toBlob(r, type))], 'image.png', { type }));
  }
  if (kind === 'paste') return void box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  const last = (box.lastElementChild || box).getBoundingClientRect();
  box.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: last.left + 3, clientY: last.top + 5 }));
}, [pics, how, text]);
/** Uploads wait until letGo(), or fail. */
const hold = (page) => page.evaluate(async () => {
  const { supabase } = await import('/orders/js/supabase.js');
  const real = supabase.storage.from;
  window.uploads = 'hold';
  supabase.storage.from = (b) => ({ ...real(b), upload: async (...a) => {
    while (window.uploads === 'hold') await new Promise((r) => setTimeout(r, 50));
    return window.uploads === 'fail' ? { error: { message: 'The connection was lost.' } } : real(b).upload(...a);
  } });
});
const uploads = (page, now) => page.evaluate((s) => (window.uploads = s), now);
const setUp = async (page) => {
  const problems = await watch(page);
  await signUp(page, MIA, ['member', 'admin']);
  await sql(page, `update profiles set accepted_at = now() where email = $1`, [MIA.email]);
  await open(page, '/projects/#/projects', '#app h1');
  const it = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'PAK', name: 'Pack' } });
    const [{ id }] = await window.fakeSql(`select id from pm_types where project_id = $1 and name = 'Task'`, [space.id]);
    return call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: id, title: 'Busbar test', description: 'Words from before.\nSecond line.' } });
  });
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/item/${it.key}`, '[data-feed]');
  return { problems, it };
};
const saved = async (page, id) => (await sql(page, `select description from pm_items where id = $1`, [id]))[0].description;
const loads = (img) => expect.poll(() => img.evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);

test('a description: paste, size, describe, undo, save, read, drop, and Files stays as it was', async ({ page }) => {
  test.setTimeout(240_000);
  const { problems, it } = await setUp(page);
  const desc = page.locator('[data-desc-card]'), area = desc.locator('[data-desc] .rt-area'), pics = area.locator('img');
  await desc.locator('[data-edit-desc]').click();
  await area.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await give(page, '[data-desc] .rt-area', [[1200, 600]]);
  await expect(pics).toHaveCount(1);
  await page.keyboard.type(' after');
  // where the cursor was, and the words around it stay
  await expect.poll(() => desc.locator('textarea').inputValue()).toMatch(/^Words from before\.!\[\]\(picture:[0-9a-f-]{36} 480x240\) after\nSecond line\.$/);
  await expect(pics).not.toHaveClass(/is-waiting/);

  // sized with the mouse, taken back with Ctrl+Z
  await pics.click();
  const grip = area.locator('xpath=..').locator('.rt-pic-size');
  const at = await grip.boundingBox();
  await page.mouse.move(at.x + 14, at.y + 14);
  await page.mouse.down();
  await page.mouse.move(at.x - 146, at.y - 40, { steps: 5 });
  await page.mouse.up();
  await expect(pics).toHaveAttribute('width', '320');
  await expect(pics).toHaveAttribute('height', '160');
  await area.press('Control+z');
  await expect(pics).toHaveAttribute('width', '480');
  await area.press('Control+y');
  await expect(pics).toHaveAttribute('width', '320');
  // with the keyboard alone: chosen with Shift and an arrow, Tab to its size
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft', { delay: 5 });
  for (let i = 0; i < ' after'.length - 1; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(grip).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(grip).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(pics).toHaveAttribute('width', '280');
  await expect.poll(() => desc.locator('textarea').inputValue()).toContain(' 280x140)');
  await expect(grip).toBeFocused();
  // what it shows, for people who can't see it
  await area.locator('xpath=..').getByRole('button', { name: 'Describe' }).click();
  await page.keyboard.type('The "busbar" [new]');
  await page.keyboard.press('Enter');
  await expect(pics).toHaveAttribute('alt', "The 'busbar' new");
  // removed, and back with Undo
  await pics.click();
  await area.locator('xpath=..').getByRole('button', { name: 'Remove' }).click();
  await expect(pics).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(pics).toHaveCount(1);
  await page.keyboard.press('Control+Enter');

  const shown = desc.locator('.pm-rich img');
  await expect(shown).toHaveAttribute('width', '280');
  await loads(shown);
  expect(await saved(page, it.id)).toMatch(/^Words from before\.!\[The 'busbar' new\]\(picture:[0-9a-f-]{36} 280x140\) after\nSecond line\.$/);
  await expect(page.locator('[data-card="files"]')).toBeHidden();
  // big, and closed again
  await desc.getByRole('button', { name: /busbar' new: see the picture larger/ }).click();
  const big = page.locator('dialog.rt-view');
  await expect(big.locator('img')).toBeVisible();
  expect((await big.locator('img').boundingBox()).width).toBeGreaterThan(600);
  await page.keyboard.press('Escape');
  await expect(big).toHaveCount(0);

  // dropped on "done means", with one chosen by the button; words win over a picture that comes with them; an SVG isn't taken
  await page.locator('[data-edit-field="acceptance"]').click();
  const done = page.locator('.pm-ief .rt-area');
  await done.click();
  await page.keyboard.type('Looks like this:');
  await give(page, '.pm-ief .rt-area', [[60, 40], [50, 50]], { how: 'drop' });
  await expect(done.locator('img')).toHaveCount(2);
  await give(page, '.pm-ief .rt-area', [[60, 40]], { text: 'from a sheet' });
  await expect(done).toContainText('from a sheet');
  await expect(done.locator('img')).toHaveCount(2);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.pm-ief [data-rt="picture"]').click()]);
  await chooser.setFiles([{ name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') }]);
  await expect(page.locator('.pm-ief .rt-pic-note')).toContainText('isn\'t a picture this can show');
  await page.locator('.pm-ief [type=submit]').click();
  await expect(page.locator('[data-row="acceptance"] .rt-pic')).toHaveCount(2);
  await loads(page.locator('[data-row="acceptance"] .rt-pic img').first());
  // a click on a picture there opens it, it doesn't start editing
  await page.locator('[data-row="acceptance"] .rt-pic').first().click();
  await expect(big).toBeVisible();
  await big.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.pm-ief')).toHaveCount(0);
  await expect(page.locator('[data-card="files"]')).toBeHidden();

  // the same after a reload, also from the picture's own address again
  await page.reload();
  await loads(page.locator('[data-desc] .pm-rich img'));
  // taken out of the text: still kept, and after a day the item offers to remove it for good
  await page.locator('[data-edit-desc]').click();
  await page.locator('[data-desc] .rt-area').press('Control+a');
  await page.keyboard.type('No picture');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('[data-desc] .pm-rich')).toHaveText('No picture');
  await sql(page, `update attachments set created_at = now() - interval '2 days' where picture is not null`);
  await page.reload();
  const unused = page.locator('.pm-unused');
  await unused.locator('summary').click();
  await expect(unused.locator('.pm-photo')).toHaveCount(1);
  await unused.locator('[data-file-remove]').click();
  await answer(page, true);
  await expect(unused).toHaveCount(0);
  expect((await sql(page, `select count(*)::int n from attachments where picture is not null`))[0].n).toBe(2);
  expect(problems).toEqual([]);
});

test('still uploading: Enter and Save wait, leaving asks, a failed one can be tried again, a new item gets its pictures', async ({ page }) => {
  test.setTimeout(240_000);
  const { problems, it } = await setUp(page);
  await hold(page);
  const form = page.locator('[data-comment]'), area = form.locator('.rt-area'), feed = page.locator('[data-feed]');
  await area.click();
  await page.keyboard.type('Look');
  await give(page, '[data-comment] .rt-area', [[300, 200]]);
  await expect(form.locator('.rt-pic-note')).toContainText('Uploading a picture');
  await page.keyboard.press('Enter');
  await expect(form.locator('.rt-pic-note')).toContainText('It saves by itself right after');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  expect(await sql(page, `select 1 from pm_comments`)).toHaveLength(0);
  // the browser's own question when the tab is closed meanwhile
  expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
  await uploads(page, 'go');
  await expect(feed.locator('.rt-pic img')).toHaveCount(1);
  await loads(feed.locator('.rt-pic img'));
  expect(await sql(page, `select 1 from pm_comments`)).toHaveLength(1);
  await expect(area.locator('img')).toHaveCount(0);

  // it fails: nothing is posted, and it says so
  await uploads(page, 'fail');
  await area.click();
  await page.keyboard.type('Second');
  await give(page, '[data-comment] .rt-area', [[300, 200]]);
  await expect(form.locator('.rt-pic-note')).toContainText('didn\'t upload: The connection was lost.');
  await form.locator('[type=submit]').click();
  await page.waitForTimeout(300);
  expect(await sql(page, `select 1 from pm_comments`)).toHaveLength(1);
  // to another page and back: the words and the picture are still there, and so is what's wrong with it
  await page.evaluate(() => (location.hash = '#/projects'));
  await expect(form).toHaveCount(0);
  await page.goBack();
  await expect(area.locator('img')).toHaveCount(1);
  await uploads(page, 'go');
  await form.locator('.rt-pic-note [data-again]').click();
  await expect(form.locator('.rt-pic-note')).toBeHidden();
  await form.locator('[type=submit]').click();
  await expect(feed.locator('.rt-pic img')).toHaveCount(2);

  // the New item window: Esc asks when only a picture is in it, and Create waits
  await uploads(page, 'hold');
  await page.locator('a.back-link[data-up]').click();
  await page.locator('.os-create-btn:has-text("New item")').click();
  const box = page.locator('dialog.pm-create');
  await box.locator('.rt-area').first().click();
  await give(page, 'dialog.pm-create .rt-area', [[2600, 1300, 'image/jpeg']]);
  await expect(box.locator('.rt-area img')).toHaveCount(1);
  await page.keyboard.press('Escape');
  expect(await answer(page, false)).toContain('Close without saving?');
  await box.locator('#pm-new-title').fill('With a picture');
  await box.locator('#pm-new-title').press('Enter');
  await expect(box.locator('.rt-pic-note')).toContainText('It saves by itself');
  await uploads(page, 'go');
  await expect(box).toHaveCount(0);
  const [row] = await sql(page, `select i.key, a.pm_item_id = i.id as its, a.pm_project_id from pm_items i, attachments a where i.title = 'With a picture' and strpos(i.description, a.picture::text) > 0`);
  expect(row).toMatchObject({ its: true, pm_project_id: null });
  await page.evaluate((k) => (location.hash = `#/projects/item/${k}`), row.key);
  await page.locator('[data-desc] .rt-pic img').waitFor();
  await page.reload();   // as everyone else gets it
  const img = page.locator('[data-desc] .rt-pic img');
  await loads(img);
  expect(await img.evaluate((i) => i.naturalWidth)).toBe(1600);   // a big photo is made smaller before it goes
  expect(it.key).not.toBe(row.key);
  expect(problems).toEqual([]);
});

test('Enter right after pasting a big photo takes it along; someone else saving meanwhile loses nobody\'s picture', async ({ page }) => {
  test.setTimeout(240_000);
  const { problems, it } = await setUp(page);
  await page.locator('[data-comment] .rt-area').click();
  await page.keyboard.type('Quick');
  // pasted and sent in the same breath, before the photo has even been read
  await page.locator('[data-comment] .rt-area').evaluate(async (box) => {
    const c = Object.assign(document.createElement('canvas'), { width: 4000, height: 3000 });
    c.getContext('2d').fillRect(0, 0, 4000, 3000);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise((r) => c.toBlob(r, 'image/jpeg'))], 'photo.jpg', { type: 'image/jpeg' }));
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    box.closest('form').requestSubmit();
  });
  await expect(page.locator('[data-feed] .rt-pic img')).toHaveCount(1);
  const [{ body }] = await sql(page, `select body from pm_comments`);
  expect(body).toMatch(/^Quick!\[\]\(picture:[0-9a-f-]{36} \d+x\d+\)$/);

  // someone else saves the description while mine, with a picture, is open
  await page.locator('[data-edit-desc]').click();
  await page.locator('[data-desc] .rt-area').press('Control+End');
  await give(page, '[data-desc] .rt-area', [[300, 200]]);
  await expect(page.locator('[data-desc] .rt-area img')).toHaveCount(1);
  await page.evaluate(async (id) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const [{ version }] = await window.fakeSql('select version from pm_items where id = $1', [id]);
    const { error } = await supabase.rpc('pm_update_item', { p_id: id, p_version: version, p: { description: 'Theirs' } });
    if (error) throw new Error(error.message);
  }, it.id);
  await hold(page);   // saved with one there and one still on its way: both are in what's saved
  await give(page, '[data-desc] .rt-area', [[200, 200]]);
  await expect(page.locator('[data-desc] .rt-area img')).toHaveCount(2);
  const inBox = await page.locator('[data-desc] .rt-area img').evaluateAll((all) => all.map((i) => i.dataset.picture));
  const inText = async () => [...(await saved(page, it.id)).matchAll(/picture:([0-9a-f-]{36})/g)].map((m) => m[1]);
  await page.locator('[data-desc] .rt-area').press('Control+Enter');
  await expect(page.locator('[data-desc] .rt-pic-note')).toContainText('It saves by itself');
  expect(await saved(page, it.id)).toBe('Theirs');
  await uploads(page, 'go');
  expect(await answer(page, false)).toContain('It now says: "Theirs"');
  await expect(page.locator('[data-desc] .rt-area img')).toHaveCount(2);   // mine is still in the box, not over theirs
  expect(await saved(page, it.id)).toBe('Theirs');
  await page.locator('[data-desc] [type=submit]').click();
  await answer(page, true);
  await expect(page.locator('[data-desc] .pm-rich img')).toHaveCount(2);
  expect(await inText()).toEqual(inBox);
  expect(await sql(page, `select 1 from attachments where pm_item_id = $1 and picture = any($2::uuid[])`, [it.id, inBox])).toHaveLength(2);
  expect(await saved(page, it.id)).toMatch(/^Words from before\.\nSecond line\.!\[\]/);
  await page.reload();
  await loads(page.locator('[data-desc] .pm-rich img').last());
  await page.locator('[data-edit-desc]').click();
  await page.locator('[data-desc] .rt-area').press('Control+Home');
  await page.keyboard.type('Again. ');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('[data-desc] .pm-rich')).toContainText('Again. Words');
  expect(await inText()).toEqual(inBox);
  expect(problems).toEqual([]);
});

test('on a phone: as wide as the screen at most, big with a tap, and one that is gone says so', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const { problems, it } = await setUp(page);
  await page.locator('[data-edit-desc]').click();
  await give(page, '[data-desc] .rt-area', [[1600, 900]]);
  const area = page.locator('[data-desc] .rt-area');
  await expect(area.locator('img')).toHaveCount(1);
  await area.locator('img').click();
  await expect(page.locator('[data-desc] .rt-pic-size')).toBeVisible();
  await expect(area.locator('img')).not.toHaveClass(/is-waiting/);
  await page.locator('[data-desc] [type=submit]').click();
  await expect(page.locator('[data-desc] .pm-rich img')).toHaveCount(1);
  // made on a computer, wider than this screen
  await sql(page, `update pm_items set description = regexp_replace(description, ' \\d+x\\d+\\)', ' 900x506)') || E'\\n![Gone](picture:00000000-0000-4000-8000-000000000001 300x200) ![Theirs](https://evil.example/x.png)' where id = $1`, [it.id]);
  await page.reload();
  const pics = page.locator('[data-desc] .pm-rich img');
  await loads(pics.first());
  expect((await pics.first().boundingBox()).width).toBeLessThanOrEqual(390 - 30);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('[data-desc] .rt-pic.is-missing')).toHaveAttribute('aria-label', /Gone\. This picture was removed/);
  await expect(pics).toHaveCount(2);   // an address is never loaded
  await page.locator('[data-desc] .rt-pic').first().tap().catch(() => page.locator('[data-desc] .rt-pic').first().click());
  const big = page.locator('dialog.rt-view');
  await expect(big).toBeVisible();
  expect((await big.boundingBox()).width).toBeLessThanOrEqual(390);
  await big.getByRole('button', { name: 'Close' }).click();
  await expect(big).toHaveCount(0);
  expect(problems).toEqual([]);
});
