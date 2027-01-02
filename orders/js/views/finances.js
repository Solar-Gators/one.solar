/**
 * Finances: three tabs, one question each, in the order money moves: in, planned, spent. Each place has its own address.
 *   Purchases  — what did we buy, and what does each one need next? (financePurchases.js): every approved request, plus
 *                anything bought outside the site. #/finances/purchases
 *   Budget     — what's left? The pie beside its numbers (financeBudget.js), #/finances/budget; a category's own page, with its
 *                budget and its purchases (financeCategory.js), #/finances/budget/Mechanical; and the table for changing the
 *                budgets (financeEditBudgets.js), #/finances/edit-budgets.
 *   Funding    — what's still to come, the picture of where the money comes from and goes (financeFlow.js), month by month, and the
 *                season's notes (financeMonths.js), #/finances/funding; a source's own page (financeSource.js), #/finances/funding/ECE;
 *                and a line for each source (financeSources.js), #/finances/sources, or with one of them open, #/finances/sources/ECE.
 * Under ⋯: what's used once a season, and the download of the old custom sheets, if there are any (financeOldSheets.js).
 *   Competitions — what people buy themselves there, and who is owed what (financeTrip.js, 172), #/finances/trips/<id>.
 *   Compare    — a season next to an earlier one (financeCompare.js), #/finances/compare.
 * An earlier season has its name in front, #/finances/2026-2027/budget/Aero. It opens as it ended, says so on every page, and
 * nothing in it can be changed; late money or a refund is the one thing that can be added (financeSeason.js, 138).
 * Someone who edits Finances starts on Purchases, someone who only looks starts on Budget.
 * Every total comes from js/ledger.js and js/financeMath.js. Viewing needs finances.view; changing, finances.edit.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, fmtMoney, fmtDate, errorBox, softReads, setFlash, takeFlash, statusLabel, introText, about, moreMenu, todayISO, plainText } from '../ui.js';
import { mountRecentlyDeleted } from '../recentlyDeleted.js';
import { setMainAction } from '../../../shared/frame.js';
import { ask } from '../../../shared/ask.js';
import { touched } from '../../../shared/half-filled.js';
import { fieldOptions } from '../formFields.js';
import { loadExcelJS } from '../excel.js';
import { setLedgerSettings, STEPS, STANDARD_STEPS, STEP_TONES, NO_CATEGORY, stepOf, isStandardStep, ledgerLines, budgetTable, findCategory, fundAmounts, dayOf } from '../ledger.js';
import { seasonYears, moneyDue, findSource } from '../financeMath.js';
import { categoryColors } from '../financeColors.js';
import { loadDivisionColors } from '../../../shared/look.js';
import { supabase } from '../supabase.js';
import { seasonFunding, endedSeason, seasonNumbers, settled, namesNow, keptThen } from '../seasonMath.js';
import { seasonButton, bindSeasonMenu, endedBand } from '../seasonMenu.js';
import { view, at as placeAt, trail, clearFilters, toAmount, saving, changes, typingIn, typedIn, rememberFocus, refocus, SAVED_BOXES, boxError, noBoxError, budgetFields } from './financeState.js';
import { drawPurchases } from './financePurchases.js';
import { drawBudget } from './financeBudget.js';
import { drawCategory } from './financeCategory.js';
import { drawEditBudgets } from './financeEditBudgets.js';
import { drawMonths } from './financeMonths.js';
import { drawSources, fundActions } from './financeSources.js';
import { drawSource } from './financeSource.js';
import { downloadOldSheets } from './financeOldSheets.js';
import { addPurchase } from './financeAdd.js';
import { sponsorIncome, budgetsOf, loadSeason, menuLines, closingCard, lateMoney, takeBack } from './financeSeason.js';
import { drawCompare } from './financeCompare.js';
import { drawTrips, openTripLine, isOpen, editTrip } from './financeTrip.js';
import { appUrl } from '../../../shared/onesolar.js';
import { appTitle } from '../../../shared/icons.js';
import { LIMITS, limit } from '../../../shared/limits.js';
import { save as saveLimit } from '../limitRows.js';
import { REMINDER } from '../queue.js';

const TABS = [['funding', 'Funding'], ['budget', 'Budget'], ['purchases', 'Purchases']];
/** The first part of an address → its tab, and whether it's the table for changing things. */
const PLACES = { purchases: ['purchases'], budget: ['budget'], 'edit-budgets': ['budget', true], funding: ['funding'], trips: ['trips'], sources: ['funding', true], compare: ['budget'],
  overview: ['funding'], cash: ['funding'], notes: ['funding'] };   // pages there used to be: where their content is now
