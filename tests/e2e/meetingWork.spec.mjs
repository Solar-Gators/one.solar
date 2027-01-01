/**
 * What we agreed (a host types a line in a meeting and it is work in Workbench, or a decision) on the fake backend. Who may do what, and the
 * rules behind it, are in tests/meetingWork.test.mjs. SHOTS=<folder> also takes its pictures, light and dark.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, undoStays } from './helpers.mjs';

const PASS = ['day', 'fake', 'mode', 'only', '2701'].join('-');
const HAL = { name: 'Hassan Haddad', email: 'day-hal@ufl.edu', password: PASS };

async function shot(page, name) {
  if (!process.env.SHOTS) return;
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: `${process.env.SHOTS}/${name}-${colorScheme}.png`, fullPage: true });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/** Hassan leads Battery Pack; Nadia, Rafael and Zara are in it. Gives { sub, space, person: first name → id, event(title, category, hours from now) → id }. */
async function team(page) {
  await signUp(page, HAL, ['member', 'subsystem_lead']);
  const person = {};
  for (const name of ['Nadia Nakamura', 'Rafael Rios', 'Zara Zielinski']) {
    const [{ id }] = await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), $1, 'x', $2) returning id`, [`day-${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
    person[name.split(' ')[0]] = id;
  }
  [{ id: person.Hassan }] = await sql(page, 'select id from profiles where email = $1', [HAL.email]);
  const ids = Object.values(person);
  await sql(page, `insert into profile_roles (user_id, role) select unnest($1::uuid[]), 'member' on conflict do nothing`, [ids]);
  await sql(page, 'update profiles set accepted_at = now() where id = any($1::uuid[])', [ids]);
  const [{ id: div }] = await sql(page, `insert into org_divisions (name) values ('Electrical Power') returning id`);
  const [{ id: sub }] = await sql(page, `insert into org_subsystems (division_id, name) values ($1, 'Battery Pack') returning id`, [div]);
  await sql(page, 'delete from person_org where user_id = any($1::uuid[])', [ids]);
  await sql(page, 'insert into person_org (user_id, division_id, subsystem_id, main, leads) select x, $2, $3, true, x = $4 from unnest($1::uuid[]) x', [ids, div, sub, person.Hassan]);
  const [space] = await sql(page, 'select id, key from pm_projects where subsystem_id = $1', [sub]);
  const event = async (title, category, hours) => {
    const [{ id }] = await sql(page, `insert into ev_events (title, category_id, starts_at, ends_at, invite, host_id, location)
      select $1, (select id from ev_categories where name = $2), now() + $3::float * interval '1 hour', now() + ($3::float + 1) * interval '1 hour', $4, $5, 'Design center' returning id`,
    [title, category, hours, { subsystems: [sub] }, person.Hassan]);
    await sql(page, 'insert into ev_invitees (event_id, user_id) select $1, unnest($2::uuid[])', [id, ids]);
    return id;
  };
  return { sub, space, person, event };
}

