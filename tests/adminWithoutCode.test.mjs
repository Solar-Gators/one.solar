/**
 * What an Admin changes without code (191): each role's first week, the accounts to hand over, how to connect each AI, the line under a page's
 * title, the banner; and History, which puts back every kind of settings for whoever may save them, and nobody else.
 * Through an AI: aiAdmin.test.mjs.
 *
 *   node tests/adminWithoutCode.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiTeam, tests } from './support/ai-team.mjs';
import { ACCOUNTS, accountsOf, accountsProblem, accountSettings } from '../orders/js/seasonAccounts.js';
import { APPS } from '../hub/apps.js';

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
const cleo = await t.person('Cleo Chief', ['ce', 'member']), gus = await t.person('Gus Guest', ['guest']);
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

const version = async (key, v) => (await one('insert into settings_history (key, value) values ($1, $2) returning id::int as id', [key, JSON.stringify(v)])).id;
const back = (who, id) => t.by(who, 'restore_settings_version', id);
await test('every kind of settings goes back, for whoever may save it and nobody else', async () => {
  const division = (await one("insert into org_divisions (name, sort) values ('Zeta', 91) returning id")).id;
  await db.exec("insert into app_settings (key, value) values ('sgaa', '{\"title\": \"New\", \"intro\": \"Later\"}') on conflict (key) do update set value = excluded.value");
  const inventory = { countDays: { A: 10, B: 20, C: 30 }, approvalValue: 5, approvalPct: 6, expiryWarnDays: 7 };
  const stages = { stages: [{ key: 'one', label: 'One' }, { key: 'two', label: 'Two' }] };
  await one("insert into sponsor_cards (name, stage) values ('Sunny Metals', 'gone') returning id");
  for (const [key, v, perm, then = v] of [
    ['onesolar', { cards: {}, links: [], order: ['events'] }, 'site.customize'],
    ['sponsors', stages, 'sponsors.edit'],
    ['inventory', inventory, 'inventory.manage'],
    ['sgaa', { title: 'Old' }, 'sgaa.edit', { title: 'Old', intro: '', howToHelp: '', giveUrl: '', giveLabel: '' }],
    ['gatorwire', { divisions: [division, '00000000-0000-4000-8000-000000000000'] }, 'site.admin', { divisions: [division] }],
    ['ai', { on: false, ceiling: 'read', apps_off: ['finances'] }, 'site.admin'],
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
  await back(admin, await version('ai', { on: false, ceiling: 'act', apps_off: [] }));
});
await done();
