/** A new season's sponsor board is empty: it says where last season's sponsors are and how to ask them again (orders/js/views/sponsors.js). */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';

const STAGE = `(select s ->> 'key' from app_settings, jsonb_array_elements(value -> 'stages') s where key = 'sponsors' and s ->> 'kind' = 'received')`;

test('A new sponsor season points at last season\'s sponsors, until one is on the board', async ({ page }) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Sue Season', email: 'sue-season@ufl.edu', password: 'fake-only-season-pass-1' }, ['member', 'coordinator']);
  await sql(page, 'delete from sponsor_cards');
  const box = page.locator('#app .empty', { hasText: 'board yet.' });

  // nobody at all yet: it says so, with nothing to press that would lead nowhere
  await open(page, '/sponsors/', '#app .sp-kanban');
  await expect(box).toContainText('No sponsors on the');
  await expect(box.getByRole('button')).toHaveCount(0);

  await sql(page, `insert into sponsor_cards (name, stage, season) values ('Old Friend Steel', ${STAGE}, '2019-2020')`);
  await page.reload();
  await expect(box).toContainText('The one from other seasons is still here.');
  await box.getByRole('button', { name: 'See past sponsors' }).click();
  await expect(page.locator('#app')).toContainText('Old Friend Steel');
  await expect(box).toHaveCount(0);

  await open(page, '/sponsors/', '#app .sp-kanban');
  await page.reload();
  await box.getByRole('button', { name: 'Ask again' }).click();
  await expect(page.locator('#app')).toContainText('Old Friend Steel');

  // one on this season's board: the box is gone
  await sql(page, `insert into sponsor_cards (name, stage, season) values ('New Friend Wire', ${STAGE}, current_season())`);
  await open(page, '/sponsors/', '#app .sp-kanban');
  await page.reload();
  await expect(page.locator('#app .sp-kanban')).toContainText('New Friend Wire');
  await expect(box).toHaveCount(0);
  expect(problems).toEqual([]);
});
