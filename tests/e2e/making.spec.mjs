// A making Space (148): started from its template, a builder picked, a second process added with its own form, and one request from
// "New request" with a 3D file to "Got it".
//
//   PW_PORT=5305 npx playwright test making        (SHOTS=<folder> also saves pictures)
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';
import { shots } from './workbenchSpace.mjs';

const pw = ['mk', 'fake', 'e2e', '148'].join('-');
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
  // a picture goes in the description: one choice says how it's asked for
  await expect(page.locator('[data-questions] [data-name]', { hasText: 'Pictures' })).toHaveCount(0);
  const picture = q('What is it for\\?').locator('[data-picture]');
  await expect(picture).toHaveValue('optional');
  await expect(preview.locator('[data-pic-ask]')).toContainText('Paste a picture of the part here');
  await picture.selectOption('off');
  await expect(preview.locator('[data-pic-ask]')).toHaveCount(0);
  await picture.selectOption('required');
  await expect(preview.locator('[data-pic-ask="required"]')).toBeVisible();
  await expect(q('What is it for\\?').locator('[data-about]')).toContainText('picture required');
  await shot(page, '6-what-we-ask-for');
  await q('Model').locator('.pm-q-hint').fill('One part per request, please.');
  await expect(preview).toContainText('One part per request, please.');
  await page.locator('[data-save]').click();
  await expect(page.locator('.os-toast')).toContainText('Saved');
  await expect(picture).toHaveValue('required');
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
  await expect(page.locator('[data-add] [name=role] option')).toHaveText(['Can send requests', 'Works here', 'Runs it']);
  await expect(page.locator('[data-add] [name=role] option:checked')).toHaveText('Can send requests');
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
  const [area, hint] = [page.locator('dialog .rt-area'), page.locator('dialog [data-pic-ask]')];
  const pics = area.locator('img');
  // it can't be sent without one
  await send(page);
  await expect(hint.locator('.field-error')).toContainText('This needs a picture');
  expect((await sql(page, 'select 1 from pm_items')).length).toBe(0);
  await shot(page, '10-needs-a-picture');
  await page.locator('#pm-new-title').focus();
  await page.keyboard.press('Control+V');
  await expect(pics).toHaveCount(1);
  await expect(hint).toContainText('Picture added');
  await expect(hint.locator('.field-error')).toBeHidden();
  await expect(page.locator('#pm-new-title')).toHaveValue('Example bracket');
  // words stay words, also in the big text box
  await page.evaluate(() => navigator.clipboard.writeText('For the example mount'));
  await area.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+V');
  await expect(area).toContainText('For the example mount');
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
  // taken out again, the hint asks again only when none is left
  await pics.nth(2).click();
  await page.locator('dialog .rt-pic-tools [data-off]').click();
  await expect(pics).toHaveCount(2);
  await expect(hint).toHaveClass(/is-done/);
  // sized by its corner
  await pics.nth(0).click();
  await page.locator('dialog .rt-pic-size').press('Home');
  await page.locator('dialog .rt-pic-size').press('ArrowRight');
  await expect(pics.nth(0)).toHaveAttribute('width', '60');
  // what would be sent has it at once, not only when the keys have rested
  expect(await page.locator('dialog .rt-area').first().evaluate((x) => [...x.closest('.rt, .field, dialog').querySelectorAll('textarea')].some((b) => / 60x30\)/.test(b.value)))).toBe(true);
  await shot(page, '1-request-form');

  // one upload fails: the request is sent once, and that picture waits with Try again
  await sql(page, `create or replace function add_attachment(p_kind text, p_owner uuid, p_path text, p_url text, p_file_name text, p_size bigint, p_mime text, p_label text) returns uuid language plpgsql as $$ begin if p_mime = 'model/stl' then raise exception 'The example network is down.'; end if;
    insert into attachments (pm_item_id, path, file_name, size, mime, label, uploaded_by) values (p_owner, p_path, p_file_name, p_size, p_mime, p_label, auth.uid()) returning id into p_owner; return p_owner; end $$`);
  await send(page);
  await expect(page.locator('.pm-dialog-error')).toContainText('MAKE-1 is sent, but one file isn\'t with it yet');
  await expect(answer('model')).toContainText('The example network is down');
  await shot(page, '9-an-upload-failed');
  await sql(page, `create or replace function add_attachment(p_kind text, p_owner uuid, p_path text, p_url text, p_file_name text, p_size bigint, p_mime text, p_label text) returns uuid language plpgsql as $$ begin
    insert into attachments (pm_item_id, path, file_name, size, mime, label, uploaded_by) values (p_owner, p_path, p_file_name, p_size, p_mime, p_label, auth.uid()) returning id into p_owner; return p_owner; end $$`);
  await answer('model').locator('[data-retry]').click();
  await expect(answer('model').locator('[data-retry]')).toHaveCount(0);
  await page.locator('dialog [data-cancel]').click();
  await expect(page.locator('.pm-card', { hasText: 'Example bracket' })).toBeVisible();
  const kept = await sql(page, `select i.id, i.key, i.owner_id, i.description, a.field_key, a.mime from pm_items i join attachments a on a.pm_item_id = i.id and a.picture is null`);
  expect(kept.map((x) => [x.key, x.owner_id, x.field_key, x.mime])).toEqual([['MAKE-1', null, 'model', 'model/stl']]);
  expect(kept[0].description).toMatch(/!\[\]\(picture:[0-9a-f-]{36} 60x30\)/);
  expect((await sql(page, `select 1 from attachments where pm_item_id = $1 and picture is not null`, [kept[0].id])).length).toBe(2);
  // the requester is offered only their own move
  await open(page, '/projects/#/projects/item/MAKE-1', '[data-feed]');
  await expect(page.locator('.pm-make-people')).toContainText(`Asked by ${RAE.name}`);
  await expect(page.locator('[data-make-move]')).toHaveText(['Withdraw']);
  // on its page: the first picture at the top, the others in the text, no Pictures question and nothing in Files & links
  await expect(page.locator('[data-desc-card] img')).toHaveCount(1);
  const shown = page.locator('[data-request] .pm-make-pic img, [data-desc-card] img');
  await expect(shown).toHaveCount(2);
  await expect.poll(() => shown.first().evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(answer('pictures')).toHaveCount(0);
  await expect(page.locator('[data-card="files"]')).toBeHidden();
  // a request from before: its Pictures answer is still there, with its caption and size, and asks for no more
  await sql(page, `insert into pm_fields (project_id, key, name, type, type_ids, sort) select project_id, 'pictures', 'Pictures', 'pictures', array[type_id], 99 from pm_items where key = 'MAKE-1'`);
  await sql(page, `insert into attachments (pm_item_id, path, file_name, size, mime, label, field_key, width, uploaded_by) select id, 'item/' || id || '/old.png', 'old.png', 10, 'image/png', 'From before', 'pictures', 240, reporter_id from pm_items where key = 'MAKE-1'`);
  await page.reload();
  await expect(answer('pictures').locator('.pm-pic')).toHaveCount(1);
  await expect(answer('pictures').locator('[data-caption]')).toHaveValue('From before');
  await expect(answer('pictures').locator('.pm-answer-add')).toBeHidden();
  await sql(page, `delete from attachments where label = 'From before'`);
  await page.reload();
  await expect(page.locator('[data-feed]')).toBeVisible();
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
    await expect(page.locator('[data-request] .os-step.is-now')).toContainText(now);
    await page.locator('[data-request] [data-make-move]', { hasText: name }).click();
  };
  await expect(page.locator('[data-request] .os-step.is-now')).toContainText('Requested');
  // its card on the board says what is asked for and by whom, and has the button to take it
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/MAKE/board', '.pm-card');
  const asked = page.locator('.pm-card', { hasText: 'Example bracket' });
  await expect(asked.locator('.pm-card-asked')).toHaveText(/^4 pieces/);
  await expect(asked.locator('.pm-card-end').getByRole('img', { name: RAE.name })).toBeVisible();
  await expect.poll(() => asked.locator('.pm-card-cover').evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
  await shots(page, 'wb-05-card');
  await asked.getByRole('button', { name: 'Review it' }).click();
  await expect(asked.getByRole('button', { name: 'Review it' })).toHaveCount(0);
  await open(page, '/projects/#/projects/item/MAKE-1', '[data-feed]');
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
  await expect(page.locator('[data-request] [data-next]')).toContainText('Ready for you to pick up');
  await expect(page.locator('[data-request] [data-next]')).toContainText('On the example shelf. 4 good pieces.');
  await step('Ready to pickup', 'Got it');
  await expect.poll(async () => (await sql(page, `select s.name from pm_items i join pm_statuses s on s.id = i.status_id where i.key = 'MAKE-1'`))[0].name).toBe('Done');
  expect(problems).toEqual([]);
});
