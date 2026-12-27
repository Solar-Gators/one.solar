/**
 * Finances: four tabs, one question each, the ones opened most first. Each has its own address (#/finances/budget).
 *   Purchases  — what did we buy, and what's next for it? The ledger: every approved request plus anything bought outside the
 *                site, with the department steps (to submit → request sent → dept
 *                approved → ordered → received, or cancelled), M / E, order #, notes.
 *   Budget     — what's left? Per category: budget, spent, in the pipeline, left.
 *   Funding    — what's still to come? Where the money comes from (expected / received), and the
 *                Sponsors board's income (financeFunding.js).
 *   Overview   — how is the season going? For a meeting: at a glance with what needs doing and the season's notes
 *                (financeOverview.js), or month by month: money in and out, spent vs budget (financeCashFlow.js).
 * Under ⋯: the free-form spreadsheets from before the tabs above existed (financeSheets.js), and what's used once a season.
 * Someone who edits Finances starts on Purchases, someone who only looks starts on Budget.
 * The math is in js/ledger.js. Viewing needs finances.view; changing, finances.edit.
 */
import { api } from '../api.js';
import { cursorOf } from '../keepTyping.js';
import { auth } from '../auth.js';
import { esc, fmtMoney, fmtDate, errorBox, softReads, setFlash, takeFlash, renderRichText, askText, selfApprovedTag, statusLabel, introText, about, moreMenu, todayISO } from '../ui.js';
import { mountRecentlyDeleted } from '../recentlyDeleted.js';
import { toast } from '../../../shared/toast.js';
import { ask } from '../../../shared/ask.js';
import { requestFields, fieldOptions } from '../formFields.js';
import { workflowSettings, hasBudgets, NEAR } from '../workflow.js';
import { loadExcelJS } from '../excel.js';
import { cellText } from '../sheetImport.js';
import { STEPS, STANDARD_STEPS, STEP_TONES, COMMITTED, CATEGORY_NOTES, stepOf, stepChoices, isStandardStep, DEPTS, ledgerLines, budgetTable, fundingTotals, readFinancialsSheet, moveBudgetRow, budgetSibling, parseBudgetLines, isInKind, SPENT } from '../ledger.js';
import { seasonYears, seasonGone, moneyDue, monthsOf, monthIn } from '../financeMath.js';
import { pickDialog } from '../pickDialog.js';
import { openAttachmentsDialog } from '../attachments.js';
import { drawOverview, useBar, whole, monthName } from './financeOverview.js';
import { drawPie } from './financePie.js';
import { drawCashFlow } from './financeCashFlow.js';
import { drawFunding } from './financeFunding.js';
import { renderSheets } from './financeSheets.js';
import { listBar, bindListBar, rememberedFilters } from '../listBar.js';

const TABS = [['purchases', 'Purchases'], ['budget', 'Budget'], ['funding', 'Funding'], ['overview', 'Overview']];
const SHEETS = 'sheets';   // not a tab: opened from ⋯
const VIEWS = [['glance', 'At a glance'], ['flow', 'Money in and out'], ['budget', 'Spent vs budget']];   // the Overview's
/** Tabs there used to be, for old links and what this browser remembers: where each one's content is now. */
const MOVED = { cash: ['overview', 'flow'], notes: ['overview', 'glance'] };
const TAB_KEY = 'onesolar.finances.tab';   // a reload stays on the tab it was on (this browser tab only)
const AS_KEY = 'onesolar.finances.overviewAs';
const stored = (key) => {
  try {
    return sessionStorage.getItem(key) || '';
  } catch {
    return '';
  }
};
const store = (key, value) => {
  try { sessionStorage.setItem(key, value); } catch { /* private window: a reload starts afresh */ }
};
/** A name from an address or from before → a tab there is now ('' if there's none). Also picks the Overview's view it stood for. */
const toTab = (name) => {
  if (MOVED[name]) showAs(MOVED[name][1]);
  const tab = MOVED[name]?.[0] || name;
  return tab === SHEETS || TABS.some(([k]) => k === tab) ? tab : '';
};
const showAs = (as) => {
  view.as = as;
  store(AS_KEY, as);
};
const SORTS = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['status', 'By status'], ['category', 'By category'], ['cost', 'Highest cost']];

// Kept while moving around the app.
// when: a month ("2026-10") or "none" (no date). status: a step, or "@spent" / "@waiting" for every step that counts as bought / approved.
const view = { tab: '', as: VIEWS.some(([k]) => k === stored(AS_KEY)) ? stored(AS_KEY) : 'glance', season: '', q: '', status: '', category: '', receipt: '', when: '', sort: 'newest' };
let adding = false;   // "+ Add a purchase" is working: a second click waits for it
let added = '';       // the blank purchase it made, until something is typed in it
const NO_CATEGORY = '(no category)';
const BUDGET_AS = 'onesolar.finances.budgetAs';   // the Budget tab as a table or a pie chart
const readBudgetAs = () => {
  try {
    return localStorage.getItem(BUDGET_AS);
  } catch {
    return 'table';
  }
};

const money = (n) => (n === null || n === undefined || n === '' ? '' : fmtMoney(Number(n)));
const toAmount = (v) => {
  const s = String(v ?? '').trim();
  if (s === '') return '';
  const n = Number(s.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n.toFixed(2) : null;
};

// ---- Typing while a save redraws the page ----
// A cost, category, date or budget redraws the whole page once it's saved, and by then the person is typing in the next
// box. So a redraw waits for the box being typed in (then reads again: that box was saved too), and gives the focus back.
let saving = Promise.resolve();   // every save so far, whether it worked or not
const track = (p) => ((saving = Promise.allSettled([saving, p])), p);
const SAVED_BOXES = 'input[data-f], textarea[data-f], [data-budget], [data-category-note]';
/** The box being typed in. A date counts as long as it has the focus: it reports a change for every digit. */
const typingIn = () => {
  const t = document.activeElement;
  return t?.matches(SAVED_BOXES) && t.closest('#fin-tab') && (t.type === 'date' || t.value !== t.defaultValue) ? t : null;
};
let changes = 0;   // boxes changed so far: one that changed while a redraw was reading makes what it read old
globalThis.document?.addEventListener('change', (e) => { if (e.target.matches?.(SAVED_BOXES)) changes += 1; }, true);
let boxError = '';   // why the last box couldn't be saved: stays through redraws (an earlier box's save) until the next change
const showBoxError = (err) => {
  boxError = errorBox(err);
  const at = document.querySelector('#fin-errors');
  if (at) at.innerHTML = boxError;
};
const typedIn = () => new Promise((done) => {
  const check = () => setTimeout(() => {   // after the box's own "change" has started its save
    if (typingIn()) return;
    for (const type of ['change', 'focusout']) document.removeEventListener(type, check);
    done();
  });
  for (const type of ['change', 'focusout']) document.addEventListener(type, check);
});
/** Gives the focus (and the cursor's place) to the same box after a redraw. */
let refocus = () => {};
function rememberFocus() {
  const t = document.activeElement?.closest('#fin-tab') && document.activeElement;
  const { f, budget } = t?.dataset || {};
  const css = CSS.escape;
  const same = t?.id ? `#${css(t.id)}` : f ? `[data-line="${css(t.closest('[data-line]')?.dataset.line || '')}"] [data-f="${css(f)}"]` : budget !== undefined ? `[data-budget="${css(budget)}"]` : '';
  const cursor = cursorOf(t);
  refocus = () => {
    refocus = () => {};
    const now = same && document.querySelector(`#fin-tab ${same}`);
    if (!now || now === document.activeElement) return;
    cursor(now);
  };
}

/** The dropdowns budgets can follow (Cost center, Subsystem…). */
const budgetFields = (config) => requestFields(config).filter((f) => (f.type === 'select' || f.type === 'budget') && f.key !== 'priority' && !f.hidden);

const clearFilters = () => Object.assign(view, { q: '', status: '', category: '', receipt: '', when: '', from: '' });

export async function renderFinances(el, ctx) {
  const { config, reloadConfig } = ctx;
  const asked = toTab(ctx.params?.id || '');
  if (asked && asked !== view.tab && view.from === asked) clearFilters();   // the browser's Back, from the purchases behind a number
  view.tab = asked || view.tab || toTab(stored(TAB_KEY)) || (auth.can('finances.edit') ? 'purchases' : 'budget');
  store(TAB_KEY, view.tab);
  if (ctx.params?.id !== view.tab) history.replaceState(null, '', `#/finances/${view.tab}`);
  const rerender = async () => {
    await ctx.rerender();
    refocus();
  };
  const canEdit = auth.can('finances.edit');
  const canBudget = canEdit && (auth.can('request.order') || auth.can('workflow.edit'));
  const changesBefore = changes;
  const purchases = await api.listPurchases();
  if (!view.season) view.season = config.season;
  const season = view.season;

  // Before migration 018 only the custom sheets exist.
  if (purchases === null) {
    el.innerHTML = `${takeFlash()}<div class="page-header"><div><h1>Finances</h1></div></div>
      <div class="alert alert-info">The ledger, budget and funding tabs need database update <code>018_treasurer_ledger.sql</code>.</div>
      <div id="fin-tab"></div>`;
    return renderSheets(el.querySelector('#fin-tab'), ctx);
  }

  // 097: the budgets in use are this season's; an earlier season shows the ones it ended with (or none, if none were kept)
  const thisSeason = season === config.season || Number(config.schemaVersion) < 97;
  const inUse = workflowSettings(config).budgets;
  const load = softReads();
  const schema = Number(config.schemaVersion);
  const years = seasonYears(season);
  const lastSeason = years ? `${years[0] - 1}-${years[0]}` : '';
  const [requests, funds, seasonInfo, seasons, purchaseFiles, requestFiles, sponsors, filed, last, payments, lastRequests, org] = await Promise.all([
    api.listRequests(['Approved', 'Ordered', 'Received', 'Cancelled'], { season }),
    api.listFunds(season),
    api.getFinanceSeason(season),
    api.listSeasons(),
    load(api.attachmentCounts('purchase'), null, 'which purchases have files'),
    load(api.attachmentCounts('request'), null, 'which requests have files'),
    sponsorIncome(config, season),
    thisSeason ? null : api.seasonBudgets(season),
    thisSeason && canBudget && Number(config.schemaVersion) >= 97 ? api.lastSeasonBudgets(season) : null,
    schema >= 104 ? api.listFundPayments() : [],
    lastSeason ? load(api.listRequests(['Approved', 'Ordered', 'Received'], { season: lastSeason }), [], "last season's purchases") : [],
    schema >= 133 ? load(api.orgTree(), null, 'the list of subsystems') : null,
  ]);
  // From here to the end nothing waits, so what's being typed can't change before the page is swapped.
  if (typingIn() || changes !== changesBefore) {
    if (typingIn()) {
      ctx.quiet?.();
      await typedIn();
    }
    await saving;
    return renderFinances(el, ctx);
  }
  rememberFocus();
  const budgets = thisSeason ? inUse : { ...inUse, ...(filed || {}), amounts: filed?.amounts || {}, field: inUse.field };
  const hasAmount = new Set(Object.keys(budgets.amounts || {}).map((k) => k.trim().toLowerCase()));
  const copyFrom = last && { season: last.season, count: Object.keys(last.budgets.amounts || {}).filter((k) => !hasAmount.has(k.trim().toLowerCase())).length };
  // "+ Add a purchase" saves a blank row right away; one left untouched for an hour was
  // abandoned, so tidy it away instead of showing an empty line forever.
  // Not when the file counts didn't load: a row could hold nothing but its receipt.
  if (canEdit && purchaseFiles) {
    const abandoned = purchases.filter(
      (p) => !p.request_id && !String(p.description || '').trim() && (p.amount === null || p.amount === '') && !p.notes && !p.order_number &&
        !p.dept && !p.vendor && !p.division_id && p.dept_status === 'to_submit' && !purchaseFiles[p.id] && Date.now() - new Date(p.created_at).getTime() > 3600e3
    );
    for (const p of abandoned) {
      purchases.splice(purchases.indexOf(p), 1);
      api.deletePurchase(p.id).catch(() => {});
    }
  }
  const lines = ledgerLines({ requests, purchases, field: budgets.field, season });
  const table = budgetTable(lines, budgets.amounts, budgets.order, schema >= 58 ? budgets.parents : {});
  const lastLines = lastSeason ? ledgerLines({ requests: lastRequests, purchases, field: budgets.field, season: lastSeason }) : [];

  const funding = moneyIn(funds, sponsors);
  funding.onHand = funding.received - table.total.spent;
  const seasonList = [...new Set([config.season, ...seasons, ...purchases.map((p) => p.season)])].filter(Boolean).sort().reverse();
  const field = budgetFields(config).find((f) => f.key === budgets.field);
  const categories = [...new Set([
    ...Object.keys(budgets.amounts || {}),
    ...(field ? fieldOptions(field, config) : []),
    ...lines.map((l) => l.category).filter(Boolean),
  ])];
  const fileCount = (l) => (l.kind === 'request' ? requestFiles?.[l.request.id] : purchaseFiles?.[l.purchaseId]) || 0;

  const today = todayISO();
  const due = moneyDue(funds, sponsors.pledged, today);
  // a number on a tab is always something to look at there
  const count = (list, says) => (list.length ? [list.length, says] : null);
  const marks = {
    purchases: canEdit && count(lines.filter((l) => l.status === 'to_submit'), 'to submit'),
    budget: count(table.rows.filter((r) => r.left !== null && r.left < 0), 'over'),
    funding: count(due.filter((d) => d.late), 'late'),
  };
  const tabLink = ([k, label]) => `<a href="#/finances/${k}" data-tab="${k}" ${k === view.tab ? 'aria-current="page"' : ''}>${esc(label)}${
    marks[k] ? ` <span class="fin-tab-n">${marks[k][0]}<span> ${marks[k][1]}</span></span>` : ''}</a>`;
  el.innerHTML = `
    ${takeFlash()}
    ${load.note('Receipts may show as missing when they aren\'t.')}
    <div class="page-header">
      <div>
        <h1>Finances</h1>
        <p class="subtitle">${seasonList.length > 1
          ? `<select id="fin-season" aria-label="Season" class="inline-select">${seasonList.map((s) => `<option ${s === season ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`
          : esc(season)} season${canEdit ? '' : ' · view only'}${introText('finances', '') ? ` · ${introText('finances', '')}` : ''}</p>
      </div>
      <div class="card-actions">
        ${canEdit ? '<button type="button" class="btn btn-primary" id="ledger-add" data-shortcut="create">+ Add a purchase</button><input type="file" id="fin-import" accept=".xlsx" hidden>' : ''}
        ${moreMenu(['<button type="button" id="fin-download">Download the season (.xlsx)</button>', `<a href="#/finances/${SHEETS}" data-tab="${SHEETS}">Custom sheets</a>`,
          canEdit && Number(config.schemaVersion) >= 25 ? '<button type="button" id="edit-steps" title="Rename, recolor, hide or add steps">Edit purchase steps…</button>' : '',
          canEdit ? '<button type="button" id="fin-import-pick">Import from spreadsheet…</button>' : ''])}
      </div>
    </div>

    <nav class="segmented fin-tabs" aria-label="Finances">${TABS.map(tabLink).join('')}</nav>
    <div id="fin-errors">${boxError}</div>
    <div id="fin-tab"></div>
    ${canEdit ? '<div id="fin-deleted"></div>' : ''}`;

  const errors = el.querySelector('#fin-errors');
  mountRecentlyDeleted(el.querySelector('#fin-deleted'), ['purchase', 'fund', 'finance_sheet', 'finance_row'], { onRestored: () => rerender() });
  const showError = (err) => (errors.innerHTML = errorBox(err));
  const box = el.querySelector('#fin-tab');
  box.addEventListener('change', (e) => {
    if (!e.target.matches(SAVED_BOXES)) return;
    boxError = '';
    errors.replaceChildren();
  }, true);

  /** Another tab, at its own address (so the browser's Back works). category: the one picked on the Budget tab. */
  const openTab = async (name, category = '') => {
    const tab = toTab(name);
    const moved = tab !== view.tab;
    view.tab = tab;
    boxError = '';
    if (category) view.budgetPick = category;
    if (location.hash !== `#/finances/${tab}`) history.pushState(null, '', `#/finances/${tab}`);
    await rerender();
    if (moved && view.tab === tab) scrollTo(0, 0);
  };
  /** The purchases behind a number: only these filters, everything else off. */
  const openPurchases = (filters) => {
    const from = view.tab;
    Object.assign(view, { q: '', status: '', category: '', receipt: '', when: '', open: '', remembered: true }, filters);
    view.from = from;
    return openTab('purchases');
  };
  el.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-tab]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;   // (a new window: its address opens the same tab)
    e.preventDefault();
    view.from = '';
    openTab(a.dataset.tab);
  });
  el.querySelector('#fin-season')?.addEventListener('change', (e) => {
    view.season = e.target.value;
    boxError = '';
    rerender();
  });
  el.querySelector('#fin-download').addEventListener('click', () => download({ season, lines, table, funds, funding, sponsors, seasonInfo, payments }).catch(showError));
  el.querySelector('#fin-import-pick')?.addEventListener('click', () => el.querySelector('#fin-import').click());
  el.querySelector('#edit-steps')?.addEventListener('click', () => editSteps(shared));
  el.querySelector('#ledger-add')?.addEventListener('click', async () => {
    if (adding) return;
    adding = true;
    try {
      // the one added last is still blank: back to it
      const id = lines.some((l) => l.purchaseId === added) ? added
        : await api.savePurchase(null, { season, purchased_on: todayISO(), category: view.tab === 'purchases' ? view.category || '' : '' });
      added = id;
      Object.assign(view, { sort: 'newest', status: '', q: '', receipt: '', when: '', open: `p:${id}` });
      await openTab('purchases');
      document.querySelector(`tr[data-purchase="${CSS.escape(id)}"] [data-f="description"]`)?.focus();
    } catch (err) {
      showError(err);
    } finally {
      adding = false;
    }
  });
  el.querySelector('#fin-import')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) importSpreadsheet(file, { config, season, requests, purchases, budgets: inUse, canBudget: canBudget && thisSeason, reloadConfig, rerender }).catch(showError);
  });

  // 133: names for a purchase's subsystem; if they don't load, that box is left out
  const orgName = (id) => org?.subsystems.find((x) => x.id === id)?.name || org?.divisions.find((x) => x.id === id)?.name || '';
  for (const l of lines) if (l.kind === 'own') l.orgName = orgName(l.org);
  const shared = { ...ctx, org, rerender, view, openTab, openPurchases, schema, today, payments, lastSeason, lastLines, receiptsKnown: !!(purchaseFiles && requestFiles),
    due, canEdit, canBudget: canBudget && thisSeason, thisSeason, filed, copyFrom, season, lines, table, funds, funding, sponsors, seasonInfo, categories, budgets, fileCount, showError };
  if (view.tab === 'overview') drawSeason(box, shared);
  else if (view.tab === 'purchases') drawPurchases(box, shared);
  else if (view.tab === 'budget') drawBudget(box, shared);
  else if (view.tab === 'funding') drawFunding(box, shared);
  else {
    box.innerHTML = '<p class="fin-back"><a href="#/finances/purchases" data-tab="purchases">← Back to Purchases</a></p><h2 class="fin-sheets-title">Custom sheets</h2><div></div>';
    await renderSheets(box.lastElementChild, ctx);
  }
}

