// Pictures in the texts of Orders, Sponsors, Finances, Events, Inventory, role notes and the Help page (164): pasted, saved, and shown again
// after the page is opened anew. Who may open which is in tests/picturesEverywhere.test.mjs; the box itself in textPictures.spec.mjs.
//
//   PW_PORT=5180 npx playwright test picturesEverywhere
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const paste = (page, box) => box.evaluate(async (area) => {
  const data = new DataTransfer();
  const c = Object.assign(document.createElement('canvas'), { width: 400, height: 200 });
  const x = c.getContext('2d');
  x.fillStyle = '#2266aa';
  x.fillRect(0, 0, 400, 200);
  data.items.add(new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'image.png', { type: 'image/png' }));
  area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
});
const rich = (page, textarea) => page.locator(textarea).locator('xpath=ancestor::div[contains(concat(" ", @class, " "), " rt ")]').locator('.rt-area');
/** Words, then a picture after them. */
const write = async (page, textarea, words) => {
  const area = rich(page, textarea);
  await area.click();
  await page.keyboard.type(`${words} `);
  await paste(page, area);
  await expect(area.locator('img')).toHaveCount(1);
};
const shows = async (where, words) => {
  await expect(where).toContainText(words);
  await expect.poll(() => where.locator('.rt-pic img').last().evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
};
const again = async (page, path, landmark) => {
  await page.goto('about:blank');
  await open(page, path, landmark);
};
const places = async (page) => (await sql(page, `select kind from os_text_pictures order by kind`)).map((r) => r.kind);
const start = async (page, email, roles) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Pia Example', email, password: ['pe', 'fake', 'e2e', '164'].join('-') }, roles);
  await sql(page, `update profiles set accepted_at = now()`);
  return problems;
};

test('an order and its comments', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await start(page, 'pe-orders@ufl.edu', ['member', 'admin']);
  await open(page, '/orders/#/new', '#f-title');
  await page.fill('#f-title', 'Example bearings');
  await write(page, '#f-justification', 'For the front hub');
  expect(await places(page)).toEqual(['mine']);   // nobody else's yet
  await page.locator('[data-submit="draft"]').click();
  await expect.poll(async () => (await sql(page, `select 1 from requests where justification like '%](picture:%'`)).length).toBe(1);
  expect(await places(page)).toEqual(['request']);
  const [{ no }] = await sql(page, `update requests set status = 'Submitted' returning request_number as no`);
  await again(page, `/orders/#/requests/${no}`, '#activity');
  await shows(page.locator('#details-card'), 'For the front hub');
  await write(page, '[data-comment-form] textarea', 'It looks like this');
  await page.locator('[data-comment-form] [type=submit]').click();
  await shows(page.locator('.os-comment-body'), 'It looks like this');
  await expect(page.locator('.attachments')).not.toContainText('image.png');   // a text's picture isn't one of its files
  await again(page, '/orders/#/requests', '#app table');
  await expect(page.locator('#app')).not.toContainText('](picture:');
  expect(problems).toEqual([]);
});

