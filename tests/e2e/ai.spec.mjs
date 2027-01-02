/**
 * Your AI (130), clicked through on the fake backend: an Admin turns it on, connects an AI through the sign-in for other apps
 * (the fake one behaves like Supabase's OAuth server), changes its level, approves and refuses what it asks for, and
 * disconnects it; everything that can go wrong on the way; and a member never gets any of it. The AI's own calls are made in the
 * database with an AI's sign-in, through the same function its server uses (ai_run). No console errors.
 *
 *   AI_SHOTS=<folder> also saves a picture of every page and state, on a laptop and a phone.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, answer, sql } from './helpers.mjs';
import { demoProject } from '../support/gatorwire-demo.mjs';

const TEST_PASS = ['ai', 'fake', 'mode', 'only', '4471'].join('-');
const ADMIN = { name: 'Ada Admin', email: 'ai-admin@ufl.edu', password: TEST_PASS };
const MEM = { name: 'Milo Member', email: 'ai-mem@ufl.edu', password: TEST_PASS };
const CLIENT = 'practice-client-1';
/** Where the app that asks sends people back to. Nothing real: the test answers for it (appPage). */
const APP_BACK = 'https://ai-app.example/callback';
const FORM = '.ai-consent form';
/** What Supabase does when an app asks to connect: a request, and the address it sends the person to. */
const asks = async (page, { client = CLIENT, name = 'Practice Claude', redirect = APP_BACK } = {}) => {
  await page.waitForFunction(() => window.fakeOAuth);
  return `/connect-ai/?authorization_id=${await page.evaluate((x) => window.fakeOAuth.ask(x), { client, name, redirect })}`;
};
const appPage = (page) => page.route('https://ai-app.example/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>The AI app</h1>' }));
const grants = (page) => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('sg-fake-oauth') || '{"grants":{}}').grants).flat().map((g) => g.id));
const setFlag = (page, key, value) => page.evaluate(([k, v]) => (v ? localStorage.setItem(k, v) : localStorage.removeItem(k)), [key, value]);
const connections = async (page) => (await first(page, `select coalesce(string_agg(client_id || ':' || level, ',' order by client_id), '') c from ai_connections where revoked_at is null`)).c;

