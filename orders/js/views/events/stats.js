/**
 * Events → Stats (leads with "See attendance"). Who came to what, and how many came to what:
 *   People: invited, came, late, walk-ins, excused, missed, rate, last came, and a count per category;
 *   Events: invited, RSVPs, came, walk-ins, turnout (and by division / subsystem);
 *   Groups: each division or subsystem's average rate, and how many are at or above / below a threshold.
 * Above the people, the bigger events in order: how many were invited and how many came. Each person is one bar.
 * A division, a subsystem or "Below 75%" opens its people; a point on the chart opens that month's events. The address
 * keeps the filters, so a copied link shows someone else the same table (of what they may see).
 * Filter by semester, dates, category, division, subsystem and position; download any table. A person's name
 * opens every event they were invited to. Nothing is weighted: the team decides what the numbers mean.
 */
import { esc, fmtDate } from '../../ui.js';
import { ev } from '../../events/api.js';
import { semesterOf, semestersIn, toCsv, whenText } from '../../events/core.js';
import { supabase } from '../../supabase.js';
import { loadDivisionColors, divisionTone, dateWords, face } from '../../../../shared/look.js';
import { peopleStats, eventsTable, groupStats, byMonth, bigEvents, BIG_EVENT, personHistory, countedEvents, pct } from '../../events/stats.js';
import { teamDay } from '../../events/slots.js';
import { from } from '../../wayBack.js';
import { loadBase, needsDatabase, header, eventHref, categoryChip, standingChip, share, placeOf, remember, dayKey, downloadFile, downloadXlsx, fileDate, attempt, toast } from './kit.js';
import { appTitle } from '../../../../shared/icons.js';

let closeBound = false;
const TABS = [['people', 'People'], ['events', 'Events'], ['groups', 'Divisions & subsystems']];

/** "Electrical · Battery" as "Battery": the table shows the subsystem, the files keep both. */
const shortPlace = (text) => `<span title="${esc(text)}">${esc(text.split(', ').map((p) => p.split(' · ').at(-1)).join(', '))}</span>`;

async function loadAll() {
  const [b, events, invitees, rsvps, attendance] = await Promise.all([loadBase(), ev.events(), ev.invitees(), ev.rsvps(), ev.attendance()]);
  return { b, data: { events, invitees, rsvps, attendance, people: b.people, org: b.org, divisions: b.divisions, subsystems: b.subsystems } };
}

/** What an address can hold, by its name there. "rate" (below or atleast the threshold) is only ever in an address. */
const IN_ADDRESS = ['semester', 'kinds', 'from', 'to', 'division', 'subsystem', 'role', 'groupBy', 'threshold', 'rate'];
function readAddress(query) {
  if (![...IN_ADDRESS, 'categories', 'excused'].some((k) => query?.has(k))) return null;
  const f = Object.fromEntries(IN_ADDRESS.filter((k) => query.has(k)).map((k) => [k, query.get(k)]));
  if (query.has('categories')) f.categories = query.get('categories').split(',').filter(Boolean);
  if (query.has('excused')) f.noIsExcused = query.get('excused') !== '0';
  if (f.threshold !== undefined) f.threshold = Math.min(100, Math.max(0, Number(f.threshold) || 0));
  if (f.semester === 'all') f.semester = '';
  return f;
}
function addressOf(f, tab) {
  const q = new URLSearchParams({ semester: f.semester || 'all' });
  if (f.kinds !== 'events') q.set('kinds', f.kinds);
  for (const k of ['from', 'to', 'division', 'subsystem', 'role']) if (f[k]) q.set(k, f[k]);
  if (f.categories.length) q.set('categories', f.categories.join(','));
  if (!f.noIsExcused) q.set('excused', '0');
  if (tab === 'groups') (q.set('groupBy', f.groupBy), q.set('threshold', f.threshold));
  if (tab === 'people' && f.rate) (q.set('rate', f.rate), q.set('threshold', f.threshold));
  return `#/events/stats${tab === 'people' ? '' : `/${tab}`}?${q}`;
}

/** The filters: the address's, else the ones kept in this browser. */
function filtersOf(events, query = null) {
  const saved = readAddress(query) || remember.get('stats', {});
  const sems = semestersIn(events.filter((e) => new Date(e.starts_at) <= new Date()));
  const now = semesterOf(new Date().toISOString());
  return {
    semester: saved.semester === undefined ? (sems.includes(now) ? now : sems[0] || '') : saved.semester,
    categories: saved.categories || [], from: saved.from || '', to: saved.to || '',
    division: saved.division || '', subsystem: saved.subsystem || '', role: saved.role || '',
    kinds: saved.kinds || 'events', noIsExcused: saved.noIsExcused !== false, groupBy: saved.groupBy || 'both', threshold: saved.threshold ?? 75, rate: ['below', 'atleast'].includes(saved.rate) ? saved.rate : '',
    sort: saved.sort || 'name', dir: saved.dir || 'asc',
  };
}

