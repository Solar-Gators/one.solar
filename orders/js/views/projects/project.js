/**
 * Projects: one project's pages (Summary, List, Board, Backlog, Timeline, Calendar, Documents, Settings) and the
 * same List / Board / Timeline / Calendar across every project I can see. Each page gets a "scope":
 *   { b, project, cfg, cfgOf(item), statuses, types, fields, projectIds, rerender, params, base }
 * so one view works for one project or for all of them.
 */
import { esc, fmtDate, fmtDateTime, takeFlash, fmtMoney, askText, softReads } from '../../ui.js';
import { todayISO } from '../../projects/schedule.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { pm } from '../../projects/api.js';
import { progressOf, attention } from '../../projects/core.js';
import { needsDatabase, loadBase, loadConfig, shapesFor, header, projectTop, projectHref, itemHref, personName, avatar, can, rich, createItemDialog, statusChip, dueChip, attempt, invalidate, infoTip } from './kit.js';
import { progressBar } from './projects.js';
import { renderList, showCounts } from './list.js';
import { updateCard, bindUpdateCard } from './updates.js';
import { alumniShareCard, bindAlumniShare } from './alumni.js';
import { renderBoard } from './board.js';
import { cycleSwitch, bindCycleSwitch, carFilter } from './cycles.js';
import { bindPeekLinks, openPeek } from '../../peek.js';
import { from } from '../../wayBack.js';

/**
 * W1: on the views that list work, an item opens in a panel over the view instead of a new page (Esc closes it).
 * The address gets ?item=KEY while it's open, so the link can be sent; opening that link opens the panel again.
 */
const PEEK_TABS = ['list', 'board', 'backlog', 'timeline', 'calendar', 'boards'];
function peekItems(body, ctx, base) {
  const share = (href) => {
    const key = href ? decodeURIComponent(href.split('/').pop()) : '';
    const q = new URLSearchParams(ctx.params.query || '');
    if (key) q.set('item', key);
    else q.delete('item');
    return `${base}${q.toString() ? `?${q}` : ''}`;
  };
  const opts = { ctx: { config: ctx.config, rerender: ctx.rerender }, share };
  bindPeekLinks(body, opts);
  const key = ctx.params.query?.get('item');
  if (key) openPeek(body, itemHref(key), opts);
}

const lazy = {
  backlog: () => import('./backlog.js').then((m) => m.renderBacklog),
  timeline: () => import('./timeline.js').then((m) => m.renderTimeline),
  calendar: () => import('./calendar.js').then((m) => m.renderCalendar),
  docs: () => import('./docs.js').then((m) => m.renderDocs),
  files: () => import('./spFiles.js').then((m) => m.renderSpaceFiles),
  settings: () => import('./settings.js').then((m) => m.renderSettings),
};

export async function renderProject(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return void (el.innerHTML = missing);
  const [key, tab = '', sub = '', sub2 = ''] = ctx.params.parts;
  const b = await loadBase();
  const project = b.projectByKey.get(key.toUpperCase());
  if (!project) {
    el.innerHTML = `<section class="card no-access"><h1>No space "${esc(key)}"</h1><p>It doesn't exist, or it's private and you haven't been added to it.</p>
      <div class="form-actions"><a class="btn btn-primary" href="#/projects/all">All spaces</a></div></section>`;
    return;
  }
  const cfg = await loadConfig(b, project.id);
  const scope = { b, project, cfg, cfgOf: () => cfg, statuses: cfg.statuses, types: cfg.types, fields: cfg.fields, projectIds: [project.id],
    rerender: ctx.rerender, params: { ...ctx.params, sub, sub2 }, base: projectHref(project.key, tab), only: carFilter(b) };
  const newBtn = can(b, project.id, 'create') && !project.archived_at ? '<button type="button" class="btn btn-primary" data-new-item>+ New item</button>' : '';
  // 074: a space lasts across cars; the switcher picks which car's work shows (not on Settings, Documents or Files)
  el.innerHTML = `${takeFlash()}${projectTop(b, project, tab, newBtn)}${['settings', 'docs', 'files'].includes(tab) ? '' : cycleSwitch(b)}<div data-body></div>`;
  bindCycleSwitch(el, b, ctx.rerender);
  el.querySelector('[data-new-item]')?.addEventListener('click', async () => {
    const item = await createItemDialog(b, cfg);
    if (item) ctx.rerender();
  });
  const body = el.querySelector('[data-body]');
  if (PEEK_TABS.includes(tab)) peekItems(body, ctx, scope.base);
  if (tab === '') return summary(body, scope);
  if (tab === 'list') return renderList(body, scope);
  if (tab === 'board') return renderBoard(body, scope);
  if (lazy[tab]) return (await lazy[tab]())(body, scope);
  location.hash = projectHref(project.key);
}

