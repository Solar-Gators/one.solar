/**
 * Projects → My work: the 3D car and the Spaces (car.js), then what's on my plate, without needing to know how any project is set up. Overdue and due
 * soon first, what's blocked and why, what's waiting for my approval, and a quick way to move each item along.
 * Every list has the same columns, so titles, dates and statuses line up down the whole page. Select shows tick boxes.
 * At the bottom: what I've worked on lately (changed in the last 30 days) and what I've opened lately on this device.
 */
import { esc, fmtDate } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { relDay } from '../../projects/core.js';
import { toDay, toISO, todayISO } from '../../projects/schedule.js';
import { needsDatabase, loadBase, shapesFor, header, itemHref, projectHref, typeBadge, ie, can, toast, attempt, personName, waitingOn } from './kit.js';
import { askText, moreMenu, softReads } from '../../ui.js';
import { bindInline } from './inline.js';
import { bindSelection, pickBox } from './select.js';
import { quickAdd, bindQuickAdd } from './quick.js';
import { recentItems } from './command.js';
import { carPart, bindCar } from './car.js';

const view = { picking: false, group: 'when', show: 'open', other: 'watching' };

export async function renderMyWork(el, { config, rerender }) {
  const missing = needsDatabase(config);
  if (missing) return void (el.innerHTML = missing);
  const b = await loadBase();
  const load = softReads();
  const viewedKeys = recentItems().map((r) => r.key);
  const [{ items: mine }, { items: watching }, approvals, { items: workedOn }, { items: viewedRaw }, model] = await Promise.all([
    pm.search({ filter: { f: 'mine' }, limit: 500, sort: 'due' }),
    pm.search({ filter: { all: [{ f: 'watching' }, { not: { f: 'mine' } }, { f: 'category', op: 'ne', v: 'done' }] }, limit: 50, sort: 'updated', dir: 'desc' }),
    pm.approvals(),
    load(pm.search({ filter: { f: 'worked_on' }, limit: 30, sort: 'updated', dir: 'desc' }), { items: [] }, 'what you worked on'),
    viewedKeys.length ? load(pm.search({ filter: { f: 'key', op: 'in', v: viewedKeys }, limit: 8 }), { items: [] }, 'what you viewed') : { items: [] },
    Number(config.schemaVersion) >= 134 ? pm.carModel().catch(() => null) : null,   // without it: the list of Spaces only
  ]);
  const viewed = viewedRaw.sort((a, c) => viewedKeys.indexOf(a.key) - viewedKeys.indexOf(c.key));
  const projectIds = [...new Set([...mine, ...watching, ...workedOn, ...viewed].map((i) => i.project_id).concat(approvals.map((a) => a.project_id)))];
  const { cfgOf, per } = await shapesFor(b, projectIds);
  const toApprove = approvals.filter((a) => can(b, a.project_id, 'approve') && a.requested_by !== b.me);
  const asked = approvals.filter((a) => a.requested_by === b.me);
  const approvalItems = await pm.itemsByIds([...new Set([...toApprove, ...asked].map((a) => a.item_id))]);
  const itemById = new Map(approvalItems.map((i) => [i.id, i]));

  const today = todayISO();
  const soon = toISO(toDay(today) + 7);
  const recent = new Date(Date.now() - 14 * 864e5).toISOString();
  const open = mine.filter((i) => i.category !== 'done');
  const done = mine.filter((i) => i.category === 'done' && (i.completed_at || '') >= recent).sort((a, c) => (a.completed_at < c.completed_at ? 1 : -1));
  const sections = view.group === 'project'
    ? [...new Set(open.map((i) => i.project_id))].map((id) => [b.projectById.get(id)?.name || 'Space', open.filter((i) => i.project_id === id), ''])
    : view.group === 'status'
      ? [['In progress', open.filter((i) => i.category === 'doing'), ''], ['Not started', open.filter((i) => i.category === 'todo'), '']]
      : [
          ['Overdue', open.filter((i) => i.due_date && i.due_date < today), 'is-bad'],
          ['Blocked', open.filter((i) => i.blocked || Number(i.open_deps) > 0), 'is-warn'],
          ['Due in the next 7 days', open.filter((i) => i.due_date && i.due_date >= today && i.due_date <= soon), ''],
          ['In progress', open.filter((i) => i.category === 'doing' && !(i.due_date && i.due_date <= soon)), ''],
          ['Up next', open.filter((i) => i.category === 'todo' && !(i.due_date && i.due_date <= soon)), ''],
        ];

  const row = (i) => {
    const c = cfgOf(i);
    const p = b.projectById.get(i.project_id);
    return `<tr data-item="${esc(i.id)}" tabindex="-1"><td class="pm-sel-cell">${pickBox(i)}</td>
      <td class="pm-mine-title">${typeBadge(c?.typeById.get(i.type_id))} <a href="${itemHref(i.key)}" title="${esc(i.title)}">${esc(i.title)}</a> <a href="${itemHref(i.key)}" class="pm-keylink">${esc(i.key)}</a>${
        ['high', 'urgent'].includes(i.priority) ? ` ${ie(b, c, i, 'priority', 'quiet')}` : ''}${i.owner_id && i.owner_id !== b.me ? ` <span class="muted small">${esc(personName(b, i.owner_id))}</span>` : ''}</td>
      <td class="pm-mine-space"><a href="${projectHref(p?.key || '')}">${esc(p?.name || '')}</a></td>
      <td class="pm-mine-wait">${waitingOn(i)}</td><td class="pm-mine-due">${ie(b, c, i, 'due', 'days')}</td><td class="pm-mine-status">${ie(b, c, i, 'status')}</td></tr>`;
  };
  const HEAD = '<thead><tr><th class="pm-sel-cell"><span class="sr-only">Select</span></th><th>Title</th><th class="pm-mine-space">Space</th><th class="pm-mine-wait">Waiting on</th><th class="pm-mine-due">Due</th><th class="pm-mine-status">Status</th></tr></thead>';
  const table = (body) => `<div class="table-wrap"><table class="table pm-table pm-mine">${HEAD}${body}</table></div>`;
  // an item can be both overdue and blocked: it shows once, under the first that fits
  const placed = new Set();
  const block = ([title, list, tone]) => {
    const rows = list.filter((i) => !placed.has(i.id) && placed.add(i.id));
    return rows.length ? `<tbody class="${tone}"><tr class="pm-mine-group"><td class="pm-sel-cell"></td><th colspan="5" scope="rowgroup">${esc(title)} <span class="muted">${rows.length}</span></th></tr>${rows.map(row).join('')}</tbody>` : '';
  };
  const approvalRow = (a, mineToDecide) => {
    const it = itemById.get(a.item_id);
    if (!it) return '';
    const tr = per.get(a.project_id)?.transitions.find((t) => t.id === a.transition_id);
    return `<li class="pm-work"><div class="pm-work-main"><a href="${itemHref(it.key)}"><strong>${esc(it.title)}</strong></a>
      <div class="pm-work-meta"><a href="${itemHref(it.key)}" class="pm-keylink">${esc(it.key)}</a> · ${esc(tr?.name || 'A move')} · asked ${esc(relDay(a.requested_at))} by ${esc(personName(b, a.requested_by))}</div>
      ${a.payload?.comment ? `<div class="pm-work-why">“${esc(a.payload.comment)}”</div>` : ''}</div>
      <div class="pm-work-act">${mineToDecide ? `<button type="button" class="btn btn-sm btn-primary" data-approve="${esc(a.id)}">Approve</button><button type="button" class="btn btn-sm" data-reject="${esc(a.id)}">Send back</button>` : '<span class="chip-tone tone-amber">Waiting for approval</span>'}</div></li>`;
  };

  el.innerHTML = `${carPart(b, model)}${header('My work', `${open.length} open item${open.length === 1 ? '' : 's'} where you're the owner or a collaborator.`,
    `${open.length ? `<button type="button" class="btn" data-picking aria-pressed="${view.picking}">${view.picking ? 'Done' : 'Select'}</button>` : ''}
     <button type="button" class="btn btn-primary" data-new-mine data-shortcut="create">+ New item</button>${moreMenu(['<a href="#/projects/list">Search all work</a>', '<a href="#/projects/all">All spaces</a>'])}`)}
    ${load.note()}
    <div class="pm-filters">
      <label class="inline-field">Group by <select id="mw-group"><option value="when" ${view.group === 'when' ? 'selected' : ''}>What needs you first</option>
        <option value="project" ${view.group === 'project' ? 'selected' : ''}>Space</option><option value="status" ${view.group === 'status' ? 'selected' : ''}>Status</option></select></label>
    </div>
    ${quickAdd(b, {}, { placeholder: '+ Add something to do (it\'s yours; Enter to add)', label: 'Add an item for yourself', cls: 'pm-qa-mine' })}
    ${toApprove.length ? `<section class="card pm-work-group is-warn"><h2>Waiting for your approval <span class="muted">${toApprove.length}</span></h2><ul class="pm-work-list">${toApprove.map((a) => approvalRow(a, true)).join('')}</ul></section>` : ''}
    ${open.length ? table(sections.map(block).join('')) : emptyState(b)}
    ${asked.length ? `<section class="card pm-work-group"><h2>You asked for approval <span class="muted">${asked.length}</span></h2><ul class="pm-work-list">${asked.map((a) => approvalRow(a, false)).join('')}</ul></section>` : ''}
    ${otherWork([['watching', 'Watching', watching, ''], ['worked', 'Worked on', workedOn, 'Items you changed, moved or commented on in the last 30 days, latest first.'],
      ['viewed', 'Viewed', viewed, 'Opened lately on this device.'], ['finished', 'Finished', done, 'Finished in the last two weeks.']], (list) => table(`<tbody>${list.map(row).join('')}</tbody>`))}`;
  bindCar(el, b, model);
  el.classList.toggle('is-picking', view.picking);
  el.querySelector('[data-new-mine]').onclick = () => import('./command.js').then((m) => m.newItem());
  el.querySelector('[data-picking]')?.addEventListener('click', (e) => {
    view.picking = !view.picking;
    el.classList.toggle('is-picking', view.picking);
    e.target.textContent = view.picking ? 'Done' : 'Select';
    e.target.setAttribute('aria-pressed', String(view.picking));
    if (!view.picking) document.querySelector('.pm-bulkbar [data-b="clear"]')?.click();
  });

  el.querySelectorAll('[data-mw-tab]').forEach((t) => (t.onclick = () => {
    view.other = t.dataset.mwTab;
    el.querySelectorAll('[data-mw-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === t)));
    el.querySelectorAll('[data-mw-pane]').forEach((p) => (p.hidden = p.dataset.mwPane !== view.other));
  }));
  el.querySelector('#mw-group').onchange = (e) => {
    view.group = e.target.value;
    rerender();
  };
  el.querySelector('#mw-summary')?.addEventListener('click', async () => {
    // For a self-evaluation: what was done, in words. Never a score, and nothing is sent to Solar Evals.
    const text = done.map((i) => `- ${i.title} (${i.key}, ${b.projectById.get(i.project_id)?.name || ''}), finished ${fmtDate(i.completed_at)}`).join('\n');
    await navigator.clipboard.writeText(text).then(() => toast('Copied. Paste it wherever you describe your work.'), () => toast('Couldn\'t copy.', 'bad'));
  });
  // change in place; a finished item stays where it is until the page is opened again (so it doesn't jump away)
  const all = [...mine, ...watching, ...workedOn, ...viewed];
  bindInline(el, { b, itemOf: (id) => all.find((i) => i.id === id), cfgOf });
  bindSelection(el, { b, items: () => all, cfgOf, done: rerender });
  bindQuickAdd(el, { b, done: rerender });
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-shortcuts]')) return void import('./command.js').then((m) => m.helpDialog());
    const t = e.target.closest('[data-approve], [data-reject]');
    if (!t) return;
    const approve = t.dataset.approve !== undefined;
    const note = approve ? '' : await askText({ title: 'Send it back', label: 'Why isn\'t it approved?', ok: 'Send back', multiline: true });
    if (!approve && !note) return;
    if (await attempt(() => pm.decideApproval(t.dataset.approve || t.dataset.reject, approve, note), approve ? 'Approved.' : 'Sent back.')) rerender();
  });
}

/** Nothing of mine yet: my subsystem's projects (or every project), and how to start. */
function emptyState(b) {
  const sub = b.myOrg?.subsystem_id;
  const div = b.myOrg?.division_id;
  const near = b.projects.filter((p) => !p.archived_at && ((sub && p.subsystem_id === sub) || (!sub && div && p.division_id === div)));
  const where = sub ? b.subsystemById.get(sub)?.name : div ? b.divisionById.get(div)?.name : '';
  return `<div class="empty"><p><strong>Nothing assigned to you right now.</strong></p>
    <p>When someone makes you the owner of an item, or adds you as a collaborator, it shows here. You can also add something for yourself above.</p>
    ${near.length ? `<p>${esc(where)}'s spaces:</p><p class="pm-empty-links">${near.map((p) => `<a class="btn btn-sm" href="${projectHref(p.key)}">${esc(p.name)}</a>`).join(' ')}</p>` : ''}
    <p><a class="btn btn-primary" href="#/projects/all">Look at the spaces</a> <button type="button" class="btn btn-ghost" data-shortcuts>Keyboard shortcuts</button></p></div>`;
}

/**
 * C7: what isn't yours to do right now, in one card: Watching, Worked on, Viewed, Finished (tabs; the last one
 * picked stays picked). "Copy what I finished" sits on the Finished tab.
 */
function otherWork(tabs, table) {
  const shown = tabs.filter(([, , list]) => list.length);
  if (!shown.length) return '';
  const on = shown.some(([k]) => k === view.other) ? view.other : shown[0][0];
  return `<section class="pm-mine-more"><span role="tablist" class="pm-seg" aria-label="Other work">${shown.map(([k, l, list]) => `<button type="button" role="tab" data-mw-tab="${k}" aria-selected="${k === on}">${esc(l)} <span class="muted">${list.length}</span></button>`).join('')}</span>
    ${shown.map(([k, , list, note]) => `<div data-mw-pane="${k}" ${k === on ? '' : 'hidden'}>${note ? `<p class="muted small">${esc(note)}</p>` : ''}
      ${k === 'finished' ? '<p><button type="button" class="btn btn-sm" id="mw-summary" title="A plain list of what you finished, to paste into a self-evaluation or a report">Copy what I finished</button></p>' : ''}
      ${table(list)}</div>`).join('')}</section>`;
}
