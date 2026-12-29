// The more visual Workbench: Spaces by color and icon (wb-09), My work that starts with one thing (wb-03), a request to a builder
// and its board (wb-04, wb-05).
//
//   PW_PORT=5264 npx playwright test lookSpaces        (SHOTS=<folder> also saves pictures)
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, undoStays } from './helpers.mjs';

const pw = ['ls', 'fake', 'e2e', 'look'].join('-');
const person = (name) => ({ name: `${name} Example`, email: `ls-${name.toLowerCase()}@ufl.edu`, password: pw });
const [LEE, MEL, SAM] = ['Lee', 'Mel', 'Sam'].map(person);
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const signIn = async (page, who, path, landmark) => {
  await signOut(page);
  await open(page, '/orders/#/login', '#l-email');
  await page.fill('#l-email', who.email);
  await page.fill('#l-pass', who.password);
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  await open(page, path, landmark);
};

/** Mel and Sam (members), Lee (an Admin, signed in), a division with a color, and its subsystem's Space, which Lee leads. */
async function team(page) {
  const id = {};
  for (const [k, who, roles] of [['mel', MEL, ['member']], ['sam', SAM, ['member']], ['lee', LEE, ['member', 'admin']]]) {
    await signUp(page, who, roles);
    [{ id: id[k] }] = await sql(page, `update profiles set accepted_at = now() where email = $1 returning id`, [who.email]);
    if (k !== 'lee') await signOut(page);
  }
  const [sub] = await sql(page, `with d as (insert into org_divisions (name) values ('Example division') returning id) insert into org_subsystems (division_id, name) select id, 'Example Battery' from d returning id, division_id`);
  await sql(page, `update scope_records set body = body || jsonb_build_object('division', $1::text, 'color', '#5531f0') where kind = 'division' and id = 'vd'`, [sub.division_id]);
  await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  const space = await page.evaluate(async ([s, d, lead]) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const had = (await pm.projects()).find((p) => p.subsystem_id === s);
    return had?.id || (await pm.saveProject(null, { key: 'EXA', name: 'Example Battery', subsystem_id: s, division_id: d, lead_id: lead })).id;
  }, [sub.id, sub.division_id, id.lee]);
  await sql(page, `update pm_projects set lead_id = $2 where id = $1`, [space, id.lee]);
  for (const k of ['mel', 'sam']) await sql(page, `insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true) on conflict do nothing`, [id[k], sub.division_id, sub.id]);
  const [{ key }] = await sql(page, `select key from pm_projects where id = $1`, [space]);
  return { id, sub, space, key };
}
/** Items by title: { title: { id, key } }; links: [comes first, waits for it]. */
const items = (page, space, list, links = []) => page.evaluate(async ([s, all, deps]) => {
  const { pm } = await import('/orders/js/projects/api.js');
  const { newId } = await import('/orders/js/projects/core.js');
  const cfg = await pm.config(s);
  const type = cfg.types.find((t) => t.name === 'Task') || cfg.types.find((t) => t.level === 1);
  const out = {};
  for (const { steps = [], blocked, ...i } of all) {
    const r = await pm.createItem(newId(), { project_id: s, type_id: type.id, ...i });
    out[i.title] = { id: r.id, key: r.key };
    for (const text of steps) await pm.saveCheck(r.id, { kind: 'add', id: newId(), text });
    if (blocked) await pm.updateItem(r.id, null, { blocked: true, blocked_reason: blocked });
  }
  for (const [from, to] of deps) await pm.link({ from: out[from].id, to: out[to].id });
  return out;
}, [space, list, links]);

