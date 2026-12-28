/**
 * PLM Vault without the page: the folder tree, sorting, and what kind of file something is. Tested by tests/vaultCore.test.mjs.
 */
import { SKIES } from '../car/sky.js';

export const STATES = ['Working', 'In review', 'Released'];
export const COLUMNS = { number: 'Number', rev: 'Rev', state: 'State', type: 'Type', changed: 'Changed', by: 'Changed by' };

/** How the page looks until a person changes it. Only theirs: it's saved with their account. */
export const VIEW = Object.freeze({
  as: 'details', size: 2, sort: 'order', dir: 1, group: '', cols: ['number', 'rev', 'state', 'type', 'changed'],
  widths: {}, side: true, sideWidth: 240, info: true, pins: [], car: '', mode: 'model', peek: true, sky: 'now', around: true, lines: ['work'],
});
/** A saved view, with anything missing or out of range put right. */
export function readView(saved) {
  const v = { ...VIEW, ...(saved && typeof saved === 'object' ? saved : {}) };
  if (!['details', 'list', 'icons'].includes(v.as)) v.as = VIEW.as;
  v.size = Math.min(4, Math.max(1, Number(v.size) || VIEW.size));
  v.dir = v.dir === -1 ? -1 : 1;
  if (v.sort !== 'order' && v.sort !== 'name' && !COLUMNS[v.sort]) v.sort = VIEW.sort;
  if (!['', 'state', 'type'].includes(v.group)) v.group = '';
  v.cols = Object.keys(COLUMNS).filter((c) => (Array.isArray(v.cols) ? v.cols : VIEW.cols).includes(c));
  v.peek = v.peek !== false;
  if (!SKIES[v.sky]) v.sky = 'now';
  v.around = v.around !== false;
  v.lines = Array.isArray(v.lines) ? v.lines.map(String).slice(0, 10) : [...VIEW.lines];
  if (v.mode !== 'files') v.mode = 'model';
  v.pins = Array.isArray(v.pins) ? v.pins.map(String) : [];
  v.widths = v.widths && typeof v.widths === 'object' ? { ...v.widths } : {};
  v.sideWidth = Math.min(520, Math.max(160, Number(v.sideWidth) || VIEW.sideWidth));
  return v;
}

