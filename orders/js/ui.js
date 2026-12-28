/** Shared formatting and small UI helpers used by every view. */
import { STEPS, COMMITTED, stepOf, stepChoices } from './ledger.js';
import { toast } from '../../shared/toast.js';
import { friendlyMessage } from './messages.js';
import { howItWorks } from '../../shared/help.js';
import { whoAsks, leftSince } from './whoAsked.js';

export { howItWorks, helpOpen } from '../../shared/help.js';
/**
 * "How this works": a page's longer explanation behind one line that opens on click (shared/help.js). It remembers
 * per page whether it was left open; pass an id when one page has more than one with the same summary.
 */
export const about = (html, summary = 'How this works', id = '') =>
  howItWorks(html, { summary, id: id || `${location.hash.split('?')[0].replace(/^#\/?/, '') || 'home'}:${summary}` });

// Workflow statuses. The database enforces the transitions (supabase/schema.sql);
// keep this list in sync with the `status` check constraint there.
/** Orders still "on their way" after this many days are highlighted for the Treasurer. */
export const LATE_DELIVERY_DAYS = 14;

export const STATUS = Object.freeze({
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  CHANGES_REQUESTED: 'Changes Requested',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  ORDERED: 'Ordered',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled', // approved, then not ordered after all (migration 024)
});
export const STATUSES = Object.values(STATUS);
export const EDITABLE_STATUSES = [STATUS.DRAFT, STATUS.CHANGES_REQUESTED];

export const DECISION_LABELS = {
  approve: 'Approved',
  request_changes: 'Changes requested',
  reject: 'Rejected',
};

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const fmtMoney = (n) => money.format(Number(n) || 0);
const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** A price each: like fmtMoney, but fractions of a cent are kept ($0.012 for a resistor). */
export const fmtPrice = (n) => price.format(Number(n) || 0);

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const itemTotal = (item) => round2((Number(item.quantity) || 0) * (Number(item.unit_price) || 0));
/** A total that says when it's not the whole story: "$120.00 so far, 3 prices missing". Rows with nothing typed don't count. */
export function totalSoFar(total, items) {
  const none = (v) => String(v ?? '').trim() === '';
  const n = items.filter((i) => none(i.unit_price) && !(none(i.item_name) && none(i.part_number))).length;
  if (!n) return fmtMoney(total);
  const missing = `${n} price${n === 1 ? '' : 's'} missing`;
  return Number(total) ? `${fmtMoney(total)} so far, ${missing}` : missing;
}

/** Format "YYYY-MM-DD" (a calendar date) or an ISO timestamp for display. */
export function fmtDate(value) {
  if (!value) return '—';
  const opts = { month: 'short', day: 'numeric', year: 'numeric' };
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', opts);
  }
  return new Date(value).toLocaleDateString('en-US', opts);
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');

// ---- Appearance (Admin → Orders → Statuses & colors; one.solar → Logo & accent) -------------------------------------------
// Status labels/colors and priority colors come from the `appearance` settings.
// Colors are named tones (see .tone-* in styles.css) so text always stays readable.

export const COLOR_TONES = [
  { key: 'gray', label: 'Gray' },
  { key: 'blue', label: 'Blue' },
  { key: 'green', label: 'Green' },
  { key: 'teal', label: 'Teal' },
  { key: 'amber', label: 'Amber' },
  { key: 'orange', label: 'Orange' },
  { key: 'red', label: 'Red' },
  { key: 'pink', label: 'Pink' },
  { key: 'purple', label: 'Purple' },
  { key: 'navy', label: 'Navy' },
  { key: 'red-strong', label: 'Red (bold)' },
  { key: 'orange-strong', label: 'Orange (bold)' },
  { key: 'green-strong', label: 'Green (bold)' },
  { key: 'navy-strong', label: 'Navy (bold)' },
];
const TONE_KEYS = new Set(COLOR_TONES.map((t) => t.key));
const tone = (key, fallback) => (TONE_KEYS.has(key) ? key : fallback);

export const DEFAULT_STATUS_COLORS = {
  Draft: 'gray', Submitted: 'blue', 'Changes Requested': 'amber', Approved: 'green',
  Rejected: 'red', Ordered: 'purple', Received: 'teal', Cancelled: 'gray',
};
const DEFAULT_PRIORITY_COLORS = { normal: 'gray', low: 'gray', medium: 'amber', high: 'amber', urgent: 'red-strong' };

