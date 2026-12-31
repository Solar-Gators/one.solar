/**
 * Who runs a Space, and why, in the words People has for them: the Overview's "Run it" and Settings → People say the same, in the
 * same order, the lead first. The rows come from the database (pm_space_people, 159). No page code here: tests/whoRuns.test.mjs uses it.
 */
const LEADS = ['subsystem_lead', 'lead', 'ce'];   // who comes first, too
const REST = { subsystem: 'In the subsystem', added: 'Added here' };

const labelOf = (roles, key, label) => (roles.find((r) => r.key === key) || roles.find((r) => (r.label || '').trim().toLowerCase() === label.toLowerCase()))?.label || label;
const word = (roles, k) => (k === 'subsystem_lead' ? labelOf(roles, k, 'Subsystem Lead') : k === 'ce' ? labelOf(roles, k, 'Chief Engineer') : 'Space lead');

/**
 * What makes them run it, as words: their place as a lead, or that somebody added them to run it, or that they are an Admin. When it's
 * none of those, what is known: never a role they don't have.
 * at: { roles: the site's roles, has: the role keys of this person, levels: this Space's levels (cfg.roles) }
 */
export function runsBecause(row, { roles = [], has = [], levels = [] } = {}) {
  const words = LEADS.filter((k) => row.why.includes(k)).map((k) => word(roles, k));
  if (row.why.includes('added') && levels.find((r) => r.id === row.role_id)?.key === 'manager') words.push(REST.added);
  if (words.length) return words;
  return has.includes('admin') ? [labelOf(roles, 'admin', 'Admin')] : row.why.map((k) => REST[k]).filter(Boolean);
}

/** Every reason this person is here, for Settings → People. */
export const hereBecause = (row, at = {}) => [...new Set([...(row.level === 'runs' ? runsBecause(row, at) : LEADS.filter((k) => row.why.includes(k)).map((k) => word(at.roles || [], k))),
  ...Object.keys(REST).filter((k) => row.why.includes(k)).map((k) => REST[k])])];

/** The lead first, among those who run it; the others stay as they came (by name). */
export function leadFirst(rows) {
  const place = (r) => (r.level !== 'runs' ? LEADS.length + 1 : Math.min(LEADS.length, ...LEADS.map((k, i) => (r.why.includes(k) ? i : LEADS.length))));
  return rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => place(a) - place(b) || i - j).map(([r]) => r);
}