test('wb-09: a Space is found by its color and icon, and says what is late, blocked and free to take', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  const { id, sub, space, key } = await team(page);
  await items(page, space, [{ title: 'Vent path drawing', owner_id: id.mel, due_date: day(-3) }, { title: 'Order cells', owner_id: id.sam, blocked: 'the price' }, { title: 'Label the box' }]);
  await page.reload();
  const card = page.locator(`[data-project="${key}"]`);
  await expect(card.locator('.pm-project-chips > *')).toHaveText(['1 late', '1 blocked', '1 free to take']);
  await expect(card).toContainText('3 open');
  await expect(card.getByRole('img', { name: LEE.name })).toBeVisible();
  // the color is the one from the CE Scope Map: the heading's dot, the card's edge and the icon
  const ink = (loc, of) => loc.evaluate((n, k) => getComputedStyle(n)[k], of);
  const violet = 'rgb(85, 49, 240)';
  await expect.poll(() => ink(card, 'borderTopColor')).toBe(violet);
  expect(await ink(page.locator('.pm-program h2', { hasText: 'Example division' }).locator('.os-division-dot'), 'backgroundColor')).toBe(violet);
  await expect(card.locator('.os-tile')).toHaveAttribute('data-division', sub.division_id);
  // nothing is late or free any more: no "0 late"
  await sql(page, `update pm_items set owner_id = $1, due_date = null, blocked = false, blocked_reason = ''`, [id.mel]);
  await page.reload();
  await expect(card).toContainText('3 open');
  await expect(card.locator('.pm-project-chips')).toHaveCount(0);
  // a private Space isn't there for somebody who isn't in it
  await sql(page, `update pm_projects set visibility = 'private' where id = $1`, [space]);
  await page.reload();
  await expect(card).toContainText('Private');
  await sql(page, `delete from person_org where user_id = $1`, [id.sam]);
  await sql(page, `insert into pm_projects (key, name) values ('OPN', 'Open to all')`).catch(() => {});
  await signIn(page, SAM, '/projects/#/projects/all', '#proj-q');
  await expect(card).toHaveCount(0);
  expect(problems).toEqual([]);
});

/** Every orange button on the screen, by its words. */
const orange = (page) => page.evaluate(() => {
  return [...document.querySelectorAll('.btn-primary, .os-create-btn')].filter((n) => n.offsetParent && !n.closest('dialog')).filter((n) => {
    const [r, g, b] = getComputedStyle(n).backgroundColor.match(/\d+/g).map(Number);
    return r > 180 && g < 120 && b < 60;
  }).map((n) => n.textContent.trim());
});

