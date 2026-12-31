/**
 * GatorWire: what opens when you click something on the drawing, and "Parts & wires".
 *
 * The build (gatorwire/index.html) is minified, so everything new lives in these plain files instead, and
 * tools/gatorwire-onesolar.mjs only adds a few short hooks to the build that call `GatorWireAddon`:
 *   Shell        the panel beside the drawing (runs, wires, details), and the window around GatorWire's own board
 *   Extras       the "Parts & wires" window and the card that shows when you point at something
 *   TableButton  its button in the toolbar        CardFacts  the line under each name on the board
 *   Picked       tells the panel which wire was clicked on the board
 * A click or double click on the drawing: wire-click.js. "How this works" and its legend: how.js, legend.js.
 * Which wires go where: runs.js. The facts: facts.js. The drawing itself: drawing.js. The toolbar: toolbar.js.
 */
import { React, Text, cx, h, live, plural, use, useEscape, useKeepsCursor, useWindow } from './ui.js';
import { contactOf, nodeOf, onDrawing, openView, readDrawing } from './runs.js';
import {
  COLOURS, CONNECTOR_TYPES, FACTS, GAUGES, KINDS, STATES, UNITS, cleanGauge, combineFacts, exportWith, factText, fromMm, gaugeText, keepFacts, linkWires,
  missingOf, partsCsv, pinoutsCsv, read, safeLink, sentences, shortFacts, strokeOf, toMm, wireListCsv, write,
} from './facts.js';
import { Lanes, wayOf } from './board.js';
import { follow, lightUp, reachable, shapeOf } from './drawing.js';
import { Empty, InMore, Toolbar } from './toolbar.js';
import { How } from './how.js';
import { legendClash, legendHtml } from './legend.js';
import { boxClick, lineClick, putBack } from './wire-click.js';

const remember = (key, value) => { try { localStorage.setItem(`gatorwire:${key}`, value); } catch { /* private window: just don't remember */ } };
const recall = (key) => { try { return localStorage.getItem(`gatorwire:${key}`); } catch { return null; } };
/** Can this person change the wiring? team.js knows. Whoever can only look gets plain text, and no controls for changing. */
const useMay = () => globalThis.GatorWireTeam?.useMay() ?? true;
const unitNow = () => (UNITS[recall('unit')] ? recall('unit') : 'mm');

const NAMES = { components: ['Item', 'Items'], connectors: ['Connector', 'Connectors'], junctions: ['Splice', 'Splices'], segments: ['Wire', 'Wires'] };
const endWords = (ds, end) => (nodeOf(end) ? `${nameIn(ds, nodeOf(end))}: ${contactOf(end)}` : 'not connected');
const nameIn = (ds, id) => [...ds.components, ...ds.connectors, ...ds.junctions].find((n) => n.id === id)?.name ?? id;
const wireEnds = (ds, wire) => `${endWords(ds, wire.end_a)} → ${endWords(ds, wire.end_b)}`;
const colourOf = (record, parts) => { const v = read(record, FACTS.segments[1], parts); return v.state === 'VALUE' ? strokeOf(v.value) : null; };

// ---- The details panel -----------------------------------------------------------------------------

/** The facts of one thing, or of several of the same kind at once. Every change is saved as it's made. */
/** Where Enter goes on to the next thing in "Parts & wires": the last box that has to be filled in. */
const LAST = { segments: 'length_mm', connectors: 'mpn', components: 'mpn', junctions: 'mpn' };
const control = (root) => [...root?.querySelectorAll('input, select, textarea, button') ?? []].find((el) => el.tabIndex >= 0 && !el.disabled);

/** `next` ({ label, go }) shows a button after the last needed box, and Enter there does the same. */
function Facts({ store, list, ids, choices, onChoose, named, folded, next }) {
  const may = useMay();
  const [saved, setSaved] = React.useState(false);
  const parts = store.model.partById;
  const records = store.ds[list].filter((r) => ids.includes(r.id));
  React.useEffect(() => setSaved(false), [list, ids.join()]);
  // A choice can take away what was just used ("Use 18 AWG", "Another size…"): the cursor then stays on the same fact.
  const root = React.useRef(null);
  const used = React.useRef(null);
  React.useLayoutEffect(() => {
    const was = used.current;
    if (!was || was.el.isConnected || document.activeElement !== document.body) return;
    used.current = null;
    (control(root.current?.querySelector(`[data-fact="${was.fact}"]`)) ?? root.current)?.focus();
  });
  if (!records.length) return null;
  if (!may) return h(Reading, { store, list, records, choices, onChoose, named, folded });

  const set = (fact, next) => {
    store.batch((ds) => {
      for (const r of ds[list]) {
        if (!ids.includes(r.id)) continue;
        write(r, fact, next);
        // GatorWire marks a new wire "not chosen yet"; once nothing is missing that's no longer true.
        if (list === 'segments' && !missingOf(list, r, parts).length) { delete r.resolution; delete r.resolution_note; }
      }
    }, `set ${fact.key}`);
    store.persist();
    setSaved(true);
  };
  const one = records.length === 1 ? records[0] : null;
  const missing = [...new Set(records.flatMap((r) => missingOf(list, r, parts)))];
  const [single, many] = NAMES[list];
  return h('div', { className: 'gw-facts', ref: root, tabIndex: -1, onFocus: (e) => { used.current = { el: e.target, fact: e.target.closest('[data-fact]')?.dataset.fact }; } },
    named ? null : h('div', { className: 'gw-facts-head' },
      h('span', null, one ? single : many),
      h('strong', null, one ? one.name ?? one.id : `${records.length} chosen`),
      one && list === 'segments' ? h('small', null, wireEnds(store.ds, one)) : null,
      !one ? h('small', null, 'What you set here goes on all of them.') : null),
    choices?.length > 1 ? h('div', { className: 'gw-choices', role: 'group', 'aria-label': 'Wires to change' },
      choices.map((id) => h('button', { key: id, type: 'button', 'aria-pressed': ids.includes(id), onClick: () => onChoose(ids.includes(id) && ids.length > 1 ? ids.filter((x) => x !== id) : ids.includes(id) ? ids : [...ids, id]) }, id)),
      h('button', { type: 'button', className: 'gw-all', onClick: () => onChoose(ids.length === choices.length ? [choices[0]] : choices) }, ids.length === choices.length ? 'Just one' : `All ${choices.length}`)) : null,
    missing.length && !folded ? h('p', { className: 'gw-missing' }, `Still missing: ${missing.join(', ')}`) : null,
    FACTS[list].map((fact) => {
      if (!one && fact.one) return null;
      const values = records.map((r) => read(r, fact, parts));
      const mixed = values.some((v) => v.state !== values[0].state || String(v.value) !== String(values[0].value));
      // Notes that differ stay as they are: typing here would write over every one of them.
      if (mixed && fact.type === 'long') return null;
      const last = next && fact.key === LAST[list];
      return h(React.Fragment, { key: `${list} ${ids.join()} ${fact.key}` },
        h(Fact, { fact, value: mixed ? { state: 'UNSET' } : values[0], mixed, record: one, store, list, set: (v) => set(fact, v), onEnter: last ? next.go : undefined }),
        last ? h('div', { className: 'gw-next' }, h('button', { type: 'button', onClick: () => { const wrong = root.current.querySelector(`[data-fact="${fact.key}"]`); if (wrong.querySelector('.gw-bad')) control(wrong).focus(); else next.go(); } }, next.label), h('span', null, 'or press Enter')) : null);
    }),
    h('div', { className: 'gw-facts-foot' },
      h('small', { role: 'status' }, saved ? 'Saved.' : 'Saves as you go.'),
      saved && store.undo ? h('button', { type: 'button', onClick: () => { store.undo(); setSaved(false); } }, 'Undo') : null,
      one && list === 'segments' ? h('button', { type: 'button', className: 'gw-remove', onClick: () => removeWire(store, one.id) }, 'Remove wire') : null));
}