/** How many filters (besides the semester) are narrowing the numbers: shown on the Filter ▾ button. */
function activeFilters(f, tab) {
  return [f.from, f.to, ...(tab !== 'events' ? [f.division, f.subsystem, f.role] : []), f.categories.length, !f.noIsExcused].filter(Boolean).length;
}
const filterLabel = (on) => `Filter${on ? ` · ${on}` : ''} <span aria-hidden="true">▾</span>`;

// The semester stays in view; everything else is in the same Filter ▾ menu as the other lists (shared/onesolar.css .list-filter).
function filterBar(b, f, events, tab) {
  const sems = semestersIn(events);
  const opt = (v, l, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(l)}</option>`;
  const on = activeFilters(f, tab);
  return `<form class="list-bar ev-stats-filters" data-filters>
    <label class="ev-sem">Semester <select name="semester" class="list-bar-select">${opt('', 'All time', !f.semester)}${sems.map((s) => opt(s, s, s === f.semester)).join('')}</select></label>
    <label class="ev-sem">Count <select name="kinds" class="list-bar-select">${opt('events', 'Events', f.kinds === 'events')}${opt('shifts', 'Shifts', f.kinds === 'shifts')}${opt('both', 'Events and shifts', f.kinds === 'both')}</select></label>
    <details class="list-filter"><summary class="btn btn-sm${on ? ' is-on' : ''}" data-filter-sum>${filterLabel(on)}</summary>
    <div class="list-filter-pop ev-stats-pop">
    <label>From <input type="date" name="from" value="${esc(f.from)}"></label>
    <label>To <input type="date" name="to" value="${esc(f.to)}"></label>
    ${tab !== 'events' ? `<label>Division <select name="division">${opt('', 'All', !f.division)}${f.division === 'none' ? opt('none', 'Not in a division', true) : ''}${b.divisions.filter((d) => !d.archived_at).map((d) => opt(d.id, d.name, d.id === f.division)).join('')}</select></label>
    <label>Subsystem <select name="subsystem">${opt('', 'All', !f.subsystem)}${f.subsystem === 'none' ? opt('none', 'Not in a subsystem', true) : ''}${b.subsystems.filter((s) => !s.archived_at).map((s) => opt(s.id, `${b.names.division.get(s.division_id) || ''} · ${s.name}`, s.id === f.subsystem)).join('')}</select></label>
    <label>Role <select name="role">${opt('', 'All', !f.role)}${b.positions.map((r) => opt(r.key, r.label, r.key === f.role)).join('')}</select></label>` : ''}
    <div class="ev-cat-filter" role="group" aria-label="Categories"><span>Categories</span>${b.categories.filter((c) => !c.archived_at).map((c) =>
      `<label class="pm-check"><input type="checkbox" name="category" value="${esc(c.id)}" ${f.categories.includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</div>
    <label class="pm-check"><input type="checkbox" name="noIsExcused" ${f.noIsExcused ? 'checked' : ''}> "Can't make it" counts as excused</label>
    ${tab === 'groups' ? `<label>By <select name="groupBy">${opt('both', 'Division, then subsystem', f.groupBy === 'both')}${opt('division', 'Division', f.groupBy === 'division')}${opt('subsystem', 'Subsystem', f.groupBy === 'subsystem')}</select></label>
      <label>Threshold <input type="number" name="threshold" min="0" max="100" step="5" value="${esc(f.threshold)}"> %</label>` : ''}
    <button type="button" class="link-btn" data-reset>Reset all filters</button>
    </div></details>
  </form>`;
}
function readFilters(form, f) {
  const e = form.elements;
  Object.assign(f, {
    semester: e.semester.value, kinds: e.kinds?.value || 'events', from: e.from.value, to: e.to.value,
    division: e.division?.value ?? f.division, subsystem: e.subsystem?.value ?? f.subsystem, role: e.role?.value ?? f.role,
    categories: [...form.querySelectorAll('[name=category]:checked')].map((x) => x.value), noIsExcused: e.noIsExcused.checked,
    groupBy: e.groupBy?.value ?? f.groupBy, threshold: e.threshold ? Number(e.threshold.value) || 0 : f.threshold,
  });
}

/** The ones behind "Columns ▾", by name: a kind of event is one choice for all of them. Kept in this browser, per tab. */
const extrasOf = (cols) => [...new Set(cols.filter((c) => c.extra).map((c) => c.extra))];

/**
 * A sortable table with download buttons. cols: [{ key, label, num, html(row), value(row) }], in the order the files have
 * them (always all of them). On the page a column can have another heading (head), another place (at), or be one of
 * those behind "Columns ▾" (extra: what it's called there); the column it's sorted by always shows.
 */
function table(box, f, cols, rows, { name, empty, onRow }) {
  // The chosen column, else the first (names A to Z; dates newest first).
  const chosen = cols.find((c) => c.key === f.sort);
  const sortCol = chosen || cols[0];
  const dir = chosen ? f.dir : sortCol.key === 'date' ? 'desc' : 'asc';
  const val = (c, r) => c.value(r);
  const cmp = (x, y) => {
    const blank = (v) => v === null || v === undefined || v === '';
    if (blank(x) || blank(y)) return blank(x) - blank(y) ? (blank(x) ? -1 : 1) : 0;
    return typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x - y;
  };
  const order = (list) => [...list].sort((a, z) => (dir === 'asc' ? 1 : -1) * cmp(val(sortCol, a), val(sortCol, z))
    || String(val(cols[0], a)).localeCompare(String(val(cols[0], z))));
  const tree = rows.some((r) => r.kids);   // rows with rows under them stay above them, however it's sorted
  const sorted = order(rows).flatMap((r) => [r, ...order(r.kids || [])]);
  Object.assign(box.dataset, { sortKey: sortCol.key, sortDir: dir });   // what's shown, so a click flips it
  const picked = remember.get(`stats-cols-${name}`, []);
  const extras = extrasOf(cols);
  const shown = cols.map((c, i) => ({ c, at: c.at ?? i })).filter(({ c }) => !c.extra || picked.includes(c.extra) || c === chosen).sort((a, z) => a.at - z.at).map((x) => x.c);
  const wasOpen = box.querySelector('[data-cols]')?.open;
  const at = document.activeElement?.closest?.('[data-cols] input')?.value;
  const zero = (c, r) => (c.num && !c.value(r) ? ' is-zero' : '');
  box.innerHTML =`<div class="ev-table-tools"><span class="muted small">${sorted.length} ${sorted.length === 1 ? 'row' : 'rows'}</span>
      ${extras.length ? `<details class="list-display" data-cols${wasOpen ? ' open' : ''}><summary class="btn btn-sm btn-ghost">Columns${picked.filter((x) => extras.includes(x)).length ? ` · ${picked.filter((x) => extras.includes(x)).length}` : ''} <span aria-hidden="true">▾</span></summary>
        <div class="list-filter-pop">${extras.map((x) => `<label class="pm-check"><input type="checkbox" value="${esc(x)}" ${picked.includes(x) ? 'checked' : ''}> ${esc(x)}</label>`).join('')}</div></details>` : ''}
      <button type="button" class="btn btn-sm" data-csv>CSV</button><button type="button" class="btn btn-sm" data-xlsx>Excel</button></div>
    ${rows.length ? `<div class="table-wrap"><table class="table stack-mobile request-cards ev-table ev-sortable ev-stats-table${tree ? ' os-tree' : ''}"><thead><tr>${shown.map((c) => `<th class="${c.num ? 'num' : ''}" aria-sort="${c === sortCol ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}">
      <button type="button" class="ev-sort" data-sort="${esc(c.key)}">${esc(c.head || c.label)}${c === sortCol ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}</tr></thead>
      <tbody>${sorted.map((r) => `<tr ${tree ? `class="${r.parent ? 'is-sub' : 'is-main'}"` : ''} ${onRow ? `data-href="${esc(onRow(r))}"` : ''}>${shown.map((c, i) => `<td data-label="${esc(c.head || c.label)}" class="${c.num ? 'num' : ''}${zero(c, r)}${i ? '' : ' cell-primary'}">${c.html ? c.html(r) : esc(c.value(r) ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
      : `<p class="empty">${empty}</p>`}`;
  const plain = () => [cols.map((c) => c.label), ...sorted.map((r) => cols.map((c) => (c.export ? c.export(r) : c.value(r) ?? '')))];
  if (at) [...box.querySelectorAll('[data-cols] input')].find((x) => x.value === at)?.focus();
  box.querySelector('[data-cols]')?.addEventListener('change', () => {
    remember.set(`stats-cols-${name}`, [...box.querySelectorAll('[data-cols] input:checked')].map((x) => x.value));
    box.dispatchEvent(new CustomEvent('ev-columns'));
  });
  box.querySelector('[data-csv]').onclick = () => downloadFile(`${name}-${fileDate()}.csv`, toCsv(plain()));
  box.querySelector('[data-xlsx]').onclick = () => attempt(() => {
    const [head, ...body] = plain();
    return downloadXlsx(`${name}-${fileDate()}.xlsx`, name, head, body);
  });
}

/** "Dec 15"; the year only when it isn't this one. */
const shortDay = (iso) => dateWords(teamDay(iso), { done: true }).text;

/** One person's invitations as one bar: [which, in words]. */
const PARTS = [['ontime', 'on time'], ['late', 'late'], ['excused', 'excused'], ['missed', 'missed']];
function personBar(r) {
  if (!r.invited) return '<span class="muted">Not invited to any</span>';
  const n = { ontime: r.cameInvited - r.lateInvited, late: r.lateInvited, excused: r.excused, missed: r.missed };
  const parts = PARTS.filter(([k]) => n[k]);
  return `<span class="ev-each"><span class="ev-each-bar" role="img" aria-label="${parts.map(([k, words]) => `${n[k]} ${words}`).join(', ')}">${
    parts.map(([k, words]) => `<i class="is-${k}" style="flex-grow:${n[k]}" title="${n[k]} ${words}">${n[k]}</i>`).join('')}</span><b>${r.rate === null ? '' : pct(r.rate)}</b></span>`;
}
const PARTS_KEY = `<p class="ev-parts-key" aria-hidden="true">${PARTS.map(([k, words]) => `<span><i class="is-${k}"></i>${words}</span>`).join('')}</p>`;

/** What the three number columns are called under Columns. */
const NUMBERS = 'Late, excused and missed as numbers';

/** This many events at most: the newest, so the columns stay wide enough to press. */
const CHART_MAX = 40;
/** The bigger events in order, each as a column: everyone invited, and how many of them came. '' with fewer than two. */
function eventsChart(rows) {
  const list = rows.slice(-CHART_MAX);
  if (list.length < 2) return '';
  const most = Math.max(...list.map((r) => r.invited));
  const best = list.reduce((a, z) => (z.rate > a.rate ? z : a)), worst = list.reduce((a, z) => (z.rate <= a.rate ? z : a));
  const came = list.reduce((s, r) => s + r.came, 0), invited = list.reduce((s, r) => s + r.invited, 0);
  const month = (r) => teamDay(r.event.starts_at).slice(0, 7);
  const said = (r) => `<a href="${eventHref(r.event.id)}"${from('Attendance stats')}>${esc(r.event.title)}</a>, ${shortDay(r.event.starts_at)} (${pct(r.rate)})`;
  return `<section class="card ev-time" data-time><header><h2>${pct(came / invited)} of the people invited came</h2>
      <span class="muted">to the ${rows.length > list.length ? 'last ' : ''}${list.length} events for ${BIG_EVENT} people or more</span>
      <p class="ev-parts-key" aria-hidden="true"><span><i class="is-ontime"></i>came</span><span><i class="is-excused"></i>invited</span></p></header>
    <ol class="ev-time-bars">${list.map((r, i) => `<li>${r === best || (r === worst && best.rate !== worst.rate) ? `<b>${pct(r.rate)}</b>` : ''}
      <a href="${eventHref(r.event.id)}"${from('Attendance stats')} style="--h:${((r.invited / most) * 100).toFixed(1)}" title="${esc(`${r.event.title}, ${shortDay(r.event.starts_at)}: ${r.came} of ${r.invited} came`)}"
        aria-label="${esc(`${r.event.title}, ${shortDay(r.event.starts_at)}: ${r.came} of ${r.invited} came, ${pct(r.rate)}`)}"><i style="height:${(r.rate * 100).toFixed(1)}%"></i></a>
      <span aria-hidden="true">${i && month(list[i - 1]) === month(r) ? '' : new Date(`${month(r)}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short' })}</span></li>`).join('')}</ol>
    ${best.rate !== worst.rate ? `<p class="muted small">Best: ${said(best)}. Lowest: ${said(worst)}.</p>` : ''}</section>`;
}

/** Each division's tone, the one Chief Engineers chose; one without gets a tone no other has, or gray. The same whatever is filtered. */
function divisionTones(divisions) {
  const own = new Map(divisions.map((d) => [d.id, divisionTone(d.id)]));
  const free = [1, 2, 3, 4, 5, 6].filter((t) => ![...own.values()].includes(t));
  return new Map(divisions.map((d) => [d.id, own.get(d.id) || free.shift() || 0]));
}

export async function renderEventStats(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const tab = TABS.some(([k]) => k === ctx.params.id) ? ctx.params.id : 'people';
  const [{ b, data }] = await Promise.all([loadAll(), loadDivisionColors(supabase)]);
  const toneOf = divisionTones(b.divisions);
  const f = filtersOf(data.events, ctx.params.query);
  el.innerHTML = `${header(appTitle('events', 'Attendance stats'), 'Who came to what, and how many came to what. Only events that have started count; cancelled ones don\'t.',
    '<button type="button" class="btn" data-copy-link>Copy link</button>')}
    <nav class="page-tabs" aria-label="Stats">${TABS.map(([k, l]) => `<a href="${esc(addressOf({ ...f, rate: '' }, k))}" data-stats-tab="${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</nav>
    <div data-bar></div><div data-chart></div><section class="card" data-out></section>`;
  const out = el.querySelector('[data-out]');
  const keep = () => {
    remember.set('stats', { ...f, rate: '' });
    history.replaceState(history.state, '', addressOf(f, tab));
  };
  el.querySelector('[data-copy-link]').onclick = () => {
    history.replaceState(history.state, '', addressOf(f, tab));
    navigator.clipboard.writeText(location.href).then(() => toast('Link copied. It opens this table with these filters.'), () => toast('Couldn\'t copy. The link is in the address bar.', 'bad'));
  };
  /** This table's filters in words, each with × to take it off (the Filter button alone only says how many). */
  const inUse = () => {
    const name = { division: f.division === 'none' ? 'Not in a division' : b.names.division.get(f.division), subsystem: f.subsystem === 'none' ? 'Not in a subsystem' : b.subsystems.find((s) => s.id === f.subsystem)?.name };
    const chips = [...(tab === 'events' ? [] : ['division', 'subsystem'].filter((k) => f[k]).map((k) => [k, k === 'division' ? 'Division' : 'Subsystem', name[k] || '?'])),
      ...(tab === 'people' && f.rate ? [['rate', 'Rate', `${f.rate === 'below' ? 'below' : 'at least'} ${f.threshold}%`]] : [])];
    return chips.map(([k, l, v]) => `<span class="list-chip">${l}: <strong>${esc(v)}</strong><button type="button" data-unfilter="${k}" aria-label="Remove the ${l} filter">×</button></span>`).join(' ');
  };

  /** One line per division, month by month: a drop shows before it moves the season's average. */
  const drawChart = (opts) => {
    const months = byMonth(data, opts);
    const divs = b.divisions.filter((d) => (!f.division || d.id === f.division) && months.some((m) => m.rates.has(d.id)));
    const box = el.querySelector('[data-chart]');
    if (months.length < 2 || !divs.length) return void (box.innerHTML = '');
    const small = matchMedia('(max-width: 760px)').matches;
    const W = small ? 360 : 900;
    const H = small ? 210 : 250;
    const right = small ? 12 : 170;
    const x = (i) => 40 + 12 + (i * (W - 40 - 24 - right)) / (months.length - 1);
    const y = (v) => 14 + (1 - v) * (H - 44);
    const label = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short' });
    const tone = (d) => toneOf.get(d.id);
    const ends = divs.map((d) => ({ d, y: y([...months].reverse().find((m) => m.rates.has(d.id)).rates.get(d.id)) })).sort((a, z) => a.y - z.y);
    ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + 16); });
    const over = Math.max(0, ends.at(-1).y - (H - 26));   // names pushed off the bottom: move the pile up
    const line = (d) => {
      const pts = months.map((m, i) => ({ m, x: x(i), v: m.rates.get(d.id) })).filter((p) => p.v !== undefined);
      const path = pts.map((p) => `${p.x.toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
      return `<g class="pie-${tone(d)}"><polyline class="is-edge" points="${path}"></polyline><polyline points="${path}"></polyline>${pts.map((p) => {
        const says = `${d.name}, ${label(p.m.month)}: ${pct(p.v)}`;
        return `<a href="${esc(addressOf({ ...f, from: p.m.from, to: p.m.to }, 'events'))}"${from('Attendance stats')} aria-label="${esc(says)}"><title>${esc(says)}. Click for that month's events.</title>
          <circle class="is-hit" cx="${p.x.toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="14"></circle><circle cx="${p.x.toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="4.5"></circle></a>`;
      }).join('')}</g>`;
    };
    box.innerHTML = `<section class="card ev-trend"><h2>Average rate by month</h2><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Average attendance rate by month, one line per division">
        ${[0, 0.5, 1].map((v) => `<line x1="40" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"></line><text x="34" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`).join('')}
        ${months.map((m, i) => (small && months.length > 7 && i % 2 ? '' : `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${label(m.month)}</text>`)).join('')}
        ${divs.map(line).join('')}
        ${small ? '' : ends.map((e) => `<g class="pie-${tone(e.d)}"><circle cx="${W - right + 12}" cy="${(e.y - over).toFixed(1)}" r="5"></circle></g><text class="is-name" x="${W - right + 22}" y="${(e.y - over + 4).toFixed(1)}">${esc(e.d.name)}</text>`).join('')}</svg>
      ${small && divs.length > 1 ? `<p class="ev-trend-key">${divs.map((d) => `<span><i class="pie-${tone(d)}"></i>${esc(d.name)}</span>`).join('')}</p>` : ''}
      <p class="muted small">Click a point for that month's events.</p></section>`;
  };

  const draw = () => {
    const opts = { ...f, threshold: f.threshold / 100 };
    const n = countedEvents(data, opts).length;
    const cats = b.categories.filter((c) => !c.archived_at && (!f.categories.length || f.categories.includes(c.id)));
    if (tab === 'people') {
      el.querySelector('[data-chart]').innerHTML = eventsChart(bigEvents(data, opts));
      const rows = peopleStats(data, opts).filter((r) => !f.rate || (r.rate !== null && (r.rate < opts.threshold) === (f.rate === 'below')));
      const num = (key, label, fn = (r) => r[key], more = {}) => ({ key, label, num: true, value: fn, ...more });
      table(out, f, [
        { key: 'name', label: 'Name', value: (r) => r.person.full_name || r.person.email, html: (r) => `<span class="ev-who">${face(r.person.full_name || r.person.email, { alone: false })}<a href="#/events/stats/person/${esc(r.person.id)}">${esc(r.person.full_name || r.person.email)}</a></span>` },
        { key: 'place', label: 'Division / subsystem', head: 'Subsystem', value: (r) => placeOf(b, r.person.id), html: (r) => shortPlace(placeOf(b, r.person.id)) },
        num('invited', 'Invited', undefined, { extra: 'Times invited' }), num('came', 'Came', undefined, { extra: 'Times they came, walk-ins too', head: 'Times came' }), num('late', 'Late', undefined, { extra: NUMBERS }), num('walkIns', 'Walk-ins', undefined, { extra: 'Walk-ins' }), num('excused', 'Excused', undefined, { extra: NUMBERS }), num('missed', 'Missed', undefined, { extra: NUMBERS }),
        { key: 'rate', label: 'Rate', head: 'On time, late, excused, missed', at: 1.5, value: (r) => r.rate, html: personBar, export: (r) => (r.rate === null ? '' : Math.round(r.rate * 100)) },
        { key: 'last', label: 'Last came', value: (r) => r.lastCame, html: (r) => (r.lastCame ? esc(shortDay(r.lastCame)) : '<span class="muted">—</span>'), export: (r) => (r.lastCame ? dayKey(r.lastCame) : '') },
        ...cats.map((c) => num(`cat:${c.id}`, c.name, (r) => r.byCategory[c.id] || 0, { extra: 'Kinds of event' })),
      ], rows, { name: 'attendance-people', empty: 'Nobody matches these filters.', onRow: (r) => `#/events/stats/person/${r.person.id}` });
      out.insertAdjacentHTML('afterbegin', `<p class="muted small ev-note">${n} event${n === 1 ? '' : 's'} counted. Rate: events they came to out of those they were invited to and weren't excused from.</p>${rows.length ? PARTS_KEY : ''}`);
    } else if (tab === 'events') {
      const rows = eventsTable(data, opts);
      const avg = rows.filter((r) => r.turnout !== null);
      table(out, f, [
        { key: 'date', label: 'Date', value: (r) => r.event.starts_at, html: (r) => esc(fmtDate(r.event.starts_at)), export: (r) => dayKey(r.event.starts_at) },
        { key: 'title', label: 'Event', value: (r) => r.event.title, html: (r) => `<a href="${eventHref(r.event.id)}">${esc(r.event.title)}</a>` },
        { key: 'category', label: 'Category', value: (r) => b.categoryById.get(r.event.category_id)?.name || '', html: (r) => categoryChip(b, r.event.category_id) },
        { key: 'invited', label: 'Invited', num: true, value: (r) => r.invited, extra: 'Invited' }, { key: 'yes', label: 'Said going', num: true, value: (r) => r.yes, extra: 'Said going' },
        { key: 'came', label: 'Came', head: 'Everyone who came', num: true, value: (r) => r.came, extra: 'Everyone who came, walk-ins too' }, { key: 'walkIns', label: 'Walk-ins', num: true, value: (r) => r.walkIns, extra: 'Walk-ins' },
        { key: 'late', label: 'Late', num: true, value: (r) => r.late }, { key: 'excused', label: 'Excused', num: true, value: (r) => r.excused },
        { key: 'turnout', label: 'Turnout', head: 'Came', at: 2.5, value: (r) => r.turnout, html: (r) => share(r.cameInvited, r.invited, r.turnout), export: (r) => (r.turnout === null ? '' : Math.round(r.turnout * 100)) },
        { key: 'groups', label: 'By division', extra: 'By division', value: (r) => r.groups.filter((g) => g.kind === 'division' && g.invited).map((g) => `${g.name} ${g.came}/${g.invited}`).join(', ') },
      ], rows, { name: 'attendance-events', empty: 'No events match these filters.', onRow: (r) => eventHref(r.event.id) });
      out.insertAdjacentHTML('afterbegin', `<p class="muted small ev-note">${rows.length} event${rows.length === 1 ? '' : 's'}${avg.length ? `; average turnout ${pct(avg.reduce((s, r) => s + r.turnout, 0) / avg.length)}, ${Math.round(rows.reduce((s, r) => s + r.came, 0) / rows.length)} people on average` : ''}. Turnout: invited people who came, out of everyone invited.</p>`);
    } else {
      // the filter's own division or subsystem: someone in two of them shouldn't add a row for the other
      const wanted = (by) => groupStats(data, opts, by, opts.threshold).filter((g) => !f[by] || (g.id || 'none') === f[by]);
      const subs = f.groupBy === 'division' ? [] : wanted('subsystem').filter((g) => f.groupBy === 'subsystem' || (g.id && g.division_id));
      const rows = f.groupBy === 'subsystem' ? subs : wanted('division').map((d) => (f.groupBy === 'both' ? { ...d, kids: subs.filter((s) => s.division_id === d.id).map((s) => ({ ...s, parent: d.id })) } : d));
      const divName = (id) => b.names.division.get(id) || '';
      const kind = (r) => (r.parent || f.groupBy === 'subsystem' ? 'subsystem' : 'division');
      const people = (r, n, rate = '') => (n ? `<a class="os-go" href="${esc(addressOf({ ...f, [kind(r)]: r.id || 'none', rate }, 'people'))}"${from('Attendance stats')}>${esc(n)}</a>` : '0');
      drawChart(opts);
      table(out, f, [
        { key: 'name', label: f.groupBy === 'subsystem' ? 'Subsystem' : 'Division', value: (r) => (f.groupBy === 'subsystem' && r.id ? `${divName(r.division_id)} · ${r.name}` : r.name),
          html: (r) => `${kind(r) === 'division' && r.id ? `<span class="os-division-dot pie-${toneOf.get(r.id) || 0}" aria-hidden="true"></span> ` : ''}${people(r, f.groupBy === 'subsystem' && r.id ? `${divName(r.division_id)} · ${r.name}` : r.name)}`, export: (r) => (r.parent ? `${divName(r.division_id)} · ${r.name}` : r.name) },
        { key: 'people', label: 'People', num: true, value: (r) => r.people },
        { key: 'avg', label: 'Average rate', value: (r) => r.avgRate, html: (r) => share(0, 0, r.avgRate, ''), export: (r) => (r.avgRate === null ? '' : Math.round(r.avgRate * 100)) },
        { key: 'above', label: `At or above ${f.threshold}%`, num: true, value: (r) => r.above, html: (r) => people(r, r.above, 'atleast') },
        { key: 'below', label: `Below ${f.threshold}%`, num: true, value: (r) => r.below, html: (r) => people(r, r.below, 'below') },
        { key: 'came', label: 'Check-ins', num: true, value: (r) => r.came, extra: 'Check-ins' }, { key: 'invited', label: 'Invitations', num: true, value: (r) => r.invited, extra: 'Invitations' },
      ], rows, { name: `attendance-${f.groupBy === 'subsystem' ? 'subsystems' : 'divisions'}`, empty: 'Nothing to show.' });
      out.insertAdjacentHTML('afterbegin', `<p class="muted small ev-note">${n} event${n === 1 ? '' : 's'} counted. Someone in two ${f.groupBy === 'subsystem' ? 'subsystems' : 'divisions'} counts in both. The threshold only sorts people; it isn't a rule.</p>`);
    }
    const chips = inUse();
    if (chips) out.insertAdjacentHTML('afterbegin', `<p class="os-linked">${chips}</p>`);
  };
  out.addEventListener('ev-columns', () => draw());
  /** The three tabs carry the filters along. */
  const drawTabs = () => el.querySelectorAll('[data-stats-tab]').forEach((a) => (a.href = addressOf({ ...f, rate: '' }, a.dataset.statsTab)));
  const drawBar = () => {
    el.querySelector('[data-bar]').innerHTML = filterBar(b, f, data.events, tab);
    const form = el.querySelector('[data-filters]');
    form.addEventListener('change', () => {
      readFilters(form, f);
      keep();
      const on = activeFilters(f, tab);
      drawTabs();
      const sum = form.querySelector('[data-filter-sum]');
      sum.innerHTML = filterLabel(on);
      sum.classList.toggle('is-on', !!on);
      draw();
    });
    const menu = form.querySelector('.list-filter');
    menu.addEventListener('keydown', (x) => { if (x.key === 'Escape') { menu.open = false; menu.querySelector('summary').focus(); } });
    if (!closeBound) {
      closeBound = true;   // a click elsewhere closes the menu (once for the page, however often the bar redraws)
      document.addEventListener('click', (x) => document.querySelectorAll('.ev-stats-filters details.list-filter[open]').forEach((d) => { if (!d.contains(x.target)) d.open = false; }));
    }
    form.querySelector('[data-reset]').addEventListener('click', () => {
      remember.set('stats', {});
      Object.assign(f, filtersOf(data.events));
      history.replaceState(history.state, '', `#/events/stats${tab === 'people' ? '' : `/${tab}`}`);
      drawTabs();
      drawBar();
      draw();
    });
  };
  out.addEventListener('click', (x) => {
    const off = x.target.closest('[data-unfilter]');
    if (off) {
      f[off.dataset.unfilter] = '';
      keep();
      drawTabs();
      drawBar();
      return draw();
    }
    const s = x.target.closest('[data-sort]');
    if (s) {
      // A new column starts with the most first (names: A to Z); a second click flips it.
      const text = ['name', 'place', 'title', 'category', 'groups'].includes(s.dataset.sort);
      f.dir = out.dataset.sortKey === s.dataset.sort ? (out.dataset.sortDir === 'asc' ? 'desc' : 'asc') : text ? 'asc' : 'desc';
      f.sort = s.dataset.sort;
      keep();
      return draw();
    }
    const row = x.target.closest('tr[data-href]');
    if (row && !x.target.closest('a, button')) location.hash = row.dataset.href;
  });
  drawBar();
  draw();
}

/** One person: every event they were invited to (or came to), in the stats' filters. */
export async function renderPersonStats(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const { b, data } = await loadAll();
  const person = b.personById.get(ctx.params.id);
  if (!person) {
    el.innerHTML = '<section class="card no-access"><h1>Person not found</h1><a class="btn" href="#/events/stats">Stats</a></section>';
    return;
  }
  const f = filtersOf(data.events);
  const all = { ...f, semester: '', categories: [], from: '', to: '' };
  const history = personHistory(data, person.id, all);
  const row = peopleStats({ ...data, people: [person] }, all)[0];
  const sem = f.semester ? peopleStats({ ...data, people: [person] }, { ...all, semester: f.semester })[0] : null;
  el.innerHTML = `${header(esc(person.full_name || person.email), esc(placeOf(b, person.id) || 'Not in a division yet'), '<a class="btn" href="#/events/stats">All stats</a>')}
    <section class="ev-tiles">
      ${sem ? `<div class="ev-tile"><strong>${pct(sem.rate)}</strong><span>${esc(f.semester)} (came to ${sem.came})</span></div>` : ''}
      <div class="ev-tile"><strong>${pct(row.rate)}</strong><span>all time</span></div>
      <div class="ev-tile"><strong>${row.came}</strong><span>came</span></div><div class="ev-tile"><strong>${row.excused}</strong><span>excused</span></div>
      <div class="ev-tile${row.missed ? ' is-bad' : ''}"><strong>${row.missed}</strong><span>missed</span></div></section>
    <section class="card"><h2>Every event</h2>${history.length ? `<div class="table-wrap"><table class="table stack-mobile request-cards" data-fit><thead><tr><th>When</th><th>Event</th><th>Category</th><th>Status</th><th>Note</th></tr></thead><tbody>
      ${history.map((h) => `<tr><td data-label="When">${esc(whenText(h.event, { year: true }))}</td><td data-label="Event" class="cell-primary"><a href="${eventHref(h.event.id)}">${esc(h.event.title)}</a></td>
        <td data-label="Category">${categoryChip(b, h.event.category_id)}</td><td data-label="Status">${standingChip(h.standing)}${h.rec.att?.walk_in ? ' <span class="muted small">walk-in</span>' : ''}</td>
        <td data-label="Note">${esc(h.rec.excused_note || (h.rec.rsvp?.answer === 'no' ? h.rec.rsvp.note : '') || '')}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="empty">Not invited to anything yet.</p>'}</section>`;
}