let appearance = {};
let defaultPriority = '';
/** Called by main.js whenever settings load. */
export function setAppearance(value, { defaultPriority: dp } = {}) {
  appearance = value || {};
  defaultPriority = dp || '';
}
export const statusLabel = (status) => String(appearance.statuses?.[status]?.label || '').trim() || status;
export const statusColor = (status) => tone(appearance.statuses?.[status]?.color, DEFAULT_STATUS_COLORS[status] || 'gray');
export const priorityColor = (p) => tone(appearance.priorities?.[p], DEFAULT_PRIORITY_COLORS[String(p).toLowerCase()] || 'gray');
/** Lists skip the priority tag for the default priority (e.g. "Normal") unless told otherwise. */
export const showPriorityInLists = (p) => !!p && (appearance.showDefaultPriority || p !== defaultPriority);

/** A page's intro line: the custom one from Admin → Orders → Page intros, or the standard HTML. */
export const introText = (page, fallbackHtml) => {
  const custom = String(appearance.intros?.[page] || '').trim();
  return custom ? esc(custom) : fallbackHtml;
};

/** Formatted text (bold, lists, links…): one way to write and show it in every app, shared/rich-text.js. */
export { formatText as renderRichText, plainText } from '../../shared/rich-text.js';

/** Color for a dropdown answer (Admin → Orders → Statuses & colors), or '' for none. */
export const optionColor = (fieldKey, value) => {
  const t = appearance.optionColors?.[fieldKey]?.[value];
  return TONE_KEYS.has(t) ? t : '';
};
/** A dropdown answer, as a colored chip if it has a color. */
export const optionChip = (fieldKey, value) => {
  if (value === '' || value === null || value === undefined) return '—';
  const t = optionColor(fieldKey, value);
  return t ? `<span class="chip-tone tone-${t}">${esc(value)}</span>` : esc(value);
};

/**
 * The person who made the request also approved it (S-3). Allowed (a CE's own parts), but shown wherever
 * money is decided, so it's noticed: request lists, the Treasurer's queue, the request page and Finances.
 */
export const isSelfApproved = (r) =>
  !!r?.created_by && (r.approvals || []).some((a) => a.decision === 'approve' && a.approver_id === r.created_by);
export const selfApprovedTag = (r) =>
  isSelfApproved(r) ? ' <span class="field-tag self-approved" title="The person who made this request also approved it">Self-approved</span>' : '';

/**
 * Where an approved request is with purchasing (049), e.g. "Request sent", next to its status. Only when
 * Finances → Edit steps lets this person see steps in Orders (the API sets r.purchaseStep then).
 */
export const stepTag = (r) => {
  if (r?.status !== STATUS.APPROVED || !r.purchaseStep) return '';
  const key = requestStep(r) || r.purchaseStep;
  return ` <span class="step-chip step-${esc(stepOf(key).tone)}" title="Where it is with purchasing">${esc(stepOf(key).label)}</span>`;
};

export const statusBadge = (status) =>
  `<span class="badge tone-${statusColor(status)}" data-status="${esc(status)}">${esc(statusLabel(status))}</span>`;

/**
 * A request's status, wherever the whole request is at hand. One that somebody paid for themself (151) is never on its way: once
 * it's approved it's "To be paid back", then "Paid back".
 */
export const isPaidAlready = (r) => !!r?.already_paid && r.status === STATUS.RECEIVED;
export const stateLabel = (r) => (isPaidAlready(r) ? (r.paid_back_on ? 'Paid back' : 'To be paid back') : statusLabel(r.status));
export const stateBadge = (r) => (isPaidAlready(r)
  ? `<span class="badge tone-${r.paid_back_on ? 'teal' : 'green'}" data-status="${r.paid_back_on ? 'paid-back' : 'owed'}">${stateLabel(r)}</span>` : statusBadge(r.status));

export const priorityTag = (priority) =>
  priority ? `<span class="priority tone-${priorityColor(priority)}">${esc(priority)}</span>` : '';

