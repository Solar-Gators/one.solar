/**
 * The first thing on Workbench: the team's car on the track, and across it a garage for each of the car's divisions with its
 * subsystems on the board. Point at a garage and its whole division lights up on the car; click a subsystem, there or on the car, and
 * its Space opens. Under it the same as ordinary links, there at once and
 * for every Space, folded up while the picture works. The car itself is ../../car/model.js, which
 * PLM Vault uses too; its file and 3D library are only fetched once the page is drawn and the car is in sight. Members may read that
 * one file and nothing else of the Vault (136).
 */
import { esc } from '../../ui.js';
import { supabase } from '../../supabase.js';
import { bySubsystem, subsystemOf } from '../../car/areas.js';
import { kindOf } from '../../car/pit.js';
import { lookOf, weatherNow, sunAt } from '../../car/outside/sky.js';
import { projectHref } from './kit.js';

let shown = null;   // { path, view, tap, hover, fold, moved }: the car that's open, kept while the page redraws itself
let file = null;    // { path, blob }: so coming back doesn't fetch it again

const divOf = (b, p) => p.division_id || b.subsystemById.get(p.subsystem_id)?.division_id || null;
/** The Spaces a person can see, by division, in the team's order. */
function groups(b) {
  const divs = b.divisions.filter((d) => !d.archived_at), order = new Map(b.subsystems.map((s, i) => [s.id, i]));
  const live = b.projects.filter((p) => !p.archived_at).sort((x, y) => (order.get(x.subsystem_id) ?? 1e6) - (order.get(y.subsystem_id) ?? 1e6) || x.name.localeCompare(y.name));
  const out = divs.map((d) => [d.name, live.filter((p) => divOf(b, p) === d.id), d.id]);
  out.push([divs.length ? 'Other' : '', live.filter((p) => !divs.some((d) => d.id === divOf(b, p))), '']);
  return out.filter(([, list]) => list.length);
}
const spaceOf = (b, sub) => b.projects.filter((p) => !p.archived_at && p.subsystem_id === sub).sort((x, y) => (x.created_at < y.created_at ? -1 : 1))[0];
const SMALL = 3;   // the most small bays; one more holds the names of the rest

/**
 * The garages. The car's divisions are those with a subsystem on it (onCar: their ids); each lists all its subsystems, and Spaces of its
 * own. Beside them a small bay for a Space with no division, and for one that has a building of its own kind (inspection, printing).
 * Every other Space is behind one last door, so all of them are somewhere on the picture.
 */
function garages(b, onCar) {
  const live = b.projects.filter((p) => !p.archived_at), subs = b.subsystems.filter((s) => !s.archived_at);
  const big = b.divisions.filter((d) => !d.archived_at && subs.some((s) => s.division_id === d.id && onCar.has(s.id)));
  const link = (p) => (p ? projectHref(p.key) : '');
  const out = big.map((d) => {
    const names = subs.filter((s) => s.division_id === d.id).map((s) => ({ key: s.id, name: s.name, href: link(spaceOf(b, s.id)) }));
    names.push(...live.filter((p) => !p.subsystem_id && p.division_id === d.id).map((p) => ({ key: `space:${p.id}`, name: p.name, href: link(p) })));
    return { key: `d:${d.id}`, name: d.name, kind: kindOf(d.name, names.map((n) => n.name)), names };
  });
  const beside = groups(b).flatMap(([, list]) => list).filter((p) => !big.some((d) => d.id === divOf(b, p))).map((p) => ({ p, kind: kindOf(b.subsystemById.get(p.subsystem_id)?.name || p.name) }))
    .filter(({ p, kind }) => !divOf(b, p) || ['inspection', 'printing'].includes(kind)).slice(0, SMALL);
  const shown2 = new Set([...out.flatMap((x) => x.names.map((n) => n.href)), ...beside.map(({ p }) => link(p))]), rest = groups(b).flatMap(([, list]) => list).filter((p) => !shown2.has(link(p)));
  return [...out, ...beside.map(({ p, kind }) => ({ key: `space:${p.id}`, name: p.name, kind, small: true, href: link(p), names: [] })),
    ...(rest.length ? [{ key: 'rest', name: 'Other Spaces', kind: 'screens', small: true, names: rest.map((p) => ({ key: p.subsystem_id || `space:${p.id}`, name: p.name, href: link(p) })) }] : [])];
}
/** Whether this person keeps the list open: remembered on this computer. */
const openList = () => { try { return localStorage.getItem('pm-car-list') === '1'; } catch { return false; } };
const HOURS = { dawn: 'Dawn', noon: 'Noon', dusk: 'Dusk', night: 'Night' };
const AIRS = { clear: 'Clear', broken: 'Cloudy', fog: 'Fog', drizzle: 'Drizzle', downpour: 'Pouring', storm: 'Storm' };
/** Today, when the sun over Gainesville is where that name says; now without one. */
function timeOf(hour) {
  const now = Date.now(), day = Array.from({ length: 288 }, (_, i) => new Date(now + (i - 144) * 300000)), up = day.map((d) => sunAt(d).up);
  const top = up.indexOf(Math.max(...up)), first = (from, step2, below) => { let i = from; while (up[i] > below) i = (i + step2 + 288) % 288; return day[i]; };
  return { dawn: () => first(top, -1, 2), noon: () => day[top], dusk: () => first(top, 1, 0), night: () => day[(top + 144) % 288] }[hour]?.() || new Date();
}
const canDraw = () => typeof WebGL2RenderingContext !== 'undefined';

