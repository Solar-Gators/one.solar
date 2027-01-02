/**
 * Solar Evals at a glance, on the page: your own self-eval's card and its steps, an evaluator's queue, and your own scores as a
 * picture. Evals are private, so most of this is about what someone does NOT get to see. Fake backend only; everybody here is
 * made up. The parts on their own: tests/evalPictures.test.mjs. With SHOTS=<folder> it also saves pictures.
 */
import { test, expect } from '@playwright/test';
import { answer, open, pause, signUp, sql, watch } from './helpers.mjs';

const id = (n) => `00000000-0000-4000-8000-0000000e${String(n).padStart(4, '0')}`;
const uid = (n) => `00000000-0000-0000-0000-0000000e${String(n).padStart(4, '0')}`;
const AVERY = uid(1);
const PASS = ['evals', 'fake', 'only', '4407'].join('-');
const SEMESTER = (() => { const d = new Date(), m = d.getMonth(); return `${m <= 4 ? 'Spring' : m <= 6 ? 'Summer' : 'Fall'} ${d.getFullYear()}`; })();
const LAST = SEMESTER.replace(/\d+/, (y) => y - 1);

async function setUp(page, me, roles) {
  await signUp(page, { ...me, password: PASS }, roles);
  await sql(page, 'update profiles set accepted_at = now() where email = $1', [me.email]);
  await person(page, 1, 'Avery Abbott', 'ce');
  await sql(page, `with d as (insert into org_divisions (name, sort) values ('Electrical', 1), ('Business', 2) returning id, name)
    update scope_records r set body = r.body || jsonb_build_object('division', d.id::text) from d where r.kind = 'division' and (r.id, d.name) in (('electrical', 'Electrical'), ('vd', 'Business'))`);
  return (await sql(page, 'select id from profiles where email = $1', [me.email]))[0].id;
}
async function person(page, n, name, role = 'member') {
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, 'x', $3)`, [uid(n), `fake-${n}@ufl.edu`, { full_name: name }]);
  await sql(page, 'delete from profile_roles where user_id = $1', [uid(n)]);
  await sql(page, 'insert into profile_roles (user_id, role) values ($1, $2)', [uid(n), role]);
  return uid(n);
}
const QUESTIONS = ['What did you work on?', 'What went well?', 'What was hard?', 'What do you want to learn?', 'What would help you?'].map((text, i) => ({ id: `q${i}`, text, hint: '' }));
/** A self-eval. days: how long ago it was sent in. */
const self = (page, n, who, name, { ce = AVERY, status = 'final', answers = {}, semester = SEMESTER, days = 5, place = ['Electrical', 'Battery'], meeting = null } = {}) => sql(page, `
  insert into evals (id, kind, status, rubric, answers, member_name, semester, division, subsystem, evaluator_id, member_id, subject_id, ce_id, type_id, type_settings, template_label, finalized_at, meeting_at)
  select $1, 'self', $2, $3, $4, $5, $6, $7, $8, $9, $9, $9, $10, id, settings, 'Member eval · v1.0', case when $2 = 'draft' then null else now() - make_interval(days => $11) end, $12 from eval_types where id = 'member'`,
[id(n), status, { questions: QUESTIONS }, answers, name, semester, ...place, who, ce, days, meeting]);
/** The evaluation. ratings: one number for each criterion, in the form's order. */
const evaluation = (page, n, who, name, { by = AVERY, status, from = null, semester = SEMESTER, ratings = [], meeting = null, rename = null, comments = '' } = {}) => sql(page, `
  with t as (select id, label, rubric from eval_templates where track_id = 'master' order by created_at desc limit 1),
  c as (select jsonb_object_agg(x.c ->> 'id', $8::jsonb -> (x.n - 1)::int) filter (where $8::jsonb -> (x.n - 1)::int is not null) r
        from t, jsonb_path_query(t.rubric, '$.pages[*].criteria[*]') with ordinality x(c, n))
  insert into evals (id, kind, status, rubric, ratings, member_name, semester, division, subsystem, evaluator_id, member_id, subject_id, self_eval_id, type_id, type_settings, template_id, template_label, meeting_at, shared_at, finalized_at, member_comments)
  select $1, 'ce', $2, case when $10::text is null then t.rubric else jsonb_set(t.rubric, '{pages,0,criteria,0,name}', to_jsonb($10::text)) end, coalesce(c.r, '{}'), $3, $4, 'Electrical', 'Battery', $5, $6, $6, $7, 'member',
    y.settings, t.id, 'Member eval · ' || t.label, $9, case when $2 = 'shared' then now() end, now(), $11 from t, c, eval_types y where y.id = 'member'`,
[id(n), status, name, semester, by, who, from, JSON.stringify(ratings), meeting, rename, comments]);

const list = async (page) => { await page.goto('about:blank'); await open(page, '/evals/?fake#/evals', '#main .tb'); };
const card = (page) => page.locator('[data-self-card]');
const steps = (page) => card(page).locator('.os-step').evaluateAll((l) => l.map((x) => `${x.querySelector('.os-step-name').textContent}: ${x.className.match(/is-(\w+)/)[1]}`));
async function shot(page, name) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  for (const [suffix, size, theme] of [['', [1280, 900], 'light'], ['-dark', [1280, 900], 'dark'], ['-phone', [390, 844], 'light']]) {
    await page.setViewportSize({ width: size[0], height: size[1] });
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; scrollTo(0, 0); }, theme);
    await pause(page, 350);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}${suffix}.png`, fullPage: suffix === '-phone' });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
}

