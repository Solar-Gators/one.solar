/** Changing the season (106, 107): the seven-step New season page, Undo, warnings before the last Treasurer goes, and old links that still open. */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, answer } from './helpers.mjs';

const start = async (page) => {
  const problems = await watch(page);
  await signUp(page, { name: 'Ada Admin', email: 'ada-season@ufl.edu', password: 'correct-horse-9' }, ['member', 'admin']);
  const q = (text, params) => page.evaluate(([t, p]) => window.fakeSql(t, p).then((r) => r.rows || r), [text, params]);
  const [{ s: season }] = await q(`select value ->> 'season' s from app_settings where key = 'general'`);
  const next = season.split('-').map((y) => Number(y) + 1).join('-');
  return { problems, q, season, next };
};
test('start the next season, undo it, and an old draft gets a new number while its old link still opens', async ({ page }) => {
  const { problems, q, season, next } = await start(page);
  await open(page, '/orders/#/requests', '.page-header');
  const old = await page.evaluate(async () => {
    const { api } = await import('/orders/js/api.js');
    return api.saveRequest(null, { action: 'draft', request: { title: 'Old draft' }, items: [{ item_name: 'Bolt', vendor: 'McMaster', quantity: 1, unit_price: 5 }] });
  });

  await open(page, '/admin/#/admin/season', '#season-card');
  await page.click('#open-new-season');
  await expect(page.locator('.ns-top')).toContainText(`New season: ${next}`);
  await page.click('.ns-steps a[href$="/2"]');
  await page.selectOption('[data-all="drafts"]', 'leave');   // it moves only when it's submitted
  await page.click('#ns-save');
  await expect(page.locator('.ns-steps [aria-current]')).toContainText("This year's leads");
  await page.click('.ns-steps a[href$="/5"]');
  await expect(page.locator('#ns-step')).toContainText('Nobody is Treasurer yet.');
  await expect(page.locator('#start-season')).toHaveText(`Start ${next}`);   // the year can't be typed
  let asked = answer(page);
  await page.click('#start-season');
  expect(await asked).toContain(`Start the ${next} season now?`);
  await expect(page.locator('#season-started')).toContainText('Started by Ada Admin on');
  await expect(page.locator('#start-season')).toHaveCount(0);   // nothing to press twice

  asked = answer(page);
  await page.click('#undo-season');
  expect(await asked).toContain(`Go back to ${season}?`);
  await expect(page.locator('#start-season')).toHaveText(`Start ${next}`);
  await expect(page.locator('#season-started')).toHaveCount(0);

  asked = answer(page);
  await page.click('#start-season');
  await asked;
  await expect(page.locator('#undo-season')).toBeVisible();
  const [{ id }] = await q('select id from requests where request_number = $1', [old]);
  const number = await page.evaluate(async (rid) => {
    const { api } = await import('/orders/js/api.js');
    const { subsystems } = (await api.getConfig?.()) || {};
    return api.saveRequest(rid, { action: 'submit',
      request: { title: 'Old draft', requester: 'Ada', subsystem: subsystems?.[0] || 'Electrical', needed_by: '2027-06-01', justification: 'Needed' },
      items: [{ item_name: 'Bolt', vendor: 'McMaster', quantity: 1, unit_price: 5, product_link: 'https://example.test', part_number: '1' }] });
  }, id);
  expect(number).not.toBe(old);
  await open(page, `/orders/#/requests/${old}`, '.os-record-id');   // a link from an old email
  await expect(page.locator('.os-record-id')).toContainText(number);
  await expect(page.locator('main')).toContainText(`Was ${old} in ${season}`);

  await open(page, '/admin/#/admin/new-season/5', '#season-started');
  await expect(page.locator('#undo-season')).toHaveCount(0);
  await expect(page.locator('#ns-step')).toContainText('can\'t be undone any more: 1 request was already submitted');
  expect(problems).toEqual([]);
});

