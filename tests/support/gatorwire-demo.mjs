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

const end = (text) => {
  const [id, pin] = text.split(':');
  const kind = NODES[id][0];
  return kind === 'component' ? { kind: 'component_pin', component: id, pin } : kind === 'connector'
    ? { kind: 'connector_cavity', connector: id, cavity: pin } : { kind: 'junction_port', junction: id, port: pin };
};
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const of = (kind) => Object.entries(NODES).filter(([, n]) => n[0] === kind);

/** The project as GatorWire saves it. `change(dataset)` may edit it first. */
export function demoProject(change = () => {}) {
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
