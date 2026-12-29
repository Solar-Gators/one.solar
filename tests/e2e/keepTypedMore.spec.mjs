/**
 * Half-filled pop-ups whose answers are buttons, pictures or people instead of boxes (shared/half-filled.js): the hand-over
 * window, the Edit panel in People, the Build Space's request form and its processes; and "I already paid for it" on the request form.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, answer } from './helpers.mjs';

const password = 'fake-only-typed-pass-2';
const LEE = '00000000-0000-0000-0000-0000000000b1';
const back = (page) => page.evaluate(() => history.back());
const pick = async (page, button, name) => {
  await button.click();
  await page.locator('.pm-pick-opt', { hasText: name }).first().click();
};
/** Esc, Cancel and Back each ask, and "Keep editing" keeps it. */
async function asksEachWay(page, box, still) {
  const address = page.url();
  for (const close of [() => page.keyboard.press('Escape'), () => box.locator('[data-cancel]').last().click(), () => back(page)]) {
    await close();
    expect(await answer(page, false)).toContain('Close without saving?');
    await expect(box).toBeVisible();
    await still();
    expect(page.url()).toBe(address);
  }
}

test('Handing over: a person picked is kept until you say so, also under the Edit panel in People', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'typed2-ada@ufl.edu', password }, ['admin']);
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values ('${LEE}', 'typed2-lee@ufl.edu', 'x', '{"full_name":"Lee Leaver"}')`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email like 'typed2-%' on conflict do nothing`);
  await sql(page, `update profiles set accepted_at = now()`);
  await sql(page, `insert into sponsor_cards (name, stage, season, owner_id) values ('Lakeside Metals', 'contacted', current_season(), '${LEE}'), ('Hill Tools', 'contacted', current_season(), '${LEE}')`);
  await open(page, '/people/#/people', '#app [data-edit]');
  await page.evaluate((id) => (location.hash = `#/people/${id}`), LEE);
  const start = page.locator('#app [data-hand-over]'), box = page.locator('dialog.pm-dialog'), question = page.locator('.ask-dialog');
  const group = box.locator('[data-group="0"]');

  // untouched: closed at once, each way
  for (const close of [() => page.keyboard.press('Escape'), () => box.locator('[data-cancel]').click(), () => back(page)]) {
    await start.click();
    await expect(box).toBeVisible();
    await close();
    await expect(box).toHaveCount(0);
    await expect(question).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${LEE}$`));
  }

  await start.click();
  await pick(page, group, 'Ada Admin');
  await asksEachWay(page, box, () => expect(group).toContainText('Ada Admin'));
  // put back as it was: nothing to ask
  await group.click();
  await page.locator('.pm-pick-opt', { hasText: 'Leave as it is' }).click();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(question).toHaveCount(0);
  // one line on its own counts too
  await start.click();
  if (await box.locator('[data-fold="0"]').getAttribute('aria-expanded') === 'false') await box.locator('[data-fold="0"]').click();
  await pick(page, box.locator('[data-line="0.0"]'), 'Ada Admin');
  await page.keyboard.press('Escape');
  await answer(page);
  await expect(box).toHaveCount(0);

  // the Edit panel: its own question, and Back; what isn't saved there is still there after handing over
  await page.evaluate(() => (location.hash = '#/people'));
  const row = page.locator('[data-user]', { hasText: 'Lee Leaver' }).first(), panel = page.locator('.ppl-panel');
  await row.locator('[data-edit]').first().click();
  await expect(panel).toBeVisible();
  await back(page);
  await expect(panel).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL(/#\/people$/);
  await row.locator('[data-edit]').first().click();
  await panel.locator('[data-roles]').click();
  await page.locator('.pm-pick-opt', { hasText: 'Treasurer' }).first().click();
  await page.locator('[data-pick-save]').click();
  await expect(panel.locator('.ppl-chips').filter({ hasText: 'Treasurer' })).toBeVisible();
  await back(page);
  expect(await answer(page, false)).toContain('Close without saving?');
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/#\/people$/);
  await panel.locator('[data-hand-over]').click();
  await pick(page, group, 'Ada Admin');
  await back(page);   // only the window on top
  await answer(page, false);
  await expect(group).toContainText('Ada Admin');
  await box.locator('[data-submit]').click();
  await expect(box).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await expect(panel.locator('.ppl-chips').filter({ hasText: 'Treasurer' })).toBeVisible();
  await panel.locator('[data-save]').click();
  await expect(panel).toHaveCount(0);
  expect(await sql(page, `select 1 from profile_roles where user_id = '${LEE}' and role = 'treasurer'`)).toHaveLength(1);
  expect(await sql(page, `select 1 from sponsor_cards where owner_id = (select id from profiles where email = 'typed2-ada@ufl.edu')`)).toHaveLength(2);
  expect(problems).toEqual([]);
});

test('Build: a request with only a picture asks, a sent one doesn\'t; a new process and its questions ask too', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Lea Lead', email: 'typed2-lea@ufl.edu', password }, ['member', 'admin']);
  await sql(page, `update profiles set accepted_at = now()`);
  await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  await page.locator('.os-create-btn').click();
  await page.locator('#np-template').selectOption({ label: 'Build (3D prints)' });
  await expect(page.locator('#np-key')).toHaveValue('MAKE');
  await page.locator('dialog .btn-primary[type=submit]').click();
  const add = page.locator('.os-create-btn', { hasText: 'New request' }), box = page.locator('dialog.pm-dialog'), question = page.locator('.ask-dialog');
  await expect(add).toBeVisible();
  await page.evaluate(() => (location.hash = '#/projects/p/MAKE/board'));
  await expect(page.locator('.kanban-col, .pm-board').first()).toBeVisible();

  for (const close of [() => page.keyboard.press('Escape'), () => box.locator('[data-cancel]').click(), () => back(page)]) {
    await add.click();
    await expect(box).toBeVisible();
    await close();
    await expect(box).toHaveCount(0);
    await expect(question).toHaveCount(0);
    await expect(page).toHaveURL(/MAKE\/board$/);
  }
  const drop = (name, type) => page.evaluate(([n, t]) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], n, { type: t }));
    document.querySelector('dialog #pm-new-title').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, [name, type]);
  await add.click();
  await expect(box).toBeVisible();
  await drop('sketch.png', 'image/png');
  const pics = box.locator('[data-answer="pictures"] .pm-pic');
  await expect(pics).toHaveCount(1);
  await asksEachWay(page, box, () => expect(pics).toHaveCount(1));

  // sent, but a file didn't make it: it waits on the request's page, so closing loses nothing
  const fill = async (title) => {
    await drop('bracket.stl', 'model/stl');
    await expect(box.locator('[data-answer="model"] .pm-file')).toHaveCount(1);
    await page.locator('#pm-new-title').fill(title);
    await box.locator('.field', { hasText: 'Needed by' }).locator('input').first().fill('2027-02-01');
    await box.locator('.field', { hasText: 'Material' }).locator('select').first().selectOption('PETG');
  };
  await fill('Example bracket');
  await page.evaluate(async () => {
    const { pm } = await import('/orders/js/projects/api.js');
    window.addFile = pm.addFile;
    pm.addFile = async () => { throw new Error('The example network is down'); };
  });
  await box.locator('[data-submit]').click();
  await expect(box.locator('.pm-dialog-error')).toContainText('MAKE-1 is sent');
  await pics.locator('[data-caption]').fill('Where it goes');
  await pics.locator('[data-caption]').blur();
  await page.evaluate(async () => ((await import('/orders/js/projects/api.js')).pm.addFile = window.addFile));
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(question).toHaveCount(0);

  // "Create another": what was sent isn't asked about, what comes after is
  await add.click();
  await expect(box).toBeVisible();
  await fill('Example clip');
  await box.locator('[name="again"]').check();
  await box.locator('[data-submit]').click();
  await expect(page.locator('.os-toast')).toContainText('Created MAKE-2');
  await page.locator('#pm-new-title').fill('Example knob');
  await page.keyboard.press('Escape');
  await answer(page, false);
  await expect(page.locator('#pm-new-title')).toHaveValue('Example knob');
  await page.locator('#pm-new-title').fill('');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL(/MAKE\/board$/);

  // the board's columns are added and moved with buttons
  await page.locator('[data-board-settings]').evaluate((b) => b.click());
  await box.locator('[data-add-col]').click();
  await page.keyboard.press('Escape');
  await answer(page);
  await expect(box).toHaveCount(0);

  // its settings: a new process
  await page.evaluate(() => (location.hash = '#/projects/p/MAKE/settings/making'));
  await page.getByRole('button', { name: 'Add a process' }).click();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a process' }).click();
  await page.fill('#pr-name', 'Example process');
  await asksEachWay(page, box, () => expect(page.locator('#pr-name')).toHaveValue('Example process'));
  await box.locator('[data-submit]').click();
  await expect(page.locator('.pm-questions h2')).toContainText('Example process');
  await expect(question).toHaveCount(0);

  // what it asks for is a page: Back asks as other pages do, not when untouched or saved
  const processes = page.locator('.pm-processes');
  await back(page);
  await expect(processes).toBeVisible();
  await expect(question).toHaveCount(0);
  await page.locator('.pm-processes li', { hasText: 'Example process' }).getByRole('link', { name: 'What we ask for' }).click();
  const hint = page.locator('.pm-q-hint').first();
  await hint.fill('One part at a time.');
  await back(page);
  expect(await answer(page, false)).toContain('Leave this page without saving?');
  await expect(hint).toHaveValue('One part at a time.');
  await page.locator('[data-save]').click();
  await expect(page.locator('.os-toast', { hasText: 'Saved' })).toBeVisible();
  await expect(page.locator('[data-save]')).toBeDisabled();
  await page.getByRole('link', { name: '← Processes and builders' }).click();
  await expect(processes).toBeVisible();
  await expect(question).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('"I already paid for it": the receipt\'s file asks before leaving; without one the words are kept, and an untouched form just goes', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Pat Payer', email: 'typed2-pat@ufl.edu', password }, ['member']);
  await sql(page, `update profiles set accepted_at = now()`);
  await open(page, '/orders/#/requests', '#app h1');
  const question = page.locator('.ask-dialog'), form = page.locator('#f-title');
  const go = (hash) => page.evaluate((h) => (location.hash = h), hash);
  await go('#/new');
  await expect(form).toBeVisible();
  await back(page);
  await expect(form).toHaveCount(0);
  await expect(question).toHaveCount(0);

  await go('#/new');
  await page.click('[data-paid="1"]');
  await form.fill('Shop rags');
  await back(page);
  await expect(form).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await go('#/new');
  await expect(form).toHaveValue('Shop rags');
  await expect(page.locator('[data-paid="1"]')).toHaveAttribute('aria-pressed', 'true');

  await page.setInputFiles('[data-paid-file]', { name: 'slip.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 made up') });
  await expect(page.locator('[data-wrap="paid_file"]')).toContainText('slip.pdf');
  await back(page);
  expect(await answer(page, false)).toContain('Leave this page without saving?');
  await expect(page.locator('[data-wrap="paid_file"]')).toContainText('slip.pdf');
  await expect(form).toHaveValue('Shop rags');
  await back(page);
  await answer(page);
  await expect(form).toHaveCount(0);
  expect(problems).toEqual([]);
});
