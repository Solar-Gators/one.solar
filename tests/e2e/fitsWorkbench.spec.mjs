// Nothing in Workbench is cut off, off the page or covered: every page, with long names, at the widths people have.
//
//   PW_PORT=5268 npx playwright test fitsWorkbench          the short run; FITS=full: every page at every width (fits.mjs)
import { expect } from '@playwright/test';
import { watch, open, signUp, sql } from './helpers.mjs';
import { clipCheck, FULL, once, test } from './fits.mjs';

const pw = ['fits', 'fake', 'e2e', 'workbench'].join('-');
const ADA = { name: 'Alexandria Example-Featherstonehaugh', email: 'fits-ada@ufl.edu', password: pw };
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const NAME = 'Example Array Lamination and Encapsulation';
const LONG = 'Laminate and encapsulate panel 7 with the new front sheet and check it for bubbles';
const WIDTHS = FULL ? [1920, 1600, 1440, 1280, 1024, 375] : [1280, 1024, 375];
// The short run (fits.mjs): the pages people live on, and every page that was once broken, by the end of their address
const SHORT = { 1280: /projects$|\/(list|backlog|overview|dashboards|timeline)$/, 1024: /projects$|\/(list|backlog|overview|dashboards|timeline|types|forms|calendar)$|\/item\/\S+-1$/, 375: /projects$|\/p\/\w+\/(backlog|list)$|\/(dashboards|types|rules)$|\/item\/\S+-1$/ };
const looked = (pages, width) => (FULL ? pages : pages.filter((h) => SHORT[width].test(h)));

// What may scroll sideways or lie under something on purpose
const FINE = [/os-skip/, /kanban/, /pm-g-right|pm-g-head|pm-g-bar|pm-g-ms|pm-g-wk/, /pm-wf-/, /rt-pic/, /table-wrap.*pm-load/, /its own text is cut input/];
const found = async (page) => (await page.evaluate(clipCheck))
  .filter((x) => !FINE.some((f) => f.test(`${x.kind} ${x.what} ${x.more}`)))
  .filter((x) => x.kind !== 'something lies over it' || !/os-tab|topbar|under (path|svg|a|span)\b/.test(x.more))   // what scrolls under the bars, and icons
  .filter((x) => x.kind !== 'shortened with … and no full name on hover' || page.viewportSize().width > 760)        // no pointer on a phone
  .map((x) => `${x.kind}: ${x.what} "${x.text}" (${x.more})`);

let team;
async function longNames(page) {
  await once(page, async () => { team = await fillNames(page); });
  if (!page.url().includes('/projects/')) await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  return team;
}
async function fillNames(page) {
  await signUp(page, ADA, ['member', 'admin']);
  await sql(page, `update profiles set accepted_at = now() where email = $1`, [ADA.email]);
  await sql(page, `with d as (insert into org_divisions (name) values ('Example Aerostructures') returning id) insert into org_subsystems (division_id, name) select id, $1 from d`, [NAME]);
  await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  return page.evaluate(async ([name, long, days]) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const { newId } = await import('/orders/js/projects/core.js');
    const { fakeSql } = window;
    const [{ id: me }] = await fakeSql(`select id from profiles where email = 'fits-ada@ufl.edu'`, []);
    const [sub] = await fakeSql('select id, division_id from org_subsystems where name = $1', [name]);
    const s = (await pm.projects()).find((p) => p.subsystem_id === sub.id)?.id || (await pm.saveProject(null, { key: 'EXA', name, subsystem_id: sub.id, division_id: sub.division_id, lead_id: me })).id;
    await fakeSql('update pm_projects set lead_id = $2 where id = $1', [s, me]);
    const type = (await pm.config(s)).types.find((t) => t.name === 'Task');
    const made = [];
    for (const [title, due] of [[long, days[0]], ['Encapsulation-process-qualification-and-documentation for all twelve panels', days[1]], ['Panel 8', days[2]], ['Wash it', null]]) {
      made.push(await pm.createItem(newId(), { project_id: s, type_id: type.id, title, due_date: due, owner_id: title === 'Wash it' ? null : me, priority: 'high', estimate_hours: 1234.5 }));
    }
    await pm.saveCheck(made[0].id, { kind: 'add', id: newId(), text: 'Clean the glass with isopropyl alcohol and let it dry for at least ten minutes' });
    await pm.updateItem(made[1].id, null, { blocked: true, blocked_reason: 'the supplier to confirm the delivery date of the replacement cells and the encapsulant' });
    await pm.link({ from: made[0].id, to: made[2].id });
    await fakeSql(`insert into pm_fields (project_id, key, name, type, description, options) values ($1, 'process', 'Encapsulation process and lamination recipe number', 'select', 'Which recipe the laminator runs.', '["Recipe 12: 145 degrees for 18 minutes, slow cooling"]')`, [s]);
    await fakeSql(`insert into pm_automations (project_id, name, trigger, actions) values ($1, 'Tell the Chief Engineers when a panel waits for its review', 'overdue', '[]')`, [s]);
    await fakeSql(`insert into pm_sprints (project_id, name, start_date, end_date, status) values ($1, 'Sprint 12: every panel laminated, tested and wired', current_date - 5, current_date + 9, 'active')`, [s]);
    await fakeSql(`update pm_statuses set name = 'Waiting for Chief Engineer review' where project_id = $1 and name = 'In Review'`, [s]);
    const [{ key }] = await fakeSql('select key from pm_projects where id = $1', [s]);
    return { key, item: made[0].key, stuck: made[1].key };
  }, [NAME, LONG, [day(-4), day(1), day(20)]]);
}
const settled = (page) => page.waitForFunction(() => !document.querySelector('.sk-row, .peek-loading, .pm-ie.is-saving') && document.querySelector('main')?.innerText.trim(), null, { timeout: 30_000 });