test('a line typed in the meeting is work with a number, or a decision, and last meeting\'s open work is under it', async ({ page }) => {
  const problems = await watch(page);
  await undoStays(page);
  const { space, person, event } = await team(page);
  const before = await event('Battery Pack weekly 1', 'Other', -7 * 24 - 2);
  const now = await event('Battery Pack weekly 2', 'Other', -0.5);
  await open(page, `/events/#/events/e/${before}`, '[data-agree]');
  const text = page.locator('[data-agree-text]');
  await expect(page.locator('[data-agree-space]')).toHaveCount(0);   // the group has one Space: nothing to pick
  await text.fill('Clean the sensor wires');
  await text.press('Enter');
  await expect(page.locator('[data-agreed] [data-day-item]')).toHaveCount(1);
  await sql(page, `update pm_items set due_date = current_date - 8, owner_id = $1 where title = 'Clean the sensor wires'`, [person.Hassan]);

  await open(page, `/events/#/events/e/${now}`, '[data-agree]');
  await expect(page.locator('[data-still-open]')).toContainText('Clean the sensor wires');
  await text.fill('Add the bolt sizes to the bus bar drawing');
  await page.locator('[data-agree-who]').click();
  await page.locator('.pm-pick-q').fill('nad');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-agree-due]')).toBeFocused();
  await page.locator('[data-agree-due]').click();
  await page.locator('.pm-pick-opt', { hasText: 'In a week' }).click();
  await shot(page, 'mem-03-step1');
  await text.press('Enter');
  const row = page.locator('[data-agreed] > .ev-day-list').first().locator('li');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(`${space.key}-2`);
  await expect(row).toContainText('Nadia');
  await expect(text).toBeFocused();   // the next line is ready
  await expect(text).toHaveValue('');
  expect((await sql(page, `select owner_id from pm_items where title like 'Add the bolt%'`))[0].owner_id).toBe(person.Nadia);

  await page.getByRole('button', { name: 'Decision', exact: true }).click();
  await expect(page.locator('[data-agree-who]')).toHaveCount(0);
  await text.fill('We use M6 bolts everywhere');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('[data-decision]')).toContainText('We use M6 bolts everywhere');
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await shot(page, 'mem-03-step2');
  await expect(page.locator('[data-projects-card]')).not.toContainText('bolt sizes');   // not a second time under Related

  // taken back: the item goes to the archive and leaves the list
  await text.fill('Not this one');
  await text.press('Enter');
  await expect(row).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(row).toHaveCount(2);

  // found by its words, and it opens the meeting
  await open(page, '/events/#/events', 'h1');
  await page.keyboard.press('Control+k');
  await page.locator('.os-pal input').fill('m6 bolts');
  await page.locator('.os-pal').getByText('We use', { exact: false }).first().click();
  await expect(page.locator('[data-decision]')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a host picks jobs for a workday, and somebody without work takes one after checking in', async ({ page }) => {
  const problems = await watch(page);
  await undoStays(page);
  const { space, person, event } = await team(page);
  const day = await event('Battery workday 3', 'Workday', -0.1);
  const [type] = await sql(page, `select t.id, (select s.id from pm_statuses s where s.workflow_id = t.workflow_id order by s.sort limit 1) as status from pm_types t where t.project_id = $1 and t.level = 1 order by t.sort limit 1`, [space.id]);
  const add = (title, due, owner = null) => sql(page, `insert into pm_items (project_id, key, seq, title, type_id, status_id, category, owner_id, reporter_id, due_date, rank)
    select $1, $2 || '-' || n, n, $3, $4, $5, 'todo', $6, $7, current_date + $8::int, n from (select count(*)::int + 1 as n from pm_items where project_id = $1) x`, [space.id, space.key, title, type.id, type.status, owner, person.Hassan, due]);
  await add('Clean up the welding corner', 2);
  await add('Order spare cell holders', 9);
  await add('Check the lid seal', 33);
  await add('Print the brackets', 1, person.Rafael);

  await open(page, `/events/#/events/e/${day}`, '[data-jobs]');
  await expect(page.locator('[data-agreed]')).toHaveCount(0);   // a workday has jobs; what we agreed is for meetings
  await page.locator('[data-job-add]').click();
  await expect(page.locator('.pm-pick-opt')).toHaveCount(4);
  await expect(page.locator('.pm-pick-opt').last()).toContainText('Rafael Rios');   // what nobody has comes first
  for (const words of ['Clean up', 'Order spare', 'Check the lid']) await page.locator('.pm-pick-opt', { hasText: words }).click();
  await page.locator('[data-pick-save]').click();
  const jobs = page.locator('[data-jobs] [data-job]');
  await expect(jobs).toHaveCount(3);
  await expect(jobs.first()).toContainText('Nobody has it yet');
  await shot(page, 'mem-04-step1');
  await jobs.last().locator('[data-job-off]').click();
  await expect(jobs).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(jobs).toHaveCount(3);

  // which categories have which card is a setting
  await open(page, '/events/#/events/setup', '[data-edit-cat]');
  await page.locator('[data-cat]', { hasText: 'Social' }).locator('[data-edit-cat]').click();
  await expect(page.getByLabel('What we agreed')).toBeChecked();
  await page.getByLabel('Jobs for this day').check();
  await page.locator('dialog [data-submit]').click();
  await expect.poll(() => sql(page, `select agreed, jobs from ev_categories where name = 'Social'`)).toEqual([{ agreed: true, jobs: true }]);

  // after the green tick: no work of one's own, so the jobs
  await page.setViewportSize({ width: 598, height: 700 });
  await sql(page, 'update ev_events set checkin_open = true, checkin_opened_at = now() where id = $1', [day]);
  const [{ code }] = await sql(page, `select evx_code($1, floor(extract(epoch from now()) / 30)::bigint) as code`, [day]);
  await open(page, `/events/#/events/checkin/${day}?c=${code}`, '[data-checkin-form]');
  await page.locator('.ev-here').click();
  const mine = page.locator('.ev-work [data-job]');
  await expect(mine).toHaveCount(3);
  await shot(page, 'mem-04-step2');
  await mine.first().getByRole('button', { name: /I'll take it/ }).click();
  await expect(mine.first()).toContainText('Yours');
  await expect.poll(async () => (await sql(page, `select owner_id from pm_items where title like 'Clean up%'`))[0].owner_id).toBe(person.Hassan);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(mine.first().getByRole('button', { name: /I'll take it/ })).toBeVisible();
  await page.locator('[data-not-now]').click();
  await expect(page.locator('.ev-work')).toHaveCount(0);
  await expect(page.locator('[data-checked-in]')).toBeVisible();
  expect(problems).toEqual([]);
});
