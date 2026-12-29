/**
 * A Space's Overview: how it stands, in sentences that open the items they count, then what's coming, the big pieces, who's in it
 * and its money. Every number follows the car chosen at the top.
 */
import { esc, fmtDate, fmtDateTime, fmtMoney, askText, softReads } from '../../ui.js';
import { todayISO } from '../../projects/schedule.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { pm } from '../../projects/api.js';
import { relDay } from '../../projects/core.js';
import { projectHref, itemHref, personName, avatar, can, rich, dueChip, attempt, invalidate } from './kit.js';
import { progressBar } from './projects.js';
import { updateCard, bindUpdateCard } from './updates.js';
import { quickCounts } from './quickFilters.js';
import { alumniShareCard, bindAlumniShare } from './alumni.js';
import { from } from '../../wayBack.js';

const COMING = 5;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function renderOverview(el, scope) {
  const { b, project, cfg, rerender, only } = scope;
  const load = softReads();
  const [{ items: all }, counts, updates, people, events, alumniCard, spend, late, whole] = await Promise.all([
    pm.searchAll({ project: project.id, cars: only, sort: 'rank' }, 3000), quickCounts(scope),
    load(pm.spaceUpdates(project.id), [], 'its updates'), project.subsystem_id ? load(pm.subsystemPeople(project.subsystem_id), [], 'who is in the subsystem') : [], pm.events({ projectIds: [project.id], limit: 15 }),
    project.archived_at ? '' : alumniShareCard({ projectId: project.id, mayEdit: can(b, project.id, 'edit'), what: 'this Space', heading: 'h2', compact: true }),
    load(pm.projectSpend(project.id), null, 'what it spent'),   // 060
    load(pm.orderWarnings(project.id), [], 'late orders'),   // 061
    project.subsystem_id ? load(pm.subsystemSpend(project.id), null, "the subsystem's orders") : null,   // 097
  ]);
  const keyOf = new Map((await pm.itemsByIds([...new Set(events.map((e) => e.item_id).filter(Boolean))])).map((i) => [i.id, i.key]));
  const roleName = (m) => cfg.roles.find((r) => r.id === m.role_id)?.name || '';
  const latest = events.map((e) => `<li><span class="muted small">${esc(fmtDateTime(e.created_at))}</span> <strong>${esc(e.actor_name || 'one.solar')}</strong> ${esc(e.summary)}${keyOf.get(e.item_id) && !e.summary.includes(keyOf.get(e.item_id)) ? ` <a href="${itemHref(keyOf.get(e.item_id))}">${esc(keyOf.get(e.item_id))}</a>` : ''}</li>`);
  const added = new Set(cfg.members.map((m) => m.user_id));
  const crew = project.subsystem_id ? people.filter((x) => !added.has(x.user_id) && b.personById.get(x.user_id)) : [];

  el.innerHTML = `${load.note()}<div class="pm-summary">
    ${updateCard(b, project, updates)}
    ${standing(scope, all, counts)}
    ${comingUp(b, project, all)}
    ${bigPieces(b, cfg, all)}
    <section class="card"><h2>People</h2>
      <ul class="pm-mini">${project.lead_id ? `<li>${avatar(b, project.lead_id)} ${esc(personName(b, project.lead_id))} <span class="muted">Space lead</span></li>` : ''}
        ${cfg.members.filter((m) => m.user_id !== project.lead_id).map((m) => `<li>${avatar(b, m.user_id)} ${esc(personName(b, m.user_id))} <span class="muted">${esc(roleName(m))}</span></li>`).join('')}
        ${crew.filter((x) => x.user_id !== project.lead_id).map((x) => `<li>${avatar(b, x.user_id)} ${esc(personName(b, x.user_id))} <span class="muted">${x.leads ? 'Subsystem lead' : 'In the subsystem'}</span></li>`).join('')}</ul>
      <p class="muted small">${project.visibility === 'team' ? 'Everyone on the team can see this Space.' : 'Only the people here can see this Space.'}${can(b, project.id, 'members') ? ` <a href="${projectHref(project.key, 'settings/people')}">Add people or change roles</a>` : ''}</p>
    </section>
    ${spendCard(b, project, spend, late, whole)}
    ${alumniCard}
    ${project.description.includes('\n') || project.description.length > 160 || project.description.includes('](picture:') ? `<section class="card"><h2>About</h2><div class="pm-rich rt-text">${rich(project.description, `space:${project.id}`)}</div></section>` : ''}
    <details class="card pm-wide pm-latest"><summary><strong>What changed lately</strong></summary>
      ${latest.length ? `<ul class="pm-activity">${latest.join('')}</ul>` : '<p class="muted">Nothing has happened yet.</p>'}</details></div>`;

  bindUpdateCard(el, project, updates, rerender);
  bindAlumniShare(el, { projectId: project.id, done: () => rerender() });
  bindMoney(el, project, rerender);
}