const TAB_KEY = 'onesolar.finances.tab';   // a reload stays on the tab it was on (this browser tab only)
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
/** The address of what's in `view`. */
const hashOf = (v) => placeAt(`${v.tab === 'budget' ? (v.compare ? 'compare' : v.edit ? 'edit-budgets' : 'budget') : v.tab === 'funding' ? (v.edit ? 'sources' : 'funding') : v.tab === 'trips' ? `trips${v.trip ? `/${v.trip}` : ''}` : 'purchases'}${
  v.compare ? (v.with ? `/${v.with}` : '') : v.page ? `/${encodeURIComponent(v.page)}` : v.source ? `/${encodeURIComponent(v.source)}` : ''}`);
/** What it's called in "← Back to …". */
const nameOf = (v) => (v.tab === 'trips' ? v.tripName || 'Competitions' : v.compare ? 'Compare' : v.page ? (v.page === NO_CATEGORY ? 'No category' : v.page) : v.edit && v.tab === 'budget' ? 'Edit budgets' : v.edit ? 'Sources' : v.source ? v.sourceName || v.source : TABS.find(([k]) => k === v.tab)?.[1] || 'Budget');
let adding = false;   // the "Add a purchase" form is open

// another page: its button is not ours (every app loads this file, so only when Finances has set one)
let buttonIsOurs = false;
let stepsNow = null;
globalThis.addEventListener?.('hashchange', () => {
  if (location.hash.startsWith('#/finances')) return;
  if (buttonIsOurs) setMainAction();
  buttonIsOurs = false;
  if (stepsNow) setLedgerSettings(stepsNow);   // an earlier season may have had other steps
});
const summaries = new Map();   // the season menu's lines, until the page is drawn again

