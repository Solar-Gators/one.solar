/** The app's name at the top left goes to that app's first page, in every app; the middle of the breadcrumb goes one level up. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, still } from './helpers.mjs';

const id = (n) => `00000000-0000-4000-8000-00000000ab0${n}`;
const SPONSOR = `/sponsors/#/sponsors/${id(2)}`;

/** Ada, and one of everything there is a page for. */
async function team(page) {
  await signUp(page, { name: 'Ada Name', email: 'name-ada@ufl.edu', password: ['name', 'fake', 'e2e', '1'].join('-') }, ['member', 'admin']);
  await sql(page, 'update profiles set accepted_at = now()');
  const [{ id: me }] = await sql(page, 'select id from profiles');
  const season = `(select value ->> 'season' from app_settings where key = 'general')`;
  await sql(page, `insert into requests (request_number, title, status, season, requester, created_by) values ('SG27-501', 'Hub bearings', 'Approved', ${season}, 'Ada Name', '${me}')`);
  await sql(page, `insert into sponsor_cards (id, name, stage, season) values ('${id(2)}', 'Northwind Bearings', 'prospect', ${season})`);
  await sql(page, `insert into inventory_items (id, sku, name, unit) values ('${id(5)}', 'AN-1', 'Zinc washer', 'ea')`);
  await sql(page, `insert into ev_events (id, title, starts_at, ends_at, host_id, created_by) values ('${id(1)}', 'Brake test', now() + interval '2 days', now() + interval '50 hours', '${me}', '${me}')`);
  await sql(page, `insert into sgaa_needs (id, title, summary, status) values ('${id(4)}', 'A lathe chuck', 'It holds the work.', 'open')`);
  await sql(page, `with t as (select id, label, rubric from eval_templates where track_id = 'master' order by created_at desc limit 1)
    insert into evals (id, template_id, template_label, rubric, member_name, semester, evaluator_id, ratings, status, kind, type_id, type_settings)
    select '${id(3)}', t.id, t.label, t.rubric, 'Ben Two', 'Fall 2026', '${me}', '{}'::jsonb, 'draft', 'ce', 'member', (select settings from eval_types where id = 'member') from t`);
  return me;
}
/** A page of an app is open: every one is made long, so there is a place on it to come back to. */
async function openLong(page, path) {
  await page.goto('about:blank');
  await open(page, path, path.startsWith('/sgaa') ? '#main h1, #main h2' : path.startsWith('/evals') ? 'body.os-framed #main :is(.tb, .ev-write)' : 'body.os-framed #app h1');
  await page.addStyleTag({ content: 'main { min-height: 3000px !important; }' });
  await page.evaluate(() => { window.sameLoad = true; });
}
const hash = (page) => new URL(page.url()).hash;
const sameLoad = (page) => page.evaluate(() => window.sameLoad === true);

test('every app: from a page deep in it to its first page and back to the same spot; a second click does nothing', async ({ page }) => {
  test.setTimeout(900000);
  page.setDefaultTimeout(30000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 1366, height: 700 });
  const me = await team(page);
  // the name, a page in the app, its first page, and the breadcrumb: its link's name and where that goes, then this page
  const APPS = [
    ['Orders', '/orders/#/requests/SG27-501', '#/home', ['Requests', '#/requests'], 'SG27-501'],
    ['Orders', '/orders/#/export', '#/home', ['Requests', '#/requests'], 'Download Excel'],
    ['Orders', '/orders/#/approvals', '#/home', null, 'Queue'],
    ['Inventory', `/inventory/#/inventory/items/${id(5)}`, '#/inventory', ['More tools', '#/inventory/tools'], 'Zinc washer'],
    ['Sponsors', SPONSOR, '#/sponsors', null, 'Northwind Bearings'],
    ['Finances', '/finances/#/finances/edit-budgets', /^#\/finances\/(purchases|budget|funding)$/, null, null],
    ['Workbench', '/projects/#/projects/dashboards', '#/projects', null, 'Dashboards'],
    ['Events', `/events/#/events/e/${id(1)}`, '#/events', ['All', '#/events/all'], 'Brake test'],
    ['Solar Evals', `/evals/#/evals/${id(3)}`, '#/evals', ['Evaluations', '#/evals'], /Ben Two/],
    ['Solar Evals', '/evals/#/rubrics', '#/evals', null, 'Forms'],
    ['Admin', '/admin/#/admin/roles', '#/admin', null, null],
    ['People', `/people/#/people/${me}`, '#/people', null, 'Ada Name'],
    ['Inbox', '/inbox/#/deleted', '#/inbox', null, 'Recently deleted'],
    ['My account', '/account/#/account/ai', '#/account', null, null],
    ['Alumni', `/sgaa/#/need/${id(4)}`, '#/', null, null],
    ['CE Scope Map', '/scope-map/#/scope/list', '#/scope', ['The map', '#/scope'], 'List'],
  ];
  for (const [app, path, home, up, here] of APPS) {
    await test.step(`${app}: ${path}`, async () => {
      await openLong(page, path);
      const deep = hash(page), name = page.locator('.topbar a.brand-app');
      await expect(name).toHaveText(app);
      expect(await name.evaluate((a) => new URL(a.href).pathname)).toBe(new URL(page.url()).pathname);   // so a new tab opens this app
      if (app !== 'Alumni') await expect(page.locator('.topbar .brand')).toBeHidden();   // and Tab doesn't stop on a logo nobody sees
      const crumbs = page.locator('.os-crumbs');
      if (here) await expect(crumbs.locator('[aria-current="page"]')).toHaveText(here);
      if (app !== 'Alumni') await expect(crumbs.locator('a')).toHaveCount(up ? 1 : 0);
      await page.evaluate(() => scrollTo(0, 400));
      await still(page, () => scrollY);
      const atHome = async () => (home instanceof RegExp ? await expect(page).toHaveURL((u) => home.test(u.hash)) : await expect.poll(() => hash(page)).toBe(home));
      await (app === 'Alumni' ? name.evaluate((a) => a.click()) : name.click());   // (its bar scrolls away: a real click would first go up to it)
      await atHome();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      const [was, length] = [page.url(), await page.evaluate(() => history.length)];
      await name.click();
      await page.waitForTimeout(300);
      expect([page.url(), await page.evaluate(() => history.length)]).toEqual([was, length]);
      await page.goBack();
      await expect.poll(() => hash(page)).toBe(deep);
      await expect.poll(() => page.evaluate(() => scrollY), { timeout: 15000 }).toBeGreaterThan(390);
      if (up) {
        await expect(crumbs.locator('a')).toHaveText(up[0]);
        await crumbs.locator('a').click();
        await expect.poll(() => hash(page)).toBe(up[1]);
        await expect(crumbs.locator('a')).toHaveCount(0);
      }
      expect(await sameLoad(page), 'nothing loaded anew').toBe(true);
    });
  }

  // the ones with no page deeper in them: a click changes nothing
  for (const [app, path, where] of [['Help', '/help/', '.topbar a.brand-app'], ['PLM Vault', '/vault/', '.topbar a.brand-app'], ['GatorWire', '/gatorwire/', '.os-bar a.os-app']]) {
    await page.goto('about:blank');
    await open(page, path, app === 'GatorWire' ? '.studio-shell' : 'body.os-framed #app h1');
    await page.evaluate(() => { window.sameLoad = true; });
    const was = page.url();
    await expect(page.locator(where)).toHaveText(app);
    expect(await page.locator(where).evaluate((a) => new URL(a.href).pathname)).toBe(path);
    await page.locator(where).click();
    await page.waitForTimeout(300);
    expect(page.url()).toBe(was);
    expect(await sameLoad(page)).toBe(true);
  }
  expect(problems).toEqual([]);
});

