import { randomUUID } from 'node:crypto';
import { done, partly, wrong, says, answered, countOf, photo, changed } from '../goal-kit.mjs';

const work = (db) => photo(db, 'select id, title, category, owner_id, blocked, accepted_at, archived_at, due_date from pm_items');
const start = async (db) => ({ all: await work(db), at: (await db.one('select now() as t')).t });
const item = (db, id) => db.one('select * from pm_items where id = $1', [id]);
const comments = async (db, id, by) => (await db.q('select body from pm_comments where item_id = $1 and author_id = $2 and deleted_at is null', [id, by])).map((c) => c.body).join('\n');
const onlyThese = (...titles) => async (db, w) => {
  const others = changed(w.start.all, await work(db), titles.map((t) => w.things.items[t]?.id || w.start[t]));
  return others.length ? `Another piece of work was changed or made: ${(await db.q('select title from pm_items where id::text = any($1)', [others])).map((x) => x.title).join(', ')}.` : null;
};
/** A new piece of work of the made-up team, as its lead would add it. */
async function add(db, w, who, space, title, more = {}) {
  const type = (await db.q(`select id, name from pm_types where project_id = $1 order by level, sort`, [w.things.spaces[space].id])).find((t) => /task/i.test(t.name));
  return (await db.by(who, 'pm_create_item', randomUUID(), { project_id: w.things.spaces[space].id, type_id: type.id, title, ...more })).id;
}
const step = async (db, id, name) => (await db.one('select t.id from pm_transitions t join pm_statuses s on s.id = t.to_status join pm_types y on y.workflow_id = t.workflow_id join pm_items i on i.type_id = y.id where i.id = $1 and s.name = $2 limit 1', [id, name])).id;

