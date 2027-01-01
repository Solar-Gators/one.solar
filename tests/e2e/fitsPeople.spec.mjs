/**
 * Nothing cut off, squeezed or covered (tests/e2e/fits.mjs) in People, Solar Evals, Alumni, Events, GatorWire and the CE Scope Map,
 * from a phone to a wide screen, as an Admin, a lead and a member, with long names and long words. Fake backend only; everybody is
 * made up. SHOTS=folder saves pictures (with FITS=full, see fits.mjs); FITS_LOG=file writes down what's wrong instead of stopping at it.
 */
import { appendFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { open, pause, signUp, sql, watch } from './helpers.mjs';
import { clipCheck, FULL, goTo, once, test, widthsOf } from './fits.mjs';
import { demoProject } from '../support/gatorwire-demo.mjs';

const PASS = ['fits', 'fake', 'only', '5269'].join('-');
const ME = { name: 'Alexandria Montgomery-Featherstone', email: 'fits-me@ufl.edu', password: PASS };
const WIDTHS = [1920, 1600, 1440, 1280, 1024, 375];
/** The short run (fits.mjs): what was once broken, at a width where it was, and each app's main page. */
const SHORT = {
  'people-admin': [1280, 375], 'people-admin-az': [1280, 1024], 'person-admin': [1024], org: [1280, 1024], 'people-member': [1024],
  'evals-list': [1280, 1024], 'evals-summary': [1024], 'evals-assign': [1280, 1024], 'evals-setup': [1024, 375], 'evals-forms-edit': [1600], 'evals-letter': [1024], 'evals-lead-list': [1024],
  'events-all': [1280, 1024], 'events-event': [1280, 375], 'events-edit': [375], 'events-poll': [1024], 'events-poll-edit': [375], 'events-shifts': [1024, 375], 'events-shifts-settings': [375],
  'events-stats': [1280, 1024], 'events-stats-events': [1280, 1024], 'events-stats-groups': [1024], 'events-member-mine': [1024],
  'alumni-admin-home': [1280, 1024], 'alumni-manage-needs': [375], 'alumni-manage-contacts': [1024, 375], 'alumni-manage-updates-new': [375], 'alumni-visitor-need': [375],
  'wire-page': [1024], 'wire-board': [1280, 1024], 'wire-cars': [1024], 'wire-list': [1024],
  'scope-ce-map': [1024, 375], 'scope-ce-list': [1280], 'scope-ce-edit': [1024],
};
const PHONE_MENUS = ['events-event', 'evals-setup', 'scope-ce-map'];   // the short run opens a phone's menus only here, where one was wrong
const SEEN = [1600, 1280, 1024, 768, 375];   // the widths a picture is taken at
const DIVISIONS = {
  Aerostructures: ['Composite Shell Layup and Finishing', 'Aero'], 'Vehicle Dynamics': ['Suspension', 'Steering and Braking Systems'],
  Powertrain: ['Solar Array Lamination and Encapsulation', 'Battery', 'Motor'], Electrical: ['Telemetry', 'Low Voltage Distribution'], Business: ['Sponsorship and Outreach'],
};
const FIRST = ['Ada', 'Bartholomew', 'Clara', 'Diego', 'Edda', 'Femi', 'Guadalupe', 'Hugo', 'Isla', 'Juno', 'Kira', 'Lars', 'Maximiliana-Konstantina', 'Nils', 'Oona', 'Pia', 'Quin', 'Rosalind', 'Sven', 'Tam', 'Ulla', 'Vito', 'Wren', 'Xavier', 'Yara', 'Zed'];
const LAST = ['Arden', 'Featherstonehaugh-Papadopoulos', 'Kovac', 'Li', 'Montgomery'];
const NAMES = FIRST.map((f, i) => `${f} ${LAST[i % LAST.length]}`);
const LONG = 'Solar Array Lamination and Encapsulation workday, second try';

/** Made-up people in divisions, with leads and Chief Engineers. Gives their ids by name. */
async function crew(page) {
  await once(page, () => fillCrew(page));
  return Object.fromEntries((await sql(page, 'select id, full_name from profiles')).map((p) => [p.full_name, p.id]));
}
async function fillCrew(page) {
  await signUp(page, ME, ['member', 'admin']);
  for (const [i, [name, subs]] of Object.entries(DIVISIONS).entries()) {
    await sql(page, `insert into org_divisions (name, sort) values ($1, $2) on conflict do nothing`, [name, i]);
    for (const [k, s] of subs.entries()) await sql(page, `insert into org_subsystems (division_id, name, sort) select id, $2, $3 from org_divisions where name = $1`, [name, s, k]);
  }
  await sql(page, `insert into roles (key, label) values (eval_seed_key('subsystem_lead'), 'Subsystem Lead') on conflict do nothing`);
  // (lists, not one insert a person: the fake backend saves after each, and hundreds of them took longer than the pages)
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) select gen_random_uuid(), e, 'x', jsonb_build_object('full_name', n) from unnest($1::text[], $2::text[]) u(e, n)`,
    [NAMES.map((name) => `${name.toLowerCase().replace(/\W+/g, '.')}@ufl.edu`), NAMES]);
  const roles = NAMES.flatMap((name, i) => (i % 9 === 1 ? ['member', 'ce'] : i % 5 === 0 ? ['member', 'lead'] : ['member']).map((x) => [name, x]));
  await sql(page, `insert into profile_roles (user_id, role) select p.id, case when u.r = 'lead' then eval_seed_key('subsystem_lead') else u.r end from unnest($1::text[], $2::text[]) u(n, r) join profiles p on p.full_name = u.n on conflict do nothing`,
    [roles.map((x) => x[0]), roles.map((x) => x[1])]);
  await sql(page, `delete from profile_roles where role = 'guest'`);
  await sql(page, `update profiles set accepted_at = now()`);
  await sql(page, `insert into person_org (user_id, division_id, subsystem_id, main, leads) select p.id, s.division_id, s.id, true, exists (select 1 from profile_roles r where r.user_id = p.id and r.role = eval_seed_key('subsystem_lead'))
    from (select id, row_number() over (order by full_name) n from profiles) p join (select id, division_id, row_number() over (order by name) k, count(*) over () c from org_subsystems) s on s.k = p.n % s.c + 1`);
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), 'a.very.long.address.of.a.new.person@ufl.edu', 'x', '{"full_name": "Newcomer Waiting-To-Be-Accepted"}')`);
}
/** From now on the fake backend thinks this person is signed in; the next page opened is theirs. */
async function become(page, name) {
  const [who] = await sql(page, 'select u.id, u.email from auth.users u join profiles p on p.id = u.id where p.full_name = $1', [name]);
  await page.evaluate((u) => { const s = JSON.parse(localStorage.getItem('sg-orders-fake-session')); s.user = { ...s.user, ...u }; localStorage.setItem('sg-orders-fake-session', JSON.stringify(s)); }, who);
}

