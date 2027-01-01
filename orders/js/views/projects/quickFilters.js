/**
 * The quick buttons above a Space's Board, Calendar and List: Mine, Due this week, Late, Blocked, No owner, In review, each with
 * how many unfinished items it finds. One at a time; it's added to whatever the filter bar says, holds on all three pages, and
 * starts fresh each time: leaving the Space (its own items aside) turns it off. …/list?quick=late (any of the three) opens with one on.
 */
import { esc } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { icon } from '../../../../shared/icons.js';
import { quickWork, quickCounted, reviewSteps } from '../../projects/quickWork.js';

/** key, label, what's in it (the tooltip), "Nothing …" when it finds none, how it reads in a sentence, and its icon. */
export const QUICKS = [
  ['mine', 'Mine', 'Items you own', 'Nothing here is yours.', 'yours', 'me'],
  ['week', 'Due this week', 'Due today or in the next 7 days', 'Nothing is due in the next 7 days.', 'due in the next 7 days', 'events'],
  ['late', 'Late', 'Past their due date and not finished', 'Nothing is late.', 'late', 'clock'],
  ['blocked', 'Blocked', 'Flagged as blocked', 'Nothing is blocked.', 'blocked', 'hourglass'],
  ['noowner', 'No owner', 'Nobody has taken these yet', 'Everything has an owner.', 'without an owner', 'hand'],
  ['review', 'In review', 'Waiting for somebody to look at it, before it is done', 'Nothing is waiting for a review.', 'in review', 'eye'],
];
const known = (k) => QUICKS.some(([x]) => x === k);
const slot = (scope) => scope.project?.id || 'all';
const homeOf = (hash) => (hash.match(/^#\/projects\/p\/[^/?]+/) || hash.match(/^#\/projects\/(?=(list|boards|calendar)\b)/) || [''])[0];
let chosen = { slot: '', k: '', home: '' };
export function setQuick(scope, k) {
  chosen = { slot: slot(scope), k, home: homeOf(scope.base) };
}
window.addEventListener('hashchange', () => { if (homeOf(location.hash) !== chosen.home && !location.hash.startsWith('#/projects/item/')) chosen.k = ''; });
/** The one that's on ('' for none). An address with ?quick= turns that one on, then goes back to the page's plain address. */
export function quickOf(scope) {
  const asked = scope.params?.query?.get?.('quick');
  if (asked !== null && asked !== undefined) {
    if (known(asked)) setQuick(scope, asked);
    scope.params.query.delete('quick');
    const rest = scope.params.query.toString();
    history.replaceState(history.state, '', `${scope.base}${rest ? `?${rest}` : ''}`);
  }
  return chosen.slot === slot(scope) ? chosen.k : '';
}
/** The buttons here: "In review" only where a workflow has such a step (projects/quickWork.js). scope has its statuses, types, transitions and roles. */
const here = (scope) => QUICKS.filter(([k]) => k !== 'review' || reviewSteps(scope).any);
/** Its condition for pm_search, or null. */
export const quickFilter = (k, scope) => quickWork(k, scope);
/** How many unfinished items each finds, for the car shown: { mine: 3, … } ({} when they can't be counted). */
export const quickCounts = (scope) => pm.counts({ project: scope.project?.id || null, cars: scope.only,
  filters: Object.fromEntries(here(scope).map(([k]) => [k, quickCounted(k, scope)])) }).catch(() => ({}));

export const quickBar = (scope, on, counts) => `<div class="pm-quick" role="group" aria-label="Quick filters">${here(scope).map(([k, label, about, , , ico]) => `<button type="button" data-quick="${k}" class="${k === 'late' || k === 'blocked' ? 'is-late' : ''}" aria-pressed="${on === k}" title="${esc(about)}">${icon(ico, 15)}${label}${
  counts[k] === undefined ? '' : ` <b class="${counts[k] ? '' : 'is-zero'}">${counts[k]}</b>`}</button>`).join('')}${on ? '<button type="button" class="pm-quick-clear" data-quick-clear>✕ Show everything</button>' : ''}</div>`;
/** New numbers on the buttons after something changed in place, without redrawing the rows under the reader. */
export async function recount(el, scope) {
  const counts = await quickCounts(scope);
  for (const n of el.querySelectorAll('[data-quick] b')) {
    const v = counts[n.parentElement.dataset.quick];
    if (v !== undefined) ((n.textContent = v), n.classList.toggle('is-zero', !v));
  }
}
/** What an empty page says while one is on. */
export const quickEmpty = (on, searched = false) => `<p><strong>${searched ? `Nothing matches while “${QUICKS.find(([k]) => k === on)[1]}” is on.` : QUICKS.find(([k]) => k === on)[3]}</strong></p><p><button type="button" class="btn btn-sm" data-quick-clear>Show everything</button></p>`;

/** done(): after a choice (default: redraw). Clicking the one that's on turns it off. */
export function bindQuick(el, scope, on, done = scope.rerender) {
  el.querySelectorAll('[data-quick]').forEach((n) => (n.onclick = () => (setQuick(scope, n.dataset.quick === on ? '' : n.dataset.quick), done())));
  el.querySelectorAll('[data-quick-clear]').forEach((n) => (n.onclick = () => (setQuick(scope, ''), done())));
}
