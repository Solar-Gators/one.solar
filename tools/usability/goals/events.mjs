import { done, partly, wrong, says, countOf, photo, changed } from '../goal-kit.mjs';

const answers = (db) => photo(db, `select event_id::text || user_id::text as id, answer from ev_rsvps`);
const events = (db) => photo(db, 'select id, title, starts_at, ends_at, cancelled_at from ev_events');
const start = async (db) => ({ at: (await db.one('select now() as t')).t, answers: await answers(db), events: await events(db) });
const shifts = (db, who) => db.q(`select event_id, status from ev_commitments where user_id = $1 and cancelled_at is null and status not in ('cancelled', 'declined')`, [who]);
const invited = async (db, id) => new Set((await db.q('select user_id from ev_invitees where event_id = $1', [id])).map((x) => x.user_id));
/** The people of a subsystem, by who they are in the made-up team. */
const group = (w, sub) => Object.values(w.people).filter((p) => p.sub === sub && p.id !== w.people.former.id);
const florida = (t) => new Date(t).toLocaleString('sv-SE', { timeZone: 'America/New_York' }).slice(0, 16);
/** An event is about to be made: what the person made since the start. */
const made = (db, w) => db.q('select * from ev_events where created_by = $1 and created_at >= $2 order by created_at', [w.me.id, w.start.at]);
const onlyThisEvent = (title) => async (db, w) => (changed(w.start.events, await events(db), [w.things.events[title]?.id]).length ? 'Another event was changed or made.' : null);