test("a member's own self-eval: what's left and what comes next, and never how far their evaluation is", async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  const me = await setUp(page, { name: 'Mo Member', email: 'mo-pictures@ufl.edu' }, ['member']);

  // nothing yet: one button, in the middle, and nothing about what they may not see
  await list(page);
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('.empty')).toContainText('Start with your self-evaluation');
  await expect(page.locator('[data-act="newSelf"]')).toHaveCount(1);
  await expect(page.locator('.os-create-btn')).toHaveText('Create');
  await expect(page.locator('.ev-rest, #main .tb .meta')).toHaveCount(0);

  // a draft: 3 of 5, Continue, no second "fill out", no filters
  await self(page, 1, me, 'Mo Member', { status: 'draft', answers: { q0: 'A', q1: 'B', q2: 'C' } });
  await list(page);
  await expect(card(page)).toContainText('Finish your self-eval');
  await expect(card(page).locator('.os-ring')).toHaveAttribute('aria-label', '3 of 5 questions answered');
  await expect(card(page)).toContainText('2 questions left');
  await expect(card(page)).toContainText('Only you can see it until you submit');
  expect(await steps(page)).toEqual(['You write: now', 'Avery writes: next', 'You meet: next', 'Shared with you: next']);
  await expect(page.locator('#fQ, .ev-queue, .ev-rows, [data-act="newSelf"]')).toHaveCount(0);
  await expect(page.locator('#main .tb')).not.toContainText('permission');   // what they may not see is a line of its own, under the list
  await expect(page.locator('.ev-none')).toContainText('None yet. Once Avery shares one with you');
  await expect(page.locator('.ev-none + .ev-rest')).toHaveText("You don't have permission to view other evaluations. If you think you should, ask an Admin.");
  await shot(page, 'mp-04-draft');
  // what is typed counts as soon as they are back on the list
  await card(page).getByRole('link', { name: 'Continue' }).click();
  await page.locator('.qa .rt-area').nth(3).click();
  await page.keyboard.type('CAD for the canopy');
  await page.goto('/evals/?fake#/evals');
  await expect(card(page)).toContainText('1 question left');

  // sent in: the page is the same to the letter whether Avery has not started, has a draft, or has finished it
  await sql(page, `update evals set status = 'final', finalized_at = now() where id = $1`, [id(1)]);
  const seen = {};
  for (const status of ['', 'draft', 'final']) {
    await sql(page, 'delete from evals where id = $1', [id(2)]);
    if (status) await evaluation(page, 2, me, 'Mo Member', { status, from: id(1), ratings: [2, 2, 2] });
    await list(page);
    await expect(card(page)).toContainText('You sent in your self-eval');
    seen[status || 'not started'] = await page.locator('#main').innerHTML();
  }
  expect(seen.draft).toBe(seen['not started']);
  expect(seen.final).toBe(seen['not started']);
  expect(await steps(page)).toEqual(['You write: past', 'Avery writes: now', 'You meet: next', 'Shared with you: next']);
  await expect(card(page).locator('.btn-primary')).toHaveCount(0);
  await shot(page, 'mp-04-sent');

  // shared: they can read it, and only now is it said
  await sql(page, `update evals set status = 'shared', shared_at = now() where id = $1`, [id(2)]);
  await list(page);
  await expect(card(page)).toContainText("Avery's eval of you is ready");
  await shot(page, 'mp-04-ready');
  await card(page).getByRole('link', { name: 'Read it' }).click();
  await expect(page.locator('.ev-scores')).toBeVisible();
  expect(problems).toEqual([]);
});

