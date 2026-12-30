// Every app has its emoji, the one on its home screen card: in the menu, in the phone's Apps list, in the ⊞ list, in search, in
// GatorWire's bar, on an evaluation and beside the page titles, always next to the name and silent for screen readers. An icon an admin
// chose is used in all of them. On Home the apps are tiles of one width in columns. SHOTS=folder saves pictures.
import { test, expect } from '@playwright/test';
import { watch, open, pause, signUp } from './helpers.mjs';
import { APPS } from '../../hub/apps.js';

const ANA = { name: 'Ana Example', email: 'marks-ana@ufl.edu', password: ['own', 'fake', 'e2e', 'marks'].join('-') };
// The app's id, a page of its menu, that page's title
const TITLES = [['orders', 'orders/#/home', 'Orders'], ['orders', 'orders/#/requests', 'Requests'], ['orders', 'orders/#/approvals', 'To approve'], ['orders', 'orders/#/settings/fields', 'Orders settings'],
  ['projects', 'projects/#/projects', 'My work'], ['projects', 'projects/#/projects/all', 'Spaces'], ['projects', 'projects/#/projects/dashboards', 'Dashboards'], ['finances', 'finances/', 'Finances'],
  ['inventory', 'inventory/', 'Inventory'], ['inventory', 'inventory/#/inventory/setup', 'Settings'], ['events', 'events/', 'My schedule'], ['events', 'events/#/events/stats', 'Attendance stats'],
  ['evals', 'evals/#/evals', 'Evaluations'], ['sponsors', 'sponsors/', 'Sponsors'], ['people', 'people/', 'People'], ['scope', 'scope-map/', 'CE Scope Map'], ['sgaa', 'sgaa/#/needs', 'What we need'], ['admin', 'admin/', 'Admin']];
const SHOWN = APPS.filter((a) => a.access !== 'nobody');
const emojiOf = (id) => (id === 'people' ? '🧑‍🤝‍🧑' : APPS.find((a) => a.id === id).icon);
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

test('every app shows its emoji beside its name, everywhere; one an admin chose is used everywhere', async ({ page }) => {
  test.setTimeout(400000);
  const problems = await watch(page);
  await signUp(page, ANA, ['member', 'admin']);

  await open(page, '/', '.os-side .os-app');
  for (const a of SHOWN) {   // the menu, and Home
    const row = page.locator(`.os-app[data-app-id="${a.id}"] .os-row`);
    await expect(row.locator('.os-emoji'), a.id).toHaveAttribute('data-emoji', a.icon);
    await expect(row.locator('.os-emoji')).toHaveAttribute('aria-hidden', 'true');
    await expect(row.locator('.os-row-label')).not.toBeEmpty();
    await expect(row.locator('svg')).toHaveCount(0);
    await expect(page.locator('#apps .app-chip', { has: page.locator(`[data-fav="${a.id}"]`) }).locator('.os-emoji'), a.id).toHaveAttribute('data-emoji', a.icon);
  }
  await expect(page.locator('.os-places .os-row', { hasText: 'People' }).locator('.os-emoji')).toHaveAttribute('data-emoji', emojiOf('people'));
  for (const name of ['Inbox', 'Today', 'My work']) await expect(page.locator(`.os-places [title="${name}"] svg.os-ico`), name).toHaveCount(1);
  for (const name of ['Help', 'Recently deleted']) await expect(page.locator(`.os-foot [title="${name}"] svg.os-ico`), name).toHaveCount(1);
  // the names stay in one line: with an emoji, with a line icon
  const lefts = await page.locator('.os-side .os-row-label').evaluateAll((all) => [...new Set(all.map((x) => Math.round(x.getBoundingClientRect().left)))]);
  expect(lefts).toHaveLength(1);

  for (const [id, href, title] of TITLES) {
    await open(page, `/${href}`, ':is(h1, h2) > .os-emoji');
    const h = page.locator(':is(h1, h2):has(> .os-emoji)');
    await expect(h, href).toHaveCount(1);
    await expect(h, href).toHaveText(title);   // only the words: the emoji isn't text
    await expect(h.locator('.os-emoji'), href).toHaveAttribute('data-emoji', emojiOf(id));
    await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
    const [e, words] = await h.evaluate((x) => [...x.children].map((c) => { const r = c.getBoundingClientRect(); return (r.top + r.bottom) / 2; }));
    expect(Math.abs(e - words), `${href}: lined up`).toBeLessThanOrEqual(3);
    if (['Orders', 'My schedule', 'Finances'].includes(title)) for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await shot(page, `${id}-${scheme}`); }
  }
  for (const a of SHOWN.filter((x) => !/^https?:/.test(x.href))) {   // no app was forgotten: none has the marks from before
    await page.goto(`/${a.href}`);
    // (Alumni opens with the car, without a title or the menu; its other pages have theirs, above)
    if (a.id !== 'sgaa') await expect(page.locator(`.os-emoji[data-emoji="${a.icon}"]`).first(), a.id).toBeAttached();
    await pause(page, 500);
    expect(await page.locator('.os-mark').count(), a.id).toBe(0);
  }

  await open(page, '/help/', '.help-apps .os-emoji');
  await expect(page.locator('.help-apps div', { has: page.getByRole('link', { name: 'Orders', exact: true }) }).locator('.os-emoji')).toHaveAttribute('data-emoji', emojiOf('orders'));

  // search
  await open(page, '/orders/#/home', '.os-side');
  await page.keyboard.press('Control+k');
  const found = page.locator('.os-pal-row', { hasText: 'Workbench' }).filter({ has: page.locator('.os-emoji') });
  await page.keyboard.type('workbench');
  await expect(found.locator('.os-emoji').first()).toHaveAttribute('data-emoji', emojiOf('projects'));
  await page.keyboard.press('Escape');

  // an admin's own name for an app, an icon they chose, and a link they added
  await page.evaluate(() => {
    const was = JSON.parse(localStorage.getItem('onesolar:apps'));
    was.apps = was.apps.map((a) => (a.id === 'orders' ? { ...a, name: 'Shop orders', icon: '🛒' } : a));
    was.apps.push({ id: 'x-wiki', name: 'Team wiki', icon: '📁', href: 'https://example.com/wiki', section: 'links' });
    localStorage.setItem('onesolar:apps', JSON.stringify(was));
  });
  await page.reload();
  await expect(page.locator('h1 > .os-emoji')).toHaveAttribute('data-emoji', '🛒');
  await expect(page.locator('.os-app[data-app-id="orders"] .os-emoji')).toHaveAttribute('data-emoji', '🛒');
  await open(page, '/gatorwire/', '.os-bar .os-app .os-emoji');
  await expect(page.locator('.os-bar .os-app .os-emoji')).toHaveAttribute('data-emoji', emojiOf('gatorwire'));
  await page.getByRole('button', { name: 'Switch app' }).click();
  const tile = (name) => page.locator('.os-switch-grid a', { hasText: name }).locator('.os-emoji');
  await expect(tile('Shop orders')).toHaveAttribute('data-emoji', '🛒');
  await expect(tile('Team wiki')).toHaveAttribute('data-emoji', '📁');
  await expect(tile('Inventory')).toHaveAttribute('data-emoji', emojiOf('inventory'));
  await shot(page, 'gatorwire-and-switcher');

  // the phone: the same list behind Apps
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, '/events/', '.os-tab-apps');
  await page.locator('.os-tab-apps').click();
  await expect(page.locator('.os-app[data-app-id="orders"] .os-row')).toContainText('Shop orders');
  await expect(page.locator('.os-app[data-app-id="orders"] .os-emoji')).toHaveAttribute('data-emoji', '🛒');
  await expect(page.locator('.os-app[data-app-id="x-wiki"] .os-emoji')).toHaveAttribute('data-emoji', '📁');
  expect(problems).toEqual([]);
});