export async function renderFinances(el, ctx) {
  const { config, reloadConfig } = ctx;
  const mayEdit = auth.can('finances.edit');
  const [inSeason = '', asked = '', name = ''] = ctx.params?.parts || [];
  // the season is part of the address, so a reload, Back and a link stay in it; without one it's this season
  const season = inSeason && inSeason < config.season ? inSeason : config.season;
  const over = season !== config.season;
  const canEdit = mayEdit && !over;   // nothing in a season that ended is changed here
  view.now = config.season;
  if (view.season !== season) {
    if (view.season) Object.assign(view, { open: '', sort: '' }), clearFilters();
    trail.length = 0;
    view.season = season;
  }
  stepsNow = config.ledger || {};
  setLedgerSettings(stepsNow);
  summaries.clear();
  if (PLACES[asked]) {
    const [tab, edit = false] = PLACES[asked];
    if (trail.length && trail.at(-1).hash === location.hash) {   // back where we came from (the link, or the browser's Back)
      Object.assign(view, trail.pop().filters);
      view.open = '';
    }
    const compare = asked === 'compare';
    Object.assign(view, { tab, edit, compare, with: compare && /^\d{4}-\d{4}$/.test(name) && name < season ? name : '', page: tab === 'budget' && !edit && !compare ? name : '', trip: tab === 'trips' ? name : '', source: tab === 'funding' ? name : '' });
  } else {
    const [tab] = PLACES[view.tab] || PLACES[stored(TAB_KEY)] || [mayEdit ? 'purchases' : 'budget'];
    Object.assign(view, { tab: tab === 'trips' ? 'purchases' : tab, edit: false, compare: false, with: '', page: '', source: '', trip: '' });
  }
  store(TAB_KEY, view.tab);
  const canBudget = canEdit && (auth.can('request.order') || auth.can('workflow.edit'));
  const rerender = async () => {
    await ctx.rerender();
    refocus();
  };
  const at = location.hash;
  // a link to one purchase (the Queue has those added here)
  const one = view.tab === 'purchases' && ctx.params?.query?.get('open');
  if (one) Object.assign(view, { open: `p:${one}`, remembered: true }), clearFilters();
  const openOne = view.tab === 'trips' && canEdit && !!ctx.params?.query?.has('new');   // "Open a competition" in + Create
  const changesBefore = changes;
  const purchases = await api.listPurchases();

  if (purchases === null) {
    el.innerHTML = `${takeFlash()}<div class="page-header"><div><h1>${appTitle('finances', 'Finances')}</h1></div></div>
      <div class="alert alert-info">Finances needs database update <code>018_treasurer_ledger.sql</code>.</div>`;
    return;
  }

  // 097: the budgets in use are this season's; an earlier season shows the ones it ended with (or none, if none were kept)
  const thisSeason = !over;
  const load = softReads();
  const schema = Number(config.schemaVersion);
  const years = seasonYears(season);
  const lastSeason = years ? `${years[0] - 1}-${years[0]}` : '';
  const [requestsNow, funds, seasonInfo, seasons, purchaseFiles, requestFiles, sponsorsNow, filed, last, payments, lastRequests, org, oldSheets, past, renames, owedBefore, divisions, trips, tripRequests, toDo] = await Promise.all([
    api.listRequests(['Approved', 'Ordered', 'Received', 'Cancelled'], { season }),
    api.listFunds(season),
    api.getFinanceSeason(season),
    api.listSeasons(),
    load(api.attachmentCounts('purchase'), null, 'which purchases have files'),
    load(api.attachmentCounts('request'), null, 'which requests have files'),
    sponsorIncome(config, season),
    thisSeason || schema < 97 ? null : api.seasonBudgets(season),
    thisSeason && canBudget && Number(config.schemaVersion) >= 97 ? api.lastSeasonBudgets(season) : null,
    schema >= 104 ? api.listFundPayments() : [],
    lastSeason ? load(api.listRequests(['Approved', 'Ordered', 'Received'], { season: lastSeason }), [], "last season's purchases") : [],
    schema >= 137 ? load(api.orgTree(), null, 'the list of subsystems') : null,
    mayEdit ? load(api.hasOldSheets(), false, 'whether there are old custom sheets to download') : false,
    over && schema >= 138 ? api.finishedSeason(season) : null,
    schema >= 138 ? load(api.categoryRenames(), [], 'which categories were renamed') : [],
    schema >= 149 && !over ? load(api.owedBefore(season, { cards: schema >= 172 }), [], 'who is still owed from earlier seasons') : [],
    schema >= 165 ? loadDivisionColors(supabase) : [],
    schema >= 172 ? load(api.listTrips(season), [], 'the competitions') : [],
    schema >= 172 && view.tab === 'trips' && view.trip ? api.tripPurchases(view.trip).catch((err) => { if (/uuid/.test(err.message)) return []; throw err; }) : [],
    // the Queue's number, for who can work there
    view.tab === 'purchases' && canEdit && (auth.can('request.order') || auth.can('request.review')) ? load(api.toBuy(true), { buy: 0 }, 'how many are to do in the Queue') : null,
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
  if (view.season !== season) return;   // another season was opened while this one loaded
  rememberFocus();
  // 138: an earlier season is shown with everything named as it was when it ended
  const then = over ? endedSeason(past, { season, requests: requestsNow, purchases, funds, stages: config.sponsors?.stages, budgets: budgetsOf(config, season, filed) }) : null;
  const sponsors = past ? { received: 0, pledged: 0, cards: then.counted } : sponsorsNow;
  const requests = then?.requests || requestsNow;
  if (then?.ledger) setLedgerSettings(then.ledger);
  const budgets = then?.budgets || budgetsOf(config, season);
  const hasAmount = new Set(Object.keys(budgets.amounts || {}).map((k) => k.trim().toLowerCase()));
  const copyFrom = last && { season: last.season, count: Object.keys(last.budgets.amounts || {}).map(namesNow(renames, last.season, season)).filter((k) => !hasAmount.has(k.trim().toLowerCase())).length };
  // "+ Add a purchase" used to save a blank row right away; one left untouched for an hour was
  // abandoned, so tidy it away instead of showing an empty line forever.
  // Not when the file counts didn't load: a row could hold nothing but its file.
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
  const lines = ledgerLines({ requests, purchases: then?.purchases || purchases, field: budgets.field, season, asEnded: over });
  const table = budgetTable(lines, budgets.amounts, budgets.order, schema >= 58 ? budgets.parents : {});
  if (over) Object.assign(table, { rows: table.rows.map(settled), total: settled(table.total) });
  // the same colors in the cash flow, the pie and the list, and in every season: this season's budgets decide them
  table.rows = categoryColors({ budgets: budgetsOf(config, config.season), org, divisions, nowCalled: namesNow(renames, season, config.season) })(table.rows);
  const lastLines = lastSeason ? ledgerLines({ requests: lastRequests, purchases, field: budgets.field, season: lastSeason, asEnded: true }) : [];
  const nowCalled = namesNow(renames, lastSeason, season);   // renamed since: the same category
  if (renames.length) for (const l of lastLines) l.category = l.category && nowCalled(l.category);

  const funding = seasonFunding(funds, sponsors);
  funding.onHand = funding.received - table.total.spent;
  const seasonList = [...new Set([config.season, season, ...seasons, ...purchases.map((p) => p.season)])].filter((x) => x && x <= config.season).sort().reverse();
  const field = budgetFields(config).find((f) => f.key === budgets.field);
  const categories = [...new Set([
    ...Object.keys(budgets.amounts || {}),
    ...(field ? fieldOptions(field, config) : []),
    ...lines.map((l) => l.category).filter(Boolean),
  ])];
  const fileCount = (l) => (l.kind === 'request' ? requestFiles?.[l.request.id] : purchaseFiles?.[l.purchaseId]) || 0;

  const today = todayISO();
  const due = moneyDue(funds, sponsors.pledged, over ? '' : today);
  const thisBudget = canBudget && thisSeason;
  // a category nobody has: Budget, and say so (renamed since the link was sent, or another season's)
  let unknown = '';
  if (view.page) {
    const known = findCategory(table.rows, view.page)?.category || [...categories, ...lines.map((l) => l.category)].find((c) => String(c).trim().toLowerCase() === view.page.trim().toLowerCase());
    if (!known) unknown = view.page;
    view.page = known || '';
  }
  // the same for a source: its own page, or the line that opens in the table
  const source = view.source ? findSource(funds, view.source) : null;
  if (view.source && !source) {
    if (!view.edit) unknown = view.source;
    view.source = '';
  }
  view.sourceName = source?.name || '';
  // one competition opens itself; the list is for several
  const trip = view.tab === 'trips' ? trips.find((t) => t.id === view.trip) || null : null;
  if (view.trip && !trip) (unknown = view.trip, view.trip = '');
  view.tripName = trip?.name || '';
  if (view.tab === 'budget' && view.edit && !thisBudget) view.edit = false;   // only for people who set budgets, and this season's
  if (location.hash === at && at !== hashOf(view)) history.replaceState(history.state, '', hashOf(view) + (at.match(/\?spot=[\w-]+$/)?.[0] || ''));   // (spot: a setting to go to, shared/spot.js)

  // a number on a tab is always something to look at there
  const count = (list, says) => (list.length ? [list.length, says] : null);
  const marks = {   // (what there is to do about purchases is the Queue's number)
    budget: !over && count(table.rows.filter((r) => r.left !== null && r.left < 0), 'over'),
    funding: count(due.filter((d) => d.late), 'late'),
  };
  const tabLink = ([k, label]) => `<a href="${placeAt(k)}" data-tab="${k}" ${k === (view.tab === 'trips' ? 'purchases' : view.tab) ? 'aria-current="page"' : ''}>${esc(label)}${
    marks[k] ? ` <span class="fin-tab-n">${marks[k][0]}<span> ${marks[k][1]}</span></span>` : ''}</a>`;
  const back = trail.at(-1) || (view.page && { name: 'Budget', hash: placeAt('budget') }) || (view.source && !view.edit && { name: 'Funding', hash: placeAt('funding') }) || (view.tab === 'trips' && { name: 'Purchases', hash: placeAt('purchases') });
  el.innerHTML = `
    ${takeFlash()}
    ${load.note('Files attached to a purchase may not show.')}
    <div class="page-header">
      <div>
        <div class="season-title"><h1>${appTitle('finances', 'Finances')}</h1>${seasonButton({ season, now: config.season })}</div>
        ${mayEdit && !introText('finances') ? '' : `<p class="subtitle">${[mayEdit ? '' : 'View only', introText('finances')].filter(Boolean).join(' · ')}</p>`}
      </div>
      <div class="card-actions">
        ${moreMenu(['<button type="button" id="fin-download">Download the season (.xlsx)</button>',
          canEdit && schema >= 25 ? '<button type="button" id="edit-steps" data-spot-press title="Rename, recolor, hide or add steps">Edit purchase steps…</button>' : '',
          schema >= 172 && (canEdit || trips.length) ? `<a href="${placeAt(trips.length === 1 ? `trips/${trips[0].id}` : 'trips')}" data-go-trip="${esc(trips.length === 1 ? trips[0].id : '')}">Competitions…</a>` : '',
          oldSheets ? '<button type="button" id="fin-old-sheets">Download old custom sheets (.xlsx)</button>' : ''])}
      </div>
    </div>

    ${over ? endedBand({ season, now: config.season, href: `#/finances/${view.tab}` }) : ''}
    ${over && !view.page && !view.source && !view.edit && !view.compare ? '<div id="fin-ended"></div>' : ''}
    ${view.tab === 'trips' ? '' : openTripLine(trips)}
    <nav class="fin-tabs" aria-label="Finances">${TABS.map(tabLink).join('')}</nav>
    <div id="fin-errors">${boxError}</div>
    ${unknown ? `<div class="alert alert-info" role="status">${view.tab === 'trips' ? 'That competition isn\'t here. It may have been deleted.' : `There's no ${view.tab === 'funding' ? 'funding source' : 'budget category'} called "${esc(unknown)}" in ${esc(season)}. It may have been renamed. Here is ${view.tab === 'funding' ? 'all of Funding' : 'the whole budget'}.`}</div>` : ''}
    ${back ? `<p class="fin-back"><a href="${esc(back.hash)}" data-back>← Back to ${esc(back.name)}</a></p>` : ''}
    <div id="fin-tab"></div>
    ${canEdit ? '<div id="fin-deleted"></div>' : ''}`;

  const errors = el.querySelector('#fin-errors');
  if (canEdit) mountRecentlyDeleted(el.querySelector('#fin-deleted'), ['purchase', 'fund', 'finance_sheet', 'finance_row'], { now: config.season, onRestored: () => rerender() });
  const showError = (err) => (errors.innerHTML = errorBox(err));
  const box = el.querySelector('#fin-tab');
  box.addEventListener('change', (e) => {
    if (!e.target.matches(SAVED_BOXES)) return;
    noBoxError();
    errors.replaceChildren();
  }, true);

  /** Another place in Finances, at its own address (so the browser's Back works). from: keep the way back to this one. */
  const go = async (to, { from = false } = {}) => {
    const here = { name: nameOf(view), hash: hashOf(view), filters: { q: view.q, status: view.status, category: view.category, when: view.when } };
    const next = { tab: view.tab, edit: false, compare: false, with: '', page: '', source: '', trip: '', ...to };
    if (hashOf(next) !== here.hash) {
      if (from) trail.push(here);
      else trail.length = 0;
      history.pushState(null, '', hashOf(next));
    }
    noBoxError();
    // the router reads the address of the page; `view` follows it
    await rerender();
    scrollTo(0, 0);
  };
  const openTab = (tab) => go({ tab });
  /** A category's own page. */
  const openCategory = (category) => go({ tab: 'budget', page: category || NO_CATEGORY }, { from: true });
  /** The purchases behind a number: only these filters, everything else off. */
  const openPurchases = (filters) => {
    const done = go({ tab: 'purchases' }, { from: true });   // (the way back is noted first, with the filters as they are)
    clearFilters();
    Object.assign(view, { open: '', remembered: true }, filters);
    return done;
  };
  el.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;   // (a new window: its address opens the same place)
    const a = e.target.closest('a[data-tab], a[data-go-category], a[data-go-source], a[data-go-trip], a[data-back], a[data-season], a[data-this-season]');
    if (!a) return;
    if (a.dataset.season || a.hasAttribute('data-this-season')) {   // the address opens it; meanwhile never one season's money under another's name
      if (a.dataset.season === season) return void e.preventDefault();
      noBoxError();
      el.querySelectorAll('.fin-tab-n, .fin-back, #fin-ended').forEach((x) => x.remove());
      box.innerHTML = '<p class="muted" role="status">Loading…</p>';
      return;
    }
    e.preventDefault();
    if (a.dataset.goCategory !== undefined) return void openCategory(a.dataset.goCategory);
    if (a.dataset.goSource !== undefined) return void go({ tab: 'funding', source: a.dataset.goSource }, { from: true });
    if (a.dataset.goTrip !== undefined) return void go({ tab: 'trips', trip: a.dataset.goTrip });
    if (a.dataset.tab) return void openTab(a.dataset.tab);
    history.pushState(null, '', a.getAttribute('href'));   // data-back: the page it came from takes itself off the trail
    noBoxError();
    rerender().then(() => scrollTo(0, 0));
  });
  const ended = dayOf(past?.ended);
  bindSeasonMenu(el, { seasons: seasonList, season, now: config.season,
    href: (s) => placeAt(view.tab, s),
    about: async (s) => {
      if (s === season) summaries.set(s, { season, table, funding, ended });
      if (!summaries.has(s)) summaries.set(s, await loadSeason(config, s));
      const before = seasonList[1];   // this season began when the one before it ended
      const since = s === config.season && before && schema >= 138 ? dayOf((await api.finishedSeason(before))?.ended) : '';
      return menuLines(summaries.get(s), config.season, since);
    } });
  el.querySelector('#fin-download').addEventListener('click', () => download({ season, over, ended, late: past?.late || [], lines, table, funds, funding, sponsors, seasonInfo, payments }).catch(showError));
  el.querySelector('#fin-old-sheets')?.addEventListener('click', () => downloadOldSheets(config).catch(showError));
  el.querySelector('#edit-steps')?.addEventListener('click', () => editSteps(shared));
  // the top bar's orange button, for people who change Finances; everyone else keeps the plain "+ Create"
  buttonIsOurs = true;
  const onTrip = view.tab === 'trips' && !over;
  setMainAction(onTrip && trip && isOpen(trip) ? { label: 'I bought something', href: 'orders/#/bought', where: 'Orders' }
    : over && mayEdit && schema >= 138 ? { label: 'Late money or refund', where: 'Finances', act: () => lateMoney(shared).catch(showError) }
    : onTrip && canEdit ? { label: 'New competition', where: 'Finances', act: () => editTrip(null, shared).catch(showError), without: ['finances/#/finances/trips?new=1'] }
    : canEdit && view.tab === 'funding' && schema >= 104 ? { label: 'Money in', where: 'Finances', act: () => fundActions(shared).moneyIn(source, { pick: true }).catch(showError) } : canEdit ? { label: 'Add a purchase', where: 'Finances', act: async () => {
    if (adding) return;
    adding = true;
    try {
      const category = view.page || (view.tab === 'purchases' ? view.category : '');
      const done = await addPurchase({ season, categories, org, toAmount, category: category === NO_CATEGORY ? '' : category });
      if (!done) return;
      setFlash(done.says, done.lost ? 'error' : undefined);
      if (view.page) return void await rerender();   // it stays on the category it was added to
      clearFilters();
      await openTab('purchases');
    } catch (err) {
      showError(err);
    } finally {
      adding = false;
    }
  } } : null);

  // 137: names for a purchase's subsystem; if they don't load, that box is left out
  const orgName = (id) => org?.subsystems.find((x) => x.id === id)?.name || org?.divisions.find((x) => x.id === id)?.name || '';
  for (const l of lines) if (l.kind === 'own') l.orgName = then?.orgNames.get(l.purchaseId) || orgName(l.org);
  const late = past?.late || [];
  // what came after the day it ended is shown apart from the season itself
  const isAfter = (l) => (!!ended && l.date > ended) || late.some((x) => x.kind !== 'in' && x.row === l.purchaseId);
  const closing = past?.kept ? seasonNumbers({ season, ...keptThen(past.kept, purchases || []) }) : null;
  const shared = { ...ctx, org, mayEdit, mayPay: mayEdit && schema >= 149, owedBefore, toDo, now: config.season, seasons: seasonList, ended, isAfter, late, later: then?.later || [], closing, rerender, view, years, go, openTab, openPurchases, openCategory, schema, today, payments, lastSeason, lastLines,
    source, due, trips, trip, tripRequests, approvals: appUrl('orders/#/approvals'), canEdit, canBudget: thisBudget, thisSeason, over, filed, copyFrom, season, lines, table, nowCalled: (then) => namesNow(renames, then, season), funds, funding, sponsors, seasonInfo, categories, budgets, fileCount, showError };
  const endedBox = el.querySelector('#fin-ended');
  if (endedBox) endedBox.innerHTML = closingCard(shared);
  endedBox?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-take-back]');
    if (b) takeBack(Number(b.dataset.takeBack), shared);
  });
  if (view.tab === 'trips') (drawTrips(box, shared), openOne && editTrip(null, shared).catch(showError));
  else if (view.tab === 'purchases') drawPurchases(box, shared);
  else if (view.compare) drawCompare(box, shared);
  else if (view.tab === 'budget') (view.page ? drawCategory : view.edit ? drawEditBudgets : drawBudget)(box, shared);
  else (view.edit ? drawSources : source ? drawSource : drawMonths)(box, shared);
}

// ---- Download: one workbook with the ledger (in the old legend colors), budget and funding ----

const FILLS = { gray: 'FFEEF1F4', pink: 'FFFFAAA4', lightgreen: 'FFC6E0B4', green: 'FF00B050', teal: 'FFB3E2E8', red: 'FFFF8A80', blue: 'FFC9DAFC', amber: 'FFF7DF9F', orange: 'FFFBCFB3', purple: 'FFD6CAFB' };

async function download({ season, over, ended, late, lines, table, funds, funding, sponsors, seasonInfo, payments }) {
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
  const sheet = (name) => wb.addWorksheet(over ? `${name} ${season}` : name, { headerFooter: { oddHeader: `&LFinances ${season}${over ? ', a season that has ended' : ''}&R&A` } });
  if (over) {   // first, so nobody takes it for this season's
    const about = sheet('Ended');
    about.getColumn(1).width = 100;
    about.addRow([`${season} has ended${ended ? ` (${fmtDate(ended)})` : ''}. These are its numbers, not this season's.`]).font = { bold: true, size: 14 };
    for (const x of late) about.addRow([`After it ended, ${fmtDate(x.on)}: ${x.kind === 'in' ? 'money in from' : x.kind === 'refund' ? 'refund for' : 'late bill for'} ${x.what}, ${fmtMoney(Number(x.amount))}`]);
  }

  const ws = sheet('Purchases');
  ws.columns = [
    { header: 'Status', key: 'status', width: 16 }, { header: 'Item Description', key: 'description', width: 48 },
    { header: 'Cost', key: 'amount', width: 12 }, ...(lines.some((l) => l.dept) ? [{ header: 'M/E', key: 'dept', width: 6 }] : []), { header: 'Category', key: 'category', width: 18 },
    { header: 'Order #', key: 'order', width: 12 }, { header: 'Request', key: 'number', width: 10 }, { header: 'Date', key: 'date', width: 12 },
    { header: 'Notes', key: 'notes', width: 48 }, { header: 'Vendor', key: 'vendor', width: 22 }, { header: 'Requested by', key: 'requester', width: 22 }, { header: 'Subsystem', key: 'subsystem', width: 20 },
  ];
  const byDate = [...lines].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const cancelled = byDate.filter((l) => l.status === 'cancelled');
  const wsC = cancelled.length ? sheet('Cancelled') : null;   // kept apart, so adding up Purchases is right
  if (wsC) wsC.columns = ws.columns.map(({ header, key, width }) => ({ header, key, width }));
  for (const l of byDate) {
    const row = (l.status === 'cancelled' ? wsC : ws).addRow({
      vendor: l.vendor || (l.request?.vendors || []).join(', '), subsystem: l.request ? l.request.subsystem || '' : l.orgName || '', requester: l.request?.requester || '',
      status: l.pay ? { owed: 'To be paid back', back: 'Paid back', none: 'Refunded', card: 'Team card' }[l.pay] : stepOf(l.status).label, description: l.description, amount: l.amount, dept: l.dept, category: l.category,
      order: l.orderNumber, number: l.number || '', date: l.date ? new Date(`${l.date}T00:00:00Z`) : null, notes: l.notes,
    });
    row.getCell('status').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILLS[stepOf(l.status).tone] } };
  }
  for (const w of [ws, wsC].filter(Boolean)) {
    w.getColumn('amount').numFmt = money;
    w.getColumn('date').numFmt = 'mm/dd/yyyy';
    w.autoFilter = { from: 'A1', to: `${w.getColumn('subsystem').letter}${w.rowCount}` };
    head(w);
  }
  const last = ws.rowCount;
  if (last > 1) ws.addRow({ status: 'Total', amount: { formula: `SUM(C2:C${last})`, result: byDate.filter((l) => l.status !== 'cancelled').reduce((t, l) => t + (l.amount || 0), 0) } }).font = { bold: true };

  const wsB = sheet('Budget');
  wsB.columns = [{ header: 'Category', key: 'c', width: 22 }, { header: 'Budget', key: 'b', width: 14 }, { header: 'Spent', key: 's', width: 14 },
    { header: 'In the pipeline', key: 'p', width: 16 }, { header: 'Left', key: 'l', width: 14 }];
  for (const r of table.rows) wsB.addRow({ c: r.category, b: r.budget, s: r.spent, p: r.pipeline, l: r.left });
  const t = wsB.addRow({ c: 'Total', ...{ b: table.total.budget, s: table.total.spent, p: table.total.pipeline, l: table.total.left } });
  t.font = { bold: true };
  ['b', 's', 'p', 'l'].forEach((k) => (wsB.getColumn(k).numFmt = money));
  head(wsB);

  const wsF = sheet('Funding');
  wsF.columns = [{ header: 'Source', key: 'n', width: 28 }, { header: 'Type', key: 'k', width: 20 }, { header: 'Expected', key: 'e', width: 14 },
    { header: 'Received', key: 'r', width: 14 }, { header: 'Expected by', key: 'eo', width: 13 }, { header: 'Received on', key: 'ro', width: 13 }, { header: 'Notes', key: 'x', width: 40 }];
  for (const f of funds) {
    // with the sponsor cards that count toward it, as on the page, so the sources add up to the total
    const sum = fundAmounts(f, null);
    wsF.addRow({ n: f.name, k: f.kind, e: sum.expected, r: sum.received,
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
    const wsP = sheet('Payments in');
    wsP.columns = [{ header: 'Date', key: 'd', width: 13 }, { header: 'Source', key: 'n', width: 28 }, { header: 'Amount', key: 'a', width: 14 }, { header: 'Note', key: 'x', width: 40 }];
    for (const p of paid) wsP.addRow({ d: p.received_on, n: funds.find((f) => f.id === p.fund_id).name, a: Number(p.amount), x: p.note });
    wsP.getColumn('a').numFmt = money;
    head(wsP);
  }
  if (seasonInfo.notes) {
    const wsN = sheet('Notes');
    wsN.getColumn(1).width = 100;
    for (const line of plainText(seasonInfo.notes).split('\n')) wsN.addRow([line]);
  }

  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Solar_Gators_${season}_Financials.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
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
  // 197: when it has been at the department too long, and the words of the Queue's "Copy a reminder"
  const canRemind = Number(config.schemaVersion) >= 197;
  let late = String(limit('dept_late')), reminder = config.ledger?.reminder || REMINDER;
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
      ${canRemind ? `<div class="field"><label for="steps-late">${LIMITS.dept_late.name}</label><div class="with-unit"><span>After</span><input id="steps-late" type="number" min="${LIMITS.dept_late.min}" max="${LIMITS.dept_late.max}" step="1" required value="${esc(late)}"><span>days</span></div></div>
      <div class="field"><label for="steps-reminder">Reminder to the department</label><textarea id="steps-reminder" rows="7" maxlength="2000" aria-describedby="steps-reminder-hint">${esc(reminder)}</textarea>
        <span class="hint" id="steps-reminder-hint">{list} becomes the late orders, {days} the days above.</span></div>` : ''}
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
    if (t.id === 'steps-late') late = t.value;
    if (t.id === 'steps-reminder') reminder = t.value;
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
    if (b.dataset.up || b.dataset.down || b.dataset.remove || b.id === 'step-add') touched(dialog);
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
    const words = reminder.trim(), { min, max } = LIMITS.dept_late;
    if (canRemind && !(Number.isInteger(Number(late)) && late.trim() && Number(late) >= min && Number(late) <= max)) return (errs.innerHTML = errorBox(new Error(`Use a whole number of days, from ${min} to ${max}.`)));
    if (canRemind && words && !words.includes('{list}')) return (errs.innerHTML = errorBox(new Error('Put {list} in the reminder, where the late orders go.')));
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
      if (canRemind && Number(late) !== limit('dept_late')) await saveLimit({ config, reloadConfig }, 'dept_late', Number(late));
      await api.updateSettings('ledger', {
        ...(config.ledger || {}),
        ...(canRemind ? { reminder: words === REMINDER ? undefined : words || undefined } : {}),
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


