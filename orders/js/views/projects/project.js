/**
 * Projects: one project's pages (Board, Timeline, Calendar, List, Files, Overview, Settings) and the
 * same List / Board / Timeline / Calendar across every project I can see. Each page gets a "scope":
 *   { b, project, cfg, cfgOf(item), statuses, types, fields, projectIds, rerender, params, base }
 * so one view works for one project or for all of them.
 */
import { esc, takeFlash } from '../../ui.js';
import { needsDatabase, loadBase, loadConfig, shapesFor, header, projectTop, pairSwitch, spaceTab, projectHref, itemHref } from './kit.js';
import { renderList } from './list.js';
import { loadViews } from './saved.js';
import { renderBoard } from './board.js';
import { cycleSwitch, bindCycleSwitch, carFilter, carsAt, otherCarNote } from './cycles.js';
import { stayAfterNew } from './command.js';
import { bindPeekLinks, openPeek, relisted } from '../../peek.js';
import { appTitle } from '../../../../shared/icons.js';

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
  const opts = { ctx: { config: ctx.config, rerender: ctx.rerender, slim: /\/timeline$/.test(base) }, share };   // slim: room for the chart
  bindPeekLinks(body, opts);
  // the address as it is now: an item may have been opened or closed while this was being drawn
  const key = new URLSearchParams(location.hash.split('?')[1]).get('item');
  if (key) openPeek(body, itemHref(key), opts);
}

const lazy = {
  backlog: () => import('./backlog.js').then((m) => m.renderBacklog),
  timeline: () => import('./timeline.js').then((m) => m.renderTimeline),
  calendar: () => import('./calendar.js').then((m) => m.renderCalendar),
  overview: () => import('./overview.js').then((m) => m.renderOverview),
  docs: () => import('./docs.js').then((m) => m.renderDocs),
  files: () => import('./spFiles.js').then((m) => m.renderSpaceFiles),
  settings: () => import('./settings.js').then((m) => m.renderSettings),
};

export async function renderProject(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return void (el.innerHTML = missing);
  const [key, asked = '', sub = '', sub2 = ''] = ctx.params.parts;
  const tab = spaceTab(asked);   // a Space opens on its Board
  const b = await loadBase();
  const project = b.projectByKey.get(key.toUpperCase());
  if (!project) {
    el.innerHTML = `<section class="card no-access"><h1>No Space "${esc(key)}"</h1><p>It doesn't exist, or it's private and you haven't been added to it.</p>
      <div class="form-actions"><button type="button" class="btn" data-ask-access="works:${esc(key)}">Ask for access</button><a class="btn btn-primary" href="#/projects/all">All Spaces</a></div></section>`;
    return;
  }
  carsAt(b, project.id);
  if (['list', 'board'].includes(tab)) loadViews().catch(() => {});   // it asks for these next: with the rest, one wait less (it says so if they don't load)
  const cfg = await loadConfig(b, project.id);
  const scope = { b, project, cfg, cfgOf: () => cfg, statuses: cfg.statuses, types: cfg.types, transitions: cfg.transitions, roles: cfg.roles, fields: cfg.fields, layouts: cfg.layouts, projectIds: [project.id],
    rerender: ctx.rerender, params: { ...ctx.params, sub, sub2 }, base: projectHref(project.key, tab), only: carFilter(b) };
  const work = !['settings', 'docs', 'files'].includes(tab);
  // 074: a space lasts across cars; the switcher picks which car's work shows (not on Settings or Files)
  el.innerHTML = `${takeFlash()}${projectTop(b, project, tab, work ? cycleSwitch(b) : '', cfg)}${work ? otherCarNote(b) : `<div class="pm-under">${pairSwitch(project, tab, cfg)}</div>`}<div data-body></div>`;
  bindCycleSwitch(el, b, ctx.rerender);
  stayAfterNew(project.id, ctx.rerender);   // the top bar's + New item adds to this Space and stays on this page
  const body = el.querySelector('[data-body]');
  if (PEEK_TABS.includes(tab)) peekItems(body, ctx, scope.base);
  const view = { list: renderList, board: renderBoard }[tab] || (await lazy[tab]?.());
  if (!view) return void (location.hash = projectHref(project.key));
  await view(body, scope);
  relisted(body);   // an item open beside it: the rows are here now, so ↑ ↓ know where they are
}

/** List, Boards, Timeline and Calendar over every project I can see. */
export async function renderAcross(el, ctx) {
  const missing = needsDatabase(ctx.config);
  if (missing) return void (el.innerHTML = missing);
  const which = ctx.params.parts[0];
  const b = await loadBase();
  carsAt(b, 'team');
  // 063: the car cycles chosen at the top (this car, the next, both, everything)
  const projectIds = b.projects.filter((p) => !p.archived_at).map((p) => p.id);   // 074: every space; the car filters the work
  if (['list', 'boards'].includes(which)) loadViews().catch(() => {});   // as above
  const shapes = await shapesFor(b, projectIds);
  const scope = { b, project: null, cfg: null, cfgOf: shapes.cfgOf, statuses: shapes.all.statuses, types: shapes.all.types, transitions: shapes.all.transitions, roles: shapes.all.roles, fields: [], projectIds,
    rerender: ctx.rerender, params: ctx.params, base: `#/projects/${which}`, only: carFilter(b) };
  const titles = { boards: ['Boards', 'Boards across spaces: statuses with the same name share a column.'], timeline: ['Timeline', 'Every Space on one timeline, with the dependencies between them.'],
    calendar: ['Calendar', 'Deadlines, milestones and Space events.'], list: ['All work', 'Search every item you can see.'] };
  el.innerHTML = `${takeFlash()}${header(appTitle('projects', titles[which][0]), titles[which][1], cycleSwitch(b))}${otherCarNote(b)}<div data-body></div>`;
  bindCycleSwitch(el, b, ctx.rerender);
  const body = el.querySelector('[data-body]');
  if (!projectIds.length) return void (body.innerHTML = `<div class="empty"><p><strong>No Spaces yet.</strong></p><p><a class="btn btn-primary" href="#/projects/all">Spaces</a></p></div>`);
  if (PEEK_TABS.includes(which)) peekItems(body, ctx, `#/projects/${which}`);
  await ({ list: renderList, boards: renderBoard }[which] || (await lazy[which]()))(body, scope);
  relisted(body);
}
