/**
 * The shared parts (shared/look.js, docs/look.md) and update 165: how dates are said, how full a status is, what comes first,
 * who gets the divisions' colors, and who may choose a subsystem's icon.
 *
 *   node tests/look.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';
import * as look from '../shared/look.js';
import { ICONS } from '../shared/icons.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 14).join('\n    ')}`);
    process.exitCode = 1;
  }
}

console.log('The shared parts');
const today = '2026-12-29';
const say = (date, more = {}) => { const { text, tone } = look.dateWords(date, { today, ...more }); return `${text}|${tone}`; };

await test('a date: late in red, amber from 3 days before, words up to a week, then the date, its year only when it is another', () => {
  assert.deepEqual(['2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2027-01-01', '2027-01-02', '2027-01-05', '2026-12-31'].map((d) => say(d)),
    ['5 days late|late', '1 day late|late', 'Today|soon', 'Tomorrow|soon', 'In 3 days|soon', 'In 4 days|', 'In 7 days|', 'In 2 days|soon']);
  assert.equal(say('2027-01-06'), 'Jan 6, 2027|');
  assert.equal(look.dateWords('2026-06-20', { today: '2026-06-01' }).text, 'Jun 20');
  assert.equal(say('2026-12-20', { done: true }), 'Dec 20|', 'finished: never late');
  assert.equal(say('2026-12-30', { done: true }), 'Dec 30|');
  assert.deepEqual([say(null), say(''), say('soon')], ['|', '|', '|']);
  assert.equal(look.dateChip(null), '');
  assert.match(look.dateChip('2026-12-27', { today }), /class="os-date is-late" title="Due Dec 27, 2026".*2 days late/);
  assert.match(look.dateChip('2027-01-20', { today }), /Jan 20<span class="yr">, 2027</, 'a narrow list can leave the year out');
});

await test('days are Florida\'s: an evening there is still today, a moment counts as its day there, and clocks changing takes no day away', () => {
  const RealDate = Date;
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : ['2027-01-21T01:30:00Z'])); } static now() { return RealDate.parse('2027-01-21T01:30:00Z'); } };
  try {
    assert.equal(look.teamToday(), '2027-01-20');
    assert.equal(look.daysTo('2027-01-20'), 0);
  } finally { globalThis.Date = RealDate; }
  assert.equal(look.daysTo('2026-12-30T02:00:00Z', today), 0, 'nine in the evening on the 29th');
  assert.equal(look.daysTo('2026-12-30T02:00:00+00:00', today), 0);
  assert.equal(look.daysTo('2027-03-15', '2027-03-13'), 2);
});

await test('a calendar page: month, day and weekday, the whole date for a screen reader, a moment on its day in Florida', () => {
  const said = (html) => html.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).join(' ');
  assert.equal(said(look.calendarTile('2026-12-30')), 'Dec 30 Wed');
  assert.match(look.calendarTile('2026-12-30'), /role="img" aria-label="Wednesday, December 30, 2026"/);
  assert.equal(said(look.calendarTile('2027-01-01T02:00:00Z', { size: 'sm' })), 'Dec 31');
  assert.deepEqual([look.calendarTile(null), look.calendarTile('soon')], ['', '']);
});

await test('a status fills in its workflow\'s order: empty before the start, a tick at the end, evenly between', () => {
  const flow = (...cats) => cats.map((category, i) => ({ id: i, workflow_id: 'w', sort: i, category }));
  assert.deepEqual(look.stepFills(flow('todo', 'doing', 'done')), [0, 1 / 2, 1]);
  assert.deepEqual(look.stepFills(flow('todo', 'doing', 'doing', 'doing', 'done')), [0, 1 / 4, 1 / 2, 3 / 4, 1], 'Build\'s five steps all differ');
  assert.deepEqual(look.stepFills(flow('todo', 'todo', 'doing', 'done', 'done')), [0, 0, 1 / 2, 1, 1]);
  assert.deepEqual(look.stepFills([{ name: 'Prospect' }, { name: 'In talks' }, { name: 'Thanked' }]), [0, 1 / 2, 1], 'steps without categories go by their place');
  // two workflows in one Space, given in any order: each fills by its own
  const a = flow('todo', 'doing', 'doing', 'done'), b = flow('todo', 'doing', 'done').map((s) => ({ ...s, workflow_id: 'v' }));
  look.rememberSteps([...a, ...b].reverse());
  assert.match(look.statusPill({ ...a[1], name: 'x', fill: 0.25 }), /--step:25%/);
  assert.match(look.statusPill(Object.assign(a[1], { name: 'Doing', color: 'blue' })), /data-category="doing" style="--step:33%">Doing/);
  assert.match(look.statusPill(Object.assign(b[1], { name: 'Doing', color: 'blue' })), /--step:50%/);
  assert.equal(look.statusPill(null), '');
  assert.match(look.statusMark(b[1], { size: 20 }), /is-on" style="--step:50%;--size:20px" role="img" aria-label="Doing"/);
  assert.equal(look.statusMark(null), '');
});

await test('a path: what is past, where it is, what may be pressed, and a long one shows three steps', () => {
  const steps = ['To Do', 'In Progress', 'In Review', 'Done'].map((name, i) => ({ id: `s${i}`, name, press: i === 2 }));
  const html = look.stepPath(steps, 's1', { look: 'line' });
  assert.deepEqual([...html.matchAll(/os-step is-(\w+)/g)].map((m) => m[1]), ['past', 'now', 'next', 'next']);
  assert.equal(html.match(/aria-current="step"/g).length, 1);
  assert.deepEqual([...html.matchAll(/data-step="(\w+)"/g)].map((m) => m[1]), ['s2'], 'only the move the page allows');
  const nine = Array.from({ length: 9 }, (_, i) => ({ id: i, name: `Step ${i + 1}` }));
  const shown = (now) => [...look.stepPath(nine, now).matchAll(/os-step-name">([^<]+)/g)].map((m) => m[1]);
  assert.deepEqual(shown(2), ['Step 2', 'Step 3', 'Step 4']);
  assert.deepEqual([shown(0)[0], shown(8)[2]], ['Step 1', 'Step 9']);
  assert.match(look.stepPath(nine, 2), /step 3 of 9/);
  assert.match(look.stepPath([{ id: 1, name: 'Sent' }, { id: 2, name: 'Rejected', stopped: true }], 2), /it stopped here/);
});

await test('what comes first: late and holding someone up, late, due soonest, no date, and blocked last', () => {
  const rows = [['blocked and late', '2026-12-01', false, true], ['no date', null], ['Friday', '2027-01-01'], ['late', '2026-12-20'], ['tomorrow', '2026-12-30'], ['late, holds two', '2026-12-28', true], ['very late, holds one', '2026-12-10', true]];
  const order = [...rows].sort(look.firstUp(([, due, holds, blocked]) => ({ due, holds, blocked }), today)).map(([n]) => n);
  assert.deepEqual(order, ['very late, holds one', 'late, holds two', 'late', 'tomorrow', 'Friday', 'no date', 'blocked and late']);
});

await test('kinds, vendors, faces: no tint that means something, no typed characters, and text is made safe', () => {
  assert.doesNotMatch(readFileSync(new URL('../shared/look.js', import.meta.url), 'utf8').match(/const KINDS = \{[^]*?\n\};/)[0], /'(green|amber|red|orange)'/);
  assert.deepEqual([{ name: '3D print' }, { name: 'Water jet' }, { name: 'Milestone' }, { name: 'Epic', level: 0 }, { name: 'Project', level: 0 }, { name: 'Task', level: 1 }, { name: 'Step', level: 2 }, null].map(look.workKind),
    ['print', 'cut', 'milestone', 'group', 'group', 'task', 'task', 'task']);
  assert.deepEqual(['Digi-Key', 'OnlineMetals', 'Mouser', 'Fibre Glast', 'x', ''].map(look.vendorLetters), ['DK', 'OM', 'Mo', 'FG', 'X', '?']);
  assert.match(look.face('Mel Member'), /role="img" aria-label="Mel Member" title="Mel Member">MM</);
  for (const html of [look.face('<b>'), look.vendorTile('"><b>'), look.statusPill({ name: '<b>', color: '"><b>' }), look.nextCard({ title: '<b>', why: '"<b>' }), look.emptyPage({ title: '<b>' }), look.divisionDot('"><b>')]) assert.doesNotMatch(html, /<b>/);
});

await test('levels, rings and bars say their numbers, and nothing when it is fine', () => {
  assert.match(look.levelBar(0, 6), /is-out.*<b>Out<\/b> · keep 6/);
  assert.match(look.levelBar(3, 6), /is-low.*<b>Low<\/b>/);
  assert.doesNotMatch(look.levelBar(6, 6), /os-level-word/);
  assert.equal(look.levelBar(5, 0), '');
  assert.match(look.levelBar(9, 6, { state: 'low', word: 'Low soon' }), /is-low.*<b>Low soon<\/b> · keep 6/);
  assert.match(look.ring(2, 4, { what: 'steps' }), /aria-label="2 of 4 steps"/);
  assert.match(look.ring(0, 0), /aria-label="0 of 0 done"/);
  assert.match(look.bar([{ n: 5, name: 'going' }, { n: 0, name: 'maybe' }, { n: 2, name: 'no answer', look: 'wait' }]), /aria-label="5 going, 2 no answer"/);
});

await test('subsystem icons: the chosen one, else one that fits the name; every icon in the list is drawn', () => {
  assert.deepEqual(look.SUBSYSTEM_ICONS.filter(([k]) => !ICONS[k]), []);
  assert.equal(new Set(look.SUBSYSTEM_ICONS.map(([k]) => k)).size, look.SUBSYSTEM_ICONS.length);
  assert.ok(look.SUBSYSTEM_ICONS.every(([k]) => /^[a-z]{2,20}$/.test(k)), 'the database takes them');
  assert.deepEqual(['Battery Pack', 'Battery Systems', 'Motor', 'Solar Array', 'Vehicle Controls', 'Aerobody', 'Something new'].map((name) => look.subsystemIcon({ name })), ['battery', 'chip', 'motor', 'sun', 'sliders', 'wing', 'projects']);
  assert.equal(look.subsystemIcon({ name: 'Motor', icon: 'bolt' }), 'bolt');
  assert.equal(look.subsystemIcon({ name: 'Motor', icon: 'gone' }), 'motor');
});

console.log('Division colors and subsystem icons (165)');
const db = await freshDb();
const one = async (q, p) => (await db.query(q, p)).rows[0];
async function by(uid, sql, args = [], ai = false) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [uid || '', JSON.stringify({ sub: uid || undefined, ...(ai ? { client_id: 'claude' } : {}) })]);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return (await one(sql, args))?.r;
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)`);
  }
}
let n = 0;
async function person(name, ...roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `look${n}@ufl.edu`, { full_name: name }]);
  await db.query('delete from profile_roles where user_id = $1', [id]);
  for (const r of roles) await db.query('insert into profile_roles (user_id, role) values ($1, $2)', [id, r]);
  return id;
}
const admin = await person('Ada Admin', 'admin'), mem = await person('Mel Member', 'member'), guest = await person('Gus Guest', 'guest'), gone = await person('Al Alum', 'alumni');
const div = async (name) => (await one('insert into org_divisions (name) values ($1) returning id', [name])).id;
const [aero, plain] = [await div('Look Aero'), await div('Look Business')];
const COLORS = 'select division_colors() as r';

const color = async (id, c) => db.query(`update scope_records set body = body || jsonb_build_object('color', $2::text) where kind = 'division' and id = $1`, [id, c]);
await test('a division has the color it has on the CE Scope Map; changing it there is enough, and one that isn\'t on the map has none', async () => {
  await db.query(`update scope_records set body = body || jsonb_build_object('division', $1::text) where kind = 'division' and id = 'aero'`, [aero]);
  const first = await by(mem, COLORS);
  assert.deepEqual(first.filter((d) => [aero, plain].includes(d.id)), [{ id: aero, name: 'Look Aero', color: '#0021a5' }, { id: plain, name: 'Look Business', color: null }]);
  assert.deepEqual([look.divisionTone(aero, first), look.divisionTone(' look aero ', first), look.divisionTone(plain, first), look.divisionTone('Look', first), look.divisionTone('', first)], [4, 4, 0, 0, 0]);
  const two = [{ id: 'a', name: 'R&D', color: '#0021a5' }, { id: 'b', name: 'R and D', color: '#f5c400' }, { id: 'c', name: 'Aerostructures', color: '#0021a5' }];
  assert.deepEqual(['Aero-Structures', 'aero structures', 'Aero', 'r&d', 'R and D', 'R-and-D', '-'].map((n) => look.divisionTone(n, two)), [4, 4, 0, 4, 1, 0, 0], 'a name that could be two divisions is neither');
  await color('aero', '#7b3b5e');
  assert.equal(look.divisionTone(aero, await by(mem, COLORS)), 3);
  await color('aero', '#0021a5');
  assert.equal(look.divisionStyles([{ id: aero, color: '#0021a5' }, { id: 'bad', color: '#0021a5' }, { id: plain, color: 'red;}' }, { id: plain, color: null }]), `[data-division="${aero}"]{--division:var(--tone-4)}`);
  assert.equal(look.divisionStyles([{ id: aero, color: '#123456' }]), `[data-division="${aero}"]{--division:#123456}[data-theme="dark"] [data-division="${aero}"]{--division:color-mix(in srgb,#123456 48%,white)}`);
});
await test('one palette: the page, the styles and the database have the same six tones, and Finances uses them', async () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const light = read('shared/onesolar.css').match(/:root \{ (--tone-1:.*?)--tone-0/)[1].match(/#[0-9a-f]{6}/g);
  assert.deepEqual(look.TONES.map(([hex]) => hex), light);
  assert.deepEqual(read('supabase/migrations/165_division_look.sql').match(/any \(array\[(.*?)\]\)/)[1].match(/#[0-9a-f]{6}/g), light);
  assert.doesNotMatch(read('orders/css/styles.css'), /--pie-\d: #/);
  for (const hex of light) await color('vd', hex);
  await color('vd', '#fa4616');
});
await test('an icon in its division\'s color is easy to see on its tile in light and dark: well over the 3 to 1 an icon needs', () => {
  const css = readFileSync(new URL('../shared/onesolar.css', import.meta.url), 'utf8');
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mix = (a, part, b) => a.map((v, i) => v * part + b[i] * (1 - part));
  const lum = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const part = (re) => Number(css.match(re)[1]) / 100;
  const back = part(/\n\.os-tile\.is-division \{ background: color-mix\(in srgb, var\(--ink\) (\d+)%/);
  for (const [dark, tones, ink] of [['', /\n:root \{ (--tone-1:.*?) \}/, /\n\.os-tile\.is-division \{.*?; color: color-mix\(in srgb, var\(--ink\) (\d+)%/],
    ['dark', /\[data-theme="dark"\] \{ (--tone-1:.*?) \}/, /dark"\] \.os-tile\.is-division \{ color: color-mix\(in srgb, var\(--ink\) (\d+)%/]]) {
    // the last one said wins: the page's white (or night blue) and its ink
    const last = (name) => rgb([...css.matchAll(/(:root(?:\[data-theme="dark"\])?) \{([^}]*)\}/g)].filter((m) => m[1].includes('dark') === !!dark).flatMap((m) => [...m[2].matchAll(new RegExp(`${name}: (#[0-9a-f]{6})`, 'gi'))].map((x) => x[1])).pop());
    for (const [, n, hex] of css.match(tones)[1].matchAll(/--tone-([1-6]): (#[0-9a-f]{6})/g)) {
      const is = ratio(mix(rgb(hex), part(ink), last('--text')), mix(rgb(hex), back, last('--surface')));
      assert.ok(is >= 4.4, `tone ${n} ${dark || 'light'}: ${is.toFixed(2)}`);
    }
  }
});
await test('the four divisions moved to the palette once, the change list says so without a name, and no other color comes in, not even by Undo', async () => {
  const colors = async () => Object.fromEntries((await db.query(`select id, body ->> 'color' as c from scope_records where kind = 'division' order by id`)).rows.map((r) => [r.id, r.c]));
  assert.deepEqual(await colors(), { aero: '#0021a5', electrical: '#f5c400', powertrain: '#9a4fd6', vd: '#fa4616' });
  const lines = async () => (await db.query(`select text, by_id, by_name from scope_history where kind = 'start' order by id`)).rows;
  assert.equal((await lines()).length, 2);
  assert.match((await lines())[1].text, /the same as in Finances/);
  assert.equal((await lines())[1].by_id, null);
  for (const c of ['#1f7a6b', '#c2622a', '#ff0000', '']) await assert.rejects(color('aero', c), /one of the six colors/);
  // someone chose another color before the update: it stays, and so does everything else when the update runs again
  await db.exec('alter table scope_records disable trigger scope_records_tone');
  await color('vd', '#123456'); await color('aero', '#1F7A6B');
  await db.exec('alter table scope_records enable trigger scope_records_tone');
  await db.exec(readFileSync(new URL('../supabase/migrations/165_division_look.sql', import.meta.url), 'utf8').match(/do \$\$[^]*?end \$\$;/)[0]);
  assert.deepEqual([(await colors()).vd, (await colors()).aero, (await lines()).length], ['#123456', '#0021a5', 3]);
  await db.query(`update scope_records set body = body || '{"tagline": "Still editable"}' where kind = 'division' and id = 'vd'`);
  await color('vd', '#fa4616');
  const old = (await one(`insert into scope_history (kind, on_id, text, before, after) values ('division', 'aero', 'Aero: changed the color', '{"color": "#1F7A6B"}', '{"color": "#0021a5"}') returning id`)).id;
  await assert.rejects(by(admin, 'select scope_undo($1, false) as r', [old]), /one of the six colors/);
});
await test('guests, former members and people\'s AIs get no colors, and signed-out visitors can\'t ask', async () => {
  for (const id of [guest, gone]) assert.deepEqual(await by(id, COLORS), []);
  assert.deepEqual(await by(mem, COLORS, [], true), []);
  await assert.rejects(by(null, COLORS), /permission denied/);
});
await test('a subsystem\'s icon: chosen by whoever may rename it, from the list\'s names, and it can go back to none', async () => {
  const sub = (await one('insert into org_subsystems (division_id, name) values ($1, $2) returning id', [aero, 'Look Wing'])).id;
  const icon = async () => (await one('select icon from org_subsystems where id = $1', [sub])).icon;
  const choose = (who, what, id = sub) => by(who, 'select org_subsystem_icon($1, $2) as r', [id, what]);
  assert.equal(await icon(), null, 'nothing is chosen for anyone');
  for (const who of [mem, guest, gone, null]) await assert.rejects(choose(who, 'wing'));
  await choose(admin, 'wing');
  assert.equal(await icon(), 'wing');
  await assert.rejects(choose(admin, '<svg>'), /Pick one of the icons/);
  await assert.rejects(choose(admin, 'wing', aero), /doesn't exist any more/);
  assert.equal(await by(mem, 'select icon as r from org_subsystems where id = $1', [sub]), 'wing', 'everyone on the team sees it');
  await choose(admin, '');
  assert.equal(await icon(), null);
});
await test('a Space in a list has its icon: Workbench links to one with spaceLink, never with its name alone', () => {
  const dir = new URL('../orders/js/views/projects/', import.meta.url);
  const bare = readdirSync(dir).filter((f) => f.endsWith('.js')).flatMap((f) => readFileSync(new URL(f, dir), 'utf8').split('\n').map((line, n) => [f, n + 1, line]))
    .filter(([, , line]) => /projectHref\([^`]*>(<strong>)?\$\{esc\([^}]*name/.test(line))
    .filter(([f, , line]) => !(f === 'kit.js' && /export const spaceLink/.test(line)) && !/pm-g-prefix/.test(line));   // the narrow Timeline names a Space before its only item
  assert.deepEqual(bare.map(([f, n]) => `${f}:${n}`), []);
});

console.log(`${passed} passed`);