/** How it stands: a sentence for each thing that needs someone, each one a link to exactly those items. */
function standing({ project, cfg }, all, counts) {
  const list = (q) => `${projectHref(project.key, 'list')}?${q}`;
  const today = todayISO();
  const day = (n) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const open = all.filter((i) => i.category !== 'done');
  const done = all.length - open.length;
  const doing = open.filter((i) => i.category === 'doing').length;
  const oldest = open.filter((i) => i.due_date && i.due_date < today).sort((x, y) => (x.due_date < y.due_date ? -1 : 1))[0];
  const stuck = open.filter((i) => i.blocked);
  const week = (k) => all.filter((i) => i[k] && String(i[k]).slice(0, 10) > day(-7)).length;
  const [finished, added] = [week('completed_at'), week('created_at')];
  const say = (href, strong, rest, tone = '') => `<li class="${tone}"><a href="${href}"><strong>${strong}</strong>${rest ? ` <span>${rest}</span>` : ''}</a></li>`;
  const lines = [
    counts.late && say(list('quick=late'), `${plural(counts.late, 'item is', 'items are')} late.`, oldest ? `The oldest, ${esc(oldest.title)}, was due ${esc(relDay(oldest.due_date))}.` : '', 'is-bad'),
    counts.blocked && say(list('quick=blocked'), `${plural(counts.blocked, 'item is', 'items are')} blocked.`, stuck.length === 1 ? `${esc(stuck[0].title)}${stuck[0].blocked_reason ? `: ${esc(stuck[0].blocked_reason)}` : ''}` : '', 'is-bad'),
    counts.noowner && say(list('quick=noowner'), `${plural(counts.noowner, 'item has', 'items have')} no owner.`, ''),
    counts.week && say(list('quick=week'), `${plural(counts.week, 'item is', 'items are')} due in the next 7 days.`, ''),
  ].filter(Boolean);
  if (!all.length) return `<section class="card"><h2>How it stands</h2><p>Nothing has been added yet. <a href="${projectHref(project.key, 'board')}">Add the first item on the Board</a>.</p></section>`;
  // the same work counted by its hours and by its milestones
  const sum = (rows) => rows.reduce((s, i) => s + (Number(i.estimate_hours) || 0), 0);
  const hours = sum(all);
  const reached = all.filter((i) => i.category === 'done' && cfg.typeById.get(i.type_id)?.is_milestone).length;
  const other = [hours && `${Math.round((sum(all.filter((i) => i.category === 'done')) / hours) * 100)}% of the estimated hours`, reached && plural(reached, 'milestone')].filter(Boolean).join(' and ');
  return `<section class="card pm-stand"><h2>How it stands</h2>
    <p class="pm-stand-top"><a href="${list('show=done')}">${done} of ${plural(all.length, 'item')} done</a>, <a href="${list('show=doing')}">${doing} in progress</a>, <a href="${list('show=open')}">${open.length} still open</a>.</p>
    ${progressBar({ total: all.length, done, doing, todo: open.length - doing })}
    <ul class="pm-say">${lines.join('') || '<li class="is-good"><strong>Nothing is late, blocked or without an owner.</strong></li>'}</ul>
    <p class="muted small">In the last 7 days: <a href="${list('show=finished')}">${finished} finished</a>, <a href="${list('show=added')}">${added} added</a>, <a href="${list('show=changed')}">what changed</a>.${other ? ` Done so far: ${other}.` : ''}</p></section>`;
}

