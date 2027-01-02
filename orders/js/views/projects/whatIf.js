/**
 * The Timeline's What-if: dates are only tried out. While it's on, an item open beside the chart shows the tried dates and changes
 * only those (kit.js → ieInner, inline.js); nothing is saved until "Apply to the plan".
 */
let plan = null;   // { at: the page, dates(id) → { start, due } or null, change(id, start, due) → false when the item isn't on this chart }
const page = () => location.hash.split('?')[0];

/** The Timeline says, each time it's drawn, whether a plan is being tried (null: no). */
export const setPlan = (p) => (plan = p && { ...p, at: page() });
/** The plan being tried on the page that's open, or null. */
export const trying = () => (plan?.at === page() ? plan : null);
/** The item as it shows: with the tried dates, if there are any. */
export function withTried(i) {
  const t = trying()?.dates(i.id);
  return t ? { ...i, start_date: t.start, due_date: t.due, tried: true } : i;
}
