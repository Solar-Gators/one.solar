/**
 * Inventory → Reports: what everything on the shelves is worth now, and what was used, by CE division and subsystem (each use counted once: in its subsystem,
 * as whole-division use, or as General shop), by item, person, purpose and month, for a date range. Costs are
 * estimates (the item's unit cost when it was used); uses with no known cost are flagged.
 * A month, person, purpose, division or subsystem opens the uses it adds up: the same page with ?month=, ?person=, …
 */
import { esc, fmtMoney } from '../../ui.js';
import { divisionDot, face, loadDivisionColors } from '../../../../shared/look.js';
import { supabase } from '../../supabase.js';
import { inv } from '../../inventory/api.js';
import { fmtNum, stockValue } from '../../inventory/core.js';
import { rollup, byItem, groupTotals, byMonth } from '../../inventory/reports.js';
import { header, loadBase, needsDatabase, itemHref } from './kit.js';
import { pieHtml, bindPie } from '../pie.js';
import { from as backTo } from '../../wayBack.js';
import { PRESETS } from './seasonDates.js';
import { downloadWorkbook, usageSheets, fileDate } from './exporting.js';

/** What a link can ask for: the rows it keeps, and what to call it. */
const PICKS = {
  month: [(r) => r.month, (v) => monthName(v)],
  person: [(r) => r.used_by || 'Not recorded', (v) => v],
  project: [(r) => r.project || '', (v) => v],
  division: [(r) => r.division_id || 'general', (v, r) => (v === 'general' ? 'General shop' : r?.division_name || 'Division')],
  subsystem: [(r) => r.subsystem_id || 'none', (v, r) => (v === 'none' ? 'Whole division' : r?.subsystem_name || 'Subsystem')],
};
const monthName = (m) => (/^\d{4}-\d\d$/.test(m) ? new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : m);