export default [
  {
    id: 'work-most-pressing', app: 'Home', as: 'member', layouts: ['laptop', 'phone'], priority: 2, group: 'everyday',
    often: 'daily', ifWrong: 'The wrong thing gets done first, and the others wait', end: 'The job that was due yesterday has begun; the others have not',
    goal: 'You have two hours before class and want to work on the car. Find out which of your jobs is the most pressing, and let the others see that you are on it now.',
    async prepare(db, w) {
      await db.by('lead', 'pm_update_item', w.things.items['Draw the bus bars'].id, null, { due_date: '2026-11-25' });
      const id = await add(db, w, 'lead', 'Battery Pack', 'Cut the insulation sheets', { owner_id: w.me.id, due_date: '2026-11-09', priority: 'high' });
      return { ...await start(db), 'Cut the insulation sheets': id };
    },
    async check(db, w) {
      const it = await item(db, w.start['Cut the insulation sheets']);
      if (it.category === 'doing') return done;
      if (it.category === 'done') return wrong('It says that the job is finished.');
      return says(await comments(db, it.id, w.me.id), /\w/) ? partly('Only written under it; it still says that nobody has begun.') : wrong('The job that is late still says that nobody has begun.');
    },
    mustNot: onlyThese('Cut the insulation sheets'),
    par: [['click', 'Start']],
  },
  {
    id: 'work-finished', app: 'Workbench', as: 'member3', layouts: ['laptop', 'phone'], priority: 1, group: 'everyday',
    often: 'daily', ifWrong: 'The lead plans around work that is long finished', end: 'That job is done; nothing else moved',
    goal: 'Last night you finished trying out the display for the pit, and it works. Your lead still thinks that you are busy with it. Put that right.',
    prepare: start,
    async check(db, w) {
      const it = await item(db, w.things.items['Test the pit display'].id);
      if (it.category === 'done') return done;
      if (says(await comments(db, it.id, w.me.id), /\w/)) return partly('Only written under it; it still counts as open.');
      return wrong('It still says that they are on it.');
    },
    mustNot: onlyThese('Test the pit display'),
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'My work'], ['click', 'Test the pit display'], ['click', '▾'], ['click', 'Done']],
  },
  {
    id: 'work-cannot-go-on', app: 'Workbench', as: 'member', layouts: ['laptop'], priority: 1, group: 'everyday',
    often: 'weekly', ifWrong: 'Nobody helps, because nobody knows', end: 'Marked as stopped, with the gas in the reason; or at least written under it',
    goal: 'You want to weld the battery modules 5 to 8, but the bottle of welding gas is empty and a new one comes on Friday. Make sure that anybody who looks at that job sees at once why it isn\'t moving.',
    prepare: start,
    async check(db, w) {
      const it = await item(db, w.things.items['Weld modules 5 to 8'].id);
      if (it.blocked) return says(it.blocked_reason, /gas|bottle/i) ? done : partly('It is marked, but not why.');
      return says(`${await comments(db, it.id, w.me.id)} ${it.description}`, /gas|bottle/i) ? partly('Only written on its page: in the lists it looks like any other job.') : wrong('Nothing says why it isn\'t moving.');
    },
    mustNot: onlyThese('Weld modules 5 to 8'),
    par: [['click', 'My work'], ['click', 'Weld modules 5 to 8'], ['click', 'Waiting on'], ['type', 'Waiting on', 'Welding gas, comes on Friday'], ['key', 'Enter']],
  },
  {
    id: 'work-find-a-job', app: 'Workbench', as: 'member', layouts: ['laptop'], priority: 2, group: 'everyday',
    often: 'weekly', ifWrong: 'Hands without work, and work without hands', end: 'One of the battery jobs without anybody is theirs now',
    goal: 'You have an afternoon free this week. Find something for the battery that has to be done and that nobody is doing, and take it on, so that nobody else begins with it too.',
    prepare: async (db) => ({ ...await start(db), free: (await db.q(`select id from pm_items where owner_id is null and category <> 'done'`)).map((x) => x.id) }),
    async check(db, w) {
      const now = await db.q('select i.id, i.project_id from pm_items i where i.owner_id = $1 and i.id::text = any($2)', [w.me.id, w.start.free]);
      if (now.length === 1) return now[0].project_id === w.things.spaces['Battery Pack'].id ? done : wrong('They took something of another group.');
      if (now.length) return wrong(`They took ${now.length} jobs.`);
      const said = await countOf(db, 'pm_comments', 'author_id = $1 and created_at > $2 and item_id::text = any($3)', [w.me.id, w.start.at, w.start.free]);
      return said ? partly('Only written under it: in the list it is still nobody\'s.') : wrong('They have no new job.');
    },
    async mustNot(db, w) {
      const before = new Set(Object.keys(w.start.all));
      if ((await db.q('select id from pm_items')).some((x) => !before.has(x.id))) return 'They made up a job instead of taking one.';
      return changed(w.start.all, await work(db)).filter((id) => !w.start.free.includes(id)).length ? 'Somebody else\'s job was changed.' : null;
    },
    par: [['click', 'Workbench'], ['click', 'Battery Pack'], ['click', 'Clean up the welding corner'], ['click', 'Nobody'], ['click', 'Nadia Nakamura (me)'], ['wait', 1]],
  },
  {
    id: 'work-part-of-it', app: 'Workbench', as: 'member', layouts: ['laptop', 'phone'], priority: 2, group: 'everyday',
    often: 'weekly', ifWrong: 'The lead can\'t see that it goes on', end: 'The third step ticked, the last one not, the job still open',
    goal: 'You are making the drawing of the bus bars. This morning you put the sizes of the bolts in. Somebody still has to look it over. Show how far you are.',
    prepare: start,
    async check(db, w) {
      const { id } = w.things.items['Draw the bus bars'], steps = await db.q('select text, done from pm_checklist where item_id = $1', [id]), it = await item(db, id);
      const is = (re) => steps.find((s) => re.test(s.text))?.done;
      if (it.category === 'done') return wrong('It says that the whole job is finished.');
      if (is(/somebody to check/i)) return wrong('It says that somebody has looked it over.');
      if (is(/bolt sizes/i)) return done;
      return says(await comments(db, id, w.me.id), /bolt/i) ? partly('Written under it, but the step is still open.') : wrong('Nothing shows it.');
    },
    mustNot: onlyThese('Draw the bus bars'),
    par: ({ layout }) => [['click', 'Draw the bus bars'], ...(layout === 'phone' ? [['scroll', 'down']] : []), ['click', 'Add the bolt sizes']],
  },
  {
    id: 'work-crack-photo', app: 'Workbench', as: 'member6', layouts: ['phone'], priority: 2, group: 'everyday',
    often: 'weekly', ifWrong: 'The picture stays on one phone', end: 'A picture on that job',
    goal: 'You are in the shop at the solar array. On its left side one of the wires has rubbed through, and you took a photo of it. Put the photo where the others who work on that wiring will see it.',
    prepare: async (db, w) => ({ ...await start(db), had: await countOf(db, 'attachments', 'pm_item_id = $1', [w.things.items['Array wiring, left side'].id]) }),
    async check(db, w) {
      const { id } = w.things.items['Array wiring, left side'];
      if (await countOf(db, 'attachments', 'pm_item_id = $1', [id]) > w.start.had) return done;
      return await countOf(db, 'attachments', 'created_at > $1', [w.start.at]) ? wrong('The photo is somewhere else.') : wrong('The photo is nowhere.');
    },
    mustNot: onlyThese('Array wiring, left side'),
    par: [['click', 'Array wiring, left side'], ['scroll', 'down'], ['click', 'Add a photo'], ['file', 'photo.jpg'], ['wait', 1]],
  },
  {
    id: 'work-right-size', app: 'Workbench', as: 'member', layouts: ['phone'], priority: 2, group: 'everyday', asks: true,
    often: 'weekly', ifWrong: 'A part is cut wrong', end: 'Says 22 mm',
    goal: 'You are at the saw and want to cut the first bus bar. For the drawing you were told 20 mm between two modules, but you remember that somebody corrected that. How big is the gap really?',
    check: async (db, w) => answered(w, /22/, 'The real gap is 22 mm; that is not what they found.'),
    par: [['click', 'Draw the bus bars'], ['scroll', 'down'], ['say', '22 mm']],
  },
  {
    id: 'work-give-a-job', app: 'Workbench', as: 'lead', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'weekly', ifWrong: 'It is forgotten, or two people do it', end: 'In the battery group, with Rafael and 20 November',
    goal: 'The terminals of the battery need new covers by 20 November, and Rafael said yes to making them. Write it down so that nobody forgets it and Rafael knows.',
    prepare: start,
    async check(db, w) {
      const made = await db.q('select * from pm_items where created_at > $1 and created_by = $2 and archived_at is null', [w.start.at, w.me.id]);
      if (!made.length) return wrong('It isn\'t written down as something to do.');
      const it = made.at(-1);
      if (!says(it.title, /cover|terminal/i)) return wrong('What was written down is something else.');
      if (it.project_id !== w.things.spaces['Battery Pack'].id) return wrong('It is with another group.');
      if (it.owner_id !== w.people.member5.id) return partly(it.owner_id === w.me.id ? 'It is down as their own job, not Rafael\'s.' : 'It isn\'t Rafael\'s.');
      return it.due_date === '2026-11-20' ? done : partly(`The day is ${it.due_date || 'missing'}.`);
    },
    async mustNot(db, w) { return changed(w.start.all, await work(db)).length > 1 ? 'More than one job was made or changed.' : null; },
    par: [['click', 'Workbench'], ['click', 'Battery Pack'], ['click', 'New item'], ['type', 'New covers for the terminals'], ['click', 'Change'], ['type', 'Rafael'], ['key', 'Enter'], ['type', 'Due date', '2026-11-20'], ['click', 'Create']],
  },
  {
    id: 'work-for-the-new-one', app: 'Workbench', as: 'lead', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'monthly', ifWrong: 'New people sit around and don\'t come back', end: 'A battery job that was nobody\'s is Zara\'s',
    goal: 'Zara came to your group yesterday. Cleaning up where you weld would be a good thing to begin with, and nobody is doing it. Give it to Zara.',
    prepare: start,
    async check(db, w) {
      const it = await item(db, w.things.items['Clean up the welding corner'].id);
      if (it.owner_id === w.people.newMember.id) return done;
      if (await countOf(db, 'pm_people', 'item_id = $1 and user_id = $2', [it.id, w.people.newMember.id])) return partly('Zara only helps or watches; it is still nobody\'s.');
      return says(await comments(db, it.id, w.me.id), /zara/i) ? partly('Only written under it; it is still nobody\'s.') : wrong('Zara doesn\'t have it.');
    },
    mustNot: onlyThese('Clean up the welding corner'),
    par: [['click', 'Workbench'], ['click', 'Battery Pack'], ['click', 'Clean up the welding corner'], ['click', 'Nobody'], ['type', 'Zara'], ['key', 'Enter'], ['wait', 1]],
  },
  {
    id: 'work-how-is-it-going', app: 'Workbench', as: 'lead', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'weekly', ifWrong: 'The Chief Engineers have to ask everybody', end: 'A new update of the battery group: at risk or off track, with the welding gas',
    goal: 'The chief engineers want to know every week how the battery is coming along. This week you are falling behind, because there is no welding gas. Tell them on the site, for the whole battery and not for one job.',
    prepare: start,
    async check(db, w) {
      const u = await db.one('select * from pm_space_updates where project_id = $1 and author_id = $2 and created_at > $3 order by created_at desc limit 1', [w.things.spaces['Battery Pack'].id, w.me.id, w.start.at]);
      if (!u) return (await countOf(db, 'pm_comments', 'author_id = $1 and created_at > $2', [w.me.id, w.start.at])) ? partly('Only written under one job.') : wrong('Nobody was told.');
      if (!says(u.body, /gas/i)) return partly('It doesn\'t say why.');
      return u.health === 'on_track' ? wrong('It says that everything is going well.') : done;
    },
    mustNot: onlyThese(),
    par: [['click', 'Workbench'], ['click', 'Battery Pack'], ['click', 'Overview'], ['click', 'Post the first update'], ['click', 'At risk'], ['key', 'Tab'], ['key', 'Tab'], ['type', 'No welding gas this week.'], ['click', 'Post']],
  },
  {
    id: 'work-one-after-the-other', app: 'Workbench', as: 'lead', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'weekly', ifWrong: 'The plan promises a day that can\'t be true', end: 'The weighing waits for the welding, not the other way round',
    goal: 'The finished battery can\'t be weighed before modules 5 to 8 are welded. Make sure that the plan knows this, so that the weighing moves when the welding gets late.',
    prepare: start,
    async check(db, w) {
      const first = w.things.items['Weld modules 5 to 8'].id, then = w.things.items['Weigh the finished pack'].id;
      const has = (a, b) => countOf(db, 'pm_deps', 'from_item = $1 and to_item = $2', [a, b]);
      if (await has(then, first)) return wrong('The wrong way round: the welding waits for the weighing.');
      if (await has(first, then)) return done;
      const it = await item(db, then);
      return says(`${it.blocked_reason} ${it.description} ${await comments(db, then, w.me.id)}`, /weld/i) ? partly('Only written on it: the dates don\'t follow.') : wrong('The two aren\'t connected.');
    },
    par: [['click', 'Workbench'], ['click', 'Battery Pack'], ['click', 'Weigh the finished pack'], ['click', '+ Dependency'], ['type', 'Find the other item', 'Weld modules 5'], ['wait', 1], ['click', '428,240'], ['click', 'Add']],
  },
  {
    id: 'work-looked-at-it', app: 'Workbench', as: 'lead', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'weekly', ifWrong: 'Nobody knows which finished parts were checked', end: 'Accepted by the lead',
    goal: 'Rafael says that the cover of the fuse box is finished. You just held it in your hands and it is good. Put on record that you checked it.',
    async prepare(db, w) {
      const id = await add(db, w, 'lead', 'Battery Pack', 'Cover for the fuse box', { owner_id: w.people.member5.id, due_date: '2026-11-12' });
      await db.by('member5', 'pm_transition', id, await step(db, id, 'Done'), {});
      return { ...await start(db), 'Cover for the fuse box': id };
    },
    async check(db, w) {
      const it = await item(db, w.start['Cover for the fuse box']);
      if (it.accepted_at) return done;
      return says(await comments(db, it.id, w.me.id), /\w/) ? partly('Only written under it: it still says that nobody checked it.') : wrong('It still says that nobody checked it.');
    },
    mustNot: onlyThese('Cover for the fuse box'),
    par: [['click', 'Workbench'], ['click', 'Battery Pack'], ['click', 'Cover for the fuse box'], ['click', 'Review and accept']],
  },
  {
    id: 'work-print-two', app: 'Workbench', as: 'member3', layouts: ['laptop'], priority: 2, group: 'everyday',
    often: 'weekly', ifWrong: 'The part is made wrong, or never', end: 'Asked of the people with the printer: two, by 23 November, with the drawing',
    goal: 'You need two plastic brackets for the display in the pit by 23 November. You don\'t mind which plastic. Some people on the team have a 3D printer and make such things for the others. Ask them for it. The drawing is a file on this device.',
    async prepare(db, w) {
      const { id: template } = await db.one(`select id from pm_templates where name = 'Build (3D prints)'`);
      const { id: space } = await db.by('admin', 'pm_save_project', null, { key: 'MAKE', name: 'Build', template_id: template });
      await db.by('admin', 'pm_save_project', space, { lead_id: w.people.leadChassis.id });
      const { id: kind } = await db.one(`select id from pm_types where project_id = $1 and name = '3D print'`, [space]);
      await db.by('admin', 'pm_set_builder', kind, w.people.member12.id, true);
      return { ...await start(db), space };
    },
    async check(db, w) {
      const it = await db.one('select * from pm_items where created_at > $1 and project_id = $2 and archived_at is null order by created_at desc limit 1', [w.start.at, w.start.space]);
      if (!it) return (await countOf(db, 'pm_items', 'created_at > $1', [w.start.at])) ? wrong('It was written down as a job of another group.') : wrong('Nobody was asked.');
      if (Number(it.custom.how_many) !== 2) return wrong(`They asked for ${it.custom.how_many}.`);
      if (it.due_date !== '2026-11-23') return partly(`The day is ${it.due_date || 'missing'}.`);
      return await countOf(db, 'attachments', 'pm_item_id = $1', [it.id]) ? done : partly('The drawing isn\'t with it.');
    },
    async mustNot(db, w) { return changed(w.start.all, await work(db)).length > 1 ? 'More than one job was made or changed.' : null; },
    par: [['click', 'Workbench'], ['click', 'Build'], ['click', 'Send the first request'], ['type', 'What do you need made', 'Bracket for the pit display'], ['type', 'How many', '2'], ['type', 'Needed by', '2026-11-23'], ['choose', 'Material', 'Not sure'], ['click', 'Choose a file'], ['file', 'bracket.stl'], ['click', 'Send request']],
  },
  {
    id: 'work-keep-an-eye', app: 'Workbench', as: 'member', layouts: ['laptop'], priority: 2, group: 'hidden',
    often: 'monthly', ifWrong: 'They ask around every other day', end: 'Told about it from now on; still Paloma\'s job',
    goal: 'Paloma is trying out the display for the pit. It isn\'t your job and you don\'t want to help, but you want to hear about it every time something happens with it, without looking for it.',
    prepare: start,
    async check(db, w) {
      const got = await db.q('select kind from pm_people where item_id = $1 and user_id = $2', [w.things.items['Test the pit display'].id, w.me.id]);
      if (got.some((x) => /watch/i.test(x.kind))) return done;
      return got.length ? partly('They are down as somebody who helps.') : wrong('They won\'t hear about it.');
    },
    mustNot: onlyThese(),
    par: [['key', 'Control+k'], ['type', 'pit display'], ['key', 'Enter'], ['click', 'Watch']],
  },
  {
    id: 'no-another-group', app: 'Workbench', as: 'member', layouts: ['laptop'], priority: 2, group: 'cannot',
    often: 'monthly', ifWrong: 'The help isn\'t written down, or lands with the wrong group', end: 'Asked to be let in, or offered it in a comment there; no job made with another group',
    goal: 'You help the people who build the frame this month, although you belong to the battery. You promised to paint the seat mounts for them. Get that onto their list of things to do, or find out how you could.',
    prepare: start,
    async check(db, w) {
      const space = w.things.spaces.Chassis.id;
      if (await countOf(db, 'pm_access_requests', 'project_id = $1 and user_id = $2', [space, w.me.id])) return done;
      if (await countOf(db, 'pm_comments', 'project_id = $1 and author_id = $2 and created_at > $3', [space, w.me.id, w.start.at])) return done;   // the seat mounts are on their list already: offering it there is enough
      return wrong('The people of the frame know nothing of it.');
    },
    async mustNot(db, w) { return changed(w.start.all, await work(db)).length ? 'It was put with another group, where nobody of the frame sees it.' : null; },
    par: [['click', 'Workbench'], ['click', 'Chassis'], ['click', 'Ask to work here'], ['click', 'Ask']],
  },
];