test('an Admin who can open every eval is told no more about their own than anyone else', async ({ page }) => {
  test.setTimeout(120000);
  const problems = await watch(page);
  const me = await setUp(page, { name: 'Ada Admin', email: 'ada-pictures@ufl.edu' }, ['member', 'admin']);
  await self(page, 1, me, 'Ada Admin');
  await list(page);
  const before = await card(page).innerHTML();
  await expect(page.locator('.ev-rest')).toHaveCount(0);   // they see all of them, so there is nothing to ask for
  await evaluation(page, 2, me, 'Ada Admin', { status: 'final', from: id(1), ratings: [2, 2, 2] });
  // and somebody else's queue isn't theirs, though they may open the evals in it
  await person(page, 5, 'Isla Ishikawa');
  await self(page, 5, uid(5), 'Isla Ishikawa');
  await evaluation(page, 6, uid(5), 'Isla Ishikawa', { status: 'final', from: id(5), ratings: [4, 4, 4] });
  await list(page);
  await expect(page.locator('.ev-rows')).toContainText('Isla Ishikawa');
  expect(await card(page).innerHTML()).toBe(before);
  await expect(page.locator('.ev-queue')).toHaveCount(0);
  // nor do the list, their self-eval, the evaluation's own address or the Summary (174)
  await expect(page.locator('.ev-rows tr[data-id]')).toHaveCount(2);
  await expect(page.locator(`.ev-rows tr[data-id="${id(2)}"]`)).toHaveCount(0);
  await page.goto(`/evals/#/evals/${id(1)}`);
  await expect(page.locator('#main')).toContainText('Submitted to');
  await expect(page.locator('#main')).not.toContainText('is ready');
  await page.goto(`/evals/#/evals/${id(2)}`);
  await expect(page.locator('#main')).toContainText("Can't open this evaluation");
  await page.goto('/evals/#/summary');
  await expect(page.locator('.kpi', { hasText: 'Evals counted' }).locator('.v')).toHaveText('1');
  expect(problems).toEqual([]);
});

test("a Chief Engineer's queue: the longest wait first, and each button does its next step", async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  const me = await setUp(page, { name: 'Cleo Chief', email: 'cleo-pictures@ufl.edu' }, ['member', 'ce']);
  await list(page);
  await expect(page.locator('.ev-queue')).toHaveCount(0);   // nobody sent her anything

  const day = (n) => new Date(Date.now() + n * 864e5).toISOString();
  const names = ['Isla Ishikawa', 'Yara Yilmaz', 'Kira Kaplan', 'Leo Lacroix', 'Hana Holt', 'Wes Weatherby'];
  for (const [i, name] of names.entries()) await person(page, 10 + i, name);
  const both = async (i, days, status, more = {}) => {
    await self(page, 10 + i, uid(10 + i), names[i], { ce: me, days, place: i === 2 ? ['Business', 'Outreach'] : ['Electrical', 'Battery'], ...more });
    if (status) await evaluation(page, 20 + i, uid(10 + i), names[i], { by: me, status, from: id(10 + i), semester: more.semester || SEMESTER, meeting: more.meeting || null });
  };
  await both(0, 50, 'final', { meeting: day(-9) });
  await both(1, 49, 'draft');
  await both(2, 20, 'final');
  await both(3, 12, '');
  await both(4, 60, 'shared');
  await both(5, 300, 'draft', { semester: LAST });
  await list(page);
  const queue = page.locator('.ev-queue'), rows = queue.locator('.ev-wait');
  await expect(queue.locator('.ev-progress')).toContainText(`${SEMESTER}: 1 of 5 shared`);
  await expect(rows.locator('b')).toHaveText(['Isla Ishikawa', 'Yara Yilmaz', 'Kira Kaplan', 'Leo Lacroix']);
  await expect(rows.locator('.btn')).toHaveText(['Share it', 'Continue', 'Set a meeting', 'Start your eval']);
  await expect(rows.locator('.os-date')).toHaveText(['50 days', '49 days', '20 days', '12 days']);
  await expect(rows.locator('.os-date.is-soon')).toHaveCount(2);
  await expect(queue.locator('.btn-primary')).toHaveText(['Share it']);   // the only orange one: the top bar's turns white
  const color = (l) => l.evaluate((b) => getComputedStyle(b).backgroundColor);
  expect(await color(page.locator('.os-create-btn'))).not.toBe(await color(queue.locator('.btn-primary')));
  await expect(queue).not.toContainText('Hana Holt');
  await expect(queue.locator('.ev-old')).toContainText(`1 from ${LAST} was never shared.`);
  await shot(page, 'mp-05');
  await queue.locator('[data-act="evOld"]').click();
  await expect(rows).toHaveCount(5);
  await expect(queue.locator('[data-act="evOld"]')).toBeFocused();
  await expect(queue.locator('[data-act="evOld"]')).toHaveText('Hide it');

  // Set a meeting opens the eval with the question on it; closing it changes nothing
  await rows.filter({ hasText: 'Kira' }).locator('.btn').click();
  await expect(page.locator('#dMeet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ev-about')).toContainText(`Kira Kaplan, ${SEMESTER}`);
  await page.goto('/evals/?fake#/evals');
  // Share it asks first, and then it leaves the queue
  await rows.filter({ hasText: 'Isla' }).locator('.btn').click();
  await answer(page, true);
  await expect.poll(async () => (await sql(page, 'select status from evals where id = $1', [id(20)]))[0].status).toBe('shared');
  await expect(page.locator('#main .st.shared')).toBeVisible();
  await page.goto('/evals/?fake#/evals');
  await expect(rows.filter({ hasText: 'Isla' })).toHaveCount(0);
  await expect(queue.locator('.ev-progress')).toContainText('2 of 5 shared');
  await rows.filter({ hasText: 'Leo' }).locator('.btn').click();
  await expect(page.locator('#main.filling')).toBeVisible();
  expect(problems).toEqual([]);
});