const LAPTOP = { width: 1366, height: 820 };
const PHONE = { width: 375, height: 800 };
async function shot(page, name, { dark = false } = {}) {
  // Nothing may stick out sideways on a phone, whether or not pictures are taken.
  await page.setViewportSize(PHONE);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name}: wider than a phone`).toBeLessThanOrEqual(375);
  if (process.env.AI_SHOTS) {
    const was = await page.evaluate(() => document.documentElement.dataset.theme || '');
    const theme = (t) => page.evaluate((x) => { if (x) document.documentElement.dataset.theme = x; else delete document.documentElement.dataset.theme; }, t);
    const dialog = await page.locator('.ask-dialog').count();
    for (const [size, viewport] of [['phone', PHONE], ['laptop', LAPTOP]]) {
      await page.setViewportSize(viewport);
      for (const mode of dark ? ['', 'dark'] : ['']) {
        await theme(mode || was);
        await page.waitForTimeout(250);
        await page.screenshot({ path: `${process.env.AI_SHOTS}/${name}-${size}${mode ? '-dark' : ''}.png`, fullPage: !dialog });
      }
      await theme(was);
    }
  }
  await page.setViewportSize(LAPTOP);
}
/** To another page of the same app, without loading everything again. */
const go = async (page, hash, landmark) => { await page.evaluate((h) => (location.hash = h), hash); await expect(page.locator(landmark).first()).toBeVisible(); };
/** The same page again, read fresh. */
const again = async (page, landmark) => { const hash = await page.evaluate(() => location.hash); await go(page, '#/account', '#profile-form'); await go(page, hash, landmark); };
const turnOn = (page, ceiling = 'admin') => sql(page, `insert into app_settings (key, value) values ('ai', jsonb_build_object('on', true, 'ceiling', $1::text, 'apps_off', '[]'::jsonb)) on conflict (key) do update set value = excluded.value`, [ceiling]);
const member = async (page) => {
  await sql(page, `insert into auth.users (id, email, password, raw_user_meta_data, email_confirmed_at) values ('00000000-0000-4000-8000-0000000000e1', $1, 'fake', jsonb_build_object('full_name', $2::text), now())`, [MEM.email, MEM.name]);
  await sql(page, `delete from profile_roles where user_id = '00000000-0000-4000-8000-0000000000e1'`);
  await sql(page, `insert into profile_roles (user_id, role) values ('00000000-0000-4000-8000-0000000000e1', 'member')`);
};
/** What the AI does: one tool, signed in as this person's AI. Answers what the tool answered. */
async function aiCalls(page, who, tool, args) {
  await sql(page, 'create table if not exists test_ai_said (said jsonb)');
  await sql(page, 'delete from test_ai_said');
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  await sql(page, `do $t$ declare v uuid := (select id from profiles where email = ${q(who.email)}); begin
    perform set_config('request.jwt.claim.sub', v::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v, 'role', 'authenticated', 'client_id', ${q(CLIENT)})::text, true);
    insert into test_ai_said select ai_run(${q(tool)}, ${q(JSON.stringify(args))}::jsonb); end $t$`);
  const rows = await sql(page, 'select said from test_ai_said');
  return (rows.rows || rows)[0].said;
}
const first = async (page, query, params) => { const r = await sql(page, query, params); return (r.rows || r)[0]; };

test('133: a member connects their own, with two levels to choose from; a guest can not', async ({ page }) => {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  await page.setViewportSize(LAPTOP);
  await signUp(page, MEM, ['member']);
  await turnOn(page, 'act');  
  await open(page, '/account/#/account', '#profile-form');
  await page.getByRole('link', { name: 'Open Your AI' }).click();
  await expect(page.locator('#ai-address')).toBeVisible();
  await expect(page.locator('.ai-page')).not.toContainText(/Vault|team's limit/);
  await shot(page, '01-member');
  await appPage(page);
  await open(page, await asks(page), FORM);
  await expect(page.locator(FORM).getByRole('radio')).toHaveCount(2);
  await expect(page.getByRole('radio', { name: 'Read only' })).toBeChecked();
  await expect(page.locator('.ai-consent')).not.toContainText(/admin requests|Vault/);
  await expect(page.locator('.ai-consent')).toContainText('Prepare approvals, money, roles, settings and access');
  await page.getByRole('radio', { name: 'Everyday changes', exact: true }).check();
  if (process.env.AI_SHOTS) { await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.AI_SHOTS}/level-choice.png`, fullPage: true }); }
  await shot(page, '02-connect-member');
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await page.waitForURL(/ai-app\.example\/callback\?code=fake-/);
  await open(page, '/account/#/account/ai', '[data-client]');
  expect(await connections(page)).toBe(`${CLIENT}:act`);
  await expect(page.getByLabel('What Practice Claude may do').locator('option')).toHaveText(['Read only', 'Everyday changes']);
  expect((await aiCalls(page, MEM, 'whoami', {})).error).toBeUndefined();
  expect((await aiCalls(page, MEM, 'request_role_change', { person: MEM.email, roles: ['admin'] })).code).toBe('failed');   // may ask for what they could do, not for more
  expect((await first(page, 'select count(*)::int n from ai_requests')).n).toBe(0);
  await again(page, '[data-client]');
  await expect(page.locator('[data-prepares]')).toContainText('an AI you connected before');
  if (process.env.AI_SHOTS) { await page.setViewportSize({ width: 1280, height: 800 }); await page.screenshot({ path: `${process.env.AI_SHOTS}/your-ai-level.png`, fullPage: true }); await page.setViewportSize(LAPTOP); }
  await open(page, '/admin/#/admin/ai', '.no-access');
  await expect(page.locator('#ai-on')).toHaveCount(0);
  await sql(page, `update profile_roles set role = 'guest' where user_id = (select id from profiles where email = $1)`, [MEM.email]);
  await page.goto(await asks(page));
  await expect(page.getByRole('heading', { name: /Almost in/ })).toBeVisible();   // a guest gets no further than this, on any page
  await expect(page.locator(FORM)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('an Admin turns it on, sets the limit and leaves an app out', async ({ page }) => {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  await page.setViewportSize(LAPTOP);
  await signUp(page, ADMIN, ['admin']);
  await open(page, '/account/#/account', '#profile-form');
  await shot(page, '00-my-account');
  await page.getByRole('link', { name: 'Open Your AI' }).click();
  await expect(page.getByRole('heading', { name: 'Not turned on yet' })).toBeVisible();
  await open(page, await asks(page), '.ai-consent');
  await expect(page.locator('.ai-consent')).toContainText('nothing was connected');
  await open(page, '/admin/#/admin/ai', '#ai-on');
  await expect(page.locator('#ai-on')).not.toBeChecked();
  await expect(page.getByRole('radio', { name: 'Read only' })).toBeChecked();
  await expect(page.locator('#ai-yours')).toBeHidden();
  await shot(page, '03-admin-start');
  await page.locator('#ai-on').click();
  await expect(page.locator('.ask-dialog')).toBeVisible();
  await shot(page, '04-admin-turn-on');
  await answer(page);
  await expect(page.locator('.os-toast')).toContainText('People can connect an AI now');

  // The limit is Read only: the other levels can't be picked, and Read only is chosen.
  await open(page, await asks(page), FORM);
  await expect(page.getByRole('radio', { name: 'Read only' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Everyday changes', exact: true })).toBeDisabled();
  await shot(page, '05-connect-limited');

  await open(page, '/admin/#/admin/ai', '#ai-on');
  await page.getByRole('radio', { name: 'Everyday changes', exact: true }).check();
  await expect(page.locator('.os-toast')).toContainText('everyday changes');
  await page.getByRole('checkbox', { name: 'Solar Evals' }).uncheck();
  await expect(page.locator('.os-toast')).toContainText('Solar Evals is left out');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Everyday changes', exact: true })).toBeChecked();
  await expect(page.locator('[name="ceiling"]')).toHaveCount(2);   // the third has nothing of its own any more (173)
  await expect(page.getByRole('checkbox', { name: 'Solar Evals' })).not.toBeChecked();
  await shot(page, '05b-admin-on');
  await page.getByRole('link', { name: 'Connect yours on Your AI' }).click();
  await expect(page.locator('#ai-address')).toBeVisible();

  expect(problems).toEqual([]);
});

/** An Admin whose AI is connected already, and a member; for the tests that aren't about connecting. */
async function connected(page, level = 'admin') {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  await page.setViewportSize(LAPTOP);
  await signUp(page, ADMIN, ['admin']);
  await member(page);
  await turnOn(page);
  await sql(page, `insert into ai_connections (user_id, client_id, name, level) select id, $2, 'Practice Claude', $3 from profiles where email = $1`, [ADMIN.email, CLIENT, level]);
  return problems;
}
const waitingFor = (page) => (text) => page.locator('[data-request]', { hasText: text });

test('the steps for each app, connect, change the level, disconnect', async ({ page }) => {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  await page.setViewportSize(LAPTOP);
  await signUp(page, ADMIN, ['admin']);
  await member(page);
  await turnOn(page);
  await open(page, '/account/#/account/ai', '#ai-address');
  await expect(page.locator('#ai-address')).toHaveValue(/\/functions\/v1\/ai$/);
  await expect(page.locator('.ai-page')).toContainText('No AI connected yet');
  // The steps follow the app they pick, and that app is remembered.
  for (const [name, words] of [['ChatGPT', 'Add custom MCP server'], ['Claude', 'Add custom connector'], ['Gemini', 'Add a custom app'], ['Grok', 'New Connector'], ['Perplexity', 'Add MCP connector'], ['Another AI', 'client ID']]) {
    await page.getByRole('radio', { name, exact: true }).check();
    await expect(page.locator('[data-guide]')).toContainText(words);
    await expect(page.locator('[data-guide] a.btn')).toHaveCount(name === 'Another AI' ? 0 : 1);
    await shot(page, `06-guide-${name.replace(' ', '-')}`);
  }
  await page.getByRole('radio', { name: 'Gemini', exact: true }).check();
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Gemini', exact: true })).toBeChecked();
  await expect(page.locator('[data-guide]')).toContainText('Add a custom app');
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, '06-guide-phone');
  await page.setViewportSize(LAPTOP);
  await shot(page, '06-none-connected');
  await appPage(page);
  await open(page, await asks(page), FORM);
  await expect(page.locator('.ai-consent')).toContainText('Practice Claude');
  await expect(page.locator('.ai-back-to')).toContainText('ai-app.example');
  await expect(page.locator('.ai-consent')).toContainText(ADMIN.email);
  await expect(page.getByRole('radio', { name: 'Read only' })).toBeChecked();
  await expect(page.locator('.ai-consent h1')).toBeFocused();
  await shot(page, '07-connect', { dark: true });
  await page.getByRole('button', { name: "Don't allow" }).click();
  await page.waitForURL(`${APP_BACK}?error=access_denied`);
  await open(page, '/account/#/account/ai', '#ai-address');
  expect(await connections(page)).toBe('');
  expect(await grants(page)).toEqual([]);

  // Allow: back to the app with its code, connected at the level chosen.
  await open(page, await asks(page), FORM);
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await page.waitForURL(/ai-app\.example\/callback\?code=fake-/);
  await open(page, '/account/#/account/ai', '[data-client]');
  expect(await connections(page)).toBe(`${CLIENT}:read`);
  expect(await grants(page)).toEqual([CLIENT]);

  // Read only can't ask for a role; the level is changed here, with the keyboard focus kept.
  expect((await aiCalls(page, ADMIN, 'request_role_change', { person: MEM.email, roles: ['treasurer'] })).code).toBe('level');
  await page.getByLabel('What Practice Claude may do').selectOption('act');
  await expect(page.locator('.os-toast')).toContainText('Saved for Practice Claude');
  await expect(page.getByLabel('What Practice Claude may do')).toBeFocused();
  expect((await first(page, 'select level from ai_connections')).level).toBe('act');

  await page.getByRole('button', { name: 'Disconnect Practice Claude' }).click();
  await expect(page.locator('.ask-dialog')).toContainText('You connected it');
  await shot(page, '13-disconnect');
  await answer(page);
  await expect(page.locator('[data-client]')).toHaveCount(0);
  await expect(page.locator('#ai-connected')).toBeFocused();
  expect((await aiCalls(page, ADMIN, 'whoami', {})).code).toBe('not_connected');
  expect(await grants(page), 'Supabase forgot it too').toEqual([]);
  expect(problems).toEqual([]);
});

test('what an AI asks for waits: on its page, in the Inbox and on Today; turned off, it can only be refused', async ({ page }) => {
  const problems = await connected(page, 'read');
  const card = waitingFor(page);
  await open(page, '/account/#/account/ai', '[data-client]');
  await aiCalls(page, ADMIN, 'request_role_change', { person: MEM.email, roles: ['treasurer'] });   // refused at this level: the list of what it did says it tried
  await sql(page, `update ai_connections set level = 'admin'`);
  const asked = await aiCalls(page, ADMIN, 'request_role_change', { person: MEM.email, roles: ['treasurer'] });
  expect(asked.error, JSON.stringify(asked)).toBeUndefined();
  const setting = await aiCalls(page, ADMIN, 'request_setting_change', { key: 'general.teamName', value: 'Sun Gators' });
  expect(setting.error, JSON.stringify(setting)).toBeUndefined();
  await again(page, '[data-request]');
  await expect(page.locator('[data-request]')).toHaveCount(2);
  await expect(card('Milo Member')).toContainText('Treasurer');
  await expect(card('Milo Member')).toContainText('Prepared by Practice Claude');
  await expect(card('Change this setting?')).toContainText('team name (Team settings)');
  const did = page.locator('[data-log="looked"] .ai-log li');
  await expect(did.first()).toContainText('Asked you to change a setting');
  await expect(page.locator('[data-log="looked"]')).toContainText('Tried to ask for a role change');
  for (const tool of ['whoami', 'my_work', 'list_orders', 'search']) await aiCalls(page, ADMIN, tool, tool === 'search' ? { q: 'pack' } : {});
  await again(page, '[data-request]');
  await expect(did).toHaveCount(5);
  await shot(page, '10-waiting', { dark: true });
  await page.locator('[data-log="looked"]').getByRole('button', { name: 'Show more' }).click();
  expect(await did.count()).toBeGreaterThan(5);
  await expect(did.nth(5)).toBeFocused();
  // What it changed, with the records: one line for a list, and which weren't done.
  const keys = [];
  await sql(page, `select pm_save_project(null, '{"key": "MNT", "name": "Mounts", "visibility": "team"}') from (select set_config('request.jwt.claim.sub', (select id::text from profiles where email = $1), false)) who`, [ADMIN.email]);
  for (const title of ['Weld the mounts', 'Crimp the harness', 'Print the brackets']) { const r = await aiCalls(page, ADMIN, 'create_item', { space: 'MNT', title }); expect(r.data?.key, JSON.stringify(r)).toBeTruthy(); keys.push(r.data.key); }
  const several = await aiCalls(page, ADMIN, 'do', { name: 'workbench_change_item', list: [...keys, 'NO-1'].map((id) => ({ id, changes: { priority: 'high' } })) });
  expect(several.data?.did, JSON.stringify(several)).toHaveLength(3);
  await again(page, '[data-log="changes"]');
  const changed = page.locator('[data-log="changes"] .ai-log li');
  await expect(changed.first()).toContainText('Changed a Workbench item, 4 at once');
  await expect(changed.first()).toContainText('1 didn\'t work');
  await expect(changed.first().getByRole('link', { name: keys[0] })).toHaveAttribute('href', `../projects/#/projects/item/${keys[0]}`);
  await expect(page.locator('[data-log="changes"]')).not.toContainText('Weld');
  await page.locator('[data-log="changes"]').scrollIntoViewIfNeeded();
  if (process.env.AI_SHOTS) await page.locator('[data-log="changes"]').screenshot({ path: `${process.env.AI_SHOTS}/12-changes-card.png` });
  await shot(page, '12-changes');
  // The same two wait in the Inbox and on Today, as one line.
  await open(page, '/inbox/', '.os-inbox-row');
  const line = page.locator('.os-inbox-row', { hasText: 'Your AI asks for your OK on 2 changes' });
  await expect(line).toHaveCount(1);
  await line.click();
  await expect(page.locator('.os-inbox-preview')).toContainText('Nothing happens until you approve');
  await shot(page, '10b-inbox');
  await open(page, '/', '#inbox .os-next');
  const today = page.locator('#inbox :is(.os-next, .today-line)', { hasText: 'Your AI asks for your OK on 2 changes' });
  await expect(today.getByRole('link', { name: /^Decide/ })).toBeVisible();
  await expect(page.locator('#inbox .inbox-n')).toHaveText(String(await page.locator('#inbox :is(.os-next, .today-line)').count()));
  await shot(page, '10c-today');
  await today.getByRole('link', { name: /^Decide/ }).click();
  await expect(page.locator('[data-request]')).toHaveCount(2);
  // Turned off: it can be refused, not approved.
  await sql(page, `update app_settings set value = value || '{"on": false}' where key = 'ai'`);
  await again(page, '[data-request]');
  await expect(card('Milo Member').getByRole('button', { name: 'Change the roles' })).toBeDisabled();
  await expect(card('Milo Member')).toContainText('Turned off');
  await shot(page, '10d-off');
  await card('team name').getByRole('button', { name: "Don't do this" }).click();
  await expect(page.locator('.os-toast')).toContainText('Nothing changed');
  await expect(card('team name')).toHaveCount(0);
  expect((await first(page, `select value ->> 'teamName' t from app_settings where key = 'general'`)).t).not.toBe('Sun Gators');
  expect(problems).toEqual([]);
});

test('approving a role is asked twice and then happens; one that ran out or changed meanwhile does nothing', async ({ page }) => {
  const problems = await connected(page);
  const card = waitingFor(page);
  await aiCalls(page, ADMIN, 'request_role_change', { person: MEM.email, roles: ['treasurer'] });
  await open(page, '/account/#/account/ai', '[data-request]');
  const roles = async () => (await first(page, `select string_agg(role, ',' order by role) r from profile_roles where not auto and user_id = (select id from profiles where email = $1)`, [MEM.email])).r;
  await card('Milo Member').getByRole('button', { name: 'Change the roles' }).click();
  await expect(page.locator('.ask-dialog')).toBeVisible();
  await shot(page, '11-approve-twice');
  await answer(page, false);
  expect(await roles()).toBe('member');
  await card('Milo Member').getByRole('button', { name: 'Change the roles' }).click();
  expect(await answer(page)).toContain('Treasurer');
  await expect(page.locator('.os-toast')).toContainText('you confirmed it');
  expect(await roles()).toBe('treasurer');
  await expect(page.locator('[data-os-inbox-count]:visible')).toHaveCount(0);   // nothing waits any more

  // One nobody looked at for a day has expired, and one that can't be done any more says why.
  await aiCalls(page, ADMIN, 'request_setting_change', { key: 'general.teamName', value: 'Moon Gators' });
  await sql(page, `update ai_requests set created_at = now() - interval '25 hours' where state = 'waiting'`);
  await aiCalls(page, ADMIN, 'request_role_change', { person: MEM.email, roles: ['member'] });
  await again(page, '[data-request]');
  await expect(page.locator('.ai-past', { hasText: 'Moon Gators' })).toContainText('Expired');
  await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email = $1 on conflict do nothing`, [MEM.email]);
  await card('Milo Member').getByRole('button', { name: 'Change the roles' }).click();
  await answer(page);
  await expect(card('Milo Member')).toContainText('changed after your AI prepared it');
  await expect(card('Milo Member').getByRole('button', { name: 'Change the roles' })).toBeDisabled();
  await shot(page, '12-changed-since');
  expect(problems).toEqual([]);
});

test('an order your AI prepared: the page shows the record, one yes each, and the order\'s history says so', async ({ page }) => {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  await page.setViewportSize(LAPTOP);
  await signUp(page, ADMIN, ['admin']);
  await member(page);
  await turnOn(page);
  await sql(page, `insert into ai_connections (user_id, client_id, name, level) select id, $2, 'Practice Claude', 'admin' from profiles where email = $1`, [ADMIN.email, CLIENT]);
  await sql(page, `update app_settings set value = value || '{"budgets": {"field": "budget_line", "amounts": {"Battery": "3000"}, "parents": {}, "block": true}}' where key = 'workflow'`);
  const order = async (num, title, items) => {
    await sql(page, `insert into requests (request_number, title, status, season, requester, subsystem, needed_by, justification, data, created_by)
      select $1, $2, 'Submitted', (select value ->> 'season' from app_settings where key = 'general'), full_name, 'Battery', '2027-02-01', 'For the next pack', '{"budget_line": "Battery"}', id from profiles where email = $3`, [num, title, MEM.email]);
    for (const [i, [name, quantity, price]] of items.entries()) await sql(page, `insert into request_items (request_id, position, item_name, vendor, quantity, unit_price) select id, $2, $3, 'Example Metals', $4, $5 from requests where request_number = $1`, [num, i + 1, name, quantity, price]);
  };
  await order('EX-101', 'Nickel strip and cell holders', [['Nickel strip 0.2 mm', 4, 12.5], ['Cell holder 4x5', 30, 1.1]]);
  await order('EX-102', 'Bigger spot welder', [['Spot welder', 1, 3400]]);
  await order('EX-103', 'Heat shrink', [['Heat shrink 30 mm', 10, 4]]);
  for (const args of [{ order: 'EX-103', decision: 'approve' }, { order: 'EX-102', decision: 'reject', note: 'We can borrow one from the lab this season.' }, { order: 'EX-101', decision: 'approve' }]) {
    const said = await aiCalls(page, ADMIN, 'request_order_decision', args);
    expect(said.error, JSON.stringify(said)).toBeUndefined();
  }
  const status = async (num) => (await first(page, 'select status from requests where request_number = $1', [num])).status;
  await open(page, '/account/#/account/ai', '[data-request]');
  const card = (text) => page.locator('[data-request]', { hasText: text });
  await expect(page.locator('[data-request]')).toHaveCount(3);
  await expect(card('EX-101')).toContainText('Approve this order?');
  await expect(card('EX-101')).toContainText('$83.00');
  await expect(card('EX-101')).toContainText('After this: $2,917.00 left.');
  await expect(card('EX-101')).toContainText('4 × Nickel strip 0.2 mm, $50.00');
  await expect(card('EX-102')).toContainText('your AI wrote');
  await expect(page.getByRole('button', { name: /all/i })).toHaveCount(0);
  await shot(page, '20-confirm-orders', { dark: true });
  // the order moves while the page is open: nothing happens, and the page shows it
  await sql(page, `update request_items set quantity = 40 where item_name = 'Heat shrink 30 mm'`);
  await card('EX-103').getByRole('button', { name: 'Approve the order' }).click();
  await expect(card('EX-103')).toContainText('changed after your AI prepared it');
  await expect(card('EX-103').getByRole('button', { name: 'Approve the order' })).toBeDisabled();
  await shot(page, '21-confirm-changed', { dark: true });
  expect(await status('EX-103')).toBe('Submitted');
  await card('EX-102').getByRole('button', { name: 'Reject the order' }).click();
  await expect(card('EX-102')).toHaveCount(0);
  await card('EX-101').getByRole('button', { name: 'Approve the order' }).click();
  await expect(card('EX-101')).toHaveCount(0);
  expect([await status('EX-101'), await status('EX-102'), await status('EX-103')]).toEqual(['Approved', 'Rejected', 'Submitted']);
  await open(page, '/orders/#/requests/EX-101', '.timeline');
  await expect(page.locator('.timeline')).toContainText('Prepared by their AI, confirmed by Ada Admin.');
  await shot(page, '22-history', { dark: true });
  expect(problems).toEqual([]);
});

test('a lower limit, a page that doesn\'t load, and links that aren\'t right', async ({ page }) => {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  await page.setViewportSize(LAPTOP);
  await signUp(page, ADMIN, ['admin']);
  await turnOn(page, 'read');
  await sql(page, `insert into ai_connections (user_id, client_id, name, level) select id, $2, 'Practice Claude', 'act' from profiles where email = $1`, [ADMIN.email, CLIENT]);
  for (const tool of ['whoami', 'my_work', 'create_item']) await aiCalls(page, ADMIN, tool, {});

  // A lower limit counts at once and says so.
  await open(page, '/account/#/account/ai', '[data-client]');
  await expect(page.locator('[data-client]')).toContainText("because of the team's limit");
  await shot(page, '14-team-limit');
  await open(page, '/admin/#/admin/ai', '.ai-table');
  await expect(page.locator('.ai-table')).toContainText(ADMIN.name);
  await shot(page, '15-admin-in-use', { dark: true });

  // A page that can't load says so, and tries again.
  await open(page, '/account/#/account/ai', '#ai-address');
  await page.evaluate(() => localStorage.setItem('sg-fake-fail', 'ai_home'));
  await page.reload();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.locator('.ai-page')).toHaveCount(0);
  await shot(page, '16-load-failed');
  await page.evaluate(() => localStorage.removeItem('sg-fake-fail'));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#ai-address')).toBeVisible();

  // A link with no AI in it, and a name that tries to look like something else.
  await go(page, '#/account/ai/connect', '.ai-consent');
  await expect(page.locator('.ai-consent')).toContainText("doesn't say which AI");
  await shot(page, '17-broken-link');
  await open(page, '/connect-ai/?authorization_id=../../user', '.ai-consent');
  await expect(page.locator('.ai-consent')).toContainText("doesn't say which AI");
  await open(page, await asks(page, { client: 'x', name: `<img src=x onerror=alert(1)>\u202E ${'very long name '.repeat(8)}`, redirect: 'http://localhost:3118/callback' }), FORM);
  await expect(page.locator('.ai-back-to')).toContainText('a program on this computer (localhost:3118)');
  await expect(page.locator('.ai-consent img')).toHaveCount(0);
  expect((await page.locator('.ai-consent h1 bdi').innerText()).length).toBeLessThanOrEqual(60);
  await shot(page, '18-odd-name');
  expect(problems).toEqual([]);
});

test('the sign-in: signed out first, a failure on either side, a used link, and an app Supabase already knows', async ({ page }) => {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  await page.setViewportSize(LAPTOP);
  await signUp(page, ADMIN, ['admin']);
  await turnOn(page);
  await appPage(page);
  const allow = () => page.getByRole('button', { name: 'Allow', exact: true }).click();
  const signIn = async (who) => {
    await page.fill('#l-email', who.email);
    await page.fill('#l-pass', who.password);
    await page.locator('#auth-form [type="submit"]').click();
  };

  // Signed out: sign in, and come back to the same question.
  const link = await asks(page);
  await page.evaluate(() => localStorage.removeItem('sg-orders-fake-session'));
  await page.goto(link);
  await expect(page.locator('#auth-form')).toBeVisible();
  await expect(page.locator('.auth-sub')).toContainText("You'll go back to where you were.");
  await signIn(ADMIN);
  await expect(page.locator(FORM)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`authorization_id=${link.split('=')[1]}$`));

  // Our own record comes first. If Supabase then fails, it is taken back, and trying again works.
  await setFlag(page, 'sg-fake-fail', 'oauth_approve');
  await allow();
  await expect(page.locator(`${FORM} [role="alert"]`)).toContainText("didn't answer");
  expect(await connections(page)).toBe('');
  await shot(page, '19-approve-failed');
  // The other way round: our record is refused, so Supabase is never asked.
  await setFlag(page, 'sg-fake-fail', 'ai_connect');
  await allow();
  await expect(page.locator(`${FORM} [role="alert"]`)).toBeVisible();
  expect(await grants(page)).toEqual([]);
  await setFlag(page, 'sg-fake-fail', '');
  await page.getByRole('radio', { name: 'Everyday changes', exact: true }).check();
  await allow();
  await page.waitForURL(/ai-app\.example\/callback\?code=/);

  // The same link again: used up.
  await open(page, link, '.ai-consent');
  await expect(page.getByRole('heading', { name: 'This link has run out' })).toBeVisible();
  await shot(page, '20-run-out');

  // Supabase knows it and it's connected here: straight on, at the level it has.
  await open(page, await asks(page), '.ai-consent');
  await expect(page.getByRole('heading', { name: 'Already connected' })).toBeVisible();
  await shot(page, '21-already');
  expect(await connections(page)).toBe(`${CLIENT}:act`);
  await page.getByRole('link', { name: 'Go back to ai-app.example' }).click();
  await page.waitForURL(/ai-app\.example\/callback\?code=/);

  // Supabase knows it but it isn't connected here any more: it has to ask again.
  await open(page, '/account/#/account/ai', '[data-client]');
  await sql(page, 'update ai_connections set revoked_at = now()');
  await open(page, await asks(page), FORM);
  expect(await grants(page)).toEqual([]);
  await expect(page.getByRole('radio', { name: 'Read only' })).toBeChecked();
  // Connected with a level, asked again, and it fails: it keeps the level it had.
  await sql(page, `update ai_connections set revoked_at = null, level = 'act'`);
  await open(page, await asks(page), FORM);
  await expect(page.locator('.ai-consent')).toContainText('connected already, as "Everyday changes"');
  await setFlag(page, 'sg-fake-fail', 'oauth_approve');
  await allow();
  await expect(page.locator(`${FORM} [role="alert"]`)).toBeVisible();
  expect(await connections(page)).toBe(`${CLIENT}:act`);

  expect(problems).toEqual([]);
});

test('the sign-in: turned off in Supabase, run out half-way, another account, and inside another page', async ({ page }) => {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  await page.setViewportSize(LAPTOP);
  await signUp(page, ADMIN, ['admin']);
  await turnOn(page);
  const allow = () => page.getByRole('button', { name: 'Allow', exact: true }).click();

  // Supabase can't say what it knows: no going on. Turned off there: says so.
  await setFlag(page, 'sg-fake-fail', 'oauth_grants');
  await open(page, await asks(page), '#ai-again');
  await setFlag(page, 'sg-fake-fail', '');
  await page.locator('#ai-again').click();
  await expect(page.locator(FORM)).toBeVisible();
  await setFlag(page, 'sg-fake-oauth-off', '1');
  await open(page, await asks(page), '.ai-consent');
  await expect(page.locator('.ai-consent')).toContainText('turned off in Supabase');
  await shot(page, '22-not-set-up');
  await setFlag(page, 'sg-fake-oauth-off', '');

  // Run out while the page was open: nothing stays connected.
  await sql(page, 'delete from ai_connections');
  await open(page, await asks(page), FORM);
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('sg-fake-oauth')); Object.values(s.asks).forEach((a) => (a.until = 0)); localStorage.setItem('sg-fake-oauth', JSON.stringify(s)); });
  await allow();
  await expect(page.getByRole('heading', { name: 'This link has run out' })).toBeVisible();
  expect(await connections(page)).toBe('');

  // Opened by one Admin, then by another in the same browser: only for the first.
  const mine = await asks(page);
  await open(page, mine, FORM);
  await member(page);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'admin' from profiles where email = $1`, [MEM.email]);
  await page.evaluate(() => localStorage.setItem('sg-orders-fake-session', JSON.stringify({ user: { id: '00000000-0000-4000-8000-0000000000e1', email: 'ai-mem@ufl.edu' } })));
  await open(page, mine, '.ai-consent');
  await expect(page.getByRole('heading', { name: 'This link has run out' })).toBeVisible();

  // Inside another page: no question at all.
  const framed = await asks(page);
  await page.route('**/framing-test', (route) => route.fulfill({ contentType: 'text/html', body: `<iframe name="framed" width="900" height="600" src="${framed}"></iframe>` }));
  await page.goto('/framing-test');
  await expect(page.frameLocator('iframe[name="framed"]').locator('.ai-consent')).toContainText("doesn't work inside another page");
  // Nor Your AI, where Approve is.
  await page.route('**/framing-test-2', (route) => route.fulfill({ contentType: 'text/html', body: '<iframe name="framed" width="900" height="600" src="/account/#/account/ai"></iframe>' }));
  await page.goto('/framing-test-2');
  await expect(page.frameLocator('iframe[name="framed"]').locator('.account-page')).toContainText("doesn't work inside another page");
  expect(problems).toEqual([]);
});

test('173: GatorWire: a pin looked up, a wire added, and giving access only after two clicks here', async ({ page }) => {
  const problems = await watch(page, { leave: ['ai-app.example'] });
  const wide = async (name) => { if (process.env.AI_SHOTS) { await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.AI_SHOTS}/${name}.png` }); } };
  await page.setViewportSize(LAPTOP);
  await signUp(page, ADMIN, ['admin']);
  await turnOn(page);
  await member(page);
  await sql(page, `insert into ai_connections (user_id, client_id, name, level) select id, $1, 'Practice Claude', 'admin' from profiles where email = $2`, [CLIENT, ADMIN.email]);
  await sql(page, `select gw_start('Demo car', null, 'file', null, $1) from (select set_config('request.jwt.claim.sub', (select id::text from profiles where email = $2), false)) who`, [JSON.stringify(demoProject()), ADMIN.email]);
  const pin = (await aiCalls(page, ADMIN, 'look_up', { name: 'gatorwire_look', fields: { thing: 'bulkhead plug', pin: '1' } })).data;
  expect(pin.pins[0].goes_to).toEqual(['Battery: CAN H', 'Dash: CAN H']);
  const made = await aiCalls(page, ADMIN, 'do', { name: 'gatorwire_add_wires', fields: { version: pin.version, wires: [{ from: 'Fan plug', from_pin: '1', to: 'Fan', to_pin: '+', gauge: '18 AWG', color: 'red', length: '20 cm' }] } });
  expect(made.data.done).toBe('Added: W-016.');
  expect((await aiCalls(page, ADMIN, 'do', { name: 'gatorwire_give_access', fields: { person: MEM.name } })).data.waiting).toBe(true);

  await open(page, '/account/#/account/ai', '[data-request]');
  const card = page.locator('[data-request]');
  await expect(card).toContainText('Let this person change the wiring?');
  await expect(card).toContainText('Can change the wiring of every car');
  await wide('your-ai-with-a-request');
  await shot(page, '30-gatorwire-request');
  await card.getByRole('button', { name: 'Give access' }).click();
  await expect(page.locator('.ask-dialog')).toContainText(MEM.name);
  await wide('confirm-asked-again');
  await answer(page);
  await expect(card).toHaveCount(0);
  expect((await first(page, 'select count(*)::int n from gw_editors')).n).toBe(1);
  await expect(page.locator('.ai-page')).toContainText('Prepared: Give someone access to change the wiring');
  await wide('your-ai-after-the-yes');

  // A long text that changes: what is there now and what it will be, each to its last word, and nothing folded away.
  await sql(page, `create function aix_zz_words_shows(a jsonb) returns jsonb language sql stable as $$ select jsonb_build_object('title', 'Change these words?', 'yes', 'Change them', 'name', 'A long text',
    'rows', jsonb_build_array(jsonb_build_array('Words', repeat('old words ', 90) || 'OLD-END', a ->> 'words')), 'items', (select jsonb_agg('Line ' || n) from generate_series(1, 8) n)) $$`);
  await sql(page, "create function aix_zz_words(a jsonb) returns jsonb language sql as $$ select '{\"done\": \"Changed 2 of 3 texts.\"}'::jsonb $$");
  await sql(page, `select ai_abilities_add('[{"name": "zz_words", "app": "projects", "kind": "prepare", "title": "Change words", "description": "Change a long text.", "props": {"words": {"type": "string", "maxLength": 3000}}, "required": ["words"]}]')`);
  expect((await aiCalls(page, ADMIN, 'do', { name: 'zz_words', fields: { words: `${'new words '.repeat(90)}\n${'x'.repeat(200)}NEW-END` } })).data.waiting).toBe(true);
  await page.reload();
  await expect(card.locator('.ai-was')).toContainText('OLD-END');
  await expect(card.locator('.ai-will')).toContainText('NEW-END');
  await expect(card.getByText('Line 8')).toBeVisible();
  expect(await card.evaluate((c) => [c, ...c.querySelectorAll('dd, li, span')].filter((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== 'inline').length)).toBe(0);
  await wide('your-ai-a-long-change');
  await card.getByRole('button', { name: 'Change them' }).click();
  await expect(page.locator('.ai-past').first()).toContainText('Changed 2 of 3 texts.');

  // The page opens what the AI saved: the new wire is there.
  await open(page, '/gatorwire/', '.studio-shell');
  await page.locator('.diagram-paper g[data-cell-id="cell-J-003"]').click();
  await expect(page.locator('.gw-side')).toContainText('W-016 to Fan');
  await wide('gatorwire-after-the-ai');
  expect(problems).toEqual([]);
});