const KINDS = [
  [/\.sldasm$/i, 'SolidWorks assembly', 'asm'], [/\.sldprt$/i, 'SolidWorks part', 'prt'], [/\.slddrw$/i, 'SolidWorks drawing', 'doc'],
  [/\.(xlsx?|csv)$/i, 'Excel', 'xls'], [/\.docx?$/i, 'Word', 'doc'], [/\.pptx?$/i, 'PowerPoint', 'doc'], [/\.pdf$/i, 'PDF', 'doc'],
  [/\.(dxf|dwg)$/i, 'Cut file', 'doc'], [/\.(step|stp|stl|iges|igs)$/i, '3D file', 'prt'], [/\.(prjpcb|pcbdoc|schdoc)$/i, 'Altium', 'pcb'],
];
const hostOf = (link) => { try { return new URL(link).hostname; } catch { return ''; } };
/** { label, icon } from the file's name, PDM path or link. */
export function fileType(n) {
  for (const text of [n.name, n.path]) for (const [re, label, icon] of KINDS) if (re.test(text || '')) return { label, icon };
  const host = hostOf(n.link);
  if (/(^|\.)altium\.com$/.test(host)) return { label: 'Altium', icon: 'pcb' };
  const office = /\.sharepoint\.com$/.test(host) && { x: 'BOM.xlsx', w: '.docx', p: '.pptx', b: '.pdf' }[(n.link.match(/\/:([a-z]):\//) || [])[1]];   // Teams' shared links say the kind, not the name
  let plain = office || nameFromLink(n.link) || (n.link || '').split(/[?#]/)[0];
  try { plain = decodeURIComponent(plain); } catch {}   // an address can hold a % that isn't one of ours to read
  for (const [re, label, icon] of KINDS) if (re.test(plain)) return { label, icon };
  return { label: n.link ? 'Link' : 'File', icon: 'doc' };
}
/** What the button that opens a link says. */
export function openLabel(link) {
  const host = hostOf(link);
  return /(^|\.)sharepoint\.com$|(^|\.)teams\.microsoft\.com$/.test(host) ? 'Open in Teams' : /(^|\.)altium\.com$/.test(host) ? 'Open in Altium' : 'Open link';
}
/** A name for a pasted link, when its address ends in a file name. */
export function nameFromLink(link) {
  try {
    const url = new URL(link), last = url.searchParams.get('file') || decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
    return /\.[a-z0-9]{2,6}$/i.test(last) && !/\.aspx$/i.test(last) ? last : '';
  } catch { return ''; }
}
/** One name per line, without empty lines or repeats. */
export function linesOf(text) {
  const seen = new Set();
  return String(text || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l && !seen.has(l.toLowerCase()) && seen.add(l.toLowerCase()));
}

/** The tree: what's in each folder, and the way to each. Something whose folder was removed isn't in it. */
export function buildTree(rows) {
  const byParent = new Map();
  for (const n of rows) {
    const key = n.parent_id || `sub:${n.subsystem_id}`;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(n);
  }
  const byId = new Map(), up = new Map();
  const walk = (key, trail) => {
    for (const n of byParent.get(key) || []) {
      byId.set(n.id, n);
      up.set(n.id, trail);
      walk(n.id, [...trail, n]);
    }
  };
  for (const key of byParent.keys()) if (String(key).startsWith('sub:')) walk(key, []);
  const kids = (id) => byParent.get(id) || [];
  const count = (id) => kids(id).reduce((t, n) => t + (n.kind === 'file' ? 1 : count(n.id)), 0);
  return { byId, kids, projects: (sub, car) => kids(`sub:${sub}`).filter((p) => (p.program_id || '') === (car || '')), trail: (id) => up.get(id) || [], count };
}

const collate = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const value = (n, by) => (by === 'name' ? n.name : by === 'type' ? (n.kind === 'file' ? fileType(n).label : '') : by === 'changed' ? n.updated_at : by === 'by' ? n.updated_by_name : by === 'state' ? String(STATES.indexOf(n.state)) : n[by] || '');
/** Folders first, then files. "order": as the leads put them. */
export function sorted(list, { sort, dir }) {
  const by = (a, b) => (sort === 'order' ? a.sort - b.sort : collate(String(value(a, sort) ?? ''), String(value(b, sort) ?? ''))) * dir || collate(a.name, b.name);
  const files = list.filter((n) => n.kind === 'file').sort(by);
  const folders = list.filter((n) => n.kind !== 'file').sort(['order', 'name', 'changed', 'by'].includes(sort) ? by : (a, b) => a.sort - b.sort);
  return { folders, files };
}
/** [[heading, files]], in a sensible order. */
export function grouped(files, by) {
  if (!by) return [['', files]];
  const m = new Map();
  for (const f of files) {
    const k = by === 'state' ? f.state || 'No state' : fileType(f).label;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(f);
  }
  const at = (k) => (by === 'state' ? [...STATES, 'No state'].indexOf(k) : 0);
  return [...m].sort(([a], [b]) => at(a) - at(b) || collate(a, b));
}
export function search(tree, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? [...tree.byId.values()].filter((n) => { const t = `${n.name} ${n.number} ${n.path}`.toLowerCase(); return words.every((w) => t.includes(w)); }) : [];
}

/** The division folders, from Admin's list: [{ id, slug, name, division: true, subs }]. A subsystem without one stands by itself in `rest`. */
export function divisionsOf(subs) {
  const all = new Map(), slugOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') || 'division';
  for (const s of subs) {
    if (!s.division) continue;
    if (!all.has(s.division)) { const slug = slugOf(s.division), n = [...all.values()].filter((d) => d.slug.replace(/~\d+$/, '') === slug).length; all.set(s.division, { id: `d:${s.division}`, slug: n ? `${slug}~${n + 1}` : slug, name: s.division, division: true, subs: [] }); }
    all.get(s.division).subs.push(s);
  }
  return { list: [...all.values()], rest: subs.filter((s) => !s.division) };
}