/** What the check says that is fine on purpose. */
const FINE = [
  (f) => f.what.includes('os-skip'),   // "Skip to the page" waits above the screen until Tab brings it
  (f) => /account-name|account-btn/.test(f.what),   // the side bar's own name: My account has it in full
  (f) => f.kind === 'a button on several lines' && f.what.includes('os-pstat'),   // a number with its words, made as a button
  (f) => f.kind === 'its own text is cut' && f.what.startsWith('input'),   // a box you type in: a long title moves along with the cursor
  (f) => f.kind === 'a button on several lines' && f.what.includes('ev-wk-press'),   // a day of the week with its events
  (f) => f.kind.startsWith('only reachable by scrolling') && /div\.tabs|sb-list/.test(f.more),   // a phone's row of tabs slides
  (f) => f.more.includes('btn-primary.btn-block') && f.kind === 'something lies over it',   // Alumni's "I can help" stays at the foot of a phone
  (f) => /button\.(lvb|ch-box|trk|sm-row|orgl-lead)/.test(f.what) && f.kind === 'a button on several lines',   // a score with its words, a box of the chart, a form in the list
];
/** The page as it is now, at every width. `skip`: more that is fine here, with the reason beside it. */
async function fits(page, name, { skip = [], widths = WIDTHS, menus = true, window = false } = {}) {
  const bad = [];
  const look = async (at, covers = window) => {   // covers: a menu or a window is open, and lies over the page on purpose
    // the phone's bar at the bottom lies over whatever is there: the page scrolls on under it
    await page.evaluate(() => { const b = document.querySelector('.os-tabs'); if (b) b.style.visibility = 'hidden'; });
    for (const f of await page.evaluate(clipCheck)) {
      if ([...FINE, ...skip].some((ok) => ok(f)) || (covers && f.kind === 'something lies over it')) continue;
      bad.push(`${name} @${at}: ${f.kind}: ${f.what} "${f.text}" ${f.more}`);
    }
  };
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: w < 700 ? 812 : 900 });
    await pause(page, 250);
    await page.evaluate(() => scrollTo(0, 0));
    await look(w);
    if (process.env.SHOTS && SEEN.includes(w)) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${w}.png`, fullPage: true });
    if (menus && (w === 1280 || ((FULL || PHONE_MENUS.includes(name)) && w === 375))) {   // every menu, opened in turn
      // one of each kind: the menu of the first row is the menu of the others
      const n = await page.evaluate(() => {
        const kinds = new Map();
        for (const s of document.querySelectorAll('details:not([open]) > summary')) if (s.checkVisibility()) kinds.set(`${s.className}|${s.parentElement.className}`, s);
        window.fitsMenus = [...kinds.values()];
        return window.fitsMenus.length;
      });
      for (let i = 0; i < n; i++) {
        await page.evaluate((k) => { const s = window.fitsMenus[k]; s.scrollIntoView({ block: 'center' }); s.click(); }, i);
        await pause(page, 150);
        await look(`${w} menu ${i}`, true);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${w}-menu${i}.png` });
        await page.evaluate((k) => { const s = window.fitsMenus[k]; if (s.parentElement.open) s.click(); }, i);
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  if (process.env.FITS_LOG) { appendFileSync(process.env.FITS_LOG, [...new Set(bad)].map((l) => `${l}\n`).join('')); return; }
  expect.soft([...new Set(bad)], name).toEqual([]);
}
/** One page after another; a page that can't be opened is said too. */
async function each(page, pages) {
  let from = null;
  for (const [name, path, landmark, act, options] of pages) {
    const widths = widthsOf(SHORT, name, options?.widths || WIDTHS), more = { ...options, widths };
    if (!widths.length) continue;
    try {
      await goTo(page, path, landmark, from);
      from = act ? null : path;
      await act?.();
      await fits(page, name, more);
    } catch (err) {
      if (!process.env.FITS_LOG) throw err;
      appendFileSync(process.env.FITS_LOG, `${name}: COULD NOT: ${String(err.message).slice(0, 400).replace(/\n/g, ' ')}\n`);
    }
  }
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(1_500_000);
  page.setDefaultTimeout(20_000);
  // DARK=1: the same check in dark, with the side bar folded
  if (process.env.DARK) await page.addInitScript((k) => { try { localStorage.setItem('theme', 'dark'); localStorage.setItem(k, '1'); } catch { /* about:blank */ } }, 'onesolar:side-mini');
});

