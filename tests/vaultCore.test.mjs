/**
 * PLM Vault without the page (orders/js/vault/core.js): the tree, sorting, grouping, search, file types and a person's saved view.
 *
 *   node tests/vaultCore.test.mjs
 */
import assert from 'node:assert/strict';
import { buildTree, sorted, grouped, search, fileType, openLabel, nameFromLink, linesOf, readView, VIEW } from '../orders/js/vault/core.js';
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
  assert.equal(fileType(n('', 'file', 'f', 'BOM', { link: 'https://x.sharepoint.com/a/50%25%zz/BOM.xlsx?web=1' })).label, 'Excel');
  assert.equal(openLabel('https://x.sharepoint.com/a'), 'Open in Teams');
  assert.equal(openLabel('https://notsharepoint.com/a'), 'Open link');
});
test('a name comes from a link only when it ends in a file name', () => {
  assert.equal(nameFromLink('https://x.sharepoint.com/a/Pack%20BOM.xlsx?web=1'), 'Pack BOM.xlsx');
  assert.equal(nameFromLink('https://x.sharepoint.com/Doc.aspx?id=1'), '');
  assert.equal(nameFromLink('not a link'), '');
});
test('typed lists drop empty lines and repeats', () => assert.deepEqual(linesOf(' A  b \n\na B\nC'), ['A b', 'C']));
test('a damaged saved view falls back to the usual one', () => {
  assert.deepEqual(readView(null), { ...VIEW, cols: [...VIEW.cols], pins: [], widths: {} });
  const v = readView({ as: 'x', size: 99, sort: 'nope', cols: ['rev', 'evil'], sideWidth: 5, pins: 'x' });
  assert.deepEqual([v.as, v.size, v.sort, v.cols, v.sideWidth, v.pins], ['details', 4, 'order', ['rev'], 160, []]);
});
test('a click picks the whole assembly: what the file says, else the assembly around the part, else the part', () => {
  const root = { name: 'Car' }, mk = (name, parent, area) => ({ name, parent, userData: area ? { area } : {} });
  const front = mk('Front box', root), wires = mk('Wiring', root);
  const lid = mk('Lid', front, ['Powertrain', 'Battery', 'Front box']), vcu = mk('VCU', front), hv = mk('HV', wires), horn = mk('Horn', root);
  const { list, of } = findAreas([lid, vcu, hv, horn], root);
  assert.equal(of(vcu), of(lid));
  assert.equal(of(vcu).key, 'Powertrain / Battery / Front box');
  assert.equal(of(hv).name, 'Wiring');
  assert.equal(of(horn).name, 'Horn');
  assert.equal(list.length, 3);
});
console.log(`\n${passed} passed`);
