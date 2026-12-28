/** GatorWire add-on: "How this works" beside the zoom buttons, with the drawing's legend (legend.js) and the way to change it. */
import { React, Text, cx, h, live, useAway } from './ui.js';
import { MAX_WORDS, autoLegend, changeRow, cleanLegend, legendRows, lookWords, moveRow, removeRow, shownRows, swatch } from './legend.js';

const Swatch = ({ look }) => h('svg', { className: 'gw-swatch', viewBox: '0 0 44 28', 'aria-hidden': true },
  swatch(look).map(([tag, { 'stroke-width': strokeWidth, 'stroke-dasharray': strokeDasharray, ...rest }], i) => h(tag, { key: i, ...rest, strokeWidth, strokeDasharray })));

export function How() {
  const may = globalThis.GatorWireTeam?.useMay() ?? true;
  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const ref = React.useRef(null);
  const button = React.useRef(null);
  const edited = React.useRef(false);   // the editor was just closed: the cursor goes back to its button
  const leaveEditor = () => { edited.current = true; setEditing(false); };
  const close = (byKey) => {
    if (editing && byKey) return leaveEditor();
    setOpen(false);
    setEditing(false);
    if (byKey) button.current?.focus();
    return undefined;
  };
  const latest = React.useRef();
  latest.current = close;
  useAway(open, ref, (byKey) => latest.current(byKey));
  const box = React.useRef(null);
  // As tall as there's room for between the top of the page and the button; the rest scrolls.
  React.useLayoutEffect(() => {
    if (!open) return undefined;
    const fit = () => {
      const top = document.querySelector('.diagram-scroll')?.getBoundingClientRect().top ?? 0;
      box.current.style.maxHeight = `${Math.max(120, Math.min(620, box.current.getBoundingClientRect().bottom - Math.max(0, top) - 8))}px`;
    };
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  });
  const { loaded, store } = live;
  const ds = store?.ds;
  const auto = React.useMemo(() => (open && ds && loaded?.diagram ? autoLegend({ dataset: ds, diagram: loaded.diagram, svg: loaded.svg, entityOf: loaded.entityOf }) : []), [open, ds, loaded?.diagram, loaded?.svg]);
  const rows = legendRows(ds?.project?.legend, auto);
  return h('div', { className: 'gw-how', ref },
    h('button', { type: 'button', ref: button, 'aria-expanded': open, onClick: () => (open ? close() : setOpen(true)) }, h('i', { 'aria-hidden': true }, 'i'), h('span', null, 'How this works')),
    open ? h('section', { ref: box, className: editing && may ? 'gw-editing' : undefined, 'aria-label': 'How this works', tabIndex: -1 },
      editing && may ? h(Editor, { store, rows, done: leaveEditor }) : h(Card, { rows, may, edited, edit: () => setEditing(true) })) : null);
}

function Card({ rows, may, edited, edit }) {
  const again = React.useRef(null);
  React.useEffect(() => { if (edited.current) again.current?.focus(); edited.current = false; }, []);
  const shown = shownRows(rows);
  const nameless = may ? rows.filter((r) => !r.hidden && !r.words) : [];
  return h(React.Fragment, null,
    h('h2', null, 'How this works'),
    h('ul', null,
      shown.map((r) => h('li', { key: r.id }, h(Swatch, r), h('span', null, h('span', { className: 'gw-sr' }, `${lookWords(r.look)}: `), r.words))),
      nameless.map((r) => h('li', { key: r.id, className: 'gw-nameless' }, h(Swatch, r), h('span', null, `${lookWords(r.look)}: no name yet. Only people who can edit see this.`)))),
    h('p', null, 'One line can be several wires. Click anything to see where its wires go, end to end. Double click a wire or a box to open its pins and wires. Or type a name, or the number on a wire, in the box at the top.'),
    may && rows.length ? h('button', { type: 'button', className: 'gw-plain', ref: again, onClick: edit }, 'Edit legend') : null);
}

