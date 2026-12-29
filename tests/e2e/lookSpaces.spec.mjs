// The more visual Workbench: Spaces by color and icon (wb-09), My work that starts with one thing (wb-03).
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