/** model: from pm.carModel(), or null when there is none to show (then there is only the list). */
export function carPart(b, model) {
  const list = groups(b);
  if (!list.length && !model) return '';
  const drawn = model && canDraw(), touch = matchMedia('(hover: none)').matches;
  return `<section class="pm-car${drawn ? '' : ' is-list'}" aria-label="Spaces by subsystem">
    ${drawn ? `<div class="pm-car-side"><div class="pm-car-stage" data-car><p class="pm-car-wait">Loading the 3D car…</p></div>
      <p class="pm-car-how">${touch ? 'Tap a garage to see its subsystems, or a part of the car to open its Space.' : 'Click a subsystem, on the car or over its garage, to open its Space. Drag to look around.'}</p></div>` : ''}
    ${drawn ? `<details class="pm-car-all"${openList() ? ' open' : ''}><summary>All Spaces as a list</summary>` : ''}<nav class="pm-car-list" aria-label="Spaces">${list.length ? list.map(([name, spaces, id]) => `<div>${name ? `<h2 data-car-div="${esc(id)}">${esc(name)}</h2>` : ''}<ul>${spaces.map((p) => `<li><a href="${projectHref(p.key)}" data-car-key="${esc(p.subsystem_id || `space:${p.id}`)}">${esc(p.name)}</a></li>`).join('')}</ul></div>`).join('')
      : '<p class="muted">There are no Spaces you can open yet.</p>'}</nav>${drawn ? '</details>' : ''}</section>`;
}

