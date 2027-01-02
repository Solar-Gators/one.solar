// A Space's Overview in one look (wb-12), the Calendar from this week on (wb-15), New item by its picture (wb-16).
//
//   PW_PORT=5255 npx playwright test lookSpaces2        (SHOTS=<folder> also saves pictures)
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql } from './helpers.mjs';

const pw = ['ls2', 'fake', 'e2e', 'look'].join('-');
const person = (name) => ({ name: `${name} Example`, email: `ls2-${name.toLowerCase()}@ufl.edu`, password: pw });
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
  await sql(page, `update scope_records set body = body || jsonb_build_object('division', $1::text, 'color', '#fa4616') where kind = 'division' and id = 'vd'`, [sub.division_id]);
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

const shot = async (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });

test('wb-12: the Overview says how a Space is going, and its numbers open what they count', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const { id, space, key } = await team(page);
  await items(page, space, [
    { title: 'Example drawing', owner_id: id.mel, due_date: day(-5) }, { title: 'Example weld', owner_id: id.sam, due_date: day(-2) },
    { title: 'Example fuse', owner_id: id.mel, blocked: 'Waiting on: the supplier' }, { title: 'Example label', due_date: day(2) }, { title: 'Example done' },
  ]);
  await sql(page, `update pm_items i set status_id = s.id, category = 'done' from pm_statuses s where i.title = 'Example done' and s.project_id = i.project_id and s.category = 'done'`);
  await open(page, `/projects/#/projects/p/${key}/overview`, '.pm-how');
  const how = page.locator('.pm-how');
  await expect(how).toContainText('20%');
  await expect(how).toContainText('No updates yet');
  await expect(how.locator('summary')).toHaveCount(0);   // no empty row of marks
  const post = async (health, words) => {
    await page.locator('.os-create-more').click();   // not due yet: under New item's arrow
    await page.getByRole('menuitem', { name: 'Post update' }).click();
    const d = page.locator('dialog[open]');
    await d.getByText(health, { exact: true }).click();
    await d.getByRole('textbox', { name: 'What changed, and what do you need?' }).click();
    await page.keyboard.type(words);
    await d.getByRole('button', { name: 'Post' }).click();
    await expect(how.locator('.rt-text').first()).toHaveText(words);
  };
  await post('On track', 'We started');
  await expect(how.locator('summary')).toHaveCount(0);
  await post('Off track', 'Two people are out sick');
  await expect(how.locator('.pm-how-line').first()).toContainText(/Off track.*Lee, today/s);
  await expect(how.locator('summary')).toContainText('Last 2 updates');
  await expect(how.locator('.pm-how-mark')).toHaveCount(2);
  await how.locator('summary').click();   // the marks open to be read
  await expect(how.locator('details li')).toContainText(['We started']);

  const act = (words) => page.locator('.pm-act', { hasText: words });
  await expect(act('late')).toContainText('oldest: Example drawing');
  await expect(act('late').locator('.os-avatar')).toHaveCount(2);
  await expect(act('waiting on something')).toContainText('the supplier');
  await expect(act('free to take')).toContainText('1');
  await shot(page, 'overview');

  // nobody has the one coming up: give it to someone right there
  const coming = page.locator('.pm-coming li', { hasText: 'Example label' });
  await coming.locator('[data-ie="owner"]').click();
  await page.locator('.pm-pick-q').fill('Sam');
  await page.locator('.pm-pick-opt', { hasText: 'Sam Example' }).click();
  await expect(coming.locator('.pm-who')).toHaveText('Sam Example');
  await expect(act('free to take')).toHaveCount(0);   // nothing to say, so it isn't there

  await act('late').click();
  await expect(page).toHaveURL(/\/list\?quick=late$/);
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(2);

  // Sam leads the subsystem now: first under "Run it", each with why they run it
  await sql(page, `insert into profile_roles (user_id, role) values ($1, eval_seed_key('subsystem_lead')) on conflict do nothing`, [id.sam]);
  await sql(page, `update person_org set leads = true where user_id = $1`, [id.sam]);
  // someone who only works here reads the same and can't post
  await signIn(page, MEL, `/projects/#/projects/p/${key}/overview`, '.pm-how');
  await expect(how).toContainText('Two people are out sick');
  await expect(page.locator('[data-post-update]')).toHaveCount(0);
  await expect(page.locator('.pm-here li', { has: page.locator('small') })).toHaveText([/Sam Example\s+Subsystem Lead$/, /Lee Example\s+Space lead$/]);
  await expect(page.locator('.pm-here').getByRole('link', { name: 'Add people' })).toHaveCount(0);
  await expect(page.locator('.pm-here').getByRole('link', { name: 'Sam Example' })).toHaveAttribute('href', new RegExp(`/people/#/people/${id.sam}$`));
  expect(problems).toEqual([]);
});