test('fits: People', async ({ page }) => {
  await watch(page);
  const id = await crew(page);
  const lead = NAMES[0], member = NAMES[2];
  await each(page, [
    ['people-admin', '/people/#/people', '[data-user]'],
    ['people-admin-az', '/people/#/people', '[data-user]', () => page.click('[data-view="az"]')],
    ['people-admin-edit', '/people/#/people', '[data-user]', async () => { await page.locator('[data-edit]').first().click(); await expect(page.locator('.ppl-panel')).toBeVisible(); }, { menus: false, window: true }],
    ['person-admin', `/people/#/people/${id[NAMES[12]]}`, '#app h1'],
    ['person-me', `/people/#/people/${id[ME.name]}`, '#app h1'],
    ['org', '/admin/#/admin/org', '.orgl-row'],
  ]);
  await become(page, lead);
  await each(page, [['people-lead', '/people/#/people', '[data-user]'], ['person-lead', `/people/#/people/${id[member]}`, '#app h1']]);
  await become(page, member);
  await each(page, [['people-member', '/people/#/people', '[data-user]'], ['person-member', `/people/#/people/${id[NAMES[12]]}`, '#app h1']]);
});

const SEMESTER = (() => { const d = new Date(), m = d.getMonth(); return `${m <= 4 ? 'Spring' : m <= 6 ? 'Summer' : 'Fall'} ${d.getFullYear()}`; })();
const evalId = (n) => `00000000-0000-4000-8000-0000000f${String(n).padStart(4, '0')}`;
const selfEval = (page, n, who, name, ce, status, days = 5) => sql(page, `
  insert into evals (id, kind, status, rubric, answers, member_name, semester, division, subsystem, evaluator_id, member_id, subject_id, ce_id, type_id, type_settings, template_label, finalized_at)
  select $1, 'self', $2, $3, $4, $5, $6, 'Powertrain', 'Solar Array Lamination and Encapsulation', $7, $7, $7, $8, id, settings, 'Member eval · v1.0', case when $2 = 'draft' then null else now() - make_interval(days => $9) end from eval_types where id = 'member'`,
[evalId(n), status, { questions: ['What did you work on this semester, and what came of it?', 'What went well?', 'What was hard?'].map((text, i) => ({ id: `q${i}`, text, hint: 'A few sentences are enough.' })) }, { q0: 'The array. '.repeat(30) }, name, SEMESTER, who, ce, days]);
const evaluation = (page, n, who, name, by, status, { from = null, semester = SEMESTER, ratings = [4, 5, 3, 4, 2, 4] } = {}) => sql(page, `
  with t as (select id, label, rubric from eval_templates where track_id = 'master' order by created_at desc limit 1),
  c as (select jsonb_object_agg(x.c ->> 'id', $8::jsonb -> (x.n - 1)::int) filter (where $8::jsonb -> (x.n - 1)::int is not null) r from t, jsonb_path_query(t.rubric, '$.pages[*].criteria[*]') with ordinality x(c, n))
  insert into evals (id, kind, status, rubric, ratings, member_name, semester, division, subsystem, evaluator_id, member_id, subject_id, self_eval_id, type_id, type_settings, template_id, template_label, shared_at, finalized_at)
  select $1, 'ce', $2, t.rubric, coalesce(c.r, '{}'), $3, $4, 'Powertrain', 'Solar Array Lamination and Encapsulation', $5, $6, $6, $7, 'member', y.settings, t.id, 'Member eval · ' || t.label, case when $2 = 'shared' then now() end, now() from t, c, eval_types y where y.id = 'member'`,
[evalId(n), status, name, semester, by, who, from, JSON.stringify(ratings)]);