test("your own shared eval as a picture; not a draft, not someone else's, not one you wrote", async ({ page }) => {
  test.setTimeout(240000);
  const problems = await watch(page);
  const me = await setUp(page, { name: 'Kofi Kessler', email: 'kofi-pictures@ufl.edu' }, ['member']);
  const show = async (n) => { await page.goto('about:blank'); await open(page, `/evals/?fake#/evals/${id(n)}`, '#main .tb'); };
  await self(page, 1, me, 'Kofi Kessler', { answers: { q0: 'The pack' } });
  await evaluation(page, 2, me, 'Kofi Kessler', { status: 'shared', from: id(1), ratings: [4, 5, 3, 4, 2, 4] });
  await show(2);
  const picture = page.locator('.ev-scores'), lines = picture.locator('li');
  await expect(lines).toHaveCount(6);
  await expect(picture.locator('em, .ev-legend')).toHaveCount(0);   // no earlier one
  await expect(page.locator('#main .banner.note')).toHaveCount(0);
  await expect(page.locator('details.rv')).not.toHaveAttribute('open', '');
  await expect(page.locator('.sheets')).toBeVisible();

  // the last one counts once it is shared, and only for a question that is still the same
  await evaluation(page, 3, me, 'Kofi Kessler', { status: 'final', semester: LAST, ratings: [3, 4, 3, 4, 3, 4] });
  await show(2);
  await expect(lines.first()).toBeVisible();
  await expect(picture.locator('em, .ev-legend')).toHaveCount(0);
  await sql(page, 'delete from evals where id = $1', [id(3)]);
  await evaluation(page, 3, me, 'Kofi Kessler', { status: 'shared', semester: LAST, ratings: [3, 4, 3, 4, 3, 4], rename: 'Another question' });
  await show(2);
  const last = LAST.toLowerCase();
  await expect(lines.locator('.ev-moved')).toHaveText([new RegExp(`no score in ${last}$`), /up from 4$/, new RegExp(`same as ${last}$`), new RegExp(`same as ${last}$`), /down from 3$/, new RegExp(`same as ${last}$`)]);
  await shot(page, 'mp-06');

  // Add your side goes to the comment box, and is gone once something is there
  await page.getByRole('button', { name: 'Write a comment' }).click();
  const here = page.locator('#mcHere');
  await expect(here.locator('[data-mc]')).toBeFocused();   // right under the button, not two pages down
  expect((await here.boundingBox()).y - (await page.locator('.os-next').boundingBox()).y).toBeLessThan(260);
  await expect(here.locator('.mcwho')).toHaveText('Who can read this: Avery Abbott and people in the Chief Engineer role.');
  const add = page.locator('.os-next');
  await expect(add).toContainText("You haven't written any.");
  await page.keyboard.type('Thank you');
  await expect(page.locator('.sheets [data-mc]')).toHaveValue('Thank you');
  await expect(here.locator('[data-mcs]')).toHaveText('Saved');
  await expect.poll(async () => (await sql(page, 'select member_comments c from evals where id = $1', [id(2)]))[0].c).toBe('Thank you');
  await expect(add).toContainText('Yours are saved.');
  await expect(add).not.toContainText("You haven't written any.");
  await here.locator('[data-mc]').fill('');   // taken back: there is none again
  await expect(add).toContainText("You haven't written any.");
  await here.locator('[data-mc]').fill('Thank you');
  await expect(add).toContainText('Yours are saved.');
  await show(2);
  await expect(picture).toBeVisible();
  await expect(page.locator('.os-next')).toHaveCount(0);

  // somebody else's shared eval that my role lets me read, and one I wrote: the form, no picture
  await person(page, 5, 'Isla Ishikawa');
  await evaluation(page, 5, uid(5), 'Isla Ishikawa', { status: 'shared', ratings: [1, 1, 1] });
  await show(5);
  await expect(page.locator('#main')).toContainText("Can't open this evaluation");
  await sql(page, `insert into profile_roles (user_id, role) values ($1, 'ce'), ($1, 'admin') on conflict do nothing`, [me]);
  await evaluation(page, 6, uid(5), 'Isla Ishikawa', { by: me, status: 'shared', ratings: [1, 1, 1] });
  await evaluation(page, 7, me, 'Kofi Kessler', { status: 'draft', ratings: [1, 1, 1] });
  for (const n of [5, 6]) {
    await show(n);
    await expect(page.locator('.sheets')).toBeVisible();
    await expect(picture).toHaveCount(0);
  }
  await show(7);   // a draft about me stays closed, whatever my role
  await expect(page.locator('#main')).toContainText("Can't open this evaluation");
  await expect(picture).toHaveCount(0);
  expect(problems).toEqual([]);
});

