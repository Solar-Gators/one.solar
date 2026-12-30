/**
 * Logos and icons (migration os_logos): who sees which names and pictures, who may change them, what a picture has to be, and that
 * no order or sponsor is ever changed. The shops and sponsors are made up. Runs against PGlite with every migration loaded.
 *
 *   node tests/logos.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';
import { letteredTile, logoKey, LOGO_ICONS } from '../shared/logos.js';
import { ICONS } from '../shared/icons.js';
import { readRows, planImport } from '../shared/logo-files.js';
import { matches } from '../orders/js/suggestNames.js';

const db = await freshDb();
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}
async function as(uid, fn, client = '') {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid || '', JSON.stringify({ ...(uid ? { sub: uid } : {}), ...(client ? { client_id: client } : {}) })]);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const call = async (fn, ...args) => (await rows(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args.map((a) => (a && typeof a === 'object' && fn !== 'os_logo_pictures' ? JSON.stringify(a) : a))))[0].r;
const by = (uid, fn, ...args) => as(uid, () => call(fn, ...args));
let n = 0;
async function person(name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `logo-${n}@ufl.edu`, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
await db.query(`insert into roles (key, label, sort) values ('sponsorlead', 'Sponsor lead', 50), ('moneylead', 'Money lead', 51)`);
await db.query(`insert into role_permissions values ('sponsorlead', 'sponsors.view'), ('sponsorlead', 'sponsors.edit'), ('moneylead', 'finances.view'), ('moneylead', 'finances.edit')`);
const admin = await person('Ada Admin', ['admin']);
const treasurer = await person('Tia Treasurer', ['treasurer']);
const lead = await person('Lee Lead', ['ce']);
const coord = await person('Cory Coordinator', ['coordinator']);
const member = await person('Mel Member', ['member']);
const guest = await person('Gus Guest', ['guest']);
const former = await person('Fay Former', ['alumni']);

let num = 0;
async function order(vendor, status = 'Approved') {
  const [{ id }] = await rows(`insert into requests (request_number, title, status, season, requester, created_by) values ($1, 'Parts', $2, current_season(), 'Mel', $3) returning id`, [`SG27-8${++num}`, status, member]);
  await db.query(`insert into request_items (request_id, position, item_name, quantity, unit_price, vendor) values ($1, 0, 'Part', 1, 5, $2)`, [id, vendor]);
}
for (const v of ['Volt Hut', 'https://www.volthut.com/x', 'VOLT HUT, LLC', 'Bolt Barn', 'bolt barn', 'Once Only']) await order(v);
for (const v of ['Secret Draft Shop', 'Secret Draft Shop']) await order(v, 'Draft');
for (const [name, season] of [['Sunny Motors', 'x'], ['Bolt Barn', 'x'], ['Old Friend', '2019']]) await db.query(`insert into sponsor_cards (name, stage, season) values ($1, 'prospect', case when $2 = 'x' then current_season() else $2 end)`, [name, season]);
await db.query(`insert into finance_funds (season, name, kind, expected) values (current_season(), 'Rainy Jar', 'Savings', 10)`);
await db.query(`insert into finance_purchases (season, description, amount, vendor) values (current_season(), 'Tape', 3, 'Corner Store')`);

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
const PNG2 = Buffer.from('89504e470d0a1a0a0000000d49484453', 'hex').toString('base64');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]).toString('base64');
const JPG = Buffer.from('ffd8ffe000104a464946', 'hex').toString('base64');
const save = (uid, p) => by(uid, 'os_logo_save', p);
const names = async (uid, kind) => ((await by(uid, 'os_logo_list')).names[kind] || []).map((x) => (Array.isArray(x) ? x[0] : x));

console.log('Logos and icons');

await test('every icon to pick from can be drawn, a heart for people who give among them', () => {
  for (const [key] of LOGO_ICONS) assert.ok(ICONS[key], key);
  assert.ok(LOGO_ICONS.some(([key]) => key === 'heart'));
});

await test('the page folds a name exactly like the database', async () => {
  for (const w of ['Volt Hut', ' volt-hut ', 'https://www.volthut.com/x?y=1', 'http://volthut.shop', 'VOLT HUT, LLC', 'Volt Hut Inc.', 'McMaster', 'mcmaster.com', 'Digikey Electronics', 'The Home Depot', 'Café Ñandú', '日本', '  ', '', 'A.B.C. Co', 'co', 'volthut.co.uk', '3D-Print & Co.', 'Tab\tShop', 'x.io/a']) {
    assert.equal(logoKey(w), await call('os_logo_key', w), JSON.stringify(w));
  }
});

const sponsorsOnly = await person('Sam Sponsors', ['sponsorlead']);
const moneyOnly = await person('Mia Money', ['moneylead']);

await test('who may change what: vendors, who orders parts; sponsors, who edits sponsors; funding, who edits Finances; Admins, all', async () => {
  const may = async (who) => (await by(who, 'os_logo_list')).may;
  const can = async (who, p) => (await as(who, () => rows('select has_permission($1) as r', [p])))[0].r;
  assert.deepEqual(await may(admin), ['vendor', 'sponsor', 'fund']);
  for (const who of [treasurer, lead, coord, member, sponsorsOnly, moneyOnly]) {
    const expected = [];
    for (const [k, p] of [['vendor', 'request.order'], ['sponsor', 'sponsors.edit'], ['fund', 'finances.edit']]) if (await can(who, p)) expected.push(k);
    assert.deepEqual(await may(who), expected);
  }
  assert.ok((await may(treasurer)).includes('vendor') && (await may(treasurer)).includes('fund'));
  assert.deepEqual([await may(member), await may(sponsorsOnly), await may(moneyOnly)], [[], ['sponsor'], ['fund']]);
  assert.equal((await rows(`select count(*)::int as n from permissions where key ilike '%logo%'`))[0].n, 0, 'no new permission');
});

const before = JSON.stringify([await rows('select * from request_items order by id'), await rows('select * from requests order by id'), await rows('select * from sponsor_cards order by id'), await rows('select * from finance_funds'), await rows('select * from finance_purchases')]);

await test('each role changes only the kind it looks after; the list of all and the first set are for Admins', async () => {
  const p = (name, kinds) => ({ name, look: 'icon', icon: 'bolt', kinds });
  const no = /does not allow|Only an Admin|denied/;
  for (const who of [member, guest, former, null]) for (const x of [p('Volt Hut', ['vendor']), p('Sunny Motors', ['sponsor']), p('Rainy Jar', ['fund'])]) await assert.rejects(save(who, x), no);
  for (const [who, own, other] of [[sponsorsOnly, 'Sunny Motors', ['Volt Hut', 'Rainy Jar', 'Corner Store']], [moneyOnly, 'Rainy Jar', ['Volt Hut', 'Sunny Motors']]]) {
    const kinds = who === sponsorsOnly ? ['sponsor'] : ['fund'];
    // saying it's theirs doesn't make it so
    for (const name of other) await assert.rejects(save(who, p(name, [...kinds, 'vendor'])), no, name);
    const l = await save(who, p(own, [...kinds, 'vendor']));
    assert.deepEqual(l.kinds, kinds, 'and it is not shown to more people than before');
    await assert.rejects(save(who, { ...p(own, kinds), id: l.id, seen: l.at, also: [other[0]] }), /can't change pictures/);
    assert.equal(await save(who, { id: l.id, seen: l.at, name: own, look: 'letters' }), null);
  }
  // on two requests and on the Sponsors board: either group
  for (const who of [sponsorsOnly, treasurer]) {
    const l = await save(who, p('Bolt Barn', ['sponsor', 'vendor']));
    assert.equal((await by(who, 'os_logo_list')).logos.find((x) => x.name === 'Bolt Barn').edit, true);
    assert.equal(await save(who, { id: l.id, seen: l.at, name: 'Bolt Barn', look: 'letters' }), null);
  }
  for (const who of [treasurer, lead, coord, member, sponsorsOnly, moneyOnly, guest, former, null]) {
    await assert.rejects(by(who, 'os_logo_all'), no);
    await assert.rejects(by(who, 'os_logo_import', [p('Volt Hut', ['vendor'])]), no);
  }
  for (const who of [member, guest, former, null]) await assert.rejects(by(who, 'os_logo_open', 'Volt Hut'), no);
  await assert.rejects(as(admin, () => call('os_logo_save', p('Volt Hut', ['vendor'])), 'some-ai'), no);
  await assert.rejects(as(admin, () => call('os_logo_write', p('Volt Hut', ['vendor']), false)), /denied/);
  for (const t of ['os_logos', 'os_logo_names']) await assert.rejects(as(admin, () => rows(`select * from ${t}`)), /denied/);
  assert.equal((await rows('select count(*)::int as n from os_logos'))[0].n, 0);
});

let hut;
await test('the Treasurer adds a picture, and all spellings have it', async () => {
  hut = await save(treasurer, { name: 'Volt Hut', look: 'picture', picture: `data:image/png;base64,${PNG}`, kinds: ['vendor'], also: ['The Hut', 'volt hut'] });
  assert.deepEqual([hut.name, hut.also, hut.by, hut.first, hut.kinds], ['Volt Hut', ['The Hut'], 'Tia Treasurer', false, ['vendor']]);
  const { logos } = await by(member, 'os_logo_list');
  assert.deepEqual(logos.map((l) => [l.name, l.keys]), [['Volt Hut', ['thehut', 'volthut']]]);
  assert.deepEqual(await by(member, 'os_logo_pictures', [hut.id]), { [hut.id]: [hut.v, `data:image/png;base64,${PNG}`] });
});

await test('PNG, JPG and WebP by what the file really is, at most 60 KB; never SVG', async () => {
  const p = { name: 'Bolt Barn', look: 'picture', kinds: ['vendor'] };
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
  await assert.rejects(save(admin, { ...p, picture: svg }), /PNG, JPG or WebP/);
  await assert.rejects(save(admin, { ...p, picture: `data:image/png;base64,${svg}` }), /PNG, JPG or WebP/);
  await assert.rejects(save(admin, { ...p, picture: Buffer.from('GIF89a').toString('base64') }), /PNG, JPG or WebP/);
  await assert.rejects(save(admin, { ...p, picture: '%%%' }), /arrive whole/);
  await assert.rejects(save(admin, { ...p, picture: Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.alloc(60000)]).toString('base64') }), /too big/);
  await assert.rejects(save(admin, p), /Choose a picture/);
  await assert.rejects(save(admin, { ...p, look: 'icon', icon: '"><b>' }), /Pick an icon/);
  for (const [pic, type] of [[JPG, 'jpeg'], [WEBP, 'webp']]) {
    const s = await save(admin, { ...p, picture: pic });
    assert.match((await by(member, 'os_logo_pictures', [s.id]))[s.id][1], new RegExp(`^data:image/${type};base64,`));
    assert.equal(await save(admin, { id: s.id, seen: s.at, name: s.name, look: 'letters' }), null);
  }
});

await test('two people at once: the second is told, and a name stands on one picture only', async () => {
  const newer = await save(admin, { id: hut.id, seen: hut.at, name: 'Volt Hut', also: ['The Hut'], look: 'picture', dark: true });
  assert.equal(newer.v, hut.v, 'the picture stays when none is sent');
  assert.equal(newer.dark, true);
  await assert.rejects(save(treasurer, { id: hut.id, seen: hut.at, name: 'Volt Hut', look: 'letters' }), /Someone else changed/);
  await assert.rejects(save(treasurer, { name: 'volthut.com', look: 'icon', icon: 'bolt' }), /Someone else changed/);
  await assert.rejects(save(treasurer, { name: 'Hut Two', kinds: ['vendor'], also: ['THE HUT'], look: 'icon', icon: 'bolt' }), /already a name of another picture/);
  const swapped = await save(admin, { id: hut.id, seen: newer.at, name: 'Volt Hut', also: ['The Hut'], look: 'picture', picture: PNG2 });
  assert.notEqual(swapped.v, hut.v);
  hut = swapped;
});

await test('names while typing: Members get shops on the list or on two sent requests, never a draft\'s, a sponsor\'s or a source\'s', async () => {
  assert.deepEqual((await by(member, 'os_logo_list')).names, { vendor: ['Volt Hut', 'Bolt Barn'] });
  assert.deepEqual(await names(lead, 'vendor'), ['Volt Hut', 'Bolt Barn']);
  const t = (await by(treasurer, 'os_logo_list')).names;
  assert.deepEqual(t.bought, ['Corner Store']);
  assert.deepEqual(t.fund, ['Rainy Jar']);
  assert.deepEqual([...t.sponsor].sort(), [['Bolt Barn', true], ['Old Friend', false], ['Sunny Motors', true]]);
  for (const who of [guest, former]) assert.deepEqual(await by(who, 'os_logo_list'), { logos: [], names: {}, may: [] });
  await assert.rejects(by(null, 'os_logo_list'), /denied/);
  assert.deepEqual((await as(member, () => call('os_logo_list'), 'some-ai')).logos, []);
});

await test('a sponsor\'s and a source\'s logo go only to people who can open that page', async () => {
  const sun = await save(admin, { name: 'Sunny Motors', look: 'picture', picture: PNG, kinds: ['sponsor'] });
  const jar = await save(admin, { name: 'Rainy Jar', look: 'icon', icon: 'piggy', kinds: ['fund'] });
  const barn = await save(admin, { name: 'Bolt Barn', look: 'picture', picture: PNG, kinds: ['sponsor'] });   // also on two requests
  const sees = async (who) => (await by(who, 'os_logo_list')).logos.map((l) => l.name);
  assert.deepEqual(await sees(member), ['Bolt Barn', 'Volt Hut']);
  assert.deepEqual(await by(member, 'os_logo_pictures', [sun.id, jar.id]), {});
  assert.deepEqual(Object.keys(await by(member, 'os_logo_pictures', [barn.id])), [barn.id]);
  for (const who of [treasurer, admin]) assert.deepEqual(await sees(who), ['Bolt Barn', 'Rainy Jar', 'Sunny Motors', 'Volt Hut']);
  const may = async (who, p) => (await as(who, () => rows('select has_permission($1) as r', [p])))[0].r;
  assert.equal((await sees(lead)).includes('Rainy Jar'), await may(lead, 'finances.view'));
  assert.equal((await sees(lead)).includes('Sunny Motors'), await may(lead, 'sponsors.view'));
  for (const who of [guest, former]) assert.deepEqual(await by(who, 'os_logo_pictures', [hut.id]), {});
});

await test('the Admin list: every name with its places, and the ones without a picture', async () => {
  const a = await by(admin, 'os_logo_all');
  assert.deepEqual(a.logos.map((l) => [l.name, l.kinds]), [['Bolt Barn', ['sponsor', 'vendor']], ['Rainy Jar', ['fund']], ['Sunny Motors', ['sponsor']], ['Volt Hut', ['vendor']]]);
  assert.deepEqual(a.none.map((x) => x.name).sort(), ['Corner Store', 'Old Friend', 'Once Only']);
});

await test('letters on a color: "MAE", white on blue', async () => {
  const l = await save(moneyOnly, { name: 'Rainy Jar', look: 'letters', letters: 'RAIN', color: '#0021A5', kinds: ['fund'], id: (await by(moneyOnly, 'os_logo_open', 'rainy jar')).id, seen: (await by(moneyOnly, 'os_logo_open', 'rainy jar')).at });
  assert.deepEqual([l.look, l.letters, l.color, l.icon, l.by], ['letters', 'RAIN', '#0021a5', '', 'Mia Money']);
  assert.match(letteredTile(l).style, /#0021a5/);
  assert.doesNotMatch(letteredTile(l).cls, /is-ink/);
  await assert.rejects(save(admin, { ...l, seen: l.at, color: 'red;}' }), /Pick a color/);
  await assert.rejects(save(admin, { ...l, seen: l.at, letters: 'FIVES' }), /Four letters/);
});

await test('letters again: the picture goes; joined spellings stay joined', async () => {
  const l = await save(admin, { id: hut.id, seen: hut.at, name: 'Volt Hut', also: ['The Hut'], look: 'letters' });
  assert.deepEqual([l.look, l.also], ['letters', ['The Hut']]);
  assert.deepEqual(await by(member, 'os_logo_pictures', [hut.id]), {});
  assert.equal(await save(admin, { id: l.id, seen: l.at, name: 'Volt Hut', look: 'letters' }), null);
  assert.equal((await rows('select count(*)::int as n from os_logo_names where logo_id = $1', [l.id]))[0].n, 0);
});

await test('the first set: all of it or none, and marked as such', async () => {
  const set = [{ name: 'Volt Hut', look: 'picture', picture: PNG, kinds: ['vendor'] }, { name: 'Wire World', look: 'picture', picture: 'AAAA', kinds: ['vendor'] }];
  await assert.rejects(by(admin, 'os_logo_import', set), /Wire World/);
  assert.equal((await rows(`select count(*)::int as n from os_logos where name = 'Volt Hut'`))[0].n, 0);
  set[1].picture = WEBP;
  assert.equal(await by(admin, 'os_logo_import', set), 2);
  assert.deepEqual((await by(admin, 'os_logo_all')).logos.filter((l) => l.first).map((l) => l.name), ['Volt Hut', 'Wire World']);
  assert.ok((await names(member, 'vendor')).includes('Wire World'), 'on the list, so offered before the first order');
});

await test('the first set never looks through the orders for each name, or a long list takes too long', async () => {
  await db.exec('begin');
  try {
    await db.exec(`create or replace function public.os_logo_where(p_keys text[]) returns text[] language plpgsql as $f$ begin raise exception 'looked through every order'; end; $f$`);
    const many = Array.from({ length: 90 }, (_, i) => ({ name: `Made Up Shop ${i}`, also: [`mus${i}.com`, `The Shop ${i}`], look: 'icon', icon: 'truck', kinds: ['vendor'] }));
    assert.equal(await by(admin, 'os_logo_import', many), 90);
  } finally {
    await db.exec('rollback');
  }
});

await test('no order, purchase, sponsor or funding source was changed by any of it', async () => {
  assert.equal(JSON.stringify([await rows('select * from request_items order by id'), await rows('select * from requests order by id'), await rows('select * from sponsor_cards order by id'), await rows('select * from finance_funds'), await rows('select * from finance_purchases')]), before);
  const sql = readFileSync(new URL(`../supabase/migrations/${(await import('node:fs')).readdirSync(new URL('../supabase/migrations/', import.meta.url)).find((f) => f.endsWith('_logos.sql'))}`, import.meta.url), 'utf8');
  assert.doesNotMatch(sql, /(update|insert into|delete from)\s+(public\.)?(request|sponsor|finance)/i);
});

await test('names while typing: one or two letters look at the start of a word, three anywhere', () => {
  const list = [['Calafort'], ['Volt Hut'], ['Hut of Forks'], ['Fort Parts']];
  const found = (typed) => matches(list, typed).map(([name]) => name);
  assert.deepEqual(found('fo'), ['Fort Parts', 'Hut of Forks']);
  assert.deepEqual(found('for'), ['Fort Parts', 'Calafort', 'Hut of Forks']);
  assert.deepEqual(found('volth'), ['Volt Hut']);
});

await test('list.csv: quotes, commas, several spellings; and what adding it will do is said first', () => {
  const list = readRows('\ufeffname,file,icon,also,kind,dark,letters,color\r\n"Volt Hut, East",hut.png,,volthut.com; The Hut,vendor,yes\r\nRainy Jar,,piggy,,fund,\r\n\r\nNo File,gone.png,,,,\r\n"Say ""Hi""",HI.PNG,,,sponsor;vendor,no\r\nTwice,hut.png,,,,\r\ntwice.com,hut.png,,,,\r\nOdd,,rocket,,,\r\nABC,,,,fund,,ABC,#0021a5\r\nBad,,,,,,B,blue\r\n');
  assert.deepEqual(list[0], { name: 'Volt Hut, East', file: 'hut.png', icon: '', also: ['volthut.com', 'The Hut'], kinds: ['vendor'], dark: true, letters: '', color: '' });
  assert.equal(list[3].name, 'Say "Hi"');
  const plan = planImport(list, ['hut.png', 'hi.png', 'spare.png'], { logos: [{ id: '1', name: 'Rainy Jar', also: [], look: 'icon', icon: 'piggy', dark: false, kinds: ['fund'], at: 'then' }], none: [{ name: 'No File', kinds: ['vendor'] }] });
  assert.deepEqual(plan.rows.map((r) => [r.name, r.does]), [['Volt Hut, East', 'new'], ['Rainy Jar', 'same'], ['No File', 'problem'], ['Say "Hi"', 'new'], ['Twice', 'new'], ['twice.com', 'problem'], ['Odd', 'problem'], ['ABC', 'new'], ['Bad', 'problem']]);
  assert.deepEqual(plan.spare, ['spare.png']);
  assert.throws(() => readRows('a,b\n1,2'), /name/);
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
