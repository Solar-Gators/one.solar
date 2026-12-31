/**
 * GatorWire: the facts about each thing (part, connector type, gauge, colour, length, notes…).
 *
 * Where each one is kept in a project file. Everything but `part_name` and `link` was already in the format, so older
 * files open as they are, and an older GatorWire keeps the two new ones (it passes on what it doesn't know).
 *   overrides.<key>  { state: 'VALUE', value } or { state: 'TBD' | 'UNKNOWN' | 'NA' | 'UNSET' }
 *   length_mm        the same, always in millimetres whatever unit the person types in
 *   notes, wire_label, harness_id, part_name, link   plain text
 *
 * No page and no React in here, so tests/gatorwire.test.mjs can run it. `npm run gatorwire` copies it to gatorwire/.
 * What an AI reads and writes follows the same rules in SQL (aix_gw_* in migration 173): tests/aiGatorwire.test.mjs compares them.
 */
import { contactOf, nodeOf, openView, pathOf, readDrawing, runsOfWires, wiringIndex } from './runs.js';
import { combineLegends } from './legend.js';

export const KINDS = { component: 'components', connector: 'connectors', junction: 'junctions', wire: 'segments' };

const PART = [
  { key: 'manufacturer', at: 'overrides', label: 'Maker' },
  { key: 'mpn', at: 'overrides', label: 'Part number' },
  { key: 'link', label: 'Link', type: 'link' },
];
const NOTES = { key: 'notes', label: 'Notes', type: 'long' };
export const FACTS = {
  segments: [
    { key: 'gauge', at: 'overrides', label: 'Gauge', type: 'gauge', needed: true },
    { key: 'color', at: 'overrides', label: 'Color', type: 'colour', needed: true },
    { key: 'length_mm', at: 'field', label: 'Length', type: 'length', needed: true },
    { key: 'wire_spec', at: 'overrides', label: 'Wire type', hint: 'e.g. TXL' },
    { key: 'harness_id', label: 'Harness', type: 'harness' },
    { key: 'wire_label', label: 'Printed label', hint: 'if it differs from the number', one: true },
    NOTES,
  ],
  connectors: [
    { key: 'family', at: 'overrides', label: 'Connector type', hint: 'e.g. Deutsch DT', needed: true, suggest: 'connector' },
    { key: 'cavity_count', at: 'overrides', label: 'Pins', type: 'pins' },
    { key: 'gender', at: 'overrides', label: 'Pins or sockets', type: 'choice', options: ['Pins (male)', 'Sockets (female)', 'Both halves'] },
    PART[0], { ...PART[1], needed: true }, PART[2], NOTES,
  ],
  components: [{ key: 'part_name', label: 'Part name', hint: 'what you would search for' }, PART[0], { ...PART[1], needed: true }, PART[2], NOTES],
  junctions: [{ key: 'part_name', label: 'Splice part', hint: 'e.g. butt splice, 22–16 AWG' }, PART[0], PART[1], PART[2], NOTES],
};

export const GAUGES = ['4/0', '2/0', '1/0', '2', '4', '6', '8', '10', '12', '14', '16', '18', '20', '22', '24', '26', '28', '30'];
export const COLOURS = ['black', 'red', 'white', 'green', 'blue', 'yellow', 'orange', 'brown', 'purple', 'grey', 'pink'];
export const CONNECTOR_TYPES = ['Deutsch DT', 'Deutsch DTM', 'Deutsch DTP', 'Amphenol AT', 'Anderson Powerpole', 'Molex Mini-Fit Jr', 'Molex Micro-Fit', 'JST PH', 'JST XH', 'XT60', 'XT90', 'D-sub 9', 'M12', 'Ring terminal'];
export const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 };
export const STATES = { TBD: 'To be decided', UNKNOWN: 'Not known', NA: "Doesn't apply" };

// ---- Reading and writing one fact ----------------------------------------------------------------

/** { state, value, from }: `from` names the catalogue part a value came from, when it isn't set on the thing itself. */
export function read(record, fact, parts) {
  if (!fact.at) {
    const value = record[fact.key];
    return value === undefined || value === null || value === '' ? { state: 'UNSET' } : { state: 'VALUE', value };
  }
  const own = fact.at === 'overrides' ? record.overrides?.[fact.key] : record[fact.key];
  if (own && own.state !== 'UNSET') return own;
  const part = fact.at === 'overrides' && record.part_id ? parts?.get(record.part_id) : undefined;
  if (part?.[fact.key]?.state === 'VALUE') return { ...part[fact.key], from: part.description || part.id };
  return own ?? { state: 'UNSET' };
}