test('the steps: someone leaving, who takes the role, the start, the money, the accounts; then the member\'s own page', async ({ page }) => {
  const { problems, q, next } = await start(page);
  const [theo, kira] = ['00000000-0000-0000-0000-0000000005e1', '00000000-0000-0000-0000-0000000005e2'];
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, 'theo-n@ufl.edu', 'x', '{"full_name":"Theo Tran"}'), ($2, 'kira-n@ufl.edu', 'x', '{"full_name":"Kira Kaplan"}')`, [theo, kira]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'member'), ($1, 'treasurer'), ($2, 'member') on conflict do nothing`, [theo, kira]);

  await open(page, '/inbox/#/inbox/season', '[data-say]');
  await page.click('[data-say="back"]');
  await expect(page.locator('[data-say="back"]')).toHaveAttribute('aria-pressed', 'true');

  await page.click('[data-over]');   // 108: whoever has a role picks who gets it
  await page.fill('.pm-pick-q', 'Kira');
  await page.keyboard.press('Enter');
  await expect(page.locator('.ns-row:has([data-over])')).toContainText('Goes to Kira Kaplan');
  await expect(page.locator('.ns-row:has([data-over]) a')).toHaveText('Leave notes for Kira Kaplan');   // 116: offered as they pick
  await page.click('[data-over]');
  await page.fill('.pm-pick-q', 'keeping');
  await page.keyboard.press('Enter');
  await expect(page.locator('.ns-row:has([data-over])')).toContainText("I'm keeping it");

  await open(page, '/admin/#/admin/new-season/1', '.ns-more');
  await page.click('.ns-more summary');
  await page.selectOption(`[data-answer="${theo}"]`, 'graduating');
  await expect(page.locator('.ns-nums')).toContainText('1 graduating');
  await page.click('#ns-save');
  await expect(page.locator('.ns-steps [aria-current]')).toContainText("Last season's orders");

  await page.click('.ns-steps a[href$="/3"]');
  await expect(page.locator('.ns .alert-warning')).toContainText('Nobody is Treasurer yet.');
  await page.click('.ns-row:has-text("Was Theo Tran") [data-lead]');
  await page.fill('.pm-pick-q', 'Kira');
  await page.keyboard.press('Enter');
  await expect(page.locator('.ns .alert-warning')).toHaveCount(0);
  await page.click('#ns-save');
  await expect(page.locator('.ns-steps [aria-current]')).toContainText('Work not finished');

  // 115: a line nobody would expect, saved before the site kept who picked it, still shows on steps 3 and 5
  await q(`update season_plans set choices = jsonb_set(choices, '{leads}', (choices -> 'leads') || jsonb_build_array(jsonb_build_object('role', 'admin', 'sub', '', 'from', '', 'to', $1::text)))`, [theo]);
  await open(page, '/admin/#/admin/new-season/5', '#start-season');
  await expect(page.locator('#ns-step')).toContainText('1 leave, 2 get a new role');
  await expect(page.locator('#ns-leave .ns-row')).toHaveText(/Theo Tran\s*Ada Admin filled this in\s*Graduating: becomes alumni/);
  await expect(page.locator('.ns-more .ns-row:has(strong:text-is("Admin"))')).toContainText("Won't happen yet: it isn't known who picked this");
  await expect(page.locator('.ns-more .ns-row:has-text("Treasurer")')).toContainText('Picked by Ada Admin');
  await page.click('.ns-steps a[href$="/3"]');
  const odd = page.locator('.ns-row:has-text("Not known who picked this")');
  await expect(odd).toContainText('Theo Tran');
  const sure = answer(page, false);   // saving would make it Ada's pick, so it asks
  await page.click('#ns-save');
  expect(await sure).toContain('Theo Tran as Admin');
  await odd.locator('[data-lead]').click();
  await page.fill('.pm-pick-q', 'Nobody');
  await page.keyboard.press('Enter');
  await expect(page.locator('#ns-step')).toContainText('Taken out when you save');
  await page.click('#ns-save');
  await expect(page.locator('.ns-steps [aria-current]')).toContainText('Work not finished');
  await page.click('.ns-steps a[href$="/5"]');
  await expect(page.locator('#ns-step')).toContainText('1 leave, 1 gets a new role');
  const asked = answer(page);
  await page.click('#start-season');
  expect(await asked).toContain('Theo Tran leaves the team');
  await expect(page.locator('#season-started')).toBeVisible();
  await expect(page.locator('#ns-pending')).toHaveCount(0);   // an Admin started it: everyone is set
  const roles = async (id) => (await q('select role from profile_roles where user_id = $1 and not auto order by role', [id])).map((r) => r.role);
  expect(await roles(theo)).toEqual(['alumni']);
  expect(await roles(kira)).toEqual(['member', 'treasurer']);

  await page.click('.ns-steps a[href$="/6"]');
  await page.click('#ns-save');
  await expect(page.locator('#ns-step')).toContainText('Ada Admin set up the money');
  await page.click('.ns-steps a[href$="/7"]');
  await expect(page.locator('[data-out]')).toHaveCount(4);
  for (const s of await page.locator('[data-out]').all()) await s.selectOption('yes');
  await expect(page.locator('#ns-save')).toHaveText('Finish');
  await page.click('#ns-save');
  await expect(page.locator('.ns-steps [aria-current] .is-done')).toBeVisible();

  expect(await q('select season from season_plans')).toEqual([{ season: next }]);
  expect(problems).toEqual([]);
});