/** The Overview: at a glance (with the season's notes), or month by month one of two ways. */
function drawSeason(box, s) {
  box.innerHTML = `<div class="segmented fin-as" role="group" aria-label="Show">${VIEWS.map(([k, l]) => `<button type="button" data-show="${k}" aria-pressed="${view.as === k}">${l}</button>`).join('')}</div><div></div>`;
  box.firstElementChild.addEventListener('click', (e) => {
    const b = e.target.closest('[data-show]');
    if (!b) return;
    showAs(b.dataset.show);
    // the boxes in here are saved when they lose the focus, so it's safe to draw again from what was read, notes included
    const fresh = box.cloneNode(false);
    box.replaceWith(fresh);
    drawSeason(fresh, s);
    fresh.querySelector(`[data-show="${view.as}"]`).focus();
  });
  const inside = box.lastElementChild;
  if (view.as !== 'glance') return drawCashFlow(inside, s, view.as);
  drawOverview(inside, s);
  const notes = document.createElement('section');
  notes.className = 'card fin-notes';
  notes.innerHTML = '<h2>Notes for this season</h2><div></div>';
  inside.firstElementChild.append(notes);
  drawNotes(notes.lastElementChild, s);
}

/** What came in and is expected, from funding sources and sponsor cards together (each card counted once; donated parts apart). */
function moneyIn(funds, sponsors) {
  const fundIds = new Set(funds.map((f) => f.id));
  const inSource = (c) => c.fund_id && fundIds.has(c.fund_id);
  const sumOf = (list) => list.reduce((t, c) => t + (Number(c.amount) || 0), 0);
  for (const f of funds) {
    const mine = sponsors.cards.filter((c) => c.fund_id === f.id);
    f.sponsorCards = mine;
    // cash only: donated parts are added up on their own (in a source that is itself in-kind, everything is)
    const counted = mine.filter((c) => isInKind(f.kind) || !c.inKind);
    f.sponsorIn = sumOf(counted.filter((c) => c.paid));
    f.sponsorDue = sumOf(counted.filter((c) => !c.paid));
  }
  const cashCards = sponsors.cards.filter((c) => !c.inKind && !inSource(c));
  sponsors.loose = cashCards;
  sponsors.received = sumOf(cashCards.filter((c) => c.paid));
  sponsors.pledged = sumOf(cashCards.filter((c) => !c.paid));
  const funding = fundingTotals(funds.filter((f) => !isInKind(f.kind)), sponsors.received, sponsors.pledged);
  const gifts = fundingTotals(funds.filter((f) => isInKind(f.kind)));
  const inKindFund = new Set(funds.filter((f) => isInKind(f.kind)).map((f) => f.id));
  const giftCards = sponsors.cards.filter((c) => c.inKind && !inKindFund.has(c.fund_id));
  funding.inKind = gifts.received + sumOf(giftCards.filter((c) => c.paid));
  funding.inKindExpected = gifts.expected + sumOf(giftCards);
  return funding;
}

/** 107: a season's { received, spent, onHand }, added up exactly as its Overview does. */
export async function leftOver(config, season) {
  const [requests, purchases, funds, sponsors] = await Promise.all([
    api.listRequests(['Approved', 'Ordered', 'Received', 'Cancelled'], { season }), api.listPurchases(), api.listFunds(season), sponsorIncome(config, season),
  ]);
  const { received } = moneyIn(funds, sponsors);
  const { spent } = budgetTable(ledgerLines({ requests, purchases: purchases || [], field: workflowSettings(config).budgets.field, season }), {}, [], {}).total;
  return { received, spent, onHand: Math.round((received - spent) * 100) / 100 };
}

/**
 * Money from the Sponsors board this season: received (cards in a "received" or "done" stage) and committed
 * but not paid yet (cards in a stage like "Committed", which count as expected).
 */
async function sponsorIncome(config, season) {
  const none = { received: 0, pledged: 0, cards: [] };
  if (!auth.can('sponsors.view') && !auth.can('sponsors.edit')) return none;
  const stages = Array.isArray(config.sponsors?.stages) ? config.sponsors.stages : [];
  const paid = new Set(stages.filter((s) => ['received', 'done'].includes(s.kind)).map((s) => s.key));
  const promised = new Set(stages.filter((s) => (s.kind || 'open') === 'open' && /commit|pledge|promis/i.test(`${s.key} ${s.label}`)).map((s) => s.key));
  if (!paid.size && !promised.size) return none;
  const cards = (await api.listSponsorCards()).filter((c) => c.season === season);
  // each counted card; ones that count toward a funding source (086) are split out after the sources load
  const counted = cards.filter((c) => paid.has(c.stage) || promised.has(c.stage))
    .map((c) => ({ id: c.id, name: c.name, amount: c.amount, fund_id: c.fund_id || null, received_on: c.received_on || null, paid: paid.has(c.stage), inKind: isInKind(c.kind) }));
  return { received: 0, pledged: 0, cards: counted };
}

const stepChip = (key) => `<span class="step-chip step-${esc(stepOf(key).tone)}" title="${esc(stepOf(key).hint)}">${esc(stepOf(key).label)}</span>`;

// ---- Purchases ---------------------------------------------------------------------------

