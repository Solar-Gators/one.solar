/** one.solar's own questions (shared/ask.js): keyboard, clicking outside, on top of another dialog, and leaving a page with unsaved changes. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, answer, atOnce } from './helpers.mjs';

const PASS = 'fake-only-ask-pass-1';
const box = (page) => page.locator('.ask-dialog');
/** Ask from a button on the page, like the apps do; the answer goes to window.said. */
const button = (page, fn, options) => page.evaluate(async ([name, o]) => {
  const m = await import('/shared/ask.js');
  document.querySelector('#try-ask')?.remove();
  const b = Object.assign(document.createElement('button'), { id: 'try-ask', textContent: 'Try' });
  b.style.cssText = 'position:fixed;left:4px;bottom:4px;z-index:99';
  window.said = 'nothing yet';
  b.onclick = async () => { window.said = 'asking'; window.said = await m[name](o); };
  document.body.append(b);
}, [fn, options]);
const said = (page) => page.evaluate(() => window.said);

test('yes / no: where the cursor starts, Esc, clicking outside, and the cursor goes back', async ({ page }) => {
  const problems = await watch(page);
  await open(page, '/?fake=out', 'body');
  const q = { title: 'Delete <b>this</b>?', text: 'Before you do:\n\n• one\n• two\n\nIt is gone.', ok: 'Delete it' };
  await button(page, 'ask', { ...q, danger: true });
  await page.click('#try-ask');
  await expect(box(page).locator('h2')).toHaveText('Delete <b>this</b>?');   // shown as text
  await expect(box(page).locator('li')).toHaveText(['one', 'two']);
  await expect(page.getByRole('alertdialog', { name: 'Delete <b>this</b>?' })).toHaveAccessibleDescription(/It is gone/);
  await expect(page.locator('[data-ask-cancel]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveCount(0);
  expect(await said(page)).toBe(false);
  await expect(page.locator('#try-ask')).toBeFocused();

  await button(page, 'ask', q);
  await page.click('#try-ask');
  await expect(page.locator('[data-ask-ok]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect.poll(() => said(page)).toBe(false);
  await atOnce(page, () => page.dblclick('#try-ask'));   // the second click lands outside: it doesn't answer
  await page.waitForTimeout(500);
  await expect(box(page)).toBeVisible();
  await page.mouse.click(5, 5);
  await expect.poll(() => said(page)).toBe(false);
  await page.click('#try-ask');
  await page.keyboard.press('Enter');
  await expect.poll(() => said(page)).toBe(true);
  await expect(box(page)).toHaveCount(0);
  await page.click('#try-ask');
  await page.evaluate(() => { location.hash = '#elsewhere'; });   // Back, or a link: the question goes with its page
  await expect(box(page)).toHaveCount(0);
  expect(await said(page)).toBe(false);
  expect(problems).toEqual([]);
});

test('text: a wrong value is said under the box, and a click outside keeps what was typed', async ({ page }) => {
  const problems = await watch(page);
  await open(page, '/?fake=out', 'body');
  await page.evaluate(async () => {
    const { askText } = await import('/shared/ask.js');
    window.said = 'nothing yet';
    askText({ title: 'How many?', label: 'Quantity', required: false, value: 4, check: (t) => (Number(t) > 0 ? '' : 'Enter a quantity above 0.') }).then((v) => { window.said = v; });
  });
  await page.fill('#ask-text', '-2');
  await page.keyboard.press('Enter');
  await expect(box(page).locator('.ask-error')).toHaveText('Enter a quantity above 0.');
  await page.waitForTimeout(450);
  await page.mouse.click(5, 5);
  await expect(page.locator('#ask-text')).toHaveValue('-2');
  await page.fill('#ask-text', '');   // empty is allowed here
  await page.keyboard.press('Enter');
  await expect.poll(() => said(page)).toBe('');
  expect(problems).toEqual([]);
});

test('a red question with an optional reason: Enter in the box does nothing; Ctrl+Enter or the button goes ahead', async ({ page }) => {
  const problems = await watch(page);
  await open(page, '/?fake=out', 'body');
  await button(page, 'askText', { title: 'Cancel this event?', label: 'Why (optional)', required: false, ok: 'Cancel the event', danger: true });
  const reason = page.locator('#ask-text');
  await page.click('#try-ask');
  await expect(reason).toBeFocused();
  await page.keyboard.press('Enter');
  await reason.fill('Rain');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await expect(reason).toHaveValue('Rain');
  expect(await said(page)).toBe('asking');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => said(page)).toBe('Rain');
  await expect(box(page)).toHaveCount(0);

  await page.click('#try-ask');
  await page.locator('[data-ask-ok]').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => said(page)).toBe('');

  // Required text (typing it is the decision): Enter still sends it.
  await button(page, 'askText', { title: 'Delete a view', label: 'Which one?', ok: 'Delete view', danger: true });
  await page.click('#try-ask');
  await reason.fill('Mine');
  await page.keyboard.press('Enter');
  await expect.poll(() => said(page)).toBe('Mine');
  expect(problems).toEqual([]);
});

test('unsaved changes: Stay, Leave, the address changing twice, coming back, and saving meanwhile', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Lea Leaver', email: 'lea-ask@ufl.edu', password: PASS }, ['admin']);
  await open(page, '/orders/#/requests', '#app h1');
  const go = (h) => page.evaluate((x) => { location.hash = x; }, h);
  const hash = () => page.evaluate(() => location.hash);
  const dirty = async () => { await go('#/settings/workflow'); await page.click('#add-rule'); };
  const left = page.locator('#app h1', { hasText: 'Requests' });
  await dirty();

  await page.goBack();
  expect(await answer(page, false)).toContain('You have unsaved changes.');
  await expect.poll(hash).toBe('#/settings/workflow');
  await expect(page.locator('#add-rule')).toBeVisible();

  await go('#/requests');
  await expect(box(page)).toHaveCount(1);
  await go('#/settings/workflow');   // changed their mind: this page's own address again
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator('#add-rule')).toBeVisible();

  await go('#/home');
  await expect(box(page)).toHaveCount(1);
  await go('#/requests');
  await expect(box(page)).toHaveCount(1);   // one question, for the newest address
  await answer(page, true);
  await expect(left).toBeVisible();
  expect(await hash()).toBe('#/requests');

  await page.goBack().catch(() => {});   // nothing unsaved any more: no question
  await expect(box(page)).toHaveCount(0);
  await go('#/requests');
  await expect(left).toBeVisible();
  await dirty();
  await go('#/requests');
  await expect(box(page)).toHaveCount(1);
  await page.evaluate(async () => { (await import('/orders/js/leaveGuard.js')).releaseGuard(); location.hash = '#/home'; });   // the page saved and moved on by itself
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator('#add-rule')).toHaveCount(0);
  expect(await hash()).toBe('#/home');
  expect(problems).toEqual([]);
});