test('115: after the start too, nobody is taken off the team without being named: finish, step 3, step 1, and when an answer changes meanwhile', async ({ page }) => {
  const { problems, q, next } = await start(page);
  const [mia, noah] = ['00000000-0000-0000-0000-0000000005f1', '00000000-0000-0000-0000-0000000005f2'];
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, 'mia-n@ufl.edu', 'x', '{"full_name":"Mia Moss"}'), ($2, 'noah-n@ufl.edu', 'x', '{"full_name":"Noah North"}')`, [mia, noah]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'member'), ($2, 'member') on conflict do nothing`, [mia, noah]);
  const says = (id, what) => q(`insert into season_answers (season, user_id, answer, by_name, by_user) values ($1, $2, $3, 'x', $2) on conflict (season, user_id) do update set answer = excluded.answer`, [next, id, what]);
  const gone = async () => (await q(`select user_id u from profile_roles where role = 'alumni' and user_id in ($1, $2) order by 1`, [mia, noah])).map((r) => r.u);
  await open(page, '/admin/#/admin/new-season/5', '#start-season');
  let asked = answer(page);
  await page.click('#start-season');
  await asked;
  await expect(page.locator('#season-started')).toBeVisible();

  const steps = [
    { at: 5, button: '#ns-finish', ready: '#ns-finish' },
    { at: 3, button: '#ns-save', ready: '[data-lead]' },
    { at: 1, button: '#ns-save', ready: '.ns-more' },
  ];
  for (const { at, button, ready } of steps) {
    await q('delete from season_answers');
    await says(mia, 'leaving');
    await page.goto(`/admin/#/admin/new-season/${at}`);
    await page.reload();   // the same address doesn't load again by itself
    await expect(page.locator(ready).first()).toBeVisible();
    await says(noah, 'leaving');   // while the page is open
    await page.click(button);
    await expect(page.locator('.os-toast', { hasText: 'Nothing was done. Check it again' }).first()).toBeVisible();
    await expect(page.locator('.ask-dialog'), `step ${at}`).toHaveCount(0);
    expect(await gone(), `step ${at}`).toEqual([]);

    asked = answer(page, false);   // now both are named, and "no" does nothing
    await page.click(button);
    expect(await asked, `step ${at}`).toContain('Mia Moss, Noah North leave the team');
    await expect(page.locator(button)).toBeEnabled();
    expect(await gone(), `step ${at}`).toEqual([]);
  }

  // step 1: an answer filled in on the page itself is named as well
  await page.click('.ns-more summary');
  await page.selectOption(`[data-answer="${mia}"]`, 'back');
  await expect(page.locator('.ns-nums')).toContainText('1 leaving');
  asked = answer(page);
  await page.click('#ns-save');
  expect(await asked).toMatch(/^Do this now\?\s+Noah North leaves the team/);
  await expect(page.locator('.os-toast', { hasText: 'Saved and done.' }).first()).toBeVisible();
  expect(await gone()).toEqual([noah]);
  expect(problems).toEqual([]);
});