function drawPurchases(box, s) {
  const { canEdit, categories, budgets, rerender, showError } = s;
  const lines = s.lines;
  const order = STEPS.map((x) => x.key);
  // a category takes in what's under it, so the list adds up to what the Budget tab says
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const inCategory = (l) => {
    if (view.category === NO_CATEGORY) return !l.category;
    let name = l.category;
    for (let n = 0; name && n < 50; n++) {
      if (same(name, view.category)) return true;
      name = s.table.rows.find((r) => same(r.category, name))?.parent;
    }
    return false;
  };

  const shown = () => {
    const words = view.q.toLowerCase().split(/\s+/).filter(Boolean);
    let list = lines.filter(
      (l) =>
        (!view.status || (view.status === '@spent' ? SPENT.has(l.status) : view.status === '@waiting' ? COMMITTED.has(l.status) : l.status === view.status)) &&
        (!view.category || inCategory(l)) &&
        (!view.when || (monthIn(s.season, l.date) || 'none') === view.when) &&
        (!view.receipt || (view.receipt === 'missing' ? noReceipt(l) : s.fileCount(l) > 0)) &&
        words.every((w) => [l.description, l.number, l.category, l.dept, l.orderNumber, l.notes, l.vendor, l.orgName, ...(l.request?.vendors || [])].join(' ').toLowerCase().includes(w))
    );
    const by = {
      newest: (a, b) => !a.date - !b.date || b.sortDate.localeCompare(a.sortDate),   // no date: at the end
      oldest: (a, b) => !a.date - !b.date || a.sortDate.localeCompare(b.sortDate),
      status: (a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.sortDate.localeCompare(a.sortDate),
      category: (a, b) => a.category.localeCompare(b.category) || b.sortDate.localeCompare(a.sortDate),
      cost: (a, b) => (b.amount || 0) - (a.amount || 0),
    }[view.sort];
    return [...list].sort(by);
  };

  const paidOk = Number(s.config.schemaVersion) >= 22;
  const v = Number(s.config.schemaVersion);
  const statusCell = (l) => {
    if (!canEdit) return stepChip(l.status);
    const req = l.kind === 'request' ? l.request.status : '';
    // Received / Cancelled requests: set on the request itself (it records when and where, or why).
    if (req === 'Received' || req === 'Cancelled') {
      const what = req === 'Cancelled' ? 'it records why, and can put it back' : 'it records the date and where it is';
      return `<a href="#/requests/${esc(l.number)}" class="step-chip step-${esc(stepOf(l.status).tone)} step-link" title="Set on the request itself (${what}). Open ${esc(l.number)} to change it.">${esc(stepOf(l.status).label)} ↗</a>`;
    }
    // Cancelling a request asks why and tells the requester: Approved (024) or Ordered too (025).
    const cancel = req && v >= (req === 'Ordered' ? 25 : 24) ? '<option value="cancel">Cancelled… (asks why)</option>' : '';
    let options;
    if (req === 'Ordered') options = [stepOf('ordered')];
    else if (req) options = stepChoices((x) => COMMITTED.has(x.key) || (x.key === 'cancelled' && l.status === 'cancelled'), l.status);
    else options = stepChoices((x) => x.key !== 'paid' || paidOk || l.status === 'paid', l.status); // Paid: migration 022
    return `<select data-f="dept_status" class="step-select step-${esc(stepOf(l.status).tone)}" aria-label="Status">${options
      .map((x) => `<option value="${esc(x.key)}" ${x.key === l.status ? 'selected' : ''}>${esc(x.label)}</option>`)
      .join('')}${req === 'Approved' ? '<option value="goto">Ordered… (on the request)</option>' : ''}${req === 'Ordered' ? '<option value="goto">Received… (on the request)</option>' : ''}${cancel}</select>`;
  };
  const input = (l, f, value, attrs = '') => `<input data-f="${f}" value="${esc(value ?? '')}" ${attrs}>`;
  // Requests count toward their answer to the budgets dropdown; the Treasurer can move one
  // to another category (e.g. after switching budgets from Subsystem to Cost center).
  const recategorize = canEdit && Number(s.config.schemaVersion) >= 20;
  const categoryCell = (l) => {
    if (l.kind === 'own' ? !canEdit : !recategorize) return esc(l.category || '—');
    if (l.kind === 'own') return input(l, 'category', l.category, `list="fin-categories" aria-label="Category" title="${esc(l.category)}"`);
    const moved = l.category !== l.answer;
    return input(l, 'category', l.category, `list="fin-categories" placeholder="${esc(l.answer || 'Category')}" aria-label="Category" ${moved ? 'class="is-moved"' : ''}
      title="${esc(moved ? `Moved here by the Treasurer. The request says ${l.answer ? `"${l.answer}"` : 'nothing'}; clear this box to go back to it.` : 'From the request. Type another category to count it there instead.')}"`);
  };
  // One line per purchase; what's needed less often (order number, notes, files, refunds) is in the panel beside it.
  const row = (l) => {
    const own = l.kind === 'own';
    const files = s.fileCount(l);
    return `<tr data-line="${esc(l.key)}"${l.purchaseId ? ` data-purchase="${esc(l.purchaseId)}"` : ''} class="step-row-${esc(stepOf(l.status).tone)} ${l.status === 'cancelled' ? 'is-cancelled' : ''}">
      <td class="ledger-desc cell-primary" data-label="">${own && canEdit
        ? input(l, 'description', l.description, `placeholder="What was bought" aria-label="Description" title="${esc(l.description)}"`)
        : own ? `<span class="ledger-name">${esc(l.description)}</span>` : `<span class="ledger-name" title="${esc(`${l.number} ${l.description}`)}">${esc(l.description)} <span class="mono small muted">${esc(l.number)}</span></span>`}</td>
      <td class="ledger-status" data-label="Status">${statusCell(l)}</td>
      <td class="num ledger-cost" data-label="Cost">${own && canEdit ? input(l, 'amount', l.amount === null ? '' : fmtMoney(l.amount), 'inputmode="decimal" placeholder="$" aria-label="Cost"') : money(l.amount)}</td>
      <td class="ledger-cat" data-label="Category">${categoryCell(l)}</td>
      <td class="nowrap ledger-date" data-label="Date">${own && canEdit ? input(l, 'purchased_on', l.date, 'type="date" class="date-quiet" required aria-label="Date"') : l.date ? fmtDate(l.date) : '—'}</td>
      <td class="ledger-actions" data-label=""><button type="button" class="ledger-open" data-open aria-label="Order number, notes and files for ${esc(l.number || l.description || 'this purchase')}" title="Order number, notes and files">${files ? `📎${files}` : ''}<span aria-hidden="true">›</span></button></td>
    </tr>`;
  };

  /** 133: which subsystem a purchase was for, or a whole division. */
  const orgBox = (l) => `<select data-f="org" aria-label="Subsystem"><option value="">Not said</option>${s.org.divisions.map((d) => `<optgroup label="${esc(d.name)}">${
    [[d.id, `All of ${d.name}`], ...s.org.subsystems.filter((x) => x.division_id === d.id).map((x) => [x.id, x.name])]
      .map(([id, name]) => `<option value="${esc(id)}"${id === l.org ? ' selected' : ''}>${esc(name)}</option>`).join('')}</optgroup>`).join('')}${l.org && !l.orgName ? `<option value="${esc(l.org)}" selected>One that was removed</option>` : ''}</select>`;
  /** The panel for the picked line (under 1100px it slides over the page, and × closes it). */
  const panel = (l) => {
    const own = l.kind === 'own';
    const files = s.fileCount(l);
    const vendors = own ? '' : [...new Set((l.request.items || []).map((i) => i.vendor).filter(Boolean))].join(', ');
    const line = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
    return `<div class="ledger-panel-head"><h2>${esc(l.description || 'New purchase')}</h2><button type="button" class="icon-btn" data-panel-close aria-label="Close">&times;</button></div>
      ${own ? '' : `<p><a href="#/requests/${esc(l.number)}">Open ${esc(l.number)}</a>${selfApprovedTag(l.request)}</p>`}
      <dl>
        ${line('Date', own && canEdit ? input(l, 'purchased_on', l.date, 'type="date" aria-label="Date"') : l.date ? fmtDate(l.date) : '—')}
        ${line('Order #', own && canEdit ? input(l, 'order_number', l.orderNumber, 'aria-label="Order #"') : esc(l.orderNumber || '—'))}
        ${own && canEdit && v >= 133 ? line('Vendor', input(l, 'vendor', l.vendor, 'list="fin-vendors" maxlength="120" placeholder="Who sold it" aria-label="Vendor"')) : own && l.vendor ? line('Vendor', esc(l.vendor)) : vendors ? line('Vendor', esc(vendors)) : ''}
        ${own && s.org && (canEdit || l.orgName) ? line('For', canEdit ? orgBox(l) : esc(l.orgName)) : ''}
        ${own ? '' : line('Asked by', esc(l.request.requester || '—'))}
        ${line('<abbr title="Who orders it: M is MAE, E is ECE, A is other">M/E</abbr>', canEdit ? input(l, 'dept', l.dept, 'list="fin-depts" maxlength="20" aria-label="M/E"') : esc(l.dept || '—'))}
        ${line('Notes', canEdit ? `<textarea data-f="notes" rows="3" aria-label="Notes">${esc(l.notes || '')}</textarea>` : esc(l.notes || '—'))}
        ${line('Files', `<button type="button" class="btn btn-sm" data-files>📎 ${files ? `${files} file${files === 1 ? '' : 's'}` : 'Attach a receipt'}</button>`)}
      </dl>
      ${canEdit && (own || (SPENT.has(l.status) && l.amount > 0)) ? `<div class="ledger-panel-foot">
        ${SPENT.has(l.status) && l.amount > 0 ? '<button type="button" class="btn btn-sm" data-refund>Record a refund…</button>' : ''}
        ${own ? '<button type="button" class="btn btn-sm btn-ghost danger-link" data-delete>Delete</button>' : ''}</div>` : ''}`;
  };
  /** Show a line in the panel. slide: also bring it into view where it covers the page (a tap on ›). */
  /** With nothing picked, the panel adds up what the list shows. */
  const summary = () => {
    const list = shown();
    const counted = list.filter((l) => l.status !== 'cancelled');
    const costs = counted.map((l) => l.amount || 0);
    const total = costs.reduce((a, b) => a + b, 0);
    const line = (label, value) => `<div><dt>${label}</dt><dd><strong>${value}</strong></dd></div>`;
    const waiting = counted.filter((l) => COMMITTED.has(l.status)).length;
    const coming = counted.filter((l) => l.status === 'ordered').length;
    return `<h2>What's shown</h2><dl class="ledger-sum">${line('Purchases', counted.length)}${line('Total', fmtMoney(total))}${counted.length ? line('Largest', fmtMoney(Math.max(...costs))) + line('Average', fmtMoney(total / counted.length)) : ''}
      ${waiting ? line('Not ordered yet', waiting) : ''}${coming ? line('On the way', coming) : ''}${list.length > counted.length ? line('Cancelled (not counted)', list.length - counted.length) : ''}</dl>
      <p class="muted small">Follows the search and filters. Pick a purchase for its order number, notes and files.</p>`;
  };
  /** A refund comes from the same store, for the same subsystem. */
  const refundFor = (l) => {
    if (v < 133) return {};
    const division = s.org?.divisions.some((d) => d.id === l.org);
    return { vendor: l.vendor || (l.request?.vendors || []).join(', '), ...(l.org ? { division_id: division ? l.org : '', subsystem_id: division ? '' : l.org } : l.request?.subsystem_id ? { subsystem_id: l.request.subsystem_id } : {}) };
  };
  const openLine = (l, slide = false) => {
    const box2 = box.querySelector('#ledger-panel');
    const same = l && box2.dataset.line === l.key;
    view.open = l ? (l.purchaseId ? `p:${l.purchaseId}` : l.key) : '';
    box.querySelectorAll('#ledger-body tr').forEach((tr) => tr.classList.toggle('is-selected', !!l && tr.dataset.line === l.key));
    if (!same) {
      box2.dataset.line = l ? l.key : '';
      box2.innerHTML = l ? panel(l) : summary();
    }
    box2.classList.toggle('is-open', !!l && (slide || (same && box2.classList.contains('is-open'))));
  };

  /** Newest and oldest first are split by day, each with its total. */
  const dayRow = (date, list) => {
    const day = list.filter((l) => l.date === date && l.status !== 'cancelled').reduce((t, l) => t + (l.amount || 0), 0);
    const name = date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...(date.slice(0, 4) === s.today.slice(0, 4) ? {} : { year: 'numeric' }) }) : 'No date';
    return `<tr class="ledger-day"><td colspan="5"><span>${name}</span><span>${fmtMoney(day)}</span></td></tr>`;
  };

  const noReceipt = (l) => SPENT.has(l.status) && l.amount > 0 && !s.fileCount(l);
  // The lists the Treasurer opens most, one click away: { status, receipt } with everything else off.
  const quick = [
    { label: 'All', status: '', receipt: '', n: lines.length },
    { label: 'To submit', status: 'to_submit', receipt: '', n: lines.filter((l) => l.status === 'to_submit').length },
    { label: 'On the way', status: 'ordered', receipt: '', n: lines.filter((l) => l.status === 'ordered').length },
    ...(s.receiptsKnown ? [{ label: 'No receipt', status: '', receipt: 'missing', n: lines.filter((l) => noReceipt(l)).length }] : []),
  ];
  const isOn = (x) => view.status === x.status && (view.receipt || '') === x.receipt && !view.q && !view.category && !view.when;
  const drawQuick = () => {
    const at = document.activeElement?.dataset?.quickList;
    const host = box.querySelector('[data-quick]');
    host.innerHTML = quick.map((x, i) => (x.n || isOn(x) || !i ? `<span class="list-view"><button type="button" data-view data-quick-list="${i}" aria-pressed="${isOn(x)}">${x.label} <span class="list-view-n">${x.n}</span></button></span>` : '')).join('');
    if (at !== undefined) host.querySelector(`[data-quick-list="${at}"]`)?.focus();
  };

  const draw = () => {
    drawQuick();
    const list = shown();
    const total = list.filter((l) => l.status !== 'cancelled').reduce((sum, l) => sum + (l.amount || 0), 0);
    const byDay = ['newest', 'oldest'].includes(view.sort);
    box.querySelector('.ledger-table').classList.toggle('is-by-day', byDay);
    box.querySelector('#ledger-body').innerHTML = list.length
      ? list.map((l, i) => (byDay && (!i || list[i - 1].date !== l.date) ? dayRow(l.date, list) : '') + row(l)).join('')
      : `<tr><td colspan="6" class="muted sheet-empty">${lines.length ? 'Nothing matches.' : 'No purchases yet this season. Approved requests show up here on their own.'}</td></tr>`;
    box.querySelector('[data-list-count]').textContent = `${list.length === lines.length ? lines.length : `${list.length} of ${lines.length}`} · ${fmtMoney(total)}`;
    box.querySelector('[data-list-count]').title = 'Total not counting cancelled';
    box.querySelector('#ledger-panel').dataset.line = '-';
    openLine(list.find((l) => view.open === l.key || (l.purchaseId && view.open === `p:${l.purchaseId}`)) || null);
  };

  const filters = [{ key: 'category', label: 'Category', all: 'All categories', options: [...categories.map((c) => [c, c]), ...(lines.some((l) => !l.category) ? [[NO_CATEGORY, 'No category']] : [])] },
    ...(seasonYears(s.season) ? [{ key: 'when', label: 'Month', all: 'All season', options: [...monthsOf(s.season).map((m) => [m, monthName(m)]), ['none', 'No date']] }] : []),
    { key: 'receipt', label: 'Receipt', all: 'With or without', options: [['missing', 'Missing (bought, no file attached)'], ['has', 'Has a file']] }];
  if (!view.remembered) Object.assign(view, rememberedFilters('finances-purchases', filters), { remembered: true });
  const counts = Object.fromEntries(STEPS.map((x) => [x.key, lines.filter((l) => l.status === x.key).length]));
  const option = (v, label, title = '') => `<option value="${esc(v)}" ${view.status === v ? 'selected' : ''}${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</option>`;
  const all = (set) => lines.filter((l) => set.has(l.status)).length;
  const stepOptions = `${option('', 'Any step')}${option('@waiting', `Approved, not ordered (${all(COMMITTED)})`)}${option('@spent', `Bought (${all(SPENT)})`)}<optgroup label="One step">${
    STEPS.filter((x) => !x.hidden || counts[x.key]).map((x) => option(x.key, `${x.label} (${counts[x.key]})`, x.hint)).join('')}</optgroup>`;
  // came here from a chart: the way back to it
  const fromTab = TABS.find(([k]) => k === view.from && k !== 'purchases');
  box.innerHTML = `
    ${fromTab ? `<p class="fin-back"><button type="button" class="link-btn" data-back>← Back to ${esc(fromTab[1])}</button></p>` : ''}
    <div class="list-views" role="group" aria-label="Quick lists" data-quick></div>
    ${listBar({ q: view.q, placeholder: 'Search description, order #, notes…', filters, values: view, searchAttr: 'id="ledger-q" data-list-q',
      extra: `<select id="ledger-step" class="list-bar-select" aria-label="Step">${stepOptions}</select><select id="ledger-sort" class="list-bar-select" aria-label="Sort">${SORTS.map(([k, l]) => `<option value="${k}" ${k === view.sort ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`,
    })}
    <div class="ledger-split">
      <div class="table-wrap">
        <table class="table ledger-table stack-mobile">
          <thead><tr><th>Description</th><th>Status</th><th class="num">Cost</th><th>Category</th><th>Date</th><th><span class="sr-only">More</span></th></tr></thead>
          <tbody id="ledger-body"></tbody>
        </table>
      </div>
      <aside class="ledger-panel" id="ledger-panel" aria-label="The picked purchase"></aside>
    </div>
    <p class="hint">Requests show up here once they're approved. Add a purchase for anything bought outside the site (a PayPal invoice, a quote over the phone).
      ${s.canEdit && Number(s.config.schemaVersion) >= 20 ? "Change a request's Category to count it toward another budget; clear it to go back to what the request says." : ''}