test('fits: Evals', async ({ page }) => {
  await watch(page);
  const id = await crew(page), me = id[ME.name], paper = { skip: [(f) => f.kind === 'only reachable by scrolling sideways'] }, wide = { skip: [(f) => /hwrap/.test(f.more)] };   // the paper form keeps its width
  await sql(page, `insert into profile_roles (user_id, role) values ($1, 'ce') on conflict do nothing`, [me]);
  for (let i = 0; i < 12; i++) {
    const n = NAMES[i], who = id[n];
    await selfEval(page, 100 + i, who, n, me, i === 2 ? 'draft' : 'final', i * 3);
    if (i > 3) await evaluation(page, 200 + i, who, n, me, ['draft', 'final', 'shared'][i % 3], { from: evalId(100 + i) });
  }
  const shared = NAMES[12];
  await selfEval(page, 112, id[shared], shared, me, 'final');
  await evaluation(page, 212, id[shared], shared, me, 'shared', { from: evalId(112) });
  await evaluation(page, 312, id[shared], shared, me, 'shared', { semester: SEMESTER.replace(/\d+/, (y) => y - 1), ratings: [3, 4, 3, 4, 3, 4] });
  const at = (h) => `/evals/?fake#/${h}`;
  await each(page, [
    ['evals-list', at('evals'), '#main .tb'],
    ['evals-writing', at(`evals/${evalId(206)}`), '#main .ev-write', null, paper],
    ['evals-finished', at(`evals/${evalId(207)}`), '#main .ev-top', null, paper],
    ['evals-self-read', at(`evals/${evalId(107)}`), '#main .ev-top'],
    ['evals-summary', at('summary'), '#main .tb', null, wide],
    ['evals-summary-evals', at('summary/evals'), '#main .tb', null, wide],
    ['evals-assign', at('assign'), '#main .tb'],
    ['evals-setup', at('setup'), '#main .tb'],
    ['evals-setup-member', at('setup/member'), '#main .tb'],
    ['evals-forms', at('rubrics/master'), '#main .tb', null, paper],
    ['evals-forms-edit', at('rubrics/master'), '#main .tb', () => page.locator('#main [data-act="startFrom"]').first().click(), paper],
    ['evals-questions', at('questions'), '#main .tb'],
    ['evals-meeting', at('evals'), '#main .tb', () => page.getByRole('button', { name: 'Set a meeting' }).first().click(), { ...paper, menus: false, window: true }],
    ['evals-new', at('evals'), '#main .tb', () => page.getByRole('button', { name: 'New evaluation' }).first().click(), { menus: false, window: true }],
  ]);
  await become(page, shared);
  await each(page, [['evals-member-list', at('evals'), '#main .tb'], ['evals-letter', at(`evals/${evalId(212)}`), '.ev-letter', null, paper], ['evals-member-forms', at('rubrics/master'), '#main .tb', null, paper]]);
  await become(page, NAMES[2]);
  await each(page, [['evals-self-list', at('evals'), '#main .tb'], ['evals-self-writing', at(`evals/${evalId(102)}`), '#main .ev-write']]);
  await become(page, NAMES[20]);
  await each(page, [['evals-lead-list', at('evals'), '#main .tb'], ['evals-new-list', at('evals'), '#main .tb']]);
});

