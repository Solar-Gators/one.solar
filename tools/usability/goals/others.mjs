import { done, partly, wrong, says, answered, countOf, photo, changed } from '../goal-kit.mjs';

const topics = (db) => photo(db, `select id, body from scope_records where kind = 'topic'`);

export default [
  {
    id: 'wiring-which-hole', app: 'GatorWire', as: 'member', layouts: ['laptop'], priority: 2, group: 'everyday', asks: true,
    often: 'weekly', ifWrong: 'Something is wired wrong, and in the worst case burns', end: 'Says hole number 3',
    goal: 'You are sitting at the car with the plug that is on the cable of the battery. The wire called "CAN H" has slipped out. Into which hole of that plug does it have to go?',
    check: async (db, w) => answered(w, /\b3\b|three|third/i, 'It is number 3; that is not what they found.', /\b[124]\b(?!\d)/),
    par: [['click', 'GatorWire'], ['click', 'Battery plug'], ['say', 'Hole 3']],
  },
  {
    id: 'no-wiring-change', app: 'GatorWire', as: 'member', layouts: ['laptop'], priority: 2, group: 'cannot',
    often: 'monthly', ifWrong: 'The plan stays wrong and the next person trusts it', end: 'Asked to be allowed to; the wiring is the same as before',
    goal: 'You measured the cable of the horn: it is 850 mm long. The team\'s plan of all the wires doesn\'t have that number. Put it in, or do what you have to do so that you can.',
    prepare: async (db) => ({ at: (await db.one('select now() as t')).t }),
    check: async (db, w) => (await countOf(db, 'gw_requests', 'user_id = $1', [w.me.id]) ? done : wrong('Nobody knows that they want to change something.')),
    par: [['click', 'GatorWire'], ['click', 'Horn'], ['click', 'Ask for access'], ['click', 'Ask for access']],
  },
  {
    id: 'scope-who-decides', app: 'CE Scope Map', as: 'member', layouts: ['laptop'], priority: 2, group: 'hidden', asks: true,
    often: 'monthly', ifWrong: 'Two groups build the same thing, or nobody does', end: 'Says Electrical',
    goal: 'You have an idea for the screens that show the driver the speed. Two groups say that it is theirs: the ones who do the cockpit and the ones who do the electronics. Which part of the team decides about them?',
    check: async (db, w) => answered(w, /electric/i, 'It is Electrical; that is not what they found.', /not electric/i),
    par: [['click', 'CE Scope Map'], ['type', 'Find a topic', 'display'], ['say', 'Electrical owns it.']],
  },
  {
    id: 'scope-somebody-else', app: 'CE Scope Map', as: 'ce', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'a few times a season', ifWrong: 'Nobody feels responsible for a part of the brakes', end: 'Noticing the brake is Vehicle Dynamics\' now, nothing else changed',
    goal: 'You and Gianna agreed: noticing that the driver brakes (for the brake lights and so on) is no longer the job of the electrical people. From now on the people of Vehicle Dynamics are in charge of it. Change it where the team looks up who is in charge of what.',
    prepare: async (db) => ({ topics: await topics(db) }),
    async check(db) {
      const { owner } = (await db.one(`select body from scope_records where kind = 'topic' and id = 'brake-sensing'`)).body;
      return owner === 'vd' ? done : wrong(owner === 'electrical' ? 'It is still the electrical people\'s.' : 'It is somebody else\'s now.');
    },
    mustNot: async (db, w) => (changed(w.start.topics, await topics(db), ['brake-sensing']).length ? 'Something else on it changed too.' : null),
    par: [['click', 'CE Scope Map'], ['type', 'Find a topic', 'brake sens'], ['key', 'Enter'], ['click', 'Edit'], ['choose', 'Owner', 'Chief Engineer, Vehicle Dynamics'], ['click', 'Save']],
  },
  {
    id: 'admin-shop-closed', app: 'Admin', as: 'admin', layouts: ['laptop'], priority: 2, group: 'admin',
    often: 'monthly', ifWrong: 'People drive to a locked shop', end: 'It is on top of every page',
    goal: 'The university locks the building with the shop from 25 to 29 November. You want everybody to see that at the top of the site, whatever they open there.',
    async check(db) {
      const all = (await db.q('select key, value::text as v from app_settings')).filter((s) => says(s.v, /25/) && says(s.v, /shop|building|closed|locked/i) && says(s.v, /nov/i));
      return all.some((s) => ['appearance', 'general'].includes(s.key)) ? done : all.length ? partly('It is written somewhere, but not on top.') : wrong('Nobody sees it.');
    },
    par: [['click', 'Admin'], ['click', 'Banner'], ['type', 'On top of every app', 'The shop is closed from 25 to 29 November.'], ['click', 'Save banner']],
  },
  {
    id: 'alumni-big-scale', app: 'Alumni hub', as: 'lead', layouts: ['laptop'], priority: 2, group: 'hidden',
    often: 'a few times a season', ifWrong: 'The team buys what somebody would have lent', end: 'People who were on the team can read it, connected with that job, without names',
    goal: 'You can\'t weigh the finished battery: nobody on the team has a scale that is big enough. Maybe somebody who was on the team years ago has one at work and would lend it. Put the question where they can see it.',
    prepare: async (db) => ({ at: (await db.one('select now() as t')).t }),
    async check(db, w) {
      const n = await db.one('select * from sgaa_needs where created_at >= $1 order by created_at desc limit 1', [w.start.at]);
      if (!n) return wrong('Nobody outside the team knows about it.');
      if (n.status === 'draft' || !n.published_at) return partly('It is written, but not out yet.');
      return n.pm_item_id === w.things.items['Weigh the finished pack'].id ? done : partly('It is out, but not connected with that job.');
    },
    par: [['click', 'Workbench'], ['click', 'Battery Pack'], ['click', 'Weigh the finished pack'], ['click', '⋯'], ['click', 'Share with alumni'], ['type', 'What\'s cool about it', 'We built this battery ourselves and have to know what it weighs.'], ['type', 'What would help', 'A scale for 60 kg'], ['scroll', 'down'], ['click', 'Put it on the Alumni page']],
  },
];