export async function renderInvReports(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return (el.innerHTML = missing);
  const query = ctx.params.query || new URLSearchParams();
  const presets = PRESETS(ctx.config);
  const from = query.has('from') ? query.get('from') : presets[1][1];
  const to = query.has('to') ? query.get('to') : presets[1][2];
  const [all, { items: stocked }] = await Promise.all([inv.usage(from || null, to || null), loadBase()]);
  const picks = Object.keys(PICKS).filter((k) => query.get(k));
  const rows = all.filter((r) => picks.every((k) => PICKS[k][0](r) === query.get(k)));
  const range = (extra = {}) => `#/inventory/reports?${new URLSearchParams({ from, to, ...extra })}`;
  const go = (extra) => `href="${esc(range(extra))}"${backTo('Reports')}`;
  const tree = rollup(rows);
  loadDivisionColors(supabase);
  const total = rows.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  const unknown = rows.filter((r) => !r.cost_known).length;
  const items = byItem(rows);
  const people = groupTotals(rows, (r) => r.used_by || 'Not recorded');
  const projects = groupTotals(rows.filter((r) => r.project), (r) => r.project);
  const months = byMonth(rows);
  const maxMonth = Math.max(1, ...months.map((m) => m.cost));

  const table = (head, body, cls = '') => `<div class="table-wrap"><table class="table${cls}" data-fit><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  const pie = pieHtml(tree.flatMap((d) => (d.id === 'general' ? [{ name: 'General shop', value: d.cost, href: range({ division: 'general' }) }]
    : [...d.subsystems.map((s) => ({ name: s.name, value: s.cost, href: range({ division: d.id, subsystem: s.id }) })),
      { name: `${d.name}, whole division`, value: d.whole.cost, href: range({ division: d.id, subsystem: 'none' }) }])), { label: 'Used', money: (n) => fmtMoney(n), attrs: backTo('Reports') });
  /** A subsystem on its own row, then the items it used under it. */
  const under = (name, id, cost, d, list) => (list.length ? `<tr class="is-main"><td data-label="Subsystem"><a class="os-go" ${go({ division: d.id, ...(id ? { subsystem: id } : {}) })}>${esc(name)}</a></td><td class="num"></td><td class="num" data-label="Cost"><strong>${fmtMoney(cost)}</strong></td></tr>` : '')
    + list.map((it) => `<tr class="is-sub"><td data-label="Item">${it.item_id ? `<a href="${itemHref(it.item_id)}">${esc(it.name)}</a>` : esc(it.name)}</td>
        <td class="num" data-label="Used">${esc(fmtNum(it.qty))} ${esc(it.unit)}</td><td class="num" data-label="Cost">${fmtMoney(it.cost)}</td></tr>`).join('');
  el.innerHTML = `${header('Reports', 'What the shop used, and who for. Costs are estimates from each item\'s unit cost.',
    '<button type="button" class="btn" data-download>Download Excel</button>')}
    <form class="toolbar inv-filters" data-range>
      ${presets.map(([l, f, t]) => `<a class="chip ${f === from && t === to ? 'is-active' : ''}" href="#/inventory/reports?from=${f}&to=${t}">${esc(l)}</a>`).join('')}
      <label class="inline-field">From <input type="date" name="from" value="${esc(from)}"></label>
      <label class="inline-field">To <input type="date" name="to" value="${esc(to)}"></label>
      <button class="btn" type="submit">Show</button>
    </form>
    <div class="fin-tiles">
      <div class="fin-tile"><span class="fin-tile-label">Used</span><strong>${fmtMoney(total)}</strong><span class="muted small">${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}${unknown ? `, ${unknown} without a cost` : ''}</span></div>
      <div class="fin-tile"><span class="fin-tile-label">Items</span><strong>${items.length}</strong></div>
      ${picks.length ? '' : `<div class="fin-tile" data-worth><span class="fin-tile-label">On the shelves now</span><strong>${fmtMoney(stockValue(stocked))}</strong><span class="muted small">from each item's unit cost</span></div>`}
      <div class="fin-tile"><span class="fin-tile-label">Divisions</span><strong>${tree.filter((d) => d.id !== 'general').length}</strong></div>
    </div>
    ${picks.length ? `<p class="os-linked">${picks.map((k) => `<span class="chip">${esc(PICKS[k][1](query.get(k), rows[0]))}</span>`).join('')}<a class="small" href="${esc(range())}">Show everything used</a></p>${usesHtml(rows, table)}` : rows.length ? `
    ${pie ? `<section class="card"><div class="card-head"><h2>Parts used by subsystem</h2><span class="muted small">Click one for its parts</span></div>${pie}</section>` : ''}
    <section class="card"><div class="card-head"><h2>By CE division and subsystem</h2></div>
      ${tree.map((d) => `<details class="inv-roll" ${tree.length <= 3 ? 'open' : ''}><summary>${d.id === 'general' ? '' : `${divisionDot(d.id)} `}<strong>${esc(d.name)}</strong> <span class="inv-roll-cost">${fmtMoney(d.cost)}</span>
          <span class="muted small">${d.lines} entr${d.lines === 1 ? 'y' : 'ies'}${d.costUnknown ? ' · some without a cost' : ''}</span></summary>
        ${table('<th>Subsystem and item</th><th class="num">Used</th><th class="num">Cost</th>',
          d.subsystems.map((s) => under(s.name, s.id, s.cost, d, s.items)).join('') + under(d.id === 'general' ? 'General shop' : 'Whole division', d.id === 'general' ? '' : 'none', d.whole.cost, d, d.whole.items), ' os-tree')}
        ${d.id === 'general' ? '' : `<p class="small"><a ${go({ division: d.id })}>Everything ${esc(d.name)} used</a></p>`}
      </details>`).join('')}</section>
    <div class="two-col">
      <section class="card"><div class="card-head"><h2>Most used</h2></div>
        ${table('<th>Item</th><th class="num">Used</th><th class="num">Cost</th>', items.slice(0, 15).map((it) => `<tr><td data-label="Item">${it.item_id ? `<a href="${itemHref(it.item_id)}">${esc(it.name)}</a>` : esc(it.name)}</td><td class="num" data-label="Used">${esc(fmtNum(it.qty))} ${esc(it.unit)}</td><td class="num" data-label="Cost">${fmtMoney(it.cost)}</td></tr>`).join(''))}</section>
      <section class="card"><div class="card-head"><h2>By month</h2></div>
        <ul class="plain-list inv-bars">${months.map((m) => `<li>${m.lines ? `<a ${go({ month: m.month })}>` : '<a>'}<span class="inv-bar-label">${esc(m.month)}</span><span class="inv-bar" style="--w:${(m.cost / maxMonth) * 100}%"></span><span class="num">${fmtMoney(m.cost)}</span></a></li>`).join('')}</ul></section>
    </div>
    <div class="two-col">
      <section class="card"><div class="card-head"><h2>By person</h2></div>
        ${table('<th>Who</th><th class="num">Entries</th><th class="num">Cost</th>', people.map((p) => `<tr><td data-label="Who"><a class="os-go" ${go({ person: p.key })}>${esc(p.key)}</a></td><td class="num" data-label="Entries">${p.lines}</td><td class="num" data-label="Cost">${fmtMoney(p.cost)}</td></tr>`).join(''))}</section>
      <section class="card"><div class="card-head"><h2>By purpose</h2></div>
        ${projects.length ? table('<th>Purpose</th><th class="num">Entries</th><th class="num">Cost</th>', projects.map((p) => `<tr><td data-label="Purpose"><a class="os-go" ${go({ project: p.key })}>${esc(p.key)}</a></td><td class="num" data-label="Entries">${p.lines}</td><td class="num" data-label="Cost">${fmtMoney(p.cost)}</td></tr>`).join('')) : '<p class="empty">Nobody wrote what it was for.</p>'}</section>
    </div>` : '<p class="empty">Nothing was used in this period.</p>'}`;

  bindPie(el);
  el.querySelector('[data-range]').addEventListener('submit', (e) => {
    e.preventDefault();
    location.hash = `#/inventory/reports?${new URLSearchParams({ from: e.target.from.value, to: e.target.to.value, ...Object.fromEntries(picks.map((k) => [k, query.get(k)])) })}`;
  });
  el.querySelector('[data-download]').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await downloadWorkbook(`inventory-usage-${fileDate()}.xlsx`, usageSheets(rows));
    } finally {
      e.target.disabled = false;
    }
  });
}

