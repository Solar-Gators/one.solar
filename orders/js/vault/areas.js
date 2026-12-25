/**
 * What a click on the 3D model picks. No page and no 3D library; tested by tests/vaultCore.test.mjs.
 *
 * A model can say it itself: extras.area on a part = [division, subsystem, project]. A part without one belongs to the
 * nearest assembly around it (its name matched to an area's), or to itself when nothing is around it.
 * node: { name, userData: { area? }, parent }, like the 3D library's own objects.
 */
/** A part's name as its maker wrote it (the 3D library changes some letters and keeps the original aside). */
export const labelOf = (n) => String(n?.userData?.name || n?.name || '').replace(/_/g, ' ').trim();
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const keyOf = (path) => path.join(' / ').slice(0, 300);

/** parts: the named parts with a shape, root: the whole car. Returns [{ key, name, path, parts }], sorted, and of(part). */
export function findAreas(parts, root) {
  const areas = new Map(), byPart = new Map();
  const put = (path, part) => {
    const key = keyOf(path);
    if (!areas.has(key)) areas.set(key, { key, name: path.at(-1), path, parts: [] });
    areas.get(key).parts.push(part);
    byPart.set(part, areas.get(key));
  };
  const rest = [];
  for (const p of parts) (Array.isArray(p.userData?.area) && p.userData.area.length ? put(p.userData.area.map(String), p) : rest.push(p));
  const known = [...areas.values()];
  for (const p of rest) {
    let up = p.parent;
    while (up && up !== root && !labelOf(up)) up = up.parent;
    if (!up || up === root) { put([labelOf(p) || 'Part'], p); continue; }
    let match = null;
    for (let x = up; x && x !== root && !match; x = x.parent) match = known.find((a) => same(a.name, labelOf(x)));
    match ? put(match.path, p) : put([labelOf(up)], p);
  }
  return { list: [...areas.values()].sort((a, b) => (a.path.length < 2) - (b.path.length < 2) || a.path.join('\0').localeCompare(b.path.join('\0'))), of: (p) => byPart.get(p) || null };
}
