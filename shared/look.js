/**
 * The parts every page is drawn with: kind tile, status shape, face, date chip, ring and bars, the one highlighted card,
 * an empty page, division colors and subsystem icons. How to use each: docs/look.md. The styles are the last block of
 * shared/onesolar.css. Every function gives back HTML, with what is passed in made safe; parts named "…Html" go in as they are.
 */
import { ICONS, icon } from './icons.js';
import { pointAt } from './point-card.js';
import { limit } from './limits.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// ---- Dates ------------------------------------------------------------------------------------------------------

const TEAM_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Today in Florida, "2027-01-20", wherever the computer is (docs/decisions/015). */
export const teamToday = () => TEAM_DAY.format(new Date());
/** Whole days from today to a date: 0 today, negative once it has passed, null without one. A moment counts as its day in Florida. */
export function daysTo(date, today = teamToday()) {
  if (!date) return null;
  const text = String(date);
  const day = text.length > 10 && !Number.isNaN(Date.parse(text)) ? TEAM_DAY.format(new Date(text)) : text.slice(0, 10);
  const n = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  return Number.isFinite(n) ? n : null;
}
const written = (date, today, year) => {
  const d = new Date(Date.parse(`${today}T00:00:00Z`) + daysTo(date, today) * 864e5);
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(year || d.getUTCFullYear() !== Number(today.slice(0, 4)) ? { year: 'numeric' } : {}) });
};
/**
 * How a date is said, everywhere: { text, tone }.
 *   "5 days late" late · "Today", "Tomorrow", "In 3 days" soon · "In 6 days" and then "Jan 14" (or "Jan 14, 2028") plain
 * done: it is finished, or being late means nothing: only the date.
 */
export function dateWords(date, { done = false, today = teamToday() } = {}) {
  const n = daysTo(date, today);
  if (n === null) return { text: '', tone: '' };
  const soon = limit('needed_soon');
  if (done || n > Math.max(7, soon)) return { text: written(date, today), tone: '' };
  if (n < 0) return { text: `${plural(-n, 'day')} late`, tone: 'late' };
  return { text: ['Today', 'Tomorrow'][n] || `In ${n} days`, tone: n <= soon ? 'soon' : '' };
}
/** The date chip. what: what the date is, for its title: "Due Dec 27, 2026". */
export function dateChip(date, { done = false, what = 'Due', today = teamToday() } = {}) {
  const { text, tone } = dateWords(date, { done, today });
  return text && `<span class="os-date${tone ? ` is-${tone}` : ''}" title="${esc(`${what} ${written(date, today, true)}`.trim())}">${icon('events', 13)}<span>${esc(text).replace(/, \d{4}$/, '<span class="yr">$&</span>')}</span></span>`;
}

/**
 * A day as a page of a calendar: month, day, weekday. For an event, where the day is what people look for. size: sm 40 (no
 * weekday), md 52, lg 76 (the page's own heading). A moment counts as its day in Florida; a page that says times on the reader's
 * own clock passes that day itself, "2026-12-30".
 */
export function calendarTile(date, { size = 'md' } = {}) {
  const n = daysTo(date);
  if (n === null) return '';
  const d = new Date(Date.parse(`${teamToday()}T00:00:00Z`) + n * 864e5);
  const say = (o) => d.toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
  return `<span class="os-cal is-${size}" role="img" aria-label="${esc(say({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}"><i>${esc(say({ month: 'short' }))}</i><b>${d.getUTCDate()}</b>${
    size === 'sm' ? '' : `<span>${esc(say({ weekday: 'short' }))}</span>`}</span>`;
}

/**
 * What comes first, on Home, in My work and in the Inbox: late and holding someone up, late, then due soonest; without a
 * date after that, and what can't go on (blocked) last. For sort(); `of` says for a row: { due, holds, blocked }.
 */
export function firstUp(of, today = teamToday()) {
  const rank = (x) => {
    const n = daysTo(x.due, today);
    return x.blocked ? 4 : n === null ? 3 : n >= 0 ? 2 : x.holds ? 0 : 1;
  };
  return (a, b) => {
    const [x, y] = [of(a), of(b)];
    return rank(x) - rank(y) || (daysTo(x.due, today) ?? 1e9) - (daysTo(y.due, today) ?? 1e9) || !!y.holds - !!x.holds;
  };
}