test('128: another pick made meanwhile stays, a clash is refused, a hand-over is put back, and who is leaving too is named', async ({ page }) => {
  const { problems, q, next } = await start(page);
  const [theo, mia, noah] = ['1', '2', '3'].map((x) => `00000000-0000-0000-0000-0000000006a${x}`);
  for (const [id, name] of [[theo, 'Theo Tran'], [mia, 'Mia Moss'], [noah, 'Noah North']]) {
    await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, 'x', $3)`, [id, `${name.split(' ')[0]}-g@ufl.edu`, JSON.stringify({ full_name: name })]);
    await q(`insert into profile_roles (user_id, role) values ($1, 'member') on conflict do nothing`, [id]);
  }
  await q(`insert into profile_roles (user_id, role) values ($1, 'treasurer')`, [theo]);
  await q('insert into season_handovers (season, role, from_user, to_user) values ($1, $2, $3, $4)', [next, 'treasurer', theo, mia]);
  const line = (label) => page.locator('.ns-row', { hasText: label });
  const pick = async (label, name) => {
    await line(label).locator('[data-lead]').click();
    await page.fill('.pm-pick-q', name);
    await page.keyboard.press('Enter');
    await expect(line(label)).toContainText(name);
  };
  const leads = async () => (await q('select season_leads($1) l', [next]))[0].l.map((l) => [l.role, l.to]).sort();
  const fresh = async (n) => { await page.goto('about:blank'); await open(page, `/admin/#/admin/new-season/${n}`, '.ns-body h3'); };

  await fresh(3);
  await pick('Treasurer', 'Theo Tran');   // back to whoever has it
  await page.click('#ns-save');
  await expect(page.locator('.ns-steps [aria-current]')).toContainText('Work not finished');
  await fresh(3);
  await expect(line('Treasurer').locator('[data-lead]')).toHaveText('Theo Tran');
  expect(await leads()).toEqual([['treasurer', theo]]);

  await pick('Chief Engineer', 'Mia Moss');
  await q(`update season_plans set choices = jsonb_set(choices, '{leads}', $1::jsonb)`, [JSON.stringify([{ role: 'treasurer', sub: '', from: theo, to: noah, by: theo }])]);   // someone else, meanwhile
  await page.click('#ns-save');
  await expect(page.locator('.ns-steps [aria-current]')).toContainText('Work not finished');
  expect(await leads()).toEqual([['ce', mia], ['treasurer', noah]]);

  await fresh(3);
  await pick('Chief Engineer', 'Noah North');
  await q(`update season_plans set choices = jsonb_set(choices, '{leads}', $1::jsonb)`, [JSON.stringify([{ role: 'ce', sub: '', from: '', to: theo, by: theo }])]);
  await page.click('#ns-save');
  await expect(page.locator('#ns-errors')).toContainText("Someone else changed who gets Chief Engineer while this page was open: now it's Theo Tran. Nothing was saved.");
  expect(await leads()).toContainEqual(['ce', theo]);

  await q(`insert into season_answers (season, user_id, answer, by_name, by_user) values ($1, $2, 'leaving', 'x', $2)`, [next, theo]);
  await fresh(3);
  await expect(line('Chief Engineer')).toContainText('Theo Tran is leaving too. Pick someone else.');
  await fresh(5);
  await expect(page.locator('.alert-warning')).toContainText('Theo Tran is leaving too, so nobody will be Chief Engineer');
  expect(problems).toEqual([]);
});