test('wb-15: the Calendar starts with this week, says whose each item is, and keeps what is late in one line', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const { id, space, key } = await team(page);
  await items(page, space, [
    { title: 'Example old', owner_id: id.mel, due_date: day(-40) }, { title: 'Example older', owner_id: id.sam, due_date: day(-50) },
    { title: 'Example today', owner_id: id.mel, due_date: day(0) }, { title: 'Example free', due_date: day(6), start_date: day(1) },
    { title: 'Example someday' }, { title: 'Example finished', owner_id: id.sam, due_date: day(7) },
  ]);
  await sql(page, `update pm_items i set status_id = s.id, category = 'done' from pm_statuses s where i.title = 'Example finished' and s.project_id = i.project_id and s.category = 'done'`);
  await open(page, `/projects/#/projects/p/${key}/calendar`, '.pm-cal');
  const entry = (title) => page.locator('.pm-cal-item', { hasText: title });
  await expect(page.locator('.pm-cal-week')).toHaveCount(5);
  await expect(page.locator('.pm-cal-week').first().locator('.is-today')).toContainText('Example today');
  await expect(entry('Example today').locator('.os-avatar')).toHaveAttribute('title', 'Mel Example');
  await expect(entry('Example free').getByRole('img', { name: 'No owner' })).toHaveText('?');
  await expect(entry('Example finished').getByRole('img', { name: 'Finished' })).toBeVisible();
  await expect(page.locator('.pm-cal-item')).toHaveCount(3);   // due dates only
  await shot(page, 'calendar');
  await page.locator('.view-menu > summary').click();
  await page.getByLabel('Show scheduled work').check();
  await expect(entry('Starts: Example free')).toHaveCount(1);
  await page.getByLabel('Show scheduled work').uncheck();
  await expect(page.locator('.pm-cal-item')).toHaveCount(3);
  // (the panel stays for the next choice, until it is closed; a redraw just then can open it again)
  await expect(async () => { await page.keyboard.press('Escape'); await expect(page.locator('.view-menu[open]')).toHaveCount(0, { timeout: 500 }); }).toPass();

  // the items without a date are behind a button; one of them gets a date
  const undated = page.locator('.pm-cal-side');
  await expect(undated).toHaveCount(0);
  await page.getByRole('button', { name: 'No date yet 1' }).click();
  await undated.getByRole('button', { name: 'Pick a date' }).click();
  await page.locator('#rd-date').fill(day(3));
  await page.locator('dialog[open] [data-submit]').click();
  await expect(page.locator(`[data-drop="${day(3)}"]`)).toContainText('Example someday');
  await expect(page.getByRole('button', { name: /No date yet/ })).toHaveCount(0);

  // the arrows go to real months, Today comes back
  const title = page.locator('.pm-cal-title'), weeks = await title.textContent();
  const [y, m] = day(0).split('-').map(Number);
  const name = (n) => new Date(Date.UTC(y, m - 1 + n, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  await page.getByRole('button', { name: 'Later' }).click();
  await expect(title).toHaveText(name(1));
  await page.getByRole('button', { name: 'Earlier' }).click();
  await expect(title).toHaveText(name(0));
  await expect(page.locator('.pm-cal-late')).toHaveCount(0);
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(title).toHaveText(weeks);

  // what is late from before: one line that opens exactly those
  await expect(page.locator('.pm-cal-late')).toContainText('2 from before this week are still open');
  await page.locator('.pm-cal-late a').click();
  await expect(page.locator('.pm-table tbody tr')).toHaveCount(2);
  await expect(page.locator('[data-linked]')).toContainText('Due before');
  expect(problems).toEqual([]);
});

test('wb-16: New item: pick the kind by its picture, with your face as the owner and "In a week" as the date', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  const { space, key } = await team(page);
  // Admins' own kinds: they show their name, and what is past the first five is under "More"
  const all = await page.evaluate(async (s) => { const { pm } = await import('/orders/js/projects/api.js'); return (await pm.config(s)).types.filter((t) => !t.archived_at).map((t) => t.name); }, space);
  await open(page, `/projects/#/projects/p/${key}/list`, '.os-create-btn:has-text("New item")');
  const start = async () => { await page.locator('.os-create-btn:has-text("New item")').click(); await page.locator('dialog.pm-create').waitFor(); };
  await start();
  const box = page.locator('dialog.pm-create'), tiles = box.locator('.pm-kind-tile');
  await expect(box.locator('#pm-new-title')).toBeFocused();
  await expect(tiles).toHaveCount(all.length);
  await expect(tiles.locator('visible=true')).toHaveCount(Math.min(5, all.length));
  await expect(tiles.locator('input:checked')).toHaveCount(1);
  if (all.length > 5) {
    await box.getByRole('button', { name: `More (${all.length - 5})` }).click();
    await expect(tiles.locator('visible=true')).toHaveCount(all.length);
  }
  await expect(tiles.filter({ hasText: 'Milestone' })).toContainText('A date that matters');
  await shot(page, 'new-item');
  await box.getByRole('radio', { name: /^Milestone/ }).check();
  await expect(box.locator('.pm-person-one .os-avatar')).toHaveText('LE');
  await expect(box.locator('.pm-person-one')).toContainText('Lee Example');
  await box.getByRole('button', { name: 'Friday' }).click();
  expect(new Date(`${await box.locator('[name="f:due_date"]').inputValue()}T12:00:00Z`).getUTCDay()).toBe(5);
  await box.getByRole('button', { name: 'In a week' }).click();
  await expect(box.locator('[name="f:due_date"]')).toHaveValue(day(7));
  await box.locator('#pm-new-title').fill('Example first drive');
  await box.locator('[data-submit]').click();
  await expect(box).toHaveCount(0);
  const [made] = await sql(page, `select t.name, i.due_date::text due, p.full_name who from pm_items i join pm_types t on t.id = i.type_id join profiles p on p.id = i.owner_id where i.title = 'Example first drive'`);
  expect(made).toEqual({ name: 'Milestone', due: day(7), who: 'Lee Example' });
  expect(problems).toEqual([]);
});