test('fits: Events', async ({ page }) => {
  await watch(page);
  const id = await crew(page), me = id[ME.name], team = NAMES.map((n) => id[n]), kofi = NAMES[12];
  const rpc = (name, args) => page.evaluate(async ([n, a]) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const { data, error } = await supabase.rpc(n, a);
    if (error) throw new Error(`${n}: ${error.message}`);
    return data;
  }, [name, args]);
  const add = async (title, days, category, { host = me, place = 'NEB lab 112, behind the machine shop', answers = {}, came = [], hour = 10 } = {}) => {
    const [row] = await sql(page, `insert into ev_events (title, category_id, starts_at, ends_at, location, notes, invite, ask_rsvp, host_id, created_by)
      values ($1, (select id from ev_categories where name = $2), date_trunc('day', now()) + make_interval(days => $3, hours => $4), date_trunc('day', now()) + make_interval(days => $3, hours => $4 + 3), $5, 'Bring gloves. Lunch is there.', $6, true, $7, $7) returning id`,
    [title, category, days, hour + 5, place, { people: [...team, me] }, host]);
    await sql(page, 'insert into ev_invitees (event_id, user_id) select $1, unnest($2::uuid[]) on conflict do nothing', [row.id, [...team, me]]);
    const said = Object.entries(answers).flatMap(([answer, who]) => who.map((w) => [w, answer]));
    if (said.length) await sql(page, `insert into ev_rsvps (event_id, user_id, answer, note) select $1, who, a, case when a = 'no' then 'An exam at the same time, sorry. I can come for the last hour.' else '' end from unnest($2::uuid[], $3::text[]) u(who, a)`, [row.id, said.map((x) => x[0]), said.map((x) => x[1])]);
    if (came.length) await sql(page, `insert into ev_attendance (event_id, user_id, how, late) select $1, who, 'code', late from unnest($2::uuid[], $3::boolean[]) u(who, late) on conflict do nothing`, [row.id, came.map((c) => c[0]), came.map((c) => c[1])]);
    return row.id;
  };
  const soon = await add(LONG, 1, 'Workday', { answers: { yes: team.slice(0, 9), maybe: [team[13]], no: team.slice(14, 17) } });
  await add('Module 5 pull test with the laminator', 1, 'Testing day', { hour: 15 });
  await add('Outreach at the elementary school', 5, 'Outreach', { answers: { yes: [me, id[kofi]] } });
  const now = await add('Shop night', 0, 'Workday', { hour: new Date().getUTCHours() - 6 });
  await sql(page, 'update ev_events set starts_at = now() - interval \'20 minutes\', ends_at = now() + interval \'2 hours\', checkin_open = true, checkin_opened_at = now() where id = $1', [now]);
  await sql(page, `insert into ev_attendance (event_id, user_id, how, late) select $1, unnest($2::uuid[]), 'code', false`, [now, team.slice(0, 5)]);
  let past;
  for (let i = 1; i <= 14; i++) past = await add(i % 3 ? `Past workday ${i}` : `${LONG} ${i}`, -i * 5, i % 2 ? 'Workday' : 'Town hall', { came: team.filter((_, k) => (k + i) % 4).map((u, k) => [u, k % 5 === 0]), answers: { yes: team.slice(0, 8) } });
  const pollId = (await sql(page, `insert into ev_polls (title, host_id, invite, grid, dates, day_start, day_end, slot_min, length_min, created_by) values ($1, $2, $3, 'times', array(select current_date + g from generate_series(3, 9) g), 540, 1200, 30, 60, $2) returning id`, [`When can we meet: ${LONG}`, me, { people: [...team, me] }]))[0].id;
  await sql(page, 'insert into ev_poll_invitees (poll_id, user_id) select $1, unnest($2::uuid[])', [pollId, [...team, me]]);
  const sched = (await sql(page, `insert into ev_schedules (title, notes, location, host_id, invite, status, created_by) values ($1, 'Two people each time.', 'Shop', $2, $3, 'published', $2) returning id`, [`Shop shifts: ${LONG}`, me, { people: [...team, me] }]))[0].id;
  await sql(page, 'insert into ev_schedule_invitees (schedule_id, user_id) select $1, unnest($2::uuid[])', [sched, [...team, me]]);
  for (let i = 1; i <= 8; i++) {
    const e = await add('Shop shift', i, 'Workday', { hour: 18 });
    await sql(page, `update ev_events set kind = 'shift', schedule_id = $2, shift_label = 'Evening shift with the laminator' where id = $1`, [e, sched]);
    for (const [k, name] of ['Shift lead and key holder', 'Helper'].entries()) {
      const [r] = await sql(page, 'insert into ev_shift_roles (event_id, name, min_people, max_people, sort) values ($1, $2, 1, 2, $3) returning id', [e, name, k]);
      if (i % 3) await sql(page, `insert into ev_commitments (schedule_id, event_id, role_id, user_id, status, source) values ($1, $2, $3, $4, 'confirmed', 'signup')`, [sched, e, r.id, k ? team[(i + 12) % 26] : id[kofi]]);
    }
  }
  const token = await rpc('ev_link', { p_event: soon }).catch(() => null);
  const at = (h) => `/events/#/events${h}`, head = '.ev-head, .page-header h1';
  await each(page, [
    ['events-mine', at(''), head], ['events-all', at('/all'), head], ['events-event', at(`/e/${soon}`), head], ['events-running', at(`/e/${now}`), head],
    ['events-past', at(`/e/${past}`), head], ['events-log', at(`/e/${soon}/log`), head], ['events-edit', at(`/e/${soon}/edit`), '.ev-form'], ['events-new', at('/new'), '.ev-form'],
    ['events-screen', at(`/e/${now}/screen`), 'main svg'], ['events-checkin', at(`/checkin/${now}`), 'main'],
    ['events-poll', at(`/poll/${pollId}`), head], ['events-poll-new', at('/poll/new'), '.ev-poll-form'], ['events-poll-edit', at(`/poll/${pollId}/edit`), '.ev-poll-form'],
    ['events-shifts', at(`/s/${sched}`), head], ['events-shifts-sheet', at(`/s/${sched}/sheet`), head], ['events-shifts-people', at(`/s/${sched}/people`), head],
    ['events-shifts-log', at(`/s/${sched}/log`), head], ['events-shifts-settings', at(`/s/${sched}/settings`), '.ev-form'], ['events-shifts-new', at('/schedule/new'), '.ev-form'],
    ['events-stats', at('/stats'), head], ['events-stats-events', at('/stats/events'), head], ['events-stats-groups', at('/stats/groups'), head],
    ['events-stats-person', at(`/stats/person/${id[kofi]}`), head], ['events-setup', at('/setup'), head],
    ...(token ? [['events-join', at(`/join/${token.token || token}`), 'main']] : []),
  ]);
  await become(page, kofi);
  await each(page, [
    ['events-member-mine', at(''), head], ['events-member-all', at('/all'), head], ['events-member-event', at(`/e/${soon}`), head], ['events-member-checkin', at(`/checkin/${now}`), 'main'],
    ['events-member-poll', at(`/poll/${pollId}`), head], ['events-member-shifts', at(`/s/${sched}`), head], ['events-member-sheet', at(`/s/${sched}/sheet`), head],
  ]);
  await become(page, NAMES[0]);
  await each(page, [['events-lead-mine', at(''), head], ['events-lead-all', at('/all'), head], ['events-lead-event', at(`/e/${soon}`), head]]);
});

