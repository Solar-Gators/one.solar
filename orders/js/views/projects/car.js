/**
 * The first thing on Workbench: the team's car on the track, and across it a garage for each of the car's divisions with its name over
 * the door. Point at a garage and its whole division lights up on the car; click it and its subsystems are listed under the name: point
 * at one and its parts light up, click it, or a part of the car, and its Space opens. The names are also buttons, for the keyboard and
 * for screen readers, and every Space is an ordinary link in the list under the picture. The car itself is ../../car/model.js, which
 * PLM Vault uses too; its file and 3D library are only fetched once the page is drawn and the car is in sight. Members may read that
 * one file and nothing else of the Vault (140).
 */
import { esc } from '../../ui.js';
import { supabase } from '../../supabase.js';
import { carFile, dropCarFile, carKept, carPicture, keepCarPicture } from '../../../../shared/car-file.js';
import { draftOwner, signedOutOnPurpose } from '../../../../shared/drafts.js';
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
const SMALL = 4;   // the most small bays; with more Spaces than that, the last one holds the names of the rest
/** The Space where parts are made (Build), by its key: a key is given once and can't change, so it may be called anything. */
const MAKE = 'MAKE';
const smallKind = (b, p) => (p.key === MAKE ? 'printing' : kindOf(b.subsystemById.get(p.subsystem_id)?.name || p.name));

