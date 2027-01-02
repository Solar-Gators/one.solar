/**
 * Events (064): small pure helpers shared by the pages and the stats. No DOM, no database: tested in
 * tests/eventsModules.test.mjs.
 */
import { teamDay, zonedToUtc } from './slots.js';

/** A local calendar day key ("2026-12-08") for grouping. */
export const dayKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** An event with no end time counts as six hours long. */
export const endOf = (e) => new Date(e.ends_at || new Date(new Date(e.starts_at).getTime() + 6 * 3600e3));
export const isOver = (e, now = new Date()) => endOf(e) < now;
export const hasStarted = (e, now = new Date()) => new Date(e.starts_at) <= now;
/** Upcoming, happening now, over or cancelled. */
export function phase(e, now = new Date()) {
  if (e.cancelled_at) return 'cancelled';
  if (isOver(e, now)) return 'over';
  if (hasStarted(e, now)) return 'now';
  return 'upcoming';
}

/** From when an event's page has the check-in things on it (ms): its day, and six hours before it starts for one just after midnight. */
export const checkInFrom = (e) => Math.min(zonedToUtc(teamDay(e.starts_at), 0), Date.parse(e.starts_at) - 6 * 3600e3);
/** It's that time; or people are being let in early: check-in is open, or somebody is in already. */
export const checkInTime = (e, { now = new Date(), anyoneIn = false } = {}) => !!e.checkin_open || anyoneIn || Number(now) >= checkInFrom(e);

/** The database can tell people an event moved, remind who hasn't answered, and save an event on several dates (158). */
export const EASIER_SINCE = 158;
/** Did the day, the time or the place change? */
export const hasMoved = (was, now) => {
  const at = (iso) => (iso ? new Date(iso).getTime() : null);
  return at(was.starts_at) !== at(now.starts_at) || at(was.ends_at) !== at(now.ends_at) || (was.location || '').trim() !== (now.location || '').trim();
};
/** Invited, not excused, and hasn't said they can't come: who hears that it moved. except: whoever is changing it. */
export function stillExpected(invitees, rsvps, except) {
  const no = new Set(rsvps.filter((r) => r.answer === 'no').map((r) => r.user_id));
  return invitees.filter((i) => !i.excused && !no.has(i.user_id) && i.user_id !== except).map((i) => i.user_id);
}
/** "1 person", "3 people" */
export const peopleWords = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;

/**
 * Who an invite reaches right now, as ids: what ev_invite_people (076) works out when it's saved.
 * team: { people: [{ id, roles }], org: person_org rows }. Not for a link: nobody is on it until they open it.
 */
export function invitedPeople(invite, { people, org }) {
  if (!invite) return [];
  if (invite.all) return people.map((p) => p.id);
  const has = (k, v) => !!v && (invite[k] || []).includes(v);
  const placed = new Set(org.filter((o) => has('divisions', o.division_id) || has('subsystems', o.subsystem_id)).map((o) => o.user_id));
  return people.filter((p) => placed.has(p.id) || has('people', p.id) || has('joined', p.id) || (p.roles || []).some((r) => has('roles', r))).map((p) => p.id);
}
/** The subsystems someone leads, their main one first: [{ id, name, n: people in it }]. Not one where they are alone. */
export function ledSubsystems(userId, { people, org, subsystems }) {
  return org.filter((o) => o.leads && o.user_id === userId).sort((a, z) => (z.main ? 1 : 0) - (a.main ? 1 : 0))
    .map((o) => subsystems.find((s) => s.id === o.subsystem_id && !s.archived_at)).filter(Boolean)
    .map((s) => ({ id: s.id, name: s.name, n: invitedPeople({ subsystems: [s.id] }, { people, org }).length })).filter((s) => s.n > 1);
}

/** "Spring 2027", "Summer 2027", "Fall 2026" (January–April, May–July, August–December). */
export function semesterOf(iso) {
  const d = new Date(iso);
  const m = d.getMonth();
  return `${m <= 3 ? 'Spring' : m <= 6 ? 'Summer' : 'Fall'} ${d.getFullYear()}`;
}
/** Semesters, newest first, with a sortable key. */
export function semestersIn(events) {
  const key = (s) => {
    const [name, year] = s.split(' ');
    return Number(year) * 10 + { Spring: 1, Summer: 2, Fall: 3 }[name];
  };
  return [...new Set(events.map((e) => semesterOf(e.starts_at)))].sort((a, z) => key(z) - key(a));
}

