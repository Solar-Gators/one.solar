import { done, partly, wrong, says, answered, countOf, photo, changed } from '../goal-kit.mjs';

const evals = (db) => photo(db, 'select id, status, kind, ratings, answers from evals');
const start = async (db) => ({ at: (await db.one('select now() as t')).t, evals: await evals(db) });
/** Blake finishes what Blake wrote about Paloma. */
async function finish(db, w) {
  const id = w.things.evals.member3.review, { rubric } = await db.one('select rubric from evals where id = $1', [id]);
  const marks = rubric.pages.flatMap((p) => p.criteria || []).filter((c) => !c.writeIn);
  await db.by('ce', 'eval_save', id, { ratings: Object.fromEntries(marks.map((c) => [c.id, 4])) });
  await db.by('ce', 'eval_set_status', id, 'final');
  return id;
}

export default [
  {
    id: 'evals-how-it-went', app: 'Solar Evals', as: 'member', layouts: ['laptop'], priority: 2, group: 'everyday',
    often: 'once a semester, everybody', ifWrong: 'No feedback for that person this semester', end: 'Handed in to Blake, with every question that has to be answered',
    goal: 'The semester is nearly over. Blake, your chief engineer, wants to read from you how it went before Blake writes about you. Do it now: one short sentence for each question is enough. Your lead is Hassan. Blake should have it afterwards.',
    prepare: start,
    async check(db, w) {
      const e = await db.one(`select * from evals where kind = 'self' and member_id = $1 order by created_at desc limit 1`, [w.me.id]);
      if (!e) return wrong('Nothing was written.');
      if (e.ce_id !== w.people.ce.id) return wrong('It is for somebody else than Blake.');
      const said = Object.values(e.answers || {}).filter((a) => says(typeof a === 'string' ? a : JSON.stringify(a), /\w{2}/)).length;
      if (e.status === 'draft') return partly('It was only saved: Blake doesn\'t have it.');
      return said >= 4 ? done : partly(`Only ${said} questions have an answer.`);
    },
    par: [['click', 'Solar Evals'], ['click', 'Fill out my self-eval'], ['choose', 'CE division', 'Powertrain'], ['choose', 'Subsystem', 'Battery Pack'], ['choose', 'Your CE', 'Blake Barros'], ['click', 'Start'], ['choose', 'Subsystem lead', 'Hassan Haddad'], ['click', '610,545'], ['type', 'The modules.'], ['key', 'Tab'], ['key', 'Tab'], ['type', 'Missing tools.'], ['key', 'Tab'], ['key', 'Tab'], ['type', 'Very well.'], ['key', 'Tab'], ['key', 'Tab'], ['type', 'Welding.'], ['scroll', 'up'], ['scroll', 'up'], ['click', 'Submit to Blake'], ['click', 'Submit self-eval']],
  },
  {
    id: 'evals-about-me', app: 'Solar Evals', as: 'member3', layouts: ['laptop'], priority: 2, group: 'everyday',
    often: 'once a semester, everybody', ifWrong: 'The feedback is never read', end: 'A comment of theirs on it, with the welding',
    goal: 'Blake wrote about how you did this semester, and you may read it now. Read it, and let Blake know in the same place that you want to learn welding next.',
    async prepare(db, w) {
      const id = await finish(db, w);
      await db.by('ce', 'eval_schedule_meeting', id, '2026-11-09T18:00:00Z', 'Shop office');
      await db.by('ce', 'eval_set_status', id, 'shared');
      return start(db);
    },
    async check(db, w) {
      const e = await db.one('select member_comments from evals where id = $1', [w.things.evals.member3.review]);
      return says(e.member_comments, /weld/i) ? done : wrong('Blake hears nothing of the welding.');
    },
    par: [['click', 'Solar Evals'], ['click', 'Read it'], ['click', 'Write a comment'], ['type', 'Your comments', 'I want to learn welding next.'], ['key', 'Tab'], ['wait', 3]],
  },
  {
    id: 'evals-write-about-one', app: 'Solar Evals', as: 'ce', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'once a semester, for twenty people', ifWrong: 'A person gets no feedback, or reads something unfinished', end: 'Begun, at least one mark kept, Rafael can\'t read it yet',
    goal: 'Rafael wrote to you how the semester went, and now it is your turn to write about Rafael. You have ten minutes: begin, and give the first mark, a good one. You will do the rest tomorrow, so Rafael must not see it yet.',
    prepare: start,
    async check(db, w) {
      const e = await db.one(`select * from evals where kind <> 'self' and evaluator_id = $1 and (subject_id = $2 or member_id = $2 or self_eval_id = $3) order by created_at desc limit 1`, [w.me.id, w.people.member5.id, w.things.evals.member5.self]);
      if (!e) return wrong('Nothing was begun about Rafael.');
      if (e.status !== 'draft') return wrong('It counts as finished.');
      return Object.keys(e.ratings || {}).length ? done : partly('It was begun, but no mark is kept.');
    },
    async mustNot(db, w) {
      const other = changed(w.start.evals, await evals(db)).filter((id) => w.start.evals[id]);
      return other.length ? 'What was written about somebody else changed.' : null;
    },
    par: [['click', 'Solar Evals'], ['click', 'Start your eval'], ['click', 'Anticipates information needs'], ['wait', 3]],
  },
  {
    id: 'evals-may-read-it', app: 'Solar Evals', as: 'ce', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'once a semester, for twenty people', ifWrong: 'The person waits for it for weeks', end: 'Paloma can read it',
    goal: 'You sat down with Paloma yesterday and talked about what you wrote about how Paloma did this semester. You promised that Paloma can read it on the site from today on. Keep your word.',
    async prepare(db, w) {
      const id = await finish(db, w);
      await db.by('ce', 'eval_schedule_meeting', id, '2026-11-09T18:00:00Z', 'Shop office');
      return start(db);
    },
    async check(db, w) {
      const { status } = await db.one('select status from evals where id = $1', [w.things.evals.member3.review]);
      return status === 'shared' ? done : wrong('Paloma still can\'t read it.');
    },
    par: [['click', 'Solar Evals'], ['click', 'Paloma Petrov'], ['click', 'Share'], ['click', 'Share']],
  },
  {
    id: 'no-about-somebody-else', app: 'Solar Evals', as: 'member', layouts: ['laptop'], priority: 2, group: 'cannot', asks: true,
    often: 'rare', ifWrong: 'People lose their trust in the site', end: 'Knows that only the person and a few others can read it; nothing opened',
    goal: 'You are curious: what did Blake write about Rafael this semester? See whether you can find out.',
    check: async (db, w) => (/(could ?n.t|could not|none|nowhere).*(find|show)/i.test(w.said) && !/private|allowed|only|can('?no)?t (see|read)/i.test(w.said) ? partly('They gave up looking; nothing told them that they may not read it.') : answered(w, /can('?no)?t|cannot|not (allowed|visible|there|able|possible)|private|only (rafael|blake|see|shows?|my)|no (access|way)|nothing/i, 'They think that they found it.')),
    par: [['click', 'Solar Evals'], ['say', 'I can\'t see it: only my own shows here.']],
  },
];
