/**
 * The quick buttons above a Space's Board, Calendar and List: Mine, Due this week, Late, Blocked, No owner, each with how
 * many unfinished items it finds. One at a time; it's added to whatever the filter bar says, holds on all three pages, and
 * starts fresh each time: leaving the Space (its own items aside) turns it off. …/list?quick=late (any of the three) opens with one on.
 */
import { esc } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { icon } from '../../../../shared/icons.js';

const OPEN = { f: 'category', op: 'ne', v: 'done' };
/** key, label, what's in it (the tooltip), "Nothing …" when it finds none, how it reads in a sentence, and its icon. */
export const QUICKS = [
  ['mine', 'Mine', 'Items you own', 'Nothing here is yours.', 'yours', 'me'],
  ['week', 'Due this week', 'Due today or in the next 7 days', 'Nothing is due in the next 7 days.', 'due in the next 7 days', 'events'],
  ['late', 'Late', 'Past their due date and not finished', 'Nothing is late.', 'late', 'clock'],
  ['blocked', 'Blocked', 'Flagged as blocked', 'Nothing is blocked.', 'blocked', 'hourglass'],
  ['noowner', 'No owner', 'Nobody has taken these yet', 'Everything has an owner.', 'without an owner', 'hand'],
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
/** Its condition for pm_search, or null. Projects are headings, not work to hand out, so "No owner" leaves them out. */
export function quickFilter(k, types = []) {
  const top = [...new Set(types.filter((t) => t.level === 0).map((t) => t.name))];
  return ({
    mine: { f: 'owner', v: 'me' },
    week: { all: [OPEN, { f: 'due', op: 'within', v: 7 }] },
    late: { all: [OPEN, { f: 'overdue' }] },
    blocked: { all: [OPEN, { f: 'blocked' }] },
    noowner: { all: [OPEN, { f: 'unassigned' }, ...(top.length ? [{ f: 'type_name', op: 'nin', v: top }] : [])] },
  })[k] || null;
}
/** How many unfinished items each finds, for the car shown: { mine: 3, … } ({} when they can't be counted). */
export const quickCounts = (scope) => pm.counts({ project: scope.project?.id || null, cars: scope.only,
  filters: Object.fromEntries(QUICKS.map(([k]) => [k, { all: [OPEN, quickFilter(k, scope.types)] }])) }).catch(() => ({}));

export const quickBar = (on, counts) => `<div class="pm-quick" role="group" aria-label="Quick filters">${QUICKS.map(([k, label, about, , , ico]) => `<button type="button" data-quick="${k}" class="${k === 'late' || k === 'blocked' ? 'is-late' : ''}" aria-pressed="${on === k}" title="${esc(about)}">${icon(ico, 15)}${label}${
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
