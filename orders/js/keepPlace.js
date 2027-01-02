/**
 * An action doesn't mean the person is finished, so a page never throws them to another place by itself:
 *   - drawn again after a save, it keeps its scroll, the sections they opened or closed, and the button that had the
 *     keyboard (keepSections here; half-typed text: keepTyping.js);
 *   - Back and Forward return to the same spot on a page, also from another app; a link opens a page at its top.
 *   - Back with a pop-up open closes only that (asking first if it's half filled in: shared/half-filled.js).
 * Each entry in the browser's history gets a key in history.state; how far down it was is kept per key, in this tab.
 */
import { closeAsking, topDialog } from '../../shared/half-filled.js';
import { isLocked } from '../../shared/person-lock.js';

const STORE = 'onesolar:places';
const MENUS = '.head-more, .ev-more, .new-menu, .list-filter, .list-display, .view-menu, .pm-pop, .pm-more, .pm-multi, .pm-create-more';
const newKey = () => Math.random().toString(36).slice(2, 10);

let spots = {};
let key = null;
let made = 0;
let release = 0;
let stepper = null, drawn = null;

/** `fn(state)`: Back or Forward between two entries of the same page (the panel beside a list open, or not: peek.js). Null: not its step. True if it set the
 *  address itself. `shown()`: a page was just drawn. */
export const onStep = (fn, shown) => ([stepper, drawn] = [fn, shown]);

/** A pop-up is open on this page (a question by itself isn't one: Back takes that away with the page). */
const poppedUp = () => !isLocked() && !!document.querySelector('dialog[open]:not(.ask-dialog)');

const save = () => {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(Object.fromEntries(Object.entries(spots).slice(-60))));
  } catch { /* private window: Back starts at the top after another app */ }
};

/** The history entry on screen now. True: they've been here before (Back, Forward, a reload). */
function arrive() {
  const known = history.state?.place;
  made = history.state?.made || Date.now();   // later in the history is made later: that's which way Back went
  if (known) return (key = known), true;
  key = newKey();
  history.replaceState({ ...history.state, place: key, made }, '');
  return false;
}

/** Room for the scroll while parts of a page (a chart, files) are still loading, and what comes in above doesn't push it down. A moment later the page is as ever. */
function room(height) {
  const app = document.getElementById('app') || document.querySelector('main');   // (Today and Solar Evals have their own page code)
  const { style } = document.documentElement;
  app.style.minHeight = `${Math.ceil(height)}px`;
  style.overflowAnchor = 'none';
  clearTimeout(release);
  release = setTimeout(() => (app.style.minHeight = style.overflowAnchor = ''), 1500);
}

/**
 * The router's side: startPlaces() once, here() before each drawing, heard() when the address changed, moved() when that page is going to be drawn,
 * shown() when it's on screen, stayed() when this page isn't left after all.
 */
export function startPlaces() {
  try {
    spots = JSON.parse(sessionStorage.getItem(STORE) || '{}') || {};
  } catch { /* as above */ }
  history.scrollRestoration = 'manual';   // the browser would scroll the old page, before the new one is there
  let back = arrive();
  let moving = true;   // on the way to another page: what scrolls now isn't the person
  let sameAddress = 0;
  let away = false;     // …and that page isn't drawn yet
  const stayed = () => (moving = away = false);
  addEventListener('scroll', () => {
    if (!moving) spots[key] = Math.round(window.scrollY);
  }, { passive: true });
  addEventListener('pagehide', save);
  // Back or Forward stayed on this page: { placed: its address is right }. Two quick ones can both come before the first hashchange.
  let step = null;
  let home = null;      // a pop-up was open: on the way back to the page it's on, { key, made }
  addEventListener('popstate', () => {   // just before the hashchange (there's none for a link to this same address)
    const was = { key, made };
    back = arrive();
    if (back && !away && (home || (was.key !== key && poppedUp()))) {
      const first = !home;
      home ||= was;
      step = { placed: true };
      moving = false;
      if (key === home.key) home = null;
      else history.go(home.made > made ? 1 : -1);
      if (first) closeAsking(topDialog());
      return;
    }
    home = null;
    away ||= was.key !== key;
    const placed = away ? null : stepper?.(history.state) ?? null;   // null: a step the page made itself (the Scope Map's panel), so the page is drawn
    step = placed === null ? null : { placed };
    moving = !step;
    clearTimeout(sameAddress);
    if (!step) sameAddress = setTimeout(stayed, 100);
  });
  addEventListener('hashchange', (e) => {   // before anyone else hears it: this page isn't left, and keeps the filters it has now
    if (!step || !e.isTrusted || history.state?.place !== key) return;
    if (!step.placed) history.replaceState(history.state, '', e.oldURL);
    e.stopImmediatePropagation();
  }, true);
  return {
    here() {   // Finances changes the address itself, without a hashchange: that's a new entry too
      if (history.state?.place === key) return;
      arrive();
      spots[key] = Math.round(window.scrollY);
    },
    heard: () => clearTimeout(sameAddress),
    stayed,
    moved: () => back || window.scrollTo(0, 0),
    shown() {
      if (moving && back) {
        const y = spots[key] || 0;
        if (y) room(y + window.innerHeight);
        window.scrollTo(0, y);
      }
      moving = away = false;
      drawn?.();
    },
  };
}

