/**
 * PLM Vault without the page (orders/js/vault/core.js): the tree, sorting, grouping, search, file types and a person's saved view.
 *
 *   node tests/vaultCore.test.mjs
 */
import assert from 'node:assert/strict';
import { divisionsOf, buildTree, sorted, grouped, search, fileType, openLabel, nameFromLink, linesOf, readView, VIEW } from '../orders/js/vault/core.js';
import { sunAt, weatherOf, lookOf } from '../orders/js/vault/sky.js';
import { findAreas } from '../orders/js/vault/areas.js';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) { console.error(`  ✗ ${name}\n    ${err.message}`); process.exitCode = 1; }
}
const n = (id, kind, parent_id, name, more = {}) => ({ id, kind, parent_id, name, subsystem_id: 's', program_id: null, sort: 0, link: '', path: '', number: '', rev: '', state: '', updated_at: '', updated_by_name: '', ...more });
const rows = [
  n('p', 'project', null, 'Pack', { program_id: 'car5' }), n('p2', 'project', null, 'Old pack'),
  n('f1', 'folder', 'p', 'Mechanical', { sort: 2 }), n('f2', 'folder', 'p', 'Boards', { sort: 1 }),
  n('a', 'file', 'f1', 'Part 10.SLDPRT', { state: 'Released' }), n('b', 'file', 'f1', 'Part 2.SLDPRT', { state: 'Working', number: 'X-9' }), n('c', 'file', 'f1', 'List.xlsx'),
  n('lost', 'file', 'gone', 'Nowhere.pdf'),
];
const tree = buildTree(rows);

