/** Dashboards → "On schedule?": the page. How each answer is worked out is in projects/onSchedule.js. */
import { esc, fmtDate, plainText } from '../../ui.js';
import { HEALTH } from './updates.js';
import { dateChip } from '../../../../shared/look.js';
import { itemHref, projectHref } from './kit.js';
import { onSchedule, ANSWER } from '../../projects/onSchedule.js';

/** The answers for these Spaces, with updates in this site's words. */
export const judgeSpaces = (rows, today) => onSchedule(rows, today, Object.fromEntries(Object.entries(HEALTH).map(([k, v]) => [k, v[0]])));

const chip = (k) => `<span class="chip-tone tone-${ANSWER[k][1]}">● ${ANSWER[k][0]}</span>`;

export function scheduleHtml(b, { answer, late, rows, reached = new Map() }) {
  if (!rows.length) return '<section class="card"><p class="muted">No Spaces in scope.</p></section>';
  const n = (k) => rows.filter((r) => r.answer === k).length;
  const say = {
    behind: `No. ${late.length} milestone${late.length === 1 ? ' is' : 's are'} past ${late.length === 1 ? 'its' : 'their'} date, in ${n('behind')} Space${n('behind') === 1 ? '' : 's'}.`,
    risk: `So far, but ${n('risk')} Space${n('risk') === 1 ? ' is' : 's are'} at risk.`,
    ok: 'Yes. No milestone is late.',
    none: 'Can\'t say yet: no Space has a milestone with a date.',
  }[answer];
  return `<section class="card pm-sched"><h2>Is it on schedule?</h2><p class="pm-sched-say">${chip(answer)} <strong>${esc(say)}</strong></p>
      <div class="table-wrap"><table class="table stack-mobile"><thead><tr><th>Space</th><th>Answer</th><th>Why</th><th title="Milestones reached ÷ all milestones">Milestones</th><th>Next milestone</th><th>Latest update</th></tr></thead><tbody>${rows.map((r) => `<tr>
        <td class="cell-primary" data-label="Space"><a href="${projectHref(r.space.key)}"><strong>${esc(r.space.name)}</strong></a></td>
        <td data-label="Answer">${chip(r.answer)}</td><td data-label="Why">${esc(r.why)}</td>
        <td data-label="Milestones"${(reached.get(r.space.id)?.value ?? null) !== null ? ` title="${esc(reached.get(r.space.id).how)}">${reached.get(r.space.id).value}%` : '><span class="muted">None</span>'}</td>
        <td data-label="Next milestone">${r.next ? `<span><a href="${itemHref(r.next.key)}">${esc(r.next.title)}</a> <span class="muted small">${esc(fmtDate(r.next.due_date))}</span></span>` : '<span class="muted">None ahead</span>'}</td>
        <td data-label="Latest update">${r.update ? `<span>${esc(HEALTH[r.update.health][0])} <span class="muted small">${esc(fmtDate(r.update.created_at))} · ${esc(plainText(r.update.body).slice(0, 90))}</span></span>` : '<span class="muted">None posted</span>'}</td></tr>`).join('')}</tbody></table></div></section>
    ${late.length ? `<section class="card"><h2>Milestones past their date <span class="muted">${late.length}</span></h2><ul class="pm-mini">${late.map((x) => `<li><a href="${itemHref(x.m.key)}">${esc(x.m.title)}</a>
      <span class="muted small">${esc(x.space.name)} · was due ${esc(fmtDate(x.m.due_date))}</span> ${dateChip(x.m.due_date)}</li>`).join('')}</ul>
      <p class="hint">Reached one already? Move it to done. Is the date wrong? Change it on the item.</p></section>` : ''}
    <p class="hint">Behind: a milestone's date has passed. At risk: the next one is within three weeks and something in that Space is overdue or blocked, or its last update says so. Only Spaces you can see are counted.</p>`;
}