/** List, Boards, Timeline and Calendar over every project I can see. */
export async function renderAcross(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return void (el.innerHTML = missing);
  const which = ctx.params.parts[0];
  const b = await loadBase();
  // 063: the car cycles chosen at the top (this car, the next, both, everything)
  const projectIds = b.projects.filter((p) => !p.archived_at).map((p) => p.id);   // 074: every space; the car filters the work
  const shapes = await shapesFor(b, projectIds);
  const scope = { b, project: null, cfg: null, cfgOf: shapes.cfgOf, statuses: shapes.all.statuses, types: shapes.all.types, fields: [], projectIds,
    rerender: ctx.rerender, params: ctx.params, base: `#/projects/${which}`, only: carFilter(b) };
  const titles = { boards: ['Boards', 'Boards across spaces: statuses with the same name share a column.'], timeline: ['Timeline', 'Every space on one timeline, with the dependencies between them.'],
    calendar: ['Calendar', 'Deadlines, milestones and space events.'], list: ['All work', 'Search every item you can see.'] };
  el.innerHTML = `${takeFlash()}${header(titles[which][0], titles[which][1])}${cycleSwitch(b)}<div data-body></div>`;
  bindCycleSwitch(el, b, ctx.rerender);
  const body = el.querySelector('[data-body]');
  if (!projectIds.length) return void (body.innerHTML = `<div class="empty"><p><strong>No spaces yet.</strong></p><p><a class="btn btn-primary" href="#/projects/all">Spaces</a></p></div>`);
  if (PEEK_TABS.includes(which)) peekItems(body, ctx, `#/projects/${which}`);
  if (which === 'list') return renderList(body, scope);
  if (which === 'boards') return renderBoard(body, scope);
  return (await lazy[which]())(body, scope);
}