</p>
    <datalist id="fin-depts">${DEPTS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</datalist>
    <datalist id="fin-categories">${categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
    <datalist id="fin-vendors">${[...new Map(lines.flatMap((l) => l.request?.vendors || [l.vendor]).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].sort((a, b) => a.localeCompare(b)).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`;

  bindListBar(box, { id: 'finances-purchases', filters, values: view, onChange: draw });
  const lineOf = (node) => lines.find((l) => l.key === node.closest('[data-line]')?.dataset.line);
  // one at a time: the second change to a purchase needs to know the first one's version (and that it's there)
  const save = (l, fields) => {
    const before = saving;
    return track(before.then(() => saveNow(l, fields)));
  };
  const saveNow = async (l, fields) => {
    try {
      if (l.purchaseId) await api.savePurchase(l.purchaseId, fields);
      else l.purchaseId = await api.savePurchase(null, { ...fields, request_id: l.request.id });
      return true;
    } catch (err) {
      showBoxError(err);
      return false;
    }
  };

  box.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'ledger-sort') return (view.sort = t.value), draw();
    if (t.id === 'ledger-step') return (view.status = t.value), draw();
    const f = t.dataset.f;
    const l = f && lineOf(t);
    if (!l) return;
    if (l.purchaseId === added) added = '';
    if (f === 'dept_status' && t.value === 'goto') {
      location.hash = `#/requests/${l.number}`;
      return;
    }
    if (f === 'dept_status' && t.value === 'cancel') {
      const reason = await askText({ title: `Cancel ${l.number}?`, label: `Why is "${l.description}" cancelled?`, hint: `${l.request.requester || 'The requester'} is told.`, placeholder: 'e.g. Found spares in the shop', ok: 'Cancel request', danger: true, multiline: true });
      if (!reason?.trim()) return draw(); // put the dropdown back
      try {
        await api.cancelRequest(l.request.id, reason);
        setFlash(`${l.number} cancelled. Put it back from the request if that was a mistake.`);
        return rerender();
      } catch (err) {
        showError(err);
        return draw();
      }
    }
    let value = t.value.trim();
    // 079: a request's category is its Budget line, on the request itself (kept in its History).
    if (f === 'category' && l.kind === 'request' && budgets.field === 'budget_line') {
      try {
        t.defaultValue = t.value;
        await track(api.setRequestBudgetLine(l.request.id, value));
        return rerender();
      } catch (err) {
        showBoxError(err);
        return draw();
      }
    }
    // Typing the request's own answer again (or nothing) goes back to following it.
    if (f === 'category' && l.kind === 'request' && value.toLowerCase() === l.answer.toLowerCase()) value = '';
    if (f === 'amount') {
      value = toAmount(value);
      if (value === null) return showBoxError(new Error(`"${t.value}" isn't a number.`));
      t.value = value;
    }
    if (t.type !== 'date') t.defaultValue = t.value;   // being saved, so no longer "being typed" if Enter left the cursor here
    const fresh = !l.purchaseId;
    const division = f === 'org' && s.org.divisions.some((d) => d.id === value);
    if (await save(l, f === 'org' ? { division_id: division ? value : '', subsystem_id: division ? '' : value } : { [f]: value })) {
      if (f === 'org') l.orgName = t.selectedOptions[0]?.text || '';
      if (fresh && l.purchaseId) view.open = `p:${l.purchaseId}`;
      if (f === 'dept_status') return rerender(); // totals and tiles change
      if (f === 'amount' || f === 'category' || f === 'purchased_on') return rerender();
      l[{ dept: 'dept', notes: 'notes', description: 'description', order_number: 'orderNumber', purchased_on: 'date', vendor: 'vendor', org: 'org' }[f]] = value;
      if (f === 'description') box.querySelector('#ledger-panel h2').textContent = value || 'New purchase';
    }
  });
  box.addEventListener('input', (e) => {
    if (e.target.id === 'ledger-q') {
      view.q = e.target.value;
      draw();
    }
  });
  box.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return void (e.target.closest('#ledger-body') && !e.target.closest('a, input, select') && lineOf(e.target) && openLine(lineOf(e.target), true));
    if (btn.hasAttribute('data-panel-close')) return openLine(null);
    if (btn.dataset.quickList) {
      const { status, receipt } = quick[Number(btn.dataset.quickList)];
      Object.assign(view, { q: '', status, category: '', when: '' });
      box.querySelector('#ledger-q').value = '';
      box.querySelector('#ledger-step').value = status;
      const pick = box.querySelector('[data-filter="receipt"]');   // changed in the bar, so its chips follow
      pick.value = receipt;
      pick.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (btn.hasAttribute('data-back')) {
      const tab = view.from;
      clearFilters();
      return s.openTab(tab);
    }
    const l = lineOf(btn);
    if (!l) return;
    if (btn.hasAttribute('data-open')) return openLine(l, true);
    if (btn.hasAttribute('data-files')) {
      if (l.kind === 'own' && !l.purchaseId) return;
      if (l.purchaseId === added) added = '';
      openAttachmentsDialog({
        title: `Files · ${l.number || l.description || 'Purchase'}`,
        kind: l.kind === 'request' ? 'request' : 'purchase',
        ownerId: l.kind === 'request' ? l.request.id : l.purchaseId,
        canEdit: l.kind === 'request' ? auth.can('request.order') || auth.can('request.review') : canEdit,
        onChange: () => {},
      });
    } else if (btn.hasAttribute('data-refund')) {
      const done = await pickDialog({ title: `Refund for ${l.number || `"${l.description}"`}`, ok: 'Record it',
        body: `<div class="form-grid"><div class="field"><label for="rf-amount">Money back ($)</label><input id="rf-amount" name="amount" inputmode="decimal" required value="${esc(l.amount.toFixed(2))}"></div>
            <div class="field"><label for="rf-date">Date</label><input id="rf-date" name="date" type="date" value="${todayISO()}"></div>
            <div class="field span-2"><label for="rf-note">Why</label><input id="rf-note" name="note" maxlength="300" placeholder="e.g. Two cells arrived damaged"></div></div>
          <p class="hint">Adds a line of its own with a minus amount${l.category ? `, so ${esc(l.category)} gets it back` : ''}. The original purchase stays as it was.</p>`,
        read: async (f) => {
          const amount = toAmount(f.elements.amount.value);
          if (!amount || Number(amount) <= 0) throw new Error('Enter an amount more than $0.');
          if (Number(amount) > l.amount) throw new Error(`That's more than the ${fmtMoney(l.amount)} it cost.`);
          await api.savePurchase(null, { season: s.season, description: `Refund: ${l.number ? `${l.number} ` : ''}${l.description}`.slice(0, 200), amount: `-${amount}`, category: l.category,
            dept: l.dept, order_number: l.orderNumber, ...refundFor(l), purchased_on: f.elements.date.value || todayISO(), dept_status: 'received', notes: f.elements.note.value.trim() });
          return `Refund of ${fmtMoney(Number(amount))} recorded.`;
        } });
      if (!done) return;
      setFlash(done);
      return rerender();
    } else if (btn.hasAttribute('data-delete')) {
      try {
        await api.deletePurchase(l.purchaseId);
        await rerender();
        toast(`Deleted "${l.description || 'a purchase'}".`, 'ok', {
          undo: () => api.undoDelete('purchase', l.purchaseId).then(rerender).catch((err) => toast(err.message, 'bad')),
        });
      } catch (err) {
        showError(err);
      }
    }
  });
  // editing a cell shows that purchase in the panel
  box.addEventListener('focusin', (e) => {
    const l = e.target.closest('#ledger-body') && lineOf(e.target);
    if (l) openLine(l);
  });
  draw();
}

// ---- Budget --------------------------------------------------------------------------------

// Budget tab state kept while moving around: which groups are folded (in this browser), and where a row is
// being added (B1, B4).
const CLOSED_KEY = 'onesolar.finances.budgetClosed';
const readClosed = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) || '[]'));
  } catch {
    return new Set();
  }
};
const saveClosed = (set) => {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...set]));
  } catch {
    /* private window: folding just isn't remembered */
  }
};
let budgetSaving = Promise.resolve();   // budget saves wait for the one before
let budgetAdding = null;   // null, or the category new ones go under ('' = top level)