/** How many days until this request is needed: 0 today, negative once it has passed, null without a date. */
export function daysToNeeded(r) {
  const day = (iso) => Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  const n = r.needed_by ? Math.round((day(r.needed_by) - day(todayISO())) / 86400000) : NaN;
  return Number.isFinite(n) ? n : null;
}
/** The Treasurer's lists: what's needed within this many days is close. */
export const NEEDED_SOON_DAYS = 7;
/** Late already, or needed within a week. */
export const neededSoon = (r) => daysToNeeded(r) !== null && daysToNeeded(r) <= NEEDED_SOON_DAYS;
/** "5 days late" (red), "today", "in 3 days"; nothing while it's further off. */
export function neededWords(r) {
  if (!neededSoon(r)) return '';
  const n = daysToNeeded(r);
  const days = (x) => `${x} day${x === 1 ? '' : 's'}`;
  return n < 0 ? `<span class="late-tag">${days(-n)} late</span>` : `<span class="needed-near">${n ? `in ${days(n)}` : 'today'}</span>`;
}

/** Is `needed_by` today or earlier (and still in an open status)? */
export function isOverdue(r) {
  return r.needed_by && r.needed_by <= todayISO() && ![STATUS.ORDERED, STATUS.RECEIVED, STATUS.REJECTED, STATUS.CANCELLED].includes(r.status);
}

/**
 * Render a table of requests. Each column: { label, cell(r) => html, className }.
 * Rows link to the request detail page.
 */
/**
 * group (optional): { of: (row) => key, order: [key, …], head: (key) => html } puts the rows under one header row per
 * group (Linear-style), in `order` (keys not in it come after, blank last), keeping the sort inside each group.
 */
/** Initials in a small circle (Linear-style), for a person's name in lists and on record pages. */
export const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
export function personChip(name) {
  return `<span class="os-person"><span class="os-avatar" aria-hidden="true">${esc(initials(name))}</span><span>${esc(name)}</span></span>`;
}

