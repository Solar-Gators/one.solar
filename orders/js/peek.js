/**
 * "Peek": a click on a row in a list opens that record in a panel on the right, without leaving the list
 * (Orders → Requests, Inventory → Items; W1: Workbench work items from the List, Board, Backlog, Timeline and
 * Calendar). The panel shows the record's own page, so everything on it works the same.
 *   - Only × or Esc closes it, never something done to the record. Esc first closes what's open in it, or leaves the box
 *     being written in. ↑ / ↓ (or K / J) open the previous / next row; "Open full page" goes to the record's page.
 *   - Ctrl / ⌘ / Shift / middle click, and phones (up to 760px wide), still open the full page.
 *   - Drawn again after a save, it keeps its place, the focus and what was being typed (keepTyping.js). Anything changed
 *     in it shows in the list behind it: at once where the address says which record is open (share), else when it closes.
 *   - The open panel is one step in the browser's history: Back closes it (the list stays as it is), Forward opens it
 *     again. With a dialog open, Back closes only that, and asks first if it's half filled in (shared/half-filled.js). The next record takes the same step. history.state: { panel: its record, over: a step of its own, who }.
 *   - Opened from the keyboard, the panel takes the keyboard; closing it goes back to the row.
 *
 *   bindPeek(listContainer, { ctx: { config, rerender } });        // rows: <tr data-href="#/requests/SG27-104">
 *   bindPeekLinks(container, { ctx, share });                       // any <a href="#/projects/item/BAT-8"> in it
 *   bindPeekLists(app, { config, rerender });                       // every other list a request or a part stands in (main.js), also by
 *                                                                     its address in its own app: "…/orders/#/requests/SG27-104"
 *   share(href) gives the address to show while that record is open (share(null) when it closes), so the view
 *   with the record open can be copied and sent; openPeek(container, href, opts) opens one from such an address.
 */
import { esc } from './ui.js';
import { carryTyping, restoreTyping } from './keepTyping.js';
import { keepSections, onStep } from './keepPlace.js';
import { toast } from '../../shared/toast.js';
import { draftOwner } from '../../shared/drafts.js';
import { isLocked } from '../../shared/person-lock.js';
import { closeAsking, topDialog } from '../../shared/half-filled.js';
import { againIn, loadError } from './tryAgain.js';
import { appUrl } from '../../shared/onesolar.js';
import { inList, ownRecord } from './ownRecord.js';