const SEASON = SEMESTER.split(' ')[0].toLowerCase();
const openEval = async (page, n) => { await page.goto('about:blank'); await open(page, `/evals/?fake#/evals/${id(n)}`, '#main :is(.tb, .ev-write)'); };
const top = (page) => page.locator('.ev-write');   // the short top, only while writing
const letter = (page) => page.locator('.ev-letter');
const noWider = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test('an opened evaluation reads like a letter to the person it is about, and nothing before it is shared', async ({ page }) => {
  test.setTimeout(300000);
  const problems = await watch(page);
  const me = await setUp(page, { name: 'Kofi Kessler', email: 'kofi-letter@ufl.edu' }, ['member']);

  // their own self-eval: writing it, sent in
  await self(page, 1, me, 'Kofi Kessler', { status: 'draft', answers: { q0: 'The pack' } });
  await openEval(page, 1);
  await expect(top(page).locator('h2')).toHaveText(`How your ${SEASON} went, in your own words`);
  await expect(top(page)).toContainText('Only you can see this until you submit it.');
  await expect(letter(page).locator('.qa .q')).toHaveCount(5);
  await expect(top(page).locator('.st.draft')).toBeVisible();
  await shot(page, 'id-04-self-draft');
  // who reads it then, what was picked, and the rest of the buttons are each one click away
  await expect(page.locator('#evReads')).toBeHidden();
  await top(page).getByRole('button', { name: 'Who reads it then' }).click();
  await expect(page.locator('#evReads')).toContainText("Your CE reads your answers once they've finished their own eval of you.");
  await expect(page.locator('#evPicked')).toContainText('To Avery Abbott');
  await expect(page.locator('[data-sf="semester"]')).toBeHidden();
  // on paper: the letter with everything picked, as before, and not the short top
  await page.emulateMedia({ media: 'print' });
  for (const s of ['.ev-letter h2', '[data-sf="semester"]', '.ev-foot']) await expect(page.locator(s)).toBeVisible();
  for (const s of ['.ev-write', '.ev-facts']) await expect(page.locator(s)).toBeHidden();
  await page.emulateMedia({ media: null });
  await page.getByRole('button', { name: 'Change' }).click();
  await page.locator('[data-sf="semester"]').fill('Fall 2031');
  await expect(page.locator('#evPicked')).toContainText('Fall 2031');
  await expect.poll(async () => (await sql(page, 'select semester from evals where id = $1', [id(1)]))[0].semester).toBe('Fall 2031');
  await page.locator('[data-sf="semester"]').fill(SEMESTER);
  await expect.poll(async () => (await sql(page, 'select semester from evals where id = $1', [id(1)]))[0].semester).toBe(SEMESTER);
  await top(page).locator('.head-more > summary').click();
  await expect(top(page).locator('.head-more-pop button')).toHaveText(['Delete draft', 'Print / PDF']);
  await sql(page, `update evals set status = 'final', finalized_at = now() where id = $1`, [id(1)]);

  // Avery's is a draft, then finished: not to be opened, and their own self-eval page is the same to the letter
  const seen = [];
  for (const status of ['', 'draft', 'final']) {
    await sql(page, 'delete from evals where id = $1', [id(2)]);
    if (status) await evaluation(page, 2, me, 'Kofi Kessler', { status, from: id(1), ratings: [4, 5, 3, 4, 2, 4] });
    await openEval(page, 1);
    seen.push(await page.locator('#main').innerHTML());
    await openEval(page, 2);
    await expect(page.locator('#main')).toContainText("Can't open this evaluation");
    await expect(letter(page)).toHaveCount(0);
  }
  expect(seen[1]).toBe(seen[0]);
  expect(seen[2]).toBe(seen[0]);

  // shared: the letter, their scores on it, and one thing to do, all on the first screen
  await sql(page, `update evals set status = 'shared', shared_at = now() where id = $1`, [id(2)]);
  await evaluation(page, 3, me, 'Kofi Kessler', { status: 'shared', semester: LAST, ratings: [4, 4, 3, 4, 3, 4] });
  await openEval(page, 2);
  await expect(page.locator('.ev-about')).toHaveText(`Kofi Kessler, ${SEMESTER} `);
  await expect(letter(page).locator('h2')).toHaveText(`How your ${SEASON} went, Kofi`);
  await expect(letter(page).locator('header p')).toHaveText(`${SEMESTER}, from Avery Abbott, your Chief Engineer`);
  await expect(letter(page).locator('.ev-scores li')).toHaveCount(6);
  await expect(letter(page).locator('.ev-foot')).toContainText('shared');   // what the top said before is still there
  await expect(letter(page).locator('.ev-foot')).toContainText('Shared with member · Member eval');
  for (const [width, height] of [[1280, 720], [375, 812]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 0));
    await expect(page.locator('.os-next .btn-primary')).toBeInViewport({ ratio: 1 });
    const bottom = await page.locator('.os-next .btn-primary').evaluate((b) => b.getBoundingClientRect().bottom);
    const bar = await page.evaluate(() => { const b = document.querySelector('.os-tabs'); return b && getComputedStyle(b).display !== 'none' ? b.getBoundingClientRect().top : innerHeight; });
    expect(bottom, `${width} wide`).toBeLessThanOrEqual(bar);
    await noWider(page);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot(page, 'id-04-shared');
  // on paper: the form, as before
  await page.emulateMedia({ media: 'print' });
  await expect(letter(page)).toBeHidden();
  await expect(page.locator('.sheets .page').first()).toBeVisible();
  await expect(page.locator('.ev-open > :has(~ .sheets)').locator('visible=true')).toHaveCount(0);   // nothing above it
  expect(await page.evaluate(() => {   // and in the light colors, whatever the screen has
    const root = document.documentElement, was = root.dataset.theme;
    root.dataset.theme = 'dark';
    const seen = ['beforeprint', 'afterprint'].map((e) => { dispatchEvent(new Event(e)); return root.dataset.theme; });
    root.dataset.theme = was;
    return seen;
  })).toEqual(['light', 'dark']);
  await page.emulateMedia({ media: null });
  await openEval(page, 1);
  await page.emulateMedia({ media: 'print' });
  await expect(letter(page).locator('h2')).toBeVisible();   // a self-eval has no form: the letter is the page
  await expect(page.locator('.ev-top')).toBeHidden();
  await page.emulateMedia({ media: null });

  // comments, a meeting, and a long name
  await sql(page, `update evals set member_name = 'Maximiliana-Konstantina Featherstonehaugh-Papadopoulos', member_comments = 'Thank you', meeting_at = now() - interval '2 days', meeting_place = 'The shop' where id = $1`, [id(2)]);
  await openEval(page, 2);
  await expect(letter(page).locator('h2')).toHaveText(`How your ${SEASON} went, Maximiliana-Konstantina`);
  await expect(page.locator('.os-next')).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await noWider(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, 'id-04-long-name');
  expect(problems).toEqual([]);
});

