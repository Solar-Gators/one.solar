/**
 * Sponsors (migration 015): sponsorships and donations as cards on a kanban board.
 *   #/sponsors?stage=contacted — the list of one stage's sponsors (the names of the board's columns link here).
 *   #/sponsors        — the board (one column per stage) or a searchable list of
 *                       every sponsor in every season, so future teams can find
 *                       similar sponsors and see what worked.
 *   #/sponsors/:id    — one card: sponsorCard.js.
 * Moving a card to a "money received" stage adds a row to the chosen Finances
 * sheet (once). Watchers get an email / Teams message when a card moves or gets
 * a note. Viewing needs sponsors.view; changing, sponsors.edit.
 * Each card can say which car it was for (026), and old sponsor spreadsheets can be
 * imported ("Import from spreadsheet…"), so earlier cars' sponsors stay findable.
 * 027: the same sponsor across cars ("By sponsor", "Over the years"),
 * "Ask again" (past sponsors onto this season's board), the outreach tracker's
 * priority / category / date contacted, claiming a card ("I'll reach out"), and
 * renaming or merging tags.
 * Above the board: "Follow up now" (who should hear from us today, the longest late first) and the season's money as one bar.
 * 111: what we promised each sponsor. The Promises tab lists every open one; a card on the board says when one is late.
 */
import { showsLine } from '../setRows.js';
import { askSponsorMoney } from './sponsorMoney.js';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, fmtMoney, fmtDate, errorBox, setFlash, takeFlash, askText, introText, about, moreMenu, todayISO, sortRows, sortSelect, bindSorting } from '../ui.js';
import { dateChip, daysTo, face, kindTile, noOwner, statusShape, stepFills, track, vendorTile, companyName } from '../../../shared/look.js';
import { pointAt } from '../../../shared/point-card.js';
import { suggestNames } from '../suggestNames.js';
import { appTitle, icon } from '../../../shared/icons.js';
import { whole } from './financeParts.js';
import { toast } from '../../../shared/toast.js';
import { ask } from '../../../shared/ask.js';
import { readItemFile } from '../itemImport.js';
import { readSponsorRows, toSponsorCard, guessCar } from '../sponsorImport.js';
import { groupSponsors, sponsorKey, tagLookalikes } from '../sponsorGroups.js';
import { mountRecentlyDeleted } from '../recentlyDeleted.js';
import { loadExcelJS } from '../excel.js';
import { bindKanbanDnd } from '../kanbanDnd.js';
import { listBar, bindListBar, setListCount } from '../listBar.js';
import { viewField } from '../viewBar.js';
import { isInKind, stageMeans, withMeans } from '../sponsorMeans.js';
import { from } from '../wayBack.js';
import { loadError } from '../tryAgain.js';

const MEANS = [
  ['asking', 'Asking them'],
  ['talks', 'In talks'],
  ['promised', 'Promised to us'],
  ['received', 'Money received (adds it to Finances)'],
  ['done', 'Done'],
  ['lost', 'Not happening'],
];
const DEFAULT_STAGES = [
  { key: 'prospect', label: 'Prospect', kind: 'open' },
  { key: 'contacted', label: 'Contacted', kind: 'open' },
  { key: 'talks', label: 'In talks', kind: 'open' },
  { key: 'committed', label: 'Committed', kind: 'open' },
  { key: 'received', label: 'Received', kind: 'received' },
  { key: 'thanked', label: 'Thanked', kind: 'done' },
  { key: 'declined', label: 'Not this year', kind: 'lost' },
];

/** The board's settings with defaults filled in. */
export function sponsorSettings(config) {
  const s = config.sponsors || {};
  return {
    stages: Array.isArray(s.stages) && s.stages.length ? s.stages : DEFAULT_STAGES,
    kinds: Array.isArray(s.kinds) ? s.kinds : [],
    income: s.income || {},
  };
}

// Kept while moving around the app.
const view = { mode: 'board', season: '', car: '', q: '', who: '', sort: '', stage: '', now: '', nowAll: false, by: { key: 'far', dir: 'desc' } };
let before = null;   // the view as it was, when a link opened one stage