// Which pages can be peeked, by their address: the record's id from the address, and how to draw its page.
const KINDS = [
  { re: /^#\/requests\/([^/?]+)$/, label: 'Request', app: 'orders', view: async () => (await import('./views/requestDetail.js')).renderRequestDetail },
  { re: /^#\/inventory\/items\/([^/?]+)$/, label: 'Item', app: 'inventory', css: 'inventory.css', view: async () => (await import('./views/inventory/item.js')).renderInvItem, skip: (id) => id === 'new' },
  { re: /^#\/events\/dates\/([^/?]+)$/, label: 'Team date', app: 'events', view: async () => (await import('./views/events/dates.js')).renderTeamDate },
  { re: /^#\/projects\/item\/([^/?]+)$/, label: 'Work item', app: 'projects', wide: true, view: async () => (await import('./views/projects/item.js')).renderItem },
];
const LINKS = 'a[href*="#/"]';
const hrefOf = (node) => ownRecord(node?.dataset?.href || node?.getAttribute?.('href') || '');
const markOf = (node) => node.closest?.('.kcard, .pm-g-label, tr, li, .pm-cal-item') || node;
const kindOf = (href) => {
  for (const k of KINDS) {
    const m = String(href || '').match(k.re);
    if (m && !k.skip?.(decodeURIComponent(m[1]))) return { kind: k, id: decodeURIComponent(m[1]) };
  }
  return null;
};
/** "Open full page": in the record's own app. */
const fullOf = (kind, href) => (kind.app === document.body.dataset.app ? href : appUrl(`${kind.app}/${href}`));
/** A page of another app is drawn with that app's styles. */
const styled = (name) => !name || document.querySelector(`link[href$="css/${name}"]`) || new Promise((ok) => {
  document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: appUrl(`orders/css/${name}`), onload: ok, onerror: ok }));
});
const narrow = () => matchMedia('(max-width: 760px)').matches;
const typing = (t) => !!t?.closest?.('input, textarea, select, [contenteditable="true"]');

/** A click made with Enter and not with the mouse. */
const byKeyboard = (e) => e.detail === 0;
/** Back to the list: the row's own link when it has one (a table row itself can't hold the keyboard). */
const focusRow = (row) => (row?.matches('tr:not([tabindex])') ? row.querySelector(`a[href="${CSS.escape(hrefOf(row))}"]`) || row.querySelector('a[href]') || row : row)?.focus({ preventScroll: true });

let panel = null;   // the one panel on the page: { el, body, list, href, changed, ctx, seq }
let closing = null;   // × or Esc is on its way back to the list's own step: { p, done (a promise) }
const bound = new WeakMap();   // the lists that open records beside them ([data-peeks]): { ctx, share, only }
let wide = null;   // the whole page (bindPeekLists): for what stands in no list of its own

/** The address and history.state for the open record: a new step when the panel opens over its list, else the one there is. */
function mark(href, share, opened) {
  const state = { ...history.state, panel: href, who: draftOwner() };
  if (opened && !history.state?.panel) history.pushState({ ...state, over: true }, '', share?.(href));
  else history.replaceState(state, '', share?.(href));
}

/** Closed with × or Esc: the panel's step goes too, or Back would do nothing the next time. `gone`: Forward has nothing to open. */
async function unmark(p, gone) {
  const { panel: open, over, who, ...list } = history.state || {};
  if (!over || gone) history.replaceState(list, '', p.share?.(null));
  if (!over) return;
  const done = new Promise((ok) => {
    addEventListener('popstate', () => setTimeout(ok), { once: true });
    setTimeout(ok, 1000);
  });
  closing = { p, done };
  history.back();
  await done;
  closing = null;
}

/** The record this step in the history is about. True: the address is right too. */
function openMarked() {
  const { panel: href, who, over, ...list } = history.state;
  if (who !== draftOwner()) return void history.replaceState(list, '');   // someone else had it open
  const lists = [...document.querySelectorAll('[data-peeks]'), ...(wide ? [wide] : [])];
  const at = lists.find((l) => rowsOf(l).some((r) => hrefOf(r) === href)) || lists[0];
  return !!at && openPeek(at, href, bound.get(at)) && !!bound.get(at).share;
}

onStep((state) => {
  if (isLocked()) return true;
  if (!closing && !panel && !state?.panel) return null;   // not about the panel
  const { share } = closing?.p || panel || {};
  if (closing) share && history.replaceState(state, '', share(null));
  else if (panel && !state?.panel) {
    const dialog = topDialog();
    if (dialog) {   // Back closes that first: the panel stays, and so does its step
      history.forward();
      closeAsking(dialog);
    } else {
      if (document.querySelector('.pm-pick')) import('./views/projects/pick.js').then((p) => p.closePicker());   // it's there already when one is open
      close({ stepped: true });
    }
  } else if (state?.panel) return state.panel === panel?.href || openMarked();   // (the same one: a dialog was closed instead)
  return !!share;
}, reopen);
/** After a page is drawn: back from a record's full page, or loaded again, the panel is as it was. And one that was opened
 *  while the page was being drawn belongs to the list that's gone: it goes on with the new one. */
export function reopen() {
  if (history.state?.panel && !panel?.list.isConnected && !closing && !isLocked()) openMarked();
  else if (panel?.list.isConnected) relisted(panel.list);   // the list is on screen only now: ↑ ↓ find their place in it
}

function rowsOf(list) {
  // rows with data-href, or (W1) links to records: one per record, in page order
  const seen = new Set(), { only } = bound.get(list) || {};
  return [...list.querySelectorAll(`:is(tr, li)[data-href], ${LINKS}`)].filter((r) => {
    const h = hrefOf(r);
    if ((r.matches('a') && r.closest('tr[data-href]')) || !kindOf(h) || r.offsetParent === null || seen.has(h) || (only && !only(r, h))) return false;
    return seen.add(h), true;
  });
}

/** Tell the list which record is open beside it (null: none): the Timeline keeps its bar in view. */
const tell = (list, href) => list.dispatchEvent(new CustomEvent('peek', { detail: href }));
/** The list was drawn (again), maybe after the panel was there: its row is marked, and ↑ ↓ know where they are. */
export function relisted(list) {
  if (panel?.list !== list) return;
  const row = rowsOf(list).find((r) => hrefOf(r) === panel.href);
  if (row) ((panel.lastRow = row), markOf(row).classList.add('is-peeked'));
  steps();
  tell(list, panel.href);
}
/** Close it from the page (the Timeline's Present). */
export const closePeek = () => close({ refresh: false });

async function close({ refresh = true, leaving = false, stepped = false, gone = false } = {}) {
  if (!panel) return;
  const p = panel;
  const had = p.el.contains(document.activeElement);
  panel = null;
  p.el.remove();
  document.body.classList.remove('has-peek');
  document.querySelectorAll('.is-peeked').forEach((r) => r.classList.remove('is-peeked'));
  tell(p.list, null);
  removeEventListener('hashchange', onHash);
  // on the way to another page the address is that page's already: putting the board's there would send the next save back to the board
  if (stepped && p.share) history.replaceState(history.state, '', p.share(null));
  document.removeEventListener('keydown', onKey, true);
  if (refresh) focusRow(p.lastRow);
  if (!leaving && !stepped) await unmark(p, gone);
  if (!refresh || !p.changed || !(p.share || p.list.isConnected)) return;
  await p.ctx.rerender?.();
  // the list was drawn again, so that row is a new one (unless they've gone on to something else meanwhile)
  if (!had || panel || document.activeElement !== document.body) return;
  const list = p.list.isConnected ? p.list : p.list.id && document.getElementById(p.list.id);
  if (list) focusRow(rowsOf(list).find((r) => hrefOf(r) === p.href));
}
const onHash = () => close({ refresh: false, leaving: true });   // a link in the panel went to another page

function onKey(e) {
  if (!panel || document.querySelector('dialog[open], .os-pal:not([hidden])')) return;
  if (e.key === 'Escape') {
    const t = e.target, menu = panel.body.querySelector('details[open].pm-more, details[open].head-more');
    if (menu) menu.open = false;
    else if (document.querySelector('.pm-pick, .rt-link:not([hidden])') || t.closest?.('.pm-ief')) return;   // it closes itself
    else if (typing(t)) return void setTimeout(() => document.activeElement === t && !e.defaultPrevented && panel?.el.focus({ preventScroll: true }));   // out of the box; the next Esc closes the panel
    else close();
    e.preventDefault();
    return e.stopPropagation();
  }
  if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
  if (!step) return;
  const rows = rowsOf(panel.list);
  const i = rows.findIndex((r) => hrefOf(r) === panel.href);
  // approved, so it left the list: the next one has moved up into its place
  const next = i < 0 && panel.at >= 0 ? rows[step > 0 ? panel.at : panel.at - 1] : rows[i + step];
  if (!next) return;
  e.preventDefault();
  e.stopPropagation();
  show(panel.list, next, panel.ctx);
}

async function show(list, row, ctx, share = null, takeKeyboard = false, linked = false) {
  if (closing) await closing.done;
  const href = hrefOf(row);
  const found = kindOf(href);
  if (!found) return;
  const opened = !panel && !linked;
  if (!panel) {
    const el = document.createElement('aside');
    el.className = 'peek';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Preview');
    el.tabIndex = -1;   // can hold the keyboard itself, so ↑ ↓ J K and Esc work as soon as it opens
    el.innerHTML = `<div class="peek-head">
        <button type="button" class="btn btn-sm btn-ghost" data-peek-prev title="Previous (↑)" aria-label="Previous">↑</button>
        <button type="button" class="btn btn-sm btn-ghost" data-peek-next title="Next (↓)" aria-label="Next">↓</button>
        <span class="peek-title muted small"></span>
        <a class="btn btn-sm" data-peek-full href="#">Open full page</a>
        <button type="button" class="btn btn-sm btn-ghost" data-peek-close title="Close (Esc)" aria-label="Close">×</button>
      </div><div class="peek-body"></div>`;
    document.body.append(el);
    document.body.classList.add('has-peek');
    panel = { el, body: el.querySelector('.peek-body'), list, ctx, share, changed: false, seq: 0 };
    el.querySelector('[data-peek-close]').onclick = () => close();
    el.querySelector('[data-peek-prev]').onclick = () => onKey({ key: 'ArrowUp', target: el, preventDefault() {}, stopPropagation() {} });
    el.querySelector('[data-peek-next]').onclick = () => onKey({ key: 'ArrowDown', target: el, preventDefault() {}, stopPropagation() {} });
    // saving anything in the panel means the list may be out of date
    el.addEventListener('submit', () => (panel && (panel.changed = true)), true);
    el.addEventListener('click', (e) => { if (panel && e.target.closest('.peek-body button')) panel.changed = true; }, true);
    addEventListener('hashchange', onHash);
    document.addEventListener('keydown', onKey, true);
  }
  panel.list = list;   // two lists on a page share the panel
  panel.ctx = ctx;
  panel.href = href;
  panel.lastRow = row;
  panel.el.classList.toggle('peek-wide', !!found.kind.wide && !ctx.slim);
  panel.el.classList.toggle('peek-slim', !!ctx.slim);
  document.querySelectorAll('.is-peeked').forEach((r) => r.classList.remove('is-peeked'));
  if (row.isConnected) (markOf(row).classList.add('is-peeked'), row.scrollIntoView({ block: 'nearest' }));
  mark(href, panel.share, opened);
  panel.el.querySelector('.peek-title').textContent = found.kind.label;
  panel.el.querySelector('[data-peek-full]').setAttribute('href', fullOf(found.kind, href));
  panel.at = -1;
  steps();
  tell(list, href);

  const seq = ++panel.seq;
  const p = panel;
  if (takeKeyboard) p.el.focus({ preventScroll: true });
  // drawing the page inside again removes whatever had the keyboard: the panel keeps it, so it isn't lost to the page behind
  const keep = (redraw) => {
    const had = p.el.contains(document.activeElement);
    redraw();
    if (had && !p.el.contains(document.activeElement)) p.el.focus({ preventScroll: true });
  };
  const draw = async () => {
    const target = document.createElement('div'), who = draftOwner(), again = !!p.body.querySelector('.peek-page');
    target.className = 'peek-page';
    try {
      const [view] = await Promise.all([found.kind.view(), styled(found.kind.css)]);
      await view(target, { ...ctx, params: { id: found.id, query: new URLSearchParams(), parts: [found.id] }, rerender: () => ((p.changed = true), draw().then(() => refreshList(p))) });
    } catch (err) {
      if (again && panel === p && p.seq === seq) return void toast('It\'s saved, but the newest version didn\'t load. Close it and open it again.', 'bad');
      target.innerHTML = loadError(err, 'it');
    }
    if (panel !== p || p.seq !== seq) return;   // closed, or another row was picked meanwhile
    // drawn again after a save: the same place, the same open sections, and the button or box that had the keyboard
    keep(() => {
      const typeOn = again && carryTyping(p.body, target, who);
      const stayOn = keepSections(p.body, target, again);
      const y = again ? p.body.scrollTop : 0;
      if (again) (target.style.minHeight = `${p.body.scrollHeight}px`, setTimeout(() => (target.style.minHeight = ''), 1500));
      p.body.replaceChildren(target);
      p.body.scrollTop = y;
      if (typeOn) typeOn();
      stayOn();
    });
    restoreTyping(target);
  };
  againIn(p.body, draw);
  keep(() => (p.body.innerHTML = `<p class="muted peek-loading">Loading ${esc(found.kind.label.toLowerCase())}…</p>`));
  await draw();
}

/** Which of ↑ and ↓ have somewhere to go from the open record. */
function steps() {
  const rows = rowsOf(panel.list);
  const i = rows.findIndex((r) => hrefOf(r) === panel.href);
  if (i >= 0) panel.at = i;
  const gone = i < 0 && panel.at >= 0;   // it left the list; what followed it is now in its place
  panel.el.querySelector('[data-peek-prev]').disabled = gone ? panel.at === 0 : i <= 0;
  // (opened from a link before the list was drawn: i is -1 and Next starts at the first row)
  panel.el.querySelector('[data-peek-next]').disabled = gone ? panel.at >= rows.length : i >= rows.length - 1 && i >= 0;
}

/** Something was saved in the panel: a queue behind it (ctx.live) is drawn again straight away, counts included. */
async function refreshList(p) {
  if (panel !== p) return;
  if (p.share) {   // the page draws itself again behind the panel, and openPeek hands it the new list
    clearTimeout(p.later);
    p.later = setTimeout(() => { if (panel === p) ((p.changed = false), p.ctx.rerender?.()); }, 400);
    return;
  }
  if (!p.ctx.live || !p.list.id) return;
  await p.ctx.rerender();
  const list = document.getElementById(p.list.id);
  if (panel !== p || !list) return;
  p.list = list;
  p.changed = false;
  const row = rowsOf(list).find((r) => hrefOf(r) === p.href);
  if (row) ((p.lastRow = row), markOf(row).classList.add('is-peeked'));
  steps();
}

const binds = (list, how) => (list.setAttribute('data-peeks', ''), bound.set(list, how));

export function bindPeek(list, { ctx }) {
  if (!list) return;
  binds(list, { ctx, share: null });
  list.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || narrow()) return;
    const row = e.target.closest('tr[data-href]');
    if (!row || !kindOf(row.dataset.href)) return;
    // a control in the row (a checkbox, a menu) does its own thing; a link to the record itself peeks too
    const ctl = e.target.closest('button, input, select, textarea, label, a');
    if (ctl && !(ctl.matches('a') && ctl.getAttribute('href') === row.dataset.href)) return;
    e.preventDefault();
    e.stopPropagation();
    show(list, row, ctx, null, byKeyboard(e));
  });
}

