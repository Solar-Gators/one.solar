/**
 * The CE Scope Map (162), clicked through on the fake backend: a member looks and can't change anything; a Chief Engineer edits,
 * takes it back, marks a topic as checked, moves a label by hand and with the keyboard, adds and removes a topic; two people at
 * the same part; what a browser kept from the old page; the list on a phone; print. No console errors.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, undoStays, quiet } from './helpers.mjs';

const TEST_PASS = ['sm', 'fake', 'mode', 'only', '4431'].join('-');
const CE = { name: 'Cleo Chief', email: 'sm-ce@ufl.edu', password: TEST_PASS };
const MEM = { name: 'Milo Member', email: 'sm-mem@ufl.edu', password: TEST_PASS };
const D = '00000000-0000-4000-8000-0000000000d3', SUB = '00000000-0000-4000-8000-0000000000a3';
const chip = (page, id) => page.locator(`.sm-chip[data-topic="${id}"]`);
const panel = (page) => page.locator('.sm-peek');
const topic = async (page, id) => (await sql(page, "select body from scope_records where kind = 'topic' and id = $1", [id]))[0].body;
const menu = async (page, item) => { await quiet(page); await page.locator('.page-header .head-more > summary').click(); await page.locator(`.page-header [data-do="${item}"]`).click(); };

test('the CE Scope Map: look, change, take back', async ({ page }) => {
  test.setTimeout(300000);
  const problems = await watch(page);
  await undoStays(page);
  await signUp(page, MEM);
  await signOut(page);
  await signUp(page, CE);
  await sql(page, 'delete from profile_roles where user_id in (select id from profiles where email in ($1, $2))', [CE.email, MEM.email]);
  await sql(page, "insert into profile_roles (user_id, role) select id, case when email = $1 then 'ce' else 'member' end from profiles where email in ($1, $2)", [CE.email, MEM.email]);
  await sql(page, `insert into org_divisions (id, name, sort) values ('${D}', 'SM Powertrain', -5)`);
  await sql(page, `insert into org_subsystems (id, division_id, name, sort) values ('${SUB}', '${D}', 'SM Array', 1)`);
  await sql(page, `insert into person_org (user_id, division_id, main) select id, '${D}', true from profiles where email in ($1, $2)`, [CE.email, MEM.email]);
  await sql(page, `update scope_records set body = body || jsonb_build_object('division', '${D}') where kind = 'division' and id = 'powertrain'`);
  await sql(page, `update scope_records set body = body || jsonb_build_object('subs', jsonb_build_array('${SUB}')) where kind = 'topic' and id = 'solar-array'`);

  // ---- a member looks ----
  await signOut(page);
  await page.fill('#l-email', MEM.email);
  await page.fill('#l-pass', MEM.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  // it isn't offered to them anywhere new: not in the search, and not on Divisions & subsystems, for a role that opens that page
  const pal = page.locator('.os-pal');
  const look = async (words) => { await page.keyboard.press('Control+k'); await pal.locator('input').fill(words); await expect(pal).not.toContainText('Searching…'); };
  await sql(page, "insert into role_permissions (role, permission) values ('member', 'settings.edit') on conflict do nothing");
  await open(page, '/admin/#/admin/org', '.orgl-row');
  await expect(page.locator('[data-scope-map]')).toHaveCount(0);
  await look('steering');
  await expect(pal).toContainText('Nothing matches');
  await page.keyboard.press('Escape');
  await sql(page, "delete from role_permissions where role = 'member' and permission = 'settings.edit'");
  await open(page, '/scope-map/', '.sm-chip');
  await expect(page.locator('.sm-chip')).toHaveCount(53);
  await expect(page.locator('.sm-prelim')).toContainText('Not checked yet. 0 of 53 topics.');
  await expect(page.getByRole('button', { name: 'New topic' })).toHaveCount(0);
  await chip(page, 'solar-array').click();
  await expect(panel(page)).toContainText('Cleo Chief');       // the Chief Engineer, from People
  await expect(panel(page)).toContainText('SM Array');          // the subsystem, from the divisions
  await expect(page).toHaveURL(/\?topic=solar-array$/);
  await expect(panel(page).getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(panel(page).getByRole('button', { name: 'Mark as checked' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(chip(page, 'solar-array')).toBeFocused();
  // the search: / goes there, the arrows and Enter open one
  await page.keyboard.press('/');
  await page.keyboard.type('brakes');
  await expect(page.locator('#sm-hits [role="option"]').first()).toBeVisible();
  const second = await page.locator('#sm-hits [role="option"]').nth(1).getAttribute('data-topic');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`topic=${second}$`));
  await page.keyboard.press('Escape');
  await page.locator('[data-q]').fill('');

  // ---- a Chief Engineer changes ----
  await signOut(page);
  await page.fill('#l-email', CE.email);
  await page.fill('#l-pass', CE.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  // two ways there that only Chief Engineers and Admins have: a line on Divisions & subsystems, and its topics in the search
  await open(page, '/admin/#/admin/org', '.orgl-row');
  await expect(page.locator('[data-scope-map] a')).toHaveAttribute('href', /scope-map\/$/);
  await look('steering');
  await pal.locator('.os-pal-row', { hasText: 'Vehicle Dynamics' }).first().click();
  await expect(page).toHaveURL(/scope-map\/#\/scope\/map\?topic=steering$/);
  await expect(panel(page)).toContainText('Steering');
  await open(page, '/scope-map/#/scope/map?topic=motor', '.sm-peek');   // a link straight to a topic
  const before = await topic(page, 'motor');
  await panel(page).getByRole('button', { name: 'Mark as checked' }).click();
  await expect(panel(page)).toContainText('Checked by Cleo Chief');
  await expect(page.locator('.sm-prelim')).toContainText('1 of 53');
  // the top bar's button shows the topics nobody checked yet, also from another tab of the page; New topic is under its arrow
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#/scope/rules'; });
  await expect(page.locator('.sm-rule').first()).toBeVisible();
  await quiet(page);
  await page.locator('.os-create-btn', { hasText: 'Check topics' }).click();
  await expect(page.locator('.sm-chip:not(.is-dim)')).toHaveCount(52);
  await expect(chip(page, 'motor')).toHaveClass(/is-dim/);
  await page.locator('.os-create-more').click();
  await expect(page.getByRole('menuitem', { name: 'New topic' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator('[data-quick="unchecked"]').click();
  await expect(page.locator('.sm-chip:not(.is-dim)')).toHaveCount(53);
  await chip(page, 'motor').click();
  await panel(page).getByRole('button', { name: 'Take the mark off' }).click();
  await expect(panel(page)).toContainText('no Chief Engineer has checked this yet');
  await panel(page).getByRole('button', { name: 'Edit', exact: true }).click();
  await panel(page).locator('[name="notes"]').fill('Check <b>the bearing</b>');
  await page.keyboard.press('Escape');                          // half typed: it asks first
  await page.locator('dialog[open]').getByRole('button', { name: /stay|keep/i }).click();
  await expect(panel(page).locator('[name="notes"]')).toHaveValue('Check <b>the bearing</b>');
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect(panel(page)).toContainText('Check <b>the bearing</b>');
  await page.locator('.os-toast').getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(async () => (await topic(page, 'motor')).notes ?? null).toBe(before.notes ?? null);

  // a division unticked under "Who helps": its jobs are gone from "Who does what", kept in the record, and back with the tick
  const had = await topic(page, 'motor'), helper = had.helps.find((c) => had[`does.${c}`]?.length), job = had[`does.${helper}`][0];
  const tick = panel(page).locator(`[name="helps"][value="${helper}"]`), typed = panel(page).locator(`textarea[name="does.${helper}"]`);
  await expect(panel(page).locator(`.sm-does[data-ce="${helper}"]`)).toContainText(job);
  await panel(page).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(panel(page).locator('.sm-kept')).toHaveCount(0);
  await typed.fill(`${job}\nTyped just now`);
  await tick.uncheck();
  await expect(tick).toBeFocused();
  await expect(panel(page).locator('.sm-kept')).toContainText('Kept, but not shown on the map');
  await expect(panel(page).locator('.sm-kept')).toContainText('Typed just now');   // and what was typed a moment ago
  await expect(typed).toBeHidden();
  await tick.check();
  await expect(typed).toHaveValue(`${job}\nTyped just now`);
  await tick.uncheck();
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect(panel(page).locator('form')).toHaveCount(0);
  await expect(panel(page).locator(`.sm-does[data-ce="${helper}"]`)).toHaveCount(0);
  await expect(panel(page).locator('.sm-does').first()).toBeVisible();   // the owner's are
  expect((await topic(page, 'motor'))[`does.${helper}`]).toEqual([job, 'Typed just now']);
  await page.locator('[data-q]').fill('Typed just now');   // nor does the search show it
  await expect(page.locator('#sm-hits')).not.toContainText('Typed just now');
  await page.locator('[data-q]').fill('');
  await page.keyboard.press('Escape');   // out of the search, and the panel closed: it stands over the menu
  if (await panel(page).count()) await panel(page).locator('[data-do="close"]').click();
  await page.evaluate(() => { window.print = () => {}; });
  await menu(page, 'print');
  const onPaper = page.locator('.sm-print section', { has: page.locator('h3', { hasText: had.name }) }).first();
  await expect(onPaper).not.toContainText('Typed just now');
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  await chip(page, 'motor').click();
  await panel(page).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(panel(page).locator('.sm-kept')).toContainText(job);
  await tick.check();
  await typed.fill(job);
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect(panel(page).locator(`.sm-does[data-ce="${helper}"]`)).toContainText(job);
  expect((await topic(page, 'motor'))[`does.${helper}`]).toEqual(had[`does.${helper}`]);

  // somebody else saves the same part while it is typed here
  await panel(page).getByRole('button', { name: 'Edit', exact: true }).click();
  await panel(page).locator('[name="about"]').fill('Mine');
  await sql(page, `update scope_records set version = version + 1, body = body || '{"about": "Theirs"}' where kind = 'topic' and id = 'motor'`);
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect(panel(page).locator('.sm-clash')).toContainText('Theirs');
  await expect(panel(page).locator('[name="about"]')).toHaveValue('Mine');
  expect((await topic(page, 'motor')).about).toBe('Theirs');
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect(panel(page).locator('form')).toHaveCount(0);
  expect((await topic(page, 'motor')).about).toBe('Mine');
  await page.keyboard.press('Escape');

  // labels: by hand and with the arrow keys
  const was = await topic(page, 'motor');
  await menu(page, 'move');
  await page.locator('.sm-stage').scrollIntoViewIfNeeded();
  const box = await chip(page, 'motor').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2 + 45, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => { const t = await topic(page, 'motor'); return t.x !== was.x || t.y !== was.y; }).toBe(true);
  await expect(panel(page)).toHaveCount(0);                     // dragging isn't opening
  const bms = await topic(page, 'bms');
  await chip(page, 'bms').focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(async () => { const t = await topic(page, 'bms'); return t.x !== bms.x || t.y !== bms.y; }).toBe(true);
  await page.locator('.sm-note [data-do="move"]').click();

  // a new topic, and away again (also when the label's move is still being saved: Save waits for its turn)
  await page.locator('[data-do="new"]').first().evaluate((b) => b.click());
  await panel(page).locator('[name="name"]').fill('Horn');
  await panel(page).locator('[name="links"]').fill('javascript:alert(1)');
  await panel(page).getByRole('button', { name: 'Add to the map' }).click();
  await expect(panel(page)).toContainText('isn\'t a web address');
  await panel(page).locator('[name="links"]').fill('https://example.com/horn.pdf');
  await panel(page).getByRole('button', { name: 'Add to the map' }).click();
  await expect(page.locator('.sm-chip')).toHaveCount(54);
  await expect(panel(page)).toContainText('Horn');
  await panel(page).getByRole('button', { name: 'Remove from the map' }).click();
  await expect(page.locator('.sm-chip')).toHaveCount(53);

  // Changes: who, what, before and after; Undo there brings it back
  await page.locator('.page-tabs').getByText('Changes').click();
  await expect(page.locator('.sm-log li').first()).toContainText('Horn');
  await expect(page.locator('.sm-log li').first()).toContainText('Cleo Chief');
  await page.locator('.sm-log li').first().getByRole('button', { name: /Undo/ }).click();
  await expect(page.locator('.sm-log li').nth(1)).toContainText('Taken back');
  await page.locator('.page-tabs').getByText('List').click();
  await expect(page.locator('.sm-row', { hasText: 'Horn' })).toHaveCount(1);

  // a rule
  await page.locator('.page-tabs').getByText('Where two meet').click();
  await page.locator('#rule-all').getByRole('button', { name: /Edit/ }).click();
  await panel(page).locator('[name="rule"]').fill('Decide together, in writing.');
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('#rule-all')).toContainText('Decide together, in writing.');
  await page.keyboard.press('Escape');

  // a circle's color: one of the six, by name, with its own value in dark mode; Undo brings the other back
  const color = async () => (await sql(page, "select body ->> 'color' as c from scope_records where kind = 'division' and id = 'vd'"))[0].c;
  await page.locator('.page-tabs').getByText('Map', { exact: true }).click();
  await page.locator('.sm-plate[data-ce="vd"], [data-ce="vd"] .sm-plate').first().click();
  await panel(page).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(panel(page).getByRole('radio')).toHaveCount(6);
  await expect(panel(page).getByRole('radio', { name: 'Orange' })).toBeChecked();
  await panel(page).getByRole('radio', { name: 'Plum' }).check();
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect.poll(color).toBe('#7b3b5e');
  const lobe = page.locator('.sm-lobe[data-ce="vd"], [data-ce="vd"] .sm-lobe').first();
  await expect(lobe).toHaveCSS('fill', 'rgb(123, 59, 94)');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await expect(lobe).toHaveCSS('fill', 'rgb(161, 79, 125)');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.locator('.os-toast').getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(color).toBe('#fa4616');
  await page.keyboard.press('Escape');

  // what this browser kept from the old page
  await page.evaluate(() => localStorage.setItem('sg-respmap-data-v2', JSON.stringify({ schema: 2, savedAt: '2026-11-02T10:00:00Z', items: [{ id: 'chassis', name: 'Kept <i>name</i>' }] })));
  await page.locator('.page-tabs').getByText('Map', { exact: true }).click();
  await page.reload();   // it is seen when the page is drawn: a click on the page one is on already draws nothing
  await page.getByRole('link', { name: 'See what\'s in it' }).click();
  await expect(page.locator('.sm-log li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Open it' }).click();
  await expect(panel(page).locator('[name="name"]')).toHaveValue('Kept <i>name</i>');
  expect((await topic(page, 'chassis')).name).not.toContain('Kept');   // nothing by itself
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').getByRole('button', { name: /leave|discard/i }).click();
  await page.getByRole('button', { name: 'Delete the copy' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Delete the copy' }).click();
  await expect(page.locator('.sm-chip').first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('sg-respmap-data-v2'))).toBeNull();

  // print: the map and every topic in words
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; window.print = () => { window.printedIn = document.documentElement.dataset.theme; window.printed = document.querySelector('.sm-print')?.innerText; }; });
  await menu(page, 'print');
  const printed = await page.evaluate(() => { const t = window.printed; dispatchEvent(new Event('afterprint')); return t; });
  expect(printed).toContain('Decide together, in writing.');
  expect(await page.evaluate(() => [window.printedIn, document.documentElement.dataset.theme])).toEqual(['light', 'dark']);
  await expect(page.locator('.sm-print')).toHaveCount(0);

  // a phone: the list first, nothing sticks out sideways, a topic over the whole width
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto('/scope-map/#/scope');
  await expect(page.locator('.sm-row').first()).toBeVisible();
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(await wide()).toBeLessThanOrEqual(0);
  await page.locator('.sm-row[data-topic="motor"]').click();
  await expect(panel(page)).toBeVisible();
  expect(await wide()).toBeLessThanOrEqual(0);
  await page.goBack();                                          // Back closes it
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('.sm-row').first()).toBeVisible();
  expect(problems).toEqual([]);
});
