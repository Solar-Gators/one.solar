/**
 * Shift schedules (075): role status, coverage, the repeat preview, conflicts and suggested assignments.
 * Pure: no DOM, no database (tests/eventsModules.test.mjs).
 */

/** States that hold a place on a role. */
export const HOLDING = ['requested', 'pending', 'confirmed'];
export const ACTIVE = ['proposed', 'requested', 'pending', 'confirmed', 'waitlisted'];
export const STATUS_WORDS = {
  proposed: 'Suggested', requested: 'Waiting for approval', pending: 'Waiting to confirm', confirmed: 'Confirmed',
  waitlisted: 'Waitlist', declined: 'Declined', cancelled: 'Cancelled',
};
export const STATUS_TONES = { proposed: 'orange', requested: 'amber', pending: 'amber', confirmed: 'green', waitlisted: 'blue', declined: 'gray', cancelled: 'gray' };
export const MODE_WORDS = {
  self: 'They sign up', assign: 'I assign', poll_assign: 'Ask availability, I assign', poll_suggest: 'Ask availability, suggest',
};

/**
 * One role's fill. commitments: that role's rows. Returns { held, proposed, waiting, min, max, need, state }:
 * state 'empty' (nobody, needs people), 'under' (below its minimum), 'ok' (at least the minimum), 'full'.
 */
export function roleFill(role, commitments) {
  const held = commitments.filter((c) => HOLDING.includes(c.status)).length;
  const proposed = commitments.filter((c) => c.status === 'proposed').length;
  const waiting = commitments.filter((c) => c.status === 'waitlisted').length;
  const min = role.min_people || 0;
  const max = role.max_people ?? null;
  const need = Math.max(0, min - held);
  const state = max !== null && held >= max ? 'full' : held >= min ? 'ok' : held === 0 ? 'empty' : 'under';
  return { held, proposed, waiting, min, max, need, state };
}
/** A shift's state from its roles: the worst role wins (empty < under < ok < full only if every role is full). */
export function shiftFill(roles, commitments, shift = null) {
  if (shift?.cancelled_at) return { state: 'cancelled', need: 0, held: 0, roles: [] };
  const per = roles.map((r) => ({ role: r, ...roleFill(r, commitments.filter((c) => c.role_id === r.id)) }));
  const need = per.reduce((s, x) => s + x.need, 0);
  const held = per.reduce((s, x) => s + x.held, 0);
  const state = per.some((x) => x.state === 'empty' && x.min > 0) ? 'empty'
    : per.some((x) => x.state === 'under') || need > 0 ? 'under'
    : per.length && per.every((x) => x.state === 'full') ? 'full' : 'ok';
  return { state, need, held, roles: per };
}
export const FILL_WORDS = { empty: 'Needs people', under: 'Below minimum', ok: 'Staffed', full: 'Full', cancelled: 'Cancelled' };
export const FILL_TONES = { empty: 'red', under: 'amber', ok: 'green', full: 'gray', cancelled: 'gray' };
export const fillLabel = (f) => (f.state === 'empty' || f.state === 'under' ? `Needs ${f.need}` : FILL_WORDS[f.state]);

/** Do two time ranges overlap? */
export const overlaps = (a0, a1, b0, b1) => new Date(a0) < new Date(b1) && new Date(b0) < new Date(a1);
export const hoursOf = (e) => Math.max(0, (new Date(e.ends_at) - new Date(e.starts_at)) / 3600e3);

/**
 * The dates a repeat rule makes (the same rule as the database's evx_rule_dates), without its skip dates.
 * rule: { freq: once|daily|weekly, every, days [0-6], from, until }.
 */