/** Changes the record in place. `next` is { state, value }. An empty plain fact is taken out, not left blank. */
export function write(record, fact, next) {
  const blank = next.state !== 'VALUE' || next.value === '' || next.value === null;
  if (fact.key === 'harness_id') { record.harness_id = blank ? null : next.value; return; }
  if (!fact.at) { if (blank) delete record[fact.key]; else record[fact.key] = next.value; return; }
  const field = next.state === 'VALUE' ? (blank ? { state: 'UNSET' } : { state: 'VALUE', value: next.value }) : { state: next.state };
  if (fact.at === 'overrides') record.overrides = { ...record.overrides, [fact.key]: field };
  else record[fact.key] = field;
}

// ---- Words ---------------------------------------------------------------------------------------

export const gaugeText = (value) => (/^\s*[\d/]+\s*(awg)?\s*$/i.test(String(value)) ? `${String(value).replace(/awg/i, '').trim()} AWG` : String(value));
export const cleanGauge = (text) => String(text).replace(/\s*awg\s*$/i, '').trim();

export const fromMm = (mm, unit) => String(Math.round((Number(mm) / UNITS[unit]) * 1000) / 1000);
export const lengthText = (mm, unit) => `${fromMm(mm, unit)} ${unit}`;
/** "350", "35 cm", "1.2 m", "14 in" or 14" → millimetres. null when it isn't a length. */
export function toMm(text, unit) {
  const m = String(text).trim().toLowerCase().replace(',', '.').match(/^(\d*\.?\d+)\s*(mm|cm|m|in|inch|inches|")?$/);
  if (!m) return null;
  const u = !m[2] ? unit : /^(in|")/.test(m[2]) ? 'in' : m[2];
  return Math.round(Number(m[1]) * UNITS[u] * 10) / 10;
}

/** A link that is safe to click, or null. "www.x.com/y" is taken as https. */
export function safeLink(text) {
  const t = String(text ?? '').trim();
  if (!t || /\s/.test(t)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    return /^https?:$/.test(url.protocol) && url.hostname.includes('.') ? url.href : null;
  } catch { return null; }
}

/** What the page can draw for a colour someone typed: "red/white" draws red; nonsense draws the plain grey. */
export function strokeOf(value, supported = (c) => globalThis.CSS?.supports?.('color', c) ?? COLOURS.includes(c)) {
  const text = String(value ?? '').trim().toLowerCase();
  for (const c of [text, text.split(/[/,+-]|\s+/)[0]]) if (c && supported(c)) return c === 'brown' ? '#8b4513' : c;   // the web's "brown" looks red
  return '#5d7180';
}

export function factText(record, fact, { parts, unit = 'mm', harnesses } = {}) {
  const v = read(record, fact, parts);
  if (v.state !== 'VALUE') return STATES[v.state] ?? '';
  if (fact.type === 'gauge') return gaugeText(v.value);
  if (fact.type === 'length') return lengthText(v.value, unit);
  if (fact.type === 'harness') return harnesses?.find((h) => h.id === v.value)?.name ?? String(v.value);
  return String(v.value);
}

/** The one line under a name: "Deutsch DT · DT06-4S", or "22 AWG · red · 350 mm". */
export function shortFacts(list, record, { parts, unit } = {}) {
  const keys = { segments: ['gauge', 'color', 'length_mm'], connectors: ['family', 'mpn'], components: ['part_name', 'mpn'], junctions: ['part_name', 'mpn'] }[list];
  const said = keys.map((k) => FACTS[list].find((f) => f.key === k)).filter((f) => read(record, f, parts).state === 'VALUE').map((f) => factText(record, f, { parts, unit }));
  return said.join(' · ');
}

// ---- What's missing ------------------------------------------------------------------------------

/** The facts still to fill in. "To be decided" and "Not known" are still missing; "Doesn't apply" is an answer. */
export function missingOf(list, record, parts) {
  const out = FACTS[list].filter((f) => f.needed && !['VALUE', 'NA'].includes(read(record, f, parts).state)).map((f) => f.label.toLowerCase());
  if (list === 'components' && record.part_name) return [];       // named is enough for an item without a part number
  if (list === 'segments' && [record.end_a, record.end_b].some((e) => !nodeOf(e))) out.unshift('one end');
  return out;
}

// ---- Two people changing the same thing ------------------------------------------------------------

const FACT_KEYS = new Set(['length_mm', 'notes', 'link', 'part_name', 'wire_label', 'harness_id']);
/** What else belongs to one thing by itself: a new name, or other pins, has nothing to do with somebody's note on it. */
const APART = new Set(['name', 'cavities', 'ports', 'pins']);
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/**
 * You set a wire's gauge while a teammate set its length: both are kept, with nothing to ask. Returns the combined
 * record, or null when the same fact was changed both ways, or either of you changed more than facts (then GatorWire asks).
 */
export function combineFacts(base, mine, theirs, choice) {
  if (![base, mine, theirs].every((r) => r && typeof r === 'object' && !Array.isArray(r) && r.id !== undefined)) return null;
  if (base.schema_version !== undefined) return combineProject(base, mine, theirs, choice);
  const changed = (r) => {
    const keys = new Set([...Object.keys(base), ...Object.keys(r)]);
    keys.delete('overrides');
    const top = [...keys].filter((k) => !same(base[k], r[k]));
    const over = [...new Set([...Object.keys(base.overrides ?? {}), ...Object.keys(r.overrides ?? {})])].filter((k) => !same(base.overrides?.[k], r.overrides?.[k]));
    return { top, over };
  };
  const [m, t] = [changed(mine), changed(theirs)];
  // Setting a wire's facts also clears its "not chosen yet" remark, so both sides may have done that.
  const remark = new Set(['resolution', 'resolution_note']);
  if ([...m.top, ...t.top].some((k) => !FACT_KEYS.has(k) && !APART.has(k) && !remark.has(k))) return null;
  const top = m.top.filter((k) => t.top.includes(k) && !same(mine[k], theirs[k]));
  const over = m.over.filter((k) => t.over.includes(k) && !same(mine.overrides?.[k], theirs.overrides?.[k]));
  if (!choice && (top.length || over.length)) return null;
  if (choice === 'theirs') { m.top = m.top.filter((k) => !top.includes(k)); m.over = m.over.filter((k) => !over.includes(k)); }
  const out = structuredClone(theirs);
  for (const k of m.top) if (mine[k] === undefined) delete out[k]; else out[k] = structuredClone(mine[k]);
  for (const k of m.over) out.overrides = { ...out.overrides, [k]: structuredClone(mine.overrides?.[k]) ?? { state: 'UNSET' } };
  return out;
}

/** The project's own record: its name, colors, legend… Each is kept on its own, and the legend row by row. */
function combineProject(base, mine, theirs, choice) {
  const out = structuredClone(theirs);
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (same(mine[key], base[key]) || same(mine[key], theirs[key])) continue;
    let value = mine[key];
    if (!same(theirs[key], base[key])) {
      if (key !== 'legend') return null;
      value = combineLegends(base.legend, mine.legend, theirs.legend, choice);
      if (value === false) return null;
    }
    if (value === undefined || value === null) delete out[key]; else out[key] = structuredClone(value);
  }
  return out;
}

const find = (ds, key) => { const [list, id] = key.split(/\/(.*)/s); return id === undefined ? ds[key] : ds[list]?.find((r) => r.id === id); };
/** The clashes for the window that asks, with only what was really changed two ways: somebody's other changes to the same thing aren't part of the question. */
export const onlyClashes = (conflicts, base, mine, theirs) => conflicts.map((c) => {
  const [m, t] = ['mine', 'theirs'].map((choice) => combineFacts(find(base, c.key), find(mine, c.key), find(theirs, c.key), choice));
  return m && t ? { ...c, mine: m, theirs: t } : c;
});
/** The answers from that window, put into `mine`: each counts for what clashed, and the rest of both is kept. */
export function answered(base, mine, theirs, choices) {
  const out = structuredClone(mine), left = { ...choices };
  for (const [key, choice] of Object.entries(choices)) {
    const both = choice && combineFacts(find(base, key), find(mine, key), find(theirs, key), choice);
    if (!both) continue;
    const [list, id] = key.split(/\/(.*)/s);
    if (id === undefined) out[key] = both; else out[list] = out[list].map((r) => (r.id === id ? both : r));
    left[key] = 'mine';
  }
  return { mine: out, choices: left };
}

/** "Re-identify shapes" makes a new record when a shape turns out to be another kind; this carries its facts over. */
export function keepFacts(ds, id, change) {
  const find = () => ['components', 'connectors', 'junctions'].flatMap((list) => ds[list]).find((r) => r.id === id);
  const { notes, link, part_name, overrides = {} } = find() ?? {};
  change();
  const now = find();
  if (!now) return;
  for (const [key, value] of Object.entries({ notes, link, part_name })) if (value !== undefined) now[key] = value;
  const kept = Object.entries(overrides).filter(([key]) => ['manufacturer', 'mpn'].includes(key));
  if (kept.length) now.overrides = { ...now.overrides, ...Object.fromEntries(kept) };
}

// ---- Exports ---------------------------------------------------------------------------------------

const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
const csv = (rows) => `\uFEFF${rows.map((r) => r.map((v) => cell(String(v ?? ''))).join(',')).join('\r\n')}\r\n`;
const fact = (list, key) => FACTS[list].find((f) => f.key === key);
const plain = (list, record, key, parts) => { const v = read(record, fact(list, key), parts); return v.state === 'VALUE' ? String(v.value) : ''; };
const nameOf = (ds, id) => [...ds.components, ...ds.connectors, ...ds.junctions].find((n) => n.id === id)?.name ?? id;
const endText = (ds, end) => (nodeOf(end) ? `${nameOf(ds, nodeOf(end))}:${contactOf(end)}` : 'open');
const byId = (a, b) => a.id.localeCompare(b.id);

/** The first eight columns are the ones this file has always had, in the same order; the new ones come after. */
export function wireListCsv({ ds, partById }) {
  const said = (record, key) => {
    const v = read(record, fact('segments', key), partById);
    return v.state === 'VALUE' ? String(v.value) : { TBD: 'TBD', NA: 'n/a' }[v.state] ?? 'unknown';
  };
  return csv([['Conductor', 'From', 'To', 'Color', 'Gauge', 'Length (mm)', 'Harness', 'Part', 'Wire type', 'Label', 'Notes'],
    ...[...ds.segments].sort(byId).map((s) => [s.id, endText(ds, s.end_a), endText(ds, s.end_b), said(s, 'color'), said(s, 'gauge'), said(s, 'length_mm'),
      s.harness_id, s.part_id, plain('segments', s, 'wire_spec', partById), s.wire_label, s.notes])]);
}

/** Every connector and splice pin and what lands in it, then the connector's type and part number. */
export function pinoutsCsv({ ds, partById }) {
  const rows = [['Connector', 'Kind', 'Cavity', 'Conductor', 'Goes to', 'Harness', 'Connector type', 'Part number']];
  const all = [...ds.connectors.map((c) => ['connectors', c, 'connector', c.cavities.map((p) => p.cavity)]), ...ds.junctions.map((j) => ['junctions', j, 'splice', j.ports.map((p) => p.port)])]
    .sort((a, b) => a[1].name.localeCompare(b[1].name));
  for (const [list, record, kind, contacts] of all) {
    const about = [list === 'connectors' ? plain(list, record, 'family', partById) : plain(list, record, 'part_name', partById), plain(list, record, 'mpn', partById)];
    for (const contact of contacts) {
      const lands = (end) => nodeOf(end) === record.id && contactOf(end) === contact;
      const wires = ds.segments.filter((s) => lands(s.end_a) || lands(s.end_b));
      if (!wires.length) rows.push([record.name, kind, contact, '', '', '', ...about]);
      for (const s of wires) rows.push([record.name, kind, contact, s.id, endText(ds, lands(s.end_a) ? s.end_b : s.end_a), s.harness_id, ...about]);
    }
  }
  return csv(rows);
}

/** Every item, connector and splice and which part it is: a shopping list. */
export function partsCsv({ ds, partById }) {
  const rows = [['Name', 'Kind', 'Part or type', 'Maker', 'Part number', 'Pins', 'Link', 'Notes']];
  for (const [list, kind] of [['components', 'item'], ['connectors', 'connector'], ['junctions', 'splice']]) {
    for (const r of [...ds[list]].sort((a, b) => a.name.localeCompare(b.name))) {
      const pins = plain('connectors', r, 'cavity_count', partById) || (r.pins ?? r.cavities ?? r.ports).length;
      rows.push([r.name, kind, plain(list, r, list === 'connectors' ? 'family' : 'part_name', partById), plain(list, r, 'manufacturer', partById), plain(list, r, 'mpn', partById), pins, r.link, r.notes]);
    }
  }
  return csv(rows);
}

/**
 * Adds to what the read-only page is given: each thing's facts, and what a click on it shows (worked out here, the same
 * way as in the editor, so the two never disagree).
 */
export function exportWith(data, { dataset: ds, partById, diagram, entityOf }) {
  const drawing = readDrawing(diagram, entityOf);
  const said = (list, record) => FACTS[list].map((f) => ({ label: f.label, text: factText(record, f, { parts: partById, harnesses: ds.harnesses }), link: f.type === 'link' ? safeLink(record.link) ?? undefined : undefined }))
    .filter((f) => f.text);
  for (const list of ['components', 'connectors', 'junctions']) for (const r of ds[list]) if (data.nodes[r.id]) data.nodes[r.id].facts = said(list, r);
  for (const s of ds.segments) if (data.wires[s.id]) data.wires[s.id].facts = said('segments', s).filter((f) => f.label !== 'Harness');
  data.opens = {};
  for (const id of new Set(entityOf.values())) {
    const link = ds.links.find((l) => l.id === id);
    const target = link ? { link: id, wires: linkWires(ds, link, data.runs[id], drawing.lines), nodes: data.runs[id]?.nodes } : { node: id };
    if (!link && !data.nodes[id]) continue;
    if (link && !data.runs[id]) continue;
    const view = openView(ds, drawing, target);
    data.opens[id] = { columns: view.columns, wires: link ? target.wires : [], where: link ? 'on this wire' : view.name(id), say: sentences(view) };
  }
  return data;
}

/**
 * The wires on a line of the drawing: the ones recorded on it, what GatorWire works out, and any straight between its ends
 * (unless another of the `lines` between the same two things has it). A recorded wire that never comes past both ends isn't
 * on this line any more: its number went to another wire since. They only count when there's nothing better.
 */
export function linkWires(ds, link, run, lines = []) {
  const known = [...new Set([...(link?.conductor_ids ?? []), ...(run?.conductors ?? [])])].filter((id) => ds.segments.some((s) => s.id === id));
  const [a, b] = [run?.nodes?.[0], run?.nodes?.at(-1)];
  if (!a || !b || a === b) return known;
  const beside = new Set(lines.filter((l) => l.id !== link?.id && ((l.a === a && l.b === b) || (l.a === b && l.b === a))).map((l) => l.id));
  const theirs = new Set(ds.links.filter((l) => beside.has(l.id)).flatMap((l) => l.conductor_ids ?? []));
  const straight = ds.segments.filter((s) => { const ends = [nodeOf(s.end_a), nodeOf(s.end_b)]; return ends.includes(a) && ends.includes(b) && !theirs.has(s.id); }).map((s) => s.id);
  const ix = wiringIndex(ds);
  const right = known.filter((id) => runsOfWires(ix, [id]).some((r) => { const path = pathOf(r); return path.includes(a) && path.includes(b); }));
  return right.length || straight.length ? [...new Set([...right, ...straight])] : known;
}

/** What isn't connected yet, in plain words. */
export function sentences(view) {
  const out = [];
  const list = (names) => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
  const pins = (contacts) => `${contacts.length === 1 ? 'pin' : 'pins'} ${list(contacts)}`;
  const kind = view.id && view.ix.nodes.get(view.id)?.kind;
  const stops = new Map();   // node → the contacts where a run ends without reaching an item
  let midAir = 0;
  for (const g of view.groups.filter((x) => x.unfinished)) {
    for (const run of g.runs) {
      if (view.id && kind !== 'component' && run.arms.length === 1) add(stops, view.id, run.contact);
      for (const arm of run.arms) {
        if (arm.end.kind === 'stops') add(stops, arm.end.node, arm.end.contact);
        if (arm.end.kind === 'open') midAir++;
      }
    }
  }
  for (const [node, contacts] of stops) out.push(`${view.name(node)}, ${pins([...contacts])}: only one side is connected so far.`);
  if (midAir) out.push(`${midAir === 1 ? 'One wire has' : `${midAir} wires have`} an end that isn't connected to anything yet.`);
  if (view.drawn?.length) out.push(`The drawing also has a line to ${list(view.drawn.map(view.name))}, but no wire is recorded on it yet.`);
  if (!view.groups.length && !view.drawn?.length) out.push(view.link ? 'No wire is recorded on this line yet.' : `Nothing is connected to ${view.name(view.id)} yet.`);
  return out;
}
function add(map, key, value) { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(value); }
