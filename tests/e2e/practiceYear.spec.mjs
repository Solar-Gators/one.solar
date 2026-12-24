/**
 * What a simulated year on the site turned up (December 2026): the keyboard in Workbench, the approval queue behind its
 * side panel, searches that found nothing, and a form that started in the wrong box.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const PASS = ['py', 'fake', 'mode', 'only', '5173'].join('-');
const focused = (page) => page.evaluate(() => {
  const n = document.activeElement;
  return n?.dataset?.ie || n?.closest?.('[data-comment]') && 'comment' || n?.dataset?.ifield || n?.tagName;
});
/** A Space with three items, made the way the site makes them; returns their keys. */
async function space(page) {
  return page.evaluate(async () => {
    const { pm } = await import('/orders/js/projects/api.js');
    const made = await pm.saveProject(null, { name: 'Practice space', key: 'PRAC' });
    const [type] = await window.fakeSql('select id from pm_types where project_id = $1 and not coalesce(is_milestone, false) limit 1', [made.id]);
    const keys = [];
    for (const title of ['First job', 'Second job', 'Third job']) keys.push((await pm.createItem(crypto.randomUUID(), { project_id: made.id, type_id: type.id, title })).key);
    return keys;
  });
}

test('Workbench by keyboard: Enter presses the button it is on, the place is kept, and a double tap comments once', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Kay Keyboard', email: 'kay-keys@ufl.edu', password: PASS }, ['admin']);
  await open(page, '/projects/#/projects/all', '#app h1');
  const [key] = await space(page);
  await page.reload();   // the page had already read the list of spaces
  await open(page, '/projects/#/projects/p/PRAC/list', `#app [data-item]`);
  const status = page.locator('#app [data-item] [data-ie="priority"]').first();
  await status.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.pm-pick')).toBeVisible();
  await expect(page).toHaveURL(/\/list/);   // it opened the picker, not the item
  await page.keyboard.press('Escape');
  await expect.poll(() => focused(page)).toBe('priority');
  // the row itself, picked with J, still opens with Enter
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/projects\/item\//);

  await open(page, `/projects/#/projects/item/${key}`, '#app [data-comment]');
  const pr = page.locator('#app [data-ie="priority"]').first();
  await pr.focus();
  await page.keyboard.press('Enter');
  await page.locator('.pm-pick-opt').first().click();
  await expect(page.locator('.pm-toast')).toContainText('priority changed');
  await expect.poll(() => focused(page)).toBe('priority');

  await page.locator('#app [data-comment] .rt-area, #app [data-comment] textarea:visible').first().click();
  await page.keyboard.type('Only once please');
  await page.locator('#app [data-comment] button.btn-primary, #app [data-comment] [type="submit"]').last().dblclick();
  await expect(page.locator('[data-feed]')).toContainText('Only once please');
  await page.waitForTimeout(800);
  expect((await sql(page, `select count(*)::int as n from pm_comments where body like '%Only once please%'`))[0].n).toBe(1);
  expect(problems).toEqual([]);
});

test('Queue: approving in the side panel updates the list and the counts behind it, and ↓ goes on to the next', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Quinn Queue', email: 'quinn-live@ufl.edu', password: PASS }, ['admin', 'ce']);
  for (const [n, t] of [['SG27-941', 'Live A'], ['SG27-942', 'Live B'], ['SG27-943', 'Live C']]) {
    await sql(page, `insert into requests (request_number, title, status, season, requester) values ($1, $2, 'Submitted', (select value ->> 'season' from app_settings where key = 'general'), 'Someone Else')`, [n, t]);
  }
  await open(page, '/orders/#/approvals', 'tr[data-href]');
  await expect(page.locator('tr[data-href]')).toHaveCount(3);
  await page.locator('tr[data-href]').first().click();
  const peek = page.locator('aside.peek');
  await peek.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.locator('#app tr[data-href]')).toHaveCount(2);   // with the panel still open
  await expect(peek).toBeVisible();
  await expect(page.locator('[data-tab-count="approvals"]')).toHaveText('2');
  const next = await page.locator('#app tr[data-href]').first().getAttribute('data-href');
  await peek.locator('[data-peek-next]').click();
  await expect(peek.locator('[data-peek-full]')).toHaveAttribute('href', next);
  expect(problems).toEqual([]);
});

test('Searches: "Search all of one.solar" looks straight away; People finds a position and a subsystem together', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Sam Chassis', email: 'sam-chassis@ufl.edu', password: PASS }, ['subsystem_lead', 'admin']);
  await sql(page, `with d as (insert into org_divisions (name) values ('Mechanical') returning id),
    s as (insert into org_subsystems (division_id, name) select id, 'Chassis' from d returning id, division_id)
    insert into person_org (user_id, division_id, subsystem_id, main) select p.id, s.division_id, s.id, true from s, profiles p where p.email = 'sam-chassis@ufl.edu'`);
  await open(page, '/people/#/people', '[data-people-list] .os-people-row');
  await page.locator('#app input[type="search"]').first().fill('chassis lead');
  await expect(page.locator('.os-people-row')).toHaveCount(1);
  await page.evaluate(async () => (await import('/shared/command-palette.js')).openPalette('sam'));
  await expect(page.locator('.os-pal-list')).toContainText('Sam Chassis');
  expect(problems).toEqual([]);
});

test('New request on a phone: another item starts at its first box', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await signUp(page, { name: 'Nia Newbie', email: 'nia-new@ufl.edu', password: PASS }, ['member']);
  await open(page, '/orders/#/new', '#items-body tr');
  await page.locator('[data-action="add-item"]').first().click();
  await expect(page.locator('#items-body tr')).toHaveCount(2);
  const topmost = await page.evaluate(() => [...document.querySelectorAll('#items-body tr:last-child :is(input, select, textarea)')]
    .filter((n) => n.offsetParent).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0].dataset.ifield);
  expect(await focused(page)).toBe(topmost);
  expect(problems).toEqual([]);
});