// ---- What kind of thing it is ---------------------------------------------------------------------------------------

/** kind → [icon, tint, name]. A tint is never green, amber, red or orange: those say how something is going. */
const KINDS = {
  request: ['orders', 'purple', 'Request'], purchase: ['cart', 'navy', 'Purchase'], event: ['events', 'blue', 'Event'], poll: ['clock', 'blue', 'Find a time'],
  sponsor: ['sponsors', 'navy', 'Sponsor'], part: ['inventory', 'teal', 'Part'], person: ['me', 'navy', 'Person'], eval: ['evals', 'purple', 'Evaluation'],
  file: ['file', 'gray', 'File'], space: ['projects', 'navy', 'Space'], alumni: ['sgaa', 'navy', 'Alumni'], update: ['bell', 'gray', 'Update'],
  task: ['task', 'blue', 'Task'], group: ['projects', 'purple', 'Group'], milestone: ['flag', 'navy', 'Milestone'], test: ['flask', 'teal', 'Test'], design: ['pencil', 'purple', 'Design'],
  wiring: ['gatorwire', 'navy', 'Wiring'], topic: ['scope', 'navy', 'Topic'], problem: ['stop', 'pink', 'Problem'], print: ['printer', 'blue', '3D print'], cut: ['sliders', 'teal', 'Cutting'], machine: ['wrench', 'teal', 'Machining'], order: ['cart', 'navy', 'Buying'],
};
/** One of the team's own kinds of work ({ name, level }) → one of the kinds above, by its name. */
const WORK = [[/print/i, 'print'], [/jet|laser|\bcut/i, 'cut'], [/\bcnc\b|machin|mill|lathe|weld/i, 'machine'], [/milestone/i, 'milestone'], [/test|verif|valid/i, 'test'],
  [/design|draw|\bcad\b/i, 'design'], [/problem|issue|bug|defect|risk/i, 'problem'], [/order|purchas|\bbuy/i, 'order'], [/epic|phase|group|project|system/i, 'group'], [/meeting|review/i, 'event']];
export const workKind = (type) => WORK.find(([re]) => re.test(type?.name || ''))?.[1] || (type?.level === 0 ? 'group' : 'task');

const SIZES = { sm: [24, 14], md: [32, 18], lg: [40, 22], xl: [56, 32] };
const tileHtml = (inner, cls, size, name, more = '') => `<span class="os-tile is-${size}${cls ? ` ${cls}` : ''}"${more}${name ? ` role="img" aria-label="${esc(name)}" title="${esc(name)}"` : ' aria-hidden="true"'}>${inner}</span>`;
/**
 * The icon in a small tinted square. kind: one of KINDS, or an icon's name. size: sm 24, md 32, lg 40.
 * name: said to a screen reader and on hover; '' where the words beside it already say it. division: tinted in its color instead.
 */