/** A small menu under a button (B2): entries [{ label, run, danger? }]. Arrow keys, Esc, a click elsewhere. */
function rowMenu(btn, entries) {
  document.querySelector('.fin-menu')?.remove();
  const pop = document.createElement('div');
  pop.className = 'fin-menu';
  pop.setAttribute('role', 'menu');
  pop.innerHTML = entries.map((x, n) => `<button type="button" role="menuitem" data-n="${n}"${x.danger ? ' class="is-danger"' : ''}>${esc(x.label)}</button>`).join('');
  document.body.append(pop);
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  pop.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
  pop.style.top = `${r.bottom + 4 + h > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
  btn.setAttribute('aria-expanded', 'true');
  const items = [...pop.querySelectorAll('button')];
  items[0]?.focus();
  const close = (back = false) => {
    pop.remove();
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', away);
    if (back) btn.focus();
  };
  const away = (e) => !pop.contains(e.target) && e.target !== btn && close();
  setTimeout(() => document.addEventListener('mousedown', away));
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    close();
    entries[Number(b.dataset.n)].run();
  });
  pop.addEventListener('keydown', (e) => {
    const at = items.indexOf(document.activeElement);
    if (e.key === 'Escape') (e.preventDefault(), close(true));
    else if (e.key === 'ArrowDown') (e.preventDefault(), items[(at + 1) % items.length].focus());
    else if (e.key === 'ArrowUp') (e.preventDefault(), items[(at - 1 + items.length) % items.length].focus());
    else if (e.key === 'Tab') close();
  });
}

function drawBudget(box, s) {
  const pie = readBudgetAs() === 'pie';
  const as = `<div class="segmented budget-as" role="group" aria-label="Show the budget as">${[['table', 'Table'], ['pie', 'Pie chart']].map(([k, l]) => `<button type="button" data-budget-as="${k}" aria-pressed="${(k === 'pie') === pie}">${l}</button>`).join('')}</div><div></div>`;
  const outer = box;
  outer.innerHTML = as;
  outer.firstElementChild.addEventListener('click', (e) => {
    const b = e.target.closest('[data-budget-as]');
    if (!b) return;
    try { localStorage.setItem(BUDGET_AS, b.dataset.budgetAs); } catch { /* private window: it just isn't remembered */ }
    outer.replaceChildren();
    drawBudget(outer, s);
    outer.querySelector(`[data-budget-as="${b.dataset.budgetAs}"]`).focus();
  });
  box = outer.lastElementChild;
  if (pie) return drawPie(box, s);
  const { table, canBudget, config, budgets, reloadConfig, rerender, showError } = s;
  const fields = budgetFields(config);
  // Reordering and renaming / combining need migration 021; notes per category 025; categories inside categories 058.
  const organize = Number(config.schemaVersion) >= 21;
  const notesOn = Number(config.schemaVersion) >= 25;
  const tree = Number(config.schemaVersion) >= 58;
  const key = (c) => String(c || '').trim().toLowerCase();
  const noteOf = (name) => Object.entries(CATEGORY_NOTES).find(([k]) => key(k) === key(name))?.[1] || '';
  const named = table.rows.filter((r) => r.category !== '(no category)');
  const parents = { ...(tree ? budgets.parents || {} : {}) };
  const byName = new Map(table.rows.map((r) => [key(r.category), r]));
  const cols = 6;
  const closed = readClosed();
  if (budgetAdding !== null && budgetAdding && !byName.has(key(budgetAdding))) budgetAdding = null;

  // spent, then approved (lighter), a mark for today, and how much of the budget that is
  const gone = seasonGone(s.season, s.today);
  const bar = (r) => {
    if (r.budget === null || r.budget <= 0) return '';
    const used = Math.round(((r.spent + r.pipeline) / r.budget) * 100);
    return `<div class="budget-bar-row">${useBar(r, gone)}<span class="budget-pct${used > 100 ? ' is-over' : used >= NEAR * 100 ? ' is-near' : ''}">${used}%</span></div>`;
  };
  const pill = (r) => (r.left === null ? '<span class="muted">—</span>'
    : `<span class="fin-pill ${r.left < 0 ? 'is-over' : r.budget > 0 && (r.spent + r.pipeline) / r.budget >= NEAR ? 'is-near' : 'is-ok'}">${money2(r.left)}</span>`);
  // B6: what a group's sub-budgets leave over, in one short line (the full figures on hover)
  const allocation = (r) => {
    if (r.allocated === null || r.budget === null || r.unallocated === 0) return '';
    const tip = `Its sub-budgets add up to ${fmtMoney(r.allocated)} of its ${fmtMoney(r.budget)} budget`;
    return r.unallocated < 0
      ? ` <span class="budget-alloc is-over" title="${esc(tip)}">sub-budgets ${fmtMoney(-r.unallocated)} over</span>`
      : ` <span class="budget-alloc" title="${esc(tip)}">${fmtMoney(r.unallocated)} not given out</span>`;
  };
  const money2 = (v) => (v === null ? '—' : v < 0 ? `${fmtMoney(-v)} over` : fmtMoney(v));

  const row = (r) => {
    const real = r.category !== '(no category)';
    const open = !closed.has(key(r.category));
    const chev = r.children
      ? `<button type="button" class="budget-chev" data-toggle="${esc(r.category)}" aria-expanded="${open}" title="${open ? 'Fold' : 'Unfold'}" aria-label="${open ? 'Hide' : 'Show'} what's under ${esc(r.category)}">${open ? '▾' : '▸'}</button>`
      : '<span class="budget-chev" aria-hidden="true"></span>';
    const grip = canBudget && real && organize
      ? `<span class="budget-grip" draggable="true" data-drag="${esc(r.category)}" title="Drag to move it${tree ? ', or onto another category to put it under that one' : ''}" aria-hidden="true">⋮⋮</span>`
      : '';
    return `<tr class="budget-row${r.left !== null && r.left < 0 ? ' is-over' : ''}${r.depth ? ' is-sub' : ''}${r.children ? ' is-group' : ''}" data-row="${esc(r.category)}">
      <td class="cell-primary budget-name" data-label="" style="--depth:${r.depth}">${grip}${chev}<span class="budget-label"><button type="button" class="budget-pick" data-pick="${esc(r.category)}" title="Last season, its purchases and notes">${esc(r.category)}</button>${allocation(r)}${noteOf(r.category) ? `<span class="budget-note-line muted" title="${esc(noteOf(r.category))}">${esc(noteOf(r.category))}</span>` : ''}</span></td>
      <td class="budget-bar-cell" data-label="Used">${bar(r)}</td>
      <td class="num" data-label="Budget">${canBudget && real
        ? `<input class="budget-input" data-budget="${esc(r.category)}" value="${r.budget === null ? '' : esc(fmtMoney(r.budget))}" inputmode="decimal" placeholder="Set" aria-label="Budget for ${esc(r.category)}">`
        : money(r.budget) || '—'}</td>
      <td class="num" data-label="Spent"><span>${fmtMoney(r.spent)}${r.pipeline ? `<span class="budget-next muted">+${fmtMoney(r.pipeline)} approved</span>` : ''}</span></td>
      <td class="num" data-label="Left">${pill(r)}</td>
      <td class="budget-more-cell" data-label="">${canBudget && real
        ? `<button type="button" class="icon-btn budget-more" data-row-menu="${esc(r.category)}" aria-haspopup="menu" aria-expanded="false" aria-label="More for ${esc(r.category)}" title="Rename, add under it, move, delete…">⋯</button>` : ''}</td>
    </tr>`;
  };
  // B1: typing new categories straight into the table, one after another
  const addRow = (under, depth) => `<tr class="budget-new-row" data-new-under="${esc(under)}">
      <td class="budget-name" style="--depth:${depth}"><span class="budget-chev" aria-hidden="true"></span><input data-new-name maxlength="80" placeholder="${under ? `New under ${esc(under)}` : 'New category'}" aria-label="${under ? `New category under ${esc(under)}` : 'New category'}"></td><td></td>
      <td class="num"><input class="budget-input is-open" data-new-amount inputmode="decimal" placeholder="Budget" aria-label="Its budget"></td>
      <td colspan="${cols - 3}" class="muted small">Enter adds it, ready for the next one · Esc when you're done <button type="button" class="link-btn" data-add-done>Done</button></td></tr>`;
  const addLink = (under, depth) => `<tr class="budget-add-link"><td colspan="${cols}" class="budget-name" style="--depth:${depth}"><span class="budget-chev" aria-hidden="true"></span>
      <button type="button" class="link-btn" data-add-under="${esc(under)}">+ Add under ${esc(under)}</button></td></tr>`;

  // the rows shown (folded groups hide what's under them), with each open group's "+ Add under" after its last row
  const body = [];
  const stack = [];
  let hideBelow = null;
  const closeGroups = (depth) => {
    while (stack.length && stack[stack.length - 1].depth >= depth) {
      const g = stack.pop();
      if (!canBudget || !tree) continue;
      body.push(key(budgetAdding ?? '\u0000') === key(g.category) ? addRow(g.category, g.depth + 1) : addLink(g.category, g.depth + 1));
    }
  };
  for (const r of table.rows) {
    if (hideBelow !== null && r.depth > hideBelow) continue;
    hideBelow = null;
    closeGroups(r.depth);
    body.push(row(r));
    const folded = closed.has(key(r.category));
    if (r.children && folded) hideBelow = r.depth;
    else if (r.children || key(budgetAdding ?? '\u0000') === key(r.category)) stack.push(r);   // a leaf gets its first sub-category this way
  }
  closeGroups(0);
  if (canBudget && budgetAdding === '') body.push(addRow('', 0));

  const copy = canBudget && s.copyFrom?.count ? s.copyFrom : null;
  const blank = !Object.keys(budgets.amounts || {}).length;
  box.innerHTML = `
    ${s.thisSeason ? '' : `<p class="hint">${s.filed ? `${esc(s.season)}'s budgets, as they were when that season ended.` : `No budgets were kept for ${esc(s.season)}. From now on they're kept when a new season starts.`}</p>`}
    ${copy && blank ? `<div class="alert alert-info">${esc(s.season)} has no budget amounts yet. <button type="button" class="btn btn-sm btn-primary" data-copy-last>Copy ${esc(copy.season)}'s amounts</button></div>` : ''}
    ${canBudget ? `<div class="card-actions budget-tools">
        <button type="button" class="btn btn-sm btn-primary" data-add-top>+ Add a category</button>
        ${tree ? `<button type="button" class="btn btn-sm" data-add-several>Add several…</button>
        <button type="button" class="btn btn-sm" data-move-money ${named.some((r) => r.budget) ? '' : 'disabled title="Set a budget first"'}>Move money…</button>
        <button type="button" class="btn btn-sm btn-ghost" data-from-org title="Adds each CE division as a category, with its subsystems under it (Admin → CE divisions & subsystems). Nothing that's already there changes.">Start from divisions &amp; subsystems</button>` : ''}
        ${copy && !blank ? `<button type="button" class="btn btn-sm btn-ghost" data-copy-last title="Only fills in categories without an amount. Nothing you've set changes.">Copy ${copy.count} more from ${esc(copy.season)}</button>` : ''}
        ${table.rows.some((r) => r.children) ? `<span class="budget-fold-all"><button type="button" class="link-btn" data-fold="all">Fold all</button> · <button type="button" class="link-btn" data-fold="none">Unfold all</button></span>` : ''}
      </div>` : ''}
    <div class="ledger-split budget-split"><div class="table-wrap">
      <table class="table stack-mobile budget-ledger${table.rows.some((r) => r.depth) ? ' has-subs' : ''}">
        <thead><tr><th>Category</th><th>Used</th><th class="num">Budget</th><th class="num">Spent</th><th class="num">Left</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${body.join('') || `<tr><td colspan="${cols}" class="muted sheet-empty">No budgets yet.${canBudget ? ' "+ Add a category" starts one.' : ''}</td></tr>`}</tbody>
        <tfoot><tr><td><strong>Total</strong></td><td class="budget-bar-cell" data-label="Used">${bar(table.total)}</td><td class="num" data-label="Budget"><strong>${fmtMoney(table.total.budget)}</strong></td>
          <td class="num" data-label="Spent"><span><strong>${fmtMoney(table.total.spent)}</strong>${table.total.pipeline ? `<span class="budget-next muted">+${fmtMoney(table.total.pipeline)} approved</span>` : ''}</span></td>
          <td class="num" data-label="Left"><strong>${!table.rows.some((r) => r.budget !== null) ? '—' : money2(table.total.left)}</strong></td><td></td></tr></tfoot>
      </table>
    </div>
    <aside class="ledger-panel budget-panel" id="budget-panel" aria-label="The picked category"></aside></div>
    ${canBudget ? `<datalist id="fin-categories">${s.categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <details class="about"><summary>Budget settings</summary><div>
        <div class="field"><label for="budget-field">Requests count toward the budget of their</label>
          <select id="budget-field"><option value="">(choose a dropdown)</option>${fields.map((f) => `<option value="${esc(f.key)}" ${f.key === budgets.field ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select></div>
        <label class="rule-toggle"><input type="checkbox" id="budget-block" ${budgets.block ? 'checked' : ''}>
          <span>Approving over budget needs a written reason <span class="hint">The approver has to say why; it's kept in the request's History.</span></span></label>
      </div></details>` : ''}
    <p class="hint">${gone > 0 && gone < 1 ? `The mark on each bar is today: ${Math.round(gone * 100)}% of the season (August to July) is gone, so a bar past it is spending faster than that. ` : ''}Spent = ${STEPS.filter((x) => x.counts === 'spent' && !x.hidden).map((x) => x.label).join(', ')}. Approved = not ordered yet (${STEPS.filter((x) => x.counts === 'pipeline' && !x.hidden).map((x) => x.label).join(', ')}).${canBudget && organize ? ' Drag ⋮⋮ to reorder; drop onto a category to put it under that one.' : ''}</p>
    ${about(`<p>Purchases added by hand count too; cancelled ones don't. The same budgets warn approvers before a request goes over.${notesOn && s.canEdit ? ' Click a category to write a note on it, just for whoever sees Finances.' : ''}
      ${tree ? ' A category with others under it counts everything under it; approving checks its budget too. With "Approving over budget needs a written reason" on, sub-budgets also can\'t add up to more than their parent\'s.' : ''}</p>`, 'How budgets are counted', 'finances-budgets')}
    ${tree ? '<details class="about" data-moves-box><summary>Money moves</summary><div data-moves><p class="muted small">Loading…</p></div></details>' : ''}`;

  // The picked category: last season beside this one, its purchases, a note
  const side = box.querySelector('#budget-panel');
  const spentIn = (list, name) => {
    const under = new Set([key(name)]);
    for (const r of table.rows) if (r.parent && under.has(key(r.parent))) under.add(key(r.category));   // rows come parents first
    const mine = list.filter((l) => SPENT.has(l.status) && under.has(key(l.category || NO_CATEGORY)));
    return { count: mine.length, total: mine.reduce((t, l) => t + (l.amount || 0), 0) };
  };
  const drawSide = (slide = false) => {
    const r = view.budgetPick && byName.get(key(view.budgetPick));
    box.querySelectorAll('.budget-row').forEach((tr) => tr.classList.toggle('is-selected', !!r && key(tr.dataset.row) === key(r.category)));
    side.classList.toggle('is-open', !!r && slide);
    const line = (label, value) => `<div><dt>${label}</dt><dd><strong>${value}</strong></dd></div>`;
    if (!r) {
      const { budget, left } = table.total;
      side.innerHTML = `${budget ? `<p class="budget-left ${left < 0 ? 'is-bad' : ''}"><strong>${whole(Math.abs(left))}</strong>${left < 0 ? 'over the budget' : 'left to spend'}<span class="muted small">of ${whole(budget)}</span></p>` : ''}
        <p class="muted small">Click a category for last season's spending, its purchases and a note.</p>`;
      return;
    }
    const real = r.category !== NO_CATEGORY;
    const now = spentIn(s.lines, r.category);
    side.innerHTML = `<div class="ledger-panel-head"><h2>${esc(real ? r.category : 'No category')}</h2><button type="button" class="icon-btn" data-side-close aria-label="Close">&times;</button></div>
      <dl class="ledger-sum">${s.lastSeason && s.lastLines.length ? line('Last season', whole(spentIn(s.lastLines, r.category).total)) : ''}${line('This season', whole(now.total))}${line('Purchases', now.count)}</dl>
      ${real && notesOn && (s.canEdit || noteOf(r.category)) ? `<div class="field"><label for="budget-note">Note</label>${s.canEdit ? `<textarea id="budget-note" rows="3" maxlength="500" data-category-note="${esc(r.category)}">${esc(noteOf(r.category))}</textarea>` : `<p>${esc(noteOf(r.category))}</p>`}</div>` : ''}
      <div class="budget-side-acts"><button type="button" class="btn btn-sm" data-category="${esc(r.category)}">See its purchases</button>
        ${canBudget && tree && r.budget ? `<button type="button" class="btn btn-sm" data-move-money="${esc(r.category)}">Move money from here…</button>` : ''}</div>`;
  };
  drawSide();
  // typing an amount shows what the category took last season
  box.addEventListener('focusin', (e) => {
    if (!e.target.dataset?.budget || key(e.target.dataset.budget) === key(view.budgetPick)) return;
    view.budgetPick = e.target.dataset.budget;
    drawSide();
  });

  // Money moves: who moved how much from where to where, and why (058).
  const movesBox = box.querySelector('[data-moves-box]');
  movesBox?.addEventListener('toggle', async () => {
    if (!movesBox.open || movesBox.dataset.loaded) return;
    movesBox.dataset.loaded = '1';
    try {
      const moves = await api.budgetMoves(100);
      movesBox.querySelector('[data-moves]').innerHTML = moves.length
        ? `<div class="table-wrap"><table class="table stack-mobile"><thead><tr><th>When</th><th>From</th><th>To</th><th class="num">Amount</th><th>Why</th><th>Who</th></tr></thead><tbody>${moves.map((m) => `<tr>
            <td data-label="When">${esc(fmtDate(m.moved_at))}</td><td data-label="From">${esc(m.from_name)}</td><td data-label="To">${esc(m.to_name)}</td>
            <td class="num" data-label="Amount">${fmtMoney(Number(m.amount))}</td><td data-label="Why">${esc(m.note) || '<span class="muted">—</span>'}</td><td data-label="Who">${esc(m.moved_by_name)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted small">No money moved yet. "Move money…" moves budget from one category to another and keeps a record here.</p>';
    } catch (err) {
      movesBox.querySelector('[data-moves]').innerHTML = errorBox(err);
    }
  });

  // `next`: what changes, or a function of the budgets as they are now (two amounts typed quickly are both kept).
  // One save at a time; if someone else changed the budgets meanwhile, the database refuses it (095).
  const saveBudgets = async (next) => {
    budgetSaving = track(budgetSaving.then(() => saveBudgetsNow(next)));
    const saved = await budgetSaving;   // the redraw isn't part of the line: it may wait for the next amount
    if (saved !== false) await rerender();
    return saved === true;
  };
  const saveBudgetsNow = async (next) => {
    try {
      const now = typeof next === 'function' ? workflowSettings(config).budgets : budgets;
      await api.setBudgets({ ...now, ...(typeof next === 'function' ? next(now) : next) });
      await reloadConfig();
      return true;
    } catch (err) {
      if (!err.conflict) return (showBoxError(err), false);
      setFlash('The budgets were changed while this page was open. Here they are now: make your change again.', 'error');
      return reloadConfig().then(() => 'changed', (e) => (showError(e), false));
    }
  };
  const focusNew = () => requestAnimationFrame(() => document.querySelector('.budget-new-row [data-new-name]')?.focus());
  const startAdding = async (under) => {
    budgetAdding = under;
    if (under && closed.delete(key(under))) saveClosed(closed);
    await rerender();
    focusNew();
  };

  box.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.budget !== undefined) {
      const value = toAmount(t.value);
      if (value === null) return showBoxError(new Error(`"${t.value}" isn't a number.`));
      t.defaultValue = t.value;
      return saveBudgets((now) => {
        const amounts = { ...(now.amounts || {}) };
        if (value === '') delete amounts[t.dataset.budget];
        else amounts[t.dataset.budget] = value;
        return { amounts };
      });
    }
    if (t.id === 'budget-field') return saveBudgets({ field: t.value });
    if (t.dataset.categoryNote !== undefined) {
      const notes = Object.fromEntries(Object.entries(CATEGORY_NOTES).filter(([k]) => key(k) !== key(t.dataset.categoryNote)));
      if (t.value.trim()) notes[t.dataset.categoryNote] = t.value.trim();
      t.defaultValue = t.value;
      return track(api.updateSettings('ledger', { ...(config.ledger || {}), categoryNotes: notes }).then(reloadConfig)).then(rerender).catch(showBoxError);
    }
    if (t.id === 'budget-block') return saveBudgets({ block: t.checked });
  });

  // B1: Enter in the new row adds it and leaves a fresh row for the next one
  const addOne = async (tr) => {
    const under = tr.dataset.newUnder;
    const name = tr.querySelector('[data-new-name]').value.trim();
    const amount = toAmount(tr.querySelector('[data-new-amount]').value);
    if (!name) return tr.querySelector('[data-new-name]').focus();
    if (amount === null) return showError(new Error('The budget has to be a number, like 1200 or $1,200.50.'));
    if (byName.has(key(name))) return showError(new Error(`There's already a category called "${name}". Use ⋯ → Move under… to put it somewhere else.`));
    if (under && key(name) === key(under)) return showError(new Error('Pick a different name from the category it goes under.'));
    if (!under && !amount) return showError(new Error('Give it a budget too: a category shows once it has a budget, a purchase or something under it.'));
    const next = { order: [...named.map((r) => r.category), name] };   // new ones go last, in the order typed
    if (amount) next.amounts = { ...(budgets.amounts || {}), [name]: amount };
    if (under) next.parents = { ...parents, [name]: under };
    if (await saveBudgets(next)) focusNew();
  };
  box.addEventListener('keydown', (e) => {
    const tr = e.target.closest('.budget-new-row');
    if (tr && e.key === 'Enter') (e.preventDefault(), addOne(tr));
    else if (tr && e.key === 'Escape') (e.preventDefault(), (budgetAdding = null), rerender());
    else if (e.target.matches('.budget-input:not([data-new-amount])') && e.key === 'Enter') (e.preventDefault(), e.target.blur());
  });

  // Moving: up / down among its siblings (B8), "put under" (B2), and drag and drop (B3)
  const moveTo = (name, target, where) => {
    const next = moveBudgetRow(table.rows, parents, name, target, where);
    if (!next) return showError(new Error(`"${name}" can't go inside what's under it.`));
    return saveBudgets(tree ? next : { order: next.order });
  };
  const reparent = async (name) => {
    const below = new Set([key(name)]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [c, p] of Object.entries(parents)) if (below.has(key(p)) && !below.has(key(c))) (below.add(key(c)), (grew = true));
    }
    const options = named.filter((r) => !below.has(key(r.category)));
    const now = Object.entries(parents).find(([c]) => key(c) === key(name))?.[1] || '';
    const to = await pickDialog({ title: `Put "${name}" under…`, ok: 'Save',
      body: `<div class="field"><label for="reparent-to">Category</label><select id="reparent-to" name="to">
          <option value="">(nothing: a top-level category)</option>${options.map((r) => `<option value="${esc(r.category)}" ${key(r.category) === key(now) ? 'selected' : ''}>${esc(`${'— '.repeat(r.depth)}${r.category}`)}</option>`).join('')}</select></div>
        <p class="hint">What's under "${esc(name)}" comes along.</p>`,
      read: (f) => f.elements.to.value });
    if (to === null) return;
    const next = Object.fromEntries(Object.entries(parents).filter(([c]) => key(c) !== key(name)));
    if (to) next[name] = to;
    return saveBudgets({ parents: next });
  };
  const moveMoney = async (from = '') => {
    const budgeted = named.filter((r) => r.budget);
    const moved = await pickDialog({ title: 'Move money between categories', ok: 'Move it',
      body: `<div class="form-grid">
          <div class="field span-2"><label for="mm-from">From</label><select id="mm-from" name="from" required>${budgeted.map((r) => `<option value="${esc(r.category)}" ${key(r.category) === key(from) ? 'selected' : ''}>${esc(`${'— '.repeat(r.depth)}${r.category}`)} (${esc(fmtMoney(r.budget))})</option>`).join('')}</select></div>
          <div class="field span-2"><label for="mm-to">To</label><input id="mm-to" name="to" list="fin-move-to" required placeholder="A category, or a new one"><datalist id="fin-move-to">${named.map((r) => `<option value="${esc(r.category)}">`).join('')}</datalist></div>
          <div class="field span-2"><label for="mm-amount">Amount ($)</label><input id="mm-amount" name="amount" inputmode="decimal" required placeholder="250"></div>
          <div class="field span-2"><label for="mm-note">Why</label><input id="mm-note" name="note" maxlength="500" placeholder="e.g. BMS needed more cells"></div></div>
        <p class="hint">Both budgets change, and so do the ones above them, so the team's total stays the same. The move is kept under "Money moves" with who, when and why.</p>`,
      read: async (f) => {
        const amount = toAmount(f.elements.amount.value);
        if (!amount || Number(amount) <= 0) throw new Error('Enter an amount more than $0.');
        await api.moveBudget(f.elements.from.value, f.elements.to.value.trim(), Number(amount), f.elements.note.value.trim());
        return `Moved ${fmtMoney(Number(amount))} from ${f.elements.from.value} to ${f.elements.to.value.trim()}.`;
      } });
    if (!moved) return;
    setFlash(moved);
    await reloadConfig();
    return rerender();
  };
  // B9: several at once, "Name, amount" per line
  const addSeveral = async () => {
    const done = await pickDialog({ title: 'Add several categories', ok: 'Add them',
      body: `<div class="field"><label for="several-under">Under</label><select id="several-under" name="under">
          <option value="">(nothing: top-level categories)</option>${named.map((r) => `<option value="${esc(r.category)}">${esc(`${'— '.repeat(r.depth)}${r.category}`)}</option>`).join('')}</select></div>
        <div class="field"><label for="several-lines">One per line: name, budget</label><textarea id="several-lines" name="lines" rows="8" required placeholder="Cells, 1200&#10;Busbars, 250&#10;Fuses $40"></textarea>
          <p class="hint">Pasting from a spreadsheet works too (a name column and an amount column). Sub-categories can leave the budget out.</p></div>`,
      read: async (f) => {
        const under = f.elements.under.value;
        const list = parseBudgetLines(f.elements.lines.value);
        if (!list.length) throw new Error('Type at least one name.');
        const clash = list.filter((x) => byName.has(key(x.name)) || key(x.name) === key(under)).map((x) => x.name);
        if (clash.length) throw new Error(`These are already categories: ${clash.join(', ')}.`);
        const noBudget = under ? [] : list.filter((x) => !x.amount).map((x) => x.name);
        if (noBudget.length) throw new Error(`Top-level categories need a budget: ${noBudget.join(', ')}.`);
        const amounts = { ...(budgets.amounts || {}) };
        const nextParents = { ...parents };
        for (const x of list) {
          if (x.amount) amounts[x.name] = x.amount;
          if (under) nextParents[x.name] = under;
        }
        const order = [...named.map((r) => r.category), ...list.map((x) => x.name)];   // in the order pasted
        await api.setBudgets({ ...budgets, amounts, order, ...(tree ? { parents: nextParents } : {}) });
        return { under, text: `Added ${list.length} categor${list.length === 1 ? 'y' : 'ies'}${under ? ` under ${under}` : ''}.` };
      } });
    if (!done) return;
    setFlash(done.text);
    if (done.under && closed.delete(key(done.under))) saveClosed(closed);
    await reloadConfig();
    return rerender();
  };

  box.addEventListener('click', async (e) => {
    const t = e.target;
    const fold = t.closest('[data-toggle]');
    if (fold) {
      const k = key(fold.dataset.toggle);
      if (!closed.delete(k)) closed.add(k);
      saveClosed(closed);
      return rerender();
    }
    const all = t.closest('[data-fold]');
    if (all) {
      closed.clear();
      if (all.dataset.fold === 'all') table.rows.filter((r) => r.children).forEach((r) => closed.add(key(r.category)));
      saveClosed(closed);
      return rerender();
    }
    if (t.closest('[data-add-top]')) return startAdding('');
    const under = t.closest('[data-add-under]');
    if (under) return startAdding(under.dataset.addUnder);
    if (t.closest('[data-add-done]')) return ((budgetAdding = null), rerender());
    if (t.closest('[data-add-several]')) return addSeveral();
    if (t.closest('[data-move-money]')) return moveMoney(t.closest('[data-move-money]').dataset.moveMoney || '');
    const pick = t.closest('[data-pick]');
    if (pick || t.closest('[data-side-close]')) {
      view.budgetPick = pick && key(pick.dataset.pick) !== key(view.budgetPick) ? pick.dataset.pick : '';
      return drawSide(true);
    }
    if (t.closest('[data-copy-last]')) {
      try {
        const filled = await api.copySeasonBudgets(copy.season);
        setFlash(`Filled in ${filled} budget${filled === 1 ? '' : 's'} from ${copy.season}. Change any that are different this season.`);
        await reloadConfig();
        return await rerender();
      } catch (err) {
        return showError(err);
      }
    }
    const more = t.closest('[data-row-menu]');
    if (more) {
      const name = more.dataset.rowMenu;
      const r = byName.get(key(name));
      const up = organize && budgetSibling(table.rows, name, -1);
      const down = organize && budgetSibling(table.rows, name, 1);
      return rowMenu(more, [
        tree && { label: 'Add a sub-category', run: () => startAdding(name) },
        organize && { label: 'Rename, or combine with another…', run: () => moveCategory(name, 'rename', s) },
        tree && { label: 'Move under…', run: () => reparent(name) },
        up && { label: `Move up (above ${up})`, run: () => moveTo(name, up, 'before') },
        down && { label: `Move down (below ${down})`, run: () => moveTo(name, down, 'after') },
        tree && r?.budget && { label: 'Move money from here…', run: () => moveMoney(name) },
        { label: 'Delete…', danger: true, run: () => moveCategory(name, 'delete', s) },
      ].filter(Boolean));
    }
    if (t.closest('[data-from-org]')) {
      try {
        const { divisions, subsystems } = await api.orgTree();
        if (!divisions.length) return showError(new Error('There are no CE divisions yet. Add them in Admin → CE divisions & subsystems.'));
        const has = new Set([...table.rows.map((r) => key(r.category)), ...Object.keys(parents).map(key)]);
        const next = { ...parents };
        const order = [...(budgets.order || [])];
        let added = 0;
        for (const d of divisions) {
          const subs = subsystems.filter((y) => y.division_id === d.id && !has.has(key(y.name)));
          if (!subs.length) continue;   // a category shows once it has something under it, a budget or a purchase
          if (!has.has(key(d.name)) && !order.some((o) => key(o) === key(d.name))) (order.push(d.name), (added += 1));
          for (const x of subs) {
            next[x.name] = d.name;
            order.push(x.name);
            added += 1;
          }
        }
        if (!added) return showError(new Error('Every CE division (with subsystems) is already here.'));
        setFlash(`Added ${added} categor${added === 1 ? 'y' : 'ies'} from the CE divisions and subsystems. Give them budgets.`);
        return saveBudgets({ parents: next, order });
      } catch (err) {
        return showError(err);
      }
    }
    const a = t.closest('[data-category]');
    if (!a) return;
    e.preventDefault();
    s.openPurchases({ category: a.dataset.category });
  });

  // B3: drag ⋮⋮ onto a row: its top or bottom edge puts it before / after, the middle puts it under that row
  let dragging = null;
  const clearDrop = () => box.querySelectorAll('.drop-before, .drop-after, .drop-into, .drop-no').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into', 'drop-no'));
  const zone = (tr, e) => {
    const r = tr.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return !tree ? (y < 0.5 ? 'before' : 'after') : y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'into';
  };
  box.addEventListener('dragstart', (e) => {
    const g = e.target.closest?.('[data-drag]');
    if (!g) return;
    dragging = g.dataset.drag;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragging);
    const tr = g.closest('tr');
    e.dataTransfer.setDragImage(tr, 16, tr.offsetHeight / 2);
    tr.classList.add('is-dragging');
  });
  box.addEventListener('dragover', (e) => {
    const tr = e.target.closest('tr[data-row]');
    if (!dragging || !tr || tr.dataset.row === '(no category)') return;
    e.preventDefault();
    clearDrop();
    const ok = tr.dataset.row !== dragging && moveBudgetRow(table.rows, parents, dragging, tr.dataset.row, zone(tr, e));
    tr.classList.add(ok ? `drop-${zone(tr, e)}` : 'drop-no');
    e.dataTransfer.dropEffect = ok ? 'move' : 'none';
  });
  box.addEventListener('dragleave', (e) => !box.contains(e.relatedTarget) && clearDrop());
  box.addEventListener('drop', (e) => {
    const tr = e.target.closest('tr[data-row]');
    const name = dragging;
    clearDrop();
    if (!name || !tr || tr.dataset.row === name) return;
    e.preventDefault();
    moveTo(name, tr.dataset.row, zone(tr, e));
  });
  box.addEventListener('dragend', () => {
    dragging = null;
    clearDrop();
    box.querySelectorAll('.is-dragging').forEach((x) => x.classList.remove('is-dragging'));
  });
}