/**
 * W1: links to records anywhere in a container (cards, list rows, timeline names, calendar entries) open in the
 * panel. A plain left click only: Ctrl / ⌘ / Shift / middle click and phones still go to the full page.
 */
export function bindPeekLinks(list, { ctx, share = null, only = null }) {
  if (!list) return;
  only ? bound.set(list, { ctx, share, only }) : binds(list, { ctx, share });
  list.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || narrow()) return;
    const a = e.target.closest(LINKS);
    if (!a || a.closest('tr[data-href]') || !kindOf(hrefOf(a)) || (only && !only(a, hrefOf(a)))) return;
    e.preventDefault();
    e.stopPropagation();
    show(list, (markOf(a) === a && rowsOf(list).find((r) => hrefOf(r) === hrefOf(a))) || a, ctx, share, byKeyboard(e));   // (from a menu: its row)
  });
}

/** A request or a part in any list of the page; lists with a way of their own (above) answer first. */
export function bindPeekLists(app, ctx) {
  wide = app;
  bindPeekLinks(app, { ctx, only: inList });
}

/** W1: open one record in the panel by its address (e.g. from ?item= in a shared link). */
export function openPeek(list, href, { ctx, share = null }) {
  if (!kindOf(href) || narrow()) return false;
  const a = (list && rowsOf(list).find((r) => hrefOf(r) === href)) || [...(list?.querySelectorAll(LINKS) || [])].find((x) => hrefOf(x) === href) || Object.assign(document.createElement('a'), { href });
  if (!a.isConnected) a.setAttribute('href', href);
  if (panel?.href === href) {   // it's open already: only the list behind it is new
    Object.assign(panel, { list: list || document.body, ctx, share, lastRow: a });
    if (a.isConnected) markOf(a).classList.add('is-peeked');
    steps();
    return true;
  }
  show(list || document.body, a, ctx, share, false, true);
  return true;
}

/** From one record to another that isn't always in the list: in the open panel. False when none is open (follow the link instead). */
export function openNext(href) {
  if (!panel || !kindOf(href)) return false;
  const a = document.createElement('a');
  a.setAttribute('href', href);
  show(panel.list, rowsOf(panel.list).find((r) => hrefOf(r) === href) || a, panel.ctx, panel.share, true);
  return true;
}

/** The record in the panel is gone (deleted): close it, and draw the list without it. */
export const closeAfter = () => { if (panel) panel.changed = true; close({ gone: true }); };