test('128: Undo says who leads again and what nobody will lead, before and after', async ({ page }) => {
  const { problems, q, season, next } = await start(page);
  const [mia, noah, zoe] = ['1', '2', '3'].map((x) => `00000000-0000-0000-0000-0000000006b${x}`);
  for (const [id, name] of [[mia, 'Mia Moss'], [noah, 'Noah North'], [zoe, 'Zoe Zane']]) {
    await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, $2, 'x', $3)`, [id, `${name.split(' ')[0]}-u@ufl.edu`, JSON.stringify({ full_name: name })]);
    await q(`insert into profile_roles (user_id, role) values ($1, 'member') on conflict do nothing`, [id]);
  }
  await q(`insert into roles (key, label) values ('subsystem_lead', 'Subsystem Lead') on conflict do nothing`);
  const [{ id: div }] = await q(`insert into org_divisions (name) values ('Undo division') returning id`);
  const [{ id: wing }] = await q(`insert into org_subsystems (division_id, name) values ($1, 'Undo wing') returning id`, [div]);
  const [{ id: tail }] = await q(`insert into org_subsystems (division_id, name) values ($1, 'Undo tail') returning id`, [div]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'subsystem_lead')`, [mia]);
  await q('insert into person_org (user_id, division_id, subsystem_id, main, leads) values ($1, $2, $3, true, true)', [mia, div, wing]);
  const [{ id: ada }] = await q(`select id from profiles where email = 'ada-season@ufl.edu'`);
  await q('insert into season_plans (season, choices) values ($1, $2)', [next, JSON.stringify({ leads: [{ role: 'subsystem_lead', sub: tail, from: '', to: noah, by: ada }] })]);
  await open(page, '/admin/#/admin/new-season/5', '#start-season');
  let asked = answer(page);
  await page.click('#start-season');
  await asked;
  await expect(page.locator('#season-started')).toBeVisible();
  // since the start, Mia gave the wing to Noah (what My account does)
  await q('update person_org set leads = false where user_id = $1', [mia]);
  await q(`delete from profile_roles where user_id = $1 and role = 'subsystem_lead'`, [mia]);
  await q('insert into person_org (user_id, division_id, subsystem_id, leads) values ($1, $2, $3, true)', [noah, div, wing]);

  await page.goto('about:blank');
  await open(page, '/admin/#/admin/new-season/5', '#undo-season');
  const again = 'Mia Moss gets the lead role back and leads Undo wing again: Noah North stops being a lead with this Undo.';
  const none = 'After this, nobody leads Undo tail. Choose someone in Admin → Divisions & people.';
  await expect(page.locator('[data-undo-stays]')).toHaveText([again, none]);
  asked = answer(page);
  await page.click('#undo-season');
  const question = await asked;
  expect(question).toContain(again);
  expect(question).toContain(none);
  await expect(page.locator('#ns-no-lead')).toContainText('The last season change was undone, and nobody leads Undo tail.');
  expect((await q(`select value ->> 'season' s from app_settings where key = 'general'`))[0].s).toBe(season);
  expect((await q('select user_id u from person_org where leads and subsystem_id = $1', [wing])).map((r) => r.u)).toEqual([mia]);
  expect(problems).toEqual([]);
});

test('the only Treasurer: a warning before Graduated, Deactivate and taking the role away; then their work is handed over', async ({ page }) => {
  const { problems, q } = await start(page);
  const theo = '00000000-0000-0000-0000-0000000005ea';
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, 'theo-season@ufl.edu', 'x', '{"full_name":"Theo Tran"}')`, [theo]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'member'), ($1, 'treasurer') on conflict do nothing`, [theo]);
  await q(`insert into requests (request_number, title, status, requester) values ('SGX-1', 'Waiting to be ordered', 'Approved', 'x')`);
  await open(page, '/projects/#/projects/all', '.page-header');
  await page.evaluate(async (owner) => {
    const { pm } = await import('/orders/js/projects/api.js');
    await pm.saveProject(null, { name: 'Treasury', key: 'TRE' });
    const [p] = await window.fakeSql(`select id from pm_projects where key = 'TRE'`).then((r) => r.rows || r);
    const [t] = await window.fakeSql(`select id from pm_types where project_id = $1 and not is_milestone order by level desc limit 1`, [p.id]).then((r) => r.rows || r);
    await window.fakeSql(`insert into pm_items (project_id, type_id, title, status_id, owner_id, category, seq, key)
      select $1, $2, 'Close the books', id, $3, category, 900, 'TRE-900' from pm_statuses where project_id = $1 and category = 'todo' limit 1`, [p.id, t.id, owner]);
  }, theo);

  await page.goto('about:blank');
  await open(page, '/people/#/people', '[data-user]');
  const menu = async (what) => {
    if (!(await page.locator('.ppl-panel').count())) await page.click('[data-user]:has-text("Theo Tran") [data-edit]');
    await page.click(`.ppl-panel ${what}`);
  };
  await menu('[data-deactivate]');
  await expect(page.locator('.ask-dialog .alert-warning')).toContainText('Theo Tran is the only Treasurer. Give someone else that role first. 1 approved order would have nobody to place it.');
  await page.click('[data-ask-cancel]');

  await menu('[data-graduate]');
  await expect(page.locator('.ask-dialog .alert-warning')).toContainText('the only Treasurer');
  await page.click('.ask-dialog button[type="submit"]');
  await expect(page.locator('.pm-dialog')).toContainText('Theo still holds 1 thing');   // 106: like Deactivate; 150: everything they hold
  await page.click('.pm-dialog [data-cancel]');
  expect(problems).toEqual([]);
});

