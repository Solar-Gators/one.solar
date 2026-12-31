/**
 * GatorWire's one.solar add-on (tools/gatorwire/): which run a click shows, the facts about each thing, combining two
 * people's changes, the exports, and joining it all to the build.
 *
 *   node tests/run-all.mjs gatorwire
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onDrawing, openView } from '../tools/gatorwire/runs.js';
import { arrangeLanes, crossingPath, labelSpots, placeLanes } from '../tools/gatorwire/lanes.js';
import { findable, search } from '../tools/gatorwire/toolbar.js';
import { FACTS, answered, combineFacts, exportWith, keepFacts, linkWires, missingOf, onlyClashes, partsCsv, pinoutsCsv, read, safeLink, sentences, shortFacts, strokeOf, toMm, wireListCsv, write } from '../tools/gatorwire/facts.js';
import { halfTyped } from '../tools/gatorwire/ui.js';
import { ADDON_FILES, addHooks } from '../tools/gatorwire/hooks.mjs';
import { TEAM_FILES } from '../tools/gatorwire/team-hooks.mjs';
import { autoLegend, changeRow, cleanLegend, combineLegends, drawnLegend, hexOf, legendHtml, legendRows, lookWords, moveRow, removeRow, shownRows } from '../tools/gatorwire/legend.js';
import { busyProject, colorProject, demoProject } from './support/gatorwire-demo.mjs';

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

test('a note, and a new name or new pins from a teammate meanwhile: both are kept; two names are asked about', () => {
  const plug = { id: 'J-1', name: 'Fan', cavities: [{ cavity: '1' }] };
  const theirs = { ...plug, name: 'Fan plug', cavities: [{ cavity: '1' }, { cavity: '2' }] };
  assert.deepEqual(combineFacts(plug, { ...plug, notes: 'Spare' }, theirs), { ...theirs, notes: 'Spare' });
  assert.equal(combineFacts(plug, { ...plug, name: 'Blower' }, theirs), null);
  assert.equal(combineFacts(plug, { ...plug, cavities: [] }, theirs), null);
});

test('the window asks only about what clashed, and the answer counts only for that: other changes to the same thing are kept', () => {
  const ds = (more, words) => ({ project: { id: 'p', schema_version: '1', legend: { rows: [{ id: 'part', words }, ...(more.row ? [{ id: more.row, words: 'New' }] : [])] } }, connectors: [{ id: 'J-1', name: 'Fan', overrides: {}, ...more.plug }], segments: [{ id: 'W-1', ...more.wire }] });
  const [was, mine, theirs] = [ds({}, 'A part'), ds({ row: 'splice', plug: { notes: 'Mine', overrides: { mpn: v('7') } } }, 'My part'), ds({ row: 'connector', plug: { notes: 'Theirs', name: 'Fan plug' } }, 'Their part')];
  const [asked] = onlyClashes([{ key: 'connectors/J-1', label: 'x' }], was, mine, theirs);
  assert.deepEqual([{ ...asked.mine, notes: '' }, asked.mine.notes, asked.theirs.notes], [{ ...asked.theirs, notes: '' }, 'Mine', 'Theirs']);
  for (const [choice, notes, part] of [['mine', 'Mine', 'My part'], ['theirs', 'Theirs', 'Their part']]) {
    const said = answered(was, mine, theirs, { 'connectors/J-1': choice, project: choice });
    assert.deepEqual(said.mine.connectors, [{ id: 'J-1', name: 'Fan plug', overrides: { mpn: v('7') }, notes }]);
    assert.deepEqual(said.mine.project.legend.rows.map((r) => [r.id, r.words]).sort(), [['connector', 'New'], ['part', part], ['splice', 'New']]);
    assert.deepEqual(said.choices, { 'connectors/J-1': 'mine', project: 'mine' });
  }
  // What can't be taken apart is chosen whole, as before: another end, or something deleted.
  const gone = { ...theirs, connectors: [], segments: [{ id: 'W-1', end_a: { kind: 'open' } }] };
  const moved = ds({ wire: { end_a: { kind: 'x' } } }, 'A part');
  assert.deepEqual(answered(was, moved, gone, { 'connectors/J-1': 'theirs', 'segments/W-1': 'theirs' }).choices, { 'connectors/J-1': 'theirs', 'segments/W-1': 'theirs' });
  assert.deepEqual(onlyClashes([{ key: 'connectors/J-1', mine: 1 }], was, moved, gone), [{ key: 'connectors/J-1', mine: 1 }]);
});

test('what is half typed: not saved, and different; a pin\'s or connector\'s name too, but no other box and no button', () => {
  const box = (value, saved) => ({ value, dataset: saved === undefined ? {} : { saved }, matches: () => false });
  const name = (value) => ({ value, dataset: {}, matches: () => true, getAttribute: () => 'Rename CAN H' });
  assert.deepEqual([box('new', 'old'), box('', 'old'), box('new', ''), name('CAN Hi')].map(halfTyped), [true, true, true, true]);
  assert.deepEqual([box('old', 'old'), box(' old ', 'old'), box('', ''), box('anything'), name('CAN H'), { dataset: {} }, null].map(halfTyped), [false, false, false, false, false, false, false]);
});

console.log('Exports');

const filled = demoProject((ds) => {
  Object.assign(ds.segments[0], { length_mm: v(350), overrides: { gauge: v('12'), color: v('red'), wire_spec: v('TXL') }, notes: 'say "hi", twice' });
  Object.assign(ds.connectors[0], { overrides: { family: v('Deutsch DT'), mpn: v('DT06-4S') }, link: 'https://example.com/x' });
});

test('the wire list keeps its old columns first, and adds the new facts after them', () => {
  const rows = wireListCsv(model(filled.dataset)).split('\r\n');
  assert.equal(rows[0], '\uFEFFConductor,From,To,Color,Gauge,Length (mm),Harness,Part,Wire type,Label,Notes');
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

console.log('The drawing and the board');

test('what lights up: the lines of the run shown, and the line that skips a connector the drawing leaves out', () => {
  const lit = (target, only, lines) => {
    const project = demoProject();
    const drawing = drawingOf(project);
    if (lines) drawing.lines = lines;
    const view = openView(project.dataset, drawing, target);
    return [...onDrawing(project.dataset, view, drawing, target, only && view.groups[only].key).lines].sort();
  };
  assert.deepEqual(lit({ node: 'J-001' }), ['L-0001', 'L-0002', 'L-0003', 'L-0004']);
  assert.deepEqual(lit({ node: 'J-001' }, 1), ['L-0001', 'L-0003', 'L-0004']);
  assert.deepEqual(lit({ node: 'J-003' }), ['L-0008', 'L-0009']);   // drawn, no wire yet
  assert.deepEqual(lit({ node: 'C-002' }, 0, [{ id: 'L-9', a: 'C-001', b: 'C-002' }, { id: 'L-8', a: 'C-001', b: 'C-006' }]), ['L-9']);
});

/** The board for a click, laid out without a page: every box is a head plus 30 for each pin. */
function laidOut(project, node) {
  const { ds, view } = { ds: project.dataset, view: openView(project.dataset, drawingOf(project), { node }) };
  const pinsOf = (id) => view.ix.nodes.get(id).contacts;
  const end = (e) => [e.component ?? e.connector ?? e.junction, e.pin ?? e.cavity ?? e.port];
  const wires = ds.segments.map((s) => ({ id: s.id, a: end(s.end_a), b: end(s.end_b) }));
  const plan = arrangeLanes(view.columns.map((c) => c.map((id) => ({ id, pins: pinsOf(id) }))), wires, false);
  const height = (id) => 100 + 30 * pinsOf(id).length;
  return { view, plan, height, tops: placeLanes(plan, height, (id, pin) => 60 + 30 * pinsOf(id).indexOf(pin), 14) };
}

