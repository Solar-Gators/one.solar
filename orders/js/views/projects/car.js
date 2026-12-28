/**
 * The first thing on Workbench: the team's car on the track, and across it a garage for each of the car's divisions with its name and
 * its subsystems painted on the board. Point at a garage and its whole division lights up on the car; click a subsystem, there or on
 * the car, and its Space opens. Under it the same as ordinary links, there at once and for every Space: folded up while the picture
 * works, or always open where the picture is too small to read the subsystems on the boards. The car itself is ../../car/model.js, which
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
    const names = subs.filter((s) => s.division_id === d.id).map((s) => ({ key: s.id, name: s.name, href: link(spaceOf(b, s.id)) })).map((n) => ({ ...n, quiet: !n.href }));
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
      <p class="pm-car-how">${touch ? 'Tap a part of the car, or a name, to open its Space.' : 'Click a subsystem, on the car or its garage, to open its Space. Drag to look around.'}</p></div>` : ''}
    ${drawn ? `<details class="pm-car-all"${openList() ? ' open' : ''}><summary>All Spaces as a list</summary>` : ''}<nav class="pm-car-list" aria-label="Spaces">${list.length ? list.map(([name, spaces, id]) => `<div>${name ? `<h2>${id ? `<button type="button" data-car-div="${esc(id)}">${esc(name)}</button>` : esc(name)}</h2>` : ''}<ul>${spaces.map((p) => `<li><a href="${projectHref(p.key)}" data-car-key="${esc(p.subsystem_id || `space:${p.id}`)}">${esc(p.name)}</a></li>`).join('')}</ul></div>`).join('')
      : '<p class="muted">There are no Spaces you can open yet.</p>'}</nav>${drawn ? '</details>' : ''}</section>`;
}

/** Bring the car to the page just made. el may not be on screen yet. */
export function bindCar(el, b, model) {
  const stage = el.querySelector('[data-car]');
  if (!stage) return;
  const known = { links: model.parts, subsystems: b.subsystems, divisions: b.divisions };
  let bays = [], held = '', last = null;   // held: the garage someone clicked, lit until they click elsewhere. last: where the mouse is
  const tip = document.createElement('div');
  tip.className = 'pm-car-tip';
  tip.setAttribute('role', 'status');
  tip.hidden = true;
  /** Name what's under the mouse. A hidden Space and no Space read the same: this page can't tell them apart. */
  const say = (area, e, cover) => {
    tip.hidden = !area;
    if (!area) return;
    const note = area.quiet ? 'No Space you can open' : cover ? 'Under this panel. Click to open its Space' : 'Click to open its Space';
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
      say(area?.place && !area.quiet ? null : area, e, at?.cover);
      if (area?.place) return light(area.key, area.bay);
      if (!area) return light('');
      const v = shown?.view, through = at.cover && !area.quiet && !v?.lifts;   // behind a panel that doesn't open: seen through it
      v?.show(through ? area.key : '');
      mark(area.key);
    },
    tap: (area, e) => {
      const bay = area?.place && bays.find((x) => x.key === area.key), name = area?.bay && bays.find((x) => x.key === area.bay)?.names.find((n) => n.key === area.key);
      const href = bay ? bay.href : name ? name.href : area && !area.quiet && projectHref(spaceOf(b, area.key)?.key);
      if (bay?.key === 'rest') return others();
      hold(bay && !href && bay.key !== held ? bay.key : '');
      if (href) location.hash = href;
      else say(area, e);
    },
    moved: () => { const wait = stage.querySelector('.pm-car-wait'); if (!wait) return; wait.remove(); if (last && stage.matches(':hover')) shown.view.see(last); },
  };
  const nav = el.querySelector('.pm-car-list'), all = el.querySelector('.pm-car-all');
  all.querySelector('summary').addEventListener('click', () => { try { localStorage.setItem('pm-car-list', all.open ? '' : '1'); } catch { /* not remembered */ } });
  const homeOf = (key) => bays.find((x) => x.key === key) || bays.find((x) => x.names.some((n) => n.key === key));
  /** Its name, on the board and in the list. */
  const mark = (key, home = homeOf(key), whole = '') => {
    shown?.view?.markPlace(whole, key && key !== home?.key ? key : '');
    nav.querySelectorAll('[data-car-key]').forEach((a) => a.classList.toggle('is-on', !!key && a.dataset.carKey === key));
  };
  /** Light up a garage with its whole division on the car, or one subsystem: '' for what's held, or nothing. */
  const light = (key, home = '') => {
    const v = shown?.view, k = key || held, bay = bays.find((x) => x.key === k);
    if (!v) return;
    v.wake();
    if (bay) v.showSome(bay.names.map((n) => n.key)); else v.show(k);
    mark(k, bays.find((x) => x.key === home) || homeOf(k), bay ? bay.key : '');
  };
  /** Keep a division lit: for a finger, and to look around with it lit. */
  const hold = (key) => {
    if (key === held) return;
    held = key;
    nav.querySelectorAll('[data-car-div]').forEach((x) => x.setAttribute('aria-pressed', String(`d:${x.dataset.carDiv}` === held)));
    light('');
  };
  /** Every Space without a garage is in the list. */
  const others = () => {
    all.open = true;
    const first = nav.querySelector(`[href="${CSS.escape(bays.find((x) => x.key === 'rest').names[0].href)}"]`) || nav.querySelector('a');
    first.focus({ preventScroll: true });
    first.scrollIntoView({ block: 'nearest' });
  };
  stage.addEventListener('pointermove', (e) => { last = e.pointerType === 'touch' ? null : e; });

  const over = (e) => {
    const x = e.type === 'pointerleave' || e.type === 'focusout' ? null : e.target.closest('[data-car-key], [data-car-div]');
    light(x ? x.dataset.carKey || (bays.some((y) => y.key === `d:${x.dataset.carDiv}`) ? `d:${x.dataset.carDiv}` : '') : '');
  };
  for (const type of ['pointerover', 'pointerleave', 'focusin', 'focusout']) nav.addEventListener(type, (e) => { if (e.pointerType !== 'touch') over(e); });
  nav.addEventListener('click', (e) => { const x = e.target.closest('[data-car-div]'), key = x && `d:${x.dataset.carDiv}`; if (x) hold(key === held || !bays.some((y) => y.key === key) ? '' : key); });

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
  /** Too small a picture to read the subsystems on the boards: then they're always there under it. */
  const fits = () => {
    const v = shown?.view, part = stage.closest('.pm-car');
    if (!v || v.gone || !part || part.classList.contains('is-strip') === !v.named) return;
    part.classList.toggle('is-strip', !v.named);
    all.open = !v.named || openList();
  };
  new ResizeObserver((_, self) => { if (stage.isConnected) requestAnimationFrame(fits); else if (shown) self.disconnect(); }).observe(stage);
  const put = (first) => {
    Object.assign(shown, now);
    shown.view.group(new Set());   // the Spaces may have changed since
    bays = garages(b, new Set(shown.view.areas.map((a) => a.key)));
    stage.replaceChildren(shown.view.el, mood, tip);
    shown.view.places(bays.map(({ key, name, kind, small, names }) => ({ key, name, kind, small: !!small, names: names.map((n) => ({ key: n.key, name: n.name, quiet: !n.href })) })));
    fits();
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
      mine.view = stage.car = await openModel(blob, {
        onPick: (area, part, e) => mine.tap(area, e), onHover: (at, e) => mine.hover(at, e),
        plain: { cls: 'pm-car-canvas', label: 'The team\'s car in 3D, with its divisions\' garages and their subsystems. Every Space is also in the list below it.', fold: (found) => mine.fold(found), moved: () => mine.moved() },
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
