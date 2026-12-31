/** GatorWire add-on: the toolbar. One File button for everything about files, and a box that finds things on the drawing. */
import { React, h, live, useAway } from './ui.js';
import { contactOf, nodeOf, readDrawing } from './runs.js';
import { shortFacts } from './facts.js';
import { clickShape, follow, placeOfWire, shapeOf } from './drawing.js';

/**
 * GatorWire's own buttons, regrouped. They're picked out by their words, so if a new build names one differently the
 * toolbar just stays the way GatorWire made it.
 */
export function Toolbar({ children, store, loaded }) {
  const may = globalThis.GatorWireTeam?.useMay() ?? true;
  Object.assign(live, { loaded, store });
  const all = React.Children.toArray(children);
  const button = (words) => all.find((c) => c.props?.children?.[1]?.props?.children === words);
  const [upload, edit, save, openFile, clear] = ['Upload drawing', 'Edit drawing', 'Save file', 'Open file', 'Clear all'].map(button);
  const exports = all.find((c) => c.props?.onFinalised);
  const table = all.find((c) => c.props?.store && c !== exports);
  if (![upload, edit, save, openFile, clear, exports, table].every(Boolean)) return h('div', { className: 'topbar-actions' }, all);
  // On a phone these are in "•••" instead (InMore), so the drawing gets the room.
  live.files = { upload: upload.props.onClick, edit: edit.props.onClick, open: openFile.props.onClick };
  const files = h(React.Fragment, null,
    h('button', { type: 'button', onClick: save.props.onClick }, 'Save file', h('small', null, 'to this computer')),
    h('button', { type: 'button', onClick: openFile.props.onClick }, 'Open file…'),
    may && h('hr'),
    may && h('button', { type: 'button', onClick: upload.props.onClick }, 'Upload a drawing…', h('small', null, '.drawio')),
    h('hr'),
    exports,
    may && h('hr'),
    may && h('button', { type: 'button', className: 'danger', onClick: clear.props.onClick }, 'Clear all…'));
  live.more = h(React.Fragment, null, may && h('button', { type: 'button', onClick: edit.props.onClick }, 'Edit drawing'), files);
  return h('div', { className: 'topbar-actions gw-toolbar' }, h(FileMenu, null, files), may && edit, table, h(Find, { store, loaded }));
}

/** In place of the drawing while there isn't one: what GatorWire needs, and the ways to begin. */
export function Empty() {
  const may = globalThis.GatorWireTeam?.useMay() ?? true;
  const svg = live.loaded?.svg ?? '';
  if (svg.includes('<svg') && !svg.includes('No drawing yet')) return null;
  if (!may) return h('div', { className: 'gw-empty-page' }, h('h2', null, 'Nothing drawn yet for this car'));
  return h('div', { className: 'gw-empty-page' },
    h('h2', null, 'No drawing yet'),
    h('p', null, 'GatorWire starts from a draw.io picture of the car\'s boxes and lines. It finds the parts for you.'),
    h('div', null, h('button', { type: 'button', className: 'primary', onClick: () => live.files.upload() }, 'Upload a drawing'), h('button', { type: 'button', onClick: () => live.files.edit() }, 'Draw one here')),
    h('p', null, 'Have a file from someone? ', h('button', { type: 'button', className: 'link', onClick: () => live.files.open() }, 'Open it')));
}

/** At the top of GatorWire's own "•••" menu. It also closes that menu on Escape, or on a click anywhere else. */
export function InMore({ close }) {
  const ref = React.useRef(null);
  const menu = { get current() { return ref.current?.closest('.project-menu'); } };
  useAway(true, menu, close);
  return h('div', { className: 'gw-more', ref, onClick: (e) => { const b = e.target.closest('button'); if (b && !b.hasAttribute('aria-expanded')) close(); } }, live.more, h('hr'));
}

function FileMenu({ children }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef(null);
  useAway(open, ref, () => setOpen(false));
  return h('div', { className: 'project-menu gw-file', ref },
    h('button', { type: 'button', 'aria-expanded': open, onClick: () => setOpen(!open) }, h('b', null, '📂'), h('span', null, 'File'), h('i', { 'aria-hidden': true }, '▾')),
    // "Export" opens its list in place, so it doesn't close the menu; everything else does.
    open ? h('div', { className: 'menu-popover wide', onClick: (e) => { const b = e.target.closest('button'); if (b && !b.hasAttribute('aria-expanded')) setOpen(false); } }, children) : null);
}

/** Everything that can be found: [{ key, kind, name, note, text, node, wires }] */
export function findable(ds, parts) {
  const nameOf = new Map([...ds.components, ...ds.connectors, ...ds.junctions].map((n) => [n.id, n.name]));
  const end = (e) => (nodeOf(e) ? `${nameOf.get(nodeOf(e)) ?? nodeOf(e)}: ${contactOf(e)}` : 'not connected');
  const out = [];
  const pins = [];
  for (const [list, kind, contacts] of [['components', 'Item', (r) => r.pins.map((p) => p.pin)], ['connectors', 'Connector', (r) => r.cavities.map((p) => p.cavity)], ['junctions', 'Splice', () => []]]) {
    for (const r of ds[list]) {
      out.push({ key: r.id, kind, name: r.name, note: shortFacts(list, r, { parts }), node: r.id, list, wires: [] });
      for (const c of contacts(r)) {
        const wires = ds.segments.filter((s) => [s.end_a, s.end_b].some((e) => nodeOf(e) === r.id && contactOf(e) === c)).map((s) => s.id);
        pins.push({ key: `${r.id} ${c}`, kind: 'Pin', name: c, note: `on ${r.name}`, node: r.id, list, wires });
      }
    }
  }
  const wires = ds.segments.map((s) => ({ key: s.id, kind: 'Wire', name: s.wire_label ? `${s.id} (${s.wire_label})` : s.id, note: `${end(s.end_a)} → ${end(s.end_b)}`, extra: shortFacts('segments', s, { parts }), ends: [nodeOf(s.end_a), nodeOf(s.end_b)], list: 'segments', wires: [s.id] }));
  return [...out, ...pins, ...wires];
}