test('the tree knows the way to a file, how many files a folder has, and each car\'s projects', () => {
  assert.deepEqual(tree.trail('a').map((x) => x.id), ['p', 'f1']);
  assert.equal(tree.count('p'), 3);
  assert.deepEqual(tree.projects('s', 'car5').map((x) => x.id), ['p']);
  assert.deepEqual(tree.projects('s', '').map((x) => x.id), ['p2']);
});
test('a file whose folder was removed isn\'t shown or found', () => {
  assert.equal(tree.byId.has('lost'), false);
  assert.deepEqual(search(tree, 'nowhere'), []);
});
test('each division is a folder of its subsystems, with an address of its own', () => {
  const s = (name, division) => ({ id: name, name, division });
  const { list, rest } = divisionsOf([s('Aerobody', 'Aero / Structures'), s('Structures', 'Aero / Structures'), s('X', 'Aero-Structures'), s('Loose', null)]);
  assert.deepEqual(list.map((d) => [d.slug, d.subs.length]), [['aero-structures', 2], ['aero-structures~2', 1]]);
  assert.deepEqual(rest.map((x) => x.name), ['Loose']);
});
test('sorting puts folders first and counts numbers properly', () => {
  assert.deepEqual(sorted(tree.kids('p'), { sort: 'order', dir: 1 }).folders.map((x) => x.id), ['f2', 'f1']);
  assert.deepEqual(sorted(tree.kids('f1'), { sort: 'name', dir: 1 }).files.map((x) => x.id), ['c', 'b', 'a']);
  assert.deepEqual(sorted(tree.kids('f1'), { sort: 'name', dir: -1 }).files.map((x) => x.id), ['a', 'b', 'c']);
});
test('grouping by state goes Working, Released, then none', () => {
  assert.deepEqual(grouped(tree.kids('f1'), 'state').map(([k]) => k), ['Working', 'Released', 'No state']);
});
test('search needs every word, and looks at the number too', () => {
  assert.deepEqual(search(tree, 'part 10').map((x) => x.id), ['a']);
  assert.deepEqual(search(tree, 'x-9').map((x) => x.id), ['b']);
});
test('file types and what the button says', () => {
  assert.equal(fileType(n('', 'file', 'f', 'A.SLDASM')).label, 'SolidWorks assembly');
  assert.equal(fileType(n('', 'file', 'f', 'Board', { link: 'https://team.365.altium.com/designs/1' })).label, 'Altium');
  assert.equal(fileType(n('', 'file', 'f', 'Old', { link: 'https://x.org/caf%E9.pdf' })).label, 'PDF');
  assert.equal(fileType(n('', 'file', 'f', 'BOM', { link: 'https://x.sharepoint.com/a/50%25%zz/BOM.xlsx?web=1' })).label, 'Excel');
  assert.equal(openLabel('https://x.sharepoint.com/a'), 'Open in Teams');
  assert.equal(openLabel('https://notsharepoint.com/a'), 'Open link');
});
test('a name comes from a link only when it ends in a file name', () => {
  assert.equal(nameFromLink('https://x.sharepoint.com/a/Pack%20BOM.xlsx?web=1'), 'Pack BOM.xlsx');
  assert.equal(nameFromLink('https://x.sharepoint.com/Doc.aspx?id=1'), '');
  assert.equal(nameFromLink('https://x.sharepoint.com/_layouts/15/Doc.aspx?sourcedoc=%7B1%7D&file=Pack%20BOM.xlsx&action=default'), 'Pack BOM.xlsx');
  assert.equal(fileType(n('', 'file', 'f', 'Parts', { link: 'https://x.sharepoint.com/:x:/s/Team/Eabc?e=1' })).label, 'Excel');
  assert.equal(fileType(n('', 'file', 'f', 'Parts', { link: 'https://x.sharepoint.com/_layouts/15/Doc.aspx?file=Pack%20BOM.xlsx' })).label, 'Excel');
  assert.equal(nameFromLink('not a link'), '');
});
test('typed lists drop empty lines and repeats', () => assert.deepEqual(linesOf(' A  b \n\na B\nC'), ['A b', 'C']));
test('a damaged saved view falls back to the usual one', () => {
  assert.deepEqual(readView(null), { ...VIEW, cols: [...VIEW.cols], pins: [], widths: {} });
  const v = readView({ as: 'x', size: 99, sort: 'nope', cols: ['rev', 'evil'], sideWidth: 5, pins: 'x' });
  assert.deepEqual([v.as, v.size, v.sort, v.cols, v.sideWidth, v.pins], ['details', 4, 'order', ['rev'], 160, []]);
});
test('a click picks the whole subsystem, or its projects where the leads split it', () => {
  const root = { name: 'Car' }, mk = (name, parent, area) => ({ name, parent, userData: area ? { area } : {} });
  const front = mk('Front box', root), wires = mk('Wiring', root);
  const lid = mk('Lid', front, ['Powertrain', 'Battery', 'Front box']), cells = mk('Cells', root, ['Powertrain', 'Battery', 'Modules']), bms = mk('BMS', root, ['Powertrain', 'Battery']);
  const vcu = mk('VCU', front), hv = mk('HV', wires), horn = mk('Horn', root), all = [lid, cells, bms, vcu, hv, horn];
  const whole = findAreas(all, root);
  assert.deepEqual(whole.list.map((a) => a.name), ['Battery', 'Horn', 'Wiring']);
  for (const p of [lid, cells, bms, vcu]) assert.equal(whole.of(p).key, 'Powertrain / Battery');
  assert.equal(whole.list[0].projects, true);
  const split = findAreas(all, root, new Set(['Powertrain / Battery']));
  assert.deepEqual(split.list.map((a) => a.name), ['Battery', 'Front box', 'Modules', 'Horn', 'Wiring']);
  assert.equal(split.of(vcu), split.of(lid));
  assert.equal(split.of(cells).name, 'Modules');
  assert.equal(split.of(bms).name, 'Battery');
  assert.equal(split.list[0].parts.length, 4);   // the subsystem itself is still all of it
});
test('a box for others\' parts is picked by itself, wiring by no one, and Other comes last', () => {
  const root = { name: 'Car', userData: {}, parent: null }, at = (name, area, housing) => ({ name, userData: { area, housing }, parent: root });
  const lid = at('Lid', ['Powertrain', 'Battery', 'Front box'], true), cells = at('Cells', ['Powertrain', 'Battery', 'Modules']), loom = at('Loom', []);
  const { list, of } = findAreas([lid, cells, loom, at('Fuse', ['Electrical', 'Other electrical']), at('Radio', ['Electrical', 'Telemetry'])], root);
  assert.deepEqual(list.map((a) => a.name), ['Telemetry', 'Other electrical', 'Battery', 'Front box']);
  assert.equal(of(loom), null);
  assert.equal(of(lid).of, 'Powertrain / Battery');
  assert.deepEqual(of(cells).parts, [cells]);
});
test('the sun over Gainesville is where it should be', () => {
  const up = (s) => sunAt(new Date(s)).up, near = (a, b, d) => assert.ok(Math.abs(a - b) < d, `${a} is not near ${b}`);
  near(up('2026-06-21T17:31:00Z'), 83.8, 0.5);   // midday in midsummer
  near(up('2026-12-25T17:29:00Z'), 37, 0.5);     // midday at Christmas
  near(up('2026-12-25T22:37:00Z'), -0.8, 0.8);   // sunset at Christmas, 5:37 pm
  near(sunAt(new Date('2026-12-25T17:29:00Z')).round, 180, 2);
  assert.ok(sunAt(new Date('2026-06-21T13:00:00Z')).round < 120 && up('2026-12-26T05:00:00Z') < -50);
});
test('the weather and the sky it makes', () => {
  const now = Date.parse('2026-12-25T18:00:00Z'), say = (p, at = '2026-12-25T17:30:00Z') => weatherOf({ properties: { timestamp: at, ...p } }, now);
  assert.deepEqual(say({ textDescription: 'Clear', cloudLayers: [{ amount: 'CLR' }], temperature: { value: 20 } }), { cloud: 0, rain: false, text: 'Clear, 68°F' });
  assert.equal(say({ textDescription: 'Cloudy', presentWeather: [{ weather: 'rain' }], temperature: { value: null } }).rain, true);
  assert.equal(say({ textDescription: 'Mostly Cloudy', cloudLayers: [{ amount: 'FEW' }, { amount: 'BKN' }] }).cloud, 0.75);
  assert.equal(say({ textDescription: 'Clear' }, '2026-12-25T12:00:00Z'), null);   // too old
  assert.equal(weatherOf({}), null);
  const noon = lookOf('now', new Date(now)), wet = lookOf('now', new Date(now), { cloud: 1, rain: true }), late = lookOf('now', new Date('2026-12-26T04:00:00Z'));
  assert.ok(!noon.lamps && wet.lamps && late.lamps, 'lamps in the rain and the dark');
  assert.ok(noon.glow > 0.5 && wet.glow < 0.2 && late.glow === 0, 'the panels follow the sun');
  assert.equal(lookOf('plain'), null);
  assert.equal(readView({ sky: 'snow' }).sky, 'now');
});
console.log(`\n${passed} passed`);
