/**
 * GatorWire: the legend in "How this works", worked out from the drawing that's open: which kinds of boxes and which line
 * colors are on it, exactly as they look there, and what they mean.
 *
 * What a color means comes from the legend drawn on the drawing itself, or else from the project's own color rules
 * (project.color_map.rules). People who may edit can change it; only what they changed is kept, in `project.legend`:
 *   { rows: [{ id, words?, hidden? }, { id: 'own-…', words, look }], order?: [id, …] }
 * so whatever is drawn later still turns up by itself. It's part of the project, so it goes wherever the car's data goes
 * (saves, versions, files, copies). A file can hold anything, so it's only ever read through cleanLegend().
 *
 * A look is { shape: 'line' | 'round' | 'square' | 'ellipse', fill, stroke, width, dash: '' | 'dotted' | 'dashed' }.
 * No page and no React in here, so tests/gatorwire.test.mjs can run it. `npm run gatorwire` copies it to gatorwire/.
 */
export const MAX_WORDS = 120;
const MAX_ROWS = 80;
const HEX = /^#[0-9a-f]{6}$/;
const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', orange: '#ffa500', gray: '#808080', grey: '#808080' };

/** "#abc", "rgb(1, 2, 3)", "light-dark(#a, #b)" (drawings are always shown light) → "#aabbcc", 'none', or null when it isn't a color. */
export function hexOf(text) {
  let t = String(text ?? '').trim().toLowerCase();
  if (t.startsWith('light-dark(')) t = t.slice(11).trim();
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/.exec(t)?.[1];
  if (hex) return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`;
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(t);
  if (rgb) return `#${rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}`;
  const word = /^[a-z]+/.exec(t)?.[0];
  return ['none', 'transparent'].includes(word) ? 'none' : NAMED[word] ?? null;
}
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** The same color, give or take rounding. */
const alike = (a, b) => HEX.test(a) && HEX.test(b) && Math.hypot(...rgbOf(a).map((v, i) => v - rgbOf(b)[i])) < 10;

// ---- Words for a look: for screen readers, and for a color nobody named yet ------------------------------------------

function colorWord(hex) {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255);
  const [top, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const chroma = top - low, light = (top + low) / 2;
  if (chroma < 0.12) return light < 0.12 ? 'black' : light < 0.4 ? 'dark grey' : light < 0.75 ? 'grey' : light < 0.97 ? 'light grey' : 'white';
  const turn = top === r ? ((g - b) / chroma + 6) % 6 : top === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  const hue = turn * 60;
  if (hue >= 15 && hue < 60 && light < 0.5 && chroma < 0.45) return 'brown';
  const word = [[15, 'red'], [42, 'orange'], [70, 'yellow'], [160, 'green'], [190, 'teal'], [255, 'blue'], [300, 'purple'], [340, 'pink'], [361, 'red']].find(([end]) => hue < end)[1];
  return light < 0.32 ? `dark ${word}` : light > 0.72 ? `light ${word}` : word;
}
const first = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** "Red line", "Light grey box, dotted grey edge". */
export function lookWords(look) {
  const heavy = look.width >= 3 ? 'thick ' : '';
  const dash = look.dash ? `${look.dash} ` : '';
  if (look.shape === 'line') return first(`${heavy}${dash}${colorWord(look.stroke)} line`);
  const what = look.shape === 'ellipse' ? 'circle' : 'box';
  return first(`${look.fill === 'none' ? `${what} with no fill` : `${colorWord(look.fill)} ${what}`}${look.stroke === 'none' ? '' : `, ${heavy}${dash}${colorWord(look.stroke)} edge`}`);
}

// ---- Reading the drawing ------------------------------------------------------------------------------------------------