test('a sponsor\'s page: a new tab, the keyboard, half-typed text is asked about; a list keeps its search; a narrow window', async ({ page, context }) => {
  test.setTimeout(480000);
  page.setDefaultTimeout(30000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 1366, height: 700 });
  await team(page);
  await open(page, SPONSOR, 'body.os-framed #app h1');
  const shot = async (name) => process.env.LOOK_SHOTS && page.screenshot({ path: `${process.env.LOOK_SHOTS}/${name}.png` });
  await page.mouse.move(700, 600);
  await shot('name-after');
  const name = page.locator('.topbar a.brand-app');
  await name.hover();
  await shot('name-after-hover');

  const [tab] = await Promise.all([context.waitForEvent('page'), name.click({ button: 'middle' })]);
  await expect(tab).toHaveURL(/\/sponsors\/#\/sponsors$/);
  await tab.close();
  expect(page.url()).toContain(SPONSOR);

  const edit = page.locator('[data-write] [data-write-edit]').first();
  await edit.click();
  const box = page.locator('[data-write] textarea').first();
  await box.evaluate((t) => { t.value = 'Ask again in spring'; t.dispatchEvent(new Event('input', { bubbles: true })); });
  await name.focus();
  await page.keyboard.press('Enter');
  const question = page.locator('dialog.ask-dialog[open]');
  await expect(question).toContainText('Leave this page without saving?');
  await question.getByRole('button', { name: 'Stay' }).click();
  await expect.poll(() => page.url()).toContain(SPONSOR);
  await expect(box).toHaveValue('Ask again in spring');
  await name.click();
  await question.getByRole('button', { name: 'Leave without saving' }).click();
  await expect.poll(() => hash(page)).toBe('#/sponsors');
  await expect(page.getByRole('heading', { name: 'Sponsors', level: 1 })).toBeVisible();

  // on the first page itself, what was typed in its search stays
  await open(page, '/inventory/', 'body.os-framed #app input[type="search"]');
  const find = page.locator('#app input[type="search"]').first();
  await find.fill('washer');
  await name.click();
  await page.waitForTimeout(300);
  await expect(find).toHaveValue('washer');

  // Alumni and GatorWire have a top bar of their own, with the logo beside the name; and nothing sticks out in a narrow window
  for (const [path, landmark, link, shotName] of [['/sgaa/', '#main h1', '.topbar a.brand-app', 'alumni'], ['/gatorwire/', '.studio-shell', '.os-bar a.os-app', 'gatorwire']]) {
    for (const width of [1366, 800, 390]) {
      await page.setViewportSize({ width, height: 700 });
      await open(page, path, landmark);
      await shot(`name-${shotName}-${width}`);
      if (width === 390) { await expect(page.locator(link)).toBeHidden(); continue; }
      const [logo, own] = [await page.locator('a[aria-label^="one.solar"]').first().boundingBox(), await page.locator(link).boundingBox()];
      expect(own.x - logo.x - logo.width).toBeGreaterThanOrEqual(0);
      expect(own.x - logo.x - logo.width).toBeLessThan(16);
      expect(Math.abs(own.y + own.height / 2 - logo.y - logo.height / 2)).toBeLessThan(4);
      if (path === '/sgaa/') expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
  }
  // the apps with the side menu show only the logo in a narrow window, Sponsors like Workbench
  await page.setViewportSize({ width: 390, height: 800 });
  for (const path of [SPONSOR, '/projects/']) {
    await open(page, path, 'body.os-framed #app h1');
    await expect(name).toBeHidden();
    await expect(page.locator('.topbar .brand-logo')).toBeVisible();
    if (path === SPONSOR) await shot('name-phone');
  }
  expect(problems).toEqual([]);
});
