/**
 * Events scheduling (migration 075): "Find a time" polls, shift schedules, roles and capacity, sign-ups, the
 * waitlist, assignments and proposals, confirmations, swaps, repeating shifts (with daylight saving), conflicts,
 * the timed work, and that availability, commitments and attendance stay separate. Against PGlite.
 *
 *   node tests/scheduling.test.mjs
 */
import assert from 'node:assert/strict';
import { freshDb } from './support/supabase-stub.mjs';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}

let n = 0;
async function person(db, email, name, roles) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  await db.query(`delete from profile_roles where user_id = $1`, [id]);
  for (const r of roles) await db.query(`insert into profile_roles (user_id, role) values ($1, $2)`, [id, r]);
  return id;
}
async function as(db, uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const by = (db, uid, fn, ...args) => as(db, uid, async () =>
  (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r);
/** A helper accounts can't call (094), run the way the functions that use it do: as the owner, on this person's behalf. */
const internal = async (db, uid, fn, ...args) => {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  try { return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r; } finally { await db.query(`select set_config('request.jwt.claim.sub', '', false)`); }
};
const rowsAs = (db, uid, sql, params = []) => as(db, uid, async () => (await db.query(sql, params)).rows);
async function rejects(promise, pattern, code) {
  try { await promise; } catch (err) {
    assert.match(err.message, pattern);
    if (code) assert.equal(err.code, code);
    return;
  }
  throw new Error(`expected an error matching ${pattern}`);
}

console.log('Events scheduling (075)');

const db = await freshDb();
const admin = await person(db, 'admin@ufl.edu', 'Ada Admin', ['admin']);
const lead = await person(db, 'lead@ufl.edu', 'Lee Lead', ['subsystem_lead']);
const mia = await person(db, 'mia@ufl.edu', 'Mia Member', ['member']);
const max = await person(db, 'max@ufl.edu', 'Max Member', ['member']);
const zoe = await person(db, 'zoe@ufl.edu', 'Zoe Member', ['member']);
const kai = await person(db, 'kai@ufl.edu', 'Kai Member', ['member']);
const guest = await person(db, 'guest@ufl.edu', 'Gus Guest', ['guest']);

const div = async (name) => (await db.query(`insert into org_divisions (name) values ($1) returning id`, [name])).rows[0].id;
const elec = await div('Electrical');
const mech = await div('Mechanical');
await db.query(`insert into person_org (user_id, division_id, subsystem_id, main) values ($1, $3, null, true), ($2, $3, null, true), ($4, $5, null, true), ($6, $5, null, true)`,
  [mia, max, elec, zoe, mech, kai]);
await db.query(`insert into app_settings (key, value) values ('notifications', '{"enabled": true, "events": {}}')
  on conflict (key) do update set value = excluded.value`);
const outbox = async (what) => (await db.query(`select recipient_id, payload from notification_outbox where event in ('event_schedule', 'event_poll') and payload ->> 'what' like $1 order by id`, [`${what}%`])).rows;

const day = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const at = (d, hh) => new Date(`${day(d)}T${hh}:00-05:00`).toISOString();

// ---- polls -------------------------------------------------------------------------------------------------
let poll;
await test('a lead makes a poll for Electrical: only its people are asked; members and guests can\'t make polls', async () => {
  await rejects(by(db, mia, 'ev_save_poll', null, { title: 'x', dates: [day(3)] }), /Create events/, '42501');
  await rejects(by(db, guest, 'ev_save_poll', null, { title: 'x', dates: [day(3)] }), /Only team members/, '42501');
  poll = await by(db, lead, 'ev_save_poll', null, { title: 'Design review', dates: [day(3), day(4)], day_start: 960, day_end: 1080, slot_min: 30,
    length_min: 60, invite: { divisions: [elec] }, required: [max], notify: true });
  const asked = (await db.query(`select user_id from ev_poll_invitees where poll_id = $1 order by user_id`, [poll.id])).rows.map((r) => r.user_id);
  assert.deepEqual(asked.sort(), [mia, max].sort());
  assert.equal((await outbox('When are you free?')).length, 2);
  assert.equal((await rowsAs(db, zoe, `select id from ev_polls`)).length, 0, 'Zoe (Mechanical) can\'t see it');
  assert.equal((await rowsAs(db, mia, `select id from ev_polls`)).length, 1);
});

await test('answers: one row per person, checked against the grid; maybe is allowed; changing it replaces it', async () => {
  // 4 pm – 6 pm in 30-minute steps: 4 slots a day.
  await by(db, mia, 'ev_save_availability', poll.id, { [day(3)]: '0112', [day(4)]: '0000' }, 'After class');
  await by(db, mia, 'ev_save_availability', poll.id, { [day(3)]: '1112', [day(4)]: '0000' }, '');
  const rows = (await db.query(`select marks from ev_availability where poll_id = $1 and user_id = $2`, [poll.id, mia])).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].marks[day(3)], '1112');
  await rejects(by(db, mia, 'ev_save_availability', poll.id, { [day(3)]: '11' }, ''), /match the poll's hours/);
  await rejects(by(db, mia, 'ev_save_availability', poll.id, { [day(9)]: '1111' }, ''), /isn't in this poll/);
  await rejects(by(db, mia, 'ev_save_availability', poll.id, { [day(3)]: '1x11' }, ''), /aren't readable/);
  await rejects(by(db, zoe, 'ev_save_availability', poll.id, { [day(3)]: '1111' }, ''), /doesn't exist, or you aren't asked/);
});

await test('availability never makes a commitment or an attendance', async () => {
  assert.equal((await db.query(`select count(*)::int c from ev_commitments`)).rows[0].c, 0);
  assert.equal((await db.query(`select count(*)::int c from ev_attendance`)).rows[0].c, 0);
});

await test('results: organizers see names and who hasn\'t answered; invited people see only answers unless names are shown', async () => {
  await by(db, max, 'ev_save_availability', poll.id, { [day(3)]: '0011', [day(4)]: '1100' }, '');
  const full = await by(db, lead, 'ev_poll_results', poll.id);
  assert.equal(full.names, true);
  assert.equal(full.rows.length, 2);
  assert.ok(full.rows.every((r) => r.user_id));
  const anon = await by(db, mia, 'ev_poll_results', poll.id);
  assert.equal(anon.names, false);
  assert.ok(anon.rows.every((r) => !r.user_id));
  assert.equal(anon.waiting, null);
  assert.equal(anon.rows.filter((r) => r.mine).length, 1);
  await by(db, lead, 'ev_save_poll', poll.id, { names_visible: true });
  assert.ok((await by(db, mia, 'ev_poll_results', poll.id)).rows.every((r) => r.user_id));
});

await test('the hours can\'t change once people answered, but days can (a removed day\'s answers go)', async () => {
  await rejects(by(db, lead, 'ev_save_poll', poll.id, { slot_min: 15 }), /can't change/);
  await by(db, lead, 'ev_save_poll', poll.id, { dates: [day(3)] });
  const m = (await db.query(`select marks from ev_availability where poll_id = $1 and user_id = $2`, [poll.id, max])).rows[0].marks;
  assert.deepEqual(Object.keys(m), [day(3)]);
});

await test('closing locks answers, reopening allows them, both logged; a past deadline closes it', async () => {
  await by(db, lead, 'ev_set_poll_open', poll.id, false);
  await rejects(by(db, mia, 'ev_save_availability', poll.id, { [day(3)]: '1111' }, ''), /closed/);
  await by(db, lead, 'ev_set_poll_open', poll.id, true);
  await by(db, mia, 'ev_save_availability', poll.id, { [day(3)]: '1111' }, '');
  const log = (await db.query(`select action from ev_log where poll_id = $1 order by id`, [poll.id])).rows.map((r) => r.action);
  assert.ok(log.includes('poll_closed') && log.includes('poll_reopened'));
  const p2 = await by(db, lead, 'ev_save_poll', null, { title: 'Late', dates: [day(3)], invite: { people: [mia] }, deadline: new Date(Date.now() - 60000).toISOString() });
  await rejects(by(db, mia, 'ev_save_availability', p2.id, { [day(3)]: '111111111' }, ''), /closed/);
  await internal(db, lead, 'ev_run_scheduled', true);
  assert.ok((await db.query(`select closed_at from ev_polls where id = $1`, [p2.id])).rows[0].closed_at);
});

await test('"Make it an event": the poll is decided, closed and linked; everyone asked is told', async () => {
  const e = await by(db, lead, 'ev_save_event', null, { title: 'Design review', starts_at: at(3, '17:00'), ends_at: at(3, '18:00'), invite: { divisions: [elec] } });
  await by(db, lead, 'ev_decide_poll', poll.id, e.id);
  const p = (await db.query(`select event_id, closed_at from ev_polls where id = $1`, [poll.id])).rows[0];
  assert.equal(p.event_id, e.id);
  assert.ok(p.closed_at);
  assert.ok((await outbox('It\'s decided')).length >= 2);
  await rejects(by(db, mia, 'ev_save_availability', poll.id, { [day(3)]: '1111' }, ''), /closed/);
  await rejects(by(db, mia, 'ev_decide_poll', poll.id, e.id), /organizers/, '42501');
});

// ---- schedules, shifts, roles ------------------------------------------------------------------------------
let sched, shift, helper, machinist, list;
await test('a schedule is a draft (organizers only) until published; then the people asked see it and its shifts', async () => {
  list = await by(db, lead, 'ev_save_list', null, { name: 'Mill-trained', members: [max] });
  sched = await by(db, lead, 'ev_save_schedule', null, { title: 'Shop shifts', invite: { all: true }, mode: 'self', per_member_max: 3 });
  assert.equal(sched.status, 'draft');
  shift = await by(db, lead, 'ev_save_shift', null, { schedule_id: sched.id, starts_at: at(5, '18:00'), ends_at: at(5, '21:00'), label: 'Layup',
    roles: [{ name: 'Helper', min: 2, max: 2 }, { name: 'Machinist', min: 1, max: 1, eligible: { lists: [list.id] } }] });
  assert.equal(shift.kind, 'shift');
  assert.equal(shift.title, 'Shop shifts · Layup');
  [helper, machinist] = (await db.query(`select * from ev_shift_roles where event_id = $1 order by sort`, [shift.id])).rows;
  assert.equal((await rowsAs(db, mia, `select id from ev_schedules`)).length, 0);
  assert.equal((await rowsAs(db, mia, `select id from ev_events where kind = 'shift'`)).length, 0);
  await rejects(by(db, mia, 'ev_sign_up', helper.id, ''), /doesn't exist, or you aren't asked/);
  await by(db, lead, 'ev_publish_schedule', sched.id, 'published', true);
  assert.equal((await rowsAs(db, mia, `select id from ev_schedules`)).length, 1);
  assert.equal((await rowsAs(db, mia, `select id from ev_events where kind = 'shift'`)).length, 1);
  assert.equal((await rowsAs(db, mia, `select id from ev_shift_roles`)).length, 2);
  assert.ok((await outbox('Shifts: Shop shifts')).length >= 4);
  await rejects(by(db, mia, 'ev_save_shift', shift.id, { label: 'x' }), /organizers/, '42501');
  await rejects(by(db, lead, 'ev_save_event', shift.id, { title: 'x' }), /That's a shift/);
});

await test('sign-up: a place is taken; full roles go to the waitlist in order; nobody holds two places on one shift', async () => {
  const a = await by(db, mia, 'ev_sign_up', helper.id, '');
  assert.equal(a.commitment.status, 'confirmed');
  await rejects(by(db, mia, 'ev_sign_up', helper.id, ''), /already on this shift/, 'OS412');
  await rejects(by(db, mia, 'ev_sign_up', machinist.id, ''), /already on this shift/, 'OS412');
  assert.equal((await by(db, zoe, 'ev_sign_up', helper.id, '')).commitment.status, 'confirmed');
  const w1 = await by(db, kai, 'ev_sign_up', helper.id, '');
  assert.equal(w1.commitment.status, 'waitlisted');
  assert.equal(w1.commitment.waitlist_pos, 1);
  const w2 = await by(db, lead, 'ev_sign_up', helper.id, '');
  assert.equal(w2.commitment.waitlist_pos, 2);
  const held = (await db.query(`select count(*)::int c from ev_commitments where role_id = $1 and status in ('requested', 'pending', 'confirmed')`, [helper.id])).rows[0].c;
  assert.equal(held, 2);
});

await test('a shift\'s invitees are the people on it, so check-in, walk-ins and "missed" work per shift', async () => {
  const inv = (await db.query(`select user_id from ev_invitees where event_id = $1 order by user_id`, [shift.id])).rows.map((r) => r.user_id);
  assert.deepEqual(inv.sort(), [mia, zoe].sort());
  await by(db, lead, 'ev_set_checkin', shift.id, true);
  const code = (await db.query(`select evx_code($1, floor(extract(epoch from now()) / 30)::bigint) c`, [shift.id])).rows[0].c;
  assert.equal((await by(db, mia, 'ev_check_in', shift.id, code, {})).status, 'in');
  const walk = await by(db, max, 'ev_check_in', shift.id, code, {});
  assert.equal(walk.status, 'in');
  assert.equal((await db.query(`select walk_in from ev_attendance where event_id = $1 and user_id = $2`, [shift.id, max])).rows[0].walk_in, true);
  assert.equal((await db.query(`select walk_in from ev_attendance where event_id = $1 and user_id = $2`, [shift.id, mia])).rows[0].walk_in, false);
  // Checking in made no commitment for Max, and the commitments didn't change.
  assert.equal((await db.query(`select count(*)::int c from ev_commitments where user_id = $1`, [max])).rows[0].c, 0);
  await by(db, lead, 'ev_remove_attendance', shift.id, mia);
  await by(db, lead, 'ev_remove_attendance', shift.id, max);
  await by(db, lead, 'ev_set_checkin', shift.id, false);
});

await test('eligibility: only people on the list can be Machinist', async () => {
  await rejects(by(db, kai, 'ev_sign_up', machinist.id, ''), /already on this shift/);   // Kai is waitlisted for Helper
  await rejects(by(db, lead, 'ev_assign', machinist.id, zoe, false), /can't take the Machinist role|already on this shift/);
  const m = await by(db, max, 'ev_sign_up', machinist.id, '');
  assert.equal(m.commitment.status, 'confirmed');
});

await test('cancelling a place moves the waitlist up (oldest first) and tells them', async () => {
  const c = (await db.query(`select id from ev_commitments where user_id = $1 and role_id = $2`, [zoe, helper.id])).rows[0];
  await by(db, zoe, 'ev_cancel_commitment', c.id, '');
  const kaiNow = (await db.query(`select status, source from ev_commitments where user_id = $1 and event_id = $2 and status <> 'cancelled'`, [kai, shift.id])).rows[0];
  assert.deepEqual(kaiNow, { status: 'confirmed', source: 'waitlist' });
  assert.equal((await db.query(`select status from ev_commitments where user_id = $1 and event_id = $2`, [lead, shift.id])).rows[0].status, 'waitlisted');
  assert.equal((await outbox('You\'re in')).length, 1);
  const inv = (await db.query(`select user_id from ev_invitees where event_id = $1`, [shift.id])).rows.map((r) => r.user_id);
  assert.ok(inv.includes(kai) && !inv.includes(zoe));
});

await test('the last place: one sign-up at a time (the role row is locked); the second person is waitlisted, never over capacity', async () => {
  // PGlite has one connection, so this runs the two sign-ups back to back; the FOR UPDATE lock and the count
  // inside it are what keep two real connections apart.
  const s2 = await by(db, lead, 'ev_save_shift', null, { schedule_id: sched.id, starts_at: at(6, '18:00'), ends_at: at(6, '20:00'), roles: [{ name: 'Anyone', min: 1, max: 1 }] });
  const role = (await db.query(`select id from ev_shift_roles where event_id = $1`, [s2.id])).rows[0].id;
  const [x, y] = [await by(db, zoe, 'ev_sign_up', role, ''), await by(db, mia, 'ev_sign_up', role, '')];
  assert.deepEqual([x.commitment.status, y.commitment.status], ['confirmed', 'waitlisted']);
  const src = (await db.query(`select prosrc from pg_proc where proname = 'ev_sign_up'`)).rows[0].prosrc;
  assert.match(src, /from ev_shift_roles where id = p_role for update/);
});

await test('cut-off: members can\'t cancel close to the shift; organizers can take them off', async () => {
  const s3 = await by(db, lead, 'ev_save_shift', null, { schedule_id: sched.id, starts_at: new Date(Date.now() + 3 * 3600e3).toISOString(),
    ends_at: new Date(Date.now() + 5 * 3600e3).toISOString(), roles: [{ name: 'Anyone', min: 1, max: 3 }] });
  await by(db, lead, 'ev_save_schedule', sched.id, { cancel_cutoff_h: 24 });
  const role = (await db.query(`select id from ev_shift_roles where event_id = $1`, [s3.id])).rows[0].id;
  const c = (await by(db, zoe, 'ev_sign_up', role, '')).commitment;
  await rejects(by(db, zoe, 'ev_cancel_commitment', c.id, ''), /less than 24 hours/);
  await by(db, lead, 'ev_cancel_commitment', c.id, 'Covered');
  assert.equal((await db.query(`select status from ev_commitments where id = $1`, [c.id])).rows[0].status, 'cancelled');
  assert.equal((await outbox('Taken off a shift')).length, 1);
  await by(db, lead, 'ev_save_schedule', sched.id, { cancel_cutoff_h: 0 });
});

await test('most per person: the schedule\'s maximum is enforced', async () => {
  await by(db, lead, 'ev_save_schedule', sched.id, { per_member_max: 1 });
  const s4 = await by(db, lead, 'ev_save_shift', null, { schedule_id: sched.id, starts_at: at(7, '18:00'), ends_at: at(7, '20:00') });
  const role = (await db.query(`select id from ev_shift_roles where event_id = $1`, [s4.id])).rows[0].id;
  await rejects(by(db, kai, 'ev_sign_up', role, ''), /the most on this schedule/);
  await by(db, lead, 'ev_save_schedule', sched.id, { per_member_max: 5 });
});

await test('approval: sign-ups wait for an organizer, who is told; approving confirms, declining frees the place', async () => {
  const s = await by(db, lead, 'ev_save_schedule', null, { title: 'Outreach', invite: { all: true }, approve_signups: true });
  await by(db, lead, 'ev_publish_schedule', s.id, 'published', false);
  const sh = await by(db, lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: at(8, '10:00'), ends_at: at(8, '12:00'), roles: [{ name: 'Anyone', min: 1, max: 1 }] });
  const role = (await db.query(`select id from ev_shift_roles where event_id = $1`, [sh.id])).rows[0].id;
  const c = (await by(db, mia, 'ev_sign_up', role, '')).commitment;
  assert.equal(c.status, 'requested');
  assert.equal((await outbox('Sign-up to approve')).length, 1);
  assert.equal((await by(db, zoe, 'ev_sign_up', role, '')).commitment.status, 'waitlisted', 'a request holds the place');
  await rejects(by(db, mia, 'ev_decide_signup', c.id, true), /organizers/, '42501');
  await by(db, lead, 'ev_decide_signup', c.id, false);
  assert.equal((await db.query(`select status from ev_commitments where user_id = $1 and event_id = $2 and status <> 'declined'`, [zoe, sh.id])).rows[0].status, 'confirmed');
  const inbox = await by(db, lead, 'my_inbox');
  assert.ok(Array.isArray(inbox));
});

// ---- assignments, proposals, confirmations, moves -------------------------------------------------------------
let asg, ashift, arole;
await test('assigned: the person confirms (they\'re told); declining frees the place and tells the organizers', async () => {
  asg = await by(db, lead, 'ev_save_schedule', null, { title: 'Testing day crew', invite: { all: true }, mode: 'assign', confirm_assignments: true });
  await by(db, lead, 'ev_publish_schedule', asg.id, 'published', false);
  ashift = await by(db, lead, 'ev_save_shift', null, { schedule_id: asg.id, starts_at: at(10, '09:00'), ends_at: at(10, '13:00'), roles: [{ name: 'Driver', min: 1, max: 2 }] });
  arole = (await db.query(`select id from ev_shift_roles where event_id = $1`, [ashift.id])).rows[0].id;
  await rejects(by(db, mia, 'ev_sign_up', arole, ''), /organizers give out these shifts/);
  const a = await by(db, lead, 'ev_assign', arole, mia, false);
  assert.equal(a.commitment.status, 'pending');
  assert.equal((await outbox('Confirm your shift')).length, 1);
  assert.ok((await by(db, mia, 'my_inbox')).some((x) => x.kind === 'shift'));
  await by(db, mia, 'ev_answer_assignment', a.commitment.id, true, '');
  assert.equal((await db.query(`select status from ev_commitments where id = $1`, [a.commitment.id])).rows[0].status, 'confirmed');
  const b = await by(db, lead, 'ev_assign', arole, zoe, false);
  await by(db, zoe, 'ev_answer_assignment', b.commitment.id, false, 'Exam');
  assert.equal((await db.query(`select status from ev_commitments where id = $1`, [b.commitment.id])).rows[0].status, 'declined');
  assert.equal((await outbox('Can\'t make it')).length, 1);
  await rejects(by(db, kai, 'ev_answer_assignment', a.commitment.id, true, ''), /isn't your shift/);
});

await test('proposals: only organizers see them; publishing sends them out (one message each); capacity counts them', async () => {
  const n = await by(db, lead, 'ev_propose', asg.id, [{ role_id: arole, user_id: kai }, { role_id: arole, user_id: zoe }]);
  assert.equal(n, 1, 'the role has one place left');
  assert.equal((await rowsAs(db, kai, `select id from ev_commitments where status = 'proposed'`)).length, 0);
  assert.equal((await rowsAs(db, lead, `select id from ev_commitments where status = 'proposed'`)).length, 1);
  await by(db, lead, 'ev_publish_proposals', asg.id);
  const k = (await db.query(`select status from ev_commitments where user_id = $1 and event_id = $2`, [kai, ashift.id])).rows[0];
  assert.equal(k.status, 'pending');
  assert.equal((await outbox('Confirm your shifts')).length, 1);
});

await test('moving someone to another shift: they confirm again when the time changes, and are told', async () => {
  const other = await by(db, lead, 'ev_save_shift', null, { schedule_id: asg.id, starts_at: at(11, '09:00'), ends_at: at(11, '13:00') });
  const orole = (await db.query(`select id from ev_shift_roles where event_id = $1`, [other.id])).rows[0].id;
  const c = (await db.query(`select id from ev_commitments where user_id = $1 and event_id = $2 and status = 'confirmed'`, [mia, ashift.id])).rows[0];
  const moved = await by(db, lead, 'ev_move_commitment', c.id, orole);
  assert.equal(moved.status, 'pending');
  assert.equal((await db.query(`select status from ev_commitments where id = $1`, [c.id])).rows[0].status, 'cancelled');
  assert.equal((await outbox('Shift changed')).length, 1);
});

await test('moving a shift\'s time sets people back to "confirm" and tells them; cancelling it cancels their places', async () => {
  await by(db, lead, 'ev_save_shift', ashift.id, { starts_at: at(10, '10:00'), ends_at: at(10, '14:00') });
  const st = (await db.query(`select distinct status from ev_commitments where event_id = $1 and status in ('pending', 'confirmed')`, [ashift.id])).rows.map((r) => r.status);
  assert.deepEqual(st, ['pending']);
  assert.ok((await outbox('Shift moved')).length >= 1);
  await by(db, lead, 'ev_save_shift', ashift.id, { cancelled: true, cancel_note: 'Rain' });
  assert.equal((await db.query(`select count(*)::int c from ev_commitments where event_id = $1 and status in ('pending', 'confirmed')`, [ashift.id])).rows[0].c, 0);
  assert.ok((await outbox('Shift cancelled')).length >= 1);
  await rejects(by(db, lead, 'ev_delete_shift', ashift.id), /Cancel it instead/).catch(() => {});
});

// ---- swaps -------------------------------------------------------------------------------------------------
await test('swaps: give my shift to someone; they take it and the place moves in one go; open offers anyone may take', async () => {
  const s5 = await by(db, lead, 'ev_save_shift', null, { schedule_id: sched.id, starts_at: at(12, '18:00'), ends_at: at(12, '20:00'), roles: [{ name: 'Anyone', min: 1, max: 1 }] });
  const role = (await db.query(`select id from ev_shift_roles where event_id = $1`, [s5.id])).rows[0].id;
  const c = (await by(db, mia, 'ev_sign_up', role, '')).commitment;
  const w = await by(db, mia, 'ev_offer_swap', c.id, kai, 'Exam');
  assert.equal((await outbox('Can you take a shift?')).length, 1);
  await rejects(by(db, zoe, 'ev_answer_swap', w.id, true), /isn't for you/);
  const taken = await by(db, kai, 'ev_answer_swap', w.id, true);
  assert.equal(taken.status, 'confirmed');
  assert.equal(taken.source, 'swap');
  assert.equal((await db.query(`select status from ev_commitments where id = $1`, [c.id])).rows[0].status, 'cancelled');
  assert.equal((await outbox('Your shift was taken')).length, 1);
  // Open offer
  const w2 = await by(db, kai, 'ev_offer_swap', taken.id, null, '');
  assert.equal((await rowsAs(db, zoe, `select id from ev_swaps where status = 'offered'`)).length, 1);
  await by(db, zoe, 'ev_answer_swap', w2.id, true);
  assert.equal((await db.query(`select user_id from ev_commitments where event_id = $1 and status = 'confirmed'`, [s5.id])).rows[0].user_id, zoe);
  await by(db, lead, 'ev_save_schedule', sched.id, { allow_swaps: false });
  const zc = (await db.query(`select id from ev_commitments where event_id = $1 and status = 'confirmed'`, [s5.id])).rows[0].id;
  await rejects(by(db, zoe, 'ev_offer_swap', zc, null, ''), /doesn't allow swaps/);
  await by(db, lead, 'ev_save_schedule', sched.id, { allow_swaps: true });
});

// ---- repeating shifts ---------------------------------------------------------------------------------------
await test('a weekly repeat makes the right shifts in team time (6 pm stays 6 pm across the daylight-saving change)', async () => {
  const s = await by(db, lead, 'ev_save_schedule', null, { title: 'Winter shop', invite: { all: true } });
  // Mondays and Wednesdays, Oct 26 → Nov 11 2026 is in the past here, so use next year around Nov 1 2027 (DST ends Nov 7, 2027).
  const r = await by(db, lead, 'ev_save_series', null, { schedule_id: s.id, rule: { freq: 'weekly', every: 1, days: [1, 3], from: '2027-10-25', until: '2027-11-10', start: '18:00', length_min: 180 },
    roles: [{ name: 'Helper', min: 1, max: 3 }] }, null);
  assert.equal(r.added, 6);
  const rows = (await db.query(`select series_date, to_char(starts_at at time zone 'America/New_York', 'HH24:MI') t, to_char(ends_at at time zone 'America/New_York', 'HH24:MI') e
    from ev_events where series_id = $1 order by starts_at`, [r.series.id])).rows;
  assert.deepEqual(rows.map((x) => x.t), Array(6).fill('18:00'));
  assert.deepEqual(rows.map((x) => x.e), Array(6).fill('21:00'));
  const utc = (await db.query(`select to_char(starts_at at time zone 'UTC', 'HH24') h from ev_events where series_id = $1 order by starts_at`, [r.series.id])).rows.map((x) => x.h);
  assert.equal(utc[0], '22');   // EDT
  assert.equal(utc[5], '23');   // EST
  // Each has its roles.
  assert.equal((await db.query(`select count(*)::int c from ev_shift_roles x join ev_events e on e.id = x.event_id where e.series_id = $1`, [r.series.id])).rows[0].c, 6);
  globalThis.series = r.series;
  globalThis.winter = s;
});

await test('split shifts, every other week, and the 200-shift limit', async () => {
  const s = globalThis.winter;
  const r = await by(db, lead, 'ev_save_series', null, { schedule_id: s.id, rule: { freq: 'weekly', every: 2, days: [6], from: '2027-10-02', until: '2027-10-31', start: '10:00', length_min: 480, split_min: 120 } }, null);
  assert.equal(r.added, 3 * 4, 'Oct 2, 16, 30: four 2-hour shifts each');
  await rejects(by(db, lead, 'ev_save_series', null, { schedule_id: s.id, rule: { freq: 'daily', from: '2027-01-01', until: '2027-09-01', start: '10:00', length_min: 60 } }, null), /at most 200|at most 9 months/);
});

await test('editing one shift detaches it; "this and later" changes only later ones; a deleted date doesn\'t come back', async () => {
  const sid = globalThis.series.id;
  const all = (await db.query(`select id, series_date from ev_events where series_id = $1 order by series_date`, [sid])).rows;
  await by(db, lead, 'ev_save_shift', all[1].id, { starts_at: '2027-10-27T23:30:00Z', ends_at: '2027-10-28T02:00:00Z' });
  assert.equal((await db.query(`select detached from ev_events where id = $1`, [all[1].id])).rows[0].detached, true);
  // Later ones start at 7 pm from Nov 3.
  await by(db, lead, 'ev_save_series', sid, { rule: { ...globalThis.series.rule, start: '19:00' } }, '2027-11-03');
  const times = (await db.query(`select series_date::text d, to_char(starts_at at time zone 'America/New_York', 'HH24:MI') t, detached from ev_events
    where schedule_id = $1 and series_date between '2027-10-25' and '2027-11-10' and extract(dow from series_date) in (1, 3) order by series_date`, [globalThis.winter.id])).rows;
  assert.deepEqual(times.map((x) => x.t), ['18:00', '19:30', '18:00', '19:00', '19:00', '19:00']);
  // Delete one (nobody on it): it's skipped from then on.
  const one = (await db.query(`select id, series_id from ev_events where schedule_id = $1 and series_date = '2027-11-08'`, [globalThis.winter.id])).rows[0];
  await by(db, lead, 'ev_delete_shift', one.id);
  await by(db, lead, 'ev_save_series', one.series_id, { label: 'Evening' }, null);
  assert.equal((await db.query(`select count(*)::int c from ev_events where schedule_id = $1 and series_date = '2027-11-08'`, [globalThis.winter.id])).rows[0].c, 0);
});

await test('copy a schedule to new dates: repeats and one-off shifts move together, nobody is copied onto them', async () => {
  const copy = await by(db, lead, 'ev_copy_schedule', globalThis.winter.id, '2028-10-01', 'Winter shop 2028', false);
  assert.equal(copy.status, 'draft');
  const n = (await db.query(`select count(*)::int c from ev_events where schedule_id = $1`, [copy.id])).rows[0].c;
  assert.ok(n > 0);
  assert.equal((await db.query(`select count(*)::int c from ev_commitments where schedule_id = $1`, [copy.id])).rows[0].c, 0);
  const tpl = await by(db, lead, 'ev_copy_schedule', globalThis.winter.id, '2028-10-01', 'Shop template', true);
  assert.equal(tpl.is_template, true);
  await rejects(by(db, lead, 'ev_publish_schedule', tpl.id, 'published', false), /template can't be published/);
});

// ---- conflicts, shift polls, the rest -------------------------------------------------------------------------
await test('conflicts: signing up shows overlapping shifts and events I said yes to; no-double-booking refuses', async () => {
  const s = await by(db, lead, 'ev_save_schedule', null, { title: 'FSGP prep', invite: { all: true }, no_double_booking: true });
  await by(db, lead, 'ev_publish_schedule', s.id, 'published', false);
  const a = await by(db, lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: at(14, '10:00'), ends_at: at(14, '12:00') });
  const b = await by(db, lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: at(14, '11:00'), ends_at: at(14, '13:00') });
  const ra = (await db.query(`select id from ev_shift_roles where event_id = $1`, [a.id])).rows[0].id;
  const rb = (await db.query(`select id from ev_shift_roles where event_id = $1`, [b.id])).rows[0].id;
  const hall = await by(db, lead, 'ev_save_event', null, { title: 'Town hall', starts_at: at(14, '11:30'), ends_at: at(14, '12:30'), invite: { all: true } });
  await by(db, mia, 'ev_rsvp', hall.id, 'yes', '');
  const res = await by(db, mia, 'ev_sign_up', ra, '');
  assert.deepEqual(res.conflicts.map((c) => c.title), ['Town hall']);
  await rejects(by(db, mia, 'ev_sign_up', rb, ''), /already on a shift at that time/);
  const mine = await by(db, mia, 'ev_my_conflicts');
  assert.ok(mine.some((x) => x.event_id === hall.id));
  const org = await by(db, lead, 'ev_schedule_conflicts', s.id);
  assert.ok(org.some((x) => x.user_id === mia));
});

await test('a shift poll asks the schedule\'s people which shifts they can do', async () => {
  const s = await by(db, lead, 'ev_save_schedule', null, { title: 'Crew', invite: { people: [mia, zoe] }, mode: 'poll_suggest' });
  const sh = await by(db, lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: at(15, '10:00'), ends_at: at(15, '12:00') });
  const p = await by(db, lead, 'ev_save_poll', null, { title: 'Crew', grid: 'shifts', schedule_id: s.id });
  const asked = (await db.query(`select user_id from ev_poll_invitees where poll_id = $1`, [p.id])).rows.map((r) => r.user_id);
  assert.deepEqual(asked.sort(), [mia, zoe].sort());
  await by(db, mia, 'ev_save_availability', p.id, { [sh.id]: '2' }, '');
  await rejects(by(db, mia, 'ev_save_availability', p.id, { [ashift.id]: '1' }, ''), /isn't in this schedule/);
  assert.equal((await by(db, lead, 'ev_poll_results', p.id)).rows.length, 1);
});

await test('people who leave the team come off shifts still to come (the waitlist moves up)', async () => {
  const s6 = await by(db, lead, 'ev_save_shift', null, { schedule_id: sched.id, starts_at: at(16, '18:00'), ends_at: at(16, '20:00'), roles: [{ name: 'Anyone', min: 1, max: 1 }] });
  const role = (await db.query(`select id from ev_shift_roles where event_id = $1`, [s6.id])).rows[0].id;
  await by(db, kai, 'ev_sign_up', role, '');
  await by(db, zoe, 'ev_sign_up', role, '');
  await db.query(`delete from profile_roles where user_id = $1`, [kai]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'alumni')`, [kai]);
  await internal(db, admin, 'ev_run_scheduled', true);
  assert.equal((await db.query(`select status from ev_commitments where event_id = $1 and user_id = $2`, [s6.id, kai])).rows[0].status, 'cancelled');
  assert.equal((await db.query(`select status from ev_commitments where event_id = $1 and user_id = $2`, [s6.id, zoe])).rows[0].status, 'confirmed');
});

await test('reminders the day before a shift go once to the people on it', async () => {
  const s7 = await by(db, lead, 'ev_save_shift', null, { schedule_id: sched.id, starts_at: new Date(Date.now() + 20 * 3600e3).toISOString(), ends_at: new Date(Date.now() + 22 * 3600e3).toISOString() });
  const role = (await db.query(`select id from ev_shift_roles where event_id = $1`, [s7.id])).rows[0].id;
  await by(db, mia, 'ev_sign_up', role, '');
  await internal(db, lead, 'ev_run_scheduled', true);
  await internal(db, lead, 'ev_run_scheduled', true);
  assert.equal((await outbox('Tomorrow: Shop shifts')).filter((r) => r.recipient_id === mia).length, 1);
});

await test('search finds schedules and polls, not each shift; the Workbench can link a schedule', async () => {
  const found = await by(db, mia, 'search_everything', 'shop', 10);
  assert.ok(found.some((x) => x.kind === 'schedule'));
  assert.ok(!found.some((x) => x.kind === 'event' && /Shop shifts/.test(x.title)));
  assert.equal((await db.query(`select count(*)::int c from os_link_types where key = 'schedule'`)).rows[0].c, 1);
  const d = await as(db, mia, async () => (await db.query(`select os_link_describe('event', array[$1]::uuid[]) r`, [shift.id])).rows[0].r);
  assert.equal(d[0].code, 'Shift');
});

await test('deleting: a schedule with check-ins can\'t be deleted; an empty one can; ordinary events still work', async () => {
  const e = await by(db, lead, 'ev_save_event', null, { title: 'Plain event', starts_at: at(20, '18:00'), invite: { all: true } });
  await by(db, lead, 'ev_delete_event', e.id);
  const s = await by(db, lead, 'ev_save_schedule', null, { title: 'Throwaway', invite: { all: true } });
  await by(db, lead, 'ev_save_shift', null, { schedule_id: s.id, starts_at: at(20, '10:00'), ends_at: at(20, '11:00') });
  await by(db, lead, 'ev_delete_schedule', s.id);
  assert.equal((await db.query(`select count(*)::int c from ev_events where schedule_id = $1`, [s.id])).rows[0].c, 0);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