const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** How each thing on the drawing looks, read from its picture: cell → look. */
export function looksOn(svg) {
  const looks = new Map();
  for (const part of String(svg ?? '').split(/(?=<g\b[^>]*\sdata-cell-id=")/).slice(1)) {
    const id = attribute(part.slice(0, part.indexOf('>') + 1), 'data-cell-id');
    const [tag, name] = /<(rect|ellipse|circle|path|polygon)\b[^>]*>/.exec(part) ?? [];
    if (!tag || looks.has(id)) continue;
    const width = Number.parseFloat(attribute(tag, 'stroke-width') ?? 1) || 1;
    const dashes = /[\d.]+/.exec(attribute(tag, 'stroke-dasharray') ?? '');
    looks.set(id, {
      shape: name === 'ellipse' || name === 'circle' ? 'ellipse' : Number(attribute(tag, 'rx')) > 0 ? 'round' : 'square',
      fill: hexOf(attribute(tag, 'fill')) ?? '#000000', stroke: hexOf(attribute(tag, 'stroke')) ?? 'none', width,
      dash: !dashes ? '' : Number(dashes[0]) <= width * 1.5 ? 'dotted' : 'dashed',
    });
  }
  return looks;
}

const unescape = (text) => text.replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const plain = (html) => unescape(String(html ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
/** A box's own words. "BATTERY BOX" reads better in a sentence as "Battery box". */
const nameOn = (cell, record) => { const t = plain(cell.label) || record?.name || ''; return t.length > 4 && t === t.toUpperCase() ? first(t.toLowerCase()) : t; };

/** A legend someone drew: a text box with a colored bar and words on each line → [{ color, words }]. */
export function drawnLegend(label) {
  const rows = [];
  let row = { color: null, words: '' };
  const colors = [];   // of the tags we're inside
  const end = () => { const words = unescape(row.words).replace(/\s+/g, ' ').trim(); if (row.color && words) rows.push({ color: row.color, words }); row = { color: null, words: '' }; };
  for (const [piece] of String(label ?? '').matchAll(/<[^>]*>|[^<]+/g)) {
    if (piece[0] !== '<') {
      const bar = /[▬■●█▀▄━─⬛⬤]+/;
      if (bar.test(piece) && !row.color) row.color = colors.findLast(Boolean) ?? null;
      row.words += piece.replace(new RegExp(bar, 'g'), ' ');
      continue;
    }
    const tag = /^<\/?\s*([a-z0-9]+)/i.exec(piece)?.[1]?.toLowerCase();
    if (['br', 'div', 'p', 'li', 'tr'].includes(tag)) end();
    if (['br', 'hr', 'img'].includes(tag)) continue;
    if (piece[1] === '/') colors.pop();
    else colors.push(hexOf(/[";\s]color:\s*([^;"]+)/i.exec(piece)?.[1] ?? attribute(piece, 'color')));
  }
  end();
  return rows.length > 1 ? rows : [];
}

const tidy = (words) => words.replace(/^([^—–:-]{2,24}?)\s+[—–-]+\s+/, '$1: ');   // "Red — HV+" → "Red: HV+"

/** What a line color means, in the drawing's own words. Two meanings for one color are both said: the drawing doesn't tell them apart. */
function meaningOf(color, drawn, rules) {
  for (const list of [drawn, rules]) {
    const words = [...new Set(list.filter((r) => alike(r.color, color)).map((r) => tidy(r.words)))];
    if (words.length) return words.length === 1 ? words[0] : `${words.join(', or ')} (the same color on this drawing)`;
  }
  return null;
}

const some = (names, most = 3) => { const n = [...new Set(names.filter(Boolean))]; return n.length > most ? `${n.slice(0, most).join(', ')} and ${n.length - most} more` : n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0] ?? ''; };
const tally = (list, key) => { const groups = new Map(); for (const x of list) { const k = key(x); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); } return [...groups].sort((a, b) => b[1].length - a[1].length); };
/** Boxes that differ only in how round the corners are, or in which nearly black their edge is, count as one look. */
const lookKey = ({ shape, fill, stroke, dash }) => [shape === 'ellipse' ? 'ellipse' : 'box', fill.replace('#', ''), stroke !== 'none' && Math.max(...rgbOf(stroke)) < 100 ? 'dark' : stroke.replace('#', ''), dash].filter(Boolean).join('-');
const usual = (group) => tally(group, (x) => JSON.stringify(x.look))[0][1][0].look;

/**
 * The legend as the drawing has it: [{ id, look, words }], boxes first, then line colors. `words` is null for what has no
 * name anywhere. The ids stay the same while the drawing changes, so what someone changed about a row stays on it.
 */
export function autoLegend({ dataset: ds, diagram, svg, entityOf }) {
  const looks = looksOn(svg);
  const records = new Map([['part', 'components'], ['connector', 'connectors'], ['splice', 'junctions'], ['zone', 'enclosures']].flatMap(([kind, list]) => ds[list].map((r) => [r.id, { kind, record: r }])));
  const boxes = [], lines = [], legend = [], joins = new Map();
  for (const cell of diagram?.byCellId.values() ?? []) {
    const look = looks.get(cell.cellId);
    if (cell.kind === 'edge') {
      if (look?.stroke && look.stroke !== 'none') lines.push({ look: { ...look, shape: 'line', fill: 'none' } });
      for (const id of [cell.source, cell.target]) joins.set(id, (joins.get(id) ?? 0) + 1);
      continue;
    }
    if (cell.kind !== 'vertex' || /edgeLabel/.test(cell.style)) continue;
    const said = drawnLegend(cell.label);
    if (said.length) { legend.push(...said); continue; }
    if (!look || (look.fill === 'none' && look.stroke === 'none')) continue;
    const { kind, record } = records.get(entityOf.get(cell.cellId)) ?? {};
    if (!kind && /(^|;)text;/.test(cell.style)) continue;   // a note on the drawing
    boxes.push({ cell: cell.cellId, look, name: nameOn(cell, record), kind: kind === 'zone' ? (look.fill === 'none' ? 'area' : 'box') : kind });
  }

  const rows = [];
  const known = new Set();
  const busiest = boxes.filter((b) => b.kind === 'part').sort((a, b) => (joins.get(b.cell) ?? 0) - (joins.get(a.cell) ?? 0))[0];
  const SAY = {
    part: () => (busiest?.name ? `A part, such as ${busiest.name}` : 'A part'),
    connector: () => 'A connector, where it unplugs',
    splice: () => 'A splice, where wires join for good',
    box: (names) => `A box with parts inside: ${some(names)}`,
    area: (names) => `An area of the car: ${some(names)}`,
  };
  const also = { part: 'a part', connector: 'a connector', splice: 'a splice', box: 'a box with parts inside', area: 'an area of the car' };
  for (const kind of Object.keys(SAY)) {
    tally(boxes.filter((b) => b.kind === kind), (b) => lookKey(b.look)).forEach(([key, group], i) => {
      known.add(key);
      const names = group.map((b) => b.name);
      rows.push({ id: i ? `${kind}-${key}` : kind, look: usual(group), words: i ? `Also ${also[kind]}: ${some(names)}` : SAY[kind](names) });
    });
  }
  // Boxes that aren't anything in GatorWire yet: they only need a row when nothing else looks like them.
  for (const [key, group] of tally(boxes.filter((b) => !b.kind), (b) => lookKey(b.look))) if (!known.has(key)) rows.push({ id: `other-${key}`, look: usual(group), words: null });

  const rules = (Array.isArray(ds.project?.color_map?.rules) ? ds.project.color_map.rules : []).map((r) => ({ color: hexOf(r?.color), words: plain(r?.label) })).filter((r) => r.color && r.words);
  const place = (color) => { const at = [...legend, ...rules].findIndex((r) => alike(r.color, color)); return at < 0 ? Infinity : at; };
  const colors = tally(lines, ({ look }) => `line-${look.stroke.slice(1)}${look.dash ? `-${look.dash}` : ''}`).map(([id, group]) => {
    const look = usual(group);
    return { id, look, words: meaningOf(look.stroke, legend, rules), at: place(look.stroke) };
  });
  // Dashed can mean something else than the same color in one piece.
  for (const c of colors) if (c.look.dash && c.words && colors.some((o) => !o.look.dash && o.look.stroke === c.look.stroke)) c.words = `${c.words} (${c.look.dash})`;
  colors.sort((a, b) => (a.at === b.at ? 0 : a.at - b.at));
  return [...rows, ...colors.map(({ id, look, words }) => ({ id, look, words }))];
}

// ---- What people changed -------------------------------------------------------------------------------------------------

const cleanWords = (text) => (typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_WORDS) : '');
const isId = (id) => typeof id === 'string' && /^[a-z0-9-]{1,60}$/.test(id);
export function cleanLook(look) {
  if (!look || typeof look !== 'object' || !['line', 'round', 'square', 'ellipse'].includes(look.shape)) return null;
  const color = (c) => (typeof c === 'string' && (c === 'none' || HEX.test(c.toLowerCase())) ? c.toLowerCase() : null);
  const [fill, stroke] = [color(look.fill), color(look.stroke)];
  if (!fill || !stroke || (look.shape === 'line' && stroke === 'none')) return null;
  return { shape: look.shape, fill, stroke, width: Math.min(8, Math.max(0.5, Number(look.width) || 1)), dash: ['dotted', 'dashed'].includes(look.dash) ? look.dash : '' };
}