/** Bring the car to the page just made. el may not be on screen yet. */
export function bindCar(el, b, model) {
  const stage = el.querySelector('[data-car]');
  if (!stage) return;
  const known = { links: model.parts, subsystems: b.subsystems, divisions: b.divisions };
  let bays = [], near = '';   // near: the garage the camera went up to
  const tip = document.createElement('div');
  tip.className = 'pm-car-tip';
  tip.setAttribute('role', 'status');
  tip.hidden = true;
  /** Name what's under the mouse. A hidden Space and no Space read the same: this page can't tell them apart. */
  const say = (area, e, cover) => {
    tip.hidden = !area;
    if (!area) return;
    const note = area.quiet ? 'No Space you can open' : cover ? 'Behind this panel. Click to open its Space' : 'Click to open its Space';
    tip.innerHTML = `<strong>${esc(area.name)}</strong><small>${note}</small>`;
    const box = stage.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
    tip.style.left = `${Math.max(4, Math.min(x + 16, box.width - tip.offsetWidth - 6))}px`;
    tip.style.top = `${Math.max(4, Math.min(y + 18, box.height - tip.offsetHeight - 6))}px`;
  };
  const now = {
    /** Whole subsystems only. One without a Space to open is named, not picked. */
    fold: (found) => bySubsystem(found, (at) => {
      const s = subsystemOf(at, known);
      return s ? { id: s.id, name: s.name, quiet: !spaceOf(b, s.id) } : at.path.length > 1 ? { id: at.key, name: at.path[1], quiet: true } : null;
    }),
    hover: (at, e) => {
      const area = at?.area;
      say(area?.place ? null : area, e, at?.cover);
      if (area?.place) return light(area.key);
      light('');
      shown?.view?.show(at?.cover && !area.quiet ? area.key : '');   // behind a panel: seen through it
      mark(area?.key);
    },
    tap: (area, e) => {
      const bay = area?.place && bays.find((x) => x.key === area.key), href = bay ? bay.href : area && !area.quiet && projectHref(spaceOf(b, area.key)?.key);
      if (bay && !bay.href) return go(bay.key);
      if (href) location.hash = href;
      else say(area, e);
    },
    moved: () => { stage.querySelector('.pm-car-wait')?.remove(); lay(); },
  };
  const nav = el.querySelector('.pm-car-list'), all = el.querySelector('.pm-car-all');
  all.querySelector('summary').addEventListener('click', () => { try { localStorage.setItem('pm-car-list', all.open ? '' : '1'); } catch { /* not remembered */ } });
  const mark = (key) => [...nav.querySelectorAll('[data-car-key]'), ...boards.querySelectorAll('[data-car-key]')].forEach((a) => a.classList.toggle('is-on', !!key && a.dataset.carKey === key));
  /** Light up a garage with its whole division on the car, or one subsystem: '' for nothing. */
  const light = (key) => {
    const v = shown?.view, bay = bays.find((x) => x.key === key), home = bay || bays.find((x) => x.names.some((n) => n.key === key));
    if (!v) return;
    v.wake();
    v.markPlace(home?.key || '');
    if (bay) v.showSome(bay.names.map((n) => n.key)); else v.show(key || '');
    mark(key);
    for (const x of boards.children) x.classList.toggle('is-lit', !!bay && x.dataset.bay === key);
  };
  /** Go up to a garage, so its names are large; or back to the car. */
  const go = (key) => { near = near === key ? '' : key; tip.hidden = true; back.hidden = !near; light(''); shown.view.goTo(near); lay(); };

  // ---- the names over the doors: ordinary text on the boards. The list has the same links, for the keyboard and screen readers. ----
  const boards = document.createElement('div'), back = document.createElement('button');
  boards.className = 'pm-bays';
  boards.setAttribute('aria-hidden', 'true');
  Object.assign(back, { type: 'button', className: 'btn btn-sm pm-car-back', textContent: 'Back to the car', hidden: true, onclick: () => go('') });
  /** The subsystems' names as large as the board has room for. Measured only when its size changes. */
  const fill = (x, h, wide) => {
    const subs = x.querySelector('.pm-bay-subs'), size = `${h} ${wide}`;
    if (!subs || x.fitted === size || x.classList.contains('is-tight')) return;
    x.fitted = size;
    subs.querySelector('.is-more')?.remove();
    const names = [...subs.children], fits = () => x.firstElementChild.offsetHeight + subs.offsetHeight + 4 <= h;
    names.forEach((n) => { n.hidden = false; });
    x.classList.remove('is-full');
    if (!h) return void (subs.style.fontSize = '');
    for (let px = 18; px >= 11; px--) { subs.style.fontSize = `${px}px`; if (fits()) return; }
    x.classList.add('is-full');   // closer together
    if (fits()) return;
    // more names than the board holds: the garage itself, up close, has them all
    const more = subs.appendChild(document.createElement('span'));
    more.className = 'is-more';
    for (let i = names.length - 1, n = 1; i > 0; i--, n++) { names[i].hidden = true; more.textContent = `+${n} more`; if (fits()) return; }
  };
  const longest = (x) => (x.long ||= Math.max(...x.querySelector('.pm-bay-name').textContent.split(/\s+/).map((t) => t.length)));
  const lay = () => {
    const h = stage.clientHeight, room = stage.clientWidth;
    for (const x of boards.children) {
      const at = shown?.view.board(x.dataset.bay), up = x.dataset.bay === near;
      x.hidden = !at || (!!near && !up && room < 560);
      if (x.hidden) continue;
      const w = up ? Math.max(at.w, Math.min(320, room - 24)) : at.w;
      x.classList.toggle('is-near', up);
      x.classList.toggle('is-tiny', !up && w < 70);
      x.classList.toggle('is-wide', w > at.w + 4);   // larger than its board: needs a ground of its own
      x.classList.toggle('is-tight', !up && (w < 125 || x.classList.contains('is-small')));
      Object.assign(x.style, { left: `${at.x}px`, bottom: `${h - at.y}px`, width: `${w}px`, minHeight: `${at.h}px`, fontSize: `${Math.max(Math.min(9.5, Math.max(8, (w - 6) / (0.58 * longest(x)))), Math.min(21, w * 0.1, (w - 6) / (0.6 * (w < 70 && x.dataset.bay === 'rest' ? 5 : longest(x)))))}px` });
      fill(x, up ? 0 : Math.round(at.h), Math.round(w / 4));
      if (up) x.style.bottom = `${Math.min(h - at.y, h - x.offsetHeight - 8)}px`;   // all of it on the picture
    }
  };
  const over = (e) => {
    const x = e.type === 'pointerleave' || e.type === 'focusout' ? null : e.target.closest('[data-car-key], [data-bay], [data-car-div]');
    light(x ? x.dataset.carKey || x.dataset.bay || (bays.some((y) => y.key === `d:${x.dataset.carDiv}`) ? `d:${x.dataset.carDiv}` : '') : '');
  };
  for (const type of ['pointerover', 'pointerleave']) boards.addEventListener(type, (e) => { if (e.pointerType !== 'touch') over(e); });
  boards.addEventListener('click', (e) => { const x = !e.target.closest('a') && e.target.closest('[data-bay]'); if (x && x.dataset.bay !== near) go(x.dataset.bay); });
  for (const type of ['pointerover', 'pointerleave', 'focusin', 'focusout']) nav.addEventListener(type, over);
  // whoever drags on a name still turns the view: the wheel and a swipe up are the page's
  const say2 = (n) => (n.href ? `<a href="${n.href}" tabindex="-1" draggable="false" data-car-key="${esc(n.key)}">${esc(n.name)}</a>` : `<span data-car-key="${esc(n.key)}" title="No Space you can open">${esc(n.name)}</span>`);

  // ---- the weather: Gainesville's, unless this person picks another for fun. Forgotten when they leave. ----
  const mood = document.createElement('details');
  mood.className = 'pm-car-sky';
  const chips = (of2, label, all2) => `<div role="group" aria-label="${label}">${Object.entries(all2).map(([k, t]) => `<button type="button" data-${of2}="${k}">${t}</button>`).join('')}</div>`;
  mood.innerHTML = `<summary aria-label="Change the weather" title="Change the weather"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v1.5M3 8h1.5M4.5 4.5l1 1M11.5 4.5l-1 1"/><path d="M5.2 10A3.2 3.2 0 1 1 11 7.6"/><path d="M8.5 20h8a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 13.4 3.4 3.4 0 0 0 8.5 20Z"/></svg></summary>
    <div class="pm-car-sky-pop">${chips('hour', 'Time of day', HOURS)}${chips('air', 'Weather', AIRS)}<button type="button" data-real>Back to now</button></div>`;
  const pressed = () => mood.querySelectorAll('[data-hour], [data-air]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.hour ? shown?.hour === x.dataset.hour : shown?.air === x.dataset.air)));
  mood.addEventListener('click', (e) => {
    const x = e.target.closest('button');
    if (!x || !shown) return;
    if (x.dataset.hour) shown.hour = shown.hour === x.dataset.hour ? '' : x.dataset.hour;
    else if (x.dataset.air) shown.air = shown.air === x.dataset.air ? '' : x.dataset.air;
    else { shown.hour = shown.air = ''; mood.open = false; }
    pressed();
    shown.view.wake();
    outside();
  });
  mood.addEventListener('keydown', (e) => { if (e.key === 'Escape' && mood.open) { mood.open = false; mood.querySelector('summary').focus(); } });
  stage.addEventListener('pointerdown', (e) => { if (!mood.contains(e.target)) mood.open = false; });

  /** The light of Gainesville now; checked again every few minutes while it's shown. */
  let clock = 0;
  const outside = () => {
    clearTimeout(clock);
    const v = shown?.view, set = (w) => { if (v && !v.gone && v === shown?.view) v.sky = lookOf('now', timeOf(shown.hour), shown.air || w); };
    if (!v || !stage.isConnected && clock) return;
    set(shown.weather || null);
    weatherNow().then((w) => { if (shown && shown.view === v && JSON.stringify(w) !== JSON.stringify(shown.weather || null)) { shown.weather = w; set(w); } });
    clock = setTimeout(outside, 300000);
  };
  const put = (first) => {
    Object.assign(shown, now);
    shown.view.group(new Set());   // the Spaces may have changed since
    bays = garages(b, new Set(shown.view.areas.map((a) => a.key)));
    boards.innerHTML = bays.map((x) => `<div class="pm-bay${x.small ? ' is-small' : ''}" data-bay="${esc(x.key)}" hidden>${x.href ? `<a class="pm-bay-name" href="${x.href}" tabindex="-1" draggable="false">${esc(x.name)}</a>` : `<span class="pm-bay-name">${x.key === 'rest' ? 'Other<i> Spaces</i>' : esc(x.name)}</span><span class="pm-bay-subs">${x.names.map(say2).join('')}</span>`}</div>`).join('');
    stage.replaceChildren(shown.view.el, boards, back, mood, tip);
    shown.view.places(bays.map(({ key, name, kind, small }) => ({ key, name, kind, small: !!small })));
    shown.view.goTo('');
    if (first) stage.insertAdjacentHTML('beforeend', '<p class="pm-car-wait">Loading the 3D car…</p>');   // until the first picture
    pressed();
    shown.view.paused = false;
    shown.view.watch();
    outside();
  };
  const trouble = (text, again) => {
    all.open = true;
    stage.innerHTML = `<p class="pm-car-wait">${text} The Spaces are all in the list.</p>${again ? '<p><button type="button" class="btn btn-sm">Try again</button></p>' : ''}`;
    stage.querySelector('button')?.addEventListener('click', () => { stage.innerHTML = '<p class="pm-car-wait">Loading the 3D car…</p>'; load(); });
  };
  async function load() {
    // Asked before fetching anything: a browser that can't draw it shouldn't download it.
    const probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) return trouble('This browser can\'t show the car in 3D.', false);
    probe.getExtension('WEBGL_lose_context')?.loseContext();
    try {
      const [{ openModel }, blob] = await Promise.all([import('../../car/model.js'), file?.path === model.path ? file.blob : fetchFile(model.path)]);
      file = { path: model.path, blob };
      const mine = { path: model.path, ...now };
      mine.view = await openModel(blob, {
        onPick: (area, part, e) => mine.tap(area, e), onHover: (at, e) => mine.hover(at, e),
        plain: { cls: 'pm-car-canvas', label: 'The team\'s car in 3D, with its divisions\' garages. Every Space is also in the list below it.', fold: (found) => mine.fold(found), moved: () => mine.moved() },
      });
      if (!stage.isConnected) return mine.view.dispose();   // they've gone to another page meanwhile
      shown?.view.dispose();
      shown = mine;
      mine.view.el.addEventListener('webglcontextlost', () => { if (!mine.view.gone) { mine.view.dispose(); if (stage.contains(mine.view.el)) trouble('The 3D car stopped.', true); } });
      put(true);
    } catch { if (stage.isConnected) trouble('The 3D car didn\'t load.', true); }
  }

  if (shown && (shown.path !== model.path || shown.view.gone)) { shown.view.dispose(); shown = null; }
  if (shown) put();
  let begun = !!shown;
  // It hears once the page is on screen, and again whenever the car scrolls in or out of sight.
  new IntersectionObserver(([x], self) => {
    if (!stage.isConnected && begun) return self.disconnect();
    if (shown?.view && stage.contains(shown.view.el)) shown.view.paused = !x.isIntersecting;
    if (!x.isIntersecting || begun) return;
    begun = true;
    // On a connection set to save data it waits to be asked.
    if (navigator.connection?.saveData && file?.path !== model.path) {
      stage.innerHTML = '<p class="pm-car-wait"><button type="button" class="btn btn-sm">Show the car in 3D</button></p>';
      stage.querySelector('button').onclick = () => { stage.innerHTML = '<p class="pm-car-wait">Loading the 3D car…</p>'; load(); };
      return;
    }
    (window.requestIdleCallback || ((f) => setTimeout(f, 200)))(() => { if (stage.isConnected) load(); }, { timeout: 1500 });
  }).observe(stage);
  leave();
}

async function fetchFile(path) {
  const { data, error } = await supabase.storage.from('vault-models').download(path);
  if (error) throw error;
  return data;
}

/** Let go of the car when its page is taken away. A redraw of the same page has already moved it by then. */
let watching = false;
function leave() {
  const app = document.getElementById('app');
  if (watching || !app) return;
  watching = true;
  new MutationObserver(() => { if (shown && !shown.view.el.isConnected) { shown.view.dispose(); shown = null; } }).observe(app, { childList: true });
}