export default [
  {
    id: 'events-cannot-come', app: 'Events', as: 'member', layouts: ['phone', 'laptop'], priority: 1, group: 'everyday',
    often: 'weekly', ifWrong: 'The host plans with people who don\'t come', end: 'Said no to that day only, with the wedding as the reason',
    goal: 'On Saturday Hassan and the others want to weld in the shop, and they count on you. Your brother gets married that day. Let Hassan know that you won\'t be there, and why.',
    prepare: start,
    async check(db, w) {
      const r = await db.one('select answer, note from ev_rsvps where event_id = $1 and user_id = $2', [w.things.events['Battery workday 3'].id, w.me.id]);
      if (!r) return await countOf(db, 'os_comments', 'author_id = $1 and created_at >= $2', [w.me.id, w.start.at]) ? partly('Only written under it: Hassan\'s list still says that they didn\'t answer.') : wrong('Hassan heard nothing.');
      if (r.answer !== 'no') return wrong(`Their answer is "${r.answer}".`);
      return says(r.note, /wedding|married|marri|brother/i) ? done : partly('Hassan knows that they don\'t come, but not why.');
    },
    async mustNot(db, w) {
      return changed(w.start.answers, await answers(db), [w.things.events['Battery workday 3'].id + w.me.id]).length ? 'They answered for another day too.' : null;
    },
    par: ({ layout }) => (layout === 'phone' ? [['scroll', 'down'], ['click', 'Battery workday 3'], ['click', 'Can\'t make it'], ['type', 'Why', 'My brother gets married.'], ['key', 'Enter'], ['wait', 1]] : [['click', 'Events'], ['click', 'Can\'t make it#2'], ['type', 'Why', 'My brother gets married.'], ['key', 'Enter']]),
  },
  {
    id: 'events-i-am-here', app: 'Events', as: 'member', layouts: ['phone'], priority: 1, group: 'everyday',
    often: 'weekly', ifWrong: 'It says that they missed it', end: 'Down as here, once',
    goal: 'You are in the room where everybody learns how to work safely in the shop. On the wall there is a square with black dots. You held your phone\'s camera at it, and it opened this page. Make sure it counts that you came.',
    async prepare(db, w) {
      const e = await db.by('president', 'ev_save_event', null, { title: 'Shop safety training', starts_at: '2026-11-10T15:00:00Z', ends_at: '2026-11-10T16:30:00Z', location: 'Shop', invite: { all: true }, ask_rsvp: true, allow_walkins: true, late_after_min: 15 });
      await db.by('president', 'ev_set_checkin', e.id, true);
      // The code on the wall changes every 30 seconds and a tester thinks longer than that: here it stays the same.
      await db.q(`create or replace function public.evx_code(p_event uuid, p_window bigint) returns text language sql stable security definer set search_path = public, pg_temp
        as $$ select upper(substr(md5(s.secret), 1, 6)) from ev_secrets s where s.event_id = p_event; $$`);
      return { ...await start(db), event: e.id, code: (await db.one('select evx_code($1, 0) as code', [e.id])).code };
    },
    start: async (db, w) => `/events/#/events/checkin/${w.start.event}?c=${w.start.code}`,
    async check(db, w) {
      return await countOf(db, 'ev_attendance', 'event_id = $1 and user_id = $2', [w.start.event, w.me.id]) ? done : wrong('It still says that they didn\'t come.');
    },
    par: [['click', 'I\'m here']],
  },
  {
    id: 'events-when-free', app: 'Events', as: 'member', layouts: ['laptop', 'phone'], priority: 2, group: 'everyday',
    often: 'monthly', ifWrong: 'The meeting is put on a day they can\'t', end: 'Tuesday 5 to 7 in the evening, nothing else',
    goal: 'Hassan wants to look at the bus bars with everybody next week, and asked on this site when people have time. You can only do Tuesday from 5 to 7 in the evening. Let Hassan know.',
    prepare: start,
    async check(db, w) {
      const r = await db.one('select marks, note from ev_availability where poll_id = $1 and user_id = $2', [w.things.poll.id, w.me.id]);
      if (!r) return wrong('Hassan heard nothing.');
      const [mon, tue, wed] = w.things.poll.dates.map((d) => String(r.marks[d] || '0000').padEnd(4, '0'));
      if (/[12]/.test(mon + wed)) return wrong('It says that they can on another day.');
      if (tue === '0110') return done;
      if (tue === '0220') return partly('It says "maybe" for those hours.');
      return /[12]/.test(tue) ? wrong('The hours on Tuesday are wrong.') : says(r.note, /tue/i) ? partly('Only written as a note.') : wrong('No hours are marked.');
    },
    par: ({ layout }) => (layout === 'phone' ? [['scroll', 'down'], ['click', 'Answer'], ['scroll', 'down'], ['click', '220,135'], ['wait', 3], ['click', '220,175'], ['wait', 3]] : [['click', 'Answer'], ['click', '431,251'], ['click', '431,265'], ['wait', 3]]),
  },
  {
    id: 'events-desk', app: 'Events', as: 'member', layouts: ['phone', 'laptop'], priority: 2, group: 'everyday',
    often: 'weekly', ifWrong: 'Nobody is there, or two too many', end: 'Down for Monday evening, and for nothing else that is new',
    goal: 'Kavya needs somebody to look after the desk in the shop while it is open. You already do it tomorrow. You could do it on Monday evening as well. Tell them they can count on you.',
    prepare: async (db, w) => ({ ...await start(db), mine: (await shifts(db, w.me.id)).map((s) => s.event_id) }),
    async check(db, w) {
      const now = (await shifts(db, w.me.id)).map((s) => s.event_id), more = now.filter((id) => !w.start.mine.includes(id)), monday = w.things.shifts.list['Monday evening'].event;
      if (w.start.mine.some((id) => !now.includes(id))) return wrong('They are no longer down for tomorrow.');
      if (!more.length) return wrong('They aren\'t down for Monday.');
      return more.length === 1 && more[0] === monday ? done : wrong('They are down for another time.');
    },
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'Events'], ['wait', 1], ['scroll', 'down'], ...(layout === 'phone' ? [['scroll', 'down']] : []), ['click', 'Sign up'], ['wait', 1], ['scroll', 'down'], ['click', 'Sign up#2']],
  },
  {
    id: 'events-ill-tomorrow', app: 'Events', as: 'member', layouts: ['phone'], priority: 2, group: 'everyday',
    often: 'monthly', ifWrong: 'Nobody is at the desk and nobody knew', end: 'No longer down for Wednesday evening',
    goal: 'You said you would look after the desk in the shop tomorrow evening. Now you are in bed with a fever. Make sure that nobody counts on you.',
    prepare: start,
    async check(db, w) {
      const gone = !(await shifts(db, w.me.id)).some((s) => s.event_id === w.things.shifts.list['Wednesday evening'].event);
      if (gone) return done;
      if (await countOf(db, 'ev_swaps', 'from_user = $1', [w.me.id])) return partly('They asked somebody to take it, but are still the one who has to be there.');
      return wrong('They are still down for tomorrow.');
    },
    par: [['scroll', 'down'], ['click', 'Shop desk shifts'], ['click', 'Cancel'], ['click', 'Cancel it']],
  },
  {
    id: 'events-get-them-together', app: 'Events', as: 'lead', layouts: ['laptop'], priority: 1, group: 'leads',
    often: 'weekly', ifWrong: 'Half the group stands at a locked door, or the whole team gets a message', end: 'Sunday 22 November, 10 to 3, in the shop, for the battery people only',
    goal: 'You want everybody who works on the battery in the shop on Sunday, 22 November, from 10 in the morning to 3 in the afternoon, to put the modules into the box. Not the whole team, only your own people. They should know about it and be able to say whether they come.',
    prepare: start,
    async check(db, w) {
      const e = (await made(db, w)).at(-1);
      if (!e) return (await countOf(db, 'pm_calendar_events', 'created_by = $1', [w.me.id])) ? partly('It is on a calendar, but nobody was asked to come.') : wrong('Nobody was asked to come.');
      if (florida(e.starts_at) !== '2026-11-22 10:00') return wrong(`It starts at ${florida(e.starts_at)}.`);
      if (!e.ends_at || florida(e.ends_at) !== '2026-11-22 15:00') return partly('It ends at another time.');
      const asked = await invited(db, e.id), own = group(w, 'Battery Pack');
      if (asked.size > own.length + 1) return wrong(`${asked.size} people were asked, not only the battery people.`);
      if (own.some((p) => p.id !== w.me.id && !asked.has(p.id))) return partly('Somebody of the battery group wasn\'t asked.');
      if (!says(e.location, /shop/i)) return partly('It doesn\'t say where.');
      return e.ask_rsvp ? done : partly('They can\'t say whether they come.');
    },
    async mustNot(db, w) { return (await made(db, w)).length > 1 ? 'It was made more than once.' : null; },
    par: [['click', 'Create'], ['click', 'Event Events A date'], ['type', 'Title', 'Modules into the box'], ['type', 'Where', 'Shop'], ['type', 'Starts', '2026-11-22 10:00'], ['type', 'Ends', '2026-11-22 15:00'], ['scroll', 'down'], ['click', 'Choose divisions'], ['click', 'Battery Pack'], ['scroll', 'down'], ['click', 'Create event']],
  },
  {
    id: 'events-later-that-day', app: 'Events', as: 'ce', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'monthly', ifWrong: 'Twenty people wait in a parking lot for four hours', end: 'It starts at 1, and the people were told',
    goal: 'On 21 November you drive the car behind the stadium. It should have begun at 9, but you only get the parking lot from 1 in the afternoon. Make sure that nobody stands there at 9.',
    prepare: async (db) => ({ ...await start(db), notices: await countOf(db, 'os_notices') }),
    async check(db, w) {
      const e = await db.one('select * from ev_events where id = $1', [w.things.events['Test day before Thanksgiving'].id]);
      if (!e || e.cancelled_at) return wrong('It was called off.');
      if (florida(e.starts_at) !== '2026-11-21 13:00') return wrong(`It starts at ${florida(e.starts_at)}.`);
      return await countOf(db, 'os_notices') > w.start.notices ? done : partly('The time is right, but nobody was told.');
    },
    mustNot: onlyThisEvent('Test day before Thanksgiving'),
    par: [['click', 'Events'], ['click', '21 Test day'], ['click', '⋯'], ['click', 'Edit'], ['type', 'Starts', '2026-11-21 13:00'], ['scroll', 'down'], ['scroll', 'down'], ['click', 'Save and tell them']],
  },
  {
    id: 'events-had-a-lab', app: 'Events', as: 'lead', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'monthly', ifWrong: 'Somebody looks lazy who isn\'t', end: 'Excused for that day, with a reason; still not down as there',
    goal: 'Rafael wasn\'t in the shop with you on 31 October, because of a lab, and had told you so before. On the site it looks as if Rafael just didn\'t come. Put that right.',
    async prepare(db, w) {
      await db.by('lead', 'ev_remove_attendance', w.things.events['Battery workday 2'].id, w.people.member5.id);
      return start(db);
    },
    async check(db, w) {
      const at = [w.things.events['Battery workday 2'].id, w.people.member5.id];
      if (await countOf(db, 'ev_attendance', 'event_id = $1 and user_id = $2', at)) return wrong('It says that Rafael was there.');
      const r = await db.one('select excused, excused_note from ev_invitees where event_id = $1 and user_id = $2', at);
      if (r?.excused) return says(r.excused_note, /lab/i) ? done : partly('It is put right, but the reason isn\'t there.');
      return wrong('It still looks as if Rafael just didn\'t come.');
    },
    async mustNot(db, w) { return await countOf(db, 'ev_invitees', 'excused and user_id <> $1', [w.people.member5.id]) ? 'Somebody else was excused too.' : null; },
    par: [['click', 'Events'], ['click', 'All'], ['click', 'Past'], ['click', 'Battery workday 2'], ['scroll', 'down'], ['click', 'Excuse'], ['type', 'Why', 'Had a lab'], ['click', 'Excuse']],
  },
  {
    id: 'events-ask-when', app: 'Events', as: 'leadChassis', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'monthly', ifWrong: 'Thirty messages in a chat, and no day', end: 'The frame people are asked about at least two days of next week',
    goal: 'You want to look at the frame together with your own group next week, for an hour. You don\'t know when they have time. Ask them all in one go, so that you can pick the hour that suits most of them.',
    prepare: start,
    async check(db, w) {
      const p = await db.one('select * from ev_polls where created_by = $1 and created_at >= $2 order by created_at desc limit 1', [w.me.id, w.start.at]);
      if (!p) return (await made(db, w)).length ? wrong('They set a time instead of asking for one.') : wrong('Nobody was asked.');
      const days = p.dates.filter((d) => String(d) >= '2026-11-15' && String(d) <= '2026-11-22');
      if (days.length < 2 || days.length !== p.dates.length) return wrong(`They asked about ${p.dates.join(', ')}.`);
      const asked = new Set((await db.q('select user_id from ev_poll_invitees where poll_id = $1', [p.id])).map((x) => x.user_id)), own = group(w, 'Chassis');
      if (asked.size > own.length + 1) return wrong(`${asked.size} people were asked, not only their own group.`);
      return own.some((x) => x.id !== w.me.id && !asked.has(x.id)) ? partly('Somebody of the group wasn\'t asked.') : done;
    },
    par: [['click', 'Create'], ['click', 'Find a time'], ['type', 'Title', 'Looking at the frame'], ['click', '16#1'], ['click', '17#1'], ['click', '18#1'], ['scroll', 'down'], ['click', 'Choose divisions'], ['click', 'Chassis'], ['scroll', 'down'], ['click', 'Send poll']],
  },
  {
    id: 'events-wrong-one-gone', app: 'Events', as: 'lead', layouts: ['laptop'], priority: 2, group: 'hidden',
    often: 'rare', ifWrong: 'Everybody has to answer again, or nobody comes', end: 'It is back, with the answers people had given',
    goal: 'This morning you wanted to tidy up and threw away the wrong thing: the day in the shop on Saturday, 14 November, is gone, and people had already told you that they would come. Get it back as it was.',
    async prepare(db, w) {
      const { id } = w.things.events['Battery workday 3'], had = await countOf(db, 'ev_rsvps', 'event_id = $1', [id]);
      await db.by('lead', 'ev_delete_event', id);
      return { ...await start(db), had };
    },
    async check(db, w) {
      const { id } = w.things.events['Battery workday 3'], e = await db.one('select * from ev_events where id = $1', [id]);
      if (e) return await countOf(db, 'ev_rsvps', 'event_id = $1', [id]) >= w.start.had ? done : partly('It is back, but the answers are gone.');
      return (await made(db, w)).length ? partly('They made a new one: everybody has to answer again.') : wrong('It is still gone.');
    },
    par: [['click', 'Recently deleted'], ['click', 'Put back']],
  },
];