test('a wire that passes a column has an empty lane there: nothing in a column overlaps', () => {
  const demo = laidOut(demoProject(), 'J-001');
  assert.deepEqual(demo.plan.order[2].map((x) => x.id ?? x.wires.join()), ['W-002,W-004', 'J-002']);   // Motor controller's lane on top
  for (let runs = 3; runs <= 6; runs++) {
    for (let seed = 1; seed <= 12; seed++) {
      const { view, plan, height, tops } = laidOut(busyProject(runs, seed), 'J-200');
      const at = new Map(view.columns.flatMap((c, i) => c.map((id) => [id, i])));
      for (const w of plan.wires) {
        for (let c = at.get(w.a[0]) + 1; c < at.get(w.b[0]); c++) assert.equal(plan.order[c].filter((x) => x.lane && x.wires.includes(w.id)).length, 1, `${w.id} has no lane in column ${c}`);
      }
      plan.order.forEach((items, c) => items.forEach((x, n) => {
        if (n) assert.ok(tops[c][n] >= tops[c][n - 1] + (items[n - 1].lane ? 7 + items[n - 1].at.at(-1) : height(items[n - 1].id)) + 13, `runs ${runs}, seed ${seed}: overlap in column ${c}`);
      }));
    }
  }
});

test('boxes stay in the order somebody dragged them into; only lanes move', () => {
  const columns = [[{ id: 'A', pins: ['1', '2'] }], [{ id: 'M', pins: ['1'] }], [{ id: 'Y', pins: ['1'] }, { id: 'X', pins: ['1'] }]];
  const wires = [{ id: 'w1', a: ['A', '1'], b: ['X', '1'] }, { id: 'w2', a: ['M', '1'], b: ['A', '2'] }, { id: 'w3', a: ['M', '1'], b: ['Y', '1'] }];
  const ids = (free) => arrangeLanes(columns, wires, free).order.map((c) => c.filter((x) => !x.lane).map((x) => x.id));
  assert.deepEqual(ids(false)[2], ['Y', 'X']);
  assert.deepEqual(ids(true)[2], ['X', 'Y']);   // free to choose: no crossing
});