// ---- Notes ----------------------------------------------------------------------------------

function drawNotes(box, s) {
  const { canEdit, seasonInfo, season, showError } = s;
  box.innerHTML = canEdit
    ? `<textarea id="fin-notes" data-rich rows="6" aria-label="Notes for this season" placeholder="Plans and reminders for this season, e.g. $13,970 minimum for competition; could get $5,400 from ECE…">${esc(seasonInfo.notes || '')}</textarea>
       <p class="muted small" id="notes-status">Saves when you click away.</p>`
    : `<div class="rich rt-text">${seasonInfo.notes ? renderRichText(seasonInfo.notes) : '<p class="muted">No notes yet.</p>'}</div>`;
  box.querySelector('#fin-notes')?.addEventListener('change', async (e) => {
    try {
      seasonInfo.notes = e.target.value;   // first: the Overview may be drawn again meanwhile
      await api.saveFinanceSeason(season, { notes: e.target.value });
      box.querySelector('#notes-status').textContent = 'Saved.';
    } catch (err) {
      showError(err);
    }
  });
}

// ---- Download: one workbook with the ledger (in the old legend colors), budget and funding ----

const FILLS = { gray: 'FFEEF1F4', pink: 'FFFFAAA4', lightgreen: 'FFC6E0B4', green: 'FF00B050', teal: 'FFB3E2E8', red: 'FFFF8A80', blue: 'FFC9DAFC', amber: 'FFF7DF9F', orange: 'FFFBCFB3', purple: 'FFD6CAFB' };

