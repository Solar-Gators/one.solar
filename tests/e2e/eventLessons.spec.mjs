/**
 * "What should we do differently next time?" (121) on the fake backend: a host writes it on a past event, keeps their
 * text while checking someone in, and sees it when duplicating or planning the same event; an invited member only reads it.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const PASS = ['les', 'fake', 'mode', 'only', '2208'].join('-');
const LEAD = { name: 'Lee Lead', email: 'les-lead@ufl.edu', password: PASS };
const MIA = { name: 'Mia Member', email: 'les-mia@ufl.edu', password: PASS };

test('write what to do differently, and see it when planning again', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, MIA, ['member']);
  await signOut(page);
  await signUp(page, LEAD, ['subsystem_lead']);
  const add = async (title, days) => {
    const [{ id }] = await sql(page, `insert into ev_events (title, category_id, starts_at, ends_at, invite, host_id)
      select $1, (select id from ev_categories where name = 'Testing day'), now() + $2::int * interval '1 day', now() + $2::int * interval '1 day' + interval '2 hours',
        '{"all":true}', id from profiles where email = $3 returning id`, [title, days, LEAD.email]);
    await sql(page, 'insert into ev_invitees (event_id, user_id) select $1, id from profiles where email = any($2::text[])', [id, [LEAD.email, MIA.email]]);
    return id;
  };
  const past = await add('Test day 1', -3);
  const next = await add('Test day 2', 4);

  await open(page, `/events/#/events/e/${next}`, '.ev-facts');
  await expect(page.locator('.ev-lesson')).toHaveCount(0);   // not over yet
  await open(page, `/events/#/events/new?copy=${past}`, '.ev-form');
  await expect(page.locator('.ev-lessons')).toHaveCount(0);  // nothing written: nothing shows

  await open(page, `/events/#/events/e/${past}`, '.ev-lesson');
  const box = page.getByRole('textbox', { name: 'What should we do differently next time?' });
  await box.click();
  await page.keyboard.type('Bring a second extension cord');
  await page.locator('[data-act="in"]').first().click();   // the page is drawn again
  await expect(page.locator('[data-act="undo"]')).toHaveCount(1);
  await expect(box).toContainText('Bring a second extension cord');
  await page.locator('.ev-lesson [type=submit]').click();
  await expect(page.locator('.ev-lesson [data-lesson-edit]')).toBeVisible();
  await expect(page.locator('.ev-lesson')).toContainText('Lee Lead');

  await open(page, `/events/#/events/new?copy=${past}`, '.ev-lessons');
  await expect(page.locator('.ev-lessons')).toContainText('Bring a second extension cord');
  await expect(page.locator('.ev-lessons a')).toHaveAttribute('href', `#/events/e/${past}`);
  await open(page, '/events/#/events/new', '.ev-form');
  await expect(page.locator('.ev-lessons')).toHaveCount(0);
  await page.fill('#ev-title', 'Test day 3');
  await expect(page.locator('.ev-lessons')).toContainText('second extension cord');
  await page.fill('#ev-title', 'Town hall');
  await expect(page.locator('.ev-lessons')).toHaveCount(0);
  await page.selectOption('#ev-cat', { label: 'Testing day' });
  await expect(page.locator('.ev-lessons')).toContainText('second extension cord');

  page.on('dialog', (d) => d.accept());   // "leave without saving?"
  await signOut(page);
  await page.fill('#l-email', MIA.email);
  await page.fill('#l-pass', MIA.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  await open(page, `/events/#/events/e/${past}`, '.ev-lesson');
  await expect(page.locator('.ev-lesson')).toContainText('Bring a second extension cord');
  await expect(page.locator('.ev-lesson button, .ev-lesson textarea')).toHaveCount(0);
  expect(problems).toEqual([]);
});