/** The same facts for someone who can only look: what's filled in, and what isn't yet. */
function Reading({ store, list, records, choices, onChoose, named, folded }) {
  const context = { parts: store.model.partById, unit: unitNow(), harnesses: store.ds.harnesses };
  const one = records.length === 1 ? records[0] : null;
  const [single, many] = NAMES[list];
  const lacks = new Set(records.flatMap((r) => missingOf(list, r, context.parts)));
  const rows = FACTS[list].map((fact) => {
    const said = [...new Set(records.map((r) => factText(r, fact, context) || (fact.type === 'pins' ? String(r.cavities.length) : '')))];
    const text = said.length > 1 ? 'Different on each' : said[0];
    if (!text && !lacks.has(fact.label.toLowerCase())) return null;
    const link = fact.type === 'link' && one && safeLink(text);
    const colour = fact.type === 'colour' && said.length === 1 ? colourOf(records[0], context.parts) : null;
    return h('div', { key: fact.key }, h('dt', null, fact.label), h('dd', { className: text ? '' : 'gw-none' },
      colour ? h('i', { className: 'gw-dot', style: { background: colour } }) : null, link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗') : text || 'Not filled in yet'));
  });
  return h('div', { className: 'gw-facts' },
    named ? null : h('div', { className: 'gw-facts-head' },
      h('span', null, one ? single : many),
      h('strong', null, one ? one.name ?? one.id : `${records.length} wires`),
      one && list === 'segments' ? h('small', null, wireEnds(store.ds, one)) : null),
    choices?.length > 1 ? h('div', { className: 'gw-choices', role: 'group', 'aria-label': 'Wires to show' },
      choices.map((id) => h('button', { key: id, type: 'button', 'aria-pressed': one?.id === id, onClick: () => onChoose([id]) }, id))) : null,
    h('dl', { className: 'gw-reading' }, rows),
    folded ? null : h(globalThis.GatorWireTeam.LookOnly));
}

/** The boxes to fill in, folded away under where the pins go. It says what's missing, and stays the way you left it. */
function Folded({ store, list, id, children }) {
  const missing = missingOf(list, store.ds[list].find((r) => r.id === id), store.model.partById).map((m) => m.replace('connector ', ''));
  return h('details', { className: 'gw-fold', open: recall('details') === 'open', onToggle: (e) => remember('details', e.currentTarget.open ? 'open' : 'closed') },
    h('summary', null, h('b', null, 'Details'), missing.length ? h('span', null, `${missing.join(' and ')} missing`) : null), children);
}

function removeWire(store, id) {
  store.batch((ds) => {
    ds.segments = ds.segments.filter((s) => s.id !== id);
    for (const l of ds.links) if (l.conductor_ids?.includes(id)) l.conductor_ids = l.conductor_ids.filter((x) => x !== id);
  }, `remove wire ${id}`);
  store.persist();
}

function Fact({ fact, value, mixed, record, store, list, set, onEnter }) {
  const label = fact.label;
  const text = value.state === 'VALUE' ? String(value.value) : '';
  const hint = mixed ? 'Different on each' : STATES[value.state] ?? fact.hint ?? '';
  const say = (state) => set({ state });
  const put = (v) => set({ state: 'VALUE', value: v });
  let control;
  if (fact.type === 'gauge') control = h(Gauge, { label, value, mixed, put, say });
  else if (fact.type === 'colour') {
    control = h(React.Fragment, null,
      h(Swatches, { text, put }),
      h('div', { className: 'gw-with' }, h(Text, { label, text, hint: hint || 'or type one, e.g. red/white', save: (t) => (t ? put(t) : say('UNSET')) }), h(OrSay, { label, value, say })));
  } else if (fact.type === 'length') control = h(Length, { label, value, hint, put, say, onEnter });
  else if (fact.type === 'harness') control = h(Harness, { store, label, text, mixed, put, say });
  else if (fact.type === 'pins') control = h(Pins, { store, record, label, value, text, hint, put, say });
  else if (fact.type === 'choice') {
    control = h('select', { 'aria-label': label, value: text ? `=${text}` : value.state === 'UNSET' ? '' : value.state, onChange: (e) => (e.target.value.startsWith('=') ? put(e.target.value.slice(1)) : say(e.target.value || 'UNSET')) },
      h('option', { value: '' }, mixed ? 'Different on each' : 'Not set'),
      [...new Set([...fact.options, text].filter(Boolean))].map((o) => h('option', { key: o, value: `=${o}` }, o)),
      Object.entries(STATES).map(([k, words]) => h('option', { key: k, value: k }, words)));
  } else if (fact.type === 'link') {
    const good = safeLink(text);
    control = h('div', { className: 'gw-with' }, h(Text, { label, text, hint: hint || 'https://…', save: (t) => (t ? put(t) : say('UNSET')) }),
      good ? h('a', { href: good, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗') : null,
      text && !good ? h('small', { className: 'gw-bad' }, "That doesn't look like a web link.") : null);
  } else if (fact.type === 'long') control = h(Text, { label, text, hint, long: true, save: (t) => (t ? put(t) : say('UNSET')) });
  else {
    const input = h(Text, { label, text, hint, onEnter, suggest: suggestions(store, list, fact), save: (t) => (t ? put(t) : say('UNSET')) });
    control = fact.at ? h('div', { className: 'gw-with' }, input, h(OrSay, { label, value, say })) : input;
  }
  return h('div', { className: cx('gw-fact', `gw-fact-${fact.type ?? 'text'}`), 'data-fact': fact.key }, h('span', { className: 'gw-label' }, label, value.from ? h('small', null, ` from the parts list: ${value.from}`) : null), control);
}

/** One stop for the Tab key; the arrow keys go from color to color. */
function Swatches({ text, put }) {
  const now = COLOURS.indexOf(text.toLowerCase());
  const key = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.children];
    all[(all.indexOf(e.target) + step + all.length) % all.length].focus();
  };
  return h('div', { className: 'gw-swatches', role: 'group', 'aria-label': 'Colors', onKeyDown: key },
    COLOURS.map((c, i) => h('button', { key: c, type: 'button', title: c, 'aria-label': `Color ${c}`, 'aria-pressed': now === i, tabIndex: i === Math.max(0, now) ? 0 : -1, style: { background: strokeOf(c) }, onClick: () => put(c) })));
}

/** What was already typed for this fact anywhere in the project, so the same part is spelled the same way. */
function suggestions(store, list, fact) {
  const used = store.ds[list].map((r) => read(r, fact, store.model.partById)).filter((v) => v.state === 'VALUE').map((v) => String(v.value));
  return [...new Set([...used, ...(fact.suggest === 'connector' ? CONNECTOR_TYPES : [])])].slice(0, 40);
}

/** "To be decided", "Not known", "Doesn't apply": an answer when there's nothing to type. */
function OrSay({ label, value, say }) {
  return h('span', { className: 'gw-orsay' }, h('span', { 'aria-hidden': true }, '…'), h('select', { 'aria-label': `${label}: nothing to type`, title: 'To be decided, not known, doesn\'t apply', value: STATES[value.state] ? value.state : '', onChange: (e) => say(e.target.value || 'UNSET') },
    h('option', { value: '' }, value.state === 'VALUE' ? 'Clear' : 'Blank'), Object.entries(STATES).map(([k, words]) => h('option', { key: k, value: k }, words))));
}

function Gauge({ label, value, mixed, put, say }) {
  const [other, setOther] = React.useState(false);
  const text = value.state === 'VALUE' ? cleanGauge(value.value) : '';
  const last = recall('last-gauge');
  const pick = (g) => { remember('last-gauge', g); setOther(false); put(g); };
  if (other) return h(Text, { label, text, autoFocus: true, hint: 'e.g. 21 AWG or 0.5 mm²', save: (t) => (t ? pick(cleanGauge(t)) : say('UNSET')) });
  return h('div', { className: 'gw-with' },
    h('select', { 'aria-label': label, value: text ? `=${text}` : value.state === 'UNSET' ? '' : value.state,
      onChange: (e) => { const v = e.target.value; if (v === 'other') setOther(true); else if (v.startsWith('=')) pick(v.slice(1)); else say(v || 'UNSET'); } },
    h('option', { value: '' }, mixed ? 'Different on each' : 'Choose a size'),
    [...(text && !GAUGES.includes(text) ? [text] : []), ...GAUGES].map((g) => h('option', { key: g, value: `=${g}` }, gaugeText(g))),
    h('option', { value: 'other' }, 'Another size…'),
    Object.entries(STATES).map(([k, words]) => h('option', { key: k, value: k }, words))),
    last && last !== text ? h('button', { type: 'button', className: 'gw-last', title: 'The size you used last', onClick: () => pick(last) }, `Use ${gaugeText(last)}`) : null);
}

function Length({ label, value, hint, put, say, onEnter }) {
  const [unit, setUnit] = React.useState(unitNow);
  const [bad, setBad] = React.useState(false);
  const text = value.state === 'VALUE' ? fromMm(value.value, unit) : '';
  React.useEffect(() => setBad(false), [text]);   // it shows what's saved again
  return h(React.Fragment, null, h('div', { className: 'gw-with' },
    h(Text, { key: unit, label, text, onEnter, hint: hint || `e.g. 350, or 35 cm`, save: (t) => {
      if (!t) { setBad(false); return say('UNSET'); }
      const mm = toMm(t, unit);
      setBad(mm === null);
      return mm === null ? false : put(mm);
    } }),
    h('select', { className: 'gw-unit', 'aria-label': 'Length unit', value: unit, onChange: (e) => { remember('unit', e.target.value); setUnit(e.target.value); } }, Object.keys(UNITS).map((u) => h('option', { key: u, value: u }, u))),
    h(OrSay, { label, value, say })),
  bad ? h('small', { className: 'gw-bad', role: 'alert' }, 'Type a number, like 350 or 35 cm. That was not saved.') : null);
}

function Harness({ store, label, text, mixed, put, say }) {
  const [adding, setAdding] = React.useState(false);
  const make = (name) => {
    const used = store.ds.harnesses.map((x) => Number(/^H-(\d+)$/.exec(x.id)?.[1] ?? 0));
    const id = `H-${String(Math.max(0, ...used) + 1).padStart(3, '0')}`;
    store.create('harnesses', { id, name, status: 'Draft' });
    put(id);
  };
  if (adding) return h(Text, { label: 'New harness name', text: '', fresh: true, autoFocus: true, hint: 'Harness name, e.g. Rear to driver', save: (t) => { setAdding(false); if (t) make(t); } });
  return h('select', { 'aria-label': label, value: mixed ? 'mixed' : text, onChange: (e) => (e.target.value === '+' ? setAdding(true) : e.target.value ? put(e.target.value) : say('UNSET')) },
    mixed ? h('option', { value: 'mixed', disabled: true }, 'Different on each') : null,
    h('option', { value: '' }, 'None (inside a box)'), store.ds.harnesses.map((x) => h('option', { key: x.id, value: x.id }, x.name)), h('option', { value: '+' }, '+ New harness…'));
}

function Pins({ store, record, label, value, text, hint, put, say }) {
  const have = record?.cavities.length ?? 0;
  const want = Number(text) || 0;
  const add = () => {
    store.batch((ds) => {
      const c = ds.connectors.find((x) => x.id === record.id);
      const names = new Set(c.cavities.map((p) => p.cavity));
      for (let n = 1; c.cavities.length < want && n < 1000; n++) if (!names.has(String(n))) c.cavities.push({ cavity: String(n), status: { physical_status: 'EMPTY', usage_status: 'SPARE' } });
    }, `add pins to ${record.id}`);
    store.persist();
  };
  return h(React.Fragment, null,
    h('div', { className: 'gw-with' }, h(Text, { label, text, hint: hint || (record ? `${have} on the board` : 'how many'), save: (t) => (!t ? say('UNSET') : /^\d{1,3}$/.test(t) ? put(Number(t)) : undefined) }), h(OrSay, { label, value, say })),
    record && want > have ? h('button', { type: 'button', className: 'gw-last', onClick: add }, `The board shows ${have}. Add the other ${want - have}`) : null,
    record && want && want < have ? h('small', { className: 'gw-bad' }, `The board shows ${have} pins.`) : null);
}

// ---- The window a click opens ----------------------------------------------------------------------

function Shell({ Board, loaded, store, link, initialNodes, expandAtOpen, arrivedOn, ...rest }) {
  const may = useMay();
  const drawing = React.useMemo(() => readDrawing(loaded.diagram, loaded.entityOf), [loaded.diagram]);
  const target = React.useMemo(() => (link
    ? { link: link.id, nodes: initialNodes, wires: linkWires(store.ds, link, { nodes: initialNodes, conductors: arrivedOn }, drawing.lines) }
    : { node: expandAtOpen }), []);
  const isItem = store.ds.components.some((c) => c.id === target.node);
  const list = target.node ? (isItem ? 'components' : store.ds.connectors.some((c) => c.id === target.node) ? 'connectors' : 'junctions') : 'segments';
  const [shown, setShown] = React.useState({ only: undefined, turn: 0 });
  // The board in its own window, instead of the panel beside the drawing. A double click on the drawing opens it at once.
  const [full, setFull] = React.useState(() => live.wantBoard?.id === (link?.id ?? target.node));
  const back = React.useRef(full ? live.wantBoard : null);   // where the drawing was at that double click
  const [asList, setAsList] = React.useState(isItem && !full);
  const [chosen, setChosen] = React.useState({ list, ids: target.node ? [target.node] : target.wires });

  // The words and choices follow every edit; the board keeps its columns while it's being worked on.
  const now = React.useMemo(() => openView(store.ds, drawing, target, shown.only), [store.ds, shown.only]);
  const columns = React.useMemo(() => (shown.pair ?? now.columns), [shown.turn, asList]);
  const [marked, setMarked] = React.useState(link ? target.wires : undefined);   // the wires picked out on the board
  const openBoard = (list) => { setAsList(list); setShown((s) => ({ ...s, turn: s.turn + 1 })); setFull(true); };
  const leaveBoard = () => {
    const from = back.current;
    back.current = null;
    if (from && !from.panel) rest.onClose(); else setFull(false);
    if (from) putBack(from);
  };
  const pick = (only, pair) => {
    setShown((s) => ({ only, pair, turn: s.turn + 1 }));
    setAsList(false);
    // Beside the drawing, back from one wire to the thing itself, or the run just picked wouldn't be the one lit up.
    if (!full && !link) setChosen({ list, ids: [target.node] });
    if (!full && link) setChosen({ list, ids: (only && now.groups.find((g) => g.key === only)?.wires) || target.wires });
  };

  live.pick = (id) => setChosen({ list: 'segments', ids: [id] });
  live.node = (id) => setChosen({ list: KINDS[now.ix.nodes.get(id)?.kind], ids: [id] });
  React.useEffect(() => () => { live.pick = live.node = null; }, []);
  const me = link?.id ?? target.node;
  const panel = React.useRef(null);
  useWindow(full, panel);
  useKeepsCursor(panel);
  React.useEffect(() => {
    // Opened from the keyboard: the cursor comes along, and goes back to the box when the panel closes.
    if (document.activeElement === shapeOf(loaded, me)) panel.current?.focus({ preventScroll: true });
    return () => setTimeout(() => { if (document.activeElement === document.body && !document.querySelector('.gw-shell')) shapeOf(loaded, me)?.focus({ preventScroll: true }); });
  }, []);
  useEscape(() => { if (!document.querySelector('.gw-table')) (full ? leaveBoard() : rest.onClose()); });

  // One wire picked from a longer list: its own run lights up, end to end.
  const wiresPicked = chosen.list === 'segments' && !link ? chosen.ids : null;
  const lit = React.useMemo(() => (wiresPicked
    ? onDrawing(store.ds, openView(store.ds, drawing, { wires: wiresPicked }), drawing, {})
    : onDrawing(store.ds, now, drawing, target, shown.only)), [store.ds, now, wiresPicked?.join()]);
  React.useEffect(() => lightUp(loaded, store.ds, lit, [me]), [loaded.svg, lit]);
  React.useEffect(() => {
    let stop = () => {};
    live.take = () => {
      if (live.want?.place !== me) return false;
      const { wires } = live.want;
      live.want = null;
      setFull(false);
      setChosen(wires.length ? { list: 'segments', ids: wires } : { list, ids: target.node ? [target.node] : target.wires });
      stop();
      stop = follow(shapeOf(loaded, me), true);
      panel.current?.focus({ preventScroll: true });   // from the search box, which would keep its list open
      return true;
    };
    live.toBoard = (want) => {   // a double click so slow that this panel was already open
      if (want.id !== me) return false;
      stop();
      back.current = want;
      setAsList(false);
      setChosen({ list, ids: target.node ? [target.node] : target.wires });
      setShown((s) => ({ only: undefined, turn: s.turn + 1 }));
      setFull(true);
      return true;
    };
    if (live.wantBoard?.id === me) live.wantBoard = null;   // the drawing is behind it, and stays as it is
    else {
      if (matchMedia(PHONE).matches) document.querySelector('.workbench')?.scrollIntoView();
      if (!live.take()) stop = follow(shapeOf(loaded, me));
    }
    return () => { stop(); live.take = live.toBoard = null; };
  }, []);
  useEmptyClick(loaded, store.ds, () => { if (!full) rest.onClose(); });
  usePickedEnter(panel, !full && chosen.ids.length > 0, () => { if (chosen.list === 'segments') setMarked(chosen.ids); openBoard(false); });

  const what = link ? 'Wire' : NAMES[list][0];
  const title = link ? (now.groups.length === 1 ? now.groups[0].names.join(' → ') : (initialNodes ?? []).filter(Boolean).map(now.name).join(' → ') || 'Line on the drawing') : now.name(target.node);
  const words = (g) => g.path.map((id, i) => (id === target.node ? null : g.names[i])).filter(Boolean).join(' → ') || 'Nothing on the other side';
  const say = sentences(now);
  const alive = (ids) => ids.filter((id) => store.ds[chosen.list].some((r) => r.id === id));
  const sideIds = alive(chosen.ids);
  const oneWire = !full && wiresPicked;
  const runs = now.groups.length > 1 ? h('div', { key: 'runs', className: 'gw-runs', role: 'group', 'aria-label': 'Which run to show' },
    h('button', { type: 'button', 'aria-pressed': !shown.only && !shown.pair && !oneWire, onClick: () => pick() }, 'Everything'),
    now.groups.map((g) => h('button', { key: g.key, type: 'button', 'aria-pressed': shown.only === g.key && !oneWire, onClick: () => pick(g.key) },
      words(g), h('small', null, `${plural(g.wires.length, 'wire')}${g.unfinished ? ', not finished' : ''}`)))) : null;
  const wires = [...new Set([...now.wires, ...(chosen.list === 'segments' ? sideIds : [])])].filter((id) => now.ix.wires.has(id));
  const toThing = target.node && chosen.ids[0] !== target.node ? h('button', { key: 'back', type: 'button', className: 'gw-back', onClick: () => setChosen({ list, ids: [target.node] }) }, `← ${title}`) : null;
  const details = (extra) => (sideIds.length
    ? h(Facts, { store, list: chosen.list, ids: sideIds, choices: chosen.list === 'segments' ? wires : null, onChoose: (ids) => setChosen({ list: 'segments', ids }), ...extra })
    : h('p', { className: 'gw-empty' }, may ? 'Click a pin on each side to join them with a wire. Its gauge, color and length go here.' : 'Click a wire to see where it goes.'));

  if (!full) {
    const onThing = target.node && chosen.ids[0] === target.node;   // not one of its wires
    const runMenu = now.groups.length > 1 ? h('select', { 'aria-label': 'Which run to show', value: shown.only ?? '', onChange: (e) => pick(e.target.value || undefined) },
      h('option', { value: '' }, 'Everything'), now.groups.map((g) => h('option', { key: g.key, value: g.key }, `${words(g)} (${plural(g.wires.length, 'wire')})`))) : null;
    return h('aside', { className: 'gw-shell gw-dock', ref: panel, tabIndex: -1, 'aria-label': `${what}: ${title}` },
      h('header', { className: 'gw-head' },
        h('div', { className: 'gw-title' }, h('span', null, what), h('strong', { title }, title)),
        h('button', { type: 'button', className: 'gw-close', 'aria-label': 'Close', onClick: rest.onClose }, '×')),
      h('div', { className: 'gw-side' },
        onThing ? h(React.Fragment, null,
          h('div', { className: 'gw-pins-head' }, h('h3', null, list === 'junctions' ? 'What it joins' : 'Where each pin goes'), runMenu),
          h(PinList, { store, view: now, id: target.node, isItem, only: shown.only, onWire: (id) => setChosen({ list: 'segments', ids: [id] }) })) : [toThing, target.node ? null : runs],
        (onThing || !target.node) && say.length ? h('div', { className: 'gw-say' }, say.map((s) => h('p', { key: s }, s))) : null,
        onThing || !sideIds.length ? null : details(),
        h('div', { className: 'gw-open' }, h('button', { type: 'button', onClick: () => openBoard(false) }, 'Open pins and wires'), isItem ? h('button', { type: 'button', onClick: () => openBoard(true) }, 'Open the list') : null),
        onThing ? h(React.Fragment, null, h(Folded, { key: target.node, store, list, id: target.node }, details({ named: true, folded: true })), may ? null : h(globalThis.GatorWireTeam.LookOnly)) : null));
  }
  return h('div', { className: 'gw-shell', ref: panel, tabIndex: -1, role: 'dialog', 'aria-modal': true, 'aria-label': `${what}: ${title}` },
    // The card whose details are open is marked. The cards are GatorWire's own, so this is said in a style, not a class.
    chosen.list !== 'segments' && sideIds.length ? h('style', null, `.gw-main [data-node="${CSS.escape(sideIds[0])}"] { border-color: var(--uf-orange) }`) : null,
    h('header', { className: 'gw-head' },
      h('div', { className: 'gw-title' }, h('span', null, what), h('strong', null, title)),
      target.node ? h('div', { className: 'gw-switch', role: 'group', 'aria-label': 'Show as' },
        h('button', { type: 'button', 'aria-pressed': asList, onClick: () => setAsList(true) }, 'List'),
        h('button', { type: 'button', 'aria-pressed': !asList, onClick: () => { setAsList(false); setShown((s) => ({ ...s, turn: s.turn + 1 })); } }, 'Pins and wires')) : null,
      h('button', { type: 'button', className: 'gw-return', onClick: leaveBoard }, 'Back to the drawing')),
    h('div', { className: 'gw-main' },
      asList ? null : runs,
      say.length && !asList ? h('div', { className: 'gw-say' }, say.map((s) => h('p', { key: s }, s))) : null,
      asList
        ? h(Connections, { store, view: now, id: target.node, isItem, say, onShow: pick, onWire: (id) => setChosen({ list: 'segments', ids: [id] }), chosen: chosen.list === 'segments' ? chosen.ids : [] })
        : h(Lanes, { store, first: target.node ?? initialNodes?.find(Boolean), wire: marked?.[0], wordsOf: (id) => globalThis.GatorWireAddon.wireWords(store, id), key: shown.turn },
          h(Board, { ...rest, store, link, initialNodes: columns, arrivedOn: shown.only ? now.wires : marked }))),
    h('aside', { className: 'gw-side', 'aria-label': 'Details' }, details(), toThing));
}

/** Where the page itself scrolls (as in GatorWire's own styles). */
const PHONE = '(max-width: 640px), (max-height: 500px)';

/** Enter opens what's picked on the board: right after clicking it on the drawing, or on a wire's button once it's the one shown. */
function usePickedEnter(panel, picked, open) {
  React.useEffect(() => {
    if (!picked) return undefined;
    const key = (e) => {
      const at = document.activeElement;
      if (e.key !== 'Enter' || e.repeat || e.defaultPrevented || document.querySelector('.gw-table, .share-overlay, dialog[open]')) return;
      if (at !== document.body && at !== panel.current && !(panel.current?.contains(at) && at.matches('.gw-wire[aria-pressed="true"]'))) return;
      e.preventDefault();
      open();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
}

/** A click on the drawing where there's nothing (or only a zone). Dragging it around isn't a click. */
function useEmptyClick(loaded, ds, close) {
  const now = React.useRef();
  now.current = { loaded, ds, close };
  React.useEffect(() => {
    let from = null;
    const down = (e) => { from = [e.clientX, e.clientY]; };
    const click = (e) => {
      if (!e.target.closest?.('.diagram-scroll') || (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) >= 4)) return;
      const cell = e.target.closest('g[data-cell-id]')?.getAttribute('data-cell-id');
      const { loaded: l, ds: d, close: shut } = now.current;
      const id = l.entityOf.get(cell);
      if ((id && !d.enclosures.some((z) => z.id === id)) || l.diagram.byCellId.get(cell)?.kind === 'edge') return;
      shut();
    };
    addEventListener('pointerdown', down, true);
    addEventListener('click', click);
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('click', click); };
  }, []);
}

function WireButton({ store, wire, on, onWire }) {
  const parts = store.model.partById;
  const facts = shortFacts('segments', wire, { parts, unit: unitNow() });
  return h('button', { type: 'button', className: 'gw-wire', 'aria-pressed': !!on, title: wireEnds(store.ds, wire), onClick: () => onWire(wire.id) },
    h('i', { style: { background: colourOf(wire, parts) ?? 'transparent' } }), wire.id, facts ? h('small', null, facts) : null);
}

/** Where one way out of a thing ends up. */
const farEnd = (view, arm) => (!arm || arm.end.kind === 'open' ? 'not connected yet' : `${view.name(arm.end.node)}: ${arm.end.contact}${arm.end.kind === 'stops' ? ', not connected further' : ''}`);

/** "Where does pin 1 go?": one line for each pin, from one end to the other, with the wire on each side of it. */
function PinList({ store, view, id, isItem, only, onWire }) {
  const node = view.ix.nodes.get(id);
  const splice = node.kind === 'junction';
  const rows = [];
  const seen = new Set();
  for (const g of view.groups) {
    if (only && g.key !== only) continue;
    for (const run of g.runs) {
      // The way it's drawn, left to right.
      const arms = run.arms.length > 1 && run.arms[0].nodes.at(-1) !== g.path[0] ? [run.arms[1], run.arms[0]] : run.arms;
      if (!splice) { rows.push({ pin: run.contact, arms }); continue; }
      for (const arm of arms) {   // everything on a splice is joined, so each port has one way to go
        const key = `${arm.from} ${arm.wires.join()} ${arm.nodes.join()}`;
        if (!seen.has(key)) { seen.add(key); rows.push({ pin: arm.from, arms: [arm] }); }
      }
    }
  }
  if (!rows.length) return null;
  const order = new Map(node.contacts.map((c, i) => [c, i]));
  rows.sort((a, b) => order.get(a.pin) - order.get(b.pin));
  const used = new Set(rows.map((r) => r.pin));
  const spare = only || splice ? [] : node.contacts.filter((c) => !used.has(c));
  const link = (arm) => arm.wires[0] && h('button', { key: arm.wires[0], type: 'button', className: 'gw-wire', title: 'Show this wire', onClick: () => onWire(arm.wires[0]) },
    colourOf(view.ix.wires.get(arm.wires[0]), store.model.partById) ? h('i', { style: { background: colourOf(view.ix.wires.get(arm.wires[0]), store.model.partById) } }) : null, arm.wires[0]);
  return h('div', { className: 'gw-pins' },
    h('dl', null, rows.map((row, i) => h('div', { key: i },
      h('dt', { title: row.pin }, i && rows[i - 1].pin === row.pin ? '' : row.pin),
      h('dd', null,
        h('span', null, isItem || splice ? farEnd(view, row.arms[0]) : [farEnd(view, row.arms[0]), farEnd(view, row.arms[1])].join(' → ')),
        h('small', null, row.arms.map((arm, n) => h(React.Fragment, { key: n }, n ? ', ' : null, link(arm), arm.wires[0] ? ` to ${arm.nodes[0] ? view.name(arm.nodes[0]) : 'nothing yet'}` : `plugs into ${view.name(arm.nodes[0])}`))))))),
    spare.length ? h('p', { className: 'gw-spare' }, `Nothing on ${spare.length === 1 ? 'pin' : 'pins'} ${spare.join(', ')}.`) : null);
}

/** Everything connected to one thing, as a list: which pin, where it goes, through what, on which wires. */
function Connections({ store, view, id, isItem, say, onShow, onWire, chosen }) {
  const may = useMay();
  const node = view.ix.nodes.get(id);
  const used = new Set(view.groups.flatMap((g) => g.contacts));
  const spare = node.kind === 'junction' ? [] : node.contacts.filter((c) => !used.has(c));
  const far = (arm) => farEnd(view, arm);
  const wire = (w) => h(WireButton, { key: w, store, wire: view.ix.wires.get(w), on: chosen.includes(w), onWire });
  return h('div', { className: 'gw-list' },
    say.map((s) => h('p', { key: s, className: 'gw-say-line' }, s)),
    view.groups.map((g) => {
      const between = g.path.filter((x) => x !== id);
      const ends = isItem ? between.slice(-1) : [between[0], between.at(-1)];
      const ordered = isItem && g.path[0] !== id ? [between[0]] : ends;
      const via = between.filter((x) => !ordered.includes(x)).map(view.name);
      return h('section', { key: g.key },
        h('header', null,
          h('strong', null, [...new Set(ordered.filter(Boolean))].map(view.name).join(' → ') || 'Not connected yet'),
          via.length ? h('span', null, `through ${via.join(', ')}`) : null,
          g.unfinished ? h('em', null, 'not finished') : null,
          h('button', { type: 'button', onClick: () => onShow(g.key) }, 'Show pins')),
        h('table', null, h('tbody', null, g.runs.map((r) => (r.arms.length > 1 && r.arms[0].nodes.at(-1) !== g.path[0] ? { ...r, arms: [r.arms[1], r.arms[0]] } : r)).map((run, i) => h('tr', { key: i },
          isItem ? h('td', null, h('b', null, run.contact)) : h('td', null, far(run.arms[0])),
          isItem ? null : h('td', null, h('b', null, `${node.kind === 'junction' ? 'splice' : `pin ${run.contact}`}`)),
          h('td', null, isItem ? far(run.arms[0]) : run.arms[1] ? far(run.arms[1]) : 'not connected yet'),
          h('td', null, run.arms.flatMap((a) => a.wires).map(wire)))))));
    }),
    isItem ? view.drawn.map((other) => h('section', { key: other }, h('header', null, h('strong', null, view.name(other)), h('em', null, 'drawn, no wire recorded'),
      may ? h('button', { type: 'button', onClick: () => onShow(undefined, [[id], [other]]) }, 'Join the pins') : null))) : null,
    spare.length ? h('p', { className: 'gw-spare' }, `Nothing on ${spare.length === 1 ? 'pin' : 'pins'} ${spare.join(', ')}.`) : null);
}

/** Under each name on the board: which part it is, or a way to say so. */
function CardFacts({ store, node }) {
  const list = KINDS[node.kind];
  const record = store.ds[list].find((r) => r.id === node.id);
  if (!record) return null;
  const facts = shortFacts(list, record, { parts: store.model.partById });
  return h('button', { type: 'button', className: cx('gw-card-facts', !facts && 'empty'), onClick: () => live.node?.(node.id), title: 'Show the details' }, facts || '+ Add details');
}

function Picked({ id }) {
  React.useEffect(() => { live.pick?.(id); }, [id]);
  return null;
}

// ---- "Parts & wires", and pointing at the drawing ------------------------------------------------------

function TableButton({ store }) {
  const missing = React.useMemo(() => Object.keys(FACTS).reduce((n, list) => n + store.ds[list].filter((r) => missingOf(list, r, store.model.partById).length).length, 0), [store.ds]);
  return h('button', { type: 'button', className: 'gw-table-button', onClick: () => live.table?.(), title: missing ? `${plural(missing, 'thing')} still ${missing === 1 ? 'has' : 'have'} something to fill in` : 'Everything is filled in' },
    h('b', null, '☰'), h('span', null, 'Parts & wires'), missing ? h('i', { className: 'gw-count' }, missing) : null);
}

function Extras({ store, loaded }) {
  const [open, setOpen] = React.useState(null);
  live.table = (list, ids) => setOpen({ list, ids });
  React.useEffect(() => { let undo; const wait = setTimeout(() => { undo = reachable(loaded, store.ds); }); return () => { clearTimeout(wait); undo?.(); }; }, [loaded, store.ds]);
  return h(React.Fragment, null, h(PointAt, { store, loaded }), open ? h(Table, { store, start: open, onClose: () => setOpen(null) }) : null);
}

const COLUMNS = {
  segments: [['From', (r, c) => endWords(c.ds, r.end_a)], ['To', (r, c) => endWords(c.ds, r.end_b)], ['Gauge', 'gauge'], ['Color', 'color'], ['Length', 'length_mm']],
  connectors: [['Type', 'family'], ['Part number', 'mpn'], ['Pins', (r) => r.cavities.length]],
  components: [['Part name', 'part_name'], ['Part number', 'mpn'], ['Maker', 'manufacturer']],
  junctions: [['Splice part', 'part_name'], ['Part number', 'mpn'], ['Joins', (r) => r.ports.length]],
};

function Table({ store, start, onClose }) {
  const may = useMay();
  const parts = store.model.partById;
  const [list, setList] = React.useState(start.list ?? 'segments');
  const [onlyMissing, setOnlyMissing] = React.useState(true);
  const [find, setFind] = React.useState('');
  const [ids, setIds] = React.useState(start.ids ?? []);
  const searchBox = React.useRef(null);
  const shell = React.useRef(null);
  useEscape(onClose);
  useWindow(true, shell);
  useKeepsCursor(shell);
  const context = { ds: store.ds, parts, unit: unitNow() };
  const show = (r, get) => (typeof get === 'string' ? factText(r, FACTS[list].find((f) => f.key === get), context) : String(get(r, context)));
  const all = store.ds[list];
  const missing = new Map(all.map((r) => [r.id, missingOf(list, r, parts)]));
  const left = all.filter((r) => missing.get(r.id).length);
  const text = find.trim().toLowerCase();
  const rows = all.map((r) => ({ r, cells: COLUMNS[list].map(([, get]) => show(r, get)) }))
    // What you're working on stays in sight once it's filled in.
    .filter(({ r }) => ids.includes(r.id) || !onlyMissing || missing.get(r.id).length)
    .filter(({ r, cells }) => !text || [r.id, r.name, r.notes, ...cells].join(' ').toLowerCase().includes(text));
  const shownIds = rows.map(({ r }) => r.id);
  // On a phone the columns become two lines: what it is, then what's filled in and what's missing, with a wire's number at the side.
  const twoLines = (r) => {
    const has = shortFacts(list, r, context);
    const lacks = missing.get(r.id);
    const wire = list === 'segments';
    return h('button', { type: 'button' }, h('strong', null, wire ? wireEnds(store.ds, r) : r.name ?? r.id), wire ? h('i', null, r.id) : null,
      h('small', null, has, has && lacks.length ? ' · ' : '', lacks.length ? h('span', { className: 'gw-lacks' }, has || lacks.length < FACTS[list].filter((f) => f.needed).length ? `${lacks.join(', ')} missing` : 'Nothing filled in yet') : has ? '' : 'Nothing missing'));
  };
  const every = shownIds.length > 0 && shownIds.every((id) => ids.includes(id));
  const toggle = (id) => setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const chosen = ids.filter((id) => all.some((r) => r.id === id));
  const panel = React.useRef(null);
  const after = chosen.length === 1 ? shownIds[shownIds.indexOf(chosen[0]) + 1] : undefined;
  const what = NAMES[list][0].toLowerCase();
  // Opening one thing puts the cursor in its first empty box. (On a phone only "Next" does: the keyboard would cover the list.)
  const [typing, setTyping] = React.useState(0);
  const goTo = (id) => { setIds([id]); setTyping((n) => n + 1); };
  React.useEffect(() => {
    if (!typing || chosen.length !== 1) return;
    const lacks = missing.get(chosen[0]);
    const first = FACTS[list].find((f) => lacks.includes(f.label.toLowerCase())) ?? FACTS[list][0];
    control(panel.current?.querySelector(`[data-fact="${first.key}"]`))?.focus();
    document.querySelector('.gw-rows tr.on')?.scrollIntoView({ block: 'nearest' });
  }, [typing]);
  const next = !may || chosen.length !== 1 ? null : { label: after ? `Next ${what} ↓` : 'Done', go: () => (after ? goTo(after) : (setIds([]), searchBox.current?.focus())) };
  return h('div', { className: 'ce-overlay', onMouseDown: (e) => { if (e.target === e.currentTarget) onClose(); } },
    h('div', { className: 'gw-shell gw-table', ref: shell, tabIndex: -1, role: 'dialog', 'aria-modal': true, 'aria-label': 'Parts and wires' },
      h('header', { className: 'gw-head' },
        h('div', { className: 'gw-title' }, h('strong', null, 'Parts & wires'), h('small', null, left.length ? `${left.length} of ${plural(all.length, NAMES[list][0].toLowerCase())} still missing something` : 'Nothing missing here')),
        h('button', { type: 'button', className: 'gw-close', 'aria-label': 'Close', onClick: onClose }, '×')),
      h('div', { className: 'gw-main' },
        h('div', { className: 'gw-tools' },
          h('div', { className: 'gw-switch', role: 'group', 'aria-label': 'Kind' }, ['segments', 'connectors', 'components', 'junctions'].map((k) => h('button', { key: k, type: 'button', 'aria-pressed': list === k, onClick: () => { setList(k); setIds([]); } }, NAMES[k][1]))),
          h('input', { type: 'search', ref: searchBox, value: find, onChange: (e) => setFind(e.target.value), placeholder: 'Search', 'aria-label': 'Search' }),
          h('label', null, h('input', { type: 'checkbox', checked: onlyMissing, onChange: (e) => setOnlyMissing(e.target.checked) }), 'Only what’s missing something'),
          may && rows.length ? h('label', { className: 'gw-every' }, h('input', { type: 'checkbox', checked: every, onChange: () => setIds(every ? [] : shownIds) }), 'All') : null),
        h('div', { className: 'gw-rows' }, rows.length ? h('table', null,
          h('thead', null, h('tr', null,
            may && h('th', null, h('input', { type: 'checkbox', checked: every, 'aria-label': 'Choose all shown', onChange: () => setIds(every ? [] : shownIds) })),
            h('th', null, NAMES[list][0]), COLUMNS[list].map(([name]) => h('th', { key: name }, name)), h('th', null, 'Missing'))),
          h('tbody', null, rows.map(({ r, cells }) => h('tr', { key: r.id, className: ids.includes(r.id) ? 'on' : '', onClick: () => (!matchMedia('(hover: none), (max-width: 640px)').matches ? goTo(r.id) : setIds(ids.length === 1 && ids[0] === r.id ? [] : [r.id])) },
            may && h('td', { onClick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', checked: ids.includes(r.id), 'aria-label': `Choose ${r.name ?? r.id}`, onChange: () => toggle(r.id) })),
            h('td', null, h('button', { type: 'button', className: 'gw-name' }, r.name ?? r.id)),
            cells.map((c, i) => h('td', { key: i, className: c ? '' : 'gw-none' }, list === 'segments' && COLUMNS[list][i][1] === 'color' && colourOf(r, parts) ? h('i', { className: 'gw-dot', style: { background: colourOf(r, parts) } }) : null, c || '–')),
            h('td', { className: 'gw-lacks' }, missing.get(r.id).join(', ')),
            h('td', { className: 'gw-two' }, twoLines(r)))))) : h('p', { className: 'gw-empty' }, text ? 'Nothing matches that search.' : all.length ? 'Nothing is missing here. Untick the box above to see them all.' : `There are no ${NAMES[list][1].toLowerCase()} yet.`))),
      h('aside', { className: 'gw-side', 'aria-label': 'Details', ref: panel }, chosen.length ? h(Facts, { store, list, ids: chosen, next })
        : h('p', { className: 'gw-empty' }, may ? 'Click a row to fill it in. Tick several to set the same thing on all of them.' : 'Click a row to see its details.'))));
}

/** Point at something on the drawing: what it is, which part, what it joins and what's missing. Nothing to click. */
function PointAt({ store, loaded }) {
  const [tip, setTip] = React.useState(null);
  const drawing = React.useMemo(() => readDrawing(loaded.diagram, loaded.entityOf), [loaded.diagram]);
  React.useEffect(() => {
    let timer, over = null;
    const hide = () => { clearTimeout(timer); over = null; setTip(null); };
    const move = (e) => {
      const cell = e.pointerType === 'mouse' && !e.buttons ? e.target.closest?.('.diagram-paper g[data-cell-id]') : null;
      const id = cell && loaded.entityOf.get(cell.getAttribute('data-cell-id'));
      if (!id) { if (over) hide(); return; }
      if (id === over) return;
      hide();
      over = id;
      timer = setTimeout(() => setTip({ id, x: e.clientX, y: e.clientY }), 350);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerdown', hide);
    addEventListener('wheel', hide, { passive: true });
    return () => { hide(); removeEventListener('pointermove', move); removeEventListener('pointerdown', hide); removeEventListener('wheel', hide); };
  }, [loaded.diagram]);
  if (!tip) return null;
  const { ds } = store;
  const parts = store.model.partById;
  const line = drawing.lines.find((l) => l.id === tip.id);
  const link = ds.links.find((l) => l.id === tip.id);
  const list = Object.values(KINDS).find((k) => k !== 'segments' && ds[k].some((r) => r.id === tip.id));
  if (!list && !link) return null;
  const view = openView(ds, drawing, link ? { link: link.id, nodes: line ? [line.a, line.b] : [], wires: linkWires(ds, link, line ? { nodes: [line.a, line.b] } : null, drawing.lines) } : { node: tip.id });
  const record = list ? ds[list].find((r) => r.id === tip.id) : null;
  const lines = view.groups.slice(0, 4).map((g) => `${g.names.join(' → ')} (${plural(g.wires.length, 'wire')})`);
  if (view.groups.length > 4) lines.push(`and ${view.groups.length - 4} more`);
  const lacks = record ? missingOf(list, record, parts) : [];
  const style = { left: Math.min(tip.x + 14, innerWidth - 330), ...(tip.y > innerHeight - 200 ? { bottom: innerHeight - tip.y + 14 } : { top: tip.y + 16 }) };
  return h('div', { className: 'gw-tip', role: 'tooltip', style },
    h('strong', null, record ? record.name : line ? `${view.name(line.a)} → ${view.name(line.b)}` : 'Wire'),
    record && shortFacts(list, record, { parts }) ? h('p', null, shortFacts(list, record, { parts })) : null,
    lines.map((l) => h('p', { key: l }, l)),
    !lines.length ? h('p', null, sentences(view)[0]) : null,
    lacks.length ? h('small', null, `Missing: ${lacks.join(', ')}`) : null);
}

// ---- For the build ------------------------------------------------------------------------------------

globalThis.GatorWireAddon = {
  use, Shell, Extras, Toolbar, InMore, Empty, How, TableButton, CardFacts, Picked,
  lineClick, boxClick, legendHtml, strokeOf, combineFacts, keepFacts, wireListCsv, pinoutsCsv, partsCsv, exportWith,
  way: wayOf,
  /** Two people changed the legend in different ways: said in words, not as it's stored. */
  clashWords: ({ key, mine, theirs }) => (key === 'project' ? legendClash(mine?.legend, theirs?.legend) : ''),
  many: (noun) => noun.replace(/y$/, 'ie') + 's',
  /** What follows a wire's number on the board while you point at it: its gauge, once it has one. */
  wireWords: (store, id) => {
    const wire = store.ds.segments.find((s) => s.id === id);
    const v = wire ? read(wire, FACTS.segments[0], store.model.partById) : { state: 'UNSET' };
    return v.state === 'VALUE' ? gaugeText(v.value) : '';
  },
};
