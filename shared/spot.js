/**
 * one.solar: opening a setting at its exact spot, and the settings you used lately.
 *
 * An address may end in ?spot=<id> (shared/settings-list.js: settingHref). Every page calls arriveAtSpot() after it has drawn:
 * the part with that id (or data-spot) is brought into view and marked until the next click or key press; whatever hides it (a
 * folded part, a "⋯" menu, another tab) is opened first. The ?spot= then leaves the address, so a reload is just the page.
 */
import { SETTINGS } from './settings-list.js';

const LATELY = 'onesolar:settings-lately';   // this browser only: ids from settings-list.js, newest first

/** The settings used lately, as entries of the list. */
export function latelyUsed(max = 3) {
  try {
    const ids = JSON.parse(localStorage.getItem(LATELY) || '[]');
    return ids.map((id) => SETTINGS.find((s) => s.id === id)).filter(Boolean).slice(0, max);
  } catch {
    return [];
  }
}
export function noteSetting(id) {
  if (!SETTINGS.some((s) => s.id === id && s.group !== 'yours')) return;
  try {
    const ids = JSON.parse(localStorage.getItem(LATELY) || '[]').filter((x) => x !== id);
    localStorage.setItem(LATELY, JSON.stringify([id, ...ids].slice(0, 8)));
  } catch { /* private window: nothing is remembered */ }
}

/** The page on screen is a settings page: remember it. Pages that are more than their settings (a board) count only when opened as a setting. */
function noteThisPage(path, spot) {
  const at = `${location.pathname}#${path}`;
  const here = SETTINGS.filter((s) => at.endsWith(`/${s.href}`) || [].concat(s.spots || []).some((p) => p.href && at.endsWith(`/${p.href}`)));
  const s = here.find((x) => spot && (x.spot === spot || x.spots?.some((p) => p.spot === spot)))
    || (/\/(admin|settings|setup|kinds|templates|rubrics|questions|assign|edit-budgets)(\/|$)/.test(path) && here.find((x) => !x.spot));
  if (s) noteSetting(s.id);
}

const byName = (root, name) => root.querySelector(`[data-spot="${CSS.escape(name)}"], #${CSS.escape(name)}`);
let unmark = () => {};

/** Bring a part of the page into view and mark it. */
export function markSpot(target) {
  unmark();
  for (let d = target.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
  // the whole row, card or line the control belongs to
  const box = target.closest('[data-spot-box], .set-row') || (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) ? target.closest('.field, .rule-toggle, label') : null) || target;
  box.classList.add('os-spot');
  const inMenu = target.closest('.head-more-pop');
  const show = () => box.scrollIntoView({ block: box.offsetHeight > innerHeight * 0.7 ? 'start' : 'center' });
  if (!inMenu) show();   // (scrolling closes a menu)
  const focusable = target.matches('input, select, textarea, button, a[href], summary') ? target : box;
  if (focusable === box && !box.hasAttribute('tabindex') && !box.matches('input, select, textarea, button, a[href]')) box.tabIndex = -1;
  focusable.focus({ preventScroll: true });
  const stop = new AbortController();
  unmark = () => (stop.abort(), box.classList.remove('os-spot'), (unmark = () => {}));
  // Parts above it can still be loading, so it's brought back into view, unless they started looking around themselves.
  let theirs = false;
  for (const type of ['wheel', 'touchmove']) document.addEventListener(type, () => (theirs = true), { signal: stop.signal, passive: true });
  if (!inMenu) for (const ms of [250, 700, 1500]) setTimeout(() => !theirs && !stop.signal.aborted && show(), ms);
  setTimeout(() => {
    for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => unmark(), { signal: stop.signal, capture: true });
  }, 400);
}

/** After a page has drawn: remember it if it's a settings page, and go to the spot its address names. */
export function arriveAtSpot(root = document) {
  const [path, query = ''] = (location.hash.replace(/^#/, '') || '').split('?');
  const q = new URLSearchParams(query);
  const spot = q.get('spot');
  noteThisPage(path, spot);
  if (!spot) return;
  q.delete('spot');
  history.replaceState(history.state, '', `${location.pathname}${location.search}#${path}${q.size ? `?${q}` : ''}`);
  const address = location.href;
  const started = Date.now();
  const look = () => {
    if (location.href !== address) return;   // they've gone on
    const tab = spot.startsWith('tab-') && root.querySelector(`[data-tab="${CSS.escape(spot.slice(4))}"]`);
    const target = tab || byName(root, spot);
    if (target && !target.closest('[hidden]')) {
      if (tab) (tab.click(), root.querySelector(`[data-tab="${CSS.escape(spot.slice(4))}"]`)?.setAttribute('data-spot', spot));
      if (target.hasAttribute?.('data-spot-press')) return target.click();   // a "⋯" entry that opens the settings themselves
      return markSpot(target.isConnected ? target : byName(root, spot) || target);
    }
    if (Date.now() - started < 5000) setTimeout(look, 120);   // parts of a page can load after it
  };
  setTimeout(look);   // after the page's own finishing touches (Admin's menu moves to the side)
}
