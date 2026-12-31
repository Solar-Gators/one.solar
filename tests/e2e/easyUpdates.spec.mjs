// Keeping items up to date in one press (151): the question after checking in, Start / Done / Stuck on Today, an item that starts by
// itself, the stand-up that writes the Space's update, who is waiting for you, and a job for someone with none.
//
//   PW_PORT=5315 npx playwright test easyUpdates        (SHOTS=<folder> also saves pictures)
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, undoStays } from './helpers.mjs';

const pw = ['eu', 'fake', 'e2e', '151'].join('-');
const LEE = { name: 'Lee Example', email: 'eu-lee@ufl.edu', password: pw };
const MEL = { name: 'Mel Example', email: 'eu-mel@ufl.edu', password: pw };
const SAM = { name: 'Sam Example', email: 'eu-sam@ufl.edu', password: pw };
const VIC = { name: 'Vic Example', email: 'eu-vic@ufl.edu', password: pw };

const SHOTS = process.env.SHOTS;
async function shot(page, name, sel = null) {
  if (!SHOTS) return;
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(700);
    if (sel) await page.locator(sel).first().evaluate((n) => scrollTo(0, Math.max(0, n.getBoundingClientRect().top + scrollY - 90)));
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${SHOTS}/${name}-${w}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} at ${w} fits`).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
}
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA');

test('from the check-in to the stand-up, every update is one press', async ({ page }) => {
  test.setTimeout(900_000);
  page.setDefaultTimeout(30_000);
  const problems = await watch(page);
  await undoStays(page);
  const id = {};
  for (const [k, who, roles] of [['mel', MEL, ['member']], ['sam', SAM, ['member']], ['vic', VIC, ['member']], ['lee', LEE, ['member', 'admin']]]) {
    await signUp(page, who, roles);
    [{ id: id[k] }] = await sql(page, `update profiles set accepted_at = now() where email = $1 returning id`, [who.email]);
    if (k !== 'lee') await signOut(page);
  }
  const become = async (who, path, landmark) => {
    await signOut(page);
    await open(page, '/orders/#/login', '#l-email');
    await page.fill('#l-email', who.email);
    await page.fill('#l-pass', who.password);
    await page.locator('#auth-form [type="submit"]').click();
    await expect(page.locator('#auth-form')).toHaveCount(0);
    await open(page, path, landmark);
  };

  // ---- a Space with work in it, and a meeting that has started
  await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  const [sub] = await sql(page, `with d as (insert into org_divisions (name) values ('Example division') returning id) insert into org_subsystems (division_id, name) select id, 'Example Pack' from d returning id, division_id`);
  const space = await page.evaluate(async ([subId, divId, lead]) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const had = (await pm.projects()).find((p) => p.subsystem_id === subId);   // a new subsystem may have its Space already
    return had?.id || (await pm.saveProject(null, { key: 'EXA', name: 'Example Pack', subsystem_id: subId, division_id: divId, lead_id: lead })).id;
  }, [sub.id, sub.division_id, id.lee]);
  const [{ key: spaceKey }] = await sql(page, `select key from pm_projects where id = $1`, [space]);
  for (const k of ['mel', 'sam', 'vic']) await sql(page, `insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $2, $3, true) on conflict do nothing`, [id[k], sub.division_id, sub.id]);
  const items = [
    { title: 'Vent path drawing', owner_id: id.mel, due_date: day(-3) }, { title: 'Busbar drawing', owner_id: id.mel, due_date: day(-1) },
    { title: 'Assemble module 5', owner_id: id.mel, due_date: day(4) }, { title: 'Weld test strips', owner_id: id.mel, due_date: day(5) },
    { title: 'Print the cell holders', owner_id: id.mel }, { title: 'Fan mount', owner_id: id.sam }, { title: 'Duct mock-up', owner_id: id.lee },
    { title: 'Label the pack box' }, { title: 'Spare hub' }, { title: 'Order fuse holders', due_date: day(-2) }];
  const keys = await page.evaluate(async ([s, list]) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const { newId } = await import('/orders/js/projects/core.js');
    const cfg = await pm.config(s);
    const type = cfg.types.find((t) => t.name === 'Task') || cfg.types.find((t) => t.level === 1);
    const out = {};
    for (const i of list) { const r = await pm.createItem(newId(), { project_id: s, type_id: type.id, ...i }); out[i.title] = { id: r.id, key: r.key }; }
    for (const [from, to] of [['Vent path drawing', 'Fan mount'], ['Vent path drawing', 'Duct mock-up'], ['Busbar drawing', 'Assemble module 5']]) await pm.link({ from: out[from].id, to: out[to].id });
    await pm.saveCheck(out['Weld test strips'].id, { kind: 'add', id: newId(), text: 'Cut the strips' });
    return out;
  }, [space, items]);
  const status = async (title) => (await sql(page, `select s.name from pm_items i join pm_statuses s on s.id = i.status_id where i.id = $1`, [keys[title].id]))[0].name;
  await page.evaluate(async ([key]) => { const { pm } = await import('/orders/js/projects/api.js'); await pm.rpc('pm_quick_move', { p_item: key, p_to: 'doing', p: {} }); }, [keys['Busbar drawing'].id]);
  const event = await page.evaluate(async () => {
    const { ev } = await import('/orders/js/events/api.js');
    const at = (m) => new Date(Date.now() + m * 6e4).toISOString();
    const r = await ev.save(null, { title: 'Work session', category_id: (await ev.categories())[0]?.id || null, location: 'The shop', notes: '', starts_at: at(-10), ends_at: at(110), invite: { all: true }, host_id: null, cohosts: [],
      ask_rsvp: false, allow_walkins: true, late_after_min: '', questions: [], notify: false });
    const eid = r?.id || r;
    await ev.setCheckin(eid, true);
    return { id: eid, code: (await ev.code(eid)).code };
  });

  // ---- upd-01: check in, say what you're working on
  await become(MEL, `/events/#/events/checkin/${event.id}?c=${event.code}`, '.ev-here');
  await page.locator('.ev-here').click();
  await expect(page.locator('[data-checked-in]')).toBeVisible();
  const work = page.locator('.ev-work');
  await expect(work.locator('[data-first] > li')).toHaveCount(3);
  await expect(work.locator('[data-work]', { hasText: 'Assemble module 5' })).toContainText('To Do · waiting on Busbar drawing');
  await work.locator('.ev-work-row', { hasText: 'Vent path drawing' }).click();
  await expect(work.locator('.is-on')).toContainText('Moved to In Progress');
  expect(await status('Vent path drawing')).toBe('In Progress');
  await shot(page, 'upd-01');
  await work.getByRole('button', { name: 'Undo' }).click();
  await expect(work.locator('.is-on')).toHaveCount(0);
  expect(await status('Vent path drawing')).toBe('To Do');
  await work.getByRole('button', { name: 'Something else…' }).click();
  await work.locator('#ev-work-q').fill('holders');
  await expect(work.locator('[data-rest] [data-work]')).toHaveCount(1);
  await shot(page, 'upd-01-search');
  await work.getByRole('button', { name: 'Not now' }).click();
  await expect(work).toHaveCount(0);
  await expect(page.locator('[data-checked-in]')).toBeVisible();

  // the question's own file can't load: they are checked in all the same, and see just the tick
  await page.route('**/workingOn.js*', (r) => r.abort());
  await become(LEE, '/projects/#/projects', '.page-header');
  const code = await page.evaluate(async (e) => (await (await import('/orders/js/events/api.js')).ev.code(e)).code, event.id);
  await become(SAM, `/events/#/events/checkin/${event.id}?c=${code}`, '.ev-here');
  await page.locator('.ev-here').click();
  await expect(page.locator('[data-checked-in]')).toContainText('You\'re checked in');
  await page.waitForTimeout(800);
  await expect(page.locator('.ev-work')).toHaveCount(0);
  await expect(page.locator('.alert-error')).toHaveCount(0);
  await page.unroute('**/workingOn.js*');
  expect(problems.splice(0).filter((x) => !/Failed to load resource/.test(x))).toEqual([]);
  await become(MEL, '/projects/#/projects', '.page-header');

  // ---- upd-02: Today
  await open(page, '/', '#inbox .today-do');
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 2000 }).catch(() => {});
  const line = (title) => page.locator('#inbox .today-do').filter({ has: page.locator('.today-title, .os-next-title', { hasText: title }) });
  const more = async (title, what) => { await line(title).locator('summary').click(); await line(title).getByRole('button', { name: what }).click(); };   // under the three dots
  const seen = (title) => line(title).locator('.btn:not(summary)');
  const first = page.locator('#inbox .os-next');
  await expect(first).toContainText('Vent path drawing');   // the late one
  await expect(seen('Vent path drawing')).toHaveText(['Start', 'Stuck']);
  await expect(seen('Busbar drawing')).toHaveText(['Done']);
  await expect(line('Assemble module 5')).toContainText('After Busbar drawing');
  const before = Number(await page.locator('.inbox-n').textContent());
  await line('Vent path drawing').getByRole('button', { name: /^Start/ }).click();
  await expect(line('Vent path drawing').locator('.today-meta')).toHaveText('Started just now');
  await expect(seen('Vent path drawing')).toHaveText(['Done', 'Undo']);
  await shot(page, 'upd-02', '#inbox');
  await line('Vent path drawing').getByRole('button', { name: /^Undo/ }).click();
  await expect(seen('Vent path drawing')).toHaveText(['Start', 'Stuck']);
  expect(await status('Vent path drawing')).toBe('To Do');
  await line('Busbar drawing').getByRole('button', { name: /^Done/ }).click();
  await expect(line('Busbar drawing')).toContainText('Done just now');
  await expect(page.locator('.inbox-n')).toHaveText(String(before - 1));
  expect(await status('Busbar drawing')).toBe('Done');
  await more('Assemble module 5', /^Stuck/);
  await expect(page.locator('dialog')).toContainText('What is it waiting on?');
  await shot(page, 'upd-02-stuck');
  await page.locator('#ask-text').fill('the connectors, until Friday');
  await page.locator('[data-ask-ok]').click();
  await expect(line('Assemble module 5')).toContainText('Waiting on: the connectors, until Friday');
  expect(await sql(page, `select blocked, blocked_reason from pm_items where id = $1`, [keys['Assemble module 5'].id])).toEqual([{ blocked: true, blocked_reason: 'the connectors, until Friday' }]);
  // a move that asks for a comment first still asks
  await sql(page, `update pm_transitions set require_comment = true where project_id = $1 and to_status in (select id from pm_statuses where project_id = $1 and category = 'doing')`, [space]);
  await open(page, '/', '#inbox .today-do');
  await line('Vent path drawing').getByRole('button', { name: /^Start/ }).click();
  await expect(page.locator('dialog')).toContainText('This Space asks for a comment');
  await page.locator('[data-ask-cancel]').click();
  await expect(seen('Vent path drawing')).toHaveText(['Start', 'Stuck']);
  expect(await status('Vent path drawing')).toBe('To Do');

  // ---- upd-03: ticking a step starts it, unless the move asks for something
  const weld = `/projects/#/projects/item/${keys['Weld test strips'].key}`;
  await open(page, weld, '[data-check]');
  await page.locator('[data-check]').check();
  await expect.poll(async () => (await sql(page, `select done from pm_checklist where item_id = $1`, [keys['Weld test strips'].id]))[0].done).toBe(true);
  await page.waitForTimeout(1200);
  expect(await status('Weld test strips')).toBe('To Do');
  await page.locator('[data-check]').uncheck();
  await sql(page, `update pm_transitions set require_comment = false where project_id = $1`, [space]);
  await open(page, weld, '[data-check]');
  await page.locator('[data-check]').check();
  await expect(page.locator('.os-toast')).toContainText('Moved to In Progress, because you ticked a step.');
  await expect(page.locator('.pm-top .os-step.is-now')).toContainText('In Progress');
  await shot(page, 'upd-03');
  await expect(async () => {
    if (!(await page.locator('.os-toast-undo').isVisible())) return expect(await status('Weld test strips')).toBe('To Do');
    await page.locator('.os-toast-undo').click();
  }).toPass();
  await expect(page.locator('.pm-top .os-step.is-now')).toContainText('To Do');
  // a file does the same, on another item
  await open(page, `/projects/#/projects/item/${keys['Print the cell holders'].key}`, '.pm-top');
  await page.reload();   // the page kept the workflow from when its moves asked for a comment (changed behind its back above)
  const options = page.locator('.pm-pick-opt');
  await expect(page.locator('.pm-top .os-step.is-now')).toContainText('To Do');
  await page.locator('.pm-top [data-ie="status"]').click();
  await expect(options.filter({ hasText: 'In Progress' })).toHaveCount(1);   // open while the file starts the item: see below
  await page.locator('[data-file-pick]').setInputFiles({ name: 'holder.txt', mimeType: 'text/plain', buffer: Buffer.from('made up') });
  await expect(page.locator('.os-toast')).toContainText('Moved to In Progress, because you added a file.');
  expect(await status('Print the cell holders')).toBe('In Progress');
  await expect(options.filter({ hasText: 'To Do' })).toHaveCount(1);   // the open list now has the moves from In Progress
  await expect(options.filter({ hasText: 'In Progress' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(options).toHaveCount(0);
  // a status list asked for while a slow move is on its way, on a page drawn before it was in: never the old choices
  await page.evaluate(async () => {
    const { pm } = await import('/orders/js/projects/api.js');
    const real = pm.transition;
    pm.transition = async (...a) => { pm.transition = real; await new Promise((r) => (window.letItMove = r)); return real(...a); };
  });
  await page.locator('.pm-top [data-ie="status"]').click();
  await options.filter({ hasText: 'To Do' }).click();
  await page.waitForFunction(() => window.letItMove);
  const here = await page.evaluate(() => location.hash);
  await page.evaluate(() => (location.hash = '#/projects/all'));
  await expect(page.locator('.pm-top')).toHaveCount(0);
  await page.evaluate((h) => (location.hash = h), here);
  await expect(page.locator('.pm-top .os-step.is-now')).toContainText('In Progress');
  await page.locator('.pm-top [data-ie="status"]').click();
  await page.waitForTimeout(500);
  await expect(options).toHaveCount(0);
  await page.evaluate(() => window.letItMove());
  await expect(options.filter({ hasText: 'In Progress' })).toHaveCount(1);
  await expect(options.filter({ hasText: 'To Do' })).toHaveCount(0);
  await expect(page.locator('.pm-top .os-step.is-now')).toContainText('To Do');
  await options.filter({ hasText: 'In Progress' }).click();   // back to where the rest of this test wants it
  await expect(page.locator('.os-toast')).toContainText('is now "In Progress"');
  expect(await status('Print the cell holders')).toBe('In Progress');

  // ---- upd-05: who is waiting
  await open(page, '/projects/#/projects', '[data-next]');
  const waiters = page.locator('[data-next]', { hasText: 'Vent path drawing' }).locator('.pm-next-who');
  await expect(waiters).toHaveText(/(Sam and Lee|Lee and Sam) are waiting for this$/);
  await expect(waiters).toHaveAttribute('title', /Sam Example: Fan mount/);
  await shot(page, 'upd-05', '.page-header');

  // ---- upd-06: nothing yours yet
  await become(VIC, '/projects/#/projects', '.pm-free');
  await expect(page.locator('.pm-free li')).toHaveCount(2);   // the late one isn't offered
  await expect(page.locator('.pm-free')).not.toContainText('Order fuse holders');
  await expect(page.locator('.pm-free li').first()).toContainText('your subsystem');
  await shot(page, 'upd-06', '.pm-free');
  await page.locator('.pm-free li', { hasText: 'Label the pack box' }).getByRole('button').click();
  await expect(page.locator('[data-next]', { hasText: 'Label the pack box' })).toBeVisible();
  await page.locator('.os-toast-undo').click();
  await expect(page.locator('.pm-free li')).toHaveCount(2);
  expect((await sql(page, `select owner_id from pm_items where id = $1`, [keys['Label the pack box'].id]))[0].owner_id).toBeNull();

  // ---- upd-04: the stand-up writes the update; someone who can't post just finishes it
  const standup = async () => {
    await page.locator('.view-menu > summary').click();
    await page.locator('[data-standup]').click();
    await expect(page.locator('.pm-standup')).toBeVisible();
    await expect(async () => {
      if (await page.locator('[data-su-step="1"]').count()) await page.locator('[data-su-step="1"]').click({ timeout: 1000 });
      expect(await page.locator('.pm-standup').count()).toBe(0);
    }).toPass({ timeout: 60_000 });
  };
  await open(page, `/projects/#/projects/p/${spaceKey}`, '.view-menu');
  const said = expect(page.locator('.os-toast', { hasText: 'Stand-up done.' })).toBeVisible({ timeout: 90_000 });   // it may be gone by the time a slow board is back
  await Promise.all([standup(), said]);
  await expect(page.locator('dialog')).toHaveCount(0);
  await become(LEE, `/projects/#/projects/p/${spaceKey}`, '.view-menu');
  await standup();
  const dialog = page.locator('dialog');
  await expect(dialog).toContainText('Stand-up done. Post this as the update?');
  const text = await dialog.locator('textarea').inputValue();
  expect(text).toContain('Finished: Busbar drawing (Mel).');
  expect(text).toContain('Started: Print the cell holders (Mel).');
  expect(text).toContain('Stuck: Assemble module 5 waits on the connectors, until Friday.');
  expect(text).toMatch(/Late: .*Vent path drawing \(Mel\)/);
  expect(text).toMatch(/Nobody has: .*Label the pack box/);
  await dialog.getByText('At risk').click();
  await shot(page, 'upd-04');
  // Esc asks before the answer is lost; Don't post is an answer itself, so it closes at once
  await page.keyboard.press('Escape');
  await expect(page.locator('.ask-dialog')).toContainText('Close without saving?');
  await page.locator('.ask-dialog').getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Don\'t post' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await sql(page, `select 1 from pm_space_updates where project_id = $1`, [space])).toEqual([]);
  await standup();
  await page.locator('dialog').getByText('On track').click();
  await page.locator('dialog [data-submit]').click();
  await expect(page.locator('.os-toast')).toContainText('Update posted.');
  expect((await sql(page, `select health from pm_space_updates where project_id = $1`, [space]))[0].health).toBe('on_track');

  expect(problems).toEqual([]);
});
