/**
 * Home, above "Waiting on you": one line for each group you lead, with how much there is to review, late, stuck and free to take. Each
 * number opens the list it counted; what is zero isn't there, and a group with nothing has no line.
 *
 * Who leads a group: the side menu's own groups (shared/my-groups.js) know it, by the site's rights. The numbers are pm_counts
 * with the lists' own conditions (orders/js/projects/quickWork.js), for the car a Space opens on. Whoever leads nothing asks nothing.
 */
import { currentCar, quickCounted, reviewSteps, workNow } from '../orders/js/projects/quickWork.js';
import { appUrl } from '../shared/onesolar.js';
import { kindTile } from '../shared/look.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** The list's button, and the words after the number. */
const SHOWN = [['review', 'to review'], ['late', 'late'], ['blocked', 'stuck'], ['noowner', 'free to take']];
const AT_ONCE = 3;   // groups in one question: pm_counts takes 12 conditions

const rows = async (query) => {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
};
/** groups: the menu's, with `leads` (the Space's id) on the ones you lead. → what leadNumbers needs; asked once a visit, in one wait */
export async function leadWork(db, groups) {
  const led = groups.filter((g) => g.leads), ids = led.map((g) => g.leads);
  if (!ids.length) return [];
  const of = (table, columns) => db.from(table).select(columns).in('project_id', ids);
  const [programs, statuses, transitions, types, roles] = await Promise.all([
    rows(db.from('pm_programs').select('id, name, sort, start_date, is_current, archived_at')),
    rows(of('pm_statuses', 'id, project_id, workflow_id, category, sort')),
    rows(of('pm_transitions', 'project_id, workflow_id, from_status, require_approval, role_ids')),
    rows(of('pm_types', 'project_id, name, level')),
    rows(of('pm_roles', 'id, project_id, key').eq('key', 'builder')),
  ]);
  const car = currentCar(programs) && workNow(programs);
  return led.map((g) => {
    const its = (r) => r.project_id === g.leads;
    const cfg = { statuses: statuses.filter(its), transitions: transitions.filter(its), types: types.filter(its), roles: roles.filter(its) };
    const shown = SHOWN.filter(([k]) => k !== 'review' || reviewSteps(cfg).any);
    return { group: g, filters: shown.map(([k]) => [k, { all: [quickCounted(k, cfg), { f: 'project', v: g.leads }, ...(car ? [car] : [])] }]) };
  });
}
/** → [{ group, counts: { review, late, noowner } }], only the groups that have something */
export async function leadNumbers(db, work) {
  const parts = Array.from({ length: Math.ceil(work.length / AT_ONCE) }, (_, i) => work.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
  const found = Object.assign({}, ...await Promise.all(parts.map((part) => rows(db.rpc('pm_counts', { p_project: null,
    p_filters: Object.fromEntries(part.flatMap((w) => w.filters.map(([k, c]) => [`${w.group.key} ${k}`, c]))) })))));
  return work.map(({ group }) => ({ group, counts: Object.fromEntries(SHOWN.map(([k]) => [k, found[`${group.key} ${k}`] || 0])) }))
    .filter((w) => SHOWN.some(([k]) => w.counts[k]));
}

/** The lines, or '' when there is nothing. */
export const leadHtml = (list) => (list.length ? `<section class="today-card ld" aria-label="${list.length > 1 ? 'Groups you lead' : 'The group you lead'}">${list.map(({ group: g, counts }) => {
  const space = appUrl(`projects/#/projects/p/${g.key}`);
  return `<div class="ld-line"${g.tone ? ` style="--division:var(--tone-${Number(g.tone)})"` : ''}><a class="ld-name" href="${esc(space)}">${kindTile(g.icon, { size: 'sm', name: '', division: g.division })}<span>${esc(g.name)}</span></a>${
    SHOWN.filter(([k]) => counts[k]).map(([k, words]) => `<a class="ld-fig is-${k}" href="${esc(`${space}/list?quick=${k}`)}" aria-label="${esc(`${g.name}: ${counts[k]} ${words}`)}"><b>${counts[k]}</b>${words}</a>`).join('')}</div>`;
}).join('')}</section>` : '');