export const today = todayISO;
export const canEdit = () => auth.can('sponsors.edit');
const hasCars = (config) => Number(config.schemaVersion) >= 26;
/** Cars named on any card, most recently added first. */
export const carsOf = (cards) => [...new Set([...cards].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map((c) => c.car).filter(Boolean))];
const hasOutreach = (config) => Number(config.schemaVersion) >= 27;
export const hasPromises = (config) => Number(config.schemaVersion) >= 111;
const isLate = (p) => !p.done_at && Boolean(p.due_on) && p.due_on < today();
/** People who edit Sponsors tick any promise; the person named ticks their own. The database decides (save_sponsor_promise). */
export const canTick = (p) => canEdit() || p.owner_id === auth.user.id;
/** Tick a promise off (or back on), draw the page again and offer Undo. */
export async function setPromiseDone(p, done, redraw) {
  await api.saveSponsorPromise(p.id, null, { done });
  await redraw();
  toast(done ? 'Promise kept.' : 'Not done yet.', 'ok', { undo: () => api.saveSponsorPromise(p.id, null, { done: !done }).then(redraw, (err) => toast(err.message, 'bad')) });
}
const hasSum = (c) => c.amount !== null && c.amount !== undefined;
/** "Follow up now" shows this many; "Show all" the rest. */
const NOW = 5;
/** The sponsors shown, as an Excel sheet (like Orders' and Finances' downloads). */
async function downloadSponsors(list, { stageLabel, nameOf, cars, season }) {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sponsors');
  const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`) : null);
  ws.columns = [
    { header: 'Sponsor', key: 'name', width: 28 }, { header: 'Season', key: 'season', width: 11 },
    ...(cars ? [{ header: 'Car', key: 'car', width: 12 }] : []),
    { header: 'Stage', key: 'stage', width: 16 }, { header: 'Amount', key: 'amount', width: 12 }, { header: 'Kind', key: 'kind', width: 14 },
    { header: 'Category', key: 'category', width: 16 }, { header: 'Lead', key: 'owner', width: 18 }, { header: 'Contact', key: 'contact', width: 20 },
    { header: 'Contact email', key: 'email', width: 26 }, { header: 'Website', key: 'website', width: 26 }, { header: 'Last contacted', key: 'contacted', width: 14 },
    { header: 'Follow up', key: 'follow', width: 12 }, { header: 'Tags', key: 'tags', width: 20 }, { header: 'Description', key: 'description', width: 48 },
  ];
  for (const c of list) {
    ws.addRow({
      name: c.name, season: c.season || '', car: c.car || '', stage: stageLabel(c.stage),
      amount: c.amount === null || c.amount === undefined ? null : Number(c.amount), kind: c.kind || '', category: c.category || '',
      owner: nameOf(c.owner_id), contact: c.contact_name || '', email: c.contact_email || '', website: c.website || '',
      contacted: day(c.contacted_on), follow: day(c.follow_up), tags: (c.tags || []).join(', '), description: c.description || '',
    });
  }
  ws.getColumn('amount').numFmt = '"$"#,##0.00';
  ws.getColumn('contacted').numFmt = 'mm/dd/yyyy';
  ws.getColumn('follow').numFmt = 'mm/dd/yyyy';
  ws.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2545' } };
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Solar_Gators_Sponsors_${season && season !== 'all' ? season : 'all_seasons'}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** What a card brought in: its amount once it's in a received / done stage. */
const gaveOf = (stages, c) => (['received', 'done'].includes(stages.find((s) => s.key === c.stage)?.kind) ? Number(c.amount) || 0 : 0);
/** "Flare · 2023-2024" */
export const whenOf = (c) => [c.car, c.season].filter(Boolean).join(' · ') || 'Earlier';
/** The stage a card goes to once someone has emailed them. */
export const contactedStage = (stages) => (stages.find((s) => s.key === 'contacted') || stages[1] || stages[0]).key;
export const isOpen = (stages, card) => ['open', undefined].includes(stages.find((s) => s.key === card.stage)?.kind);

/** People who can see the board (so they can watch or lead a card). */
export async function boardPeople() {
  const [people, grants] = await Promise.all([api.listProfiles(), api.listRolePermissions().catch(() => [])]);
  const roles = new Set(grants.filter((g) => ['sponsors.view', 'sponsors.edit'].includes(g.permission)).map((g) => g.role));
  return { all: people, viewers: people.filter((p) => (p.roles || []).some((r) => roles.has(r))) };
}

// ---- Board / list ----------------------------------------------------------------------

export async function renderSponsors(el, { config, rerender, reloadConfig, params }) {
  const link = params?.query;
  if (link?.get('stage')) {
    before ||= { ...view };
    Object.assign(view, { mode: 'list', stage: link.get('stage') });
    for (const k of ['season', 'car', 'who', 'q']) view[k] = link.get(k) || (k === 'season' ? view.season : '');
  } else if (before) {
    Object.assign(view, before);
    before = null;
  }
  let cards;
  try {
    cards = await api.listSponsorCards();
  } catch {
    el.innerHTML = `<div class="page-header"><div><h1>${appTitle('sponsors', 'Sponsors')}</h1></div></div>
      <div class="alert alert-info">The Sponsors board needs database update <code>015_sponsors.sql</code>.</div>`;
    return;
  }
  const { stages, kinds } = sponsorSettings(config);
  if (view.stage && !stages.some((s) => s.key === view.stage)) view.stage = '';
  let promisesFailed = null;
  const [{ all: people }, fileCounts, promises] = await Promise.all([boardPeople(), api.attachmentCounts('sponsor').catch((err) => (console.error(err), {})),
    hasPromises(config) ? api.listSponsorPromises().catch((err) => ((promisesFailed = err), [])) : []]);
  const nameOf = (id) => people.find((p) => p.id === id)?.full_name || '';
  const seasons = [...new Set([config.season, ...cards.map((c) => c.season)].filter(Boolean))].sort().reverse();
  if (!view.season || (view.season !== 'all' && !seasons.includes(view.season))) view.season = config.season || seasons[0] || 'all';
  if (view.mode === 'board' && view.season === 'all') view.season = config.season;
  const me = auth.user.id;
  const cars = hasCars(config) ? carsOf(cards) : [];
  if (view.car && !cars.includes(view.car)) view.car = '';
  const outreach = hasOutreach(config);
  if (!outreach && ['sponsors', 'again'].includes(view.mode)) view.mode = 'list';
  if (!hasPromises(config) && view.mode === 'promises') view.mode = 'board';
  const grouped = ['sponsors', 'again', 'promises'].includes(view.mode);   // every season at once
  const groups = outreach ? groupSponsors(cards) : new Map();
  const groupOf = (c) => groups.get(sponsorKey(c)) || [c];
  const canView = canEdit() || auth.can('sponsors.view');
  const stageLabel = (k) => stages.find((s) => s.key === k)?.label || k;
  const way = stages.filter((s) => s.kind !== 'lost');   // how full each stage's circle is
  const fullness = new Map(stepFills(way).map((f, i) => [way[i].key, f]));

  const textOf = (c) =>
    [c.name, c.kind, c.category, c.contact_name, c.contact_email, c.website, ...(c.tags || []), c.description, c.playbook, nameOf(c.owner_id), c.season, c.car]
      .join(' ')
      .toLowerCase();
  const words = () => view.q.toLowerCase().split(/\s+/).filter(Boolean);
  /** By sponsor / Ask again: a group matches when the search words are on any of its cards. */
  const groupMatches = (list) => {
    const text = list.map(textOf).join(' ');
    // (Ask again has no car filter: the car there is the one you're asking for.)
    return words().every((w) => text.includes(w)) && (!view.car || view.mode === 'again' || list.some((c) => c.car === view.car));
  };
  const matches = (c) => {
    const text = textOf(c);
    return (
      words().every((w) => text.includes(w)) &&
      (view.season === 'all' || c.season === view.season) &&
      (!view.car || c.car === view.car) &&
      (view.mode !== 'list' || !view.stage || c.stage === view.stage) &&
      (!view.who || (view.who === 'mine' ? c.owner_id === me : view.who === 'free' ? !c.owner_id && isOpen(stages, c) : c.watchers.includes(me)))
    );
  };

  // The list toolbar (listBar.js): everything sits under View, which names another season and the board's order.
  const filters = [
    ...(view.mode === 'list' ? [{ key: 'stage', label: 'Stage', all: 'Every stage', options: stages.map((s) => [s.key, s.label]) }] : []),
    ...(cars.length && !['again', 'promises'].includes(view.mode) ? [{ key: 'car', label: 'Car', all: 'Every car', options: cars.map((c) => [c, c]) }] : []),
    ...(grouped ? [] : [{ key: 'who', label: 'Whose', all: "Everyone's", options: [['mine', "I'm leading"], ['watching', "I'm watching"], ...(outreach ? [['free', "Nobody's on it yet"]] : [])] }]),
  ];
  const otherSeason = () => (view.season === 'all' ? 'every season' : view.season === config.season ? '' : view.season);
  const inOrder = () => (outreach && view.mode === 'board' && view.sort === 'priority' ? ['by priority'] : []);
  el.innerHTML = `
    ${takeFlash()}
    <div class="page-header">
      <div>
        <h1>${appTitle('sponsors', 'Sponsors')}</h1>
        ${introText('sponsors') ? `<p class="subtitle">${introText('sponsors')}</p>` : ''}
      </div>
      <div class="card-actions">
        ${canEdit() ? '<button type="button" class="btn" id="new-card" data-shortcut="create" data-main="New sponsor">+ New sponsor</button>' : ''}
        ${moreMenu([canEdit() && hasCars(config) ? '<button type="button" id="sp-import">Import from spreadsheet…</button>' : '',
          canEdit() && outreach ? '<button type="button" id="sp-tags" data-spot-press>Tags…</button>' : '',
          '<button type="button" id="sp-download" title="The sponsors shown (season, car and search filters apply)">Download .xlsx</button>',
          canEdit() ? '<button type="button" id="board-settings" data-spot-press title="Stages, sponsor types, where received money goes">Settings</button>' : ''])}
      </div>
    </div>
    <div id="settings-box"></div>
    <div class="page-tabs" role="tablist" aria-label="View">
        <button type="button" role="tab" data-mode="board" aria-selected="${view.mode === 'board'}">Board</button>
        <button type="button" role="tab" data-mode="list" aria-selected="${view.mode === 'list'}">All sponsors</button>
        ${outreach ? `<button type="button" role="tab" data-mode="sponsors" aria-selected="${view.mode === 'sponsors'}">By sponsor</button>
        <button type="button" role="tab" data-mode="again" aria-selected="${view.mode === 'again'}">Ask again</button>` : ''}
        ${hasPromises(config) ? `<button type="button" role="tab" data-mode="promises" aria-selected="${view.mode === 'promises'}">Promises</button>` : ''}
    </div>
    ${listBar({ q: view.q, placeholder: view.mode === 'promises' ? 'Search promises, sponsors, people…' : 'Search names, contacts, tags, notes…', searchAttr: 'id="sp-q" data-list-q', filters, values: view, also: inOrder(),
      season: grouped ? null : { name: otherSeason(), html: `<select id="sp-season" aria-label="Season">
        ${view.mode === 'list' ? `<option value="all" ${view.season === 'all' ? 'selected' : ''}>Every season</option>` : ''}
        ${seasons.map((s) => `<option value="${esc(s)}" ${s === view.season ? 'selected' : ''}>${esc(s)}</option>`).join('')}
      </select>` },
      look: outreach && view.mode === 'board' ? viewField('Order', `<select id="sp-sort" aria-label="Order">
        <option value="">As arranged</option>
        <option value="priority" ${view.sort === 'priority' ? 'selected' : ''}>By priority</option>
      </select>`) : '' })}
    <div id="sp-errors"></div>
    <div id="sp-body"></div>
    ${canEdit() ? '<div id="sp-deleted"></div>' : ''}`;

  const errors = el.querySelector('#sp-errors');
  mountRecentlyDeleted(el.querySelector('#sp-deleted'), ['sponsor_card'], { onRestored: (out) => { location.hash = `#/sponsors/${out.record_id}`; } });
  const body = el.querySelector('#sp-body');

  const returning = (c) => {
    const others = groupOf(c).filter((x) => x.id !== c.id);
    return others.length
      ? ` <span class="chip chip-return" title="Also on the board for ${esc(others.map(whenOf).join(', '))}">↺ Returning</span>`
      : '';
  };
  const cardHtml = (c) => {
    const late = promises.filter((p) => p.card_id === c.id && isLate(p)).length;
    return `<article class="kcard" data-card="${esc(c.id)}" ${canEdit() ? 'draggable="true"' : ''}>
      <div class="sp-card-top">${vendorTile(c.name, { name: '' })}<div><a class="kcard-name" href="#/sponsors/${esc(c.id)}">${c.priority ? `<span class="prio prio-${c.priority}" title="Priority ${c.priority} (1 = highest)">P${c.priority}</span> ` : ''}${esc(c.name)}</a>${returning(c)}</div></div>
      ${c.category ? `<div class="muted small">${esc(c.category)}</div>` : ''}
      <div class="kcard-meta">
        ${c.kind ? `<span class="sp-kind">${icon(isInKind(c.kind) ? 'gift' : 'cash', 14)} ${esc(c.kind.replace(/ \(.*/, ''))}</span>` : '<span></span>'}
        ${hasSum(c) ? `<strong title="${esc(fmtMoney(c.amount))}">${whole(c.amount)}</strong>` : ''}
      </div>
      ${(c.tags || []).length ? `<div class="kcard-tags">${c.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="kcard-foot">
        ${c.owner_id ? face(nameOf(c.owner_id)) : ''}
        ${dateChip(c.follow_up, { what: 'Follow up', done: !isOpen(stages, c) })}
        ${late ? `<span class="os-date is-late" title="Something we promised them is late">${icon('promise', 13)} ${late} promise${late === 1 ? '' : 's'} late</span>` : ''}
        ${outreach && canView && !c.owner_id && isOpen(stages, c) ? `<button type="button" class="btn btn-sm kcard-claim" data-claim="${esc(c.id)}" title="Become the lead, so nobody else emails them too">I'll reach out</button>` : ''}
        ${fileCounts[c.id] ? `<span class="muted small" title="${fileCounts[c.id]} file${fileCounts[c.id] === 1 ? '' : 's'} or link${fileCounts[c.id] === 1 ? '' : 's'}">📎 ${fileCounts[c.id]}</span>` : ''}
        ${canEdit() ? `<select class="kcard-move" data-move="${esc(c.id)}" aria-label="Move ${esc(c.name)} to">${stages
          .map((s) => `<option value="${esc(s.key)}" ${s.key === c.stage ? 'selected' : ''}>${esc(s.label)}</option>`)
          .join('')}</select>` : ''}
      </div>
    </article>`;
  };

  const kindOf = (c) => stages.find((x) => x.key === c.stage)?.kind;
  const stageShape = (key, size = 16) => (stages.find((x) => x.key === key)?.kind === 'lost' ? '<span class="os-shape is-stopped" aria-hidden="true"></span>' : statusShape(fullness.get(key) ?? 0, { size }));

  /** Who should hear from us today: every open sponsor whose follow-up date is here or past, the longest late first. Received and thanked ones aren't asked again. */
  const followNow = (shown) => {
    const all = shown.filter((c) => isOpen(stages, c) && c.follow_up && daysTo(c.follow_up, today()) <= 0).sort((a, b) => a.follow_up.localeCompare(b.follow_up) || a.position - b.position);
    if (!all.length) return '';
    const mine = view.now === 'mine' ? all.filter((c) => c.owner_id === me) : all;
    const list = view.nowAll ? mine : mine.slice(0, NOW);
    let orange = canEdit() ? 1 : 0;   // one on the page: New sponsor in the top bar; without it, the first here that can be pressed
    const act = (c) => {
      const cls = () => (orange++ ? 'btn btn-sm' : 'btn btn-sm btn-primary');
      if (canEdit() || c.owner_id === me) return `<a class="${cls()}" href="#/sponsors/${esc(c.id)}?log=1" aria-label="Log contact with ${esc(c.name)}">Log contact</a>`;
      return outreach && canView && !c.owner_id ? `<button type="button" class="${cls()}" data-claim="${esc(c.id)}" title="Become the lead, so nobody else emails them too">I'll reach out</button>` : '';
    };
    return `<section class="os-next sp-now" data-next aria-label="Follow up now">
      <header>${kindTile('mail', { name: '' })}<h2>Follow up now</h2><span class="os-count">${mine.length}</span>
        <div class="segmented" role="group" aria-label="Whose">${[['', "Everyone's"], ['mine', 'Mine']].map(([k, l]) => `<button type="button" data-now="${k}" aria-pressed="${(view.now || '') === k}">${l}</button>`).join('')}</div></header>
      ${list.length ? `<ul>${list.map((c) => `<li data-now-card="${esc(c.id)}">${vendorTile(c.name, { size: 'sm', name: '' })}
        <a class="sp-now-name" href="#/sponsors/${esc(c.id)}">${esc(c.name)}</a>
        <span class="sp-now-stage">${stageShape(c.stage)}${esc(stageLabel(c.stage))}</span>
        <strong class="sp-now-sum" title="${hasSum(c) ? esc(fmtMoney(c.amount)) : ''}">${hasSum(c) ? whole(c.amount) : ''}</strong>
        <span class="sp-now-when">${dateChip(c.follow_up, { what: 'Follow up' })}</span>
        <span class="sp-now-who">${c.owner_id ? face(nameOf(c.owner_id)) : noOwner({ may: false })}</span>
        <span class="sp-now-do">${act(c)}</span></li>`).join('')}</ul>` : '<p class="muted">None of these are yours.</p>'}
      ${mine.length > list.length ? `<button type="button" class="link-btn sp-now-all" data-now-all>Show all ${mine.length}</button>` : ''}</section>`;
  };
  /** How real a sponsor's amount is: in, promised, in talks, or only asked (or still to ask). */
  const moneyPart = (c) => ({ received: 'in', done: 'in', promised: 'soon', talks: 'talks' }[stageMeans(stages.find((x) => x.key === c.stage))] || 'ask');
  /** The season's money as one thin bar: in, promised, in talks, and what is asked or still to ask. Parts aren't money: they're said beside it, as in Finances. */
  const moneyLine = (shown) => {
    const sum = (list) => list.reduce((t, c) => t + (Number(c.amount) || 0), 0);
    const live = shown.filter((c) => kindOf(c) !== 'lost');
    const cash = live.filter((c) => !isInKind(c.kind));
    const parts = [['in', 'in', 'Received. Finances counts the same.'], ['soon', 'promised', 'Promised to us, not received yet'], ['talks', 'in talks', 'What we are talking about with them'], ['ask', 'asked or to ask', 'Not answered yet, or not asked yet']]
      .map(([k, words, hint]) => ({ k, words, hint, n: sum(cash.filter((c) => moneyPart(c) === k)) })).filter((x) => x.n > 0);
    const gifts = sum(live.filter((c) => isInKind(c.kind)));
    if (!parts.length && !gifts) return '';
    return `<section class="card sp-money" aria-label="This season's money">${parts.length ? `<ul>${parts.map((x) => `<li style="flex-grow:${x.n}" tabindex="0"${pointAt([x.hint])}><i class="is-${x.k}" aria-hidden="true"></i><span><strong>${whole(x.n)}</strong> ${x.words}</span></li>`).join('')}</ul>` : ''}
      ${gifts ? `<span class="sp-money-gifts" tabindex="0"${pointAt(['Donated parts and discounts, received or promised.', 'Not money, so not in the bar.'])}>${icon('gift', 14)} ${parts.length ? '+ ' : ''}${whole(gifts)} in parts</span>` : ''}</section>`;
  };
  /** The list of one stage's sponsors, with the filters that are on. */
  const stageHref = (key) => `#/sponsors?${new URLSearchParams({ stage: key, ...Object.fromEntries(['season', 'car', 'who', 'q'].filter((k) => view[k]).map((k) => [k, view[k]])) })}`;
  const byOrder = (a, b) => (view.sort === 'priority' ? (a.priority ?? 9) - (b.priority ?? 9) : 0) || a.position - b.position;

  /** A season nobody has added a sponsor to yet: where last season's went, and how to start from them. */
  const freshSeason = () => {
    if (cards.some((c) => c.season === view.season)) return '';
    const before = cards.filter((c) => c.season !== view.season).length;
    return `<div class="empty"><p><strong>No sponsors on the ${esc(view.season)} board yet.</strong></p>
      ${before ? `<p>The ${before === 1 ? 'one' : before} from other seasons ${before === 1 ? 'is' : 'are'} still here.${canEdit() && outreach ? ' "Ask again" lists them, so you can pick who to ask this season.' : ''}</p>` : ''}
      <p>${before && outreach && canEdit() ? '<button type="button" class="btn" data-mode="again">Ask again</button> ' : ''}${before && outreach ? '<button type="button" class="btn btn-ghost" data-mode="sponsors">See past sponsors</button>' : ''}</p></div>`;
  };
  const drawBoard = () => {
    const shown = cards.filter(matches);
    const fresh = freshSeason();
    setListCount(el, shown.length, shown.length, shown.length === 1 ? 'sponsor' : 'sponsors');
    body.innerHTML = `${fresh}${followNow(shown)}${moneyLine(shown)}<div class="kanban sp-kanban">${stages
      .map((s) => {
        const list = shown.filter((c) => c.stage === s.key).sort(byOrder);
        return `<section class="kanban-col kind-${esc(s.kind || 'open')}${list.length ? '' : ' is-empty'}" data-stage="${esc(s.key)}" aria-label="${esc(s.label)}">
          <header><h2>${stageShape(s.key, 15)}${list.length ? `<a href="${esc(stageHref(s.key))}"${from('the board')} title="${esc(`See the ${list.length} in ${s.label} as a list`)}">${esc(s.label)}</a>` : esc(s.label)}</h2><span class="muted small">${list.length}</span></header>
          <div class="kanban-cards" data-drop="${esc(s.key)}">${list.map(cardHtml).join('') || '<p class="kanban-empty muted small">Nothing here.</p>'}</div>
          ${canEdit() ? `<form class="kanban-add" data-add="${esc(s.key)}"><input type="text" placeholder="+ Add a sponsor" aria-label="Add a sponsor to ${esc(s.label)}" maxlength="120"></form>` : ''}
        </section>`;
      })
      .join('')}</div>`;
  };

  // ---- By sponsor: one row per sponsor, every car and season they were on ----
  const sponsorRows = () =>
    [...groups.values()]
      .filter(groupMatches)
      .map((list) => ({ list, latest: list[0], gave: list.reduce((sum, c) => sum + gaveOf(stages, c), 0) }))
      .sort((a, b) => b.gave - a.gave || b.list.length - a.list.length || a.latest.name.localeCompare(b.latest.name));
  const drawSponsors = () => {
    const rows = sponsorRows();
    body.innerHTML = rows.length
      ? `<p class="muted small">${rows.length} sponsor${rows.length === 1 ? '' : 's'} · ${rows.filter((r) => r.list.length > 1).length} on more than one car or season.
          Biggest givers first. Cards with different names for the same sponsor can be linked on the card (Over the years).</p>
        <div class="table-wrap"><table class="table stack-mobile sponsor-list">
          <thead><tr><th>Sponsor</th><th>Cars &amp; seasons</th><th class="num">Given in all</th><th>Latest</th><th>Tags</th></tr></thead>
          <tbody>${rows
            .map(({ list, latest, gave }) => `<tr class="clickable" data-href="#/sponsors/${esc(latest.id)}">
              <td class="cell-primary" data-label="">${companyName(latest.name, `<a class="title-link" href="#/sponsors/${esc(latest.id)}">${esc(latest.name)}</a>`)}${
                list.some((c) => c.playbook) ? ' <span class="field-tag" title="Has tips for next time">Tips</span>' : ''}</td>
              <td data-label="Cars &amp; seasons">${list.map((c) => `<a class="chip" href="#/sponsors/${esc(c.id)}">${esc(whenOf(c))}</a>`).join(' ')}</td>
              <td class="num" data-label="Given in all">${gave ? fmtMoney(gave) : '—'}</td>
              <td data-label="Latest">${esc(stageLabel(latest.stage))}</td>
              <td data-label="Tags">${[...new Set(list.flatMap((c) => c.tags || []))].slice(0, 6).map((t) => `<span class="tag">${esc(t)}</span>`).join(' ') || '—'}</td>
            </tr>`)
            .join('')}</tbody></table></div>`
      : '<div class="empty">No sponsors match.</div>';
  };

  // ---- Promises: everything we still owe a sponsor, every season, soonest first (111) ----
  const drawPromises = () => {
    if (promisesFailed) return (body.innerHTML = loadError(promisesFailed, 'the promises'));
    const open = promises.filter((p) => !p.done_at).map((p) => ({ p, c: cards.find((c) => c.id === p.card_id) })).filter((x) => x.c);
    const rows = open.filter(({ p, c }) => {
      const text = `${p.what} ${c.name} ${whenOf(c)} ${nameOf(p.owner_id)}`.toLowerCase();
      return words().every((w) => text.includes(w));
    });
    const late = rows.filter(({ p }) => isLate(p)).length;
    body.innerHTML = rows.length
      ? `<p class="muted small">${rows.length} promise${rows.length === 1 ? '' : 's'} still to keep${late ? ` · ${late} late` : ''}</p>
        <div class="table-wrap"><table class="table stack-mobile sponsor-list">
          <thead><tr><th>What we promised</th><th>Sponsor</th><th>By</th><th>Who</th></tr></thead>
          <tbody>${rows.map(({ p, c }) => `<tr>
              <td class="cell-primary" data-label="">${canTick(p) ? `<label class="sp-promise-tick"><input type="checkbox" data-promise-done="${esc(p.id)}" aria-label="Done: ${esc(p.what)}, ${esc(c.name)}"> ${esc(p.what)}</label>` : esc(p.what)}</td>
              <td data-label="Sponsor">${companyName(c.name, `<a class="title-link" href="#/sponsors/${esc(c.id)}">${esc(c.name)}</a>`)} <span class="muted small">${esc(whenOf(c))}</span></td>
              <td data-label="By">${dateChip(p.due_on, { what: 'Promised by', done: !!p.done_at }) || '—'}</td>
              <td data-label="Who">${esc(nameOf(p.owner_id) || '—')}</td>
            </tr>`).join('')}</tbody></table></div>`
      : `<div class="empty">${open.length ? 'No promises match.' : 'Nothing owed. Add promises on a sponsor\'s page.'}</div>`;
  };

  // ---- A sponsor's row, in All sponsors and Ask again: who, how far, how much ----
  /** The kind in a word or two: "In-kind (parts or services)" as "In-kind". */
  const shortKind = (c) => (c.kind || '').replace(/ \(.*/, '');
  const whoCell = (c, { sub = [], chips = '' } = {}) => `<td class="cell-primary" data-label=""><span class="sp-who">${vendorTile(c.name, { name: '' })}<span>
      <a class="title-link" href="#/sponsors/${esc(c.id)}">${esc(c.name)}</a>${chips}${sub.length ? `<span class="sp-who-sub">${esc(sub.join(' · '))}</span>` : ''}</span></span></td>`;
  const stepOf = (c) => way.findIndex((s) => s.key === c.stage) + 1;   // 0: not on the way (Not this year)
  const farCell = (c, label) => `<td data-label="${label}"><span class="sp-far">${stepOf(c) ? track(stepOf(c), way.length, { name: `Step ${stepOf(c)} of ${way.length}` }) : ''}<span>${esc(stageLabel(c.stage))}</span></span></td>`;
  /** most: the longest bar on the page. look: in, soon (promised), ask. */
  const sumCell = (n, look, most, label) => `<td data-label="${label}">${n === null || n === undefined ? '<span class="muted">no amount yet</span>'
    : `<span class="sp-sum"><span class="sp-sum-bar" aria-hidden="true">${look && n > 0 ? `<i class="is-${look}" style="width:${Math.max(2, (n / most) * 100).toFixed(1)}%"></i>` : ''}</span><strong title="${esc(fmtMoney(n))}">${whole(n)}</strong></span>`}</td>`;

  // ---- Ask again: past sponsors who aren't on this season's board yet ----
  const picked = new Set();
  const askCar = () => el.querySelector('#ask-car')?.value.trim() ?? (carsOf(cards.filter((c) => c.season === config.season))[0] || cars[0] || '');
  const drawAgain = () => {
    const car = askCar();
    const rows = sponsorRows().filter(({ list }) => !list.some((c) => c.season === config.season || (car && c.car === car && !c.season)));
    for (const k of [...picked]) if (!rows.some((r) => sponsorKey(r.latest) === k)) picked.delete(k);
    const most = Math.max(1, ...rows.map((r) => r.gave));
    body.innerHTML = `<section class="card ask-bar">
        <p>Sponsors from earlier cars and seasons who aren't on the <strong>${esc(config.season)}</strong> board yet, biggest givers first.
          Tick the ones to ask again: each gets a card in <strong>${esc(stages[0].label)}</strong> with their latest contacts, notes and tips${hasPromises(config) ? ', and anything we still owe them' : ''} (no lead or amount yet).</p>
        ${canEdit() ? `<div class="ask-go">
          <label for="ask-car">For the car</label>
          <input id="ask-car" maxlength="40" list="ask-cars" value="${esc(car)}" placeholder="e.g. Blaze">
          <datalist id="ask-cars">${cars.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
          <button type="button" class="btn btn-primary" id="ask-go" ${picked.size ? '' : 'disabled'}>Add ${picked.size} to ${esc(config.season)}</button>
        </div>` : ''}
      </section>
      ${rows.length ? `<div class="table-wrap"><table class="table stack-mobile sponsor-list sp-rows ask-list">
        <thead><tr>${canEdit() ? `<th><input type="checkbox" id="ask-all" aria-label="Tick or untick all" ${picked.size === rows.length ? 'checked' : ''}></th>` : ''}<th>Sponsor</th><th>How far last time</th><th>Gave in all</th><th>Before</th><th>Contact</th></tr></thead>
        <tbody>${rows
          .map(({ list, latest, gave }) => `<tr>
            ${canEdit() ? `<td class="item-tick"><input type="checkbox" data-ask="${esc(sponsorKey(latest))}" ${picked.has(sponsorKey(latest)) ? 'checked' : ''} aria-label="Ask ${esc(latest.name)} again"></td>` : ''}
            ${whoCell(latest, { sub: [shortKind(latest), ...(latest.tags || []).slice(0, 3)].filter(Boolean),
              chips: list.some((c) => c.playbook) ? ' <span class="field-tag" title="Has tips for next time (see Over the years on the card)">Tips</span>' : '' })}
            ${farCell(latest, 'Last time')}
            ${gave ? sumCell(gave, 'in', most, 'Gave in all') : '<td data-label="Gave in all"><span class="muted">nothing yet</span></td>'}
            <td data-label="Before">${list.map((c) => esc(whenOf(c))).join(', ')}</td>
            <td data-label="Contact">${latest.contact_email ? `<a href="mailto:${esc(latest.contact_email)}">${esc(latest.contact_name || latest.contact_email)}</a>` : esc(latest.contact_name || '—')}</td>
          </tr>`)
          .join('')}</tbody></table></div>` : `<div class="empty">Every past sponsor${view.q ? ' that matches' : ''} is already on the ${esc(config.season)} board.</div>`}`;
  };
  const updateAskButton = () => {
    const btn = el.querySelector('#ask-go');
    if (!btn) return;
    btn.disabled = !picked.size;
    btn.textContent = `Add ${picked.size} to ${config.season}`;
  };

  // ---- All sponsors: closest to done first; "Not this year" always at the bottom, in gray ----
  const isLost = (c) => kindOf(c) === 'lost';
  const listColumns = [
    { key: 'name', label: 'Sponsor', sort: (c) => c.name },
    { key: 'far', label: 'How far', sort: stepOf, defaultDir: 'desc', dirLabels: { desc: 'closest to done first', asc: 'just started first' } },
    { key: 'amount', label: 'Amount', sort: (c) => (hasSum(c) ? Number(c.amount) : null), defaultDir: 'desc', dirLabels: { desc: 'highest first', asc: 'lowest first' } },
    { key: 'lead', label: 'Lead', sort: (c) => nameOf(c.owner_id) },
    { key: 'follow', label: 'Follow up', sort: (c) => (isOpen(stages, c) ? c.follow_up : ''), dirLabels: { asc: 'soonest first', desc: 'latest first' } },
  ];
  const listRow = (c, most) => {
    const other = [view.season === 'all' ? c.season : '', view.car ? '' : c.car].filter(Boolean);
    return `<tr class="clickable${isLost(c) ? ' is-lost' : ''}" data-href="#/sponsors/${esc(c.id)}">
      ${whoCell(c, { sub: [shortKind(c), ...other].filter(Boolean), chips: `${c.playbook ? ' <span class="field-tag" title="Has tips for next time">Tips</span>' : ''}${returning(c)}${(c.tags || []).map((t) => ` <span class="tag">${esc(t)}</span>`).join('')}` })}
      ${farCell(c, 'How far')}
      ${sumCell(hasSum(c) ? Number(c.amount) : null, isLost(c) ? '' : { in: 'in', soon: 'soon' }[moneyPart(c)] || 'ask', most, 'Amount')}
      <td data-label="Lead">${c.owner_id ? face(nameOf(c.owner_id) || 'Someone who left') : '<span class="muted">nobody yet</span>'}</td>
      <td data-label="Follow up">${isOpen(stages, c) ? dateChip(c.follow_up, { what: 'Follow up' }) : ''}</td></tr>`;
  };
  const drawList = () => {
    // the bigger amount first where they are equally far; with every season, the newest season before that
    const shown = cards.filter(matches).sort((a, b) => (b.season || '').localeCompare(a.season || '') || (Number(b.amount) || 0) - (Number(a.amount) || 0) || a.name.localeCompare(b.name));
    const rows = [...sortRows(shown.filter((c) => !isLost(c)), listColumns, view.by), ...sortRows(shown.filter(isLost), listColumns, view.by)];
    const live = shown.filter((c) => !isLost(c)), counted = live.length ? live : shown;
    const total = counted.reduce((s, c) => s + (view.stage || moneyPart(c) === 'in' ? Number(c.amount) || 0 : 0), 0);
    const most = Math.max(1, ...live.map((c) => Number(c.amount) || 0));
    const head = listColumns.map((c) => {
      const on = view.by.key === c.key;
      return `<th class="sortable${on ? ' sorted' : ''}" aria-sort="${on ? (view.by.dir === 'desc' ? 'descending' : 'ascending') : 'none'}"><button type="button" class="sort-btn" data-sort="${c.key}" title="Sort by ${esc(c.label)}">${esc(c.label)}<span class="sort-ind" aria-hidden="true">${on ? (view.by.dir === 'desc' ? '▼' : '▲') : ''}</span></button></th>`;
    }).join('');
    body.innerHTML = shown.length
      ? `<p class="muted sp-says"><span>${counted.length} sponsor${counted.length === 1 ? '' : 's'}${view.season === config.season ? ' this season' : view.season === 'all' ? ' in every season' : ''}${total ? `, <span title="${esc(fmtMoney(total))}">${whole(total)}</span>${view.stage ? '' : ' in'}` : ''}</span>
          ${live.some((c) => Number(c.amount) > 0) ? '<span class="sp-key" aria-hidden="true"><i class="is-in"></i>in</span><span class="sp-key" aria-hidden="true"><i class="is-soon"></i>promised</span><span class="sp-key" aria-hidden="true"><i class="is-ask"></i>asked</span>' : ''}</p>
        <div class="sort-bar"><label>Sort by ${sortSelect(listColumns, view.by)}</label></div>
        <div class="table-wrap"><table class="table stack-mobile sponsor-list sp-rows"><thead><tr>${head}</tr></thead>
          <tbody>${rows.map((c) => listRow(c, most)).join('')}</tbody></table></div>`
      : `<div class="empty">No sponsors match. Try another season${cars.length ? ', car' : ''} or search.${
          view.mode === 'board' && cars.length ? ' Sponsors of earlier cars without a season are under <strong>All sponsors</strong> → Every season.' : ''}</div>`;
  };

  const draw = () => ({ board: drawBoard, sponsors: drawSponsors, again: drawAgain, promises: drawPromises }[view.mode] || drawList)();
  bindSorting(body, view.by, listColumns, () => {
    draw();
    if (document.activeElement === document.body) body.querySelector(`[data-sort="${view.by.key}"]`)?.focus();
  });

  const create = async (stage, name) => {
    try {
      const season = view.season !== 'all' ? view.season : config.season;
      // The car: the one being looked at, or the one this season's cards are for.
      const car = view.car || carsOf(cards.filter((c) => c.season === season))[0] || '';
      const id = await api.saveSponsorCard(null, { name, stage, season, ...(car ? { car } : {}) });
      return id;
    } catch (err) {
      errors.innerHTML = errorBox(err);
      return null;
    }
  };

  // Moving: drag and drop (desktop) or the small menu on each card (phones).
  const move = async (id, stage, beforeId) => {
    const card = cards.find((c) => c.id === id);
    const isReceived = (k) => stages.find((s) => s.key === k)?.kind === 'received';
    let money = null;
    if (card.stage !== stage && isReceived(stage)) {
      try {
        money = await askSponsorMoney(card, config);
      } catch (err) {
        errors.innerHTML = errorBox(err);
      }
      if (!money) return draw();   // back where it was
    }
    const col = cards.filter((c) => c.stage === stage && c.id !== id).sort((a, b) => a.position - b.position);
    const i = beforeId ? col.findIndex((c) => c.id === beforeId) : col.length;
    const prev = col[i - 1]?.position ?? (col[0]?.position ?? 1) - 1;
    const next = col[i]?.position ?? prev + 2;
    const position = (prev + next) / 2;
    const before = { stage: card.stage, position: card.position, amount: card.amount };
    Object.assign(card, { stage, position, ...(money ? { amount: money.amount === '' ? null : Number(money.amount) } : {}) });
    draw();
    try {
      if (money) await api.saveSponsorCard(id, money);
      await api.moveSponsorCard(id, stage, position);
      errors.innerHTML = '';
      const kind = stages.find((s) => s.key === stage)?.kind;
      if (before.stage !== stage && kind === 'received' && card.amount) {
        const label = stages.find((s) => s.key === stage).label;
        setFlash(sponsorSettings(config).income.sheet
          ? `${card.name} moved to ${label}. Its ${fmtMoney(card.amount)} counts on the Finances Funding tab and was copied to the old income sheet (once per card).`
          : `${card.name} moved to ${label}. Its ${fmtMoney(card.amount)} now counts on the Finances Funding tab.`);
        rerender();
      }
    } catch (err) {
      Object.assign(card, before);
      draw();
      errors.innerHTML = errorBox(err);
    }
  };

  // The same drag and drop as Projects boards (kanbanDnd.js).
  bindKanbanDnd(el, { onDrop: move });

  el.addEventListener('change', async (e) => {
    const promise = promises.find((p) => p.id === e.target.dataset.promiseDone);
    if (promise) {
      e.target.disabled = true;
      try {
        return await setPromiseDone(promise, true, rerender);
      } catch (err) {
        errors.innerHTML = errorBox(err);
        e.target.disabled = e.target.checked = false;
        return;
      }
    }
    if (e.target.dataset.move) return move(e.target.dataset.move, e.target.value);
    if (e.target.id === 'sp-season') {
      view.season = e.target.value;
      e.target.closest('details').open = false;
      say(otherSeason());
      keepAddress();
      return draw();
    }
    if (e.target.id === 'sp-sort') {
      view.sort = e.target.value;
      e.target.closest('details').open = false;
      say();
      return draw();
    }
    if (e.target.dataset.ask) {
      if (e.target.checked) picked.add(e.target.dataset.ask);
      else picked.delete(e.target.dataset.ask);
      return updateAskButton();
    }
    if (e.target.id === 'ask-all') {
      el.querySelectorAll('[data-ask]').forEach((box) => {
        box.checked = e.target.checked;
        if (box.checked) picked.add(box.dataset.ask);
        else picked.delete(box.dataset.ask);
      });
      return updateAskButton();
    }
    if (e.target.id === 'ask-car') return draw();
  });
  /** One stage's list keeps its filters in the address (a link can be sent, and a redraw doesn't undo a change). */
  const keepAddress = () => {
    if (!before) return;
    if (!view.stage) before = null;   // the filter was taken off: from here it's the plain list
    const q = new URLSearchParams(Object.fromEntries(['stage', 'season', 'car', 'who', 'q'].filter((k) => view[k]).map((k) => [k, view[k]])));
    history.replaceState(history.state, '', view.stage ? `#/sponsors?${q}` : '#/sponsors');
  };
  const say = bindListBar(el, { filters, values: view, also: inOrder, onChange: () => (keepAddress(), draw()) });
  el.querySelector('#sp-q').addEventListener('input', (e) => {
    view.q = e.target.value;
    keepAddress();
    draw();
  });
  // (the board is drawn again after every change, so its boxes are new ones each time)
  el.addEventListener('focusin', (e) => e.target.matches('[data-add] input:not([role])') && suggestNames(e.target, { kinds: ['sponsor'], label: 'Sponsors and donors', notes: 'on the board', mark: false, width: 240 }));
  el.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-add]');
    if (!form) return;
    e.preventDefault();
    const name = form.querySelector('input').value.trim();
    if (!name) return;
    const id = await create(form.dataset.add, name);
    if (id) {
      cards = await api.listSponsorCards();
      draw();
      el.querySelector(`[data-add="${CSS.escape(form.dataset.add)}"] input`)?.focus();
    }
  });
  el.addEventListener('click', async (e) => {
    const row = e.target.closest('tr[data-href]');
    if (row && !e.target.closest('a')) location.hash = row.dataset.href;
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.mode) {
      view.mode = btn.dataset.mode;
      view.stage = '';
      before = null;
      if (location.hash.includes('?')) history.replaceState(history.state, '', '#/sponsors');
      if (view.mode === 'board' && view.season === 'all') view.season = config.season;
      return rerender();
    }
    if (btn.dataset.now !== undefined || btn.hasAttribute('data-now-all')) {
      if (btn.dataset.now !== undefined) Object.assign(view, { now: btn.dataset.now, nowAll: false });
      else view.nowAll = true;
      const at = view.nowAll ? view.now : null;
      drawBoard();
      return (at === null ? body.querySelector(`[data-now="${view.now}"]`) : body.querySelectorAll('.sp-now-name')[NOW])?.focus();
    }
    if (btn.id === 'new-card') {
      const name = await askText({ title: 'New sponsor', label: 'Sponsor or donor name', placeholder: 'e.g. Duke Energy', ok: 'Add sponsor', hint: `It starts in "${stages[0].label}"; add contacts and notes on the next page.`,
        onOpen: (input) => suggestNames(input, { kinds: ['sponsor'], label: 'Sponsors and donors', notes: 'on the board', mark: false }) });
      if (!name) return;
      const id = await create(stages[0].key, name);
      if (id) location.hash = `#/sponsors/${id}`;
    }
    if (btn.dataset.claim) {
      btn.disabled = true;
      try {
        await api.claimSponsorCard(btn.dataset.claim, true);
        setFlash(`You're on ${cards.find((c) => c.id === btn.dataset.claim)?.name || 'it'}. Log it on the card once you've emailed them.`);
        return rerender();
      } catch (err) {
        errors.innerHTML = errorBox(err);
        btn.disabled = false;
      }
    }
    if (btn.id === 'ask-go') {
      const car = askCar();
      const ids = [...picked].map((k) => groups.get(k)?.[0]?.id).filter(Boolean);
      if (!(await ask({ title: `Add ${ids.length} past sponsor${ids.length === 1 ? '' : 's'} to the ${config.season} board${car ? ` for ${car}` : ''}, in "${stages[0].label}"?`, ok: `Add ${ids.length} sponsor${ids.length === 1 ? '' : 's'}` }))) return;
      btn.disabled = true;
      try {
        const n = await api.askSponsorsAgain(ids, config.season, car);
        setFlash(`Added ${n} past sponsor${n === 1 ? '' : 's'} to the ${config.season} board${car ? ` for ${car}` : ''}. Claim one with "I'll reach out".`);
        Object.assign(view, { mode: 'board', season: config.season, q: '', who: '' });
        return rerender();
      } catch (err) {
        errors.innerHTML = errorBox(err);
        btn.disabled = false;
      }
    }
    if (btn.id === 'sp-tags') {
      btn.hidden = true;
      openTags(el.querySelector('#settings-box'), { cards, rerender, onDone: () => (btn.hidden = false) });
    }
    if (btn.id === 'sp-import') {
      btn.hidden = true;
      openImport(el.querySelector('#settings-box'), { config, cards, cars, rerender, onDone: () => (btn.hidden = false) });
    }
    if (btn.id === 'sp-download') {
      const list = cards.filter(matches).sort((a, b) => (b.season || '').localeCompare(a.season || '') || a.name.localeCompare(b.name));
      downloadSponsors(list, { stageLabel, nameOf, cars: cars.length > 0, season: view.season }).catch((err) => (errors.innerHTML = errorBox(err)));
    }
    if (btn.id === 'board-settings') {
      btn.hidden = true;
      openSettings(el.querySelector('#settings-box'), { config, reloadConfig, rerender, onDone: () => (btn.hidden = false) });
    }
  });

  draw();
  // on a phone the tabs scroll sideways: keep the open one in view (once the page is on screen and has a width)
  requestAnimationFrame(() => {
    const tabs = el.querySelector('.page-tabs');
    const tab = tabs?.querySelector('[aria-selected="true"]');
    if (tab) tabs.scrollLeft += Math.max(0, tab.getBoundingClientRect().right - tabs.getBoundingClientRect().right);
  });
}