export function ruleDates(rule, skip = []) {
  if (!rule?.from) return [];
  const freq = rule.freq || 'once';
  if (freq === 'once') return skip.includes(rule.from) ? [] : [rule.from];
  const every = Math.max(1, Math.min(4, Number(rule.every) || 1));
  const from = Date.parse(`${rule.from}T00:00:00Z`);
  const until = Date.parse(`${rule.until || rule.from}T00:00:00Z`);
  const week0 = from - new Date(from).getUTCDay() * 864e5;
  const days = (rule.days || []).map(Number);
  const out = [];
  for (let t = from; t <= until && out.length < 400; t += 864e5) {
    const iso = new Date(t).toISOString().slice(0, 10);
    const dayN = Math.round((t - from) / 864e5);
    const weekN = Math.floor(Math.round((t - week0) / 864e5) / 7);
    const ok = (freq === 'daily' && dayN % every === 0) || (freq === 'weekly' && days.includes(new Date(t).getUTCDay()) && weekN % every === 0);
    if (ok && !skip.includes(iso)) out.push(iso);
  }
  return out;
}
/** How many shifts a rule makes: dates × pieces (a long day split into shorter shifts). */
export function ruleShiftCount(rule, skip = []) {
  const len = Number(rule.length_min) || 0;
  const split = Number(rule.split_min) || 0;
  const pieces = split > 0 && split <= len ? Math.floor(len / split) : 1;
  return ruleDates(rule, skip).length * pieces;
}
/** "Tue & Thu, 6:00–9:00 pm, Dec 1 – Feb 26" */
export function ruleText(rule) {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const d = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const [h, m] = String(rule.start || '18:00').split(':').map(Number);
  const t = (mins) => {
    const hh = Math.floor(mins / 60) % 24;
    return `${hh % 12 || 12}:${String(mins % 60).padStart(2, '0')} ${hh < 12 ? 'am' : 'pm'}`;
  };
  const start = h * 60 + m;
  const when = `${t(start)}–${t(start + (Number(rule.length_min) || 0))}${rule.split_min ? ` in ${rule.split_min / 60 >= 1 && rule.split_min % 60 === 0 ? `${rule.split_min / 60} h` : `${rule.split_min} min`} shifts` : ''}`;
  if ((rule.freq || 'once') === 'once') return `${d(rule.from)}, ${when}`;
  const every = Number(rule.every) > 1 ? `every ${rule.every} ${rule.freq === 'daily' ? 'days' : 'weeks'}` : '';
  const days = rule.freq === 'daily' ? (every || 'Every day') : `${(rule.days || []).map((x) => names[x]).join(' & ')}${every ? `, ${every}` : ''}`;
  return `${days}, ${when}, ${d(rule.from)} – ${d(rule.until)}`;
}

/**
 * Who an eligibility (or invite) covers. spec: null (everyone in `everyone`) or { all, divisions, subsystems,
 * roles, people, lists }. team: { people: [{ id, roles: [...] }], org: [{ user_id, division_id, subsystem_id }],
 * listMembers: [{ list_id, user_id }] }. Returns a Set of ids, or null for "anyone".
 */
export function peopleFor(spec, team) {
  if (!spec) return null;
  if (spec.all) return new Set(team.people.map((p) => p.id));
  const has = (k, v) => (spec[k] || []).includes(v);
  const ids = new Set();
  for (const o of team.org || []) if (has('divisions', o.division_id) || (o.subsystem_id && has('subsystems', o.subsystem_id))) ids.add(o.user_id);
  for (const p of team.people) if ((p.roles || []).some((r) => has('roles', r)) || has('people', p.id)) ids.add(p.id);
  for (const m of team.listMembers || []) if (has('lists', m.list_id)) ids.add(m.user_id);
  return ids;
}

/**
 * Suggested assignments. Hard rules: the person is asked, eligible, free for the shift (availability '1' or '2'),
 * not already on it, under their maximum, and not double-booked (when the schedule forbids it). The hardest
 * shifts are filled first (fewest free people per open place). For each place, people score: maybe −2 (free is
 * better), under their requested minimum +2, minus the hours they already have here (fair spread); ties go to
 * a fixed order, so the same input always gives the same answer.
 *
 * input: { shifts: [{ id, starts_at, ends_at, cancelled_at }], roles: [{ id, event_id, min_people, max_people, eligible }],
 *          commitments: [{ event_id, role_id, user_id, status }], people: [ids asked], availability: { userId: { shiftId: '0'|'1'|'2' } },
 *          team (for eligibility), schedule: { per_member_min, per_member_max, no_double_booking }, fillTo: 'min' | 'max' }
 * Returns [{ role_id, event_id, user_id, why }] and the places it couldn't fill: { rows, unfilled: [{ role_id, event_id, short }] }.
 */