test('a question on top of another dialog leaves that one open', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Tess Treasurer', email: 'tess-ask@ufl.edu', password: PASS }, ['treasurer', 'admin']);
  await open(page, '/finances/#/finances', '#app h1');
  await page.evaluate(async () => {
    document.body.insertAdjacentHTML('beforeend', '<dialog id="under"><button id="under-btn">Reset</button></dialog>');
    const { ask } = await import('/shared/ask.js');
    document.querySelector('#under-btn').onclick = async () => { window.said = await ask({ title: 'Go back?', ok: 'Go back' }); };
    document.querySelector('#under').showModal();
  });
  await page.click('#under-btn');
  await page.keyboard.press('Escape');
  await expect(box(page)).toHaveCount(0);
  expect(await said(page)).toBe(false);
  await expect(page.locator('#under')).toBeVisible();
  await expect(page.locator('#under-btn')).toBeFocused();
  expect(problems).toEqual([]);
});

test('Solar Evals: saying no to "Delete page" leaves nothing to undo; yes can be undone', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Fay Forms', email: 'fay-ask@ufl.edu', password: PASS }, ['admin', 'ce']);
  await open(page, '/evals/?fake#/rubrics', '#main [data-act="startFrom"], #main [data-act="resume"]');
  await page.locator('[data-act="startFrom"]').first().click();
  const pages = page.locator('.page[data-page]');
  const before = await pages.count();
  const undo = page.locator('[data-act="undo"]');
  await expect(undo).toBeDisabled();
  await page.locator('[data-act="addPage"]').first().click();
  await expect(pages).toHaveCount(before + 1);
  const steps = async () => { let n = 0; while (await undo.isEnabled()) { await undo.click(); n++; } return n; };
  await page.locator('[data-act="delPage"]').last().click();
  await answer(page, false);
  await expect(pages).toHaveCount(before + 1);
  await page.locator('[data-act="delPage"]').last().click();
  await answer(page, true);
  await expect(pages).toHaveCount(before);
  await undo.click();
  await expect(pages).toHaveCount(before + 1);
  expect(await steps()).toBe(2);   // the cursor going into the new page's name, and the new page; the "no" added none
  await expect(pages).toHaveCount(before);
  expect(problems).toEqual([]);
});

test('Evals setup: Back while "Throw away your unsaved changes?" is open goes back to the editing, without asking again', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Sam Setup', email: 'sam-ask@ufl.edu', password: PASS }, ['admin', 'ce']);
  await open(page, '/evals/?fake#/setup', '#main [data-sp="name"]');   // no type in the address: the first one opens
  const name = page.locator('#main [data-sp="name"]');
  const was = await name.inputValue();
  await name.fill('Half changed');
  const other = page.locator('[data-act="stype"]:not(.on):not([data-id="groups"])').first();
  const otherId = await other.getAttribute('data-id');
  await other.click();
  await expect(box(page)).toBeVisible();
  await page.goBack();
  await expect(box(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(box(page)).toHaveCount(0);
  await expect(name).toHaveValue('Half changed');
  await expect(page).toHaveURL(/#\/setup$/);

  // Going on to the other type still asks, and yes throws the change away.
  await page.locator(`[data-act="stype"][data-id="${otherId}"]`).click();
  await answer(page, true);
  await expect(name).not.toHaveValue('Half changed');
  await expect(page).toHaveURL(new RegExp(`#/setup/${otherId}$`));
  await page.goBack();   // nothing unsaved: straight to the first type
  await expect(name).toHaveValue(was);
  await expect(box(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});