/** A saved legend with nothing in it but what a legend can hold. null when nothing was changed. */
export function cleanLegend(raw) {
  const rows = [], seen = new Set();
  for (const r of Array.isArray(raw?.rows) ? raw.rows.slice(0, MAX_ROWS) : []) {
    if (!isId(r?.id) || seen.has(r.id)) continue;
    const own = r.id.startsWith('own-');
    const words = cleanWords(r.words), look = own ? cleanLook(r.look) : null;
    if (own ? !look || !words : !words && r.hidden !== true) continue;
    seen.add(r.id);
    rows.push({ id: r.id, ...(words && { words }), ...(r.hidden === true && { hidden: true }), ...(look && { look }) });
  }
  const order = [...new Set(Array.isArray(raw?.order) ? raw.order.filter(isId) : [])].slice(0, 2 * MAX_ROWS);
  return rows.length || order.length ? { rows, ...(order.length && { order }) } : null;
}

/** Every row, for whoever edits: the drawing's and the added ones, in order, with what the drawing alone would say (`auto`). */
export function legendRows(saved, auto) {
  const legend = cleanLegend(saved);
  const mine = new Map(legend?.rows.map((r) => [r.id, r]));
  const all = [
    ...auto.map((r) => ({ id: r.id, look: r.look, auto: r.words, words: mine.get(r.id)?.words ?? r.words, hidden: !!mine.get(r.id)?.hidden })),
    ...[...mine.values()].filter((r) => r.look).map((r) => ({ id: r.id, look: r.look, own: true, auto: null, words: r.words, hidden: !!r.hidden })),
  ];
  if (!legend?.order) return all;
  const out = legend.order.map((id) => all.find((r) => r.id === id)).filter(Boolean);
  // Something new on the drawing goes where it would have been, after the row that's before it there. A row just added goes last.
  all.forEach((r, i) => { if (!out.includes(r)) out.splice(r.own ? out.length : i ? out.indexOf(all[i - 1]) + 1 : 0, 0, r); });
  return out;
}
/** What everyone sees: nothing hidden, and nothing without words. */
export const shownRows = (rows) => rows.filter((r) => !r.hidden && r.words);

