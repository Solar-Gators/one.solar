/**
 * What a click on the 3D model picks. No page and no 3D library; tested by tests/vaultCore.test.mjs.
 *
 * A click picks the whole subsystem. A subsystem its leads split picks its projects instead. The file says where a part belongs:
 * extras.area = [division, subsystem, project], or [division, subsystem] for a part in no project. A part without one goes with
 * the assembly around it: by its name if a project or subsystem is called that, else that assembly is one thing to pick.
 * An empty area is something no one picks, like wiring. extras.housing marks a box for other subsystems' parts: it's always picked by
 * itself, as its project, and not with its subsystem.
 * node: { name, userData: { area?, housing? }, parent }, like the 3D library's own objects.
 */
/** A part's name as its maker wrote it (the 3D library changes some letters and keeps the original aside). */
export const labelOf = (n) => String(n?.userData?.name || n?.name || '').replace(/_/g, ' ').trim();
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const keyOf = (path) => path.join(' / ').slice(0, 300);

/**
 * parts: the named parts with a shape, root: the whole car, split: the keys of the subsystems picked by project.
 * list: [{ key, name, path, parts, of }], each subsystem followed by its projects if it's split (of: the subsystem's key).
 * of(part): what a click on it picks.
 */
export function findAreas(parts, root, split = new Set()) {
  const pathOf = new Map(), rest = [];
  const housing = (p) => !!p.userData?.housing && pathOf.get(p)?.length > 2;
  for (const p of parts) if (Array.isArray(p.userData?.area) && !p.userData.area.length) continue; else (Array.isArray(p.userData?.area) && p.userData.area.length ? pathOf.set(p, p.userData.area.slice(0, 3).map(String)) : rest.push(p));
  const known = [...pathOf.values()];
  for (const p of rest) {
    let up = p.parent;
    while (up && up !== root && !labelOf(up)) up = up.parent;
    if (!up || up === root) { pathOf.set(p, [labelOf(p) || 'Part']); continue; }
    let match = null;
    for (let x = up; x && x !== root && !match; x = x.parent) match = known.find((k) => same(k.at(-1), labelOf(x))) || known.find((k) => k.length > 2 && same(k[1], labelOf(x)))?.slice(0, 2);
    pathOf.set(p, match || [labelOf(up)]);
  }
  const areas = new Map(), byPart = new Map();
  const put = (path, part, of = '') => {
    const key = keyOf(path);
    if (!areas.has(key)) areas.set(key, { key, name: path.at(-1), path, parts: [], of });
    areas.get(key).parts.push(part);
    return areas.get(key);
  };
  for (const [p, path] of pathOf) {
    if (housing(p)) { const a = put(path, p, keyOf(path.slice(0, 2))); a.housing = true; byPart.set(p, a); continue; }
    const sub = put(path.slice(0, 2), p);
    byPart.set(p, path.length > 2 && split.has(sub.key) ? put(path, p, sub.key) : sub);
    if (path.length > 2) sub.projects = true;   // it can be split
  }
  const last = (a) => /^other\b/i.test(a.path[1] || '');
  const list = [...areas.values()].sort((a, b) => (a.path.length < 2) - (b.path.length < 2) || (a.path[0] === b.path[0] && last(a) - last(b)) || a.path.join('\0').localeCompare(b.path.join('\0')));
  return { list, of: (p) => byPart.get(p) || null };
}