export function suggest({ shifts, roles, commitments, people, availability, team, schedule = {}, fillTo = 'min', now = new Date() }) {
  const live = shifts.filter((s) => !s.cancelled_at && new Date(s.starts_at) > now);
  const shiftById = new Map(live.map((s) => [s.id, s]));
  const hours = new Map(people.map((p) => [p, 0]));
  const count = new Map(people.map((p) => [p, 0]));
  const busy = new Map(people.map((p) => [p, []]));   // [shift] they're on (this schedule)
  const onShift = new Set();
  for (const c of commitments) {
    if (!ACTIVE.includes(c.status) || c.status === 'waitlisted') continue;
    onShift.add(`${c.event_id}:${c.user_id}`);
    const s = shiftById.get(c.event_id) || shifts.find((x) => x.id === c.event_id);
    if (s && hours.has(c.user_id)) {
      hours.set(c.user_id, hours.get(c.user_id) + hoursOf(s));
      count.set(c.user_id, count.get(c.user_id) + 1);
      busy.get(c.user_id).push(s);
    }
  }
  const elig = new Map(roles.map((r) => [r.id, peopleFor(r.eligible, team)]));
  const freeFor = (p, s) => ['1', '2'].includes(availability?.[p]?.[s.id]);
  // Open places per role.
  const open = [];
  for (const r of roles) {
    const s = shiftById.get(r.event_id);
    if (!s) continue;
    const f = roleFill(r, commitments.filter((c) => c.role_id === r.id && ACTIVE.includes(c.status)));
    const target = fillTo === 'max' && r.max_people ? r.max_people : Math.max(r.min_people || 0, 0);
    const places = Math.max(0, target - f.held - f.proposed);
    if (places) open.push({ role: r, shift: s, places });
  }
  const candidates = (o) => people.filter((p) => {
    if (!freeFor(p, o.shift)) return false;
    const e = elig.get(o.role.id);
    if (e && !e.has(p)) return false;
    if (onShift.has(`${o.shift.id}:${p}`)) return false;
    if (schedule.per_member_max && count.get(p) >= schedule.per_member_max) return false;
    if (schedule.no_double_booking && busy.get(p).some((b) => overlaps(b.starts_at, b.ends_at, o.shift.starts_at, o.shift.ends_at))) return false;
    return true;
  });
  open.sort((a, z) => candidates(a).length / a.places - candidates(z).length / z.places || (a.shift.starts_at < z.shift.starts_at ? -1 : 1) || (a.role.id < z.role.id ? -1 : 1));
  const rows = [];
  const unfilled = [];
  for (const o of open) {
    for (let k = 0; k < o.places; k++) {
      const c = candidates(o);
      if (!c.length) {
        unfilled.push({ role_id: o.role.id, event_id: o.shift.id, short: o.places - k });
        break;
      }
      const score = (p) => (availability[p][o.shift.id] === '2' ? -2 : 0)
        + (schedule.per_member_min && count.get(p) < schedule.per_member_min ? 2 : 0) - hours.get(p);
      c.sort((a, z) => score(z) - score(a) || (a < z ? -1 : 1));
      const p = c[0];
      const why = [availability[p][o.shift.id] === '2' ? 'maybe' : 'free', `${Math.round(hours.get(p) * 10) / 10} h so far`];
      rows.push({ role_id: o.role.id, event_id: o.shift.id, user_id: p, why: why.join(', ') });
      onShift.add(`${o.shift.id}:${p}`);
      hours.set(p, hours.get(p) + hoursOf(o.shift));
      count.set(p, count.get(p) + 1);
      busy.get(p).push(o.shift);
    }
  }
  return { rows, unfilled };
}

/** Per person on a schedule: shifts and hours (holding places), and whether they're under the minimum. */
export function peopleLoad(shifts, commitments, people, schedule = {}) {
  const byId = new Map(shifts.map((s) => [s.id, s]));
  return people.map((p) => {
    const mine = commitments.filter((c) => c.user_id === p && HOLDING.includes(c.status) && byId.get(c.event_id) && !byId.get(c.event_id).cancelled_at);
    const h = mine.reduce((s, c) => s + hoursOf(byId.get(c.event_id)), 0);
    return { user_id: p, shifts: mine.length, hours: Math.round(h * 10) / 10, pending: mine.filter((c) => c.status === 'pending').length,
      under: !!schedule.per_member_min && mine.length < schedule.per_member_min };
  });
}
