/**
 * Which color each budget category has in Finances: the cash flow, the pie and the budget list all read `tone` from here, and an
 * earlier season's categories keep the color they have in this one (tests/financeColors.test.mjs).
 *   a division, or something named like one           its color on the CE Scope Map
 *   named like a subsystem                            a shade of its division's (4, "4b", "4c"), when the division isn't a category itself
 *   the biggest of the rest                           a tone nothing above uses
 * Six have a color of their own; the others, and "No category", are 0. None is green or red: those mean something. (Yellow and orange are the owner's choice.)
 */
import { divisionTone, plainName as plain } from '../../shared/look.js';
import { budgetTable, NO_CATEGORY } from './ledger.js';
import { budgetTree } from './financeMath.js';

export const COLORED = 6;
const SHADES = ['', 'b', 'c'];
const key = (v) => String(v ?? '').trim().toLowerCase();

/**
 * A function: the budget table's rows → the same rows, each with its `tone`.
 * budgets: this season's ({ amounts, order, parents }), whatever season the rows are from. nowCalled: an old name → today's.
 * org: { subsystems: [{ name, division_id }] } or null. divisions: what loadDivisionColors gave.
 */
export function categoryColors({ budgets = {}, org = null, divisions = [], nowCalled = (name) => name }) {
  const division = (name) => divisionTone(name, divisions);
  const above = (name) => {   // two subsystems written alike, in two divisions, say nothing, unless one is exactly this
    const alike = (org?.subsystems || []).filter((s) => plain(s.name) === plain(name));
    const exact = alike.find((s) => key(s.name) === key(name)) || (new Set(alike.map((s) => s.division_id)).size === 1 && alike[0]);
    return exact ? divisionTone(exact.division_id, divisions) : 0;
  };
  /**
   * names, the biggest first → Map(name → tone). all: every name on the picture, also what's under them. was: the colors to keep.
   */
  const share = (names, all, was = new Map()) => {
    const tones = new Map(names.filter(division).map((n) => [key(n), division(n)]));
    const shown = new Set([...names, ...all].map(division).filter(Boolean));
    const taken = new Set();   // by something that isn't of that division
    const has = (t) => [...tones.values()].some((x) => String(x) === String(t));
    for (const n of names) {
      const old = was.get(key(n)), tone = parseInt(old, 10);
      if (tones.has(key(n)) || old === undefined || shown.has(tone) || (old && has(old))) continue;
      tones.set(key(n), old);
      if (above(n) !== tone) taken.add(tone);
    }
    let room = COLORED - [...tones.values()].filter(Boolean).length;
    const waiting = [];
    for (const n of names) {
      if (tones.has(key(n))) continue;
      const tone = above(n);
      const shade = tone && !shown.has(tone) && !taken.has(tone) ? SHADES.find((x) => !has(`${tone}${x}`)) : undefined;
      if (room <= 0) tones.set(key(n), 0);
      else if (shade === undefined) waiting.push(n);
      else tones.set(key(n), shade ? `${tone}${shade}` : tone);
      room -= 1;
    }
    for (const n of waiting) {
      const used = new Set([...shown, ...[...tones.values()].map((t) => parseInt(t, 10))]);
      tones.set(key(n), [1, 2, 3, 4, 5, 6].find((t) => !used.has(t)) || 0);
    }
    return tones;
  };
  const big = (rows) => budgetTree(rows).filter((r) => r.category !== NO_CATEGORY && (r.share || r.spent || r.pipeline)).map((r) => r.category);
  const base = budgetTable([], budgets.amounts, budgets.order, budgets.parents).rows;
  const seen = (rows) => rows.filter((r) => r.budget || r.spent || r.pipeline).map((r) => r.category);
  const now = share(big(base), seen(base));
  return (rows) => {
    const names = big(rows);
    const tones = share(names, seen(rows), new Map(names.map((n) => [key(n), now.get(key(nowCalled(n)))]).filter(([, t]) => t !== undefined)));
    const up = [];
    return rows.map((r) => {   // what's under a category has its color, unless it's a division itself
      up.length = r.depth || 0;
      const tone = r.category === NO_CATEGORY ? 0 : division(r.category) || (r.depth ? up[r.depth - 1] : tones.get(key(r.category))) || 0;
      up.push(tone);
      return { ...r, tone };
    });
  };
}
