/**
 * Projects → My work: the 3D car and the Spaces (car.js), then what's on my plate, without needing to know how any project is set up. Overdue and due
 * soon first, what's blocked and why, what's waiting for my approval, and a quick way to move each item along.
 * It starts with one thing: the item to do next (firstUp in shared/look.js, the same order as Today and the Inbox), who waits for it, its next
 * step, and Start, Done or Stuck. Then the rest, what can go on before what can't. Select shows tick boxes, and that item among the others.
 * Under an item, who is waiting for it; and someone with nothing of their own is offered three jobs nobody has (151).
 * At the bottom: what I've worked on lately (changed in the last 30 days) and what I've opened lately on this device.
 */
import { esc, fmtDate } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { relDay, firstNames, isProcess } from '../../projects/core.js';
import { needsDatabase, loadBase, shapesFor, header, itemHref, spaceLink, spaceName, projectHref, typeBadge, ie, ieInner, can, mayMoveItem, toast, attempt, personName, waitingOn } from './kit.js';
import { dateChip, daysTo, face, firstUp, kindTile, loadDivisionColors, nextCard, ring, workKind } from '../../../../shared/look.js';
import { appTitle, icon } from '../../../../shared/icons.js';
import { easyMoves, press, stuck, unstick, undoMove, notSaved } from '../../easyMoves.js';
import { supabase } from '../../supabase.js';
import { carsAt, carFilter } from './cycles.js';
import { askText, moreMenu, softReads } from '../../ui.js';
import { rememberedGroup, rememberGroup } from '../../listBar.js';
import { bindInline } from './inline.js';
import { bindSelection, pickBox, stopWatchingThem } from './select.js';
import { quickAdd, bindQuickAdd } from './quick.js';
import { recentItems } from './command.js';
import { carPart, bindCar, carAhead } from './car.js';

const GROUPS = [['when', 'What needs you first'], ['project', 'Space'], ['status', 'Status']];
const view = { picking: false, show: 'open', other: 'watching' };

