/**
 * Workflow tests (T-1b): the everyday paths, clicked through like a person would, on the fake backend.
 *   - Orders: submit a request → a CE approves it → the Treasurer marks it ordered → it's on Finances.
 *   - Finances: add a purchase by hand; it's still there after a reload.
 *   - Sponsors: add a sponsor, comment on its card.
 *   - Solar Evals: start an evaluation; it's saved as a draft.
 *   - Workbench: draw a Space's workflow with the mouse, the keyboard and on a phone.
 *
 * One account holds CE + Treasurer + Admin, so a single browser can do every step. The account exists only
 * in this browser's fake database.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

const LEAD = { name: 'Flow Lead', email: 'flow-lead@ufl.edu', password: 'fake-only-flow-pass-1' };

test.describe('workflows', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page;
  let problems;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = await watch(page);
    await undoStays(page);
    await signUp(page, LEAD, ['admin', 'ce', 'treasurer']);
  });
  test.afterAll(async () => page?.close());
  test.afterEach(() => {
    const found = problems.splice(0);
    expect(found).toEqual([]);
  });

  test('Orders: submit, approve, mark ordered; it shows on Finances (self-approved)', async () => {
    await open(page, '/orders/#/new', '#f-title');
    await page.fill('#f-title', 'Flow test cells');
    await page.selectOption('#f-subsystem', { index: 1 });
    await page.fill('#f-needed_by', '2030-01-15');
    await page.fill('#f-justification', 'Spare cells for the pack.');
    await page.fill('#f-vendor', 'Acme Batteries');
    const item = page.locator('tr[data-index="0"]');
    await item.locator('[data-ifield="item_name"]').fill('18650 cell');
    await item.locator('[data-ifield="product_link"]').fill('https://example.com/cell');
    await item.locator('[data-ifield="quantity"]').fill('4');
    await item.locator('[data-ifield="unit_price"]').fill('5');
    await page.getByRole('button', { name: 'Submit Request' }).click();

    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'submitted for approval' }).first()).toBeVisible();
    const number = (page.url().match(/#\/requests\/([^/?]+)/) || [])[1];
    expect(number).toBeTruthy();
    await expect(page.locator('#app')).toContainText('$20.00');

    // A double submit (the same form sent twice) made one request, not two (045).
    expect((await sql(page, `select count(*)::int n from requests where title = 'Flow test cells'`))[0].n).toBe(1);

    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'approved' }).first()).toBeVisible();
    await expect(page.locator('.os-record-meta .self-approved')).toBeVisible(); // the maker approved it (B11)

    await page.fill('#o-number', 'T-4242');
    await page.getByRole('button', { name: 'Mark as Ordered' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'marked as ordered' }).first()).toBeVisible();
    await expect(page.locator('#app')).toContainText('T-4242');

    await open(page, '/finances/', '.fin-tabs');
    await page.locator('[data-tab="purchases"]').click();
    const line = page.locator('tr', { hasText: 'Flow test cells' });
    await expect(line).toContainText('$20.00');
    await line.locator('[data-open]').click();
    await expect(page.locator('#ledger-panel .self-approved')).toBeVisible();

    await open(page, '/orders/#/requests', '#app table');
    await expect(page.locator('#app tr', { hasText: 'Flow test cells' })).toContainText('Ordered');
  });

  test('purchasing steps show in Orders next to "Approved"; Finances → Edit steps sets who sees them (049)', async () => {
    await open(page, '/orders/#/new', '#f-title');
    await page.fill('#f-title', 'Flow step test');
    await page.selectOption('#f-subsystem', { index: 1 });
    await page.fill('#f-needed_by', '2030-01-15');
    await page.fill('#f-justification', 'Checking the step chip.');
    await page.fill('#f-vendor', 'Acme');
    const item = page.locator('tr[data-index="0"]');
    await item.locator('[data-ifield="item_name"]').fill('Bolt');
    await item.locator('[data-ifield="product_link"]').fill('https://example.com/bolt');
    await item.locator('[data-ifield="quantity"]').fill('1');
    await item.locator('[data-ifield="unit_price"]').fill('3');
    await page.getByRole('button', { name: 'Submit Request' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'submitted for approval' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'approved' }).first()).toBeVisible();
    await page.selectOption('#r-step', 'sent');
    await expect(page.locator('#r-step-status')).not.toHaveText('');

    await open(page, '/orders/#/requests', '#app table');
    await expect(page.locator('#app tr', { hasText: 'Flow step test' }).locator('.step-chip:visible')).toHaveText('Request sent');

    await open(page, '/finances/', '.fin-tabs');
    await page.locator('.page-header .head-more > summary').click();
    await page.locator('#edit-steps').click();
    await page.selectOption('#steps-shown-to', 'requester');
    await page.getByRole('button', { name: 'Save steps' }).click();
    await expect(page.locator('.alert-success, .os-toast').filter({ hasText: 'Purchasing steps saved' }).first()).toBeVisible();
    const saved = await sql(page, `select value ->> 'showStepsInOrders' v from app_settings where key = 'ledger'`);
    expect(saved[0].v).toBe('requester');
  });

  test('Finances: a purchase added by hand is saved', async () => {
    await open(page, '/finances/', '.fin-tabs');
    await page.locator('.os-create-btn').click();
    await page.fill('#ap-what', 'Zip ties (hardware store)');
    await page.fill('#ap-cost', '12.5');
    await page.locator('dialog[open] [type="submit"]').click();
    await expect.poll(() => sql(page, `select amount::float a from finance_purchases where description = 'Zip ties (hardware store)'`))
      .toEqual([{ a: 12.5 }]);

    await page.reload();
    await expect(page.locator('#ledger-body tr', { hasText: 'Zip ties (hardware store)' })).toHaveCount(1);
  });

  test('Sponsors: add a sponsor and comment on its card', async () => {
    await open(page, '/sponsors/', '.os-create.is-split');
    await page.locator('.os-create-btn', { hasText: 'New sponsor' }).click();
    const ask = page.locator('dialog[open]');
    await ask.locator('#ask-text').fill('Flow Test Energy');
    await ask.getByRole('button', { name: 'Add sponsor' }).click();
    await expect(page).toHaveURL(/#\/sponsors\/[0-9a-f-]{36}/);
    await expect(page.locator('#app h1, #app h2').first()).toContainText('Flow Test Energy');

    await page.fill('#comment', 'Emailed their outreach team.');
    await page.locator('#comment-form').getByRole('button', { name: 'Add note' }).click();
    await expect(page.locator('.sponsor-timeline')).toContainText('Emailed their outreach team.');   // saved, not just in the box

    await open(page, '/sponsors/', '.os-create.is-split');
    await expect(page.locator('#app')).toContainText('Flow Test Energy');
  });

  test('deleted by mistake: a sponsor card and a purchase come back from Recently deleted (047)', async () => {
    const [{ id }] = await sql(page, `select id from sponsor_cards where name = 'Flow Test Energy'`);
    await open(page, `/sponsors/#/sponsors/${id}`, '#log-contact');
    await page.locator('.head-more summary').click();
    await page.locator('#delete-card').click();   // no "are you sure?": deleted at once, with Undo on the toast
    await expect(page.locator('.os-toast')).toContainText('Deleted Flow Test Energy');
    await expect(page).toHaveURL(/#\/sponsors$|\/sponsors\/$/);
    await expect(page.locator('#sp-body')).not.toContainText('Flow Test Energy');
    const box = page.locator('#sp-deleted .recently-deleted');
    await box.locator('summary').click();
    await box.locator('tr', { hasText: 'Flow Test Energy' }).getByRole('button', { name: 'Restore' }).click();
    await expect(page).toHaveURL(/#\/sponsors\/[0-9a-f-]{36}/);
    await expect(page.locator('#app')).toContainText('Emailed their outreach team.'); // its history came back too
    await expect(page.locator('#app')).toContainText(/Restored \(deleted by Flow Lead/);

    await open(page, '/finances/', '.fin-tabs');
    await page.locator('[data-tab="purchases"]').click();
    const line = page.locator('#ledger-body tr', { hasText: 'Zip ties (hardware store)' });
    await line.locator('[data-open]').click();
    await page.locator('#ledger-panel [data-delete]').click();
    await expect(page.locator('#ledger-body tr', { hasText: 'Zip ties (hardware store)' })).toHaveCount(0);
    // Undo on the toast puts it straight back
    await page.locator('.os-toast-undo').click();
    await expect(page.locator('#ledger-body tr', { hasText: 'Zip ties (hardware store)' })).toHaveCount(1);
    // delete it again: Recently deleted still has it after the toast is gone
    await line.locator('[data-open]').click();
    await page.locator('#ledger-panel [data-delete]').click();
    await expect(page.locator('#ledger-body tr', { hasText: 'Zip ties (hardware store)' })).toHaveCount(0);
    const fin = page.locator('#fin-deleted .recently-deleted');
    await fin.locator('summary').click();
    await fin.locator('tr', { hasText: 'Zip ties' }).getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('#ledger-body tr', { hasText: 'Zip ties (hardware store)' })).toHaveCount(1);
  });

  test('Solar Evals: starting an evaluation saves it as a draft', async () => {
    await open(page, '/evals/?fake', '#tabs');
    await page.locator('.os-create-btn', { hasText: 'New evaluation' }).click();
    const dlg = page.locator('#dNew');
    await expect(dlg).toBeVisible();
    if (await dlg.locator('#nSubject').isVisible()) await dlg.locator('#nSubject').selectOption({ index: 0 });
    if (await dlg.locator('#nName').isVisible()) await dlg.locator('#nName').fill('Flow Member');
    await dlg.locator('#nSem').fill('Fall 2026');
    await dlg.getByRole('button', { name: 'Start' }).click();
    await expect(page).toHaveURL(/#\/evals\/[0-9a-f-]{36}/);

    const rows = await sql(page, `select status from evals where member_name = 'Flow Member' or semester = 'Fall 2026'`);
    expect(rows.map((r) => r.status)).toEqual(['draft']);
  });

  test('Workbench: draw an arrow, move its end, delete it, take it back, save and open it again', async () => {
    await sql(page, `insert into org_divisions (name) values ('Drawn')`);
    await sql(page, `insert into org_subsystems (division_id, name) select id, 'Arrows' from org_divisions where name = 'Drawn'`);   // it gets a Space
    const [{ id, key }] = await sql(page, `select p.id, p.key from pm_projects p join org_subsystems o on o.id = p.subsystem_id where o.name = 'Arrows'`);
    await open(page, `/projects/#/projects/p/${key}/settings/workflows/new`, '[data-start]');
    await page.locator('[data-start=checked]').click();
    const pane = page.locator('[data-wf-panel]'), arrows = page.locator('.pm-wf-arrow'), toast = page.locator('.os-toast');
    const step = (name) => page.locator('.pm-wf-node').filter({ has: page.locator('.pm-wf-step > title', { hasText: new RegExp(`^${name}$`) }) });
    const names = page.locator('.pm-wf-name');
    const between = (from, to) => page.locator(`.pm-wf-arrow[aria-label^="Arrow from ${from} to ${to}:"]`);
    /** Press on one thing, let go on another (`at`: where on it, 0 to 1). */
    const drag = async (what, onto, at = [0.5, 0.5]) => {
      await onto.scrollIntoViewIfNeeded();
      const [a, z] = [await what.boundingBox(), await onto.boundingBox()];
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(z.x + z.width / 2, z.y - 30, { steps: 5 });
      await page.mouse.move(z.x + z.width * at[0], z.y + z.height * at[1], { steps: 5 });
      await page.mouse.up();
    };
    const box = (name) => step(name).locator('.pm-wf-box');
    await expect(page.locator('[data-mode=steps]')).toHaveAttribute('aria-checked', 'true');
    await expect(arrows).toHaveCount(6);

    // from the orange dot, let go near the edge of the other step: an arrow, picked, and it says the way of moving changed
    await step('To Do').click();
    await drag(step('To Do').locator('[data-pull]'), box('In Review'), [0.1, 0.9]);
    await expect(arrows).toHaveCount(7);
    await expect(toast).toContainText('Items now move only by the arrows drawn here');
    await expect(page.locator('[data-mode=custom]')).toHaveAttribute('aria-checked', 'true');
    await expect(between('To Do', 'In Review')).toHaveClass(/is-sel/);
    await expect(pane.locator('h2')).toHaveText('To Do → In Review');
    // once more is the same arrow
    await step('To Do').click();
    await drag(step('To Do').locator('[data-pull]'), box('In Review'));
    await expect(toast).toContainText('already there');
    await expect(arrows).toHaveCount(7);

    // its end on another step; its start too
    await drag(page.locator('[data-end=to]'), box('Done'));
    await expect(between('To Do', 'Done')).toHaveClass(/is-sel/);
    await expect(pane.locator('[data-f=name]')).toHaveValue('Move to Done');
    await drag(page.locator('[data-end=from]'), box('In Progress'));
    await expect(between('In Progress', 'Done')).toHaveCount(1);
    await expect(arrows).toHaveCount(7);

    // click an arrow (on its line), Delete, Undo from the notice, Backspace, Ctrl+Z
    const line = between('In Progress', 'Done');
    const onLine = await line.locator('.pm-wf-line').evaluate((p) => { const q = p.getPointAtLength(p.getTotalLength() / 2).matrixTransform(p.getScreenCTM()); return [q.x, q.y]; });
    await step('To Do').click();
    await page.mouse.click(...onLine);
    await expect(line).toHaveClass(/is-sel/);
    await page.keyboard.press('Delete');
    await expect(line).toHaveCount(0);
    await expect(toast).toContainText('Removed the arrow In Progress → Done');
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveClass(/is-sel/);
    await line.focus();
    await page.keyboard.press('Backspace');
    await expect(line).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect(line).toHaveCount(1);
    // Delete in a text box only deletes text
    await pane.locator('[data-f=name]').fill('Skip the check');
    await pane.locator('[data-f=name]').press('Backspace');
    await expect(arrows).toHaveCount(7);
    await expect(pane.locator('[data-f=name]')).toHaveValue('Skip the chec');
    await pane.locator('[data-f=name]').fill('Skip the check');
    await pane.locator('[data-f=need]').selectOption('comment');
    await pane.locator('[data-add-action]').click();
    await pane.locator('[data-k=message]').fill('{key} is done');

    // a step dragged to another place, and one removed with the key: the line closes, the approval stays
    await drag(box('In Review'), box('In Progress'), [0.1, 0.5]);
    await expect(names).toHaveText(['To Do', 'In Review', 'In Progress', 'Done']);
    await page.keyboard.press('Control+z');
    await expect(names).toHaveText(['To Do', 'In Progress', 'In Review', 'Done']);
    await page.locator('[data-add=doing]').click();
    await page.keyboard.type('Test fit');
    await expect(between('Test fit', 'Done')).toHaveAttribute('aria-label', /Approve, needs approval/);
    await step('Test fit').locator('.pm-wf-step').focus();
    await page.keyboard.press('Delete');
    await expect(names).toHaveText(['To Do', 'In Progress', 'In Review', 'Done']);
    await expect(between('In Review', 'Done')).toHaveAttribute('aria-label', /Approve, needs approval/);

    // Try it: nothing is saved, and the approval is asked for
    await page.locator('[data-wf-try]').click();
    await pane.getByRole('button', { name: 'Move to In Progress' }).click();
    await pane.getByRole('button', { name: 'Skip the check' }).click();
    await expect(pane).toContainText('write a comment');
    await pane.getByRole('button', { name: "Pretend that's done" }).click();
    await expect(pane.locator('.pm-wf-log')).toContainText('now in Done');
    await page.locator('[data-wf-try]').click();

    await page.locator('#wf-name').fill('Drawn by hand');
    await page.locator('[data-wf-save]').click();
    await page.locator('dialog[open] [data-submit]').click();
    await expect(toast).toContainText('Saved "Drawn by hand" as version 1');
    await expect(page).toHaveURL(/settings\/workflows\/[0-9a-f-]{36}$/);
    await page.reload();
    await expect(names).toHaveText(['To Do', 'In Progress', 'In Review', 'Done']);
    await expect(arrows).toHaveCount(7);
    await expect(line).toHaveAttribute('aria-label', 'Arrow from In Progress to Done: Skip the check, asks for a comment, then one thing happens');
    await expect(page.locator('[data-wf-dirty]')).toHaveText('');
    expect((await sql(page, `select t.require_comment, t.actions from pm_transitions t join pm_workflows w on w.id = t.workflow_id where w.project_id = $1 and w.name = 'Drawn by hand' and t.name = 'Skip the check'`, [id]))[0])
      .toEqual({ require_comment: true, actions: [{ type: 'notify', to: 'owner', message: '{key} is done' }] });
  });

  test('Workbench: a workflow on a phone, by tapping; leaving with changes asks first', async () => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.reload();
    const pane = page.locator('[data-wf-panel]'), arrows = page.locator('.pm-wf-arrow');
    await page.locator('.pm-wf-step').first().click();
    await pane.locator('[data-f=connect]').selectOption({ label: 'Done' });
    await expect(pane.locator('h2')).toHaveText('To Do → Done');
    await expect(arrows).toHaveCount(8);
    await pane.locator('[data-f=to]').selectOption({ label: 'In Review' });
    await expect(pane.locator('h2')).toHaveText('To Do → In Review');
    await pane.locator('[data-remove]').click();
    await expect(arrows).toHaveCount(7);
    await expect(page.locator('[data-wf-dirty]')).toHaveText('');   // back to what was saved
    await page.locator('[data-mode=free]').click();
    await expect(page.locator('dialog[open]')).toContainText('Skip the check');   // rules would go: it asks
    await page.locator('dialog[open]').getByRole('button', { name: 'Switch' }).click();
    await expect(arrows).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.locator('.pm-set-back a, a.pm-set-back').first().click();
    await expect(page.locator('dialog[open]')).toContainText(/unsaved|not saved/i);
    await page.locator('dialog[open] [data-ask-ok]').click();
    await page.setViewportSize({ width: 1280, height: 720 });
  });
});
