/**
 * A made-up GatorWire project for the tests (never the team's real wiring: this repository is public).
 *
 *   Battery ─ Battery plug ─ Motor controller      two wires, both recorded as starting AT the plug
 *   Battery ─ Battery plug ─ Bulkhead plug ─ Dash  two wires through two connectors
 *   Dash ─ Lights splice ─ Left light / Right light
 *   Fuse ─ Fan plug ┄ Fan                          the line to Fan is drawn, but no wire is recorded on it
 *   Horn ─ Spare plug                              stops there
 */
const status = { physical_status: 'EMPTY', usage_status: 'SPARE' };
const BOX = { component: [110, 50], connector: [90, 34], junction: [80, 40] };

// id: [kind, name, x, y, pins]
const NODES = {
  'C-001': ['component', 'Battery', 40, 60, ['+', '-', 'CAN H', 'CAN L']],
  'C-002': ['component', 'Motor controller', 620, 40, ['HV+', 'HV-']],
  'C-003': ['component', 'Dash', 620, 170, ['CAN H', 'CAN L', '12V']],
  'C-004': ['component', 'Fuse', 40, 330, ['1', '2']],
  'C-005': ['component', 'Fan', 420, 330, ['+', '-']],
  'C-006': ['component', 'Horn', 620, 330, ['1', '2']],
  'C-007': ['component', 'Left light', 860, 250, ['+']],
  'C-008': ['component', 'Right light', 860, 330, ['+']],
  'J-001': ['connector', 'Battery plug', 240, 68, ['1', '2', '3', '4']],
  'J-002': ['connector', 'Bulkhead plug', 420, 178, ['1', '2']],
  'J-003': ['connector', 'Fan plug', 240, 338, ['1']],
  'J-004': ['connector', 'Spare plug', 760, 420, ['1', '2']],
  'JX-001': ['junction', 'Lights splice', 740, 245, ['in', 'left', 'right']],
};
const WIRES = [
  ['W-001', 'J-001:1', 'C-001:+'], ['W-002', 'J-001:1', 'C-002:HV+'],
  ['W-003', 'J-001:2', 'C-001:-'], ['W-004', 'J-001:2', 'C-002:HV-'],
  ['W-005', 'C-001:CAN H', 'J-001:3'], ['W-006', 'J-001:3', 'J-002:1'], ['W-007', 'J-002:1', 'C-003:CAN H'],
  ['W-008', 'C-001:CAN L', 'J-001:4'], ['W-009', 'J-001:4', 'J-002:2'], ['W-010', 'J-002:2', 'C-003:CAN L'],
  ['W-011', 'C-003:12V', 'JX-001:in'], ['W-012', 'JX-001:left', 'C-007:+'], ['W-013', 'JX-001:right', 'C-008:+'],
  ['W-014', 'C-004:2', 'J-003:1'], ['W-015', 'C-006:1', 'J-004:1'],
];
// Lines on the drawing: [link, from, to]
const LINES = [
  ['L-0001', 'C-001', 'J-001'], ['L-0002', 'J-001', 'C-002'], ['L-0003', 'J-001', 'J-002'], ['L-0004', 'J-002', 'C-003'],
  ['L-0005', 'C-003', 'JX-001'], ['L-0006', 'JX-001', 'C-007'], ['L-0007', 'JX-001', 'C-008'],
  ['L-0008', 'C-004', 'J-003'], ['L-0009', 'J-003', 'C-005'], ['L-0010', 'C-006', 'J-004'],
];

const endIn = (NODES) => (text) => {
  const [id, pin] = text.split(':');
  const kind = NODES[id][0];
  return kind === 'component' ? { kind: 'component_pin', component: id, pin } : kind === 'connector'
    ? { kind: 'connector_cavity', connector: id, cavity: pin } : { kind: 'junction_port', junction: id, port: pin };
};
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** The project as GatorWire saves it. `change(dataset)` may edit it first. */
export function demoProject(change = () => {}) { return makeProject(NODES, WIRES, LINES, change); }

/**
 * A made-up drawing around one big plug (J-200) with `runs` runs through it. Each run goes on to its own item, some
 * straight there, some through one or two more plugs, some through a splice to two items, with the pins mixed up.
 */
