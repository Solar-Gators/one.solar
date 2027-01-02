/**
 * Admin through an AI: reading, and changes that wait for the person's press, one at a time with what it was.
 *
 *   node tests/aiAdmin.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiTeam, tests } from './support/ai-team.mjs';
import { STANDARD } from '../shared/sign-in-page.js';

const t = await aiTeam();
const { db, one, all, admin } = t;
const { test, done } = tests('Admin, through an AI');
const mel = await t.person('Mel Member', ['member']), tia = await t.person('Tia Treasurer', ['treasurer', 'member']);
const value = async (key) => (await one('select value from app_settings where key = $1', [key]))?.value;
const text = (x) => JSON.stringify(x);
// workflow.js itself loads the Supabase library from the web, so its list is read from the file
const page = readFileSync(new URL('../orders/js/workflow.js', import.meta.url), 'utf8').split('export const PLACEHOLDERS = [')[1].split('\n];')[0];
const words = [...page.matchAll(/^\s*\['(\w+)'/gm)].map((m) => m[1]);

await test('settings and their history: read as the page allows, back to a version', async () => {
  assert.match(text(await t.look(mel, 'admin_settings', { group: 'general', q: 'season' })), /2026-2027|season/);
  await t.does(admin, 'admin_home_link', { action: 'add', name: 'Rules', address: 'https://example.org/rules', words: 'The rulebook' });
  assert.match(text(await t.waiting(admin)), /https:\/\/example\.org\/rules/);
  await t.confirm(admin);
  const link = (await value('onesolar')).links.find((l) => l.name === 'Rules');
  assert.deepEqual([link.href, (await value('onesolar')).cards[link.id].show], ['https://example.org/rules', 'signedIn']);
  await t.does(admin, 'admin_home_link', { action: 'change', which: 'Rules', words: 'All rules' });
  assert.deepEqual((await t.waiting(admin))[0].facts.rows, [['Words under it', 'The rulebook', 'All rules']]);
  await t.confirm(admin);
  const v = (await t.look(admin, 'admin_settings_history', { group: 'onesolar' })).versions;
  await t.does(admin, 'admin_restore_settings', { id: v[1].id, note: 'x' });
  assert.match(text(await t.waiting(admin)), /"All rules","The rulebook"/);
  await t.confirm(admin);
  assert.equal((await value('onesolar')).links[0].blurb, 'The rulebook');
  await t.refused(/must start with https/, admin, 'admin_home_link', { action: 'add', name: 'x', address: 'javascript:alert(1)' });
  await t.refused(/isn't used with remove/, admin, 'admin_home_link', { action: 'remove', which: 'Rules', words: 'x' });
  await t.refused(/./, mel, 'admin_home_link', { action: 'remove', which: 'Rules' });
  await db.query(`insert into settings_history (key, value) values ('workflow', '{"rules": []}')`);
  await t.refused(/on the website only/, admin, 'admin_restore_settings', { id: (await one('select max(id)::int as id from settings_history')).id });
  const kept = async (key, v) => (await one('insert into settings_history (key, value) values ($1, $2) returning id::int as id', [key, JSON.stringify(v)])).id;
  await t.refused(/on the website only/, admin, 'admin_restore_settings', { id: await kept('permissions', { treasurer: ['site.admin'] }) });
  // whatever is different is on the page (what the version didn't have yet stays, 191): the order, 5 and "5", empty ones, a line with a comma in it
  const put = (v) => db.query("insert into app_settings (key, value) values ('inventory', $1) on conflict (key) do update set value = excluded.value", [JSON.stringify(v)]);
  const inventory = await value('inventory');
  await put({ a: ['x', 'y'], b: 5, c: true, d: ['one, two'], e: 'same', 'f.g': 1, h: [1, 2] });
  const shown = await t.raw(admin, 'admin_restore_settings_shows', { id: await kept('inventory', { a: ['y', 'x'], b: '5', c: 'true', d: ['one', 'two'], e: 'same', f: { g: 1 }, h: [2, 1], i: null, j: [], k: {}, l: '' }) });
  assert.deepEqual(shown.rows.sort(), [['a', 'x, y', 'y, x'], ['b', '5', '"5"'], ['c', 'true', '"true"'], ['d', '["one, two"]', 'one, two'], ['f.g', '', '1'], ['h', '[1, 2]', '[2, 1]'], ['i', '', 'null'], ['j', '', '[]'], ['k', '', '{}'], ['l', '', '""']].sort());
  await db.query("update app_settings set value = coalesce($1::jsonb, '{}') where key = 'inventory'", [inventory ? JSON.stringify(inventory) : null]);
  // an app that is left out is left out here too
  const ledger = await kept('ledger', { ...await value('ledger'), showStepsInOrders: 'requester' });
  await t.does(admin, 'admin_restore_settings', { id: ledger }, { other: { id: await kept('ledger', { ...await value('ledger'), showStepsInOrders: 'team' }) } });
  await t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  await t.team(['finances']);
  await t.refused(/no version with that number/, admin, 'admin_restore_settings', { id: ledger });
  await t.team();
});

await test('one line of a list on the order form', async () => {
  await t.refused(/./, mel, 'admin_list_line', { list: 'Priority', action: 'add', line: 'Later' });
  await t.does(admin, 'admin_list_line', { list: 'Priority', action: 'add', line: 'Later' });
  await t.confirm(admin);
  assert.deepEqual((await value('form')).priorities, ['Normal', 'High', 'Urgent', 'Later']);
  await t.does(admin, 'admin_list_line', { list: 'Priority', action: 'rename', line: 'Normal', new_name: 'Usual' });
  assert.match(text(await t.waiting(admin)), /It was the usual one/);
  await t.confirm(admin);
  assert.deepEqual([(await value('form')).priorities[0], (await value('form')).defaultPriority], ['Usual', 'Usual']);
  await t.refused(/people_save_place/, admin, 'admin_list_line', { list: 'Subsystem', action: 'add', line: 'x' });
});

await test('an AI prepares a change, its person confirms; not for somebody who may not', async () => {
  await t.does(admin, 'admin_warnings', { warning: 'delivery_late', value: 21 });
  await t.confirm(admin);
  assert.deepEqual(await value('limits'), { delivery_late: 21 });
  await t.does(admin, 'admin_warnings', { warning: 'delivery_late', standard: true });
  await t.confirm(admin);
  assert.deepEqual(await value('limits'), {});
  await t.refused(/./, mel, 'admin_warnings', { warning: 'delivery_late', value: 21 });
  await t.does(admin, 'admin_warnings', { warning: 'dept_late', value: 10 });
  await t.does(admin, 'admin_warnings', { warning: 'files_stopped', value: 30 });
  await t.confirm(admin);
  assert.deepEqual(await value('limits'), { files_stopped: 30 });
  await t.refused(/./, mel, 'admin_warnings', { warning: 'messages_stopped', value: 0 });
});

await test('the standard self-eval questions, and back to the built-in ones', async () => {
  const builtIn = await t.by(admin, 'eval_default_questions');
  await t.does(admin, 'evals_standard_questions', { questions: [{ question: 'What went well?', hint: 'One thing' }] });
  await t.confirm(admin);
  assert.deepEqual((await t.by(admin, 'eval_default_questions')).map((q) => q.text), ['What went well?']);
  await t.does(admin, 'evals_standard_questions', { built_in: true });
  await t.confirm(admin);
  assert.deepEqual(await t.by(admin, 'eval_default_questions'), builtIn);
});

await test('messages: the words, what failed, never one about an evaluation', async () => {
  assert.ok(words.length > 20);
  assert.deepEqual((await one('select aix_message_words() as w')).w, words);
  await t.refused(/isn't a word a message can fill in/, admin, 'admin_message', { message: 'approved', subject: 'Yes: {titel}' });
  await t.does(admin, 'admin_message', { message: 'approved', subject: 'Yes: {title}', to_teams: false });
  assert.match(text(await t.waiting(admin)), /"Approved: \{title\}","Yes: \{title\}".*"Yes","No"/);
  await t.confirm(admin);
  const n = await value('notifications');
  assert.deepEqual([n.templates.approved.subject, n.events.approved, !!n.templates.approved.body], ['Yes: {title}', { email: true, teams: false }, true]);
  const add = async (event, status, payload = {}) => (await one(`insert into notification_outbox (event, recipient_id, email, channel, payload, status, failed_at, attempts) values ($1, $2, 'a@ufl.edu', 'email', $3, $4, now(), 3) returning id::int as id`, [event, admin, payload, status])).id;
  const ok = await add('approved', 'failed', { title: 'Bolts' }), secret = await add('eval_update', 'failed', { what: 'eval shared', app_path: 'evals/#/evals/1' });
  const r = await t.look(admin, 'admin_sent');
  assert.deepEqual([r.messages.map((m) => m.id), r.total], [[ok], 1]);
  assert.match(await t.refused(/There is no message/, admin, 'admin_send_again', { ids: [String(secret)] }), new RegExp(`no message ${secret} here`));
  const second = await add('received', 'failed', { title: 'Nuts' });
  await t.does(admin, 'admin_send_again', { ids: [String(ok)], note: 'x' }, { other: { ids: [String(second)] } });
  await db.query('delete from notification_outbox where id = $1', [second]);
  await t.confirm(admin);
  assert.equal((await one('select status from notification_outbox where id = $1', [ok])).status, 'pending');
  // only kinds known to have nothing to do with evaluations, and nothing that says a word about one
  const kinds = (await one("select prosrc from pg_proc where proname = 'aix_outbox_ok'")).prosrc.match(/'\{(.*?)\}'/)[1].split(',');
  assert.ok(kinds.includes('approved') && !kinds.some((k) => /eval/.test(k)));
  for (const [e, p] of [['some_new_kind', { title: 'x' }], ['project_update', { title: 'Your eval was shared' }], ['project_update', { what: 'Vic hands over 1 evaluation about Max' }]]) await add(e, 'failed', p);
  assert.equal((await t.look(admin, 'admin_sent')).total, 0);
  for (let i = 0; i < 3; i++) await t.does(admin, 'admin_test_message');
  await t.refused(/Three test messages/, admin, 'admin_test_message');
  assert.equal((await one(`select recipient_id from notification_outbox where event = 'test'`)).recipient_id, admin);
  await t.refused(/./, tia, 'admin_sent');
});

await test('problems: reported by anyone, read and solved by Admins', async () => {
  await t.does(mel, 'report_problem', { text: 'The button does nothing.', page: 'orders/' });
  const r = (await t.look(admin, 'admin_problems', { reports_only: true })).problems[0];
  assert.deepEqual([r.what, r.who], ['The button does nothing.', 'Mel Member']);
  await t.refused(/./, mel, 'admin_problems');
  await t.does(admin, 'admin_solve_problem', { id: r.id });
  assert.equal((await one('select status from client_errors where id = $1', [r.id])).status, 'resolved');
});

await test('roles: one permission at a time, the others stay', async () => {
  const label = (k) => one('select label from permissions where key = $1', [k]).then((r) => r.label);
  await t.refused(/./, tia, 'admin_position', { action: 'allow', position: 'Member', permission: await label('site.admin') });
  const before = (await all(`select permission from role_permissions where role = 'treasurer' order by 1`)).map((x) => x.permission);
  await t.does(admin, 'admin_position', { action: 'allow', position: 'Treasurer', permission: await label('site.customize') });
  await t.confirm(admin);
  assert.deepEqual((await all(`select permission from role_permissions where role = 'treasurer' order by 1`)).map((x) => x.permission), [...before, 'site.customize'].sort());
  await t.does(admin, 'admin_position', { action: 'add', new_name: 'Photographer' });
  await t.confirm(admin);
  await t.does(admin, 'admin_position', { action: 'rename', position: 'Photographer', new_name: 'Media' });
  await t.confirm(admin);
  await t.setRoles(mel, ['member', 'photographer']);
  await t.does(admin, 'admin_position', { action: 'delete', position: 'Media' });
  assert.match(text(await t.waiting(admin)), /Mel Member/);
  await t.confirm(admin);
  assert.equal(await one(`select 1 as x from roles where label = 'Media'`), undefined);
  // 200: part of the E-board or not: who joins is on the page, and nothing happens before the yes
  await t.person('Ivy Inventory', ['inventory_manager', 'member']);
  const ivy = async () => (await one("select count(*)::int n from profile_roles r join profiles p on p.id = r.user_id where p.full_name = 'Ivy Inventory' and r.role = 'eboard'")).n;
  await t.refused(/can't do that/, mel, 'admin_position', { action: 'eboard', position: 'Inventory manager' });
  await t.refused(/isn't a position/, admin, 'admin_position', { action: 'eboard', position: 'Member' });
  await t.does(admin, 'admin_position', { action: 'eboard', position: 'Inventory manager' });
  assert.match(text(await t.waiting(admin)), /Ivy Inventory/);
  assert.equal(await ivy(), 0);
  await t.confirm(admin);
  assert.equal(await ivy(), 1);
  await t.does(admin, 'admin_position', { action: 'not_eboard', position: 'Inventory manager' });
  await t.confirm(admin);
  assert.equal(await ivy(), 0);
  await t.refused(/isn't used with rename/, admin, 'admin_position', { action: 'rename', position: 'Treasurer', new_name: 'x', permission: 'y' });
});

await test('SharePoint folders', async () => {
  await db.exec(`insert into org_divisions (name, sort) values ('Zeta', 91); insert into org_subsystems (division_id, name) select id, 'Zeta One' from org_divisions where name = 'Zeta'; insert into sharepoint_channels (library, folder, guessed) values ('Docs', 'Zeta stuff', true)`);
  await t.refused(/./, mel, 'admin_sharepoint');
  await t.does(admin, 'admin_set_sharepoint', { folder: 'Zeta stuff', goes_to: 'Zeta One' });
  await t.confirm(admin);
  assert.equal((await t.look(admin, 'admin_sharepoint')).folders.find((f) => f.folder === 'Zeta stuff').goes_to, 'Zeta One');
});
await test("a role's first week, and the accounts to hand over (191)", async () => {
  await t.does(admin, 'admin_first_week', { role: 'Member', text: '- Look at [Events](https://one.ufsolargators.org/events/)', note: 'x' }, { other: { role: 'Treasurer' } });
  await t.confirm(admin);
  assert.deepEqual(await value('first_week'), { member: '- Look at [Events]({events/})' });
  await t.refused(/like that already/, admin, 'admin_first_week', { role: 'Treasurer', text: '' });
  await t.refused(/no first week/, admin, 'admin_first_week', { role: 'Guest', text: 'x' });
  await t.does(admin, 'admin_first_week', { role: 'member', text: '' });
  await t.confirm(admin);
  assert.deepEqual(await value('first_week'), {});
  const names = async () => (await one('select aix_season_accounts() as a')).a.map((x) => x.name);
  await t.does(admin, 'admin_season_accounts', { action: 'add', name: 'Domain', about: 'The address of the site', after: 'GitHub', note: 'x' }, { other: { after: 'Supabase' } });
  await t.confirm(admin);
  assert.deepEqual(await names(), ['Supabase', 'GitHub', 'Domain', 'Email flow', 'Team Gmail']);
  await t.does(admin, 'admin_season_accounts', { action: 'change', which: 'domain', name: 'Web address', about: '', after: '' }, { other: { which: 'GitHub' } });
  await t.confirm(admin);
  assert.equal((await names())[0], 'Web address');
  await t.does(admin, 'admin_season_accounts', { action: 'remove', which: 'Supabase' });
  await t.confirm(admin);
  await t.refused(/same name/, admin, 'admin_season_accounts', { action: 'add', name: 'github' });
  await t.refused(/isn't used with remove/, admin, 'admin_season_accounts', { action: 'remove', which: 'GitHub', name: 'x' });
  await t.does(admin, 'admin_season_accounts', { action: 'standard' });
  await t.confirm(admin);
  assert.deepEqual(await names(), ['Supabase', 'GitHub', 'Email flow', 'Team Gmail']);
  for (const [name, args] of [['admin_first_week', { role: 'Member', text: 'x' }], ['admin_season_accounts', { action: 'add', name: 'x' }]]) await t.refused(/./, mel, name, args);
  // who may connect an AI, what people press to do it, and a board whose stages move cards: on the website only
  for (const [key, v] of [['ai', { on: false }], ['ai_steps', { list: ['claude'] }], ['sponsors', { stages: [{ key: 'a', label: 'A' }] }]]) {
    const id = (await one('insert into settings_history (key, value) values ($1, $2) returning id::int as id', [key, JSON.stringify(v)])).id;
    await t.refused(/on the website only/, admin, 'admin_restore_settings', { id });
  }
});
await test('the cards of the home screen', async () => {
  const { APPS, SECTIONS } = await import('../hub/apps.js');
  assert.deepEqual((await all('select id, name, blurb, icon, section from aix_home_apps() order by n')), APPS.map(({ id, name, blurb, icon, section }) => ({ id, name, blurb, icon, section: section || 'apps' })));
  assert.deepEqual((await all("select id, name from aix_home_sections('{}') order by n")), SECTIONS);
  const cards = async () => (await value('onesolar')).cards?.orders, no = async () => t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  await t.does(admin, 'admin_home_card', { which: 'Orders', name: 'Buying', words: 'Buy things.', sign: '🛒', section: 'Links', who_sees: 'positions', positions: ['Treasurer'], after: '', note: 'x' }, { other: { which: 'Events', section: 'Engineering tools', positions: ['Admin'], after: 'Solar Gators website' } });
  await t.confirm(admin);
  assert.deepEqual(await cards(), { name: 'Buying', blurb: 'Buy things.', icon: '🛒', section: 'links', show: 'roles', roles: ['treasurer'] });
  assert.equal((await all("select id from aix_home_cards((select value from app_settings where key = 'onesolar')) where section = 'links' order by n"))[0].id, 'orders');
  await t.refused(/like that already/, admin, 'admin_home_card', { which: 'orders', name: 'Buying' });
  await t.does(admin, 'admin_home_card', { which: 'Buying', as_it_came: true });
  await t.confirm(admin);
  assert.equal(await cards(), undefined);
  await t.does(admin, 'admin_home_card', { which: 'Events', after: 'Inventory' });
  await t.confirm(admin);
  const ids = (await all("select id from aix_home_cards((select value from app_settings where key = 'onesolar')) order by n")).map((x) => x.id);
  assert.equal(ids[ids.indexOf('events') - 1], 'inventory');
  await t.refused(/./, mel, 'admin_home_card', { which: 'Events', who_sees: 'nobody' });
});
await test('every field somebody says yes to is on the page', async () => {
  const no = async () => t.by(admin, 'ai_request_decide', (await t.waiting(admin))[0].id, false);
  const label = (k) => one('select label from permissions where key = $1', [k]).then((r) => r.label);
  for (const n of ['Alpha', 'Beta']) { await t.does(admin, 'admin_home_link', { action: 'add', name: n, address: 'https://example.org/' + n, sign: '📌', for_everyone: true, note: 'x' }); await t.confirm(admin); }
  await t.does(admin, 'admin_home_link', { action: 'change', which: 'Alpha', words: 'New' }, { other: { which: 'Beta' } });
  await no();
  await db.query(`update app_settings set value = jsonb_set(value, '{requestFields}', coalesce(value -> 'requestFields', '[]') || '[{"key": "trip", "label": "Trip", "type": "select", "options": ["FSGP", "ASC"]}]') where key = 'form'`);
  await t.does(admin, 'admin_list_line', { list: 'Priority', action: 'add', line: 'Someday', note: 'x' }, { other: { list: 'Trip' } });
  await no();
  await t.does(admin, 'admin_message', { message: 'approved', subject: 'S {title}', body: 'B {title}', by_email: false, to_teams: true, by_push: true, push_title: 'P {title}', push_text: 'Q {requester}', note: 'x' }, { other: { message: 'rejected' } });
  await no();
  await t.does(admin, 'admin_position', { action: 'allow', position: 'Treasurer', permission: await label('people.accept'), note: 'x' }, { other: { position: 'Member', permission: await label('roles.edit') } });
  await no();
  await db.exec(`insert into sharepoint_channels (library, folder, guessed) values ('Other', 'Zeta stuff', true), ('Docs', 'Second', true)`);
  await t.does(admin, 'admin_set_sharepoint', { folder: 'Second', goes_to: 'Zeta', note: 'x' }, { other: { goes_to: 'nowhere' } });
  await no();
  await t.does(admin, 'admin_set_sharepoint', { folder: 'Zeta stuff', library: 'Docs', hidden: true }, { other: { library: 'Other' } });
  await no();
  await t.does(admin, 'admin_set_sharepoint', { folder: 'Zeta stuff', library: 'Docs', hidden: true }, { other: { folder: 'Second' } });
  await no();
});
await test('the sign-in page: the words and the links, after the person\'s yes, and what the page says now', async () => {
  const cleo = await t.person('Cleo Chief', ['ce', 'member']), PIC = '11111111-2222-3333-4444-555555555555.jpg', look = () => value('appearance'), before = await look();
  assert.deepEqual(await one('select aix_sign_in_standard() as s').then((r) => r.s), { title: STANDARD.title, text: STANDARD.text, links: STANDARD.links });
  await t.by(admin, 'update_settings', 'appearance', {});
  const says = async (q) => JSON.stringify((await t.look(admin, 'admin_settings', { group: 'appearance', q })).settings);
  assert.match(await says('title'), /engineering hub/);
  await t.does(admin, 'admin_sign_in_page', { title: 'Our workshop', text: 'All in one place.', message: 'Use your school email.', note: 'x' });
  await t.confirm(admin);
  assert.deepEqual(await look(), { signInMessage: 'Use your school email.', signIn: { title: 'Our workshop', text: 'All in one place.' } });
  await t.does(admin, 'admin_sign_in_page', { link: 'add', name: 'Shop', address: 'https://example.org/shop', after: 'Team wiki' }, { other: { after: 'Alumni' } });
  await t.confirm(admin);
  assert.deepEqual((await look()).signIn.links.map((l) => l.name), ['Solar Gators website', 'Team wiki', 'Shop', 'Alumni']);
  await t.does(admin, 'admin_sign_in_page', { link: 'change', which: 'shop', name: 'Our shop', address: '/events/', after: '' }, { other: { which: 'Alumni' } });
  await t.confirm(admin);
  assert.deepEqual((await look()).signIn.links[0], { name: 'Our shop', href: '/events/' });
  await t.does(admin, 'admin_sign_in_page', { link: 'remove', which: 'Our shop' }, { other: { which: 'Alumni' } });
  await t.confirm(admin);
  assert.ok(!('links' in (await look()).signIn), 'the standard ones are kept as nothing');
  await t.does(admin, 'admin_sign_in_page', { title: '', text: STANDARD.text, message: '' });
  await t.confirm(admin);
  assert.deepEqual(await look(), { signInMessage: '' });
  await t.by(admin, 'update_settings', 'appearance', { signIn: { picture: PIC } });
  await t.does(admin, 'admin_sign_in_page', { picture_description: 'The team at the track' });
  await t.confirm(admin);
  assert.deepEqual((await look()).signIn, { picture: PIC, alt: 'The team at the track' });
  await t.refused(/address of "x"/, admin, 'admin_sign_in_page', { link: 'add', name: 'x', address: 'javascript:alert(1)' });
  await t.refused(/no link called/, admin, 'admin_sign_in_page', { link: 'remove', which: 'Nothing' });
  await t.refused(/isn't used with/, admin, 'admin_sign_in_page', { title: 'x', name: 'y' });
  await t.refused(/like that already/, admin, 'admin_sign_in_page', { title: STANDARD.title });
  for (const who of [mel, cleo]) await t.refused(/./, who, 'admin_sign_in_page', { title: 'x' });
  await t.by(admin, 'update_settings', 'appearance', before || {});
});

await db.close();
done();