test('a wire is broken only where another really crosses it, and numbers keep clear of each other', () => {
  const gaps = [{ x0: 0, x1: 100 }];
  const route = (y0, y1) => ({ a: { x: 0, y: y0 }, b: { x: 100, y: y1 }, first: 0, ys: [] });
  assert.equal(crossingPath(route(0, 0), [route(30, 30), route(0, 60)], gaps, 0, 0), '');   // side by side, or from one pin
  assert.match(crossingPath(route(0, 60), [route(60, 0)], gaps, 0, 0), /^M 4\d\.\d 2\d.* L 5\d/);
  const spots = Object.values(labelSpots({ a: route(0, 60), b: route(60, 0), c: route(30, 30) }, gaps, [], 30, 12));
  spots.forEach((p, i) => spots.slice(i + 1).forEach((q) => assert.ok(Math.abs(p.x - q.x) >= 30 || Math.abs(p.y - q.y) >= 12)));
});

test('the search box finds items, connectors, pins and wires, best match first', () => {
  const { dataset: ds } = demoProject();
  const find = (text) => search(findable(ds, new Map()), text).map((f) => `${f.kind} ${f.name}`);
  assert.equal(find('battery')[0], 'Item Battery');
  assert.deepEqual(find('w-009'), ['Wire W-009']);
  assert.ok(find('can h').every((f) => !f.includes('CAN L')));
  assert.deepEqual(find('   '), []);
});

console.log('The legend');

/** What the page would hand the legend, read from a made-up project. */
function legendFrom(project) {
  const text = (s) => s?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const byCellId = new Map(), entityOf = new Map();
  let around = null;
  for (const [, tag, rest] of project.diagram.drawio.matchAll(/<(object|mxCell)\b([^>]*)>/g)) {
    const a = Object.fromEntries([...rest.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], text(m[2])]));
    if (tag === 'object') { around = a; continue; }
    const cellId = a.id ?? around.id;
    byCellId.set(cellId, { cellId, label: a.value ?? around?.label ?? '', style: a.style ?? '', kind: a.edge ? 'edge' : a.vertex ? 'vertex' : 'other', source: a.source, target: a.target });
    if (!a.id) entityOf.set(cellId, around.entity_id);
    around = null;
  }
  return { dataset: project.dataset, diagram: { byCellId }, svg: project.diagram.svg, entityOf };
}
const says = (project) => autoLegend(legendFrom(project)).map((r) => [lookWords(r.look), r.words]);