export function requestTable(rows, columns, emptyMessage = 'Nothing here yet.', sort = null, group = null) {
  if (!rows.length) return `<div class="empty">${esc(emptyMessage)}</div>`;
  if (sort) rows = sortRows(rows, columns, sort);
  const head = columns
    .map((c) => {
      if (!sort || !c.sort) return `<th class="${c.className || ''}" data-col="${esc(c.key)}">${esc(c.label)}</th>`;
      const active = sort.key === c.key;
      const aria = active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none';
      return `<th class="${c.className || ''} sortable${active ? ' sorted' : ''}" data-col="${esc(c.key)}" aria-sort="${aria}">
        <button type="button" class="sort-btn" data-sort="${esc(c.key)}" title="Sort by ${esc(c.label)}">${esc(c.label)}<span class="sort-ind" aria-hidden="true">${
          active ? (sort.dir === 'desc' ? '▼' : '▲') : '↕'
        }</span></button></th>`;
    })
    .join('');
  // Phones hide the header row (card layout), so offer a "Sort by" menu instead.
  const sortBar = sort ? `<div class="sort-bar"><label>Sort by ${sortSelect(columns, sort)}</label></div>` : '';
  const rowHTML = (r) => `<tr class="clickable" data-href="#/requests/${esc(r.request_number)}">
        ${columns.map((c) => `<td class="${c.className || ''}${c.primary ? ' cell-primary' : ''}" data-col="${esc(c.key)}" data-label="${c.primary ? '' : esc(c.label)}">${c.cell(r)}</td>`).join('')}
      </tr>`;
  let body;
  if (group) {
    const buckets = new Map();
    for (const r of rows) {
      const k = group.of(r) ?? '';
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(r);
    }
    const rank = (k) => (k === '' ? 1e9 : group.order.includes(k) ? group.order.indexOf(k) : 1e6);
    body = [...buckets.keys()].sort((a, b) => rank(a) - rank(b) || String(a).localeCompare(String(b))).map((k) => `<tr class="list-group"><th colspan="${columns.length}" scope="colgroup">
        <span class="list-group-name">${group.head(k)}</span><span class="list-group-n">${buckets.get(k).length}</span></th></tr>${buckets.get(k).map(rowHTML).join('')}`).join('');
  } else body = rows.map(rowHTML).join('');
  return `${sortBar}<div class="table-wrap"><table class="table stack-mobile request-cards${group ? ' is-grouped' : ''}" data-fit><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** "Sort by", for phones, where the column headings don't show. bindSorting() wires it. */
export const sortSelect = (columns, sort) => `<select data-sort-select aria-label="Sort by">${columns
  .filter((c) => c.sort)
  .flatMap((c) =>
    [c.defaultDir || 'asc', c.defaultDir === 'desc' ? 'asc' : 'desc'].map(
      (dir) => `<option value="${esc(c.key)}:${dir}" ${sort.key === c.key && sort.dir === dir ? 'selected' : ''}>${esc(c.label)} (${esc((c.dirLabels || DIR_LABELS)[dir])})</option>`
    )
  )
  .join('')}</select>`;

// ---- Sorting ----------------------------------------------------------------

const DIR_LABELS = { asc: 'A → Z', desc: 'Z → A' };
const DATE_LABELS = { desc: 'newest first', asc: 'oldest first' };
const NUM_LABELS = { desc: 'highest first', asc: 'lowest first' };

const isBlank = (v) => v === null || v === undefined || v === '';

/** Sort rows by the column `sort.key` (`sort.dir` 'asc' | 'desc'). Blanks always go last. */
export function sortRows(rows, columns, sort) {
  const col = columns.find((c) => c.key === sort?.key);
  if (!col?.sort) return rows;
  const dir = sort.dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = col.sort(a);
    const y = col.sort(b);
    if (isBlank(x) || isBlank(y)) return isBlank(x) === isBlank(y) ? 0 : isBlank(x) ? 1 : -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
    return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * dir;
  });
}

/**
 * Make the tables rendered inside `container` sortable. `state` ({ key, dir }) is
 * updated in place; `redraw()` re-renders. Clicking the active column flips the
 * direction; a new column starts in its natural direction (e.g. newest first).
 */
export function bindSorting(container, state, columns, redraw) {
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sort]');
    if (!btn) return;
    const col = columns.find((c) => c.key === btn.dataset.sort);
    if (state.key === col.key) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    else Object.assign(state, { key: col.key, dir: col.defaultDir || 'asc' });
    redraw();
  });
  container.addEventListener('change', (e) => {
    if (!e.target.matches('[data-sort-select]')) return;
    const [key, dir] = e.target.value.split(':');
    Object.assign(state, { key, dir });
    redraw();
  });
}

// Requests from an earlier season (still waiting on someone) are labelled with it.
let currentSeason = '';
export const setCurrentSeason = (s) => (currentSeason = s || '');
export const seasonTag = (r) =>
  r.season && currentSeason && r.season !== currentSeason ? ` <span class="season-tag" title="From an earlier season">${esc(r.season)}</span>` : '';

/** Common column definitions, reused across the list pages. */
export const COLUMNS = {
  id: { label: 'Request ID', className: 'nowrap', cell: (r) => `<a class="mono" href="#/requests/${esc(r.request_number)}">${esc(r.request_number)}</a>`, sort: (r) => r.request_number },
  /** When it was requested — more useful in lists than the SG number. */
  requested: {
    label: 'Requested',
    className: 'nowrap',
    cell: (r) => `<time datetime="${esc((r.created_at || '').slice(0, 10))}">${fmtDate(r.created_at)}</time>`,
    sort: (r) => r.created_at,
    defaultDir: 'desc',
    dirLabels: DATE_LABELS,
  },
  title: {
    label: 'Title',
    primary: true,
    cell: (r) =>
      `<a class="cell-title title-link" href="#/requests/${esc(r.request_number)}">${esc(r.title || 'Untitled request')}</a> ${showPriorityInLists(r.priority) ? priorityTag(r.priority) : ''}${seasonTag(r)}`,
    sort: (r) => r.title,
  },
  requester: { label: 'Requester', cell: (r) => (r.requester ? personChip(r.requester) : '—'), sort: (r) => r.requester },
  subsystem: { label: 'Subsystem', cell: (r) => optionChip('subsystem', r.subsystem), sort: (r) => r.subsystem },
  total: {
    label: 'Total',
    className: 'num',
    // How big the order is, under its total (approvers notice a 30-item order).
    cell: (r) => `${fmtMoney(r.total)}${r.items?.length > 1 ? `<div class="muted small nowrap">${r.items.length} items</div>` : ''}`,
    sort: (r) => Number(r.total) || 0,
    defaultDir: 'desc',
    dirLabels: NUM_LABELS,
  },
  status: {
    label: 'Status',
    cell: (r) => stateBadge(r) + stepTag(r) + selfApprovedTag(r),
    // Workflow order, not alphabetical; approved requests by their purchasing step when it's shown.
    sort: (r) => STATUSES.indexOf(r.status) + (r.purchaseStep ? Math.max(0, STEPS.findIndex((x) => x.key === requestStep(r))) / 100 : 0),
    dirLabels: { asc: 'Draft → Received', desc: 'Received → Draft' },
  },
  neededBy: {
    label: 'Needed By',
    cell: (r) => `<span class="${isOverdue(r) ? 'overdue' : ''}">${fmtDate(r.needed_by).replace(/, \d{4}$/, '<span class="yr">$&</span>')}</span>`,   // (phones leave out the year)
    sort: (r) => r.needed_by,
    dirLabels: { asc: 'soonest first', desc: 'latest first' },
  },
  vendors: { label: 'Vendor', cell: (r) => esc(r.vendors.join(', ') || '—'), sort: (r) => r.vendors[0] },
  approvedOn: {
    label: 'Approved',
    cell: (r) => fmtDate(r.latest_approval?.created_at),
    sort: (r) => r.latest_approval?.created_at,
    dirLabels: { asc: 'oldest first', desc: 'newest first' },
  },
  orderedOn: {
    label: 'Ordered',
    // While it's still on its way: how long it's been, highlighted after two weeks.
    cell: (r) => {
      const d = r.already_paid ? null : r.order?.order_date;
      if (!d) return '—';
      const days = Math.floor((Date.now() - new Date(`${String(d).slice(0, 10)}T12:00:00`)) / 86400000);
      const age = r.status === STATUS.ORDERED && days >= 1
        ? ` <span class="${days > LATE_DELIVERY_DAYS ? 'late-tag' : 'muted small'}" title="Ordered ${days} days ago">${days} day${days === 1 ? '' : 's'}</span>`
        : '';
      return fmtDate(d) + age;
    },
    sort: (r) => (r.already_paid ? null : r.order?.order_date),
    dirLabels: { asc: 'oldest first', desc: 'newest first' },
  },
  orderNumber: { label: 'Ticket #', cell: (r) => esc(r.order?.department_order_number || '—'), sort: (r) => r.order?.department_order_number },
  receivedOn: {
    label: 'Received',
    cell: (r) => fmtDate(r.order?.received_date),
    sort: (r) => r.order?.received_date,
    dirLabels: { asc: 'oldest first', desc: 'newest first' },
  },
  season: { label: 'Season', className: 'nowrap', cell: (r) => esc(r.season || '—'), sort: (r) => r.season },
  shipping: {
    label: 'Shipping',
    className: 'num',
    cell: (r) => (r.shipping ? fmtMoney(r.shipping) : '—'),
    sort: (r) => Number(r.shipping) || 0,
    defaultDir: 'desc',
    dirLabels: NUM_LABELS,
  },
  itemCount: { label: 'Items', className: 'num', cell: (r) => String(r.items.length), sort: (r) => r.items.length, defaultDir: 'desc', dirLabels: NUM_LABELS },
  // The Treasurer's columns (025). `r.purchase` (its Finances line) is attached by the Queue page;
  // `r.editable` makes the step a dropdown and the note editable there.
  step: {
    label: 'Step',
    className: 'nowrap',
    cell: (r) => {
      const key = requestStep(r);
      if (!key) return '—';
      if (r.editable && r.status === STATUS.APPROVED) {
        return `<select class="step-select step-${esc(stepOf(key).tone)}" data-step-for="${esc(r.id)}" aria-label="Purchasing step">${stepChoices((x) => COMMITTED.has(x.key), key)
          .map((x) => `<option value="${esc(x.key)}" ${x.key === key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`;
      }
      return `<span class="step-chip step-${esc(stepOf(key).tone)}">${esc(stepOf(key).label)}</span>`;
    },
    sort: (r) => STEPS.findIndex((x) => x.key === requestStep(r)),
  },
  treasurerNote: {
    label: 'Treasurer notes',
    className: 'note-cell',
    cell: (r) => `<span class="note-text">${esc(r.purchase?.notes || '')}</span>${r.editable
      ? `<button type="button" class="icon-btn note-edit" data-note-for="${esc(r.id)}" title="${r.purchase?.notes ? 'Edit note' : 'Add a note'}" aria-label="Edit note">✎</button>` : ''}`,
    sort: (r) => r.purchase?.notes || '',
  },
  arrived: {
    label: 'Arrived',
    className: 'nowrap',
    cell: (r) => {
      if (r.already_paid || !r.items.some((i) => 'arrived_on' in i)) return '—';
      const n = r.items.filter((i) => i.arrived_on).length;
      return n ? `<span class="${n === r.items.length ? 'arrived-tag' : ''}">${n} of ${r.items.length}</span>` : '<span class="muted">None yet</span>';
    },
    sort: (r) => (r.items.length ? r.items.filter((i) => i.arrived_on).length / r.items.length : 0),
    defaultDir: 'desc',
  },
};