/**
 * The garages. The car's divisions are those with a subsystem on it (onCar: their ids); each lists all its subsystems, and Spaces of its
 * own. Beside them a small bay for a Space with no division, and for one that has a building of its own kind (inspection, printing);
 * those two kinds go first when there isn't room for all. A Space someone can't see has none.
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
  const own = ({ kind }) => ['inspection', 'printing'].includes(kind), alone = groups(b).flatMap(([, list]) => list).filter((p) => !big.some((d) => d.id === divOf(b, p))).map((p) => ({ p, kind: smallKind(b, p) }));
  const could = alone.filter((x) => !divOf(b, x.p) || own(x)), room = could.length === alone.length && alone.length <= SMALL ? SMALL : SMALL - 1;
  const first = new Set([...could.filter(own), ...could.filter((x) => !own(x))].slice(0, room)), beside = could.filter((x) => first.has(x));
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
    ${drawn ? `<div class="pm-car-stage" data-car><p class="pm-car-wait">Loading the 3D car…</p></div>
      <p class="pm-car-how">${touch ? 'Tap a division or a part of the car' : 'Click a division, or a part of the car. Drag to look around, Ctrl + wheel to zoom.'}</p>` : ''}
    ${drawn ? `<details class="pm-car-all"${openList() ? ' open' : ''}><summary>All Spaces</summary>` : ''}<nav class="pm-car-list" aria-label="Spaces">${list.length ? list.map(([name, spaces, id]) => `<div>${name ? `<h2${id ? ` data-car-div="${esc(id)}"` : ''}>${esc(name)}</h2>` : ''}<ul>${spaces.map((p) => `<li><a href="${projectHref(p.key)}" data-car-key="${esc(p.subsystem_id || `space:${p.id}`)}">${esc(p.name)}</a></li>`).join('')}</ul></div>`).join('')
      : '<p class="muted">There are no Spaces you can open yet.</p>'}</nav>${drawn ? '</details>' : ''}</section>`;
}

/** Bring the car to the page just made. el may not be on screen yet. */
export function bindCar(el, b, model) {
  const stage = el.querySelector('[data-car]');
  if (!stage) return;
  const known = { links: model.parts, subsystems: b.subsystems, divisions: b.divisions };
  let bays = [], held = '', last = null, menu = null;   // held: the garage whose list is open (menu), lit until it closes. last: where the mouse is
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
      if (area?.place) return light(area.key);
      if (!area) return light('');
      const v = shown?.view, through = at.cover && !area.quiet && !v?.lifts;   // behind a panel that doesn't open: seen through it
      v?.show(through ? area.key : '');
      mark(area.key);
    },
    tap: (area, e) => {
      const bay = area?.place && bays.find((x) => x.key === area.key), href = bay ? bay.href : area && !area.quiet && projectHref(spaceOf(b, area.key)?.key);
      list(bay && !href && bay.key !== held ? bay.key : '');
      if (href) location.hash = href;
      else if (!bay) say(area, e);
    },
    moved: () => { follow(); unveil(); const wait = stage.querySelector('.pm-car-wait'); if (!wait) return; wait.remove(); if (last && stage.matches(':hover')) shown.view.see(last); },
  };
  // ---- the picture they saw last, until the car itself is there with its garages ----
  let still = null, since = 0;
  const cover = async () => {
    const blob = await carPicture(model.path, draftOwner());
    if (!blob || !stage.isConnected || !stage.querySelector('.pm-car-wait') || still) return;
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode().catch(() => {});
    URL.revokeObjectURL(img.src);
    if (!img.naturalWidth || !stage.isConnected || !stage.querySelector('.pm-car-wait')) return;
    still = img;
    img.className = 'pm-car-still';
    img.alt = '';
    const c = stage.querySelector('.pm-car-canvas');
    if (c) c.after(img); else stage.prepend(img);
  };
  const unveil = () => {
    since ||= performance.now();
    if (still && (shown?.view.standing || performance.now() - since > 5000)) {
      const img = still;
      still = null;
      img.classList.add('is-gone');
      setTimeout(() => img.remove(), 450);
    }
    if (shown && !shown.kept && shown.view.standing) { shown.kept = 1; setTimeout(keep, 3000, shown, 5); }
  };
  /** Keep a picture for the next time: the whole of it, as it is now, with nothing pointed at. */
  const keep = async (mine, tries) => {
    if (mine !== shown || mine.view.gone) return;
    const who = draftOwner(), blob = !mine.held && !mine.hour && !mine.air && stage.isConnected ? await mine.view.picture() : null;
    if (blob) keepCarPicture(mine.path, who, blob, () => draftOwner() === who && !signedOutOnPurpose());
    else if (tries) setTimeout(keep, 5000, mine, tries - 1);
  };
  const nav = el.querySelector('.pm-car-list'), all = el.querySelector('.pm-car-all');
  all.querySelector('summary').addEventListener('click', () => { if (!all.open) requestAnimationFrame(() => nav.scrollIntoView({ block: 'nearest' })); try { localStorage.setItem('pm-car-list', all.open ? '' : '1'); } catch { /* not remembered */ } });
  const homeOf = (key) => bays.find((x) => x.key === key) || bays.find((x) => x.names.some((n) => n.key === key));
  /** Its garage, and its name in both lists. */
  const mark = (key) => {
    shown?.view?.markPlace(homeOf(key)?.key || '');
    for (const a of [...nav.querySelectorAll('[data-car-key]'), ...(menu?.querySelectorAll('[data-car-key]') || [])]) a.classList.toggle('is-on', !!key && a.dataset.carKey === key);
  };
  /** Light up a garage with its whole division on the car, or one subsystem: '' for the open list's, or nothing. */
  const light = (key) => {
    const v = shown?.view, k = key || held, bay = bays.find((x) => x.key === k);
    if (!v) return;
    v.wake();
    if (bay) v.showSome(bay.names.map((n) => n.key)); else v.show(k);
    mark(k);
  };

  // ---- the names over the doors as buttons, exactly where they're painted (a mouse or a finger uses the picture), and the list under one ----
  const doors = document.createElement('div');
  doors.className = 'pm-car-doors';
  const doorOf = (key) => [...doors.querySelectorAll('[data-door]')].find((x) => x.dataset.door === key);
  const put2 = (x, at) => { const now2 = Object.entries(at).map(([k, n]) => `${k}:${Math.round(n)}px`).join(';'); if (x.style.cssText !== now2 && x.at !== now2) { x.at = now2; x.style.cssText = now2; } };
  /** Everything over the picture goes where the picture is now, and stays inside it. */
  const follow = () => {
    const v = shown?.view, w = stage.clientWidth, h = stage.clientHeight, inside = (x, size, all2) => Math.max(8, Math.min(x, all2 - size - 8));
    if (!v || v.gone || !w) return;
    for (const d of doors.querySelectorAll('[data-door]')) {
      const b2 = v.board(d.dataset.door);
      if (!b2) continue;
      const wide = Math.min(b2.w, w - 16), high = Math.min(b2.bottom - b2.top, h - 16);
      put2(d, { left: inside(b2.x - wide / 2, wide, w), top: inside(b2.top, high, h), width: wide, height: high });
      if (d.dataset.door === held && menu) put2(menu, { left: inside(b2.x - menu.offsetWidth / 2, menu.offsetWidth, w), top: inside(b2.bottom + 6, menu.offsetHeight, h) });
    }
    if (whole.hidden !== v.whole) { if (v.whole && document.activeElement === whole) nearer.focus({ preventScroll: true }); whole.hidden = v.whole; }
  };
  const escape = (e) => {
    if (!stage.isConnected) return document.removeEventListener('keydown', escape);
    if (e.key !== 'Escape' || !held || mood.open) return;
    const back = menu.contains(document.activeElement) && doorOf(held);
    list('');
    back?.focus?.({ preventScroll: true });
  };
  const elsewhere = (e) => { if (!stage.isConnected) return document.removeEventListener('pointerdown', elsewhere, true); if (held && !e.target.closest?.('.pm-car-menu, .pm-car-canvas, .pm-car-zoom')) list(''); };
  /** Open the list under one name, or close it (''). */
  const list = (key) => {
    const bay = bays.find((x) => x.key === key && !x.href);
    menu?.remove();
    menu = null;
    held = bay ? key : '';
    if (shown) shown.held = held;
    doors.querySelectorAll('button').forEach((x) => x.setAttribute('aria-expanded', String(x.dataset.door === held)));
    document.removeEventListener('keydown', escape);
    document.removeEventListener('pointerdown', elsewhere, true);
    if (bay) {
      tip.hidden = true;
      menu = document.createElement('ul');
      menu.className = `pm-car-menu${bay.names.length > 3 ? ' is-long' : ''}`;
      menu.setAttribute('aria-label', bay.name.trim());
      menu.innerHTML = bay.names.map((n) => `<li>${n.href ? `<a href="${n.href}" data-car-key="${esc(n.key)}">${esc(n.name)}</a>` : `<span data-car-key="${esc(n.key)}">${esc(n.name)}<small>No Space you can open</small></span>`}</li>`).join('');
      doorOf(key).after(menu);
      document.addEventListener('keydown', escape);
      document.addEventListener('pointerdown', elsewhere, true);
      follow();
    }
    light('');
  };
  doors.addEventListener('click', (e) => { const x = e.target.closest('button[data-door]'); if (x) list(x.dataset.door === held ? '' : x.dataset.door); });
  // the keyboard on a name that's out of the picture: back to the whole of it
  doors.addEventListener('focusin', (e) => {
    const b2 = e.target.matches('[data-door]:focus-visible') && shown?.view.board(e.target.dataset.door);
    if (b2 && (b2.x < 0 || b2.x > stage.clientWidth || b2.bottom < 0 || b2.top > stage.clientHeight)) shown.view.home();
  });

  // ---- zoom: these buttons, two fingers (car/model.js), or the wheel with Ctrl. The wheel alone is the page's. ----
  const tools = document.createElement('div');
  tools.className = 'pm-car-zoom';
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', 'Zoom');
  tools.innerHTML = '<button type="button" data-whole hidden>Whole picture</button><button type="button" data-zoom="1.45" aria-label="Zoom in" title="Zoom in">+</button><button type="button" data-zoom="0.69" aria-label="Zoom out" title="Zoom out">−</button>';
  const whole = tools.querySelector('[data-whole]'), nearer = tools.querySelector('[data-zoom]');
  const how = el.querySelector('.pm-car-how'), learned = () => { how.hidden = true; if (shown) shown.learned = true; };
  tools.addEventListener('click', (e) => { const x = e.target.closest('button'), v = shown?.view; if (!x || !v) return; learned(); v.wake(); if (x === whole) v.home(); else v.zoom(Number(x.dataset.zoom)); });
  stage.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey) || !shown) return;
    e.preventDefault();
    learned();
    const by = e.deltaY * (e.deltaMode ? 16 : 1);
    shown.view.zoom(Math.exp(-Math.max(-25, Math.min(25, by)) * 0.01), e.clientX, e.clientY);
  }, { passive: false });
  stage.addEventListener('pointerdown', learned);
  stage.addEventListener('pointermove', (e) => { last = e.pointerType === 'touch' ? null : e; });

  const over = (e) => {
    const x = e.type === 'pointerleave' || e.type === 'focusout' ? null : e.target.closest('[data-car-key], [data-car-div], [data-door]');
    light(x ? x.dataset.carKey || x.dataset.door || (bays.some((y) => y.key === `d:${x.dataset.carDiv}`) ? `d:${x.dataset.carDiv}` : '') : '');
  };
  for (const type of ['pointerover', 'pointerleave', 'focusin', 'focusout']) for (const part of [nav, doors]) part.addEventListener(type, (e) => { if (e.pointerType !== 'touch') over(e); });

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
  /** The picture goes from under what's above it down to a strip of the window, where My work begins (projects.css). */
  const part = stage.closest('.pm-car'), room = () => { if (stage.isConnected) part.style.setProperty('--car-top', `${Math.round(stage.getBoundingClientRect().top + scrollY)}px`); else if (shown) seen.disconnect(); };
  const seen = new ResizeObserver(() => requestAnimationFrame(room));
  seen.observe(stage);
  const put = (first) => {
    Object.assign(shown, now);
    stage.car = shown.view;
    shown.view.group(new Set());   // the Spaces may have changed since
    bays = garages(b, new Set(shown.view.areas.map((a) => a.key)));
    doors.innerHTML = bays.map((x) => (x.href ? `<a href="${x.href}" data-door="${esc(x.key)}">${esc(x.name.trim())}</a>` : `<button type="button" data-door="${esc(x.key)}" aria-expanded="false">${esc(x.name.trim())}</button>`)).join('');
    stage.replaceChildren(shown.view.el, ...(still ? [still] : []), doors, tools, mood, tip);
    shown.view.places(bays.map(({ key, name, kind, small }) => ({ key, name: name.trim(), kind, small: !!small })));
    how.hidden = !!shown.learned;
    part.classList.remove('is-off');
    if (shown.held) list(shown.held);
    if (first) stage.insertAdjacentHTML('beforeend', '<p class="pm-car-wait">Loading the 3D car…</p>');   // until the first picture
    pressed();
    shown.view.paused = false;
    shown.view.watch();
    outside();
  };
  const trouble = (text, again) => {
    still = null;
    all.open = true;
    list('');
    part.classList.add('is-off');
    stage.innerHTML = `<p class="pm-car-wait">${text} The Spaces are all in the list.</p>${again ? '<p><button type="button" class="btn btn-sm">Try again</button></p>' : ''}`;
    stage.querySelector('button')?.addEventListener('click', () => { stage.innerHTML = '<p class="pm-car-wait">Loading the 3D car…</p>'; load(); });
  };
  async function load() {
    // Asked before fetching anything: a browser that can't draw it shouldn't download it.
    const probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) return trouble('This browser can\'t show the car in 3D.', false);
    probe.getExtension('WEBGL_lose_context')?.loseContext();
    try {
      let [{ openModel }, blob] = await Promise.all([import('../../car/model.js'), file?.path === model.path ? file.blob : fetchFile(model.path)]);
      file = { path: model.path, blob };
      const mine = { path: model.path, ...now };
      const show = () => openModel(blob, {
        onPick: (area, part, e) => mine.tap(area, e), onHover: (at, e) => mine.hover(at, e),
        plain: { cls: 'pm-car-canvas', label: 'The team\'s car in 3D, with a garage for each division. Every Space is also in the list below it.', fold: (found) => mine.fold(found), moved: () => mine.moved() },
      });
      mine.view = await show().catch(async (e) => {
        if (!e?.unreadable) throw e;
        await dropCarFile();   // a kept file that can't be read: once more, from the start
        blob = await fetchFile(model.path);
        file = { path: model.path, blob };
        return show();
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
  if (!shown) cover();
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
    (window.requestIdleCallback || ((f) => setTimeout(f, 200)))(() => { if (stage.isConnected) load(); }, { timeout: 400 });
  }).observe(stage);
  leave();
}