test('it has what is on the drawing and nothing else, as it looks there, in the words of the drawing\'s own legend', () => {
  assert.match(says(colorProject())[0].join(), /^White box, dark grey edge,A part, such as \w+/);
  assert.deepEqual(says(colorProject()).slice(1), [
    ['White circle, dark grey edge', 'Also a part: Horn'],
    ['Light grey box, dotted blue edge', 'A connector, where it unplugs'],
    ['Light yellow box, thick yellow edge', 'A box with parts inside: Rear box'],
    ['Green line', 'Green: Control <5 V'],                       // the drawing's legend, not the color rules
    ['Light blue line', 'Light Blue: CAN'],
    ['Dark grey line', 'Black: HV−, or Dark Grey: Ground (the same color on this drawing)'],
    ['Purple line', 'Purple: Lights'],                          // only the color rules name it
    ['Pink line', null],
  ]);
  assert.ok(says(colorProject(undefined, { splice: true })).some(([, words]) => words === 'A splice, where wires join for good'));
  const empty = legendFrom(demoProject());
  assert.deepEqual(autoLegend({ ...empty, diagram: null, svg: '' }), []);
});

test('colors and legends in the ways draw.io writes them', () => {
  assert.equal(hexOf('light-dark(#59C562,#1B7823)'), '#59c562');
  assert.equal(hexOf('rgb(153, 0, 0)'), '#990000');
  assert.equal(hexOf('#abc'), '#aabbcc');
  assert.equal(hexOf('url(#x)'), null);
  assert.deepEqual(drawnLegend('Just a <b>note</b><br>on two lines'), []);
});

test('changing a row keeps only the change; back to the drawing\'s words leaves nothing behind', () => {
  const auto = autoLegend(legendFrom(colorProject()));
  let l = changeRow(null, 'connector', { words: 'A plug' });
  assert.deepEqual(l, { rows: [{ id: 'connector', words: 'A plug' }] });
  l = changeRow(l, 'part', { hidden: true });
  l = changeRow(l, 'own-1', { words: 'Spare', look: { shape: 'line', fill: 'none', stroke: '#123456', width: 2, dash: '' } });
  l = moveRow(l, legendRows(l, auto), 'own-1', -1);
  const words = shownRows(legendRows(l, auto)).map((r) => r.words);
  assert.ok(words.includes('A plug') && !words.some((w) => w.startsWith('A part')));
  assert.equal(legendRows(l, auto).at(-2).id, 'own-1');
  // Something drawn later turns up where the drawing would have it, although the rows were put in an order.
  const later = [...auto.slice(0, 3), { id: 'splice', look: auto[0].look, words: 'New' }, ...auto.slice(3)];
  assert.equal(legendRows(l, later)[3].id, 'splice');
  l = removeRow(l, 'own-1');
  l = changeRow(changeRow(l, 'part', { hidden: false }), 'connector', { words: '' });
  assert.equal(cleanLegend({ rows: l?.rows }), null);
});

test('a file can\'t put anything in it but words and colors', () => {
  const bad = { rows: [
    { id: 'own-a', words: '<img src=x onerror=alert(1)>', look: { shape: 'line', fill: 'none', stroke: '#112233', width: 99, dash: 'x"/><script>' } },
    { id: 'own-b', words: 'x', look: { shape: 'line', fill: 'none', stroke: 'url(javascript:1)' } },
    { id: 'part"><b>', words: 'x' }, { id: 'connector', words: `a\u202e${'y'.repeat(500)}` }, null, 5,
  ], order: ['own-a', { x: 1 }] };
  const clean = cleanLegend(bad);
  assert.deepEqual(clean.rows.map((r) => r.id), ['own-a', 'connector']);
  assert.equal(clean.rows[0].look.width, 8);
  assert.equal(clean.rows[0].look.dash, '');
  assert.equal(clean.rows[1].words.length, 120);
  const html = legendHtml(legendFrom(colorProject((ds) => { ds.project.legend = bad; })));
  assert.ok(html.includes('&lt;img src=x') && !/<img|<script/.test(html));
  for (const junk of [undefined, null, 'x', [], { rows: 'x' }, { rows: [], order: 7 }]) assert.equal(cleanLegend(junk), null);
});