export function busyProject(runs, seed) {
  let n = seed;
  const roll = (max) => { n = (n * 1103515245 + 12345) % 2147483648; return Math.floor((n / 2147483648) * max); };
  const nodes = { 'J-200': ['connector', 'Big plug', 300, 200, []] };
  const wires = [], drawn = new Set();
  const wire = (a, b) => { wires.push([`W-${String(wires.length + 1).padStart(3, '0')}`, ...(roll(2) ? [a, b] : [b, a])]); drawn.add([a, b].map((x) => x.split(':')[0]).join()); };
  const place = (id, kind, name, x, pins) => { nodes[id] = [kind, name, x, 20 + roll(9) * 50, pins]; };
  const count = Array.from({ length: runs }, () => 1 + roll(3));
  const free = Array.from({ length: count.reduce((a, b) => a + b) }, (_, i) => String(i + 1)).sort(() => roll(3) - 1);
  nodes['J-200'][4] = [...free].sort((a, b) => a - b);
  for (let r = 0; r < runs; r++) {
    const pins = Array.from({ length: count[r] }, (_, i) => String(i + 1));
    const kind = roll(4);
    const [left, right, one, two] = [`C-1${r}0`, `C-1${r}1`, `J-1${r}0`, `J-1${r}1`];
    if (r % 2 || !nodes['C-100']) place(left, 'component', `Left ${r}`, 20, pins);
    const from = nodes[left] ? left : 'C-100';
    place(right, 'component', `Right ${r}`, 900, pins);
    if (kind > 0) place(one, 'connector', `Plug ${r}`, 480, pins);
    if (kind === 2) place(two, 'connector', `Far plug ${r}`, 660, pins);
    if (kind === 3) { place(two, 'junction', `Splice ${r}`, 660, ['in', 'a', 'b']); place(`C-1${r}2`, 'component', `Also ${r}`, 900, ['1']); }
    for (const pin of pins) {
      const on = free.pop();
      const far = pins[(Number(pin) + r) % pins.length];
      if (!nodes[from][4].includes(pin)) nodes[from][4].push(pin);
      wire(`${from}:${pin}`, `J-200:${on}`);
      if (kind === 0) wire(`J-200:${on}`, `${right}:${far}`);
      if (kind > 0) wire(`J-200:${on}`, `${one}:${pin}`);
      if (kind === 1 || (kind === 3 && pin !== '1')) wire(`${one}:${pin}`, `${right}:${far}`);
      if (kind === 2) { wire(`${one}:${pin}`, `${two}:${pin}`); wire(`${two}:${pin}`, `${right}:${far}`); }
      if (kind === 3 && pin === '1') { wire(`${one}:1`, `${two}:in`); wire(`${two}:a`, `${right}:1`); wire(`${two}:b`, `C-1${r}2:1`); }
    }
  }
  return makeProject(nodes, wires, [...drawn].map((d, i) => [`L-${String(i + 1).padStart(4, '0')}`, ...d.split(',')]));
}

