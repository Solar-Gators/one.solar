/**
 * The look of Events on the fake backend: one card that asks "are you coming?" (mp-01), the host's page about who's coming before the
 * event (mp-03), All events as a calendar (mp-08), and who else is going (q-who): what a member sees, and what they don't.
 * SHOTS=folder saves pictures.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, undoStays, pause } from './helpers.mjs';

const PASS = ['look', 'fake', 'mode', 'only', '2208'].join('-');
const person = (name) => ({ name, email: `look-${name.split(' ')[0].toLowerCase()}@ufl.edu`, password: PASS });
const LEAD = person('Nadia Lead'), KOFI = person('Kofi Member'), OLA = person('Ola Outside');
const TEAM = ['Ada Arden', 'Blake Barros', 'Clara Corrigan', 'Diego Dimitrov', 'Edda Eriksen', 'Femi Farouk', 'Gwen Garza', 'Hugo Hale', 'Isla Ishikawa', 'Juno Jansen', 'Kira Kovac', 'Lars Lund', 'Mona Mbeki', 'Nils Novak', 'Oona Orr', 'Pia Park', 'Quin Quist'];

async function shots(page, name) {
  if (!process.env.SHOTS) return;
  const shot = async (k) => { await pause(page, 500); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${k}.png`, fullPage: true }); };
  await page.evaluate(() => scrollTo(0, 0));
  await shot('computer');
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await shot('dark');
  await page.evaluate(() => delete document.documentElement.dataset.theme);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('phone');
  await page.setViewportSize({ width: 1280, height: 860 });
}

test.describe('the look of Events', () => {
  test.describe.configure({ mode: 'serial' });
  /** @type {import('@playwright/test').Page} */
  let page, problems, workday, small;
  const id = {};
  const signIn = async (who) => {
    await signOut(page);
    await page.fill('#l-email', who.email);
    await page.fill('#l-pass', who.password);
    await page.locator('#auth-form [type="submit"]').click();
    await expect(page.locator('#auth-form')).toHaveCount(0);
  };
  /** An event so many days from today, at ten in the morning on this browser's clock, for these people. */
  const add = async (title, days, category, people, more = {}) => {
    const [row] = await sql(page, `insert into ev_events (title, category_id, starts_at, ends_at, location, invite, ask_rsvp, host_id, created_by)
      values ($1, (select id from ev_categories where name = $2), $3, $4, $5, $6, true, $7, $7) returning id`, [title, category, ...await page.evaluate(([d, h]) => {
      const at = new Date(); at.setDate(at.getDate() + d); at.setHours(h, 0, 0, 0);
      return [at.toISOString(), new Date(+at + 72e5).toISOString()];
    }, [days, more.hour ?? 10]), more.place ?? 'Shop', { people }, id[LEAD.name]]);
    await sql(page, 'insert into ev_invitees (event_id, user_id) select $1, unnest($2::uuid[]) on conflict do nothing', [row.id, people]);
    for (const [answer, who] of Object.entries(more.answers || {})) await sql(page, 'insert into ev_rsvps (event_id, user_id, answer, note) select $1, unnest($2::uuid[]), $3, $4', [row.id, who, answer, answer === 'no' ? 'A secret reason' : '']);
    for (const [who, late] of more.came || []) await sql(page, `insert into ev_attendance (event_id, user_id, how, late) values ($1, $2, 'code', $3)`, [row.id, who, late]);
    return row.id;
  };
  /** The orange buttons on the page, by what is painted. */
  const orange = () => page.evaluate(() => {
    const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'background: var(--orange-strong)' }));
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll('.btn')].filter((x) => x.checkVisibility() && getComputedStyle(x).backgroundColor === color).map((x) => x.textContent.trim());
  });

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    problems = await watch(page);
    await undoStays(page);
    for (const who of [KOFI, OLA]) { await signUp(page, who, ['member']); await signOut(page); }
    await signUp(page, LEAD, ['subsystem_lead']);
    for (const name of TEAM) {
      await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), $1, 'none', $2)`, [`look-${name.split(' ')[0].toLowerCase()}@ufl.edu`, { full_name: name }]);
      await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where full_name = $1`, [name]);
    }
    await sql(page, `delete from profile_roles where role = 'guest' and user_id in (select user_id from profile_roles where role = 'member')`);
    for (const p of await sql(page, 'select id, full_name from profiles')) id[p.full_name] = p.id;
    const all = [...TEAM.map((n) => id[n]), id[KOFI.name], id[LEAD.name]], T = TEAM.map((n) => id[n]), kofi = id[KOFI.name];
    workday = await add('Battery module workday', 1, 'Workday', all, { answers: { yes: T.slice(0, 14), maybe: [T[14]], no: [T[15]] } });
    small = await add('Module 5 pull test', 8, 'Testing day', [T[0], T[1], kofi], { place: 'NEB lab 112', answers: { yes: [T[0]] } });
    await add('High school visit', 16, 'Outreach', all, { place: '', answers: { no: [kofi] } });
    for (let i = 1; i <= 9; i++) await add(`Past workday ${i}`, -i * 2, 'Workday', all, { answers: { yes: [T[0]] }, came: i % 4 === 0 ? [[T[0], false]] : [[kofi, i % 3 === 0], [T[0], false], [T[1], true]] });
    await add('Pack review', -40, 'Town hall', all, { came: [[kofi, false], [T[0], false], [T[5], false], [T[11], false]] });
    await sql(page, `insert into org_divisions (name) values ('Aerostructures'), ('Vehicle Dynamics'), ('Powertrain'), ('Electrical'), ('Business')`);
    await sql(page, `insert into person_org (user_id, division_id, main) select p.id, (select id from org_divisions where name = case when p.full_name < 'D' then 'Electrical' when p.full_name < 'G' then 'Aerostructures' when p.full_name < 'J' then 'Vehicle Dynamics' when p.full_name < 'M' then 'Powertrain' else 'Business' end), true from profiles p`);
    await sql(page, `update scope_records r set body = r.body || jsonb_build_object('division', d.id) from (values ('aero', 'Aerostructures'), ('vd', 'Vehicle Dynamics'), ('powertrain', 'Powertrain'), ('electrical', 'Electrical')) c (id, name) join org_divisions d on d.name = c.name where r.kind = 'division' and r.id = c.id`);
  });
  test.afterAll(async () => page?.close());

  test('mp-01: what waits for an answer is one card, gone once it is all answered', async () => {
    await signIn(KOFI);
    await open(page, '/events/#/events', '.ev-needs');
    await expect(page.locator('.ev-needs h2')).toHaveText(/Are you coming\?\s*2/);
    await expect(page.locator('.ev-needs .ev-row h3')).toHaveText(['Battery module workday', 'Module 5 pull test']);
    const first = page.locator('.ev-needs .ev-row').first();
    await expect(first.locator('.os-date')).toHaveText('Tomorrow');
    await expect(first.locator('.os-cal')).toHaveAttribute('aria-label', /day, \w+ \d+, \d{4}/);
    await expect(first.locator('[data-rsvp]')).toHaveText(['Going', 'Maybe', 'Can\'t']);
    await expect(page.locator('main')).not.toContainText('Upcoming');
    // answered: the answer, and a way to change it
    await expect(page.locator('[data-coming] .ev-row')).toHaveCount(1);
    await expect(page.locator('[data-coming] h2')).toHaveText('Answered');
    await expect(page.locator('[data-coming] [data-answer]')).toHaveText('Can\'t');
    // the semester in squares, the table folded away
    await expect(page.locator('#ev-past')).toBeHidden();
    await shots(page, 'mp-01');
    await page.click('[data-past]');
    await expect(page.locator('#ev-past tbody tr')).toHaveCount(10);
    await first.locator('[data-rsvp=yes]').click();
    await expect(page.locator('.ev-needs .ev-row')).toHaveCount(1);
    await page.locator('.ev-needs [data-rsvp=maybe]').click();
    await expect(page.locator('.ev-needs')).toHaveCount(0);
    const mine = page.locator('[data-coming] .ev-row').filter({ hasText: 'Battery module workday' });
    await expect(mine.locator('[data-answer]')).toHaveText('Going');
    await mine.locator('[data-change]').click();
    await expect(mine.locator('[data-rsvp=yes]')).toBeFocused();
    await expect(mine.locator('[data-rsvp=yes]')).toHaveAttribute('aria-pressed', 'true');
    await mine.locator('[data-rsvp=maybe]').click();
    await expect(mine.locator('[data-answer]')).toHaveText('Maybe');
    await shots(page, 'mp-01-answered');
  });

  test('mp-11: a member\'s event page asks one thing, says the answer after it, and has a place for you', async () => {
    await sql(page, 'delete from ev_rsvps where user_id = $1 and event_id = $2', [id[KOFI.name], workday]);
    await open(page, `/events/#/events/e/${workday}`, '[data-coming-card]');
    const card = page.locator('[data-coming-card]');
    await expect(page.locator('.ev-facts .ev-row-facts')).toHaveText(/^\s*Tomorrow\s*10:00 AM to 12:00 PM\s*Shop\s*Workday\s*$/);
    await expect(card.locator('h2')).toHaveText('Are you coming?');
    await expect(card).toContainText('Nadia Lead is hosting and plans with your answer');
    await expect(card).toHaveClass(/os-next/);
    await expect(page.locator('[data-you]')).toHaveText('You?');
    await expect(page.locator('.ev-going-rules')).toContainText('are invited. Everyone invited can see who\'s going.');
    await pause(page, 400);
    expect(await orange()).toEqual(['Create']);   // the three answers are white and Comment waits, so the top bar's stays orange
    await shots(page, 'mp-11');
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await page.locator('[data-calendar]').boundingBox()).width).toBeGreaterThan(330);   // its own line on a phone
    await page.setViewportSize({ width: 1280, height: 860 });
    await card.locator('[data-rsvp=yes]').click();
    await expect(card.locator('h2')).toHaveText('You\'re going');
    await expect(card).not.toHaveClass(/os-next/);
    await expect(page.locator('[data-going] h2')).toHaveText('15 going');
    await expect(page.locator('[data-you]')).toHaveText(/You$/);
    await shots(page, 'mp-11-going');
    await sql(page, 'update ev_events set checkin_open = true where id = $1', [workday]);
    await page.reload();
    await expect(card.locator('h2')).toHaveText('Check-in is open');
    await pause(page, 400);
    expect(await orange()).toEqual(['I\'m here: check in']);
    await sql(page, 'update ev_events set checkin_open = false where id = $1', [workday]);
    await sql(page, 'update ev_invitees set excused = true where event_id = $1 and user_id = $2', [workday, id[KOFI.name]]);
    await page.reload();
    await expect(card.locator('h2')).toHaveText('You\'re excused');
    await expect(page.locator('[data-you]')).toHaveCount(0);
    await sql(page, 'update ev_invitees set excused = false where event_id = $1 and user_id = $2', [workday, id[KOFI.name]]);
    await sql(page, `update ev_rsvps set answer = 'maybe' where event_id = $1 and user_id = $2`, [workday, id[KOFI.name]]);
  });

  test('q-who: an invited member sees the names of those going, and nothing else about the answers', async () => {
    await open(page, `/events/#/events/e/${workday}`, '[data-going]');
    await expect(page.locator('[data-going] h2')).toHaveText('14 going');
    const names = page.locator('[data-going] li:has(.os-avatar):visible');
    await expect(names).toHaveCount(12);
    await shots(page, 'q-who');
    await page.click('[data-more-going]');
    await expect(names).toHaveCount(14);
    await expect(names.nth(12)).toBeFocused();
    for (const name of [TEAM[14], TEAM[15], TEAM[16], 'A secret reason']) await expect(page.locator('main')).not.toContainText(name);
    for (const gone of ['[data-answers]', '[data-table]', '[data-remind]']) await expect(page.locator(gone)).toHaveCount(0);
    await signIn(OLA);
    await open(page, `/events/#/events/e/${workday}`, '.no-access');
    expect(await page.evaluate(async (e) => (await (await import('/orders/js/supabase.js')).supabase.rpc('ev_going', { p_event: e })).data, workday)).toEqual([]);
    await open(page, '/events/#/events', '.ev-head');
    await expect(page.locator('main')).toContainText('Nothing coming up');
    await expect(page.locator('.ev-season')).toHaveCount(0);
    await shots(page, 'mp-01-empty');
  });

  test('mp-08: a member sees All events without the answers, a lead with them, by week', async () => {
    await signIn(KOFI);
    await sql(page, 'delete from ev_rsvps where user_id = $1 and event_id = $2', [id[KOFI.name], workday]);
    await open(page, '/events/#/events/all', '.ev-row');
    await expect(page.locator('.ev-row')).toHaveCount(3);
    const mine = page.locator(`[data-event="${workday}"]`);
    await mine.locator('[data-rsvp=yes]').click();
    await expect(mine.locator('[data-said]')).toHaveText('✓ You\'re going');
    await expect(mine.locator('[data-rsvp]')).toHaveCount(0);
    await sql(page, `update ev_rsvps set answer = 'maybe' where user_id = $1 and event_id = $2`, [id[KOFI.name], workday]);
    await expect(page.locator('.ev-row-says')).toHaveCount(0);
    await signIn(LEAD);
    await open(page, '/events/#/events/all', '.ev-row');
    await expect(page.locator('.ev-week').last()).toHaveText('Later');
    await expect(page.locator('.ev-row').first()).toContainText(/10:00 AM\s*Shop\s*Tomorrow/);
    await expect(page.locator('.ev-row').first().locator('.ev-row-says')).toHaveText(/14 going\s*2 maybe\s*1 can't\s*2 no answer/);
    await shots(page, 'mp-08');
    await page.click('[data-when=past]');
    await expect(page.locator('[data-list] tbody tr')).toHaveCount(10);
    await expect(page.locator('[data-list] tbody tr').first()).toContainText('3 of 19');
    await shots(page, 'mp-08-past');
    await page.click('[data-when=upcoming]');
  });

  test('mp-03: before the event a host sees who hasn\'t answered and one orange button; near the start, check-in', async () => {
    await open(page, `/events/#/events/e/${workday}`, '[data-answers]');
    await expect(page.locator('[data-answers] h2')).toHaveText('2 haven\'t answered');
    await expect(page.locator('.ev-answers-who')).toHaveText('Quin and you');
    await expect(page.locator('.ev-says > div').first().locator('.os-avatar')).toHaveCount(12);
    await expect(page.locator('.ev-says > div').first()).toContainText('+2');
    await expect(page.locator('[data-tiles]')).toHaveCount(0);
    await expect(page.locator('[data-going]')).toHaveCount(0);
    await expect(page.locator('[data-remind]')).toHaveText('Remind 1 person');
    await pause(page, 400);
    expect(await orange()).toEqual(['Remind 1 person']);
    await shots(page, 'mp-03');
    await page.locator('[data-answers] [data-rsvp=yes]').click();
    await expect(page.locator('[data-answers] h2')).toHaveText('1 hasn\'t answered');
    await page.click('[data-remind]');
    await page.locator('dialog[open] [data-ask-ok]').click();
    await expect(page.locator('[data-reminded]')).toBeVisible();
    await expect(page.locator('.os-next')).toHaveCount(0);
    await sql(page, `update ev_events set starts_at = now() + interval '1 hour', ends_at = now() + interval '3 hours' where id = $1`, [workday]);
    await page.reload();
    await expect(page.locator('[data-tiles]')).toBeVisible();
    await expect(page.locator('[data-answers]')).toHaveCount(0);
    await expect(page.locator('[data-open-screen]')).toHaveClass(/btn-primary/);
    await expect(page.locator('[data-event-comments] .btn-primary')).toBeVisible();
    await pause(page, 400);
    expect(await orange()).toEqual(['Check-in code']);
    await shots(page, 'mp-03-near');
    await sql(page, `insert into ev_rsvps (event_id, user_id, answer) select $1, user_id, 'maybe' from ev_invitees where event_id = $1 on conflict do nothing`, [small]);
    await open(page, `/events/#/events/e/${small}`, '[data-answers]');
    await expect(page.locator('[data-answers] h2')).toHaveText('Everyone has answered');
    await expect(page.locator('[data-answers].os-next')).toHaveCount(0);
  });

  test('the stats have the divisions\' own colors, and a kind of event can\'t be green, amber, orange or red', async () => {
    // two older events, so the lines have somewhere to go
    const all = [...TEAM, KOFI.name, LEAD.name].map((n) => id[n]);
    await add('First meeting', -75, 'Town hall', all, { came: [0, 1, 3, 4, 5, 6, 9, 10, 12, 13, 14, 15].map((i) => [all[i], false]) });
    await add('Welcome day', -105, 'Town hall', all, { came: [0, 3, 4, 6, 7, 8, 9, 13, 14].map((i) => [all[i], false]) });
    await open(page, '/events/#/events/stats/groups?semester=all', '.ev-trend svg');
    await expect(page.locator('[data-out] tbody .os-division-dot')).toHaveCount(5);
    // the four have the colors chosen on the CE Scope Map (Electrical's yellow with a darker edge); Business, without one, gets a spare one
    for (const [name, tone] of [['Electrical', 1], ['Business', 2], ['Aerostructures', 4], ['Vehicle Dynamics', 5], ['Powertrain', 6]]) {
      const line = page.locator(`.ev-trend a[aria-label^="${name}"]`).first().locator('..');
      await expect(line).toHaveClass(`pie-${tone}`);
      const color = await line.locator('circle').last().evaluate((c) => getComputedStyle(c).fill);
      await expect(page.locator('[data-out] tbody tr').filter({ hasText: name }).locator('.os-division-dot')).toHaveCSS('background-color', color);
    }
    await expect(page.locator('.ev-trend .is-edge')).toHaveCount(5);
    await shots(page, 'stats');
    await open(page, '/events/#/events/setup', '[data-add-cat]');
    await page.click('[data-add-cat]');
    const colors = await page.locator('#cat-color option').evaluateAll((all) => all.map((o) => o.value));
    expect(colors).toContain('blue');
    for (const c of ['green', 'amber', 'orange', 'red']) expect(colors).not.toContain(c);
    expect(problems).toEqual([]);
  });
});