test('every Workbench page fits, from a wide screen to a phone', async ({ page }) => {
  test.setTimeout(900_000);
  const problems = await watch(page);
  const { key, item, stuck } = await longNames(page);
  const space = (t) => `#/projects/p/${key}/${t}`;
  const pages = ['#/projects', '#/projects/all', '#/projects/kinds', '#/projects/templates', '#/projects/boards', '#/projects/timeline', '#/projects/calendar', '#/projects/list',
    '#/projects/dashboards', '#/projects/dashboards/schedule', '#/projects/dashboards/workload', '#/projects/dashboards/review',
    ...['board', 'backlog', 'timeline', 'calendar', 'list', 'files', 'docs', 'overview'].map(space),
    ...['about', 'people', 'dates', 'types', 'workflows', 'rules', 'templates', 'tabs', 'archive', 'forms'].map((t) => space(`settings/${t}`)),
    `#/projects/item/${item}`, `#/projects/item/${stuck}`];
  const wrong = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    for (const hash of looked(pages, width)) {
      await page.evaluate((h) => (location.hash = h), hash);
      await page.waitForTimeout(350);
      await settled(page);
      await page.waitForTimeout(150);
      for (const x of await found(page)) wrong.push(`${width} ${hash.replace('#/projects', '')}  ${x}`);
    }
  }
  expect(wrong).toEqual([]);
  expect(problems).toEqual([]);
});

test('menus stay on the screen, and a List keeps its columns beside a long reason', async ({ page }) => {
  test.setTimeout(240_000);
  const { key } = await longNames(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const inside = async (menu) => {
    await expect(menu).toBeVisible();
    await expect.poll(async () => { const r = await menu.boundingBox(); return r.x >= 0 && r.x + r.width <= 1280; }).toBe(true);
  };
  await open(page, `/projects/#/projects/p/${key}/list`, '.pm-rows');
  await page.locator('.view-menu > summary').click();
  await inside(page.locator('.view-panel'));
  const wrap = page.locator('.table-wrap:has(.pm-rows)');
  expect(await wrap.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThan(2);
  // closing the side bar gives the page its room: the list still ends at the page's edge
  await page.setViewportSize({ width: 1920, height: 900 });
  const edges = () => wrap.evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(innerWidth - r.right)]; });
  const [left, gap] = await edges();
  expect(gap).toBeLessThanOrEqual(20);
  await page.locator('[data-os-collapse]').click();
  await expect.poll(edges).toEqual([left - 192, gap]);
  await page.locator('[data-os-collapse]').click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/projects/#/projects/timeline', '.pm-g-label');
  for (const pop of ['rows', 'show', 'more']) {
    await page.locator(`details[data-pop="${pop}"] > summary`).click();
    await inside(page.locator(`details[data-pop="${pop}"] > .pm-pop-body`));
    await page.locator(`details[data-pop="${pop}"] > summary`).click();
  }
});

