/**
 * Events' data access (migration 064). Reads come straight from the ev_ tables (row-level security shows members
 * their own invitations and check-ins, hosts their events, and leads with "See attendance" everything); every
 * change is a database function that checks who's asking.
 */
import { supabase } from '../supabase.js';
import { allPages } from '../api.js';

function toError(e) {
  const err = new Error(e.message || 'Something went wrong.');
  err.code = e.code || '';
  err.conflict = e.code === 'OS409';
  err.duplicate = e.code === 'OS412';
  err.badCode = e.code === 'OS403';
  return err;
}
function unwrap({ data, error }) {
  if (error) throw toError(error);
  return data;
}
const rows = async (build) => unwrap(await allPages(build));
const call = async (fn, args) => unwrap(await supabase.rpc(fn, args));
const forEvent = (table, eventId, order = 'user_id') => rows(() => {
  let q = supabase.from(table).select('*');
  if (eventId) q = q.eq('event_id', eventId);
  return q.order('event_id').order(order);
});

export const ev = {
  // ---- reading ----
  events: () => rows(() => supabase.from('ev_events').select('*').order('starts_at', { ascending: false }).order('id')),
  event: async (id) => unwrap(await supabase.from('ev_events').select('*').eq('id', id).maybeSingle()),
  /** Past events with an answer to "What should we do differently next time?" (121), newest first: those I can see. */
  lessons: () => rows(() => supabase.from('ev_events').select('id, title, category_id, starts_at, lesson').not('lesson', 'is', null).order('starts_at', { ascending: false }).order('id')),
  categories: () => rows(() => supabase.from('ev_categories').select('*').order('sort').order('name').order('id')),
  templates: () => rows(() => supabase.from('ev_templates').select('*').is('archived_at', null).order('name').order('id')),
  /** Everyone's (for leads), or one event's. */
  invitees: (eventId = null) => forEvent('ev_invitees', eventId),
  rsvps: (eventId = null) => forEvent('ev_rsvps', eventId),
  attendance: (eventId = null) => forEvent('ev_attendance', eventId),
  /** Mine only: { invitees, rsvps, attendance }. */
  async mine(userId) {
    const of = (table) => rows(() => supabase.from(table).select('*').eq('user_id', userId).order('event_id'));
    const [invitees, rsvps, attendance] = await Promise.all([of('ev_invitees'), of('ev_rsvps'), of('ev_attendance')]);
    return { invitees, rsvps, attendance };
  },
  log: (eventId) => rows(() => supabase.from('ev_log').select('*').eq('event_id', eventId).order('id', { ascending: false })),
  divisions: () => rows(() => supabase.from('org_divisions').select('*').order('sort').order('name').order('id')),
  subsystems: () => rows(() => supabase.from('org_subsystems').select('*').order('sort').order('name').order('id')),
  personOrg: () => rows(() => supabase.from('person_org').select('user_id, division_id, subsystem_id, main, leads').order('user_id').order('division_id')),

  // ---- polls and shift schedules (075) ----
  polls: () => rows(() => supabase.from('ev_polls').select('*').order('created_at', { ascending: false }).order('id')),
  poll: async (id) => unwrap(await supabase.from('ev_polls').select('*').eq('id', id).maybeSingle()),
  pollOfSchedule: async (scheduleId) => unwrap(await supabase.from('ev_polls').select('*').eq('schedule_id', scheduleId).maybeSingle()),
  myPollInvites: (userId) => rows(() => supabase.from('ev_poll_invitees').select('*').eq('user_id', userId).order('poll_id')),
  myAvailability: (userId) => rows(() => supabase.from('ev_availability').select('poll_id, updated_at').eq('user_id', userId).order('poll_id')),
  pollResults: (id) => call('ev_poll_results', { p_poll: id }),
  schedules: () => rows(() => supabase.from('ev_schedules').select('*').order('created_at', { ascending: false }).order('id')),
  schedule: async (id) => unwrap(await supabase.from('ev_schedules').select('*').eq('id', id).maybeSingle()),
  scheduleInvitees: (id) => rows(() => supabase.from('ev_schedule_invitees').select('user_id').eq('schedule_id', id).order('user_id')),
  mySchedules: (userId) => rows(() => supabase.from('ev_schedule_invitees').select('schedule_id').eq('user_id', userId).order('schedule_id')),
  series: (scheduleId) => rows(() => supabase.from('ev_series').select('*').eq('schedule_id', scheduleId).order('created_at').order('id')),
  shifts: (scheduleId) => rows(() => supabase.from('ev_events').select('*').eq('schedule_id', scheduleId).order('starts_at').order('id')),
  /** Roles of these shifts (all I can see when no ids). */
  roles: (eventIds = null) => rows(() => {
    let q = supabase.from('ev_shift_roles').select('*');
    if (eventIds) q = q.in('event_id', eventIds.length ? eventIds : ['00000000-0000-0000-0000-000000000000']);
    return q.order('event_id').order('sort').order('id');
  }),
  commitments: (scheduleId) => rows(() => supabase.from('ev_commitments').select('*').eq('schedule_id', scheduleId).order('created_at').order('id')),
  myCommitments: (userId) => rows(() => supabase.from('ev_commitments').select('*').eq('user_id', userId).order('created_at').order('id')),
  swaps: () => rows(() => supabase.from('ev_swaps').select('*').eq('status', 'offered').order('created_at').order('id')),
  lists: () => rows(() => supabase.from('ev_lists').select('*').order('name').order('id')),
  listMembers: () => rows(() => supabase.from('ev_list_members').select('list_id, user_id').order('list_id').order('user_id')),
  logFor: (kind, id) => rows(() => supabase.from('ev_log').select('*').eq(kind === 'poll' ? 'poll_id' : 'schedule_id', id).order('id', { ascending: false })),

  /** Team dates (201): only those I may see. id: one, with how earlier years went. */
  teamDates: (id = null) => call('ev_team_dates', { p_only: id }),

  // ---- changing ----
  saveTeamDate: (id, p) => call('ev_save_team_date', { p_id: id, p }),
  startTeamDates: (list) => call('ev_start_team_dates', { p: list }),
  teamDateDone: (id, on = true) => call('ev_team_date_done', { p_id: id, p_on: on }),
  deleteTeamDate: (id) => call('ev_delete_team_date', { p_id: id }),
  sync: () => call('ev_sync'),
  save: (id, p) => call('ev_save_event', { p_id: id, p }),
  /** 158: the same event at several times ([{ starts_at, ends_at }]): all saved or none; returns [{ id, starts_at }]. */
  saveRepeat: (p, times) => call('ev_save_repeat', { p, p_times: times }),
  /** 166: the names of the others who are going, for someone invited: ['Ada Example', …]. */
  going: (eventId) => call('ev_going', { p_event: eventId }),
  /** 158: remind everyone who hasn't answered, once a day; returns how many. */
  askAgain: (eventId) => call('ev_ask_again', { p_event: eventId }),
  remove: (id) => call('ev_delete_event', { p_id: id }),
  /** What we agreed and Jobs for this day: { decisions, work, jobs, last: { event, starts_at, work } | null, space } */
  work: (eventId) => call('ev_work', { p_event: eventId }),
  saveDecision: (id, eventId, text) => call('ev_save_decision', { p_id: id, p_event: eventId, p_text: text }),
  deleteDecision: (id) => call('ev_delete_decision', { p_id: id }),
  /** An item on the event's list: 'agreed', 'job', or '' to take it off. */
  eventWork: (eventId, itemId, what) => call('ev_event_work', { p_event: eventId, p_item: itemId, p_what: what }),
  /** Jobs I could take now: the event's that nobody has, or up to three of my subsystem. */
  freeJobs: (eventId) => call('ev_free_jobs', { p_event: eventId }),
  saveLesson: (eventId, text, was) => call('ev_save_lesson', { p_event: eventId, p_text: text, p_was: was }),
  rsvp: (eventId, answer, note = '') => call('ev_rsvp', { p_event: eventId, p_answer: answer, p_note: note }),
  setCheckin: (eventId, open) => call('ev_set_checkin', { p_event: eventId, p_open: open }),
  code: (eventId) => call('ev_checkin_code', { p_event: eventId }),
  checkinInfo: (eventId) => call('ev_checkin_info', { p_event: eventId }),
  checkIn: (eventId, code, answers = {}) => call('ev_check_in', { p_event: eventId, p_code: code, p_answers: answers }),
  hostCheckIn: (eventId, userId, late = null) => call('ev_host_check_in', { p_event: eventId, p_user: userId, p_late: late, p_answers: {} }),
  setLate: (eventId, userId, late) => call('ev_set_late', { p_event: eventId, p_user: userId, p_late: late }),
  undoCheckIn: (eventId, userId) => call('ev_remove_attendance', { p_event: eventId, p_user: userId }),
  restoreCheckIn: (eventId, userId, was) => call('ev_restore_attendance', { p_event: eventId, p_user: userId, p_was: was }),
  excuse: (eventId, userId, excused, note = '') => call('ev_set_excused', { p_event: eventId, p_user: userId, p_excused: excused, p_note: note }),
  /** 157: several people; returns the ones it changed. */
  excuseMany: (eventId, userIds, excused, note = '') => call('ev_set_excused_many', { p_event: eventId, p_users: userIds, p_excused: excused, p_note: note }),
  saveCategory: (id, p) => call('ev_save_category', { p_id: id, p }),
  saveTemplate: (id, p) => call('ev_save_template', { p_id: id, p }),
  // polls
  savePoll: (id, p) => call('ev_save_poll', { p_id: id, p }),
  setPollOpen: (id, open) => call('ev_set_poll_open', { p_poll: id, p_open: open }),
  removePoll: (id) => call('ev_delete_poll', { p_poll: id }),
  // invite links (076): kind 'event' | 'poll' | 'schedule'
  inviteLink: (kind, id, fresh = false) => call('ev_invite_link', { p_kind: kind, p_id: id, p_new: fresh }),
  joinLink: (token) => call('ev_join_link', { p_token: token }),
  saveAvailability: (id, marks, note = '') => call('ev_save_availability', { p_poll: id, p_marks: marks, p_note: note }),
  decidePoll: (id, eventId) => call('ev_decide_poll', { p_poll: id, p_event: eventId }),
  // schedules and shifts
  saveSchedule: (id, p) => call('ev_save_schedule', { p_id: id, p }),
  publishSchedule: (id, status, notify = false) => call('ev_publish_schedule', { p_schedule: id, p_status: status, p_notify: notify }),
  removeSchedule: (id) => call('ev_delete_schedule', { p_schedule: id }),
  copySchedule: (id, start, title = null, template = false) => call('ev_copy_schedule', { p_schedule: id, p_start: start, p_title: title, p_template: template }),
  saveShift: (id, p) => call('ev_save_shift', { p_id: id, p }),
  saveRoles: (eventId, roles) => call('ev_save_roles', { p_event: eventId, p_roles: roles }),
  removeShift: (id) => call('ev_delete_shift', { p_event: id }),
  saveSeries: (id, p, from = null) => call('ev_save_series', { p_id: id, p, p_from: from }),
  removeSeries: (id) => call('ev_delete_series', { p_series: id }),
  // commitments
  signUp: (roleId, note = '') => call('ev_sign_up', { p_role: roleId, p_note: note }),
  cancelCommitment: (id, reason = '') => call('ev_cancel_commitment', { p_id: id, p_reason: reason }),
  assign: (roleId, userId, proposed = false) => call('ev_assign', { p_role: roleId, p_user: userId, p_proposed: proposed }),
  propose: (scheduleId, list) => call('ev_propose', { p_schedule: scheduleId, p_rows: list }),
  publishProposals: (scheduleId) => call('ev_publish_proposals', { p_schedule: scheduleId }),
  clearProposals: (scheduleId) => call('ev_clear_proposals', { p_schedule: scheduleId }),
  answerAssignment: (id, yes, note = '') => call('ev_answer_assignment', { p_id: id, p_yes: yes, p_note: note }),
  decideSignup: (id, yes) => call('ev_decide_signup', { p_id: id, p_yes: yes }),
  move: (id, roleId) => call('ev_move_commitment', { p_id: id, p_role: roleId }),
  offerSwap: (id, to = null, note = '') => call('ev_offer_swap', { p_commitment: id, p_to: to, p_note: note }),
  answerSwap: (id, yes) => call('ev_answer_swap', { p_swap: id, p_yes: yes }),
  withdrawSwap: (id) => call('ev_withdraw_swap', { p_swap: id }),
  scheduleConflicts: (id) => call('ev_schedule_conflicts', { p_schedule: id }),
  myConflicts: () => call('ev_my_conflicts'),
  saveList: (id, p) => call('ev_save_list', { p_id: id, p }),
};
