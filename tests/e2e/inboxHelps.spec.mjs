/**
 * The Inbox helps you go on (195), as two people see it: "Stuck" asks the lead, who answers in the Inbox; "Can you go on?"; the part that came;
 * a comment answered where it is read; the self-evals as one line; and "stuck" on the lead's Home.   (SHOTS=<folder> also saves pictures)
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, undoStays } from './helpers.mjs';

const pw = ['ih', 'fake', 'e2e', '195'].join('-');
const HAL = { name: 'Hal Example', email: 'ih-hal@ufl.edu', password: pw };
const NIA = { name: 'Nia Example', email: 'ih-nia@ufl.edu', password: pw };

test('stuck, asked, answered, and the part that came', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(30_000);
  const problems = await watch(page), id = {};
  await undoStays(page);
  for (const [k, who, roles] of [['nia', NIA, ['member']], ['hal', HAL, ['member', 'admin', 'ce']]]) {
    await signUp(page, who, roles);
    [{ id: id[k] }] = await sql(page, 'update profiles set accepted_at = now() where email = $1 returning id', [who.email]);
    if (k === 'nia') await signOut(page);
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
  await open(page, '/projects/#/projects/all', '.os-create-btn:has-text("New space")');
  const [sub] = await sql(page, `with d as (insert into org_divisions (name) values ('Example division') returning id) insert into org_subsystems (division_id, name) select id, 'Example Pack' from d returning id, division_id`);
  await sql(page, 'insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $3, $4, true), ($2, $3, $4, true)', [id.nia, id.hal, sub.division_id, sub.id]);
  const made = await page.evaluate(async ([subId, divId, lead, nia]) => {
    const { pm } = await import('/orders/js/projects/api.js');
    const { newId } = await import('/orders/js/projects/core.js');
    const had = (await pm.projects()).find((p) => p.subsystem_id === subId);
    const space = had?.id || (await pm.saveProject(null, { key: 'EXA', name: 'Example Pack', subsystem_id: subId, division_id: divId, lead_id: lead })).id;
    await window.fakeSql('update pm_projects set lead_id = $2 where id = $1', [space, lead]);
    const type = (await pm.config(space)).types.find((t) => t.level === 1);
    const out = { space };
    for (const title of ['Draw the bus bars', 'Weld the modules']) out[title] = await pm.createItem(newId(), { project_id: space, type_id: type.id, title, owner_id: nia, due_date: new Date(Date.now() + 864e5).toLocaleDateString('en-CA') });
    return out;
  }, [sub.id, sub.division_id, id.hal, id.nia]);
  const bars = made['Draw the bus bars'], weld = made['Weld the modules'];

  // ---- a part: Hal presses Received, Nia's work waited for it
  await sql(page, `insert into requests (request_number, title, status, season, requester, created_by) values ('SG27-951', 'Nickel strip', 'Ordered', (select value ->> 'season' from app_settings where key = 'general'), 'Hal', $1)`, [id.hal]);
  await sql(page, `insert into request_items (request_id, position, item_name, quantity, unit_price) select id, 0, 'Nickel strip', 4, 5 from requests where request_number = 'SG27-951'`);
  await sql(page, `insert into pm_refs (item_id, project_id, kind, ref_id) select $1, $2, 'order', id from requests where request_number = 'SG27-951'`, [weld.id, made.space]);
  await sql(page, `update pm_items set blocked = true, blocked_reason = 'the nickel strip' where id = $1`, [weld.id]);
  await sql(page, `update requests set status = 'Received' where request_number = 'SG27-951'`);

  await become(NIA, '/inbox/#/inbox/updates', '.os-inbox-row');
  await expect(page.locator('.os-inbox-row').first()).toContainText('Weld the modules');
  await page.locator('.os-inbox-row').first().click();
  const side = page.locator('.os-inbox-preview');
  await expect(side).toContainText('Nickel strip is here: 4');
  await expect(side).toContainText('Waiting on: the nickel strip');
  await expect(side.locator('.btn-primary')).toHaveText(['I can go on']);
  await side.getByRole('button', { name: 'I can go on' }).click();
  await expect(side.getByRole('button', { name: 'I can go on' })).toHaveCount(0);
  expect(await sql(page, 'select blocked, category from pm_items where id = $1', [weld.id])).toEqual([{ blocked: false, category: 'todo' }]);

  // ---- Stuck, and who can help
  await open(page, '/inbox/#/inbox', '.os-inbox-row');
  await page.locator('.os-inbox-row', { hasText: 'Draw the bus bars' }).click();
  await side.getByRole('button', { name: 'Stuck' }).click();
  const ask = page.locator('dialog.ask-dialog');
  await ask.locator('#ask-text').fill('From above or from below?');
  await ask.locator('.os-who').click();
  await expect(ask.locator('.pm-pick-opt').first()).toContainText('leads Example Pack');
  await page.keyboard.press('Escape');
  await expect(ask).toBeVisible();   // only the list closed
  await ask.locator('.os-who').click();
  await ask.locator('.pm-pick-q').fill('hal');
  await page.keyboard.press('Enter');
  await expect(ask.locator('.os-who')).toContainText('Hal Example');
  await ask.locator('[data-ask-ok]').click();
  await expect(ask).toHaveCount(0);
  await expect(side).toContainText('From above or from below?');

  // ---- Hal: a number on Home, and the question in the Inbox
  await sql(page, `insert into evals (kind, status, rubric, member_name, semester, ce_id, finalized_at) values ('self', 'final', '{"questions": []}', 'Wendy Waiting', 'Fall 2026', $1, now()), ('self', 'final', '{"questions": []}', 'Will Waiting', 'Fall 2026', $1, now())`, [id.hal]);
  await become(HAL, '/', '.ld-line');
  await expect(page.locator('.ld-fig.is-blocked')).toHaveText('1stuck');
  await open(page, '/inbox/#/inbox', '.os-inbox-row');
  const evals = page.locator('.os-inbox-row', { hasText: '2 self-evals to answer' });
  await expect(evals).toContainText('Fall 2026');
  await evals.click();
  await expect(side.locator('.btn-primary')).toHaveText('See them');
  await expect(side).not.toContainText('Waiting');
  const question = page.locator('.os-inbox-row', { hasText: 'Nia is stuck and asks you' });
  await expect(question).toContainText('Draw the bus bars');
  await question.click();
  await expect(side).toContainText('Nia is stuck: "From above or from below?"');
  await side.getByLabel('Your answer').fill('From above');
  await evals.click();
  await question.click();
  await expect(side.getByLabel('Your answer')).toHaveValue('From above');   // kept while looking at another line
  await side.getByLabel('Your answer').press('Enter');
  await expect(question).toHaveCount(0);
  expect((await sql(page, 'select body, mentions from pm_comments where item_id = $1', [bars.id]))[0]).toEqual({ body: '@Nia Example From above', mentions: [id.nia] });

  // ---- Nia: "Can you go on?", and the comment can be answered in Updates too
  await become(NIA, '/inbox/#/inbox/updates', '.os-inbox-row');
  await page.locator('.os-inbox-row', { hasText: 'Draw the bus bars' }).click();
  await expect(side.locator('.btn-primary')).toHaveText(['Answer']);
  await side.getByLabel('Your answer').fill('Thanks, drawn');
  await side.getByRole('button', { name: 'Answer' }).click();
  await expect(side).toContainText('You: "Thanks, drawn"');
  await expect(side.locator('[data-read-one]')).toHaveCount(0);
  expect((await sql(page, 'select body, mentions from pm_comments where item_id = $1 order by created_at desc limit 1', [bars.id]))[0]).toEqual({ body: '@Hal Example Thanks, drawn', mentions: [id.hal] });
  await open(page, '/inbox/#/inbox', '.os-inbox-row');
  const goOn = page.locator('.os-inbox-row', { hasText: 'Hal answered. Can you go on?' });
  await goOn.click();
  await expect(side).toContainText('From above');
  await side.getByRole('button', { name: 'I can go on' }).click();
  await expect(goOn).toHaveCount(0);
  expect(await sql(page, 'select blocked from pm_items where id = $1', [bars.id])).toEqual([{ blocked: false }]);

  // ---- a comment on an order is answered on the order
  await sql(page, `with c as (insert into os_comments (kind, ref_id, author_id, author_name, body) select 'request', id, $1, 'Hal Example', '@Nia Example Which width?' from requests where request_number = 'SG27-951' returning id, ref_id)
    insert into os_mentions (user_id, comment_id, kind, ref_id) select $2, id, 'request', ref_id from c`, [id.hal, id.nia]);
  await open(page, '/inbox/#/inbox/updates', '.os-inbox-row');
  await page.locator('.os-inbox-row', { hasText: 'Hal mentioned you' }).first().click();
  await side.getByLabel('Your answer').fill('8 mm');
  await side.getByLabel('Your answer').press('Enter');
  await expect(side).toContainText('You: "8 mm"');
  expect((await sql(page, `select user_id from os_mentions m join os_comments c on c.id = m.comment_id where c.body = '@Hal Example 8 mm'`))).toEqual([{ user_id: id.hal }]);
  expect(problems).toEqual([]);
});
