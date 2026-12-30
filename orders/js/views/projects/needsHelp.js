/** Dashboards → Dashboard: the numbers at the top, and "Who needs help": every Space on one scale, by CE division, the latest first. */
import { esc } from '../../ui.js';
import { icon } from '../../../../shared/icons.js';
import { bar, divisionDot, face } from '../../../../shared/look.js';
import { progressOf } from '../../projects/core.js';
import { personName, projectHref, spaceTile } from './kit.js';

/** key in pm.counts and ?show=, word, icon, how it was worked out. */
const FACTS = [['overdue', 'late', 'clock', 'Past their due date and not finished'], ['blocked', 'blocked', 'hourglass', 'Not finished, and flagged as blocked'],
  ['noowner', 'free to take', 'hand', 'Not finished, and nobody has them yet'], ['doing', 'being worked on', 'pencil', 'In a step that counts as in progress'], ['done', 'done', 'check', 'Finished']];
const TONE = { overdue: 'red', blocked: 'red', done: 'green' };

/** to(query, html, class, title): a link to the list it counts. */
export const factsHtml = (counts, to) => `<div class="pm-facts">${FACTS.map(([k, word, ico, how]) => {
  const n = counts[k] ?? 0;
  return to({ show: k }, `<span class="os-tile tone-${(n && TONE[k]) || 'blue'}" aria-hidden="true">${icon(ico, 18)}</span><span><strong>${n}</strong>${word}</span>`, '', how);
}).join('')}</div>`;

/** Who leads a Space: its own lead, else the one who leads its subsystem (org: person_org). */
export function leadOf(b, p, org) {
  const led = p.lead_id || (p.subsystem_id && org.find((o) => o.leads && o.subsystem_id === p.subsystem_id)?.user_id);
  return b.people.some((x) => x.id === led) ? led : '';
}

/**
 * spaces: the ones in scope. groups: pm.rollup's (progress, every car). items: what's open, for the car shown; late: the ids of
 * those that are late; free(item): nobody has it. Late, blocked and free share one scale, so any two bars can be compared.
 */
export function needsHelpHtml(b, { spaces, groups, items, late, free, org, to }) {
  const rows = spaces.map((p) => {
    const mine = items.filter((i) => i.project_id === p.id);
    return { p, pr: progressOf(groups.filter((g) => g.project_id === p.id)), overdue: mine.filter((i) => late.has(i.id)).length, blocked: mine.filter((i) => i.blocked).length, noowner: mine.filter(free).length };
  }).sort((x, y) => y.overdue - x.overdue || y.blocked - x.blocked || y.noowner - x.noowner || x.p.name.localeCompare(y.p.name));
  const most = Math.max(1, ...rows.flatMap((r) => [r.overdue, r.blocked, r.noowner]));
  const divOf = (p) => p.division_id || b.subsystemById.get(p.subsystem_id)?.division_id || '';
  const divs = [...b.divisions.filter((d) => !d.archived_at), { id: '', name: 'Other Spaces' }];
  const known = (p) => (divs.some((d) => d.id === divOf(p)) ? divOf(p) : '');
  const cell = (r, k, word, look = '') => `<td class="pm-help-n">${r[k]
    ? to({ show: k, space: r.p.key }, `<span class="pm-help-bar${look}"><i style="width:${((r[k] / most) * 100).toFixed(1)}%"></i></span><b>${r[k]}</b><span class="sr-only"> ${word} in ${esc(r.p.name)}</span>`)
    : '<span class="muted">0</span>'}<span class="pm-help-k" aria-hidden="true"> ${word}</span></td>`;
  const row = (r) => {
    const lead = leadOf(b, r.p, org);
    return `<tr><td><a class="pm-help-name" href="${projectHref(r.p.key)}">${spaceTile(b, r.p)}${esc(r.p.name)}</a></td>
      <td class="pm-help-done"${r.pr.total ? ` title="${esc(`${r.pr.byCount.how}: ${r.pr.done} of ${r.pr.total}`)}"` : ''}>${r.pr.total ? `${bar([{ n: r.pr.done, name: 'done' }, { n: r.pr.doing, name: 'in progress', look: 'soft' }, { n: r.pr.todo, name: 'to do', look: 'rest' }])}<b>${r.pr.byCount.value}%</b>` : '<span class="muted">No items yet</span>'}</td>
      ${cell(r, 'overdue', 'late', ' is-late')}${cell(r, 'blocked', 'blocked', ' is-blocked')}${cell(r, 'noowner', 'free')}<td class="pm-help-lead">${lead ? face(personName(b, lead)) : ''}</td></tr>`;
  };
  return `<table class="pm-help"><thead><tr><th scope="col">Space</th><th scope="col">Done</th><th scope="col">${icon('clock', 13)} Late</th><th scope="col">${icon('hourglass', 13)} Blocked</th><th scope="col">${icon('hand', 13)} Free to take</th><th scope="col">Lead</th></tr></thead>${
    divs.map((d) => {
      const list = rows.filter((r) => known(r.p) === d.id);
      return list.length ? `<tbody><tr class="pm-help-div"><th colspan="6" scope="rowgroup">${divisionDot(d.id)} ${esc(d.name)}</th></tr>${list.map(row).join('')}</tbody>` : '';
    }).join('')}</table>`;
}