async function download({ season, lines, table, funds, funding, sponsors, seasonInfo, payments }) {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const head = (ws) => {
    ws.getRow(1).eachCell((c) => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2545' } };
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };
  const money = '"$"#,##0.00';

  const ws = wb.addWorksheet('Purchases');
  ws.columns = [
    { header: 'Status', key: 'status', width: 16 }, { header: 'Item Description', key: 'description', width: 48 },
    { header: 'Cost', key: 'amount', width: 12 }, { header: 'M/E', key: 'dept', width: 6 }, { header: 'Category', key: 'category', width: 18 },
    { header: 'Order #', key: 'order', width: 12 }, { header: 'Request', key: 'number', width: 10 }, { header: 'Date', key: 'date', width: 12 },
    { header: 'Notes', key: 'notes', width: 48 }, { header: 'Vendor', key: 'vendor', width: 22 }, { header: 'Requested by', key: 'requester', width: 22 }, { header: 'Subsystem', key: 'subsystem', width: 20 },
  ];
  const byDate = [...lines].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const cancelled = byDate.filter((l) => l.status === 'cancelled');
  const wsC = cancelled.length ? wb.addWorksheet('Cancelled') : null;   // kept apart, so adding up Purchases is right
  if (wsC) wsC.columns = ws.columns.map(({ header, key, width }) => ({ header, key, width }));
  for (const l of byDate) {
    const row = (l.status === 'cancelled' ? wsC : ws).addRow({
      vendor: l.vendor || (l.request?.vendors || []).join(', '), subsystem: l.request ? l.request.subsystem || '' : l.orgName || '', requester: l.request?.requester || '',
      status: stepOf(l.status).label, description: l.description, amount: l.amount, dept: l.dept, category: l.category,
      order: l.orderNumber, number: l.number || '', date: l.date ? new Date(`${l.date}T00:00:00Z`) : null, notes: l.notes,
    });
    row.getCell('status').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILLS[stepOf(l.status).tone] } };
  }
  for (const w of [ws, wsC].filter(Boolean)) {
    w.getColumn('amount').numFmt = money;
    w.getColumn('date').numFmt = 'mm/dd/yyyy';
    w.autoFilter = { from: 'A1', to: `L${w.rowCount}` };
    head(w);
  }
  const last = ws.rowCount;
  if (last > 1) ws.addRow({ status: 'Total', amount: { formula: `SUM(C2:C${last})`, result: byDate.filter((l) => l.status !== 'cancelled').reduce((t, l) => t + (l.amount || 0), 0) } }).font = { bold: true };

  const wsB = wb.addWorksheet('Budget');
  wsB.columns = [{ header: 'Category', key: 'c', width: 22 }, { header: 'Budget', key: 'b', width: 14 }, { header: 'Spent', key: 's', width: 14 },
    { header: 'In the pipeline', key: 'p', width: 16 }, { header: 'Left', key: 'l', width: 14 }];
  for (const r of table.rows) wsB.addRow({ c: r.category, b: r.budget, s: r.spent, p: r.pipeline, l: r.left });
  const t = wsB.addRow({ c: 'Total', ...{ b: table.total.budget, s: table.total.spent, p: table.total.pipeline, l: table.total.left } });
  t.font = { bold: true };
  ['b', 's', 'p', 'l'].forEach((k) => (wsB.getColumn(k).numFmt = money));
  head(wsB);

  const wsF = wb.addWorksheet('Funding');
  wsF.columns = [{ header: 'Source', key: 'n', width: 28 }, { header: 'Type', key: 'k', width: 20 }, { header: 'Expected', key: 'e', width: 14 },
    { header: 'Received', key: 'r', width: 14 }, { header: 'Expected by', key: 'eo', width: 13 }, { header: 'Received on', key: 'ro', width: 13 }, { header: 'Notes', key: 'x', width: 40 }];
  for (const f of funds) {
    wsF.addRow({ n: f.name, k: f.kind, e: f.expected === null ? null : Number(f.expected), r: f.received === null ? null : Number(f.received),
      eo: f.expected_on || null, ro: f.received_on || null, x: f.notes });
  }
  if (sponsors.received || sponsors.pledged) {
    wsF.addRow({ n: 'Sponsors board', k: 'Sponsorship', e: sponsors.received + sponsors.pledged, r: sponsors.received, x: sponsors.pledged ? `${fmtMoney(sponsors.pledged)} committed, not received yet` : '' });
  }
  wsF.addRow({ n: 'Total (money)', e: funding.expected, r: funding.received }).font = { bold: true };
  if (funding.inKindExpected) wsF.addRow({ n: 'Donated parts, services, discounts', e: funding.inKindExpected, r: funding.inKind, x: 'Not money, so not in the total' });
  ['e', 'r'].forEach((k) => (wsF.getColumn(k).numFmt = money));
  head(wsF);
  const paid = payments.filter((p) => funds.some((f) => f.id === p.fund_id)).sort((a, b) => a.received_on.localeCompare(b.received_on));
  if (paid.length) {
    const wsP = wb.addWorksheet('Payments in');
    wsP.columns = [{ header: 'Date', key: 'd', width: 13 }, { header: 'Source', key: 'n', width: 28 }, { header: 'Amount', key: 'a', width: 14 }, { header: 'Note', key: 'x', width: 40 }];
    for (const p of paid) wsP.addRow({ d: p.received_on, n: funds.find((f) => f.id === p.fund_id).name, a: Number(p.amount), x: p.note });
    wsP.getColumn('a').numFmt = money;
    head(wsP);
  }
  if (seasonInfo.notes) {
    const wsN = wb.addWorksheet('Notes');
    wsN.getColumn(1).width = 100;
    for (const line of seasonInfo.notes.split('\n')) wsN.addRow([line]);
  }

  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Solar_Gators_${season}_Financials.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** A category's note follows it when it's renamed or combined (joined to the other's), and goes when it's deleted. */
async function moveCategoryNote(config, from, to) {
  const key = (c) => String(c || '').trim().toLowerCase();
  const notes = { ...CATEGORY_NOTES };
  const fromKey = Object.keys(notes).find((k) => key(k) === key(from));
  if (!fromKey || Number(config.schemaVersion) < 25) return;
  const text = notes[fromKey];
  delete notes[fromKey];
  if (to) {
    const toKey = Object.keys(notes).find((k) => key(k) === key(to));
    if (toKey) notes[toKey] = `${notes[toKey]}\n${text}`;
    else notes[to] = text;
  }
  await api.updateSettings('ledger', { ...(config.ledger || {}), categoryNotes: notes });
}

/**
 * The purchasing steps: rename them (e.g. to the Treasurer's legend), recolor, hide, reorder,
 * or add new ones that count as in the pipeline or as spent. Saved in settings "ledger" (025).
 * Removing a step that's in use moves its purchases first.
 */
function editSteps({ lines, config, reloadConfig, rerender }) {
  const TONE_NAMES = { gray: 'Gray', pink: 'Pink', lightgreen: 'Light green', green: 'Green', teal: 'Teal', blue: 'Blue', amber: 'Yellow', orange: 'Orange', purple: 'Purple', red: 'Red' };
  const COUNTS = { pipeline: 'In the pipeline', spent: 'Spent', none: "Doesn't count" };
  const FIXED = { to_submit: 'Where approved requests start.', ordered: 'Set by Mark as Ordered on the request.', received: 'Set by Mark as Received on the request.', paid: 'For purchases added on Finances.', cancelled: 'Set by cancelling the request.' };
  let steps = STEPS.map((x) => ({ ...x }));
  let shownTo = config.ledger?.showStepsInOrders || 'finances';
  const canShow = Number(config.schemaVersion) >= 49;
  // The steps a request's status sets: Orders calls them by its own status names (Admin → Appearance).
  const ORDERS_NAME = { ordered: 'Ordered', received: 'Received', cancelled: 'Cancelled' };
  const ordersNote = (x) => {
    const s = ORDERS_NAME[x.key];
    return s && statusLabel(s) !== x.label.trim() ? ` Orders calls it "${statusLabel(s)}".` : '';
  };
  const used = (k) => lines.filter((l) => l.status === k);
  const dialog = document.createElement('dialog');
  dialog.className = 'card sheet-dialog steps-dialog';
  const draw = () => {
    dialog.innerHTML = `<form method="dialog" novalidate>
      <h2>Purchasing steps</h2>
      <p class="muted small">Name them the way your legend does (e.g. "MAE ordered"), pick colors, hide ones you don't use, or add your own.</p>
      ${about(`<p>New steps count as in the pipeline (before ordering; requests can use them) or as spent (purchases added here).</p>`, 'How steps count', 'finances-steps')}
      <div class="table-wrap flat"><table class="table steps-table">
        <thead><tr><th></th><th>Name</th><th>Color</th><th>Counts as</th><th>Hide</th><th></th></tr></thead>
        <tbody>${steps.map((x, i) => `<tr data-i="${i}">
          <td class="nowrap"><button type="button" class="icon-btn" data-up="${i}" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button type="button" class="icon-btn" data-down="${i}" ${i < steps.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button></td>
          <td><input data-label="${i}" value="${esc(x.label)}" maxlength="40" aria-label="Step name" required>
            <div class="muted small">${esc((FIXED[x.key] || (isStandardStep(x.key) ? '' : 'Your own step.')) + ordersNote(x))}</div></td>
          <td><select data-tone="${i}" class="step-select step-${esc(x.tone)}" aria-label="Color">${STEP_TONES.map((t) => `<option value="${t}" ${t === x.tone ? 'selected' : ''}>${TONE_NAMES[t]}</option>`).join('')}</select></td>
          <td>${isStandardStep(x.key)
            ? `<span class="muted small">${COUNTS[x.counts]}</span>`
            : `<select data-counts="${i}" aria-label="Counts as"><option value="pipeline" ${x.counts !== 'spent' ? 'selected' : ''}>${COUNTS.pipeline}</option><option value="spent" ${x.counts === 'spent' ? 'selected' : ''}>${COUNTS.spent}</option></select>`}</td>
          <td>${['to_submit', 'ordered', 'received', 'cancelled'].includes(x.key) ? '' : `<input type="checkbox" data-hide="${i}" ${x.hidden ? 'checked' : ''} aria-label="Hide ${esc(x.label)}">`}</td>
          <td>${isStandardStep(x.key) ? '' : `<button type="button" class="icon-btn" data-remove="${i}" title="Remove" aria-label="Remove ${esc(x.label)}">&times;</button>`}</td>
        </tr>`).join('')}</tbody>
      </table></div>
      <button type="button" class="btn btn-sm" id="step-add">+ Add a step</button>
      ${canShow ? `<label class="field steps-shown-to">
        <span>Who sees these steps in Orders</span>
        <select id="steps-shown-to">
          <option value="finances" ${shownTo === 'finances' ? 'selected' : ''}>Only people who can see Finances (and whoever orders)</option>
          <option value="requester" ${shownTo === 'requester' ? 'selected' : ''}>Also the requester and people watching the request</option>
          <option value="team" ${shownTo === 'team' ? 'selected' : ''}>Everyone on the team</option>
        </select>
        <span class="muted small">Shown next to "${esc(statusLabel('Approved'))}" in Orders until the request is ordered, e.g. "${esc(statusLabel('Approved'))} · ${esc(stepOf('sent').label)}". Notes and categories stay in Finances.
          Requesters can also get a message when the step changes (Admin → Notifications → Purchasing step changed).</span>
      </label>` : ''}
      <div id="steps-errors"></div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" id="steps-reset" title="Back to the standard names, colors and order">Reset</button>
        <button type="button" class="btn btn-ghost" id="steps-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Save steps</button>
      </div>
    </form>`;
  };
  const moves = []; // [{ lines, to }] for removed steps that had purchases
  draw();
  document.body.appendChild(dialog);
  const close = () => (dialog.close(), dialog.remove());
  dialog.addEventListener('cancel', close);
  dialog.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.label !== undefined) steps[t.dataset.label].label = t.value;
  });
  dialog.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.tone !== undefined) (steps[t.dataset.tone].tone = t.value), (t.className = `step-select step-${t.value}`);
    if (t.dataset.counts !== undefined) steps[t.dataset.counts].counts = t.value;
    if (t.dataset.hide !== undefined) steps[t.dataset.hide].hidden = t.checked;
    if (t.id === 'steps-shown-to') shownTo = t.value;
  });
  dialog.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const swap = (i, j) => ([steps[i], steps[j]] = [steps[j], steps[i]]);
    if (b.dataset.up) swap(Number(b.dataset.up), Number(b.dataset.up) - 1), draw();
    else if (b.dataset.down) swap(Number(b.dataset.down), Number(b.dataset.down) + 1), draw();
    else if (b.dataset.remove) {
      const x = steps[Number(b.dataset.remove)];
      const at = used(x.key);
      const to = x.counts === 'spent' ? 'paid' : 'to_submit';
      if (at.length && !(await ask({ title: `Remove the step "${x.label}"?`, text: `${at.length} purchase${at.length === 1 ? ' is' : 's are'} at "${x.label}". ${at.length === 1 ? 'It moves' : 'They move'} to "${stepOf(to).label}".`, ok: 'Remove step', danger: true }))) return;
      if (at.length) moves.push({ lines: at, to });
      steps.splice(Number(b.dataset.remove), 1);
      draw();
    } else if (b.id === 'step-add') {
      const taken = new Set(steps.map((x) => x.key));
      let n = 1;
      while (taken.has(`step_${n}`)) n++;
      // Before Ordered, so it's a step on the way there.
      steps.splice(Math.max(0, steps.findIndex((x) => x.key === 'ordered')), 0, { key: `step_${n}`, label: '', tone: 'blue', hint: '', counts: 'pipeline' });
      draw();
      dialog.querySelectorAll('[data-label]')[Math.max(0, steps.findIndex((x) => x.key === `step_${n}`))]?.focus();
    } else if (b.id === 'steps-reset') {
      if (!(await ask({ title: 'Go back to the standard names, colors and order?', text: 'Your own steps stay, at the end.', ok: 'Use the standard steps' }))) return;
      const own = steps.filter((x) => !isStandardStep(x.key));
      steps = [...STANDARD_STEPS.map((x) => ({ ...x })), ...own];
      draw();
    } else if (b.id === 'steps-cancel') close();
  });
  dialog.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errs = dialog.querySelector('#steps-errors');
    if (steps.some((x) => !x.label.trim())) return (errs.innerHTML = errorBox(new Error('Give every step a name.')));
    const btn = dialog.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      for (const m of moves) {
        for (const l of m.lines) {
          const to = l.kind === 'request' ? 'to_submit' : m.to;
          await api.savePurchase(l.purchaseId, { dept_status: to });
        }
      }
      moves.length = 0;
      await api.updateSettings('ledger', {
        ...(config.ledger || {}),
        steps: steps.map((x) => ({ key: x.key, label: x.label.trim(), tone: x.tone, hint: x.hint || '', counts: x.counts, ...(x.hidden ? { hidden: true } : {}) })),
        ...(canShow ? { showStepsInOrders: shownTo } : {}),
      });
      close();
      setFlash('Purchasing steps saved.');
      await reloadConfig();
      rerender();
    } catch (err) {
      errs.innerHTML = errorBox(err);
      btn.disabled = false;
    }
  });
  dialog.showModal();
}

