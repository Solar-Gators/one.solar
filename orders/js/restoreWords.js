/**
 * Admin → History → Restore: what the question says before anything is put back. change: { now, then } from the database (settings_version_change, 191),
 * which decides what a version puts back; here are only the words.
 */
const list = (names) => names.sort((a, b) => a.localeCompare(b)).join(', ');

/** ["Treasurer gains: Approve requests", "Member loses: …"], in the order of `roles` [{ key, label }]; permission(key) → its name. */
export function permissionChanges({ now, then }, roles, permission) {
  return roles.filter((r) => then[r.key]).flatMap(({ key, label }) => {
    const before = now[key] || [], after = then[key];
    const gains = after.filter((p) => !before.includes(p)).map(permission), loses = before.filter((p) => !after.includes(p)).map(permission);
    return [gains.length && `${label} gains: ${list(gains)}`, loses.length && `${label} loses: ${list(loses)}`].filter(Boolean);
  });
}

/** The parts that version doesn't have and that stay as they are now, as paths: ["push", "events.event_poll"]. */
export function staysAsNow(version, { now, then }) {
  const inside = (old, was, after, at) => Object.keys(after).flatMap((k) => {
    if (!(k in old)) return was && k in was ? [[...at, k].join('.')] : [];
    return at.length === 0 && ['events', 'templates'].includes(k) ? inside(old[k], was?.[k], after[k], [k]) : [];
  });
  return inside(version, now, then, []);
}