/** The next few dates. What's already late has its own sentence above. */
function comingUp(b, project, all) {
  const today = todayISO();
  const next = all.filter((i) => i.category !== 'done' && i.due_date && i.due_date >= today).sort((x, y) => (x.due_date < y.due_date ? -1 : 1));
  return `<section class="card"><h2>Coming up</h2>
    ${next.length ? `<ul class="pm-mini pm-next">${next.slice(0, COMING).map((i) => `<li><a href="${itemHref(i.key)}">${esc(i.title)}</a> ${dueChip(i)} ${avatar(b, i.owner_id)}</li>`).join('')}</ul>` : '<p class="muted">Nothing open has a date ahead of it.</p>'}
    <p class="small"><a href="${projectHref(project.key, 'calendar')}">${next.length > COMING ? `${next.length - COMING} more in the Calendar` : 'Calendar'}</a></p></section>`;
}

/** The epics and how much under each is done; and by subsystem, when the work belongs to more than one. */
function bigPieces(b, cfg, all) {
  const top = cfg.types.filter((t) => t.level === 0 && !t.archived_at);
  const bar = (rows) => {
    const done = rows.filter((k) => k.category === 'done').length;
    const pct = rows.length ? Math.round((done / rows.length) * 100) : 0;
    return `<td class="pm-bar-cell">${rows.length ? `<progress max="100" value="${pct}" aria-label="${pct}% done"></progress>` : ''}</td><td class="pm-nowrap">${rows.length ? `${done} of ${rows.length}` : '<span class="muted small">nothing under it</span>'}</td>`;
  };
  const epics = all.filter((i) => top.some((t) => t.id === i.type_id)).slice(0, 30).map((p) => `<tr><td><a href="${itemHref(p.key)}">${esc(p.title)}</a></td>${bar(all.filter((k) => k.parent_id === p.id))}</tr>`);
  const subs = [...new Set(all.map((i) => i.subsystem_id || i.division_id || ''))];
  const bySub = subs.length > 1 ? subs.map((id) => `<tr><td>${esc(b.subsystemById.get(id)?.name || b.divisionById.get(id)?.name || 'No subsystem')}</td>${bar(all.filter((i) => (i.subsystem_id || i.division_id || '') === id))}</tr>`) : [];
  if (!epics.length && !bySub.length) return '';
  const table = (rows) => `<table class="table pm-table pm-pieces"><tbody>${rows.join('')}</tbody></table>`;
  return `<section class="card"><h2>Finished so far</h2>${epics.length ? table(epics) : ''}${bySub.length ? `${epics.length ? '<h3>By subsystem</h3>' : ''}${table(bySub)}` : ''}</section>`;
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
      <div class="pm-nums">${team('@spent', whole.spent, 'spent')}${team('Approved', whole.committed, 'approved, not ordered yet')}${team('Submitted', whole.waiting, 'waiting for approval')}</div>` : '';
  if (!spend.length && budget === null && !mayEdit && !late.length && !all) return '';
  if (!spend.length && budget === null && !late.length && !all) {
    return `<section class="card pm-oneline"><h2>Orders &amp; budget</h2><span class="muted small">No orders and no budget yet.</span>
      <button type="button" class="btn btn-sm" data-project-budget>Set budget…</button></section>`;
  }
  return `<section class="card"><h2>Orders &amp; budget</h2>
    ${late.length ? `<div class="alert alert-warning"><strong>Not ordered in time:</strong><ul class="pm-mini">${late.map((w) => `<li><a href="${itemHref(w.key)}">${esc(w.key)}</a> ${esc(w.title)} ${w.start < todayISO() ? 'started' : 'starts'} ${esc(fmtDate(w.start))}; <a href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(w.number)}`))}">${esc(w.number)}</a> is ${esc(w.status)}.</li>`).join('')}</ul></div>` : ''}
    ${all}${all ? '<p class="pm-spend-head"><strong>Linked to items in this Space</strong></p>' : ''}
    <div class="pm-nums">${part('@spent', ['Ordered', 'Received'], 'spent')}${part('Approved', ['Approved'], 'approved, not ordered yet')}${part('Submitted', ['Submitted'], 'waiting for approval')}</div>
    <p>${budget === null ? '<span class="muted">No Space budget set.</span>'
      : `Budget <strong>${esc(fmtMoney(budget))}</strong> · <span class="${left < 0 ? 'is-late' : ''}">${left < 0 ? `${esc(fmtMoney(-left))} over` : `${esc(fmtMoney(left))} left`}</span>`}
      ${mayEdit ? ' <button type="button" class="btn btn-sm btn-ghost" data-project-budget>Set budget…</button>' : ''}</p>
    <p class="muted small">Orders not placed are flagged ${esc(String(project.settings?.order_lead_days ?? 7))} days before their item starts.${mayEdit ? ' <button type="button" class="btn btn-sm btn-ghost" data-order-lead>Change…</button>' : ''}</p>
    ${spend.length ? `<ul class="pm-mini">${spend.slice(0, 12).map((r) => `<li><a href="${esc(appUrl(`orders/#/requests/${encodeURIComponent(r.number)}`))}">${esc(r.number)}</a> ${esc(r.title)} <span class="muted small">${esc(r.status)} · ${esc(fmtMoney(r.total))} · ${r.items.map((k) => `<a href="${itemHref(k)}">${esc(k)}</a>`).join(', ')}</span></li>`).join('')}</ul>${spend.length > 12 ? `<p class="muted small">and ${spend.length - 12} more.</p>` : ''}`
      : '<p class="muted small">No Orders requests linked yet. Open an item, press "+ File or link", then "Link an order, part, person…".</p>'}
  </section>`;
}

function bindMoney(el, project, rerender) {
  el.querySelector('[data-project-budget]')?.addEventListener('click', async () => {
    const dollars = (t) => Number(t.replace(/[$,\s]/g, ''));
    const v = await askText({ title: 'Space budget', label: 'Budget ($)', placeholder: '1500', required: false, ok: 'Save', value: project.settings?.budget ?? '',
      hint: 'What this Space may spend on Orders. Leave it empty for none. Shown next to what its linked requests cost.',
      check: (t) => (dollars(t) >= 0 ? '' : 'Enter a dollar amount, or leave it empty.') });
    if (v === null) return;
    const n = v === '' ? null : dollars(v);
    if (await attempt(() => pm.saveProject(project.id, { settings: { budget: n } }), 'Budget saved.')) (invalidate(), rerender());
  });
  el.querySelector('[data-order-lead]')?.addEventListener('click', async () => {
    const v = await askText({ title: 'Warn about orders', label: 'Days before an item starts', placeholder: '7', required: false, ok: 'Save', value: project.settings?.order_lead_days ?? 7,
      hint: "An item linked to an Orders request that isn't ordered yet is a warning this many days before it starts, and its owner and the Space lead are told.",
      check: (t) => (Number.isInteger(Number(t)) && Number(t) >= 0 && Number(t) <= 365 ? '' : 'Enter a whole number of days, 0 to 365.') });
    if (v === null) return;
    const n = v.trim() === '' ? 7 : Number(v);
    if (await attempt(() => pm.saveProject(project.id, { settings: { order_lead_days: n } }), 'Saved.')) (invalidate(), rerender());
  });
}