/** Where a request is with purchasing: the Treasurer's step before ordering, then from its status. */
function requestStep(r) {
  if (r.status === STATUS.APPROVED) {
    if (r.purchase === undefined) return !r.purchaseStep ? '' : COMMITTED.has(r.purchaseStep) ? r.purchaseStep : 'to_submit';
    return COMMITTED.has(r.purchase?.dept_status) ? r.purchase.dept_status : 'to_submit';
  }
  return { Ordered: 'ordered', Received: 'received', Cancelled: 'cancelled' }[r.status] || '';
}
for (const [key, col] of Object.entries(COLUMNS)) col.key = key;

/**
 * Pages grouped under one top-bar item get small tabs at the top:
 * Requests (this season, Archive, Excel download) and Queue (approving, ordering).
 */
const PAGE_GROUPS = {
  requests: [['requests', 'Requests'], ['archive', 'Archive'], ['export', 'Download Excel']],
  queue: [['approvals', 'To approve'], ['treasurer', 'To order & deliveries']],
};
export function pageTabs(group, active) {
  return `<nav class="page-tabs" aria-label="${group === 'queue' ? 'Queue' : 'Requests'}">${PAGE_GROUPS[group]
    .map(([key, label]) => `<a href="#/${key}" ${key === active ? 'class="active" aria-current="page"' : ''}>${esc(label)}${group === 'queue' ? ` <span class="nav-count" data-tab-count="${key}" hidden></span>` : ''}</a>`)
    .join('')}</nav>`;
}