test('wb-03: My work starts with the one thing to do next, with its first step and one press', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(30_000);
  await undoStays(page);
  const problems = await watch(page);
  const { id, space } = await team(page);
  const made = await items(page, space, [
    { title: 'Oldest job', owner_id: id.mel, due_date: day(-6) }, { title: 'Vent path drawing', owner_id: id.mel, due_date: day(-3), priority: 'high', steps: ['Measure the box', 'Draw the holes'] },
    { title: 'Busbar drawing', owner_id: id.mel, due_date: day(1) }, { title: 'Order fuses', owner_id: id.mel, due_date: day(-9), blocked: 'the price, until Friday' },
    { title: 'Assemble module', owner_id: id.mel }, { title: 'Fan mount', owner_id: id.sam }],
  [['Vent path drawing', 'Fan mount'], ['Busbar drawing', 'Assemble module']]);
  await signIn(page, MEL, '/projects/#/projects', '[data-next]');

  // late and holding someone up comes before what is later still; what can't go on is never first
  const card = page.locator('[data-next]');
  await expect(card.getByRole('heading')).toHaveText('Vent path drawing');
  for (const words of ['Next up for you', '3 days late', 'High', 'Sam is waiting for this', 'First step: Measure the box']) await expect(card).toContainText(words);
  await expect(page.locator('.page-header .subtitle')).toHaveText('5 open, 3 of them late');
  const part = (name) => page.locator('.pm-lines-part', { has: page.getByRole('heading', { name }) });
  await expect(part('Keep going').locator('.pm-line-title:visible')).toHaveText(['Oldest job', 'Busbar drawing']);
  await expect(part('Can\'t start yet').locator('.pm-line-title:visible')).toHaveText(['Order fuses', 'Assemble module']);
  await expect(part('Can\'t start yet')).toContainText('Blocked: the price, until Friday');
  await expect(part('Can\'t start yet')).toContainText('After Busbar drawing');
  expect(await orange(page)).toEqual(['Start']);

  // one press: started, and back again
  const at = async (title) => (await sql(page, `select s.category from pm_items i join pm_statuses s on s.id = i.status_id where i.id = $1`, [made[title].id]))[0].category;
  await card.getByRole('button', { name: 'Start' }).click();
  await expect(card.getByRole('button', { name: 'Done' })).toBeVisible();
  expect(await at('Vent path drawing')).toBe('doing');
  await page.locator('.os-toast', { hasText: 'is started' }).locator('.os-toast-undo').click();
  await expect(card.getByRole('button', { name: 'Start' })).toBeVisible();
  expect(await at('Vent path drawing')).toBe('todo');

  // stuck: it says why, and the next thing takes its place
  await card.getByRole('button', { name: 'Stuck' }).click();
  await page.locator('dialog[open]').locator('input, textarea').first().fill('the box');
  await page.locator('dialog[open] .btn-primary').click();
  await expect(card.getByRole('heading')).toHaveText('Oldest job');
  await expect(part('Can\'t start yet')).toContainText('the box');

  // picking several: the item on the card is among the others
  await page.locator('[data-picking]').click();
  await expect(card).toBeHidden();
  await expect(part('Keep going').locator('.pm-line-title:visible')).toHaveText(['Oldest job', 'Busbar drawing']);
  await page.locator('[data-picking]').click();

  // on a phone the list of Spaces is under the work, and nothing sticks out
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(card).toBeVisible();
  const top = (sel) => page.locator(sel).first().evaluate((n) => n.getBoundingClientRect().top);
  expect(await top('.pm-car')).toBeGreaterThan(await top('.pm-lines'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });

  // somebody whose only item waits for another has no such card, only what it waits for
  await sql(page, `update pm_items set blocked = false, blocked_reason = ''`);
  await signIn(page, SAM, '/projects/#/projects', '.pm-lines');
  await expect(card).toHaveCount(0);
  await expect(page.locator('.pm-lines')).toContainText('After Vent path drawing');
  expect(problems).toEqual([]);
});