const sections = (root) => [...root.querySelectorAll('details')].filter((d) => !d.matches(MENUS));
const kindOf = (d) => d.id || `${d.parentElement.className} > ${d.className}`;
const titleOf = (d) => (d.querySelector(':scope > summary')?.textContent || '').replace(/[\d\s]+/g, ' ').trim();
/** The same section in the page drawn again: the same one in line, or (when some came or went) the one with the same title. */
function twin(d, before, after) {
  const alike = (list) => list.filter((x) => kindOf(x) === kindOf(d));
  const [was, now] = [alike(before), alike(after)];
  return was.length === now.length ? now[was.indexOf(d)] : now.find((x) => titleOf(x) === titleOf(d));
}
const drawnOpen = new WeakMap();   // how a section was when its page was drawn: only what they changed moves over

const describe = (c) => (c.id ? `#${CSS.escape(c.id)}` : c.tagName.toLowerCase() + [...c.attributes]
  .filter((a) => a.name.startsWith('data-') || ['name', 'href', 'aria-label'].includes(a.name)).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join(''));

/** The only button like this one: the same name and the same words on it (numbers may differ). */
const words = (b) => b.textContent.replace(/[\d\s]+/g, ' ').trim();
const alike = (root, what, b) => [...root.querySelectorAll(what)].filter((x) => words(x) === words(b));

let pressed = null;   // a button is switched off while it saves, and then has no focus to ask for
globalThis.document?.addEventListener('focusin', (e) => (pressed = e.target));

/**
 * Just before `fresh` replaces what's in `old`. `same`: it's the same page drawn again, so the sections they opened or
 * closed are the same in it. Call the answer once `fresh` is on the page:
 * it gives the keyboard back to the button that had it. Not sure it's the same one ("Mark as Ordered" is gone, one of
 * several "Remove"s): no button gets it, or a second Enter would do something they never chose.
 */
export function keepSections(old, fresh, same) {
  const now = sections(fresh);
  now.forEach((d) => drawnOpen.set(d, d.open));
  if (!same) return () => {};
  const before = sections(old);
  for (const d of before) {
    if (!drawnOpen.has(d) || drawnOpen.get(d) === d.open) continue;
    const next = twin(d, before, now);
    if (next) next.open = d.open;
  }
  const was = document.activeElement === document.body ? pressed : document.activeElement;
  const button = was && old.contains(was) && was.matches('button, a[href], summary') ? was : null;
  const what = button && describe(button);
  const sure = button && alike(old, what, button).length === 1;
  return () => {
    if (!sure || document.activeElement !== document.body) return;
    const now = alike(fresh, what, button);
    if (now.length === 1) now[0].focus({ preventScroll: true });
  };
}

/** The page keeps its height while the parts of its new copy load, so the scroll isn't cut short. */
export const keepHeight = () => room(document.getElementById('app').offsetHeight);