test('a sponsor\'s write-up and note, and Finances\' season notes, which wait for the upload', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await start(page, 'pe-money@ufl.edu', ['member', 'admin', 'treasurer', 'coordinator']);
  const [{ id }] = await sql(page, `insert into sponsor_cards (name, stage, season) values ('Example Co', (select value -> 'stages' -> 0 ->> 'key' from app_settings where key = 'sponsors'), current_season()) returning id`);
  await open(page, `/sponsors/#/sponsors/${id}`, '#comment-form');
  await page.locator('[data-write="description"] [data-write-edit]').click();
  await write(page, '[data-write="description"] textarea', 'Their logo');
  await page.locator('[data-write="description"] [type=submit]').click();
  await shows(page.locator('[data-write="description"] .rt-text'), 'Their logo');
  await write(page, '#comment', 'From the call');
  await page.locator('#comment-form [type=submit]').click();
  await shows(page.locator('.sponsor-timeline'), 'From the call');
  await again(page, `/sponsors/#/sponsors/${id}`, '#comment-form');
  await shows(page.locator('[data-write="description"] .rt-text'), 'Their logo');

  await again(page, '/finances/#/finances/funding', '.fin-notes');
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const real = supabase.storage.from;
    window.uploads = 'fail';
    supabase.storage.from = (b) => ({ ...real(b), upload: async (...a) => (window.uploads === 'fail' ? { error: { message: 'The connection was lost.' } } : real(b).upload(...a)) });
  });
  await write(page, '#fin-notes', 'The plan');
  await page.locator('h1').first().click();
  await expect(page.locator('#notes-status')).toContainText('Not saved yet');
  await page.evaluate(() => (window.uploads = 'on'));
  await page.locator('.rt-pic-note [data-again]').click();
  await expect(page.locator('#notes-status')).toHaveText('Saved.');
  expect(await places(page)).toEqual(['season', 'sponsor', 'sponsor']);
  await again(page, '/finances/#/finances/funding', '.fin-notes');
  await expect.poll(() => rich(page, '#fin-notes').locator('img').evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
  expect(problems.filter((p) => !/connection was lost/.test(p))).toEqual([]);
});

test('an event\'s notes, what to do differently, a comment; and a part\'s comment', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await start(page, 'pe-events@ufl.edu', ['member', 'admin']);
  await open(page, '/events/#/events/new', '.ev-form');
  await page.locator('.ev-form [name=title]').fill('Example build day');
  await page.locator('.ev-form [name=starts]').fill('2027-01-20T18:00');
  await write(page, '#ev-notes', 'Park here');
  await page.locator('.ev-form [data-submit]').click();
  await shows(page.locator('.ev-notes'), 'Park here');
  await write(page, '[data-event-comments] textarea', 'The new gate');
  await page.locator('[data-event-comments] [type=submit]').click();
  await shows(page.locator('[data-event-comments] .os-comment-body'), 'The new gate');
  const [{ id }] = await sql(page, `update ev_events set starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' returning id`);
  await again(page, `/events/#/events/e/${id}`, '.ev-notes');
  await write(page, '#ev-lesson', 'Set up like this');
  await page.locator('.ev-lesson [type=submit]').click();
  await shows(page.locator('.ev-lesson .rt-text'), 'Set up like this');

  const [part] = await sql(page, `insert into inventory_items (sku, name) values ('EX-1', 'Example bolt') returning id`);
  await again(page, `/inventory/#/inventory/items/${part.id}`, '[data-part-comments] textarea');
  await write(page, '[data-part-comments] textarea', 'The bent one');
  await page.locator('[data-part-comments] [type=submit]').click();
  await shows(page.locator('[data-part-comments] .os-comment-body'), 'The bent one');
  expect(await places(page)).toEqual(['event', 'event', 'event', 'part']);
  expect(problems).toEqual([]);
});

test('notes for the next person in a role, and the team\'s Help page', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = await start(page, 'pe-role@ufl.edu', ['member', 'admin', 'treasurer']);
  await open(page, '/orders/#/account?notes=treasurer', '#role-note');
  await write(page, '#rn-unfinished', 'The quote');
  await page.locator('#role-note [type=submit]').click();
  await expect(page.locator('#role-note')).toContainText('Saved ');
  await again(page, '/orders/#/account?notes=treasurer', '#role-note');
  await expect.poll(() => rich(page, '#rn-unfinished').locator('img').evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
  await sql(page, `insert into app_settings (key, value) values ('appearance', '{"helpText": "Start here"}') on conflict (key) do update set value = app_settings.value || excluded.value`);
  await again(page, '/admin/#/admin/text', '#help-text');
  await write(page, '#help-text', 'then');
  await shows(page.locator('#help-preview'), 'Start here');
  await page.locator('#text-form [type=submit]').click();
  await expect.poll(() => places(page)).toEqual(['help', 'role']);
  await again(page, '/help/#/help', '.help-page');
  await shows(page.locator('.help-page.rt-text, .help-page', { hasText: 'Start here' }), 'Start here');
  expect(problems).toEqual([]);
});