/**
 * One page header everywhere: the name on the left; on the right one main button, then this "⋯" with the rest.
 * items: buttons or links as HTML (blank ones are skipped). They keep their ids, so a page wires them as usual.
 */
export function moreMenu(items, label = 'More actions') {
  const list = items.filter(Boolean);
  return list.length ? `<details class="head-more"><summary class="btn" aria-label="${esc(label)}" title="${esc(label)}">⋯</summary><div class="head-more-pop">${list.join('')}</div></details>` : '';
}
if (typeof document !== 'undefined') {
  // picking something, a click elsewhere, or Esc closes it
  document.addEventListener('click', (e) => document.querySelectorAll('details.head-more[open]').forEach((d) => {
    if (!d.contains(e.target) || e.target.closest('.head-more-pop')) d.open = false;
  }));
  // placed against the window, so a scrolling table or tab row can't cut it off
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.matches?.('details.head-more') || !d.open) return;
    document.querySelectorAll('details.head-more[open]').forEach((x) => { if (x !== d) x.open = false; });
    const pop = d.querySelector('.head-more-pop');
    const r = d.querySelector('summary').getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${r.bottom + 4 + pop.offsetHeight > innerHeight ? Math.max(8, r.top - pop.offsetHeight - 4) : r.bottom + 4}px`;
  }, true);
  addEventListener('scroll', () => document.querySelectorAll('details.head-more[open]').forEach((d) => { d.open = false; }), { passive: true });
  document.addEventListener('keydown', (e) => {
    const d = e.key === 'Escape' && document.querySelector('details.head-more[open]');
    if (d) (d.open = false, d.querySelector('summary').focus());
  });
}

/** Make clickable table rows navigate (event delegation, once per view). */
export function bindRowLinks(el) {
  el.addEventListener('click', (e) => {
    if (e.target.closest('a, button, input, select, textarea')) return;
    const row = e.target.closest('tr[data-href]');
    if (row) location.hash = row.dataset.href;
  });
}

/**
 * For what a page can open without, but mustn't stay quiet about: "it didn't load" must never look like "there is
 * nothing here". Wrap each such read, saying what it is, and put note() near the top of the page:
 *
 *   const load = softReads();
 *   const swaps = await load(ev.swaps(), [], 'shift swaps');
 *   el.innerHTML = `${load.note()}…`;
 *
 * A read that fails because the person signed out meanwhile isn't reported (whoAsked.js).
 *
 * Don't use it for money, for finding duplicates, or for text that gets saved back: let those fail.
 */
export function softReads() {
  const missed = [];
  const asked = whoAsks();
  const load = (promise, fallback, what) => Promise.resolve(promise).catch(async (err) => {
    if (await leftSince(asked)) return fallback;
    console.error(`Couldn't load ${what}`, err);
    if (!missed.includes(what)) missed.push(what);
    return fallback;
  });
  load.missed = missed;
  load.note = (then = '') => {
    if (!missed.length) return '';
    const list = missed.length === 1 ? missed[0] : `${missed.slice(0, -1).join(', ')} and ${missed.at(-1)}`;
    return `<div class="alert alert-warning small" role="alert" data-missed>Couldn't load ${esc(list)}. ${then ? `${esc(then)} ` : ''}Reload the page to try again.</div>`;
  };
  return load;
}

