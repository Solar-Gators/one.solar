/**
 * The panel beside a list is a step in the browser's history: Back closes it and the list stays as it is, Forward opens
 * it again, and going through several records is still one step.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const password = 'fake-only-back-pass-1';
const KEY = 'sg-orders-fake-session';
const peek = (page) => page.locator('aside.peek');
const rows = (page) => page.locator('#results tr[data-href]');
const y = (page) => page.evaluate(() => Math.round(window.scrollY));
const addRequests = (page, count) => sql(page, `insert into requests (request_number, title, status, season, requester)
  select 'SG27-' || (600 + n), 'Order ' || n, case when n % 2 = 0 then 'Submitted' else 'Approved' end, (select value ->> 'season' from app_settings where key = 'general'), 'Rae Requester' from generate_series(1, ${Number(count)}) n`);
/** The list on screen now: still this very one afterwards, not a new copy. */
const mark = (page, part) => page.locator(part).evaluate((n) => n.setAttribute('data-same', ''));

test('Requests: Back closes the panel and keeps the list, the filter and the spot; Forward opens it again', async ({ page, context }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 620 });
  await signUp(page, { name: 'Lee Lead', email: 'back-lee@ufl.edu', password }, ['admin', 'treasurer', 'ce']);
  await addRequests(page, 60);
  await open(page, '/orders/#/home', '#app h1');
  await page.evaluate(() => (location.hash = '#/requests?status=Submitted'));
  await expect(rows(page)).not.toHaveCount(0);
  const list = page.url();
  const row = rows(page).nth(18);
  await row.scrollIntoViewIfNeeded();
  const was = await y(page);
  expect(was).toBeGreaterThan(150);
  const same = async () => {
    await expect(peek(page)).toHaveCount(0);
    await expect(page).toHaveURL(list);
    await expect(page.locator('#results[data-same]')).toBeVisible();
    await expect(page.locator('.list-chip')).toContainText('Submitted');
    expect(Math.abs(await y(page) - was)).toBeLessThan(60);
  };
  await mark(page, '#results');

  // three records one after another, a comment half written in the last
  await row.locator('td').nth(1).click();
  await expect(peek(page).locator('[data-comment-form]')).toBeVisible();
  for (let n = 0; n < 2; n++) {
    const before = await peek(page).locator('[data-peek-full]').getAttribute('href');
    await peek(page).locator('[data-peek-next]').click();
    await expect(peek(page).locator('[data-peek-full]')).not.toHaveAttribute('href', before);
  }
  await expect(peek(page).locator('[data-comment-form]')).toBeVisible();
  const last = await peek(page).locator('[data-peek-full]').getAttribute('href');
  await peek(page).locator('[data-comment-form] .rt-area').click();
  await page.keyboard.type('Half a comment');
  await page.goBack();
  await same();

  await page.goForward();
  await expect(peek(page).locator('[data-peek-full]')).toHaveAttribute('href', last);
  await expect(peek(page).locator('[data-comment-form] textarea')).toHaveValue('Half a comment');
  await expect(page.locator('tr.is-peeked')).toHaveCount(1);
  expect(await page.locator('#results[data-same]').count()).toBe(1);

  // a filter changed while it's open stays when Back closes it
  await page.locator('#q').fill('Order');
  await expect(page).toHaveURL(/q=Order/);
  await page.goBack();
  await expect(peek(page)).toHaveCount(0);
  await expect(page).toHaveURL(/status=Submitted&q=Order/);
  await expect(page.locator('#q')).toHaveValue('Order');

  // the full page, and back: the panel as it was; × closes it; the next Back leaves the list, however often it was open
  await page.goForward();
  await peek(page).locator('[data-peek-full]').click();
  await expect(page).toHaveURL(new RegExp(`${last}$`));
  await expect(peek(page)).toHaveCount(0);
  await page.goBack();
  await expect(peek(page).locator('[data-comment-form]')).toBeVisible();
  await expect(page.locator('#q')).toHaveValue('Order');
  // loaded again: the same
  await page.reload();
  await expect(peek(page).locator('[data-comment-form]')).toBeVisible();
  await expect(peek(page).locator('[data-peek-full]')).toHaveAttribute('href', last);
  await peek(page).locator('[data-peek-close]').click();
  await expect(peek(page)).toHaveCount(0);
  for (let n = 0; n < 3; n++) {   // opened and closed at once: no step is left behind
    await rows(page).nth(n).locator('td').nth(1).click();
    await expect(peek(page)).toBeVisible();
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Escape');
    await expect(peek(page)).toHaveCount(0);
  }
  await expect(page).toHaveURL(/#\/requests\?status=Submitted&q=Order$/);

  // a new tab opens the page itself
  const [tab] = await Promise.all([context.waitForEvent('page'), rows(page).first().locator('a.title-link').click({ modifiers: ['ControlOrMeta'] })]);
  await expect(tab.locator('#app h1')).toContainText('Order');
  await expect(peek(tab)).toHaveCount(0);
  await tab.close();
  await expect(peek(page)).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(/#\/home$/);
  await expect(rows(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Workbench: Back closes the item beside the board; a sent link to it still opens; deleting it leaves nothing to go forward to', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const ADA = { name: 'Ada Admin', email: 'back-ada@ufl.edu', password };
  await signUp(page, ADA, ['member', 'admin']);
  await open(page, '/projects/#/projects', '#app h1');
  const keys = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'BCK', name: 'Back' } });
    const [{ id }] = await window.fakeSql(`select id from pm_types where project_id = $1 and name = 'Task'`, [space.id]);
    const make = async (title) => (await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: id, title } })).key;
    return [await make('First plate'), await make('Second plate')];
  });
  await page.goto('about:blank');
  await open(page, '/projects/#/projects', '#app h1');
  await page.evaluate(() => (location.hash = '#/projects/p/BCK/board'));
  const card = (n) => page.locator('.kcard', { hasText: ['First plate', 'Second plate'][n] }).locator(`a[href="#/projects/item/${keys[n]}"]`).first();
  await expect(card(1)).toBeVisible();
  await mark(page, '.kanban-col >> nth=0');
  await card(0).click();
  await expect(peek(page).locator('h1')).toContainText('First plate');
  await expect(page).toHaveURL(new RegExp(`board\\?item=${keys[0]}$`));
  await peek(page).locator('[data-peek-next]:enabled, [data-peek-prev]:enabled').click();   // the other one: the same step
  await expect(peek(page).locator('h1')).toContainText('Second plate');
  await page.goBack();
  await expect(peek(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/projects\/p\/BCK\/board$/);
  await expect(page.locator('.kanban-col[data-same]')).toBeVisible();
  await page.goForward();
  await expect(peek(page).locator('h1')).toContainText('Second plate');
  await expect(page).toHaveURL(new RegExp(`board\\?item=${keys[1]}$`));
  await page.locator('.kanban-col[data-same]').waitFor();

  // something changed in it: the board behind shows it, and Back still closes it
  await peek(page).locator('[data-ie="priority"]').first().click();
  await page.locator('.pm-pick-opt:not(.is-current):not([aria-disabled])').first().click();
  await expect(page.locator('.kanban-col[data-same]')).toHaveCount(0);
  await expect(peek(page).locator('h1')).toContainText('Second plate');
  await page.goBack();
  await expect(peek(page)).toHaveCount(0);
  await expect(card(1)).toBeVisible();

  // deleted: Forward has nothing to open
  await card(0).click();
  await peek(page).locator('.pm-more > summary').click();
  await peek(page).locator('[data-delete-item]').click();
  await page.locator('dialog[open] [data-submit]').click();
  await expect(peek(page)).toHaveCount(0);
  await expect(card(0)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/projects\/p\/BCK\/board$/);
  await page.goForward();
  await page.waitForTimeout(500);
  await expect(peek(page)).toHaveCount(0);
  await page.goBack();
  await expect(card(1)).toBeVisible();
  await page.goBack();
  await expect(page.locator('.kcard')).toHaveCount(0);

  // the address someone was sent: it opens, and closing it leaves the board
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/p/BCK/board?item=${keys[1]}`, 'aside.peek h1');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Escape');
  await expect(peek(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/projects\/p\/BCK\/board$/);
  await expect(card(1)).toBeVisible();
  expect(problems).toEqual([]);
});

test('With a dialog open, Back closes only that, and never what was typed in it without asking', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'back-dialog@ufl.edu', password }, ['member', 'admin']);
  await open(page, '/projects/#/projects', '#app h1');
  const keys = await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'BCK', name: 'Back' } });
    const [{ id }] = await window.fakeSql(`select id from pm_types where project_id = $1 and name = 'Task'`, [space.id]);
    const make = async (title) => (await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: id, title } })).key;
    return [await make('First plate'), await make('Second plate')];
  });
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/BCK/board', '.kcard');
  await page.locator(`.kcard a[href="#/projects/item/${keys[0]}"]`).first().click();
  await expect(peek(page).locator('h1')).toContainText('First plate');
  const back = () => page.evaluate(() => history.back());
  const dialog = page.locator('dialog.pm-dialog'), question = page.locator('.ask-dialog');
  const add = async () => {
    await peek(page).locator('[data-open-card="dependency"]:visible, [data-add-dep]:visible').first().click();
    await expect(dialog.locator('#dep-q')).toBeVisible();
  };
  const still = async () => {
    await page.waitForTimeout(400);
    await expect(peek(page).locator('h1')).toContainText('First plate');
    await expect(page).toHaveURL(new RegExp(`board\\?item=${keys[0]}$`));
  };

  // nothing typed: it closes, the panel stays
  await add();
  await back();
  await expect(dialog).toHaveCount(0);
  await still();

  // typed: it asks; "Stay" and another Back both keep the words
  await add();
  await dialog.locator('#dep-q').fill('Second');
  await back();
  await expect(question).toContainText('without saving');
  await still();
  await question.locator('[data-ask-cancel]').click();
  await expect(question).toHaveCount(0);
  await expect(dialog.locator('#dep-q')).toHaveValue('Second');
  await back();
  await expect(question).toBeVisible();
  await still();
  await back();
  await expect(question).toHaveCount(0);
  await expect(dialog.locator('#dep-q')).toHaveValue('Second');
  await still();
  await back();
  await question.locator('[data-ask-ok]').click();
  await expect(dialog).toHaveCount(0);
  await still();

  // and then the panel
  await back();
  await expect(peek(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/projects\/p\/BCK\/board$/);
  await expect(page.locator('.kcard').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('Someone else signed in in another tab: the page stays locked on Back and Forward, and the panel isn\'t opened for them', async ({ page, context }) => {
  test.setTimeout(240_000);
  await signUp(page, { name: 'Ben Second', email: 'back-ben@ufl.edu', password }, ['admin']);
  const ben = await page.evaluate((k) => localStorage.getItem(k), KEY);
  await signOut(page);
  await signUp(page, { name: 'Ana First', email: 'back-ana@ufl.edu', password }, ['admin']);
  await addRequests(page, 4);
  await open(page, '/orders/#/requests', '#results tr[data-href]');
  await rows(page).first().locator('td').nth(1).click();
  await expect(peek(page).locator('[data-comment-form]')).toBeVisible();
  const tab = await context.newPage();
  await tab.goto('/shared/assets/apple-touch-icon.png');
  await tab.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, ben]);
  await expect(page.locator('.os-lock')).toBeVisible();
  await page.goBack();
  await page.goForward();
  await page.waitForTimeout(500);
  await expect(page.locator('.os-lock')).toBeVisible();
  await expect(peek(page)).toHaveCount(0);
  await page.click('.os-lock button');
  await expect(page.locator('#account-btn')).toContainText('Ben');
  await expect(rows(page).first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(peek(page)).toHaveCount(0);
});