/** One or two letters only count at the start of a word: "can h" shouldn't find "CAN L on Dash". */
const holds = (text, word) => (word.length > 2 ? text.includes(word) : text.split(/[^\p{L}\p{N}+]+/u).some((t) => t.startsWith(word)) || text.split(/\s+/).includes(word));

/** The best matches for what was typed: every word has to be there somewhere; a name that starts with it comes first. */
export function search(all, typed, most = 12) {
  const text = typed.trim().toLowerCase();
  if (!text) return [];
  const words = text.split(/\s+/);
  return all.map((f) => {
    const name = f.name.toLowerCase();
    if (!words.every((w) => holds(`${name} ${f.note ?? ''} ${f.extra ?? ''} ${f.kind}`.toLowerCase(), w))) return null;
    return { f, rank: name === text ? 0 : name.startsWith(text) ? 1 : name.includes(text) ? 2 : 3 };
  }).filter(Boolean).sort((a, b) => a.rank - b.rank).slice(0, most).map((x) => x.f);
}

function Find({ store, loaded }) {
  const [typed, setTyped] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [at, setAt] = React.useState(0);
  const ref = React.useRef(null);
  const id = React.useId();
  useAway(open, ref, () => setOpen(false));
  const all = React.useMemo(() => (open ? findable(store.ds, store.model.partById) : []), [open, store.ds]);
  const found = search(all, typed);
  const go = (f) => {
    setOpen(false);
    const drawing = readDrawing(loaded.diagram, loaded.entityOf);
    const place = f.kind === 'Wire' ? placeOfWire(loaded, store.ds, drawing, f.wires[0], f.ends) : f.node;
    const shape = place && shapeOf(loaded, place);
    if (!shape) { live.table?.(f.list, [f.kind === 'Wire' ? f.wires[0] : f.node]); return; }
    live.want = { place, wires: f.wires };
    clickShape(shape);
    setTimeout(() => live.take?.(), 30);   // it may be open already, and then nothing opens anew
  };
  // #show=W-012: one wire, plug or box, from the site's own search (Ctrl/⌘ + K). Once the drawing is there, as if it were found here.
  const latest = React.useRef(null);
  latest.current = (wanted) => {
    const f = findable(store.ds, store.model.partById).find((x) => x.key === wanted);
    if (f) return go(f);
    const box = store.ds.enclosures.some((z) => z.id === wanted) && shapeOf(loaded, wanted);
    if (!box) { setTyped(wanted); return setOpen(true); }   // it's gone since: the box says so
    follow(box);
    box.classList.add('gw-here');
    return setTimeout(() => box.classList.remove('gw-here'), 4000);
  };
  React.useEffect(() => {
    let timer;
    const look = (tries = 0) => {
      let wanted = location.hash.startsWith('#show=') && location.hash.slice(6);
      try { wanted = wanted && decodeURIComponent(wanted); } catch { /* a broken link: what it says goes in the box as it is */ }
      if (!wanted) return;
      if (!document.querySelector('.diagram-paper svg g[data-cell-id]') && tries < 40) { timer = setTimeout(look, 100, tries + 1); return; }
      history.replaceState(null, '', location.pathname);
      latest.current(wanted);
    };
    const again = () => look();
    look();
    addEventListener('hashchange', again);
    return () => { clearTimeout(timer); removeEventListener('hashchange', again); };
  }, []);
  const key = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => (found.length ? (n + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length : 0)); }
    if (e.key === 'Enter' && found[at]) { e.preventDefault(); go(found[at]); }   // the panel it opens doesn't get this Enter too
  };
  const shown = open && typed.trim();
  return h('div', { className: 'gw-find', ref },
    h('input', { type: 'search', role: 'combobox', value: typed, placeholder: 'Find a part, pin or wire', 'aria-label': 'Find a part, pin or wire', 'aria-expanded': !!shown, 'aria-controls': id, autoComplete: 'off', spellCheck: false,
      'aria-activedescendant': shown && found[at] ? `${id}-${at}` : undefined,
      onFocus: () => setOpen(true), onChange: (e) => { setTyped(e.target.value); setOpen(true); setAt(0); }, onKeyDown: key }),
    shown ? h('div', { className: 'menu-popover', role: 'listbox', id, 'aria-label': 'Found' }, found.length ? found.map((f, i) => h('button', { key: f.key, id: `${id}-${i}`, type: 'button', role: 'option', 'aria-selected': i === at, tabIndex: -1, onPointerMove: () => setAt(i), onClick: () => go(f) },
      h('span', null, h('strong', null, f.name), f.note ? h('small', null, f.note) : null), h('em', null, f.kind))) : h('p', null, 'Nothing by that name.')) : null);
}
