/**
 * Your own groups in the side menu, under My work: one row for each subsystem you're in, to its Space in Workbench. From four on:
 * two rows and "2 more". shared/frame.js draws them on every page.
 *
 *   groupsNow(uid)          what this browser remembers, to show at once (forget.js clears it at sign-out)
 *   askGroups(db, uid)      asks the database and remembers the answer
 *   askEarly(db, uid)       a page that knows who you are long before its menu is there: asks beside its own questions, if it's time
 *   groupsSoon(db, uid)     the same, and waits for the answer: Home's line for each group you lead (hub/leadGroups.js)
 *   giveGroups(uid, { … })  a page that read all of it anyway (Workbench) hands it over: nothing is asked
 *   followGroups(…)         keeps the menu right: asks when groups-due.js says it's time, once the page is done
 *   groupsFrom({ … })       which groups get a row (tests/myGroups.test.mjs)
 *   placeGroups(…)          puts the rows in the side menu: { set(groups), light() }
 *
 * A subsystem without a Space, or with one you can't open or that is archived, has no row. No page waits for this. A change
 * somebody else makes shows within half an hour, your own at once.
 */
import { icon } from './icons.js';
import { appUrl } from './onesolar.js';
import { kindTile, loadDivisionColors, subsystemIcon, toneOf } from './look.js';
import { isHere } from './forget.js';
import { isDue, keep, kept, whenDue } from './groups-due.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const GIVES = 10_000;   // in Workbench: how long its own reading may take before the menu asks for itself

/**
 * uid: me · places: my person_org rows · subsystems, spaces (pm_projects): the ones I may read · colors: division_colors()
 * My main subsystem first, then as the team lists them. A subsystem with two Spaces has the older one, as everywhere in Workbench.
 * leads (the Space's id) is only on a group I lead myself, by the same two rules as my rights there (pmx_leads_space): it was given
 * to me to lead, or its Space names me as its lead. Being Chief Engineer of its division or an Admin isn't leading it.
 */
export function groupsFrom({ uid = '', places = [], subsystems = [], spaces = [], colors = [] }) {
  const main = new Set(places.filter((p) => p.main).map((p) => p.subsystem_id));
  const mine = new Set(places.map((p) => p.subsystem_id).filter(Boolean));
  const led = new Set(places.filter((p) => p.leads).map((p) => p.subsystem_id));
  return subsystems.filter((s) => mine.has(s.id) && !s.archived_at)
    .sort((a, b) => main.has(b.id) - main.has(a.id) || (a.sort || 0) - (b.sort || 0) || a.name.localeCompare(b.name))
    .flatMap((s) => {
      const space = spaces.filter((p) => p.subsystem_id === s.id && !p.archived_at).sort((a, b) => (a.created_at < b.created_at ? -1 : 1))[0];
      return space ? [{ key: space.key, name: s.name, icon: subsystemIcon(s), division: s.division_id, tone: toneOf(colors.find((d) => d.id === s.division_id)?.color),
        ...(led.has(s.id) || (uid && space.lead_id === uid) ? { leads: space.id } : {}) }] : [];
    });
}

export function groupsNow(uid) {
  const had = kept();
  return had?.who === uid && Array.isArray(had.list) ? had.list : [];
}
/** Not when they signed out meanwhile. */
const remember = (uid, list) => { if (isHere(uid)) keep({ who: uid, at: Date.now(), list }); };
let follower = null, early = null;
export function askEarly(db, uid) {
  if (!isDue(uid)) return;
  early = askGroups(db, uid);
  early.catch(() => {}).finally(() => { early = null; });   // couldn't ask: the next page does
}
export const groupsSoon = (db, uid) => (askEarly(db, uid), early ? early.catch(() => groupsNow(uid)) : Promise.resolve(groupsNow(uid)));
export function giveGroups(uid, all) {
  const list = groupsFrom({ uid, ...all });
  remember(uid, list);
  if (follower?.uid === uid) follower.set(list);
}
export function followGroups({ db, uid, inWorkbench, set }) {
  follower = { uid, set };
  let timer = 0;
  const ask = () => isDue(uid) && askGroups(db, uid).then(set).catch(() => {});   // couldn't ask: as it was
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(ask, ms); };
  set(groupsNow(uid));
  if (early) early.then(set).catch(() => {});
  whenDue(() => later(inWorkbench ? GIVES : 800));   // (several changes in a row: once)
  if (early || !isDue(uid)) return;
  if (inWorkbench) later(GIVES);
  else if (kept() && window.requestIdleCallback) window.requestIdleCallback(ask, { timeout: 5000 });
  else ask();
}

