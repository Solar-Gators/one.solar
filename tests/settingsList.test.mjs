/**
 * The one list of settings (shared/settings-list.js) and its forgiving search (shared/find-words.js): no settings page is
 * missing, every address and spot exists, nobody is offered what they may not change, and everyday words find the right one.
 *
 *   node tests/settingsList.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { SETTINGS, GROUPS, findSettings, mySettings, settingGroups, settingHref, whereShown } from '../shared/settings-list.js';
import { findIn, markWords, stem, typos, wordMatch } from '../shared/find-words.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const all = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => read(`${dir}/${f}`)).join('\n');

const router = read('orders/js/router.js');
const evals = read('evals/index.html');
const sgaa = read('sgaa/app.js');
const pages = `${all('orders/js')}\n${evals}\n${sgaa}\n${read('account/index.html')}`;
const ROUTES = [...router.matchAll(/pattern: (\/.+?\/)(?=, (?:nav|view|redirect))/g)].map((m) => new RegExp(m[1].slice(1, -1)));
const TABS = [...read('orders/js/access.js').match(/export const ADMIN_TABS = \[([\s\S]*?)\n\];/)[1].matchAll(/\['(\w+)', '([^']+)', (\[[^\]]*\]|\w+), '([^']+)'(, true)?\]/g)]
  .map(([, key, label, perms, group, hidden]) => ({ key, label, group, hidden: Boolean(hidden), perms: perms.startsWith('[') ? [...perms.matchAll(/'([\w.]+)'/g)].map((m) => m[1]) : null }));
const PERMISSIONS = new Set([...readdirSync(new URL('../supabase/migrations/', import.meta.url))].filter((f) => f.endsWith('.sql'))
  .flatMap((f) => [...read(`supabase/migrations/${f}`).matchAll(/'([a-z]+\.[a-z]+)'/g)].map((m) => m[1])));
const everywhere = SETTINGS.flatMap((s) => [s, ...(s.spots || []).map((p) => ({ ...s, ...p }))]);

const member = new Set(['inventory.view', 'inventory.use', 'projects.view']);
const as = (perms, onTeam = true) => ({ can: (p) => perms.has(p), member: onTeam });
const ADMIN = { can: () => true, member: true };

test('the source was read: routes, Admin pages and permissions', () => {
  assert.ok(ROUTES.length > 90, `${ROUTES.length} routes`);
  assert.ok(TABS.length > 20, `${TABS.length} Admin pages`);
  assert.ok(PERMISSIONS.has('site.admin'));
});

test('every Admin and Orders settings page is on the list, for the same people', () => {
  for (const t of TABS) {
    const address = t.key === 'users' ? 'people/#/people' : `${t.group === 'Orders' ? 'orders/#/settings/' : 'admin/#/admin/'}${['lists', 'page', 'exports'].includes(t.key) ? 'display' : t.key}`;
    const s = SETTINGS.find((x) => x.href === address);
    assert.ok(s, `"${t.label}" (${address}) is missing from shared/settings-list.js`);
    if (t.perms) assert.deepEqual([...s.need].sort(), [...t.perms].sort(), `${s.name}: who may change it isn't what the page asks for`);
  }
});

test('every other settings page is on the list: Inventory, Events, Workbench, Evals, the alumni hub, New season', () => {
  const at = (re) => SETTINGS.some((s) => re.test(s.href));
  for (const [, key] of read('orders/js/views/inventory/setup.js').match(/const TABS = (\[.*)/)[1].matchAll(/\['(\w+)'/g)) {
    assert.ok(key === 'org' || at(new RegExp(`setup/${key}$`)), `Inventory settings → ${key}`);   // org: the same page as Admin's
  }
  for (const page of ['events/setup', 'projects/kinds', 'projects/templates', 'admin/new-season']) assert.ok(at(new RegExp(`${page}$`)), page);
  for (const page of ['setup', 'rubrics', 'questions', 'assign']) {
    assert.ok(evals.includes(`a === "${page}"`), `evals has no "${page}" page any more`);
    assert.ok(at(new RegExp(`^evals/#/${page}$`)), `Solar Evals → ${page}`);
  }
  // A page whose address says it's settings must be on the list too, so a new one can't be forgotten.
  const known = /^\^\\\/(admin\\\/settings|settings|\(\?:admin\|settings\)|admin\\\/\(|admin)(\$|\\\/|\()/;
  for (const r of ROUTES.filter((x) => /setup|settings|admin|kinds|templates/.test(x.source) && !/redirect/.test(x.source))) {
    if (known.test(r.source) && !SETTINGS.some((s) => r.test(s.href.split('#')[1]?.split('?')[0] || ''))) continue;
    if (/events\\\/s\\\//.test(r.source)) continue;   // one schedule's own page
    assert.ok(SETTINGS.some((s) => r.test(s.href.split('#')[1]?.split('?')[0] || '')), `${r.source} is a settings page that isn't on the list`);
  }
});

test('every address on the list exists', () => {
  for (const s of everywhere) {
    const [folder, hash = ''] = s.href.split('#');
    assert.ok(existsSync(new URL(`../${folder}index.html`, import.meta.url)), `${s.name}: no page at ${folder}`);
    const path = hash.split('?')[0];
    if (folder === 'evals/') assert.ok(evals.includes(`a === "${path.slice(1)}"`), `${s.name}: evals has no ${path}`);
    else if (folder === 'gatorwire/') assert.ok(read('gatorwire/addon/team.js').includes(`'#${path}'`), `${s.name}: GatorWire has no #${path}`);
    else if (folder === 'sgaa/') assert.match(path, /^\/manage(\/alumni)?$/);
    else assert.ok(ROUTES.some((r) => r.test(path)), `${s.name}: nothing opens at ${path}`);
  }
});

test('every "Where this shows" link opens a page that exists, and only offers what the person may open', () => {
  const links = SETTINGS.flatMap((s) => s.shows || []);
  assert.ok(links.length > 8);
  for (const x of links) {
    const [folder, hash = ''] = x.href.split('#');
    assert.ok(existsSync(new URL(`../${folder}index.html`, import.meta.url)), x.href);
    if (hash) assert.ok(ROUTES.some((r) => r.test(hash.split('?')[0])), `${x.name}: nothing opens at ${x.href}`);
    for (const p of x.need || []) assert.ok(PERMISSIONS.has(p), p);
  }
  assert.deepEqual(whereShown('sponsor-stages', { can: () => false }).map((x) => x.name), ['Sponsor board']);
});

test('every spot on the list is really on a page', () => {
  for (const s of everywhere.filter((x) => x.spot && !x.spot.startsWith('tab-'))) {
    assert.ok(new RegExp(`(id|data-spot)="${s.spot}"|\\b(id: |spot: |rule\\()'${s.spot}'`).test(pages), `${s.name}: no id or data-spot "${s.spot}"`);
  }
  for (const s of everywhere.filter((x) => x.spot?.startsWith('tab-'))) assert.ok(pages.includes(`['${s.spot.slice(4)}'`), s.spot);
});

test('names, lines, groups and permissions are filled in and real', () => {
  const groups = new Set(['yours', ...GROUPS.map(([k]) => k)]);
  assert.equal(GROUPS.length, 7);
  assert.equal(new Set(SETTINGS.map((s) => s.id)).size, SETTINGS.length, 'two settings share an id');
  for (const s of SETTINGS) {
    assert.ok(s.name && s.line && s.app && groups.has(s.group), s.id);
    assert.ok(s.line.length <= 64, `${s.name}: keep the line short`);
    assert.ok(s.words?.length >= 3, `${s.name}: add words people would type`);
    if (s.group !== 'yours') assert.ok(s.need?.length, `${s.name}: who may change it?`);
  }
  for (const s of everywhere) for (const p of [...(s.need || []), ...(s.and || [])]) assert.ok(PERMISSIONS.has(p), `${s.name}: no permission ${p}`);
});

test('a Member finds only their own settings; a Guest finds none', () => {
  assert.ok(mySettings(as(member)).length >= 7);
  assert.ok(mySettings(as(member)).every((s) => s.group === 'yours'));
  for (const s of SETTINGS) assert.ok(findSettings(s.name, as(member)).every((x) => x.group === 'yours'), s.name);
  assert.deepEqual(settingGroups(as(member)), []);
  assert.deepEqual(findSettings('email', as(member, false)), []);
});

test('people find only what they may change', () => {
  const treasurer = as(new Set([...member, 'users.manage', 'settings.edit', 'seasons.manage', 'request.order', 'finances.edit']));
  const names = settingGroups(treasurer).flatMap((g) => g.items.map((i) => i.id));
  assert.ok(names.includes('budget') && names.includes('people') && names.includes('steps'));
  assert.ok(!names.includes('notifications') && !names.includes('workflow') && !names.includes('sponsor-stages'));
  assert.ok(!mySettings(as(new Set([...member, 'finances.edit']))).some((s) => s.id === 'budget'), 'budgets need two permissions');
  assert.ok(!mySettings(as(new Set(['users.manage']))).some((s) => s.id === 'roles' && s.spot === 'permissions'), 'ticking boxes needs "Edit roles"');
});

test('your own settings come before the team\'s, and each page once', () => {
  const [first, second] = findSettings('stop emails', ADMIN);
  assert.equal(first.id, 'my-notifications');
  assert.equal(second.id, 'notifications');
  const ids = findSettings('email', ADMIN, 20).map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(findSettings('email', ADMIN).some((s) => s.id === 'season' && s.href.endsWith('spot=s-domains')), '"email" finds who may sign up');
});

// ---- Everyday words: what someone types, and the settings that would be right (any one of them) ----
const GIVEN = { // the 33 from the inventory
  email: 'my-notifications my-email notifications', 'stop emails': 'my-notifications notifications', notifications: 'notifications my-notifications',
  'suspension lead': 'people org', 'rename subsystem': 'org', subsystem: 'org my-team', season: 'season new-season', car: 'cars',
  approve: 'workflow', 'who approves': 'workflow', field: 'fields', form: 'fields eval-forms', 'admin access': 'people roles', permissions: 'roles',
  logo: 'brand', color: 'brand appearance', excel: 'display', export: 'display', budget: 'budget', 'sponsor stages': 'sponsor-stages',
  'event categories': 'events', count: 'counting', alumni: 'sgaa sgaa-alumni people', teams: 'people org', vendor: 'dropdowns', accept: 'people',
  'new member': 'people', roles: 'roles my-roles', phone: null, location: 'locations', 'eval form': 'eval-forms', stage: 'sponsor-stages steps appearance', banner: 'text',
};
const MORE = {
  'too many emails': 'my-notifications', unsubscribe: 'my-notifications', 'change my password': 'my-password', 'forgot password': 'my-password',
  'new car': 'cars', 'next year': 'new-season', 'add question to order form': 'fields', 'make a field required': 'fields', 'who can see finances': 'roles',
  'give someone admin': 'people', 'delete a person': 'people', 'kick someone out': 'people', 'left the team': 'people', gmail: 'season',
  'sign up with gmail': 'season', announcment: 'text', 'message at the top': 'text', 'add a link': 'home', 'button colour': 'brand',
  'approvel rules': 'workflow', 'over 500 dollars': 'workflow', spreadsheet: 'display', 'rename a status': 'appearance',
  notificatons: 'notifications my-notifications', 'subsytem names': 'org', shelf: 'locations', 'how often do we count parts': 'counting',
  'bug report': 'diagnostics', 'undo a setting': 'history', chatgpt: 'my-ai ai', 'rename team': 'season', 'shipping cost': 'dropdowns',
  donor: 'sponsor-stages', 'merge tags': 'sponsor-tags', 'meeting types': 'events', 'who evaluates who': 'eval-assign eval-types', rubric: 'eval-forms',
  'emails not sending': 'notifications', 'lead of battery': 'people org', 'hand over my role': 'my-roles', perms: 'roles', 'import old orders': 'import',
  'sharepoint folder': 'sharepoint', 'reimbursement steps': 'steps', 'task types': 'kinds',
};
const top = (q, n = 3) => findSettings(q, ADMIN, n).map((s) => s.id);
function score(words) {
  const missed = Object.entries(words).filter(([q, want]) => want && !top(q).some((id) => want.split(' ').includes(id)));
  return { n: Object.values(words).filter(Boolean).length, missed };
}
for (const [what, words] of [['the 33 words of the inventory', GIVEN], ['more everyday words, with typing mistakes', MORE]]) {
  const { n, missed } = score(words);
  test(`${what}: ${n - missed.length} of ${n} land in the first three`, () => {
    assert.deepEqual(missed.map(([q, want]) => `${q}: wanted ${want}, got ${top(q, 5).join(', ') || 'nothing'}`), []);
  });
}
test('pages that went away are nowhere: Users is People, and the PLM Vault is on hold', () => {
  const all = { can: () => true, member: true };
  for (const s of mySettings(all)) assert.doesNotMatch(`${s.name} ${s.line} ${s.app}`, /\bUsers\b|vault|CE divisions/i);
  assert.equal(findSettings('users', all)[0].href, 'people/#/people');
  assert.deepEqual(findSettings('vault', all), []);
});

test('words for something one.solar has no setting for find nothing, rather than something wrong', () => {
  for (const q of ['phone', 'pizza', 'xyzzy']) assert.deepEqual(top(q), [], q);
});

test('matching: beginnings, forms of a word, mistakes, order', () => {
  assert.equal(stem('approvals'), stem('approving'));
  assert.equal(typos('emial', 'email'), 1);
  assert.ok(wordMatch('notif', 'notifications') > 0.7);
  assert.ok(wordMatch('anouncement', 'announcement') > 0);
  assert.equal(wordMatch('car', 'cat'), 0);
  assert.deepEqual(top('rules approval'), top('approval rules'));
  const list = [{ n: 'Add sponsors' }, { n: 'Edit budget' }];
  assert.equal(findIn(list, 'sponsr add', (x) => ({ name: x.n, words: [] }))[0].item.n, 'Add sponsors');
  assert.deepEqual(findIn(list, '  ', (x) => ({ name: x.n })), []);
});

test('marked words are safe to show', () => {
  assert.equal(markWords('Which emails <go> out', 'email'), 'Which <mark>emails</mark> &lt;go&gt; out');
  assert.equal(settingHref({ href: 'a/#/b?c=1', spot: 'd' }), 'a/#/b?c=1&spot=d');
});

console.log(`\n${passed} passed${process.exitCode ? ', some failed' : ''}`);