test('the same letter for whoever writes it, gives input, or reads another type', async ({ page }) => {
  test.setTimeout(300000);
  const problems = await watch(page);
  const me = await setUp(page, { name: 'Cleo Chief', email: 'cleo-letter@ufl.edu' }, ['member', 'ce']);
  await person(page, 5, 'Isla Ishikawa');
  await self(page, 5, uid(5), 'Isla Ishikawa', { ce: me, answers: { q0: 'The pack' } });

  // writing it, waiting for the meeting, shared: from "you", with its state beside the name
  await evaluation(page, 6, uid(5), 'Isla Ishikawa', { by: me, status: 'draft', from: id(5), ratings: [4, 4] });
  await openEval(page, 6);
  await expect(top(page).locator('h2')).toHaveText(`How Isla's ${SEASON} went`);
  await expect(letter(page)).toHaveCount(0);
  await expect(top(page)).toContainText("Only you can see this draft. Isla's answers open when you mark it finished.");
  await expect(top(page).locator('.st.draft')).toBeVisible();
  await expect(page.locator('#saveState')).toContainText('All changes saved');
  await expect(page.getByRole('button', { name: 'Mark finished' })).toBeVisible();
  await expect(letter(page).locator('.ev-scores')).toHaveCount(0);
  await shot(page, 'id-04-writing');
  await sql(page, `update evals set status = 'final', meeting_at = now() + interval '3 days', meeting_place = 'The shop' where id = $1`, [id(6)]);
  await openEval(page, 6);
  await expect(page.locator('#main .banner.note')).toContainText('The shop');
  await expect(page.locator('.ev-about .st.final')).toBeVisible();
  await expect(letter(page).locator('header p')).toHaveText(`${SEMESTER}, from you`);   // finished: the letter
  await expect(top(page)).toHaveCount(0);
  await shot(page, 'id-04-waiting');
  await openEval(page, 5);   // her answers, once she may read them
  await expect(letter(page).locator('h2')).toHaveText(`How Isla's ${SEASON} went, in their own words`);
  await shot(page, 'id-04-self-read');

  // giving input on somebody else's
  await evaluation(page, 7, uid(5), 'Isla Ishikawa', { status: 'final', semester: LAST });
  await sql(page, 'update evals set input_ids = array[$2::uuid], lead_id = $2 where id = $1', [id(7), me]);
  await openEval(page, 7);
  await expect(letter(page).locator('header p')).toHaveText(`${LAST}, from Avery Abbott, their Chief Engineer`);
  await expect(page.locator('#main .banner.note')).toContainText('asked for your input');

  // the E-board's, and a type the team made itself, about me
  await evaluation(page, 8, me, 'Cleo Chief', { status: 'shared', ratings: [4, 4, 4] });
  await sql(page, `update evals set type_id = 'eboard', type_settings = (select settings from eval_types where id = 'eboard'), template_label = 'E-board eval · v1' where id = $1`, [id(8)]);
  await openEval(page, 8);
  await expect(letter(page).locator('h2')).toHaveText(`How your ${SEASON} as an E-board member went, Cleo`);
  await expect(letter(page).locator('header p')).toHaveText(`E-board eval, ${SEMESTER}, from Avery Abbott, your evaluator`);
  await shot(page, 'id-04-eboard');
  await sql(page, `insert into eval_types (id, name, description, sort, settings) select 'tryout', 'Driver tryout', '', 9, jsonb_set(settings, '{labels,subject}', '"Driver"') from eval_types where id = 'member'`);
  await sql(page, `update evals set type_id = 'tryout', type_settings = (select settings from eval_types where id = 'tryout') where id = $1`, [id(8)]);
  await openEval(page, 8);
  await expect(letter(page).locator('h2')).toHaveText('Your Driver tryout, Cleo');
  // the list stays as it was
  await list(page);
  await expect(letter(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});