/** Changes to a saved legend. Each gives back the new one, or null when nothing is different from the drawing any more. */
export function changeRow(legend, id, change) {
  const rows = legend?.rows ?? [];
  const next = { id, ...rows.find((r) => r.id === id), ...change };
  return cleanLegend({ ...legend, rows: rows.some((r) => r.id === id) ? rows.map((r) => (r.id === id ? next : r)) : [...rows, next] });
}
export const removeRow = (legend, id) => cleanLegend({ rows: legend?.rows.filter((r) => r.id !== id), order: legend?.order?.filter((x) => x !== id) });
export function moveRow(legend, shown, id, step) {
  const order = shown.map((r) => r.id);
  const from = order.indexOf(id), to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return cleanLegend(legend);
  order.splice(to, 0, ...order.splice(from, 1));
  return cleanLegend({ ...legend, order });
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Two people changed the legend at once: both changes, row by row; null when nothing is left of either. `false` when they changed the same thing (then GatorWire asks; `choice` is the answer, 'mine' or 'theirs'). */
export function combineLegends(base, mine, theirs, choice) {
  const [b, m, t] = [base, mine, theirs].map((l) => cleanLegend(l));
  const row = (l, id) => l?.rows.find((r) => r.id === id);
  const rows = [];
  for (const id of new Set([t, m].flatMap((l) => l?.rows.map((r) => r.id) ?? []))) {
    const [was, a, c] = [row(b, id), row(m, id), row(t, id)];
    if (was?.look && (!a || !c)) {   // one of them removed an added row
      if (!same(a, was) && !same(c, was) && (a || c)) { if (!choice) return false; const kept = choice === 'mine' ? a : c; if (kept) rows.push(kept); }
      continue;
    }
    const out = { id };
    for (const key of ['words', 'hidden', 'look']) {
      const value = same(a?.[key], was?.[key]) ? c?.[key] : a?.[key];
      if (!same(value, a?.[key]) || same(a?.[key], c?.[key]) || same(c?.[key], was?.[key])) out[key] = value; else if (choice) out[key] = (choice === 'mine' ? a : c)?.[key]; else return false;
    }
    rows.push(out);
  }
  // Both moved rows about: the last one to save has the say. Nothing is lost by that.
  return cleanLegend({ rows, order: same(m?.order, b?.order) ? t?.order : m?.order });
}
/** Where two legends differ, for the window that asks which to keep. */
export function legendClash(mine, theirs) {
  const [m, t] = [mine, theirs].map((l) => cleanLegend(l));
  const say = (l, id) => { const r = l?.rows.find((x) => x.id === id); return !r ? 'the automatic words' : r.hidden ? 'hidden' : `“${r.words}”`; };
  const ids = [...new Set([m, t].flatMap((l) => l?.rows.map((r) => r.id) ?? []))].filter((id) => !same(m?.rows.find((r) => r.id === id), t?.rows.find((r) => r.id === id)));
  return ids.slice(0, 3).map((id) => `The legend: yours ${say(m, id)}  ·  theirs ${say(t, id)}`).join('\n');
}

// ---- Drawing a row's picture ---------------------------------------------------------------------------------------------------

/** On white, like the drawing, also in dark mode. [[tag, attributes], …] in a 44 × 28 box, for React and for the read-only page. */
export function swatch({ shape, fill, stroke, width, dash }) {
  const w = width <= 2 ? width : Math.min(4, 2 + (width - 2) / 2);   // a 6 wide edge would fill a picture this small
  const edge = { fill: shape === 'line' ? 'none' : fill, stroke, 'stroke-width': w, ...(dash && { 'stroke-dasharray': dash === 'dotted' ? `${w} ${2 * w}` : `${3 * w} ${3 * w}` }) };
  const paper = ['rect', { width: 44, height: 28, rx: 4, fill: '#ffffff' }];
  if (shape === 'line') return [paper, ['path', { d: 'M 4 14 H 40', ...edge, 'stroke-width': width <= 2 ? 2.5 : 4.5, ...(dash && { 'stroke-dasharray': dash === 'dotted' ? '2.5 4' : '7 5' }) }]];
  if (shape === 'ellipse') return [paper, ['ellipse', { cx: 22, cy: 14, rx: 11, ry: 11, ...edge }]];
  return [paper, ['rect', { x: 5, y: 5, width: 34, height: 18, rx: shape === 'round' ? 4 : 0, ...edge }]];
}
const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The legend for the read-only page, as HTML. */
export function legendHtml(from) {
  return shownRows(legendRows(from.dataset.project?.legend, autoLegend(from))).map(({ look, words }) => `<p><svg viewBox="0 0 44 28" aria-hidden="true">${swatch(look)
    .map(([tag, a]) => `<${tag} ${Object.entries(a).map(([k, v]) => `${k}="${esc(v)}"`).join(' ')}/>`).join('')}</svg><span>${esc(words)}</span></p>`).join('');
}
