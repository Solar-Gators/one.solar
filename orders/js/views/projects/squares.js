/** Dashboards → Workload: one square for each open thing a person has, the longest row first, and what nobody has yet above it. */
import { esc } from '../../ui.js';
import { icon } from '../../../../shared/icons.js';
import { daysTo, face } from '../../../../shared/look.js';
import { personName } from './kit.js';

const WEEK = 7;
const KINDS = [['late', 'late'], ['soon', 'due in the next 7 days'], ['later', 'later'], ['none', 'no date']];
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
export function squareOf(due, today) {
  const n = daysTo(due, today);
  return n === null ? 'none' : n < 0 ? 'late' : n <= WEEK ? 'soon' : 'later';
}
/** items: what's open. ownerOf(item): '' when nobody on the team has it. → { free, people: [{ id, items: [{ item, k }], late }] }, most first. */
export function whoHasWhat(items, ownerOf, today) {
  const by = new Map();
  let free = 0;
  for (const item of items) {
    const id = ownerOf(item);
    if (!id) free += 1;
    else (by.get(id) || by.set(id, []).get(id)).push({ item, k: squareOf(item.due_date, today) });
  }
  const at = (x) => KINDS.findIndex(([k]) => k === x.k);
  return { free, people: [...by].map(([id, list]) => ({ id, late: list.filter((x) => x.k === 'late').length, items: list.sort((x, y) => at(x) - at(y) || String(x.item.due_date || '').localeCompare(String(y.item.due_date || ''))) }))
    .sort((x, y) => y.items.length - x.items.length || y.late - x.late) };
}
/** org: person_org, for the subsystem under a name. to(query, html, class): a link to the list it counts. */
export function squaresHtml(b, { items, ownerOf, org, to, today }) {
  const { free, people } = whoHasWhat(items, ownerOf, today);
  const place = (id) => {
    const o = org.find((x) => x.user_id === id && x.main) || org.find((x) => x.user_id === id);
    return b.subsystemById.get(o?.subsystem_id)?.name || b.divisionById.get(o?.division_id)?.name || '';
  };
  const said = (p) => `${personName(b, p.id)}: ${p.items.length} open${KINDS.map(([k, word]) => [p.items.filter((x) => x.k === k).length, word]).filter(([n]) => n).map(([n, word]) => `, ${n} ${word}`).join('')}`;
  const sq = (k, title = '') => `<i class="pm-sq is-${k}"${title ? ` title="${esc(title)}"` : ''} aria-hidden="true"></i>`;
  const row = (p) => `<li>${face(personName(b, p.id), { alone: false })}<span><strong>${esc(personName(b, p.id))}</strong><small>${esc(place(p.id))}</small></span>${
    to({ owner: p.id }, `<span class="sr-only">${esc(said(p))}</span>${p.items.map(({ item, k }) => sq(k, item.title)).join('')}`, 'pm-sqs')}<b aria-hidden="true">${p.items.length}</b><span>${
    p.late ? `<span class="chip-tone tone-red pm-with-ico" aria-hidden="true">${icon('clock', 13)}${p.late} late</span>` : ''}</span></li>`;
  return `${free ? `<section class="card pm-load-free"><span class="os-tile tone-blue" aria-hidden="true">${icon('hand', 20)}</span><div><h2>${plural(free, 'item')} ${free === 1 ? 'is' : 'are'} free to take</h2>
      <p>Nobody has ${free === 1 ? 'it' : 'them'} yet. People with a short row below have room.</p></div>${to({ show: 'noowner' }, free === 1 ? 'See it' : 'See them', 'btn')}</section>` : ''}
    <section class="card pm-squares"><header><h2>Who has how much</h2><div class="pm-squares-key" aria-hidden="true">${KINDS.map(([k, word]) => `<span>${sq(k)}${word}</span>`).join('')}</div></header>
      ${people.length ? `<ul>${people.map(row).join('')}</ul>` : `<p class="muted">${items.length ? 'Nobody has any of the open items yet.' : 'No open items in scope.'}</p>`}</section>`;
}