/** While the page's lists are still coming: get the car's code (when a car was here before) and its file. asked: what pm.carModel() promises. */
export function carAhead(asked) {
  if (shown || !canDraw() || navigator.connection?.saveData) return asked;
  const code = () => import('../../car/model.js').then((m) => m.ahead()).catch(() => {});
  carKept().then((kept) => { if (kept) code(); });
  asked.then((model) => { if (model?.path) { code(); fetchFile(model.path).catch(() => {}); } }, () => {});
  return asked;
}

let coming = null;   // { path, who, file }: one download, however many ask
/** The model's file: the one this browser kept, or downloaded. */
function fetchFile(path) {
  const who = draftOwner();
  if (coming?.path === path && coming.who === who) return coming.file;
  const mine = coming = { path, who, file: getFile(path, who) };
  mine.file.then((blob) => { file = { path, blob }; }, () => {}).then(() => { if (coming === mine) coming = null; });
  return mine.file;
}
function getFile(path, who) {
  return carFile(path, who, async () => {
    const { data, error } = await supabase.storage.from('vault-models').download(path);
    if (error) throw error;
    return data;
  }, () => draftOwner() === who && !signedOutOnPurpose());
}

/** Let go of the car when its page is taken away. A redraw of the same page has already moved it by then. */
let watching = false;
function leave() {
  const app = document.getElementById('app');
  if (watching || !app) return;
  watching = true;
  new MutationObserver(() => { if (shown && !shown.view.el.isConnected) { shown.view.dispose(); shown = null; } }).observe(app, { childList: true });
}