const rows = async (query) => {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
};
export async function askGroups(db, uid) {
  // All at once: the subsystems and Spaces are short lists, and one wait is better than two
  const [places, subsystems, spaces, colors] = await Promise.all([
    rows(db.from('person_org').select('subsystem_id, main, leads').eq('user_id', uid)),
    rows(db.from('org_subsystems').select('id, name, division_id, sort, icon, archived_at')),
    rows(db.from('pm_projects').select('id, key, subsystem_id, lead_id, archived_at, created_at')),
    loadDivisionColors(db),   // the page's own, if it has them; none: slate
  ]);
  const list = groupsFrom({ uid, places, subsystems, spaces, colors });
  remember(uid, list);
  return list;
}

/** The Space this address is in, by its key: the Space's own pages, or one of its items. */
export const spaceAt = (hash) => /^#\/projects\/(?:p|item)\/([A-Z][A-Z0-9]*)/.exec(hash || '')?.[1] || '';
/** Which groups have a row, and which are under "more". The one you're in always has a row. */
export function rowsFor(list, key) {
  if (list.length < 4) return { shown: list, more: [] };
  const here = list.findIndex((g) => g.key === key);
  const shown = here > 1 ? [list[0], list[here]] : list.slice(0, 2);
  return { shown, more: list.filter((g) => !shown.includes(g)) };
}

const rowHtml = (g, here, role = '') => `<a class="os-row os-group"${role} href="${esc(appUrl(`projects/#/projects/p/${g.key}`))}" title="${esc(g.name)}: its Space in Workbench"${
  g.tone ? ` style="--division:var(--tone-${Number(g.tone)})"` : ''}${here ? ' aria-current="page"' : ''}>${kindTile(g.icon, { size: 'sm', name: '', division: g.division })}<span class="os-row-label">${esc(g.name)}</span></a>`;

/** after: the row they stand under · inWorkbench: only there an address can be a Space's · onGo: a group under "more" was pressed */
export function placeGroups(side, { after, inWorkbench, onGo }) {
  const box = document.createElement('div');
  box.className = 'os-groups';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'My groups');
  const pop = document.createElement('div');
  pop.className = 'os-groups-pop';
  pop.setAttribute('role', 'menu');
  pop.setAttribute('aria-label', 'More of my groups');
  pop.hidden = true;
  let list = [], drawn = '';
  const button = () => box.querySelector('button');
  const close = (back) => {
    if (pop.hidden) return;
    pop.hidden = true;
    button()?.setAttribute('aria-expanded', 'false');
    if (back) button()?.focus();
  };
  const open = () => {
    pop.hidden = false;
    button().setAttribute('aria-expanded', 'true');
    // Beside the menu; in a narrow window, over it
    Object.assign(pop.style, { left: `${Math.max(8, Math.min(side.getBoundingClientRect().right + 4, innerWidth - pop.offsetWidth - 8))}px`,
      top: `${Math.max(8, Math.min(button().getBoundingClientRect().top - 6, innerHeight - pop.offsetHeight - 8))}px` });
    pop.querySelector('a').focus();
  };
  const light = () => {
    const key = inWorkbench ? spaceAt(location.hash) : '';
    const { shown, more } = rowsFor(list, key);
    side.classList.toggle('is-own-group', shown.some((g) => g.key === key));
    const html = shown.map((g) => rowHtml(g, g.key === key)).join('') + (more.length ? `<button type="button" class="os-row os-group os-groups-more" aria-haspopup="true" aria-expanded="false" title="${esc(more.map((g) => g.name).join(', '))}">${icon('down', 14)}<span class="os-row-label">${more.length} more</span></button>` : '');
    if (html === drawn) return;
    close();
    const focused = box.contains(document.activeElement) && document.activeElement.getAttribute('href');
    box.innerHTML = drawn = html;
    pop.innerHTML = more.map((g) => rowHtml(g, false, ' role="menuitem"')).join('');
    if (list.length) after.after(box);
    else box.remove();
    if (more.length) document.body.append(pop);
    else pop.remove();
    if (focused) [...box.querySelectorAll('a')].find((a) => a.getAttribute('href') === focused)?.focus();
  };
  box.addEventListener('click', (e) => { if (e.target.closest('button')) pop.hidden ? open() : close(); });
  pop.addEventListener('click', (e) => { if (e.target.closest('a')) (close(), onGo?.()); });
  document.addEventListener('click', (e) => { if (!pop.contains(e.target) && !box.contains(e.target)) close(); });
  pop.addEventListener('focusout', (e) => { if (e.relatedTarget && !pop.contains(e.relatedTarget) && !box.contains(e.relatedTarget)) close(); });
  for (const el of [pop, box]) el.addEventListener('keydown', (e) => {
    if (pop.hidden) return;
    if (e.key === 'Escape') return (e.stopPropagation(), close(true));   // only this, not the side menu under it
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...pop.querySelectorAll('a')], i = all.indexOf(document.activeElement);
    all[(i + step + all.length) % all.length].focus();
  });
  return { light, set: (next) => ((list = next), light()) };
}