test('Home: the apps are tiles of one width in columns, with their whole names and nothing under the star', async ({ page }) => {
  test.setTimeout(200000);
  await watch(page);
  await signUp(page, { ...ANA, email: 'tiles-ana@ufl.edu' }, ['member', 'admin']);
  await open(page, '/', '#apps .app-chip');
  await page.locator('[data-fav="orders"]').click();
  for (const mini of [false, true]) {
    await page.evaluate((on) => { if (document.body.classList.contains('os-side-mini') !== on) document.querySelector('[data-os-collapse]').click(); }, mini);
    for (const width of [1920, 1600, 1440, 1280, 1024]) {
      const at = `${width}${mini ? ' folded' : ''}`;
      await page.setViewportSize({ width, height: 900 });
      await pause(page, 150);
      const said = await page.locator('#apps .app-chip').evaluateAll((all) => {
        const wrong = [], box = (e) => e.getBoundingClientRect(), boxes = all.map(box), near = (list) => new Set(list.map((n) => Math.round(n))).size;
        if (near(boxes.map((b) => b.width)) > 1) wrong.push('widths differ');
        if (near(boxes.map((b) => b.left)) > Math.round((box(all[0].parentElement).width + 10) / (boxes[0].width + 10))) wrong.push('columns are ragged');
        for (const c of all) {
          const name = c.querySelector('.app-chip-name'), g = document.createRange();
          g.selectNodeContents(name);
          const words = g.getBoundingClientRect(), star = box(c.querySelector('.fav')), link = box(c.querySelector('a'));
          if (words.right > star.left || words.right > link.right || words.bottom > link.bottom || name.scrollWidth > name.clientWidth + 1) wrong.push(`${name.textContent}: not whole`);
        }
        return wrong;
      });
      expect.soft(said, at).toEqual([]);
      const sizes = await page.locator('#apps .app-chip a').first().evaluate((a) => [parseFloat(getComputedStyle(a.querySelector('.os-emoji')).fontSize), parseFloat(getComputedStyle(a).fontSize)]);
      expect.soft(sizes, at).toEqual([29, 17]);
      if (width === 1440 || width === 1024) for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.locator('#apps').scrollIntoViewIfNeeded();
        await shot(page, `home-${width}${mini ? '-folded' : ''}-${scheme}`);
      }
    }
  }
});