/**
 * Rename a category, combine it with another (mode 'rename'), or delete it ('delete'):
 * every purchase in it (requests too) moves to the other category. Renaming carries
 * the budget over (added to the other's when combining); deleting drops it.
 */
async function moveCategory(name, mode, { lines, categories, budgets, season, config, reloadConfig, rerender, showError }) {
  const key = (c) => String(c || '').trim().toLowerCase();
  const all = Number(config.schemaVersion) >= 21; // one step, every season (migration 021)
  const using = lines.filter((l) => key(l.category) === key(name));
  const others = categories.filter((c) => key(c) !== key(name));
  const deleting = mode === 'delete';
  if (deleting && !using.length) {
    if (!(await ask({ title: `Delete the "${name}" category and its budget?`, ok: 'Delete category', danger: true }))) return;
    const amounts = Object.fromEntries(Object.entries(budgets.amounts || {}).filter(([k]) => key(k) !== key(name)));
    const order = (budgets.order || []).filter((c) => key(c) !== key(name));
    return api.setBudgets({ ...budgets, amounts, order })
      .then(() => (Number(config.schemaVersion) >= 58 ? api.renameInBudgetTree(name, '', true) : null))
      .then(() => moveCategoryNote(config, name, null)).then(reloadConfig).then(rerender).catch(showError);
  }
  const count = `${using.length} purchase${using.length === 1 ? '' : 's'}`;
  const dialog = document.createElement('dialog');
  dialog.className = 'card sheet-dialog';
  dialog.innerHTML = `<form method="dialog" novalidate>
    <h2>${deleting ? 'Delete' : 'Rename or combine'} "${esc(name)}"</h2>
    <p>${deleting
      ? `${count} in ${esc(season)} ${using.length === 1 ? 'is' : 'are'} in this category. Move ${using.length === 1 ? 'it' : 'them'} to:`
      : 'New name, or an existing category to combine it with:'}</p>
    <div class="field"><input id="move-to" list="move-categories" value="${deleting ? '' : esc(name)}" placeholder="e.g. Cost center 1" aria-label="Category" required>
      <datalist id="move-categories">${others.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
    <p class="hint" id="move-hint"></p>
    <div id="move-errors"></div>
    <div class="form-actions"><button type="button" class="btn btn-ghost" id="move-cancel">Cancel</button>
      <button type="submit" class="btn ${deleting ? 'btn-danger' : 'btn-primary'}">${deleting ? 'Move and delete' : 'Save'}</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const box = dialog.querySelector('#move-to');
  const hint = () => {
    const to = box.value.trim();
    const into = others.find((c) => key(c) === key(to));
    dialog.querySelector('#move-hint').textContent = [
      into && !deleting ? `Combines "${name}" into "${into}"${budgets.amounts && Object.keys(budgets.amounts).some((k) => key(k) === key(name)) ? '; their budgets are added up' : ''}.` : '',
      deleting ? `Its budget is removed.` : '',
      all ? `Purchases in every season move, not just ${season}.` : '',
      'Requests keep their own answer; only the category they count toward on Finances changes.',
    ].filter(Boolean).join(' ');
  };
  box.addEventListener('input', hint);
  hint();
  const close = () => (dialog.close(), dialog.remove());
  dialog.querySelector('#move-cancel').addEventListener('click', close);
  dialog.addEventListener('cancel', close);
  dialog.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const to = box.value.trim();
    const errors = dialog.querySelector('#move-errors');
    if (!to) return (errors.innerHTML = errorBox(new Error('Type a category.')));
    if (to === name) return close();
    if (deleting && key(to) === key(name)) return (errors.innerHTML = errorBox(new Error('Pick another category to move them to.')));
    const btn = dialog.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      let moved = using.length;
      if (all) {
        btn.textContent = 'Moving…';
        moved = await api.renameCategory(name, to, deleting);
      } else {
        for (const [i, l] of using.entries()) {
          btn.textContent = `Moving ${i + 1} of ${using.length}…`;
          // Moving a request back to its own answer means following the request again.
          const category = l.kind === 'request' && key(to) === key(l.answer) ? '' : to;
          if (l.purchaseId) await api.savePurchase(l.purchaseId, { category });
          else await api.savePurchase(null, { request_id: l.request.id, category });
        }
        await api.setBudgets({ ...budgets, amounts: Object.fromEntries(Object.entries(budgets.amounts || {}).filter(([k]) => key(k) !== key(name))) });
      }
      // 058: what was under it comes along (renaming), or moves one level up (deleting)
      if (Number(config.schemaVersion) >= 58) await api.renameInBudgetTree(name, deleting ? '' : to, deleting);
      await moveCategoryNote(config, name, deleting ? null : to);
      close();
      const what = `${moved} purchase${moved === 1 ? '' : 's'}`;
      setFlash(deleting ? `Deleted "${name}"; moved ${what} to "${to}".`
        : others.some((c) => key(c) === key(to)) ? `Combined "${name}" into "${to}" (${what} moved).` : `Renamed "${name}" to "${to}" (${what}).`);
      if (view.category && key(view.category) === key(name)) view.category = to;
      await reloadConfig();
      rerender();
    } catch (err) {
      errors.innerHTML = errorBox(err);
      btn.disabled = false;
      btn.textContent = deleting ? 'Move and delete' : 'Save';
    }
  });
  dialog.showModal();
  box.focus();
  box.select();
}

// ---- Import: the Treasurer's old Financials spreadsheet --------------------------------------

async function importSpreadsheet(file, { config, season, requests, purchases, budgets, canBudget, reloadConfig, rerender }) {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets.find((w) => w.state !== 'hidden') || wb.worksheets[0];
  const data = readFinancialsSheet({
    rows: ws.rowCount,
    cols: ws.columnCount,
    value: (r, c) => cellText(ws.getRow(r).getCell(c).value),
    fill: (r, c) => ws.getRow(r).getCell(c).fill?.fgColor?.argb || '',
  });

  // Lines already here: requests with the same order #, or a purchase with the same description, cost and order #.
  const byTicket = new Map(requests.filter((r) => r.order?.department_order_number).map((r) => [String(r.order.department_order_number).trim(), r]));
  const own = purchases.filter((p) => !p.request_id && p.season === season);
  const key = (p) => `${String(p.description).trim().toLowerCase()}|${Number(p.amount || 0).toFixed(2)}|${String(p.order_number || '').trim()}`;
  const have = new Set(own.map(key));
  const toLink = [];
  const toAdd = [];
  let skipped = 0;
  for (const p of data.purchases) {
    const match = p.order_number && byTicket.get(p.order_number);
    if (match) toLink.push({ p, r: match });
    else if (have.has(key(p))) skipped++;
    else toAdd.push(p);
  }
  const total = toAdd.reduce((s, p) => s + (p.dept_status === 'cancelled' ? 0 : Number(p.amount) || 0), 0);
  const budgetNames = Object.keys(data.budgets);
  const current = await api.getFinanceSeason(season);
  const notesThere = !!data.notes && String(current.notes || '').includes(data.notes);

  const dialog = document.createElement('dialog');
  dialog.className = 'card sheet-dialog';
  dialog.innerHTML = `<form method="dialog" novalidate>
    <h2>Import ${esc(file.name)}</h2>
    <p class="muted small">Into the ${esc(season)} season. Nothing is saved until you click Import.</p>
    <label class="rule-toggle"><input type="checkbox" name="purchases" ${toAdd.length ? 'checked' : 'disabled'}>
      <span><strong>${toAdd.length ? `${toAdd.length} new purchase${toAdd.length === 1 ? '' : 's'}` : 'No new purchases'}</strong>${toAdd.length ? ` (${fmtMoney(total)}, not counting cancelled)` : ''}
        <span class="hint">${toAdd.length ? `${STEPS.map((x) => [x.label, toAdd.filter((p) => p.dept_status === x.key).length]).filter(([, n]) => n).map(([l, n]) => `${n} ${l.toLowerCase()}`).join(', ')}. Status comes from each row's color.` : ''}${toLink.length ? ` ${toLink.length} match a request already on the site by order # and add their M/E and notes to it instead.` : ''}${skipped ? ` ${skipped} were imported before and are skipped.` : ''}</span></span></label>
    ${budgetNames.length ? `<label class="rule-toggle"><input type="checkbox" name="budgets" ${canBudget ? 'checked' : 'disabled'}>
      <span><strong>Budgets for ${budgetNames.length} categories</strong> (${fmtMoney(Object.values(data.budgets).reduce((s, v) => s + Number(v), 0))})
        <span class="hint">${esc(budgetNames.join(', '))}. Replaces these categories' budgets.${canBudget ? '' : ' Only the Treasurer can set budgets.'}</span></span></label>` : ''}
    ${data.notes ? `<label class="rule-toggle"><input type="checkbox" name="notes" ${notesThere ? '' : 'checked'}><span><strong>Notes</strong> (${data.notes.split('\n').length} lines), ${notesThere ? 'already in the season\'s notes' : 'added to the season\'s notes'}</span></label>` : ''}
    <div id="import-errors"></div>
    <div class="form-actions"><button type="button" class="btn btn-ghost" id="import-cancel">Cancel</button><button type="submit" class="btn btn-primary">Import</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const close = () => (dialog.close(), dialog.remove());
  dialog.querySelector('#import-cancel').addEventListener('click', close);
  dialog.addEventListener('cancel', close);
  dialog.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pick = (n) => dialog.querySelector(`[name="${n}"]`)?.checked;
    const btn = dialog.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      if (pick('purchases')) {
        for (const [i, p] of toAdd.entries()) {
          btn.textContent = `Importing ${i + 1} of ${toAdd.length}…`;
          await api.savePurchase(null, { ...p, season });
        }
        for (const { p, r } of toLink) {
          await api.savePurchase(null, { request_id: r.id, dept: p.dept, notes: p.notes, ...(['sent', 'dept_approved', 'cancelled'].includes(p.dept_status) && r.status === 'Approved' ? { dept_status: p.dept_status } : {}) });
        }
      }
      if (pick('budgets')) {
        // No budgets yet: follow the sheet's likely column (Cost center, Subteam…), else Subsystem.
        const field = hasBudgets(config) ? budgets.field
          : budgetFields(config).find((f) => /cost\s*cent|subteam|subsystem/i.test(f.label))?.key || budgets.field;
        await reloadConfig();   // onto the budgets as they are now: the preview may have been open a while (095)
        const now = workflowSettings(config).budgets;
        await api.setBudgets({ ...now, field, amounts: { ...(now.amounts || {}), ...data.budgets } });
        await reloadConfig();
      }
      if (pick('notes')) await api.saveFinanceSeason(season, { notes: [current.notes, data.notes].filter(Boolean).join('\n\n') });
      close();
      setFlash(`Imported ${file.name}.`);
      view.tab = 'purchases';
      rerender();
    } catch (err) {
      dialog.querySelector('#import-errors').innerHTML = errorBox(err);
      btn.disabled = false;
      btn.textContent = 'Import';
    }
  });
  dialog.showModal();
}
