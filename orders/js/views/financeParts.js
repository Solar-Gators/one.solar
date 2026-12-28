/** Small pieces the pages of Finances share: whole dollars, the bar, month names and the "Show subcategories" switch. */
import { esc, fmtMoney } from '../ui.js';

// "Show subcategories" in the charts: remembered in this browser
const SUBS = 'onesolar.finances.subs';
let subsOn = null;
export function showSubs(to) {
  try {
    if (to !== undefined) localStorage.setItem(SUBS, to ? '1' : '');
    else subsOn ??= localStorage.getItem(SUBS) === '1';
  } catch { /* private window: it just isn't remembered */ }
  if (to !== undefined) subsOn = to;
  return !!subsOn;
}
export const subsSwitch = () => `<label class="fin-subs"><input type="checkbox" data-subs ${showSubs() ? 'checked' : ''}> Show subcategories</label>`;

/** "$1,532", or "-$1,532": whole dollars, for numbers read at a glance (the exact amount is in the title). */
export const whole = (n) => `${Math.round(n) < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A bar: spent, then approved (lighter), with a mark for today. gone: how much of the season has passed (0 to 1), or null. */
export function useBar({ budget, spent, pipeline = 0 }, gone = null) {
  if (!(budget > 0)) return '';
  const a = Math.max(0, Math.min(100, (spent / budget) * 100));
  const b = Math.max(0, Math.min(100 - a, (pipeline / budget) * 100));
  return `<span class="fin-bar${spent + pipeline > budget ? ' is-over' : ''}" title="${esc(`${fmtMoney(spent)} spent, ${fmtMoney(pipeline)} approved, of ${fmtMoney(budget)}`)}"><i style="width:${a}%"></i><i class="is-next" style="width:${b}%"></i>${
    gone > 0 && gone < 1 ? `<b style="left:${gone * 100}%"></b>` : ''}</span>`;
}

/** A round number at or above n for the top of a chart. */
export function niceTop(n) {
  if (!(n > 0)) return 1000;
  const step = 10 ** Math.floor(Math.log10(n));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((x) => x * step).find((x) => x >= n);
}
/** "2026-10" as "October 2026", or just "Oct". */
export const monthName = (m, short = '') => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-US', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
export const shortMoney = (n) => (Math.abs(n) >= 1000 ? `$${Math.round(n / 100) / 10}K` : `$${Math.round(n)}`);