test('the panel, New item, the bar for chosen items and a week stay clear of the side bar and the tabs', async ({ page }) => {
  test.setTimeout(240_000);
  const { key, item } = await longNames(page);
  const list = `/projects/#/projects/p/${key}/list`;
  await page.setViewportSize({ width: 1024, height: 900 });
  await open(page, list, '.pm-rows');
  const side = await page.locator('.os-side').boundingBox();
  await page.locator(`.pm-rows tr[data-item] a:has-text("${LONG}")`).first().click();
  const panel = page.locator('.peek.peek-wide');
  await expect(panel).toBeVisible();
  await expect.poll(async () => (await panel.boundingBox()).x).toBeGreaterThanOrEqual(side.x + side.width - 1);
  await expect(panel).toContainText(item);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, list, '.pm-rows');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.locator('.pm-rows tbody .pm-sel-cell input').first().check();
  const bar = page.locator('.pm-bulkbar'), tabs = page.locator('.os-tabs');
  await expect(bar).toBeVisible();
  const b = await bar.boundingBox(), t = await tabs.boundingBox();
  expect(b.width).toBeGreaterThan(300);
  expect(b.y + b.height).toBeLessThanOrEqual(t.y);
  await expect.poll(async () => (await found(page)).filter((x) => !/lies over/.test(x))).toEqual([]);   // the bar floats over the rows on purpose

  await open(page, `/projects/#/projects/p/${key}/calendar`, '.pm-seg');
  await page.locator('.pm-seg button', { hasText: 'Week' }).click();
  await expect(page.locator('.pm-cal.is-week .pm-cal-day')).toHaveCount(7);
  expect((await page.locator('.pm-cal.is-week .pm-cal-day').first().boundingBox()).width).toBeGreaterThan(300);

  await page.keyboard.press('c');
  const win = page.locator('dialog[open]');
  await expect(win).toHaveClass(/pm-create/);
  expect(await win.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThan(2);
  await expect.poll(async () => (await found(page)).filter((x) => !/lies over/.test(x))).toEqual([]);
});

test('every table that names a Space shows its icon, and so do the pickers', async ({ page }) => {
  test.setTimeout(300_000);
  const problems = await watch(page);
  const { item, stuck } = await longNames(page);
  await page.evaluate(async (key) => { const [i] = await window.fakeSql('select id from pm_items where key = $1', [key]); const { pm } = await import('/orders/js/projects/api.js'); await pm.archiveItem(i.id, true); await pm.saveProject(null, { key: 'TWO', name: 'Example Suspension' }); await (await import('/orders/js/views/projects/kit.js')).loadBase({ fresh: true }); }, stuck);
  await page.setViewportSize({ width: 1280, height: 900 });
  // every body cell under a heading "Space": [cells, cells without an icon]
  const cells = () => page.evaluate(() => [...document.querySelectorAll('main table')].map((t) => {
    const n = [...t.querySelectorAll('thead th')].findIndex((h) => h.textContent.trim() === 'Space');
    const all = n < 0 ? [] : [...t.tBodies].flatMap((b) => [...b.rows]).filter((r) => r.cells.length > n && !r.cells[n].matches('th[colspan]')).map((r) => r.cells[n]);
    return [all.length, all.filter((c) => !c.querySelector('.os-tile') || !c.textContent.trim()).length];
  }).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]));
  const seen = async (hash) => {
    await page.evaluate((h) => (location.hash = h), hash);
    await expect.poll(async () => (await cells())[0], { timeout: 40_000 }).toBeGreaterThan(0);
    expect((await cells())[1], hash).toBe(0);
  };
  await seen('#/projects/list');
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-show-archived]').click();
  await expect(page.locator('.pm-archived-table .pm-list-space .os-tile')).toHaveCount(1);
  expect((await cells())[1]).toBe(0);
  await seen('#/projects/dashboards');
  await seen('#/projects/dashboards/schedule');
  await seen('#/projects');
  await expect(page.locator('.pm-line:not(.is-next) .pm-line-facts .pm-list-space .os-tile').first()).toBeVisible();

  await open(page, `/projects/#/projects/item/${item}`, '[data-feed]');
  await page.locator('details.pm-more > summary[aria-label="More"]').click();
  await page.locator('.pm-more-pop [data-move-project]').click();
  const pick = page.locator('#mv-project');
  await expect(pick.locator('.os-tile')).toBeVisible();
  await pick.click();
  await expect(page.locator('.pm-pick-opt .os-tile').first()).toBeVisible();
  const other = await page.locator('.pm-pick-opt').last().locator('.pm-list-space').textContent();
  await page.locator('.pm-pick-opt').last().click();
  await expect(pick).toContainText(other);
  await expect(page.locator('#mv-type option')).not.toHaveCount(0);
  expect(problems).toEqual([]);
});