export function kindTile(kind, { size = 'md', name, division = '' } = {}) {
  const [ico, tint, own] = KINDS[kind] || [ICONS[kind] ? kind : 'task', 'gray', ''];
  return tileHtml(icon(ico, SIZES[size][1]), division ? 'is-division' : `tone-${tint}`, size, name ?? own, division ? ` data-division="${esc(division)}"` : '');
}
/** "Digi-Key" → "DK", "OnlineMetals" → "OM", "Mouser" → "Mo". */
export function vendorLetters(name) {
  const words = String(name || '').replace(/([a-z])([A-Z])/g, (all, a, b, at, s) => (/\bMc$/.test(s.slice(0, at + 1)) ? all : `${a} ${b}`)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.length > 1 ? `${words[0][0]}${words[1][0]}`.toUpperCase() : words.length ? words[0][0].toUpperCase() + (words[0][1] || '').toLowerCase() : '?';
}
/**
 * A company (vendor, sponsor, funding source): its logo or icon where the page has them (logos.js), else a white square with two
 * letters. Nothing is loaded from outside. name: '' where its name stands beside it, so a screen reader doesn't say it twice.
 */
export function vendorTile(vendor, { size = 'md', name = vendor || 'No vendor yet' } = {}) {
  const logo = vendor && logoFor?.(vendor, SIZES[size][1]);
  return tileHtml(logo ? logo.inner : esc(vendorLetters(vendor)), logo ? logo.cls : 'is-vendor', size, name, logoFor && vendor ? ` data-logo="${esc(vendor)}"${logo?.style ? ` style="${esc(logo.style)}"` : ''}` : '');
}
/** A company's name in a list or a line, its tile in front. html: the name as a link or with more in it. The one way to write such a name (tests/logoPlaces.test.mjs). */
export const companyName = (name, html = esc(name)) => (name ? `<span class="os-company">${vendorTile(name, { size: 'sm', name: '' })}<span>${html}</span></span>` : '');
let logoFor = null;
/** logos.js: what stands in a company's tile, (name, icon size) → { inner, cls, style } or null. */
export function useLogos(fn) {
  if (!logoFor) document.addEventListener('os-logos', redrawLogos);
  logoFor = fn;
}
/** The logos (or a change to one) arrived: the tiles that are on the page get theirs, in the same size. */
function redrawLogos() {
  for (const el of document.querySelectorAll('.os-tile[data-logo]')) {
    const size = Object.keys(SIZES).find((s) => el.classList.contains(`is-${s}`));
    const logo = logoFor(el.dataset.logo, SIZES[size][1]);
    const inner = logo ? logo.inner : esc(vendorLetters(el.dataset.logo));
    el.className = `os-tile is-${size} ${logo ? logo.cls : 'is-vendor'}`;
    el.style.cssText = logo?.style || '';
    if (el.innerHTML !== inner) el.innerHTML = inner;
  }
}

// ---- How far it is --------------------------------------------------------------------------------------------------

const fills = new WeakMap();   // a workflow's step → how full its shape is
/**
 * How full each step's shape is, from the workflow's own order: what hasn't started is empty, what is finished is full, and
 * the steps between fill evenly (one: half; three: a quarter, half, three quarters). steps: one workflow's, in order, each
 * with a `category` (todo, doing, done); without categories the first is empty and the last is finished. → [0 … 1]
 */
export function stepFills(steps) {
  const cat = (s, i) => s.category || (i === 0 ? 'todo' : i === steps.length - 1 ? 'done' : 'doing');
  const between = steps.filter((s, i) => cat(s, i) === 'doing').length;
  let n = 0;
  return steps.map((s, i) => ({ todo: () => 0, done: () => 1 })[cat(s, i)]?.() ?? ++n / (between + 1));
}
/** Workbench: remember it for every status of a Space ([{ workflow_id, sort, category }]); statusPill then knows. */
export function rememberSteps(statuses) {
  for (const flow of new Set(statuses.map((s) => s.workflow_id))) {
    const steps = statuses.filter((s) => s.workflow_id === flow).sort((a, b) => a.sort - b.sort);
    stepFills(steps).forEach((f, i) => fills.set(steps[i], f));
  }
}
const fillOf = (s) => s.fill ?? fills.get(s) ?? { todo: 0, done: 1 }[s.category] ?? 0.5;
const stepStyle = (fill) => `--step:${Math.round(fill * 100)}%`;
/** The circle alone. fill 0 … 1; 1 has a tick. name: only where no words stand beside it. */
export const statusShape = (fill, { size = 16, name = '' } = {}) =>
  `<span class="os-shape${fill >= 1 ? ' is-done' : fill > 0 ? ' is-on' : ''}" style="${stepStyle(fill)};--size:${Number(size)}px"${name ? ` role="img" aria-label="${esc(name)}" title="${esc(name)}"` : ' aria-hidden="true"'}></span>`;
/** The shape of one status, with its name: where the word stands somewhere else. */
export const statusMark = (s, { size = 18 } = {}) => (s ? statusShape(fillOf(s), { size, name: s.name }) : '');
/** The status in a list: shape and word, in the color the team chose. s: { name, color, category, fill? } */
export const statusPill = (s) => (s
  ? `<span class="chip-tone tone-${esc(s.color || 'gray')} pm-status" data-category="${esc(s.category || (fillOf(s) >= 1 ? 'done' : 'doing'))}" style="${stepStyle(fillOf(s))}">${esc(s.name)}</span>` : '');

/** More steps than this, and a path shows the one before, this one and the one after. */
export const LONG_PATH = 6;
/**
 * The way something goes, on its own page. steps in order: { id, name, category?, fill?, subHtml?, press?, stopped? }; now: the
 * id it is at. press: it may move there now (the page checks that, as it did for the status button): a button with data-step.
 * stopped: it ended here (rejected, cancelled). look: 'under' has the words below, 'line' beside the shape. label: "Status".
 */
export function stepPath(steps, now, { look = 'under', label = 'Steps' } = {}) {
  const full = stepFills(steps);
  const at = steps.findIndex((s) => s.id === now);
  const long = steps.length > LONG_PATH;
  const from = long ? Math.max(0, Math.min(at - 1, steps.length - 3)) : 0;
  const shown = long ? steps.slice(from, from + 3) : steps;
  const finished = at >= 0 && (steps[at].fill ?? full[at]) >= 1;
  const row = shown.map((s, k) => {
    const i = from + k, state = s.stopped ? 'stopped' : i < at ? 'past' : i === at ? 'now' : 'next';
    const mark = s.stopped ? `<span class="os-shape is-stopped" aria-hidden="true"></span>` : statusShape(i < at ? 1 : i === at ? s.fill ?? full[i] : 0);
    const said = { past: 'done', stopped: 'it stopped here' }[state];
    const inner = `${mark}<span class="os-step-name">${esc(s.name)}</span>${said ? `<span class="sr-only">, ${said}</span>` : ''}`;
    return `<li class="os-step is-${state}"${i === at ? ' aria-current="step"' : ''}>${s.press && i !== at ? `<button type="button" class="os-step-go" data-step="${esc(s.id)}" title="${esc(`Move to ${s.name}`)}">${inner}</button>` : `<span class="os-step-go">${inner}</span>`}${s.subHtml ? `<span class="os-step-sub">${s.subHtml}</span>` : ''}</li>`;
  }).join('');
  return `<div class="os-path is-${look}${finished ? ' is-finished' : ''}"><ol class="os-steps" aria-label="${esc(label)}">${row}</ol>${long ? `<span class="os-path-n">step ${at + 1} of ${steps.length}</span>` : ''}</div>`;
}
/** The same way as a thin line, for a row: `done` of `of` parts are full and the next one is striped. back: it was sent back (amber). */
export const track = (done, of, { back = false, name = `${done} of ${plural(of, 'step')} done` } = {}) => `<span class="os-track${back ? ' is-back' : ''}" role="img" aria-label="${esc(name)}">${
  Array.from({ length: of }, (_, i) => `<i class="${back ? (i === 0 ? 'is-full' : '') : i < done ? 'is-full' : i === done ? 'is-now' : ''}"></i>`).join('')}</span>`;

/** "2 of 4" as a ring. inside: the words go in the ring (from about 44 pixels). what: "steps". */
export function ring(done, of, { size = 18, inside = false, what = 'done' } = {}) {
  const c = 2 * Math.PI * 6.5, part = of > 0 ? Math.min(1, Math.max(0, done / of)) : 0;
  return `<span class="os-ring${part >= 1 ? ' is-done' : ''}" style="--size:${Number(size)}px" role="img" aria-label="${esc(`${done} of ${of} ${what}`)}"><svg viewBox="0 0 16 16" aria-hidden="true"><circle class="rest" cx="8" cy="8" r="6.5"/>${
    part ? `<circle class="part" cx="8" cy="8" r="6.5" stroke-dasharray="${(c * part).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 8 8)"/>` : ''}</svg>${inside ? `<b>${esc(done)}/${esc(of)}</b>` : ''}</span>`;
}
/**
 * One thin bar of several parts. parts: { n, name, look }, look: main, soft, wait (striped), rest; used and over in a budget;
 * says: its words, when "4 done" isn't right ("$40 left"). Say the
 * numbers beside it, or, where there's no room, point: true opens them in the small card (point-card.js), or the lines given as point. said: the words for a
 * screen reader, when they aren't "4 done, 2 to do".
 */
export function bar(parts, { name = '', said = '', point = false } = {}) {
  const shown = parts.filter((p) => p.n > 0), each = shown.map((p) => p.says || `${p.n} ${p.name}`);
  return `<span class="os-bar" role="img"${point && each.length ? ` tabindex="0"${pointAt(Array.isArray(point) ? point : [name, ...each])}` : ''} aria-label="${esc(said || `${name ? `${name}: ` : ''}${each.join(', ') || 'nothing yet'}`)}">${
    shown.map((p) => `<i class="is-${esc(p.look || 'main')}" style="flex-grow:${Number(p.n)}"></i>`).join('')}</span>`;
}
/**
 * Numbers with a label each, side by side, instead of in a sentence. list: { label, value, note, noteHtml, barHtml, lead, bad, title,
 * press }; empty entries are left out. lead: the one that matters most, the largest, first, with its bar. title: the exact amount.
 * press: attributes that make the number a button.
 */
export const figures = (list, { small = false } = {}) => `<div class="os-figs${small ? ' is-small' : ''}">${list.filter(Boolean).map(({ label, value, valueHtml = esc(value), note = '', noteHtml = esc(note), barHtml = '', lead = false, bad = false, title = '', press = '' }) =>
  `<div class="os-fig${lead ? ' is-lead' : ''}" data-stat="${esc(label)}"><span class="muted small">${esc(label)}</span><strong${bad ? ' class="is-bad"' : ''}${title ? ` title="${esc(title)}"` : ''}>${
    press ? `<button type="button" class="fin-num" ${press}>${valueHtml}</button>` : valueHtml}</strong>${barHtml}${noteHtml ? `<span class="muted small">${noteHtml}</span>` : ''}</div>`).join('')}</div>`;
/**
 * How much is left, with a mark at how much to keep. Says "Low" or "Out"; says nothing when there is enough. '' without a `keep`.
 * state, word: where the page has its own rule for low ("Low soon"; Inventory counts the level itself as low).
 */
export function levelBar(n, keep, { unit = '', state = n <= 0 ? 'out' : n < keep ? 'low' : 'ok', word = { out: 'Out', low: 'Low' }[state] } = {}) {
  if (!(keep > 0)) return '';
  return `<span class="os-level is-${state}"><span class="os-level-bar" role="img" aria-label="${esc(`${n} left, keep ${keep}${unit ? ` ${unit}` : ''}`)}"><i style="width:${Math.min(100, Math.max(0, (n / (keep * 3)) * 100)).toFixed(1)}%"></i></span>${
    word ? `<span class="os-level-word"><b>${word}</b> · keep ${esc(keep)}</span>` : ''}</span>`;
}

// ---- Who ------------------------------------------------------------------------------------------------------------

export const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
/** A person as a circle with their initials, navy for everybody. size: sm 20, md 24, lg 32, xl 72. alone: false where the name stands beside it. */
export const face = (name, { size = 'md', alone = true } = {}) =>
  `<span class="os-avatar os-avatar-${size}"${alone ? ` role="img" aria-label="${esc(name)}" title="${esc(name)}"` : ' aria-hidden="true"'}>${esc(initials(name))}</span>`;
/** Nobody has it yet. Put it in the button that chooses someone; where a person can't, may: false says "No owner". */
export const noOwner = ({ may = true } = {}) => `<span class="os-no-owner">${may ? '+ Owner' : 'No owner'}</span>`;

// ---- The one highlighted card, and an empty page ------------------------------------------------------------------------

/**
 * The one thing to do now. At most one on a page, and only while there is something to do. Its button is .btn-primary; while it
 * shows, the top bar's button and any other orange one on the page turn white by themselves (onesolar.css).
 * why: "Start here", "Next up for you" · chipHtml: a date chip · factsHtml: what else to know · tileHtml: what kind it is
 * actionsHtml: the orange button, and at most two plain ones · level: the heading's level
 */
export const nextCard = ({ why = '', title, href = '', tileHtml: tile = '', chipHtml = '', factsHtml = '', actionsHtml = '', level = 2 }) => `<section class="os-next" data-next aria-label="${esc(why || title)}">
  ${tile ? `<div class="os-next-tile">${tile}</div>` : ''}<div class="os-next-main">${why || chipHtml ? `<div class="os-next-why">${why ? `<span>${esc(why)}</span>` : ''}${chipHtml}</div>` : ''}
  <h${Number(level)} class="os-next-title">${href ? `<a href="${esc(href)}">${esc(title)}</a>` : esc(title)}</h${Number(level)}>${factsHtml ? `<div class="os-next-facts">${factsHtml}</div>` : ''}</div>
  ${actionsHtml ? `<div class="os-next-do">${actionsHtml}</div>` : ''}</section>`;

/** Small drawings in the site's own colors. */
const DRAWINGS = {
  board: `<svg viewBox="0 0 280 132" width="280" height="132">${[[0, 2], [97, 1], [194, 1]].map(([x, n], c) => `<rect class="a" x="${x}" width="86" height="132" rx="6"/>${
    Array.from({ length: n }, (_, i) => `<g transform="translate(${x + 8} ${20 + i * 48})"><rect class="b" width="70" height="40" rx="5"/><path class="l" d="M9 13h42"/><path class="t${c}" d="M10 28h14"/><circle class="f" cx="58" cy="28" r="5.5"/></g>`).join('')}`).join('')}<path class="go" d="M84 90c12 12 26 8 36-6m-9 1l9-1l2 9"/></svg>`,
  box: '<svg viewBox="0 0 160 70" width="200" height="88"><path class="floor" d="M6 62h148"/><path class="line" d="M80 8l28 12v30L80 63L52 50V20zM52 20l28 12l28-12M80 32v31"/><path class="tape" d="M66 14l28 12v10"/><path class="small" d="M20 62l-6-9l6-9h12l6 9l-6 9zM26 49.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7zM134 44a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM134 50a3 3 0 1 0 0 6a3 3 0 0 0 0-6z"/></svg>',
};
/** Nothing here yet: a drawing (board, box) or a large icon, one sentence, one button. moreHtml: e.g. the steps a request takes. */
export const emptyPage = ({ drawing = '', icon: ico = 'plus', title, text = '', actionHtml = '', moreHtml = '', level = 2 }) => `<section class="card os-empty">
  <div class="os-empty-art" aria-hidden="true">${DRAWINGS[drawing] || tileHtml(icon(ico, 28), 'tone-blue', 'xl', '')}</div>
  <h${Number(level)}>${esc(title)}</h${Number(level)}>${text ? `<p>${esc(text)}</p>` : ''}${actionHtml}${moreHtml}</section>`;

// ---- Divisions and subsystems -----------------------------------------------------------------------------------------

/** The six tones for groups of things, with the names people pick them by. In a style they are var(--tone-1) … var(--tone-6). */
export const TONES = [['#f5c400', 'Yellow'], ['#2a9db5', 'Teal'], ['#7b3b5e', 'Plum'], ['#0021a5', 'Blue'], ['#fa4616', 'Orange'], ['#9a4fd6', 'Purple']];
/** Which of the six a kept color is: 1 to 6, or 0. */
export const toneOf = (color) => TONES.findIndex(([hex]) => hex === String(color).toLowerCase()) + 1;
/**
 * CSS that gives `selector` a kept color as `name`: the tone, which knows its dark partner. A color from before the six is
 * used as it is, lightened in dark. Anything that isn't a color gives nothing.
 */
export function colorRule(selector, name, color) {
  const tone = toneOf(color);
  if (tone) return `${selector}{${name}:var(--tone-${tone})}`;
  return /^#[0-9a-f]{6}$/i.test(color) ? `${selector}{${name}:${color}}[data-theme="dark"] ${selector}{${name}:color-mix(in srgb,${color} 48%,white)}` : '';
}

/**
 * A division's color is the one Chief Engineers chose on the CE Scope Map (165); no page has its own. This reads them once and
 * writes them as one style: anything with data-division="<id>" then has it as --ink. Without a color, or when it can't be read, a
 * division is slate. Call it where a page first shows divisions; only a picture that needs divisionTone waits for it.
 */
let colors = null, known = [];
export function loadDivisionColors(supabase, { fresh = false } = {}) {
  if (!colors || fresh) {
    colors = Promise.resolve(supabase.rpc('division_colors')).then(({ data, error }) => {
      if (error) throw error;
      known = Array.isArray(data) ? data : [];
      let sheet = document.querySelector('style[data-division-colors]');
      if (!sheet) document.head.append(sheet = document.createElement('style'));
      sheet.dataset.divisionColors = '';
      sheet.textContent = divisionStyles(known);
      return known;
    }).catch(() => { colors = null; return known; });
  }
  return colors;
}
/** [{ id, color }] → CSS. Anything that isn't an id and a color is left out. */
export const divisionStyles = (list) => list.filter((d) => /^[0-9a-f-]{36}$/i.test(d.id)).map((d) => colorRule(`[data-division="${d.id}"]`, '--division', d.color)).filter(Boolean).join('\n');
/**
 * A name without what people write differently: "Aero-Structures", "Aero / Structures" and "Aerostructures" are the same, as are
 * "&" and "and", and "Solar Arrays" and "Solar array".
 */
export const plainName = (v) => String(v ?? '').trim().toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '').replace(/(?<=..)s$/u, '');
/**
 * The tone (1 to 6) of the division with this id or name; 0 when it is no division or has no tone. A name may be written a little
 * differently (plainName), unless that could be two divisions: then only the exact name counts. Wait for loadDivisionColors first. `list`: what that gave, when it isn't this page's own.
 */
