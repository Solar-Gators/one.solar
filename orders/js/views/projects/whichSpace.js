/** Which Space a new item made over every Space (the Timeline) is most likely for. */

/** A Space's division: its own, or its subsystem's. */
export const divisionOf = (b, p) => p.division_id || b.subsystemById.get(p.subsystem_id)?.division_id || '';
/** Is this Space in what the Timeline is zoomed into ({ kind: 'division' | 'subsystem', id }, or null: everything)? */
export const inZoom = (b, p, focus) => !focus || (focus.kind === 'subsystem' ? p.subsystem_id : divisionOf(b, p)) === focus.id;

/**
 * Of the Spaces somebody may add to (`mine`), the likely ones, best first. One: that's the one. `shown`: the ids of those with a row
 * now. Zoomed into nothing, it's the Space of their own subsystem.
 */
export function likelySpaces(b, mine, focus, shown) {
  if (!focus) return mine.filter((p) => p.subsystem_id && p.subsystem_id === b.myOrg?.subsystem_id);
  const here = mine.filter((p) => inZoom(b, p, focus));
  const seen = here.filter((p) => shown.includes(p.id));
  return seen.length === 1 ? seen : [...seen, ...here.filter((p) => !seen.includes(p))];
}