test('wb-04, wb-05: a request says where it is and what to press, only to the person it waits for; its board has no quick add', async ({ page }) => {
  test.setTimeout(600_000);
  const problems = await watch(page);
  const { id } = await team(page);
  const made = await page.evaluate(async ({ mel, sam }) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const t = (await pm.templates()).find((x) => x.name === 'Build (3D prints)');
    const s = await pm.saveProject(null, { key: 'MAKE', name: 'Build', template_id: t.id });
    const cfg = await pm.config(s.id);
    await pm.rpc('pm_set_builder', { p_type: cfg.types[0].id, p_user: sam, p_on: true });
    return { space: s.id, type: cfg.types[0].id, mel };
  }, id);
  const [{ id: jet }] = [await page.evaluate(async ([s, from]) => (await import('/orders/js/projects/api.js')).pm.rpc('pm_add_process', { p_project: s, p: { name: 'Water jet', copy_from: from } }), [made.space, made.type])];
  await sql(page, `insert into pm_builders (type_id, user_id, project_id) values ($1, $2, $3)`, [jet, id.sam, made.space]);
  const questions = await sql(page, `select key from pm_fields where project_id = $1 and type_ids @> array[$2::uuid]`, [made.space, jet]);
  const answers = Object.fromEntries([['how_many', 3], ['material', 'Not sure']].map(([k, v]) => [questions.find((f) => f.key.startsWith(k)).key, v]));

  // Mel asks for a part from the second process, whose questions have keys of their own
  await signIn(page, MEL, '/projects/#/projects/p/MAKE/board', '.os-create-btn');
  const asked = await page.evaluate(async ([s, type, custom, due]) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const { newId } = await import('/orders/js/projects/core.js');
    return pm.createItem(newId(), { project_id: s, type_id: type, title: 'Example plate', description: 'For the seat', due_date: due, custom });
  }, [made.space, jet, answers, day(1)]);
  const at = `/projects/#/projects/item/${asked.key}`;
  const card = page.locator('[data-request]'), buttons = card.locator('[data-make-move]'), orange = card.locator('.btn-primary');
  await open(page, at, '[data-request]');
  await expect(card).toContainText('Waiting for a builder');
  await expect(card).toContainText('3 pieces');
  await expect(card).toContainText('Needed tomorrow');
  await expect(card.locator('.pm-make-people')).toContainText(MEL.name);
  await expect(buttons).toHaveText(['Withdraw']);
  await expect(orange).toHaveCount(0);
  await expect(page.getByText('Done means')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ Checklist' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show everything' }).click();
  await expect(page.getByRole('button', { name: 'Show less' })).toBeVisible();
  await expect(page.locator('.pm-item-side')).toContainText('Requester');
  await expect(page.locator('[data-answer^="model"]')).toBeVisible();   // the upload box is there, not in the way
  await open(page, '/projects/#/projects/p/MAKE/board', '.pm-card');
  await expect(page.locator('.kanban-add')).toHaveCount(0);
  await expect(page.locator('.pm-card-take')).toHaveCount(0);   // Mel doesn't build

  // Sam builds it
  await signIn(page, SAM, at, '[data-request]');
  await expect(card).toContainText('Nobody is making this yet');
  await expect(orange).toHaveText('Review');
  await orange.click();
  await expect(card.locator('.os-step.is-now')).toContainText('Reviewing');
  await expect(orange).toBeFocused();   // the keyboard stays on the next step
  await orange.click();
  await expect(card).toContainText('You\'re making this');
  await expect(orange).toHaveText('Ready to pickup');
  await orange.click();
  await page.locator('dialog .field', { hasText: 'Good pieces' }).locator('input').fill('3');
  await page.locator('dialog .rt-area').click();
  await page.keyboard.type('Shelf B');
  await page.locator('dialog .btn-primary[type=submit]').click();
  await expect(card).toContainText('Ready for Mel to pick up');
  await expect(card).toContainText('Shelf B. 3 good pieces.');
  await expect(orange).toHaveCount(0);   // it isn't Sam's turn, though Sam may still say it was picked up

  // Lee manages the Space: the same words, and no orange button
  await signIn(page, LEE, at, '[data-request]');
  await expect(card).toContainText('Ready for Mel to pick up');
  await expect(orange).toHaveCount(0);

  // Mel: it's ready
  await signIn(page, MEL, at, '[data-request]');
  await expect(card.locator('[data-next]')).toContainText('Ready for you to pick up');
  await expect(card.locator('[data-next]')).toContainText('Shelf B. 3 good pieces.');
  await expect(orange).toHaveText('Got it');
  await expect(card.getByRole('button', { name: 'Doesn\'t fit' })).toBeVisible();
  await orange.click();
  await expect(card.locator('.os-step.is-now')).toContainText('Done');
  await expect(buttons).toHaveCount(0);

  // somebody else on the team can look, and press nothing
  await sql(page, `update pm_items set reporter_id = $2, created_by = $2, owner_id = null, status_id = (select id from pm_statuses where project_id = pm_items.project_id and name = 'Requested'), category = 'todo' where key = $1`, [asked.key, id.lee]);
  await open(page, '/projects/#/projects/all', '#app h1');
  await open(page, at, '[data-request]');
  await expect(card).toContainText('Waiting for a builder');
  await expect(buttons).toHaveCount(0);
  expect(problems).toEqual([]);
});