function makeProject(NODES, WIRES, LINES, change = () => {}) {
  const end = endIn(NODES);
  const of = (kind) => Object.entries(NODES).filter(([, n]) => n[0] === kind);
  const dataset = {
    project: { schema_version: '1.0.0', id: 'demo', name: 'Demo car', vehicle: '', team: '', created: '2026-01-01', units: { length: 'mm', gauge_system: 'AWG' }, color_map: { rules: [] } },
    enclosures: [{ id: 'ZONE-001', name: 'Rear box', kind: 'zone' }],
    components: of('component').map(([id, [, name, , , pins]]) => ({ id, name, location_id: 'ZONE-001', type: 'unknown', pins: pins.map((pin) => ({ pin, status })) })),
    connectors: of('connector').map(([id, [, name, , , pins]]) => ({ id, name, owner: { kind: 'enclosure', id: 'ZONE-001' }, mount: 'bulkhead', cavities: pins.map((cavity) => ({ cavity, status })) })),
    junctions: of('junction').map(([id, [, name, , , pins]]) => ({ id, name, kind: 'splice', location_id: 'ZONE-001', bonding: { kind: 'all_common' }, ports: pins.map((port) => ({ port, status })) })),
    matings: [],
    segments: WIRES.map(([id, a, b]) => ({ id, end_a: end(a), end_b: end(b), harness_id: null })),
    netdefs: [], harnesses: [{ id: 'H-001', name: 'Main loom', status: 'Draft' }],
    links: LINES.map(([id]) => ({ id, net_ids: [], status: 'UNDEFINED' })),
    parts: [],
  };
  change(dataset);
  const cell = (id) => `cell-${id}`;
  const shapes = Object.entries(NODES).map(([id, [kind, name, x, y]]) => {
    const [w, h] = BOX[kind];
    return {
      drawio: `<object entity_id="${id}" label="${xml(name)}" id="${cell(id)}"><mxCell style="rounded=1;" vertex="1" parent="1"><mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/></mxCell></object>`,
      svg: `<g data-cell-id="${cell(id)}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${kind === 'component' ? '#ffffff' : kind === 'connector' ? '#EEF2F7' : '#FFF6DE'}" stroke="#3B4652"/><text x="${x + w / 2}" y="${y + h / 2 + 4}" text-anchor="middle" font-size="12" font-family="sans-serif">${xml(name)}</text></g>`,
    };
  });
  const lines = LINES.map(([id, a, b]) => {
    const at = (n) => { const [kind, , x, y] = NODES[n]; return [x + BOX[kind][0] / 2, y + BOX[kind][1] / 2]; };
    return {
      drawio: `<object entity_id="${id}" label="" id="${cell(id)}"><mxCell style="endArrow=none;" edge="1" parent="1" source="${cell(a)}" target="${cell(b)}"><mxGeometry relative="1" as="geometry"/></mxCell></object>`,
      svg: `<g data-cell-id="${cell(id)}"><path d="M ${at(a).join(' ')} L ${at(b).join(' ')}" fill="none" stroke="#3B4652" stroke-width="2"/></g>`,
    };
  });
  const zone = { drawio: '<object entity_id="ZONE-001" label="Rear box" id="cell-ZONE-001"><mxCell style="rounded=0;" vertex="1" parent="1"><mxGeometry x="10" y="10" width="560" height="400" as="geometry"/></mxCell></object>',
    svg: '<g data-cell-id="cell-ZONE-001"><rect x="10" y="10" width="560" height="400" fill="#f7fafc" stroke="#9aa7b4" stroke-dasharray="6 4"/><text x="22" y="30" font-size="12" font-family="sans-serif">Rear box</text></g>' };
  const drawn = [zone, ...lines, ...shapes];
  return {
    format: 'gatorwire-workspace', version: 1, saved_at: '2026-01-01T00:00:00Z', project: 'Demo car', dataset,
    diagram: {
      drawio: `<mxfile><diagram name="Page-1" id="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${drawn.map((d) => d.drawio).join('')}</root></mxGraphModel></diagram></mxfile>`,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="480" viewBox="0 0 1000 480">${drawn.map((d) => d.svg).join('')}</svg>`,
    },
  };
}

/**
 * The same made-up car drawn in color, with a legend of its own on the drawing: two green lines, a blue one, one dark color
 * that the legend gives two meanings, one line only the project's color rules name, and one nobody named. The box is thick
 * and yellow, connectors have a dotted edge, one part is a circle, and there's no splice (`splice` keeps it).
 */
export function colorProject(change = () => {}, { splice = false } = {}) {
  const project = demoProject((ds) => {
    ds.project.color_map.rules = [{ when: {}, color: '#7A5AA8', label: 'Purple - Lights' }, { when: {}, color: '#59C562', label: 'Green - not what the drawing says' }];
    change(ds);
  });
  const colors = { 'L-0001': '#59C562', 'L-0002': '#59C562', 'L-0003': '#A9CCEE', 'L-0004': '#3A414A', 'L-0005': '#7A5AA8', 'L-0008': '#FF00AA' };
  const label = '<b>WIRING LEGEND</b><br><font color="#59C562">▬▬▬</font> Green — Control &lt;5 V<div><span style="color: light-dark(rgb(169, 204, 238), rgb(1, 2, 3));">▬▬▬</span> Light Blue — CAN</div><font color="#3A414A">▬▬▬</font> Black — HV−<br><font color="#3A414A">▬▬▬</font> Dark Grey — Ground<br><font color="#FFE344">▬▬▬</font> Yellow — Motor';
  const gone = splice ? [] : ['JX-001'];
  let { drawio, svg } = project.diagram;
  for (const [id, color] of Object.entries(colors)) svg = svg.replace(new RegExp(`(data-cell-id="cell-${id}"><path[^>]*stroke=")#3B4652`), `$1${color}`);
  for (const id of ['L-0006', 'L-0007', 'L-0009', 'L-0010']) svg = svg.replace(new RegExp(`(data-cell-id="cell-${id}"><path[^>]*stroke=")#3B4652`), '$1#59C562');
  for (const id of gone) { svg = svg.replace(new RegExp(`<g data-cell-id="cell-${id}">.*?</g>`), ''); project.dataset.junctions = []; }
  svg = svg.replaceAll('fill="#EEF2F7" stroke="#3B4652"', 'fill="#EEF2F7" stroke="#5B6B7F" stroke-width="2" stroke-dasharray="2 4"')
    .replace('fill="#f7fafc" stroke="#9aa7b4" stroke-dasharray="6 4"', 'fill="#fff2cc" stroke="#d6b656" stroke-width="6"')
    .replace(/(data-cell-id="cell-C-006">)<rect[^>]*>/, '$1<ellipse cx="675" cy="355" rx="55" ry="25" fill="#ffffff" stroke="#3B4652"/>')
    .replace('</svg>', '<g data-cell-id="legend"><rect x="600" y="400" width="140" height="70" fill="#ffffff" stroke="#A7B0BA"/></g></svg>');
  drawio = drawio.replace('</root>', `<mxCell id="legend" value="${xml(label).replace(/>/g, '&gt;')}" style="text;html=1;" vertex="1" parent="1"><mxGeometry x="600" y="400" width="140" height="70" as="geometry"/></mxCell></root>`);
  return { ...project, diagram: { drawio, svg } };
}