/** Every change is saved as it's made, like everywhere else in GatorWire. */
function Editor({ store, rows, done }) {
  const root = React.useRef(null);
  const [said, setSaid] = React.useState('');
  const [changed, setChanged] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const wanted = React.useRef(null);   // the button just used moved along with its row, or went away: the cursor follows
  React.useLayoutEffect(() => {
    if (!wanted.current || document.activeElement !== document.body) return;
    root.current?.querySelector(wanted.current)?.focus();
    wanted.current = null;
  });
  React.useEffect(() => { root.current?.focus(); root.current?.closest('section')?.scrollTo(0, 0); }, []);

  const saved = store.ds.project?.legend;
  const save = (change, words) => {
    store.batch((ds) => {
      const next = change(cleanLegend(ds.project.legend));
      if (next) ds.project.legend = next; else delete ds.project.legend;
    }, 'change the legend');
    store.persist();
    setSaid(words);
    setChanged(true);
  };
  const button = (label, name, onClick, more) => h('button', { type: 'button', 'aria-label': name, title: name, onClick, ...more }, label);
  const row = (r, i) => {
    const name = r.words || lookWords(r.look);
    const move = (step, where) => {
      const to = i + step;
      if (to < 0 || to >= rows.length) return;
      wanted.current = `[data-row="${r.id}"] [data-do="${where}"]`;
      save((l) => moveRow(l, rows, r.id, step), `Moved ${where}. Now ${to + 1} of ${rows.length}.`);
    };
    return h('li', { key: r.id, 'data-row': r.id, className: cx(r.hidden && 'gw-hidden') },
      h(Swatch, r),
      h(Text, { label: `Words for: ${lookWords(r.look)}`, text: r.words ?? '', hint: r.auto ?? 'No name yet', max: MAX_WORDS,
        // Emptied, or typed back to what the drawing says: the drawing's words again.
        save: (t) => (r.own && !t ? false : save((l) => changeRow(l, r.id, { words: t === r.auto ? '' : t }), 'Saved.')) }),
      h('div', { className: 'gw-row-does' },
        button('↑', `Move up: ${name}`, () => move(-1, 'up'), { 'data-do': 'up', 'aria-disabled': i === 0 }),
        button('↓', `Move down: ${name}`, () => move(1, 'down'), { 'data-do': 'down', 'aria-disabled': i === rows.length - 1 }),
        r.own ? button('Remove', `Remove: ${name}`, () => { wanted.current = '[data-do="add"]'; save((l) => removeRow(l, r.id), 'Removed.'); })
          : button(r.hidden ? 'Show' : 'Hide', `${r.hidden ? 'Show' : 'Hide'}: ${name}`, () => save((l) => changeRow(l, r.id, { hidden: !r.hidden }), r.hidden ? 'Shown.' : 'Hidden.'), { 'aria-pressed': r.hidden })));
  };
  return h('div', { ref: root, tabIndex: -1, className: 'gw-legend-edit', role: 'group', 'aria-label': 'Edit legend' },
    h('h2', null, 'Edit legend'),
    h('p', null, 'This is the legend everyone sees for this car. It follows the drawing; what you change here stays.'),
    h('ol', null, rows.map(row)),
    adding ? h(Add, { rows, cancel: () => { wanted.current = '[data-do="add"]'; setAdding(false); }, add: (look, words) => {
      wanted.current = '[data-do="add"]';
      save((l) => changeRow(l, `own-${Math.random().toString(36).slice(2, 10)}`, { look, words }), 'Added.');
      setAdding(false);
    } }) : h('button', { type: 'button', className: 'gw-plain', 'data-do': 'add', onClick: () => setAdding(true) }, '+ Add a row'),
    h('div', { className: 'gw-legend-foot' },
      h('small', { role: 'status' }, said || 'Saves as you go.'),
      changed && store.undo ? h('button', { type: 'button', onClick: () => { wanted.current = '[data-do="done"]'; store.undo(); setChanged(false); setSaid('Put back.'); } }, 'Undo') : null,
      cleanLegend(saved) ? h('button', { type: 'button', onClick: () => { wanted.current = '[data-do="done"]'; save(() => null, 'This is the automatic legend again.'); } }, 'Back to the automatic legend') : null,
      h('button', { type: 'button', className: 'gw-main-button', 'data-do': 'done', onClick: done }, 'Done')));
}

/** A new row: a look that's on the drawing, or a line or box in any color. */
function Add({ rows, add, cancel }) {
  const looks = [...new Map(rows.map((r) => [JSON.stringify(r.look), r.look])).values()];
  const [look, setLook] = React.useState(looks[0] ?? null);
  const [own, setOwn] = React.useState({ shape: 'line', color: '#7a5aa8' });
  const [words, setWords] = React.useState('');
  const box = React.useRef(null);
  React.useEffect(() => { box.current?.focus(); }, []);
  const made = own.shape === 'line' ? { shape: 'line', fill: 'none', stroke: own.color, width: 2, dash: '' } : { shape: own.shape, fill: own.color, stroke: '#3b4652', width: 1, dash: '' };
  const picked = look ?? made;
  const ready = words.trim();
  const change = (next) => { setOwn({ ...own, ...next }); setLook(null); };
  return h('form', { className: 'gw-legend-add', 'aria-label': 'Add a row', onSubmit: (e) => { e.preventDefault(); if (ready) add(picked, ready); else box.current.focus(); } },
    h('label', null, 'What it means', h('input', { ref: box, value: words, maxLength: MAX_WORDS, required: true, onChange: (e) => setWords(e.target.value) })),
    h('div', { role: 'group', 'aria-label': 'How it looks on the drawing', className: 'gw-looks' },
      looks.map((l, i) => h('button', { key: i, type: 'button', 'aria-label': lookWords(l), title: lookWords(l), 'aria-pressed': look === l || JSON.stringify(look) === JSON.stringify(l), onClick: () => setLook(l) }, h(Swatch, { look: l })))),
    h('div', { className: 'gw-any', role: 'group', 'aria-label': 'Or any color' },
      h('span', null, 'Or any color:'),
      h('select', { 'aria-label': 'Line or box', value: own.shape, onChange: (e) => change({ shape: e.target.value }) }, [['line', 'Line'], ['round', 'Box'], ['ellipse', 'Circle']].map(([v, t]) => h('option', { key: v, value: v }, t))),
      h('input', { type: 'color', 'aria-label': 'Color', value: own.color, onChange: (e) => change({ color: e.target.value }) }),
      h('button', { type: 'button', 'aria-label': `This one: ${lookWords(made)}`, 'aria-pressed': !look, onClick: () => setLook(null) }, h(Swatch, { look: made }))),
    h('div', { className: 'gw-legend-foot' }, h('button', { type: 'button', onClick: cancel }, 'Cancel'), h('button', { type: 'submit', className: 'gw-main-button' }, 'Add')));
}
