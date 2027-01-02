/**
 * The E-board goes with a position (200): whoever has a position with the tick "Part of the E-board" (roles.in_eboard) has the
 * role 'eboard' beside it. That is for permissions and groups; where somebody's roles are shown or picked, only the position is.
 */
const EBOARD = 'eboard';

/** Role keys as they are shown: without the E-board that came along with one of them. roles: [{ key, in_eboard }]. */
export const shownRoles = (keys, roles) => (!keys?.includes(EBOARD) || !(roles || []).some((r) => r.in_eboard && keys.includes(r.key)) ? keys || [] : keys.filter((k) => k !== EBOARD));
/** On the E-board without a position that is part of it: given by hand, before 200. */
export const boardByHand = (keys, roles) => shownRoles(keys, roles).includes(EBOARD);
/** Can this role be given to a person? Not the E-board, once positions can have the tick. */
export const canBeGiven = (role) => role.key !== EBOARD || role.in_eboard === undefined;
/** Can this role have the tick at all? */
export const canBeOnBoard = (role) => role.in_eboard !== undefined && !['member', 'guest', 'alumni', EBOARD].includes(role.key);
