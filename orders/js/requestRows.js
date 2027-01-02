/**
 * Requests as rows to read, not as a table: the vendor's tile, the title, what is bought, then a few cells, the amount and one
 * button. Home, To approve and To order draw with these; each says which cells (docs/orders.md → "Lists"). The whole row opens the
 * request.
 */
import { STATUS, esc, fmtMoney, neededChip, priorityTag, showPriorityInLists, seasonTag, selfApprovedTag, sortSelect } from './ui.js';
import { firstName, whatIs } from './journey.js';
import { dateChip, face, firstUp, nextCard, track, vendorTile } from '../../shared/look.js';
import { icon } from '../../shared/icons.js';

const hrefOf = (r) => `#/requests/${r.request_number}`;
/** High and Urgent, an earlier season, "Self-approved": beside the title wherever a request is shown. */
export const tags = (r) => `${!r.already_paid && showPriorityInLists(r.priority) ? priorityTag(r.priority) : ''}${seasonTag(r)}${selfApprovedTag(r)}`;
/** "4 × Hall current sensor and 1 more item from Digi-Key" (without the name when it's the title again). */
export function whatFrom(r) {
  const what = whatIs(r), vendor = r.vendors.join(', ');
  const said = what.toLowerCase() === String(r.title || '').trim().toLowerCase() ? '' : what;
  return esc(said && vendor ? `${said} from ${vendor}` : said || vendor);
}

// ---- The cells ----------------------------------------------------------------------------------------------------

export const money = (r) => `<span class="oj-money mono">${fmtMoney(r.total)}</span>`;
export const date = (chip) => `<span class="oj-date">${chip === '—' ? '' : chip}</span>`;
/** When it's needed, for one that isn't here yet: also late while it's on the way (neededChip stops at ordered). */
export const neededStill = (r) => dateChip(r.needed_by, { what: 'Needed by' }) || '';
/** Who asked, with their subsystem: a face and two lines, or the subsystem alone. */
export const person = (r, { name = true } = {}) => `<span class="oj-person"${name ? '' : ` title="${esc(r.requester || '')}"`}>${r.requester ? face(r.requester, { alone: !name }) : ''}<span>${
  name ? `<span class="n" title="${esc(r.requester || '')}">${esc(r.requester || '—')}</span>` : ''}<span class="${name ? 'muted ' : ''}s" title="${esc(r.subsystem || '')}">${esc(r.subsystem || '')}</span></span></span>`;
/** How far it is and who has it (journey.js whereNow). */
export const wayCell = (w) => `<span class="oj-track">${w.stopped ? '' : track(w.done, w.of, { back: w.back })}<span class="oj-who${w.slow ? ' late-text' : ''}">${
  w.name ? face(w.name, { size: 'sm', alone: false }) : icon(w.icon, 15)}<span>${esc(w.text)}</span></span></span>`;
export const act = (html) => `<span class="oj-act">${html}</span>`;
export const openButton = (r, text, { href = hrefOf(r), primary = false } = {}) =>
  `<a class="btn ${primary ? 'btn-primary' : 'btn-sm'}" href="${esc(href)}" aria-label="${esc(`${text} ${r.request_number}`)}">${esc(text)}</a>`;

/** One row. line: HTML under the title; cells: HTML, in the order of the list's columns; tile: another than the vendor's; tick: a tick box before it ('' keeps its place); href: another page than the request's. */
export const row = (r, { line = whatFrom(r), cells = [], tile = vendorTile(r.vendors[0]), hidden = false, more = '', tick = null, href = hrefOf(r) }) => `<li class="oj-row" data-request="${esc(r.request_number)}"${hidden ? ' hidden data-later' : ''}>
    ${tick === null ? '' : `<span class="oj-tick">${tick}</span>`}<span class="oj-tile">${tile}</span>
    <div class="oj-main"><div class="oj-title"><a class="oj-link" href="${esc(href)}">${esc(r.title || 'Untitled request')}</a> ${tags(r)}${more}</div>${line ? `<div class="oj-line">${line}</div>` : ''}</div>
    <div class="oj-cells">${cells.join('')}</div>
  </li>`;
/** look: which columns: moving, approve, buy, way, plain. */
export const rows = (list, look, label) => `<ul class="oj-rows is-${look}${list.some((x) => x.includes('class="oj-tick"')) ? ' has-ticks' : ''}" aria-label="${esc(label)}">${list.join('')}</ul>`;

/** The one that comes first, highlighted, with the page's orange button. facts: lines of HTML. */
export const requestCard = (r, { why, chip = '', facts = [], tile = vendorTile(r.vendors[0], { size: 'lg' }), actions, amount = true }) => nextCard({
  why, title: r.title || 'Untitled request', href: hrefOf(r), tileHtml: tile, chipHtml: `${chip === '—' ? '' : chip}${tags(r)}`,
  factsHtml: facts.filter(Boolean).map((f) => `<div class="oj-fact">${f}</div>`).join(''),
  actionsHtml: `${amount ? `<strong class="oj-amount mono">${fmtMoney(r.total)}</strong>` : ''}${actions}`,
});
/** What somebody wrote, cut after two lines by the page. */
export const quote = (name, words) => `<span class="oj-quote">${esc(name || 'A reviewer')}${words ? `: “${esc(words)}”` : ' asked for changes'}</span>`;

/**
 * Your own that wait for you: { card, rest }. The card is the first one that was sent back, with the face and the words of who
 * did; the others that were, and your drafts, are rows. button: what the card's button says; asked: "Lee asked for changes: …".
 */
export function yourTurn(unfinished, { button, asked = false }) {
  const edit = (r) => (r.trip_id ? `#/bought/${r.request_number}` : `#/requests/${r.request_number}/edit`);   // 172: bought at a competition
  const said = (r) => (r.latest_approval?.decision === 'request_changes' ? r.latest_approval : null);
  const words = (r) => quote(said(r)?.approver, said(r)?.comment);
  const back = unfinished.filter((r) => r.status === STATUS.CHANGES_REQUESTED).sort(firstUp((r) => ({ due: r.needed_by })));
  const [first, ...more] = back;
  return {
    card: first ? requestCard(first, {
      why: 'Waiting on you', chip: neededChip(first), facts: [asked && said(first)?.comment ? `<span class="oj-quote">${esc(`${firstName(said(first).approver)} asked for changes: “${said(first).comment}”`)}</span>` : words(first)], amount: false,
      tile: said(first) ? face(said(first).approver, { size: 'lg' }) : vendorTile(first.vendors[0], { size: 'lg' }),
      actions: openButton(first, button, { href: edit(first), primary: true }),
    }) : '',
    rest: [
      ...more.map((r) => row(r, { line: words(r), cells: [date(neededChip(r)), act(openButton(r, 'Fix', { href: edit(r) }))] })),
      ...unfinished.filter((r) => r.status === STATUS.DRAFT).map((r) => row(r, { line: r.trip_id ? 'A receipt without an amount: it isn\'t counted yet' : 'Draft: not submitted yet', cells: [date(neededChip(r)), act(openButton(r, r.trip_id ? 'How much?' : 'Finish', { href: edit(r) }))] })),
    ],
  };
}

/** Late first, then needed soonest: which one is the card. */
export const mostUrgent = (list) => [...list].sort(firstUp((r) => ({ due: r.needed_by })))[0];

/** "Sort by", for a list with more than one. bindSorting() makes it work. */
export const sortBar = (columns, sort) => `<label class="muted small">Sort by ${sortSelect(columns, sort)}</label>`;
