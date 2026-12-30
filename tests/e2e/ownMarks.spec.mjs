// Each app's own mark (id-01): in the menu, in the phone's Apps list, in the ⊞ list and beside the page titles, always next to the name and
// silent for screen readers. A link added on the home screen keeps the plain link icon, an icon an admin chose stays, Home keeps its emojis.
import { test, expect } from '@playwright/test';
import { watch, open, signUp } from './helpers.mjs';
import { MARKS } from '../../shared/icons.js';

const ANA = { name: 'Ana Example', email: 'marks-ana@ufl.edu', password: ['own', 'fake', 'e2e', 'marks'].join('-') };
const TITLES = [['orders/#/home', 'Orders'], ['projects/#/projects/all', 'Spaces'], ['finances/', 'Finances'], ['inventory/', 'Inventory'], ['events/', 'My schedule'],
  ['evals/#/evals', 'Evaluations'], ['sponsors/', 'Sponsors'], ['people/', 'People'], ['scope-map/', 'CE Scope Map'], ['sgaa/#/needs', 'What we need']];

test('every app has its own mark beside its name; links and chosen icons keep theirs', async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  await signUp(page, ANA, ['member', 'admin']);

  await open(page, '/', '.os-side .os-app');
  await expect(page.locator('main .os-mark')).toHaveCount(0);   // Home keeps its emojis
  await expect(page.locator('main')).toContainText('📦');
  for (const id of Object.keys(MARKS)) {
    const row = id === 'people' ? page.locator('.os-places .os-row', { hasText: 'People' }) : page.locator(`.os-app[data-app-id="${id}"] .os-row`);
    await expect(row.locator('.os-mark'), id).toHaveAttribute('aria-hidden', 'true');
    await expect(row.locator('.os-row-label')).not.toBeEmpty();
  }
  // the names stay in one line: with a mark, with a line icon
  const lefts = await page.locator('.os-side .os-row-label').evaluateAll((all) => [...new Set(all.map((x) => Math.round(x.getBoundingClientRect().left)))]);
  expect(lefts).toHaveLength(1);

  for (const [href, title] of TITLES) {
    await open(page, `/${href}`, ':is(h1, h2) > .os-mark');
    const h = page.locator(':is(h1, h2):has(> .os-mark)');
    await expect(h, href).toHaveCount(1);
    await expect(h, href).toHaveText(title);
    await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
  }

  // an admin's own name for an app, an icon they chose, and a link they added
  await page.evaluate(() => {
    const was = JSON.parse(localStorage.getItem('onesolar:apps'));
    was.apps = was.apps.map((a) => (a.id === 'orders' ? { ...a, name: 'Shop orders', icon: '🛒' } : a));
    was.apps.push({ id: 'x-wiki', name: 'Team wiki', icon: '📁', href: 'https://example.com/wiki', section: 'links' });
    localStorage.setItem('onesolar:apps', JSON.stringify(was));
  });
  await open(page, '/gatorwire/', '.os-bar .os-app .os-mark');
  await page.getByRole('button', { name: 'Switch app' }).click();
  const tile = (name) => page.locator('.os-switch-grid a', { hasText: name });
  await expect(tile('Shop orders').locator('.os-switch-icon')).toHaveText('🛒');
  await expect(tile('Team wiki').locator('.os-switch-icon')).toHaveText('📁');
  await expect(tile('Inventory').locator('.os-mark')).toBeVisible();

  // the phone: the same list behind Apps
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, '/events/', '.os-tab-apps');
  await page.locator('.os-tab-apps').click();
  await expect(page.locator('.os-app[data-app-id="orders"] .os-row')).toContainText('Shop orders');
  await expect(page.locator('.os-app[data-app-id="orders"] .os-mark')).toBeVisible();
  await expect(page.locator('.os-app[data-app-id="x-wiki"] .os-row')).toContainText('Team wiki');
  await expect(page.locator('.os-app[data-app-id="x-wiki"] .os-ico')).toBeVisible();
  await expect(page.locator('.os-app[data-app-id="x-wiki"] .os-mark')).toHaveCount(0);
  expect(problems).toEqual([]);
});