/** A project's front page: how it's doing (three ways, each explained), what's coming, who's in it, what just happened. */
async function summary(el, { b, project, cfg, rerender, only }) {
  const load = softReads();
  const [rollup, upcoming, events, docs, alumniCard, spend, late, whole] = await Promise.all([
    pm.rollup(), pm.search({ project: project.id, filter: { all: [{ f: 'category', op: 'ne', v: 'done' }, { any: [{ f: 'milestone' }, { f: 'due', op: 'within', v: 14 }, { f: 'overdue' }] }] }, sort: 'due', limit: 12 }),
    pm.events({ projectIds: [project.id], limit: 15 }), load(pm.resources(project.id), [], 'the links'),
    project.archived_at ? '' : alumniShareCard({ projectId: project.id, mayEdit: can(b, project.id, 'edit'), what: 'this space', heading: 'h2', compact: true }),
    load(pm.projectSpend(project.id), null, 'what it spent'),   // 060
    load(pm.orderWarnings(project.id), [], 'late orders'),   // 061
    project.subsystem_id ? load(pm.subsystemSpend(project.id), null, "the subsystem's orders") : null,   // 097
  ]);
  const [week, tops, updates, now] = await Promise.all([weekNumbers(project, only), load(topProgress(project, cfg), '', 'progress by top-level item'), load(pm.spaceUpdates(project.id), [], 'its updates'),
    showCounts(['open', 'doing', 'done', 'overdue', 'blocked', 'noowner'], { project: project.id, cars: only }).catch(() => null)]);
  const keyOf = new Map((await pm.itemsByIds([...new Set(events.map((e) => e.item_id).filter(Boolean))])).map((i) => [i.id, i.key]));
  const groups = rollup.groups.filter((g) => g.project_id === project.id);
  const p = progressOf(groups);
  const why = attention(p);
  const metric = (label, m) => `<div class="pm-metric" title="${esc(m.how)}"><strong>${m.value === null ? '—' : `${m.value}%`}</strong><span>${esc(label)}</span></div>`;
  // W6: four 7-day numbers at the top, each opening the List with those items (like Jira's summary)
  const tile = (n, label, when, show) => `<a class="pm-tile" href="${projectHref(project.key, 'list')}?show=${show}"><strong>${n ?? '—'}</strong><span>${label}</span><small>${when}</small></a>`;
  const bySub = [...new Map(groups.map((g) => [g.subsystem_id || g.division_id || '', null])).keys()].map((id) => {
    const rows = groups.filter((g) => (g.subsystem_id || g.division_id || '') === id);
    return [b.subsystemById.get(id)?.name || b.divisionById.get(id)?.name || 'No subsystem', progressOf(rows)];
  });
  // 101: each number opens the List it counts (for the car chosen at the top, like the List)
  const num = (n, label, show, late) => `<a href="${projectHref(project.key, 'list')}?show=${show}" class="${late && n ? 'is-late' : ''}"><strong>${n}</strong> ${label}</a>`;
  const roleName = (m) => cfg.roles.find((r) => r.id === m.role_id)?.name || '';
  el.innerHTML = `${load.note()}<div class="pm-summary">
    ${updateCard(b, project, updates)}
    <div class="pm-tiles pm-wide" role="list">${tile(week.finished, 'finished', 'in the last 7 days', 'finished')}${tile(week.changed, 'changed', 'in the last 7 days', 'changed')}${tile(week.created, 'added', 'in the last 7 days', 'added')}${tile(week.due.total, 'due soon', 'in the next 7 days', 'due')}</div>
    <section class="card"><h2>How it's going ${infoTip('Three ways of measuring the same space. They rarely agree: finishing many small items moves the first, finishing the big ones moves the second, and only reaching milestones moves the third. By items: items finished ÷ all items. By effort: estimated hours finished ÷ all estimated hours. By milestones: milestones reached ÷ all milestones. Point at a number to see its figures.')}</h2>
      ${why.length ? `<div class="alert alert-info pm-attention-box">⚠ May need someone to step in: ${esc(why.join('; '))}.</div>` : ''}
      ${progressBar(p)}
      <div class="pm-nums">${num(now?.open ?? p.total - p.done, 'open', 'open')}${num(now?.doing ?? p.doing, 'in progress', 'doing')}${num(now?.done ?? p.done, 'done', 'done')}
        ${num(now?.overdue ?? p.overdue, 'overdue', 'overdue', true)}${num(now?.blocked ?? p.blocked, 'blocked', 'blocked', true)}${num(now?.noowner ?? p.unassigned, 'without an owner', 'noowner')}</div>
      <div class="pm-metrics">${metric('by items', p.byCount)}${metric('by effort', p.byEffort)}${metric('by milestones', p.byMilestones)}</div>
      <p class="muted small pm-docs-line">${docs.length ? `${docs.length} linked document${docs.length === 1 ? '' : 's'}` : 'No documents linked yet'} · <a href="${projectHref(project.key, 'docs')}">Document library</a></p>
    </section>
    <section class="card"><h2>Coming up</h2>
      ${upcoming.items.length ? comingHtml(upcoming.items, (i) => `<li><a href="${itemHref(i.key)}">${esc(i.title)}</a> ${statusChip(cfg.statusById.get(i.status_id))} ${dueChip(i)} ${avatar(b, i.owner_id)}</li>`)
        : '<p class="muted">No milestones or deadlines in the next two weeks, and nothing overdue.</p>'}
      <p><a href="${projectHref(project.key, 'timeline')}">Timeline</a> · <a href="${projectHref(project.key, 'calendar')}">Calendar</a></p>
    </section>
    ${progressCard(tops, bySub)}
    ${project.description ? `<section class="card"><h2>About</h2><div class="pm-rich rt-text">${rich(project.description)}</div></section>` : ''}
    <section class="card"><h2>People</h2>
      <p class="muted small">${project.lead_id ? `Project manager: ${esc(personName(b, project.lead_id))}. ` : ''}${project.visibility === 'team'
        ? `Everyone on the team can see this space${project.team_role_id ? ` as ${esc(cfg.roles.find((r) => r.id === project.team_role_id)?.name || 'a viewer')}` : ''}.` : 'Only these people can see this space.'}</p>
      <ul class="pm-mini">${cfg.members.map((m) => `<li>${avatar(b, m.user_id)} ${esc(personName(b, m.user_id))} <span class="muted">${esc(roleName(m))}</span></li>`).join('')}</ul>
      ${can(b, project.id, 'members') ? `<p><a href="${projectHref(project.key, 'settings/people')}">Add people or change roles</a></p>` : ''}
    </section>
    ${spendCard(b, project, spend, late, whole)}
    ${alumniCard}
    <section class="card pm-wide"><h2>Latest</h2>
      ${events.length ? `<ul class="pm-activity">${events.map((e) => `<li><span class="muted small">${esc(fmtDateTime(e.created_at))}</span> <strong>${esc(e.actor_name || 'one.solar')}</strong> ${esc(e.summary)}${keyOf.get(e.item_id) && !e.summary.includes(keyOf.get(e.item_id)) ? ` <a href="${itemHref(keyOf.get(e.item_id))}">${esc(keyOf.get(e.item_id))}</a>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Nothing has happened yet.</p>'}
    </section></div>`;
  bindUpdateCard(el, project, updates, rerender);
  bindAlumniShare(el, { projectId: project.id, done: () => rerender() });
  // C6: one Progress card, by epic or by subsystem
  el.querySelectorAll('[data-prog-tab]').forEach((t) => (t.onclick = () => {
    progressTab = t.dataset.progTab;
    el.querySelectorAll('[data-prog-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === t)));
    el.querySelectorAll('[data-prog-pane]').forEach((p) => (p.hidden = p.dataset.progPane !== progressTab));
  }));
  el.querySelector('[data-project-budget]')?.addEventListener('click', async () => {
    const dollars = (t) => Number(t.replace(/[$,\s]/g, ''));
    const v = await askText({ title: 'Space budget', label: 'Budget ($)', placeholder: '1500', required: false, ok: 'Save', value: project.settings?.budget ?? '',
      hint: 'What this space may spend on Orders. Leave it empty for none. Shown next to what its linked requests cost.',
      check: (t) => (dollars(t) >= 0 ? '' : 'Enter a dollar amount, or leave it empty.') });
    if (v === null) return;
    const n = v === '' ? null : dollars(v);
    if (await attempt(() => pm.saveProject(project.id, { settings: { budget: n } }), 'Budget saved.')) (invalidate(), rerender());
  });
  el.querySelector('[data-order-lead]')?.addEventListener('click', async () => {
    const v = await askText({ title: 'Warn about orders', label: 'Days before an item starts', placeholder: '7', required: false, ok: 'Save', value: project.settings?.order_lead_days ?? 7,
      hint: "An item linked to an Orders request that isn't ordered yet is a warning this many days before it starts, and its owner and the project manager are told.",
      check: (t) => (Number.isInteger(Number(t)) && Number(t) >= 0 && Number(t) <= 365 ? '' : 'Enter a whole number of days, 0 to 365.') });
    if (v === null) return;
    const n = v.trim() === '' ? 7 : Number(v);
    if (await attempt(() => pm.saveProject(project.id, { settings: { order_lead_days: n } }), 'Saved.')) (invalidate(), rerender());
  });
}

/**
 * 060: Orders & budget. The Orders requests linked to this project's items (on each item, "Parts & orders"),
 * added up: spent (ordered or received), committed (approved, not ordered yet) and waiting (submitted), next to
 * the project's own budget.
 */
function spendCard(b, project, spend, late = [], whole = null) {
  if (!spend) return '';
  const sum = (sts) => spend.filter((r) => sts.includes(r.status)).reduce((s, r) => s + (Number(r.total) || 0), 0);
  const spent = sum(['Ordered', 'Received']);
  const committed = sum(['Approved']);
  const waiting = sum(['Submitted']);
  const budget = project.settings?.budget ?? null;
  const left = budget === null ? null : budget - spent - committed;
  const mayEdit = can(b, project.id, 'configure');
  // each amount opens the requests it adds up (Orders)
  const orders = (q, n, word) => (n ? `<a href="${esc(appUrl(`orders/#/requests?${new URLSearchParams(q)}`))}"${from(project.name)}>${word}</a>` : `<span>${word}</span>`);
  const part = (st, sts, word) => {
    const rows = spend.filter((r) => sts.includes(r.status));
    return orders({ status: st, numbers: rows.map((r) => r.number).join(','), space: project.name }, rows.length && rows.length <= 100, `<strong>${esc(fmtMoney(sum(sts)))}</strong> ${word}`);
  };
  const team = (st, v, word) => orders({ status: st, subsystem_id: project.subsystem_id, season: whole.season }, v > 0, `<strong>${esc(fmtMoney(v))}</strong> ${word}`);
  const all = whole?.count
    ? `<p class="pm-spend-head"><strong>All of ${esc(whole.name)}'s orders in ${esc(whole.season)}</strong> <span class="muted small">${whole.count} request${whole.count === 1 ? '' : 's'}, linked to an item here or not</span></p>
      <div class="pm-nums">${team('@spent', whole.spent, 'spent')}${team('Approved', whole.committed, 'committed')}${team('Submitted', whole.waiting, 'waiting for approval')}</div>` : '';
  if (!spend.length && budget === null && !mayEdit && !late.length && !all) return '';
  if (!spend.length && budget === null && !late.length && !all) {
    return `<section class="card pm-oneline"><h2>Orders &amp; budget</h2><span class="muted small">No Orders requests linked and no budget set.</span>
      <button type="button" class="btn btn-sm btn-ghost" data-project-budget>Set budget…</button></section>`;
  }
  return `<section class="card"><h2>Orders &amp; budget</h2>
    ${late.length ? `<div class="alert alert-warning"><strong>Not ordered in time:</strong><ul class="pm-mini">${late.map((w) => `<li><a href="${itemHref(w.key)}">${esc(w.key)}</a> ${esc(w.title)} ${w.start < todayISO() ? 'started' : 'starts'} ${esc(fmtDate(w.start))}; <a href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(w.number)}`))}">${esc(w.number)}</a> is ${esc(w.status)}.</li>`).join('')}</ul></div>` : ''}
    ${all}${all ? '<p class="pm-spend-head"><strong>Linked to items in this space</strong></p>' : ''}
    <div class="pm-nums">${part('@spent', ['Ordered', 'Received'], 'spent')}${part('Approved', ['Approved'], 'committed')}${part('Submitted', ['Submitted'], 'waiting for approval')}</div>
    <p>${budget === null ? '<span class="muted">No space budget set.</span>'
      : `Budget <strong>${esc(fmtMoney(budget))}</strong> · <span class="${left < 0 ? 'is-late' : ''}">${left < 0 ? `${esc(fmtMoney(-left))} over` : `${esc(fmtMoney(left))} left`}</span>`}
      ${mayEdit ? ' <button type="button" class="btn btn-sm btn-ghost" data-project-budget>Set budget…</button>' : ''}</p>
    <p class="muted small">Orders not placed are flagged ${esc(String(project.settings?.order_lead_days ?? 7))} days before their item starts.${mayEdit ? ' <button type="button" class="btn btn-sm btn-ghost" data-order-lead>Change…</button>' : ''}</p>
    ${spend.length ? `<ul class="pm-mini">${spend.slice(0, 12).map((r) => `<li><a href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(r.number)}`))}">${esc(r.number)}</a> ${esc(r.title)} <span class="muted small">${esc(r.status)} · ${esc(fmtMoney(r.total))} · ${r.items.map((k) => `<a href="${itemHref(k)}">${esc(k)}</a>`).join(', ')}</span></li>`).join('')}</ul>${spend.length > 12 ? `<p class="muted small">and ${spend.length - 12} more.</p>` : ''}`
      : '<p class="muted small">No Orders requests linked yet. Link them on an item, under "Parts &amp; orders".</p>'}
  </section>`;
}

/** What's ahead first; what's already late under its own heading, so "Coming up" isn't mostly the past. */
function comingHtml(items, row) {
  const late = items.filter((i) => i.due_date && i.due_date < todayISO());
  const ahead = items.filter((i) => !late.includes(i));
  const list = (rows) => `<ul class="pm-mini">${rows.map(row).join('')}</ul>`;
  return `${ahead.length ? list(ahead) : '<p class="muted">Nothing in the next two weeks.</p>'}${late.length ? `<h3>Already late</h3>${list(late)}` : ''}`;
}

/** The last and next 7 days, in numbers (like Jira's summary cards), shown at the top of "Coming up". */
async function weekNumbers(project, cars) {
  const n = (filter) => pm.search({ project: project.id, cars, filter, limit: 1 }).then((r) => r.total, () => null);
  const [finished, changed, created, due] = await Promise.all([
    n({ f: 'completed', op: 'last', v: 7 }), n({ f: 'updated', op: 'last', v: 7 }), n({ f: 'created', op: 'last', v: 7 }),
    pm.search({ project: project.id, cars, filter: { all: [{ f: 'category', op: 'ne', v: 'done' }, { f: 'due', op: 'within', v: 7 }] }, sort: 'due', limit: 8 }).catch(() => ({ items: [], total: null })),   // null shows as —
  ]);
  return { finished, changed, created, due };
}

/** The top-level items (epics, or whatever level 0 is called here) and how much of what's under each is done. */
async function topProgress(project, cfg) {
  const top = cfg.types.filter((t) => t.level === 0 && !t.archived_at);
  if (!top.length) return '';
  const parents = (await pm.search({ project: project.id, filter: { f: 'type', op: 'in', v: top.map((t) => t.id) }, sort: 'rank', limit: 30 })).items;
  if (!parents.length) return '';
  const kids = (await pm.search({ project: project.id, filter: { f: 'parent', op: 'in', v: parents.map((p) => p.id) }, limit: 500 })).items;
  const name = top.length === 1 ? top[0].name : 'Top-level item';
  const rows = parents.map((p) => {
    const under = kids.filter((k) => k.parent_id === p.id);
    const done = under.filter((k) => k.category === 'done').length;
    const pct = under.length ? Math.round((done / under.length) * 100) : null;
    return `<tr><td><a href="${itemHref(p.key)}">${esc(p.key)}</a> ${esc(p.title)}</td>
      <td class="pm-bar-cell">${pct === null ? '<span class="muted small">nothing under it yet</span>' : `<progress max="100" value="${pct}" aria-label="${pct}% done"></progress>`}</td>
      <td class="pm-nowrap">${under.length ? `${done}/${under.length} done` : ''}${p.category === 'done' ? ' <span class="chip-tone tone-green">Done</span>' : ''}</td></tr>`;
  });
  return { name, rows: rows.join('') };
}

/** C6: progress by top-level item (epic) and by subsystem in one card, with a switch when there are both. */
let progressTab = 'top';
function progressCard(tops, bySub) {
  const sub = bySub.length > 1 ? bySub.map(([name, s]) => `<tr><td>${esc(name)}</td><td class="pm-bar-cell">${progressBar(s)}</td><td>${s.total - s.done} open${s.overdue ? `, <span class="is-late">${s.overdue} overdue</span>` : ''}</td></tr>`).join('') : '';
  if (!tops && !sub) return '';
  const tab = !tops ? 'sub' : !sub ? 'top' : progressTab;
  const both = tops && sub;
  return `<section class="card"><h2>Progress ${infoTip(`${tops ? `By ${esc(tops.name.toLowerCase())}: how many of the items directly under each one are done. ` : ''}${sub ? 'By subsystem: done, in progress and open items in each subsystem.' : ''}`)}</h2>
    ${both ? `<span role="tablist" class="pm-seg pm-prog-tabs"><button type="button" role="tab" data-prog-tab="top" aria-selected="${tab === 'top'}">By ${esc(tops.name.toLowerCase())}</button><button type="button" role="tab" data-prog-tab="sub" aria-selected="${tab === 'sub'}">By subsystem</button></span>` : ''}
    ${tops ? `<table class="table pm-table" data-prog-pane="top" ${tab === 'top' ? '' : 'hidden'}><tbody>${tops.rows}</tbody></table>` : ''}
    ${sub ? `<table class="table pm-table" data-prog-pane="sub" ${tab === 'sub' ? '' : 'hidden'}><tbody>${sub}</tbody></table>` : ''}</section>`;
}
