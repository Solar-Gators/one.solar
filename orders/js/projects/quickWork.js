/**
 * What the quick buttons above a Space's lists count (Late, In review, No owner …) and which car's work shows first, as
 * conditions for pm_search and pm_counts. The lists (views/projects/quickFilters.js, cycles.js) and a lead's line on Home
 * (hub/leadGroups.js) both take them from here, so a number on Home and the list behind it can't differ. No page parts in here.
 */
import { isProcess } from './core.js';

export const OPEN = { f: 'category', op: 'ne', v: 'done' };
const some = (ids) => Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ({ f: 'status', op: 'in', v: ids.slice(i * 200, (i + 1) * 200) }));   // 200: the most one condition takes

/**
 * Where work waits for somebody to look at it, read from each workflow and never from a status's name:
 *   - a workflow that asks for approval: the steps an approval leads out of (and, in any workflow, whatever had its approval asked)
 *   - any other: the last step before done, when there is more than one step under way
 * A process (3D prints …) has none: its builders look at a request, and its last step waits for whoever asked.
 * cfg: { statuses, transitions, roles } of one or several Spaces → { ids, any: is there such a step or approval at all }
 */
export function reviewSteps({ statuses = [], transitions = [], roles = [] }) {
  const ids = [];
  let any = false;
  for (const flow of new Set(statuses.map((s) => s.workflow_id))) {
    const steps = statuses.filter((s) => s.workflow_id === flow).sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));
    const space = steps[0].project_id, its = (r) => !space || !r.project_id || r.project_id === space;
    const gates = transitions.filter((t) => t.workflow_id === flow && t.require_approval);
    if (gates.length) {
      any = true;
      ids.push(...steps.filter((s) => s.category !== 'done' && gates.some((t) => t.from_status === s.id)).map((s) => s.id));
    } else if (!isProcess({ roles: roles.filter(its), transitions }, { workflow_id: flow })) {
      const doing = steps.filter((s) => s.category === 'doing');
      if (doing.length > 1) ((any = true), ids.push(doing.at(-1).id));
    }
  }
  return { ids, any };
}

/** One button's condition, or null. Projects are headings, not work to hand out, so "No owner" leaves them out. cfg: as above, with the types. */
export function quickWork(k, cfg = {}) {
  const top = [...new Set((cfg.types || []).filter((t) => t.level === 0).map((t) => t.name))];
  return ({
    mine: () => ({ f: 'owner', v: 'me' }),
    week: () => ({ all: [OPEN, { f: 'due', op: 'within', v: 7 }] }),
    late: () => ({ all: [OPEN, { f: 'overdue' }] }),
    blocked: () => ({ all: [OPEN, { f: 'blocked' }] }),
    noowner: () => ({ all: [OPEN, { f: 'unassigned' }, ...(top.length ? [{ f: 'type_name', op: 'nin', v: top }] : [])] }),
    review: () => ({ all: [OPEN, { any: [{ f: 'awaiting' }, ...some(reviewSteps(cfg).ids)] }] }),
  })[k]?.() || null;
}
/** What its number counts: the unfinished ones. */
export const quickCounted = (k, cfg) => ({ all: [OPEN, quickWork(k, cfg)] });

/** Car cycles that aren't archived, oldest first (by start date, then the order they were set in). */
export const carsInOrder = (programs) => programs.filter((g) => !g.archived_at)
  .sort((a, z) => ((a.start_date || '9999') < (z.start_date || '9999') ? -1 : (a.start_date || '9999') > (z.start_date || '9999') ? 1 : (a.sort - z.sort) || a.name.localeCompare(z.name)));
export const currentCar = (programs) => carsInOrder(programs).find((g) => g.is_current) || carsInOrder(programs)[0] || null;
/** The work of these cars (ids; null: every car). Items with no car count as the current car's. */
export function workOfCars(programs, ids) {
  if (!ids) return null;
  const inCars = { f: 'program', op: 'in', v: ids.length ? ids : ['00000000-0000-0000-0000-000000000000'] };
  return ids.includes(currentCar(programs)?.id) ? { any: [inCars, { f: 'program', op: 'empty' }] } : inCars;
}
/** What a Space opens on: the current car's work, or everything while there are no car cycles. */
export const workNow = (programs) => workOfCars(programs, currentCar(programs) ? [currentCar(programs).id] : null);
