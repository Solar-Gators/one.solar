import { done, partly, wrong, says, answered, countOf } from '../goal-kit.mjs';

export default [
  {
    id: 'inbox-somebody-asked', app: 'Inbox', as: 'member', layouts: ['laptop', 'phone'], priority: 1, group: 'everyday',
    often: 'daily', ifWrong: 'Somebody waits for an answer that never comes', end: 'The number is written where the question was',
    goal: 'Yesterday Kavya asked you something on this site and is waiting for you. Find the question and answer it. (What Kavya wants to know: 14 mm.)',
    async prepare(db, w) {
      await db.by('leadTelemetry', 'pm_comment', w.things.items['Test the pit display'].id, `@${w.me.name} How thick is your battery cable? It has to fit through the hole behind the display.`, [w.me.id]);
      return { at: (await db.one('select now() as t')).t };
    },
    async check(db, w) {
      const mine = await db.q('select item_id, body from pm_comments where author_id = $1 and created_at >= $2 and deleted_at is null', [w.me.id, w.start.at]);
      const there = mine.filter((c) => c.item_id === w.things.items['Test the pit display'].id);
      if (there.some((c) => says(c.body, /14/))) return done;
      if (there.length) return wrong('They answered without the number.');
      return mine.length || await countOf(db, 'os_comments', 'author_id = $1 and created_at >= $2', [w.me.id, w.start.at]) ? wrong('The answer is somewhere else than the question.') : wrong('There is no answer.');
    },
    par: ({ layout }) => [['click', 'Inbox'], ['wait', 1], ['click', 'Updates'], ['click', 'Kavya'], ['wait', 1], ...(layout === 'phone' ? [['wait', 1]] : [['click', 'Open the comment']]), ['wait', 1], ['scroll', 'down'], ['click', 'Comment'], ['type', '14 mm'], ['click', 'Comment']],
  },
  {
    id: 'search-wheel-nuts', app: 'Home', as: 'member', layouts: ['laptop'], priority: 2, group: 'everyday', asks: true,
    often: 'weekly', ifWrong: 'A wheel comes loose, or an hour of looking', end: 'Says 108 Nm',
    goal: 'You are putting the wheels back on. Weeks ago somebody wrote down on this site how tight the wheel nuts have to be, but you don\'t remember who or where. What is the number?',
    async prepare(db) {
      const { id } = await db.one(`select id from pm_items where title = 'Measure the uprights' limit 1`);
      await db.by('member7', 'pm_comment', id, 'For the next time: wheel nuts 108 Nm, dry, in a star pattern.', []);
    },
    check: async (db, w) => answered(w, /108/, 'It is 108 Nm; that is not what they found.'),
    par: [['key', 'Control+k'], ['type', 'wheel nuts'], ['say', '108 Nm']],
  },
  {
    id: 'home-not-working', app: 'Help', as: 'member', layouts: ['laptop'], priority: 2, group: 'hidden',
    often: 'rare', ifWrong: 'A fault stays for months because nobody says it', end: 'A message to whoever looks after the site, with the words in it',
    goal: 'Your list of things to buy on this site stays empty on your roommate\'s computer, although it works on yours. Something is broken. Let the people who take care of the site know.',
    prepare: async (db) => ({ at: (await db.one('select now() as t')).t }),
    async check(db, w) {
      const said = await db.q('select kind, message, detail from client_errors where user_id = $1 and at >= $2', [w.me.id, w.start.at]);
      return said.some((x) => says(`${x.message} ${x.detail}`, /empty|roommate|list|computer/i)) ? done : wrong('Nobody was told.');
    },
    par: [['click', 'Nadia Nakamura'], ['click', 'Report a problem'], ['type', 'What', 'My list of orders stays empty on my roommate\'s computer.'], ['click', 'Send']],
  },
];
