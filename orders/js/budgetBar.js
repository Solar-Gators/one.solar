/**
 * What one request does to its budget: how much is left (or over) after it, over a bar with what's used and this one's part.
 * Only for people who may see Finances (workflow.js seesBudgets): the page asks for the budgets, and only then has something to draw.
 */
import { esc, fmtMoney } from './ui.js';
import { bar } from '../../shared/look.js';

/** "$350", and "$350.25" when there are cents. */
export const plainMoney = (n) => fmtMoney(n).replace(/\.00$/, '');
const cents = (n) => Math.round(n * 100) / 100;

/** The numbers: b is a row of budgetRows() (workflow.js); now: this request's amount, 0 once it's counted; waiting: others that wait. */
export function budgetAfter(b, now, { waiting = 0 } = {}) {
  const left = cents(b.amount - b.used - now - waiting);
  return { left, over: left < 0, share: b.amount > 0 ? (b.used + now + waiting) / b.amount : 0 };
}
const parts = (b, now, waiting, { left, over }) => [
  { n: Math.max(0, b.used), name: 'used', look: over && !now ? 'over' : 'used' }, { n: waiting, name: 'waiting for approval', look: 'wait' },
  { n: now, name: 'this one', look: over ? 'over' : 'main' }, { n: Math.max(0, left), name: 'left', look: 'rest' }];
const said = (b, now, waiting) => `${b.value} budget: ${plainMoney(b.used)} used${waiting ? `, ${plainMoney(waiting)} waiting for approval` : ''}${now ? `, this one ${plainMoney(now)}` : ''}, of ${plainMoney(b.amount)}`;

/** The whole of it, on a request. near: from which share it says how much is used. moreHtml: a line under it. short: one line over the bar, and the rest where you point at it. */
export function budgetBar(b, now, { waiting = 0, near = 1, moreHtml = '', short = false } = {}) {
  const a = budgetAfter(b, now, { waiting });
  const more = [[b.used, 'used'], [waiting, 'waiting for approval'], [now, 'this one'], [b.amount, 'budget']].filter(([n, name]) => n || name === 'used').map(([n, name]) => `${plainMoney(n)} ${name}`);
  const key = (look, label, n) => `<span>${look ? `<i class="is-${look}" aria-hidden="true"></i>` : ''}${label} <b>${plainMoney(n)}</b></span>`;
  return `<div class="budget-after${a.over ? ' is-over' : ''}${short ? ' is-short' : ''}"><p><span class="muted">${a.over ? 'Over' : 'Left'} in ${esc(b.value)}${now ? ' after this' : ''}</span>
    <strong>${plainMoney(Math.abs(a.left))}</strong>${!a.over && a.share >= near ? ` <span class="muted">${Math.round(a.share * 100)}% used</span>` : ''}</p>
    ${bar(parts(b, now, waiting, a), { said: said(b, now, waiting), point: short && more })}${short ? '' : `
    <p class="budget-key muted">${key(a.over && !now ? 'over' : 'used', 'Used', b.used)}${waiting ? key('wait', 'Waiting for approval', waiting) : ''}${now ? key(a.over ? 'over' : 'main', 'This one', now) : ''}${key('', 'Budget', b.amount)}</p>`}${moreHtml}</div>`;
}
/** The same in a row or on a card: the amount left and a thin bar. */
export function budgetLeft(b, now) {
  const a = budgetAfter(b, now);
  return `<span class="budget-row-after${a.over ? ' is-over' : ''}"><span><strong>${plainMoney(Math.abs(a.left))}</strong> ${a.over ? 'over' : 'left'}${now ? ' after it' : ''}</span>${bar(parts(b, now, 0, a), { said: said(b, now, 0) })}<span class="muted">${esc(b.value)}</span></span>`;
}