/** "Tue, Nov 24 · 6:00 – 8:00 PM" (in this browser's time zone). */
export function whenText(e, { year = false } = {}) {
  const s = new Date(e.starts_at);
  const day = s.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
  const t = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (!e.ends_at) return `${day} · ${t(s)}`;
  const f = new Date(e.ends_at);
  if (f.toDateString() !== s.toDateString()) return `${day} · ${t(s)} – ${f.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${t(f)}`;
  return `${day} · ${t(s)} – ${t(f)}`;
}

/** A datetime-local input's value ("2026-11-24T18:00") for an ISO time, in this browser's time zone, and back. */
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (v) => (v ? new Date(v).toISOString() : '');

/**
 * The end (a datetime-local value) after the start moved from `was` to `now`: moved by as much on the clock; an hour after the
 * start when there was none and `auto`.
 */
export function endAfter(was, now, end, auto = false) {
  const clock = (v) => Date.parse(`${v}Z`);
  const text = (ms) => new Date(ms).toISOString().slice(0, 16);
  if (!now || Number.isNaN(clock(now))) return end;
  if (!end) return auto ? text(clock(now) + 36e5) : '';
  return was ? text(clock(end) + clock(now) - clock(was)) : end;
}

/**
 * Who's invited, in words: "Everyone", or "Electrical, Battery, Chief Engineers and 2 people".
 * names: { division: id → name, subsystem: id → name, role: key → label, person: id → name }.
 */
export function inviteText(invite = {}, names = {}) {
  if (!invite || invite.all) return 'Everyone on the team';
  const joined = (invite.joined || []).length;
  const look = (map, id) => (map instanceof Map ? map.get(id) : map?.[id]) || '';
  const parts = [
    ...(invite.divisions || []).map((id) => look(names.division, id) || 'a division'),
    ...(invite.subsystems || []).map((id) => look(names.subsystem, id) || 'a subsystem'),
    ...(invite.roles || []).map((k) => look(names.role, k) || k),
  ];
  const people = invite.people || [];
  if (people.length && people.length <= 2) parts.push(...people.map((id) => look(names.person, id) || 'someone'));
  else if (people.length) parts.push(`${people.length} people`);
  if (invite.link) parts.unshift(`Anyone on the team with the link${joined ? ` (${joined} joined)` : ''}`);
  else if (joined) parts.push(`${joined} who joined by link`);
  if (!parts.length) return 'Nobody yet';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * Where one person stands for one event. rec: { invited, excused, rsvp: {answer}, att: {late, walk_in} }.
 * 'came' | 'late' | 'excused' | 'missed' | 'invited' (not over yet) | 'cancelled' | ''.
 * noIsExcused: "can't make it" RSVPs count as excused.
 */
export function standing(e, rec = {}, { now = new Date(), noIsExcused = true } = {}) {
  if (rec.att) return rec.att.late ? 'late' : 'came';
  if (!rec.invited) return '';
  if (e.cancelled_at) return 'cancelled';
  if (rec.excused || (noIsExcused && rec.rsvp?.answer === 'no')) return 'excused';
  return hasStarted(e, now) && isOver(e, now) ? 'missed' : 'invited';
}
export const STANDING_LABELS = { came: 'Came', late: 'Came late', excused: 'Excused', missed: 'Missed', invited: 'Invited', cancelled: 'Cancelled', '': '' };
export const STANDING_TONES = { came: 'green', late: 'amber', excused: 'blue', missed: 'red', invited: 'gray', cancelled: 'gray', '': 'gray' };

/** An answer to a sign-in question, as text. */
export function answerText(q, v) {
  if (v === undefined || v === null || v === '') return '';
  if (q?.type === 'check') return v === true || v === 'true' ? 'Yes' : 'No';
  return String(v);
}

/** A CSV file's text (header row first). Values with , " or line breaks are quoted; formulas are defused. */
export function toCsv(rows) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

/** A new sign-in question's id. */
export const newQuestionId = () => Math.random().toString(36).slice(2, 10);

/** The link in the QR code: this app's check-in page for the event, with the code. */
export const checkinLink = (base, eventId, code) => `${base}#/events/checkin/${encodeURIComponent(eventId)}?c=${encodeURIComponent(code)}`;