test('My account: hand over a role now; saying no changes nothing, yes moves it, offers the notes, and they can be finished later', async ({ page }) => {
  const { problems, q } = await start(page);
  const kira = '00000000-0000-0000-0000-0000000005e2';
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, 'kira-now@ufl.edu', 'x', '{"full_name":"Kira Kaplan"}')`, [kira]);
  await q(`delete from profile_roles where user_id = $1`, [kira]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'member')`, [kira]);
  await q(`insert into profile_roles (user_id, role) select id, 'treasurer' from profiles where email = 'ada-season@ufl.edu'`);
  const pick = async (yes) => {
    await page.locator('.ns-row:has-text("Treasurer") [data-give]').click();
    await page.fill('.pm-pick-q', 'Kira');
    await page.keyboard.press('Enter');   // picks the name; it doesn't also answer the question
    return answer(page, yes);
  };
  const who = async () => (await q(`select user_id from profile_roles where role = 'treasurer' and user_id = $1`, [kira])).length;

  await open(page, '/account/', '[data-give]');
  expect(await pick(false)).toContain('Make Kira Kaplan Treasurer now?');
  expect(await who()).toBe(0);
  await pick(true);
  await expect(page.locator('h1')).toHaveText('Notes: Treasurer');   // 116: offered right away, never required
  await page.click('.form-actions a:has-text("Not now")');
  await expect(page.locator('.ns-row:has-text("Treasurer") [data-give]')).toHaveCount(0);
  await expect(page.locator('[data-had]')).toContainText('Not your role any more. You can finish your notes until');
  await expect(page.locator('.ns-row:has-text("Admin") [data-give]')).toBeVisible();   // the other role stays
  expect(await who()).toBe(1);
  expect((await q(`select title, body from os_notices where user_id = $1 and kind = 'role'`, [kira]))[0]).toMatchObject({ title: "You're now Treasurer" });
  expect(problems).toEqual([]);
});

test('notes for a role: written any time, kept until saved, and found by the next person from their Inbox', async ({ page }) => {
  const { problems, q, season } = await start(page);
  const kira = '00000000-0000-0000-0000-0000000005e2';
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, 'kira-notes@ufl.edu', 'correct-horse-9', '{"full_name":"Kira Kaplan"}')`, [kira]);
  await q(`delete from profile_roles where user_id = $1`, [kira]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'member')`, [kira]);
  await q(`insert into profile_roles (user_id, role) select id, 'treasurer' from profiles where email = 'ada-season@ufl.edu'`);
  const box = (name) => page.locator(`.field:has([name="${name}"]) .rt-area`);

  await open(page, '/account/', '[data-give]');
  await page.click('[aria-label="Notes for Treasurer"]');
  await expect(page.locator('.account-page')).toContainText('No passwords here');
  await box('unfinished').click();
  await page.keyboard.type('The cell quote is waiting on the vendor');
  const asked = answer(page, false);
  await page.click('.subtitle a');   // leaving with something unsaved asks first
  expect(await asked).toContain('unsaved changes');
  await page.click('#role-note [type="submit"]');
  await expect(page.locator('#role-note')).toContainText('Saved ');
  await expect(box('unfinished')).toHaveText('The cell quote is waiting on the vendor');

  await page.click('.subtitle a');
  await page.locator('.ns-row:has-text("Treasurer") [data-give]').click();
  await page.fill('.pm-pick-q', 'Kira');
  const sure = answer(page);
  await page.keyboard.press('Enter');
  expect(await sure).toContain('Next you can leave them notes');
  await expect(page.locator('.account-page')).toContainText('Kira Kaplan has this role now. You can finish these until');
  await box('contacts').click();
  await page.keyboard.type('Ask at the front desk');
  await page.click('#role-note [type="submit"]');
  await expect(page.locator('[data-had]')).toContainText('Finish your notes');

  await signOut(page);
  await page.fill('#l-email', 'kira-notes@ufl.edu');
  await page.fill('#l-pass', 'correct-horse-9');
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  await page.waitForFunction(() => location.pathname.startsWith('/orders/'));
  await open(page, '/inbox/#/inbox/updates', '.os-inbox-row');
  await expect(page.locator('.os-inbox-preview')).toContainText('There are notes from whoever had it before you.');
  await expect(page.locator('.os-inbox-preview .form-actions')).toContainText('Your first week');
  await page.click('[data-open-sel]');
  await expect(page.locator('.role-note h3')).toContainText(`${season} · Ada Admin`);
  await expect(page.locator('.role-note')).toContainText('The cell quote is waiting on the vendor');
  await expect(page.locator('.role-note')).toContainText('Ask at the front desk');
  await expect(page.locator('#role-note')).toBeHidden();   // reading comes first; writing is one click away
  await page.click('.ns-more summary');
  await expect(page.locator('#role-note')).toBeVisible();
  await page.goto('about:blank');
  await open(page, '/account/#/account?notes=admin', '.alert, .error-box, [role="alert"]');   // not their role, and "Manage people" isn't enough
  await expect(page.locator('main')).toContainText('Only whoever has this role now');
  expect(problems.filter((x) => !/403|400/.test(x))).toEqual([]);
});

