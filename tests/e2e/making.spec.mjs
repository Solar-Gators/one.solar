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
  test.setTimeout(400_000);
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
  await page.fill('#np-name', 'Example shop');
  await page.fill('#np-key', 'SHOP');
  await page.locator('#np-template').selectOption({ label: 'Making (3D prints)' });
  await send(page);
  await expect(page.locator('.os-create-btn')).toContainText('New request');
  await page.goto('/projects/#/projects/p/SHOP/settings/making');
  const row = (name) => page.locator('.pm-processes li', { hasText: name });
  await expect(row('3D print')).toContainText('No builders yet');
  await row('3D print').getByRole('button', { name: 'Add a builder' }).click();
  await page.locator('.pm-pick-q').fill('Pat');
  await page.locator('.pm-pick-opt', { hasText: 'Pat Example' }).click();
  await expect(row('3D print').locator('.chip')).toContainText('Pat Example');

  // another process: same steps, a copy of the form, no builders
  await page.getByRole('button', { name: 'Add a process' }).click();
  await page.fill('#pr-name', 'Example process');
  await shot(page, '5-add-a-process');
  await send(page);
  await expect(row('Example process')).toContainText('No builders yet');
  await shot(page, '4-builders');
  await row('Example process').getByRole('link', { name: 'Request form' }).click();
  await expect(page.locator('[data-form-type]')).toHaveValue(/.+/);
  await expect(page.locator('.pm-form-fields li')).toHaveCount(7);
  await page.locator('.pm-form-fields li', { hasText: 'Material' }).locator('[data-f-del]').click();
  await page.locator('[data-save-form]').click();
  await expect(page.locator('.os-toast')).toContainText('Form saved');
  // the People list doesn't offer "Builder": that's the list above
  await page.goto('/projects/#/projects/p/SHOP/settings/people');
  await expect(page.locator('[data-add] [name=role] option')).toHaveText(['Project Administrator', 'Requester']);
  await expect(page.locator('[data-add] [name=role] option:checked')).toHaveText('Requester');
  await signOut(page);

  // ---- someone asks, with a file
  await signIn(page, RAE);
  await open(page, '/projects/#/projects/p/SHOP/board', '.os-create-btn:has-text("New request")');
  await page.locator('.os-create-btn').click();
  await page.locator('#pm-new-type').selectOption({ label: '■ Example process' }).catch(() => page.locator('#pm-new-type').selectOption({ index: 1 }));
  await expect(page.locator('dialog [data-fields]')).not.toContainText('Material');
  await page.locator('#pm-new-type').selectOption({ index: 0 });
  await page.fill('#pm-new-title', 'Example bracket');
  const field = (label) => page.locator('dialog .field', { hasText: label }).locator('input, textarea').first();
  await expect(field('How many')).toHaveValue('1');
  await field('How many').fill('4');
  await field('Material').fill('Example material');
  await field('Due date').fill('2027-02-01');
  await page.setInputFiles('#pm-new-files', [{ name: 'bracket.STL', mimeType: '', buffer: Buffer.from('solid x') }, { name: 'notes.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('x') }]);
  await shot(page, '1-request-form');
  await send(page);
  await expect(page.locator('.os-toast', { hasText: 'not every file' })).toContainText('notes.exe');
  await expect(page.locator('.pm-card', { hasText: 'Example bracket' })).toBeVisible();
  const [it] = await sql(page, `select i.id, i.key, i.owner_id, a.file_name, a.mime from pm_items i left join attachments a on a.pm_item_id = i.id where i.title = 'Example bracket'`);
  expect(it).toMatchObject({ key: 'SHOP-1', owner_id: null, file_name: 'bracket.STL', mime: 'model/stl' });
  // the requester is offered only their own move
  await open(page, '/projects/#/projects/item/SHOP-1', '[data-feed]');
  await expect(page.locator('#app')).toContainText('Requester');
  await signOut(page);

  // ---- the builder
  await signIn(page, PAT);
  expect((await sql(page, `select title from pm_notifications n join profiles p on p.id = n.user_id where p.email = $1`, [PAT.email])).map((x) => x.title)).toEqual(['New request: Example bracket']);
  if (SHOTS) {   // made-up requests, so the board isn't empty
    await sql(page, `insert into pm_items (project_id, type_id, seq, key, title, status_id, category, custom, due_date, reporter_id, created_by, owner_id, rank)
      select t.project_id, t.id, 10 + v.n, 'SHOP-' || (10 + v.n), v.title, s.id, s.category, jsonb_build_object('how_many', v.n, 'material', 'Example material'), '2027-02-0' || v.n, r.id, r.id, case when v.n > 1 then p.id end, v.n * 1000
      from (values (1, 'Example cable clip', 'Requested'), (2, 'Example duct', 'Reviewing'), (3, 'Example spacer', 'In progress'), (4, 'Example cover', 'Ready to pickup'), (5, 'Example knob', 'Done')) v(n, title, step)
      join pm_types t on t.name = '3D print' join pm_statuses s on s.project_id = t.project_id and s.name = v.step
      join profiles r on r.email = $1 join profiles p on p.email = $2`, [RAE.email, PAT.email]);
    await open(page, '/projects/#/projects/p/SHOP/board', '.pm-card');
    await shot(page, '2-board');
  }
  await open(page, '/projects/#/projects/item/SHOP-1', '[data-feed]');
  const step = async (now, name) => {
    await page.locator('.pm-status-btn, [data-ie="status"], [data-pick-move]').first().click();
    await page.locator('.pm-pick-opt', { hasText: name }).first().click();
  };
  await step('Requested', 'Review');
  await expect(page.locator('#app')).toContainText('Reviewing');
  await step('Reviewing', 'Start');
  await expect(page.locator('#app')).toContainText('In progress');
  await shot(page, '3-one-job');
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
  await open(page, '/projects/#/projects/item/SHOP-1', '[data-feed]');
  await step('Ready to pickup', 'Got it');
  await expect.poll(async () => (await sql(page, `select s.name from pm_items i join pm_statuses s on s.id = i.status_id where i.key = 'SHOP-1'`))[0].name).toBe('Done');
  expect(problems).toEqual([]);
});
