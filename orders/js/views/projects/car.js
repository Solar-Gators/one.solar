/**
 * The 3D car at the top of Workbench's first page: click a subsystem, go to its Space. Beside it, the same as ordinary links, there
 * at once and for every Space. The car itself is ../../car/model.js, which PLM Vault uses too; its file and 3D library are only
 * fetched once the page is drawn and the car is in sight. Members may read that one file and nothing else of the Vault (133).
 */
import { esc } from '../../ui.js';
import { supabase } from '../../supabase.js';
import { bySubsystem, subsystemOf } from '../../car/areas.js';
import { projectHref } from './kit.js';

let shown = null;   // { path, view, tap, hover, fold }: the car that's open, kept while the page redraws itself
let file = null;    // { path, blob }: so coming back doesn't fetch it again

/** The Spaces a person can see, by division, in the team's order. */
function spacesOf(b) {
  const divs = b.divisions.filter((d) => !d.archived_at), order = new Map(b.subsystems.map((s, i) => [s.id, i]));
  const divOf = (p) => p.division_id || b.subsystemById.get(p.subsystem_id)?.division_id || null;
  const live = b.projects.filter((p) => !p.archived_at).sort((x, y) => (order.get(x.subsystem_id) ?? 1e6) - (order.get(y.subsystem_id) ?? 1e6) || x.name.localeCompare(y.name));
  const groups = divs.map((d) => [d.name, live.filter((p) => divOf(p) === d.id)]);
  groups.push([divs.length ? 'Other' : '', live.filter((p) => !divs.some((d) => d.id === divOf(p)))]);
  return groups.filter(([, list]) => list.length);
}
const canDraw = () => typeof WebGL2RenderingContext !== 'undefined';

/** model: from pm.carModel(), or null when there is none to show (then there is only the list). */
export function carPart(b, model) {
  const groups = spacesOf(b);
  if (!groups.length && !model) return '';
  const drawn = model && canDraw(), touch = matchMedia('(hover: none)').matches;
  return `<section class="pm-car${drawn ? '' : ' is-list'}" aria-label="Spaces by subsystem">
    ${drawn ? `<div class="pm-car-side"><div class="pm-car-stage" data-car><p class="pm-car-wait">Loading the 3D car…</p></div>
      <p class="pm-car-how">${touch ? 'Tap a part to open its Space. Swipe sideways to turn.' : 'Click a part of the car to open its Space. Drag to turn it.'}</p></div>` : ''}
    <nav class="pm-car-list" aria-label="Spaces">${groups.length ? groups.map(([name, list]) => `<div>${name ? `<h2>${esc(name)}</h2>` : ''}<ul>${list.map((p) => `<li><a href="${projectHref(p.key)}"${p.subsystem_id ? ` data-car-sub="${esc(p.subsystem_id)}"` : ''}>${esc(p.name)}</a></li>`).join('')}</ul></div>`).join('')
      : '<p class="muted">There are no Spaces you can open yet.</p>'}</nav></section>`;
}

/** Bring the car to the page just made. el may not be on screen yet. */
export function bindCar(el, b, model) {
  const stage = el.querySelector('[data-car]');
  if (!stage) return;
  const spaceOf = (sub) => b.projects.filter((p) => !p.archived_at && p.subsystem_id === sub).sort((x, y) => (x.created_at < y.created_at ? -1 : 1))[0];
  const known = { links: model.parts, subsystems: b.subsystems, divisions: b.divisions };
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
      return s ? { id: s.id, name: s.name, quiet: !spaceOf(s.id) } : at.path.length > 1 ? { id: at.key, name: at.path[1], quiet: true } : null;
    }),
    hover: (at, e) => {
      say(at?.area, e, at?.cover);
      shown?.view?.show(at?.cover && !at.area.quiet ? at.area.key : '');   // behind a panel: seen through it
      mark(at?.area);
    },
    tap: (area, e) => {
      const space = area && !area.quiet && spaceOf(area.key);
      if (space) location.hash = projectHref(space.key);
      else say(area, e);
    },
  };
  const links = [...el.querySelectorAll('[data-car-sub]')];
  const mark = (area) => links.forEach((a) => a.classList.toggle('is-on', a.dataset.carSub === area?.key));
  const point = (e) => shown?.view?.show(e.type === 'pointerleave' || e.type === 'focusout' ? '' : e.target.closest?.('[data-car-sub]')?.dataset.carSub || '');
  const list = el.querySelector('.pm-car-list');
  for (const type of ['pointerover', 'pointerleave', 'focusin', 'focusout']) list.addEventListener(type, point);

  const put = () => {
    Object.assign(shown, now);
    shown.view.group(new Set());   // the Spaces may have changed since
    stage.replaceChildren(shown.view.el, tip);
    shown.view.paused = false;
    shown.view.watch();
  };
  const trouble = (text, again) => {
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
        plain: { cls: 'pm-car-canvas', label: 'The team\'s car in 3D. Every Space is also in the list next to it.', fold: (found) => mine.fold(found) },
      });
      if (!stage.isConnected) return mine.view.dispose();   // they've gone to another page meanwhile
      shown?.view.dispose();
      shown = mine;
      mine.view.el.addEventListener('webglcontextlost', () => { if (!mine.view.gone) { mine.view.dispose(); if (stage.contains(mine.view.el)) trouble('The 3D car stopped.', true); } });
      put();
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
