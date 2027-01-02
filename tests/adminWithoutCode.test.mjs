/**
 * What an Admin changes without code (191): each role's first week, the accounts to hand over, how to connect each AI, the line under a page's
 * title, the banner; and History, which puts back every kind of settings for whoever may save them, and nobody else.
 * Through an AI: aiAdmin.test.mjs.
 *
 *   node tests/adminWithoutCode.test.mjs
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { aiTeam, tests } from './support/ai-team.mjs';
import { ACCOUNTS, accountsOf, accountsProblem, accountSettings } from '../orders/js/seasonAccounts.js';
import { APPS } from '../hub/apps.js';
import { permissionChanges, staysAsNow } from '../orders/js/restoreWords.js';

const nothing = () => null;
Object.assign(globalThis, { window: globalThis, localStorage: { getItem: nothing, setItem: nothing, removeItem: nothing }, matchMedia: () => ({ matches: false }), addEventListener: nothing,
  document: { documentElement: { setAttribute: nothing }, addEventListener: nothing, querySelectorAll: () => [] }, location: new URL('http://localhost/') });
const { whoGivesRoles } = await import('../orders/js/messages.js');
const { bannerNow } = await import('../shared/banner.js');
const { cardsOf, openApps } = await import('../hub/cards.js');
const { firstWeekHTML, firstWeekOf, standardFirstWeek, toKeep, toWrite, withFirstWeek } = await import('../orders/js/firstWeek.js');
const { test, done } = tests('Admin without code');
const ROOT = 'https://one.example.test/', url = (p = '') => new URL(p, ROOT).href;
const ROLES = [['member', 'Member'], ['ce', 'Chief'], ['guest', 'Guest'], ['camera', 'Photographer']].map(([key, label]) => ({ key, label }));

await test("a first week: the team's text, else the standard one, under the name the role has now", () => {
  const html = firstWeekHTML(['ce', 'camera'], { roles: ROLES, url });
  assert.ok(html.startsWith('<h3>Member</h3><ul>') && html.includes('<h3>Chief</h3>') && !html.includes('Photographer'));   // no text, no heading
  assert.match(html, /<a href="https:\/\/one\.example\.test\/orders\/#\/new">New request<\/a>/);
  assert.ok(!html.includes('{'), 'every path became an address');
  const saved = withFirstWeek({ gone: 'x', ce: 'Old' }, 'camera', `- Take a [picture](${ROOT}events/#/events).\n- <b>Ask</b> [us](https://example.org/a)`, ROLES, ROOT);
  assert.deepEqual(Object.keys(saved), ['ce', 'camera']);   // a role that is gone isn't kept
  assert.match(saved.camera, /\]\(\{events\/#\/events\}\)/);
  const own = firstWeekHTML(['camera'], { saved, roles: ROLES, url });
  assert.match(own, /<h3>Photographer<\/h3>.*<a href="https:\/\/one\.example\.test\/events\/#\/events">picture<\/a>.*&lt;b&gt;.*<a href="https:\/\/example\.org\/a" target="_blank"/s);
  for (const role of ['member', 'ce', 'treasurer', 'admin', 'subsystem_lead']) assert.equal(toKeep(toWrite(standardFirstWeek(role), url), ROOT), standardFirstWeek(role), role);
  assert.ok(!/javascript:/.test(firstWeekHTML(['camera'], { saved: { camera: '[x]({javascript:alert(1)}) [y](javascript:alert(1))' }, roles: ROLES, url }).replace(/>[^<]*</g, '><')));
});
await test('a first week: what the E-board does is under the position that brought it along', () => {
  const html = (mine, tick) => firstWeekHTML(mine, { saved: { eboard: '- Board job', camera: '- Own job' }, roles: [...ROLES, { key: 'eboard', label: 'E-board' }].map((r) => ({ ...r, in_eboard: tick && r.key === 'camera' })), url });
  assert.match(html(['camera', 'eboard'], true), /<h3>Photographer<\/h3><ul><li>Own job<\/li><li>Board job<\/li><\/ul>$/);
  assert.match(html(['camera', 'eboard'], false), /<h3>E-board<\/h3>/);
  assert.ok(!html(['camera'], true).includes('Board job'));
});
await test('a first week: empty and the standard text keep nothing', () => {
  for (const t of ['', '  ', toWrite(standardFirstWeek('ce'), undefined)]) assert.deepEqual(withFirstWeek({ ce: 'x' }, 'ce', t, ROLES), {});
  assert.equal(firstWeekOf('ce', { ce: ' ' }), standardFirstWeek('ce'));
});
await test('the accounts to hand over: the standard list is kept as nothing, and a name is needed once', () => {
  assert.deepEqual(accountsOf({}), ACCOUNTS);
  assert.deepEqual(accountSettings(ACCOUNTS), {});
  assert.deepEqual(accountSettings([{ key: 'a', name: ' Domain ', note: '' }, { key: 'b', name: '', note: '' }]), { list: [{ key: 'a', name: 'Domain', note: '' }] });
  assert.match(accountsProblem([]), /at least one/);
  assert.match(accountsProblem([{ name: 'A' }, { name: ' a' }]), /same name/);
  assert.match(accountsProblem([{ name: '', note: 'x' }]), /needs a name/);
});
await test('who to ask on a closed page: the roles that can give roles', () => {
  const rights = [['admin', 'users.manage'], ['ce', 'users.manage'], ['guest', 'users.manage'], ['camera', 'events.create']].map(([role, permission]) => ({ role, permission }));
  assert.equal(whoGivesRoles(rights, [...ROLES, { key: 'admin', label: 'Admin' }]), 'a Chief or an Admin');
  assert.equal(whoGivesRoles([], ROLES), 'an Admin');
});
await test('the banner: until its last day, formatted, and nothing in it runs', () => {
  const ann = { text: '**Testing** on [Friday](https://example.org/) <img src=x>', tone: 'odd', until: '2026-12-10' };
  assert.equal(bannerNow(ann, '2026-12-11'), null);
  assert.equal(bannerNow({ text: ' ' }, '2026-01-01'), null);
  const now = bannerNow(ann, '2026-12-10');
  assert.equal(now.tone, 'info');
  assert.match(now.html, /<strong>Testing<\/strong>.*<a href="https:\/\/example\.org\/".*&lt;img/);
});
await test('Help lists the apps by the names the home screen has', () => {
  const s = { cards: { orders: { name: 'Buying', blurb: 'Parts.' }, evals: { section: 'links' } }, order: ['evals'], links: [{ id: 'l1', name: 'Wiki', href: 'https://example.org/' }] };
  const may = openApps(s, (p) => p === 'inventory.view');
  assert.deepEqual([may[0].id, may.find((a) => a.id === 'orders').name, may.find((a) => a.id === 'orders').blurb], ['evals', 'Buying', 'Parts.']);
  assert.ok(may.some((a) => a.id === 'inventory') && !may.some((a) => ['finances', 'admin', 'l1', 'gatorwire', 'vault'].includes(a.id)));
  assert.ok(cardsOf(s).some((a) => a.id === 'l1') && !cardsOf(s).some((a) => APPS.find((x) => x.id === a.id)?.access === 'nobody'));
});

await test('before an earlier version goes back: who gains and loses what, and what stays', () => {
  const change = { now: { ce: ['a', 'b'], member: ['c'], camera: ['a'] }, then: { ce: ['b', 'c', 'd'], member: ['c'] } };
  assert.deepEqual(permissionChanges(change, ROLES, (p) => `May ${p}`), ['Chief gains: May c, May d', 'Chief loses: May a']);
  const now = { push: { on: true }, on: 1, events: { a: 1, poll: 1 } };
  assert.deepEqual(staysAsNow({ on: 2, events: { a: 2 } }, { now, then: { ...now, on: 2, events: { a: 2, poll: 1 } } }), ['push', 'events.poll']);
});

// guides.js loads the page's own code, so its list is read without it
const source = readFileSync(new URL('../orders/js/views/ai/guides.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
const { GUIDES, guidesOf, guideSettings, guideHtml, standardGuide } = new Function('esc', `${source}; return { GUIDES, guidesOf, guideSettings, guideHtml, standardGuide };`)((s) => String(s ?? '').replace(/</g, '&lt;'));
await test('how to connect each AI: one changed guide is kept, the others stay as they come', () => {
  assert.deepEqual(guideSettings(guidesOf({})), {});
  const mine = guidesOf({}).map((g) => (g.key === 'grok' ? { ...g, steps: 'Press **New**.\n\n<b>Paste</b>', note: '' } : g));
  const kept = guideSettings([...mine, { key: 'n', name: 'New AI', open: 'javascript:x', steps: 'a', use: '', note: '' }]);
  assert.deepEqual([kept.list[0], kept.list[3].key, kept.list[3].steps.length > 5, kept.list[6].name], ['chatgpt', 'grok', true, 'New AI']);
  assert.deepEqual(guidesOf(kept)[3], mine[3]);
  assert.deepEqual(guidesOf({ list: ['gone'] }).length, GUIDES.length);
  assert.match(guideHtml(mine[3]), /<li>Press <strong>New<\/strong>\.<\/li><li>&lt;b>Paste/);
  assert.ok(!guideHtml(guidesOf(kept)[6]).includes('javascript'));
  assert.ok(!/<strong><\/strong>|\$\{/.test(GUIDES.map((g) => guideHtml(standardGuide(g.key))).join('')));
});

// ---- the database
const t = await aiTeam();
const { one, db, admin } = t;
const mel = await t.person('Mel Member', ['member']), tia = await t.person('Tia Treasurer', ['treasurer', 'member']);
const cleo = await t.person('Cleo Chief', ['ce', 'member']), gus = await t.person('Gus Guest', ['guest']), other = await t.person('Ola Other', ['member', 'admin']);
const value = async (key) => (await one('select value from app_settings where key = $1', [key]))?.value;
const save = (who, key, v) => t.by(who, 'update_settings_checked', key, v, null);
const refused = (who, key, v, why) => assert.rejects(save(who, key, v), why);
const may = async (who, p) => (await one('select exists (select 1 from role_permissions r join profile_roles x on x.role = r.role where x.user_id = $1 and r.permission = $2) as ok', [who, p])).ok;

await test('each new group is saved by whoever may change that page', async () => {
  const LIST = { list: [{ key: 'domain', name: 'Domain', note: '' }] }, STEPS = { list: ['claude', { key: 'n', name: 'N', open: '', steps: 'Press it.', use: '', note: '' }] };
  for (const [key, v, perm] of [['first_week', { member: '- Say hello' }, 'roles.edit'], ['accounts', LIST, 'seasons.manage'], ['ai_steps', STEPS, 'site.admin']]) {
    for (const who of [mel, tia, cleo, gus]) {
      if (await may(who, perm)) continue;
      await refused(who, key, v, /permission|role|allow|team/i);
    }
    await save(admin, key, v);
    assert.deepEqual(await value(key), v);
    await save(admin, key, {});   // back to the standard one
  }
});
await test('what does not fit is refused, whoever sends it', async () => {
  for (const [key, v] of [['first_week', { 'a b': 'x' }], ['first_week', { member: ' ' }], ['first_week', { member: 5 }], ['first_week', { member: 'x'.repeat(5001) }],
    ['accounts', { list: [] }], ['accounts', { list: [{ key: 'a', name: '' }] }], ['accounts', { list: [{ key: 'a', name: 'A' }, { key: 'b', name: 'a' }] }], ['accounts', { list: [{ key: 'a', name: 'A', password: 'x' }] }], ['accounts', { list: Array.from({ length: 21 }, (_, i) => ({ key: `k${i}`, name: `N${i}` })) }],
    ['ai_steps', { list: [] }], ['ai_steps', { list: ['claude', 'claude'] }], ['ai_steps', { list: [{ key: 'n', name: 'N', open: 'javascript:alert(1)', steps: 'x', use: '', note: '' }] }], ['ai_steps', { list: [{ key: 'n', name: 'N', open: '', steps: '', use: '', note: '' }] }],
    ['appearance', { logoMail: '../x.png' }]]) await refused(admin, key, v, /./);
  assert.deepEqual([await value('first_week'), await value('accounts'), await value('ai_steps')], [{}, {}, {}]);
});
await test('the standard accounts are the same on the page and for an AI', async () => assert.deepEqual((await one('select aix_season_accounts() as a')).a, ACCOUNTS));

const version = async (key, v, at = new Date()) => (await one('insert into settings_history (key, value, changed_at) values ($1, $2, $3) returning id::int as id', [key, JSON.stringify(v), at])).id;
const OLD = new Date('2026-11-20');   // before the updates that brought push, the sign-in page and the Budget line
const back = (who, id) => t.by(who, 'restore_settings_version', id);
await test('every kind of settings goes back, for whoever may save it and nobody else', async () => {
  const division = (await one("insert into org_divisions (name, sort) values ('Zeta', 91) returning id")).id;
  await db.exec("insert into app_settings (key, value) values ('sgaa', '{\"title\": \"New\", \"intro\": \"Later\"}') on conflict (key) do update set value = excluded.value");
  const inventory = { countDays: { A: 10, B: 20, C: 30 }, approvalValue: 5, approvalPct: 6, expiryWarnDays: 7 };
  const stages = { stages: [{ key: 'one', label: 'One' }, { key: 'two', label: 'Two' }] };
  await one("insert into sponsor_cards (name, stage) values ('Sunny Metals', 'gone') returning id");
  for (const [key, v, perm, then = v] of [
    ['onesolar', { cards: {}, links: [], order: ['events'] }, 'site.customize'],
    ['sponsors', { kinds: [], ...stages, income: {} }, 'sponsors.edit'],
    ['inventory', inventory, 'inventory.manage', { ...inventory, blindCounts: false }],
    ['sgaa', { title: 'Old' }, 'sgaa.edit', { title: 'Old', intro: 'Later' }],
    ['gatorwire', { divisions: [division, '00000000-0000-4000-8000-000000000000'] }, 'site.admin', { divisions: [division] }],
    ['ai', { on: false, ceiling: 'read', apps_off: ['finances'] }, 'site.admin', { on: true, ceiling: 'read', apps_off: ['finances'] }],
    ['first_week', { member: 'Hello' }, 'roles.edit'], ['accounts', { list: [{ key: 'x', name: 'X', note: '' }] }, 'seasons.manage'], ['ai_steps', { list: ['claude'] }, 'site.admin'],
  ]) {
    const id = await version(key, v), before = await value(key);
    for (const who of [mel, tia, cleo, gus]) if (!(await may(who, perm)) || who === gus) await assert.rejects(back(who, id), undefined, `${key}: refused`);
    assert.deepEqual(await value(key), before, `${key}: nothing changed`);
    await back(admin, id);
    assert.deepEqual(await value(key), then, key);
    assert.match((await one('select note from settings_history where key = $1 order by id desc limit 1', [key])).note, /^Restored the version from/);
  }
  assert.equal((await one("select stage from sponsor_cards where name = 'Sunny Metals'")).stage, 'one');   // its stage isn't there: the first one
});
await test('History has a name and a Restore button for every kind of settings there is', async () => {
  const code = readFileSync(new URL('../orders/js/views/adminSetup.js', import.meta.url), 'utf8');
  const keysOf = (name) => [...code.split(`const ${name} = {`)[1].split('\n};')[0].matchAll(/(?:^|[,{]) *(\w+): (?=['"[])/gm)].map((m) => m[1]);
  const kinds = (await t.all('select key from app_settings')).map((r) => r.key).filter((k) => k !== 'workflow_open');   // (made by the database from the rules)
  for (const list of ['WHAT', 'RESTORE_PERM']) assert.deepEqual([...kinds, 'permissions'].filter((k) => !keysOf(list).includes(k)), [], list);
});
const set = (key, v) => t.db.query('insert into app_settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, JSON.stringify(v)]);
const change = (who, id) => t.by(who, 'settings_version_change', id);
await test('a version from before push keeps push, its words and the messages that came later as they are now', async () => {
  const now = { ...(await value('notifications')), enabled: true, push: { on: true }, pushTexts: { approved: { title: 'Yes', body: '' } } };
  now.events = { ...now.events, submitted: { email: true, teams: true, push: true }, event_poll: { email: false, teams: false } };
  await set('notifications', now);
  const events = Object.fromEntries(Object.entries(now.events).filter(([k]) => k !== 'event_poll').map(([k, { push, ...e }]) => [k, { ...e, teams: false }]));
  const { event_poll, ...templates } = now.templates;
  const id = await version('notifications', { enabled: false, siteUrl: '', events, templates: { ...templates, approved: { subject: 'Old', body: 'Old' } } }, OLD);
  const then = (await change(admin, id)).then;
  await back(admin, id);
  const v = await value('notifications');
  assert.deepEqual(v, then);
  assert.deepEqual([v.enabled, v.push, v.pushTexts, v.events.event_poll, v.events.submitted, v.templates.event_poll, v.templates.approved.subject],
    [false, { on: true }, now.pushTexts, { email: false, teams: false }, { email: true, teams: false, push: true }, event_poll, 'Old']);
});
await test('push starts on, and going back never turns it on or off; a page that was open then can not save over it', async () => {
  const first = (await one("select id::int as id, value from settings_history where key = 'notifications' and not value ? 'push' order by id desc limit 1"));
  const { push, pushTexts, ...rest } = await value('notifications');
  await set('notifications', { ...rest, push: { on: true } });   // as 189 leaves it
  const opened = (await one("select updated_at::text as at from app_settings where key = 'notifications'")).at;
  await back(admin, first.id);
  const v = await value('notifications');
  assert.deepEqual([v.push, ['submitted', 'event_reminder', 'event_schedule'].map((k) => v.events[k].push)], [{ on: true }, [true, true, true]]);
  await assert.rejects(t.by(other, 'update_settings_checked', 'notifications', { ...rest, push: { on: false } }, opened), /changed|reload/i);
  assert.deepEqual((await value('notifications')).push, { on: true });
  for (const on of [true, false]) {
    await set('notifications', { ...v, push: { on } });
    await back(admin, await version('notifications', { ...v, enabled: !v.enabled, push: { on: !on } }));
    const after = await value('notifications');
    assert.deepEqual([after.push, after.enabled], [{ on }, !v.enabled]);
  }
});
await test('parts that came later stay; parts taken out on purpose, and the empty start, are standard again', async () => {
  const signIn = { title: 'Hello' }, mail = '11111111-2222-3333-4444-555555555555.png';
  const now = { accent: '#112233', logo: 'data:a', logoMail: mail, signIn, helpText: 'Help' };
  const after = async (v, at) => { await set('appearance', now); await back(admin, await version('appearance', v, at)); return value('appearance'); };
  assert.deepEqual(await after({ accent: '', logo: 'data:a' }, OLD), { accent: '', logo: 'data:a', logoMail: mail, signIn, helpText: 'Help' });
  assert.deepEqual(await after({ accent: '', logo: 'data:b' }), { accent: '', logo: 'data:b', helpText: 'Help' });   // the standard sign-in page; another logo's picture goes
  assert.deepEqual([await after({}, OLD), await after({})], [{ signIn }, {}]);
  const form = await value('form'), line = form.requestFields.findIndex((f) => f.key === 'budget_line');
  const without = { ...form, requestFields: form.requestFields.filter((f) => f.key !== 'budget_line') };
  delete without.defaultPriority;
  await back(admin, await version('form', without, OLD));
  const f = await value('form');
  assert.equal(f.requestFields[f.requestFields.findIndex((x) => x.key === 'subsystem') + 1].key, 'budget_line');
  assert.deepEqual([f.requestFields.length, f.defaultPriority, line > 0], [form.requestFields.length, form.defaultPriority, true]);
  await back(admin, await version('form', without));
  assert.ok(!(await value('form')).requestFields.some((x) => x.key === 'budget_line'), 'taken out since then: out again');
  await set('form', form);
  const general = { ...(await value('general')), formerMembersCanSignIn: true };
  await set('general', general);
  await back(admin, await version('general', { teamName: 'Old', requestIdPrefix: 'SG', allowedEmailDomains: general.allowedEmailDomains }));
  assert.deepEqual(await value('general'), { ...general, teamName: 'Old' });
});
await test('permissions: what did not exist yet stays with the roles that have it; the answer before says the same as what happens', async () => {
  const matrix = async () => Object.fromEntries((await t.db.query('select r.key, array(select permission from role_permissions where role = r.key order by 1) as p from roles r')).rows.map((r) => [r.key, r.p]));
  const first = (await one("select id::int as id, value from settings_history where key = 'permissions' order by id limit 1"));
  const known = new Set(Object.values(first.value).flat()), before = await matrix();
  const later = before.treasurer.filter((p) => !known.has(p));
  assert.ok(later.length && first.value.treasurer, 'the Treasurer has one that came later');
  const c = await change(admin, first.id);
  assert.deepEqual(c.now, before);
  await back(admin, first.id);
  const after = await matrix();
  assert.deepEqual({ ...c.now, ...c.then }, after);
  for (const p of later) assert.ok(after.treasurer.includes(p), p);
  for (const r of Object.keys(before).filter((k) => !(k in first.value))) assert.deepEqual(after[r], before[r], `${r} came later`);
  await back(admin, await version('permissions', before));
  assert.deepEqual(await matrix(), before);
});
await test('the approval rules go back, and no budget number changes', async () => {
  const rule = (name, field, op, v) => ({ name, when: { field, op, value: v }, then: { type: 'any' } });
  const budgets = { field: 'budget_line', defaultFrom: 'subsystem', block: true, amounts: { Battery: 500, Cells: 200 }, parents: { Cells: 'Battery' }, order: ['Battery', 'Cells'] };
  await save(admin, 'workflow', { ...(await value('workflow')), rules: [], budgets: { ...budgets, amounts: { Battery: 1 }, rev: (await value('workflow')).budgets?.rev } });
  const rules = [rule('Cells', 'budget_line', 'equals', 'cells'), rule('Two', 'subsystem', 'isOneOf', ['Battery', 'Aero']), rule('Note', 'justification', 'equals', 'Anything'), { name: 'Small', when: { maxTotal: 50 }, then: { type: 'auto' } }];
  const old = await version('workflow', { rules, budgets: { field: 'subsystem', rev: 0, amounts: { Battery: 9999, Gone: 7 } } });
  const gone = await version('workflow', { rules: [rule('Old one', 'budget_line', 'isOneOf', ['Cells', 'Gone'])] });
  await save(admin, 'workflow', { ...(await value('workflow')), rules: [], budgets: { ...budgets, rev: (await value('workflow')).budgets.rev } });   // budgets changed since
  const before = await value('workflow'), kept = (await one('select count(*)::int as n, max(saved_at)::text as at from season_budgets').catch(() => null));
  assert.deepEqual((await change(admin, old)).then, { ...before, rules });
  for (const who of [mel, gus]) await assert.rejects(back(who, old));
  await assert.rejects(back(admin, gone), /The rule "Old one" is for the budget category "Gone", which no longer exists\. Nothing was restored\./);
  await assert.rejects(back(admin, await version('workflow', { rules: [rule('', 'subsystem', 'equals', 'Nowhere')] })), /The rule "Rule 1" is for the budget category "Nowhere"/);
  assert.deepEqual(await value('workflow'), before, 'refused: nothing changed');
  await back(admin, old);
  const after = await value('workflow');
  assert.deepEqual(after.rules, rules);
  assert.deepEqual(after.budgets, before.budgets);
  assert.deepEqual(await one('select count(*)::int as n, max(saved_at)::text as at from season_budgets').catch(() => null), kept);
  // somebody who may change the rules and not see the amounts
  await t.db.exec("insert into roles (key, label) values ('rules', 'Rules') on conflict do nothing; insert into role_permissions (role, permission) values ('rules', 'workflow.edit')");
  await set('ai', { on: true, ceiling: 'act', apps_off: [] });   // (a made-up person connects an AI too)
  const rae = await t.person('Rae Rules', ['rules']);
  await back(rae, await version('workflow', { rules: [] , budgets: { amounts: { Battery: 3 } } }));
  assert.deepEqual([(await value('workflow')).rules, (await value('workflow')).budgets], [[], before.budgets]);
});
await test('the standard alumni message says "Alumni page"; a text somebody wrote is left alone', async () => {
  const sql = readFileSync(new URL('../supabase/migrations/' + readdirSync(new URL('../supabase/migrations/', import.meta.url)).find((f) => f.endsWith('_admin_without_code.sql')), import.meta.url), 'utf8');
  const parts = sql.match(/update public\.app_settings set value = jsonb_set\(value, '\{templates,sgaa_message[^;]*;/g);
  assert.equal(parts.length, 2);
  const text = async (m) => { const n = await value('notifications'); await set('notifications', { ...n, templates: { ...n.templates, sgaa_message: m } }); for (const p of parts) await t.db.exec(p); return (await value('notifications')).templates.sgaa_message; };
  const body = (page) => `Hi {first_name}, {from_name} ({from_kind}) sent you a message on the ${page}.\nAbout: {need}\n{details}\nReply to this email to answer {from_name} directly.`;
  assert.deepEqual(await text({ subject: 'Alumni hub: {what}', body: body('alumni hub') }), { subject: 'Alumni page: {what}', body: body('Alumni page') });
  const own = { subject: 'Our alumni hub: {what}', body: `${body('alumni hub')}\nThanks!` };
  assert.deepEqual(await text(own), own);
});
await test('going back never turns AI access on or off', async () => {
  for (const on of [false, true]) {
    await set('ai', { on, ceiling: 'read', apps_off: [] });
    await back(admin, await version('ai', { on: !on, ceiling: 'act', apps_off: ['finances'] }));
    assert.deepEqual(await value('ai'), { on, ceiling: 'act', apps_off: ['finances'] });
  }
  await set('ai', { on: false, ceiling: 'act', apps_off: [] });
});
await test('the accounts and their history: only for whoever may open New season', async () => {
  await set('accounts', { list: [{ key: 'x', name: 'Secret place', note: '' }] });
  const id = (await one("select max(id)::int as id from settings_history where key = 'accounts'")).id;
  for (const who of [admin, tia, cleo, mel, gus]) {
    const yes = await may(who, 'seasons.manage') && who !== gus;
    assert.equal(yes, who !== mel && who !== gus);
    const seen = await t.as(who, async () => [(await db.query("select 1 from app_settings where key = 'accounts'")).rows.length, (await db.query('select 1 from settings_history where id = $1', [id])).rows.length,
      (await db.query('select aix_season_accounts() as a')).rows[0].a?.[0].name ?? null]);
    assert.deepEqual(seen, yes ? [1, 1, 'Secret place'] : [0, 0, null]);
    if (yes) assert.equal((await change(who, id)).then.list[0].name, 'Secret place'); else await assert.rejects(change(who, id));
    if (who === mel) assert.ok(await t.as(who, async () => (await db.query("select 1 from app_settings where key = 'first_week'")).rows.length), 'the other settings stay open to the team');
  }
  await save(admin, 'accounts', {});
});
await done();
