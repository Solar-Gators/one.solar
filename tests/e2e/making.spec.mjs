// A making Space (150): started from its template, a builder picked, a second process added with its own form, and one request from
// "New request" with a 3D file to "Got it".
//
//   PW_PORT=5305 npx playwright test making        (SHOTS=<folder> also saves pictures)
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const pw = ['mk', 'fake', 'e2e', '150'].join('-');
const LEA = { name: 'Lea Example', email: 'mk-lea@ufl.edu', password: pw };
const PAT = { name: 'Pat Example', email: 'mk-pat@ufl.edu', password: pw };
const RAE = { name: 'Rae Example', email: 'mk-rae@ufl.edu', password: pw };

const SHOTS = process.env.SHOTS;
async function shot(page, name) {
  if (!SHOTS) return;
  await page.locator('.os-toast [data-close], .os-toast button').first().click({ timeout: 500 }).catch(() => {});
  for (const [w, h] of [[1280, 900], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${SHOTS}/${name}-${w}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} at ${w} fits`).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(300);
}
const signIn = async (page, who) => {
  await page.fill('#l-email', who.email);
  await page.fill('#l-pass', who.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  await page.waitForFunction(() => location.pathname.startsWith('/orders/') && typeof window.fakeSql === 'function');
};
const send = (page) => page.locator('dialog .btn-primary[type=submit]').click();

test('set up a making Space, then a request goes from sent to picked up', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  for (const who of [PAT, RAE]) {
    await signUp(page, who, ['member']);
    await sql(page, `update profiles set accepted_at = now() where email = $1`, [who.email]);
    await signOut(page);
  }
  await signUp(page, LEA, ['member', 'admin']);
  await sql(page, `update profiles set accepted_at = now() where email = $1`, [LEA.email]);

  // ---- the lead sets it up
  await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  await page.locator('.os-create-btn').click();
  await expect(page.locator('#np-template option:checked')).not.toHaveText(/Build/);
  await expect(page.locator('#np-key')).toHaveValue('');
  await page.locator('#np-template').selectOption({ label: 'Build (3D prints)' });
  await expect(page.locator('#np-name')).toHaveValue('Build');
  await expect(page.locator('#np-key')).toHaveValue('MAKE');
  await send(page);
  await expect(page.locator('.os-create-btn')).toContainText('New request');
  await page.goto('/projects/#/projects/p/MAKE/settings/making');
  const row = (name) => page.locator('.pm-processes li', { hasText: name });
  await expect(row('3D print')).toContainText('No builders yet');
  await row('3D print').getByRole('button', { name: 'Add a builder' }).click();
  await page.locator('.pm-pick-q').fill('Pat');
  await page.locator('.pm-pick-opt', { hasText: 'Pat Example' }).click();
  await expect(row('3D print').locator('.chip')).toContainText('Pat Example');

  // what it asks for: every hint is in its row, and what the preview says is on the page
  const q = (name) => page.locator('[data-questions] li', { has: page.locator('[data-name]', { hasText: new RegExp(`^${name}$`) }) });
  await row('3D print').getByRole('link', { name: 'What we ask for' }).click();
  await expect(q('Model').locator('.pm-q-hint')).toHaveValue('One part per request.');
  await expect(q('Drawing').locator('[data-need]')).toHaveValue('off');
  const preview = page.locator('[data-preview]');
  for (const hint of await preview.locator('.hint').allTextContents()) expect(await page.locator('.pm-q-hint').evaluateAll((n) => n.map((x) => x.value))).toContain(hint);
  await expect(preview).toContainText('Pictures');
  await shot(page, '6-what-we-ask-for');
  await q('Model').locator('.pm-q-hint').fill('One part per request, please.');
  await expect(preview).toContainText('One part per request, please.');
  await page.locator('[data-save]').click();
  await expect(page.locator('.os-toast')).toContainText('Saved');
  await page.goto('/projects/#/projects/p/MAKE/settings/making');

  // another process: same steps, questions of its own, no builders
  await page.getByRole('button', { name: 'Add a process' }).click();
  await page.fill('#pr-name', 'Example process');
  await shot(page, '5-add-a-process');
  await send(page);
  await expect(page.locator('.pm-questions h2')).toContainText('Example process');
  await q('Model').locator('[data-edit]').click();
  await page.fill('#q-name', 'Flat cut file');
  for (const k of ['STL', '3MF', 'STEP', 'DXF']) await page.locator(`[data-kind-on="${k}"]`).click();
  await expect(q('Flat cut file').locator('[data-about]')).toHaveText('File: DXF');
  await expect(preview).toContainText('DXF, up to 10 MB');
  await shot(page, '7-a-file-question');
  await q('Material').locator('[data-edit]').click();
  await page.fill('#q-options', 'Example sheet\nNot sure');
  await shot(page, '8-a-choice-question');
  await page.locator('[data-add]').click();
  await page.locator('[data-new="files"]').click();
  await page.fill('#q-name', 'Sketch');
  await q('Sketch').locator('[data-need]').selectOption('required');
  await q('Sketch').locator('[data-move="-1"]').click();
  await page.locator('[data-save]').click();
  await expect(page.locator('.os-toast', { hasText: 'Saved' })).toBeVisible();
  await expect(q('Sketch').locator('[data-need]')).toHaveValue('required');
  await page.getByRole('link', { name: '← Processes and builders' }).click();
  await expect(row('Example process')).toContainText('No builders yet');
  await shot(page, '4-builders');
  // the People list doesn't offer "Builder": that's the list above
  await page.goto('/projects/#/projects/p/MAKE/settings/people');
  await expect(page.locator('[data-add] [name=role] option')).toHaveText(['Project Administrator', 'Requester']);
  await expect(page.locator('[data-add] [name=role] option:checked')).toHaveText('Requester');
  await signOut(page);

  // ---- someone asks, with a file
  await signIn(page, RAE);
  await open(page, '/projects/#/projects/p/MAKE/board', '.os-create-btn:has-text("New request")');
  await page.locator('.os-create-btn').click();
  await page.locator('#pm-new-type').selectOption({ label: '■ Example process' }).catch(() => page.locator('#pm-new-type').selectOption({ index: 1 }));
  await expect(page.locator('dialog [data-fields]')).toContainText('Flat cut file');
  await expect(page.locator('dialog [data-fields] option', { hasText: 'Example sheet' })).toHaveCount(1);
  await page.locator('#pm-new-type').selectOption({ index: 0 });
  await page.fill('#pm-new-title', 'Example bracket');
  const field = (label) => page.locator('dialog .field', { hasText: label }).locator('input, textarea, select').first();
  const answer = (key) => page.locator(`[data-answer="${key}"]`);
  await expect(field('How many')).toHaveValue('1');
  await field('How many').fill('4');
  await field('Material').selectOption('PETG');
  await field('Needed by').fill('2027-02-01');
  await send(page);
  await expect(page.locator('dialog[open]')).toBeVisible();   // the model is required
  expect((await sql(page, 'select 1 from pm_items')).length).toBe(0);
  await answer('model').locator('input[type=file]').setInputFiles([{ name: 'bracket.STL', mimeType: '', buffer: Buffer.from('solid x') }, { name: 'notes.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('x') }]);
  await expect(answer('model').locator('[data-problem]')).toContainText('"notes.exe" can\'t go here. This takes STL, 3MF, STEP.');

  // a picture really on the clipboard, pasted while the title has the focus
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copyPicture = () => page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 600, height: 300 });
    const g = c.getContext('2d');
    (g.fillStyle = '#dbe7ff', g.fillRect(0, 0, 600, 300), g.fillStyle = '#1d4ed8', g.fillRect(120, 90, 360, 120), g.fillStyle = '#fff', g.font = '28px sans-serif', g.fillText('Example sketch', 200, 160));
    const blob = await new Promise((done) => c.toBlob(done, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  });
  await copyPicture();
  await page.locator('#pm-new-title').focus();
  await page.keyboard.press('Control+V');
  const pics = answer('pictures').locator('.pm-pic');
  await expect(pics).toHaveCount(1);
  await expect(page.locator('#pm-new-title')).toHaveValue('Example bracket');
  // words stay words, also in the big text box
  await page.evaluate(() => navigator.clipboard.writeText('For the example mount'));
  await page.locator('dialog .rt-area').last().click();
  await page.keyboard.press('Control+V');
  await expect(page.locator('dialog .rt-area').last()).toContainText('For the example mount');
  await expect(pics).toHaveCount(1);
  await copyPicture();
  await page.keyboard.press('Control+V');
  await expect(pics).toHaveCount(2);
  // dropped on the form
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], 'dropped.png', { type: 'image/png' }));
    document.querySelector('dialog #pm-new-title').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(pics).toHaveCount(3);
  await pics.nth(2).locator('[data-off]').click();
  await expect(pics).toHaveCount(2);
  await pics.nth(0).locator('[data-caption]').fill('Where it goes');
  // the corner sits on the picture, also before anyone sized it
  for (const p of await pics.all()) {
    const [img, grip] = [await p.locator('img').boundingBox(), await p.locator('.pm-pic-size').boundingBox()];
    expect(Math.abs(img.x + img.width - (grip.x + grip.width / 2))).toBeLessThan(15);
  }
  // sized by its corner, its shape kept, never wider than the form
  const frame = pics.nth(0).locator('.pm-pic-frame');
  const drag = async (dx) => {
    const grip = pics.nth(0).locator('.pm-pic-size');
    await grip.scrollIntoViewIfNeeded();
    const at = await grip.boundingBox();
    await page.mouse.move(at.x + 14, at.y + 14);
    await page.mouse.down();
    await page.mouse.move(at.x + 14 + dx, at.y + 20, { steps: 5 });
    await page.mouse.up();
  };
  const was = (await frame.boundingBox()).width;
  await drag(-100);
  const now = await frame.locator('img').boundingBox();
  expect(Math.abs(was - 100 - now.width)).toBeLessThan(3);
  expect(Math.abs(now.width / now.height - 2)).toBeLessThan(0.05);
  await drag(3000);
  expect((await frame.boundingBox()).width).toBeLessThanOrEqual((await answer('pictures').boundingBox()).width + 1);
  await pics.nth(0).locator('.pm-pic-size').press('Home');
  await expect(pics.nth(0).locator('.pm-pic-size')).toHaveAttribute('aria-valuenow', '80');
  for (let i = 0; i < 8; i++) await pics.nth(0).locator('.pm-pic-size').press('ArrowRight');
  await expect(pics.nth(0).locator('.pm-pic-size')).toHaveAttribute('aria-valuenow', '240');
  await shot(page, '1-request-form');

  // one upload fails: the request is sent once, and that picture waits with Try again
  await sql(page, `create or replace function add_attachment(p_kind text, p_owner uuid, p_path text, p_url text, p_file_name text, p_size bigint, p_mime text, p_label text) returns uuid language plpgsql as $$ begin if p_label = 'Where it goes' then raise exception 'The example network is down.'; end if;
    insert into attachments (pm_item_id, path, file_name, size, mime, label, uploaded_by) values (p_owner, p_path, p_file_name, p_size, p_mime, p_label, auth.uid()) returning id into p_owner; return p_owner; end $$`);
  await send(page);
  await expect(page.locator('.pm-dialog-error')).toContainText('MAKE-1 is sent, but one file isn\'t with it yet');
  await expect(pics.nth(0)).toContainText('The example network is down');
  await expect(pics.nth(0).locator('[data-caption]')).toHaveValue('Where it goes');
  await shot(page, '9-an-upload-failed');
  await sql(page, `create or replace function add_attachment(p_kind text, p_owner uuid, p_path text, p_url text, p_file_name text, p_size bigint, p_mime text, p_label text) returns uuid language plpgsql as $$ begin
    insert into attachments (pm_item_id, path, file_name, size, mime, label, uploaded_by) values (p_owner, p_path, p_file_name, p_size, p_mime, p_label, auth.uid()) returning id into p_owner; return p_owner; end $$`);
  await pics.nth(0).locator('[data-retry]').click();
  await expect(pics.nth(0).locator('[data-retry]')).toHaveCount(0);
  await page.locator('dialog [data-cancel]').click();
  await expect(page.locator('.pm-card', { hasText: 'Example bracket' })).toBeVisible();
  const kept = await sql(page, `select i.key, i.owner_id, i.description, a.field_key, a.label, a.width, a.mime from pm_items i join attachments a on a.pm_item_id = i.id order by a.field_key, a.width nulls last`);
  expect(kept.map((x) => [x.key, x.owner_id, x.field_key, x.label, x.width, x.mime])).toEqual([['MAKE-1', null, 'model', '', null, 'model/stl'], ['MAKE-1', null, 'pictures', 'Where it goes', 240, 'image/png'], ['MAKE-1', null, 'pictures', '', null, 'image/png']]);
  // the requester is offered only their own move
  await open(page, '/projects/#/projects/item/MAKE-1', '[data-feed]');
  await expect(page.locator('#app')).toContainText('Requester');
  // on its page: the same pictures at the size they were given, and more can be pasted, sized and removed
  const [mine, sized] = [answer('pictures').locator('.pm-pic'), async (label) => (await sql(page, `select width from attachments where label = $1`, [label]))[0]?.width];
  await expect(mine).toHaveCount(2);
  await expect(page.locator('[data-card="files"]')).toBeHidden();
  await mine.first().locator('.pm-pic-size').press('ArrowRight');
  await expect.poll(() => sized('Where it goes')).toBe(260);
  await copyPicture();
  await page.locator('h1').first().click({ position: { x: 1, y: 1 } }).catch(() => {});
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+V');
  await expect(mine).toHaveCount(3);
  await expect.poll(async () => (await sql(page, `select 1 from attachments where field_key = 'pictures'`)).length).toBe(3);
  await mine.last().locator('[data-off]').click();
  await page.locator('dialog .btn-danger').click();
  await expect(mine).toHaveCount(2);
  await expect(mine.first().locator('[data-caption]')).toHaveValue('Where it goes');   // the retried one kept its place
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, '3-one-job');
  await signOut(page);

  // ---- the builder
  await signIn(page, PAT);
  expect((await sql(page, `select title from pm_notifications n join profiles p on p.id = n.user_id where p.email = $1`, [PAT.email])).map((x) => x.title)).toEqual(['New request: Example bracket']);
  if (SHOTS) {   // made-up requests, so the board isn't empty
    await sql(page, `insert into pm_items (project_id, type_id, seq, key, title, status_id, category, custom, due_date, reporter_id, created_by, owner_id, rank)
      select t.project_id, t.id, 10 + v.n, 'MAKE-' || (10 + v.n), v.title, s.id, s.category, jsonb_build_object('how_many', v.n, 'material', 'PLA'), ('2027-02-0' || v.n)::date, r.id, r.id, case when v.n > 1 then p.id end, v.n * 1000
      from (values (1, 'Example cable clip', 'Requested'), (2, 'Example duct', 'Reviewing'), (3, 'Example spacer', 'In progress'), (4, 'Example cover', 'Ready to pickup'), (5, 'Example knob', 'Done')) v(n, title, step)
      join pm_types t on t.name = '3D print' join pm_statuses s on s.project_id = t.project_id and s.name = v.step
      join profiles r on r.email = $1 join profiles p on p.email = $2`, [RAE.email, PAT.email]);
    await open(page, '/projects/#/projects/p/MAKE/board', '.pm-card');
    await shot(page, '2-board');
  }
  await open(page, '/projects/#/projects/item/MAKE-1', '[data-feed]');
  const step = async (now, name) => {
    await expect(page.locator('.pm-status-btn')).toContainText(now);
    await expect(async () => {   // the page may still be drawing itself again after the last move
      const there = page.locator('.pm-pick-opt', { hasText: name });
      if (!(await there.count()) && (await page.locator('.pm-pick-opt').count())) await page.keyboard.press('Escape');   // opened just before the last move was in: its list is the old one
      if (!(await there.count())) await page.locator('.pm-status-btn [data-ie="status"]').first().click({ timeout: 3000 });
      await page.locator('.pm-pick-opt', { hasText: name }).first().click({ timeout: 3000 });
    }).toPass({ timeout: 40_000 });
  };
  await step('Requested', 'Review');
  await expect(page.locator('#app')).toContainText('Reviewing');
  await step('Reviewing', 'Start');
  await expect(page.locator('#app')).toContainText('In progress');
  await step('In progress', 'Ready to pickup');
  await page.locator('dialog .field', { hasText: 'Good pieces' }).locator('input').fill('4');
  await page.locator('dialog .rt-area').click();
  await page.keyboard.type('On the example shelf');
  await send(page);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const [n] = await sql(page, `select body from pm_notifications n join profiles p on p.id = n.user_id where p.email = $1 and title like '"Ready to pickup"%'`, [RAE.email]);
  expect(n.body).toContain('On the example shelf');
  await signOut(page);

  // ---- picked up
  await signIn(page, RAE);
  await open(page, '/projects/#/projects/item/MAKE-1', '[data-feed]');
  await step('Ready to pickup', 'Got it');
  await expect.poll(async () => (await sql(page, `select s.name from pm_items i join pm_statuses s on s.id = i.status_id where i.key = 'MAKE-1'`))[0].name).toBe('Done');
  expect(problems).toEqual([]);
});