export function errorBox(err) {
  err = err instanceof Error || err?.message ? err : new Error(String(err));
  const details = err.details?.length ? `<ul>${err.details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : '';
  return `<div class="alert alert-error" role="alert"><strong>${esc(friendlyMessage(err))}</strong>${details}</div>`;
}

// ---- One-shot message after moving to the next page ("Request submitted") ----------------
// Shown as the shared toast at the bottom of the screen (shared/toast.js), like every other "done" message.

let flash = null;
export function setFlash(message, type = 'success') {
  flash = { message, type };
}
/** Called while the next page draws: shows the message once and returns '' (pages still put ${takeFlash()} in their HTML). */
export function takeFlash() {
  const f = flash;
  flash = null;
  if (f) setTimeout(() => toast(f.message, f.type === 'success' ? 'ok' : 'bad'), 0);
  return '';
}

/** 142: a deleted account: only the name is left, for what they did. Never somebody to pick. */
export const isDeleted = (p) => /^deleted:/.test(p?.email || '');

// ---- Copy to clipboard (Treasurer: paste into purchasing forms) ------------

/**
 * A small copy button for `value`. Nothing is rendered for empty values.
 * keep: also shown on phones (where the rest are hidden to cut clutter).
 */
export function copyButton(value, label = 'value', { keep = false } = {}) {
  if (value === null || value === undefined || String(value).trim() === '') return '';
  return `<button type="button" class="copy-btn${keep ? ' copy-keep' : ''}" data-copy="${esc(value)}" title="Copy ${esc(label)}" aria-label="Copy ${esc(label)}">
    <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/></svg>
  </button>`;
}

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Older browsers / non-secure contexts
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/** Wire up every [data-copy] button inside `el` (once per view). */
export function bindCopyButtons(el) {
  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    await writeClipboard(btn.dataset.copy);
    btn.classList.add('copied');
    const label = btn.dataset.copiedLabel;
    if (label) btn.dataset.text ??= btn.textContent, (btn.textContent = label);
    setTimeout(() => {
      btn.classList.remove('copied');
      if (label) btn.textContent = btn.dataset.text;
    }, 1200);
  });
}

/**
 * Tables marked data-fit become cards (the phone layout) whenever they're wider than
 * their box, e.g. a request with many item columns on a laptop. Phones always get the
 * cards from the CSS. Call once with the page container; it follows re-renders.
 */
export function fitTables(root) {
  const watched = new WeakSet();
  const later = () => setTimeout(checkAll, 0); // after the current render
  const resize = new ResizeObserver(later);
  function check(table) {
    const wrap = table.parentElement;
    if (!wrap || window.innerWidth <= 640) return table.classList.remove('is-stacked');
    table.classList.remove('is-stacked'); // measure the table as a table
    const over = wrap.scrollWidth > wrap.clientWidth + 1 || table.offsetWidth > wrap.clientWidth + 1;
    table.classList.toggle('is-stacked', over);
  }
  function checkAll() {
    for (const table of root.querySelectorAll('table[data-fit]')) {
      if (!watched.has(table)) {
        watched.add(table);
        resize.observe(table.parentElement);
      }
      check(table);
    }
  }
  let queued = false;
  new MutationObserver((records) => {
    // Our own class changes don't count; new rows, columns or pages do.
    if (queued || records.every((r) => r.type === 'attributes')) return;
    queued = true;
    setTimeout(() => ((queued = false), checkAll()), 0);
  }).observe(root, { childList: true, subtree: true });
  window.addEventListener('resize', later);
  checkAll();
}

/**
 * Admin pages: the group's pages (adminHeader's .admin-subnav, with its "where this applies" line) go in a column
 * on the left and the page itself on the right, instead of two rows of pills above it. Every Admin view renders
 * adminHeader() + its content into the page, so this moves them once each time that happens (before the browser
 * draws, so nothing jumps). Phones (720px and below) keep the "jump to" menu; the column stacks at 760px.
 */
export function adminSideNav(root) {
  const watched = new WeakSet();
  const pageObserver = new MutationObserver((records) => wrap(records[0].target));
  function wrap(page) {
    const top = page?.querySelector(':scope > .admin-top');

    const sub = top?.querySelector(':scope > .admin-subnav');
    if (!sub) return;
    const grid = document.createElement('div');
    grid.className = 'admin-layout';
    const side = document.createElement('aside');
    side.className = 'admin-side';
    const main = document.createElement('div');
    main.className = 'admin-main';
    const scope = top.querySelector(':scope > .admin-scope');
    if (scope) side.append(scope);
    side.append(sub);
    let n = top.nextSibling;
    while (n) { const next = n.nextSibling; main.append(n); n = next; }
    grid.append(side, main);
    top.after(grid);
    top.classList.add('has-side');
  }
  // The router puts each page in its own <div> inside root; a view may redraw that <div> later (after a save).
  function watch() {
    for (const page of root.children) {
      if (!watched.has(page)) { watched.add(page); pageObserver.observe(page, { childList: true }); }
      wrap(page);
    }
  }
  new MutationObserver(watch).observe(root, { childList: true });
  watch();
}

/** Ask for a line of text in a one.solar dialog (shared/ask.js, which also has ask() for yes / no). */
export { askText } from '../../shared/ask.js';

/** What came back so far for a purchase on Finances (a ledger line): "$60.00 of $108.60". '' when nothing did. */
export function refundedSoFar({ amount, refunded }) {
  if (!(refunded > 0)) return '';
  const more = Math.round((refunded - amount) * 100) / 100;
  return more > 0 ? `${fmtMoney(refunded)}, ${fmtMoney(more)} more than it cost` : more === 0 ? `${fmtMoney(refunded)}, all of it` : `${fmtMoney(refunded)} of ${fmtMoney(amount)}`;
}

/** Why this much can't come back for a purchase: more than what's left of its cost. '' when it can. */
export function tooMuchBack({ amount, refunded = 0 }, back) {
  const left = Math.max(0, Math.round((amount - refunded) * 100) / 100);
  if (back <= left) return '';
  if (!(refunded > 0)) return `That's more than the ${fmtMoney(amount)} it cost.`;
  return left ? `That's more than the ${fmtMoney(left)} that's left. It cost ${fmtMoney(amount)}, and ${fmtMoney(refunded)} was refunded already.` : `All of the ${fmtMoney(amount)} it cost was refunded already.`;
}

/** What to know before cancelling an order (144), as sentences. facts: api.cancelFacts(); refunded is null for who doesn't see Finances. */
export function cancelNotes(facts) {
  if (!facts) return [];
  const back = Number(facts.refunded);
  const total = Number(facts.total);
  const here = (facts.here || []).map((x) => `"${x}"`);   // a name can have a comma in it
  const names = here.length > 3 ? `${here.slice(0, 3).join(', ')} and ${here.length - 3} more` : here.join(', ');
  return [
    ...(back > 0 ? [back < total ? `${fmtMoney(back)} of its ${fmtMoney(total)} was refunded already, so cancelling takes the other ${fmtMoney(total - back)} off the budget.`
      : back > total ? `${fmtMoney(back)} was refunded already, ${fmtMoney(back - total)} more than the ${fmtMoney(total)} it cost. Cancelling stops counting that ${fmtMoney(back - total)} too.`
      : `Its ${fmtMoney(total)} was refunded already, so cancelling changes nothing in the budget.`] : []),
    ...(here.length ? [`Already here: ${names}. Cancelling takes ${here.length === 1 ? 'its' : 'their'} cost off the budget too. To keep counting what came, don't cancel: use Edit items on the order to take off what isn't coming.`] : [])];
}