export function divisionTone(idOrName, list = known) {
  const k = String(idOrName || '').trim().toLowerCase();
  if (!k) return 0;
  const p = plainName(k), alike = p ? list.filter((d) => plainName(d.name) === p) : [];
  return toneOf((list.find((d) => d.id === k || d.name.trim().toLowerCase() === k) || (alike.length === 1 ? alike[0] : null))?.color);
}
/** The dot before a division's name, or before something of that division's. */
export const divisionDot = (id) => `<span class="os-division-dot" data-division="${esc(id || '')}" aria-hidden="true"></span>`;

/** The icons a subsystem can have: what people pick from (Admin → Divisions & subsystems), and the names that get it by themselves. */
export const SUBSYSTEM_ICONS = [
  ['battery', 'Battery', /batter|\bpack\b|\bcell/i], ['sun', 'Sun', /array|solar|\bsun|\bmppt/i], ['motor', 'Motor', /motor|powertrain|drive(train)?\b/i],
  ['chip', 'Circuit board', /electron|\bpcb|board|\bbms\b|battery systems/i], ['code', 'Code', /firmware|software|embedded|code/i], ['antenna', 'Antenna', /telemetr|radio|comm(s|unication)/i],
  ['sliders', 'Controls', /control/i], ['bolt', 'Lightning', /power|electric|high voltage|low voltage|charg|harness|wiring/i], ['route', 'Route', /strateg|route|race/i],
  ['wing', 'Body', /aero|body|shell|canopy|composite/i], ['frame', 'Frame', /struct|chassis|frame|roll ?cage/i], ['spring', 'Suspension', /suspens|spring|damper/i],
  ['disc', 'Brake disc', /brak/i], ['wheel', 'Wheel', /wheel|steer|tire|hub/i], ['seat', 'Seat', /cockpit|seat|ergonom|driver|interior/i], ['wrench', 'Wrench', /manufactur|machin|build|workshop|mechanic/i],
  ['printer', 'Printer', /print/i], ['gauge', 'Gauge', /dash|display|instrument|test/i], ['shield', 'Shield', /safety|regulation|vdr/i], ['chart', 'Chart', /data|analys|simulat|cfd|fea/i],
  ['finances', 'Money', /financ|business|treasur|fundrais/i], ['sponsors', 'Star', /sponsor|partner/i], ['camera', 'Camera', /media|photo|video|design/i], ['speaker', 'Loudspeaker', /market|outreach|public|social/i],
  ['people', 'People', /recruit|team|people|member/i], ['orders', 'Box', /logist|suppl|purchas|inventor/i],
];
/** The icon of a subsystem ({ name, icon }): the one chosen, else one that fits its name, else layers. */
export function subsystemIcon(sub) {
  if (SUBSYSTEM_ICONS.some(([k]) => k === sub?.icon)) return sub.icon;
  const name = sub?.name || '';
  if (/battery (system|management)/i.test(name)) return 'chip';   // (its electronics, beside the pack itself)
  return SUBSYSTEM_ICONS.find(([, , re]) => re.test(name))?.[0] || 'projects';
}
/** A subsystem's icon in a square, tinted in its division's color. The name stands beside it. */
export const subsystemTile = (sub, { size = 'md' } = {}) => kindTile(subsystemIcon(sub), { size, name: '', division: sub?.division_id || 'none' });
