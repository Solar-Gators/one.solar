/**
 * Attendance stats, by eye (mp-13): the bigger events in order as columns, and each person as one bar: on time, late, excused, missed.
 * SHOTS=folder saves pictures.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, sql, pause } from './helpers.mjs';

const PASS = ['look', 'fake', 'mode', 'only', '2209'].join('-');
const LEAD = { name: 'Nadia Lead', email: 'att-nadia@ufl.edu', password: PASS };
const A = ['Ada', 'Blake', 'Clara', 'Diego', 'Edda', 'Femi', 'Gwen', 'Hugo', 'Isla', 'Juno', 'Kira', 'Lars', 'Mona', 'Nils', 'Oona', 'Pia', 'Quin', 'Rhea', 'Sten', 'Tove', 'Ulla', 'Vera', 'Wim', 'Xena'];
const TEAM = A.map((n, i) => `${n} ${['Arden', 'Berg', 'Cole', 'Dahl'][i % 4]}`);

test('the stats open with attendance over time, and each person is one bar', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signUp(page, LEAD, ['subsystem_lead']);
  for (const [i, name] of TEAM.entries()) {
    await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), $1, 'none', $2)`, [`att-${i}@ufl.edu`, { full_name: name }]);
    await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where full_name = $1`, [name]);
  }
  await sql(page, `delete from profile_roles where role = 'guest' and user_id in (select user_id from profile_roles where role = 'member')`);
  const id = Object.fromEntries((await sql(page, 'select id, full_name from profiles')).map((p) => [p.full_name, p.id]));
  const T = TEAM.map((n) => id[n]);
  /** So many days ago, for these people; `came` of them in order, every fifth late; `excused` from the end. */
  const add = async (title, days, people, came, excused = 0) => {
    const [e] = await sql(page, `insert into ev_events (title, starts_at, ends_at, location, invite, ask_rsvp, host_id, created_by)
      values ($1, now() - make_interval(days => $2), now() - make_interval(days => $2) + interval '1 hour', 'Shop', $3, true, $4, $4) returning id`, [title, days, { people }, id[LEAD.name]]);
    await sql(page, 'insert into ev_invitees (event_id, user_id) select $1, unnest($2::uuid[]) on conflict do nothing', [e.id, people]);
    if (excused) await sql(page, 'update ev_invitees set excused = true where event_id = $1 and user_id = any($2::uuid[])', [e.id, people.slice(-excused)]);
    await sql(page, `insert into ev_attendance (event_id, user_id, how, late) select $1, u, 'code', n % 5 = 0 from unnest($2::uuid[]) with ordinality as x(u, n)`, [e.id, people.slice(0, came)]);
    return e.id;
  };
  await open(page, '/events/#/events/stats?semester=all', '[data-out]');
  await expect(page.locator('[data-time]')).toHaveCount(0);   // nothing yet: no empty picture
  const days = [110, 96, 82, 75, 61, 54, 40, 33, 26, 19, 12, 5], came = [15, 14, 18, 20, 17, 19, 16, 18, 12, 9, 14, 5];
  const ids = [];
  for (const [i, d] of days.entries()) ids.push(await add(i % 3 ? 'General body meeting' : 'Workday', d, i % 4 ? T : T.slice(0, 21), came[i], i % 3 ? 2 : 0));
  await add('Pull test', 8, T.slice(0, 3), 1);   // small: not in the picture
  await page.reload();
  const chart = page.locator('[data-time]');
  await expect(chart.locator('li')).toHaveCount(12);
  await expect(chart.locator('header')).toContainText(/^\s*\d+% of the people invited came\s*to the 12 events for 20 people or more/);
  await expect(chart.locator('li').first().locator('a')).toHaveAttribute('aria-label', /^Workday, .+: 15 of 21 came, 71%$/);
  await expect(chart.locator('li > b')).toHaveText(['83%', '21%']);
  await expect(chart.locator('p').last()).toHaveText(/^Best: Workday, .+ \(83%\)\. Lowest: General body meeting, .+ \(21%\)\.$/);
  // a column is as tall as its people: 21 of 24, and 15 of those 21
  const [first, fourth] = await chart.locator('li > a').evaluateAll((l) => [l[0], l[1]].map((a) => [a.offsetHeight, a.firstElementChild.offsetHeight]));
  expect(first[0] / fourth[0]).toBeCloseTo(21 / 24, 1);
  expect(first[1] / first[0]).toBeCloseTo(15 / 21, 1);
  // one bar per person; the numbers are the ones the files have
  await expect(page.locator('[data-out] thead th')).toHaveText([/Name/, 'Subsystem', 'On time, late, excused, missed', 'Last came']);
  const row = (name) => page.locator('[data-out] tbody tr').filter({ hasText: name });
  await expect(row('Ada Arden').locator('.ev-each')).toHaveText(/^13\s*100%$/);
  await expect(row('Edda Arden').locator('.ev-each-bar')).toHaveAttribute('aria-label', '12 late');
  await expect(row('Xena Dahl').locator('.ev-each-bar')).toHaveAttribute('aria-label', '6 excused, 3 missed');
  await expect(row('Xena Dahl').locator('.ev-each b')).toHaveText('0%');
  await expect(row('Nadia Lead')).toContainText('Not invited to any');
  await page.locator('[data-out] [data-sort=rate]').click();
  await expect(page.locator('[data-out] tbody tr').first()).toContainText('100%');
  await page.locator('[data-cols] summary').click();
  await page.getByLabel('Late, excused and missed as numbers').check();
  await expect(page.locator('[data-out] thead th')).toHaveCount(7);
  await page.getByLabel('Late, excused and missed as numbers').uncheck();
  await page.locator('[data-cols] summary').click();
  await page.locator('[data-out] [data-sort=name]').click();
  if (process.env.SHOTS) {
    const shot = async (k) => { await pause(page, 500); await page.screenshot({ path: `${process.env.SHOTS}/mp-13-${k}.png`, fullPage: k === 'phone' }); };
    await page.evaluate(() => (document.activeElement.blur(), scrollTo(0, 0)));
    await shot('computer');
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
    await shot('dark');
    await page.evaluate(() => delete document.documentElement.dataset.theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('phone');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  // the filters count for the picture too, and a column opens its event
  await page.locator('[data-stats-tab=events]').click();
  await expect(page.locator('[data-time]')).toHaveCount(0);
  await page.locator('[data-stats-tab=people]').click();
  await chart.locator('li').last().locator('a').click();
  await expect(page).toHaveURL(new RegExp(ids.at(-1)));
  await expect(page.locator('.ev-facts h1')).toHaveText('General body meeting');
  expect(problems).toEqual([]);
});