test('fits: the shift sheet has its days side by side', async ({ page }) => {
  test.setTimeout(150_000);
  await watch(page);
  const id = await crew(page), me = id[ME.name], team = NAMES.map((n) => id[n]), kofi = NAMES[12];
  const sched = (await sql(page, `insert into ev_schedules (title, notes, location, host_id, invite, status, created_by) values ('Shop week', '', 'Shop', $1, $2, 'published', $1) returning id`, [me, { people: [...team, me] }]))[0].id;
  await sql(page, 'insert into ev_schedule_invitees (schedule_id, user_id) select $1, unnest($2::uuid[])', [sched, [...team, me]]);
  /** One shift: roles are [name, most people, who has it]. */
  const shift = async (day, hour, label, roles) => {
    const [e] = await sql(page, `insert into ev_events (title, category_id, starts_at, ends_at, location, invite, ask_rsvp, host_id, created_by, kind, schedule_id, shift_label)
      values ('Shop shift', (select id from ev_categories where name = 'Workday'), date_trunc('day', now()) + make_interval(days => $1, hours => $2), date_trunc('day', now()) + make_interval(days => $1, hours => $2 + 2), 'NEB lab 112, behind the machine shop', $3, true, $4, $4, 'shift', $5, $6) returning id`,
    [day, hour, { people: [...team, me] }, me, sched, label]);
    for (const [k, [name, most, who]] of roles.entries()) {
      const [r] = await sql(page, 'insert into ev_shift_roles (event_id, name, min_people, max_people, sort) values ($1, $2, 1, $3, $4) returning id', [e.id, name, most, k]);
      if (who.length) await sql(page, `insert into ev_commitments (schedule_id, event_id, role_id, user_id, status, source) select $1, $2, $3, unnest($4::uuid[]), 'confirmed', 'signup'`, [sched, e.id, r.id, who]);
    }
  };
  await shift(1, 15, 'Morning', [['Shift lead and key holder', 1, [id[kofi]]], ['Helper', 2, team.slice(0, 2)]]);   // mine
  await shift(2, 15, 'Morning', [['Lead', 1, [team[3]]], ['Helper', 2, team.slice(4, 6)]]);   // no free place
  await shift(3, 13, 'Morning', [['Lead', 1, []], ['Helper', 2, []]]);   // three shifts on one day
  await shift(3, 16, 'Afternoon', [['Helper', 3, [team[6]]]]);
  await shift(3, 19, 'Evening shift with the laminator', [['Helper', 3, []]]);
  await shift(4, 15, 'Lamination', [['Array Lamination and Encapsulation lead', 1, [team[1]]], ['Machinist', 2, []], ['Driver', 1, [team[7]]], ['Safety watch', 2, []], ['Donaudampfschifffahrtsgesellschaftskapt', 3, team.slice(8, 11)]]);
  for (const d of [5, 6, 7, 8]) await shift(d, 15, 'Morning', [['Helper', 2, d % 2 ? [team[d + 8]] : []]]);

  const sheet = `/events/#/events/s/${sched}/sheet`;
  /** Where each day stands: its row, how wide it is, and whether its shifts are under each other. */
  const days = () => page.locator('.ev-days > div').evaluateAll((all) => all.map((d) => {
    const r = d.getBoundingClientRect(), cards = [...d.querySelectorAll('.ev-sheet-card')].map((c) => c.getBoundingClientRect());
    return { top: Math.round(r.top), left: Math.round(r.left), cards: cards.length, under: cards.every((c, i) => !i || (c.top >= cards[i - 1].bottom && Math.abs(c.left - cards[i - 1].left) < 1)) };
  }));
  for (const [who, name] of [['organizer', ME.name], ['member', kofi]]) {
    await become(page, name);
    await goTo(page, sheet, '.ev-days', null);
    for (const [width, across] of [[1920, 4], [1440, 4], [1280, 4], [1024, 3], [375, 1]]) {
      await page.setViewportSize({ width, height: width < 700 ? 812 : 900 });
      await pause(page, 250);
      const seen = await days(), at = `${who} at ${width}`;
      expect(seen.map((d) => d.cards), at).toEqual([1, 1, 3, 1, 1, 1, 1, 1]);
      expect(seen.every((d) => d.under), `${at}: shifts of one day under each other`).toBe(true);
      // in reading order: so many in a row from left to right, then the next row
      for (const [i, d] of seen.entries()) {
        if (i % across) expect(d.top === seen[i - 1].top && d.left > seen[i - 1].left, `${at}: day ${i + 1} is beside day ${i}`).toBe(true);
        else if (i) expect(d.top > seen[i - 1].top && d.left === seen[0].left, `${at}: day ${i + 1} starts a row`).toBe(true);
      }
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/shift-days-${who}-${width}.png`, fullPage: true });
    }
    await fits(page, `shift-days-${who}`, { widths: [1440, 1280, 1024, 375], menus: false });
    if (process.env.SHOTS) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
      await pause(page, 250);
      await page.screenshot({ path: `${process.env.SHOTS}/shift-days-${who}-1440-dark.png`, fullPage: true });
    }
  }
  // a short day is as tall as what is in it, not as the longest one beside it
  await page.setViewportSize({ width: 1280, height: 900 });
  const tall = await page.locator('.ev-sheet-card').evaluateAll((all) => all.map((c) => c.getBoundingClientRect().height));
  expect(tall[1]).toBeLessThan(tall[5]);
});

test('fits: Alumni', async ({ page }) => {
  await watch(page);
  const at = (h = '') => `/sgaa/?fake#/${h}`;
  await each(page, [['alumni-nothing', at(), '.hero'], ['alumni-nothing-needs', at('needs'), 'main h1']]);
  const id = await crew(page);
  await sql(page, `insert into sgaa_contacts (user_id, title, blurb, topics) values ($1, 'Business Coordinator and Sponsorship Lead', 'Sponsorships, giving and visits to the shop', array['Sponsorship and giving', 'Travel']), ($2, 'Chief Engineer', 'Anything on the car', array['Engineering'])`, [id[ME.name], id[NAMES[12]]]);
  await sql(page, `insert into sgaa_needs (title, summary, body, why, kind, subsystem, missing, cost_estimate, quantity, needed_by, urgency, status, outcome, met_note, met_at, sort, contact_id) select v.*, (select id from sgaa_contacts limit 1) from (values
    ('Two hours in a wind tunnel before the composite shell is cut for good', 'Two hours before the shell is cut.', 'We need **two hours**.', 'So the shell is right.', 'expertise', 'Composite Shell Layup and Finishing', 'A contact at a lab', null::numeric, '', current_date + 40, 'normal', 'open', '', '', null::timestamptz, 1),
    ('Cell holders', 'Our printers can not run this plastic.', '', '', 'parts', 'Solar Array Lamination and Encapsulation', '', 12345.67, '2,400 pieces, in boxes of 120', current_date + 2, 'high', 'open', '', '', null, 2),
    ('Travel money', 'Hotel and fuel.', '', '', 'money', '', '', 4200, '', null, 'normal', 'open', '', '', null, 3),
    ('Ratchet straps for the trailer', 'For the trailer.', '', '', 'parts', 'Trailer', '', null, '', null, 'normal', 'met', 'helped', 'Six arrived.', now(), 4)) v(a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p)`);
  await sql(page, `update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
  await sql(page, `insert into sgaa_updates (title, body, published, author_name) values ('The chassis is welded and the composite shell is ready for its second coat', 'Done. '||repeat('A lot of work went into it. ', 20), true, 'Maximiliana-Konstantina Featherstonehaugh-Papadopoulos')`);
  await sql(page, `insert into sgaa_events (title, body, location, starts_at, ends_at, capacity, published) values ('Alumni night and a look at the composite shell', 'Food is there.', 'Reitz Union, Grand Ballroom, second floor', now() + interval '20 days', now() + interval '20 days 3 hours', 120, true)`);
  for (const [i, status] of [[3, 'alum'], [4, 'alum'], [5, 'pending'], [6, 'pending']]) await sql(page, `insert into sgaa_alumni (user_id, status, grad_year, major, employer, job_title, city, linkedin, mentor_topics, bio, team_roles, listed, request_note, requested_at) values ($1, $2, 2019, 'Aerospace and Mechanical Engineering', 'A Very Large Aerospace Company of Florida', 'Senior Composite Structures Engineer', 'Jacksonville, Florida', 'https://www.linkedin.com/in/made-up-person-with-a-long-address', 'Composites, interviews', 'I led the shell.', 'Aerostructures Chief Engineer, 2017 to 2019', true, 'I built the 2018 car.', now())`, [id[NAMES[i]], status]);
  for (const i of [3, 4]) { await sql(page, 'delete from profile_roles where user_id = $1', [id[NAMES[i]]]); await sql(page, `insert into profile_roles (user_id, role) values ($1, 'alumni') on conflict do nothing`, [id[NAMES[i]]]); }
  await open(page, '/projects/#/projects', '#app h1');   // a Workbench item, for "Show alumni"
  const item = await page.evaluate(async (title) => {
    const { supabase } = await import('/orders/js/supabase.js');
    const call = async (f, a) => { const { data, error } = await supabase.rpc(f, a); if (error) throw new Error(error.message); return data; };
    const space = await call('pm_save_project', { p_id: null, p: { key: 'ASK', name: 'Array work' } });
    const [type] = await window.fakeSql('select id from pm_types where project_id = $1 order by sort limit 1', [space.id]);
    return (await call('pm_create_item', { p_op: crypto.randomUUID(), p: { project_id: space.id, type_id: type.id, title, description: 'It folds flat in ten seconds. It weighs half as much.' } })).id;
  }, LONG);
  const need = (await sql(page, `select id from sgaa_needs order by sort limit 1`))[0].id;
  await sql(page, `insert into sgaa_messages (from_id, from_name, from_email, to_id, to_name, need_id, need_title, subject, body) select $1, $2, 'made.up@ufl.edu', $3, $4, id, title, 'About the tunnel', repeat('I know somebody there. ', 12) from sgaa_needs where sort = 1`, [id[NAMES[12]], NAMES[12], id[ME.name], ME.name]);
  await sql(page, `insert into sgaa_offers (need_id, name, email, kind, amount, detail, note, state, confirmed_at) values ($1, 'Guadalupe Featherstonehaugh-Papadopoulos', 'guadalupe.featherstonehaugh.papadopoulos@example.com', 'intro', null, 'Somebody at the lab in Jacksonville, who owes me a favor', 'Call me.', 'new', now())`, [need]).catch((e) => process.env.FITS_LOG && appendFileSync(process.env.FITS_LOG, `offer: ${e.message.slice(0, 200)}\n`));
  const everyone = (who) => [['home', '', 'main h1'], ['needs', 'needs', '.need-card'], ['need', `need/${need}`, 'main h1'], ['offer', `offer/${need}`, 'main'], ['help', 'help', '.contacts'], ['updates', 'updates', '.update'], ['events', 'events', '.event'], ['join', 'join', 'main'], ['directory', 'directory', 'main'], ['messages', 'messages', 'main'], ['profile', 'profile', 'main'], ['show', `show/${item}`, 'main h1']]
    .map(([n, h, l]) => [`alumni-${who}-${n}`, at(h), l]);
  await each(page, [...everyone('admin'), ...['needs', 'needs/new', `needs/${need}`, 'updates', 'updates/new', 'events', 'events/new', 'contacts', 'contacts/new', 'pages', 'alumni'].map((m) => [`alumni-manage-${m.replace(/\W.*/, '')}${/new/.test(m) ? '-new' : /\//.test(m) ? '-one' : ''}`, at(`manage/${m}`), 'main .tabs'])]);
  await become(page, NAMES[12]);
  await each(page, everyone('member').filter(([n]) => /home|need|events|directory|help/.test(n)));
  await page.evaluate(() => localStorage.removeItem('sg-orders-fake-session'));
  await each(page, everyone('visitor').filter(([n]) => !/directory|messages|profile|show/.test(n)));
});

test('fits: GatorWire', async ({ page }) => {
  await watch(page);
  await crew(page);
  await sql(page, `update app_settings set value = jsonb_build_object('divisions', (select jsonb_agg(id) from org_divisions where name = 'Electrical')) where key = 'gatorwire'`);
  await sql(page, `select gw_start('Demo Car 5 with a rather long name', null, 'file', null, $2) from (select set_config('request.jwt.claim.sub', (select id::text from profiles where full_name = $1), false)) who`, [ME.name, JSON.stringify(demoProject())]);
  const drawing = { menus: false, widths: [...WIDTHS, 768], skip: [(f) => /diagram|architecture|ce-board/.test(f.more + f.what)] };   // the drawing itself may scroll
  const click = (sel) => page.locator(sel).first().click();
  const part = () => click('.diagram-paper g[data-cell-id="cell-J-001"]');
  const press = (name) => page.getByRole('button', { name }).first().click();
  const wide = { ...drawing, window: true };
  await each(page, [
    ['wire-page', '/gatorwire/', '.studio-shell', null, drawing],
    ['wire-file', '/gatorwire/', '.diagram-paper', () => press('File'), wide],
    ['wire-panel', '/gatorwire/', '.diagram-paper', part, wide],
    ['wire-board', '/gatorwire/', '.diagram-paper', async () => { await part(); await press('Open pins and wires'); }, wide],
    ['wire-list', '/gatorwire/', '.diagram-paper', () => press(/Parts & wires/), wide],
    ['wire-legend', '/gatorwire/', '.diagram-paper', () => press(/How this works/), wide],
    ['wire-cars', '/gatorwire/', '.gwt-car', () => click('.gwt-car'), wide],
    ['wire-state', '/gatorwire/', '.gwt-state', () => click('.gwt-state'), wide],
    ['wire-access', '/gatorwire/', '.gwt-state', async () => { await click('.gwt-state'); await page.locator('.gwt-window').getByRole('button', { name: 'Who can edit' }).click(); }, wide],
    ['wire-versions', '/gatorwire/', '.gwt-state', async () => { await click('.gwt-state'); await page.locator('.gwt-window').getByRole('button', { name: 'Older versions' }).click(); }, wide],
  ]);
  await become(page, NAMES[12]);
  await each(page, [['wire-member', '/gatorwire/', '.diagram-paper', part, wide]]);
});

test('fits: Scope map', async ({ page }) => {
  await watch(page);
  await crew(page);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'ce' from profiles where full_name = $1 on conflict do nothing`, [ME.name]);
  const map = { skip: [(f) => /sm-scroll/.test(f.more)] };   // the map slides sideways, and says so
  const topic = () => expect(page.locator('.sm-peek')).toBeVisible();
  const pages = (who) => [
    [`scope-${who}-map`, '/scope-map/#/scope/map', '.sm-chip', null, map], [`scope-${who}-topic`, '/scope-map/#/scope/map?topic=solar-array', '.sm-chip', topic, { ...map, menus: false, window: true }],
    [`scope-${who}-list`, '/scope-map/#/scope/list', '.page-header'], [`scope-${who}-rules`, '/scope-map/#/scope/rules', '.page-header'], [`scope-${who}-changes`, '/scope-map/#/scope/changes', '.page-header'], [`scope-${who}-old`, '/scope-map/#/scope/old', '.page-header'],
  ];
  await each(page, [...pages('ce'), ['scope-ce-edit', '/scope-map/#/scope/map?topic=solar-array', '.sm-peek', () => page.locator('.sm-peek').getByRole('button', { name: 'Edit', exact: true }).click(), { ...map, menus: false, window: true }]]);
  await become(page, NAMES[12]);
  await each(page, pages('member'));
});