// ---- Tags: rename or merge across every card (027) ---------------------------------------

function openTags(box, { cards, rerender, onDone }) {
  let all = cards;
  const draw = (message = '') => {
    const counts = {};
    all.forEach((c) => (c.tags || []).forEach((t) => (counts[t] = (counts[t] || 0) + 1)));
    const sets = tagLookalikes(counts);
    const tags = Object.keys(counts).sort((a, b) => a.localeCompare(b));
    box.innerHTML = `<section class="card">
      <h2>Tags</h2>
      <p class="muted small">Rename a tag on every card. Renaming it to a tag that's already used merges the two; × removes it from every card.</p>
      ${message ? `<div class="alert alert-success" role="status">${esc(message)}</div>` : ''}
      ${sets.length ? `<h3 class="sub-heading">Spelled differently, probably the same</h3>
        <ul class="tag-merge">${sets
          .map((set) => `<li>${set.map((t) => `<span class="tag">${esc(t)}</span> <span class="muted small">${counts[t]}</span>`).join(' ')}
            <button type="button" class="btn btn-sm" data-merge="${esc(JSON.stringify(set))}">Merge into "${esc(set[0])}"</button></li>`)
          .join('')}</ul>` : ''}
      ${tags.length ? `<div class="table-wrap tag-table"><table class="table">
        <thead><tr><th>Tag</th><th class="num">Cards</th><th>Rename to</th><th></th></tr></thead>
        <tbody>${tags
          .map((t) => `<tr data-tag="${esc(t)}"><td><span class="tag">${esc(t)}</span></td><td class="num">${counts[t]}</td>
            <td><input type="text" data-new-name value="${esc(t)}" maxlength="40" aria-label="New name for ${esc(t)}"></td>
            <td class="nowrap"><button type="button" class="btn btn-sm" data-rename>Rename</button>
              <button type="button" class="icon-btn" data-remove aria-label="Remove ${esc(t)} from every card" title="Remove from every card">&times;</button></td></tr>`)
          .join('')}</tbody></table></div>` : '<p class="muted">No tags yet.</p>'}
      <div id="tag-errors"></div>
      <div class="form-actions"><button type="button" class="btn btn-primary" id="tags-done">Done</button></div>
    </section>`;
  };
  const run = async (pairs, message) => {
    try {
      let n = 0;
      for (const [from, to] of pairs) n += await api.renameSponsorTag(from, to);
      all = await api.listSponsorCards();
      draw(message.replace('{n}', `${n} card${n === 1 ? '' : 's'}`));
    } catch (err) {
      box.querySelector('#tag-errors').innerHTML = errorBox(err);
    }
  };
  box.onclick = async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.id === 'tags-done') {
      box.innerHTML = '';
      onDone();
      return rerender();
    }
    if (btn.dataset.merge) {
      const [into, ...rest] = JSON.parse(btn.dataset.merge);
      return run(rest.map((t) => [t, into]), `Merged into "${into}" on {n}.`);
    }
    const row = btn.closest('tr[data-tag]');
    if (!row) return;
    const from = row.dataset.tag;
    if (btn.hasAttribute('data-remove')) {
      if (!(await ask({ title: `Remove the tag "${from}" from every card?`, ok: 'Remove tag', danger: true }))) return;
      return run([[from, '']], `Removed "${from}" from {n}.`);
    }
    const to = row.querySelector('[data-new-name]').value.trim();
    if (!to) {
      box.querySelector('#tag-errors').innerHTML = errorBox(new Error('Write the new name, or use × to remove the tag.'));
      return row.querySelector('[data-new-name]').focus();
    }
    if (to !== from) run([[from, to]], `Renamed "${from}" to "${to}" on {n}.`);
  };
  box.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-new-name]')) e.target.closest('tr').querySelector('[data-rename]').click();
  };
  draw();
}