export async function renderMyWork(el, { config, rerender }) {
  const missing = needsDatabase(config);
  if (missing) return void (el.innerHTML = missing);
  // Asked first, so the car can be fetched while the lists come. Without it: the list of Spaces only.
  const car = Number(config.schemaVersion) >= 140 ? carAhead(pm.carModel()).catch(() => null) : null;
  const b = await loadBase();
  carsAt(b, 'home');   // a Space opened from here starts on the current car
  const load = softReads();
  const viewedKeys = recentItems().map((r) => r.key);
  const [{ items: mine }, { items: watching, total: watchingN }, approvals, { items: workedOn }, { items: viewedRaw }, model] = await Promise.all([
    pm.search({ filter: { f: 'mine' }, limit: 500, sort: 'due' }),
    pm.search({ filter: { all: [{ f: 'watching' }, { not: { f: 'mine' } }, { f: 'category', op: 'ne', v: 'done' }] }, limit: 500, sort: 'updated', dir: 'desc' }),
    pm.approvals(),
    load(pm.search({ filter: { f: 'worked_on' }, limit: 30, sort: 'updated', dir: 'desc' }), { items: [] }, 'what you worked on'),
    viewedKeys.length ? load(pm.search({ filter: { f: 'key', op: 'in', v: viewedKeys }, limit: 8 }), { items: [] }, 'what you viewed') : { items: [] },
    car,
  ]);
  const viewed = viewedRaw.sort((a, c) => viewedKeys.indexOf(a.key) - viewedKeys.indexOf(c.key));
  const projectIds = [...new Set([...mine, ...watching, ...workedOn, ...viewed].map((i) => i.project_id).concat(approvals.map((a) => a.project_id)))];
  const open = mine.filter((i) => i.category !== 'done');
  // Everything the first card needs is asked together with the rest: the page doesn't open later for it.
  const around = load(aroundMine(b, open), { waiters: new Map(), after: new Map() }, 'who is waiting for your work');
  const could = canBeNext(open);
  const moves = could.length ? easyMoves(pm.rpc, { ids: could.map((i) => i.id) }).catch(() => new Map()) : new Map();
  const steps = pm.stepsLeft(could.filter((i) => Number(i.steps) > Number(i.steps_done)).map((i) => i.id)).catch(() => []);
  loadDivisionColors(supabase);
  const { cfgOf, per } = await shapesFor(b, projectIds);
  const toApprove = approvals.filter((a) => can(b, a.project_id, 'approve') && a.requested_by !== b.me);
  const asked = approvals.filter((a) => a.requested_by === b.me);
  const approvalItems = await pm.itemsByIds([...new Set([...toApprove, ...asked].map((a) => a.item_id))]);
  const itemById = new Map(approvalItems.map((i) => [i.id, i]));

  const recent = new Date(Date.now() - 14 * 864e5).toISOString();
  const done = mine.filter((i) => i.category === 'done' && (i.completed_at || '') >= recent).sort((a, c) => (a.completed_at < c.completed_at ? 1 : -1));
  const group = rememberedGroup('my-work', GROUPS, 'when');   // as it was left in this browser
  const [{ waiters, after }, jobs, canMove, left] = await Promise.all([around, open.length ? [] : load(freeJobs(b), [], 'jobs nobody has'), moves, steps]);
  const stopped = (i) => i.blocked || Number(i.open_deps) > 0;
  open.sort(firstUp((i) => ({ due: i.due_date, holds: waiters.has(i.id), blocked: stopped(i) })));
  const next = open.find((i) => !stopped(i) && isWork(i, cfgOf(i)?.typeById.get(i.type_id))) || null;
  const nextMove = !next ? null : canMove.get(next.key) || (could.includes(next) ? null : (await easyMoves(pm.rpc, { ids: [next.id] }).catch(() => new Map())).get(next.key));
  const [going, waiting] = [open.filter((i) => !stopped(i)), open.filter(stopped)];
  const sections = group === 'project'
    ? [...new Set(open.map((i) => i.project_id))].map((id) => [spaceName(b, b.projectById.get(id)) || 'Space', open.filter((i) => i.project_id === id)])
    : group === 'status' ? [['In progress', open.filter((i) => i.category === 'doing')], ['Not started', open.filter((i) => i.category === 'todo')]]
      : [[`${icon('bolt', 14)} Keep going`, going], [`${icon('hourglass', 14)} ${waiting.some((i) => i.category === 'doing') ? 'Can\'t go on yet' : 'Can\'t start yet'}`, waiting]];

  /** One of my items: its status as a shape, what it is, what it waits on, and its date. */
  const line = (i) => {
    const c = cfgOf(i);
    const first = (after.get(i.id) || [])[0];
    const more = Number(i.open_deps) - 1;
    const facts = [group === 'project' ? '' : spaceLink(b, b.projectById.get(i.project_id), { small: true }),
      `<span${mayMoveItem(b, i) ? ` data-ie="status" data-ie-id="${esc(i.id)}" data-ie-look="word"` : ''}>${ieInner(b, c, i, 'status', 'word')}</span>`,
      ['high', 'urgent'].includes(i.priority) ? ie(b, c, i, 'priority', 'word') : '', i.owner_id && i.owner_id !== b.me ? `<span>${esc(personName(b, i.owner_id))}</span>` : '',
      waiters.has(i.id) ? `<span class="pm-waiters" title="${esc(waiters.get(i.id).title)}">${waiters.get(i.id).html}</span>` : ''].filter(Boolean);
    return `<li class="pm-line${i === next ? ' is-next' : ''}" data-item="${esc(i.id)}" tabindex="-1">${pickBox(i)}${ie(b, c, i, 'status', 'shape')}
      <div class="pm-line-main"><a class="pm-line-title" href="${itemHref(i.key)}" title="${esc(i.key)}">${esc(i.title)}</a><div class="pm-line-facts">${facts.join('')}</div></div>
      <div class="pm-line-end">${Number(i.steps) ? `<span class="pm-with-ico pm-line-steps">${ring(Number(i.steps_done), Number(i.steps), { what: 'steps done' })}<span aria-hidden="true">${Number(i.steps_done)} of ${Number(i.steps)}</span></span>` : ''}${
        i.blocked ? `<span class="chip-tone tone-red pm-with-ico pm-line-wait" title="${esc(i.blocked_reason || 'Blocked')}">${icon('stop', 13)}<span><span class="sr-only">Blocked: </span>${esc(i.blocked_reason || 'Blocked')}</span></span>` : ''}${
        more >= 0 ? `<span class="chip-tone tone-amber pm-with-ico pm-line-wait" title="It can't go on until ${more ? 'they are' : 'that is'} finished">${icon('hourglass', 13)}<span>${first ? `After ${esc(first.title)}${more ? ` and ${more} more` : ''}` : `After ${more + 1} other item${more ? 's' : ''}`}</span></span>` : ''}</div>
      <span class="pm-line-due">${ie(b, c, i, 'due', 'short')}</span></li>`;
  };
  const lines = ([title, list]) => (list.length ? `<section class="pm-lines-part"><h2>${title}</h2><ul>${list.map(line).join('')}</ul></section>` : '');

  /** The one thing to do next, with the same buttons as Today (151). A request in a making Space has its own page for that. */
  const nextUp = () => {
    if (!next) return '';
    const type = cfgOf(next)?.typeById.get(next.type_id);
    const m = nextMove;
    const step = left.find((s) => s.item_id === next.id);
    const who = waiters.get(next.id);
    const act = !m || m.process ? '' : m.start ? ['doing', 'Start'] : m.done ? ['done', 'Done'] : '';
    return nextCard({
      why: 'Next up for you', title: next.title, href: itemHref(next.key), tileHtml: kindTile(workKind(type), { size: 'lg', name: type?.name || '' }),
      factsHtml: [next.due_date ? ie(b, cfgOf(next), next, 'due', 'short') : '', ['high', 'urgent'].includes(next.priority) ? ie(b, cfgOf(next), next, 'priority', 'word') : '', who ? `<span class="pm-next-who" title="${esc(who.title)}"><span class="pm-faces" aria-hidden="true">${who.ids.slice(0, 2).map((u) => face(personName(b, u), { alone: false })).join('')}</span><span>${who.html}</span></span>` : '',
        step ? `<span class="pm-with-ico pm-next-step">${ring(Number(next.steps_done), Number(next.steps), { what: 'steps done' })}<span>${Number(next.steps_done) ? 'Next' : 'First'} step: ${esc(step.text)}</span></span>` : ''].join(''),
      actionsHtml: `${m?.edit && !m.process ? '<button type="button" class="btn" data-next-do="stuck">Stuck</button>' : ''}${act ? `<button type="button" class="btn btn-primary" data-next-do="${act[0]}">${act[1]}</button>` : `<a class="btn btn-primary" href="${itemHref(next.key)}">Open it</a>`}`,
    });
  };

  // the other work, further down: a table, so titles, dates and statuses line up
  const row = (i, tab) => {
    const c = cfgOf(i);
    return `<tr data-item="${esc(i.id)}" tabindex="-1"><td class="pm-sel-cell">${pickBox(i)}</td>
      <td class="pm-mine-title">${typeBadge(c?.typeById.get(i.type_id))} <a href="${itemHref(i.key)}" title="${esc(i.title)}">${esc(i.title)}</a> <a href="${itemHref(i.key)}" class="pm-keylink">${esc(i.key)}</a>${
        ['high', 'urgent'].includes(i.priority) ? ` ${ie(b, c, i, 'priority', 'quiet')}` : ''}${i.owner_id && i.owner_id !== b.me ? ` <span class="muted small">${esc(personName(b, i.owner_id))}</span>` : ''}</td>
      <td class="pm-mine-space">${spaceLink(b, b.projectById.get(i.project_id))}</td>
      <td class="pm-mine-wait">${waitingOn(i)}</td><td class="pm-mine-due">${ie(b, c, i, 'due', 'days')}</td><td class="pm-mine-status">${ie(b, c, i, 'status')}</td>${tab === 'watching' ? `<td class="pm-mine-stop"><button type="button" class="btn btn-sm btn-ghost" data-unwatch="${esc(i.id)}" aria-label="Stop watching ${esc(i.title)}">Stop watching</button></td>` : ''}</tr>`;
  };
  const HEAD = '<thead><tr><th class="pm-sel-cell"><input type="checkbox" class="pm-pickbox" data-select-all aria-label="Select all of these"></th><th>Title</th><th class="pm-mine-space">Space</th><th class="pm-mine-wait">Waiting on</th><th class="pm-mine-due">Due</th><th class="pm-mine-status">Status</th>';
  const table = (list, tab) => `<div class="table-wrap"><table class="table pm-table pm-mine">${HEAD}${tab === 'watching' ? '<th class="pm-mine-stop"><span class="sr-only">Stop watching</span></th>' : ''}</tr></thead><tbody>${list.map((i) => row(i, tab)).join('')}</tbody></table></div>`;
  const approvalRow = (a, mineToDecide) => {
    const it = itemById.get(a.item_id);
    if (!it) return '';
    const tr = per.get(a.project_id)?.transitions.find((t) => t.id === a.transition_id);
    return `<li class="pm-work"><div class="pm-work-main"><a href="${itemHref(it.key)}"><strong>${esc(it.title)}</strong></a>
      <div class="pm-work-meta"><a href="${itemHref(it.key)}" class="pm-keylink">${esc(it.key)}</a> · ${esc(tr?.name || 'A move')} · asked ${esc(relDay(a.requested_at))} by ${esc(personName(b, a.requested_by))}</div>
      ${a.payload?.comment ? `<div class="pm-work-why">“${esc(a.payload.comment)}”</div>` : ''}</div>
      <div class="pm-work-act">${mineToDecide ? `<button type="button" class="btn btn-sm btn-primary" data-approve="${esc(a.id)}">Approve</button><button type="button" class="btn btn-sm" data-reject="${esc(a.id)}">Send back</button>` : '<span class="chip-tone tone-amber">Waiting for approval</span>'}</div></li>`;
  };

  const lateN = open.filter((i) => daysTo(i.due_date) < 0).length;
  const spaces = carPart(b, model);
  const drawn = spaces.includes('pm-car-stage');
  // On a phone the list of Spaces is under the work. Under the 3D car is a strip of the page: the card sits in it.
  const below = !drawn && matchMedia('(max-width: 760px)').matches;
  el.innerHTML = `${below ? '' : spaces}${drawn ? nextUp() : ''}${header(appTitle('projects', 'My work'), open.length ? `${open.length} open${lateN ? `, ${lateN === open.length ? (lateN === 1 ? 'and it is' : 'all') : `${lateN} of them`} late` : ''}` : '',
    `<label class="inline-field">Group by <select id="mw-group">${GROUPS.map(([k, l]) => `<option value="${k}" ${group === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>${open.length || watching.length ? `<button type="button" class="btn" data-picking aria-pressed="${view.picking}">${view.picking ? 'Done' : 'Select'}</button>` : ''}
     ${moreMenu(['<a href="#/projects/list">Search all work</a>', '<a href="#/projects/all">All Spaces</a>'])}`)}
    ${load.note()}
    ${quickAdd(b, {}, { placeholder: '+ Add something to do (it\'s yours; Enter to add)', label: 'Add an item for yourself', cls: 'pm-qa-mine' })}
    ${drawn ? '' : nextUp()}
    ${toApprove.length ? `<section class="card pm-work-group is-warn"><h2>Waiting for your approval <span class="muted">${toApprove.length}</span></h2><ul class="pm-work-list">${toApprove.map((a) => approvalRow(a, true)).join('')}</ul></section>` : ''}
    ${open.length ? `<div class="card pm-lines${next && open.length === 1 ? ' is-one' : ''}">${sections.map(lines).join('')}</div>` : jobs.length ? freeCard(jobs) : emptyState(b)}
    ${asked.length ? `<section class="card pm-work-group"><h2>You asked for approval <span class="muted">${asked.length}</span></h2><ul class="pm-work-list">${asked.map((a) => approvalRow(a, false)).join('')}</ul></section>` : ''}
    ${otherWork([['watching', 'Watching', watching, watchingN > watching.length ? `The ${watching.length} that changed last, of ${watchingN}. The rest come as you stop watching these.` : '', watchingN], ['worked', 'Worked on', workedOn, 'Items you changed, moved or commented on in the last 30 days, latest first.'],
      ['viewed', 'Viewed', viewed, 'Opened lately on this device.'], ['finished', 'Finished', done, 'Finished in the last two weeks.']], table)}${below ? spaces : ''}`;
  bindCar(el, b, model);
  el.classList.toggle('is-picking', view.picking);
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
    rememberGroup('my-work', e.target.value);
    rerender();
  };
  el.querySelector('#mw-summary')?.addEventListener('click', async () => {
    // For a self-evaluation: what was done, in words. Never a score, and nothing is sent to Solar Evals.
    const text = done.map((i) => `- ${i.title} (${i.key}, ${b.projectById.get(i.project_id)?.name || ''}), finished ${fmtDate(i.completed_at)}`).join('\n');
    await navigator.clipboard.writeText(text).then(() => toast('Copied. Paste it wherever you describe your work.'), () => toast('Couldn\'t copy.', 'bad'));
  });
  // change in place; a finished item stays where it is until the page is opened again (so it doesn't jump away)
  const all = [...new Map([...viewed, ...workedOn, ...watching, ...mine].map((i) => [i.id, i])).values()];   // one can be in two lists
  bindInline(el, { b, itemOf: (id) => all.find((i) => i.id === id), cfgOf });
  bindSelection(el, { b, items: () => all, cfgOf, done: rerender, change: open.length > 0 });
  bindQuickAdd(el, { b, done: rerender });
  el.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-next-do]');
    if (go) return void doNext(go, nextMove, rerender);
    const stop = e.target.closest('[data-unwatch]');
    if (stop) {
      const next = (stop.closest('tr').nextElementSibling || stop.closest('tr').previousElementSibling)?.dataset.item;
      stop.disabled = true;
      await stopWatchingThem(b, [watching.find((i) => i.id === stop.dataset.unwatch)], async () => {
        await rerender();
        document.querySelector(`[data-unwatch="${next}"]`)?.focus({ preventScroll: true });
      });
      return void (stop.disabled = false);
    }
    const take = e.target.closest('[data-take]');
    if (take) {
      const job = jobs.find((j) => j.item.id === take.dataset.take).item;
      take.disabled = true;
      if (!(await attempt(() => pm.updateItem(job.id, job.version, { owner_id: b.me })))) return void rerender();   // somebody was faster: show what's left
      toast(`"${job.title}" is yours.`, 'ok', { undo: async () => { if (await attempt(() => pm.updateItem(job.id, null, { owner_id: null }), 'Handed back. Nobody has it now.')) rerender(); } });
      return void rerender();
    }
    if (e.target.closest('[data-shortcuts]')) return void import('./command.js').then((m) => m.helpDialog());
    const t = e.target.closest('[data-approve], [data-reject]');
    if (!t) return;
    const approve = t.dataset.approve !== undefined;
    const note = approve ? '' : await askText({ title: 'Send it back', label: 'Why isn\'t it approved?', ok: 'Send back', multiline: true });
    if (!approve && !note) return;
    if (await attempt(() => pm.decideApproval(t.dataset.approve || t.dataset.reject, approve, note), approve ? 'Approved.' : 'Sent back.')) rerender();
  });
}

/** Start, Done or Stuck on the first card; then the page is drawn again, with what comes next. */
async function doNext(btn, m, rerender) {
  const all = [...btn.parentElement.children];
  const say = (text, back) => toast(text, 'ok', { undo: async () => { if (await attempt(back, 'Put back.')) rerender(); } });
  all.forEach((x) => (x.disabled = true));
  try {
    if (btn.dataset.nextDo === 'stuck') {
      const why = await stuck(pm.rpc, m);
      if (why === null) return;
      say(`"${m.title}" is waiting now.`, () => unstick(pm.rpc, m));
    } else {
      const r = await press(pm.rpc, m, btn.dataset.nextDo);
      if (!r) return;
      if (r.open) return void (location.hash = itemHref(m.key));
      if (r.pending) toast('Sent for approval.');
      else say(`"${m.title}" is ${btn.dataset.nextDo === 'done' ? 'done' : 'started'}.`, () => undoMove(pm.rpc, m));
    }
    await rerender();
    document.querySelector('[data-next] .btn-primary')?.focus({ preventScroll: true });
  } catch (err) {
    toast(notSaved(err), 'bad');
  } finally {
    all.forEach((x) => (x.disabled = false));
  }
}

/** Something to sit down and do: not a heading with work under it (project), and not a milestone. */
const isWork = (i, type) => !Number(i.children) && type?.level !== 0 && !type?.is_milestone;
/** The items one of which comes first (firstUp): what is late, else what is due soonest. Never what can't go on. */
function canBeNext(open) {
  const free = open.filter((i) => !i.blocked && !Number(i.open_deps) && isWork(i)).sort(firstUp((i) => ({ due: i.due_date })));
  const late = free.filter((i) => daysTo(i.due_date) < 0);
  return (late.length ? late : free.filter((i) => (i.due_date || '') === (free[0].due_date || ''))).slice(0, 100);
}
/**
 * What my open items hang together with, in one question: { waiters, after }.
 *   waiters: who waits for them (151): Map(item id → { ids, html: "X and Y are waiting for this", title }): the owners of unfinished items that
 *            wait on it, two by name, then how many more. after: Map(item id → the unfinished items that come first).
 * Items in Spaces I can't open don't come back from the database, so they are neither named nor counted.
 */
async function aroundMine(b, open) {
  const [waiters, after] = [new Map(), new Map()];
  const mine = new Set(open.filter((i) => i.owner_id === b.me).map((i) => i.id));
  const held = new Set(open.filter((i) => Number(i.open_deps)).map((i) => i.id));
  const spaces = [...new Set(open.filter((i) => mine.has(i.id) || held.has(i.id)).map((i) => i.project_id))];
  if (!spaces.length) return { waiters, after };
  const deps = (await pm.deps(spaces)).filter((d) => mine.has(d.from_item) || held.has(d.to_item));
  const ids = [...new Set(deps.flatMap((d) => [mine.has(d.from_item) && d.to_item, held.has(d.to_item) && d.from_item]).filter(Boolean))];
  const others = new Map();
  await Promise.all(Array.from({ length: Math.ceil(ids.length / 100) }, (_, n) => pm.itemsByIds(ids.slice(n * 100, n * 100 + 100)).then((l) => l.forEach((i) => i.category !== 'done' && others.set(i.id, i)))));
  const nameOf = firstNames(b.people);
  for (const id of held) after.set(id, deps.filter((d) => d.to_item === id).map((d) => others.get(d.from_item)).filter(Boolean));
  for (const id of mine) {
    const items = deps.filter((d) => d.from_item === id).map((d) => others.get(d.to_item)).filter((i) => i && i.owner_id && i.owner_id !== b.me);
    const who = [...new Set(items.map((i) => i.owner_id))];
    if (!who.length) continue;
    const names = who.slice(0, 2).map((u) => `<b>${esc(nameOf(u))}</b>`);
    const more = who.length - names.length;
    waiters.set(id, { ids: who, title: items.map((i) => `${personName(b, i.owner_id)}: ${i.title}`).join('\n'), html: `${more ? `${names.join(', ')} and ${more} more` : names.join(' and ')} ${who.length === 1 ? 'is' : 'are'} waiting for this` });
  }
  return { waiters, after };
}

/**
 * 151: up to three jobs nobody has, for someone with nothing: from their subsystem first, then their division; not late, blocked or waiting on
 * other work, not a heading (project) or a milestone, not a request for the builders of a making Space, and only where they may take work on.
 */
async function freeJobs(b) {
  const { subsystem_id: sub, division_id: div } = b.myOrg || {};
  if (!sub && !div) return [];
  const spaces = b.projects.filter((p) => !p.archived_at && can(b, p.id, 'assign'));
  if (!spaces.length) return [];
  const near = [sub && { f: 'subsystem', v: sub }, div && { f: 'division', v: div }, { f: 'project', op: 'in', v: spaces.filter((p) => (sub && p.subsystem_id === sub) || (div && p.division_id === div)).map((p) => p.id).slice(0, 200) }].filter(Boolean);
  const { items } = await pm.search({ cars: carFilter(b), limit: 100, sort: 'due', filter: { all: [{ f: 'category', v: 'todo' }, { f: 'unassigned' }, { not: { f: 'blocked' } }, { not: { f: 'overdue' } }, { not: { f: 'open_deps' } }, { f: 'project', op: 'in', v: spaces.map((p) => p.id).slice(0, 200) }, { any: near }] } });
  if (!items.length) return [];
  const { cfgOf } = await shapesFor(b, [...new Set(items.map((i) => i.project_id))]);
  const ours = (i) => !!sub && (i.subsystem_id === sub || (!i.subsystem_id && b.projectById.get(i.project_id)?.subsystem_id === sub));
  return items.map((item) => ({ item, ours: ours(item), type: cfgOf(item)?.typeById.get(item.type_id), cfg: cfgOf(item) }))
    .filter(({ type, cfg }) => type && type.level !== 0 && !type.is_milestone && !isProcess(cfg, type))
    .sort((x, y) => y.ours - x.ours).slice(0, 3)
    .map((j) => ({ ...j, where: `${j.ours ? `${b.subsystemById.get(sub)?.name || 'Your subsystem'}, your subsystem` : b.subsystemById.get(j.item.subsystem_id)?.name || b.projectById.get(j.item.project_id)?.name || ''}` }));
}
const freeCard = (jobs) => `<section class="card pm-free" aria-labelledby="pm-free-title"><h2 id="pm-free-title">Nothing is yours yet. Nobody has these:</h2>
    <ul>${jobs.map(({ item, where, type }) => `<li>${kindTile(workKind(type), { name: type?.name || '' })}<span class="pm-free-text"><a href="${itemHref(item.key)}">${esc(item.title)}</a><small>${esc(where)} ${dateChip(item.due_date)}</small></span>
      <button type="button" class="btn btn-sm" data-take="${esc(item.id)}" aria-label="I'll take it: ${esc(item.title)}">I'll take it</button></li>`).join('')}</ul>
    <div class="pm-free-foot"><span>Taking one makes you its owner. You can hand it back.</span><a href="#/projects/all">All Spaces</a></div></section>`;

/** Nothing of mine yet: my subsystem's projects (or every project), and how to start. */
function emptyState(b) {
  const sub = b.myOrg?.subsystem_id;
  const div = b.myOrg?.division_id;
  const near = b.projects.filter((p) => !p.archived_at && ((sub && p.subsystem_id === sub) || (!sub && div && p.division_id === div)));
  const where = sub ? b.subsystemById.get(sub)?.name : div ? b.divisionById.get(div)?.name : '';
  return `<div class="empty"><p><strong>Nothing assigned to you right now.</strong></p>
    <p>When someone makes you the owner of an item, or adds you as a collaborator, it shows here. ${b.projects.some((p) => !p.archived_at && can(b, p.id, 'create')) ? ' You can also add something for yourself above.' : ''}</p>
    ${near.length ? `<p>${esc(where)}'s spaces:</p><p class="pm-empty-links">${near.map((p) => `<a class="btn btn-sm" href="${projectHref(p.key)}">${spaceName(b, p, { small: true })}</a>`).join(' ')}</p>` : ''}
    <p><a class="btn" href="#/projects/all">Look at the Spaces</a> <button type="button" class="btn btn-ghost" data-shortcuts>Keyboard shortcuts</button></p></div>`;
}

/**
 * C7: what isn't yours to do right now, in one card: Watching, Worked on, Viewed, Finished (tabs; the last one
 * picked stays picked). "Copy what I finished" sits on the Finished tab.
 */
function otherWork(tabs, table) {
  const shown = tabs.filter(([, , list]) => list.length);
  if (!shown.length) return '';
  const on = shown.some(([k]) => k === view.other) ? view.other : shown[0][0];
  return `<section class="pm-mine-more"><span role="tablist" class="pm-seg" aria-label="Other work">${shown.map(([k, l, list, , n = list.length]) => `<button type="button" role="tab" data-mw-tab="${k}" aria-selected="${k === on}">${esc(l)} <span class="muted">${n}</span></button>`).join('')}</span>
    ${shown.map(([k, , list, note]) => `<div data-mw-pane="${k}" ${k === on ? '' : 'hidden'}>${note ? `<p class="muted small">${esc(note)}</p>` : ''}
      ${k === 'finished' ? '<p><button type="button" class="btn btn-sm" id="mw-summary" title="A plain list of what you finished, to paste into a self-evaluation or a report">Copy what I finished</button></p>' : ''}
      ${table(list, k)}</div>`).join('')}</section>`;
}