/** The uses behind one number, newest month first: which part, how many, who used it and what for. */
function usesHtml(rows, table) {
  if (!rows.length) return '<p class="empty">Nothing was used here in this period.</p>';
  const sorted = [...rows].sort((a, b) => b.month.localeCompare(a.month) || (Number(b.cost) || 0) - (Number(a.cost) || 0));
  return `<section class="card" data-uses>${table('<th>Month</th><th>Item</th><th class="num">Used</th><th class="num">Cost</th><th>Who</th><th>For</th>', sorted.map((r) => `<tr>
    <td data-label="Month">${esc(monthName(r.month))}</td><td class="cell-primary" data-label="Item">${r.item_id ? `<a href="${itemHref(r.item_id)}">${esc(r.item_name)}</a>` : esc(r.item_name)}</td>
    <td class="num" data-label="Used">${esc(fmtNum(r.qty))} ${esc(r.unit)}</td><td class="num" data-label="Cost">${r.cost_known === false ? '<span class="muted">Not known</span>' : fmtMoney(r.cost)}</td>
    <td data-label="Who">${r.used_by ? `${face(r.used_by, { alone: false })} ${esc(r.used_by)}` : 'Not recorded'}</td><td data-label="For">${esc([[r.division_name, r.subsystem_name].filter(Boolean).join(' · ') || 'General shop', r.project].filter(Boolean).join(', '))}</td></tr>`).join(''), ' stack-mobile request-cards')}</section>`;
}
