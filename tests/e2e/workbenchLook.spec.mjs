/** How Workbench shows its work (docs/look.md): the board's cards, an empty Space, and an item's page. The Space: workbenchSpace.mjs. */
import { test, expect } from '@playwright/test';
import { watch, open, sql } from './helpers.mjs';
import { packSpace, lookAs, shots } from './workbenchSpace.mjs';

test.setTimeout(420_000);

test('board cards say what matters: late, waiting, steps, a picture; asked for once for the whole board', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { item, person } = await packSpace(page);
  const card = (title) => page.locator('.kcard', { has: page.getByRole('link', { name: title, exact: true }) });
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/PACK/board', '.kcard');

  // late: a red edge and the days; its steps; High; its own picture
  const bar = card('Busbar drawing');
  await expect(bar).toHaveClass(/is-overdue/);
  await expect(bar).toContainText('2 days late');
  await expect(bar.locator('.os-ring')).toHaveAttribute('aria-label', '2 of 4 steps done');
  await expect(bar.getByRole('button', { name: /change priority/ })).toHaveText('High');
  await expect.poll(() => bar.locator('.pm-card-cover').evaluate((i) => i.naturalWidth)).toBe(480);
  // what holds a card up, in words
  await expect(card('Assemble module 5').locator('.pm-card-band')).toHaveText('After Busbar drawing');
  await expect(card('Order fuse holders').locator('.pm-card-band.is-blocked')).toHaveText('Waiting on the supplier\'s price, until Friday');
  // finished: no edge, no picture, only the date it was due
  await expect(card('Sort the cells by capacity')).not.toHaveClass(/is-overdue/);
  await expect(card('Sort the cells by capacity')).not.toContainText('late');
  await shots(page, 'wb-01');

  // its buttons are there for the mouse and for the keyboard, and never over a title
  for (const name of await page.locator('.kcard-name').all()) { await page.mouse.move(2, 2); await name.click({ trial: true }); }
  await bar.hover();
  await expect(bar.locator('.pm-card-tools')).toHaveCSS('opacity', '1');
  await expect(bar.locator('.pm-keylink')).toHaveText(item['Busbar drawing'].key);
  await page.mouse.move(2, 2);
  await expect(bar.locator('.pm-card-tools')).toHaveCSS('opacity', '0');
  await bar.locator('.kcard-name').focus();
  await expect(bar.locator('.pm-card-tools')).toHaveCSS('opacity', '1');
  // the parent still narrows the board to what's under it
  await bar.locator('[data-parent-filter]').click();
  await expect(card('Order fuse holders')).toHaveCount(0);
  await expect(bar).toBeVisible();

  // pictures can be left off
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/PACK/board', '.pm-card-cover');
  await page.locator('.view-menu > summary').click();
  await page.locator('[data-board-settings]').click();
  await page.locator('dialog [name="show_pictures"]').uncheck();
  await page.locator('dialog [type="submit"]').click();
  await expect(bar).toBeVisible();
  await expect(page.locator('.pm-card-cover')).toHaveCount(0);

  // someone who may only look: the same cards, nothing to press on them
  await sql(page, `update pm_projects set team_role_id = pmx_level(id, 'viewer') where key = 'PACK'`);
  await lookAs(page, person.mel);
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/PACK/board', '.kcard');
  await expect(card('Assemble module 5').locator('.pm-card-band')).toHaveText('After Busbar drawing');
  await expect(page.locator('[data-card-move], .kcard[draggable]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a Space with nothing in it: one button, for whoever may add; the controls come with the first item', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { person } = await packSpace(page);
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const { error } = await supabase.rpc('pm_save_project', { p_id: null, p: { key: 'TRL', name: 'Charging trailer' } });
    if (error) throw new Error(error.message);
  });
  await sql(page, `update pm_projects set team_role_id = pmx_level(id, 'viewer') where key = 'TRL'`);
  const at = async (tab) => { await page.goto('about:blank'); await open(page, `/projects/#/projects/p/TRL/${tab}`, '.os-empty'); };

  // someone who may only look is told, without a button
  await lookAs(page, person.mel);
  await at('board');
  await expect(page.locator('.os-empty')).toContainText('Nobody has added anything yet.');
  await expect(page.locator('[data-first-item]')).toHaveCount(0);

  await lookAs(page, person.lee);
  await at('list');
  await expect(page.locator('[data-first-item]')).toBeVisible();
  await at('board');
  await expect(page.locator('.os-empty')).toContainText('It moves from To Do to Done');
  await expect(page.locator('.pm-tabs')).toBeVisible();
  await expect(page.locator('.pm-quick, .pm-tbar, .kanban')).toHaveCount(0);
  await shots(page, 'wb-10');
  // whoever sets up boards can do that before there is work
  await page.getByRole('button', { name: 'Set up the board first' }).click();
  await expect(page.locator('.kanban-col').first()).toBeVisible();
  await expect(page.locator('[data-board-settings]')).toHaveCount(1);
  await at('board');
  await page.locator('[data-first-item]').click();
  const form = page.locator('dialog[open]');
  await form.locator('[name="f:title"], [name="title"]').first().fill('Weld the frame');
  await form.locator('[type="submit"]').first().click();
  await expect(page.locator('.kcard')).toContainText('Weld the frame');
  await expect(page.locator('.os-empty')).toHaveCount(0);
  await expect(page.locator('.pm-quick')).toBeVisible();

  // a filter that finds nothing isn't an empty Space
  await page.locator('[data-quick="late"]').click();
  await expect(page.locator('.empty')).toContainText('Nothing is late.');
  await expect(page.locator('.os-empty')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('an item\'s top card: the workflow as a path, one orange move, who, when, steps; only moves that are mine can be pressed', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { item, person } = await packSpace(page);
  const at = async (title) => { await page.goto('about:blank'); await open(page, `/projects/#/projects/item/${item[title].key}`, '[data-feed]'); };
  const top = page.locator('.pm-top');
  const now = top.locator('.os-step.is-now');
  await at('Busbar drawing');
  await expect(now).toContainText('In Progress');
  await expect(top).toContainText('Owner, that\'s you');
  await expect(top).toContainText('2 days late');
  await expect(top).toContainText('2 of 4 steps');
  await expect(top).toContainText('Next: Add the bolt sizes');
  await expect(top.getByRole('button', { name: /High/ })).toBeVisible();
  await expect(top.locator('.pm-top-hold')).toContainText('Assemble module 5 can\'t start until this is done.');
  // one orange button on the page, and it's the next move
  const orange = await page.locator('.btn-primary:visible').evaluateAll((all) => all.filter((n) => getComputedStyle(n).color === 'rgb(255, 255, 255)').map((n) => n.textContent.trim()));
  expect(orange).toHaveLength(1);
  await expect(top.locator('[data-move-to]')).toHaveText(orange[0]);
  await shots(page, 'wb-02');

  // a tick counts up here too, at once
  await page.locator('.pm-checklist [data-check]').nth(2).check();
  await expect(top).toContainText('3 of 4 steps');
  await expect(top).toContainText('Next: Ask Sam to check it');
  // who and when still change right there
  await top.getByRole('button', { name: /2 days late/ }).click();
  await page.locator('.pm-pick').getByRole('button', { name: /No due date/ }).or(page.locator('.pm-pick-opt', { hasText: 'No due date' })).first().click();
  await expect(top).toContainText('No date');
  // the orange button moves it; the path follows
  await top.locator('[data-move-to]').click();
  await expect(now).toContainText('In Review');
  await expect.poll(async () => (await sql(page, 'select s.name from pm_items i join pm_statuses s on s.id = i.status_id where i.id = $1', [item['Busbar drawing'].id]))[0].name).toBe('In Review');
  // S still lists every move, with the workflow under it
  await page.locator('h2').first().click();
  await page.keyboard.press('s');
  await expect(page.locator('.pm-pick')).toContainText(/workflow/i);
  await page.keyboard.press('Escape');

  // one that waits says for what, and its next move isn't the orange one
  await at('Assemble module 6');
  await expect(top.locator('.pm-top-hold')).toContainText('Can\'t start until Assemble module 5 is done.');
  await expect(top.locator('.btn-primary')).toHaveCount(0);
  await expect(top).toContainText('Nobody yet');

  // the panel beside a board: the same top, and its button is the orange one
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/PACK/board', '.kcard');
  await page.locator('.kcard', { hasText: 'Pick a paint' }).locator('a[href*="item/PACK-"]').first().click();
  const panel = page.locator('.peek');
  await expect(panel.locator('.pm-top [data-move-to]')).toHaveClass(/btn-primary/);
  await expect(panel.locator('.pm-top')).toContainText('Nobody yet');
  expect(await panel.evaluate((p) => p.scrollWidth <= p.clientWidth + 1)).toBe(true);
  await shots(page, 'wb-02-panel');

  // someone who may only look sees where it stands and has nothing to press
  await sql(page, `update pm_projects set team_role_id = pmx_level(id, 'viewer') where key = 'PACK'`);
  await lookAs(page, person.sam);
  await at('Weld test strips');
  await expect(now).toContainText('In Review');
  await expect(top.locator('[data-step], [data-move-to], [data-ie]')).toHaveCount(0);
  await shots(page, 'wb-02-look-only');
  expect(problems).toEqual([]);
});

test('an item\'s page: what done means in a frame, the next step, what comes first and what comes after as a picture', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { item, person, space } = await packSpace(page);
  const at = async (title) => { await page.goto('about:blank'); await open(page, `/projects/#/projects/item/${item[title].key}`, '[data-feed]'); };
  await at('Busbar drawing');
  await expect(page.locator('.pm-target h3')).toHaveText('Done means');
  await expect(page.locator('.pm-target')).toContainText('Sam can cut the bars');
  const steps = page.locator('.pm-checklist li'), next = page.locator('.pm-checklist li.is-next');
  await expect(page.locator('[data-top-steps]')).toContainText('2 of 4');
  await expect(next).toHaveCount(1);
  await expect(next).toContainText('Add the bolt sizes');
  await page.locator('[data-card="checklist"]').scrollIntoViewIfNeeded();
  await shots(page, 'wb-06', { full: true });
  await steps.nth(2).locator('[data-check]').press('Space');   // with the keyboard
  await expect(next).toContainText('Ask Sam to check it');
  await expect(page.locator('[data-top-steps]')).toContainText('3 of 4');
  await steps.nth(3).locator('[data-check]').check();
  await expect(next).toHaveCount(0);
  await steps.nth(3).hover();
  await page.getByRole('button', { name: 'Remove "Ask Sam to check it"' }).click();
  await expect(steps).toHaveCount(3);

  // the picture: first, this one, then
  await at('Assemble module 5');
  const deps = page.locator('.pm-deps');
  await expect(page.locator('.pm-related h2')).toHaveText('What it depends on');
  await expect(deps.locator('h4')).toHaveText(['First', 'This item', 'Then']);
  await expect(deps.locator('.pm-dep')).toHaveCount(3);
  await expect(deps.locator('.pm-dep').nth(0)).toContainText('Busbar drawing');
  await expect(deps.locator('.pm-dep').nth(0)).toHaveClass(/is-overdue/);
  await expect(deps.locator('.pm-dep').nth(2)).toContainText('Assemble module 6');
  await expect(page.locator('.pm-related .pm-top-hold')).toContainText('Busbar drawing is 2 days late');
  await expect(page.locator('.pm-target')).toHaveClass(/is-empty/);
  await page.locator('.pm-related').scrollIntoViewIfNeeded();
  await shots(page, 'wb-07', { full: true });
  // adding under it is one button until it's asked for
  await expect(page.locator('[data-under]')).toBeHidden();
  await page.getByRole('button', { name: '+ Item under this' }).click();
  await expect(page.locator('[data-under] input:not([type=hidden])').first()).toBeFocused();
  // many before it: the one that decides, and the rest behind one line
  for (const t of ['Order fuse holders', 'Weld test strips', 'Sort the cells by capacity']) await sql(page, 'insert into pm_deps (from_item, to_item, from_project, to_project) values ($1, $2, $3, $3)', [item[t].id, item['Assemble module 5'].id, space]);
  await at('Assemble module 5');
  await expect(deps.locator('.pm-dep:visible')).toHaveCount(3);
  await deps.locator('summary').click();
  await expect(deps.locator('.pm-dep:visible')).toHaveCount(6);
  await deps.locator('.pm-dep', { hasText: 'Weld test strips' }).hover();
  await deps.locator('.pm-dep', { hasText: 'Weld test strips' }).getByRole('button', { name: 'Remove this dependency' }).click();
  const sure = page.locator('dialog[open] [type="submit"], dialog[open] .btn-danger');
  if (await sure.count()) await sure.first().click();
  await expect.poll(async () => (await sql(page, 'select count(*)::int n from pm_deps where to_item = $1', [item['Assemble module 5'].id]))[0].n).toBe(3);

  // only looking: the same picture, nothing to change in it
  await sql(page, `update pm_projects set team_role_id = pmx_level(id, 'viewer') where key = 'PACK'`);
  await lookAs(page, person.sam);
  await at('Assemble module 5');
  await expect(deps.locator('.pm-dep').first()).toBeVisible();
  await expect(page.locator('[data-unlink], [data-add-dep], [data-open-under]')).toHaveCount(0);
  await at('Busbar drawing');
  await expect(page.locator('[data-check]').first()).toBeDisabled();
  await expect(page.locator('[data-check-del]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Activity: what people said with their faces, changes as one small line, older ones folded', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { item, person } = await packSpace(page);
  const it = item['Busbar drawing'];
  await page.evaluate(async ({ id, mel }) => {
    const { pm } = await import('/orders/js/projects/api.js');
    await pm.comment(id, 'We measured it: 3 mm copper stays under 60 °C at 80 A. Use 3 mm.', []);
    await pm.comment(id, 'Good, I changed the drawing to 3 mm.', []);
    await window.fakeSql(`update pm_comments set author_id = $2 where item_id = $1 and body like 'Good%'`, [id, mel]);
  }, { id: it.id, mel: person.mel });
  await open(page, `/projects/#/projects/item/${it.key}`, '[data-feed]');
  const feed = page.locator('.pm-feed'), row = (t) => feed.locator('li', { hasText: t });
  await row('We measured it').hover();
  await row('We measured it').getByRole('button', { name: 'Pin', exact: true }).click();
  await expect(row('We measured it').locator('.os-line-pinned')).toHaveText('Pinned');
  await expect(row('Good, I changed').locator('.os-avatar')).toHaveText('MM');
  await expect(row('Good, I changed').locator('time')).toHaveAttribute('title', /20\d\d/);
  // the tools of a comment show when it's pointed at, or reached with the keyboard
  await page.mouse.move(2, 2);
  await expect(row('Good, I changed').locator('.os-line-tools')).toHaveCSS('opacity', '0');
  await row('Good, I changed').getByRole('button').first().focus();
  await expect(row('Good, I changed').locator('.os-line-tools')).toHaveCSS('opacity', '1');
  // All: comments and changes on one line down the side; "commented" and "pinned a comment" aren't said again
  await sql(page, `insert into pm_events (project_id, item_id, kind, summary, actor_id, actor_name, created_at)
    select project_id, id, 'updated', 'Changed the title, try ' || n, $2, 'Mel Member', now() - (n || ' days')::interval from pm_items, generate_series(1, 14) n where id = $1`, [it.id, person.mel]);
  await page.reload();
  await page.locator('[data-activity-tab="all"]').click();
  await expect(feed).toContainText('changed the title, try 1');
  await expect(feed.locator('.tl-comment')).toHaveCount(0);
  await expect(feed.locator('.pm-feed-comment')).toHaveCount(2);
  await expect(feed.locator('li:not(.pm-feed-comment, .os-line-more):visible')).toHaveCount(10);
  await expect.poll(() => page.locator('.pm-rich img').first().evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
  await shots(page, 'wb-08', { full: true });
  await feed.getByRole('button', { name: /older change/ }).click();
  await expect(feed).toContainText('try 14');
  await expect(row('try 14')).toBeVisible();
  expect(problems).toEqual([]);
});

test('on a touch screen: what a mouse finds by pointing is there to press, and nothing is wider than the phone', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { item } = await packSpace(page);
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.goto('about:blank');
  await open(page, '/projects/#/projects/p/PACK/board', '.kcard');
  await expect(page.locator('.kcard.is-overdue').locator('[data-card-move]')).toBeVisible();
  await expect(page.locator('.kcard.is-overdue').locator('.pm-card-tools')).toHaveCSS('opacity', '1');
  await fits();
  await page.evaluate((id) => import('/orders/js/projects/api.js').then(({ pm }) => pm.comment(id, 'Bolt sizes go next to each hole.', [])), item['Busbar drawing'].id);
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/item/${item['Busbar drawing'].key}`, '[data-feed] li');
  await expect(page.locator('[data-check-del]').first()).toHaveCSS('opacity', '1');
  await expect(page.locator('.pm-feed-comment .os-line-tools')).toHaveCSS('opacity', '1');
  await fits();
  // one column: the facts come before what happened, for Tab too (recordPage.js)
  expect(await page.evaluate(() => { const [side, last] = ['side', 'activity'].map((k) => document.querySelector(`[data-record-${k}]`)); return !!(side.compareDocumentPosition(last) & 4) && side.getBoundingClientRect().top < last.getBoundingClientRect().top; })).toBe(true);
  await page.locator('.pm-top [data-move-to]').tap();
  await expect(page.locator('.pm-top .os-step.is-now')).toContainText('In Review');
  await page.goto('about:blank');
  await open(page, `/projects/#/projects/item/${item['Assemble module 5'].key}`, '[data-feed]');
  const boxes = await page.locator('.pm-dep').evaluateAll((all) => all.map((n) => n.getBoundingClientRect()).map((r) => [r.left, r.top]));
  expect(new Set(boxes.map(([left]) => Math.round(left))).size, 'under each other').toBe(1);
  await expect(page.locator('.pm-dep-del')).toHaveCSS('opacity', '1');
  await fits();
  expect(problems).toEqual([]);
  await context.close();
});