// ---- Importing an old sponsor spreadsheet (026) -------------------------------------------

function openImport(box, { config, cards, cars, rerender, onDone }) {
  const { stages, kinds } = sponsorSettings(config);
  const finished = stages.find((s) => s.kind === 'done') || stages.find((s) => s.kind === 'received') || stages[0];
  const seasons = [...new Set(cards.map((c) => c.season).filter(Boolean))].sort().reverse();
  const stageLabel = (k) => stages.find((s) => s.key === k)?.label || k;
  const opts = { car: '', season: '', stage: stages[0].key };
  let file = null;
  let rows = [];
  const close = () => {
    box.innerHTML = '';
    onDone();
  };
  const cardOf = (r) => toSponsorCard(r, { ...opts, stages, kinds });
  const onBoard = (c) => cards.some((x) => x.name.toLowerCase() === c.name.toLowerCase() && x.season === c.season && (x.car || '') === c.car);

  const drawPick = (err) => {
    box.innerHTML = `<section class="card">
      <h2>Import sponsors from a spreadsheet</h2>
      <p class="muted small">An Excel (.xlsx) or CSV list of sponsors. You'll see the list before anything is added.</p>
      ${about(`<p>For example an earlier car's sponsor list or this year's outreach tracker.
        Every sheet with a <strong>Sponsor name</strong> or <strong>Company</strong> column is read. Columns like amount, level, what they gave,
        contacts, team member, system, status and notes are recognised; anything else is kept in the card's "About this sponsor".</p>`, 'What it reads', 'sponsors-import')}
      <div class="field"><label for="imp-file">Spreadsheet</label><input type="file" id="imp-file" accept=".xlsx,.csv,.tsv,.txt"></div>
      <div id="imp-errors">${err ? errorBox(err) : ''}</div>
      <div class="form-actions"><button type="button" class="btn btn-ghost" id="imp-cancel">Cancel</button></div>
    </section>`;
  };

  const drawRows = () => {
    const sheets = new Set(rows.map((r) => r.sheet)).size > 1;
    const list = rows.map((r) => ({ r, c: cardOf(r) }));
    box.querySelector('#imp-rows').innerHTML = list
      .map(({ r, c }, i) => {
        const note = onBoard(c) ? 'Already on the board; will be skipped' : r.junk || '';
        return `<tr class="${r.on ? '' : 'is-muted'}">
          <td class="item-tick"><input type="checkbox" data-imp-row="${i}" ${r.on ? 'checked' : ''} aria-label="Import ${esc(c.name)}"></td>
          <td class="cell-primary" data-label="">${companyName(c.name)}${note ? ` <span class="muted small">· ${esc(note)}</span>` : ''}</td>
          ${sheets ? `<td data-label="Sheet">${esc(r.sheet)}</td>` : ''}
          <td data-label="Type">${esc(c.kind || '—')}</td>
          <td class="num" data-label="Amount">${c.amount ? fmtMoney(c.amount) : '—'}</td>
          <td data-label="Stage">${esc(stageLabel(c.stage))}</td>
          <td data-label="Tags">${c.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join(' ') || '—'}</td>
        </tr>`;
      })
      .join('');
    const n = rows.filter((r) => r.on).length;
    const btn = box.querySelector('#imp-go');
    btn.textContent = `Import ${n} sponsor${n === 1 ? '' : 's'}`;
    btn.disabled = !n;
  };

  const drawPreview = () => {
    const hasStatus = rows.some((r) => r.status || r.outcome);
    const sheets = new Set(rows.map((r) => r.sheet)).size > 1;
    box.innerHTML = `<section class="card">
      <h2>Import ${esc(file.name)}</h2>
      <div class="form-grid">
        <div class="field"><label for="imp-car">Car</label>
          <input id="imp-car" maxlength="40" list="imp-cars" value="${esc(opts.car)}" placeholder="e.g. Sunrider, Flare, Blaze">
          <datalist id="imp-cars">${cars.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
          <div class="hint">Which car these sponsors were for. Find them later with the car filter in All sponsors.</div></div>
        <div class="field"><label for="imp-season">Season <span class="muted small">(optional)</span></label>
          <input id="imp-season" maxlength="9" list="imp-seasons" value="${esc(opts.season)}" placeholder="e.g. 2019-2020">
          <datalist id="imp-seasons">${[config.season, ...seasons].filter(Boolean).filter((s, i, a) => a.indexOf(s) === i).map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
          <div class="hint">Cards with this season show on that season's board. Leave it empty if you don't know it.</div></div>
        <div class="field"><label for="imp-stage">${hasStatus ? 'Stage for sponsors with no status' : 'Stage'}</label>
          <select id="imp-stage">${stages.map((s) => `<option value="${esc(s.key)}" ${s.key === opts.stage ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
          <div class="hint">${hasStatus ? 'The outreach status and outcome columns set the rest (Email sent → Contacted, Declined → Not this year…).' : `For a past car's sponsors, ${esc(finished.label)}.`}
            Imported cards never add money to Finances.</div></div>
      </div>
      <p class="muted small">${rows.length} row${rows.length === 1 ? '' : 's'}. Untick any you don't want. Nobody is set to watch the new cards; a team member's name becomes the card's lead when someone on the site has exactly that name.</p>
      <div class="table-wrap import-preview sponsor-import"><table class="table stack-mobile">
        <thead><tr><th><input type="checkbox" id="imp-all" aria-label="Tick or untick all" ${rows.every((r) => r.on) ? 'checked' : ''}></th><th>Sponsor</th>${sheets ? '<th>Sheet</th>' : ''}<th>Type</th><th class="num">Amount</th><th>Stage</th><th>Tags</th></tr></thead>
        <tbody id="imp-rows"></tbody></table></div>
      <div id="imp-errors"></div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" id="imp-cancel">Cancel</button>
        <button type="button" class="btn" id="imp-other">Choose another file</button>
        <button type="button" class="btn btn-primary" id="imp-go">Import</button>
      </div>
    </section>`;
    drawRows();
  };

  box.oninput = (e) => {
    if (e.target.id === 'imp-car') opts.car = e.target.value.trim();
    else if (e.target.id === 'imp-season') opts.season = e.target.value.trim();
    else return;
    drawRows();
  };
  box.onchange = async (e) => {
    if (e.target.id === 'imp-file' && e.target.files[0]) {
      file = e.target.files[0];
      try {
        const sheets = await readItemFile(file);
        rows = sheets.flatMap((s) => readSponsorRows(s.grid, { sheet: sheets.length > 1 ? s.name : '' }));
        if (!rows.length) throw new Error(`Couldn't find a list of sponsors in ${file.name}: no sheet has a "Sponsor name" or "Company" column.`);
        rows.forEach((r) => (r.on = !r.junk));
        const hasStatus = rows.some((r) => r.status || r.outcome);
        Object.assign(opts, { car: guessCar(file.name), season: hasStatus ? config.season || '' : '', stage: hasStatus ? stages[0].key : finished.key });
        drawPreview();
      } catch (err) {
        drawPick(err);
      }
    } else if (e.target.id === 'imp-stage') {
      opts.stage = e.target.value;
      drawRows();
    } else if (e.target.dataset.impRow) {
      rows[Number(e.target.dataset.impRow)].on = e.target.checked;
      drawRows();
    } else if (e.target.id === 'imp-all') {
      rows.forEach((r) => (r.on = e.target.checked));
      drawRows();
    }
  };
  box.onclick = async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.id === 'imp-cancel') return close();
    if (btn.id === 'imp-other') return drawPick();
    if (btn.id !== 'imp-go') return;
    if (opts.season && !/^\d{4}-\d{4}$/.test(opts.season)) {
      box.querySelector('#imp-errors').innerHTML = errorBox(new Error('Write the season like 2019-2020, or leave it empty.'));
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Importing…';
    try {
      const { added, skipped } = await api.importSponsorCards(rows.filter((r) => r.on).map(cardOf), file.name);
      setFlash(`Added ${added} sponsor${added === 1 ? '' : 's'} from ${file.name}${opts.car ? ` for ${opts.car}` : ''}.${
        skipped.length ? ` Skipped ${skipped.length} already on the board: ${skipped.slice(0, 6).join(', ')}${skipped.length > 6 ? '…' : ''}.` : ''}`);
      Object.assign(view, { mode: 'list', season: 'all', car: opts.car, q: '', who: '' });
      rerender();
    } catch (err) {
      box.querySelector('#imp-errors').innerHTML = errorBox(err);
      drawRows();
    }
  };
  drawPick();
}

// ---- Board settings: stages, kinds, where received money goes ----------------------------

async function openSettings(box, { config, reloadConfig, rerender, onDone }) {
  const current = sponsorSettings(config);
  // what a stage means is kept with it from the first save: renaming one never changes what counts as money
  const state = { stages: current.stages.map((s) => withMeans(s, stageMeans(s))), kinds: current.kinds.map((name) => ({ name, parts: isInKind(name) })), income: structuredClone(current.income) };
  // received money may still be copied to one of Finances' old custom sheets: that can be turned off here, not on
  const sheets = current.income.sheet && (auth.can('finances.view') || auth.can('finances.edit')) ? await api.listFinanceSheets().catch(() => []) : [];
  const oldSheet = sheets.find((x) => x.id === current.income.sheet);
  const keyFor = (label) => {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'stage';
    let key = base;
    for (let n = 2; state.stages.some((s) => s.key === key); n++) key = `${base}_${n}`;
    return key;
  };

  const draw = () => {
    box.innerHTML = `<section class="card">
      <h2>Board settings</h2>${showsLine('sponsor-stages')}
      <h3 class="sub-heading">Stages</h3>
      <ol class="stage-list">${state.stages
        .map(
          (s, i) => `<li data-i="${i}">
            <span class="col-move">
              <button type="button" class="icon-btn" data-stage-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(s.label)} left">←</button>
              <button type="button" class="icon-btn" data-stage-move="1" ${i === state.stages.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(s.label)} right">→</button>
            </span>
            <input type="text" data-stage-label value="${esc(s.label)}" maxlength="40" aria-label="Stage name">
            <select data-stage-kind aria-label="What ${esc(s.label)} means">${MEANS.map(([k, l]) => `<option value="${k}" ${k === stageMeans(s) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
            <button type="button" class="icon-btn" data-stage-del aria-label="Delete stage ${esc(s.label)}" title="Delete stage">&times;</button>
          </li>`
        )
        .join('')}</ol>
      <button type="button" class="btn btn-sm" id="stage-add">+ Add stage</button>
      <p class="hint">Cards in a deleted stage move to the first stage. The first stage is where new sponsors start.</p>

      <h3 class="sub-heading">Types</h3>
      <ul class="stage-list sp-types">${state.kinds.map((k, i) => `<li data-type="${i}">
            <input type="text" data-type-name value="${esc(k.name)}" maxlength="60" aria-label="Type">
            <label class="sp-type-parts"><input type="checkbox" data-type-parts ${k.parts ? 'checked' : ''}> Parts or a discount, not money</label>
            <button type="button" class="icon-btn" data-type-del aria-label="Delete type ${esc(k.name)}" title="Delete type">&times;</button>
          </li>`).join('')}</ul>
      <button type="button" class="btn btn-sm" id="type-add">+ Add type</button>

      <h3 class="sub-heading">When money is received</h3>
      <p class="muted small">Cards in a "money received" stage count on the <a href="#/finances/funding">Finances</a> Funding tab on their own.</p>
      ${oldSheet
        ? `<label class="rule-toggle"><input type="checkbox" id="income-sheet" ${state.income.sheet ? 'checked' : ''}><span>Also copy it into the old custom sheet "${esc(oldSheet.name)}"
            <span class="hint">Those sheets can only be downloaded now (Finances → ⋯). Turned off, it can't be turned on again.</span></span></label>`
        : ''}
      <div id="set-errors"></div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" id="set-cancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="set-save">Save board settings</button>
      </div>
    </section>`;
  };

  box.oninput = (e) => {
    const li = e.target.closest('li[data-i]');
    if (li && e.target.matches('[data-stage-label]')) state.stages[Number(li.dataset.i)].label = e.target.value;
    const type = e.target.closest('li[data-type]');
    if (type && e.target.matches('[data-type-name]')) state.kinds[Number(type.dataset.type)].name = e.target.value;
  };
  box.onchange = (e) => {
    const li = e.target.closest('li[data-i]');
    if (li && e.target.matches('[data-stage-kind]')) state.stages[Number(li.dataset.i)] = withMeans(state.stages[Number(li.dataset.i)], e.target.value);
    const type = e.target.closest('li[data-type]');
    if (type && e.target.matches('[data-type-parts]')) state.kinds[Number(type.dataset.type)].parts = e.target.checked;
    if (e.target.id === 'income-sheet') {
      state.income = e.target.checked ? structuredClone(current.income) : {};
    }
  };
  box.onclick = async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const li = btn.closest('li[data-i]');
    const i = li ? Number(li.dataset.i) : -1;
    if (btn.dataset.stageMove) {
      const to = i + Number(btn.dataset.stageMove);
      [state.stages[i], state.stages[to]] = [state.stages[to], state.stages[i]];
      draw();
    } else if (btn.hasAttribute('data-stage-del')) {
      if (state.stages.length === 1) return void (box.querySelector('#set-errors').innerHTML = errorBox(new Error('The board needs at least one stage.')));
      if (!(await ask({ title: `Delete the stage "${state.stages[i].label}"?`, text: 'Its cards move to the first stage.', ok: 'Delete stage', danger: true }))) return;
      state.stages.splice(i, 1);
      draw();
    } else if (btn.id === 'stage-add') {
      state.stages.push({ key: keyFor('New stage'), label: 'New stage', kind: 'open', means: 'asking' });
      draw();
      [...box.querySelectorAll('[data-stage-label]')].pop()?.select();
    } else if (btn.hasAttribute('data-type-del')) {
      state.kinds.splice(Number(btn.closest('li[data-type]').dataset.type), 1);
      draw();
    } else if (btn.id === 'type-add') {
      state.kinds.push({ name: '', parts: false });
      draw();
      [...box.querySelectorAll('[data-type-name]')].pop()?.focus();
    } else if (btn.id === 'set-cancel') {
      box.innerHTML = '';
      onDone();
    } else if (btn.id === 'set-save') {
      if (state.stages.some((s) => !s.label.trim())) {
        box.querySelector('#set-errors').innerHTML = errorBox(new Error('Every stage needs a name.'));
        return;
      }
      btn.disabled = true;
      try {
        // Keep whatever income sheet was set if this person can't see Finances.
        const income = oldSheet ? state.income : current.income;
        const kinds = state.kinds.map((k) => ({ ...k, name: k.name.trim() })).filter((k, i, all) => k.name && all.findIndex((x) => x.name === k.name) === i);
        await api.saveSponsorSettings({ ...(config.sponsors || {}), stages: state.stages.map((s) => ({ ...s, label: s.label.trim() })), kinds: kinds.map((k) => k.name),
          gifts: { ...(config.sponsors?.gifts || {}), ...Object.fromEntries(kinds.map((k) => [k.name, k.parts])) }, income });
        await reloadConfig();
        setFlash('Board settings saved.');
        rerender();
      } catch (err) {
        box.querySelector('#set-errors').innerHTML = errorBox(err);
        btn.disabled = false;
      }
    }
  };
  draw();
}
