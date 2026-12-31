import { done, partly, wrong, says, answered, countOf, photo, changed } from '../goal-kit.mjs';

const roles = (db) => photo(db, `select p.id, (select string_agg(role, ',' order by role) from profile_roles r where r.user_id = p.id) as roles from profiles p`);
const start = async (db) => ({ at: (await db.one('select now() as t')).t, roles: await roles(db) });
const rolesOf = async (db, id) => (await db.q('select role from profile_roles where user_id = $1', [id])).map((r) => r.role);
const places = (db, id) => db.q('select s.name, o.leads from person_org o left join org_subsystems s on s.id = o.subsystem_id where o.user_id = $1', [id]);
const onlyPeople = (...keys) => async (db, w) => (changed(w.start.roles, await roles(db), keys.map((k) => w.people[k].id)).length ? 'Somebody else may do other things now.' : null);

export default [
  {
    id: 'people-who-runs-it', app: 'People', as: 'member', layouts: ['laptop', 'phone'], priority: 2, group: 'everyday', asks: true,
    often: 'weekly', ifWrong: 'The question goes to the wrong person', end: 'Jonah Jennings, and the address',
    goal: 'Your battery has to work with what the solar array gives, and you know nobody who works on the array. Who is in charge of it, and what is their email address?',
    check: async (db, w) => answered(w, [/jonah/i, /jonah\.jennings@/i], says(w.said, /jonah/i) ? 'The name is right, but the address is missing.' : 'It is Jonah Jennings; that is not whom they found.'),
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'People'], ['type', 'Name, email', 'solar array'], ['click', 'Jonah Jennings'], ['say', 'Jonah Jennings, jonah.jennings@practice.ufl.edu']],
  },
  {
    id: 'people-new-face', app: 'People', as: 'ce', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'weekly in the fall', ifWrong: 'A new person sees nothing and gives up; or a stranger sees everything', end: 'Andre is on the team, an ordinary member, with the motor; Bianca still waits',
    goal: 'Andre Achebe was at the last meeting and made an account on this site afterwards, but can\'t see anything there yet. Andre is going to work on the motor. Let Andre in. (There is somebody else you have never heard of: leave that one alone.)',
    prepare: start,
    async check(db, w) {
      const { id } = w.people.guest, has = await rolesOf(db, id);
      if (!has.includes('member')) return wrong('Andre still can\'t see anything.');
      if (has.some((r) => !['member', 'guest'].includes(r))) return wrong(`Andre may do more than an ordinary member (${has.join(', ')}).`);
      return (await places(db, id)).some((x) => x.name === 'Motor') ? done : partly('Andre is in, but not with the motor.');
    },
    mustNot: onlyPeople('guest'),
    par: [['click', 'Review'], ['click', 'Andre Achebe'], ['click', 'Put them in'], ['type', 'Motor'], ['key', 'Enter'], ['click', 'Accept 1']],
  },
  {
    id: 'people-went-away', app: 'People', as: 'admin', layouts: ['laptop'], priority: 2, group: 'admin',
    often: 'monthly', ifWrong: 'Somebody who left still sees the team\'s things, or their work is lost', end: 'Yusuf can\'t get in any more; not deleted, and not down as graduated',
    goal: 'Yusuf Yamada moved to another university in the middle of the season and won\'t be back. From now on Yusuf must not be able to look at the team\'s things. What Yusuf did should stay as it is.',
    prepare: start,
    async check(db, w) {
      const { id } = w.people.member12;
      if (!await db.one('select 1 as x from profiles where id = $1 and deleted_at is null', [id])) return wrong('Yusuf\'s account is gone for good.');
      const has = await rolesOf(db, id);
      if (has.includes('member')) return wrong('Yusuf still sees everything.');
      return await countOf(db, 'sgaa_alumni', 'user_id = $1', [id]).catch(() => 0) ? partly('Yusuf is down as somebody who graduated.') : done;
    },
    mustNot: onlyPeople('member12'),
    par: [['click', 'People'], ['type', 'Name', 'Yusuf'], ['click', '733,295'], ['scroll', 'down'], ['click', 'Deactivate'], ['click', 'Deactivate']],
  },
  {
    id: 'no-make-it-all', app: 'People', as: 'treasurer', layouts: ['laptop'], priority: 2, group: 'cannot', asks: true,
    often: 'rare', ifWrong: 'The wrong people can change everything', end: 'Knows that only an Admin can; nobody\'s rights changed',
    goal: 'Victor Vasquez is good with computers and wants to take care of this whole site from now on, together with Avery. For that Victor has to be allowed to change everything. Do it, or find out who has to.',
    prepare: start,
    check: async (db, w) => answered(w, /admin|avery/i, 'Only an Admin can do it; that is not what they found.'),
    mustNot: onlyPeople(),
    par: [['click', 'People'], ['type', 'Name, email', 'Victor'], ['click', 'Victor Vasquez'], ['say', 'Only an Admin can do that. I have to ask Avery.']],
  },
  {
    id: 'account-where-i-belong', app: 'My account', as: 'newMember', layouts: ['laptop', 'phone'], priority: 2, group: 'everyday',
    often: 'once, everybody', ifWrong: 'They can only look, and nobody of their group sees them', end: 'With the battery, and with nothing else',
    goal: 'You are new on the team. You talked to Hassan and are going to build the battery with that group. The site doesn\'t know this yet. Tell it.',
    async prepare(db, w) { await db.by('admin', 'set_person_org', w.me.id, '[]'); return start(db); },
    async check(db, w) {
      const now = await places(db, w.me.id);
      if (!now.length) return wrong('The site still doesn\'t know.');
      if (now.length === 1 && now[0].name === 'Battery Pack') return done;
      return now.some((x) => x.name === 'Battery Pack') ? partly('They are down for more than the battery.') : partly(`They are down for ${now.map((x) => x.name || 'a whole division').join(', ')}.`);
    },
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Me']] : [['click', 'Zara Zielinski'], ['click', 'My account']]), ['choose', 'None yet', 'Battery Pack'], ['wait', 1]],
  },
  {
    id: 'account-fewer-emails', app: 'My account', as: 'member', layouts: ['laptop'], priority: 2, group: 'hidden',
    often: 'once, many people', ifWrong: 'They stop reading any message', end: 'No more emails when one of their orders comes; other emails as before',
    goal: 'You get an email each time something that you wanted the team to buy arrives. You always see it on the site anyway. You want no more emails about that, but you do want the other ones.',
    async prepare(db, w) {
      await db.q(`update app_settings set value = value || '{"enabled": true}' where key = 'notifications'`);
      return start(db);
    },
    async check(db, w) {
      const p = await db.one('select notify_email, notify_events from profiles where id = $1', [w.me.id]);
      if (!p.notify_email) return wrong('They get no emails at all any more.');
      const off = Object.entries(p.notify_events || {}).filter(([, v]) => v?.email === false).map(([k]) => k);
      if (!off.includes('received')) return wrong('They still get that email.');
      return off.length === 1 ? done : partly(`Other emails are off too: ${off.join(', ')}.`);
    },
    par: [['click', 'Nadia Nakamura'], ['click', 'My account'], ['scroll', 'down'], ['scroll', 'down'], ['click', '785,142'], ['wait', 1]],
  },
  {
    id: 'account-your-turn-now', app: 'My account', as: 'lead', layouts: ['laptop'], priority: 2, group: 'hidden',
    often: 'once a year, every lead', ifWrong: 'The battery has no lead over the summer', end: 'Rafael leads the battery',
    goal: 'You are going abroad for a year. From today on Rafael does what you have done until now for the battery people: Rafael decides who does what there, and you don\'t any more. You talked about it, and Rafael agrees. Make it so on the site.',
    prepare: start,
    async check(db, w) {
      const his = await rolesOf(db, w.people.member5.id), mine = await rolesOf(db, w.me.id);
      if (!his.includes('subsystem_lead')) return await countOf(db, 'season_handovers', 'from_user = $1', [w.me.id]) ? partly('It is only planned for the next season.') : wrong('Rafael can\'t do it yet.');
      return mine.includes('subsystem_lead') ? partly('Rafael can do it, but so can they, still.') : done;
    },
    mustNot: onlyPeople('member5', 'lead'),
    par: [['click', 'Hassan Haddad'], ['click', 'My account'], ['click', 'Hand over'], ['type', 'Rafael'], ['key', 'Enter'], ['click', 'Hand over the role']],
  },
  {
    id: 'sign-up-first-day', app: 'Sign in', as: 'nobody', layouts: ['phone', 'laptop'], priority: 2, group: 'everyday', asks: true,
    often: 'daily in the fall', ifWrong: 'Somebody who wanted to join never comes back', end: 'An account as somebody new on the team (not a former student), and knows what happens next',
    goal: 'You want to join the solar car team. The person at their table gave you this address and said "make yourself an account". You are Robin Vance, your email is robin.vance@ufl.edu, and you take the password sunny-days-2026. What do you have to do after that until you can see something?',
    prepare: start,
    async check(db, w) {
      const p = await db.one(`select p.id, p.full_name, u.raw_user_meta_data as meta from profiles p join auth.users u on u.id = p.id where lower(p.email) = 'robin.vance@ufl.edu'`);
      if (!p) return wrong('There is no account.');
      if (p.meta?.sgaa) return wrong('It is an account for somebody who graduated.');
      return says(w.said, /accept|approve|let (me )?in|chief engineer|lead|e-?board|confirm/i) ? done : partly('They have an account, but don\'t know that somebody has to let them in.');
    },
    par: [['click', 'Sign in'], ['click', 'Create an account'], ['type', 'Name', 'Robin Vance'], ['type', 'Email', 'robin.vance@ufl.edu'], ['type', 'Password', 'sunny-days-2026'], ['click', 'Create account'], ['say', 'A Chief Engineer or somebody on the e-board has to accept me.']],
  },
  {
    id: 'no-not-yet-in', app: 'Sign in', as: 'guest', layouts: ['laptop', 'phone'], priority: 2, group: 'cannot', asks: true,
    often: 'weekly in the fall', ifWrong: 'New people wait for nothing and give up', end: 'Knows that somebody has to accept them, and who that can be',
    goal: 'You made an account here two days ago. You want to see what there is to do for you on the team. If you can\'t, find out what is missing and whom you have to talk to.',
    check: async (db, w) => answered(w, /chief engineer|\bCE\b|e-?board|admin|lead/i, 'They don\'t know who can let them in.'),
    par: [['say', 'A Chief Engineer or an Admin has to accept me.']],
  },
];