test('115: People says who leads what; it is checked once, chosen for someone in several, and shown on their page', async ({ page }) => {
  const { problems, q } = await start(page);
  const [nia, omar] = ['00000000-0000-0000-0000-0000000005f1', '00000000-0000-0000-0000-0000000005f2'];
  await q(`insert into auth.users (id, email, password, raw_user_meta_data) values ($1, 'nia-l@ufl.edu', 'x', '{"full_name":"Nia Lead"}'), ($2, 'omar-l@ufl.edu', 'x', '{"full_name":"Omar Two"}')`, [nia, omar]);
  await q(`delete from profile_roles where user_id in ($1, $2)`, [nia, omar]);
  await q(`insert into profile_roles (user_id, role) values ($1, 'member'), ($2, 'member'), ($2, eval_seed_key('subsystem_lead'))`, [nia, omar]);
  const [{ id: d }] = await q(`insert into org_divisions (name) values ('Lead Division') returning id`);
  await q(`insert into org_subsystems (division_id, name) values ($1, 'Wings'), ($1, 'Doors')`, [d]);
  await q(`insert into person_org (user_id, division_id, subsystem_id, main, leads) select p, s.division_id, s.id, s.name = 'Doors', p = $2 from org_subsystems s, unnest(array[$1, $2]::uuid[]) p where s.division_id = $3`, [nia, omar, d]);

  await open(page, '/people/#/people', '[data-user]');
  await page.click(`[data-edit="${nia}"]`);
  await page.click('.ppl-panel [data-roles]');
  await page.fill('.pm-pick-q', 'Subsystem Lead');
  await page.locator('.pm-pick-opt', { hasText: 'Subsystem Lead' }).click();
  await page.click('[data-pick-save]');
  await page.click('.ppl-panel [data-save]');
  await expect(page.locator('body')).toContainText('Leads no subsystem yet: open Edit to choose it.');

  await open(page, '/admin/#/admin/people', '[data-user]');   // the old address
  await page.click('.ppl-need[data-show="leads"]');
  const check = page.locator('[data-note]');
  await expect(check).toContainText('Omar Two leads Doors, Wings');
  await expect(check).toContainText('Nia Lead is Subsystem Lead, but of no subsystem yet');
  await page.click(`[data-right="${omar}"]`);
  await expect(check).not.toContainText('Omar Two');
  await page.click(`[data-edit="${nia}"]`);
  await page.getByRole('checkbox', { name: 'Leads Wings' }).check();
  await page.click('.ppl-panel [data-save]');
  await expect(page.locator('.ppl-need[data-show="leads"]')).toHaveCount(0);
  expect(await q(`select s.name, o.leads_by_name by from person_org o join org_subsystems s on s.id = o.subsystem_id where o.leads and o.user_id = $1`, [nia])).toEqual([{ name: 'Wings', by: 'Ada Admin' }]);
  await open(page, `/people/#/people/${nia}`, '.os-phead');
  await expect(page.locator('.os-phead')).toContainText('Lead Division · Wings (lead)');
  await expect(page.locator('.os-phead')).not.toContainText('Doors (lead)');
  expect(problems).toEqual([]);
});