test('two people: different rows are combined, also with another change to the project; the same row is asked about', () => {
  const project = (legend, more = {}) => ({ id: 'demo', schema_version: '1.0.0', name: 'Demo', ...more, ...(legend && { legend }) });
  const row = (id, words) => ({ rows: [{ id, words }] });
  const both = combineFacts(project(), project(row('part', 'Mine')), project(row('connector', 'Theirs'), { name: 'Renamed' }));
  assert.equal(both.name, 'Renamed');
  assert.deepEqual(new Set(both.legend.rows.map((r) => r.words)), new Set(['Mine', 'Theirs']));
  assert.equal(combineFacts(project(), project(row('part', 'Mine')), project(row('part', 'Theirs'))), null);
  assert.equal(combineFacts(project(), project(null, { name: 'A' }), project(null, { name: 'B' })), null);
  // One goes back to the automatic legend while the other hides something: the hidden row stays hidden, the rest is automatic.
  assert.deepEqual(combineLegends(row('part', 'x'), null, { rows: [{ id: 'part', words: 'x' }, { id: 'box', hidden: true }] }), { rows: [{ id: 'box', hidden: true }] });
  assert.equal('legend' in combineFacts(project(row('part', 'x')), project(null), project(row('part', 'x'), { name: 'B' })), false);
});

test('a line carries every wire straight between its two ends, also the ones not recorded on it', () => {
  const { dataset: ds } = demoProject((d) => { d.links[0].conductor_ids = ['W-001']; });
  const lines = [{ id: 'L-0001', a: 'C-001', b: 'J-001' }];
  assert.deepEqual(linkWires(ds, ds.links[0], { nodes: ['C-001', 'J-001'] }, lines), ['W-001', 'W-003', 'W-005', 'W-008']);
  ds.links[0].conductor_ids = ['W-001', 'W-014'];   // W-014 is a wire somewhere else by now
  assert.deepEqual(linkWires(ds, ds.links[0], { nodes: ['C-001', 'J-001'] }, lines), ['W-001', 'W-003', 'W-005', 'W-008']);
  ds.links.push({ id: 'L-0099', conductor_ids: ['W-005'] });   // drawn as a line of its own beside it
  assert.deepEqual(linkWires(ds, ds.links[0], { nodes: ['C-001', 'J-001'] }, [...lines, { id: 'L-0099', a: 'J-001', b: 'C-001' }]), ['W-001', 'W-003', 'W-008']);
});

console.log('Joined to the build');

const html = readFileSync(new URL('../gatorwire/index.html', import.meta.url), 'utf8');
const fail = (what) => { throw new Error(what); };

test('every hook is in place, and gatorwire/addon/ is the same as tools/gatorwire/', () => {
  assert.equal(addHooks(html, fail).added, 0, 'run: npm run gatorwire');
  assert.ok(html.indexOf('src="addon/panel.js"') < html.indexOf('<script type="module">'), 'the add-on must load before the build');
  const lf = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  for (const f of [...ADDON_FILES, ...TEAM_FILES]) assert.equal(lf(`../gatorwire/addon/${f}`), lf(`../tools/gatorwire/${f}`), `${f} differs: npm run gatorwire`);
});

test('a build it does not recognise stops the tool, saying what it could not find', () => {
  assert.throws(() => addHooks(html.replace('GatorWireAddon.Shell,{Board:Ue', 'SomethingElse,{Board:Ue'), fail), /the place for the window a click opens/);
});

console.log(`\n${passed} passed`);
