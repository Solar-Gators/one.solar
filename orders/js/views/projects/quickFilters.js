/**
 * The quick buttons above a Space's Board, Calendar and List: Mine, Due this week, Late, Blocked, No owner, In review, each with
 * how many unfinished items it finds. Over every Space there is one more in front: the reader's own subsystem. They add up (Mine and
 * Late: my late items), on top of whatever the filter bar says. They hold on all three pages and are kept in the address
 * (?quick=mine+late) and in a saved view ({ quick: ['mine', 'late'] }); leaving the Space (its own items aside) ends them.
 */
import { quickButton } from '../../viewBar.js';
import { pm } from '../../projects/api.js';
import { esc } from '../../ui.js';
import { filterOf } from './kit.js';
import { icon } from '../../../../shared/icons.js';
import { quickWork, quickCounted, reviewSteps, OPEN } from '../../projects/quickWork.js';

/** key, label, what's in it (the tooltip), "Nothing …" when it finds none, how it reads in a sentence, and its icon. */
export const QUICKS = [
  ['mine', 'Mine', 'Items you own', 'Nothing here is yours.', 'yours', 'me'],
  ['week', 'Due this week', 'Due today or in the next 7 days', 'Nothing is due in the next 7 days.', 'due in the next 7 days', 'events'],
  ['late', 'Late', 'Past their due date and not finished', 'Nothing is late.', 'late', 'clock'],
  ['blocked', 'Blocked', 'Flagged as blocked', 'Nothing is blocked.', 'blocked', 'hourglass'],
  ['noowner', 'No owner', 'Nobody has taken these yet', 'Everything has an owner.', 'without an owner', 'hand'],
  ['review', 'In review', 'Waiting for somebody to look at it, before it is done', 'Nothing is waiting for a review.', 'in review', 'eye'],
];
const known = (k) => k === 'sub' || QUICKS.some(([x]) => x === k);
/** What was asked for, of what there is: "mine+late" in an address, or a saved view's list. → ['mine', 'late'] */
export const quickList = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[\s,+]+/)).filter(known))];
/** Press one: on, or off again; the others stay. */
export const quickNext = (on, k) => (on.includes(k) ? on.filter((x) => x !== k) : [...on, k]);
const slot = (scope) => scope.project?.id || 'all';
const homeOf = (hash) => (hash.match(/^#\/projects\/p\/[^/?]+/) || hash.match(/^#\/projects\/(?=(list|boards|calendar)\b)/) || [''])[0];
let chosen = { slot: '', on: null, home: '' };   // on: null while nothing was chosen here yet
export function setQuick(scope, on) {
  chosen = { slot: slot(scope), on: quickList(on), home: homeOf(scope.base) };
  write(scope);
}
window.addEventListener('hashchange', () => { if (homeOf(location.hash) !== chosen.home && !location.hash.startsWith('#/projects/item/')) chosen = { slot: '', on: null, home: '' }; });
/** Put what is on in this page's address, unless the address says by itself what to show (?show=, ?owner= …) or is another page's by now. */
function write(scope) {
  const query = scope.params?.query, at = location.hash.split('?')[0].toLowerCase(), base = scope.base.toLowerCase();
  if (!query?.set || ![at, at.replace(/\/board$/, '')].includes(base.replace(/\/board$/, '')) || [...query.keys()].some((k) => !['item', 'quick'].includes(k))) return;
  if (chosen.on.length) query.set('quick', chosen.on.join(' '));
  else query.delete('quick');
  const rest = query.toString();
  history.replaceState({ ...history.state, quick: chosen.on.length > 0 }, '', `${location.hash.split('?')[0]}${rest ? `?${rest}` : ''}`);
}
/**
 * What is on: { on: ['mine', 'late'], link: somebody followed a link that asks for it }. The address comes first, then what was
 * chosen on another page of this Space, then the saved view's own (`saved`).
 */
export function quickOf(scope, saved) {
  const asked = scope.params?.query?.get?.('quick');
  const link = !!asked && !history.state?.quick;   // (write() leaves its mark, so the page's own address isn't a link)
  const here = chosen.slot === slot(scope) ? chosen.on : null;
  setQuick(scope, asked ? quickList(asked) : here || saved || []);
  return { on: offered(scope, chosen.on), link };
}
const ownSub = (scope) => (scope.project ? null : scope.b?.subsystemById.get(scope.b.myOrg?.subsystem_id)) || null;
/** The buttons here: the own subsystem over every Space; "In review" only where a workflow has such a step (projects/quickWork.js). scope has its statuses, types, transitions and roles. */
const here = (scope) => {
  const sub = ownSub(scope);
  return [...(sub ? [['sub', sub.name, `The work of ${sub.name}`, `Nothing of ${sub.name}.`, `of ${sub.name}`, '']] : []), ...QUICKS.filter(([k]) => k !== 'review' || reviewSteps(scope).any)];
};
const offered = (scope, on) => on.filter((k) => here(scope).some(([x]) => x === k));
const workOf = (k, scope) => {
  if (k !== 'sub') return quickWork(k, scope);
  const { id } = ownSub(scope), spaces = scope.b.projects.filter((p) => p.subsystem_id === id).map((p) => p.id);
  // an item that names no subsystem is its Space's
  return { any: [{ f: 'subsystem', op: 'eq', v: id }, ...(spaces.length ? [{ all: [{ f: 'subsystem', op: 'empty' }, { f: 'project', op: 'in', v: spaces }] }] : [])] };
};
/** Their conditions for pm_search: a list to add to an "all". */
export const quickFilter = (on, scope) => offered(scope, on).map((k) => workOf(k, scope)).filter(Boolean);
/** Everything a saved view finds: its filters and its buttons. */
export const viewWork = (v, scope) => {
  const all = [...(filterOf(v.config.filter_state || {})?.all || []), ...quickFilter(quickList(v.config.quick || []), scope)];
  return all.length ? { all } : null;
};
/** How many unfinished items each finds, for the car shown: { mine: 3, … } ({} when they can't be counted). */
export const quickCounts = (scope) => pm.counts({ project: scope.project?.id || null, cars: scope.only,
  filters: Object.fromEntries(here(scope).map(([k]) => [k, k === 'sub' ? { all: [OPEN, workOf(k, scope)] } : quickCounted(k, scope)])) }).catch(() => ({}));

/** extraHtml: a page's own button at the end of the row. */
export const quickBar = (scope, on, counts, extraHtml = '') => `<div class="pm-quick" role="group" aria-label="Quick filters">${here(scope).map(([k, label, about, , , ico]) => quickButton(label, { n: counts[k], on: on.includes(k),
  attrs: `data-quick="${k}"`, cls: k === 'late' || k === 'blocked' ? 'is-red' : '', mark: counts[k] ? '' : 'is-zero', icon: ico && icon(ico, 15), title: about })).join('')}${extraHtml}${on.length ? '<button type="button" class="pm-quick-clear" data-quick-clear>✕ Show everything</button>' : ''}</div>`;
/** New numbers on the buttons after something changed in place, without redrawing the rows under the reader. */
export async function recount(el, scope) {
  const counts = await quickCounts(scope);
  for (const n of el.querySelectorAll('[data-quick] b')) {
    const v = counts[n.parentElement.dataset.quick];
    if (v !== undefined) ((n.textContent = v), n.classList.toggle('is-zero', !v));
  }
}
/** What an empty page says while some are on. */
export const quickEmpty = (scope, on, searched = false) => {
  const its = here(scope).filter(([k]) => on.includes(k)), names = its.map(([, l]) => `“${esc(l)}”`);
  return `<p><strong>${searched || its.length !== 1 ? `Nothing matches while ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)} are` : `${names[0]} is`} on.` : esc(its[0][3])}</strong></p><p><button type="button" class="btn btn-sm" data-quick-clear>Show everything</button></p>`;
};
/** "yours and late": for a sentence. */
export const quickWords = (scope, on) => here(scope).filter(([k]) => on.includes(k)).map(([, , , , w]) => w).join(' and ');

/** done(): after a choice (default: redraw). Each button turns only itself on or off. */
export function bindQuick(el, scope, on, done = scope.rerender) {
  el.querySelectorAll('[data-quick]').forEach((n) => (n.onclick = () => (setQuick(scope, quickNext(on, n.dataset.quick)), done(chosen.on))));
  el.querySelectorAll('[data-quick-clear]').forEach((n) => (n.onclick = () => (setQuick(scope, []), done([]))));
}
