/**
 * GatorWire's one.solar add-on (tools/gatorwire/): which run a click shows, the facts about each thing, combining two
 * people's changes, the exports, and joining it all to the build.
 *
 *   node tests/run-all.mjs gatorwire
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openView } from '../tools/gatorwire/runs.js';
import { FACTS, combineFacts, exportWith, keepFacts, missingOf, partsCsv, pinoutsCsv, read, safeLink, sentences, shortFacts, strokeOf, toMm, wireListCsv, write } from '../tools/gatorwire/facts.js';
import { ADDON_FILES, addHooks } from '../tools/gatorwire/hooks.mjs';
import { demoProject } from './support/gatorwire-demo.mjs';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message.split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}

/** Where things are, read from the demo's own drawing. */
function drawingOf(project) {
  const xml = project.diagram.drawio;
  const places = new Map([...xml.matchAll(/entity_id="([^"]+)"[^>]*><mxCell[^>]*vertex="1"[^>]*><mxGeometry x="(\d+)" y="(\d+)"/g)].map((m) => [m[1], { x: Number(m[2]), y: Number(m[3]) }]));
  const lines = [...xml.matchAll(/entity_id="(L-\d+)"[^>]*><mxCell[^>]*source="cell-([^"]+)" target="cell-([^"]+)"/g)].map((m) => ({ id: m[1], a: m[2], b: m[3] }));
  return { where: (id) => places.get(id), lines };
}
const show = (target, change, only) => {
  const project = demoProject(change);
  const view = openView(project.dataset, drawingOf(project), target, only);
  return { ...view, board: view.columns.map((c) => c.map(view.name)) };
};
const wire = (id, a, b) => {
  const end = (t) => { const [n, pin] = t.split(':'); return n.startsWith('JX') ? { kind: 'junction_port', junction: n, port: pin } : n.startsWith('J') ? { kind: 'connector_cavity', connector: n, cavity: pin } : { kind: 'component_pin', component: n, pin }; };
  return { id, end_a: end(a), end_b: end(b) };
};
const model = (ds) => ({ ds, partById: new Map(ds.parts.map((p) => [p.id, p])) });

console.log('Which run a click shows');

test('a connector sits between the two items, even when every wire was recorded as starting at the connector', () => {
  const only = (ds) => { ds.segments = ds.segments.slice(0, 4); };
  assert.deepEqual(show({ node: 'J-001' }, only).board.slice(0, 3), [['Battery'], ['Battery plug'], ['Motor controller']]);
  // …and recording them the other way round changes nothing.
  const turned = (ds) => { only(ds); for (const s of ds.segments) [s.end_a, s.end_b] = [s.end_b, s.end_a]; };
  assert.deepEqual(show({ node: 'J-001' }, turned).board, show({ node: 'J-001' }, only).board);
});

test('several connectors in a run: it goes on to the item at each end', () => {
  assert.deepEqual(show({ node: 'J-002' }).board, [['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Dash']]);
  assert.deepEqual(show({ link: 'L-0003', wires: ['W-006'] }).board, [['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Dash']]);
});

test('a connector with several runs shows all of them, names each, and can show one', () => {
  const all = show({ node: 'J-001' });
  assert.deepEqual(all.groups.map((g) => g.names.join(' → ')), ['Battery → Battery plug → Motor controller', 'Battery → Battery plug → Bulkhead plug → Dash']);
  assert.deepEqual(all.groups.map((g) => g.wires.length), [4, 6]);
  assert.deepEqual(all.board, [['Battery'], ['Battery plug'], ['Bulkhead plug'], ['Motor controller', 'Dash']]);
  assert.deepEqual(show({ node: 'J-001' }, undefined, all.groups[0].key).board, [['Battery'], ['Battery plug'], ['Motor controller']]);
});

test('a splice shows every far end', () => {
  const view = show({ node: 'JX-001' });
  assert.deepEqual(view.board, [['Dash'], ['Lights splice'], ['Left light', 'Right light']]);
  assert.equal(view.groups.length, 3);
});

test('a splice further along a run leads to each of its ends', () => {
  const view = show({ node: 'J-004' }, (ds) => { ds.segments.push(wire('W-020', 'J-004:1', 'JX-001:in')); });
  assert.deepEqual(new Set(view.groups.map((g) => g.names.filter((n) => !/plug|splice/.test(n)).join())), new Set(['Horn,Dash', 'Horn,Left light', 'Horn,Right light']));
});

test('an end that goes nowhere is left empty and said plainly', () => {
  const view = show({ node: 'J-004' });
  assert.deepEqual(view.board, [['Horn'], ['Spare plug'], []]);
  assert.deepEqual(sentences(view), ['Spare plug, pin 1: only one side is connected so far.']);
});

test('a line that is only drawn is offered, and said to have no wire', () => {
  const view = show({ node: 'J-003' });
  assert.deepEqual(view.board, [['Fuse'], ['Fan plug'], ['Fan']]);
  assert.match(sentences(view).join(' '), /line to Fan, but no wire is recorded/);
  assert.deepEqual(sentences(show({ link: 'L-0009', nodes: ['J-003', 'C-005'], wires: [] })), ['No wire is recorded on this line yet.']);
});

test('two connector halves plugged together count as one run', () => {
  const view = show({ node: 'J-003' }, (ds) => {
    ds.matings.push({ id: 'M-1', connector_a: 'J-003', connector_b: 'J-004', mapping: { kind: 'pairs', pairs: [{ a: '1', b: '1' }] } });
  });
  assert.deepEqual(view.groups.map((g) => g.names), [['Fuse', 'Fan plug', 'Spare plug', 'Horn']]);
});

test('an item lists where each pin goes', () => {
  const view = show({ node: 'C-001' });
  assert.deepEqual(view.groups.map((g) => [g.contacts, view.name(g.runs[0].arms[0].end.node), g.runs[0].arms[0].end.contact]), [[['+', '-'], 'Motor controller', 'HV+'], [['CAN H', 'CAN L'], 'Dash', 'CAN H']]);
});

test('wires going round in a circle, or ending in mid-air, do not hang or break it', () => {
  const view = show({ node: 'JX-001' }, (ds) => {
    ds.junctions.push({ id: 'JX-002', name: 'Second', ports: [{ port: 'a' }, { port: 'b' }], bonding: { kind: 'all_common' } });
    ds.segments.push(wire('W-030', 'JX-001:in', 'JX-002:a'), wire('W-031', 'JX-002:b', 'JX-001:left'), { ...wire('W-032', 'JX-002:a', 'C-001:+'), end_b: { kind: 'open', reason: 'TBD' } });
  });
  assert.ok(view.groups.length);
  assert.match(sentences(view).join(' '), /isn't connected to anything yet/);
});

console.log('Facts');

test('facts go where the project format already keeps them', () => {
  const s = { id: 'W-1', length_mm: { state: 'TBD' }, overrides: { ampacity_a: { state: 'VALUE', value: 5 } } };
  const f = (key) => FACTS.segments.find((x) => x.key === key);
  write(s, f('gauge'), { state: 'VALUE', value: '22' });
  write(s, f('length_mm'), { state: 'VALUE', value: 350 });
  write(s, f('notes'), { state: 'VALUE', value: 'hot' });
  assert.deepEqual(s, { id: 'W-1', length_mm: { state: 'VALUE', value: 350 }, notes: 'hot', overrides: { ampacity_a: { state: 'VALUE', value: 5 }, gauge: { state: 'VALUE', value: '22' } } });
  write(s, f('notes'), { state: 'UNSET' });
  assert.ok(!('notes' in s), 'an emptied note is taken out');
});

test('a value from the parts list is used when the connector has none of its own', () => {
  const parts = new Map([['P-1', { id: 'P-1', family: { state: 'VALUE', value: 'AT' } }]]);
  const c = { id: 'J-1', part_id: 'P-1', overrides: { family: { state: 'UNSET' } }, cavities: [] };
  assert.deepEqual(read(c, FACTS.connectors[0], parts), { state: 'VALUE', value: 'AT', from: 'P-1' });
  assert.deepEqual(missingOf('connectors', c, parts), ['part number']);
});

test('what is missing: "To be decided" still counts, "Doesn\'t apply" does not', () => {
  const s = { ...wire('W-1', 'C-001:+', 'J-001:1'), overrides: { gauge: { state: 'TBD' }, color: { state: 'NA' } } };
  assert.deepEqual(missingOf('segments', s), ['gauge', 'length']);
  assert.deepEqual(missingOf('segments', { ...s, end_b: { kind: 'open' } }), ['one end', 'gauge', 'length']);
});

test('lengths can be typed in any unit and are kept in millimetres', () => {
  assert.deepEqual([toMm('350', 'mm'), toMm('35 cm', 'mm'), toMm('1.2 m', 'mm'), toMm('10', 'in'), toMm('2"', 'mm'), toMm('long', 'mm')], [350, 350, 1200, 254, 50.8, null]);
});

test('only web links can be clicked', () => {
  assert.equal(safeLink('www.example.com/a b'), null);
  assert.equal(safeLink('www.example.com/dt06'), 'https://www.example.com/dt06');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:1', 'file:///c:/x', 'notes']) assert.equal(safeLink(bad), null, bad);
});

test('a wire is always drawn, whatever was typed as its colour', () => {
  const known = (c) => ['red', 'white'].includes(c);
  assert.deepEqual(['Red', 'red/white', 'RD', undefined].map((c) => strokeOf(c, known)), ['red', 'red', '#5d7180', '#5d7180']);
});

test('a shape that turns out to be another kind keeps its part and notes', () => {
  const ds = { components: [{ id: 'X', notes: 'n', link: 'l', overrides: { mpn: { state: 'VALUE', value: '7' } } }], connectors: [], junctions: [] };
  keepFacts(ds, 'X', () => { ds.components = []; ds.connectors = [{ id: 'X', name: 'new' }]; });
  assert.deepEqual(ds.connectors, [{ id: 'X', name: 'new', notes: 'n', link: 'l', overrides: { mpn: { state: 'VALUE', value: '7' } } }]);
});

console.log('Two people at once');

const base = { id: 'W-1', overrides: { gauge: { state: 'UNSET' } }, resolution: 'UNRESOLVED' };
const with_ = (over, top = {}) => ({ ...base, ...top, overrides: { ...base.overrides, ...over } });
const v = (value) => ({ state: 'VALUE', value });

test('different facts on the same wire are both kept', () => {
  assert.deepEqual(combineFacts(base, with_({ gauge: v('22') }), with_({ color: v('red') }, { notes: 'hi' })), { ...with_({ gauge: v('22'), color: v('red') }, { notes: 'hi' }) });
});

test('the same fact changed two ways, a moved end or a deleted wire is still asked about', () => {
  assert.equal(combineFacts(base, with_({ gauge: v('22') }), with_({ gauge: v('18') })), null);
  assert.equal(combineFacts(base, with_({ gauge: v('22') }), { ...base, end_a: { kind: 'open' } }), null);
  assert.equal(combineFacts(base, with_({ gauge: v('22') }), undefined), null);
  assert.equal(combineFacts(undefined, with_({}), with_({ gauge: v('1') })), null);
});

console.log('Exports');

const filled = demoProject((ds) => {
  Object.assign(ds.segments[0], { length_mm: v(350), overrides: { gauge: v('12'), color: v('red'), wire_spec: v('TXL') }, notes: 'say "hi", twice' });
  Object.assign(ds.connectors[0], { overrides: { family: v('Deutsch DT'), mpn: v('DT06-4S') }, link: 'https://example.com/x' });
});

test('the wire list keeps its old columns first, and adds the new facts after them', () => {
  const rows = wireListCsv(model(filled.dataset)).split('\r\n');
  assert.equal(rows[0], '\uFEFFConductor,From,To,Colour,Gauge,Length (mm),Harness,Part,Wire type,Label,Notes');
  assert.equal(rows[1], 'W-001,Battery plug:1,Battery:+,red,12,350,,,TXL,,"say ""hi"", twice"');
  assert.equal(rows[2], 'W-002,Battery plug:1,Motor controller:HV+,unknown,unknown,unknown,,,,,');
});

test('the pinouts and parts lists have the connector type and part number', () => {
  assert.match(pinoutsCsv(model(filled.dataset)), /Battery plug,connector,1,W-001,Battery:\+,,Deutsch DT,DT06-4S/);
  assert.match(partsCsv(model(filled.dataset)), /Battery plug,connector,Deutsch DT,,DT06-4S,4,https:\/\/example.com\/x,/);
});

test('the read-only page is given the facts and the same runs as the editor', () => {
  const { dataset } = filled;
  const drawing = drawingOf(filled);
  const cells = new Map([['c0', { cellId: 'c0', kind: 'vertex', entityId: 'J-004', geometry: { x: 1, y: 1 } }]]);
  const data = exportWith({ nodes: { 'J-001': {}, 'J-004': {} }, wires: { 'W-001': {} }, runs: {} }, { ...model(dataset), dataset, diagram: { byCellId: cells, byEntityId: new Map() }, entityOf: new Map([['c0', 'J-004'], ['c1', 'J-001']]) });
  assert.deepEqual(data.nodes['J-001'].facts.map((f) => f.text), ['Deutsch DT', 'DT06-4S', 'https://example.com/x']);
  assert.deepEqual(data.opens['J-004'], { columns: [['C-006'], ['J-004'], []], wires: [], where: 'Spare plug', say: ['Spare plug, pin 1: only one side is connected so far.'] });
  assert.ok(drawing);
});

test('one line sums a thing up', () => {
  assert.equal(shortFacts('segments', filled.dataset.segments[0], { unit: 'cm' }), '12 AWG · red · 35 cm');
});

console.log('Joined to the build');

const html = readFileSync(new URL('../gatorwire/index.html', import.meta.url), 'utf8');
const fail = (what) => { throw new Error(what); };

test('every hook is in place, and gatorwire/addon/ is the same as tools/gatorwire/', () => {
  assert.equal(addHooks(html, fail).added, 0, 'run: npm run gatorwire');
  assert.ok(html.indexOf('src="addon/panel.js"') < html.indexOf('<script type="module">'), 'the add-on must load before the build');
  const lf = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  for (const f of ADDON_FILES) assert.equal(lf(`../gatorwire/addon/${f}`), lf(`../tools/gatorwire/${f}`), `${f} differs: npm run gatorwire`);
});

test('a build it does not recognise stops the tool, saying what it could not find', () => {
  assert.throws(() => addHooks(html.replace('GatorWireAddon.Shell,{Board:Ue', 'SomethingElse,{Board:Ue'), fail), /the place for the window a click opens/);
});

console.log(`\n${passed} passed`);
