/**
 * The E-board goes with a position (200): whoever has a position with the tick "Part of the E-board" (roles.in_eboard) has the
 * role 'eboard' beside it. That is for permissions and groups; where somebody's roles are shown or picked, only the position is.
 */
const EBOARD = 'eboard';

/** Role keys as they are shown: without the E-board that came along with one of them. roles: [{ key, in_eboard }]. */
export const shownRoles = (keys, roles) => (!keys?.includes(EBOARD) || !(roles || []).some((r) => r.in_eboard && keys.includes(r.key)) ? keys || [] : keys.filter((k) => k !== EBOARD));
/** On the E-board by hand, from before 200. p: { roles, board: their row of it }. */
export const boardByHand = (p) => Boolean(p.roles.includes(EBOARD) && !p.board?.auto);
/** Role keys being picked: the E-board comes by itself with one of them. A Chief Engineer's leaves evaluations out, so by hand it stays beside that. */
export const pickedRoles = (keys, roles) => (roles.some((r) => r.in_eboard && r.eboard_evals !== false && keys.includes(r.key)) ? keys.filter((k) => k !== EBOARD) : keys);

/** Does this permission count? Not one about evaluations from the E-board of somebody who is only Chief Engineer (role_gives in 200). */
const gives = (all, permission) => all !== false || !permission.startsWith('evals.');
/** What somebody may do. rows: their rows of profile_roles; grants: [{ role, permission }] of at least those roles and Member (096: for everyone on the team). */
export function permissionsOf(rows, grants) {
  const onTeam = rows.some((r) => r.role !== 'guest' && r.role !== 'alumni');
  return new Set(grants.filter((g) => (onTeam && g.role === 'member') || rows.some((r) => r.role === g.role && gives(r.in_evals !== false || !r.auto, g.permission))).map((g) => g.permission));
}
/** What each position gives through the E-board, as rows of its own. */
export const boardGrants = (grants, roles) => grants.filter((g) => g.role === EBOARD)
  .flatMap((g) => roles.filter((r) => r.in_eboard && gives(r.eboard_evals, g.permission)).map((r) => ({ ...g, role: r.key })));
/** Can this role be given to a person? Not the E-board, once positions can have the tick. */
export const canBeGiven = (role) => role.key !== EBOARD || role.in_eboard === undefined;
/** Can this role have the tick at all? */
export const canBeOnBoard = (role) => role.in_eboard !== undefined && !['member', 'guest', 'alumni', EBOARD].includes(role.key);
